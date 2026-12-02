/**
 * scene.ts — 3D hospital ward graph (Three.js).
 *
 * Top-down view of a stylised ward floor plan:
 *   - Blueprint-style room outlines for patient rooms, nurse station, doctors lounge
 *   - Person pillars placed in their real ward zone (NUR at station, PAT in rooms…)
 *   - CatmullRom arcs for contact events between people
 *   - Glowing gold tube strings for the player's theory
 *   - OrbitControls: tilt/zoom/pan
 */

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { revealed, visibleContacts } from "./game.js";
import type { Contact, GameState, Ward } from "./types.js";

// ─── Palette ──────────────────────────────────────────────────────────────────

const ROLE_HEX: Record<string, number> = {
  NUR: 0x7ee0c3, MED: 0xc4a7ff, PAT: 0x6cb6ff, ADM: 0xf2cc60,
};
const BG_COLOR   = 0x060a11;
const FLOOR_COL  = 0x0a1520;
const ROOM_LINE  = 0x1e4060;
const ARC_IN     = 0x4ca8e0;
const ARC_OUT    = 0x1a2e40;
const STR_GOLD   = 0xffc65c;
const STR_TEAL   = 0x7ee0c3;
const STR_RED    = 0xff5d5d;

// ─── Ward layout ─────────────────────────────────────────────────────────────
//
//  World: x ∈ [-26,26], z ∈ [-22,22]
//
//  North patient rooms (z -12 to -22, 5 rooms across x -20..20)
//  Corridor              (z -12 to  12)
//  Nurse station zone    (x -26 to -18, z -12 to 0)  — northwest
//  Doctors lounge        (x  18 to  26, z -12 to 0)  — northeast
//  Admin desk            (x  18 to  26, z   0 to 12) — southeast
//

const ROOM_W  = 9;    // room width
const ROOM_D  = 10;   // room depth
const ROOM_ZC = -17;  // room center z
const ROOM_XS = [-18, -9, 0, 9, 18] as const; // 5 room x-centers

function zoneFor(role: string): { cx: number; cz: number; w: number; d: number } {
  switch (role) {
    case "NUR": return { cx: -22, cz: -6,  w: 7,  d: 10 };
    case "MED": return { cx:  22, cz: -6,  w: 7,  d: 10 };
    case "ADM": return { cx:  22, cz:  6,  w: 7,  d: 10 };
    default:    return { cx:   0, cz: -17, w: 36, d: 8  }; // PAT spread across rooms
  }
}

function personPosition(id: number, role: string, idx: number, total: number): THREE.Vector3 {
  if (role === "PAT") {
    // Distribute patients across the 5 rooms
    const room  = idx % 5;
    const inRow = Math.floor(idx / 5);
    const rows  = Math.ceil(total / 5);
    const jx    = ((id * 7 + 3) % 10 - 5) * 0.1;
    const jz    = ((id * 11 + 7) % 10 - 5) * 0.1;
    return new THREE.Vector3(
      ROOM_XS[room] + jx,
      0,
      ROOM_ZC - (inRow - rows / 2) * 2.4 + jz,
    );
  }
  const z     = zoneFor(role);
  const cols  = Math.max(1, Math.ceil(Math.sqrt(total)));
  const col   = idx % cols;
  const row   = Math.floor(idx / cols);
  const rows  = Math.ceil(total / cols);
  const jx    = ((id * 13 + 5) % 10 - 5) * 0.1;
  const jz    = ((id *  7 + 2) % 10 - 5) * 0.1;
  return new THREE.Vector3(
    z.cx - z.w / 2 + (col + 0.5) * (z.w / cols) + jx,
    0,
    z.cz - z.d / 2 + (row + 0.5) * (z.d / rows) + jz,
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function arcCurve(a: THREE.Vector3, b: THREE.Vector3, raise: number): THREE.CatmullRomCurve3 {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y += raise;
  return new THREE.CatmullRomCurve3([a.clone(), mid, b.clone()]);
}

function disposeMeshes(group: THREE.Group): void {
  group.traverse(obj => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
      (obj.geometry as THREE.BufferGeometry).dispose();
      if (Array.isArray(obj.material)) {
        obj.material.forEach(m => m.dispose());
      } else {
        (obj.material as THREE.Material).dispose();
      }
    }
  });
  group.clear();
}

// ─── Scene ───────────────────────────────────────────────────────────────────

export class Scene {
  private renderer: THREE.WebGLRenderer;
  private threeScene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raf = 0;

  // Per-person data (built from ward, stable across game events)
  private positions    = new Map<number, THREE.Vector3>();
  private personMeshes = new Map<number, THREE.Mesh>();
  private personGroup  = new THREE.Group();

  // Dynamic (rebuilt on draw)
  private arcGroup  = new THREE.Group();
  private strGroup  = new THREE.Group();

  // Click detection: arcs store their contact + midpoint for screen-distance test
  private arcIndex: { contact: Contact; mid: THREE.Vector3 }[] = [];

  // Animation: newly added persons scale up
  private growing = new Map<number, { start: number }>();

  private state: GameState | null = null;
  private ward:  Ward | null = null;
  private sel = { person: null as number | null, contact: null as Contact | null };
  private mount:      HTMLElement;
  private markersEl: HTMLDivElement;
  private ro: ResizeObserver;

  onPersonClick: ((id: number) => void) | null = null;
  onBarClick:    ((contact: Contact) => void) | null = null;

  constructor(mount: HTMLElement) {
    this.mount = mount;

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(BG_COLOR);
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.style.cssText = "width:100%;height:100%;display:block;";
    mount.appendChild(this.renderer.domElement);

    // Scene
    this.threeScene = new THREE.Scene();
    this.threeScene.fog = new THREE.FogExp2(BG_COLOR, 0.012);

    // Camera
    const { clientWidth: w, clientHeight: h } = mount;
    this.camera = new THREE.PerspectiveCamera(50, w / h || 1, 0.1, 500);
    this.camera.position.set(0, 38, 28);
    this.camera.lookAt(0, 0, 0);

    // Controls
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0);
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minDistance = 12;
    this.controls.maxDistance = 90;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    // Lighting
    this.threeScene.add(new THREE.AmbientLight(0x1a2535, 0.8));
    const sun = new THREE.DirectionalLight(0x8ab8d0, 0.5);
    sun.position.set(10, 30, 15);
    this.threeScene.add(sun);
    this.threeScene.add(new THREE.HemisphereLight(0x0d2040, 0x060a11, 0.4));

    // Nurse station accent light
    const nsLight = new THREE.PointLight(0x4ca8e0, 1.2, 18);
    nsLight.position.set(-22, 3, -6);
    this.threeScene.add(nsLight);

    // Groups
    this.threeScene.add(this.personGroup);
    this.threeScene.add(this.arcGroup);
    this.threeScene.add(this.strGroup);

    // Static ward geometry
    this._buildWard();

    // Markers overlay
    this.markersEl = document.createElement("div");
    this.markersEl.style.cssText = "position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;overflow:hidden;";
    mount.appendChild(this.markersEl);

    // Events
    this.renderer.domElement.addEventListener("click", this._onClick);
    this.renderer.domElement.addEventListener("mousemove", this._onMouseMove);
    this.ro = new ResizeObserver(() => this._resize());
    this.ro.observe(mount);
    this._resize();

    this._animate();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  draw(state: GameState, ward: Ward): void {
    this.state = state;
    this.ward  = ward;

    // Build positions map on first call
    if (this.positions.size === 0) this._buildPositions(ward);

    this._syncPersonMeshes(state, ward);
    this._syncArcs(state, ward);
    this._syncStrings(state);
  }

  startGrow(_pid: number, _contacts: Contact[], newPeople: number[]): void {
    const now = performance.now();
    for (const id of newPeople) this.growing.set(id, { start: now });
  }

  setSelection(person: number | null, contact: Contact | null): void {
    this.sel = { person, contact };
    if (this.state && this.ward) {
      this._syncPersonMeshes(this.state, this.ward);
      this._syncArcs(this.state, this.ward);
    }
  }

  private _updateMarkers(): void {
    if (!this.state) { this.markersEl.innerHTML = ""; return; }
    const state   = this.state;
    const rect    = this.renderer.domElement.getBoundingClientRect();
    const markers: string[] = [];

    const project = (worldPos: THREE.Vector3): { x: number; y: number; behind: boolean } => {
      const p = worldPos.clone().project(this.camera);
      return {
        x:      (p.x  *  0.5 + 0.5) * rect.width,
        y:      (-p.y *  0.5 + 0.5) * rect.height,
        behind: p.z > 1,
      };
    };

    // "OBSERVE →" badge above origin when nothing observed yet
    if (state.observed.size === 0) {
      const pos = this.positions.get(state.outbreak.origin);
      if (pos) {
        const { x, y, behind } = project(pos.clone().setY(pos.y + 3.5));
        if (!behind) {
          markers.push(`<div class="scene-marker marker-observe" style="left:${x}px;top:${y}px">↓ OBSERVE</div>`);
        }
      }
    }

    // "O — Observe" above selected unobserved person
    const selId = this.sel.person;
    if (selId !== null && !state.observed.has(selId) && state.budget.obs > 0) {
      const pos = this.positions.get(selId);
      if (pos) {
        const { x, y, behind } = project(pos.clone().setY(pos.y + 3.2));
        if (!behind) {
          markers.push(`<div class="scene-marker marker-action" style="left:${x}px;top:${y}px">O — Observe</div>`);
        }
      }
    }

    // "Click an arc" hint after first observation, before any string is pinned
    if (state.observed.size > 0 && state.strings.length === 0 && this.arcIndex.length > 0) {
      const { mid } = this.arcIndex[0];
      const { x, y, behind } = project(mid.clone().setY(mid.y + 0.5));
      if (!behind) {
        markers.push(`<div class="scene-marker marker-action" style="left:${x}px;top:${y}px">↓ click arc to pin</div>`);
      }
    }

    this.markersEl.innerHTML = markers.join("");
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("click", this._onClick);
    this.renderer.domElement.removeEventListener("mousemove", this._onMouseMove);
    this.ro.disconnect();
    disposeMeshes(this.arcGroup);
    disposeMeshes(this.strGroup);
    disposeMeshes(this.personGroup);
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.markersEl.remove();
  }

  // ── Ward geometry ──────────────────────────────────────────────────────────

  private _buildWard(): void {
    // Floor
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(56, 46),
      new THREE.MeshLambertMaterial({ color: FLOOR_COL }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.threeScene.add(floor);

    // Grid overlay
    const grid = new THREE.GridHelper(56, 28, 0x112233, 0x0d1e2e);
    grid.position.y = 0.02;
    this.threeScene.add(grid);

    const lines: number[] = [];
    const addBox = (cx: number, cz: number, w: number, d: number, open?: "front" | "back") => {
      const x0 = cx - w / 2, x1 = cx + w / 2;
      const z0 = cz - d / 2, z1 = cz + d / 2;
      const y  = 0.1;
      // Back wall
      if (open !== "back")  lines.push(x0, y, z0, x1, y, z0);
      // Front wall
      if (open !== "front") lines.push(x0, y, z1, x1, y, z1);
      // Left wall
      lines.push(x0, y, z0, x0, y, z1);
      // Right wall
      lines.push(x1, y, z0, x1, y, z1);
    };

    // 5 patient rooms (north side, open to corridor = open "front")
    for (const rx of ROOM_XS) addBox(rx, ROOM_ZC, ROOM_W, ROOM_D, "front");

    // Nurse station (northwest)
    addBox(-22, -6, 7, 10);
    // Doctors lounge (northeast)
    addBox(22, -6, 7, 10);
    // Admin desk (southeast)
    addBox(22, 6, 7, 10);

    // Outer ward border
    addBox(0, 0, 52, 42);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    const mat = new THREE.LineBasicMaterial({ color: ROOM_LINE, transparent: true, opacity: 0.7 });
    this.threeScene.add(new THREE.LineSegments(geo, mat));

    // Zone label pillars (small glowing cylinders marking each zone)
    const markerGeo  = new THREE.CylinderGeometry(0.25, 0.25, 0.4, 8);
    for (const [col, pos] of [
      [0x7ee0c3, new THREE.Vector3(-22, 0.2, -6)],  // NUR
      [0xc4a7ff, new THREE.Vector3( 22, 0.2, -6)],  // MED
      [0xf2cc60, new THREE.Vector3( 22, 0.2,  6)],  // ADM
    ] as [number, THREE.Vector3][]) {
      const m = new THREE.Mesh(
        markerGeo,
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5 }),
      );
      m.position.copy(pos);
      this.threeScene.add(m);
    }
  }

  // ── Person positions ───────────────────────────────────────────────────────

  private _buildPositions(ward: Ward): void {
    const byRole = new Map<string, number[]>();
    for (const p of ward.people) {
      const list = byRole.get(p.role) ?? [];
      list.push(p.id);
      byRole.set(p.role, list);
    }
    for (const [role, ids] of byRole) {
      ids.sort((a, b) => a - b);
      ids.forEach((id, idx) => {
        this.positions.set(id, personPosition(id, role, idx, ids.length));
      });
    }
  }

  // ── Person meshes ──────────────────────────────────────────────────────────

  private _syncPersonMeshes(state: GameState, ward: Ward): void {
    const vis = revealed(state, ward);

    // Remove meshes for no-longer-visible people
    for (const [id, mesh] of this.personMeshes) {
      if (!vis.has(id)) { this.personGroup.remove(mesh); this.personMeshes.delete(id); }
    }

    for (const id of vis) {
      const person    = ward.byId.get(id)!;
      const pos       = this.positions.get(id);
      if (!pos) continue;

      const isOrigin   = id === state.outbreak.origin;
      const isObs      = state.observed.has(id);
      const isGhost    = state.ghosts.has(id) && !isObs;
      const isSelected = this.sel.person === id;
      const scanRes    = state.scanned.get(id);  // true | false | undefined
      const color      = scanRes === false ? 0x1a2a35
                       : ROLE_HEX[person.role] ?? 0x888888;

      if (!this.personMeshes.has(id)) {
        const r   = isOrigin ? 0.75 : 0.55;
        const h   = isOrigin ? 1.8  : 1.4;
        const geo = new THREE.CylinderGeometry(r, r, h, 12);
        const mat = new THREE.MeshLambertMaterial({ color });
        const m   = new THREE.Mesh(geo, mat);
        m.position.copy(pos).setY(h / 2);
        m.userData = { id };
        this.personGroup.add(m);
        this.personMeshes.set(id, m);
      }

      const mesh = this.personMeshes.get(id)!;
      const mat  = mesh.material as THREE.MeshLambertMaterial;
      mat.color.setHex(color);
      mat.transparent = isGhost;
      mat.opacity     = isGhost ? 0.3 : 1;
      mat.emissive.setHex(isSelected ? 0x334455 : (state.flash.has(id) ? 0x224433 : 0x000000));
      mat.emissiveIntensity = isSelected ? 1 : 0.5;

      // Outline ring for selection / origin
      const existingRing = mesh.getObjectByName("ring");
      if (isSelected || isOrigin || isObs) {
        if (!existingRing) {
          const rr  = isOrigin ? 0.95 : 0.75;
          const rGeo = new THREE.TorusGeometry(rr, 0.07, 6, 24);
          const rMat = new THREE.MeshBasicMaterial({
            color: isSelected ? 0xffffff : (isOrigin ? 0xff5566 : 0x4ca8e0),
            transparent: true, opacity: 0.8,
          });
          const ring = new THREE.Mesh(rGeo, rMat);
          ring.name     = "ring";
          const meshH = (mesh.geometry as THREE.CylinderGeometry).parameters?.height ?? 1.4;
          ring.position.y = -meshH / 2 + 0.08;
          ring.rotation.x = Math.PI / 2;
          mesh.add(ring);
        } else {
          const r = existingRing as THREE.Mesh;
          (r.material as THREE.MeshBasicMaterial).color.setHex(
            isSelected ? 0xffffff : (isOrigin ? 0xff5566 : 0x4ca8e0));
        }
      } else {
        if (existingRing) mesh.remove(existingRing);
      }
    }
  }

  // ── Contact arcs ───────────────────────────────────────────────────────────

  private _syncArcs(state: GameState, ward: Ward): void {
    disposeMeshes(this.arcGroup);
    this.arcIndex = [];

    const { cursor, winSecs } = state;
    const lo = cursor - winSecs / 2;
    const hi = cursor + winSecs / 2;

    // Aggregate contacts per pair — one arc per pair
    const pairs = new Map<string, { contacts: Contact[]; inWindow: boolean }>();
    for (const c of visibleContacts(state, ward)) {
      const key = `${Math.min(c.a, c.b)}-${Math.max(c.a, c.b)}`;
      const existing = pairs.get(key);
      const inWin = c.start >= lo && c.start <= hi;
      if (!existing) {
        pairs.set(key, { contacts: [c], inWindow: inWin });
      } else {
        existing.contacts.push(c);
        if (inWin) existing.inWindow = true;
      }
    }

    for (const [, { contacts, inWindow }] of pairs) {
      const c    = contacts[0];
      const posA = this.positions.get(c.a);
      const posB = this.positions.get(c.b);
      if (!posA || !posB) continue;

      const isSelEdge = contacts.includes(this.sel.contact!);
      const dist   = posA.distanceTo(posB);
      const raise  = Math.max(1.5, dist * 0.28);
      const curve  = arcCurve(posA, posB, raise);
      const pts    = curve.getPoints(20);

      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const col = isSelEdge ? 0xffff66
                : inWindow  ? ARC_IN
                : ARC_OUT;
      const opa = isSelEdge ? 1.0
                : inWindow  ? 0.55
                : 0.12;

      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: opa }),
      );
      this.arcGroup.add(line);

      // Store midpoint for click detection (most-recent in-window contact)
      const best = contacts
        .filter(x => x.start >= lo && x.start <= hi)
        .sort((a, b) => b.start - a.start)[0] ?? contacts[0];
      const mid = curve.getPoint(0.5);
      this.arcIndex.push({ contact: best, mid });
    }
  }

  // ── String tubes ───────────────────────────────────────────────────────────

  private _syncStrings(state: GameState): void {
    disposeMeshes(this.strGroup);

    for (const s of state.strings) {
      const posA = this.positions.get(s.from);
      const posB = this.positions.get(s.to);
      if (!posA || !posB) continue;

      const dist  = posA.distanceTo(posB);
      const raise = Math.max(2.5, dist * 0.4);
      const curve = arcCurve(posA, posB, raise);

      const col = s.locked
        ? (s.correct === false ? STR_RED : STR_TEAL)
        : STR_GOLD;

      // Tube
      const geo  = new THREE.TubeGeometry(curve, 24, 0.12, 6, false);
      const mat  = new THREE.MeshBasicMaterial({ color: col });
      this.strGroup.add(new THREE.Mesh(geo, mat));

      // Arrow cone at target end
      const tip    = curve.getPoint(1);
      const before = curve.getPoint(0.9);
      const dir    = tip.clone().sub(before).normalize();
      const cone   = new THREE.Mesh(
        new THREE.ConeGeometry(0.22, 0.6, 8),
        new THREE.MeshBasicMaterial({ color: col }),
      );
      cone.position.copy(tip);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      this.strGroup.add(cone);
    }
  }

  // ── RAF loop ──────────────────────────────────────────────────────────────

  private _animate = (): void => {
    this.raf = requestAnimationFrame(this._animate);
    this.controls.update();

    // Scene markers
    this._updateMarkers();

    // Grow animation
    const now = performance.now();
    for (const [id, { start }] of this.growing) {
      const mesh = this.personMeshes.get(id);
      const t    = Math.min(1, (now - start) / 500);
      const s    = 0.3 + t * 0.7;
      mesh?.scale.set(s, s, s);
      if (t >= 1) this.growing.delete(id);
    }

    this.renderer.render(this.threeScene, this.camera);
  };

  // ── Interaction ───────────────────────────────────────────────────────────

  private _onClick = (e: MouseEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc  = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width)  * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );

    // Raycast against person meshes
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects([...this.personMeshes.values()]);
    if (hits.length > 0) {
      const id = hits[0].object.userData.id as number;
      if (id !== undefined) { this.onPersonClick?.(id); return; }
    }

    // Screen-space distance test for arcs
    const proj = new THREE.Vector3();
    let best: Contact | null = null;
    let bestDist = 28; // px threshold
    for (const { contact, mid } of this.arcIndex) {
      proj.copy(mid).project(this.camera);
      const sx = (proj.x  * 0.5 + 0.5) * rect.width  + rect.left;
      const sy = (-proj.y * 0.5 + 0.5) * rect.height + rect.top;
      const d  = Math.hypot(e.clientX - sx, e.clientY - sy);
      if (d < bestDist) { bestDist = d; best = contact; }
    }
    if (best) this.onBarClick?.(best);
  };

  private _onMouseMove = (e: MouseEvent): void => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc  = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width)  * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects([...this.personMeshes.values()]);
    this.renderer.domElement.style.cursor = hits.length > 0 ? "pointer" : "default";
  };

  // ── Resize ────────────────────────────────────────────────────────────────

  private _resize(): void {
    const w = this.mount.clientWidth  || 800;
    const h = this.mount.clientHeight || 600;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }
}
