/**
 * game.ts — Pure Live Shift Commander state machine.
 *
 * Includes:
 *   - Mission catalogue builder (curated ob-1..ob-5 + custom Patient Zero outbreaks)
 *   - Deterministic in-browser SIR simulator (for Custom Outbreak sandbox mode)
 *   - Two-clock Live Shift Commander transitions (`liveT` vs `viewT`)
 *   - Multi-hop Relate Graph Trace overlay support (Hop 1 solid, Hop 2–3 indirect)
 *   - Clinical "Test & Isolate" CSV exporter
 *   - Timeline pruning & Direct-Only Policy baseline benchmark
 */
import type {
  AlertEvent,
  CypherLogEntry,
  GameState,
  InfectedEdge,
  MissionMeta,
  Outbreak,
  PolicyBenchmark,
  QuarantineInterval,
  SwabStatus,
  TimelineOutcomes,
  TraceRibbon,
  Ward,
  WardHealth,
} from "./types.js";
import { ROLE_LABEL, fmtShort, fmtTime, personLabel } from "./fmt.js";
import { TUTORIAL_OUTBREAK_ID, TUT_FIRST_PAT } from "./tutorial.js";
import { MEGA_OUTBREAK_ID } from "./megaWard.js";

// ─── Constants ────────────────────────────────────────────────────────────────

export const LATENT_S = 36_000;   // 10 h incubation before contagious
export const TOTAL_S  = 347_640;  // dataset end timestamp

export const SPEEDS = [
  { label: "0.5x", secsPerRealSec: 45 },
  { label: "1x",   secsPerRealSec: 90 },
  { label: "2x",   secsPerRealSec: 180 },
  { label: "4x",   secsPerRealSec: 360 },
] as const;

export const DEFAULT_SPEED = SPEEDS[2].secsPerRealSec;
export const AVERTED_PER_BED_REWARD = 3;

// ─── Deterministic in-browser SIR simulator (Custom Patient Zero Sandbox) ─────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Run a deterministic time-respecting SIR outbreak from any chosen Patient Zero
 * on the real Lyon hospital contact network. If the chosen seed/t0 yields < 3
 * secondary cases, tries higher infectivity / earlier shift contact automatically
 * so the player always gets a fun, playable custom outbreak.
 */
export function simulateCustomOutbreak(
  ward: Ward,
  originId: number,
  t0: number,
  beta = 0.28,
  seed = 42,
): { outbreak: Outbreak; edges: InfectedEdge[] } {
  const runOnce = (startT: number, b: number, s: number) => {
    const rng = mulberry32(s);
    const infected = new Map<number, number>([[originId, startT]]);
    const edges: InfectedEdge[] = [];
    // Simple min-priority queue sorted by contagious timestamp
    const queue: { tContagious: number; id: number }[] = [{ tContagious: startT + LATENT_S, id: originId }];

    while (queue.length > 0) {
      queue.sort((x, y) => x.tContagious - y.tContagious);
      const { tContagious, id } = queue.shift()!;
      for (const c of ward.adj.get(id) ?? []) {
        if (c.start > TOTAL_S) break;
        if (c.start < tContagious) continue;
        const other = c.a === id ? c.b : c.a;
        if (infected.has(other)) continue;
        if (rng() < b) {
          infected.set(other, c.start);
          edges.push({
            outbreak: "custom",
            from: id,
            to: other,
            t: c.start,
            via_start: c.start,
            via_end: c.end,
          });
          queue.push({ tContagious: c.start + LATENT_S, id: other });
        }
      }
    }
    return edges;
  };

  // Try requested params first; if person wasn't active after t0, auto-bump seed/t0 gently
  let bestEdges = runOnce(t0, beta, seed);
  let chosenT0 = t0;
  let chosenBeta = beta;
  let chosenSeed = seed;

  if (bestEdges.length < 3) {
    const contacts = ward.adj.get(originId) ?? [];
    const firstActive = contacts.length > 0 ? Math.max(0, contacts[0].start - LATENT_S - 600) : 0;
    const candidates: [number, number, number][] = [
      [t0, Math.min(0.65, beta + 0.2), seed + 1],
      [firstActive, beta, seed + 2],
      [firstActive, Math.min(0.75, beta + 0.25), seed + 3],
      [firstActive, 0.9, seed + 4],
    ];
    for (const [ct, cb, cs] of candidates) {
      const e = runOnce(ct, cb, cs);
      if (e.length > bestEdges.length) {
        bestEdges = e;
        chosenT0 = ct;
        chosenBeta = cb;
        chosenSeed = cs;
      }
      if (bestEdges.length >= 6) break;
    }
  }

  const obId = `custom-${originId}-${chosenSeed}`;
  const edges = bestEdges
    .sort((a, b) => a.t - b.t)
    .map(e => ({ ...e, outbreak: obId }));

  const outbreak: Outbreak = {
    id: obId,
    origin: originId,
    t0: chosenT0,
    infected_count: edges.length,
    beta: chosenBeta,
    seed: chosenSeed,
  };
  return { outbreak, edges };
}

// ─── Mission catalogue (derived from real outbreak trees in ward.rl) ──────────

const MISSION_COPY: Record<string, { title: string; subtitle: string; difficulty: MissionMeta["difficulty"] }> = {
  "ob-1": {
    title: "Case 01 · Evening Rounds",
    subtitle: "A sudden evening fever in the ward. Trace backward to stop the shift surge.",
    difficulty: "Intro",
  },
  "ob-2": {
    title: "Case 02 · The Twin Hubs",
    subtitle: "Two physicians are on shift across days 3–4. Cut the root before wave two.",
    difficulty: "Tactical",
  },
  "ob-3": {
    title: "Case 03 · Silent Carrier",
    subtitle: "A patient tests positive early—trace forward to catch an incubating nurse.",
    difficulty: "Tactical",
  },
  "ob-4": {
    title: "Case 04 · Front Desk Chain",
    subtitle: "Dual-branch spread radiating from reception. Backward + forward tracing required.",
    difficulty: "Hard",
  },
  "ob-5": {
    title: "Case 05 · Night Shift Surge",
    subtitle: "Multiple staff crossed paths—use contact duration clues to isolate the true source.",
    difficulty: "Hard",
  },
};

export function buildMissionMeta(outbreak: Outbreak, ward: Ward): MissionMeta {
  if (outbreak.id === TUTORIAL_OUTBREAK_ID) {
    const firstAlertT = 19 * 3_600 + 15 * 60; // D1 19:15
    return {
      id: TUTORIAL_OUTBREAK_ID,
      title: "Tutorial · Training Ward",
      subtitle: "7-person synthetic shift — learn Trace, Swab, and Quarantine in 60 seconds.",
      difficulty: "Intro",
      startT: firstAlertT,
      minViewT: 8 * 3_600,
      endT: 20 * 3_600 + 25 * 60,
      firstAlertPerson: TUT_FIRST_PAT,
      firstAlertT,
      detectDelay: 43_200,
      budgets: { swabs: 4, quarantines: 2, traces: 3 },
    };
  }

  if (outbreak.id === MEGA_OUTBREAK_ID) {
    const firstAlertT = 10 * 3_600 + 15 * 60; // D1 10:15
    return {
      id: MEGA_OUTBREAK_ID,
      title: "Metro General · 3-Source Surge",
      subtitle: "32-person 2-day hospital surge — 3 independent outbreak sources across ER, Bays & Reception!",
      difficulty: "Hard",
      startT: 9 * 3_600 + 50 * 60,
      minViewT: 8 * 3_600,
      endT: 86_400 + 16 * 3_600,
      firstAlertPerson: 5002,
      firstAlertT,
      detectDelay: 5_400, // 1.5h symptom lag
      budgets: { swabs: 10, quarantines: 4, traces: 6 },
    };
  }

  const obEdges = [...(ward.truth.get(outbreak.id)?.values() ?? [])].sort((a, b) => a.t - b.t);
  const firstEdge = obEdges[0];
  const lastEdge  = obEdges[obEdges.length - 1];
  const span = firstEdge && lastEdge ? lastEdge.t - firstEdge.t : 14_400;
  const isLongWave = span > 40_000;

  const isForwardLead = outbreak.id === "ob-3";
  const firstAlertPerson = isForwardLead || !firstEdge ? outbreak.origin : firstEdge.to;
  const firstAlertT = firstEdge
    ? Math.min(TOTAL_S - 600, firstEdge.t + (isLongWave ? 1_800 : 900))
    : Math.min(TOTAL_S - 600, outbreak.t0 + 1_800);

  const startT = Math.max(0, firstAlertT - 360);
  const minViewT = Math.max(0, firstAlertT - 28_800);
  const endT = Math.min(TOTAL_S, (lastEdge?.t ?? TOTAL_S) + 2_400);
  const detectDelay = isLongWave ? 21_600 : 1_800;

  const childCount = new Map<number, number>();
  for (const e of obEdges) childCount.set(e.from, (childCount.get(e.from) ?? 0) + 1);
  const hubs = [...childCount.values()].filter(c => c >= 2).length;

  const originPerson = ward.byId.get(outbreak.origin);
  const isCustom = outbreak.id.startsWith("custom-");
  const copy = MISSION_COPY[outbreak.id] ?? {
    title: isCustom && originPerson
      ? `Custom · ${ROLE_LABEL[originPerson.role]} #${outbreak.origin} Zero`
      : `Case · ${outbreak.id.toUpperCase()}`,
    subtitle: isCustom
      ? `Live sandbox simulation (${obEdges.length} secondary cases) — trace & contain!`
      : "Investigate contacts and isolate the transmission hub.",
    difficulty: isCustom ? ("Custom" as const) : ("Tactical" as const),
  };

  return {
    id: outbreak.id,
    title: copy.title,
    subtitle: copy.subtitle,
    difficulty: copy.difficulty,
    startT,
    minViewT,
    endT,
    firstAlertPerson,
    firstAlertT,
    detectDelay,
    budgets: {
      swabs: 8,
      quarantines: hubs >= 2 ? 4 : 3,
      traces: 5,
    },
  };
}

export function buildMissionCatalogue(ward: Ward): MissionMeta[] {
  return ward.outbreaks
    .filter(ob => !ob.id.startsWith("custom-") && ob.id !== TUTORIAL_OUTBREAK_ID)
    .map(ob => buildMissionMeta(ob, ward));
}

// ─── Initial state ────────────────────────────────────────────────────────────

let invCounter = 1;

export function initialState(outbreak: Outbreak, ward: Ward): GameState {
  const mission = buildMissionMeta(outbreak, ward);
  const investigationId = `inv-${outbreak.id}-${invCounter++}`;
  const isTut = outbreak.id === TUTORIAL_OUTBREAK_ID;
  const detected = new Map<number, number>();
  const alerts: AlertEvent[] = [];

  if (isTut) {
    detected.set(mission.firstAlertPerson, mission.firstAlertT);
    alerts.push({
      id: `pos-${mission.firstAlertPerson}-${mission.firstAlertT}`,
      t: mission.firstAlertT,
      personId: mission.firstAlertPerson,
      kind: "positive",
      message: `Patient #${mission.firstAlertPerson} tested POSITIVE (${fmtShort(mission.firstAlertT)})`,
    });
  }

  return {
    outbreak,
    mission,
    investigationId,
    liveT: mission.startT,
    viewT: mission.startT,
    paused: isTut,
    speed: DEFAULT_SPEED,
    activeTool: null,
    budget: { ...mission.budgets },
    detected,
    feverAlerts: new Map(),
    swabbed: new Map(),
    quarantined: new Map(),
    quarantineLog: [],
    traceOverlay: null,
    queryHighlights: new Set(),
    poppedAverted: new Set(),
    avertedRewardsClaimed: 0,
    alerts,
    banner: {
      text: isTut
        ? "Step 1/4: Click Relate Graph Trace [3], then click Patient #9003."
        : "Monitoring live ward shift… awaiting lab alerts.",
      tone: isTut ? "alert" : "info",
    },
    over: false,
    replayMode: false,
    lastCypher: null,
    lastRefreshDay: Math.floor(mission.startT / 86_400),
    dayHandoff: null,
  };
}

// ─── Timeline simulation (pruning outbreak tree by quarantines) ───────────────

export function edgeKey(e: InfectedEdge): string {
  return `${e.from}-${e.to}`;
}

/** True if personId was inside Isolation at timestamp t (using full interval history when provided). */
export function isIsolatedAt(
  personId: number,
  t: number,
  quarantined: Map<number, number>,
  quarantineLog?: QuarantineInterval[],
): boolean {
  if (quarantineLog !== undefined) {
    for (const iv of quarantineLog) {
      if (iv.personId === personId && iv.start <= t && (iv.end === null || t < iv.end)) {
        return true;
      }
    }
    return false;
  }
  const qTime = quarantined.get(personId);
  return qTime !== undefined && qTime <= t;
}

export function computeTimelineOutcomes(
  ward: Ward,
  outbreak: Outbreak,
  quarantined: Map<number, number>,
  quarantineLog?: QuarantineInterval[],
): TimelineOutcomes {
  const obEdges = [...(ward.truth.get(outbreak.id)?.values() ?? [])].sort((a, b) => a.t - b.t);
  const infectedAt = new Map<number, number>([[outbreak.origin, outbreak.t0]]);
  for (const extra of outbreak.extraOrigins ?? []) {
    if (!infectedAt.has(extra.id)) infectedAt.set(extra.id, extra.t0);
  }
  const activeEdges: InfectedEdge[] = [];
  const avertedEdges: InfectedEdge[] = [];
  const avertedPeople = new Set<number>();

  for (const edge of obEdges) {
    const infectorTime = infectedAt.get(edge.from);
    const infectorIsolated = isIsolatedAt(edge.from, edge.t, quarantined, quarantineLog);
    const recipientIsolated = isIsolatedAt(edge.to, edge.t, quarantined, quarantineLog);
    const edgeBlocked = infectorTime === undefined || infectorIsolated || recipientIsolated;

    if (edgeBlocked) {
      avertedEdges.push(edge);
      avertedPeople.add(edge.to);
    } else {
      activeEdges.push(edge);
      infectedAt.set(edge.to, edge.t);
    }
  }

  return { activeEdges, avertedEdges, infectedAt, avertedPeople };
}

export function computeDirectOnlyBaseline(
  ward: Ward,
  outbreak: Outbreak,
  mission: MissionMeta,
): { cases: number; quarantined: number } {
  const obEdges = [...(ward.truth.get(outbreak.id)?.values() ?? [])].sort((a, b) => a.t - b.t);
  const badgeQuarantined = new Map<number, number>();
  const REPORT_LAG_S = 3_600;
  const MAX_ISOLATIONS = 6;

  for (let pass = 0; pass < 4; pass++) {
    const outcomes = computeTimelineOutcomes(ward, outbreak, badgeQuarantined);
    const detections: { id: number; t: number }[] = [
      { id: mission.firstAlertPerson, t: mission.firstAlertT },
    ];
    for (const e of outcomes.activeEdges) {
      if (e.to !== mission.firstAlertPerson) {
        detections.push({ id: e.to, t: e.t + mission.detectDelay });
      }
    }
    detections.sort((a, b) => a.t - b.t);

    let changed = false;
    for (const det of detections) {
      if (badgeQuarantined.size >= MAX_ISOLATIONS) break;
      const actT = det.t + REPORT_LAG_S;
      if (actT > mission.endT) continue;

      if (!badgeQuarantined.has(det.id)) {
        badgeQuarantined.set(det.id, actT);
        changed = true;
      }

      const durByPartner = new Map<number, number>();
      for (const c of ward.adj.get(det.id) ?? []) {
        if (c.start > det.t || c.end < det.t - 86_400) continue;
        const other = c.a === det.id ? c.b : c.a;
        durByPartner.set(other, (durByPartner.get(other) ?? 0) + c.duration_s);
      }
      const topDirect = [...durByPartner.entries()]
        .filter(([, dur]) => dur >= 60)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2);

      for (const [partnerId] of topDirect) {
        if (badgeQuarantined.size >= MAX_ISOLATIONS) break;
        if (!badgeQuarantined.has(partnerId)) {
          badgeQuarantined.set(partnerId, actT);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const finalOut = computeTimelineOutcomes(ward, outbreak, badgeQuarantined);
  const cases = Math.min(obEdges.length + 1, finalOut.infectedAt.size);
  return { cases, quarantined: badgeQuarantined.size };
}

// ─── Derived queries & clinical status ────────────────────────────────────────

export function clinicalStatusAt(infectedAt: number | null, t: number): SwabStatus {
  if (infectedAt === null || infectedAt > t) return "clean";
  return t >= infectedAt + LATENT_S ? "contagious" : "incubating";
}

export function knownPositives(state: GameState): Map<number, number> {
  const res = new Map<number, number>();
  for (const [id, t] of state.detected) res.set(id, t);
  for (const [id, rec] of state.swabbed) {
    if (rec.status !== "clean" && !res.has(id)) {
      res.set(id, rec.atT);
    }
  }
  return res;
}

/** True when player's quarantines have blocked every remaining future transmission & alert. */
export function isOutbreakContained(state: GameState, ward: Ward): boolean {
  if (state.over || state.quarantineLog.length === 0) return false;
  const { mission, outbreak, liveT, quarantined, quarantineLog, detected, swabbed } = state;
  if (!detected.has(mission.firstAlertPerson) && mission.firstAlertT > liveT) return false;
  const outcomes = computeTimelineOutcomes(ward, outbreak, quarantined, quarantineLog);
  for (const e of outcomes.activeEdges) {
    if (e.t > liveT) return false;
    if (
      e.to !== mission.firstAlertPerson &&
      !detected.has(e.to) &&
      !quarantined.has(e.to) &&
      !swabbed.has(e.to) &&
      e.t + mission.detectDelay > liveT
    ) {
      return false;
    }
  }
  return true;
}

/** Deterministic non-outbreak "Suspected Fever" scares on multi-day shifts (reward swabbing!). */
export function scheduledFeverScares(
  mission: MissionMeta,
  outbreak: Outbreak,
  ward: Ward,
): { id: number; t: number }[] {
  if (mission.id === TUTORIAL_OUTBREAK_ID || mission.endT - mission.startT <= 36_000) return [];
  const trueInfected = new Set<number>([outbreak.origin, ...(outbreak.extraOrigins ?? []).map(o => o.id)]);
  for (const e of ward.truth.get(outbreak.id)?.values() ?? []) {
    trueInfected.add(e.from);
    trueInfected.add(e.to);
  }
  const candidates: { id: number; score: number }[] = [];
  for (const p of ward.people) {
    if (trueInfected.has(p.id)) continue;
    let cCount = 0;
    for (const c of ward.adj.get(p.id) ?? []) {
      if (c.start >= mission.minViewT && c.start <= mission.endT) cCount++;
    }
    if (cCount > 0) candidates.push({ id: p.id, score: cCount });
  }
  candidates.sort((a, b) => (b.score - a.score) || (a.id - b.id));
  const offsets = [16_200, 50_400]; // +4.5h and +14h after first alert
  const res: { id: number; t: number }[] = [];
  for (let i = 0; i < Math.min(2, candidates.length); i++) {
    const t = mission.firstAlertT + offsets[i];
    if (t < mission.endT - 3_600) res.push({ id: candidates[i].id, t });
  }
  return res;
}

export function nextEventTime(state: GameState, ward: Ward): number {
  const { mission, outbreak, liveT, quarantined, quarantineLog, detected, swabbed, feverAlerts, poppedAverted } = state;
  const outcomes = computeTimelineOutcomes(ward, outbreak, quarantined, quarantineLog);
  let nextT = mission.endT;

  if (!detected.has(mission.firstAlertPerson) && mission.firstAlertT > liveT) {
    nextT = Math.min(nextT, mission.firstAlertT);
  }
  for (const e of outcomes.activeEdges) {
    if (e.to === mission.firstAlertPerson) continue;
    const detT = e.t + mission.detectDelay;
    if (!detected.has(e.to) && detT > liveT && detT < nextT) {
      nextT = detT;
    }
  }
  for (const e of outcomes.avertedEdges) {
    if (!poppedAverted.has(edgeKey(e)) && e.t > liveT && e.t < nextT) {
      nextT = e.t;
    }
  }
  if (!isOutbreakContained(state, ward)) {
    for (const sc of scheduledFeverScares(mission, outbreak, ward)) {
      if (
        sc.t > liveT &&
        sc.t < nextT &&
        !feverAlerts.has(sc.id) &&
        !swabbed.has(sc.id) &&
        !quarantined.has(sc.id) &&
        !detected.has(sc.id)
      ) {
        nextT = sc.t;
      }
    }
  }
  const nextMidnight = (state.lastRefreshDay + 1) * 86_400;
  if (nextMidnight > liveT && nextMidnight < nextT && nextMidnight < mission.endT) {
    nextT = nextMidnight;
  }
  return nextT;
}

// ─── State transitions ────────────────────────────────────────────────────────

function pushAlert(alerts: AlertEvent[], evt: AlertEvent): AlertEvent[] {
  return [evt, ...alerts].slice(0, 8);
}

export function dismissDayHandoff(state: GameState): GameState {
  if (!state.dayHandoff) return state;
  return {
    ...state,
    dayHandoff: null,
    paused: false,
    viewT: state.liveT,
    banner: {
      text: `Day ${state.dayHandoff.day} shift active — monitoring ward contacts.`,
      tone: "info",
    },
  };
}

export function advanceClock(
  state: GameState,
  ward: Ward,
  deltaSimS: number,
): GameState {
  if (state.over || state.paused || deltaSimS <= 0) return state;

  const { mission, outbreak } = state;
  const wasFollowingLive = Math.abs(state.viewT - state.liveT) < 5;
  const targetT = Math.min(mission.endT, state.liveT + deltaSimS);
  const outcomes = computeTimelineOutcomes(ward, outbreak, state.quarantined, state.quarantineLog);

  let nextLiveT = targetT;
  let paused: boolean = state.paused;
  let detected = state.detected;
  let feverAlerts = state.feverAlerts;
  let poppedAverted = state.poppedAverted;
  let avertedRewardsClaimed = state.avertedRewardsClaimed;
  let alerts = state.alerts;
  let banner = state.banner;
  let budget = state.budget;
  let lastRefreshDay = state.lastRefreshDay;
  let dayHandoff = state.dayHandoff;
  let over = false;

  for (const e of outcomes.avertedEdges) {
    const key = edgeKey(e);
    if (!poppedAverted.has(key) && e.t <= targetT) {
      if (poppedAverted === state.poppedAverted) poppedAverted = new Set(state.poppedAverted);
      poppedAverted.add(key);
      const saved = ward.byId.get(e.to)!;
      alerts = pushAlert(alerts, {
        id: `av-${key}`,
        t: e.t,
        personId: e.to,
        kind: "averted",
        message: `Infection AVERTED: ${ROLE_LABEL[saved.role]} #${saved.id} stayed safe!`,
      });
    }
  }

  // Every 3 averted transmissions earns +1 Quarantine Bed (up to cap 6)
  const earnedMilestones = Math.floor(poppedAverted.size / AVERTED_PER_BED_REWARD);
  if (earnedMilestones > avertedRewardsClaimed) {
    const newlyEarned = earnedMilestones - avertedRewardsClaimed;
    avertedRewardsClaimed = earnedMilestones;
    const nextQuar = Math.min(6, budget.quarantines + newlyEarned);
    const added = nextQuar - budget.quarantines;
    if (added > 0) {
      budget = { ...budget, quarantines: nextQuar };
      alerts = pushAlert(alerts, {
        id: `qbonus-${earnedMilestones}`,
        t: targetT,
        personId: outbreak.origin,
        kind: "contained",
        message: `Bonus: +${added} Quarantine Bed (${earnedMilestones * AVERTED_PER_BED_REWARD} transmissions averted!)`,
      });
      banner = {
        text: `${earnedMilestones * AVERTED_PER_BED_REWARD} transmissions averted — unlocked +${added} Quarantine Bed!`,
        tone: "success",
      };
    }
  }

  const pendingAlerts: { id: number; t: number; isFirst: boolean }[] = [];
  if (!detected.has(mission.firstAlertPerson) && mission.firstAlertT <= targetT) {
    pendingAlerts.push({ id: mission.firstAlertPerson, t: mission.firstAlertT, isFirst: true });
  }
  for (const e of outcomes.activeEdges) {
    if (e.to === mission.firstAlertPerson) continue;
    const detT = e.t + mission.detectDelay;
    if (
      !detected.has(e.to) &&
      !state.quarantined.has(e.to) &&
      !state.swabbed.has(e.to) &&
      detT <= targetT
    ) {
      pendingAlerts.push({ id: e.to, t: detT, isFirst: false });
    }
  }
  pendingAlerts.sort((a, b) => a.t - b.t);

  const containedNow = isOutbreakContained(state, ward);
  const pendingFevers = containedNow
    ? []
    : scheduledFeverScares(mission, outbreak, ward).filter(
        sc =>
          sc.t > state.liveT &&
          sc.t <= targetT &&
          !feverAlerts.has(sc.id) &&
          !state.swabbed.has(sc.id) &&
          !state.quarantined.has(sc.id) &&
          !detected.has(sc.id),
      );

  const nextMidnight = (lastRefreshDay + 1) * 86_400;
  const crossedNewDay = nextMidnight <= targetT && nextMidnight < mission.endT;
  const firstAlertT = pendingAlerts.length > 0 ? pendingAlerts[0].t : Infinity;
  const firstFeverT = pendingFevers.length > 0 ? pendingFevers[0].t : Infinity;

  if (crossedNewDay && nextMidnight <= firstAlertT && nextMidnight <= firstFeverT) {
    const newDayIdx = lastRefreshDay + 1;
    nextLiveT = Math.max(state.liveT, nextMidnight);
    const nextSwabs = Math.min(10, budget.swabs + 2);
    const nextQuar  = Math.min(6, budget.quarantines + 1);
    const nextTrace = Math.min(6, budget.traces + 1);
    const swabsAdded  = nextSwabs - budget.swabs;
    const quarAdded   = nextQuar - budget.quarantines;
    const tracesAdded = nextTrace - budget.traces;
    budget = { swabs: nextSwabs, quarantines: nextQuar, traces: nextTrace };
    lastRefreshDay = newDayIdx;
    paused = true;
    dayHandoff = {
      day: newDayIdx + 1,
      swabsAdded,
      quarAdded,
      tracesAdded,
      detectedCount: detected.size,
      avertedCount: poppedAverted.size,
      isolatedCount: state.quarantined.size,
    };
    banner = {
      text: `Day ${newDayIdx + 1} Morning Shift Handoff — supplies refreshed!`,
      tone: "info",
    };
  } else if (firstAlertT <= firstFeverT && pendingAlerts.length > 0) {
    const first = pendingAlerts[0];
    nextLiveT = Math.max(state.liveT, first.t);
    detected = new Map(state.detected);
    detected.set(first.id, first.t);
    paused = true;
    const p = ward.byId.get(first.id)!;
    const hint = first.isFirst
      ? (mission.id === "ob-3"
        ? `Select Relate Graph Trace and click ${personLabel(p)} to find who they exposed.`
        : `Select Relate Graph Trace and click ${personLabel(p)} to trace 2-hop chains backward.`)
      : `New wave! ${personLabel(p)} just tested POSITIVE. Trace & isolate the carrier.`;
    banner = { text: hint, tone: "alert" };
    alerts = pushAlert(alerts, {
      id: `pos-${first.id}-${first.t}`,
      t: first.t,
      personId: first.id,
      kind: "positive",
      message: `${personLabel(p)} tested POSITIVE (${fmtShort(first.t)})`,
    });
  } else if (pendingFevers.length > 0) {
    const sc = pendingFevers[0];
    nextLiveT = Math.max(state.liveT, sc.t);
    feverAlerts = new Map(state.feverAlerts);
    feverAlerts.set(sc.id, sc.t);
    paused = true;
    const p = ward.byId.get(sc.id)!;
    banner = {
      text: `Suspected Fever: ${personLabel(p)} reported chills — Swab [1] before isolating (could be a false alarm)!`,
      tone: "alert",
    };
    alerts = pushAlert(alerts, {
      id: `fev-${sc.id}-${sc.t}`,
      t: sc.t,
      personId: sc.id,
      kind: "contained",
      message: `Suspected Fever: ${personLabel(p)} — swab to confirm`,
    });
  }

  if (nextLiveT >= mission.endT && !paused) {
    over = true;
    paused = true;
    if (outcomes.avertedEdges.length > 0) {
      poppedAverted = new Set(poppedAverted);
      for (const e of outcomes.avertedEdges) poppedAverted.add(edgeKey(e));
    }
    banner = {
      text: "Shift Replay Complete — review your Timeline Comparison scorecard!",
      tone: "success",
    };
  }

  return {
    ...state,
    liveT: nextLiveT,
    viewT: wasFollowingLive ? nextLiveT : Math.min(state.viewT, nextLiveT),
    paused,
    detected,
    feverAlerts,
    poppedAverted,
    avertedRewardsClaimed,
    alerts,
    banner,
    budget,
    lastRefreshDay,
    dayHandoff,
    over,
  };
}

export function setViewTime(state: GameState, targetViewT: number): GameState {
  const maxT = state.replayMode ? state.mission.endT : state.liveT;
  const clamped = Math.max(state.mission.minViewT, Math.min(maxT, targetViewT));
  return { ...state, viewT: clamped };
}

export function setActiveTool(state: GameState, tool: GameState["activeTool"]): GameState {
  if (state.over && !state.replayMode) return state;
  return { ...state, activeTool: state.activeTool === tool ? null : tool };
}

export function applySwab(
  state: GameState,
  ward: Ward,
  personId: number,
  infectedAtFromDb: number | null,
  cypherEntry: CypherLogEntry,
): GameState {
  if (state.over || state.budget.swabs <= 0) return state;
  const p = ward.byId.get(personId)!;
  if (state.detected.has(personId)) {
    return {
      ...state,
      activeTool: null,
      banner: {
        text: `${personLabel(p)} is already confirmed POSITIVE — no swab used! Run Relate Trace [3] instead.`,
        tone: "info",
      },
    };
  }
  const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined, state.quarantineLog);
  const actualInfAt = outcomes.infectedAt.has(personId)
    ? (infectedAtFromDb ?? outcomes.infectedAt.get(personId)!)
    : null;
  const status = clinicalStatusAt(actualInfAt, state.liveT);

  const swabbed = new Map(state.swabbed);
  swabbed.set(personId, { personId, status, atT: state.liveT, infectedAt: actualInfAt });

  const wasFeverScare = state.feverAlerts.has(personId);
  let feverAlerts = state.feverAlerts;
  if (wasFeverScare) {
    feverAlerts = new Map(state.feverAlerts);
    feverAlerts.delete(personId);
  }

  const msg =
    status === "clean"
      ? (wasFeverScare
        ? `False alarm! ${personLabel(p)} swabbed CLEAN — good call checking before isolating!`
        : `Swab ${personLabel(p)}: CLEAN at ${fmtShort(state.liveT)}.`)
      : status === "incubating"
        ? `Swab ${personLabel(p)}: INCUBATING! Isolate before they turn contagious!`
        : `Swab ${personLabel(p)}: CONTAGIOUS right now! Quarantine immediately!`;

  return {
    ...state,
    budget: { ...state.budget, swabs: state.budget.swabs - 1 },
    swabbed,
    feverAlerts,
    activeTool: null,
    banner: { text: msg, tone: status === "clean" ? (wasFeverScare ? "success" : "info") : "alert" },
    alerts: pushAlert(state.alerts, {
      id: `swab-${personId}-${state.liveT}`,
      t: state.liveT,
      personId,
      kind: status === "clean" ? "averted" : "positive",
      message: msg,
    }),
    lastCypher: cypherEntry,
  };
}

/** Compute live clinical ward health: active cases, healthy-staff isolation penalty, and crisis status. */
export function computeWardHealth(state: GameState, ward: Ward): WardHealth {
  const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined, state.quarantineLog);
  const confirmedPos = new Set<number>(state.detected.keys());
  for (const [id, rec] of state.swabbed) {
    if (rec.status !== "clean") confirmedPos.add(id);
  }
  const activeCases = confirmedPos.size;

  let cleanStaffIsolated = 0;
  for (const qId of state.quarantined.keys()) {
    const person = ward.byId.get(qId);
    if (!person || person.role === "PAT") continue;
    const isInfected = outcomes.infectedAt.has(qId) || state.detected.has(qId);
    if (!isInfected) cleanStaffIsolated++;
  }

  const staffingPct = Math.max(0, 100 - cleanStaffIsolated * 15);
  const infectedPct = Math.round((activeCases / Math.max(1, ward.people.length)) * 100);

  let status: WardHealth["status"] = "stable";
  if (state.collapsedReason || staffingPct <= 40) status = "collapsed";
  else if (staffingPct <= 55 || infectedPct >= 25) status = "critical";
  else if (staffingPct <= 85 || infectedPct >= 12) status = "strained";

  return { activeCases, cleanStaffIsolated, staffingPct, infectedPct, status };
}

/** Toggle active 3D trace overlay between Relate 2-Hop Temporal Graph and Flat 1-Hop Badge List. */
export function toggleTraceViewMode(state: GameState, mode?: "graph" | "flat"): GameState {
  if (!state.traceOverlay) return state;
  const nextMode = mode ?? (state.traceOverlay.viewMode === "flat" ? "graph" : "flat");
  const tr = state.traceOverlay;
  const bannerText =
    nextMode === "flat"
      ? "Flat 1-Hop Badge List view: sorted by recency only — ignores 10 h incubation & misses 2-hop chains."
      : "Relate 2-Hop Temporal Graph view: latency-aware chains ranked by multi-case overlap & exposure duration.";
  return {
    ...state,
    traceOverlay: { ...tr, viewMode: nextMode },
    banner: { text: bannerText, tone: nextMode === "flat" ? "alert" : "info" },
  };
}

/** Apply multi-hop Relate Graph Trace ribbons (plus optional Flat 1-Hop comparison ribbons). */
export function applyTraceRibbons(
  state: GameState,
  ward: Ward,
  anchorId: number,
  ribbons: TraceRibbon[],
  cypherEntry: CypherLogEntry,
  flatRibbons?: TraceRibbon[],
): GameState {
  if (state.over || state.budget.traces <= 0) return state;

  const topBack = ribbons.find(r => r.kind === "backward" && r.isTopSource)
    ?? ribbons.find(r => r.kind === "backward")
    ?? null;
  const hop2Count = ribbons.filter(r => r.hop >= 2).length;
  const anchor = ward.byId.get(anchorId)!;

  let msg: string;
  if (topBack) {
    const p = ward.byId.get(topBack.fromId)!;
    const hopNote = hop2Count > 0 ? ` (+${hop2Count} Hop-2 chain link${hop2Count > 1 ? "s" : ""})` : "";
    if (topBack.casesReached >= 2) {
      msg = `Multi-case hub: ${personLabel(p)} connects ${topBack.casesReached} positive cases${hopNote}. Swab [1] to confirm!`;
    } else {
      msg = `Top exposure suspect: ${personLabel(p)}${hopNote} — inspect contact timing & Swab [1] to verify!`;
    }
  } else {
    msg = `Exposed contacts traced from ${personLabel(anchor)} (${ribbons.length} link${ribbons.length === 1 ? "" : "s"}). Swab top contacts!`;
  }

  return {
    ...state,
    budget: { ...state.budget, traces: state.budget.traces - 1 },
    activeTool: null,
    traceOverlay: {
      anchorId,
      atT: state.liveT,
      ribbons,
      flatRibbons: flatRibbons ?? [],
      viewMode: "graph",
      topSourceId: topBack?.fromId ?? null,
      topSourceCases: topBack?.casesReached ?? 0,
      flatTopDecoyId: flatRibbons?.[0]?.fromId ?? null,
    },
    banner: { text: msg, tone: "info" },
    lastCypher: cypherEntry,
  };
}

export function applyQuarantine(
  state: GameState,
  ward: Ward,
  personId: number,
): GameState {
  if (state.over || state.budget.quarantines <= 0 || state.quarantined.has(personId)) return state;

  const quarantined = new Map(state.quarantined);
  quarantined.set(personId, state.liveT);
  const quarantineLog: QuarantineInterval[] = [
    ...state.quarantineLog,
    { personId, start: state.liveT, end: null },
  ];

  let feverAlerts = state.feverAlerts;
  if (feverAlerts.has(personId)) {
    feverAlerts = new Map(state.feverAlerts);
    feverAlerts.delete(personId);
  }

  const p = ward.byId.get(personId)!;
  const isTut = state.outbreak.id === TUTORIAL_OUTBREAK_ID;
  const draftState: GameState = {
    ...state,
    budget: { ...state.budget, quarantines: state.budget.quarantines - 1 },
    quarantined,
    quarantineLog,
    feverAlerts,
    activeTool: null,
  };
  const health = computeWardHealth(draftState, ward);
  const isCleanSwab = state.swabbed.get(personId)?.status === "clean";
  const outcomes = computeTimelineOutcomes(ward, state.outbreak, quarantined, quarantineLog);
  const isolatedHealthyStaff = p.role !== "PAT" && !outcomes.infectedAt.has(personId) && !state.detected.has(personId);

  let collapsedReason: string | null = null;
  let over = false;
  if (!isTut && health.staffingPct <= 40) {
    collapsedReason = `Ward Shutdown: Staffing fell to ${health.staffingPct}% after isolating ${health.cleanStaffIsolated} healthy staff!`;
    over = true;
  }

  const suffix = collapsedReason
    ? ` ${collapsedReason}`
    : isolatedHealthyStaff
      ? ` Ward Staffing dropped to ${health.staffingPct}% — Swab first or click Release to recover!`
      : isCleanSwab
        ? " (Swabbed CLEAN — click Release anytime to free this bed.)"
        : isTut
          ? " Click Play (or Next) to watch AVERTED shields pop!"
          : " Resuming live shift…";
  const msg = `${personLabel(p)} isolated at ${fmtShort(state.liveT)}.${suffix}`;

  const clearTrace =
    state.traceOverlay &&
    (state.traceOverlay.topSourceId === personId ||
      state.traceOverlay.ribbons.some(r => r.fromId === personId || r.toId === personId));

  return {
    ...draftState,
    over,
    collapsedReason,
    paused: over ? true : state.paused,
    traceOverlay: clearTrace ? null : state.traceOverlay,
    banner: { text: msg, tone: collapsedReason || isolatedHealthyStaff ? "alert" : isCleanSwab ? "info" : "success" },
    alerts: pushAlert(state.alerts, {
      id: `q-${personId}-${state.liveT}`,
      t: state.liveT,
      personId,
      kind: collapsedReason ? "positive" : "contained",
      message: `Quarantined ${personLabel(p)} (${fmtShort(state.liveT)})`,
    }),
  };
}

export function releaseQuarantine(
  state: GameState,
  ward: Ward,
  personId: number,
): GameState {
  if (state.over || !state.quarantined.has(personId)) return state;
  const quarantined = new Map(state.quarantined);
  quarantined.delete(personId);

  // Close the active isolation interval at state.liveT so past blocked transmissions stay preserved!
  const quarantineLog = state.quarantineLog.map(iv =>
    iv.personId === personId && iv.end === null
      ? { ...iv, end: state.liveT }
      : iv,
  );

  const p = ward.byId.get(personId)!;
  return {
    ...state,
    budget: { ...state.budget, quarantines: state.budget.quarantines + 1 },
    quarantined,
    quarantineLog,
    banner: {
      text: `Released ${ROLE_LABEL[p.role]} #${p.id} from Isolation — quarantine bed freed (+1).`,
      tone: "info",
    },
    alerts: pushAlert(state.alerts, {
      id: `rel-${personId}-${state.liveT}`,
      t: state.liveT,
      personId,
      kind: "contained",
      message: `Released ${ROLE_LABEL[p.role]} #${p.id} — bed freed`,
    }),
  };
}

/** Generate a portable Relate Cypher write-back script to replay this investigation into data/ward.rl. */
export function buildInvestigationCypher(state: GameState): string {
  const lines: string[] = [
    `// Outbreak Replay — Portable Relate Investigation Write-Back`,
    `// Apply to your local graph with: relate query --database data/ward.rl -f ${state.investigationId}.cypher`,
    `CREATE (inv:Investigation {id: "${state.investigationId}", outbreak: "${state.outbreak.id}", started_at: ${Math.round(state.mission.startT)}})`,
  ];

  for (const [personId, rec] of state.swabbed) {
    lines.push(
      `WITH inv MATCH (p:Person {id: ${personId}}) CREATE (inv)-[:SWABBED {at: ${Math.round(rec.atT)}, status: "${rec.status}"}]->(p)`,
    );
  }
  for (const iv of state.quarantineLog) {
    const endProp = iv.end !== null ? `, released_at: ${Math.round(iv.end)}` : "";
    lines.push(
      `WITH inv MATCH (p:Person {id: ${iv.personId}}) CREATE (inv)-[:QUARANTINED {at: ${Math.round(iv.start)}${endProp}}]->(p)`,
    );
  }
  if (state.traceOverlay) {
    for (const r of state.traceOverlay.ribbons) {
      const targetId = r.kind === "backward" ? r.fromId : r.toId;
      lines.push(
        `WITH inv MATCH (p:Person {id: ${targetId}}) CREATE (inv)-[:TRACED {hop: ${r.hop}, kind: "${r.kind}", at: ${Math.round(r.contactT)}, duration_s: ${Math.round(r.durationS)}}]->(p)`,
      );
    }
  }
  lines.push(`RETURN inv.id AS investigation_id;`);
  return lines.join("\n") + "\n";
}

/** Generate a clinical "Test & Isolate" CSV list from the current investigation. */
export function buildExposureCsv(state: GameState, ward: Ward): string {
  const header = "person_id,role,category,hop,contact_time,cumulative_seconds,clinical_status,recommendation";
  const rows: string[] = [header];
  const seen = new Set<number>();

  const statusOf = (id: number) => {
    if (state.quarantined.has(id)) return "quarantined";
    if (state.detected.has(id)) return "positive_symptomatic";
    const sw = state.swabbed.get(id);
    if (sw) return sw.status;
    return "unscreened";
  };

  // 1. Confirmed positives first
  for (const [id, detT] of state.detected) {
    const p = ward.byId.get(id)!;
    rows.push(`${id},${p.role},confirmed_case,0,"${fmtTime(detT)}",0,${statusOf(id)},Isolate & Trace`);
    seen.add(id);
  }

  // 2. Active multi-hop trace candidates (ordered by hop then duration)
  if (state.traceOverlay) {
    const sorted = [...state.traceOverlay.ribbons].sort((a, b) => a.hop - b.hop || b.durationS - a.durationS);
    for (const r of sorted) {
      const targetId = r.kind === "backward" ? r.fromId : r.toId;
      if (seen.has(targetId)) continue;
      seen.add(targetId);
      const p = ward.byId.get(targetId)!;
      const cat = r.kind === "backward" ? "likely_source" : "exposed_contact";
      const rec = r.isTopSource
        ? "Priority Swab & Isolate"
        : r.hop === 1
          ? "Rapid Swab"
          : "Secondary Exposure Watch";
      rows.push(`${targetId},${p.role},${cat},${r.hop},"${fmtTime(r.contactT)}",${r.durationS},${statusOf(targetId)},${rec}`);
    }
  }

  // 3. Any other swabbed or quarantined people
  for (const [id, rec] of state.swabbed) {
    if (seen.has(id)) continue;
    seen.add(id);
    const p = ward.byId.get(id)!;
    rows.push(`${id},${p.role},swabbed,1,"${fmtTime(rec.atT)}",0,${statusOf(id)},${rec.status === "clean" ? "Cleared" : "Isolate"}`);
  }

  return rows.join("\n") + "\n";
}

export function evaluateBenchmark(state: GameState, ward: Ward): PolicyBenchmark {
  const obEdges = [...(ward.truth.get(state.outbreak.id)?.values() ?? [])];
  const extraCount = state.outbreak.extraOrigins?.length ?? 0;
  const baselineSecondary = obEdges.length;
  const baselineCases = baselineSecondary + 1 + extraCount;

  const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined, state.quarantineLog);
  const yourAverted = outcomes.avertedEdges.length;
  const yourCases = outcomes.infectedAt.size;
  const everIsolated = new Set<number>([
    ...state.quarantined.keys(),
    ...state.quarantineLog.map(iv => iv.personId),
  ]);
  const yourQuarantined = everIsolated.size;

  const truthInfected = new Set<number>([
    state.outbreak.origin,
    ...(state.outbreak.extraOrigins ?? []).map(o => o.id),
    ...obEdges.map(e => e.to),
  ]);
  let unnecessaryQuarantines = 0;
  for (const qId of state.quarantined.keys()) {
    if (!truthInfected.has(qId)) unnecessaryQuarantines++;
  }

  const direct = computeDirectOnlyBaseline(ward, state.outbreak, state.mission);
  const percentAverted = baselineSecondary > 0
    ? Math.round((yourAverted / baselineSecondary) * 100)
    : 0;

  let rank: PolicyBenchmark["rank"] = "Uncontained";
  const isTutGold = state.outbreak.id === TUTORIAL_OUTBREAK_ID && yourAverted >= 3 && unnecessaryQuarantines === 0;
  if (isTutGold || (percentAverted >= 75 && unnecessaryQuarantines === 0)) rank = "Gold";
  else if (percentAverted >= 65) rank = "Silver";
  else if (percentAverted >= 35) rank = "Bronze";

  return {
    baselineCases,
    baselineSecondary,
    directOnlyCases: direct.cases,
    directOnlyQuarantined: direct.quarantined,
    yourCases,
    yourAverted,
    yourQuarantined,
    unnecessaryQuarantines,
    percentAverted,
    rank,
  };
}

// ─── Zero-Backend Shareable Replay URLs (#replay=<base64url>) ─────────────────

export interface ShareableReplay {
  v: 1;
  /** Outbreak / case id ("ob-1".."ob-5", "mega-1", "tut-0") */
  m: string;
  /** Quarantine log intervals [personId, start, end] */
  q: [number, number, number | null][];
  /** Swab records [personId, atT] */
  s: [number, number][];
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64: string): string {
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Encode a finished (or in-progress) run into a compact URL hash (#replay=...). */
export function encodeReplayHash(state: GameState): string {
  const log = state.quarantineLog.length
    ? state.quarantineLog
    : [...state.quarantined.entries()].map(([personId, start]) => ({ personId, start, end: null }));
  const payload: ShareableReplay = {
    v: 1,
    m: state.outbreak.id,
    q: log.map(iv => [iv.personId, Math.round(iv.start), iv.end === null ? null : Math.round(iv.end)]),
    s: [...state.swabbed.values()].map(r => [r.personId, Math.round(r.atT)]),
  };
  return `#replay=${toBase64Url(JSON.stringify(payload))}`;
}

/** Decode a #replay=... URL hash, returning null if absent or malformed. */
export function decodeReplayHash(hash: string): ShareableReplay | null {
  const m = hash.match(/#?replay=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(m[1])) as Partial<ShareableReplay>;
    if (parsed.v !== 1 || typeof parsed.m !== "string" || !Array.isArray(parsed.q) || !Array.isArray(parsed.s)) {
      return null;
    }
    const q: [number, number, number | null][] = [];
    for (const item of parsed.q) {
      if (!Array.isArray(item) || item.length < 2) return null;
      const [pid, start, end = null] = item;
      if (typeof pid !== "number" || typeof start !== "number" || (end !== null && typeof end !== "number")) {
        return null;
      }
      q.push([pid, start, end]);
    }
    const s: [number, number][] = [];
    for (const item of parsed.s) {
      if (!Array.isArray(item) || item.length < 2) return null;
      const [pid, atT] = item;
      if (typeof pid !== "number" || typeof atT !== "number") return null;
      s.push([pid, atT]);
    }
    return { v: 1, m: parsed.m, q, s };
  } catch {
    return null;
  }
}

/** Hydrate a decoded ShareableReplay into a ready-to-watch Timeline B Replay GameState. */
export function hydrateReplayState(replay: ShareableReplay, ward: Ward): GameState | null {
  const ob = ward.outbreaks.find(o => o.id === replay.m);
  if (!ob) return null;
  const base = initialState(ob, ward);
  const quarantineLog = replay.q.map(([personId, start, end]) => ({ personId, start, end }));
  const quarantined = new Map<number, number>();
  for (const iv of quarantineLog) {
    if (iv.end === null) quarantined.set(iv.personId, iv.start);
  }
  const outcomes = computeTimelineOutcomes(ward, ob, quarantined, quarantineLog);
  const swabbed = new Map(base.swabbed);
  for (const [personId, atT] of replay.s) {
    if (!ward.byId.has(personId)) continue;
    const infAt = outcomes.infectedAt.get(personId) ?? null;
    const status =
      infAt === null || atT < infAt
        ? "clean"
        : atT < infAt + LATENT_S
          ? "incubating"
          : "contagious";
    swabbed.set(personId, { personId, status, atT, infectedAt: infAt });
  }
  return {
    ...base,
    quarantined,
    quarantineLog,
    swabbed,
    liveT: base.mission.endT,
    viewT: base.mission.startT,
    paused: false,
    over: true,
    replayMode: true,
    banner: {
      text: `Watching shared Timeline B replay (${base.mission.title}) — scrub CCTV or click View Debrief.`,
      tone: "success",
    },
  };
}

