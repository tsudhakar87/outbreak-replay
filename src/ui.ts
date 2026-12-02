/**
 * ui.ts — Tactile Game HUD, Interactive Relate Cypher Explorer, Evidence Lab,
 * Custom Outbreak Sandbox Bar, and Timeline Comparison Debrief.
 */
import type {
  GameState,
  MissionMeta,
  PolicyBenchmark,
  PolicyShootoutRow,
  ToolId,
  Ward,
} from "./types.js";
import { computeTimelineOutcomes, evaluateBenchmark, nextEventTime, SPEEDS } from "./game.js";
import { fmtShort, fmtTime, ROLE_LABEL } from "./fmt.js";

// ─── Crisp inline SVGs for the 3 chunky Action Cards ──────────────────────────

const SVG_SWAB = `<svg viewBox="0 0 64 64" width="48" height="48" fill="none">
  <rect x="28" y="8" width="8" height="34" rx="4" transform="rotate(38 32 25)" fill="#1f6349"/>
  <ellipse cx="43" cy="18" rx="9" ry="12" transform="rotate(38 43 18)" fill="#fff" stroke="#1f6349" stroke-width="2.5"/>
  <path d="M16 44l6 6M14 52l4 4" stroke="#2d8a65" stroke-width="3" stroke-linecap="round"/>
  <circle cx="22" cy="20" r="3" fill="#4cd995"/>
  <path d="M46 42h8M50 38v8" stroke="#2d8a65" stroke-width="3" stroke-linecap="round"/>
</svg>`;

const SVG_QUAR = `<svg viewBox="0 0 64 64" width="48" height="48" fill="none">
  <path d="M32 7L12 15v15c0 13.5 8.6 24.4 20 27 11.4-2.6 20-13.5 20-27V15L32 7z" fill="#fff7e6" stroke="#b86e0c" stroke-width="3.2"/>
  <rect x="24" y="29" width="16" height="13" rx="3" fill="#d97706"/>
  <path d="M27 29v-4a5 5 0 0110 0v4" stroke="#8a4c04" stroke-width="3" stroke-linecap="round"/>
  <circle cx="32" cy="35.5" r="2" fill="#fff7e6"/>
</svg>`;

const SVG_TRACE = `<svg viewBox="0 0 64 64" width="48" height="48" fill="none">
  <path d="M14 44 L28 28 L40 34 L52 16" stroke="#c7522a" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="14" cy="44" r="6" fill="#ffcf5c" stroke="#7a3214" stroke-width="2.5"/>
  <circle cx="28" cy="28" r="5.5" fill="#fff" stroke="#c7522a" stroke-width="2.5"/>
  <circle cx="40" cy="34" r="5.5" fill="#fff" stroke="#c7522a" stroke-width="2.5"/>
  <circle cx="52" cy="16" r="6.5" fill="#ff5e62" stroke="#7a1c1e" stroke-width="2.5"/>
</svg>`;

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function fmtCell(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v);
}

export type CypherPresetId = "hubs" | "twohop" | "writeback" | "shootout";

export class GameHUD {
  onTogglePlay:    (() => void) | null = null;
  onRewind:        (() => void) | null = null;
  onCycleSpeed:    (() => void) | null = null;
  onSkipNext:      (() => void) | null = null;
  onScrub:         ((t: number) => void) | null = null;
  onJumpLive:      (() => void) | null = null;
  onSelectTool:    ((tool: ToolId) => void) | null = null;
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

  private hudEl: HTMLElement;
  private debriefEl: HTMLElement;
  private cypherOpen = false;
  private selectedPersonId: number | null = null;
  private lastCopiedAt = 0;
  private lastSyncedCypherKey = "";

  // Cached DOM refs
  private caseTitleEl!: HTMLElement;
  private muteBtn!: HTMLButtonElement;
  private playBtn!: HTMLButtonElement;
  private speedBtn!: HTMLButtonElement;
  private skipBtn!: HTMLButtonElement;
  private clockEl!: HTMLElement;
  private modeEl!: HTMLElement;
  private scrubInput!: HTMLInputElement;
  private scrubMinEl!: HTMLElement;
  private scrubMaxEl!: HTMLElement;
  private metricInfEl!: HTMLElement;
  private metricAvEl!: HTMLElement;
  private metricQuarEl!: HTMLElement;
  private toastsEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private personCardEl!: HTMLElement;
  private cardSwab!: HTMLButtonElement;
  private cardQuar!: HTMLButtonElement;
  private cardTrace!: HTMLButtonElement;
  private countSwab!: HTMLElement;
  private countQuar!: HTMLElement;
  private countTrace!: HTMLElement;
  private cypherPanel!: HTMLElement;
  private cypherToggleBtn!: HTMLButtonElement;
  private cypherTitleEl!: HTMLElement;
  private cypherEditor!: HTMLTextAreaElement;
  private cypherParamsEl!: HTMLElement;
  private cypherErrEl!: HTMLElement;
  private cypherTableWrap!: HTMLElement;
  private cypherHitBar!: HTMLElement;
  private cypherCopyBtn!: HTMLButtonElement;
  private lastCliCmd = "";
  private debriefShownForOver = false;

  constructor(hudEl: HTMLElement, debriefEl: HTMLElement) {
    this.hudEl = hudEl;
    this.debriefEl = debriefEl;
    this._mountHUD();
  }

  private _mountHUD(): void {
    this.hudEl.innerHTML = `
      <!-- Top-Left Brand & Case -->
      <div class="hud-brand hud-box">
        <div class="brand-row">
          <div class="brand-title">OUTBREAK <span>REPLAY</span></div>
        </div>
        <div class="case-pill-row">
          <span class="hud-chip" id="hud-case-title">Case 01</span>
          <button class="hud-btn-sm" id="hud-cases-btn">Cases</button>
          <button class="hud-btn-sm" id="hud-cam-btn">Reset View</button>
          <button class="hud-btn-sm" id="hud-mute-btn" title="Toggle Sound Effects">🔊</button>
        </div>
        <div class="role-legend">
          <span><i class="dot dot-nur"></i>Nurse</span>
          <span><i class="dot dot-med"></i>Doctor</span>
          <span><i class="dot dot-pat"></i>Patient</span>
          <span><i class="dot dot-adm"></i>Admin</span>
        </div>
      </div>

      <!-- Top-Center CCTV Replay Bar -->
      <div class="hud-cctv hud-box">
        <div class="cctv-top">
          <div class="cctv-controls">
            <button class="cctv-btn" id="btn-rewind" title="Rewind CCTV 30 min">⏪ -30m</button>
            <button class="cctv-btn cctv-btn-play" id="btn-play" title="Play / Pause [Space]">▶ Play</button>
            <button class="cctv-btn" id="btn-speed" title="Playback Speed">1x</button>
            <button class="cctv-btn cctv-btn-skip" id="btn-skip" title="Jump to next alert or averted event">⏭ Next</button>
          </div>
          <div class="cctv-clock-wrap">
            <div class="cctv-clock" id="hud-clock">Day 1 00:00</div>
            <div class="cctv-mode live" id="hud-mode"><span class="live-dot"></span>LIVE</div>
          </div>
        </div>
        <div class="cctv-scrub-row">
          <span class="cctv-scrub-label" id="scrub-min">D1 00:00</span>
          <input type="range" class="cctv-scrub" id="cctv-scrub" min="0" max="100" value="100" />
          <span class="cctv-scrub-label" id="scrub-max">LIVE</span>
        </div>
      </div>

      <!-- Top-Right Outbreak Scorecard & Toasts -->
      <div class="hud-score hud-box">
        <div class="score-card">
          <div class="score-header">
            <span>Scorecard</span>
            <div style="display:flex;gap:4px">
              <button class="hud-btn-sm" id="btn-csv" style="padding:2px 7px;font-size:10px" title="Export Test & Isolate CSV">CSV</button>
              <button class="hud-btn-sm" id="btn-debrief" style="padding:2px 8px;font-size:10px">Debrief</button>
            </div>
          </div>
          <div class="score-metrics">
            <div class="metric">
              <span class="metric-val val-coral" id="m-inf">0</span>
              <span class="metric-lbl">Detected</span>
            </div>
            <div class="metric">
              <span class="metric-val val-mint" id="m-av">0</span>
              <span class="metric-lbl">Averted</span>
            </div>
            <div class="metric">
              <span class="metric-val val-gold" id="m-quar">0</span>
              <span class="metric-lbl">Isolated</span>
            </div>
          </div>
        </div>
        <div class="toast-list" id="hud-toasts"></div>
      </div>

      <!-- Context Banner -->
      <div class="hud-banner hud-box tone-info" id="hud-banner">Monitoring live ward shift…</div>

      <!-- Bottom-Left Selected Person Quick-Action Card -->
      <div class="hud-person-card hud-box" id="hud-person-card"></div>

      <!-- Bottom-Center 3 Chunky Action Cards -->
      <div class="hud-dock hud-box">
        <button class="action-card card-swab" id="card-swab" title="Confirm Clean / Incubating / Contagious [1]">
          <div class="card-title">Rapid Swab</div>
          <div class="card-art">${SVG_SWAB}</div>
          <div class="card-footer"><span class="card-key">1</span><span class="card-count" id="cnt-swab">6</span></div>
        </button>
        <button class="action-card card-quar" id="card-quar" title="Isolate person in Quarantine Room at NOW [2]">
          <div class="card-title">Quarantine</div>
          <div class="card-art">${SVG_QUAR}</div>
          <div class="card-footer"><span class="card-key">2</span><span class="card-count" id="cnt-quar">2</span></div>
        </button>
        <button class="action-card card-trace" id="card-trace" title="Run Neo4j Relate 2-Hop Backward & Forward Trace [3]">
          <div class="card-title">Relate Graph Trace</div>
          <div class="card-art">${SVG_TRACE}</div>
          <div class="card-footer"><span class="card-key">3</span><span class="card-count" id="cnt-trace">4</span></div>
        </button>
      </div>

      <!-- Bottom-Right Interactive Relate Cypher Explorer -->
      <div class="hud-cypher hud-box">
        <div class="cypher-panel" id="cypher-panel">
          <div class="cypher-panel-head">
            <span id="cypher-title">RELATE CYPHER EXPLORER</span>
            <div class="cypher-head-btns">
              <button class="cypher-copy-btn" id="cypher-copy">Copy CLI</button>
              <button class="cypher-run-btn" id="cypher-run">▶ Run</button>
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
            <span id="cypher-hit-text"></span>
            <button class="cypher-copy-btn" id="cypher-clear-3d" style="padding:2px 6px">Clear 3D</button>
          </div>
          <div class="cypher-table-wrap" id="cypher-table-wrap"></div>
        </div>
        <button class="cypher-toggle" id="cypher-toggle">
          <span>▸ Relate Cypher</span>
          <span class="cypher-ms" id="cypher-ms">WASM</span>
        </button>
      </div>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.hudEl.querySelector(sel) as T;
    this.caseTitleEl     = q("#hud-case-title");
    this.muteBtn         = q("#hud-mute-btn");
    this.playBtn         = q("#btn-play");
    this.speedBtn        = q("#btn-speed");
    this.skipBtn         = q("#btn-skip");
    this.clockEl         = q("#hud-clock");
    this.modeEl          = q("#hud-mode");
    this.scrubInput      = q("#cctv-scrub");
    this.scrubMinEl      = q("#scrub-min");
    this.scrubMaxEl      = q("#scrub-max");
    this.metricInfEl     = q("#m-inf");
    this.metricAvEl      = q("#m-av");
    this.metricQuarEl    = q("#m-quar");
    this.toastsEl        = q("#hud-toasts");
    this.bannerEl        = q("#hud-banner");
    this.personCardEl    = q("#hud-person-card");
    this.cardSwab        = q("#card-swab");
    this.cardQuar        = q("#card-quar");
    this.cardTrace       = q("#card-trace");
    this.countSwab       = q("#cnt-swab");
    this.countQuar       = q("#cnt-quar");
    this.countTrace      = q("#cnt-trace");
    this.cypherPanel     = q("#cypher-panel");
    this.cypherToggleBtn = q("#cypher-toggle");
    this.cypherTitleEl   = q("#cypher-title");
    this.cypherEditor    = q("#cypher-editor");
    this.cypherParamsEl  = q("#cypher-params");
    this.cypherErrEl     = q("#cypher-err");
    this.cypherTableWrap = q("#cypher-table-wrap");
    this.cypherHitBar    = q("#cypher-hit-bar");
    this.cypherCopyBtn   = q("#cypher-copy");

    q("#hud-cases-btn").addEventListener("click", () => this.onOpenMissions?.());
    q("#hud-cam-btn").addEventListener("click", () => this.onResetCam?.());
    this.muteBtn.addEventListener("click", () => {
      const muted = this.onToggleMute?.() ?? false;
      this.muteBtn.textContent = muted ? "🔇" : "🔊";
    });
    q("#btn-rewind").addEventListener("click", () => this.onRewind?.());
    q("#btn-csv").addEventListener("click", () => this.onExportCsv?.());
    q("#btn-debrief").addEventListener("click", () => this.onFinishEarly?.());
    this.playBtn.addEventListener("click", () => this.onTogglePlay?.());
    this.speedBtn.addEventListener("click", () => this.onCycleSpeed?.());
    this.skipBtn.addEventListener("click", () => this.onSkipNext?.());
    this.modeEl.addEventListener("click", () => this.onJumpLive?.());
    this.scrubInput.addEventListener("input", () => this.onScrub?.(Number(this.scrubInput.value)));

    this.cardSwab.addEventListener("click", () => this.onSelectTool?.("swab"));
    this.cardQuar.addEventListener("click", () => this.onSelectTool?.("quarantine"));
    this.cardTrace.addEventListener("click", () => this.onSelectTool?.("trace"));

    this.cypherToggleBtn.addEventListener("click", () => {
      this.cypherOpen = !this.cypherOpen;
      this.cypherPanel.classList.toggle("open", this.cypherOpen);
      const label = this.cypherToggleBtn.querySelector("span")!;
      label.textContent = `${this.cypherOpen ? "▾" : "▸"} Relate Cypher`;
    });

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
  }

  setVisible(visible: boolean): void {
    this.hudEl.style.display = visible ? "block" : "none";
    if (!visible) {
      this.debriefEl.classList.remove("open");
      this.debriefShownForOver = false;
      this.selectedPersonId = null;
    }
  }

  setSelectedPerson(personId: number | null, state: GameState | null, ward: Ward | null): void {
    this.selectedPersonId = personId;
    if (state && ward) this._renderPersonCard(state, ward);
  }

  resetDebriefFlag(): void {
    this.debriefShownForOver = false;
    this.debriefEl.classList.remove("open");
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

  render(state: GameState, ward: Ward): void {
    const { mission } = state;

    this.caseTitleEl.textContent = mission.title;
    this.playBtn.textContent = state.paused ? "▶ Play" : "⏸ Pause";
    this.playBtn.classList.toggle("is-paused", state.paused);

    const spd = SPEEDS.find(s => s.secsPerRealSec === state.speed) ?? SPEEDS[0];
    this.speedBtn.textContent = spd.label;

    const nextT = nextEventTime(state, ward);
    this.skipBtn.disabled = state.over || nextT <= state.liveT + 30;

    this.clockEl.textContent = fmtTime(state.viewT);
    const isLive = !state.replayMode && Math.abs(state.viewT - state.liveT) < 15;
    if (state.replayMode) {
      this.modeEl.className = "cctv-mode replay";
      this.modeEl.innerHTML = "TIMELINE B REPLAY";
    } else if (isLive) {
      this.modeEl.className = "cctv-mode live";
      this.modeEl.innerHTML = `<span class="live-dot"></span>LIVE`;
    } else {
      this.modeEl.className = "cctv-mode replay";
      this.modeEl.innerHTML = `CCTV · Jump to LIVE ↗`;
    }

    const maxScrub = state.replayMode ? mission.endT : Math.max(mission.minViewT + 60, state.liveT);
    this.scrubInput.min = String(mission.minViewT);
    this.scrubInput.max = String(maxScrub);
    this.scrubInput.value = String(Math.round(state.viewT));
    this.scrubMinEl.textContent = fmtShort(mission.minViewT);
    this.scrubMaxEl.textContent = state.replayMode ? fmtShort(mission.endT) : "LIVE";

    const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined);
    const knownPos = new Set<number>([
      ...state.detected.keys(),
      ...[...state.swabbed.values()].filter(r => r.status !== "clean").map(r => r.personId),
    ]);
    const shownAverted = state.replayMode ? outcomes.avertedEdges.length : state.poppedAverted.size;

    this.metricInfEl.textContent  = String(knownPos.size);
    this.metricAvEl.textContent   = String(shownAverted);
    this.metricQuarEl.textContent = String(state.quarantined.size);

    this.toastsEl.innerHTML = state.alerts.slice(0, 3).map(a =>
      `<div class="toast ${a.kind}">${escapeHtml(a.message)}</div>`
    ).join("");

    if (state.banner) {
      this.bannerEl.style.display = "block";
      this.bannerEl.className = `hud-banner hud-box tone-${state.banner.tone}`;
      this.bannerEl.textContent = state.banner.text;
    } else {
      this.bannerEl.style.display = "none";
    }

    this.countSwab.textContent  = String(state.budget.swabs);
    this.countQuar.textContent  = String(state.budget.quarantines);
    this.countTrace.textContent = String(state.budget.traces);

    this.cardSwab.disabled  = state.over || state.budget.swabs <= 0;
    this.cardQuar.disabled  = state.over || state.budget.quarantines <= 0;
    this.cardTrace.disabled = state.over || state.budget.traces <= 0;

    this.cardSwab.classList.toggle("active", state.activeTool === "swab");
    this.cardQuar.classList.toggle("active", state.activeTool === "quarantine");
    this.cardTrace.classList.toggle("active", state.activeTool === "trace");

    // Sync Interactive Cypher Explorer when a new query finishes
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

    // 3D query highlight status bar
    if (state.queryHighlights.size > 0) {
      this.cypherHitBar.style.display = "flex";
      this.cypherHitBar.querySelector("#cypher-hit-text")!.textContent =
        `⚡ Highlighted ${state.queryHighlights.size} person${state.queryHighlights.size === 1 ? "" : "s"} in 3D`;
    } else {
      this.cypherHitBar.style.display = "none";
    }

    this._renderPersonCard(state, ward);

    if (state.over && !state.replayMode && !this.debriefShownForOver) {
      this.debriefShownForOver = true;
      this.showDebrief(state, ward);
    }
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
      `<tr>${cols.map(k => `<td>${escapeHtml(fmtCell(r[k]))}</td>`).join("")}</tr>`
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
    const swab  = state.swabbed.get(id);
    const qT    = state.quarantined.get(id);

    let statusText = "Unscreened";
    let statusCol = "#9eb1cc";
    if (qT !== undefined) { statusText = "Quarantined"; statusCol = "#ffd15c"; }
    else if (isDet || swab?.status === "contagious") { statusText = "Contagious"; statusCol = "#ff6464"; }
    else if (swab?.status === "incubating") { statusText = "Incubating"; statusCol = "#f5a623"; }
    else if (swab?.status === "clean") { statusText = "Clean"; statusCol = "#4cd995"; }

    const contacts = (ward.adj.get(id) ?? []).filter(c => c.start <= state.liveT && c.end >= state.liveT - 86_400);
    const partners = new Set(contacts.map(c => (c.a === id ? c.b : c.a))).size;

    this.personCardEl.classList.add("open");
    this.personCardEl.innerHTML = `
      <div class="pcard-head">
        <span class="pcard-name">${ROLE_LABEL[person.role]} #${id}</span>
        <span class="pcard-status" style="color:${statusCol}">${statusText}</span>
      </div>
      <div class="pcard-meta">${partners} ward contact${partners === 1 ? "" : "s"} in last 24 h</div>
      <div class="pcard-actions">
        <button class="pcard-btn swab" data-act="swab" ${state.budget.swabs <= 0 ? "disabled" : ""}>Swab</button>
        <button class="pcard-btn trc"  data-act="trace" ${state.budget.traces <= 0 ? "disabled" : ""}>Trace</button>
        <button class="pcard-btn quar" data-act="quarantine" ${state.budget.quarantines <= 0 || qT !== undefined ? "disabled" : ""}>Isolate</button>
      </div>
    `;

    this.personCardEl.querySelectorAll<HTMLButtonElement>(".pcard-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.act as Exclude<ToolId, null>;
        this.onQuickAction?.(id, act);
      });
    });
  }

  showDebrief(state: GameState, ward: Ward): void {
    const b: PolicyBenchmark = evaluateBenchmark(state, ward);
    const maxCases = Math.max(1, b.baselineCases);
    const pctBase   = 100;
    const pctDirect = Math.round((b.directOnlyCases / maxCases) * 100);
    const pctYours  = Math.round((b.yourCases / maxCases) * 100);

    const summaryNote =
      b.rank === "Gold"
        ? `Brilliant containment! You severed the transmission hub early with zero unnecessary isolations, averting ${b.yourAverted} of ${b.baselineSecondary} secondary infections.`
        : b.yourAverted > 0
          ? `You averted ${b.yourAverted} secondary infection${b.yourAverted === 1 ? "" : "s"} (${b.percentAverted}%). Try tracing 2-hop chains upstream earlier for Gold!`
          : `The outbreak slipped past containment. Hit Explore Replay to see the true transmission tree, then Retry Case to isolate the upstream hub!`;

    this.debriefEl.innerHTML = `
      <div class="debrief-card">
        <div class="debrief-top">
          <div class="debrief-title">Timeline Comparison</div>
          <span class="rank-badge rank-${b.rank}">${b.rank}</span>
        </div>

        <div class="bench-rows">
          <div class="bench-row">
            <div class="bench-head"><span>No Tracing (Baseline)</span><span style="color:var(--coral)">${b.baselineCases} cases</span></div>
            <div class="bench-bar-bg"><div class="bench-bar-fill fill-base" style="width:${pctBase}%"></div></div>
          </div>
          <div class="bench-row">
            <div class="bench-head"><span>Direct-Only Badge List (1-hop)</span><span style="color:var(--amber)">${b.directOnlyCases} cases · ${b.directOnlyQuarantined} isolated</span></div>
            <div class="bench-bar-bg"><div class="bench-bar-fill fill-direct" style="width:${pctDirect}%"></div></div>
          </div>
          <div class="bench-row">
            <div class="bench-head"><span>Your Graph Trace</span><span style="color:var(--mint)">${b.yourCases} cases · ${b.yourAverted} averted (-${b.percentAverted}%)</span></div>
            <div class="bench-bar-bg"><div class="bench-bar-fill fill-yours" style="width:${pctYours}%"></div></div>
          </div>
        </div>

        <div class="debrief-note">
          ${summaryNote}
          ${b.unnecessaryQuarantines > 0 ? `<br/><strong>Note:</strong> ${b.unnecessaryQuarantines} clean staff/patient${b.unnecessaryQuarantines > 1 ? "s were" : " was"} isolated unnecessarily.` : ""}
        </div>

        <div class="debrief-btns">
          <button class="dbtn" id="db-csv">Export CSV</button>
          <button class="dbtn" id="db-evidence">Evidence Lab</button>
        </div>
        <div class="debrief-btns">
          <button class="dbtn" id="db-replay">Explore Replay</button>
          <button class="dbtn" id="db-retry">Retry Case</button>
          <button class="dbtn dbtn-primary" id="db-next">Next Case →</button>
        </div>
      </div>
    `;

    this.debriefEl.classList.add("open");
    this.debriefEl.querySelector("#db-csv")!.addEventListener("click", () => this.onExportCsv?.());
    this.debriefEl.querySelector("#db-evidence")!.addEventListener("click", () => this.onOpenEvidence?.());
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

// ─── Mission Select Modal ─────────────────────────────────────────────────────

export function renderMissionSelect(
  container: HTMLElement,
  catalogue: MissionMeta[],
  ward: Ward,
  handlers: {
    onPick: (outbreakId: string) => void;
    onOpenEvidence: () => void;
    onOpenSandbox: () => void;
  },
): void {
  container.style.display = "flex";
  container.innerHTML = `
    <div class="ms-panel">
      <div class="ms-header">
        <div class="ms-title">OUTBREAK <span>REPLAY</span></div>
        <div class="ms-sub">
          Live Shift Commander — Real hospital sensor data (75 staff &amp; patients, 4 days, Lyon geriatric ward) running locally inside a <strong>Neo4j Relate</strong> graph.
        </div>
      </div>

      <div class="ms-howto">
        <div class="ms-step"><strong>1. Trace 2-Hop</strong>Run Relate Cypher to follow time-ordered chains backward to the source.</div>
        <div class="ms-step"><strong>2. Rapid Swab</strong>Confirm who is silently incubating or contagious (written back to Relate).</div>
        <div class="ms-step"><strong>3. Quarantine</strong>Isolate hubs before their shift and watch mint AVERTED shields pop!</div>
      </div>

      <div class="ms-grid" id="ms-grid"></div>

      <div class="ms-extra-row">
        <button class="ms-extra-btn sandbox" id="ms-sandbox-btn">🧪 Custom Outbreak (Pick Patient Zero)</button>
        <button class="ms-extra-btn" id="ms-evidence-btn">📊 Evidence Lab (50-Run Policy Shootout)</button>
      </div>

      <div class="ms-footer">
        Dataset: SocioPatterns Lyon Hospital (CC BY-NC-SA 3.0) · Powered by @relate/relate-wasm
      </div>
    </div>
  `;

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
        <div class="mb-sub">${m.subtitle}</div>
      </div>
      <div class="mb-meta">
        ${ob.infected_count} cases<br/>
        ${m.budgets.quarantines} isolation${m.budgets.quarantines > 1 ? "s" : ""}
      </div>
    `;
    btn.addEventListener("click", () => {
      container.style.display = "none";
      handlers.onPick(m.id);
    });
    grid.appendChild(btn);
  }

  container.querySelector("#ms-sandbox-btn")!.addEventListener("click", () => {
    container.style.display = "none";
    handlers.onOpenSandbox();
  });
  container.querySelector("#ms-evidence-btn")!.addEventListener("click", () => {
    handlers.onOpenEvidence();
  });
}

// ─── Evidence Lab Modal (50-Run Relate Policy Shootout) ───────────────────────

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

  const maxAvg = Math.max(1, none?.avg_infected ?? 16);
  const effDirect = direct && direct.avg_quarantined > 0 ? direct.avg_averted / direct.avg_quarantined : 0;
  const effGraph  = graph && graph.avg_quarantined > 0 ? graph.avg_averted / graph.avg_quarantined : 0;
  const gainRatio = effDirect > 0 ? effGraph / effDirect : 1;

  container.innerHTML = `
    <div class="ev-card">
      <div class="debrief-top">
        <div class="debrief-title">Evidence Lab · 50-Outbreak Policy Shootout</div>
        <button class="hud-btn-sm" id="ev-close">✕ Close</button>
      </div>

      <div class="debrief-note">
        Same 50 seeded outbreaks on the real Lyon hospital contact network, stored as <code>:PolicyRun</code> nodes in <code>data/ward.rl</code> and aggregated live via Relate WASM (${elapsedMs.toFixed(1)} ms).
      </div>

      <div class="ev-kpis">
        <div class="ev-kpi">
          <span class="ev-kpi-val val-mint">${gainRatio.toFixed(1)}×</span>
          <span class="ev-kpi-lbl">Averted / isolation vs. flat badge lists</span>
        </div>
        <div class="ev-kpi">
          <span class="ev-kpi-val val-gold">${graph?.total_averted ?? 0}</span>
          <span class="ev-kpi-lbl">Total infections averted (50 runs)</span>
        </div>
        <div class="ev-kpi">
          <span class="ev-kpi-val" style="color:var(--cyan)">${graph ? graph.avg_quarantined.toFixed(1) : "—"}</span>
          <span class="ev-kpi-lbl">Avg isolations (vs ${direct ? direct.avg_quarantined.toFixed(1) : "—"} direct)</span>
        </div>
      </div>

      <div class="bench-rows">
        <div class="bench-row">
          <div class="bench-head">
            <span>No Tracing (Baseline)</span>
            <span style="color:var(--coral)">${none ? none.avg_infected.toFixed(1) : "—"} avg cases</span>
          </div>
          <div class="bench-bar-bg"><div class="bench-bar-fill fill-base" style="width:100%"></div></div>
        </div>
        <div class="bench-row">
          <div class="bench-head">
            <span>Direct-Only Badge List (1-hop)</span>
            <span style="color:var(--amber)">${direct ? direct.avg_infected.toFixed(1) : "—"} avg cases · ${effDirect.toFixed(2)} averted/iso</span>
          </div>
          <div class="bench-bar-bg"><div class="bench-bar-fill fill-direct" style="width:${Math.round(((direct?.avg_infected ?? 0) / maxAvg) * 100)}%"></div></div>
        </div>
        <div class="bench-row">
          <div class="bench-head">
            <span>Time-Respecting 2-Hop Graph Tracing</span>
            <span style="color:var(--mint)">${graph ? graph.avg_infected.toFixed(1) : "—"} avg cases · ${effGraph.toFixed(2)} averted/iso</span>
          </div>
          <div class="bench-bar-bg"><div class="bench-bar-fill fill-yours" style="width:${Math.round(((graph?.avg_infected ?? 0) / maxAvg) * 100)}%"></div></div>
        </div>
      </div>

      <pre class="cypher-editor" style="min-height:74px;max-height:110px;overflow:auto;white-space:pre">${escapeHtml(cypher)}</pre>
    </div>
  `;

  container.classList.add("open");
  container.querySelector("#ev-close")!.addEventListener("click", () => {
    container.classList.remove("open");
  });
}

// ─── Custom Patient Zero Sandbox Floating Bar ─────────────────────────────────

export function renderSandboxBar(
  container: HTMLElement,
  opts: { dayIdx: number; beta: number },
  handlers: {
    onChangeDay: (dayIdx: number) => void;
    onChangeBeta: (beta: number) => void;
    onCancel: () => void;
  },
): void {
  const days = [
    { idx: 0, label: "Day 1", t: 43_200 },
    { idx: 1, label: "Day 2", t: 129_600 },
    { idx: 2, label: "Day 3", t: 216_000 },
  ];
  const betas = [
    { val: 0.22, label: "Mild (β=0.22)" },
    { val: 0.32, label: "Normal (β=0.32)" },
    { val: 0.48, label: "Aggressive (β=0.48)" },
  ];

  container.innerHTML = `
    <div class="sb-title">🧪 CUSTOM OUTBREAK SANDBOX</div>
    <div class="sb-hint">Click any Nurse, Doctor, Patient, or Admin on the 3D ward to infect them as Patient Zero!</div>
    <div class="sb-row">
      <span class="sb-lbl">Start:</span>
      ${days.map(d => `<button class="sb-pill ${opts.dayIdx === d.idx ? "active" : ""}" data-day="${d.idx}">${d.label}</button>`).join("")}
      <span class="sb-lbl" style="margin-left:8px">Spread:</span>
      ${betas.map(b => `<button class="sb-pill ${Math.abs(opts.beta - b.val) < 0.01 ? "active" : ""}" data-beta="${b.val}">${b.label}</button>`).join("")}
      <button class="hud-btn-sm" id="sb-cancel" style="margin-left:8px">Cancel</button>
    </div>
  `;
  container.classList.add("open");

  container.querySelectorAll<HTMLButtonElement>("[data-day]").forEach(btn => {
    btn.addEventListener("click", () => handlers.onChangeDay(Number(btn.dataset.day)));
  });
  container.querySelectorAll<HTMLButtonElement>("[data-beta]").forEach(btn => {
    btn.addEventListener("click", () => handlers.onChangeBeta(Number(btn.dataset.beta)));
  });
  container.querySelector("#sb-cancel")!.addEventListener("click", () => {
    container.classList.remove("open");
    handlers.onCancel();
  });
}
