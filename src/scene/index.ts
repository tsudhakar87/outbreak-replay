/**
 * scene/index.ts — Isometric Three.js WardScene orchestrator.
 *
 * Brings together:
 *   - Warm sunlit studio lighting + soft PCF shadows on deep-navy backdrop
 *   - Isometric-feel perspective camera (FOV 32°) with smooth OrbitControls
 *   - WardDiorama + CharacterLayer + OverlayLayer
 *   - Responsive hover/click raycasting against characters
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { buildChoreography, computeWardFrame, type WardChoreography } from "../choreography.js";
import { buildWardDiorama, type WardDiorama } from "./wardGeometry.js";
import { CharacterLayer, type HighlightKind } from "./characters.js";
import { OverlayLayer } from "./overlays.js";
import type { GameState, Ward } from "../types.js";

const BG_NAVY = 0x131d33;

export class WardScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private mount: HTMLElement;
  private pinsEl: HTMLDivElement;
  private ro: ResizeObserver;
  private raf = 0;
  private lastPerf = performance.now();

  private diorama: WardDiorama;
  private characters: CharacterLayer;
  private overlays: OverlayLayer;
  private choreo: WardChoreography;
  private ward: Ward;

  private state: GameState | null = null;
  private hoveredId: number | null = null;
  private sandboxPicking = false;
  private sandboxTime = 178_000;
  private idleTime = 180_000; // ambient background playback during mission select

  onPersonClick: ((id: number) => void) | null = null;
  onBackgroundClick: (() => void) | null = null;

  constructor(mount: HTMLElement, ward: Ward) {
    this.mount = mount;
    this.ward = ward;
    this.choreo = buildChoreography(ward);

    // Renderer with warm tone mapping & soft shadows
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(BG_NAVY);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.cssText = "width:100%;height:100%;display:block;";
    mount.appendChild(this.renderer.domElement);

    // Scene
    this.scene = new THREE.Scene();

    // Camera — narrow FOV gives crisp tabletop isometric diorama framing
    const w = mount.clientWidth || 1280;
    const h = mount.clientHeight || 720;
    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.5, 220);
    this.camera.position.set(-17.5, 33.5, 36.5);
    this.camera.lookAt(0, 0, 1.4);

    // Smooth OrbitControls (zoom, pan, gentle angle tilt)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 1.4);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 18;
    this.controls.maxDistance = 68;
    this.controls.minPolarAngle = Math.PI * 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.42;

    // Warm sunlit 3-point studio lighting
    const hemi = new THREE.HemisphereLight(0xfff5e4, 0x263554, 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffefd2, 1.35);
    sun.position.set(16, 30, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 75;
    sun.shadow.camera.left = -22;
    sun.shadow.camera.right = 22;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    // Cool sky fill so shadows stay soft indigo instead of muddy black
    const fill = new THREE.DirectionalLight(0x88b4e6, 0.42);
    fill.position.set(-18, 16, -12);
    this.scene.add(fill);

    // Build diorama, actors & overlays
    this.diorama = buildWardDiorama();
    this.characters = new CharacterLayer(ward.people);
    this.overlays = new OverlayLayer();
    this.scene.add(this.diorama.group, this.characters.group, this.overlays.group);

    // HTML pin projection container (delegates clicks on high-signal person badges)
    this.pinsEl = document.createElement("div");
    this.pinsEl.className = "scene-pins";
    this.pinsEl.addEventListener("click", (e) => {
      const pinEl = (e.target as HTMLElement).closest<HTMLElement>("[data-person-id]");
      if (!pinEl) return;
      e.stopPropagation();
      const id = Number(pinEl.dataset.personId);
      if (!Number.isNaN(id)) {
        this.characters.setSelected(id);
        this.onPersonClick?.(id);
      }
    });
    mount.appendChild(this.pinsEl);

    // Events
    this.renderer.domElement.addEventListener("pointermove", this._onPointerMove);
    this.renderer.domElement.addEventListener("click", this._onClick);
    this.ro = new ResizeObserver(() => this._resize());
    this.ro.observe(mount);
    this._resize();

    // Seed initial idle poses so the ward looks alive immediately on load
    const initFrame = computeWardFrame(ward, this.choreo, this.idleTime, new Map(), new Set());
    this.characters.setTargets(initFrame.poses, new Map(), true);

    this._animate();
  }

  /** Enable or disable Custom Patient Zero picking mode on the live 3D ward. */
  setSandboxPicking(active: boolean, previewT = 178_000): void {
    this.sandboxPicking = active;
    this.sandboxTime = previewT;
    if (active) {
      this.state = null;
      this.overlays.clear();
      const f = computeWardFrame(this.ward, this.choreo, previewT, new Map(), new Set());
      this.characters.setTargets(f.poses, new Map(), true);
      this.diorama.setQuarantineActive(false, performance.now() / 1000);
    } else if (!this.state) {
      this.overlays.clear();
      this.pinsEl.innerHTML = "";
    }
  }

  /** Sync 3D ward to the current GameState (snap=true on mission start or big scrubs). */
  sync(state: GameState | null, snap = false): void {
    this.state = state;
    if (state) this.sandboxPicking = false;
    if (!state) {
      this.overlays.clear();
      if (!this.sandboxPicking) this.pinsEl.innerHTML = "";
      return;
    }

    // Pin clinically relevant, traced, and Cypher-query-highlighted people
    const pinned = new Set<number>([
      ...state.detected.keys(),
      ...state.feverAlerts.keys(),
      ...state.swabbed.keys(),
      ...state.quarantined.keys(),
      ...state.queryHighlights,
      ...(state.traceOverlay ? [state.traceOverlay.anchorId] : []),
      ...(state.traceOverlay?.ribbons.flatMap(r => [r.fromId, r.toId]) ?? []),
    ]);

    const frame = computeWardFrame(this.ward, this.choreo, state.viewT, state.quarantined, pinned);

    // Build clinical + Cypher highlight map
    const highlights = new Map<number, HighlightKind>();
    for (const id of state.queryHighlights) {
      highlights.set(id, "query-hit");
    }
    for (const [id] of state.feverAlerts) {
      highlights.set(id, "incubating");
    }
    for (const [id, rec] of state.swabbed) {
      highlights.set(id, rec.status === "clean" ? "clean" : rec.status === "incubating" ? "incubating" : "positive");
    }
    for (const [id] of state.detected) {
      highlights.set(id, "positive");
    }
    if (state.traceOverlay) {
      for (const r of state.traceOverlay.ribbons) {
        const target = r.kind === "backward" ? r.fromId : r.toId;
        if (r.isTopSource) {
          highlights.set(target, "likely-source");
        } else if (!highlights.has(target)) {
          highlights.set(target, "exposed");
        }
      }
    }
    for (const [id, qT] of state.quarantined) {
      if (qT <= state.viewT && !highlights.has(id)) {
        highlights.set(id, "quarantined");
      }
    }
    if (state.activeTool && !state.over) {
      const toolKind: HighlightKind =
        state.activeTool === "swab" ? "clean" :
        state.activeTool === "quarantine" ? "likely-source" :
        "exposed";
      for (const [id] of frame.poses) {
        if (!highlights.has(id)) {
          if (state.activeTool === "quarantine" && state.quarantined.has(id)) continue;
          if (state.activeTool === "swab" && state.detected.has(id)) continue;
          highlights.set(id, toolKind);
        }
      }
    }
    this.renderer.domElement.style.cursor = state.activeTool && !state.over ? "crosshair" : "";

    this.characters.setTargets(frame.poses, highlights, snap);
    this.overlays.sync(state, this.ward, this.characters, frame.activePairs, snap);
  }

  /** Smoothly reset camera to the hero isometric framing. */
  resetCamera(): void {
    this.camera.position.set(-17.5, 33.5, 36.5);
    this.controls.target.set(0, 0, 1.4);
    this.controls.update();
  }

  private _animate = (): void => {
    this.raf = requestAnimationFrame(this._animate);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastPerf) / 1000);
    this.lastPerf = now;
    const timeSec = now / 1000;

    if (!this.state) {
      const tShow = this.sandboxPicking
        ? this.sandboxTime
        : 178_000 + ((timeSec * 300) % 12_000);
      this.idleTime = tShow;
      const f = computeWardFrame(this.ward, this.choreo, tShow, new Map(), new Set());
      this.characters.setTargets(f.poses, new Map(), false);
      this.diorama.setQuarantineActive(false, timeSec);
    } else {
      const hasQ = [...this.state.quarantined.values()].some(t => t <= this.state!.viewT);
      this.diorama.setQuarantineActive(hasQ, timeSec);
      this.overlays.animate(timeSec);
    }

    this.characters.update(dt, timeSec);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (this.state) {
      this.overlays.renderLabels(
        this.pinsEl,
        this.camera,
        rect.width,
        rect.height,
        this.state,
        this.ward,
        this.characters,
        this.diorama.quarantineCenter,
        this.hoveredId,
      );
    } else if (this.sandboxPicking) {
      if (this.hoveredId !== null) {
        const wp = this.characters.getWorldPos(this.hoveredId, 2.2);
        const person = this.ward.byId.get(this.hoveredId);
        if (wp && person) {
          const p = wp.clone().project(this.camera);
          if (p.z <= 1) {
            const x = Math.round((p.x * 0.5 + 0.5) * rect.width);
            const y = Math.round((-p.y * 0.5 + 0.5) * rect.height);
            const roleName =
              person.role === "NUR" ? "Nurse" :
              person.role === "MED" ? "Doctor" :
              person.role === "PAT" ? "Patient" : "Admin";
            this.pinsEl.innerHTML =
              `<div class="scene-pin scene-pin-hover" style="left:${x}px;top:${y}px">` +
              `<div class="pin pin-positive">Infect ${roleName} #${person.id} as Patient Zero</div></div>`;
          }
        }
      } else if (this.pinsEl.innerHTML !== "") {
        this.pinsEl.innerHTML = "";
      }
    }
  };

  private _pickPerson(e: MouseEvent): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const visiblePicks = this.characters.pickMeshes.filter(m => m.parent?.visible);
    const hits = ray.intersectObjects(visiblePicks, false);
    if (!hits.length) return null;
    return (hits[0].object.userData.personId as number) ?? null;
  }

  private _onPointerMove = (e: PointerEvent): void => {
    const hit = this._pickPerson(e);
    this.hoveredId = hit;
    this.characters.setHover(hit);
    this.renderer.domElement.style.cursor =
      hit !== null ? "pointer" : (this.state?.activeTool || this.sandboxPicking) ? "crosshair" : "grab";
  };

  private _onClick = (e: MouseEvent): void => {
    const hit = this._pickPerson(e);
    if (hit !== null) {
      this.characters.setSelected(hit);
      this.onPersonClick?.(hit);
    } else {
      this.characters.setSelected(null);
      this.onBackgroundClick?.();
    }
  };

  private _resize(): void {
    const w = this.mount.clientWidth || 1280;
    const h = this.mount.clientHeight || 720;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("pointermove", this._onPointerMove);
    this.renderer.domElement.removeEventListener("click", this._onClick);
    this.ro.disconnect();
    this.characters.dispose();
    this.overlays.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.pinsEl.remove();
  }
}
