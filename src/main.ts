/**
 * main.ts — Entry point & real-time loop for Outbreak Replay (Live Shift Commander).
 *
 * Boot flow:
 *   init Relate WASM worker → fetch /ward.json → buildWard → DB.loadWard
 *   → mount live 3D WardScene → float Mission Select over idling hospital
 *
 * Game loop:
 *   requestAnimationFrame ticks liveT via advanceClock() when unpaused,
 *   auto-pauses on new positive alerts, and routes Swab / Relate Trace / Quarantine
 *   through live @relate/relate-wasm Cypher queries.
 */
import { DB } from "./db.js";
import { buildWard } from "./ward.js";
import { WardScene } from "./scene/index.js";
import { GameHUD, renderMissionSelect } from "./ui.js";
import {
  advanceClock,
  applyQuarantine,
  applySwab,
  applyTrace,
  buildMissionCatalogue,
  initialState,
  knownPositives,
  LATENT_S,
  nextEventTime,
  setActiveTool,
  setViewTime,
  SPEEDS,
} from "./game.js";
import type { CypherLogEntry, GameState, MissionMeta, ToolId, Ward, WardJson } from "./types.js";

// ─── Boot helpers ─────────────────────────────────────────────────────────────

const statusEl = document.getElementById("status")!;
const logEl    = document.getElementById("boot-log")!;

function setStatus(msg: string) { statusEl.textContent = msg; }
function logLine(msg: string) {
  const li = document.createElement("li");
  li.textContent = msg;
  logEl.appendChild(li);
}

// ─── App controller ───────────────────────────────────────────────────────────

interface AppCtx {
  ward: Ward;
  db: DB;
  scene: WardScene;
  hud: GameHUD;
  catalogue: MissionMeta[];
  state: GameState | null;
  lastTickMs: number;
  busy: boolean;
}

let app: AppCtx | null = null;

async function boot() {
  setStatus("Initialising Relate WASM worker…");
  const db = new DB();
  await db.ready();
  logLine("✓ Relate WASM engine ready");

  setStatus("Fetching Lyon hospital ward dataset…");
  const json: WardJson = await fetch("/ward.json").then(r => {
    if (!r.ok) throw new Error(`fetch /ward.json failed: ${r.status}`);
    return r.json();
  });
  logLine(`✓ Loaded ${json.people.length} staff & patients, ${json.contacts.length} contact episodes`);

  const ward = buildWard(json);
  const catalogue = buildMissionCatalogue(ward);

  setStatus("Populating local Relate graph…");
  const loaded = await db.loadWard(json);
  logLine(`✓ Relate graph ready (${loaded.elapsed_ms.toFixed(0)} ms)`);

  document.getElementById("boot")!.style.display = "none";
  document.getElementById("app")!.style.display  = "block";

  const sceneMount = document.getElementById("scene-mount")!;
  const hudEl      = document.getElementById("hud")!;
  const debriefEl  = document.getElementById("debrief-modal")!;

  const scene = new WardScene(sceneMount, ward);
  const hud   = new GameHUD(hudEl, debriefEl);

  app = {
    ward,
    db,
    scene,
    hud,
    catalogue,
    state: null,
    lastTickMs: performance.now(),
    busy: false,
  };

  wireEvents(app);
  openMissionSelect();
  requestAnimationFrame(gameLoop);
}

function openMissionSelect() {
  if (!app) return;
  app.state = null;
  app.hud.setVisible(false);
  app.scene.sync(null);
  const msEl = document.getElementById("mission-select")!;
  renderMissionSelect(msEl, app.catalogue, app.ward, id => startMission(id));
}

function startMission(outbreakId: string) {
  if (!app) return;
  const ob = app.ward.outbreaks.find(o => o.id === outbreakId)!;
  app.state = initialState(ob, app.ward);
  app.hud.resetDebriefFlag();
  app.hud.setVisible(true);
  app.hud.setSelectedPerson(null, app.state, app.ward);
  app.scene.sync(app.state, true);
  app.hud.render(app.state, app.ward);
  app.lastTickMs = performance.now();
}

function commitState(next: GameState, snapScene = false) {
  if (!app) return;
  app.state = next;
  app.scene.sync(next, snapScene);
  app.hud.render(next, app.ward);
}

// ─── Real-time simulation tick ────────────────────────────────────────────────

function gameLoop(now: number) {
  requestAnimationFrame(gameLoop);
  if (!app || !app.state) return;

  const dtSec = Math.min(0.1, (now - app.lastTickMs) / 1000);
  app.lastTickMs = now;

  const s = app.state;
  if (s.paused) return;

  if (s.replayMode) {
    const nextView = s.viewT + dtSec * s.speed;
    if (nextView >= s.mission.endT) {
      commitState({ ...s, viewT: s.mission.endT, paused: true });
    } else {
      commitState({ ...s, viewT: nextView });
    }
    return;
  }

  if (s.over) return;

  const next = advanceClock(s, app.ward, dtSec * s.speed);
  if (next !== s) {
    commitState(next);
  }
}

// ─── Action Handlers (live Relate WASM Cypher!) ───────────────────────────────

async function executeTool(personId: number, tool: Exclude<ToolId, null>) {
  if (!app || !app.state || app.busy || app.state.over) return;

  if (tool === "quarantine") {
    commitState(applyQuarantine(app.state, app.ward, personId));
    return;
  }

  app.busy = true;
  try {
    const s = app.state;
    if (tool === "swab") {
      if (s.budget.swabs <= 0) return;
      const res = await app.db.scan(personId, s.outbreak.id);
      const infectedAt = res.rows.length > 0 ? res.rows[0].infected_at : null;
      const entry: CypherLogEntry = {
        label: "RAPID SWAB (scan.cypher)",
        cypher: res.cypher,
        params: res.params,
        elapsedMs: res.elapsed_ms,
        cliCommand: `relate query --database data/ward.rl -f queries/scan.cypher`,
      };
      commitState(applySwab(app.state, app.ward, personId, infectedAt, entry));
    } else if (tool === "trace") {
      if (s.budget.traces <= 0) return;
      // Include clicked person + any other known positive cases for multi-case intersection!
      const posMap = knownPositives(s);
      const cases = [...posMap.entries()].map(([id, t]) => ({ id, t }));
      if (!posMap.has(personId)) {
        cases.push({ id: personId, t: s.liveT });
      }
      const cleanIds = [...s.swabbed.values()].filter(r => r.status === "clean").map(r => r.personId);
      const excludedBack = [...new Set([...cases.map(c => c.id), ...cleanIds])];

      // Run BOTH Relate time-respecting queries in WASM!
      const windowStart = Math.max(0, s.liveT - 43_200);
      const backRes = await app.db.backwardTrace(cases, windowStart, excludedBack);

      const sinceFwd = Math.max(0, s.liveT - LATENT_S);
      const excludedFwd = [...new Set([personId, ...s.quarantined.keys()])];
      const fwdRes = await app.db.forwardExposure(personId, sinceFwd, s.liveT, excludedFwd);

      const useFwdLabel = backRes.rows.length === 0 || s.mission.id === "ob-3";
      const shown = useFwdLabel ? fwdRes : backRes;
      const entry: CypherLogEntry = {
        label: useFwdLabel ? "RELATE FORWARD EXPOSURE" : "RELATE BACKWARD TRACE",
        cypher: shown.cypher,
        params: shown.params,
        elapsedMs: backRes.elapsed_ms + fwdRes.elapsed_ms,
        cliCommand: useFwdLabel
          ? `relate query --database data/ward.rl -f queries/forward_exposure.cypher`
          : `relate query --database data/ward.rl -f queries/backward_trace.cypher`,
      };

      // For ob-3 forward showcase, prioritize forward ribbons cleanly when anchor is Patient Zero
      const backRows = s.mission.id === "ob-3" && personId === s.outbreak.origin ? [] : backRes.rows;
      commitState(applyTrace(app.state, app.ward, personId, backRows, fwdRes.rows, entry), true);
    }
  } finally {
    if (app) app.busy = false;
  }
}

// ─── Event Wiring & Hotkeys ───────────────────────────────────────────────────

function wireEvents(ctx: AppCtx) {
  const { scene, hud } = ctx;

  scene.onPersonClick = (id: number) => {
    if (!ctx.state) return;
    if (ctx.state.activeTool && !ctx.state.over) {
      void executeTool(id, ctx.state.activeTool);
      hud.setSelectedPerson(id, ctx.state, ctx.ward);
    } else {
      hud.setSelectedPerson(id, ctx.state, ctx.ward);
    }
  };

  scene.onBackgroundClick = () => {
    if (!ctx.state) return;
    hud.setSelectedPerson(null, ctx.state, ctx.ward);
  };

  hud.onTogglePlay = () => {
    if (!ctx.state) return;
    const s = ctx.state;
    // If resuming from CCTV replay during live game, jump back to LIVE
    if (s.paused && !s.replayMode && Math.abs(s.viewT - s.liveT) > 15) {
      commitState({ ...s, viewT: s.liveT, paused: false });
    } else if (s.over && !s.replayMode) {
      // Restart replay from start
      commitState({ ...s, replayMode: true, viewT: s.mission.startT, paused: false }, true);
    } else {
      commitState({ ...s, paused: !s.paused });
    }
  };

  hud.onRewind = () => {
    if (!ctx.state) return;
    commitState(setViewTime({ ...ctx.state, paused: true }, ctx.state.viewT - 1_800));
  };

  hud.onCycleSpeed = () => {
    if (!ctx.state) return;
    const idx = SPEEDS.findIndex(sp => sp.secsPerRealSec === ctx.state!.speed);
    const nextSpd = SPEEDS[(idx + 1) % SPEEDS.length].secsPerRealSec;
    commitState({ ...ctx.state, speed: nextSpd });
  };

  hud.onSkipNext = () => {
    if (!ctx.state || ctx.state.over) return;
    const targetT = nextEventTime(ctx.state, ctx.ward);
    const delta = Math.max(60, targetT - ctx.state.liveT + 1);
    const unpaused = { ...ctx.state, paused: false, viewT: ctx.state.liveT };
    commitState(advanceClock(unpaused, ctx.ward, delta), true);
  };

  hud.onScrub = (t: number) => {
    if (!ctx.state) return;
    commitState(setViewTime({ ...ctx.state, paused: true }, t));
  };

  hud.onJumpLive = () => {
    if (!ctx.state || ctx.state.replayMode) return;
    commitState({ ...ctx.state, viewT: ctx.state.liveT });
  };

  hud.onSelectTool = (tool: ToolId) => {
    if (!ctx.state) return;
    commitState(setActiveTool(ctx.state, tool));
  };

  hud.onQuickAction = (personId: number, tool: Exclude<ToolId, null>) => {
    void executeTool(personId, tool);
  };

  hud.onResetCam = () => scene.resetCamera();
  hud.onOpenMissions = () => openMissionSelect();

  hud.onFinishEarly = () => {
    if (!ctx.state) return;
    if (ctx.state.over) {
      hud.showDebrief(ctx.state, ctx.ward);
      return;
    }
    // Fast-forward cleanly to mission end to evaluate current containment
    let s = { ...ctx.state, paused: false, viewT: ctx.state.liveT };
    let guard = 0;
    while (!s.over && guard++ < 60) {
      const nt = nextEventTime(s, ctx.ward);
      s = advanceClock(s, ctx.ward, Math.max(60, nt - s.liveT + 1));
      if (s.paused && !s.over) s = { ...s, paused: false };
    }
    commitState(s, true);
  };

  hud.onExploreReplay = () => {
    if (!ctx.state) return;
    commitState({
      ...ctx.state,
      replayMode: true,
      viewT: ctx.state.mission.startT,
      paused: false,
      speed: SPEEDS[1].secsPerRealSec,
    }, true);
  };

  hud.onRetry = () => {
    if (!ctx.state) return;
    startMission(ctx.state.outbreak.id);
  };

  hud.onNextMission = () => {
    if (!ctx.state) return;
    const idx = ctx.catalogue.findIndex(m => m.id === ctx.state!.outbreak.id);
    const next = ctx.catalogue[(idx + 1) % ctx.catalogue.length];
    startMission(next.id);
  };

  // Keyboard shortcuts: Space (Play/Pause), 1/2/3 (Action Cards), Escape (cancel tool)
  document.addEventListener("keydown", e => {
    if (!ctx.state) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === "Space") {
      e.preventDefault();
      hud.onTogglePlay?.();
    } else if (e.key === "1") {
      hud.onSelectTool?.("swab");
    } else if (e.key === "2") {
      hud.onSelectTool?.("quarantine");
    } else if (e.key === "3") {
      hud.onSelectTool?.("trace");
    } else if (e.key === "Escape") {
      commitState({ ...ctx.state, activeTool: null });
      hud.setSelectedPerson(null, ctx.state, ctx.ward);
    }
  });
}

boot().catch(err => {
  setStatus(`Boot error: ${err instanceof Error ? err.message : String(err)}`);
  console.error(err);
});
