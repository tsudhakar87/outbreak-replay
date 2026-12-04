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

const BG_HOSPITAL = 0xe4ede9;
const HERO_CAM_POS = new THREE.Vector3(-17.5, 33.5, 36.5);
const HERO_CAM_TGT = new THREE.Vector3(0, 0, 1.4);

interface IntroDroplet {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  delay: number;
}

interface IntroState {
  active: boolean;
  elapsed: number;
  nurseId: number;
  nursePos: THREE.Vector3;
  modalRevealed: boolean;
  onRevealModal: () => void;
  fxGroup: THREE.Group;
  droplets: IntroDroplet[];
  rings: THREE.Mesh[];
}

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
  private lastRenderPerf = 0;
  private lastInteractionPerf = performance.now();
  private viewW = 1280;
  private viewH = 720;
  private disposed = false;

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
  private intro: IntroState | null = null;
  private fpsEma = 60;
  private contextLost = false;

  onPersonClick: ((id: number) => void) | null = null;
  onBackgroundClick: (() => void) | null = null;
  onContextLost: ((lost: boolean) => void) | null = null;

  constructor(mount: HTMLElement, ward: Ward) {
    this.mount = mount;
    this.ward = ward;
    this.choreo = buildChoreography(ward);

    // Renderer with crisp daylight tone mapping & soft shadows (default powerPreference avoids pegging discrete GPUs)
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "default" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setClearColor(BG_HOSPITAL);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.cssText = "width:100%;height:100%;display:block;";
    this.renderer.domElement.addEventListener("webglcontextlost", this._onContextLost, false);
    this.renderer.domElement.addEventListener("webglcontextrestored", this._onContextRestored, false);
    mount.appendChild(this.renderer.domElement);

    // Scene
    this.scene = new THREE.Scene();

    // Camera — narrow FOV gives crisp tabletop isometric diorama framing
    const w = mount.clientWidth || 1280;
    const h = mount.clientHeight || 720;
    this.viewW = w;
    this.viewH = h;
    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.5, 220);
    this.camera.position.copy(HERO_CAM_POS);
    this.camera.lookAt(HERO_CAM_TGT);

    // Smooth OrbitControls (zoom, pan, gentle angle tilt)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(HERO_CAM_TGT);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 18;
    this.controls.maxDistance = 68;
    this.controls.minPolarAngle = Math.PI * 0.14;
    this.controls.maxPolarAngle = Math.PI * 0.42;
    this.controls.addEventListener("change", this._onCameraInteraction);

    // Bright sunlit hospital daylight 3-point studio lighting
    const hemi = new THREE.HemisphereLight(0xfffdf8, 0xc3d6ce, 1.08);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff4e2, 1.24);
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

    // Soft cool skylight fill so shadows stay crisp clinical teal-grey
    const fill = new THREE.DirectionalLight(0xb2d8e4, 0.42);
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
    document.addEventListener("visibilitychange", this._onVisibilityChange);
    this.ro = new ResizeObserver(() => this._resize());
    this.ro.observe(mount);
    this._resize();

    // Seed initial idle poses so the ward looks alive immediately on load
    const initFrame = computeWardFrame(ward, this.choreo, this.idleTime, new Map(), new Set());
    this.characters.setTargets(initFrame.poses, new Map(), true);

    if (!document.hidden) {
      this._startLoop();
    }
  }

  /**
   * Play the opening cinematic sequence:
   *   0.0–1.45 s: Tight close-up on a nurse coughing (head/arm cough pose + aerosol droplets + contagion rings)
   *   1.45–2.95 s: Smooth zoom-out to full sunlit hospital overview as staff & patients zip around sped-up
   *   2.75 s+: Invokes onRevealModal() to smoothly fade in the Cases modal over the bustling ward
   */
  playOpeningIntro(onRevealModal: () => void): void {
    this.skipIntro(false);
    // Pick the most unobstructed Nurse in the open ward corridor so her face & cough read clearly
    const initFrame = computeWardFrame(this.ward, this.choreo, this.idleTime, new Map(), new Set());
    const nurses = this.ward.people.filter(p => p.role === "NUR" && initFrame.poses.has(p.id));
    let nurseId = nurses[0]?.id ?? this.ward.people[0].id;
    let bestScore = -Infinity;
    for (const n of nurses) {
      const np = initFrame.poses.get(n.id)!;
      let minDist = 99;
      for (const [oid, op] of initFrame.poses) {
        if (oid === n.id) continue;
        const d = Math.hypot(op.x - np.x, op.z - np.z);
        if (d < minDist) minDist = d;
      }
      // Prefer open floor (z > -2) and high clearance from neighbors
      const score = minDist * 3 - Math.abs(np.x + 2) * 0.25 - Math.abs(np.z - 2) * 0.25;
      if (score > bestScore) { bestScore = score; nurseId = n.id; }
    }
    const pose = initFrame.poses.get(nurseId);
    const nursePos = pose ? new THREE.Vector3(pose.x, 0, pose.z) : new THREE.Vector3(-4, 0, 1);
    if (pose) {
      // Face her toward the intro camera (-3.2, +5.2) so her face, cap & cough pose shine!
      initFrame.poses.set(nurseId, { ...pose, facing: Math.atan2(-3.2, 5.2) });
    }

    // Snap characters so the nurse is immediately framed
    this.characters.setTargets(initFrame.poses, new Map([[nurseId, "positive"]]), true);
    this.controls.enabled = false;

    const fxGroup = new THREE.Group();
    const dropGeo = new THREE.IcosahedronGeometry(0.085, 0);
    const droplets: IntroDroplet[] = [];
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xc9373d : 0xf07c74, transparent: true, opacity: 0 });
      const mesh = new THREE.Mesh(dropGeo, mat);
      mesh.visible = false;
      fxGroup.add(mesh);
      const angle = (i - 3.5) * 0.24;
      droplets.push({
        mesh,
        vel: new THREE.Vector3(Math.sin(angle) * 1.45, 0.35 + (i % 3) * 0.22, Math.cos(angle) * 1.65),
        delay: (i % 4) * 0.04,
      });
    }

    const ringGeo = new THREE.RingGeometry(0.45, 0.62, 28);
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xc9373d,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const rMesh = new THREE.Mesh(ringGeo, rMat);
      rMesh.rotation.x = -Math.PI / 2;
      rMesh.position.set(nursePos.x, 0.08, nursePos.z);
      fxGroup.add(rMesh);
      rings.push(rMesh);
    }
    this.scene.add(fxGroup);

    this.intro = {
      active: true,
      elapsed: 0,
      nurseId,
      nursePos,
      modalRevealed: false,
      onRevealModal,
      fxGroup,
      droplets,
      rings,
    };

    // Start tightly framed on the nurse
    this.camera.position.set(nursePos.x - 3.2, 3.6, nursePos.z + 5.2);
    this.controls.target.set(nursePos.x, 0.95, nursePos.z);
    this.camera.lookAt(this.controls.target);
  }

  /** Immediately end the opening cinematic, reset camera to hero overview, and reveal modal if pending. */
  skipIntro(triggerModal = true): void {
    if (!this.intro) return;
    const { fxGroup, onRevealModal, modalRevealed } = this.intro;
    this.scene.remove(fxGroup);
    fxGroup.traverse(o => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.characters.setCoughing(null, 0);
    this.pinsEl.innerHTML = "";
    this.controls.enabled = true;
    this.intro = null;
    this.resetCamera();
    if (triggerModal && !modalRevealed) {
      onRevealModal();
    }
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
    this.lastInteractionPerf = performance.now();
    this.state = state;
    if (state) {
      this.sandboxPicking = false;
      this.skipIntro(false);
    }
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
    this.camera.position.copy(HERO_CAM_POS);
    this.controls.target.copy(HERO_CAM_TGT);
    this.controls.update();
  }

  private _startLoop(): void {
    if (this.disposed || this.raf !== 0) return;
    this.lastPerf = performance.now();
    this.lastRenderPerf = 0;
    this.raf = requestAnimationFrame(this._animate);
  }

  private _stopLoop(): void {
    if (this.raf !== 0) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  private _onVisibilityChange = (): void => {
    if (document.hidden) {
      this._stopLoop();
    } else {
      this._startLoop();
    }
  };

  private _onCameraInteraction = (): void => {
    this.lastInteractionPerf = performance.now();
  };

  private _animate = (): void => {
    if (this.disposed || document.hidden) {
      this.raf = 0;
      return;
    }
    this.raf = requestAnimationFrame(this._animate);
    const now = performance.now();

    // Frame pacing: cap at ~60 fps active (avoids 120 Hz ProMotion over-rendering)
    // and ~30 fps when paused/idle behind modals without recent camera/pointer interaction.
    const recentlyInteracted = now - this.lastInteractionPerf < 600;
    const isActiveMotion = Boolean(this.intro?.active) || recentlyInteracted || Boolean(this.state && !this.state.paused);
    const minFrameMs = isActiveMotion ? 15.5 : 32;
    if (this.lastRenderPerf > 0 && now - this.lastRenderPerf < minFrameMs) {
      return;
    }
    this.lastRenderPerf = now;

    const dt = Math.min(0.05, (now - this.lastPerf) / 1000);
    const rawDt = (now - this.lastPerf) / 1000;
    this.lastPerf = now;
    if (rawDt > 0.001 && rawDt < 1.0) {
      this.fpsEma = this.fpsEma * 0.9 + (1 / rawDt) * 0.1;
    }
    if (this.contextLost) return;
    const timeSec = now / 1000;

    if (this.intro && this.intro.active) {
      const intro = this.intro;
      intro.elapsed += dt;
      const el = intro.elapsed;
      const easeInOut = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

      const closePos = new THREE.Vector3(intro.nursePos.x - 3.2, 3.6, intro.nursePos.z + 5.2);
      const closeTgt = new THREE.Vector3(intro.nursePos.x, 0.95, intro.nursePos.z);

      if (el < 1.45) {
        // Beat 1: Tight close-up on the Nurse coughing twice!
        const pulse1 = Math.max(0, 1 - Math.abs(el - 0.35) / 0.22);
        const pulse2 = Math.max(0, 1 - Math.abs(el - 0.95) / 0.22);
        const coughAmt = Math.max(pulse1, pulse2);
        this.characters.setCoughing(intro.nurseId, coughAmt);

        // Animate aerosol droplets bursting from her mouth on each cough
        const activeBurst = el < 0.72 ? el - 0.22 : el - 0.82;
        for (const d of intro.droplets) {
          const bt = activeBurst - d.delay;
          if (bt > 0 && bt < 0.55) {
            d.mesh.visible = true;
            d.mesh.position.set(
              intro.nursePos.x + d.vel.x * bt,
              1.18 + d.vel.y * bt - 0.65 * bt * bt,
              intro.nursePos.z + 0.18 + d.vel.z * bt,
            );
            d.mesh.scale.setScalar(1 + bt * 1.4);
            (d.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 * (1 - bt / 0.55));
          } else {
            d.mesh.visible = false;
          }
        }
        // Expanding floor contagion rings
        intro.rings.forEach((ring, idx) => {
          const rt = el - (idx === 0 ? 0.24 : 0.84);
          if (rt > 0 && rt < 0.9) {
            ring.visible = true;
            ring.scale.setScalar(1 + rt * 4.2);
            (ring.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.65 * (1 - rt / 0.9));
          } else {
            ring.visible = false;
          }
        });

        // Subtle push-in during close-up
        const drift = Math.min(1, el / 1.45);
        this.camera.position.set(closePos.x + drift * 0.35, closePos.y - drift * 0.18, closePos.z - drift * 0.35);
        this.controls.target.copy(closeTgt);
        this.camera.lookAt(closeTgt);

        // Project sharp clinical "COUGH" tag next to her
        const wp = new THREE.Vector3(intro.nursePos.x, 1.85, intro.nursePos.z).project(this.camera);
        if (wp.z <= 1 && el >= 0.2) {
          const px = Math.round((wp.x * 0.5 + 0.5) * this.viewW);
          const py = Math.round((-wp.y * 0.5 + 0.5) * this.viewH);
          this.pinsEl.innerHTML = `<div class="scene-pin" style="left:${px}px;top:${py}px"><div class="pin pin-positive">∗ COUGH · NURSE #${intro.nurseId}</div></div>`;
        }
      } else {
        // Beat 2: Smooth zoom-out to full sunlit hospital + SPED-UP walking polys!
        this.characters.setCoughing(null, 0);
        for (const d of intro.droplets) d.mesh.visible = false;
        for (const r of intro.rings) r.visible = false;
        if (this.pinsEl.innerHTML !== "") this.pinsEl.innerHTML = "";

        const zoomU = Math.min(1, (el - 1.45) / 1.5);
        const k = easeInOut(zoomU);
        this.camera.position.lerpVectors(closePos, HERO_CAM_POS, k);
        this.controls.target.lerpVectors(closeTgt, HERO_CAM_TGT, k);
        this.camera.lookAt(this.controls.target);

        // Sped-up time-lapse choreography (~1600 sim-s / real-s) so polys visibly hustle around!
        this.idleTime = 178_000 + (((this.idleTime - 178_000) + dt * 1_600) % 16_000);
        const f = computeWardFrame(this.ward, this.choreo, this.idleTime, new Map(), new Set());
        this.characters.setTargets(f.poses, new Map(), false);

        // Beat 3: Smoothly fade in Cases modal as camera settles
        if (el >= 2.75 && !intro.modalRevealed) {
          intro.modalRevealed = true;
          intro.onRevealModal();
        }
        if (el >= 3.15) {
          this.skipIntro(false);
        }
      }
      this.diorama.setQuarantineActive(false, timeSec);
    } else if (!this.state) {
      // Gentle lively ambient playback behind Mission Select
      const tShow = this.sandboxPicking
        ? this.sandboxTime
        : 178_000 + (((this.idleTime - 178_000) + dt * 900) % 16_000);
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
    if (!this.intro) this.controls.update();
    this.renderer.render(this.scene, this.camera);

    if (this.state) {
      this.overlays.renderLabels(
        this.pinsEl,
        this.camera,
        this.viewW,
        this.viewH,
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
            const x = Math.round((p.x * 0.5 + 0.5) * this.viewW);
            const y = Math.round((-p.y * 0.5 + 0.5) * this.viewH);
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
    this.lastInteractionPerf = performance.now();
    const hit = this._pickPerson(e);
    this.hoveredId = hit;
    this.characters.setHover(hit);
    this.renderer.domElement.style.cursor =
      hit !== null ? "pointer" : (this.state?.activeTool || this.sandboxPicking) ? "crosshair" : "grab";
  };

  private _onClick = (e: MouseEvent): void => {
    this.lastInteractionPerf = performance.now();
    const hit = this._pickPerson(e);
    if (hit !== null) {
      this.characters.setSelected(hit);
      this.onPersonClick?.(hit);
    } else {
      this.characters.setSelected(null);
      this.onBackgroundClick?.();
    }
  };

  getFps(): number {
    return Math.round(this.fpsEma);
  }

  private _onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.onContextLost?.(true);
  };

  private _onContextRestored = (): void => {
    this.contextLost = false;
    this.onContextLost?.(false);
  };

  private _resize(): void {
    const w = this.mount.clientWidth || 1280;
    const h = this.mount.clientHeight || 720;
    this.viewW = w;
    this.viewH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  dispose(): void {
    this.disposed = true;
    this._stopLoop();
    document.removeEventListener("visibilitychange", this._onVisibilityChange);
    this.controls.removeEventListener("change", this._onCameraInteraction);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("pointermove", this._onPointerMove);
    this.renderer.domElement.removeEventListener("click", this._onClick);
    this.renderer.domElement.removeEventListener("webglcontextlost", this._onContextLost);
    this.renderer.domElement.removeEventListener("webglcontextrestored", this._onContextRestored);
    this.ro.disconnect();
    this.characters.dispose();
    this.overlays.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.pinsEl.remove();
  }
}
