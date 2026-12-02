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
  /** truth.get(outbreakId).get(infecteeId) = the INFECTED edge */
  truth: Map<string, Map<number, InfectedEdge>>;
}

// ─── Live Shift Commander game state ──────────────────────────────────────────

export type ToolId = "swab" | "quarantine" | "trace" | null;
export type SwabStatus = "clean" | "incubating" | "contagious";

export interface SwabRecord {
  personId: number;
  status: SwabStatus;
  atT: number;
  infectedAt: number | null;
}

export interface TraceRibbon {
  kind: "backward" | "forward";
  fromId: number;
  toId: number;
  contactT: number;
  durationS: number;
  casesReached: number;
  isTopSource?: boolean;
}

export interface TraceOverlay {
  anchorId: number;
  atT: number;
  ribbons: TraceRibbon[];
  topSourceId: number | null;
  topSourceCases: number;
}

export interface MissionMeta {
  id: string;
  title: string;
  subtitle: string;
  difficulty: "Intro" | "Tactical" | "Hard";
  startT: number;
  minViewT: number;
  endT: number;
  firstAlertPerson: number;
  firstAlertT: number;
  detectDelay: number;
  budgets: { swabs: number; quarantines: number; traces: number };
}

export interface AlertEvent {
  id: string;
  t: number;
  personId: number;
  kind: "positive" | "averted" | "contained";
  message: string;
}

export interface TimelineOutcomes {
  activeEdges: InfectedEdge[];
  avertedEdges: InfectedEdge[];
  /** personId → infection time in the current (post-quarantine) timeline */
  infectedAt: Map<number, number>;
  /** people saved because their infector was quarantined in time */
  avertedPeople: Set<number>;
}

export interface PolicyBenchmark {
  baselineCases: number;          // secondary + origin in unmitigated outbreak
  baselineSecondary: number;      // secondary transmissions in unmitigated outbreak
  directOnlyCases: number;
  directOnlyQuarantined: number;
  yourCases: number;
  yourAverted: number;
  yourQuarantined: number;
  unnecessaryQuarantines: number;
  percentAverted: number;
  rank: "Gold" | "Silver" | "Bronze" | "Uncontained";
}

export interface CypherLogEntry {
  label: string;
  cypher: string;
  params: unknown;
  elapsedMs: number;
  cliCommand: string;
}

export interface GameState {
  outbreak: Outbreak;
  mission: MissionMeta;
  /** Real hospital clock ("NOW") — interventions take effect here */
  liveT: number;
  /** CCTV playback cursor (<= liveT) — freely scrubbable into the past */
  viewT: number;
  paused: boolean;
  /** Simulated seconds per real second (e.g., 60 = 1x, 240 = 4x, 900 = Fast) */
  speed: number;
  activeTool: ToolId;
  budget: { swabs: number; quarantines: number; traces: number };
  /** People who have been revealed positive via symptom onset (id → detectedAtT) */
  detected: Map<number, number>;
  /** People explicitly swabbed by the player (id → latest SwabRecord) */
  swabbed: Map<number, SwabRecord>;
  /** People quarantined by the player (id → quarantinedAtT) */
  quarantined: Map<number, number>;
  /** Active Relate Graph Trace overlay (golden backward + coral forward ribbons) */
  traceOverlay: TraceOverlay | null;
  /** Set of averted edge keys (`from-to`) already popped as shield notifications */
  poppedAverted: Set<string>;
  /** Recent toast/event feed (newest first) */
  alerts: AlertEvent[];
  /** Banner message shown until dismissed or next action */
  banner: { text: string; tone: "alert" | "info" | "success" } | null;
  /** Whether the mission has ended (Day 4 end or full containment) */
  over: boolean;
  /** True when viewing the post-mission full replay */
  replayMode: boolean;
  /** Last executed Relate Cypher query for the collapsible drawer */
  lastCypher: CypherLogEntry | null;
  /** Day index last granted a daily swab refresh */
  lastRefreshDay: number;
}

// ─── Worker message protocol ──────────────────────────────────────────────────

export interface BackwardTraceRow {
  person_id: number;
  role: string;
  cases_reached: number;
  latest_contact: number;
  total_contact_s: number;
}

export interface ForwardExposureRow {
  person_id: number;
  role: string;
  first_exposure: number;
  last_exposure: number;
  total_contact_s: number;
}

export type WorkerCmd =
  | { cmd: "load-ward"; payload: WardJson }
  | { cmd: "observe";   payload: { personId: number } }
  | { cmd: "scan";      payload: { personId: number; outbreakId: string } }
  | { cmd: "backward-trace"; payload: { cases: { id: number; t: number }[]; windowStart: number; excluded: number[] } }
  | { cmd: "forward-exposure"; payload: { personId: number; since: number; until: number; excluded: number[] } }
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
