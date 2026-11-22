/**
 * Entry point — orchestrates the full pipeline:
 *   fetch ward.json → build Ward → load WASM worker → show mission selector
 *
 * Game actions flow: user event → db.ts → game.ts → scene.ts + ui.ts
 * Nothing in this file mutates game state directly; it calls pure functions
 * from game.ts and passes the result to the renderers.
 */
import { DB } from "./db.js";
import { buildWard } from "./ward.js";
import { initialState } from "./game.js";
import type { WardJson, Ward } from "./types.js";

// ─── Boot ─────────────────────────────────────────────────────────────────────

const statusEl = document.getElementById("status")!;
const logEl    = document.getElementById("boot-log")!;

function status(msg: string) { statusEl.textContent = msg; }
function showApp() {
  document.getElementById("boot")!.style.display = "none";
  document.getElementById("app")!.style.display  = "flex";
}
function logLine(msg: string) {
  const li = document.createElement("li");
  li.textContent = msg;
  logEl.appendChild(li);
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
  logLine(`✓ ward.json fetched — ${json.people.length} people, ${json.contacts.length} contacts`);

  status("Building in-memory index…");
  const ward: Ward = buildWard(json);
  logLine(`✓ Ward index built — ${ward.outbreaks.length} outbreaks`);

  status("Loading Relate WASM database…");
  const load = await db.loadWard(json);
  logLine(`✓ WASM DB loaded (${load.elapsed_ms.toFixed(0)} ms) — ${JSON.stringify(load.rows[0])}`);

  status("Ready.");
  showApp();
  showMissionSelect(ward, db);
}

// ─── Mission selector (placeholder UI until scene.ts is wired) ───────────────

function showMissionSelect(ward: Ward, db: DB) {
  const app = document.getElementById("app")!;
  app.innerHTML = "";

  const header = document.createElement("h2");
  header.textContent = "Select a mission";
  app.appendChild(header);

  for (const ob of ward.outbreaks) {
    const origin = ward.byId.get(ob.origin)!;
    const btn = document.createElement("button");
    btn.textContent =
      `${ob.id} — ${origin.role} ${ob.origin}  ·  ${ob.infected_count} infected  ·  t0=${ob.t0}s`;
    btn.onclick = () => startMission(ward, db, ob.id);
    app.appendChild(btn);
  }
}

// ─── Mission start ────────────────────────────────────────────────────────────

function startMission(ward: Ward, _db: DB, outbreakId: string) {
  const ob = ward.outbreaks.find(o => o.id === outbreakId)!;
  initialState(ob); // TODO: store in module-level state once scene.ts is wired

  // TODO: wire scene.ts and ui.ts here
  const app = document.getElementById("app")!;
  app.innerHTML = `<p>Mission <strong>${ob.id}</strong> started. Scene coming next.</p>
    <p>Origin: ${ob.origin} (${ward.byId.get(ob.origin)!.role}),
       t0 = ${ob.t0} s, ${ob.infected_count} infected.</p>
    <button id="backBtn">← Back</button>`;
  document.getElementById("backBtn")!.onclick = () => showMissionSelect(ward, _db);
}

// ─── Run ─────────────────────────────────────────────────────────────────────

boot().catch(err => {
  status(`Error: ${err.message}`);
  console.error(err);
});
