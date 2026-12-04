/**
 * scene/overlays.ts — 3D Trace Ribbons, Live CCTV Contact Bridges,
 * Averted Ghost Arcs, and Decluttered Projected Callouts.
 */
import * as THREE from "three";
import type { LiveContactPair } from "../choreography.js";
import type { GameState, InfectedEdge, TraceRibbon, Ward } from "../types.js";
import { computeTimelineOutcomes, edgeKey } from "../game.js";
import { fmtDuration, fmtShort, personLabel, personName } from "../fmt.js";
import type { CharacterLayer } from "./characters.js";

interface AnimatedBead {
  mesh: THREE.Mesh;
  curve: THREE.CatmullRomCurve3;
  phase: number;
  speed: number;
}

interface RibbonLabel {
  pos: THREE.Vector3;
  fromId: number;
  toId: number;
  isPrimary: boolean;
  html: string;
}

function disposeGroup(g: THREE.Group): void {
  g.traverse(obj => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
      (obj.geometry as THREE.BufferGeometry).dispose();
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else (obj.material as THREE.Material).dispose();
    }
  });
  g.clear();
}

function makeArc(a: THREE.Vector3, b: THREE.Vector3, lift: number): THREE.CatmullRomCurve3 {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y = Math.max(a.y, b.y) + lift;
  return new THREE.CatmullRomCurve3([a.clone(), mid, b.clone()]);
}

export class OverlayLayer {
  readonly group = new THREE.Group();
  private contactGroup = new THREE.Group();
  private traceGroup   = new THREE.Group();
  private avertedGroup = new THREE.Group();
  private beads: AnimatedBead[] = [];
  private ribbonLabels: RibbonLabel[] = [];
  private avertedLabels: { pos: THREE.Vector3; html: string }[] = [];
  private lastSignature = "";
  private lastPinsHtml = "";

  constructor() {
    this.group.add(this.contactGroup, this.traceGroup, this.avertedGroup);
  }

  /** Clear all dynamic 3D overlays (used when returning to Mission Select or Sandbox). */
  clear(): void {
    disposeGroup(this.contactGroup);
    disposeGroup(this.traceGroup);
    disposeGroup(this.avertedGroup);
    this.beads = [];
    this.ribbonLabels = [];
    this.avertedLabels = [];
    this.lastSignature = "";
    this.lastPinsHtml = "";
  }

  /**
   * Rebuild dynamic 3D ribbons/arcs whenever relevant state or character positions change.
   */
  sync(
    state: GameState,
    ward: Ward,
    characters: CharacterLayer,
    activePairs: LiveContactPair[],
    force = false,
  ): void {
    const outcomes = computeTimelineOutcomes(ward, state.outbreak, state.quarantined, state.quarantineLog);
    const isPastCctv = state.replayMode || Math.abs(state.viewT - state.liveT) >= 15;

    // 1. Live-contact floor halos + CCTV proximity bridges (scrubbing CCTV reveals physical meetings!)
    disposeGroup(this.contactGroup);
    const activeRibbons = state.traceOverlay
      ? (state.traceOverlay.viewMode === "flat"
          ? (state.traceOverlay.flatRibbons ?? [])
          : state.traceOverlay.ribbons)
      : [];
    const interesting = new Set<number>([
      ...state.detected.keys(),
      ...state.swabbed.keys(),
      ...activeRibbons.flatMap(r => [r.fromId, r.toId]),
    ]);

    for (const pair of activePairs) {
      const isHot = interesting.has(pair.a) || interesting.has(pair.b);
      const col = isHot ? 0xd94848 : isPastCctv ? 0x0e7282 : 0x3fa9b8;
      const opa = isHot ? 0.72 : isPastCctv ? 0.56 : 0.28;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.92, isPastCctv ? 1.18 : 1.10, 28),
        new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: opa,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(pair.midX, 0.055, pair.midZ);
      this.contactGroup.add(ring);

      // In CCTV rewind / replay mode, draw crisp floor proximity bridge between the two meeting people
      if (isPastCctv || isHot) {
        const pa = characters.getWorldPos(pair.a, 0.14);
        const pb = characters.getWorldPos(pair.b, 0.14);
        if (pa && pb && pa.distanceTo(pb) > 0.15) {
          const lineGeo = new THREE.BufferGeometry().setFromPoints([pa, pb]);
          const line = new THREE.Line(
            lineGeo,
            new THREE.LineBasicMaterial({
              color: col,
              transparent: true,
              opacity: isHot ? 0.85 : 0.65,
            }),
          );
          this.contactGroup.add(line);
        }
      }
    }

    // Compute signature for heavier TubeGeometry ribbons + averted ghost arcs
    const visibleAverted = outcomes.avertedEdges.filter(e =>
      state.replayMode
        ? e.t <= state.viewT + 300
        : state.poppedAverted.has(edgeKey(e)) && e.t <= state.viewT + 1_800,
    );
    const sig = JSON.stringify({
      tr: state.traceOverlay?.anchorId ?? null,
      trM: state.traceOverlay?.viewMode ?? "graph",
      trN: activeRibbons.length,
      av: visibleAverted.map(e => edgeKey(e)),
      q: [...state.quarantined.keys()],
      over: state.over,
      rep: state.replayMode,
      bucket: Math.floor(state.viewT / 120),
    });

    if (!force && sig === this.lastSignature) return;
    this.lastSignature = sig;

    // 2. Relate Graph Trace (or Flat 1-Hop Comparison) 3D ribbons
    disposeGroup(this.traceGroup);
    this.beads = [];
    this.ribbonLabels = [];

    const isFlatView = state.traceOverlay?.viewMode === "flat";
    if (state.traceOverlay) {
      activeRibbons.forEach((r, idx) => {
        this._addTraceRibbon(r, characters, isFlatView, idx === 0 || (r.hop >= 2 && idx <= 3));
      });
    }

    // 3. Averted ghost arcs (+ true red chain in post-mission replay mode)
    disposeGroup(this.avertedGroup);
    this.avertedLabels = [];

    for (const e of visibleAverted) {
      this._addAvertedArc(e, characters);
    }

    if (state.replayMode) {
      for (const e of outcomes.activeEdges) {
        if (e.t <= state.viewT) {
          this._addTrueChainArc(e, characters);
        }
      }
    }
  }

  private _addTraceRibbon(
    r: TraceRibbon,
    characters: CharacterLayer,
    isFlatView: boolean,
    isPrimary: boolean,
  ): void {
    const pFrom = characters.getWorldPos(r.fromId, 1.3);
    const pTo   = characters.getWorldPos(r.toId, 1.3);
    if (!pFrom || !pTo) return;

    const dist = pFrom.distanceTo(pTo);
    const isHop2 = r.hop >= 2;
    const lift = Math.max(isHop2 ? 3.2 : 2.3, Math.min(5.6, dist * (isHop2 ? 0.42 : 0.30)));
    const curve = makeArc(pFrom, pTo, lift);

    const isBack = r.kind === "backward";
    const color = isFlatView
      ? (r.isTopSource ? 0x9aaab5 : 0xb4c2cb)
      : isHop2
        ? (isBack ? 0xffd66b : 0xff9f7a)
        : (isBack ? (r.isTopSource ? 0xf5b82e : 0xe3a832) : 0xe6654e);

    if (isHop2 || isFlatView) {
      const pts = curve.getPoints(32);
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const line = new THREE.Line(
        geo,
        new THREE.LineDashedMaterial({
          color,
          dashSize: isFlatView ? 0.32 : 0.44,
          gapSize: isFlatView ? 0.28 : 0.22,
          transparent: true,
          opacity: isFlatView ? 0.78 : 0.90,
        }),
      );
      line.computeLineDistances();
      this.traceGroup.add(line);

      if (!isFlatView) {
        const bead = new THREE.Mesh(
          new THREE.SphereGeometry(0.14, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
        );
        this.traceGroup.add(bead);
        this.beads.push({ mesh: bead, curve, phase: (r.fromId % 5) * 0.2, speed: 0.35 });
      }
    } else {
      const radius = r.isTopSource ? 0.13 : 0.085;
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, radius, 8, false),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: r.isTopSource ? 0.92 : 0.74,
        }),
      );
      this.traceGroup.add(tube);

      const glow = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, radius * 2.1, 8, false),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: r.isTopSource ? 0.24 : 0.12,
          depthWrite: false,
        }),
      );
      this.traceGroup.add(glow);

      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(r.isTopSource ? 0.21 : 0.15, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0xfff8dc }),
      );
      this.traceGroup.add(bead);
      this.beads.push({ mesh: bead, curve, phase: (r.fromId % 7) * 0.14, speed: 0.42 });
    }

    // Store midpoint label — rendered ONLY if primary or hovered (prevents 8-sticker pileups!)
    const mid = curve.getPoint(0.5);
    mid.y += 0.38;
    const hopTag = isFlatView
      ? `<span class="hop-tag" style="background:#dde6eb;color:#314954">FLAT 1-HOP</span> `
      : isHop2
        ? `<span class="hop-tag">HOP ${r.hop}</span> `
        : "";
    this.ribbonLabels.push({
      pos: mid,
      fromId: r.fromId,
      toId: r.toId,
      isPrimary,
      html: `<div class="pin pin-time ${isFlatView ? "" : isBack ? "pin-gold" : "pin-coral"}">${hopTag}${fmtShort(r.contactT)} · ${fmtDuration(r.durationS)}</div>`,
    });
  }

  private _addAvertedArc(e: InfectedEdge, characters: CharacterLayer): void {
    const pFrom = characters.getWorldPos(e.from, 1.35);
    const pTo   = characters.getWorldPos(e.to, 1.35);
    if (!pFrom || !pTo) return;

    const dist = pFrom.distanceTo(pTo);
    const lift = Math.max(2.2, Math.min(4.6, dist * 0.3));
    const curve = makeArc(pFrom, pTo, lift);
    const pts = curve.getPoints(32);

    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineDashedMaterial({
      color: 0xff6b6b,
      dashSize: 0.45,
      gapSize: 0.32,
      transparent: true,
      opacity: 0.65,
    });
    const line = new THREE.Line(geo, mat);
    line.computeLineDistances();
    this.avertedGroup.add(line);

    const peak = curve.getPoint(0.5);
    peak.y += 0.25;
    this.avertedLabels.push({
      pos: peak,
      html: `<div class="pin pin-averted"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L4 5v6c0 5.5 3.4 10.6 8 12 4.6-1.4 8-6.5 8-12V5l-8-3zm-1.2 13.5l-3.3-3.3 1.4-1.4 1.9 1.9 4.3-4.3 1.4 1.4-5.7 5.7z"/></svg>AVERTED</div>`,
    });
  }

  private _addTrueChainArc(e: InfectedEdge, characters: CharacterLayer): void {
    const pFrom = characters.getWorldPos(e.from, 1.15);
    const pTo   = characters.getWorldPos(e.to, 1.15);
    if (!pFrom || !pTo) return;

    const dist = pFrom.distanceTo(pTo);
    const curve = makeArc(pFrom, pTo, Math.max(1.8, Math.min(4.0, dist * 0.26)));
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 22, 0.08, 6, false),
      new THREE.MeshBasicMaterial({ color: 0xff5a5f, transparent: true, opacity: 0.85 }),
    );
    this.avertedGroup.add(tube);
  }

  /** Animate travelling beads along active Relate Trace ribbons. */
  animate(timeSec: number): void {
    for (const b of this.beads) {
      const u = (timeSec * b.speed + b.phase) % 1;
      b.mesh.position.copy(b.curve.getPoint(u));
    }
  }

  /** Project all high-signal floating HTML pins into the overlay container. */
  renderLabels(
    container: HTMLElement,
    camera: THREE.Camera,
    width: number,
    height: number,
    state: GameState,
    ward: Ward,
    characters: CharacterLayer,
    quarantineCenter: THREE.Vector3,
    hoveredId: number | null,
  ): void {
    const pins: { x: number; y: number; cls: string; attrs: string; inner: string; priority: number }[] = [];

    const project = (wp: THREE.Vector3) => {
      const p = wp.clone().project(camera);
      return {
        x: Math.round((p.x * 0.5 + 0.5) * width),
        y: Math.round((-p.y * 0.5 + 0.5) * height),
        behind: p.z > 1,
      };
    };

    const labeledIds = new Set<number>();
    const tr = state.traceOverlay;
    const isFlatView = tr?.viewMode === "flat";

    // 1. Trace Suspect / Multi-Case Hub badge (no spoiler on single-case traces!)
    if (tr) {
      const highlightId = isFlatView ? (tr.flatTopDecoyId ?? null) : tr.topSourceId;
      if (highlightId !== null && ward.byId.has(highlightId)) {
        const wp = characters.getWorldPos(highlightId, 2.05);
        if (wp) {
          const p = project(wp);
          if (!p.behind) {
            const person = ward.byId.get(highlightId)!;
            const cases = tr.topSourceCases;
            let badgeText: string;
            let badgeCls = "pin-source";
            if (isFlatView) {
              const r0 = tr.flatRibbons?.[0];
              badgeText = `FLAT #1 · ${personName(person)} (${r0 ? fmtDuration(r0.durationS) : "recent"})`;
              badgeCls = "pin-time";
            } else if (cases >= 2) {
              badgeText = `MULTI-CASE HUB · ${personName(person)} (${cases} cases)`;
            } else {
              const r0 = tr.ribbons.find(r => r.fromId === highlightId);
              badgeText = `TOP SUSPECT · ${personName(person)}${r0 ? ` · ${fmtDuration(r0.durationS)}` : ""}`;
            }
            pins.push({
              x: p.x, y: p.y, cls: "scene-pin scene-pin-clickable", attrs: `data-person-id="${highlightId}"`, priority: 1,
              inner: `<div class="pin ${badgeCls}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>${badgeText}</div>`,
            });
            labeledIds.add(highlightId);
          }
        }
      }
    }

    for (const [id] of state.detected) {
      if (labeledIds.has(id)) continue;
      const wp = characters.getWorldPos(id, 1.95);
      if (!wp) continue;
      const p = project(wp);
      if (!p.behind) {
        const person = ward.byId.get(id)!;
        pins.push({
          x: p.x, y: p.y, cls: "scene-pin scene-pin-clickable", attrs: `data-person-id="${id}"`, priority: 1,
          inner: `<div class="pin pin-positive">POSITIVE · ${personName(person)}</div>`,
        });
        labeledIds.add(id);
      }
    }

    for (const [id] of state.feverAlerts) {
      if (labeledIds.has(id)) continue;
      const wp = characters.getWorldPos(id, 1.95);
      if (!wp) continue;
      const p = project(wp);
      if (!p.behind) {
        const person = ward.byId.get(id)!;
        pins.push({
          x: p.x, y: p.y, cls: "scene-pin scene-pin-clickable", attrs: `data-person-id="${id}"`, priority: 1,
          inner: `<div class="pin pin-incubating">FEVER? · ${personName(person)}</div>`,
        });
        labeledIds.add(id);
      }
    }

    for (const [id, rec] of state.swabbed) {
      if (labeledIds.has(id)) continue;
      const wp = characters.getWorldPos(id, 1.9);
      if (!wp) continue;
      const p = project(wp);
      if (!p.behind) {
        const person = ward.byId.get(id)!;
        const cls =
          rec.status === "clean"      ? "pin-clean" :
          rec.status === "incubating" ? "pin-incubating" :
                                        "pin-positive";
        const tag =
          rec.status === "clean"      ? "CLEAN" :
          rec.status === "incubating" ? "INCUBATING" :
                                        "CONTAGIOUS";
        pins.push({
          x: p.x, y: p.y, cls: "scene-pin scene-pin-clickable", attrs: `data-person-id="${id}"`, priority: 2,
          inner: `<div class="pin ${cls}">${tag} · ${personName(person)}</div>`,
        });
        labeledIds.add(id);
      }
    }

    // 2. Cypher Explorer query-hit badges (capped to top 8)
    let qShown = 0;
    for (const id of state.queryHighlights) {
      if (labeledIds.has(id) || qShown >= 8) continue;
      const wp = characters.getWorldPos(id, 1.95);
      if (!wp) continue;
      const p = project(wp);
      if (!p.behind) {
        const person = ward.byId.get(id)!;
        pins.push({
          x: p.x, y: p.y, cls: "scene-pin scene-pin-clickable", attrs: `data-person-id="${id}"`, priority: 2,
          inner: `<div class="pin pin-query"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>${personLabel(person)}</div>`,
        });
        labeledIds.add(id);
        qShown++;
      }
    }

    // 3. Quarantine padlock badge
    const activeQ = [...state.quarantined.values()].filter(t => t <= state.viewT).length;
    if (activeQ > 0) {
      const p = project(quarantineCenter.clone().add(new THREE.Vector3(0, 3.65, 0)));
      if (!p.behind) {
        pins.push({
          x: p.x, y: p.y, cls: "scene-pin", attrs: "", priority: 2,
          inner: `<div class="pin pin-lock"><svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M18 10h-1V7a5 5 0 00-10 0v3H6a2 2 0 00-2 2v8a2 2 0 002 2h12a2 2 0 002-2v-8a2 2 0 00-2-2zm-8-3a3 3 0 016 0v3h-6V7z"/></svg>ISOLATION (${activeQ})</div>`,
        });
      }
    }

    // 4. Decluttered ribbon labels: show ONLY ribbons touching hoveredId, or max 2 primary ribbons!
    let shownLabels = 0;
    for (const rl of this.ribbonLabels) {
      const touchesHover = hoveredId !== null && (rl.fromId === hoveredId || rl.toId === hoveredId);
      if (!touchesHover && (!rl.isPrimary || shownLabels >= 2)) continue;
      const p = project(rl.pos);
      if (!p.behind) {
        pins.push({ x: p.x, y: p.y, cls: "scene-pin", attrs: "", priority: 3, inner: rl.html });
        shownLabels++;
      }
    }
    const shownAverted = this.avertedLabels.slice(-6);
    for (const al of shownAverted) {
      const p = project(al.pos);
      if (!p.behind) {
        pins.push({ x: p.x, y: p.y, cls: "scene-pin", attrs: "", priority: 3, inner: al.html });
      }
    }

    // 5. Hovered character tooltip (shows memorable name + Cypher #id)
    if (hoveredId !== null) {
      const yOff = labeledIds.has(hoveredId) ? 2.85 : 2.15;
      const wp = characters.getWorldPos(hoveredId, yOff);
      if (wp) {
        const p = project(wp);
        if (!p.behind) {
          const person = ward.byId.get(hoveredId)!;
          const actionHint =
            state.activeTool === "swab"       ? " · Click to Swab" :
            state.activeTool === "quarantine" ? " · Click to Quarantine" :
            state.activeTool === "trace"      ? " · Click to Graph Trace" :
                                                "";
          if (!labeledIds.has(hoveredId) || actionHint) {
            pins.push({
              x: p.x, y: p.y, cls: "scene-pin scene-pin-hover", attrs: "", priority: 4,
              inner: `<div class="pin pin-hover">${personLabel(person)}${actionHint}</div>`,
            });
          }
        }
      }
    }

    // Greedy vertical de-overlap so floating pills never stack directly on top of each other
    const placed: { x: number; y: number }[] = [];
    for (const pin of pins) {
      let py = pin.y;
      for (let guard = 0; guard < 5; guard++) {
        const hit = placed.find(o => Math.abs(o.x - pin.x) < 134 && Math.abs(o.y - py) < 26);
        if (!hit) break;
        py = hit.y - 28;
      }
      pin.y = Math.max(84, py);
      placed.push({ x: pin.x, y: pin.y });
    }

    const nextHtml = pins
      .map(p => `<div class="${p.cls}" ${p.attrs} style="left:${p.x}px;top:${p.y}px">${p.inner}</div>`)
      .join("");
    if (nextHtml !== this.lastPinsHtml) {
      this.lastPinsHtml = nextHtml;
      container.innerHTML = nextHtml;
    }
  }

  dispose(): void {
    disposeGroup(this.contactGroup);
    disposeGroup(this.traceGroup);
    disposeGroup(this.avertedGroup);
  }
}
