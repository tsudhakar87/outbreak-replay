/**
 * main.ts — Entry point & real-time loop for Outbreak Replay (Live Shift Commander).
 *
 * Orchestrates:
 *   - Relate WASM DB + 2-hop iterative time-respecting graph tracing
 *   - Live Relate write-back (:Investigation -[:SWABBED|:QUARANTINED|:TRACED]-> :Person)
 *   - Interactive Cypher Explorer with 3D ward highlighting
 *   - 50-Run Evidence Lab shootout modal & Custom Patient Zero Sandbox mode
 *   - Clinical "Test & Isolate" CSV export & procedural Web Audio SFX
 */
import "./design-system.css";
import { DB } from "./db.js";
import { buildWard, parseWardContactsCsv, registerCustomOutbreakInWard, SAMPLE_WARD_CSV } from "./ward.js";
import { WardScene } from "./scene/index.js";
import {
  GameHUD,
  renderEvidenceModal,
  renderHealthModal,
  renderMissionSelect,
  renderSandboxBar,
  type CypherPresetId,
} from "./ui.js";
import { sfx } from "./audio.js";
import { buildTutorialWardJson, TUTORIAL_OUTBREAK_ID } from "./tutorial.js";
import { buildMegaWardJson, MEGA_OUTBREAK_ID } from "./megaWard.js";
import {
  advanceClock,
  applyQuarantine,
  applySwab,
  applyTraceRibbons,
  buildExposureCsv,
  buildInvestigationCypher,
  buildMissionCatalogue,
  decodeReplayHash,
  dismissDayHandoff,
  encodeReplayHash,
  evaluateBenchmark,
  hydrateReplayState,
  initialState,
  knownPositives,
  LATENT_S,
  nextEventTime,
  releaseQuarantine,
  setActiveTool,
  setViewTime,
  simulateCustomOutbreak,
  SPEEDS,
  toggleTraceViewMode,
} from "./game.js";
import { decideNextAgentAction } from "./agent.js";
import { personLabel } from "./fmt.js";
import type {
  AgentStep,
  CypherLogEntry,
  GameState,
  MissionMeta,
  ToolId,
  TraceRibbon,
  Ward,
  WardJson,
} from "./types.js";

const statusEl = document.getElementById("status")!;
const logEl    = document.getElementById("boot-log")!;

function setStatus(msg: string) { statusEl.textContent = msg; }
function logLine(msg: string) {
  const li = document.createElement("li");
  li.textContent = msg;
  logEl.appendChild(li);
}

interface AppCtx {
  realWardJson: WardJson;
  realWard: Ward;
  ward: Ward;
  wardMode: "real" | "tutorial" | "mega" | "csv";
  db: DB;
  sceneMount: HTMLElement;
  scene: WardScene;
  hud: GameHUD;
  catalogue: MissionMeta[];
  state: GameState | null;
  sandbox: { active: boolean; dayIdx: number; beta: number; csvLabel: string | null; csvError: string | null };
  agent: { active: boolean; timerId: number | null; steps: AgentStep[]; busy: boolean };
  bootTiming: { timeTo3dMs: number; wardFetchMs: number; wardFromCache: boolean };
  lastTickMs: number;
  busy: boolean;
}

const SANDBOX_DAY_T = [43_200, 129_600, 216_000];
const SANDBOX_PREVIEW_T = [54_000, 148_000, 232_000];

let app: AppCtx | null = null;

function stopAgent(clearLog = false) {
  if (!app) return;
  if (app.agent.timerId !== null) {
    window.clearInterval(app.agent.timerId);
    app.agent.timerId = null;
  }
  app.agent.active = false;
  app.agent.busy = false;
  if (clearLog) app.agent.steps = [];
  app.hud.setAgentState(false, app.agent.steps);
}

async function stepAgentOnce() {
  if (document.hidden || !app || !app.agent.active || !app.state || app.busy || app.agent.busy) return;
  if (app.state.over) {
    stopAgent(false);
    return;
  }
  app.agent.busy = true;
  const invId = app.state.investigationId;
  try {
    const act = await decideNextAgentAction(app.state, app.ward, app.db);
    if (!app || !app.agent.active || !app.state || app.state.investigationId !== invId) return;
    if (act.step) {
      app.agent.steps = [...app.agent.steps, act.step].slice(-20);
      app.hud.setAgentState(true, app.agent.steps);
    }
    if (act.kind === "dismiss-handoff") {
      commitState(dismissDayHandoff(app.state));
    } else if (act.kind === "swab") {
      await executeTool(act.personId, "swab");
    } else if (act.kind === "quarantine") {
      await executeTool(act.personId, "quarantine");
    } else if (act.kind === "trace") {
      await executeTool(act.personId, "trace");
    } else if (act.kind === "skip-next") {
      app.hud.onSkipNext?.();
    } else if (act.kind === "finish") {
      stopAgent(false);
      app.hud.onFinishEarly?.();
    } else {
      stopAgent(false);
    }
  } catch (err) {
    console.warn("[Relate Auto-Agent]", err);
    stopAgent(false);
  } finally {
    if (app) app.agent.busy = false;
  }
}

function toggleAgent() {
  if (!app || !app.state) return;
  if (app.agent.active) {
    sfx.playCard();
    stopAgent(false);
    app.hud.pushFxToast("You're in command — Auto-Agent paused", "contained");
    return;
  }
  if (app.state.over) return;
  sfx.playCard();
  app.agent.active = true;
  app.hud.setAgentState(true, app.agent.steps);
  app.hud.pushFxToast("Relate Auto-Investigator live — click Take Over anytime", "averted");
  void stepAgentOnce();
  app.agent.timerId = window.setInterval(() => {
    void stepAgentOnce();
  }, 1_300);
}

function bindSceneCallbacks(ctx: AppCtx) {
  ctx.scene.onPersonClick = (id: number) => {
    if (ctx.sandbox.active) {
      void launchCustomSandbox(id);
      return;
    }
    if (!ctx.state) return;
    if (ctx.state.activeTool && !ctx.state.over) {
      ctx.hud.setSelectedPerson(null, ctx.state, ctx.ward);
      void executeTool(id, ctx.state.activeTool);
    } else {
      sfx.playCard();
      ctx.hud.setSelectedPerson(id, ctx.state, ctx.ward);
      // Hydrate Person Inspector contacts directly from live Relate WASM observe.cypher!
      const invId = ctx.state.investigationId;
      void ctx.db.observe(id).then(res => {
        if (app && app.state && app.state.investigationId === invId) {
          app.hud.setInspectorContacts(id, res.rows, app.state, app.ward);
        }
      }).catch(() => {});
    }
  };
  ctx.scene.onBackgroundClick = () => {
    if (!ctx.state) return;
    ctx.hud.setSelectedPerson(null, ctx.state, ctx.ward);
  };
  ctx.scene.onContextLost = (lost: boolean) => {
    ctx.hud.pushFxToast(
      lost ? "WebGL GPU context lost — waiting for browser recovery…" : "WebGL GPU context restored!",
      lost ? "positive" : "averted",
    );
  };
}

const WARD_CACHE_NAME = "outbreak-replay-ward-v3";
const REAL_OPFS_NAME = "outbreak_replay_lyon_v2";

async function fetchWardJsonCached(): Promise<{ json: WardJson; fromCache: boolean; fetchMs: number }> {
  const t0 = performance.now();
  const url = new URL("./ward.json", window.location.href).href;

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(WARD_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        const json = (await cached.json()) as WardJson;
        // Background refresh (stale-while-revalidate) so updates propagate silently
        void fetch(url, { cache: "no-cache" }).then(fresh => {
          if (fresh.ok) void cache.put(url, fresh.clone());
        }).catch(() => {});
        return { json, fromCache: true, fetchMs: performance.now() - t0 };
      }
      const res = await fetch(url);
      if (!res.ok) throw new Error(`fetch ./ward.json failed: ${res.status}`);
      void cache.put(url, res.clone()).catch(() => {});
      const json = (await res.json()) as WardJson;
      return { json, fromCache: false, fetchMs: performance.now() - t0 };
    } catch {
      // Cache API unavailable (e.g. opaque origin or restricted storage) — direct fetch
    }
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch ./ward.json failed: ${res.status}`);
  const json = (await res.json()) as WardJson;
  return { json, fromCache: false, fetchMs: performance.now() - t0 };
}

async function switchWardMode(mode: "real" | "tutorial" | "mega") {
  if (!app || app.wardMode === mode) return;
  const json = mode === "tutorial"
    ? buildTutorialWardJson()
    : mode === "mega"
      ? buildMegaWardJson()
      : app.realWardJson;
  const ward = mode === "real" ? app.realWard : buildWard(json);
  await app.db.loadWard(json, mode === "real" ? REAL_OPFS_NAME : undefined);
  app.scene.dispose();
  app.ward = ward;
  app.wardMode = mode;
  app.scene = new WardScene(app.sceneMount, ward);
  bindSceneCallbacks(app);
}

async function launchSharedReplay(hash: string): Promise<boolean> {
  if (!app) return false;
  stopAgent(true);
  const parsed = decodeReplayHash(hash);
  if (!parsed) return false;
  const targetMode: "real" | "tutorial" | "mega" =
    parsed.m === TUTORIAL_OUTBREAK_ID
      ? "tutorial"
      : parsed.m === MEGA_OUTBREAK_ID
        ? "mega"
        : "real";
  if (app.wardMode !== targetMode) {
    await switchWardMode(targetMode);
  }
  const hydrated = hydrateReplayState(parsed, app.ward);
  if (!hydrated) return false;
  app.state = hydrated;
  app.hud.resetDebriefFlag();
  app.hud.setCypherError(null);
  app.hud.setVisible(true);
  app.hud.setSelectedPerson(null, hydrated, app.ward);
  app.scene.sync(hydrated, true);
  app.hud.render(hydrated, app.ward);
  app.lastTickMs = performance.now();
  return true;
}

async function boot() {
  const tBoot = performance.now();
  setStatus("Loading Lyon hospital ward & Relate WASM…");

  // 1. Kick off Relate WASM worker compilation and cached ward.json fetch IN PARALLEL.
  const db = new DB();
  const { json, fromCache, fetchMs } = await fetchWardJsonCached();
  logLine(
    `✓ Loaded ${json.people.length} staff & patients, ${json.contacts.length} contacts ` +
    `(${fetchMs.toFixed(0)} ms${fromCache ? " · cache hit" : ""})`
  );

  // 2. Build JS ward layout immediately (~15 ms) and start Relate OPFS hydration in the
  //    background worker while the 3D ward renders and plays the opening nurse-cough intro!
  const ward = buildWard(json);
  const catalogue = buildMissionCatalogue(ward);

  let timeTo3dMs = 0;
  const hydratePromise = db.loadWard(json, REAL_OPFS_NAME).then(loaded => {
    const row = loaded.rows[0];
    const metrics = {
      timeTo3dMs,
      wardFetchMs: Math.round(fetchMs),
      wardFromCache: fromCache,
      relateHydrateMs: Math.round(loaded.elapsed_ms),
      relateOpfsHit: Boolean(row?.cached),
      relateOpfsBacked: Boolean(row?.cached || row?.opfs),
    };
    (window as unknown as { __outbreakBootMetrics?: typeof metrics }).__outbreakBootMetrics = metrics;
    return loaded;
  });
  // Avoid unhandled rejections if worker throws before a query awaits it
  hydratePromise.catch(() => {});

  document.getElementById("boot")!.style.display = "none";
  document.getElementById("app")!.style.display  = "block";

  const sceneMount = document.getElementById("scene-mount")!;
  const hudEl      = document.getElementById("hud")!;
  const debriefEl  = document.getElementById("debrief-modal")!;
  const dayModalEl = document.getElementById("day-modal")!;

  const scene = new WardScene(sceneMount, ward);
  const hud   = new GameHUD(hudEl, debriefEl, dayModalEl);
  timeTo3dMs = Math.round(performance.now() - tBoot);

  app = {
    realWardJson: json,
    realWard: ward,
    ward,
    wardMode: "real",
    db,
    sceneMount,
    scene,
    hud,
    catalogue,
    state: null,
    sandbox: { active: false, dayIdx: 1, beta: 0.32, csvLabel: null, csvError: null },
    agent: { active: false, timerId: null, steps: [], busy: false },
    bootTiming: { timeTo3dMs, wardFetchMs: Math.round(fetchMs), wardFromCache: fromCache },
    lastTickMs: performance.now(),
    busy: false,
  };

  db.onRecovered = () => {
    app?.hud.pushFxToast("Relate WASM worker recovered cleanly in memory", "contained");
  };

  wireEvents(app);
  const openedShared = window.location.hash.includes("replay=")
    ? await launchSharedReplay(window.location.hash)
    : false;
  if (!openedShared) {
    void openMissionSelect(true);
  }
  startGameLoop();
}

let playedOpeningIntro = false;

async function openMissionSelect(playIntro = false) {
  if (!app) return;
  stopAgent(true);
  app.state = null;
  app.sandbox.active = false;
  document.getElementById("sandbox-bar")!.classList.remove("open");
  app.hud.setVisible(false);
  if (app.wardMode !== "real") {
    await switchWardMode("real");
  }
  app.scene.setSandboxPicking(false);
  app.scene.sync(null);
  const msEl = document.getElementById("mission-select")!;
  const skipBtn = document.getElementById("intro-skip-btn")!;

  const showModal = (fadeIn: boolean) => {
    skipBtn.classList.remove("open");
    renderMissionSelect(msEl, app!.catalogue, app!.ward, {
      onStartTutorial: () => { sfx.playCard(); void startTutorial(); },
      onStartMega: () => { sfx.playCard(); void startMega(); },
      onPick: id => { sfx.playCard(); void startMission(id); },
      onOpenEvidence: () => { sfx.playCard(); void openEvidenceLab(); },
      onOpenSandbox: () => { sfx.playCard(); openSandboxMode(); },
    }, fadeIn);
  };

  if (playIntro && !playedOpeningIntro) {
    playedOpeningIntro = true;
    msEl.style.display = "none";
    msEl.classList.remove("is-visible");
    skipBtn.classList.add("open");

    const finishIntro = () => {
      window.removeEventListener("keydown", onIntroKey);
      skipBtn.onclick = null;
      app?.scene.skipIntro(true);
    };
    const onIntroKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" || ev.key === " " || ev.key === "Enter") {
        ev.preventDefault();
        finishIntro();
      }
    };
    skipBtn.onclick = finishIntro;
    window.addEventListener("keydown", onIntroKey);

    app.scene.playOpeningIntro(() => {
      window.removeEventListener("keydown", onIntroKey);
      skipBtn.onclick = null;
      showModal(true);
    });
  } else {
    app.scene.skipIntro(false);
    showModal(false);
  }
}

async function startTutorial() {
  if (!app || app.busy) return;
  app.busy = true;
  try {
    await switchWardMode("tutorial");
    await startMission(TUTORIAL_OUTBREAK_ID);
  } finally {
    if (app) app.busy = false;
  }
}

async function startMega() {
  if (!app || app.busy) return;
  app.busy = true;
  try {
    await switchWardMode("mega");
    await startMission(MEGA_OUTBREAK_ID);
  } finally {
    if (app) app.busy = false;
  }
}

function openSandboxMode() {
  if (!app) return;
  app.state = null;
  app.sandbox.active = true;
  app.sandbox.csvLabel = app.wardMode === "csv" ? app.sandbox.csvLabel : null;
  app.sandbox.csvError = null;
  app.hud.setVisible(false);
  app.scene.setSandboxPicking(true, SANDBOX_PREVIEW_T[app.sandbox.dayIdx]);
  const bar = document.getElementById("sandbox-bar")!;
  const refreshBar = () => {
    if (!app) return;
    renderSandboxBar(bar, app.sandbox, {
      onChangeDay: dayIdx => {
        if (!app) return;
        sfx.playCard();
        app.sandbox.dayIdx = dayIdx;
        app.scene.setSandboxPicking(true, SANDBOX_PREVIEW_T[dayIdx]);
        refreshBar();
      },
      onChangeBeta: beta => {
        if (!app) return;
        sfx.playCard();
        app.sandbox.beta = beta;
        refreshBar();
      },
      onUploadCsv: async (text, filename) => {
        if (!app || app.busy) return;
        app.busy = true;
        try {
          const parsed = parseWardContactsCsv(text);
          const csvWard = buildWard(parsed.wardJson);
          await app.db.loadWard(parsed.wardJson);
          app.scene.dispose();
          app.ward = csvWard;
          app.wardMode = "csv";
          app.scene = new WardScene(app.sceneMount, csvWard);
          bindSceneCallbacks(app);
          const minT = csvWard.contacts[0]?.start ?? 28_800;
          app.scene.setSandboxPicking(true, minT + 1_800);
          app.sandbox.csvLabel = `Loaded ${filename} (${parsed.peopleCount} people · ${parsed.contactCount} contacts locally in Relate WASM)`;
          app.sandbox.csvError = null;
          sfx.playCard();
        } catch (err) {
          app.sandbox.csvError = err instanceof Error ? err.message : "Could not parse CSV.";
        } finally {
          app.busy = false;
          refreshBar();
        }
      },
      onDownloadSampleCsv: () => {
        sfx.playCard();
        const blob = new Blob([SAMPLE_WARD_CSV], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "sample-ward-contacts.csv";
        a.click();
        URL.revokeObjectURL(url);
      },
      onCancel: () => openMissionSelect(),
    });
  };
  refreshBar();
}

async function launchCustomSandbox(personId: number) {
  if (!app || app.busy) return;
  app.busy = true;
  try {
    app.sandbox.active = false;
    document.getElementById("sandbox-bar")!.classList.remove("open");
    app.scene.setSandboxPicking(false);

    let t0 = SANDBOX_DAY_T[app.sandbox.dayIdx];
    let beta = app.sandbox.beta;
    if (app.wardMode === "csv") {
      // Anchor t0 before Patient Zero's earliest contact in the uploaded CSV so chains propagate immediately
      const personContacts = app.ward.adj.get(personId) ?? [];
      const firstT = personContacts[0]?.start ?? app.ward.contacts[0]?.start ?? 28_800;
      t0 = Math.max(0, firstT - LATENT_S);
      beta = Math.max(beta, 0.55);
    }
    const seed = (personId * 31 + app.sandbox.dayIdx * 7) % 997;
    const { outbreak, edges } = simulateCustomOutbreak(app.ward, personId, t0, beta, seed);

    registerCustomOutbreakInWard(app.ward, outbreak, edges);
    await app.db.registerCustomOutbreak(outbreak, edges);

    sfx.playAlert();
    await startMission(outbreak.id);
  } finally {
    if (app) app.busy = false;
  }
}

async function openEvidenceLab() {
  if (!app) return;
  const res = await app.db.policyShootout();
  const modal = document.getElementById("evidence-modal")!;
  renderEvidenceModal(modal, res.rows, res.cypher, res.elapsed_ms);
}

async function startMission(outbreakId: string) {
  if (!app) return;
  stopAgent(true);
  const ob = app.ward.outbreaks.find(o => o.id === outbreakId)!;
  const s = initialState(ob, app.ward);
  app.state = s;
  app.hud.resetDebriefFlag();
  app.hud.setCypherError(null);
  app.hud.setVisible(true);
  app.hud.setSelectedPerson(null, s, app.ward);
  app.scene.sync(s, true);
  app.hud.render(s, app.ward);
  app.lastTickMs = performance.now();

  // Write live (:Investigation) node into Relate WASM!
  try {
    await app.db.startInvestigation(s.investigationId, ob.id, s.liveT);
  } catch { /* non-fatal */ }
}

function commitState(next: GameState, snapScene = false) {
  if (!app) return;
  const prev = app.state;
  app.state = next;
  app.scene.sync(next, snapScene);
  app.hud.render(next, app.ward);

  // Subtle reactive SFX + auto-fading feedback pills on state transitions
  if (prev && prev.investigationId === next.investigationId) {
    if (next.detected.size > prev.detected.size) {
      sfx.playAlert();
      const added = next.detected.size - prev.detected.size;
      app.hud.pushFxToast(`+${added} Positive Case Detected`, "positive");
    } else if (next.feverAlerts.size > prev.feverAlerts.size) {
      sfx.playAlert();
      app.hud.pushFxToast("Suspected Fever · Swab to Check!", "contained");
    } else if (next.avertedRewardsClaimed > prev.avertedRewardsClaimed) {
      sfx.playAverted();
      app.hud.pushFxToast(`+1 Quarantine Bed · ${next.avertedRewardsClaimed * 3} Averted!`, "averted");
    } else if (next.poppedAverted.size > prev.poppedAverted.size) {
      sfx.playAverted();
      const added = next.poppedAverted.size - prev.poppedAverted.size;
      app.hud.pushFxToast(`+${added} Transmission${added > 1 ? "s" : ""} Averted`, "averted");
    }
    if (next.quarantined.size > prev.quarantined.size) {
      app.hud.pushFxToast("Isolated in Quarantine", "contained");
    } else if (next.quarantined.size < prev.quarantined.size) {
      app.hud.pushFxToast("Released · Quarantine Bed Freed", "contained");
    }
    if (next.over && !prev.over) {
      stopAgent(false);
      const bench = evaluateBenchmark(next, app.ward);
      sfx.playVictory(!next.collapsedReason && bench.rank === "Gold");
    }
  }
}

// ─── Real-time simulation tick (pauses cleanly when tab is hidden) ────────────

let gameLoopRaf = 0;

function startGameLoop() {
  if (gameLoopRaf !== 0 || document.hidden) return;
  if (app) app.lastTickMs = performance.now();
  gameLoopRaf = requestAnimationFrame(gameLoop);
}

function stopGameLoop() {
  if (gameLoopRaf !== 0) {
    cancelAnimationFrame(gameLoopRaf);
    gameLoopRaf = 0;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopGameLoop();
  } else {
    startGameLoop();
  }
});

function gameLoop(now: number) {
  if (document.hidden) {
    gameLoopRaf = 0;
    return;
  }
  gameLoopRaf = requestAnimationFrame(gameLoop);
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

// ─── Action Handlers (Multi-Hop Relate WASM + Live Write-Back!) ───────────────

async function executeTool(personId: number, tool: Exclude<ToolId, null>) {
  if (!app || !app.state || app.busy || app.state.over) return;

  if (tool === "quarantine") {
    const prev = app.state;
    const next = applyQuarantine(prev, app.ward, personId);
    if (next !== prev) {
      sfx.playQuarantine();
      commitState(next);
      const isCleanSwab = prev.swabbed.get(personId)?.status === "clean";
      if (next.paused && !next.over && next.outbreak.id !== TUTORIAL_OUTBREAK_ID && !isCleanSwab) {
        const invId = next.investigationId;
        const qAt = next.liveT;
        window.setTimeout(() => {
          if (!app || !app.state) return;
          if (app.state.investigationId !== invId || app.state.liveT !== qAt) return;
          if (app.state.paused && !app.state.over && !app.state.dayHandoff) {
            commitState({ ...app.state, viewT: app.state.liveT, paused: false });
          }
        }, 900);
      }
      // Live write-back to Relate WASM
      try {
        const res = await app.db.recordQuarantine(next.investigationId, personId, next.liveT);
        if (app.state && app.state.investigationId === next.investigationId) {
          commitState({
            ...app.state,
            lastCypher: {
              label: "WRITE-BACK · QUARANTINE",
              cypher: res.cypher,
              params: res.params,
              elapsedMs: res.elapsed_ms,
              cliCommand: `relate query --database data/ward.rl -e "${res.cypher.replace(/\n/g, " ")}"`,
              rows: res.rows as Record<string, unknown>[],
            },
          });
        }
      } catch { /* ignore */ }
    }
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
        rows: res.rows as Record<string, unknown>[],
      };
      const next = applySwab(app.state, app.ward, personId, infectedAt, entry);
      const swabStatus = next.swabbed.get(personId)?.status ?? "clean";
      const p = app.ward.byId.get(personId);
      const lbl = p ? personLabel(p) : `#${personId}`;
      sfx.playSwab(swabStatus !== "clean");
      commitState(next);
      if (swabStatus === "clean") app.hud.pushFxToast(`${lbl} Swab: Clean`, "averted");
      else if (swabStatus === "incubating") app.hud.pushFxToast(`${lbl} Swab: Incubating`, "contained");
      else app.hud.pushFxToast(`${lbl} Swab: Contagious!`, "positive");
      // Write back (:Investigation)-[:SWABBED]->(:Person)
      void app.db.recordSwab(next.investigationId, personId, next.liveT, swabStatus).catch(() => {});
    } else if (tool === "trace") {
      if (s.budget.traces <= 0) return;

      const posMap = knownPositives(s);
      const cases = [...posMap.entries()].map(([id, t]) => ({ id, t }));
      if (!posMap.has(personId)) {
        cases.push({ id: personId, t: s.liveT });
      }
      const cleanIds = [...s.swabbed.values()].filter(r => r.status === "clean").map(r => r.personId);
      // Shift-aligned lookback: 12h on fast outbreaks, up to 48h on multi-day outbreaks
      const HOP1_BACK_WINDOW_S = Math.min(172_800, Math.max(43_200, s.mission.detectDelay * 3));
      // 5-min minimum lag: filters post-detection noise without ever clipping 15-min first alerts
      const minLag = 300;

      const ribbons: TraceRibbon[] = [];
      let totalMs = 0;
      let primaryCypher = "";
      let primaryParams: unknown = {};
      let primaryRows: Record<string, unknown>[] = [];
      let primaryLabel = "RELATE 2-HOP TEMPORAL CHAIN";
      let primaryCli = "relate query --database data/ward.rl -f queries/two_hop_temporal_chain.cypher";

      // ── Run Hop-1, single-query 2-Hop Temporal Chain, and Flat 1-Hop Badge List in Relate WASM ──
      const hop1Frontier = cases.map(c => ({ id: c.id, t: Math.max(0, c.t - minLag), case_id: c.id }));
      const earliestCaseT = Math.min(...cases.map(c => c.t));
      const windowStart1 = Math.max(0, earliestCaseT - HOP1_BACK_WINDOW_S);
      const excluded1 = [...new Set([...cases.map(c => c.id), ...cleanIds])];

      const [b1, twoHop, flat] = await Promise.all([
        app.db.backwardTraceStep(hop1Frontier, windowStart1, excluded1),
        app.db.twoHopTemporalChain(cases, minLag, windowStart1, excluded1),
        app.db.flatBadgeList(personId, s.liveT, Math.max(0, s.liveT - 86_400), excluded1),
      ]);
      totalMs += b1.elapsed_ms + twoHop.elapsed_ms;

      const hop1Top = b1.rows.slice(0, 3);
      hop1Top.forEach((r, idx) => {
        ribbons.push({
          kind: "backward",
          hop: 1,
          fromId: r.person_id,
          toId: r.via_id ?? personId,
          contactT: r.latest_contact,
          durationS: r.total_contact_s,
          casesReached: r.cases_reached,
          isTopSource: idx === 0,
        });
      });

      // Single-query Hop-2 chains directly from Relate two_hop_temporal_chain.cypher (c1.start <= mid_t - 36000)
      const hop1Ids = new Set(hop1Top.map(r => r.person_id));
      const hop2Top = twoHop.rows.filter(r => !hop1Ids.has(r.person_id)).slice(0, 2);
      for (const r of hop2Top) {
        ribbons.push({
          kind: "backward",
          hop: 2,
          fromId: r.person_id,
          toId: r.via_id,
          contactT: r.hop2_t,
          durationS: r.total_contact_s,
          casesReached: r.cases_reached,
        });
      }

      if (twoHop.rows.length > 0) {
        primaryLabel = "RELATE 2-HOP TEMPORAL CHAIN (1 query)";
        primaryCypher = twoHop.cypher;
        primaryParams = twoHop.params;
        primaryRows = twoHop.rows as unknown as Record<string, unknown>[];
        primaryCli = "relate query --database data/ward.rl -f queries/two_hop_temporal_chain.cypher";
      } else if (hop1Top.length > 0) {
        primaryLabel = "RELATE 1-HOP BACKWARD TRACE";
        primaryCypher = b1.cypher;
        primaryParams = b1.params;
        primaryRows = b1.rows as unknown as Record<string, unknown>[];
        primaryCli = "relate query --database data/ward.rl -f queries/backward_trace_step.cypher";
      }

      // Build naive Flat 1-Hop Badge List comparison ribbons (sorted by recency, ignoring latency)
      const flatRibbons: TraceRibbon[] = flat.rows.slice(0, 4).map((r, idx) => ({
        kind: "backward",
        hop: 1,
        fromId: r.person_id,
        toId: personId,
        contactT: r.latest_contact,
        durationS: r.total_contact_s,
        casesReached: 1,
        isTopSource: idx === 0,
      }));

      // ── Hop 1 & Hop 2 Latency-Respecting Forward Exposure ──
      const sinceFwd = Math.max(0, s.liveT - LATENT_S);
      const excludedFwd1 = [...new Set([personId, ...s.quarantined.keys()])];
      const f1 = await app.db.forwardExposureStep([{ id: personId, t: sinceFwd }], s.liveT, excludedFwd1);
      totalMs += f1.elapsed_ms;

      const backNodes = new Set(ribbons.map(r => r.fromId));
      const f1Top = f1.rows.filter(r => !backNodes.has(r.person_id)).slice(0, 3);
      for (const r of f1Top) {
        ribbons.push({
          kind: "forward",
          hop: 1,
          fromId: r.via_id ?? personId,
          toId: r.person_id,
          contactT: r.first_exposure,
          durationS: r.total_contact_s,
          casesReached: 1,
        });
      }

      // Hop 2 Forward strictly requires exp1 to finish the 10 h latent period (first_exposure + LATENT_S <= liveT)
      const f2Frontier = f1Top
        .slice(0, 2)
        .map(r => ({ id: r.person_id, t: r.first_exposure + LATENT_S }))
        .filter(f => f.t <= s.liveT);
      if (f2Frontier.length > 0 && ribbons.filter(r => r.hop === 2).length === 0) {
        const excludedFwd2 = [...new Set([...excludedFwd1, ...f1Top.map(r => r.person_id)])];
        const f2 = await app.db.forwardExposureStep(f2Frontier, s.liveT, excludedFwd2);
        totalMs += f2.elapsed_ms;
        for (const r of f2.rows.slice(0, 2)) {
          ribbons.push({
            kind: "forward",
            hop: 2,
            fromId: r.via_id ?? f2Frontier[0].id,
            toId: r.person_id,
            contactT: r.first_exposure,
            durationS: r.total_contact_s,
            casesReached: 1,
          });
        }
      }

      if (!primaryCypher) {
        primaryLabel = "RELATE 2-HOP FORWARD EXPOSURE";
        primaryCypher = f1.cypher;
        primaryParams = f1.params;
        primaryRows = f1.rows as unknown as Record<string, unknown>[];
        primaryCli = "relate query --database data/ward.rl -f queries/forward_exposure_step.cypher";
      }

      const entry: CypherLogEntry = {
        label: primaryLabel,
        cypher: primaryCypher,
        params: primaryParams,
        elapsedMs: totalMs,
        cliCommand: primaryCli,
        rows: primaryRows,
      };

      sfx.playTrace();
      const next = applyTraceRibbons(app.state, app.ward, personId, ribbons, entry, flatRibbons);
      commitState(next, true);

      // Write back traced candidates into Relate WASM
      if (ribbons.length > 0) {
        const traceWriteRows = ribbons.map(r => ({
          personId: r.kind === "backward" ? r.fromId : r.toId,
          hop: r.hop,
          kind: r.kind,
          t: r.contactT,
          dur: r.durationS,
        }));
        void app.db.recordTrace(next.investigationId, traceWriteRows).catch(() => {});
      }
    }
  } finally {
    if (app) app.busy = false;
  }
}

// ─── Interactive Cypher Explorer Execution ────────────────────────────────────

function extractPersonIdsFromRows(rows: Record<string, unknown>[], ward: Ward): Set<number> {
  const hits = new Set<number>();
  const idKeys = ["person_id", "id", "src_id", "from_id", "to_id", "via_id", "origin"];
  for (const row of rows) {
    for (const k of idKeys) {
      const v = row[k];
      if (typeof v === "number" && ward.byId.has(v)) hits.add(v);
    }
  }
  return hits;
}

async function runInteractiveCypher(query: string) {
  if (!app || !app.state) return;
  const trimmed = query.trim();
  if (!trimmed) return;
  const invAtStart = app.state.investigationId;
  app.hud.setCypherError(null);
  try {
    const res = await app.db.runRawCypher(trimmed);
    // Ignore stale completion if user exited to Mission Select or switched cases
    if (!app || !app.state || app.state.investigationId !== invAtStart) return;
    const rows = res.rows as Record<string, unknown>[];
    const hits = extractPersonIdsFromRows(rows, app.ward);
    sfx.playCard();
    commitState({
      ...app.state,
      queryHighlights: hits,
      lastCypher: {
        label: `LIVE CYPHER (${rows.length} row${rows.length === 1 ? "" : "s"})`,
        cypher: res.cypher,
        params: {},
        elapsedMs: res.elapsed_ms,
        cliCommand: `relate query --database data/ward.rl -e "${res.cypher.replace(/\n/g, " ")}"`,
        rows,
      },
    }, true);
  } catch (err) {
    if (!app || !app.state) return;
    app.hud.setCypherError(err instanceof Error ? err.message : String(err));
  }
}

function getPresetQuery(preset: CypherPresetId, state: GameState): string {
  if (preset === "hubs") {
    return `MATCH (p:Person)-[c:CONTACT]-(other:Person)
RETURN p.id AS person_id, p.role AS role,
       count(c) AS contacts, sum(c.duration_s) AS total_s
ORDER BY total_s DESC
LIMIT 6`;
  }
  if (preset === "twohop") {
    const anchor = [...state.detected.keys()][0] ?? state.mission.firstAlertPerson;
    const minLag = Math.min(state.mission.detectDelay, 1_800);
    const tHi = Math.max(0, Math.round(state.liveT) - minLag);
    const tLo = Math.max(0, tHi - 172_800);
    return `MATCH (caseNode:Person {id: ${anchor}})-[c2:CONTACT]-(mid:Person)
WHERE c2.start <= ${tHi} AND c2.end >= ${tLo}
WITH mid, max(c2.start) AS mid_t, sum(c2.duration_s) AS hop1_s
ORDER BY hop1_s DESC LIMIT 6
MATCH (src:Person)-[c1:CONTACT]-(mid)
WHERE c1.start <= mid_t - 36000 AND c1.end >= ${Math.max(0, tLo - 36000)}
  AND src.id <> ${anchor}
RETURN src.id AS person_id, src.role AS role,
       mid.id AS via_id, sum(c1.duration_s) AS total_s,
       max(c1.start) AS hop2_t
ORDER BY total_s DESC
LIMIT 6`;
  }
  if (preset === "writeback") {
    return `MATCH (inv:Investigation)-[r]->(p:Person)
RETURN inv.id AS session, type(r) AS action,
       p.id AS person_id, p.role AS role, r.at AS at
ORDER BY r.at DESC
LIMIT 12`;
  }
  return `MATCH (r:PolicyRun)
RETURN r.policy AS policy, count(r) AS runs,
       avg(r.infected) AS avg_cases,
       avg(r.averted) AS avg_averted,
       avg(r.quarantined) AS avg_iso,
       avg(r.swabs) AS avg_swabs,
       avg(r.origin_found) AS origin_rate
ORDER BY avg_cases DESC`;
}

// ─── Export Helpers (Clinical CSV & Portable Relate .cypher Write-Back) ───────

function downloadTextFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadCsv(state: GameState, ward: Ward) {
  downloadTextFile(
    buildExposureCsv(state, ward),
    `outbreak-replay-${state.outbreak.id}-exposure-list.csv`,
    "text/csv;charset=utf-8;",
  );
}

function downloadCypher(state: GameState) {
  downloadTextFile(
    buildInvestigationCypher(state),
    `${state.investigationId}.cypher`,
    "text/plain;charset=utf-8;",
  );
}

// ─── Event Wiring & Hotkeys ───────────────────────────────────────────────────

function wireEvents(ctx: AppCtx) {
  const { hud } = ctx;
  bindSceneCallbacks(ctx);

  hud.onTogglePlay = () => {
    if (!ctx.state) return;
    sfx.playCard();
    const s = ctx.state;
    if (s.dayHandoff) {
      commitState(dismissDayHandoff(s));
    } else if (s.paused && !s.replayMode && Math.abs(s.viewT - s.liveT) > 15) {
      commitState({ ...s, viewT: s.liveT, paused: false });
    } else if (s.over && !s.replayMode) {
      commitState({ ...s, replayMode: true, viewT: s.mission.startT, paused: false }, true);
    } else {
      commitState({ ...s, paused: !s.paused });
    }
  };

  hud.onRewind = () => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState(setViewTime({ ...ctx.state, paused: true }, ctx.state.viewT - 1_800));
  };

  hud.onSetSpeed = (secsPerRealSec: number) => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState({ ...ctx.state, speed: secsPerRealSec });
  };

  hud.onSkipNext = () => {
    if (!ctx.state || ctx.state.over) return;
    const base = ctx.state.dayHandoff ? dismissDayHandoff(ctx.state) : ctx.state;
    const targetT = nextEventTime(base, ctx.ward);
    const delta = Math.max(60, targetT - base.liveT + 1);
    const unpaused = { ...base, paused: false, viewT: base.liveT };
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
    sfx.playCard();
    hud.setSelectedPerson(null, ctx.state, ctx.ward);
    commitState(setActiveTool(ctx.state, tool));
  };

  hud.onCancelTool = () => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState({ ...ctx.state, activeTool: null });
  };

  hud.onClearTrace = () => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState({ ...ctx.state, traceOverlay: null }, true);
  };

  hud.onToggleTraceView = (mode: "graph" | "flat") => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState(toggleTraceViewMode(ctx.state, mode), true);
  };

  hud.onToggleAgent = () => {
    toggleAgent();
  };

  hud.onQuickAction = (personId: number, tool: Exclude<ToolId, null>) => {
    void executeTool(personId, tool);
  };

  hud.onReleaseQuarantine = (personId: number) => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState(releaseQuarantine(ctx.state, ctx.ward, personId));
  };

  hud.onDismissDayHandoff = () => {
    if (!ctx.state) return;
    sfx.playCard();
    commitState(dismissDayHandoff(ctx.state));
  };

  hud.onResetCam = () => ctx.scene.resetCamera();
  hud.onToggleMute = () => sfx.toggleMute();
  hud.onOpenMissions = () => void openMissionSelect();
  hud.onOpenEvidence = () => void openEvidenceLab();

  hud.onOpenHealth = () => {
    const tel = ctx.db.getTelemetry();
    const modal = document.getElementById("health-modal")!;
    renderHealthModal(
      modal,
      {
        ...ctx.bootTiming,
        fps: ctx.scene.getFps(),
        ...tel,
        wardMode: ctx.wardMode,
        peopleCount: ctx.ward.people.length,
        contactCount: ctx.ward.contacts.length,
      },
      {
        onResetCache: async () => {
          await ctx.db.resetLocalCaches();
          window.location.hash = "";
          window.location.reload();
        },
      },
    );
  };

  hud.onShareReplay = async () => {
    if (!ctx.state) return false;
    sfx.playCard();
    const hash = encodeReplayHash(ctx.state);
    try { history.replaceState(null, "", hash); } catch { /* ignore */ }
    const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
    try { await navigator.clipboard.writeText(shareUrl); } catch { /* ignore */ }
    ctx.hud.pushFxToast("Shareable replay link copied to clipboard", "averted");
    return true;
  };

  hud.onExportCsv = () => {
    if (!ctx.state) return;
    sfx.playCard();
    downloadCsv(ctx.state, ctx.ward);
  };

  hud.onExportCypher = () => {
    if (!ctx.state) return;
    sfx.playCard();
    downloadCypher(ctx.state);
  };

  hud.onRunCypher = (query: string) => void runInteractiveCypher(query);
  hud.onCypherPreset = (preset: CypherPresetId) => {
    if (!ctx.state) return;
    const q = getPresetQuery(preset, ctx.state);
    hud.setCypherEditorText(q);
    void runInteractiveCypher(q);
  };
  hud.onClearQuery3D = () => {
    if (!ctx.state) return;
    commitState({ ...ctx.state, queryHighlights: new Set() }, true);
  };

  hud.onFinishEarly = () => {
    if (!ctx.state) return;
    if (ctx.state.over) {
      hud.showDebrief(ctx.state, ctx.ward);
      return;
    }
    let s: GameState = { ...ctx.state, dayHandoff: null, paused: false, viewT: ctx.state.liveT };
    let guard = 0;
    while (!s.over && guard++ < 60) {
      const nt = nextEventTime(s, ctx.ward);
      s = advanceClock(s, ctx.ward, Math.max(60, nt - s.liveT + 1));
      if (s.paused && !s.over) s = { ...s, dayHandoff: null, paused: false };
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
      speed: SPEEDS[2].secsPerRealSec,
    }, true);
  };

  hud.onRetry = () => {
    if (!ctx.state) return;
    void startMission(ctx.state.outbreak.id);
  };

  hud.onNextMission = () => {
    if (!ctx.state) return;
    if (ctx.wardMode !== "real") {
      if (ctx.busy) return;
      ctx.busy = true;
      hud.setLoadingTicker("Loading 75-person Lyon ward…");
      void (async () => {
        try {
          await switchWardMode("real");
          await startMission(ctx.catalogue[0].id);
        } finally {
          ctx.busy = false;
        }
      })();
      return;
    }
    const idx = ctx.catalogue.findIndex(m => m.id === ctx.state!.outbreak.id);
    const next = ctx.catalogue[(idx + 1) % ctx.catalogue.length];
    void startMission(next.id);
  };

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
