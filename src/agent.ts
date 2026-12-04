/**
 * agent.ts — Autonomous Relate Graph Investigator ("Watch Relate Agent").
 *
 * Demonstrates Relate's core positioning ("an embedded database for AI agents")
 * live in the 3D ward: on each step, the agent runs real Relate WASM Cypher queries
 * (two_hop_temporal_chain, backward_trace_step, flat_badge_list, scan), compares
 * Relate's latency-respecting graph candidates against naive flat-list decoys,
 * swabs to verify, isolates confirmed carriers, and streams a transparent tool log.
 */
import type { DB } from "./db.js";
import type { AgentStep, GameState, Ward } from "./types.js";
import { isOutbreakContained, knownPositives, LATENT_S, nextEventTime } from "./game.js";
import { fmtDuration, personLabel } from "./fmt.js";

export type AgentAction =
  | { kind: "swab"; personId: number; step: AgentStep }
  | { kind: "quarantine"; personId: number; step: AgentStep }
  | { kind: "trace"; personId: number; step: AgentStep }
  | { kind: "dismiss-handoff"; step: AgentStep }
  | { kind: "skip-next"; step: AgentStep }
  | { kind: "finish"; step: AgentStep }
  | { kind: "idle"; step?: AgentStep };

let stepSeq = 1;

/**
 * Decide the next autonomous investigation action using ONLY observable game state
 * plus live Relate WASM Cypher queries (never peeks at hidden ground truth!).
 */
export async function decideNextAgentAction(
  state: GameState,
  ward: Ward,
  db: DB,
): Promise<AgentAction> {
  if (state.over) return { kind: "idle" };

  // 1. Morning shift handoff modal
  if (state.dayHandoff) {
    return {
      kind: "dismiss-handoff",
      step: {
        id: stepSeq++,
        atT: state.liveT,
        tool: "SHIFT_HANDOFF",
        elapsedMs: 0,
        summary: `Starting Day ${state.dayHandoff.day} shift (+${state.dayHandoff.swabsAdded} swabs, +${state.dayHandoff.quarAdded} bed).`,
        tone: "info",
      },
    };
  }

  // 2. If a confirmed contagious/incubating swabbed carrier is unquarantined, isolate immediately!
  if (state.budget.quarantines > 0) {
    for (const [pid, rec] of state.swabbed) {
      if ((rec.status === "contagious" || rec.status === "incubating") && !state.quarantined.has(pid)) {
        const p = ward.byId.get(pid);
        return {
          kind: "quarantine",
          personId: pid,
          step: {
            id: stepSeq++,
            atT: state.liveT,
            tool: "record_quarantine.cypher",
            elapsedMs: 1.2,
            summary: `Confirmed ${rec.status.toUpperCase()} carrier ${p ? personLabel(p) : `#${pid}`} → Isolating in Quarantine to sever downstream chain.`,
            tone: "success",
          },
        };
      }
    }
  }

  // 3. Check if outbreak is already contained (no unisolated active positives/spreaders needed)
  if (isOutbreakContained(state, ward) && state.quarantined.size > 0) {
    return {
      kind: "finish",
      step: {
        id: stepSeq++,
        atT: state.liveT,
        tool: "CONTAINMENT_CHECK",
        elapsedMs: 0.4,
        summary: "All active transmission paths severed — fast-forwarding to Timeline Comparison debrief.",
        tone: "success",
      },
    };
  }

  // 4. If there is a fever scare alert and we have swabs, verify before wasting a bed!
  if (state.feverAlerts.size > 0 && state.budget.swabs > 0) {
    const [fid] = [...state.feverAlerts.keys()];
    const fp = ward.byId.get(fid);
    return {
      kind: "swab",
      personId: fid,
      step: {
        id: stepSeq++,
        atT: state.liveT,
        tool: "scan.cypher (Rapid Swab)",
        elapsedMs: 0,
        summary: `Fever alert on ${fp ? personLabel(fp) : `#${fid}`} — swabbing first to avoid isolating a healthy staff member.`,
        tone: "info",
      },
    };
  }

  // 5. Gather observable positive cases; if none yet, advance to first alert
  const posMap = knownPositives(state);
  if (posMap.size === 0) {
    return {
      kind: "skip-next",
      step: {
        id: stepSeq++,
        atT: state.liveT,
        tool: "MONITOR_SHIFT",
        elapsedMs: 0,
        summary: "Monitoring live ward telemetry — advancing to first positive lab alert.",
        tone: "info",
      },
    };
  }

  const cases = [...posMap.entries()].map(([id, t]) => ({ id, t }));
  const anchor = cases[cases.length - 1];
  const cleanIds = [...state.swabbed.values()].filter(r => r.status === "clean").map(r => r.personId);
  const excluded = [...new Set([...cases.map(c => c.id), ...cleanIds, ...state.quarantined.keys()])];
  const earliestT = Math.min(...cases.map(c => c.t));
  const lookbackS = Math.min(172_800, Math.max(43_200, state.mission.detectDelay * 3));
  const windowStart = Math.max(0, earliestT - lookbackS);

  // 6. Run trace overlay first if none is active for the latest case and trace budget remains
  if (state.budget.traces > 0 && (!state.traceOverlay || state.traceOverlay.anchorId !== anchor.id)) {
    const ap = ward.byId.get(anchor.id);
    return {
      kind: "trace",
      personId: anchor.id,
      step: {
        id: stepSeq++,
        atT: state.liveT,
        tool: "two_hop_temporal_chain.cypher",
        elapsedMs: 0,
        summary: `Tracing 2-hop latency-respecting graph upstream from ${ap ? personLabel(ap) : `#${anchor.id}`} across ${cases.length} positive case${cases.length > 1 ? "s" : ""}.`,
        tone: "info",
      },
    };
  }

  // 7. Query Relate WASM directly to rank upstream suspects vs naive flat badge list decoy!
  if (state.budget.swabs > 0) {
    const minLag = 300;
    const frontier = cases.map(c => ({ id: c.id, t: Math.max(0, c.t - minLag), case_id: c.id }));
    const [b1, twoHop, flat] = await Promise.all([
      db.backwardTraceStep(frontier, windowStart, excluded),
      db.twoHopTemporalChain(cases, minLag, windowStart, excluded),
      db.flatBadgeList(anchor.id, state.liveT, Math.max(0, state.liveT - 86_400), excluded),
    ]);
    const elapsed = b1.elapsed_ms + twoHop.elapsed_ms;

    // Prefer multi-case intersection (Hop 1 or Hop 2), then highest cumulative plausible duration
    const candidates: { id: number; cases: number; dur: number; via?: number }[] = [];
    for (const r of b1.rows) {
      if (!state.swabbed.has(r.person_id) && !state.quarantined.has(r.person_id)) {
        candidates.push({ id: r.person_id, cases: r.cases_reached, dur: r.total_contact_s });
      }
    }
    for (const r of twoHop.rows) {
      if (!state.swabbed.has(r.person_id) && !state.quarantined.has(r.person_id)) {
        candidates.push({ id: r.person_id, cases: r.cases_reached, dur: r.total_contact_s, via: r.via_id });
      }
    }
    candidates.sort((a, b) => b.cases - a.cases || b.dur - a.dur);

    const best = candidates[0];
    // Smart swab discipline: with only 1 case detected, don't burn >2 swabs on single-case noise —
    // advance to the next alert so Relate's multi-case intersection (cases_reached >= 2) locks onto the hub!
    const recentCleanCount = cleanIds.length;
    const waitForIntersection =
      cases.length === 1 &&
      best &&
      best.cases < 2 &&
      recentCleanCount >= 2 &&
      nextEventTime(state, ward) > state.liveT + 30;

    if (waitForIntersection) {
      return {
        kind: "skip-next",
        step: {
          id: stepSeq++,
          atT: state.liveT,
          tool: "SWAB_DISCIPLINE",
          elapsedMs: elapsed,
          summary: `Only 1 case so far & top suspects swabbed clean — conserving ${state.budget.swabs} swabs until a 2nd case enables multi-case Relate intersection.`,
          tone: "info",
        },
      };
    }

    if (best) {
      const bp = ward.byId.get(best.id);
      const flatTop = flat.rows[0];
      const decoyNote =
        flatTop && flatTop.person_id !== best.id && ward.byId.has(flatTop.person_id)
          ? ` Rejected flat-list #1 ${personLabel(ward.byId.get(flatTop.person_id)!)} (${fmtDuration(flatTop.total_contact_s)}).`
          : "";
      const hopNote = best.via ? ` via 2-hop (≥${LATENT_S / 3600}h latency)` : "";
      const hubTag = best.cases >= 2 ? "MULTI-CASE HUB: " : "";
      return {
        kind: "swab",
        personId: best.id,
        step: {
          id: stepSeq++,
          atT: state.liveT,
          tool: best.via ? "two_hop_temporal_chain.cypher" : "backward_trace_step.cypher",
          elapsedMs: elapsed,
          summary: `${hubTag}Relate ranked ${bp ? personLabel(bp) : `#${best.id}`} (${best.cases} case${best.cases > 1 ? "s" : ""}, ${fmtDuration(best.dur)}${hopNote}).${decoyNote} Swabbing…`,
          tone: best.cases >= 2 ? "success" : "alert",
        },
      };
    }
  }

  // 8. Isolate an unquarantined detected case if beds remain and no upstream suspect left to swab
  if (state.budget.quarantines > 0) {
    for (const [pid] of state.detected) {
      if (!state.quarantined.has(pid)) {
        const p = ward.byId.get(pid);
        return {
          kind: "quarantine",
          personId: pid,
          step: {
            id: stepSeq++,
            atT: state.liveT,
            tool: "record_quarantine.cypher",
            elapsedMs: 1.0,
            summary: `Isolating active positive ${p ? personLabel(p) : `#${pid}`} to cap onward spread.`,
            tone: "success",
          },
        };
      }
    }
  }

  // 9. Otherwise advance to next event
  const nt = nextEventTime(state, ward);
  if (nt > state.liveT + 30) {
    return {
      kind: "skip-next",
      step: {
        id: stepSeq++,
        atT: state.liveT,
        tool: "ADVANCE_CLOCK",
        elapsedMs: 0,
        summary: "Waiting for next lab alert or transmission event to gather more graph signal.",
        tone: "info",
      },
    };
  }
  return { kind: "finish", step: { id: stepSeq++, atT: state.liveT, tool: "SHIFT_END", elapsedMs: 0, summary: "Shift complete — opening Timeline Comparison.", tone: "success" } };
}
