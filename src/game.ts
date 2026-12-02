/**
 * game.ts — Pure Live Shift Commander state machine.
 *
 * Every exported function is pure: (GameState, ...) → GameState (or derived metrics).
 * No DOM, no Three.js, no async — independently testable with Vitest against the
 * real Lyon hospital dataset.
 */
import type {
  AlertEvent,
  BackwardTraceRow,
  CypherLogEntry,
  ForwardExposureRow,
  GameState,
  InfectedEdge,
  MissionMeta,
  Outbreak,
  PolicyBenchmark,
  SwabStatus,
  TimelineOutcomes,
  TraceRibbon,
  Ward,
} from "./types.js";
import { ROLE_LABEL, fmtShort } from "./fmt.js";

// ─── Constants ────────────────────────────────────────────────────────────────

export const LATENT_S = 36_000;   // 10 h incubation before contagious
export const TOTAL_S  = 347_640;  // dataset end timestamp

export const SPEEDS = [
  { label: "1x",   secsPerRealSec: 120 },
  { label: "4x",   secsPerRealSec: 480 },
  { label: "Fast", secsPerRealSec: 1800 },
] as const;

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
  const obEdges = [...(ward.truth.get(outbreak.id)?.values() ?? [])].sort((a, b) => a.t - b.t);
  const firstEdge = obEdges[0];
  const lastEdge  = obEdges[obEdges.length - 1];
  const span = firstEdge && lastEdge ? lastEdge.t - firstEdge.t : 14_400;
  const isLongWave = span > 40_000;

  // ob-3 starts with the bedside patient flagging positive (forward exposure showcase);
  // all others start with the first downstream infectee flagging positive (backward trace showcase).
  const isForwardLead = outbreak.id === "ob-3";
  const firstAlertPerson = isForwardLead || !firstEdge ? outbreak.origin : firstEdge.to;
  const firstAlertT = firstEdge
    ? Math.min(TOTAL_S - 600, firstEdge.t + (isLongWave ? 1_800 : 900))
    : outbreak.t0 + 1_800;

  // Start clock 6 minutes before first alert so player briefly sees the live ward
  const startT = Math.max(0, firstAlertT - 360);
  // Allow CCTV scrub up to 8 hours into the past
  const minViewT = Math.max(0, firstAlertT - 28_800);
  // Mission finishes cleanly shortly after last possible transmission
  const endT = Math.min(TOTAL_S, (lastEdge?.t ?? TOTAL_S) + 2_400);

  // Subsequent un-quarantined cases turn symptomatic after a mission-scaled delay
  const detectDelay = isLongWave ? 21_600 : 1_800;

  // Count distinct hubs (people who infect >= 2 others) to set fair quarantine budget
  const childCount = new Map<number, number>();
  for (const e of obEdges) childCount.set(e.from, (childCount.get(e.from) ?? 0) + 1);
  const hubs = [...childCount.values()].filter(c => c >= 2).length;

  const copy = MISSION_COPY[outbreak.id] ?? {
    title: `Case · ${outbreak.id.toUpperCase()}`,
    subtitle: "Investigate contacts and isolate the transmission hub.",
    difficulty: "Tactical" as const,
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
      swabs: 6,
      quarantines: hubs >= 2 ? 3 : 2,
      traces: 4,
    },
  };
}

export function buildMissionCatalogue(ward: Ward): MissionMeta[] {
  return ward.outbreaks.map(ob => buildMissionMeta(ob, ward));
}

// ─── Initial state ────────────────────────────────────────────────────────────

export function initialState(outbreak: Outbreak, ward: Ward): GameState {
  const mission = buildMissionMeta(outbreak, ward);
  return {
    outbreak,
    mission,
    liveT: mission.startT,
    viewT: mission.startT,
    paused: false,
    speed: SPEEDS[0].secsPerRealSec,
    activeTool: null,
    budget: { ...mission.budgets },
    detected: new Map(),
    swabbed: new Map(),
    quarantined: new Map(),
    traceOverlay: null,
    poppedAverted: new Set(),
    alerts: [],
    banner: {
      text: "Monitoring live ward shift… awaiting lab alerts.",
      tone: "info",
    },
    over: false,
    replayMode: false,
    lastCypher: null,
    lastRefreshDay: Math.floor(mission.startT / 86_400),
  };
}

// ─── Timeline simulation (pruning outbreak tree by quarantines) ───────────────

export function edgeKey(e: InfectedEdge): string {
  return `${e.from}-${e.to}`;
}

/**
 * Given the player's current quarantines (personId → quarantinedAtT),
 * recompute which transmissions in the outbreak tree still occur vs. are AVERTED.
 */
export function computeTimelineOutcomes(
  ward: Ward,
  outbreak: Outbreak,
  quarantined: Map<number, number>,
): TimelineOutcomes {
  const obEdges = [...(ward.truth.get(outbreak.id)?.values() ?? [])].sort((a, b) => a.t - b.t);
  const infectedAt = new Map<number, number>([[outbreak.origin, outbreak.t0]]);
  const activeEdges: InfectedEdge[] = [];
  const avertedEdges: InfectedEdge[] = [];
  const avertedPeople = new Set<number>();

  for (const edge of obEdges) {
    const infectorTime = infectedAt.get(edge.from);
    const qTime = quarantined.get(edge.from);
    const infectorBlocked = infectorTime === undefined || (qTime !== undefined && qTime <= edge.t);

    if (infectorBlocked) {
      avertedEdges.push(edge);
      avertedPeople.add(edge.to);
    } else {
      activeEdges.push(edge);
      infectedAt.set(edge.to, edge.t);
    }
  }

  return { activeEdges, avertedEdges, infectedAt, avertedPeople };
}

/**
 * Simulate a flat Direct-Only (1-hop badge list) policy on the same mission
 * for the end-of-mission Timeline Comparison scorecard.
 *
 * When a symptomatic case is detected, the badge system waits 1 hour (report
 * turnaround) and isolates up to 3 direct contacts with >= 60s cumulative contact
 * in the prior 24h (capped at 6 total isolations, no backward-source ranking).
 */
export function computeDirectOnlyBaseline(
  ward: Ward,
  outbreak: Outbreak,
  mission: MissionMeta,
): { cases: number; quarantined: number } {
  const obEdges = [...(ward.truth.get(outbreak.id)?.values() ?? [])].sort((a, b) => a.t - b.t);
  const badgeQuarantined = new Map<number, number>();
  const REPORT_LAG_S = 3_600;
  const MAX_ISOLATIONS = 6;

  // Iterate detection waves until stable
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

      // Isolate the detected person themselves first
      if (!badgeQuarantined.has(det.id)) {
        badgeQuarantined.set(det.id, actT);
        changed = true;
      }

      // Direct 1-hop contacts >= 60s in past 24h (flat badge report — no time-respecting source ranking)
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
  // Count cases (infected people including origin)
  const cases = Math.min(obEdges.length + 1, finalOut.infectedAt.size);
  return { cases, quarantined: badgeQuarantined.size };
}

// ─── Derived queries & clinical status ────────────────────────────────────────

/** True clinical status of a person at timestamp t (used by Rapid Swab). */
export function clinicalStatusAt(
  infectedAt: number | null,
  t: number,
): SwabStatus {
  if (infectedAt === null || infectedAt > t) return "clean";
  return t >= infectedAt + LATENT_S ? "contagious" : "incubating";
}

/** All known positive people (detected via symptoms OR swabbed positive). */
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

/** Next interesting event timestamp > liveT (for "Skip Quiet Hours"). */
export function nextEventTime(state: GameState, ward: Ward): number {
  const { mission, outbreak, liveT, quarantined, detected, poppedAverted } = state;
  const outcomes = computeTimelineOutcomes(ward, outbreak, quarantined);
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
  return nextT;
}

// ─── State transitions ────────────────────────────────────────────────────────

function pushAlert(alerts: AlertEvent[], evt: AlertEvent): AlertEvent[] {
  return [evt, ...alerts].slice(0, 8);
}

/**
 * Advance liveT by `deltaSimS` simulated seconds.
 * Auto-pauses on new positive case alerts and pops mint AVERTED shields
 * as liveT crosses severed transmission timestamps.
 */
export function advanceClock(
  state: GameState,
  ward: Ward,
  deltaSimS: number,
): GameState {
  if (state.over || state.paused || deltaSimS <= 0) return state;

  const { mission, outbreak } = state;
  const wasFollowingLive = Math.abs(state.viewT - state.liveT) < 5;
  const targetT = Math.min(mission.endT, state.liveT + deltaSimS);
  const outcomes = computeTimelineOutcomes(ward, outbreak, state.quarantined);

  let nextLiveT = targetT;
  let paused: boolean = state.paused;
  let detected = state.detected;
  let poppedAverted = state.poppedAverted;
  let alerts = state.alerts;
  let banner = state.banner;
  let budget = state.budget;
  let lastRefreshDay = state.lastRefreshDay;
  let over = false;

  // 1. Check daily swab refresh (+1 swab when entering a new hospital day)
  const newDay = Math.floor(targetT / 86_400);
  if (newDay > lastRefreshDay) {
    budget = { ...budget, swabs: Math.min(8, budget.swabs + 1) };
    lastRefreshDay = newDay;
  }

  // 2. Check averted edges crossed between liveT and targetT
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

  // 3. Find earliest un-detected symptomatic alert occurring in (liveT, targetT]
  const pendingAlerts: { id: number; t: number; isFirst: boolean }[] = [];
  if (!detected.has(mission.firstAlertPerson) && mission.firstAlertT <= targetT) {
    pendingAlerts.push({ id: mission.firstAlertPerson, t: mission.firstAlertT, isFirst: true });
  }
  for (const e of outcomes.activeEdges) {
    if (e.to === mission.firstAlertPerson) continue;
    const detT = e.t + mission.detectDelay;
    // Don't interrupt with an alert for someone the player already swabbed or quarantined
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

  if (pendingAlerts.length > 0) {
    const first = pendingAlerts[0];
    nextLiveT = Math.max(state.liveT, first.t);
    detected = new Map(state.detected);
    detected.set(first.id, first.t);
    paused = true;
    const p = ward.byId.get(first.id)!;
    const hint = first.isFirst
      ? (mission.id === "ob-3"
        ? `Select Relate Graph Trace and click ${ROLE_LABEL[p.role]} #${p.id} to find who they exposed.`
        : `Select Relate Graph Trace and click ${ROLE_LABEL[p.role]} #${p.id} to trace backward to the source.`)
      : `New wave! ${ROLE_LABEL[p.role]} #${p.id} just tested POSITIVE. Trace & isolate the carrier.`;
    banner = { text: hint, tone: "alert" };
    alerts = pushAlert(alerts, {
      id: `pos-${first.id}-${first.t}`,
      t: first.t,
      personId: first.id,
      kind: "positive",
      message: `${ROLE_LABEL[p.role]} #${p.id} tested POSITIVE (${fmtShort(first.t)})`,
    });
  }

  // 4. End of mission check
  if (nextLiveT >= mission.endT && !paused) {
    over = true;
    paused = true;
    // Mark all averted edges popped for final visual clarity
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
    poppedAverted,
    alerts,
    banner,
    budget,
    lastRefreshDay,
    over,
  };
}

/** Scrub CCTV playback cursor (clamped to [minViewT, liveT] during play, or full span in replay). */
export function setViewTime(state: GameState, targetViewT: number): GameState {
  const maxT = state.replayMode ? state.mission.endT : state.liveT;
  const clamped = Math.max(state.mission.minViewT, Math.min(maxT, targetViewT));
  return { ...state, viewT: clamped };
}

export function setActiveTool(state: GameState, tool: GameState["activeTool"]): GameState {
  if (state.over && !state.replayMode) return state;
  return { ...state, activeTool: state.activeTool === tool ? null : tool };
}

/** Apply Rapid Swab result returned by Relate WASM `scan` query. */
export function applySwab(
  state: GameState,
  ward: Ward,
  personId: number,
  infectedAtFromDb: number | null,
  cypherEntry: CypherLogEntry,
): GameState {
  if (state.over || state.budget.swabs <= 0) return state;
  // Also cross-check against current timeline (if person was saved by an earlier quarantine, they are CLEAN!)
  const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined);
  const actualInfAt = outcomes.infectedAt.has(personId) ? infectedAtFromDb : null;
  const status = clinicalStatusAt(actualInfAt, state.liveT);

  const swabbed = new Map(state.swabbed);
  swabbed.set(personId, { personId, status, atT: state.liveT, infectedAt: actualInfAt });

  const p = ward.byId.get(personId)!;
  const msg =
    status === "clean"
      ? `Swab ${ROLE_LABEL[p.role]} #${p.id}: CLEAN at ${fmtShort(state.liveT)}.`
      : status === "incubating"
        ? `Swab ${ROLE_LABEL[p.role]} #${p.id}: INCUBATING! Isolate before they turn contagious!`
        : `Swab ${ROLE_LABEL[p.role]} #${p.id}: CONTAGIOUS right now! Quarantine immediately!`;

  return {
    ...state,
    budget: { ...state.budget, swabs: state.budget.swabs - 1 },
    swabbed,
    activeTool: null,
    banner: { text: msg, tone: status === "clean" ? "info" : "alert" },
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

/** Apply Relate Graph Trace (backward source + forward exposure ribbons). */
export function applyTrace(
  state: GameState,
  ward: Ward,
  anchorId: number,
  backwardRows: BackwardTraceRow[],
  forwardRows: ForwardExposureRow[],
  cypherEntry: CypherLogEntry,
): GameState {
  if (state.over || state.budget.traces <= 0) return state;

  const ribbons: TraceRibbon[] = [];
  const topSource = backwardRows[0] ?? null;

  for (let i = 0; i < backwardRows.length; i++) {
    const r = backwardRows[i];
    ribbons.push({
      kind: "backward",
      fromId: r.person_id,
      toId: anchorId,
      contactT: r.latest_contact,
      durationS: r.total_contact_s,
      casesReached: r.cases_reached,
      isTopSource: i === 0,
    });
  }

  for (const r of forwardRows) {
    // Avoid duplicating a person already highlighted in backward ribbons
    if (backwardRows.some(b => b.person_id === r.person_id)) continue;
    ribbons.push({
      kind: "forward",
      fromId: anchorId,
      toId: r.person_id,
      contactT: r.first_exposure,
      durationS: r.total_contact_s,
      casesReached: 1,
    });
  }

  const anchor = ward.byId.get(anchorId)!;
  const topMsg = topSource
    ? `Likely source: ${ROLE_LABEL[topSource.role]} #${topSource.person_id} (${topSource.cases_reached} case${topSource.cases_reached > 1 ? "s" : ""} reached). Swab to verify!`
    : `Exposed contacts highlighted from ${ROLE_LABEL[anchor.role]} #${anchorId}. Swab high-duration contacts!`;

  return {
    ...state,
    budget: { ...state.budget, traces: state.budget.traces - 1 },
    activeTool: null,
    traceOverlay: {
      anchorId,
      atT: state.liveT,
      ribbons,
      topSourceId: topSource?.person_id ?? null,
      topSourceCases: topSource?.cases_reached ?? 0,
    },
    banner: { text: topMsg, tone: "info" },
    lastCypher: cypherEntry,
  };
}

/** Apply Quarantine at NOW (`liveT`). */
export function applyQuarantine(
  state: GameState,
  ward: Ward,
  personId: number,
): GameState {
  if (state.over || state.budget.quarantines <= 0 || state.quarantined.has(personId)) return state;

  const quarantined = new Map(state.quarantined);
  quarantined.set(personId, state.liveT);

  const p = ward.byId.get(personId)!;
  const msg = `${ROLE_LABEL[p.role]} #${p.id} isolated in Quarantine Room at ${fmtShort(state.liveT)}. Hit Play to see the impact!`;

  const clearTrace =
    state.traceOverlay &&
    (state.traceOverlay.topSourceId === personId ||
      state.traceOverlay.ribbons.some(r => r.fromId === personId || r.toId === personId));

  return {
    ...state,
    budget: { ...state.budget, quarantines: state.budget.quarantines - 1 },
    quarantined,
    activeTool: null,
    traceOverlay: clearTrace ? null : state.traceOverlay,
    banner: { text: msg, tone: "success" },
    alerts: pushAlert(state.alerts, {
      id: `q-${personId}-${state.liveT}`,
      t: state.liveT,
      personId,
      kind: "contained",
      message: `Quarantined ${ROLE_LABEL[p.role]} #${p.id} (${fmtShort(state.liveT)})`,
    }),
  };
}

/** Evaluate end-of-mission (or live) Policy Shootout benchmark. */
export function evaluateBenchmark(state: GameState, ward: Ward): PolicyBenchmark {
  const obEdges = [...(ward.truth.get(state.outbreak.id)?.values() ?? [])];
  const baselineSecondary = obEdges.length;
  const baselineCases = baselineSecondary + 1; // includes Patient Zero

  const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined);
  const yourAverted = outcomes.avertedEdges.length;
  const yourCases = outcomes.infectedAt.size;
  const yourQuarantined = state.quarantined.size;

  // Count how many quarantined people were never infected in the unmitigated outbreak
  const truthInfected = new Set<number>([state.outbreak.origin, ...obEdges.map(e => e.to)]);
  let unnecessaryQuarantines = 0;
  for (const qId of state.quarantined.keys()) {
    if (!truthInfected.has(qId)) unnecessaryQuarantines++;
  }

  const direct = computeDirectOnlyBaseline(ward, state.outbreak, state.mission);
  const percentAverted = baselineSecondary > 0
    ? Math.round((yourAverted / baselineSecondary) * 100)
    : 0;

  let rank: PolicyBenchmark["rank"] = "Uncontained";
  if (percentAverted >= 75 && unnecessaryQuarantines === 0) rank = "Gold";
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
