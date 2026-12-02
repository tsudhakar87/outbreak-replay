/**
 * scene/wardGeometry.ts — Cozy sunlit miniature cutaway hospital diorama.
 *
 * Matches the warm isometric art direction (Monument Valley / Two Point Hospital):
 *   - Beveled cream slab with procedural tiled floor + caution-striped Isolation Room
 *   - 6 sunlit Patient Bays (18 miniature hospital beds with blue blankets & pillows)
 *   - Mint-teal Nurse Station with desks & glowing monitors
 *   - Warm ochre Reception Desk & cutaway Doctors' Lounge
 *   - Translucent glowing Quarantine Containment Dome when isolation is active
 */
import * as THREE from "three";
import { BEDS, ROOMS, WARD_BOUNDS } from "../choreography.js";

// ─── Procedural Canvas Textures ───────────────────────────────────────────────

function makeTileTexture(baseHex: string, lineHex: string, repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = lineHex;
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, size - 3, size - 3);
  // Subtle warm tile sheen
  ctx.fillStyle = "rgba(255,255,255,0.12)";
  ctx.fillRect(4, 4, size / 2 - 4, size / 2 - 4);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCautionStripeTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#f2c14e";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#3c352e";
  for (let i = -size; i < size * 2; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i + 16 - size, size);
    ctx.lineTo(i - size, size);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ─── Helper builders ──────────────────────────────────────────────────────────

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

export interface WardDiorama {
  group: THREE.Group;
  quarantineDome: THREE.Group;
  quarantineRing: THREE.Mesh;
  quarantineCenter: THREE.Vector3;
  setQuarantineActive: (active: boolean, timeSec: number) => void;
}

export function buildWardDiorama(): WardDiorama {
  const group = new THREE.Group();

  // Shared materials
  const matSlabSide   = new THREE.MeshStandardMaterial({ color: 0xd5c4aa, roughness: 0.85 });
  const matWall       = new THREE.MeshStandardMaterial({ color: 0xf4e6cf, roughness: 0.78 });
  const matWallTrim   = new THREE.MeshStandardMaterial({ color: 0xfff8ec, roughness: 0.65 });
  const matDoor       = new THREE.MeshStandardMaterial({ color: 0x6ea8a1, roughness: 0.6 });
  const matWindowGlow = new THREE.MeshStandardMaterial({
    color: 0xfff3cc,
    emissive: 0xffdf8e,
    emissiveIntensity: 0.7,
    roughness: 0.3,
  });
  const matWindowFrame = new THREE.MeshStandardMaterial({ color: 0xd7c19e, roughness: 0.7 });
  const matTealDesk    = new THREE.MeshStandardMaterial({ color: 0x5aa6a1, roughness: 0.55 });
  const matTealTop     = new THREE.MeshStandardMaterial({ color: 0x7ac3bc, roughness: 0.45 });
  const matOchreDesk   = new THREE.MeshStandardMaterial({ color: 0xd6994c, roughness: 0.55 });
  const matWood        = new THREE.MeshStandardMaterial({ color: 0xc9a374, roughness: 0.7 });
  const matLoungeWall  = new THREE.MeshStandardMaterial({ color: 0x93c5c0, roughness: 0.7 });
  const matScreen      = new THREE.MeshStandardMaterial({
    color: 0x8be4dd,
    emissive: 0x4bc5bc,
    emissiveIntensity: 0.55,
    roughness: 0.25,
  });
  const matMonitorBody = new THREE.MeshStandardMaterial({ color: 0x314054, roughness: 0.6 });
  const matBedFrame    = new THREE.MeshStandardMaterial({ color: 0xd9c7ad, roughness: 0.7 });
  const matSheet       = new THREE.MeshStandardMaterial({ color: 0xfbf9f5, roughness: 0.8 });
  const matBlanket     = new THREE.MeshStandardMaterial({ color: 0x7aa9da, roughness: 0.82 });
  const matIsoBlanket  = new THREE.MeshStandardMaterial({ color: 0xe6b566, roughness: 0.82 });
  const matPillow      = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 });
  const matCaution     = new THREE.MeshStandardMaterial({ map: makeCautionStripeTexture(), roughness: 0.65 });

  // ── 1. Diorama Base Slab & Floor Tiles ──────────────────────────────────────

  // Thick warm architectural plinth
  group.add(box(WARD_BOUNDS.width + 0.6, 0.9, WARD_BOUNDS.depth + 0.6, matSlabSide, 0, -0.45, 0, true, true));

  // Main tiled floor surface
  const floorTex = makeTileTexture("#f5ecdf", "#e4d6c2", 24, 14);
  const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.78 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(WARD_BOUNDS.width, WARD_BOUNDS.depth), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.01;
  floor.receiveShadow = true;
  group.add(floor);

  // Subtle tinted zone floors so rooms read clearly from isometric view
  for (const r of ROOMS) {
    const rw = r.x1 - r.x0;
    const rd = r.z1 - r.z0;
    const cx = (r.x0 + r.x1) / 2;
    const cz = (r.z0 + r.z1) / 2;
    const tint =
      r.kind === "patient"    ? 0xfaf2e4 :
      r.kind === "quarantine" ? 0xfcefd4 :
      r.kind === "nurse"      ? 0xe4f2ef :
      r.kind === "admin"      ? 0xf7ebd9 :
                                0xe8f0f2;
    const zMat = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.82 });
    const zMesh = new THREE.Mesh(new THREE.PlaneGeometry(rw - 0.16, rd - 0.16), zMat);
    zMesh.rotation.x = -Math.PI / 2;
    zMesh.position.set(cx, 0.025, cz);
    zMesh.receiveShadow = true;
    group.add(zMesh);
  }

  // ── 2. North Wall + Sunlit Windows + Partition Walls ────────────────────────

  const wallH = 3.1;
  const partH = 2.55;
  const wallT = 0.28;

  // Continuous north outer wall
  group.add(box(33.3, wallH, wallT, matWall, 0, wallH / 2, -9.6));
  group.add(box(33.4, 0.14, wallT + 0.08, matWallTrim, 0, wallH + 0.07, -9.6));

  // West & East outer cutaway walls on north wing
  group.add(box(wallT, wallH, 7.2, matWall, -16.6, wallH / 2, -6.0));
  group.add(box(wallT + 0.08, 0.14, 7.3, matWallTrim, -16.6, wallH + 0.07, -6.0));
  group.add(box(wallT, wallH, 7.2, matWall, 16.6, wallH / 2, -6.0));
  group.add(box(wallT + 0.08, 0.14, 7.3, matWallTrim, 16.6, wallH + 0.07, -6.0));

  // Patient bays & Isolation room partitions, doorways, sunlit windows
  const northRooms = ROOMS.filter(r => r.kind === "patient" || r.kind === "quarantine");
  northRooms.forEach((r, idx) => {
    const rw = r.x1 - r.x0;
    const cx = (r.x0 + r.x1) / 2;
    const isIso = r.kind === "quarantine";

    // Partition wall on right edge (except rightmost outer wall)
    if (idx < northRooms.length - 1) {
      group.add(box(wallT, partH, 7.1, matWall, r.x1, partH / 2, -6.0));
      group.add(box(wallT + 0.06, 0.12, 7.16, matWallTrim, r.x1, partH + 0.06, -6.0));
    }

    // Front corridor wall with open doorway cutout on the right side
    const doorW = 1.45;
    const leftSegW = rw - doorW - 0.55;
    if (leftSegW > 0.2) {
      const segCx = r.x0 + leftSegW / 2;
      group.add(box(leftSegW, 1.95, wallT, matWall, segCx, 1.95 / 2, -2.45));
      group.add(box(leftSegW + 0.05, 0.1, wallT + 0.05, matWallTrim, segCx, 1.95 + 0.05, -2.45));
    }
    // Small door jamb piece on right
    group.add(box(0.55, 1.95, wallT, matWall, r.x1 - 0.275, 1.95 / 2, -2.45));

    // Door leaf slightly ajar (or caution door for Isolation)
    const doorX = r.x1 - 0.55 - doorW / 2;
    const doorLeaf = box(
      doorW * 0.85,
      1.85,
      0.1,
      isIso ? matCaution : matDoor,
      doorX,
      1.85 / 2,
      -2.45,
    );
    if (!isIso) {
      doorLeaf.rotation.y = 0.35;
      doorLeaf.position.x -= 0.15;
      doorLeaf.position.z -= 0.22;
    }
    group.add(doorLeaf);

    // Glowing sunlit window on north wall of each room
    const winW = isIso ? 2.2 : 1.7;
    group.add(box(winW + 0.22, 1.25, 0.12, matWindowFrame, cx, 1.95, -9.44, false, false));
    group.add(box(winW, 1.05, 0.08, matWindowGlow, cx, 1.95, -9.41, false, false));
    // Window mullion cross
    group.add(box(0.08, 1.05, 0.1, matWindowFrame, cx, 1.95, -9.38, false, false));
    group.add(box(winW, 0.08, 0.1, matWindowFrame, cx, 1.95, -9.38, false, false));
  });

  // ── 3. 18 Cozy Miniature Hospital Beds ──────────────────────────────────────

  for (const bed of BEDS) {
    const bg = new THREE.Group();
    bg.position.set(bed.x, 0, bed.z);
    bg.rotation.y = bed.rotY;

    // Bed frame + headboard
    bg.add(box(1.18, 0.26, 1.85, matBedFrame, 0, 0.24, 0));
    bg.add(box(1.22, 0.65, 0.12, matBedFrame, 0, 0.45, -0.88));
    // Mattress + blue blanket + pillow
    bg.add(box(1.06, 0.18, 1.72, matSheet, 0, 0.43, 0));
    bg.add(box(1.08, 0.1, 1.15, matBlanket, 0, 0.51, 0.26));
    bg.add(box(0.72, 0.14, 0.34, matPillow, 0, 0.56, -0.6));
    // Tiny bedside nightstand
    bg.add(box(0.42, 0.44, 0.42, matWood, 0.84, 0.22, -0.62));

    group.add(bg);
  }

  // ── 4. Isolation / Quarantine Bay Furnishings & Caution Stripes ─────────────

  // Caution stripe runway in front of Isolation door + perimeter strips inside
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.55), matCaution);
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(13.5, 0.035, -1.9);
  group.add(runway);

  const isoStripLeft = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 6.2), matCaution);
  isoStripLeft.rotation.x = -Math.PI / 2;
  isoStripLeft.position.set(10.85, 0.035, -6.0);
  group.add(isoStripLeft);

  // Two amber-blanket isolation cots inside Quarantine Room
  for (const ix of [12.1, 14.9]) {
    const cg = new THREE.Group();
    cg.position.set(ix, 0, -7.9);
    cg.add(box(1.2, 0.26, 1.85, matBedFrame, 0, 0.24, 0));
    cg.add(box(1.08, 0.18, 1.72, matSheet, 0, 0.43, 0));
    cg.add(box(1.1, 0.1, 1.12, matIsoBlanket, 0, 0.51, 0.26));
    cg.add(box(0.72, 0.14, 0.34, matPillow, 0, 0.56, -0.6));
    group.add(cg);
  }

  // Translucent Containment Dome (fades in & pulses when occupied)
  const quarantineCenter = new THREE.Vector3(13.5, 0.05, -6.0);
  const quarantineDome = new THREE.Group();
  quarantineDome.position.copy(quarantineCenter);

  const domeGeo = new THREE.SphereGeometry(3.55, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.5);
  const domeMat = new THREE.MeshPhysicalMaterial({
    color: 0xaef0ff,
    emissive: 0x3ec8d6,
    emissiveIntensity: 0.25,
    transparent: true,
    opacity: 0.22,
    roughness: 0.12,
    metalness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  quarantineDome.add(domeMesh);

  // Glowing floor containment ring
  const ringGeo = new THREE.RingGeometry(3.32, 3.62, 48);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffc857,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });
  const quarantineRing = new THREE.Mesh(ringGeo, ringMat);
  quarantineRing.rotation.x = -Math.PI / 2;
  quarantineRing.position.y = 0.06;
  quarantineDome.add(quarantineRing);

  quarantineDome.visible = false;
  group.add(quarantineDome);

  // ── 5. South Wing: Mint-Teal Nurse Station, Reception & Doctors' Lounge ─────

  // Mint-teal Nurse Station curved/L-shaped counter
  group.add(box(8.8, 1.05, 0.9, matTealDesk, -9.5, 0.525, 3.65));
  group.add(box(9.0, 0.12, 1.05, matTealTop, -9.5, 1.1, 3.65));
  group.add(box(0.9, 1.05, 3.2, matTealDesk, -13.5, 0.525, 5.2));
  group.add(box(1.05, 0.12, 3.3, matTealTop, -13.5, 1.1, 5.2));
  group.add(box(0.9, 1.05, 3.2, matTealDesk, -5.5, 0.525, 5.2));
  group.add(box(1.05, 0.12, 3.3, matTealTop, -5.5, 1.1, 5.2));

  // Two tiny computer monitors on Nurse Station counter
  for (const mx of [-11.3, -7.8]) {
    group.add(box(0.65, 0.42, 0.08, matMonitorBody, mx, 1.45, 3.72));
    group.add(box(0.55, 0.32, 0.06, matScreen, mx, 1.45, 3.76, false, false));
    group.add(box(0.14, 0.18, 0.14, matMonitorBody, mx, 1.22, 3.72));
  }

  // Warm ochre Reception / Admin Desk
  group.add(box(4.6, 1.0, 0.85, matOchreDesk, 1.5, 0.5, 3.85));
  group.add(box(4.8, 0.1, 0.98, matWallTrim, 1.5, 1.05, 3.85));
  group.add(box(0.62, 0.4, 0.08, matMonitorBody, 1.5, 1.38, 3.9));
  group.add(box(0.52, 0.3, 0.06, matScreen, 1.5, 1.38, 3.94, false, false));

  // Cutaway Doctors' Lounge (low mint-grey walls + coffee table + sofas)
  const loungeH = 1.45;
  group.add(box(0.24, loungeH, 6.2, matLoungeWall, 6.5, loungeH / 2, 6.1));
  group.add(box(9.6, loungeH, 0.24, matLoungeWall, 11.3, loungeH / 2, 9.2));
  group.add(box(0.24, loungeH, 6.2, matLoungeWall, 16.0, loungeH / 2, 6.1));
  // Front wall with wide open doorway on left
  group.add(box(5.6, loungeH, 0.24, matLoungeWall, 13.2, loungeH / 2, 3.05));
  // Coffee table & lounge bench inside
  group.add(box(2.2, 0.5, 1.2, matWood, 12.2, 0.25, 6.6));
  group.add(box(2.6, 0.6, 0.75, matOchreDesk, 12.2, 0.3, 8.1));

  // Ward Entrance Mat on west corridor edge
  const matEntrance = new THREE.MeshStandardMaterial({ color: 0x5c768d, roughness: 0.9 });
  const entryMat = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.8), matEntrance);
  entryMat.rotation.x = -Math.PI / 2;
  entryMat.position.set(-16.1, 0.03, 0.2);
  group.add(entryMat);

  // Subtle decorative corridor potted plants for indie-game warmth
  const matPot   = new THREE.MeshStandardMaterial({ color: 0xc97b54, roughness: 0.8 });
  const matLeaf  = new THREE.MeshStandardMaterial({ color: 0x5da86d, roughness: 0.75 });
  for (const [px, pz] of [[-15.6, 2.7], [5.8, 3.2], [15.8, 2.3]] as [number, number][]) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.2, 0.42, 10), matPot);
    pot.position.set(px, 0.21, pz);
    pot.castShadow = true;
    group.add(pot);
    const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), matLeaf);
    bush.position.set(px, 0.72, pz);
    bush.castShadow = true;
    group.add(bush);
  }

  return {
    group,
    quarantineDome,
    quarantineRing,
    quarantineCenter,
    setQuarantineActive(active: boolean, timeSec: number) {
      quarantineDome.visible = active;
      if (!active) return;
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.6);
      domeMat.opacity = 0.17 + pulse * 0.09;
      ringMat.opacity = 0.55 + pulse * 0.35;
    },
  };
}
