/**
 * Pure game state machine.
 *
 * Every exported function is (GameState, ...) → GameState (or a derived value).
 * No async, no DOM, no DB calls — all data needed is passed as arguments.
 * This makes every game rule independently testable with Vitest.
 */
import type { Contact, FinishResult, GameState, Outbreak, StringPin, Ward } from "./types.js";
import { ROLE_LABEL } from "./fmt.js";

// ─── Constants ────────────────────────────────────────────────────────────────

export const LATENT_S = 36_000;    // 10 h incubation before contagious
export const TOTAL_S  = 347_640;   // dataset window (last timestamp)
export const DEFAULT_WIN_S = 86_400; // 1-day chronometer window
export const BUDGET = { obs: 8, scans: 10, hints: 2 };
export const RANKS = [
  { min: 0.85, label: "Disease Detective" },
  { min: 0.60, label: "Senior Investigator" },
  { min: 0.35, label: "Field Analyst" },
  { min: 0.01, label: "Trainee" },
  { min: 0.00, label: "Lost in time" },
];

// ─── Initial state ────────────────────────────────────────────────────────────

export function initialState(outbreak: Outbreak): GameState {
  return {
    outbreak,
    budget: { ...BUDGET },
    observed: new Set(),
    scanned: new Map([[outbreak.origin, true]]),  // origin pre-revealed
    strings: [],
    ghosts: new Set(),
    hint: new Set(),
    cursor: outbreak.t0 + LATENT_S + DEFAULT_WIN_S / 2,  // center on when spreading begins
    winSecs: DEFAULT_WIN_S,
    over: false,
    log: [],
    flash: new Set(),
  };
}

// ─── Derived reads (no mutation) ─────────────────────────────────────────────

/** The player's theory of when personId was infected, or null if unknown. */
export function infAt(state: GameState, personId: number): number | null {
  if (personId === state.outbreak.origin) return state.outbreak.t0;
  const s = state.strings.find(x => x.to === personId);
  return s ? s.via_start : null;
}

/**
 * Infection status of a person at time t under the player's theory.
 * 0 = not (yet) infected, 1 = infected but pre-contagious, 2 = contagious.
 */
export function statusAt(state: GameState, personId: number, t: number): 0 | 1 | 2 {
  const ti = state.over
    ? (state.scanned.get(personId) === true ? infAt(state, personId) : null)
    : infAt(state, personId);
  if (ti === null || ti > t) return 0;
  return t >= ti + LATENT_S ? 2 : 1;
}

/** All person ids currently visible on the stage. */
export function revealed(state: GameState, ward: Ward): Set<number> {
  const R = new Set([...state.scanned.keys(), ...state.observed, ...state.ghosts]);
  for (const k of state.observed) {
    for (const c of ward.adj.get(k) ?? []) {
      R.add(c.a);
      R.add(c.b);
    }
  }
  return R;
}

/** All contacts visible in the scene (from observed people's adjacency lists). */
export function visibleContacts(state: GameState, ward: Ward): Contact[] {
  const seen = new Set<Contact>();
  for (const k of state.observed)
    for (const c of ward.adj.get(k) ?? [])
      seen.add(c);
  return [...seen];
}

/** Person ids who are contagious at time t under the player's theory. */
export function contagiousAt(state: GameState, t: number): number[] {
  const result: number[] = [];
  for (const [id] of state.scanned) {
    if (statusAt(state, id, t) === 2) result.push(id);
  }
  return result;
}

/** The string pinned to `to`, if any. */
export function stringTo(state: GameState, to: number): StringPin | undefined {
  return state.strings.find(s => s.to === to);
}

// ─── State transitions ────────────────────────────────────────────────────────

function log(state: GameState, msg: string): GameState {
  return { ...state, log: [msg, ...state.log].slice(0, 6) };
}

export function applyObserve(
  state: GameState,
  personId: number,
  ward: Ward,
): GameState {
  if (state.budget.obs <= 0 || state.observed.has(personId)) return state;
  const person = ward.byId.get(personId)!;
  const contacts = ward.adj.get(personId) ?? [];
  const neighbours = new Set(contacts.flatMap(c => [c.a, c.b]));
  neighbours.delete(personId);
  const next: GameState = {
    ...state,
    budget: { ...state.budget, obs: state.budget.obs - 1 },
    observed: new Set([...state.observed, personId]),
    ghosts: new Set([...state.ghosts].filter(g => g !== personId)),
  };
  return log(next,
    `Observed ${ROLE_LABEL[person.role]} ${personId}: ` +
    `${contacts.length} meetings with ${neighbours.size} people over four days.`
  );
}

export function applyScan(
  state: GameState,
  personId: number,
  isInfected: boolean,
): GameState {
  if (state.budget.scans <= 0 || state.scanned.has(personId)) return state;
  let next: GameState = {
    ...state,
    budget: { ...state.budget, scans: state.budget.scans - 1 },
    scanned: new Map([...state.scanned, [personId, isInfected]]),
  };
  if (!isInfected) {
    // Remove any strings pointing to or from this person
    next = { ...next, strings: next.strings.filter(s => s.to !== personId && s.from !== personId) };
    next = log(next, `Scanned ${personId}: clean. Strings removed.`);
  } else {
    next = log(next, `Scanned ${personId}: infected. Follow the chain.`);
  }
  return checkLocks(next);
}

export function applyPin(state: GameState, pin: Omit<StringPin, "locked" | "correct">): GameState {
  if (state.over) return state;
  const existing = stringTo(state, pin.to);
  if (existing?.locked) return state;
  const next: GameState = {
    ...state,
    strings: [...state.strings.filter(s => s.to !== pin.to), { ...pin, locked: false }],
  };
  const msg = `String pinned: ${pin.from} → ${pin.to}.` +
    (!state.scanned.has(pin.to) ? ` Scan ${pin.to} to confirm.` : "");
  return checkLocks(log(next, msg));
}

export function applyUnpin(state: GameState, to: number): GameState {
  const s = stringTo(state, to);
  if (!s || s.locked) return state;
  return log(
    { ...state, strings: state.strings.filter(x => x.to !== to) },
    `Removed the string to ${to}.`
  );
}

export function applyHint(state: GameState, suggestions: number[]): GameState {
  if (state.budget.hints <= 0) return state;
  const newGhosts = new Set([...state.ghosts, ...suggestions.filter(id => !state.observed.has(id))]);
  return log(
    {
      ...state,
      budget: { ...state.budget, hints: state.budget.hints - 1 },
      hint: new Set(suggestions),
      ghosts: newGhosts,
    },
    `Graph hint: watch ${suggestions.join(", ")}.`
  );
}

/** Check whether any un-locked correct strings can be confirmed in groups of 3. */
export function checkLocks(state: GameState): GameState {
  // We only know who's infected from scanned results; truth lives in ward.
  // The caller (main.ts) passes the ward so we can compare against truth.
  // But checkLocks is called internally — we do it lazily after every action
  // by comparing strings to the ward truth via the outer applyLocks call.
  // For now, return unchanged; applyLocks (below) is the ward-aware version.
  return state;
}

/** Ward-aware lock check called from main.ts after every mutation. */
export function applyLocks(state: GameState, ward: Ward): GameState {
  const obTruth = ward.truth.get(state.outbreak.id)!;
  const candidates = state.strings.filter(s => {
    if (s.locked) return false;
    const edge = obTruth.get(s.to);
    return edge && edge.from === s.from;
  });
  const n = Math.floor(candidates.length / 3) * 3;
  if (!n) return state;

  const toConfirm = new Set(candidates.slice(0, n).map(s => s.to));
  const updated = state.strings.map(s =>
    toConfirm.has(s.to) ? { ...s, locked: true } : s
  );
  const ids = [...toConfirm].join(", ");
  return log(
    { ...state, strings: updated, flash: toConfirm },
    `The archive confirms ${n} string${n > 1 ? "s" : ""}: ${ids}. Locked in.`
  );
}

// ─── Finish ───────────────────────────────────────────────────────────────────

export function finish(state: GameState, ward: Ward, graphResult: Map<number, number>): FinishResult {
  const obTruth = ward.truth.get(state.outbreak.id)!;
  const infected = [...obTruth.keys()];
  const N = infected.length;

  // Score the player
  let you = 0, youExact = 0;
  const finalStrings = state.strings.map(s => {
    const edge = obTruth.get(s.to);
    const correct = !!edge && edge.from === s.from;
    const exact = correct && edge.via_start === s.via_start;
    if (correct) you++;
    if (exact) youExact++;
    return { ...s, correct };
  });

  // Score the graph algorithm
  let graph = 0, graphExact = 0;
  for (const [infecteeId, fromId] of graphResult) {
    const edge = obTruth.get(infecteeId);
    if (edge && edge.from === fromId) {
      graph++;
      if (graphResult.get(infecteeId) === edge.via_start) graphExact++;
    }
  }

  const ratio = N ? you / N : 0;
  const rank = RANKS.find(r => ratio >= r.min)!.label;
  const missed = infected.filter(id => !state.strings.find(s => s.to === id));
  const wrong = finalStrings.filter(s => !s.correct).length;

  const finalState: GameState = {
    ...state,
    strings: finalStrings,
    over: true,
    cursor: TOTAL_S,
  };

  return { state: finalState, you, youExact, graph, graphExact, total: N, rank, missed, wrong };
}
