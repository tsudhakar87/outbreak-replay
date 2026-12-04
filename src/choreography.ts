/**
 * choreography.ts — Spatial layout & real-time movement choreography for the
 * 3D isometric hospital ward.
 *
 * Solves real-dataset density (75 people, 14k merged contact episodes):
 *   1. Interval-colors the 29 patients into 18 beds across 6 sunlit bays
 *      (measured peak simultaneous occupancy in the Lyon dataset is 17).
 *   2. Shift presence: staff appear only when on-shift (within ±90m of viewT)
 *      or clinically relevant (detected / swabbed / quarantined / traced).
 *   3. 5-minute bucketed contact index for O(active) 60fps lookup.
 *   4. Deterministic role-smart meeting clusters (bedside for staff↔patient,
 *      nurse station / lounge / corridor for staff↔staff) with ring offsets
 *      so meshes never clip.
 */
import type { Contact, Person, Role, Ward } from "./types.js";

// ─── Shared Ward Floorplan Constants (used by wardGeometry.ts too) ────────────

export interface RoomRect {
  id: string;
  label: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  kind: "patient" | "quarantine" | "nurse" | "admin" | "lounge";
}

export interface BedSlot {
  index: number;
  roomIndex: number;
  x: number;
  z: number;
  /** Bed orientation in radians around Y */
  rotY: number;
  /** Where a visiting nurse/doctor stands when checking on this patient */
  visitorX: number;
  visitorZ: number;
}

export const WARD_BOUNDS = {
  width: 34,
  depth: 20,
  x0: -17,
  x1: 17,
  z0: -10,
  z1: 10,
  corridorZ0: -2.4,
  corridorZ1: 2.8,
  entrance: { x: -16.2, z: 0.2 },
};

const PATIENT_BAY_COUNT = 6;
const BAY_W = 4.5;
const BAY_START_X = -16.5;
const NORTH_Z0 = -9.5;
const NORTH_Z1 = -2.4;

export const ROOMS: RoomRect[] = [
  ...Array.from({ length: PATIENT_BAY_COUNT }, (_, i) => ({
    id: `bay-${i + 1}`,
    label: `Room ${i + 1}`,
    x0: BAY_START_X + i * BAY_W,
    x1: BAY_START_X + (i + 1) * BAY_W,
    z0: NORTH_Z0,
    z1: NORTH_Z1,
    kind: "patient" as const,
  })),
  {
    id: "quarantine",
    label: "Isolation",
    x0: 10.5,
    x1: 16.5,
    z0: NORTH_Z0,
    z1: NORTH_Z1,
    kind: "quarantine",
  },
  {
    id: "nurse-station",
    label: "Nurse Station",
    x0: -15.5,
    x1: -3.5,
    z0: 3.0,
    z1: 9.2,
    kind: "nurse",
  },
  {
    id: "admin-desk",
    label: "Reception",
    x0: -2.2,
    x1: 5.2,
    z0: 3.0,
    z1: 9.2,
    kind: "admin",
  },
  {
    id: "doctors-lounge",
    label: "Doctors Lounge",
    x0: 6.5,
    x1: 16.0,
    z0: 3.0,
    z1: 9.2,
    kind: "lounge",
  },
];

/** 18 hospital beds (3 per patient bay) with bedside visitor standpoints. */
export const BEDS: BedSlot[] = (() => {
  const slots: BedSlot[] = [];
  for (let i = 0; i < PATIENT_BAY_COUNT; i++) {
    const x0 = BAY_START_X + i * BAY_W;
    const cx = x0 + BAY_W / 2;
    // Back-left bed (facing south)
    slots.push({
      index: slots.length,
      roomIndex: i,
      x: cx - 1.25,
      z: -7.9,
      rotY: 0,
      visitorX: cx - 0.15,
      visitorZ: -6.9,
    });
    // Back-right bed (facing south)
    slots.push({
      index: slots.length,
      roomIndex: i,
      x: cx + 1.25,
      z: -7.9,
      rotY: 0,
      visitorX: cx + 0.15,
      visitorZ: -6.9,
    });
    // Mid-left bed (facing east toward doorway aisle)
    slots.push({
      index: slots.length,
      roomIndex: i,
      x: cx - 1.15,
      z: -4.7,
      rotY: Math.PI / 2,
      visitorX: cx + 0.55,
      visitorZ: -4.7,
    });
  }
  return slots;
})();

/** Quarantine room spots (up to 4 isolated people without overlap). */
export const QUARANTINE_SLOTS = [
  { x: 12.2, z: -7.4 },
  { x: 14.8, z: -7.4 },
  { x: 12.2, z: -4.6 },
  { x: 14.8, z: -4.6 },
];

// Corridor & zone meeting hubs for staff-to-staff contacts
const NURSE_HUBS = [
  { x: -12.8, z: 4.5 }, { x: -9.5, z: 4.3 }, { x: -6.2, z: 4.5 },
  { x: -11.0, z: 1.0 }, { x: -7.0, z: 0.6 }, { x: -3.2, z: 0.2 },
];
const MED_HUBS = [
  { x: 9.2, z: 5.5 }, { x: 12.8, z: 5.8 }, { x: 11.0, z: 7.6 },
  { x: 7.5, z: 0.8 }, { x: 3.5, z: -0.4 },
];
const ADM_HUBS = [
  { x: 0.2, z: 5.2 }, { x: 3.0, z: 5.2 }, { x: 1.5, z: 7.4 },
  { x: 1.5, z: 1.2 },
];
const CORRIDOR_HUBS = [
  { x: -13.0, z: -0.6 }, { x: -8.5, z: -0.4 }, { x: -4.0, z: -0.7 },
  { x: 0.5, z: -0.5 }, { x: 5.0, z: -0.6 }, { x: 8.8, z: -0.3 },
];

// ─── Choreography Index ───────────────────────────────────────────────────────

const BUCKET_S = 300;        // 5-minute time buckets
const SHIFT_PAD_S = 5_400;   // ±90m around a contact counts as "on shift"
const LIVE_HALF_WIN_S = 90;  // ±90s window so 20s greetings read clearly

export interface PersonSpan {
  firstSeen: number;
  lastSeen: number;
}

export interface WardChoreography {
  /** Patient personId → assigned bed index (0..17) */
  patientBed: Map<number, number>;
  /** Peak concurrent patients assigned to unique beds */
  maxConcurrentBeds: number;
  /** First & last contact timestamp per person */
  spans: Map<number, PersonSpan>;
  /** Sorted contact start timestamps per person (for O(log N) shift-presence checks) */
  personTimes: Map<number, number[]>;
  /** 5-minute buckets → contacts overlapping that bucket */
  buckets: Map<number, Contact[]>;
  /** Deterministic idle home anchor per person */
  homePos: Map<number, { x: number; z: number }>;
}

export interface CharacterPose {
  id: number;
  role: Role;
  x: number;
  z: number;
  facing: number;
  visible: boolean;
  /** True if currently in a face-to-face contact at viewT */
  interacting: boolean;
  /** True if seated/resting in a patient bed */
  inBed: boolean;
  /** Bed orientation (radians) when inBed is true */
  bedRotY?: number;
  /** True if currently inside the quarantine room */
  quarantined: boolean;
}

export interface LiveContactPair {
  a: number;
  b: number;
  durationS: number;
  midX: number;
  midZ: number;
}

export interface WardFrame {
  poses: Map<number, CharacterPose>;
  activePairs: LiveContactPair[];
  visibleCount: number;
}

/** Deterministic integer hash for stable zone offsets. */
function hashPair(a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return Math.abs(((lo * 2654435761) ^ (hi * 2246822519)) | 0);
}

/** Binary search: does sorted array `ts` have any value in `[lo, hi]`? */
function hasTimestampInRange(ts: number[], lo: number, hi: number): boolean {
  let l = 0;
  let r = ts.length;
  while (l < r) {
    const m = (l + r) >>> 1;
    if (ts[m] < lo) l = m + 1;
    else r = m;
  }
  return l < ts.length && ts[l] <= hi;
}

/**
 * Build the choreography index once on ward load.
 * Runs in <15ms for the full 14,037-episode Lyon dataset.
 */
export function buildChoreography(ward: Ward): WardChoreography {
  const spans = new Map<number, PersonSpan>();
  const personTimes = new Map<number, number[]>();
  const buckets = new Map<number, Contact[]>();

  for (const p of ward.people) {
    personTimes.set(p.id, []);
  }

  for (const c of ward.contacts) {
    for (const id of [c.a, c.b]) {
      personTimes.get(id)?.push(c.start);
      const sp = spans.get(id);
      if (!sp) spans.set(id, { firstSeen: c.start, lastSeen: c.end });
      else {
        if (c.start < sp.firstSeen) sp.firstSeen = c.start;
        if (c.end > sp.lastSeen) sp.lastSeen = c.end;
      }
    }

    const b0 = Math.floor((c.start - LIVE_HALF_WIN_S) / BUCKET_S);
    const b1 = Math.floor((c.end + LIVE_HALF_WIN_S) / BUCKET_S);
    for (let b = b0; b <= b1; b++) {
      let arr = buckets.get(b);
      if (!arr) { arr = []; buckets.set(b, arr); }
      arr.push(c);
    }
  }

  for (const ts of personTimes.values()) ts.sort((a, b) => a - b);

  // Greedy interval coloring for PAT → 18 beds
  const patients = ward.people
    .filter(p => p.role === "PAT")
    .sort((a, b) => (spans.get(a.id)?.firstSeen ?? 0) - (spans.get(b.id)?.firstSeen ?? 0));

  const bedFreeAt = new Array<number>(BEDS.length).fill(-Infinity);
  const patientBed = new Map<number, number>();
  let maxUsedBed = 0;

  for (const pat of patients) {
    const sp = spans.get(pat.id) ?? { firstSeen: 0, lastSeen: 0 };
    let chosen = -1;
    for (let i = 0; i < BEDS.length; i++) {
      if (bedFreeAt[i] <= sp.firstSeen) {
        chosen = i;
        break;
      }
    }
    if (chosen === -1) {
      // Fallback: earliest-freeing bed
      chosen = 0;
      for (let i = 1; i < BEDS.length; i++) {
        if (bedFreeAt[i] < bedFreeAt[chosen]) chosen = i;
      }
    }
    patientBed.set(pat.id, chosen);
    bedFreeAt[chosen] = sp.lastSeen + 600;
    if (chosen + 1 > maxUsedBed) maxUsedBed = chosen + 1;
  }

  // Deterministic home positions per role
  const homePos = new Map<number, { x: number; z: number }>();
  const byRole = new Map<Role, Person[]>();
  for (const p of ward.people) {
    const list = byRole.get(p.role) ?? [];
    list.push(p);
    byRole.set(p.role, list);
  }

  for (const [role, list] of byRole) {
    list.sort((a, b) => a.id - b.id);
    list.forEach((p, idx) => {
      if (role === "PAT") {
        const bed = BEDS[patientBed.get(p.id) ?? 0];
        homePos.set(p.id, { x: bed.x, z: bed.z });
      } else if (role === "NUR") {
        // Spread around Nurse Station
        const cols = 6;
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        homePos.set(p.id, {
          x: -14.2 + col * 1.9 + ((p.id % 3) - 1) * 0.25,
          z: 4.6 + (row % 3) * 1.5,
        });
      } else if (role === "MED") {
        // Spread inside Doctors' Lounge
        const cols = 4;
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        homePos.set(p.id, {
          x: 7.8 + col * 2.1,
          z: 4.5 + (row % 3) * 1.6,
        });
      } else {
        // ADM at Reception
        const cols = 4;
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        homePos.set(p.id, {
          x: -1.2 + col * 1.8,
          z: 4.8 + (row % 2) * 2.1,
        });
      }
    });
  }

  return {
    patientBed,
    maxConcurrentBeds: maxUsedBed,
    spans,
    personTimes,
    buckets,
    homePos,
  };
}

/**
 * Compute character poses & active contact pairs for a single timestamp `viewT`.
 */
export function computeWardFrame(
  ward: Ward,
  choreo: WardChoreography,
  viewT: number,
  quarantined: Map<number, number>,
  pinnedVisible: Set<number>,
): WardFrame {
  // 1. Identify who is quarantined AT viewT
  const isQuarantinedAt = (id: number): boolean => {
    const qT = quarantined.get(id);
    return qT !== undefined && qT <= viewT;
  };

  // Ordered quarantine list for stable isolation-room slots
  const activeQuarantined = [...quarantined.entries()]
    .filter(([, qT]) => qT <= viewT)
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id);
  const qSlotOf = new Map<number, number>();
  activeQuarantined.forEach((id, i) => qSlotOf.set(id, i % QUARANTINE_SLOTS.length));

  // 2. Lookup active contacts overlapping [viewT - LIVE_HALF_WIN_S, viewT + LIVE_HALF_WIN_S]
  const bucket = choreo.buckets.get(Math.floor(viewT / BUCKET_S)) ?? [];
  const activeMap = new Map<string, Contact>();
  for (const c of bucket) {
    if (c.end < viewT - LIVE_HALF_WIN_S || c.start > viewT + LIVE_HALF_WIN_S) continue;
    // Quarantined people cannot interact with others!
    if (isQuarantinedAt(c.a) || isQuarantinedAt(c.b)) continue;
    const key = c.a < c.b ? `${c.a}-${c.b}` : `${c.b}-${c.a}`;
    const prev = activeMap.get(key);
    if (!prev || c.duration_s > prev.duration_s) activeMap.set(key, c);
  }
  const activeContacts = [...activeMap.values()];

  // 3. Build connected components of active contacts so clusters meet cleanly
  const adj = new Map<number, number[]>();
  for (const c of activeContacts) {
    let la = adj.get(c.a); if (!la) { la = []; adj.set(c.a, la); } la.push(c.b);
    let lb = adj.get(c.b); if (!lb) { lb = []; adj.set(c.b, lb); } lb.push(c.a);
  }

  const visited = new Set<number>();
  const clusterPose = new Map<number, { x: number; z: number; facing: number; inBed: boolean; bedRotY?: number }>();

  for (const startId of adj.keys()) {
    if (visited.has(startId)) continue;
    const members: number[] = [];
    const stack = [startId];
    visited.add(startId);
    while (stack.length) {
      const u = stack.pop()!;
      members.push(u);
      for (const v of adj.get(u) ?? []) {
        if (!visited.has(v)) { visited.add(v); stack.push(v); }
      }
    }
    members.sort((a, b) => a - b);

    // Check if any member is a patient → anchor at their bedside!
    const patId = members.find(id => ward.byId.get(id)?.role === "PAT");
    if (patId !== undefined) {
      const bed = BEDS[choreo.patientBed.get(patId) ?? 0];
      clusterPose.set(patId, {
        x: bed.x,
        z: bed.z,
        facing: Math.atan2(bed.visitorX - bed.x, bed.visitorZ - bed.z),
        inBed: true,
        bedRotY: bed.rotY,
      });
      const visitors = members.filter(id => id !== patId);
      visitors.forEach((vid, idx) => {
        if (idx < 2) {
          // First two visitors stand right beside the patient bed
          const side = visitors.length === 1 ? 0 : idx === 0 ? -0.55 : 0.55;
          const vx = bed.visitorX + side * 0.75;
          const vz = bed.visitorZ + (idx === 1 ? 0.35 : 0);
          clusterPose.set(vid, {
            x: vx,
            z: vz,
            facing: Math.atan2(bed.x - vx, bed.z - vz),
            inBed: false,
          });
        } else {
          // Additional staff in a handover/rounds group spread smoothly along the corridor outside
          const extraIdx = idx - 2;
          const extraN = visitors.length - 2;
          const spreadX = (extraIdx - (extraN - 1) / 2) * 1.05;
          const vx = Math.max(-15.2, Math.min(9.5, bed.visitorX + spreadX));
          const vz = -1.25 + (extraIdx % 2) * 0.85;
          clusterPose.set(vid, {
            x: vx,
            z: vz,
            facing: Math.atan2(bed.x - vx, bed.z - vz),
            inBed: false,
          });
        }
      });
      continue;
    }

    // Staff-only cluster: choose role-smart meeting hub
    const roles = members.map(id => ward.byId.get(id)?.role ?? "NUR");
    const h = hashPair(members[0], members[members.length - 1]);
    let hub: { x: number; z: number };
    if (roles.every(r => r === "MED")) hub = MED_HUBS[h % MED_HUBS.length];
    else if (roles.includes("ADM")) hub = ADM_HUBS[h % ADM_HUBS.length];
    else if (roles.every(r => r === "NUR")) hub = NURSE_HUBS[h % NURSE_HUBS.length];
    else hub = CORRIDOR_HUBS[h % CORRIDOR_HUBS.length];

    const radius = members.length <= 2 ? 0.68 : Math.min(1.35, 0.52 + members.length * 0.16);
    members.forEach((id, idx) => {
      const theta = (idx / members.length) * Math.PI * 2 + (h % 6) * 0.3;
      const x = hub.x + Math.cos(theta) * radius;
      const z = hub.z + Math.sin(theta) * radius;
      clusterPose.set(id, {
        x,
        z,
        facing: Math.atan2(hub.x - x, hub.z - z),
        inBed: false,
      });
    });
  }

  // 4. Assemble poses for all 75 people (visible flag controls shift presence)
  const poses = new Map<number, CharacterPose>();
  let visibleCount = 0;

  for (const p of ward.people) {
    const isQ = isQuarantinedAt(p.id);
    const inCluster = clusterPose.get(p.id);
    const ts = choreo.personTimes.get(p.id) ?? [];
    const span = choreo.spans.get(p.id);

    let visible = isQ || !!inCluster || pinnedVisible.has(p.id);
    if (!visible) {
      if (p.role === "PAT") {
        visible = !!span && viewT >= span.firstSeen - 3600 && viewT <= span.lastSeen + 3600;
      } else {
        visible = hasTimestampInRange(ts, viewT - SHIFT_PAD_S, viewT + SHIFT_PAD_S);
      }
    }

    if (visible) visibleCount++;

    if (isQ) {
      const slot = QUARANTINE_SLOTS[qSlotOf.get(p.id) ?? 0];
      poses.set(p.id, {
        id: p.id,
        role: p.role,
        x: slot.x,
        z: slot.z,
        facing: 0,
        visible: true,
        interacting: false,
        inBed: false,
        quarantined: true,
      });
    } else if (inCluster) {
      poses.set(p.id, {
        id: p.id,
        role: p.role,
        x: inCluster.x,
        z: inCluster.z,
        facing: inCluster.facing,
        visible: true,
        interacting: true,
        inBed: inCluster.inBed,
        bedRotY: inCluster.bedRotY,
        quarantined: false,
      });
    } else {
      const home = choreo.homePos.get(p.id) ?? WARD_BOUNDS.entrance;
      const patBed = p.role === "PAT" ? BEDS[choreo.patientBed.get(p.id) ?? 0] : undefined;
      poses.set(p.id, {
        id: p.id,
        role: p.role,
        x: visible ? home.x : WARD_BOUNDS.entrance.x,
        z: visible ? home.z : WARD_BOUNDS.entrance.z,
        facing: patBed ? patBed.rotY : 0,
        visible,
        interacting: false,
        inBed: p.role === "PAT",
        bedRotY: patBed?.rotY,
        quarantined: false,
      });
    }
  }

  // 5. Build active pair midpoints for ground halos
  const activePairs: LiveContactPair[] = activeContacts.map(c => {
    const pa = poses.get(c.a)!;
    const pb = poses.get(c.b)!;
    return {
      a: c.a,
      b: c.b,
      durationS: c.duration_s,
      midX: (pa.x + pb.x) / 2,
      midZ: (pa.z + pb.z) / 2,
    };
  });

  return { poses, activePairs, visibleCount };
}
