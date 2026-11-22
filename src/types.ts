// ─── Ward data (loaded from public/ward.json) ────────────────────────────────

export type Role = "NUR" | "MED" | "PAT" | "ADM";

export interface Person {
  id: number;
  role: Role;
}

export interface Contact {
  a: number;        // person id
  b: number;        // person id
  start: number;    // seconds from dataset epoch
  end: number;
  duration_s: number;
  day: number;
}

export interface Outbreak {
  id: string;       // "ob-1" … "ob-5"
  origin: number;   // person id of patient zero
  t0: number;       // infection time of patient zero (seconds)
  infected_count: number;
  beta: number;
  seed: number;
}

export interface InfectedEdge {
  outbreak: string;
  from: number;     // infector person id
  to: number;       // infectee person id
  t: number;        // infection time (seconds)
  via_start: number;
  via_end: number;
}

/** Pre-built derived data for fast in-memory access (layout, status checks). */
export interface Ward {
  people: Person[];
  contacts: Contact[];
  outbreaks: Outbreak[];
  infected: InfectedEdge[];
  byId: Map<number, Person>;
  /** person id → contacts sorted by start */
  adj: Map<number, Contact[]>;
  /**
   * truth.get(outbreakId).get(infecteeId) = the INFECTED edge
   * Used by checkLocks() and finish() — hidden from the player.
   */
  truth: Map<string, Map<number, InfectedEdge>>;
}

// ─── Game state ───────────────────────────────────────────────────────────────

/** One string the player has pinned: "from infected to at that contact." */
export interface StringPin {
  from: number;
  to: number;
  via_start: number;
  via_end: number;
  locked: boolean;
  correct?: boolean; // filled in by finish()
}

export interface GameState {
  outbreak: Outbreak;
  budget: { obs: number; scans: number; hints: number };
  observed: Set<number>;          // person ids the player has observed
  scanned: Map<number, boolean>;  // id → infected?  (origin pre-seeded true)
  strings: StringPin[];
  ghosts: Set<number>;            // hinted but not yet observed
  hint: Set<number>;              // current hint highlight set
  /** Chronometer position in seconds; Number.POSITIVE_INFINITY = show all days */
  cursor: number;
  /** Chronometer window width in seconds (default 6 h = 21 600 s) */
  winSecs: number;
  over: boolean;
  log: string[];
  flash: Set<number>;             // recently locked — flash animation targets
}

export interface FinishResult {
  state: GameState;             // updated with correct flags + over=true
  you: number;                  // correct source strings
  youExact: number;             // correct source AND exact contact
  graph: number;                // graph algorithm's correct sources
  graphExact: number;
  total: number;                // total infected (excluding origin)
  rank: string;
  missed: number[];             // infected people with no string
  wrong: number;                // strings with wrong source
}

// ─── Worker message protocol ──────────────────────────────────────────────────

export type WorkerCmd =
  | { cmd: "load-ward"; payload: WardJson }
  | { cmd: "observe";   payload: { personId: number } }
  | { cmd: "scan";      payload: { personId: number; outbreakId: string } }
  | { cmd: "contagious-at"; payload: { outbreakId: string; t: number } }
  | { cmd: "could-spread";  payload: { outbreakId: string; windowStart: number; windowEnd: number } }
  | { cmd: "ask-graph";     payload: { frontier: { id: number; t: number }[]; windowEnd: number } }
  | { cmd: "graph-reconstruct"; payload: { frontier: { id: number; t: number }[]; infected: number[] } }
  | { cmd: "true-chain";    payload: { outbreakId: string } };

export interface WorkerResponse<T> {
  id: number;
  ok: true;
  result: { rows: T[]; cypher: string; params: unknown; elapsed_ms: number };
}
export interface WorkerError {
  id: number;
  ok: false;
  error: string;
}

/** Shape of public/ward.json */
export interface WardJson {
  people:    { id: number; role: string }[];
  contacts:  { a: number; b: number; start: number; end: number; duration_s: number; day: number }[];
  outbreaks: { id: string; origin: number; t0: number; infected_count: number; beta: number; seed: number }[];
  infected:  { outbreak: string; from: number; to: number; t: number; via_start: number; via_end: number }[];
}
