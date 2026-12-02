/**
 * scene/characters.ts — Stylized low-poly miniature hospital figures.
 *
 * Role silhouettes & palettes:
 *   NUR — mint-teal scrubs + badge
 *   MED — crisp white lab coat + stethoscope collar
 *   PAT — soft sky-blue hospital gown
 *   ADM — warm ochre blazer + charcoal slacks
 *
 * Supports smooth movement interpolation, subtle walking bob, shift fade-in/out,
 * clickable pick cylinders, and clinical status ground halos.
 */
import * as THREE from "three";
import type { CharacterPose } from "../choreography.js";
import type { Person, Role } from "../types.js";

export type HighlightKind =
  | "none"
  | "positive"
  | "incubating"
  | "clean"
  | "likely-source"
  | "exposed"
  | "quarantined";

const SKIN_TONES = [0xf4caa2, 0xe4b28a, 0xc98c63, 0x996342, 0xf0c19d];
const HAIR_TONES = [0x2d2420, 0x5c3c28, 0x8f6239, 0x3b3536, 0x7b787a];

const ROLE_COLORS: Record<Role, { top: number; bottom: number; accent: number }> = {
  NUR: { top: 0x4cc4a7, bottom: 0x368f7c, accent: 0xffffff },
  MED: { top: 0xf4f7fb, bottom: 0x45586e, accent: 0x2c3c4f },
  PAT: { top: 0x79b4e8, bottom: 0x629ad0, accent: 0xd9ecfb },
  ADM: { top: 0xd99f44, bottom: 0x3e4b5c, accent: 0xf5dfb6 },
};

const HALO_COLORS: Record<HighlightKind, number> = {
  none:            0x000000,
  positive:        0xff5a5f,
  incubating:      0xf5a623,
  clean:           0x4cd995,
  "likely-source": 0xffcf5c,
  exposed:         0xff8a5b,
  quarantined:     0x5bd4e6,
};

export interface CharacterActor {
  id: number;
  role: Role;
  root: THREE.Group;
  body: THREE.Group;
  pickMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  reticleMesh: THREE.Mesh;
  hoverRing: THREE.Mesh;
  curX: number;
  curZ: number;
  curFacing: number;
  curScale: number;
  walkPhase: number;
  targetPose: CharacterPose | null;
  highlight: HighlightKind;
}

// Shared geometries for low draw overhead across 75 actors
const GEO_SHADOW  = new THREE.CircleGeometry(0.42, 16);
const GEO_LEG     = new THREE.CylinderGeometry(0.085, 0.08, 0.42, 8);
const GEO_TORSO   = new THREE.CylinderGeometry(0.2, 0.25, 0.56, 10);
const GEO_HEAD    = new THREE.SphereGeometry(0.21, 12, 10);
const GEO_HAIR    = new THREE.SphereGeometry(0.22, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58);
const GEO_ARM     = new THREE.CylinderGeometry(0.06, 0.055, 0.42, 7);
const GEO_HALO    = new THREE.RingGeometry(0.46, 0.62, 24);
const GEO_RETICLE = new THREE.RingGeometry(0.68, 0.8, 6);
const GEO_HOVER   = new THREE.RingGeometry(0.55, 0.72, 24);
const GEO_PICK    = new THREE.CylinderGeometry(0.52, 0.52, 1.75, 10);

const MAT_SHADOW = new THREE.MeshBasicMaterial({
  color: 0x1e2533,
  transparent: true,
  opacity: 0.26,
  depthWrite: false,
});
const MAT_PICK = new THREE.MeshBasicMaterial({ visible: false });

export class CharacterLayer {
  readonly group = new THREE.Group();
  readonly actors = new Map<number, CharacterActor>();
  readonly pickMeshes: THREE.Mesh[] = [];
  private hoveredId: number | null = null;
  private selectedId: number | null = null;

  constructor(people: Person[]) {
    for (const p of people) {
      const actor = this._createActor(p);
      this.actors.set(p.id, actor);
      this.pickMeshes.push(actor.pickMesh);
      this.group.add(actor.root);
    }
  }

  private _createActor(p: Person): CharacterActor {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);

    const pal = ROLE_COLORS[p.role];
    const skin = SKIN_TONES[p.id % SKIN_TONES.length];
    const hair = HAIR_TONES[(p.id * 3) % HAIR_TONES.length];

    const matTop    = new THREE.MeshStandardMaterial({ color: pal.top, roughness: 0.65 });
    const matBottom = new THREE.MeshStandardMaterial({ color: pal.bottom, roughness: 0.72 });
    const matSkin   = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
    const matHair   = new THREE.MeshStandardMaterial({ color: hair, roughness: 0.82 });
    const matAccent = new THREE.MeshStandardMaterial({ color: pal.accent, roughness: 0.5 });

    // Ground contact shadow
    const shadow = new THREE.Mesh(GEO_SHADOW, MAT_SHADOW);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.04;
    root.add(shadow);

    // Legs
    const legL = new THREE.Mesh(GEO_LEG, matBottom);
    legL.position.set(-0.1, 0.21, 0);
    legL.castShadow = true;
    const legR = new THREE.Mesh(GEO_LEG, matBottom);
    legR.position.set(0.1, 0.21, 0);
    legR.castShadow = true;
    body.add(legL, legR);

    // Torso
    const torso = new THREE.Mesh(GEO_TORSO, matTop);
    torso.position.y = 0.68;
    torso.castShadow = true;
    body.add(torso);

    // Role accent (badge for NUR, stethoscope collar for MED, tie/lapel for ADM)
    if (p.role === "MED") {
      const steth = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.028, 6, 14, Math.PI), matAccent);
      steth.position.set(0, 0.94, 0.05);
      steth.rotation.x = Math.PI * 0.4;
      body.add(steth);
    } else if (p.role === "NUR") {
      const badge = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.04), matAccent);
      badge.position.set(0.09, 0.78, 0.2);
      body.add(badge);
    }

    // Arms
    const armL = new THREE.Mesh(GEO_ARM, matTop);
    armL.position.set(-0.26, 0.68, 0);
    armL.rotation.z = 0.15;
    armL.castShadow = true;
    const armR = new THREE.Mesh(GEO_ARM, matTop);
    armR.position.set(0.26, 0.68, 0);
    armR.rotation.z = -0.15;
    armR.castShadow = true;
    body.add(armL, armR);

    // Head + hair cap
    const head = new THREE.Mesh(GEO_HEAD, matSkin);
    head.position.y = 1.15;
    head.castShadow = true;
    body.add(head);

    const hairMesh = new THREE.Mesh(GEO_HAIR, matHair);
    hairMesh.position.y = 1.17;
    hairMesh.rotation.x = -0.18;
    body.add(hairMesh);

    // Status ground halo
    const haloMesh = new THREE.Mesh(
      GEO_HALO,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    haloMesh.rotation.x = -Math.PI / 2;
    haloMesh.position.y = 0.06;
    haloMesh.visible = false;
    root.add(haloMesh);

    // Rotating golden target reticle for LIKELY SOURCE
    const reticleMesh = new THREE.Mesh(
      GEO_RETICLE,
      new THREE.MeshBasicMaterial({
        color: 0xffcf5c,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    reticleMesh.rotation.x = -Math.PI / 2;
    reticleMesh.position.y = 0.07;
    reticleMesh.visible = false;
    root.add(reticleMesh);

    // Hover / selection ring
    const hoverRing = new THREE.Mesh(
      GEO_HOVER,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    hoverRing.rotation.x = -Math.PI / 2;
    hoverRing.position.y = 0.08;
    hoverRing.visible = false;
    root.add(hoverRing);

    // Invisible forgiving hitbox for raycasting
    const pickMesh = new THREE.Mesh(GEO_PICK, MAT_PICK);
    pickMesh.position.y = 0.85;
    pickMesh.userData = { personId: p.id };
    root.add(pickMesh);

    root.visible = false;

    return {
      id: p.id,
      role: p.role,
      root,
      body,
      pickMesh,
      haloMesh,
      reticleMesh,
      hoverRing,
      curX: -16.2,
      curZ: 0.2,
      curFacing: 0,
      curScale: 0.01,
      walkPhase: (p.id % 17) * 0.4,
      targetPose: null,
      highlight: "none",
    };
  }

  setTargets(
    poses: Map<number, CharacterPose>,
    highlights: Map<number, HighlightKind>,
    snap = false,
  ): void {
    for (const [id, actor] of this.actors) {
      const pose = poses.get(id) ?? null;
      actor.targetPose = pose;
      actor.highlight = highlights.get(id) ?? "none";

      if (pose && snap) {
        actor.curX = pose.x;
        actor.curZ = pose.z;
        actor.curFacing = pose.facing;
        actor.curScale = pose.visible ? 1 : 0.01;
      }
    }
  }

  setHover(personId: number | null): void {
    this.hoveredId = personId;
  }

  setSelected(personId: number | null): void {
    this.selectedId = personId;
  }

  /** Get live rendered world position (head height) for ribbons & projected badges. */
  getWorldPos(id: number, yOffset = 1.55): THREE.Vector3 | null {
    const a = this.actors.get(id);
    if (!a || !a.root.visible) return null;
    return new THREE.Vector3(a.curX, yOffset, a.curZ);
  }

  /** Per-frame smooth lerp, walking bob, halo pulse. */
  update(dt: number, timeSec: number): void {
    const lerpMove = Math.min(1, dt * 7.5);
    const lerpScale = Math.min(1, dt * 8.0);

    for (const actor of this.actors.values()) {
      const target = actor.targetPose;
      if (!target) {
        actor.root.visible = false;
        continue;
      }

      const targetScale = target.visible ? 1 : 0.01;
      // Snap initial spawn position if freshly appearing
      if (actor.curScale < 0.05 && target.visible) {
        actor.curX = target.x;
        actor.curZ = target.z;
        actor.curFacing = target.facing;
      }

      const dx = target.x - actor.curX;
      const dz = target.z - actor.curZ;
      const dist = Math.hypot(dx, dz);

      actor.curX += dx * lerpMove;
      actor.curZ += dz * lerpMove;
      actor.curScale += (targetScale - actor.curScale) * lerpScale;

      if (actor.curScale < 0.03 && !target.visible) {
        actor.root.visible = false;
        continue;
      }
      actor.root.visible = true;
      actor.root.position.set(actor.curX, 0, actor.curZ);
      actor.root.scale.setScalar(actor.curScale);

      // Face movement direction while walking, otherwise face target partner
      const desiredFacing = dist > 0.12 ? Math.atan2(dx, dz) : target.facing;
      let dAngle = desiredFacing - actor.curFacing;
      while (dAngle > Math.PI) dAngle -= Math.PI * 2;
      while (dAngle < -Math.PI) dAngle += Math.PI * 2;
      actor.curFacing += dAngle * Math.min(1, dt * 10);
      actor.body.rotation.y = actor.curFacing;

      // Charming subtle walking bob or bedside sit offset
      if (dist > 0.08) {
        actor.walkPhase += dt * 14;
        actor.body.position.y = Math.abs(Math.sin(actor.walkPhase)) * 0.11;
        actor.body.rotation.z = Math.sin(actor.walkPhase) * 0.06;
      } else {
        // Gentle idle breathing; patients in bed rest slightly elevated on the mattress
        const baseY = target.inBed ? 0.36 : 0;
        actor.body.position.y = baseY + Math.sin(timeSec * 2 + actor.id) * 0.015;
        actor.body.rotation.z *= 0.85;
      }

      // Clinical status halo
      const hl = actor.highlight;
      if (hl !== "none") {
        actor.haloMesh.visible = true;
        const mat = actor.haloMesh.material as THREE.MeshBasicMaterial;
        mat.color.setHex(HALO_COLORS[hl]);
        const pulse = hl === "positive" || hl === "incubating" || hl === "likely-source"
          ? 0.92 + 0.14 * Math.sin(timeSec * 5 + actor.id)
          : 1.0;
        actor.haloMesh.scale.setScalar(pulse);
        mat.opacity = hl === "clean" ? 0.65 : 0.88;
      } else {
        actor.haloMesh.visible = false;
      }

      // Rotating golden target reticle for LIKELY SOURCE
      if (hl === "likely-source") {
        actor.reticleMesh.visible = true;
        actor.reticleMesh.rotation.z = timeSec * 1.4;
      } else {
        actor.reticleMesh.visible = false;
      }

      // Hover / selected crisp ring
      const isHovered = this.hoveredId === actor.id || this.selectedId === actor.id;
      actor.hoverRing.visible = isHovered;
      if (isHovered) {
        actor.hoverRing.scale.setScalar(1.0 + 0.08 * Math.sin(timeSec * 6));
      }
    }
  }

  dispose(): void {
    this.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
        else if (obj.material !== MAT_SHADOW && obj.material !== MAT_PICK) {
          (obj.material as THREE.Material).dispose();
        }
      }
    });
  }
}
