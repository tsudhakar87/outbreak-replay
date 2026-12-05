/**
 * ui.ts — Handcrafted Indie-Game HUD, Interactive Cypher Explorer,
 * Clinical Dossier Evidence Lab & Debrief, and Single-Row Sandbox Toolbar.
 */
import type {
  AgentStep,
  GameState,
  MissionMeta,
  PolicyBenchmark,
  PolicyShootoutRow,
  ToolId,
  Ward,
} from "./types.js";
import { computeWardHealth, evaluateBenchmark, isOutbreakContained, nextEventTime, SPEEDS } from "./game.js";
import { fmtDuration, fmtShort, fmtTime, personLabel } from "./fmt.js";
import { getTutorialStep, TUTORIAL_OUTBREAK_ID } from "./tutorial.js";

// ─── Uniform Monochrome SVG Icon Set (zero OS emojis!) ────────────────────────

const ICO = {
  rewind:  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 19 2 12 11 5 11 19"/><polygon points="22 19 13 12 22 5 22 19"/></svg>`,
  play:    `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
  pause:   `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
  skip:    `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" y1="5" x2="19" y2="19"/></svg>`,
  volOn:   `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>`,
  volOff:  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`,
  grid:    `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>`,
  camera:  `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>`,
  csv:     `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  code:    `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
  flask:   `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3"/></svg>`,
  chart:   `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  close:   `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
  bolt:    `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>`,
  chevR:   `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
  chevD:   `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`,
  pulse:   `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>`,
  link:    `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`,
  info:    `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
  gear:    `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
};

// ─── Crisp inline SVGs for the 3 chunky Action Cards ──────────────────────────

const SVG_SWAB = `<svg viewBox="0 0 64 64" width="46" height="46" fill="none">
  <rect x="28" y="8" width="8" height="34" rx="4" transform="rotate(38 32 25)" fill="#1f6349"/>
  <ellipse cx="43" cy="18" rx="9" ry="12" transform="rotate(38 43 18)" fill="#fff" stroke="#1f6349" stroke-width="2.5"/>
  <path d="M16 44l6 6M14 52l4 4" stroke="#2d8a65" stroke-width="3" stroke-linecap="round"/>
  <circle cx="22" cy="20" r="3" fill="#4cd995"/>
  <path d="M46 42h8M50 38v8" stroke="#2d8a65" stroke-width="3" stroke-linecap="round"/>
</svg>`;

const SVG_QUAR = `<svg viewBox="0 0 64 64" width="46" height="46" fill="none">
  <path d="M32 7L12 15v15c0 13.5 8.6 24.4 20 27 11.4-2.6 20-13.5 20-27V15L32 7z" fill="#fff7e6" stroke="#b86e0c" stroke-width="3.2"/>
  <rect x="24" y="29" width="16" height="13" rx="3" fill="#d97706"/>
  <path d="M27 29v-4a5 5 0 0110 0v4" stroke="#8a4c04" stroke-width="3" stroke-linecap="round"/>
  <circle cx="32" cy="35.5" r="2" fill="#fff7e6"/>
</svg>`;

const SVG_TRACE = `<svg viewBox="0 0 64 64" width="46" height="46" fill="none">
  <path d="M14 44 L28 28 L40 34 L52 16" stroke="#c7522a" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="14" cy="44" r="6" fill="#ffcf5c" stroke="#7a3214" stroke-width="2.5"/>
  <circle cx="28" cy="28" r="5.5" fill="#fff" stroke="#c7522a" stroke-width="2.5"/>
  <circle cx="40" cy="34" r="5.5" fill="#fff" stroke="#c7522a" stroke-width="2.5"/>
  <circle cx="52" cy="16" r="6.5" fill="#ff5e62" stroke="#7a1c1e" stroke-width="2.5"/>
</svg>`;

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const TIME_COLS = new Set(["at", "t", "hop2_t", "latest_contact", "first_exposure", "via_start", "infected_at"]);

function fmtCell(col: string, v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") {
    if (TIME_COLS.has(col) && v >= 100 && v <= 400_000) return fmtShort(v);
    return Number.isInteger(v) ? String(v) : v.toFixed(2);
  }
  return String(v);
}

export type CypherPresetId = "hubs" | "twohop" | "writeback" | "shootout";

export class GameHUD {
  onTogglePlay:    (() => void) | null = null;
  onRewind:        (() => void) | null = null;
  onSetSpeed:      ((secsPerRealSec: number) => void) | null = null;
  onSkipNext:      (() => void) | null = null;
  onScrub:         ((t: number) => void) | null = null;
  onJumpLive:      (() => void) | null = null;
  onSelectTool:    ((tool: ToolId) => void) | null = null;
  onCancelTool:    (() => void) | null = null;
  onClearTrace:    (() => void) | null = null;
  onQuickAction:   ((personId: number, tool: Exclude<ToolId, null>) => void) | null = null;
  onResetCam:      (() => void) | null = null;
  onToggleMute:    (() => boolean) | null = null;
  onOpenMissions:  (() => void) | null = null;
  onOpenEvidence:  (() => void) | null = null;
  onExportCsv:     (() => void) | null = null;
  onFinishEarly:   (() => void) | null = null;
  onExploreReplay: (() => void) | null = null;
  onRetry:         (() => void) | null = null;
  onNextMission:   (() => void) | null = null;
  onRunCypher:     ((query: string) => void) | null = null;
  onCypherPreset:  ((preset: CypherPresetId) => void) | null = null;
  onClearQuery3D:  (() => void) | null = null;
  onReleaseQuarantine: ((personId: number) => void) | null = null;
  onDismissDayHandoff: (() => void) | null = null;
  onExportCypher: (() => void) | null = null;
  onOpenHealth: (() => void) | null = null;
  onShareReplay: (() => Promise<boolean> | boolean) | null = null;
  onToggleTraceView: ((mode: "graph" | "flat") => void) | null = null;
  onToggleAgent: (() => void) | null = null;

  private hudEl: HTMLElement;
  private debriefEl: HTMLElement;
  private dayModalEl: HTMLElement;
  private cypherOpen = false;
  private cctvOpen = false;
  private selectedPersonId: number | null = null;
  private inspectorRelateContacts: {
    personId: number;
    rows: { other_id: number; other_role: string; start: number; end: number; duration_s: number }[];
  } | null = null;
  private agentActive = false;
  private lastCopiedAt = 0;
  private lastSyncedCypherKey = "";
  private lastDayHandoffShown = 0;

  // Cached DOM refs
  private gearBtn!: HTMLButtonElement;
  private settingsMenu!: HTMLElement;
  private caseTitleEl!: HTMLElement;
  private muteBtn!: HTMLButtonElement;
  private hudCctvEl!: HTMLElement;
  private cctvToggleBtn!: HTMLButtonElement;
  private cctvDrawerEl!: HTMLElement;
  private playBtn!: HTMLButtonElement;
  private speedBtns: { btn: HTMLButtonElement; secsPerRealSec: number }[] = [];
  private skipBtn!: HTMLButtonElement;
  private clockEl!: HTMLElement;
  private modeEl!: HTMLElement;
  private scrubInput!: HTMLInputElement;
  private scrubMinEl!: HTMLElement;
  private scrubMaxEl!: HTMLElement;
  private wardCasesEl!: HTMLElement;
  private wardStaffEl!: HTMLElement;
  private agentToggleBtn!: HTMLButtonElement;
  private agentFeedEl!: HTMLElement;
  private agentFeedTitleEl!: HTMLElement;
  private agentFeedListEl!: HTMLElement;
  private agentStopBtn!: HTMLButtonElement;
  private debriefPillBtn!: HTMLButtonElement;
  private fxToastStack!: HTMLElement;
  private tickerEl!: HTMLElement;
  private tickerTextEl!: HTMLElement;
  private tickerResumeBtn!: HTMLButtonElement;
  private tickerFastFwdBtn!: HTMLButtonElement;
  private tickerCancelBtn!: HTMLButtonElement;
  private tickerClearTraceBtn!: HTMLButtonElement;
  private traceModeSegEl!: HTMLElement;
  private traceModeGraphBtn!: HTMLButtonElement;
  private traceModeFlatBtn!: HTMLButtonElement;
  private personCardEl!: HTMLElement;
  private cardSwab!: HTMLButtonElement;
  private cardQuar!: HTMLButtonElement;
  private cardTrace!: HTMLButtonElement;
  private countSwab!: HTMLElement;
  private countQuar!: HTMLElement;
  private countTrace!: HTMLElement;
  private cypherWrapEl!: HTMLElement;
  private cypherPanel!: HTMLElement;
  private cypherToggleBtn!: HTMLButtonElement;
  private cypherToggleIco!: HTMLElement;
  private cypherTitleEl!: HTMLElement;
  private cypherEditor!: HTMLTextAreaElement;
  private cypherParamsEl!: HTMLElement;
  private cypherErrEl!: HTMLElement;
  private cypherTableWrap!: HTMLElement;
  private cypherHitBar!: HTMLElement;
  private cypherCopyBtn!: HTMLButtonElement;
  private lastCliCmd = "";
  private debriefShownForOver = false;

  constructor(hudEl: HTMLElement, debriefEl: HTMLElement, dayModalEl: HTMLElement) {
    this.hudEl = hudEl;
    this.debriefEl = debriefEl;
    this.dayModalEl = dayModalEl;
    this._mountHUD();
  }

  private _mountHUD(): void {
    this.hudEl.innerHTML = `
      <!-- Unified Flex Top Bar (zero overlaps at every viewport width!) -->
      <div class="hud-top-bar">
        <!-- Top-Left Brand + Compact Settings Gear Menu -->
        <div class="hud-brand hud-box">
          <div class="brand-row">
            <div class="brand-title">OUTBREAK <span>REPLAY</span></div>
            <button class="gear-btn" id="hud-gear-btn" title="Case & Settings">${ICO.gear}</button>
            <div class="settings-menu hw-panel" id="hud-settings-menu">
              <div class="sm-head" id="hud-case-title">Case 01</div>
              <button class="sm-item" id="hud-cases-btn">${ICO.grid}<span>Switch Case</span></button>
              <button class="sm-item" id="hud-mute-btn">${ICO.volOn}<span>Sound: On</span></button>
              <button class="sm-item" id="hud-cam-btn">${ICO.camera}<span>Reset Camera</span></button>
              <button class="sm-item" id="hud-cypher-menu-btn">${ICO.code}<span>Relate Cypher Explorer</span></button>
              <button class="sm-item" id="hud-health-btn">${ICO.pulse}<span>System Health</span></button>
              <div class="sm-sep"></div>
              <button class="sm-item" id="btn-csv">${ICO.csv}<span>Export Exposure CSV</span></button>
              <button class="sm-item" id="btn-debrief">${ICO.chart}<span>End Shift &amp; Debrief</span></button>
            </div>
          </div>
          <div class="role-legend">
            <span><i class="dot dot-nur"></i>Nurse</span>
            <span><i class="dot dot-med"></i>Doctor</span>
            <span><i class="dot dot-pat"></i>Patient</span>
            <span><i class="dot dot-adm"></i>Admin</span>
          </div>
        </div>

        <!-- Center Compact CCTV Pill + Collapsible Rewind Scrubber + Auto-Fading Feedback Pills -->
        <div class="hud-center-col">
          <div class="hud-cctv hw-panel hud-box" id="hud-cctv">
            <div class="cctv-top">
              <div class="cctv-controls">
                <button class="cctv-btn cctv-btn-play" id="btn-play" title="Play / Pause [Space]">${ICO.play}<span>Play</span></button>
                <button class="cctv-btn cctv-btn-skip" id="btn-skip" title="Jump to next alert or averted event">${ICO.skip}<span>Next</span></button>
                <div class="speed-seg" role="group" aria-label="Shift Speed">
                  ${SPEEDS.map(sp => `<button class="speed-seg-btn ${sp.label === "2x" ? "active" : ""}" data-speed="${sp.secsPerRealSec}" title="${sp.label} Shift Speed">${sp.label}</button>`).join("")}
                </div>
                <button class="cctv-btn" id="btn-cctv-toggle" title="Toggle CCTV Rewind Scrubber">${ICO.rewind}<span>CCTV</span></button>
              </div>
              <div class="cctv-clock-wrap">
                <div class="cctv-clock" id="hud-clock">Day 1 00:00</div>
                <div class="cctv-mode live" id="hud-mode"><span class="live-dot"></span>LIVE</div>
              </div>
            </div>
            <div class="cctv-drawer" id="cctv-drawer">
              <button class="cctv-btn" id="btn-rewind" title="Rewind CCTV 30 min" style="padding:3px 7px;font-size:10.5px">${ICO.rewind}<span>-30m</span></button>
              <span class="cctv-scrub-label" id="scrub-min">D1 00:00</span>
              <input type="range" class="cctv-scrub" id="cctv-scrub" min="0" max="100" value="100" />
              <span class="cctv-scrub-label" id="scrub-max">LIVE</span>
            </div>
          </div>
          <div class="fx-toast-stack" id="fx-toast-stack"></div>
        </div>

        <!-- Top-Right Column: Ward Status Strip + Post-Shift Debrief + Selected NPC Inspector -->
        <div class="hud-right-col">
          <div class="hud-ward-strip hw-panel hud-box" id="hud-ward-strip">
            <div class="ws-stat" title="Confirmed positive cases on the ward">
              <span class="ws-val" id="ws-cases">0</span>
              <span class="ws-lbl">Cases</span>
            </div>
            <div class="ws-sep"></div>
            <div class="ws-stat" title="Ward staffing capacity (-15% per healthy staff isolated; <=40% triggers Ward Shutdown)">
              <span class="ws-val val-mint" id="ws-staff">100%</span>
              <span class="ws-lbl">Staffing</span>
            </div>
            <div class="ws-sep"></div>
            <button class="agent-btn" id="btn-agent-toggle" title="Watch autonomous Relate WASM agent investigate this shift">${ICO.bolt}<span>Auto-Agent</span></button>
          </div>
          <button class="cctv-btn cctv-btn-play hud-box" id="btn-debrief-pill" style="display:none;min-width:auto;padding:5px 12px">${ICO.chart}<span>View Debrief</span></button>
          <div class="hud-person-card hw-panel hud-box" id="hud-person-card"></div>
        </div>
      </div>

      <!-- Left-Docked Autonomous Relate Agent Reasoning Feed -->
      <div class="hud-agent-feed hw-panel hud-box" id="hud-agent-feed">
        <div class="af-head">
          <span class="af-title">${ICO.bolt}<span id="af-title-text">RELATE AUTO-INVESTIGATOR</span></span>
          <button class="mini-btn" id="af-stop-btn" style="padding:2px 7px;font-size:10px">Take Over</button>
        </div>
        <div class="af-list" id="af-list"></div>
      </div>

      <!-- Bottom-Center Unified Action Dock + Integrated Status Lip -->
      <div class="hud-dock-wrap hud-box">
        <div class="dock-ticker tone-info" id="hud-banner">
          <span class="tk-msg"><span class="tk-dot"></span><span id="hud-banner-text">Monitoring live ward shift…</span></span>
          <div class="trace-mode-seg" id="hud-trace-mode-seg" style="display:none" role="group" aria-label="Trace Graph Mode">
            <button class="trace-mode-btn active" id="btn-trace-graph" title="Latency-aware 2-hop temporal Cypher in Relate">Relate 2-Hop</button>
            <button class="trace-mode-btn" id="btn-trace-flat" title="Naive 1-hop recency badge list (shows decoys)">Flat 1-Hop</button>
          </div>
          <button class="ticker-contained-btn" id="hud-fastfwd-btn" style="display:none">Outbreak Contained · Fast-Forward ⏭</button>
          <button class="ticker-resume-btn" id="hud-resume-btn" style="display:none">Resume Shift ▶</button>
          <button class="ticker-chip" id="hud-cancel-tool-btn" style="display:none">Cancel [Esc]</button>
          <button class="ticker-chip" id="hud-clear-trace-btn" style="display:none">× Clear Trace</button>
        </div>
        <div class="hud-dock">
          <button class="action-card card-swab" id="card-swab" title="Confirm Clean / Incubating / Contagious [1]">
            <div class="card-title">Rapid Swab</div>
            <div class="card-art">${SVG_SWAB}</div>
            <div class="card-footer"><span class="card-key">1</span><span class="card-count" id="cnt-swab">8</span></div>
          </button>
          <button class="action-card card-quar" id="card-quar" title="Isolate person in Quarantine Room at NOW [2]">
            <div class="card-title">Quarantine</div>
            <div class="card-art">${SVG_QUAR}</div>
            <div class="card-footer"><span class="card-key">2</span><span class="card-count" id="cnt-quar">3</span></div>
          </button>
          <button class="action-card card-trace" id="card-trace" title="Run Neo4j Relate 2-Hop Backward & Forward Trace [3]">
            <div class="card-title">Graph Trace</div>
            <div class="card-art">${SVG_TRACE}</div>
            <div class="card-footer"><span class="card-key">3</span><span class="card-count" id="cnt-trace">5</span></div>
          </button>
        </div>
      </div>

      <!-- Bottom-Right Interactive Relate Cypher Explorer -->
      <div class="hud-cypher hud-box" id="hud-cypher">
        <div class="cypher-panel hw-panel" id="cypher-panel">
          <div class="cypher-panel-head">
            <span id="cypher-title">RELATE CYPHER EXPLORER</span>
            <div class="cypher-head-btns">
              <button class="cypher-copy-btn" id="cypher-copy">Copy CLI</button>
              <button class="cypher-run-btn" id="cypher-run">${ICO.play}<span>Run</span></button>
            </div>
          </div>
          <div class="cypher-presets">
            <button class="preset-pill" data-preset="hubs">Ward Hubs</button>
            <button class="preset-pill" data-preset="twohop">2-Hop Chains</button>
            <button class="preset-pill" data-preset="writeback">My Write-Back</button>
            <button class="preset-pill" data-preset="shootout">50-Run Shootout</button>
          </div>
          <textarea class="cypher-editor" id="cypher-editor" spellcheck="false">MATCH (p:Person)-[c:CONTACT]-(o:Person)
RETURN p.id AS person_id, p.role AS role, sum(c.duration_s) AS total_s
ORDER BY total_s DESC LIMIT 6</textarea>
          <div class="cypher-params" id="cypher-params"></div>
          <div class="cypher-err" id="cypher-err"></div>
          <div class="cypher-hit-bar" id="cypher-hit-bar">
            <span class="cypher-hit-label">${ICO.bolt}<span id="cypher-hit-text"></span></span>
            <button class="cypher-copy-btn" id="cypher-clear-3d" style="padding:2px 6px">Clear 3D</button>
          </div>
          <div class="cypher-table-wrap" id="cypher-table-wrap"></div>
        </div>
        <button class="cypher-toggle" id="cypher-toggle">
          <span id="cypher-toggle-ico">${ICO.chevR}</span>
          <span>Relate Cypher</span>
          <span class="cypher-ms" id="cypher-ms">WASM</span>
        </button>
      </div>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.hudEl.querySelector(sel) as T;
    this.gearBtn             = q("#hud-gear-btn");
    this.settingsMenu        = q("#hud-settings-menu");
    this.caseTitleEl         = q("#hud-case-title");
    this.muteBtn             = q("#hud-mute-btn");
    this.hudCctvEl           = q("#hud-cctv");
    this.cctvToggleBtn       = q("#btn-cctv-toggle");
    this.cctvDrawerEl        = q("#cctv-drawer");
    this.playBtn             = q("#btn-play");
    this.speedBtns           = [...this.hudEl.querySelectorAll<HTMLButtonElement>(".speed-seg-btn[data-speed]")].map(btn => ({
      btn,
      secsPerRealSec: Number(btn.dataset.speed),
    }));
    this.skipBtn             = q("#btn-skip");
    this.clockEl             = q("#hud-clock");
    this.modeEl              = q("#hud-mode");
    this.scrubInput          = q("#cctv-scrub");
    this.scrubMinEl          = q("#scrub-min");
    this.scrubMaxEl          = q("#scrub-max");
    this.wardCasesEl         = q("#ws-cases");
    this.wardStaffEl         = q("#ws-staff");
    this.agentToggleBtn      = q("#btn-agent-toggle");
    this.agentFeedEl         = q("#hud-agent-feed");
    this.agentFeedTitleEl    = q("#af-title-text");
    this.agentFeedListEl     = q("#af-list");
    this.agentStopBtn        = q("#af-stop-btn");
    this.debriefPillBtn      = q("#btn-debrief-pill");
    this.fxToastStack        = q("#fx-toast-stack");
    this.tickerEl            = q("#hud-banner");
    this.tickerTextEl        = q("#hud-banner-text");
    this.tickerResumeBtn     = q("#hud-resume-btn");
    this.tickerFastFwdBtn    = q("#hud-fastfwd-btn");
    this.tickerCancelBtn     = q("#hud-cancel-tool-btn");
    this.tickerClearTraceBtn = q("#hud-clear-trace-btn");
    this.traceModeSegEl      = q("#hud-trace-mode-seg");
    this.traceModeGraphBtn   = q("#btn-trace-graph");
    this.traceModeFlatBtn    = q("#btn-trace-flat");
    this.personCardEl        = q("#hud-person-card");
    this.cardSwab            = q("#card-swab");
    this.cardQuar            = q("#card-quar");
    this.cardTrace           = q("#card-trace");
    this.countSwab           = q("#cnt-swab");
    this.countQuar           = q("#cnt-quar");
    this.countTrace          = q("#cnt-trace");
    this.cypherWrapEl        = q("#hud-cypher");
    this.cypherPanel         = q("#cypher-panel");
    this.cypherToggleBtn     = q("#cypher-toggle");
    this.cypherToggleIco     = q("#cypher-toggle-ico");
    this.cypherTitleEl       = q("#cypher-title");
    this.cypherEditor        = q("#cypher-editor");
    this.cypherParamsEl      = q("#cypher-params");
    this.cypherErrEl         = q("#cypher-err");
    this.cypherTableWrap     = q("#cypher-table-wrap");
    this.cypherHitBar        = q("#cypher-hit-bar");
    this.cypherCopyBtn       = q("#cypher-copy");

    const closeMenu = () => {
      this.settingsMenu.classList.remove("open");
      this.gearBtn.classList.remove("open");
    };
    const setCypherOpen = (open: boolean) => {
      this.cypherOpen = open;
      this.cypherWrapEl.classList.toggle("is-open", open);
      this.cypherPanel.classList.toggle("open", open);
      this.cypherToggleIco.innerHTML = open ? ICO.chevD : ICO.chevR;
    };

    this.gearBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !this.settingsMenu.classList.contains("open");
      this.settingsMenu.classList.toggle("open", willOpen);
      this.gearBtn.classList.toggle("open", willOpen);
    });
    document.addEventListener("click", (e) => {
      if (!this.settingsMenu.contains(e.target as Node) && e.target !== this.gearBtn) closeMenu();
    });

    q("#hud-cases-btn").addEventListener("click", () => { closeMenu(); this.onOpenMissions?.(); });
    q("#hud-cam-btn").addEventListener("click", () => { closeMenu(); this.onResetCam?.(); });
    q("#hud-cypher-menu-btn").addEventListener("click", () => { closeMenu(); setCypherOpen(!this.cypherOpen); });
    q("#hud-health-btn").addEventListener("click", () => { closeMenu(); this.onOpenHealth?.(); });
    this.muteBtn.addEventListener("click", () => {
      const muted = this.onToggleMute?.() ?? false;
      this.muteBtn.innerHTML = muted ? `${ICO.volOff}<span>Sound: Muted</span>` : `${ICO.volOn}<span>Sound: On</span>`;
    });
    q("#btn-rewind").addEventListener("click", () => this.onRewind?.());
    this.cctvToggleBtn.addEventListener("click", () => {
      this.cctvOpen = !this.cctvOpen;
      this.cctvDrawerEl.classList.toggle("open", this.cctvOpen);
      this.cctvToggleBtn.classList.toggle("active", this.cctvOpen);
    });
    q("#btn-csv").addEventListener("click", () => { closeMenu(); this.onExportCsv?.(); });
    q("#btn-debrief").addEventListener("click", () => { closeMenu(); this.onFinishEarly?.(); });
    this.debriefPillBtn.addEventListener("click", () => this.onFinishEarly?.());
    this.agentToggleBtn.addEventListener("click", () => this.onToggleAgent?.());
    this.agentStopBtn.addEventListener("click", () => {
      if (this.agentActive) this.onToggleAgent?.();
      else this.agentFeedEl.classList.remove("open");
    });
    this.traceModeGraphBtn.addEventListener("click", () => this.onToggleTraceView?.("graph"));
    this.traceModeFlatBtn.addEventListener("click", () => this.onToggleTraceView?.("flat"));
    this.playBtn.addEventListener("click", () => this.onTogglePlay?.());
    for (const item of this.speedBtns) {
      item.btn.addEventListener("click", () => this.onSetSpeed?.(item.secsPerRealSec));
    }
    this.skipBtn.addEventListener("click", () => this.onSkipNext?.());
    this.modeEl.addEventListener("click", () => this.onJumpLive?.());
    this.scrubInput.addEventListener("input", () => this.onScrub?.(Number(this.scrubInput.value)));

    this.cardSwab.addEventListener("click", () => this.onSelectTool?.("swab"));
    this.cardQuar.addEventListener("click", () => this.onSelectTool?.("quarantine"));
    this.cardTrace.addEventListener("click", () => this.onSelectTool?.("trace"));

    this.cypherToggleBtn.addEventListener("click", () => setCypherOpen(!this.cypherOpen));

    q("#cypher-run").addEventListener("click", () => {
      this.onRunCypher?.(this.cypherEditor.value);
    });
    q("#cypher-clear-3d").addEventListener("click", () => {
      this.onClearQuery3D?.();
    });
    this.hudEl.querySelectorAll<HTMLButtonElement>(".preset-pill").forEach(btn => {
      btn.addEventListener("click", () => {
        this.onCypherPreset?.(btn.dataset.preset as CypherPresetId);
      });
    });

    this.cypherCopyBtn.addEventListener("click", async () => {
      const text = this.lastCliCmd || this.cypherEditor.value;
      try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
      this.lastCopiedAt = performance.now();
      this.cypherCopyBtn.textContent = "Copied!";
      setTimeout(() => {
        if (performance.now() - this.lastCopiedAt >= 1400) {
          this.cypherCopyBtn.textContent = "Copy CLI";
        }
      }, 1500);
    });
    this.tickerResumeBtn.addEventListener("click", () => this.onTogglePlay?.());
    this.tickerFastFwdBtn.addEventListener("click", () => this.onFinishEarly?.());
    this.tickerCancelBtn.addEventListener("click", () => this.onCancelTool?.());
    this.tickerClearTraceBtn.addEventListener("click", () => this.onClearTrace?.());
  }

  /** Push a short auto-fading celebration/feedback pill cleanly below the top CCTV bar. */
  pushFxToast(msg: string, kind: "averted" | "contained" | "positive" = "contained"): void {
    const el = document.createElement("div");
    el.className = `fx-toast ${kind}`;
    el.textContent = msg;
    this.fxToastStack.appendChild(el);
    while (this.fxToastStack.children.length > 2) {
      this.fxToastStack.firstElementChild?.remove();
    }
    window.setTimeout(() => {
      el.style.transition = "opacity 0.25s ease-out, transform 0.25s ease-out";
      el.style.opacity = "0";
      el.style.transform = "translateY(-4px)";
      window.setTimeout(() => el.remove(), 260);
    }, 2600);
  }

  setVisible(visible: boolean): void {
    this.hudEl.style.display = visible ? "block" : "none";
    if (!visible) {
      this.debriefEl.classList.remove("open");
      this.dayModalEl.classList.remove("open");
      this.settingsMenu.classList.remove("open");
      this.gearBtn.classList.remove("open");
      this.fxToastStack.innerHTML = "";
      this.debriefShownForOver = false;
      this.lastDayHandoffShown = 0;
      this.selectedPersonId = null;
      this.inspectorRelateContacts = null;
      this.cctvOpen = false;
      this.setAgentState(false, []);
    }
  }

  setAgentState(active: boolean, steps: AgentStep[]): void {
    this.agentActive = active;
    this.agentToggleBtn.classList.toggle("active", active);
    this.agentToggleBtn.innerHTML = active
      ? `${ICO.bolt}<span>Stop Agent</span>`
      : `${ICO.bolt}<span>Auto-Agent</span>`;
    this.agentFeedTitleEl.textContent = active ? "RELATE AUTO-AGENT · LIVE" : "RELATE AUTO-AGENT · LOG";
    this.agentStopBtn.textContent = active ? "Take Over" : "Hide";
    const show = active || steps.length > 0;
    this.agentFeedEl.classList.toggle("open", show);
    if (!show) return;

    if (steps.length === 0) {
      this.agentFeedListEl.innerHTML = `<div class="af-step"><div class="af-step-meta"><span>READY</span><span>WASM</span></div><div class="af-step-msg">Querying Relate graph telemetry…</div></div>`;
      return;
    }

    this.agentFeedListEl.innerHTML = [...steps].reverse().slice(0, 8).map(st => `
      <div class="af-step tone-${st.tone}">
        <div class="af-step-meta">
          <span>${escapeHtml(st.tool)}</span>
          <span>${fmtShort(st.atT)}${st.elapsedMs > 0 ? ` · ${st.elapsedMs.toFixed(1)} ms` : ""}</span>
        </div>
        <div class="af-step-msg">${escapeHtml(st.summary)}</div>
      </div>
    `).join("");
  }

  setInspectorContacts(
    personId: number,
    rows: { other_id: number; other_role: string; start: number; end: number; duration_s: number }[],
    state: GameState | null,
    ward: Ward | null,
  ): void {
    this.inspectorRelateContacts = { personId, rows };
    if (this.selectedPersonId === personId && state && ward) {
      this._renderPersonCard(state, ward);
    }
  }

  setSelectedPerson(personId: number | null, state: GameState | null, ward: Ward | null): void {
    this.selectedPersonId = personId;
    if (personId === null || this.inspectorRelateContacts?.personId !== personId) {
      this.inspectorRelateContacts = null;
    }
    if (state && ward) this._renderPersonCard(state, ward);
  }

  resetDebriefFlag(): void {
    this.debriefShownForOver = false;
    this.lastDayHandoffShown = 0;
    this.debriefEl.classList.remove("open");
    this.dayModalEl.classList.remove("open");
    this.fxToastStack.innerHTML = "";
  }

  setCypherError(msg: string | null): void {
    if (!msg) {
      this.cypherErrEl.style.display = "none";
      this.cypherErrEl.textContent = "";
    } else {
      this.cypherErrEl.style.display = "block";
      this.cypherErrEl.textContent = msg;
    }
  }

  setCypherEditorText(query: string): void {
    this.cypherEditor.value = query;
  }

  setLoadingTicker(msg: string): void {
    this.tickerEl.style.display = "flex";
    this.tickerEl.className = "dock-ticker tone-info";
    this.tickerTextEl.textContent = msg;
  }

  render(state: GameState, ward: Ward): void {
    const { mission } = state;

    this.caseTitleEl.textContent = mission.title;
    this.playBtn.innerHTML = state.paused
      ? `${ICO.play}<span>Play</span>`
      : `${ICO.pause}<span>Pause</span>`;
    this.playBtn.classList.toggle("is-paused", state.paused);

    for (const item of this.speedBtns) {
      item.btn.classList.toggle("active", Math.abs(state.speed - item.secsPerRealSec) < 1);
    }

    const nextT = nextEventTime(state, ward);
    this.skipBtn.disabled = state.over || nextT <= state.liveT + 30;

    this.clockEl.textContent = fmtTime(state.viewT);
    const isLive = !state.replayMode && Math.abs(state.viewT - state.liveT) < 15;
    this.hudCctvEl.classList.toggle("is-past", !isLive);
    const drawerVisible = this.cctvOpen || !isLive || state.replayMode;
    this.cctvDrawerEl.classList.toggle("open", drawerVisible);
    this.cctvToggleBtn.classList.toggle("active", drawerVisible);

    if (state.replayMode) {
      this.modeEl.className = "cctv-mode replay";
      this.modeEl.textContent = "TIMELINE B REPLAY";
    } else if (isLive) {
      this.modeEl.className = "cctv-mode live";
      this.modeEl.innerHTML = `<span class="live-dot"></span>LIVE`;
    } else {
      this.modeEl.className = "cctv-mode replay";
      this.modeEl.textContent = "PAST CCTV · Jump to LIVE";
    }

    const maxScrub = state.replayMode ? mission.endT : Math.max(mission.minViewT + 60, state.liveT);
    this.scrubInput.min = String(mission.minViewT);
    this.scrubInput.max = String(maxScrub);
    this.scrubInput.value = String(Math.round(state.viewT));
    this.scrubMinEl.textContent = fmtShort(mission.minViewT);
    this.scrubMaxEl.textContent = state.replayMode ? fmtShort(mission.endT) : "LIVE";

    const wh = computeWardHealth(state, ward);
    this.wardCasesEl.textContent = String(wh.activeCases);
    this.wardCasesEl.className = `ws-val ${wh.activeCases >= 4 ? "val-coral" : ""}`;
    this.wardStaffEl.textContent = `${wh.staffingPct}%`;
    this.wardStaffEl.className = `ws-val ${wh.staffingPct <= 55 ? "val-coral" : wh.staffingPct <= 85 ? "val-gold" : "val-mint"}`;

    this.debriefPillBtn.style.display = state.over ? "inline-flex" : "none";

    const tutStep = getTutorialStep(state);
    const contained = !tutStep && isOutbreakContained(state, ward);
    const showFastFwd = contained && !state.over && !state.dayHandoff;
    const showInlineResume = state.paused && !state.over && !state.dayHandoff && !showFastFwd && (!tutStep || tutStep.step === 4);
    const showCancel = Boolean(state.activeTool) && !state.over;
    const showClearTrace = Boolean(state.traceOverlay) && !state.over;
    const showTraceMode = Boolean(state.traceOverlay && (state.traceOverlay.flatRibbons?.length ?? 0) > 0 && !state.over);

    if (tutStep) {
      this.tickerEl.style.display = "flex";
      this.tickerEl.className = `dock-ticker tone-${tutStep.step === 1 ? "alert" : "info"}`;
      this.tickerTextEl.textContent = tutStep.text;
    } else if (showFastFwd) {
      this.tickerEl.style.display = "flex";
      this.tickerEl.className = "dock-ticker tone-success";
      this.tickerTextEl.textContent = "All active transmissions blocked — watch AVERTED shields or fast-forward!";
    } else if (state.banner) {
      this.tickerEl.style.display = "flex";
      this.tickerEl.className = `dock-ticker tone-${state.banner.tone}`;
      this.tickerTextEl.textContent = state.banner.text;
    } else if (showInlineResume || showCancel || showClearTrace) {
      this.tickerEl.style.display = "flex";
      this.tickerEl.className = "dock-ticker tone-info";
      this.tickerTextEl.textContent = state.activeTool ? "Click any glowing character on the ward." : "Monitoring live ward shift…";
    } else {
      this.tickerEl.style.display = "none";
    }
    this.traceModeSegEl.style.display = showTraceMode ? "inline-flex" : "none";
    if (showTraceMode && state.traceOverlay) {
      const isFlat = state.traceOverlay.viewMode === "flat";
      this.traceModeGraphBtn.classList.toggle("active", !isFlat);
      this.traceModeFlatBtn.classList.toggle("active-flat", isFlat);
    }
    this.tickerFastFwdBtn.style.display    = showFastFwd ? "inline-flex" : "none";
    this.tickerResumeBtn.style.display     = showInlineResume ? "inline-flex" : "none";
    this.tickerCancelBtn.style.display     = showCancel ? "inline-flex" : "none";
    this.tickerClearTraceBtn.style.display = showClearTrace ? "inline-flex" : "none";

    this.countSwab.textContent  = String(state.budget.swabs);
    this.countQuar.textContent  = String(state.budget.quarantines);
    this.countTrace.textContent = String(state.budget.traces);

    this.cardSwab.disabled  = state.over || state.budget.swabs <= 0;
    this.cardQuar.disabled  = state.over || state.budget.quarantines <= 0;
    this.cardTrace.disabled = state.over || state.budget.traces <= 0;

    this.cardSwab.classList.toggle("active", state.activeTool === "swab");
    this.cardQuar.classList.toggle("active", state.activeTool === "quarantine");
    this.cardTrace.classList.toggle("active", state.activeTool === "trace");

    this.cardTrace.classList.toggle("tut-pulse", tutStep?.highlightId === "card-trace" && state.activeTool !== "trace");
    this.cardSwab.classList.toggle("tut-pulse",  tutStep?.highlightId === "card-swab"  && state.activeTool !== "swab");
    this.cardQuar.classList.toggle("tut-pulse",  tutStep?.highlightId === "card-quar"  && state.activeTool !== "quarantine");
    this.playBtn.classList.toggle("tut-pulse",   tutStep?.highlightId === "btn-play"   && state.paused);

    if (state.lastCypher) {
      const c = state.lastCypher;
      const key = `${c.label}:${c.elapsedMs}:${c.cypher}:${c.rows?.length ?? 0}`;
      if (key !== this.lastSyncedCypherKey) {
        this.lastSyncedCypherKey = key;
        this.cypherTitleEl.textContent = `${c.label} · ${c.elapsedMs.toFixed(1)} ms`;
        if (document.activeElement !== this.cypherEditor) {
          this.cypherEditor.value = c.cypher;
        }
        this.cypherParamsEl.textContent = c.params && Object.keys(c.params as object).length
          ? `params: ${JSON.stringify(c.params)}`
          : "";
        this.lastCliCmd = c.cliCommand;
        this.cypherToggleBtn.querySelector("#cypher-ms")!.textContent = `${c.elapsedMs.toFixed(1)} ms`;
        this._renderCypherTable(c.rows ?? []);
      }
    }

    if (state.queryHighlights.size > 0) {
      this.cypherHitBar.style.display = "flex";
      this.cypherHitBar.querySelector("#cypher-hit-text")!.textContent =
        `Highlighted ${state.queryHighlights.size} person${state.queryHighlights.size === 1 ? "" : "s"} in 3D`;
    } else {
      this.cypherHitBar.style.display = "none";
    }

    this._renderPersonCard(state, ward);
    this._renderDayHandoff(state);

    if (state.over && !state.replayMode && !this.debriefShownForOver) {
      this.debriefShownForOver = true;
      this.showDebrief(state, ward);
    }
  }

  private _renderDayHandoff(state: GameState): void {
    const dh = state.dayHandoff;
    if (!dh || state.over) {
      this.dayModalEl.classList.remove("open");
      return;
    }
    if (this.lastDayHandoffShown === dh.day && this.dayModalEl.classList.contains("open")) return;
    this.lastDayHandoffShown = dh.day;

    const pills: string[] = [];
    if (dh.swabsAdded > 0)  pills.push(`<span class="resupply-pill">+${dh.swabsAdded} Rapid Swabs</span>`);
    if (dh.quarAdded > 0)   pills.push(`<span class="resupply-pill">+${dh.quarAdded} Quarantine Bed</span>`);
    if (dh.tracesAdded > 0) pills.push(`<span class="resupply-pill">+${dh.tracesAdded} Graph Trace</span>`);
    if (!pills.length)      pills.push(`<span class="resupply-pill">Supplies at Full Capacity</span>`);

    this.dayModalEl.innerHTML = `
      <div class="dossier-card" style="width:460px">
        <div class="dossier-head">
          <div class="dossier-title-wrap">
            <span class="dossier-kicker">${escapeHtml(state.mission.title)} · Morning Shift</span>
            <div class="dossier-title">Day ${dh.day} Shift Handoff</div>
          </div>
          <span class="rank-badge rank-shift">00:00</span>
        </div>
        <div class="dossier-body">
          <div class="handoff-stats">
            <div class="metric"><span class="metric-val val-coral">${dh.detectedCount}</span><span class="metric-lbl">Detected</span></div>
            <div class="metric"><span class="metric-val val-mint">${dh.avertedCount}</span><span class="metric-lbl">Averted</span></div>
            <div class="metric"><span class="metric-val val-gold">${dh.isolatedCount}</span><span class="metric-lbl">Isolated</span></div>
          </div>
          <div>
            <div class="dossier-kicker" style="margin-bottom:6px">Morning Shift Resupply</div>
            <div class="resupply-row">${pills.join("")}</div>
          </div>
          <div class="debrief-btns">
            <button class="dbtn dbtn-primary" id="day-start-btn">Begin Day ${dh.day} Shift</button>
          </div>
        </div>
      </div>
    `;
    this.dayModalEl.classList.add("open");
    this.dayModalEl.querySelector("#day-start-btn")!.addEventListener("click", () => {
      this.dayModalEl.classList.remove("open");
      this.onDismissDayHandoff?.();
    });
  }

  private _renderCypherTable(rows: Record<string, unknown>[]): void {
    if (!rows.length) {
      this.cypherTableWrap.style.display = "none";
      this.cypherTableWrap.innerHTML = "";
      return;
    }
    const cols = Object.keys(rows[0]);
    const head = `<tr>${cols.map(k => `<th>${escapeHtml(k)}</th>`).join("")}</tr>`;
    const body = rows.slice(0, 12).map(r =>
      `<tr>${cols.map(k => `<td>${escapeHtml(fmtCell(k, r[k]))}</td>`).join("")}</tr>`
    ).join("");
    this.cypherTableWrap.innerHTML = `<table class="cypher-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    this.cypherTableWrap.style.display = "block";
  }

  private _renderPersonCard(state: GameState, ward: Ward): void {
    const id = this.selectedPersonId;
    if (id === null || state.over) {
      this.personCardEl.classList.remove("open");
      return;
    }
    const person = ward.byId.get(id);
    if (!person) {
      this.personCardEl.classList.remove("open");
      return;
    }

    const isDet = state.detected.has(id);
    const isFever = state.feverAlerts.has(id);
    const swab  = state.swabbed.get(id);
    const qT    = state.quarantined.get(id);

    let statusText = "Unscreened";
    let statusCls = "st-unscreened";
    let hintText = "Status unknown — check recent contacts, trace, or run a rapid swab.";
    if (qT !== undefined) {
      statusText = "Isolated";
      statusCls = "st-isolated";
      hintText = "Isolated in quarantine room — cannot transmit. Release to free bed.";
    } else if (isDet || swab?.status === "contagious") {
      statusText = "Contagious";
      statusCls = "st-contagious";
      hintText = "Actively contagious — isolate immediately or trace recent contacts.";
    } else if (swab?.status === "incubating") {
      statusText = "Incubating";
      statusCls = "st-incubating";
      hintText = "Infected & incubating — will turn contagious soon. Isolate early.";
    } else if (swab?.status === "clean") {
      statusText = "Clean";
      statusCls = "st-clean";
      hintText = "Confirmed negative on swab — safe to leave on duty.";
    } else if (isFever) {
      statusText = "Fever?";
      statusCls = "st-fever";
      hintText = "Reported chills/fever — swab first to rule out a false alarm before isolating!";
    }

    // Aggregate top 3 recent contacts in the last 48h up to liveT (powered by Relate observe.cypher when ready)
    const minLag = 300;
    const windowLo = state.liveT - 172_800;
    const relateRows = this.inspectorRelateContacts?.personId === id ? this.inspectorRelateContacts.rows : null;
    const byPartner = new Map<number, { dur: number; earliestStart: number; latestStart: number }>();

    if (relateRows) {
      for (const r of relateRows) {
        if (r.start <= state.liveT && r.end >= windowLo) {
          const prev = byPartner.get(r.other_id);
          if (!prev) {
            byPartner.set(r.other_id, { dur: r.duration_s, earliestStart: r.start, latestStart: r.start });
          } else {
            prev.dur += r.duration_s;
            if (r.start < prev.earliestStart) prev.earliestStart = r.start;
            if (r.start > prev.latestStart) prev.latestStart = r.start;
          }
        }
      }
    } else {
      for (const c of ward.adj.get(id) ?? []) {
        if (c.start <= state.liveT && c.end >= windowLo) {
          const other = c.a === id ? c.b : c.a;
          const prev = byPartner.get(other);
          if (!prev) {
            byPartner.set(other, { dur: c.duration_s, earliestStart: c.start, latestStart: c.start });
          } else {
            prev.dur += c.duration_s;
            if (c.start < prev.earliestStart) prev.earliestStart = c.start;
            if (c.start > prev.latestStart) prev.latestStart = c.start;
          }
        }
      }
    }

    const topContacts = [...byPartner.entries()]
      .sort((a, b) => b[1].dur - a[1].dur)
      .slice(0, 3);

    const contactsHtml = topContacts.length > 0
      ? topContacts.map(([oid, info]) => {
          const op = ward.byId.get(oid);
          const lbl = op ? personLabel(op) : `#${oid}`;
          const viable = info.earliestStart <= state.liveT - minLag;
          const bioBadge = `<span class="pcard-c-bio ${viable ? "viable" : "recent"}" title="${viable ? "Plausible incubation window (earlier than detection lag)" : "Too recent for incubation — bystander or onward exposure"}">${viable ? "● Viable" : "○ <5m"}</span>`;
          return `<div class="pcard-c-row"><span>${escapeHtml(lbl)}</span><span><span class="pcard-c-dur">${fmtDuration(info.dur)}</span>${bioBadge}</span></div>`;
        }).join("")
      : `<div class="pcard-c-row" style="color:var(--muted)"><span>No contacts in last 48 h</span></div>`;

    const quarBtnHtml = qT !== undefined
      ? `<button class="pcard-btn quar" data-act="release">Release</button>`
      : `<button class="pcard-btn quar" data-act="quarantine" ${state.budget.quarantines <= 0 ? "disabled" : ""}>Isolate</button>`;

    this.personCardEl.classList.add("open");
    this.personCardEl.innerHTML = `
      <div class="pcard-head">
        <span class="pcard-name">${escapeHtml(personLabel(person))}</span>
        <div class="pcard-head-right">
          <span class="pcard-status ${statusCls}">${statusText}</span>
          <button class="pcard-close" id="pcard-close-btn" title="Close Inspector">${ICO.close}</button>
        </div>
      </div>
      <div class="pcard-hint">${hintText}</div>
      <div class="pcard-contacts">
        <div class="pcard-c-title">Contacts (48h · ${byPartner.size} total${relateRows ? " · Relate" : ""})</div>
        ${contactsHtml}
      </div>
      <div class="pcard-actions">
        <button class="pcard-btn swab" data-act="swab" ${state.budget.swabs <= 0 || isDet ? "disabled" : ""}>Swab</button>
        <button class="pcard-btn trc"  data-act="trace" ${state.budget.traces <= 0 ? "disabled" : ""}>Trace</button>
        ${quarBtnHtml}
      </div>
    `;

    this.personCardEl.querySelector("#pcard-close-btn")!.addEventListener("click", () => {
      this.setSelectedPerson(null, state, ward);
    });
    this.personCardEl.querySelectorAll<HTMLButtonElement>(".pcard-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.act!;
        if (act === "release") this.onReleaseQuarantine?.(id);
        else this.onQuickAction?.(id, act as Exclude<ToolId, null>);
      });
    });
  }

  /** Clinical Dossier Debrief Modal (structured table + headline metric). */
  showDebrief(state: GameState, ward: Ward): void {
    const b: PolicyBenchmark = evaluateBenchmark(state, ward);
    const maxCases = Math.max(1, b.baselineCases);
    const pctDirect = Math.round((b.directOnlyCases / maxCases) * 100);
    const pctYours  = Math.round((b.yourCases / maxCases) * 100);

    const isTut = state.outbreak.id === TUTORIAL_OUTBREAK_ID;
    const isShutdown = Boolean(state.collapsedReason);
    const summaryNote = isShutdown
      ? `${state.collapsedReason} Always Rapid Swab [1] before isolating healthy staff.`
      : isTut
        ? `You've mastered the loop: 2-hop Relate Trace, Rapid Swab, and Quarantine. Ready for the real 75-person Lyon hospital ward!`
        : b.rank === "Gold"
          ? `Severed the transmission hub early with zero unnecessary isolations, preventing ${b.yourAverted} of ${b.baselineSecondary} secondary cases.`
          : b.yourAverted > 0
            ? `Prevented ${b.yourAverted} of ${b.baselineSecondary} secondary infections. Trace 2-hop upstream chains earlier to reach Gold.`
            : `The outbreak slipped past containment. Explore Replay to inspect the true tree, then retry to isolate the upstream hub.`;

    const badgeClass = isShutdown ? "rank-Uncontained" : `rank-${b.rank}`;
    const badgeLabel = isShutdown ? "Shutdown" : b.rank;

    this.debriefEl.innerHTML = `
      <div class="dossier-card">
        <div class="dossier-head">
          <div class="dossier-title-wrap">
            <span class="dossier-kicker">${escapeHtml(state.mission.title)} · Debrief</span>
            <div class="dossier-title">${isShutdown ? "Ward Shutdown — Staffing Collapsed" : isTut ? "Training Complete" : "Timeline Comparison"}</div>
          </div>
          <span class="rank-badge ${badgeClass}">${badgeLabel}</span>
        </div>

        <div class="dossier-body">
          <div class="headline-stat" ${isShutdown ? `style="border-left-color:var(--coral)"` : ""}>
            <div class="headline-num" ${isShutdown ? `style="color:var(--coral)"` : ""}>${isShutdown ? "40%" : isTut ? `${b.yourAverted}/3` : `-${b.percentAverted}%`}</div>
            <div class="headline-copy">
              <strong>${isShutdown ? "Ward staffing dropped to critical threshold" : `${b.yourAverted} secondary infection${b.yourAverted === 1 ? "" : "s"} averted`}</strong>
              <span> · ${escapeHtml(summaryNote)}${!isShutdown && b.unnecessaryQuarantines > 0 ? ` (${b.unnecessaryQuarantines} clean isolated.)` : ""}</span>
            </div>
          </div>

          <table class="dossier-table">
            <thead>
              <tr>
                <th>Containment Policy</th>
                <th class="num">Cases</th>
                <th class="num">Isolated</th>
                <th class="num">Spread</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>No Tracing (Baseline)</td>
                <td class="num" style="color:var(--coral)">${b.baselineCases}</td>
                <td class="num">0</td>
                <td class="num"><span class="mini-gauge"><span class="mini-gauge-fill fill-base" style="width:100%"></span></span></td>
              </tr>
              <tr>
                <td>Direct-Only Badge List (1-hop)</td>
                <td class="num" style="color:var(--amber)">${b.directOnlyCases}</td>
                <td class="num">${b.directOnlyQuarantined}</td>
                <td class="num"><span class="mini-gauge"><span class="mini-gauge-fill fill-direct" style="width:${pctDirect}%"></span></span></td>
              </tr>
              <tr class="row-best">
                <td>Your Graph Trace</td>
                <td class="num" style="color:var(--mint)">${b.yourCases}</td>
                <td class="num">${b.yourQuarantined}</td>
                <td class="num"><span class="mini-gauge"><span class="mini-gauge-fill fill-yours" style="width:${pctYours}%"></span></span></td>
              </tr>
            </tbody>
          </table>

          ${isTut ? "" : `
          <div class="debrief-btns">
            <button class="dbtn" id="db-share">${ICO.link}Share Link</button>
            <button class="dbtn" id="db-csv">${ICO.csv}CSV</button>
            <button class="dbtn" id="db-cypher">${ICO.code}.cypher</button>
            <button class="dbtn" id="db-evidence">${ICO.chart}Evidence</button>
          </div>`}
          <div class="debrief-btns">
            <button class="dbtn" id="db-replay">Explore Replay</button>
            <button class="dbtn" id="db-retry">Retry</button>
            <button class="dbtn dbtn-primary" id="db-next">${isTut ? "Play Real Ward (Case 01)" : "Next Case"}</button>
          </div>
        </div>
      </div>
    `;

    this.debriefEl.classList.add("open");
    const shareBtn = this.debriefEl.querySelector<HTMLButtonElement>("#db-share");
    shareBtn?.addEventListener("click", async () => {
      const ok = await this.onShareReplay?.();
      if (ok && shareBtn) {
        shareBtn.innerHTML = `${ICO.link}Link Copied!`;
        window.setTimeout(() => { shareBtn.innerHTML = `${ICO.link}Share Link`; }, 1800);
      }
    });
    this.debriefEl.querySelector("#db-csv")?.addEventListener("click", () => this.onExportCsv?.());
    this.debriefEl.querySelector("#db-cypher")?.addEventListener("click", () => this.onExportCypher?.());
    this.debriefEl.querySelector("#db-evidence")?.addEventListener("click", () => this.onOpenEvidence?.());
    this.debriefEl.querySelector("#db-replay")!.addEventListener("click", () => {
      this.debriefEl.classList.remove("open");
      this.onExploreReplay?.();
    });
    this.debriefEl.querySelector("#db-retry")!.addEventListener("click", () => {
      this.debriefEl.classList.remove("open");
      this.onRetry?.();
    });
    this.debriefEl.querySelector("#db-next")!.addEventListener("click", () => {
      this.debriefEl.classList.remove("open");
      this.onNextMission?.();
    });
  }
}

// ─── Left-Docked Editorial Mission Select ─────────────────────────────────────

export function renderMissionSelect(
  container: HTMLElement,
  catalogue: MissionMeta[],
  ward: Ward,
  handlers: {
    onStartTutorial: () => void;
    onStartMega: () => void;
    onPick: (outbreakId: string) => void;
    onOpenEvidence: () => void;
    onOpenSandbox: () => void;
  },
  fadeIn = false,
): void {
  container.style.display = "flex";
  if (fadeIn) {
    container.classList.remove("is-visible");
    requestAnimationFrame(() => requestAnimationFrame(() => container.classList.add("is-visible")));
  } else {
    container.classList.add("is-visible");
  }
  container.innerHTML = `
    <div class="ms-panel">
      <div class="ms-header">
        <h1 class="ms-title">OUTBREAK <span>REPLAY</span></h1>
        <div class="ms-sub">
          Simulate outbreaks across real hospital proximity data, trace time-ordered contact chains, and isolate super-spreaders — powered in-browser by <strong>@relate/relate-wasm</strong>.
        </div>
      </div>

      <div class="ms-section-label">
        <span>Training &amp; Surge Scenarios</span>
        <span class="ms-section-tag">Synthetic</span>
      </div>

      <button class="tut-cta-btn" id="ms-tut-btn">
        <div class="mb-left">
          <div class="mb-title">
            <span>Training Ward</span>
            <span class="tut-start-pill">Interactive Guide</span>
          </div>
        </div>
        <div class="mb-meta" style="color:var(--mint-ink)">
          4 steps<br/>7 people
        </div>
      </button>

      <button class="mission-btn mission-btn-mega" id="ms-mega-btn">
        <div class="mb-left">
          <div class="mb-title">
            <span>Metro General</span>
            <span class="diff-pill diff-Hard">3-Source Surge</span>
          </div>
        </div>
        <div class="mb-meta" style="color:var(--gold-ink)">
          3 waves<br/>32 people
        </div>
      </button>

      <div class="ms-section-label">
        <span>Lyon Geriatric Ward · 75 People</span>
        <button class="ms-data-btn" id="ms-dataset-btn" type="button" aria-expanded="false" aria-controls="ms-dataset-tooltip">${ICO.info}<span>Dataset &amp; Citation</span></button>
      </div>

      <div class="ms-grid" id="ms-grid"></div>

      <div class="ms-extra-row">
        <button class="ms-extra-btn sandbox" id="ms-sandbox-btn">${ICO.flask}<span>Custom Outbreak</span></button>
        <button class="ms-extra-btn" id="ms-evidence-btn">${ICO.chart}<span>Evidence Lab</span></button>
      </div>
    </div>

    <div class="dataset-tooltip" id="ms-dataset-tooltip" role="tooltip">
      <div class="dt-head">
        <span class="dt-kicker">Real Hospital Sensor Dataset</span>
        <span class="dt-license">CC BY-NC-SA 3.0</span>
      </div>
      <div class="dt-title">SocioPatterns Lyon Geriatric Ward Contact Network</div>
      <div class="dt-stats">
        75 participants (29 patients · 27 nurses · 11 doctors · 8 admins)<br/>
        32,424 proximity pings (20 s intervals) → 14,037 [:CONTACT] edges over 96 h stored in data/ward.rl
      </div>
      <div class="dt-cite">
        <strong>How outbreaks are simulated:</strong> The sensor log records real face-to-face proximity—not an actual clinical outbreak. To imitate hospital spread, we seed a Patient Zero at timestamp <em>t₀</em> and replay a seeded SEIR cascade strictly along real <code>[:CONTACT]</code> timestamps: each infected person incubates for <strong>10 h</strong> before becoming contagious, then transmits per subsequent real contact with probability <em>β</em> (0.20–0.45). Isolating a carrier prunes their downstream <code>[:INFECTED]</code> tree to measure exact averted cases.
      </div>
      <div class="dt-cite">
        <strong>Citation:</strong> Vanhems P, Barrat A, Cattuto C, Pinton J-F, Khanafer N, et al. (2013).
        <em>Estimating Potential Infection Transmission Routes in Hospital Wards Using Wearable Proximity Sensors.</em>
        PLoS ONE 8(9): e73970.
      </div>
      <div class="dt-links">
        <a href="https://doi.org/10.1371/journal.pone.0073970" target="_blank" rel="noopener noreferrer">doi:10.1371/journal.pone.0073970 ↗</a>
        <a href="https://sociopatterns.org/datasets/hospital-ward-dynamic-contact-network/" target="_blank" rel="noopener noreferrer">SocioPatterns ↗</a>
      </div>
    </div>
  `;

  const panelEl = container.querySelector<HTMLElement>(".ms-panel")!;
  const dataBtn = container.querySelector<HTMLButtonElement>("#ms-dataset-btn")!;
  const dataTip = container.querySelector<HTMLElement>("#ms-dataset-tooltip")!;
  let tipPinned = false;
  let hideTimer: number | null = null;

  const positionTooltip = () => {
    const btnRect = dataBtn.getBoundingClientRect();
    const panelRect = panelEl.getBoundingClientRect();
    const tipRect = dataTip.getBoundingClientRect();
    const tipW = tipRect.width || 344;
    const tipH = tipRect.height || 190;
    const pad = 12;

    if (window.innerWidth >= panelRect.right + tipW + pad * 2) {
      dataTip.style.left = `${Math.round(panelRect.right + 12)}px`;
      const top = Math.max(pad, Math.min(window.innerHeight - tipH - pad, btnRect.top - 16));
      dataTip.style.top = `${Math.round(top)}px`;
    } else {
      const left = Math.max(pad, Math.min(window.innerWidth - tipW - pad, btnRect.right - tipW));
      const below = btnRect.bottom + 8;
      const top = below + tipH <= window.innerHeight - pad ? below : Math.max(pad, btnRect.top - tipH - 8);
      dataTip.style.left = `${Math.round(left)}px`;
      dataTip.style.top = `${Math.round(top)}px`;
    }
  };

  const openTip = () => {
    if (hideTimer !== null) { window.clearTimeout(hideTimer); hideTimer = null; }
    dataTip.classList.add("open");
    dataBtn.classList.add("open");
    dataBtn.setAttribute("aria-expanded", "true");
    positionTooltip();
  };

  const closeTip = (force = false) => {
    if (tipPinned && !force) return;
    tipPinned = false;
    dataTip.classList.remove("open");
    dataBtn.classList.remove("open");
    dataBtn.setAttribute("aria-expanded", "false");
  };

  const scheduleClose = () => {
    if (tipPinned) return;
    if (hideTimer !== null) window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => closeTip(false), 180);
  };

  dataBtn.addEventListener("mouseenter", openTip);
  dataBtn.addEventListener("focus", openTip);
  dataBtn.addEventListener("mouseleave", scheduleClose);
  dataBtn.addEventListener("blur", scheduleClose);
  dataTip.addEventListener("mouseenter", openTip);
  dataTip.addEventListener("mouseleave", scheduleClose);
  dataBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (tipPinned) {
      closeTip(true);
    } else {
      tipPinned = true;
      openTip();
    }
  });
  container.addEventListener("click", (e) => {
    if (!dataTip.contains(e.target as Node) && !dataBtn.contains(e.target as Node)) {
      closeTip(true);
    }
  });

  container.querySelector("#ms-tut-btn")!.addEventListener("click", () => {
    closeTip(true);
    container.style.display = "none";
    handlers.onStartTutorial();
  });
  container.querySelector("#ms-mega-btn")!.addEventListener("click", () => {
    closeTip(true);
    container.style.display = "none";
    handlers.onStartMega();
  });

  const grid = container.querySelector("#ms-grid")!;
  for (const m of catalogue) {
    const ob = ward.outbreaks.find(o => o.id === m.id)!;
    const btn = document.createElement("button");
    btn.className = "mission-btn";
    btn.innerHTML = `
      <div class="mb-left">
        <div class="mb-title">
          <span>${m.title}</span>
          <span class="diff-pill diff-${m.difficulty}">${m.difficulty}</span>
        </div>
      </div>
      <div class="mb-meta">
        ${ob.infected_count} cases<br/>
        ${m.budgets.quarantines} iso
      </div>
    `;
    btn.addEventListener("click", () => {
      closeTip(true);
      container.style.display = "none";
      handlers.onPick(m.id);
    });
    grid.appendChild(btn);
  }

  container.querySelector("#ms-sandbox-btn")!.addEventListener("click", () => {
    closeTip(true);
    container.style.display = "none";
    handlers.onOpenSandbox();
  });
  container.querySelector("#ms-evidence-btn")!.addEventListener("click", () => {
    closeTip(true);
    handlers.onOpenEvidence();
  });
}

// ─── Clinical Dossier Evidence Lab Modal (50-Run Relate Policy Shootout) ──────

export function renderEvidenceModal(
  container: HTMLElement,
  rows: PolicyShootoutRow[],
  cypher: string,
  elapsedMs: number,
): void {
  const byPol = new Map(rows.map(r => [r.policy, r]));
  const none   = byPol.get("none");
  const direct = byPol.get("direct");
  const graph  = byPol.get("graph");

  const directSrcPct = Math.round((direct?.origin_found_rate ?? 0) * 100);
  const graphSrcPct  = Math.round((graph?.origin_found_rate ?? 0) * 100);
  const srcRatio = directSrcPct > 0 ? graphSrcPct / directSrcPct : 1;
  const extraAverted = (graph?.avg_averted ?? 0) - (direct?.avg_averted ?? 0);

  container.innerHTML = `
    <div class="dossier-card">
      <div class="dossier-head">
        <div class="dossier-title-wrap">
          <span class="dossier-kicker">50 Real Lyon Outbreaks · Equal Rules (4 Beds · 8 Swabs · 10m Lag) · ${elapsedMs.toFixed(1)} ms</span>
          <div class="dossier-title">Policy Shootout Report</div>
        </div>
        <button class="mini-btn" id="ev-close" style="padding:5px 8px">${ICO.close}Close</button>
      </div>

      <div class="dossier-body">
        <div class="headline-stat">
          <div class="headline-num">${graphSrcPct}%</div>
          <div class="headline-copy">
            <strong>Patient Zero source-finding rate (${srcRatio.toFixed(2)}× vs ${directSrcPct}% flat badge list)</strong>
            <span>Under identical budgets (4 beds, 8 swabs, 10 min lag), time-respecting multi-case graph tracing averts <strong>+${extraAverted.toFixed(2)}</strong> extra infections per outbreak (${graph?.total_averted ?? 0} vs ${direct?.total_averted ?? 0} total).</span>
          </div>
        </div>

        <table class="dossier-table">
          <thead>
            <tr>
              <th>Policy (50 seeds · identical rules)</th>
              <th class="num">Cases</th>
              <th class="num">Averted</th>
              <th class="num">Iso</th>
              <th class="num">Swabs</th>
              <th class="num">Origin Found</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>No Tracing (Baseline)</td>
              <td class="num" style="color:var(--coral)">${none ? none.avg_infected.toFixed(2) : "—"}</td>
              <td class="num">0.00</td>
              <td class="num">0.00</td>
              <td class="num">0.00</td>
              <td class="num">0%</td>
            </tr>
            <tr>
              <td>Flat 1-Hop Badge List</td>
              <td class="num" style="color:var(--amber)">${direct ? direct.avg_infected.toFixed(2) : "—"}</td>
              <td class="num">${direct ? direct.avg_averted.toFixed(2) : "—"}</td>
              <td class="num">${direct ? direct.avg_quarantined.toFixed(2) : "—"}</td>
              <td class="num">${direct ? (direct.avg_swabs ?? 0).toFixed(2) : "—"}</td>
              <td class="num">${directSrcPct}%</td>
            </tr>
            <tr class="row-best">
              <td>Time-Respecting Graph Trace</td>
              <td class="num" style="color:var(--mint)">${graph ? graph.avg_infected.toFixed(2) : "—"}</td>
              <td class="num" style="color:var(--mint)">${graph ? graph.avg_averted.toFixed(2) : "—"}</td>
              <td class="num">${graph ? graph.avg_quarantined.toFixed(2) : "—"}</td>
              <td class="num">${graph ? (graph.avg_swabs ?? 0).toFixed(2) : "—"}</td>
              <td class="num" style="color:var(--mint)">${graphSrcPct}%</td>
            </tr>
          </tbody>
        </table>

        <pre class="cypher-readonly">${escapeHtml(cypher)}</pre>
      </div>
    </div>
  `;

  container.classList.add("open");
  container.querySelector("#ev-close")!.addEventListener("click", () => {
    container.classList.remove("open");
  });
}

// ─── Single-Row Custom Patient Zero Sandbox Toolbar ───────────────────────────

export function renderSandboxBar(
  container: HTMLElement,
  opts: { dayIdx: number; beta: number; csvLabel?: string | null; csvError?: string | null },
  handlers: {
    onChangeDay: (dayIdx: number) => void;
    onChangeBeta: (beta: number) => void;
    onUploadCsv: (text: string, filename: string) => void;
    onDownloadSampleCsv: () => void;
    onCancel: () => void;
  },
): void {
  const days = [
    { idx: 0, label: "Day 1" },
    { idx: 1, label: "Day 2" },
    { idx: 2, label: "Day 3" },
  ];
  const betas = [
    { val: 0.22, label: "Mild" },
    { val: 0.32, label: "Normal" },
    { val: 0.48, label: "Fast" },
  ];

  const hintHtml = opts.csvError
    ? `<div class="sb-hint" style="color:var(--coral-ink);font-weight:700">${escapeHtml(opts.csvError)}</div>`
    : opts.csvLabel
      ? `<div class="sb-hint" style="color:var(--mint-ink);font-weight:600">${escapeHtml(opts.csvLabel)} — click any person on the 3D ward to seed Patient Zero</div>`
      : `<div class="sb-hint">Click any person on the 3D ward to seed Patient Zero — or upload your own contact CSV (stays 100% local in Relate WASM)</div>`;

  container.innerHTML = `
    <div class="sb-row">
      <span class="sb-tag">${ICO.flask}<span>Custom Outbreak</span></span>
      <span class="sb-sep"></span>
      ${opts.csvLabel ? "" : `
      <div class="sb-group">
        <span class="sb-lbl">Start</span>
        ${days.map(d => `<button class="sb-pill ${opts.dayIdx === d.idx ? "active" : ""}" data-day="${d.idx}">${d.label}</button>`).join("")}
      </div>
      <span class="sb-sep"></span>`}
      <div class="sb-group">
        <span class="sb-lbl">Spread</span>
        ${betas.map(b => `<button class="sb-pill ${Math.abs(opts.beta - b.val) < 0.01 ? "active" : ""}" data-beta="${b.val}">${b.label}</button>`).join("")}
      </div>
      <span class="sb-sep"></span>
      <div class="sb-group">
        <input type="file" id="sb-csv-input" accept=".csv,.tsv,.txt,.dat" style="display:none" />
        <button class="sb-pill" id="sb-csv-btn" title="Load your own local hospital contact CSV (a,b,start,end) into Relate WASM">Upload CSV</button>
        <button class="sb-pill" id="sb-sample-btn" title="Download a sample 12-person ward contact CSV">Sample</button>
      </div>
      <span class="sb-sep"></span>
      <button class="mini-btn" id="sb-cancel" title="Cancel Sandbox">${ICO.close}</button>
    </div>
    ${hintHtml}
  `;
  container.classList.add("open");

  container.querySelectorAll<HTMLButtonElement>("[data-day]").forEach(btn => {
    btn.addEventListener("click", () => handlers.onChangeDay(Number(btn.dataset.day)));
  });
  container.querySelectorAll<HTMLButtonElement>("[data-beta]").forEach(btn => {
    btn.addEventListener("click", () => handlers.onChangeBeta(Number(btn.dataset.beta)));
  });
  const fileInput = container.querySelector<HTMLInputElement>("#sb-csv-input")!;
  container.querySelector("#sb-csv-btn")!.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const text = await file.text();
    handlers.onUploadCsv(text, file.name);
  });
  container.querySelector("#sb-sample-btn")!.addEventListener("click", () => handlers.onDownloadSampleCsv());
  container.querySelector("#sb-cancel")!.addEventListener("click", () => {
    container.classList.remove("open");
    handlers.onCancel();
  });
}

// ─── Local Four Golden Signals System Health Modal ────────────────────────────

export interface SystemHealthSnapshot {
  timeTo3dMs: number;
  wardFetchMs: number;
  wardFromCache: boolean;
  fps: number;
  queries: number;
  p50Ms: number;
  p95Ms: number;
  errors: number;
  respawns: number;
  lastError: string | null;
  opfsBacked: boolean;
  opfsHit: boolean;
  lastHydrateMs: number;
  wardMode: string;
  peopleCount: number;
  contactCount: number;
}

export function renderHealthModal(
  container: HTMLElement,
  snap: SystemHealthSnapshot,
  handlers: { onResetCache: () => Promise<void> },
): void {
  const statusLabel = snap.errors === 0 && snap.respawns === 0 ? "Healthy" : "Recovered";
  const statusCls = snap.errors === 0 ? "rank-Gold" : "rank-Uncontained";
  const opfsStatus = snap.opfsHit
    ? `OPFS Hit (${snap.lastHydrateMs} ms)`
    : snap.opfsBacked
      ? `OPFS Cold Fill (${snap.lastHydrateMs} ms)`
      : `In-Memory (${snap.lastHydrateMs} ms)`;

  container.innerHTML = `
    <div class="dossier-card" style="width:490px">
      <div class="dossier-head">
        <div class="dossier-title-wrap">
          <span class="dossier-kicker">Client Observability · Four Golden Signals</span>
          <div class="dossier-title">System Health</div>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="rank-badge ${statusCls}">${statusLabel}</span>
          <button class="mini-btn" id="health-close" style="padding:5px 8px">${ICO.close}Close</button>
        </div>
      </div>
      <div class="dossier-body">
        <div class="health-grid">
          <div class="metric">
            <span class="metric-val val-mint">${snap.fps} fps</span>
            <span class="metric-lbl">WebGL Frame Rate</span>
          </div>
          <div class="metric">
            <span class="metric-val">${snap.p95Ms.toFixed(1)} ms</span>
            <span class="metric-lbl">Cypher P95 (${snap.queries} q)</span>
          </div>
          <div class="metric">
            <span class="metric-val ${snap.errors > 0 ? "val-coral" : "val-mint"}">${snap.errors}</span>
            <span class="metric-lbl">Errors (${snap.respawns} respawn)</span>
          </div>
        </div>

        <div class="health-kv-list">
          <div class="health-kv"><span>Time to 3D Ward</span><strong>${snap.timeTo3dMs} ms</strong></div>
          <div class="health-kv"><span>Ward JSON Fetch</span><strong>${snap.wardFetchMs} ms (${snap.wardFromCache ? "Cache API hit" : "Network"})</strong></div>
          <div class="health-kv"><span>Relate WASM Storage</span><strong>${opfsStatus}</strong></div>
          <div class="health-kv"><span>Cypher Median (P50)</span><strong>${snap.p50Ms.toFixed(1)} ms</strong></div>
          <div class="health-kv"><span>Active Graph (${escapeHtml(snap.wardMode)})</span><strong>${snap.peopleCount} nodes · ${snap.contactCount.toLocaleString()} contacts</strong></div>
          ${snap.lastError ? `<div class="health-kv"><span>Last Error</span><strong style="color:var(--coral-ink)">${escapeHtml(snap.lastError)}</strong></div>` : ""}
        </div>

        <div class="debrief-btns">
          <button class="dbtn" id="health-reset-cache">Reset Local Cache &amp; Reload</button>
          <button class="dbtn dbtn-primary" id="health-done">Done</button>
        </div>
      </div>
    </div>
  `;
  container.classList.add("open");

  const close = () => container.classList.remove("open");
  container.querySelector("#health-close")!.addEventListener("click", close);
  container.querySelector("#health-done")!.addEventListener("click", close);
  const resetBtn = container.querySelector<HTMLButtonElement>("#health-reset-cache")!;
  resetBtn.addEventListener("click", async () => {
    resetBtn.disabled = true;
    resetBtn.textContent = "Clearing OPFS & Cache…";
    await handlers.onResetCache();
  });
}

