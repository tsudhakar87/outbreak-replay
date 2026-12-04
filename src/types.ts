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
  id: string;       // "ob-1" … "ob-5", "mega-1", "tut-0", or "custom-..."
  origin: number;   // person id of primary patient zero
  t0: number;       // infection time of primary patient zero (seconds)
  /** Additional independent outbreak sources (multi-wave / multi-entry surges) */
  extraOrigins?: { id: number; t0: number }[];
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

export interface PolicyRun {
  seed: number;
  origin: number;
  t0: number;
  policy: "none" | "direct" | "graph";
  infected: number;
  quarantined: number;
  averted: number;
  swabs?: number;
  origin_found?: number;
}

export interface PolicyShootoutRow {
  policy: string;
  runs: number;
  avg_infected: number;
  avg_averted: number;
  avg_quarantined: number;
  avg_swabs: number;
  origin_found_rate: number;
  total_averted: number;
  total_quarantined: number;
}

export interface QuarantineInterval {
  personId: number;
  start: number;
  /** null while still isolated; set to release timestamp when released so history is preserved */
  end: number | null;
}

/** Pre-built derived data for fast in-memory access (layout, status checks). */
export interface Ward {
  people: Person[];
  contacts: Contact[];
  outbreaks: Outbreak[];
  infected: InfectedEdge[];
  policyRuns: PolicyRun[];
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
  hop: 1 | 2 | 3;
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
  /** Naive flat 1-hop badge-list ribbons for live 3D "Relate Graph vs Flat List" comparison */
  flatRibbons?: TraceRibbon[];
  /** Active visualization mode in 3D */
  viewMode?: "graph" | "flat";
  topSourceId: number | null;
  topSourceCases: number;
  /** Top decoy flagged by naive flat badge list (for side-by-side contrast) */
  flatTopDecoyId?: number | null;
}

export interface WardHealth {
  activeCases: number;
  cleanStaffIsolated: number;
  staffingPct: number;
  infectedPct: number;
  status: "stable" | "strained" | "critical" | "collapsed";
}

export interface AgentStep {
  id: number;
  atT: number;
  tool: string;
  elapsedMs: number;
  summary: string;
  tone: "info" | "alert" | "success";
}

export interface MissionMeta {
  id: string;
  title: string;
  subtitle: string;
  difficulty: "Intro" | "Tactical" | "Hard" | "Custom";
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
  rows?: Record<string, unknown>[];
}

export interface DayHandoff {
  day: number;
  swabsAdded: number;
  quarAdded: number;
  tracesAdded: number;
  detectedCount: number;
  avertedCount: number;
  isolatedCount: number;
}

export interface GameState {
  outbreak: Outbreak;
  mission: MissionMeta;
  /** Unique id for the live (:Investigation) node written back into Relate WASM */
  investigationId: string;
  /** Real hospital clock ("NOW") — interventions take effect here */
  liveT: number;
  /** CCTV playback cursor (<= liveT) — freely scrubbable into the past */
  viewT: number;
  paused: boolean;
  /** Simulated seconds per real second (45 = 0.5x, 90 = 1x, 180 = 2x default, 360 = 4x) */
  speed: number;
  activeTool: ToolId;
  budget: { swabs: number; quarantines: number; traces: number };
  /** People who have been revealed positive via symptom onset (id → detectedAtT) */
  detected: Map<number, number>;
  /** Unconfirmed fever alerts (false-alarm scares that require swabbing to verify) */
  feverAlerts: Map<number, number>;
  /** People explicitly swabbed by the player (id → latest SwabRecord) */
  swabbed: Map<number, SwabRecord>;
  /** People currently quarantined by the player (id → quarantinedAtT) */
  quarantined: Map<number, number>;
  /** Full history of isolation intervals so releasing someone never rewrites past averted outcomes */
  quarantineLog: QuarantineInterval[];
  /** Active Relate Graph Trace overlay (multi-hop golden backward + coral forward ribbons) */
  traceOverlay: TraceOverlay | null;
  /** Person ids highlighted in electric cyan from an interactive Cypher Explorer query */
  queryHighlights: Set<number>;
  /** Set of averted edge keys (`from-to`) already popped as shield notifications */
  poppedAverted: Set<string>;
  /** Count of 3-averted quarantine bed bonuses already claimed */
  avertedRewardsClaimed: number;
  /** Recent toast/event feed (newest first) */
  alerts: AlertEvent[];
  /** Banner message shown until dismissed or next action */
  banner: { text: string; tone: "alert" | "info" | "success" } | null;
  /** Whether the mission has ended (Day 4 end, full containment, or Ward Shutdown) */
  over: boolean;
  /** Non-null if the ward suffered a staffing or outbreak collapse */
  collapsedReason?: string | null;
  /** True when viewing the post-mission full replay */
  replayMode: boolean;
  /** Last executed Relate Cypher query for the collapsible explorer drawer */
  lastCypher: CypherLogEntry | null;
  /** Day index last granted a daily shift resupply */
  lastRefreshDay: number;
  /** Pending Morning Shift Handoff modal when crossing into a new day */
  dayHandoff: DayHandoff | null;
}

// ─── Worker message protocol ──────────────────────────────────────────────────

export interface BackwardTraceRow {
  person_id: number;
  role: string;
  via_id?: number;
  cases_reached: number;
  latest_contact: number;
  total_contact_s: number;
}

export interface TwoHopChainRow {
  person_id: number;
  role: string;
  via_id: number;
  via_role: string;
  cases_reached: number;
  hop2_t: number;
  hop1_t: number;
  total_contact_s: number;
  via_contact_s: number;
}

export interface FlatBadgeRow {
  person_id: number;
  role: string;
  latest_contact: number;
  total_contact_s: number;
}

export interface ForwardExposureRow {
  person_id: number;
  role: string;
  via_id?: number;
  first_exposure: number;
  last_exposure?: number;
  total_contact_s: number;
}

export type WorkerCmd =
  | { cmd: "load-ward"; payload: WardJson }
  | { cmd: "observe";   payload: { personId: number } }
  | { cmd: "scan";      payload: { personId: number; outbreakId: string } }
  | { cmd: "backward-trace"; payload: { cases: { id: number; t: number }[]; windowStart: number; excluded: number[] } }
  | { cmd: "backward-trace-step"; payload: { frontier: { id: number; t: number; case_id: number }[]; windowStart: number; excluded: number[] } }
  | { cmd: "two-hop-temporal-chain"; payload: { cases: { id: number; t: number }[]; minLag: number; windowStart: number; excluded: number[] } }
  | { cmd: "flat-badge-list"; payload: { personId: number; until: number; windowStart: number; excluded: number[] } }
  | { cmd: "forward-exposure"; payload: { personId: number; since: number; until: number; excluded: number[] } }
  | { cmd: "forward-exposure-step"; payload: { frontier: { id: number; t: number }[]; until: number; excluded: number[] } }
  | { cmd: "start-investigation"; payload: { invId: string; outbreakId: string; t: number } }
  | { cmd: "record-swab"; payload: { invId: string; personId: number; t: number; status: string } }
  | { cmd: "record-quarantine"; payload: { invId: string; personId: number; t: number } }
  | { cmd: "record-trace"; payload: { invId: string; rows: { personId: number; hop: number; kind: string; t: number; dur: number }[] } }
  | { cmd: "register-custom-outbreak"; payload: { outbreak: Outbreak; edges: InfectedEdge[] } }
  | { cmd: "policy-shootout"; payload?: undefined }
  | { cmd: "run-raw-cypher"; payload: { query: string; params?: Record<string, unknown> } }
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

/** Compact contact tuple [a, b, start, end, duration_s, day] for slim JSON payloads */
export type ContactTuple = [number, number, number, number, number, number];

/** Shape of public/ward.json */
export interface WardJson {
  people:     { id: number; role: string }[];
  contacts:   (Contact | ContactTuple)[];
  outbreaks:  Outbreak[];
  infected:   { outbreak: string; from: number; to: number; t: number; via_start: number; via_end: number }[];
  policyRuns?: PolicyRun[];
}
