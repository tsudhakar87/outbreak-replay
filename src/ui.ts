/**
 * ui.ts — Sidebar for Outbreak Detective.
 *
 * Layout:
 *   • Case header   — always visible
 *   • Budget strip  — compact OBS / SCAN / HINT counts, always visible
 *   • Tab bar       — Guide | Tools | Evidence
 *       Guide:    Guide card + Inspector (person or contact)
 *       Tools:    Full budget cards + Timeline window
 *       Evidence: Pinned strings + Activity log + Cypher
 *   • Footer        — File Report / ← Missions, always visible
 */

import type { Contact, FinishResult, GameState, StringPin, Ward } from "./types.js";
import { BUDGET, TOTAL_S } from "./game.js";
import { fmtTime, fmtDuration, ROLE_LABEL, shortId } from "./fmt.js";

type Tab = "guide" | "tools" | "evidence";

export class UI {
  // ── Callbacks ────────────────────────────────────────────────────────────────
  onCursorChange: ((cursor: number) => void)                             | null = null;
  onObserve:      ((id: number) => void)                                 | null = null;
  onScan:         ((id: number) => void)                                 | null = null;
  onPin:          ((pin: Omit<StringPin, "locked" | "correct">) => void) | null = null;
  onUnpin:        ((to: number) => void)                                 | null = null;
  onHint:         (() => void)                                           | null = null;
  onFinish:       (() => void)                                           | null = null;
  onBack:         (() => void)                                           | null = null;

  private el:          HTMLElement;
  private _state:      GameState | null = null;
  private _ward:       Ward | null = null;
  private _selPerson:  number  | null = null;
  private _selContact: Contact | null = null;
  private _activeTab:  Tab = "guide";

  getSelectedPerson  = (): number  | null => this._selPerson;
  getSelectedContact = (): Contact | null => this._selContact;

  constructor(container: HTMLElement) {
    this.el = container;
    this.el.innerHTML = `
      <div id="ui-case-header"></div>
      <div id="ui-budget" class="budget-strip"></div>

      <div class="tab-bar">
        <button class="tab-btn tab-active" data-tab="guide">Guide</button>
        <button class="tab-btn" data-tab="tools">Tools</button>
        <button class="tab-btn evidence-tab" data-tab="evidence">
          Evidence<span class="evidence-badge" id="evidence-badge" style="display:none"></span>
        </button>
      </div>

      <div class="tab-pane tab-pane-active" data-pane="guide">
        <div id="ui-guide"></div>
        <div id="ui-inspector" class="ui-section"></div>
      </div>

      <div class="tab-pane" data-pane="tools">
        <div id="ui-tools"></div>
        <div id="ui-timeline" class="ui-section"></div>
      </div>

      <div class="tab-pane" data-pane="evidence">
        <div id="ui-evidence"  class="ui-section"></div>
        <div id="ui-log"       class="ui-section"></div>
        <div id="ui-cypher"    class="ui-section">
          <button class="cypher-toggle" id="cypher-toggle">▸ Cypher</button>
          <pre id="cypher-body"></pre>
        </div>
      </div>

      <div class="ui-footer">
        <button id="ui-finish-btn" class="finish-btn">File Report</button>
        <div class="footer-row">
          <button id="ui-hint-btn" class="hint-btn">Hint <kbd>H</kbd></button>
          <button id="ui-back-btn" class="back-btn">← Back</button>
        </div>
      </div>
    `;

    // Tab switching
    this.el.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach(btn => {
      btn.addEventListener("click", () => this._switchTab(btn.dataset.tab as Tab));
    });

    // Cypher toggle
    this.el.querySelector("#cypher-toggle")!.addEventListener("click", () => {
      const body = this.el.querySelector("#cypher-body") as HTMLElement;
      const btn  = this.el.querySelector("#cypher-toggle") as HTMLElement;
      const open = body.style.display === "block";
      body.style.display = open ? "none" : "block";
      btn.textContent    = open ? "▸ Cypher" : "▾ Cypher";
    });

    this.el.querySelector("#ui-hint-btn")!.addEventListener("click",   () => this.onHint?.());
    this.el.querySelector("#ui-finish-btn")!.addEventListener("click", () => this.onFinish?.());
    this.el.querySelector("#ui-back-btn")!.addEventListener("click",   () => this.onBack?.());
  }

  // ── Public API ───────────────────────────────────────────────────────────────

  draw(state: GameState, ward: Ward): void {
    this._state = state;
    this._ward  = ward;
    this._drawHeader(state, ward);
    this._drawBudgetStrip(state);
    this._drawGuide(state, ward);
    this._drawTools(state);
    this._drawInspector();
    this._drawEvidence(state, ward);
    this._drawTimeline(state);
    this._drawLog(state);
    this._updateEvidenceBadge(state);

    (this.el.querySelector("#ui-hint-btn")   as HTMLButtonElement).disabled = state.budget.hints <= 0 || state.over;
    (this.el.querySelector("#ui-finish-btn") as HTMLButtonElement).disabled = state.over;
  }

  selectPerson(id: number | null): void {
    this._selPerson  = id;
    this._selContact = null;
    if (id !== null) this._switchTab("guide");
    this._drawInspector();
    if (this._state && this._ward) this._drawGuide(this._state, this._ward);
  }

  selectContact(contact: Contact | null): void {
    this._selContact = contact;
    this._selPerson  = null;
    if (contact !== null) this._switchTab("guide");
    this._drawInspector();
    if (this._state && this._ward) this._drawGuide(this._state, this._ward);
  }

  showCypher(cypher: string, params: unknown, elapsed_ms: number): void {
    const body = this.el.querySelector("#cypher-body") as HTMLElement;
    body.textContent = `// ${elapsed_ms.toFixed(0)} ms\n${cypher}\n\n// params:\n${JSON.stringify(params, null, 2)}`;
  }

  drawFinish(result: FinishResult): void {
    this._switchTab("evidence");

    this.el.querySelector("#ui-inspector")!.innerHTML = `
      <div class="result-card">
        <div class="result-rank">${result.rank}</div>
        <div class="result-scores">
          <div class="result-stat">
            <span class="result-num ${result.you / result.total >= 0.7 ? "good" : result.you / result.total >= 0.4 ? "ok" : "bad"}">${result.you}/${result.total}</span>
            <span class="result-label">Your strings</span>
          </div>
          <div class="result-stat">
            <span class="result-num">${result.graph}/${result.total}</span>
            <span class="result-label">Graph algo</span>
          </div>
        </div>
        ${result.wrong ? `<div class="result-warn">✗ ${result.wrong} wrong string${result.wrong > 1 ? "s" : ""}</div>` : ""}
        ${result.missed.length ? `<div class="result-warn">Missing: ${result.missed.map(id => {
          const p = this._ward?.byId.get(id);
          return p ? shortId(p.role, id) : String(id);
        }).join(", ")}</div>` : ""}
        <div class="result-hint">True chain shown in scene.</div>
      </div>
    `;

    this.el.querySelector("#ui-guide")!.innerHTML = `
      <div class="guide-card guide-done">
        <div class="guide-text">Case closed. Review the true transmission chain in the 3D view.</div>
      </div>
    `;

    (this.el.querySelector("#ui-hint-btn")   as HTMLButtonElement).disabled = true;
    (this.el.querySelector("#ui-finish-btn") as HTMLButtonElement).disabled = true;
  }

  // ── Tab control ──────────────────────────────────────────────────────────────

  private _switchTab(tab: Tab): void {
    if (this._activeTab === tab) return;
    this._activeTab = tab;

    this.el.querySelectorAll(".tab-btn").forEach(btn => {
      btn.classList.toggle("tab-active", (btn as HTMLElement).dataset.tab === tab);
    });
    this.el.querySelectorAll<HTMLElement>(".tab-pane").forEach(pane => {
      pane.classList.toggle("tab-pane-active", pane.dataset.pane === tab);
    });
  }

  // ── Budget strip (always visible, compact) ───────────────────────────────────

  private _drawBudgetStrip(state: GameState): void {
    this.el.querySelector("#ui-budget")!.innerHTML = `
      <span class="bud-pill bud-obs"  title="Observations remaining">OBS ${state.budget.obs}</span>
      <span class="bud-pill bud-scan" title="Scans remaining">SCAN ${state.budget.scans}</span>
      <span class="bud-pill bud-hint" title="Hints remaining">HINT ${state.budget.hints}</span>
    `;
  }

  private _updateEvidenceBadge(state: GameState): void {
    const badge = this.el.querySelector("#evidence-badge") as HTMLElement;
    if (state.strings.length > 0) {
      badge.textContent = String(state.strings.length);
      badge.style.display = "inline";
    } else {
      badge.style.display = "none";
    }
  }

  // ── Guide card ───────────────────────────────────────────────────────────────

  private _drawGuide(state: GameState, ward: Ward): void {
    const el = this.el.querySelector("#ui-guide")!;
    if (state.over) return;

    const { text, sub, step } = this._guideText(state, ward);
    el.innerHTML = `
      <div class="guide-card">
        <div class="guide-step">Step ${step}</div>
        <div class="guide-text">${text}</div>
        ${sub ? `<div class="guide-sub">${sub}</div>` : ""}
      </div>
    `;
  }

  private _guideText(state: GameState, ward: Ward): { text: string; sub?: string; step: number } {
    const { obs, scans, hints } = state.budget;
    const ob           = state.outbreak;
    const originPerson = ward.byId.get(ob.origin)!;
    const originLabel  = `<span class="role-${originPerson.role}">${ROLE_LABEL[originPerson.role]} ${shortId(originPerson.role, ob.origin)}</span>`;

    if (state.observed.size === 0) {
      return { step: 1, text: `Click ${originLabel} in the scene, then press <kbd>O</kbd> to observe.`, sub: "Their contact network will appear." };
    }
    if (this._selPerson !== null) {
      const id = this._selPerson;
      const p  = ward.byId.get(id)!;
      const label = `<span class="role-${p.role}">${shortId(p.role, id)}</span>`;
      if (!state.observed.has(id) && obs > 0)   return { step: 2, text: `Observe ${label} to reveal contacts.`, sub: "Press <kbd>O</kbd> or click the button below." };
      if (!state.scanned.has(id) && scans > 0)  return { step: 3, text: `Scan ${label} to test for infection.`, sub: "Press <kbd>S</kbd> or click Scan." };
    }
    if (this._selContact !== null) {
      return { step: 4, text: "Pin a string — which direction did the virus travel?", sub: "Choose below." };
    }
    if (state.strings.length > 0) {
      const locked = state.strings.filter(s => s.locked).length;
      if (locked > 0) return { step: 5, text: `${locked} string${locked > 1 ? "s" : ""} confirmed! Keep following the chain.`, sub: `${state.strings.length}/${ob.infected_count} pinned.` };
      return { step: 5, text: `${state.strings.length} string${state.strings.length > 1 ? "s" : ""} pinned — scan more to lock them.`, sub: hints > 0 ? "Press <kbd>H</kbd> for a Graph Hint." : "" };
    }
    if (obs < BUDGET.obs) return { step: 3, text: "Click an arc between two people to pin a string.", sub: `${obs} obs · ${scans} scans left` };
    return { step: 2, text: "Click a person to observe their contacts.", sub: undefined };
  }

  // ── Tools tab ────────────────────────────────────────────────────────────────

  private _drawTools(state: GameState): void {
    this.el.querySelector("#ui-tools")!.innerHTML = `
      <div class="tools-grid">
        ${this._toolCard("Observe", state.budget.obs,   BUDGET.obs,   "cyan", "O", "Reveal contact network")}
        ${this._toolCard("Scan",    state.budget.scans, BUDGET.scans, "gold", "S", "Test for infection")}
        ${this._toolCard("Hint",    state.budget.hints, BUDGET.hints, "red",  "H", "Graph algorithm assist")}
      </div>
    `;
  }

  private _toolCard(label: string, left: number, total: number, color: string, key: string, desc: string): string {
    const pct = left / total;
    return `
      <div class="tool-card tool-${color}${left === 0 ? " tool-spent" : ""}">
        <div class="tool-top">
          <span class="tool-count">${left}</span>
          <kbd class="tool-key">${key}</kbd>
        </div>
        <div class="tool-label">${label}</div>
        <div class="tool-bar"><div class="tool-bar-fill tool-fill-${color}" style="width:${Math.round(pct * 100)}%"></div></div>
        <div class="tool-desc">${desc}</div>
      </div>
    `;
  }

  // ── Inspector ────────────────────────────────────────────────────────────────

  private _drawInspector(): void {
    const state = this._state;
    const ward  = this._ward;
    const el    = this.el.querySelector("#ui-inspector")!;
    if (!state || !ward) { el.innerHTML = ""; return; }

    if (this._selPerson !== null) {
      this._renderPersonCard(el, state, ward, this._selPerson);
    } else if (this._selContact !== null) {
      this._renderContactCard(el, state, ward, this._selContact);
    } else {
      el.innerHTML = `<div class="inspector-hint">Click a person or arc in the scene.</div>`;
    }
  }

  private _renderPersonCard(el: Element, state: GameState, ward: Ward, id: number): void {
    const person   = ward.byId.get(id);
    if (!person) { el.innerHTML = ""; return; }

    const canObs   = !state.observed.has(id) && state.budget.obs   > 0 && !state.over;
    const canScan  = !state.scanned.has(id)  && state.budget.scans > 0 && !state.over;
    const obsAlready  = state.observed.has(id);
    const scanRes  = state.scanned.get(id);
    const contacts = ward.adj.get(id)?.length ?? 0;
    const infPin   = state.strings.find(s => s.to === id);

    const statusBadge = scanRes !== undefined
      ? `<span class="person-badge ${scanRes ? "badge-infected" : "badge-clean"}">${scanRes ? "⚠ INFECTED" : "✓ CLEAN"}</span>`
      : (obsAlready ? `<span class="person-badge badge-observed">OBSERVED</span>` : "");

    el.innerHTML = `
      <div class="person-card role-accent-${person.role}">
        <div class="person-header">
          <div>
            <div class="person-role role-${person.role}">${ROLE_LABEL[person.role]}</div>
            <div class="person-id">${shortId(person.role, id)}</div>
          </div>
          ${statusBadge}
        </div>
        <div class="person-stats">
          <div class="person-stat"><span class="pstat-val">${contacts}</span><span class="pstat-lbl">contacts</span></div>
          <div class="person-stat"><span class="pstat-val">${obsAlready ? "✓" : "—"}</span><span class="pstat-lbl">observed</span></div>
          <div class="person-stat"><span class="pstat-val">${scanRes !== undefined ? (scanRes ? "+" : "−") : "?"}</span><span class="pstat-lbl">scan</span></div>
        </div>
        ${infPin ? `<div class="person-string-hint">
          Pinned from <span class="role-${ward.byId.get(infPin.from)?.role ?? "PAT"}">${shortId(ward.byId.get(infPin.from)?.role ?? "PAT", infPin.from)}</span>
          at ${fmtTime(infPin.via_start)}${infPin.locked ? " 🔒" : ""}
        </div>` : ""}
        <div class="person-actions">
          <button class="pact-btn obs-btn"  ${canObs  ? "" : "disabled"} data-action="obs"><span class="pact-key">O</span> Observe</button>
          <button class="pact-btn scan-btn" ${canScan ? "" : "disabled"} data-action="scan"><span class="pact-key">S</span> Scan</button>
        </div>
      </div>
    `;
    el.querySelector("[data-action=obs]")?.addEventListener("click",  () => this.onObserve?.(id));
    el.querySelector("[data-action=scan]")?.addEventListener("click", () => this.onScan?.(id));
  }

  private _renderContactCard(el: Element, state: GameState, ward: Ward, c: Contact): void {
    const pa = ward.byId.get(c.a);
    const pb = ward.byId.get(c.b);
    const la = pa ? shortId(pa.role, c.a) : String(c.a);
    const lb = pb ? shortId(pb.role, c.b) : String(c.b);
    const ra = pa?.role ?? "PAT";
    const rb = pb?.role ?? "PAT";

    const pctStart = Math.round((c.start / TOTAL_S) * 100);
    const pctWidth = Math.max(1, Math.round((c.duration_s / TOTAL_S) * 100));

    el.innerHTML = `
      <div class="contact-card">
        <div class="contact-header">Contact</div>
        <div class="contact-parties">
          <span class="contact-party role-${ra}">${la}</span>
          <span class="contact-sep">↔</span>
          <span class="contact-party role-${rb}">${lb}</span>
        </div>
        <div class="contact-meta">
          <span>${fmtTime(c.start)}</span>
          <span class="contact-dur-badge">${fmtDuration(c.duration_s)}</span>
        </div>
        <div class="contact-tl">
          <div class="contact-tl-bar"><div class="contact-tl-fill" style="left:${pctStart}%;width:${pctWidth}%"></div></div>
          <div class="contact-tl-labels"><span>D1</span><span>D2</span><span>D3</span><span>D4</span></div>
        </div>
        ${!state.over ? `
        <div class="pin-label">Who infected whom?</div>
        <div class="pin-row">
          <button class="pin-btn" data-from="${c.a}" data-to="${c.b}">
            <span class="role-${ra}">${la}</span> → <span class="role-${rb}">${lb}</span>
          </button>
          <button class="pin-btn" data-from="${c.b}" data-to="${c.a}">
            <span class="role-${rb}">${lb}</span> → <span class="role-${ra}">${la}</span>
          </button>
        </div>` : ""}
      </div>
    `;
    el.querySelectorAll<HTMLButtonElement>(".pin-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        this.onPin?.({ from: Number(btn.dataset.from), to: Number(btn.dataset.to), via_start: c.start, via_end: c.end });
      });
    });
  }

  // ── Evidence tab ─────────────────────────────────────────────────────────────

  private _drawEvidence(state: GameState, ward: Ward): void {
    const el = this.el.querySelector("#ui-evidence")!;
    if (state.strings.length === 0) { el.innerHTML = `<div class="inspector-hint">No strings pinned yet.<br>Click an arc to pin a theory.</div>`; return; }

    const locked = state.strings.filter(s => s.locked).length;
    el.innerHTML = `
      <div class="evid-header">
        <span class="sec-header">Evidence chain</span>
        <span class="evid-count">${locked > 0 ? `🔒 ${locked} locked · ` : ""}${state.strings.length} pinned</span>
      </div>
      ${state.strings.map(s => {
        const pa  = ward.byId.get(s.from);
        const pb  = ward.byId.get(s.to);
        const la  = pa ? shortId(pa.role, s.from) : String(s.from);
        const lb  = pb ? shortId(pb.role, s.to)   : String(s.to);
        const ra  = pa?.role ?? "PAT";
        const rb  = pb?.role ?? "PAT";
        const cls = s.locked ? "evid-locked" : (s.correct === false ? "evid-wrong" : "evid-pin");
        const icon = s.locked ? "🔒" : (s.correct === false ? "✗" : "○");
        const unpin = !s.locked && !state.over ? `<button class="evid-unpin" data-to="${s.to}" title="Remove">×</button>` : "";
        return `<div class="evid-card ${cls}">
          <span class="evid-icon">${icon}</span>
          <span class="evid-chain"><span class="role-${ra}">${la}</span> → <span class="role-${rb}">${lb}</span></span>
          <span class="evid-time">${fmtTime(s.via_start)}</span>
          ${unpin}
        </div>`;
      }).join("")}
    `;
    el.querySelectorAll<HTMLButtonElement>(".evid-unpin").forEach(btn => {
      btn.addEventListener("click", () => this.onUnpin?.(Number(btn.dataset.to)));
    });
  }

  // ── Timeline ─────────────────────────────────────────────────────────────────

  private _drawTimeline(state: GameState): void {
    const el = this.el.querySelector("#ui-timeline")!;
    const days = [
      { label: "Day 1", center: 43_200 },
      { label: "Day 2", center: 129_600 },
      { label: "Day 3", center: 216_000 },
      { label: "Day 4", center: 302_400 },
    ];
    const cursorDay = Math.floor(state.cursor / 86_400);
    const loS = Math.max(0, state.cursor - state.winSecs / 2);
    const hiS = Math.min(TOTAL_S, state.cursor + state.winSecs / 2);

    el.innerHTML = `
      <div class="tl-header">
        <span class="sec-header">Time window</span>
        <span class="tl-range">${fmtTime(loS)} – ${fmtTime(hiS)}</span>
      </div>
      <div class="tl-btns">
        ${days.map((d, i) => `<button class="tl-btn${i === cursorDay ? " tl-active" : ""}" data-center="${d.center}">${d.label}</button>`).join("")}
      </div>
      <div class="tl-hint">Only contacts in this window affect the graph.</div>
    `;
    el.querySelectorAll<HTMLButtonElement>(".tl-btn").forEach(btn => {
      btn.addEventListener("click", () => this.onCursorChange?.(Number(btn.dataset.center)));
    });
  }

  // ── Log ──────────────────────────────────────────────────────────────────────

  private _drawLog(state: GameState): void {
    const el = this.el.querySelector("#ui-log")!;
    if (state.log.length === 0) { el.innerHTML = ""; return; }
    el.innerHTML = `
      <div class="sec-header">Activity</div>
      ${state.log.slice(0, 4).map((m, i) => `<div class="log-entry${i === 0 ? " log-latest" : ""}">${m}</div>`).join("")}
    `;
  }

  // ── Case header ───────────────────────────────────────────────────────────────

  private _drawHeader(state: GameState, ward: Ward): void {
    const ob     = state.outbreak;
    const origin = ward.byId.get(ob.origin)!;
    this.el.querySelector("#ui-case-header")!.innerHTML = `
      <div class="case-header">
        <div class="case-id">${ob.id.toUpperCase()}</div>
        <div class="case-detail">
          <span class="role-${origin.role}">${ROLE_LABEL[origin.role]} ${shortId(origin.role, ob.origin)}</span>
          <span class="case-sep">·</span>
          <span class="case-meta">${ob.infected_count} exposed</span>
        </div>
      </div>
    `;
  }
}
