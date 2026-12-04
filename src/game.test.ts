import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildWard, registerCustomOutbreakInWard } from "./ward.js";
import { buildChoreography, computeWardFrame, BEDS } from "./choreography.js";
import {
  advanceClock,
  applyQuarantine,
  applySwab,
  applyTraceRibbons,
  buildExposureCsv,
  buildMissionCatalogue,
  computeDirectOnlyBaseline,
  computeTimelineOutcomes,
  evaluateBenchmark,
  initialState,
  nextEventTime,
  setViewTime,
  simulateCustomOutbreak,
} from "./game.js";
import type { WardJson } from "./types.js";

const wardPath = path.resolve(process.cwd(), "public/ward.json");
const wardJson = JSON.parse(fs.readFileSync(wardPath, "utf-8")) as WardJson;
const ward = buildWard(wardJson);
const choreo = buildChoreography(ward);

const dummyCypher = {
  label: "TEST",
  cypher: "MATCH (n) RETURN n",
  params: {},
  elapsedMs: 1.2,
  cliCommand: "relate query --database data/ward.rl -f queries/scan.cypher",
};

describe("Ward Choreography (real Lyon dataset)", () => {
  it("interval-colors all 29 patients cleanly within 18 beds", () => {
    const patients = ward.people.filter(p => p.role === "PAT");
    expect(patients.length).toBe(29);
    expect(choreo.patientBed.size).toBe(29);
    expect(choreo.maxConcurrentBeds).toBeLessThanOrEqual(BEDS.length);
  });

  it("keeps live shift crowd compact instead of showing all 75 people", () => {
    const samples = [50_000, 120_000, 200_000, 280_000, 335_000];
    for (const t of samples) {
      const frame = computeWardFrame(ward, choreo, t, new Map(), new Set());
      expect(frame.visibleCount).toBeLessThanOrEqual(50);
      expect(frame.poses.size).toBe(75);
    }
  });

  it("moves quarantined people into the Isolation Room and halts their live contacts", () => {
    const q = new Map<number, number>([[1114, 330_000]]);
    const frame = computeWardFrame(ward, choreo, 335_240, q, new Set());
    const p = frame.poses.get(1114)!;
    expect(p.quarantined).toBe(true);
    expect(p.x).toBeGreaterThan(10.5);
    expect(frame.activePairs.some(pair => pair.a === 1114 || pair.b === 1114)).toBe(false);
  });
});

describe("Live Shift Commander Engine (all 5 real missions + multi-hop + sandbox)", () => {
  const catalogue = buildMissionCatalogue(ward);

  it("builds valid missions for all 5 outbreaks and loads 150 PolicyRuns", () => {
    expect(catalogue.length).toBe(5);
    expect(ward.policyRuns.length).toBe(150);
    for (const m of catalogue) {
      expect(m.startT).toBeLessThan(m.firstAlertT);
      expect(m.firstAlertT).toBeLessThan(m.endT);
      expect(m.minViewT).toBeLessThanOrEqual(m.startT);
      expect(m.budgets.quarantines).toBeGreaterThanOrEqual(2);
    }
  });

  it("auto-pauses cleanly on the first positive alert for every mission", () => {
    for (const ob of ward.outbreaks) {
      const s0 = initialState(ob, ward);
      const dt = s0.mission.firstAlertT - s0.liveT + 60;
      const s1 = advanceClock(s0, ward, dt);
      expect(s1.paused).toBe(true);
      expect(s1.detected.has(s0.mission.firstAlertPerson)).toBe(true);
      expect(s1.alerts.length).toBeGreaterThan(0);
    }
  });

  it("achieves Gold (>=75% averted) on every mission when isolating the true hub at first alert", () => {
    const optimalTargets: Record<string, number[]> = {
      "ob-1": [1114],
      "ob-2": [1168],
      "ob-3": [1109],
      "ob-4": [1209, 1098, 1391],
      "ob-5": [1109],
    };

    for (const ob of ward.outbreaks) {
      let s = initialState(ob, ward);
      s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 60);
      for (const targetId of optimalTargets[ob.id]) {
        s = applyQuarantine(s, ward, targetId);
      }
      s = { ...s, paused: false };
      let guard = 0;
      while (!s.over && guard++ < 50) {
        const nextT = nextEventTime(s, ward);
        s = advanceClock(s, ward, Math.max(60, nextT - s.liveT + 1));
        if (s.paused && !s.over) s = { ...s, paused: false };
      }
      const bench = evaluateBenchmark(s, ward);
      expect(bench.percentAverted).toBeGreaterThanOrEqual(75);
      expect(bench.rank).toBe("Gold");
      expect(bench.unnecessaryQuarantines).toBe(0);
    }
  });

  it("reports CLEAN when swabbing someone saved by an earlier quarantine", () => {
    const ob = ward.outbreaks.find(o => o.id === "ob-1")!;
    let s = initialState(ob, ward);
    s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 60);
    s = applyQuarantine(s, ward, 1114);
    s = { ...s, liveT: 336_000 };
    const swabbed = applySwab(s, ward, 1152, 333_940, dummyCypher);
    expect(swabbed.swabbed.get(1152)?.status).toBe("clean");
  });

  it("applies 2-hop trace ribbons, respects CCTV clamping, and exports Exposure CSV", () => {
    const ob = ward.outbreaks.find(o => o.id === "ob-2")!;
    let s = initialState(ob, ward);
    s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 60);
    s = applyTraceRibbons(
      s,
      ward,
      1385,
      [
        { kind: "backward", hop: 1, fromId: 1168, toId: 1385, contactT: 248_900, durationS: 100, casesReached: 1, isTopSource: true },
        { kind: "backward", hop: 2, fromId: 1130, toId: 1168, contactT: 240_000, durationS: 80, casesReached: 1 },
      ],
      dummyCypher,
    );
    expect(s.traceOverlay?.topSourceId).toBe(1168);
    expect(s.traceOverlay?.ribbons.some(r => r.hop === 2)).toBe(true);
    expect(s.budget.traces).toBe(s.mission.budgets.traces - 1);

    const csv = buildExposureCsv(s, ward);
    expect(csv).toContain("person_id,role,category,hop");
    expect(csv).toContain("1168,MED,likely_source,1");
    expect(csv).toContain("1130,MED,likely_source,2");

    const scrubbedFuture = setViewTime(s, s.liveT + 99_999);
    expect(scrubbedFuture.viewT).toBe(s.liveT);
    const scrubbedPast = setViewTime(s, s.liveT - 3_600);
    expect(scrubbedPast.viewT).toBe(s.liveT - 3_600);
  });

  it("simulates a playable Custom Patient Zero sandbox outbreak on the real contact graph", () => {
    const { outbreak, edges } = simulateCustomOutbreak(ward, 1115, 86_400, 0.3, 17);
    expect(outbreak.origin).toBe(1115);
    expect(edges.length).toBeGreaterThanOrEqual(3);
    registerCustomOutbreakInWard(ward, outbreak, edges);
    const s = initialState(outbreak, ward);
    expect(s.mission.difficulty).toBe("Custom");
    expect(s.mission.firstAlertT).toBeGreaterThan(s.mission.startT);
  });

  it("computes Direct-Only Policy baseline cleanly for all 5 missions", () => {
    for (const ob of ward.outbreaks.filter(o => !o.id.startsWith("custom-"))) {
      const s = initialState(ob, ward);
      const base = computeDirectOnlyBaseline(ward, ob, s.mission);
      const full = computeTimelineOutcomes(ward, ob, new Map());
      expect(base.cases).toBeGreaterThanOrEqual(1);
      expect(base.cases).toBeLessThanOrEqual(full.infectedAt.size);
    }
  });

  it("walks cleanly through all 4 steps of the 7-person Training Ward tutorial to Gold", async () => {
    const { buildTutorialWardJson, getTutorialStep, TUT_HUB_NURSE, TUT_FIRST_PAT, TUT_ORIGIN_DOC } =
      await import("./tutorial.js");
    const tutWard = buildWard(buildTutorialWardJson());
    expect(tutWard.people.length).toBe(7);

    let s = initialState(tutWard.outbreaks[0], tutWard);
    expect(s.paused).toBe(true);
    expect(s.detected.has(TUT_FIRST_PAT)).toBe(true);
    expect(getTutorialStep(s)?.step).toBe(1);

    // Step 1: 2-hop Relate Trace
    s = applyTraceRibbons(
      s,
      tutWard,
      TUT_FIRST_PAT,
      [
        { kind: "backward", hop: 1, fromId: TUT_HUB_NURSE, toId: TUT_FIRST_PAT, contactT: 19 * 3600, durationS: 420, casesReached: 1, isTopSource: true },
        { kind: "backward", hop: 2, fromId: TUT_ORIGIN_DOC, toId: TUT_HUB_NURSE, contactT: 8 * 3600 + 1800, durationS: 360, casesReached: 1 },
      ],
      dummyCypher,
    );
    expect(getTutorialStep(s)?.step).toBe(2);

    // Step 2: Rapid Swab on Nurse #9002
    s = applySwab(s, tutWard, TUT_HUB_NURSE, 8 * 3600 + 1800, dummyCypher);
    expect(s.swabbed.get(TUT_HUB_NURSE)?.status).toBe("contagious");
    expect(getTutorialStep(s)?.step).toBe(3);

    // Step 3: Quarantine Nurse #9002
    s = applyQuarantine(s, tutWard, TUT_HUB_NURSE);
    expect(getTutorialStep(s)?.step).toBe(4);

    // Step 4: Resume to end — all 3 remaining transmissions averted -> Gold!
    s = { ...s, paused: false };
    let guard = 0;
    while (!s.over && guard++ < 20) {
      const nt = nextEventTime(s, tutWard);
      s = advanceClock(s, tutWard, Math.max(60, nt - s.liveT + 1));
    }
    expect(s.over).toBe(true);
    const bench = evaluateBenchmark(s, tutWard);
    expect(bench.yourAverted).toBe(3);
    expect(bench.yourCases).toBe(3);
    expect(bench.directOnlyCases).toBe(6);
    expect(bench.rank).toBe("Gold");
  });

  it("guards against swabbing confirmed positives, refunds released quarantine beds, and triggers Morning Shift Handoff on new day", async () => {
    const { releaseQuarantine, dismissDayHandoff } = await import("./game.js");
    const ob2 = ward.outbreaks.find(o => o.id === "ob-2")!;
    let s = initialState(ob2, ward);
    expect(s.budget.swabs).toBe(8);
    expect(s.budget.quarantines).toBeGreaterThanOrEqual(3);

    // Advance to first positive alert
    s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 10);
    const firstPos = s.mission.firstAlertPerson;
    expect(s.detected.has(firstPos)).toBe(true);

    // Swabbing an already-detected POSITIVE should NOT consume a swab
    const swabsBefore = s.budget.swabs;
    s = applySwab(s, ward, firstPos, s.mission.firstAlertT - 1000, dummyCypher);
    expect(s.budget.swabs).toBe(swabsBefore);

    // Quarantine + Release refunds the isolation bed
    const quarBefore = s.budget.quarantines;
    s = applyQuarantine(s, ward, firstPos);
    expect(s.budget.quarantines).toBe(quarBefore - 1);
    expect(s.quarantined.has(firstPos)).toBe(true);
    s = releaseQuarantine(s, ward, firstPos);
    expect(s.budget.quarantines).toBe(quarBefore);
    expect(s.quarantined.has(firstPos)).toBe(false);

    // Advance across midnight into next day -> Morning Shift Handoff + resupply
    s = { ...s, paused: false, budget: { swabs: 3, quarantines: 1, traces: 2 } };
    let sawHandoff = false;
    let guard = 0;
    while (!s.over && guard++ < 40) {
      const nt = nextEventTime(s, ward);
      s = advanceClock(s, ward, Math.max(60, nt - s.liveT + 1));
      if (s.dayHandoff) {
        sawHandoff = true;
        expect(s.paused).toBe(true);
        expect(s.dayHandoff.swabsAdded).toBe(2);
        expect(s.dayHandoff.quarAdded).toBe(1);
        expect(s.budget.swabs).toBe(5);
        expect(s.budget.quarantines).toBe(2);
        s = dismissDayHandoff(s);
        expect(s.dayHandoff).toBeNull();
        expect(s.paused).toBe(false);
        break;
      }
      if (s.paused && !s.over) s = { ...s, paused: false };
    }
    expect(sawHandoff).toBe(true);
  });

  it("defaults to 4x speed, rewards +1 Quarantine Bed every 3 averted, and runs 3-source Metro General Surge cleanly", async () => {
    const { buildMegaWardJson, MEGA_SRC_1, MEGA_SRC_2, MEGA_SRC_3 } = await import("./megaWard.js");
    const { DEFAULT_SPEED, isOutbreakContained } = await import("./game.js");
    const megaWard = buildWard(buildMegaWardJson());
    expect(megaWard.people.length).toBe(32);

    let s = initialState(megaWard.outbreaks[0], megaWard);
    expect(s.speed).toBe(DEFAULT_SPEED);
    expect(s.speed).toBe(180);

    // Advance to Wave 1 first alert (D1 10:15)
    s = advanceClock(s, megaWard, s.mission.firstAlertT - s.liveT + 10);
    expect(s.detected.has(5002)).toBe(true);

    // Isolate Source 1 (#5011) -> NOT fully contained because Sources 2 & 3 are independent!
    s = applyQuarantine(s, megaWard, MEGA_SRC_1);
    expect(isOutbreakContained(s, megaWard)).toBe(false);

    // Advance through Wave 1 averted transmissions -> 3+ averted earns +1 Quarantine Bed!
    const bedsAfterQ1 = s.budget.quarantines;
    s = { ...s, paused: false };
    let sawFever = false;
    let sawBedReward = false;
    let guard = 0;
    while (!s.over && guard++ < 60) {
      const nt = nextEventTime(s, megaWard);
      s = advanceClock(s, megaWard, Math.max(60, nt - s.liveT + 1));
      if (s.avertedRewardsClaimed >= 1 && !sawBedReward) {
        sawBedReward = true;
        expect(s.budget.quarantines).toBeGreaterThan(bedsAfterQ1);
      }
      if (s.feverAlerts.size > 0) {
        sawFever = true;
        const fid = [...s.feverAlerts.keys()][0];
        s = applySwab(s, megaWard, fid, null, dummyCypher);
        expect(s.feverAlerts.has(fid)).toBe(false);
        expect(s.swabbed.get(fid)?.status).toBe("clean");
      }
      // When Wave 2 (#5009) alerts, isolate independent Source 2 (#5022)
      if (s.detected.has(5009) && !s.quarantined.has(MEGA_SRC_2)) {
        s = applyQuarantine(s, megaWard, MEGA_SRC_2);
      }
      // When Wave 3 (#5017) alerts on Day 2, isolate independent Source 3 (#5029) & silent #5026
      if (s.detected.has(5017) && !s.quarantined.has(MEGA_SRC_3)) {
        s = applyQuarantine(s, megaWard, MEGA_SRC_3);
        s = applyQuarantine(s, megaWard, 5026);
        expect(isOutbreakContained(s, megaWard)).toBe(true);
      }
      if (s.dayHandoff) s = { ...s, dayHandoff: null, paused: false };
      if (s.paused && !s.over) s = { ...s, paused: false };
    }
    expect(sawBedReward).toBe(true);
    expect(sawFever).toBe(true);
    expect(s.over).toBe(true);
    const bench = evaluateBenchmark(s, megaWard);
    expect(bench.rank).toBe("Gold");
  });

  it("protects healthy isolated recipients and preserves past averted outcomes when releasing late", async () => {
    const { buildInvestigationCypher, releaseQuarantine } = await import("./game.js");
    const ob1 = ward.outbreaks.find(o => o.id === "ob-1")!;
    const obEdges = [...(ward.truth.get("ob-1")?.values() ?? [])];

    // 1. Pre-isolating every future recipient BEFORE they get exposed protects all of them!
    const preIsolated = new Map<number, number>();
    for (const e of obEdges) preIsolated.set(e.to, 0);
    const protectedOut = computeTimelineOutcomes(ward, ob1, preIsolated);
    expect(protectedOut.activeEdges.length).toBe(0);
    expect(protectedOut.avertedEdges.length).toBe(obEdges.length);

    // 2. Isolating the source (#1114), advancing past blocked edges, and releasing late NEVER rewrites history
    let s = initialState(ob1, ward);
    s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 10);
    s = applyQuarantine(s, ward, ob1.origin);
    s = { ...s, paused: false };
    // Advance close to end of shift (after all scheduled transmissions of ob-1)
    const lastEdgeT = Math.max(...obEdges.map(e => e.t));
    s = advanceClock(s, ward, Math.max(60, lastEdgeT - s.liveT + 60));
    const beforeRelease = computeTimelineOutcomes(ward, ob1, s.quarantined, s.quarantineLog);
    expect(beforeRelease.avertedEdges.length).toBe(11);

    // Release the source AFTER those contacts passed -> history must stay 11 averted!
    s = releaseQuarantine(s, ward, ob1.origin);
    expect(s.quarantined.has(ob1.origin)).toBe(false);
    const afterRelease = computeTimelineOutcomes(ward, ob1, s.quarantined, s.quarantineLog);
    expect(afterRelease.avertedEdges.length).toBe(11);
    const bench = evaluateBenchmark(s, ward);
    expect(bench.yourAverted).toBe(11);
    expect(bench.yourQuarantined).toBe(1);

    // 3. Exportable portable Cypher write-back captures the investigation & release timestamp
    const cypher = buildInvestigationCypher(s);
    expect(cypher).toContain(`CREATE (inv:Investigation {id: "${s.investigationId}"`);
    expect(cypher).toContain(`:QUARANTINED {at:`);
    expect(cypher).toContain(`released_at:`);
  });

  it("stores equal-rules PolicyRuns (with swabs & origin_found) in public/ward.json", () => {
    expect(ward.policyRuns.length).toBe(150);
    const byPol = (p: string) => ward.policyRuns.filter(r => r.policy === p);
    const direct = byPol("direct");
    const graph  = byPol("graph");
    expect(direct.length).toBe(50);
    expect(graph.length).toBe(50);

    const avg = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const directSwabs = avg(direct.map(r => r.swabs ?? 0));
    const graphSwabs  = avg(graph.map(r => r.swabs ?? 0));
    const directOrig  = avg(direct.map(r => r.origin_found ?? 0));
    const graphOrig   = avg(graph.map(r => r.origin_found ?? 0));
    const directAv    = avg(direct.map(r => r.averted));
    const graphAv     = avg(graph.map(r => r.averted));

    // Both policies use swabs under identical caps (<= 8 swabs, <= 4 beds)
    expect(directSwabs).toBeGreaterThan(4);
    expect(directSwabs).toBeLessThanOrEqual(8);
    expect(graphSwabs).toBeLessThanOrEqual(8);
    // Under strictly equal rules, time-respecting graph tracing wins on both source-finding and averted cases
    expect(graphOrig).toBeGreaterThan(directOrig);
    expect(graphAv).toBeGreaterThan(directAv);
  });

  it("decodes compact tuple-encoded contacts from public/ward.json", () => {
    expect(Array.isArray(wardJson.contacts[0])).toBe(true);
    expect(ward.contacts.length).toBe(14037);
    expect(ward.contacts[0]).toHaveProperty("a");
    expect(ward.contacts[0]).toHaveProperty("duration_s");
  });

  it("round-trips zero-backend shareable replay URLs with exact averted & rank fidelity", async () => {
    const { encodeReplayHash, decodeReplayHash, hydrateReplayState, releaseQuarantine } = await import("./game.js");
    const ob1 = ward.outbreaks.find(o => o.id === "ob-1")!;
    let s = initialState(ob1, ward);
    s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 10);
    s = applySwab(s, ward, ob1.origin, ob1.t0, dummyCypher);
    s = applyQuarantine(s, ward, ob1.origin);
    s = advanceClock(s, ward, 2000);
    s = releaseQuarantine(s, ward, ob1.origin);

    const hash = encodeReplayHash(s);
    expect(hash.startsWith("#replay=")).toBe(true);
    expect(hash.length).toBeLessThan(180);

    const decoded = decodeReplayHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded!.m).toBe("ob-1");
    expect(decoded!.q.length).toBe(1);
    expect(decoded!.q[0][2]).not.toBeNull(); // release timestamp preserved!

    const hydrated = hydrateReplayState(decoded!, ward);
    expect(hydrated).not.toBeNull();
    expect(hydrated!.replayMode).toBe(true);
    expect(hydrated!.over).toBe(true);

    const origBench = evaluateBenchmark(s, ward);
    const replayBench = evaluateBenchmark(hydrated!, ward);
    expect(replayBench.yourAverted).toBe(origBench.yourAverted);
    expect(replayBench.yourCases).toBe(origBench.yourCases);
    expect(replayBench.rank).toBe(origBench.rank);

    expect(decodeReplayHash("#replay=!!!invalid!!!")).toBeNull();
    expect(decodeReplayHash("")).toBeNull();
  });

  it("imports custom ward contact CSVs locally (episode rows + ping coalescing) and simulates outbreaks", async () => {
    const { parseWardContactsCsv, SAMPLE_WARD_CSV } = await import("./ward.js");
    const parsed = parseWardContactsCsv(SAMPLE_WARD_CSV);
    expect(parsed.peopleCount).toBe(12);
    expect(parsed.contactCount).toBe(15);

    const csvWard = buildWard(parsed.wardJson);
    const { outbreak, edges } = simulateCustomOutbreak(csvWard, 101, 0, 0.85, 7);
    expect(outbreak.origin).toBe(101);
    expect(edges.length).toBeGreaterThanOrEqual(1);

    // SocioPatterns 5-col ping coalescing (t a b role_a role_b)
    const pings = [
      "1000 10 20 NUR PAT",
      "1020 10 20 NUR PAT",
      "1040 10 20 NUR PAT",
      "5000 20 30 PAT MED",
    ].join("\n");
    const coalesced = parseWardContactsCsv(pings);
    expect(coalesced.peopleCount).toBe(3);
    expect(coalesced.contactCount).toBe(2); // first 3 pings merged into 1 episode!
    expect(() => parseWardContactsCsv("")).toThrow();
  });

  it("enforces Ward Staffing stakes and triggers Ward Shutdown at <= 40% when isolating healthy staff", async () => {
    const { computeWardHealth } = await import("./game.js");
    const ob1 = ward.outbreaks.find(o => o.id === "ob-1")!;
    let s = initialState(ob1, ward);
    // Give 5 beds so we can test 4 healthy-staff isolations (100% -> 85% -> 70% -> 55% -> 40% shutdown)
    s = { ...s, budget: { ...s.budget, quarantines: 5 } };

    const outcomes = computeTimelineOutcomes(ward, ob1, s.quarantined);
    const healthyStaff = ward.people
      .filter(p => p.role !== "PAT" && !outcomes.infectedAt.has(p.id))
      .slice(0, 4);
    expect(healthyStaff.length).toBe(4);

    expect(computeWardHealth(s, ward).staffingPct).toBe(100);
    s = applyQuarantine(s, ward, healthyStaff[0].id);
    expect(computeWardHealth(s, ward).staffingPct).toBe(85);
    expect(s.over).toBe(false);

    s = applyQuarantine(s, ward, healthyStaff[1].id);
    s = applyQuarantine(s, ward, healthyStaff[2].id);
    expect(computeWardHealth(s, ward).staffingPct).toBe(55);
    expect(computeWardHealth(s, ward).status).toBe("critical");
    expect(s.over).toBe(false);

    // 4th healthy staff member isolated -> 40% staffing -> Ward Shutdown!
    s = applyQuarantine(s, ward, healthyStaff[3].id);
    expect(computeWardHealth(s, ward).staffingPct).toBe(40);
    expect(computeWardHealth(s, ward).status).toBe("collapsed");
    expect(s.over).toBe(true);
    expect(s.collapsedReason).toContain("Ward Shutdown");
  });

  it("toggles live 3D trace overlay between Relate 2-Hop Graph and Flat 1-Hop Badge List", async () => {
    const { toggleTraceViewMode } = await import("./game.js");
    const ob1 = ward.outbreaks.find(o => o.id === "ob-1")!;
    let s = initialState(ob1, ward);
    const anchor = s.mission.firstAlertPerson;
    const graphRibbons = [{
      kind: "backward" as const,
      hop: 1 as const,
      fromId: ob1.origin,
      toId: anchor,
      contactT: 331_500,
      durationS: 300,
      casesReached: 1,
      isTopSource: true,
    }];
    const flatRibbons = [{
      kind: "backward" as const,
      hop: 1 as const,
      fromId: 1109,
      toId: anchor,
      contactT: 332_000,
      durationS: 20,
      casesReached: 1,
      isTopSource: true,
    }];

    s = applyTraceRibbons(s, ward, anchor, graphRibbons, dummyCypher, flatRibbons);
    expect(s.traceOverlay?.viewMode).toBe("graph");
    expect(s.traceOverlay?.flatRibbons?.length).toBe(1);
    expect(s.traceOverlay?.flatTopDecoyId).toBe(1109);
    // Single-case trace must NOT claim "Likely source" spoiler
    expect(s.banner?.text.toLowerCase()).not.toContain("likely source");

    const flatState = toggleTraceViewMode(s, "flat");
    expect(flatState.traceOverlay?.viewMode).toBe("flat");
    expect(flatState.banner?.text).toContain("Flat 1-Hop");

    const backToGraph = toggleTraceViewMode(flatState, "graph");
    expect(backToGraph.traceOverlay?.viewMode).toBe("graph");
  });

  it("generates deterministic memorable clinical names via personName and personLabel", async () => {
    const { personName, personLabel } = await import("./fmt.js");
    const p = ward.byId.get(1114)!;
    expect(personName(p)).toBe(personName(p));
    expect(personLabel(p)).toContain(`#${p.id}`);
    expect(personLabel(p)).toMatch(/^(Nurse|Dr\.|Patient|Admin)\s+\S+\s+#1114$/);
  });
});



