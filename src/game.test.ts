import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildWard } from "./ward.js";
import { buildChoreography, computeWardFrame, BEDS } from "./choreography.js";
import {
  advanceClock,
  applyQuarantine,
  applySwab,
  applyTrace,
  buildMissionCatalogue,
  computeDirectOnlyBaseline,
  computeTimelineOutcomes,
  evaluateBenchmark,
  initialState,
  nextEventTime,
  setViewTime,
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
    // NUR-1114 has active contacts around t = 335_240
    const q = new Map<number, number>([[1114, 330_000]]);
    const frame = computeWardFrame(ward, choreo, 335_240, q, new Set());
    const p = frame.poses.get(1114)!;
    expect(p.quarantined).toBe(true);
    expect(p.x).toBeGreaterThan(10.5);
    expect(frame.activePairs.some(pair => pair.a === 1114 || pair.b === 1114)).toBe(false);
  });
});

describe("Live Shift Commander Engine (all 5 real missions)", () => {
  const catalogue = buildMissionCatalogue(ward);

  it("builds valid missions for all 5 outbreaks", () => {
    expect(catalogue.length).toBe(5);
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
    // True optimal hub(s) per mission when isolated right at firstAlertT:
    const optimalTargets: Record<string, number[]> = {
      "ob-1": [1114],          // Nurse zero
      "ob-2": [1168],          // Doctor zero (prevents both twin hubs!)
      "ob-3": [1109],          // Incubating nurse exposed by PAT-1320
      "ob-4": [1209, 1098, 1391], // Admin zero + reception partner + positive patient hub
      "ob-5": [1109],          // Night-shift nurse zero
    };

    for (const ob of ward.outbreaks) {
      let s = initialState(ob, ward);
      s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 60);
      for (const targetId of optimalTargets[ob.id]) {
        s = applyQuarantine(s, ward, targetId);
      }
      // Advance to end of mission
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
    // Quarantine NUR-1114 at D4 20:20 before she infects MED-1152 at 20:45
    s = applyQuarantine(s, ward, 1114);
    s = { ...s, liveT: 336_000 };
    const swabbed = applySwab(s, ward, 1152, 333_940, dummyCypher);
    expect(swabbed.swabbed.get(1152)?.status).toBe("clean");
  });

  it("applies trace ribbons and respects CCTV view clamping", () => {
    const ob = ward.outbreaks.find(o => o.id === "ob-2")!;
    let s = initialState(ob, ward);
    s = advanceClock(s, ward, s.mission.firstAlertT - s.liveT + 60);
    s = applyTrace(
      s,
      ward,
      1385,
      [{ person_id: 1168, role: "MED", cases_reached: 1, latest_contact: 248_900, total_contact_s: 100 }],
      [],
      dummyCypher,
    );
    expect(s.traceOverlay?.topSourceId).toBe(1168);
    expect(s.budget.traces).toBe(s.mission.budgets.traces - 1);

    const scrubbedFuture = setViewTime(s, s.liveT + 99_999);
    expect(scrubbedFuture.viewT).toBe(s.liveT);
    const scrubbedPast = setViewTime(s, s.liveT - 3_600);
    expect(scrubbedPast.viewT).toBe(s.liveT - 3_600);
  });

  it("computes Direct-Only Policy baseline cleanly for all 5 missions", () => {
    for (const ob of ward.outbreaks) {
      const s = initialState(ob, ward);
      const base = computeDirectOnlyBaseline(ward, ob, s.mission);
      const full = computeTimelineOutcomes(ward, ob, new Map());
      expect(base.cases).toBeGreaterThanOrEqual(1);
      expect(base.cases).toBeLessThanOrEqual(full.infectedAt.size);
    }
  });
});
