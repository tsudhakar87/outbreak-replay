/**
 * Entry point — orchestrates the full pipeline and game loop.
 *
 * Data flow on boot:
 *   fetch ward.json → buildWard → DB.loadWard → showMissionSelect
 *
 * Data flow on every game action:
 *   user event → db.ts (Cypher query) → game.ts (pure state transition)
 *                → scene.ts (3D redraw) + ui.ts (sidebar redraw)
 *
 * This file is the only place that holds mutable references; game.ts,
 * scene.ts, and ui.ts are all stateless or encapsulated.
 */

import { DB }                      from "./db.js";
import { buildWard }               from "./ward.js";
import { Scene as SceneRenderer }  from "./scene.js";
import { UI }                      from "./ui.js";
import {
  initialState, applyObserve, applyScan, applyPin,
  applyUnpin, applyHint, applyLocks, finish, infAt, revealed,
} from "./game.js";
import type { GameState, Outbreak, StringPin, Ward, WardJson } from "./types.js";

// ─── Boot ─────────────────────────────────────────────────────────────────────

const statusEl = document.getElementById("status")!;
const logEl    = document.getElementById("boot-log")!;

function status(msg: string)  { statusEl.textContent = msg; }
function logLine(msg: string) {
  const li = document.createElement("li");
  li.textContent = msg;
  logEl.appendChild(li);
}
function showApp() {
  document.getElementById("boot")!.style.display = "none";
  document.getElementById("app")!.style.display  = "flex";
}

async function boot() {
  status("Initialising WASM worker…");
  const db = new DB();
  await db.ready();
  logLine("✓ WASM worker ready");

  status("Fetching ward data…");
  const json: WardJson = await fetch("/ward.json").then(r => {
    if (!r.ok) throw new Error(`fetch ward.json: ${r.status}`);
    return r.json();
  });
  logLine(`✓ ward.json — ${json.people.length} people, ${json.contacts.length} contacts`);

  status("Building in-memory index…");
  const ward: Ward = buildWard(json);
  logLine(`✓ Ward index — ${ward.outbreaks.length} outbreaks`);

  status("Loading Relate WASM database…");
  const load = await db.loadWard(json);
  logLine(`✓ WASM DB loaded (${load.elapsed_ms.toFixed(0)} ms) — ${JSON.stringify(load.rows[0])}`);

  status("Ready.");
  showApp();
  showMissionSelect(ward, db);
}

// ─── Mission selector ─────────────────────────────────────────────────────────

function showMissionSelect(ward: Ward, db: DB) {
  teardownGame();

  const msel = document.getElementById("mission-select")!;
  msel.style.display = "flex";
  document.getElementById("sidebar")!.style.display     = "none";
  document.getElementById("scene-mount")!.style.display = "none";

  msel.innerHTML = "";
  const h2 = document.createElement("h2");
  h2.textContent = "Select a mission";
  msel.appendChild(h2);

  for (const ob of ward.outbreaks) {
    const origin = ward.byId.get(ob.origin)!;
    const btn = document.createElement("button");
    btn.className = "mission-btn";
    btn.innerHTML =
      `<span class="mission-id">${ob.id.toUpperCase()}</span>` +
      `<span class="mission-role role-${origin.role}">${origin.role} ${ob.origin}</span>` +
      `<span class="mission-meta">${ob.infected_count} exposed · t₀ Day ${Math.floor(ob.t0 / 86_400) + 1}</span>`;
    btn.onclick = () => startMission(ward, db, ob.id);
    msel.appendChild(btn);
  }
}

// ─── Active game state ────────────────────────────────────────────────────────

interface ActiveGame {
  state:    GameState;
  ward:     Ward;
  db:       DB;
  scene:    SceneRenderer;
  ui:       UI;
}

let g: ActiveGame | null = null;

function teardownGame() {
  if (!g) return;
  g.scene.dispose();
  g = null;
}

// ─── Mission start ────────────────────────────────────────────────────────────

function startMission(ward: Ward, db: DB, outbreakId: string) {
  const ob = ward.outbreaks.find(o => o.id === outbreakId)!;

  document.getElementById("mission-select")!.style.display = "none";
  document.getElementById("sidebar")!.style.display        = "flex";
  document.getElementById("scene-mount")!.style.display    = "block";

  const sceneMount = document.getElementById("scene-mount")!;
  const sidebarEl  = document.getElementById("sidebar")!;

  const scene = new SceneRenderer(sceneMount);
  const ui    = new UI(sidebarEl);
  let   state = initialState(ob);

  g = { state, ward, db, scene, ui };

  // ── Wire scene callbacks ──────────────────────────────────────────────────
  scene.onPersonClick = (id: number) => {
    scene.setSelection(id, null);
    ui.selectPerson(id);
  };
  scene.onBarClick = (contact) => {
    scene.setSelection(null, contact);
    ui.selectContact(contact);
  };

  // ── Wire UI callbacks ─────────────────────────────────────────────────────
  ui.onCursorChange = (cursor: number) => {
    if (!g) return;
    g.state = { ...g.state, cursor };
    g.scene.draw(g.state, g.ward);
    g.ui.draw(g.state, g.ward);
  };
  ui.onObserve = handleObserve;
  ui.onScan    = handleScan;
  ui.onPin     = handlePin;
  ui.onUnpin   = handleUnpin;
  ui.onHint    = handleHint;
  ui.onFinish  = handleFinish;
  // ui.onBack set below (after keyboard handler is wired)

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  const keyHandler = (e: KeyboardEvent) => {
    if (!g || g.state.over) return;
    // Don't fire when typing in an input
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    if (e.key === "o" || e.key === "O") {
      const id = g.ui.getSelectedPerson();
      if (id !== null) handleObserve(id);
    } else if (e.key === "s" || e.key === "S") {
      const id = g.ui.getSelectedPerson();
      if (id !== null) handleScan(id);
    } else if (e.key === "h" || e.key === "H") {
      handleHint();
    } else if (e.key === "1") g.ui.onCursorChange?.(43_200);
    else if (e.key === "2")   g.ui.onCursorChange?.(129_600);
    else if (e.key === "3")   g.ui.onCursorChange?.(216_000);
    else if (e.key === "4")   g.ui.onCursorChange?.(302_400);
    else if (e.key === "Escape") {
      g.scene.setSelection(null, null);
      g.ui.selectPerson(null);
    }
  };
  document.addEventListener("keydown", keyHandler);

  // ── Sidebar collapse toggle ───────────────────────────────────────────────
  const toggleBtn = document.createElement("button");
  toggleBtn.id        = "sidebar-toggle";
  toggleBtn.title     = "Toggle sidebar  [Tab]";
  toggleBtn.innerHTML = "◀";
  sidebarEl.insertBefore(toggleBtn, sidebarEl.firstChild);

  const toggleSidebar = () => {
    const collapsed = sidebarEl.classList.toggle("collapsed");
    toggleBtn.innerHTML = collapsed ? "▶" : "◀";
    toggleBtn.title     = collapsed ? "Expand sidebar  [Tab]" : "Collapse sidebar  [Tab]";
    // ResizeObserver on scene canvas fires automatically as flex reflows
  };
  toggleBtn.addEventListener("click", toggleSidebar);

  // Also wire Tab key
  const tabHandler = (e: KeyboardEvent) => {
    if (e.key === "Tab" && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      toggleSidebar();
    }
  };
  document.addEventListener("keydown", tabHandler);

  // Clean up both handlers on back
  const origBack = () => {
    document.removeEventListener("keydown", keyHandler);
    document.removeEventListener("keydown", tabHandler);
    sidebarEl.classList.remove("collapsed");
    showMissionSelect(ward, db);
  };
  ui.onBack = origBack;

  // ── Initial draw ──────────────────────────────────────────────────────────
  scene.draw(state, ward);
  ui.draw(state, ward);
  ui.selectPerson(null);
}

// ─── Game action handlers ─────────────────────────────────────────────────────

async function handleObserve(personId: number) {
  if (!g || g.state.over) return;
  if (g.state.observed.has(personId) || g.state.budget.obs <= 0) return;

  const res = await g.db.observe(personId);
  g.ui.showCypher(res.cypher, res.params, res.elapsed_ms);

  // Collect new contacts and newly revealed people for the grow animation.
  const prevVis   = revealed(g.state, g.ward);
  const contacts  = g.ward.adj.get(personId) ?? [];
  const newPeople = [...new Set(
    contacts.flatMap(c => [c.a, c.b]).filter(id => id !== personId && !prevVis.has(id))
  )];

  g.state = applyObserve(g.state, personId, g.ward);
  g.state = applyLocks(g.state, g.ward);

  g.scene.startGrow(personId, contacts, newPeople);
  g.scene.draw(g.state, g.ward);
  g.ui.draw(g.state, g.ward);
}

async function handleScan(personId: number) {
  if (!g || g.state.over) return;
  if (g.state.scanned.has(personId) || g.state.budget.scans <= 0) return;

  const res = await g.db.scan(personId, g.state.outbreak.id);
  g.ui.showCypher(res.cypher, res.params, res.elapsed_ms);

  const isInfected = res.rows.length > 0;
  g.state = applyScan(g.state, personId, isInfected);
  g.state = applyLocks(g.state, g.ward);

  g.scene.draw(g.state, g.ward);
  g.ui.draw(g.state, g.ward);
  // Re-select so the action panel shows the scan result.
  g.ui.selectPerson(personId);
}

function handlePin(pin: Omit<StringPin, "locked" | "correct">) {
  if (!g || g.state.over) return;
  g.state = applyPin(g.state, pin);
  g.state = applyLocks(g.state, g.ward);
  g.scene.draw(g.state, g.ward);
  g.ui.draw(g.state, g.ward);
}

function handleUnpin(to: number) {
  if (!g || g.state.over) return;
  g.state = applyUnpin(g.state, to);
  g.scene.draw(g.state, g.ward);
  g.ui.draw(g.state, g.ward);
}

async function handleHint() {
  if (!g || g.state.over || g.state.budget.hints <= 0) return;
  const game = g;

  // Build frontier: all confirmed-infected people + their known infection time.
  const frontier = [...game.state.scanned.entries()]
    .filter(([_, inf]) => inf)
    .map(([id]) => ({ id, t: infAt(game.state, id) ?? game.state.outbreak.t0 }));

  const res = await game.db.askGraph(frontier, game.state.cursor);
  game.ui.showCypher(res.cypher, res.params, res.elapsed_ms);

  const suggestions = res.rows.map(r => r.person_id);
  game.state = applyHint(game.state, suggestions);
  game.state = applyLocks(game.state, game.ward);

  game.scene.draw(game.state, game.ward);
  game.ui.draw(game.state, game.ward);
}

async function handleFinish() {
  if (!g || g.state.over) return;

  // Iterative BFS graph reconstruction via Relate.
  const graphResult = await runGraphReconstruct(g.ward, g.db, g.state.outbreak);

  // Pull the true chain Cypher for the Cypher panel.
  const chainRes = await g.db.trueChain(g.state.outbreak.id);
  g.ui.showCypher(chainRes.cypher, chainRes.params, chainRes.elapsed_ms);

  const result = finish(g.state, g.ward, graphResult);
  g.state = result.state;

  g.scene.draw(g.state, g.ward);   // state.over=true → shows true chain in scene
  g.ui.drawFinish(result);
}

// ─── Graph reconstruction (iterative BFS via Relate) ─────────────────────────

async function runGraphReconstruct(
  ward: Ward,
  db:   DB,
  ob:   Outbreak,
): Promise<Map<number, number>> {
  const obTruth    = ward.truth.get(ob.id)!;
  const infectedIds = [...obTruth.keys()];
  const result     = new Map<number, number>();  // infecteeId → infectorId

  let   frontier   = [{ id: ob.origin, t: ob.t0 }];
  const visited    = new Set<number>([ob.origin]);

  for (let round = 0; round < 12 && frontier.length > 0; round++) {
    const remaining = infectedIds.filter(id => !visited.has(id));
    if (remaining.length === 0) break;

    const res = await db.graphReconstruct(frontier, remaining);
    if (res.rows.length === 0) break;

    // Sort by earliest arrival; first discovery of each node wins.
    const sorted = [...res.rows].sort((a, b) => a.arrival - b.arrival);
    const nextFrontier: { id: number; t: number }[] = [];
    const seenThisRound = new Set<number>();

    for (const row of sorted) {
      if (!visited.has(row.id) && !seenThisRound.has(row.id)) {
        seenThisRound.add(row.id);
        visited.add(row.id);
        result.set(row.id, row.from_id);
        nextFrontier.push({ id: row.id, t: row.arrival });
      }
    }
    frontier = nextFrontier;
  }

  return result;
}

// ─── Run ─────────────────────────────────────────────────────────────────────

boot().catch(err => {
  status(`Error: ${err.message}`);
  console.error(err);
});
