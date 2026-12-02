/**
 * tutorial.ts — Self-contained 7-person synthetic "Training Ward" tutorial.
 *
 * Teaches the full Live Shift Commander loop in ~60 seconds with zero clutter:
 *   Step 1: Relate Graph Trace on Patient #9003 → reveals Hop-1 Nurse #9002 + Hop-2 Doctor #9001
 *   Step 2: Rapid Swab on Nurse #9002           → confirms CONTAGIOUS
 *   Step 3: Quarantine Nurse #9002              → seals Isolation Dome
 *   Step 4: Hit Play / Next                     → watch 3 mint AVERTED shields pop → Gold!
 *
 * Runs on the exact same @relate/relate-wasm engine & 3D WardScene as the real Lyon dataset.
 */
import type { GameState, WardJson } from "./types.js";

export const TUTORIAL_OUTBREAK_ID = "tut-0";
export const TUT_ORIGIN_DOC   = 9001; // Hidden Patient Zero (revealed via Hop 2!)
export const TUT_HUB_NURSE    = 9002; // Contagious hub (Hop 1 from Patient #9003)
export const TUT_FIRST_PAT    = 9003; // First symptomatic POSITIVE case
export const TUT_CLEAN_ADM    = 9004; // Clean red herring (visited earlier)
export const TUT_SAVED_NUR    = 9005; // Saved when Nurse #9002 is quarantined
export const TUT_SAVED_PAT    = 9006; // Saved when Nurse #9002 is quarantined
export const TUT_SAVED_DOC    = 9007; // Saved when Nurse #9002 is quarantined

export interface TutorialStep {
  step: 1 | 2 | 3 | 4;
  total: 4;
  text: string;
  /** DOM element id to gently pulse-highlight as the next action */
  highlightId: "card-trace" | "card-swab" | "card-quar" | "btn-play";
}

/**
 * Build a crisp 7-person synthetic WardJson (Day 1, 08:00–21:00).
 * Real timestamps in seconds from dataset epoch so fmtTime/fmtShort work identically.
 */
export function buildTutorialWardJson(): WardJson {
  const H = 3_600;
  const M = 60;

  // All 7 people are on-shift around 19:00–20:30 so the Training Ward feels tidy & alive
  const people = [
    { id: TUT_ORIGIN_DOC, role: "MED" },
    { id: TUT_HUB_NURSE,  role: "NUR" },
    { id: TUT_FIRST_PAT,  role: "PAT" },
    { id: TUT_CLEAN_ADM,  role: "ADM" },
    { id: TUT_SAVED_NUR,  role: "NUR" },
    { id: TUT_SAVED_PAT,  role: "PAT" },
    { id: TUT_SAVED_DOC,  role: "MED" },
  ];

  const c = (a: number, b: number, start: number, dur: number) => ({
    a,
    b,
    start,
    end: start + dur,
    duration_s: dur,
    day: 1,
  });

  const contacts = [
    // Morning: Doctor #9001 transmits to Nurse #9002 at D1 08:30 (Hop 2 upstream link!)
    c(TUT_ORIGIN_DOC, TUT_HUB_NURSE, 8 * H + 30 * M, 360),
    // Early evening: Admin #9004 drops off forms with Patient #9003 at D1 18:10 (clean decoy)
    c(TUT_CLEAN_ADM, TUT_FIRST_PAT, 18 * H + 10 * M, 120),
    // Evening rounds: Nurse #9002 visits Patient #9003 at D1 19:00 (Hop 1 transmission!)
    c(TUT_HUB_NURSE, TUT_FIRST_PAT, 19 * H, 420),
    // Ambient benign presence around 19:10 so everyone is visibly on shift
    c(TUT_ORIGIN_DOC, TUT_SAVED_DOC, 19 * H + 5 * M, 120),
    c(TUT_SAVED_NUR,  TUT_SAVED_PAT, 19 * H + 8 * M, 180),
    c(TUT_CLEAN_ADM,  TUT_SAVED_NUR, 19 * H + 12 * M, 60),
    // Upcoming shift rounds by Nurse #9002 (ALL 3 become AVERTED once quarantined!)
    c(TUT_HUB_NURSE, TUT_SAVED_NUR, 19 * H + 40 * M, 300),
    c(TUT_HUB_NURSE, TUT_SAVED_PAT, 19 * H + 55 * M, 360),
    c(TUT_HUB_NURSE, TUT_SAVED_DOC, 20 * H + 10 * M, 240),
    // Keep patients admitted through 20:30
    c(TUT_CLEAN_ADM, TUT_FIRST_PAT, 20 * H + 25 * M, 60),
    c(TUT_SAVED_DOC, TUT_SAVED_PAT, 20 * H + 25 * M, 60),
  ];

  // Outbreak tree: Dr. 9001 (t0=01:00) -> Nurse 9002 (08:30) -> Patient 9003 (19:00)
  // Plus 3 future rounds by Nurse 9002 (19:40, 19:55, 20:10) that get AVERTED!
  const outbreaks = [
    {
      id: TUTORIAL_OUTBREAK_ID,
      origin: TUT_ORIGIN_DOC,
      t0: 1 * H,
      infected_count: 5,
      beta: 0.35,
      seed: 0,
    },
  ];

  const infected = [
    { outbreak: TUTORIAL_OUTBREAK_ID, from: TUT_ORIGIN_DOC, to: TUT_HUB_NURSE, t: 8 * H + 30 * M,  via_start: 8 * H + 30 * M,  via_end: 8 * H + 36 * M },
    { outbreak: TUTORIAL_OUTBREAK_ID, from: TUT_HUB_NURSE,  to: TUT_FIRST_PAT, t: 19 * H,          via_start: 19 * H,          via_end: 19 * H + 7 * M },
    { outbreak: TUTORIAL_OUTBREAK_ID, from: TUT_HUB_NURSE,  to: TUT_SAVED_NUR, t: 19 * H + 40 * M, via_start: 19 * H + 40 * M, via_end: 19 * H + 45 * M },
    { outbreak: TUTORIAL_OUTBREAK_ID, from: TUT_HUB_NURSE,  to: TUT_SAVED_PAT, t: 19 * H + 55 * M, via_start: 19 * H + 55 * M, via_end: 20 * H + 1 * M },
    { outbreak: TUTORIAL_OUTBREAK_ID, from: TUT_HUB_NURSE,  to: TUT_SAVED_DOC, t: 20 * H + 10 * M, via_start: 20 * H + 10 * M, via_end: 20 * H + 14 * M },
  ];

  return { people, contacts, outbreaks, infected, policyRuns: [] };
}

/**
 * Pure step resolver for the 4-step interactive tutorial.
 * Derives progress directly from GameState so it can never get out of sync.
 */
export function getTutorialStep(state: GameState): TutorialStep | null {
  if (state.outbreak.id !== TUTORIAL_OUTBREAK_ID || state.over) return null;

  // Step 1: Run Relate Graph Trace on Patient #9003
  if (!state.traceOverlay && !state.swabbed.has(TUT_HUB_NURSE) && !state.quarantined.has(TUT_HUB_NURSE)) {
    return {
      step: 1,
      total: 4,
      text: "Step 1/4: Click Relate Graph Trace [3], then click Patient #9003.",
      highlightId: "card-trace",
    };
  }

  // Step 2: Confirm Nurse #9002 with Rapid Swab
  if (!state.swabbed.has(TUT_HUB_NURSE) && !state.quarantined.has(TUT_HUB_NURSE)) {
    return {
      step: 2,
      total: 4,
      text: "Step 2/4: Relate flagged Nurse #9002 (+ Hop-2 Doctor #9001). Swab [1] Nurse #9002.",
      highlightId: "card-swab",
    };
  }

  // Step 3: Quarantine Nurse #9002 before their next shift rounds
  if (!state.quarantined.has(TUT_HUB_NURSE)) {
    return {
      step: 3,
      total: 4,
      text: "Step 3/4: Confirmed CONTAGIOUS! Click Quarantine [2] on Nurse #9002.",
      highlightId: "card-quar",
    };
  }

  // Step 4: Resume playback and watch mint AVERTED shields pop!
  return {
    step: 4,
    total: 4,
    text: "Step 4/4: Nurse #9002 isolated! Click Play (or Next) to watch AVERTED shields pop.",
    highlightId: "btn-play",
  };
}
