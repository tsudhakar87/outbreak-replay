/**
 * scene/characters.ts — Fun, expressive low-poly miniature hospital characters.
 *
 * Handcrafted faceted low-poly toy aesthetic (Two Point Hospital / Overcooked):
 *   - Chibi-proportioned heads with expressive bead eyes, rosy cheeks (flush red when feverish!),
 *     optional glasses, and 6 deterministic hairstyles (bun, ponytail, spiky tufts, curly puff,
 *     bob, silver fringe).
 *   - Iconic role silhouettes & handheld props:
 *       NUR — mint-teal scrubs, white nurse cap w/ coral cross (or scrub headband), ID badge, wooden clipboard
 *       MED — crisp open white lab coat over colored shirt, draped stethoscope w/ silver bell, tablet
 *       PAT — flared pastel hospital gown, fuzzy slippers, cozy tucked-in bed pose against the pillow!
 *       ADM — warm ochre blazer, crisp shirt + necktie, miniature coffee mug!
 *   - Articulated arms, legs & head: real striding walk cycle, talking hand gestures,
 *     cozy in-bed breathing, and fever shiver when positive.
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
  | "quarantined"
  | "query-hit";

const SKIN_TONES = [0xf7cfa8, 0xe8b48c, 0xcf8e64, 0x996141, 0xf2c29b, 0xdba077];
const HAIR_TONES = [0x47332a, 0x73492c, 0xb57a42, 0x564b52, 0xd17e47, 0xc2c8d4];
const SENIOR_HAIR = [0xd8dde6, 0xbcc4d1, 0x9fa8b8, 0xe6e8ed];
const SHIRT_ACCENTS = [0x4c88c4, 0x5ab5a2, 0x7c6fd6, 0xd96b78, 0xe8a248];
const GOWN_TONES = [0x7eb8ec, 0x8ec5e8, 0x96b3e6, 0x82c7d9];

const HALO_COLORS: Record<HighlightKind, number> = {
  none:            0x000000,
  positive:        0xff5a5f,
  incubating:      0xf5a623,
  clean:           0x4cd995,
  "likely-source": 0xffcf5c,
  exposed:         0xff8a5b,
  quarantined:     0x5bd4e6,
  "query-hit":     0x38e8ff,
};

export interface CharacterActor {
  id: number;
  role: Role;
  root: THREE.Group;
  body: THREE.Group;
  headGroup: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  cheekMat: THREE.MeshStandardMaterial;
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

// Shared low-poly geometries
const GEO_SHADOW  = new THREE.CircleGeometry(0.46, 16);
const GEO_HALO    = new THREE.RingGeometry(0.48, 0.65, 24);
const GEO_RETICLE = new THREE.RingGeometry(0.7, 0.84, 6);
const GEO_HOVER   = new THREE.RingGeometry(0.58, 0.75, 24);
const GEO_PICK    = new THREE.CylinderGeometry(0.56, 0.56, 1.85, 10);

const GEO_HEAD    = new THREE.IcosahedronGeometry(0.255, 1);
const GEO_EYE     = new THREE.SphereGeometry(0.032, 7, 6);
const GEO_CHEEK   = new THREE.SphereGeometry(0.04, 6, 5);
const GEO_LEG     = new THREE.CylinderGeometry(0.075, 0.068, 0.34, 7);
const GEO_SHOE    = new THREE.BoxGeometry(0.14, 0.09, 0.21);
const GEO_ARM     = new THREE.CylinderGeometry(0.062, 0.055, 0.34, 7);
const GEO_HAND    = new THREE.SphereGeometry(0.058, 7, 6);

const MAT_SHADOW = new THREE.MeshBasicMaterial({
  color: 0x1b2230,
  transparent: true,
  opacity: 0.28,
  depthWrite: false,
});
const MAT_PICK  = new THREE.MeshBasicMaterial({ visible: false });
const MAT_EYE   = new THREE.MeshStandardMaterial({ color: 0x1d2029, roughness: 0.25 });
const MAT_GLASS = new THREE.MeshStandardMaterial({ color: 0x262d3d, roughness: 0.4, flatShading: true });
const MAT_WHITE = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.6, flatShading: true });
const MAT_SILVER = new THREE.MeshStandardMaterial({ color: 0xd0dce8, metalness: 0.65, roughness: 0.25 });
const MAT_CORAL = new THREE.MeshStandardMaterial({ color: 0xff5a5f, roughness: 0.5, flatShading: true });
const MAT_WOOD  = new THREE.MeshStandardMaterial({ color: 0xc28a52, roughness: 0.72, flatShading: true });
const MAT_COFFEE = new THREE.MeshStandardMaterial({ color: 0x452817, roughness: 0.3 });

function flatMat(color: number, roughness = 0.68): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true });
}

function addHairStyle(
  headGroup: THREE.Group,
  id: number,
  role: Role,
  hairMat: THREE.MeshStandardMaterial,
): void {
  const style = role === "PAT" ? (id % 3 === 0 ? 5 : id % 6) : id % 5;

  // Base cap (except balding silver fringe)
  if (style !== 5) {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.268, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat,
    );
    cap.position.y = 0.025;
    cap.rotation.x = -0.22;
    headGroup.add(cap);
  }

  if (style === 0) {
    // Cute top bun
    const bun = new THREE.Mesh(new THREE.IcosahedronGeometry(0.115, 1), hairMat);
    bun.position.set(0, 0.29, -0.05);
    headGroup.add(bun);
  } else if (style === 1) {
    // Bouncy ponytail at back
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.26, 6), hairMat);
    tail.position.set(0, 0.04, -0.29);
    tail.rotation.x = -Math.PI * 0.68;
    headGroup.add(tail);
  } else if (style === 2) {
    // Fun spiky tufts
    for (const [tx, ty, tz, rx, rz] of [
      [-0.08, 0.27, 0.05, 0.2, 0.35],
      [0.02, 0.3, 0.08, 0.35, -0.08],
      [0.11, 0.26, 0.02, 0.1, -0.4],
    ] as [number, number, number, number, number][]) {
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.18, 5), hairMat);
      tuft.position.set(tx, ty, tz);
      tuft.rotation.set(rx, 0, rz);
      headGroup.add(tuft);
    }
  } else if (style === 3) {
    // Fluffy curly puff crown
    for (const [px, py, pz, r] of [
      [0, 0.25, -0.04, 0.12],
      [-0.14, 0.2, -0.04, 0.1],
      [0.14, 0.2, -0.04, 0.1],
      [-0.1, 0.14, -0.17, 0.1],
      [0.1, 0.14, -0.17, 0.1],
      [0, 0.22, 0.1, 0.095],
    ] as [number, number, number, number][]) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), hairMat);
      puff.position.set(px, py, pz);
      headGroup.add(puff);
    }
  } else if (style === 4) {
    // Clean side-swept bob framing the cheeks
    const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.22), hairMat);
    sideL.position.set(-0.23, -0.02, -0.04);
    const sideR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.22), hairMat);
    sideR.position.set(0.23, -0.02, -0.04);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.12), hairMat);
    back.position.set(0, -0.01, -0.21);
    headGroup.add(sideL, sideR, back);
  } else {
    // Cozy senior silver side-fringe (endearing geriatric ward detail!)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.055, 6, 12, Math.PI * 1.25), hairMat);
    ring.position.set(0, 0.04, -0.02);
    ring.rotation.x = Math.PI / 2;
    ring.rotation.z = Math.PI * 0.88;
    headGroup.add(ring);
  }
}

function addGlasses(headGroup: THREE.Group): void {
  const g = new THREE.Group();
  g.position.set(0, 0.02, 0.235);
  const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.025), MAT_GLASS);
  frameL.position.x = -0.085;
  const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.025), MAT_GLASS);
  frameR.position.x = 0.085;
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.022, 0.025), MAT_GLASS);
  g.add(frameL, frameR, bridge);
  headGroup.add(g);
}

function addRoleHeadgear(headGroup: THREE.Group, role: Role, id: number): void {
  if (role === "NUR") {
    if (id % 2 === 0) {
      // Classic folded white nurse cap with tiny coral cross!
      const cap = new THREE.Group();
      cap.position.set(0, 0.285, 0.02);
      cap.rotation.x = -0.14;
      const crown = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.12), MAT_WHITE);
      crown.castShadow = true;
      const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.022, 0.02), MAT_CORAL);
      crossH.position.set(0, 0.005, 0.062);
      const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.075, 0.02), MAT_CORAL);
      crossV.position.set(0, 0.005, 0.062);
      cap.add(crown, crossH, crossV);
      headGroup.add(cap);
    } else {
      // Mint scrub headband
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.255, 0.032, 6, 14),
        flatMat(0x3ab598, 0.55),
      );
      band.rotation.x = Math.PI / 2 - 0.35;
      band.position.y = 0.08;
      headGroup.add(band);
    }
  } else if (role === "MED" && id % 3 === 0) {
    // Classic fun doctor head mirror!
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.02, 5, 14), MAT_GLASS);
    band.rotation.x = Math.PI / 2 - 0.2;
    band.position.y = 0.09;
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.022, 10), MAT_SILVER);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(0.04, 0.13, 0.25);
    headGroup.add(band, disc);
  } else if (role === "PAT" && id % 4 === 0) {
    // Cozy knit beanie on a few patients
    const beanieMat = flatMat(id % 8 === 0 ? 0xe08d79 : 0x7cb59a, 0.85);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.275, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      beanieMat,
    );
    dome.position.y = 0.04;
    const pom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.07, 0), MAT_WHITE);
    pom.position.set(0, 0.33, -0.02);
    headGroup.add(dome, pom);
  }
}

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

    const skin = SKIN_TONES[p.id % SKIN_TONES.length];
    const hairColor = p.role === "PAT" && p.id % 2 === 0
      ? SENIOR_HAIR[p.id % SENIOR_HAIR.length]
      : HAIR_TONES[(p.id * 3) % HAIR_TONES.length];

    const matSkin  = flatMat(skin, 0.72);
    const matHair  = flatMat(hairColor, 0.8);
    const cheekMat = flatMat(0xf49797, 0.65);

    const topColor =
      p.role === "NUR" ? (p.id % 2 === 0 ? 0x4cc4a7 : 0x3eb39a) :
      p.role === "MED" ? 0xf6f9fc :
      p.role === "PAT" ? GOWN_TONES[p.id % GOWN_TONES.length] :
                         (p.id % 2 === 0 ? 0xdba044 : 0xcf8c3a);
    const botColor =
      p.role === "NUR" ? 0x3db598 :
      p.role === "MED" ? 0x3a4c63 :
      p.role === "PAT" ? skin :
                         0x473a2c;
    const shoeColor =
      p.role === "PAT" ? 0xe6c385 :
      p.role === "NUR" ? 0xf2f7f5 :
                         0x3c2c22;

    const matTop  = flatMat(topColor, 0.62);
    const matBot  = flatMat(botColor, 0.7);
    const matShoe = flatMat(shoeColor, 0.65);

    // ── Ground shadow ─────────────────────────────────────────────────────────
    const shadow = new THREE.Mesh(GEO_SHADOW, MAT_SHADOW);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.04;
    root.add(shadow);

    // ── Articulated Legs (hip pivots at y = 0.48) ─────────────────────────────
    const makeLeg = (xOff: number): THREE.Group => {
      const piv = new THREE.Group();
      piv.position.set(xOff, 0.48, 0);
      const leg = new THREE.Mesh(GEO_LEG, matBot);
      leg.scale.y = 1.12;
      leg.position.y = -0.20;
      leg.castShadow = true;
      const shoe = new THREE.Mesh(GEO_SHOE, matShoe);
      shoe.position.set(0, -0.41, 0.045);
      shoe.castShadow = true;
      piv.add(leg, shoe);
      return piv;
    };
    const legL = makeLeg(-0.105);
    const legR = makeLeg(0.105);
    body.add(legL, legR);

    // ── Torso & Role Outfits (taller, clean-proportioned mockup silhouettes) ──
    const torsoRadiusBot = p.role === "PAT" ? 0.32 : p.role === "MED" ? 0.27 : 0.24;
    const torsoH = p.role === "PAT" ? 0.68 : p.role === "MED" ? 0.62 : 0.56;
    const torso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.185, torsoRadiusBot, torsoH, 8),
      matTop,
    );
    torso.position.y = p.role === "PAT" ? 0.68 : p.role === "MED" ? 0.72 : 0.74;
    torso.castShadow = true;
    body.add(torso);

    // Role-specific outfit details
    if (p.role === "NUR") {
      // Crisp V-neck scrub collar + ID badge + scrub hip pocket
      const vNeck = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.14, 4), matSkin);
      vNeck.rotation.x = Math.PI;
      vNeck.position.set(0, 0.96, 0.145);
      const badge = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.125, 0.03), MAT_WHITE);
      badge.position.set(0.1, 0.84, 0.205);
      const badgeBar = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.028, 0.035), MAT_CORAL);
      badgeBar.position.set(0.1, 0.87, 0.21);
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.03), flatMat(0x2f947d));
      pocket.position.set(-0.08, 0.65, 0.225);
      body.add(vNeck, badge, badgeBar, pocket);
    } else if (p.role === "MED") {
      // Open knee-length white lab coat over teal/blue shirt + lapels + draped stethoscope!
      const shirtMat = flatMat(SHIRT_ACCENTS[p.id % SHIRT_ACCENTS.length], 0.65);
      const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.50, 0.07), shirtMat);
      shirt.position.set(0, 0.76, 0.175);
      // Left & right coat skirt panels + angled collar lapels
      const flapGeo = new THREE.BoxGeometry(0.13, 0.34, 0.20);
      const flapL = new THREE.Mesh(flapGeo, matTop);
      flapL.position.set(-0.145, 0.44, 0.02);
      const flapR = new THREE.Mesh(flapGeo, matTop);
      flapR.position.set(0.145, 0.44, 0.02);
      const lapelGeo = new THREE.BoxGeometry(0.075, 0.22, 0.045);
      const lapelL = new THREE.Mesh(lapelGeo, MAT_WHITE);
      lapelL.position.set(-0.09, 0.88, 0.205);
      lapelL.rotation.z = -0.18;
      const lapelR = new THREE.Mesh(lapelGeo, MAT_WHITE);
      lapelR.position.set(0.09, 0.88, 0.205);
      lapelR.rotation.z = 0.18;
      const steth = new THREE.Mesh(
        new THREE.TorusGeometry(0.165, 0.028, 6, 14, Math.PI * 1.15),
        MAT_GLASS,
      );
      steth.position.set(0, 0.98, 0.04);
      steth.rotation.x = Math.PI * 0.38;
      steth.rotation.z = -0.22;
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.025, 8), MAT_SILVER);
      bell.rotation.x = Math.PI / 2;
      bell.position.set(0.11, 0.79, 0.225);
      body.add(shirt, flapL, flapR, lapelL, lapelR, steth, bell);
    } else if (p.role === "ADM") {
      // Warm ochre collared coat over white shirt + necktie
      const coatHem = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.24, 8), matTop);
      coatHem.position.set(0, 0.42, 0);
      const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.34, 0.05), MAT_WHITE);
      shirt.position.set(0, 0.82, 0.19);
      const tieMat = flatMat(p.id % 2 === 0 ? 0xb53847 : 0x2c4a75, 0.5);
      const tie = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.24, 4), tieMat);
      tie.rotation.x = Math.PI;
      tie.position.set(0, 0.79, 0.22);
      body.add(coatHem, shirt, tie);
    } else {
      // Flared pastel hospital gown soft collar trim + subtle gown hem band
      const collar = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.032, 6, 10), MAT_WHITE);
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, 1.0, 0);
      const hem = new THREE.Mesh(new THREE.TorusGeometry(0.305, 0.024, 6, 10), MAT_WHITE);
      hem.rotation.x = Math.PI / 2;
      hem.position.set(0, 0.36, 0);
      body.add(collar, hem);
    }

    // ── Articulated Arms (shoulder pivots at y = 0.93) + Fun Handheld Props ───
    const makeArm = (xOff: number): THREE.Group => {
      const piv = new THREE.Group();
      piv.position.set(xOff, 0.93, 0);
      const sleeve = new THREE.Mesh(GEO_ARM, matTop);
      sleeve.position.y = -0.17;
      sleeve.castShadow = true;
      const hand = new THREE.Mesh(GEO_HAND, matSkin);
      hand.position.y = -0.35;
      piv.add(sleeve, hand);
      return piv;
    };
    const armL = makeArm(-0.255);
    const armR = makeArm(0.255);
    armL.rotation.z = 0.14;
    armR.rotation.z = -0.14;

    // Role handheld props attached right to the right hand!
    if (p.role === "NUR") {
      // Cute miniature wooden clipboard with white patient chart!
      const board = new THREE.Group();
      board.position.set(0.03, -0.36, 0.12);
      board.rotation.set(-0.55, -0.2, 0);
      const wood = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.025), MAT_WOOD);
      const paper = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.19, 0.028), MAT_WHITE);
      const clip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, 0.036), MAT_SILVER);
      clip.position.y = 0.105;
      board.add(wood, paper, clip);
      armR.add(board);
      armR.rotation.x = -0.55;
    } else if (p.role === "MED") {
      // Sleek medical tablet / chart
      const tab = new THREE.Group();
      tab.position.set(0.02, -0.35, 0.12);
      tab.rotation.set(-0.6, -0.15, 0);
      const casing = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.22, 0.028), MAT_GLASS);
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.17, 0.032),
        flatMat(0x7be0e8, 0.25),
      );
      tab.add(casing, screen);
      armR.add(tab);
      armR.rotation.x = -0.5;
    } else if (p.role === "ADM") {
      // Iconic miniature coffee mug!
      const mug = new THREE.Group();
      mug.position.set(0.02, -0.34, 0.11);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.058, 0.13, 8), MAT_WHITE);
      const brew = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.02, 8), MAT_COFFEE);
      brew.position.y = 0.058;
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.014, 5, 8), MAT_WHITE);
      handle.position.set(0.068, 0, 0);
      mug.add(cup, brew, handle);
      armR.add(mug);
      armR.rotation.x = -0.7;
    }

    body.add(armL, armR);

    // ── Expressive Chibi Head Group (neck pivot at y = 1.18) ──────────────────
    const headGroup = new THREE.Group();
    headGroup.position.y = 1.22;

    const head = new THREE.Mesh(GEO_HEAD, matSkin);
    head.castShadow = true;
    headGroup.add(head);

    // Expressive dark bead eyes
    const eyeL = new THREE.Mesh(GEO_EYE, MAT_EYE);
    eyeL.position.set(-0.085, 0.02, 0.228);
    const eyeR = new THREE.Mesh(GEO_EYE, MAT_EYE);
    eyeR.position.set(0.085, 0.02, 0.228);
    headGroup.add(eyeL, eyeR);

    // Rosy cheeks (dynamically flush bright coral-red when feverish/positive!)
    const cheekL = new THREE.Mesh(GEO_CHEEK, cheekMat);
    cheekL.position.set(-0.145, -0.04, 0.195);
    cheekL.scale.set(1.15, 0.65, 0.5);
    const cheekR = new THREE.Mesh(GEO_CHEEK, cheekMat);
    cheekR.position.set(0.145, -0.04, 0.195);
    cheekR.scale.set(1.15, 0.65, 0.5);
    headGroup.add(cheekL, cheekR);

    // Hair, glasses & role headgear
    addHairStyle(headGroup, p.id, p.role, matHair);
    if (p.id % 3 === 1) addGlasses(headGroup);
    addRoleHeadgear(headGroup, p.role, p.id);

    body.add(headGroup);

    // ── Status Halos & Hitbox ─────────────────────────────────────────────────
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

    const reticleMesh = new THREE.Mesh(
      GEO_RETICLE,
      new THREE.MeshBasicMaterial({
        color: 0xffcf5c,
        transparent: true,
        opacity: 0.94,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    reticleMesh.rotation.x = -Math.PI / 2;
    reticleMesh.position.y = 0.07;
    reticleMesh.visible = false;
    root.add(reticleMesh);

    const hoverRing = new THREE.Mesh(
      GEO_HOVER,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    hoverRing.rotation.x = -Math.PI / 2;
    hoverRing.position.y = 0.08;
    hoverRing.visible = false;
    root.add(hoverRing);

    const pickMesh = new THREE.Mesh(GEO_PICK, MAT_PICK);
    pickMesh.position.y = 0.9;
    pickMesh.userData = { personId: p.id };
    root.add(pickMesh);

    root.visible = false;

    return {
      id: p.id,
      role: p.role,
      root,
      body,
      headGroup,
      legL,
      legR,
      armL,
      armR,
      cheekMat,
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
  getWorldPos(id: number, yOffset = 1.65): THREE.Vector3 | null {
    const a = this.actors.get(id);
    if (!a || !a.root.visible) return null;
    return new THREE.Vector3(a.curX, yOffset, a.curZ);
  }

  /** Per-frame smooth movement, articulated walk stride, tucked-in bed pose & fever animation. */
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
      if (actor.curScale < 0.05 && target.visible) {
        actor.curX = target.x;
        actor.curZ = target.z;
        actor.curFacing = target.facing;
      }

      // If patient is tucked in bed, shift slightly toward the pillow along bedRotY
      let goalX = target.x;
      let goalZ = target.z;
      if (target.inBed && target.bedRotY !== undefined) {
        goalX -= Math.sin(target.bedRotY) * 0.42;
        goalZ -= Math.cos(target.bedRotY) * 0.42;
      }

      const dx = goalX - actor.curX;
      const dz = goalZ - actor.curZ;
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

      // Facing interpolation
      const desiredFacing = dist > 0.12
        ? Math.atan2(dx, dz)
        : (target.inBed && target.bedRotY !== undefined ? target.bedRotY : target.facing);
      let dAngle = desiredFacing - actor.curFacing;
      while (dAngle > Math.PI) dAngle -= Math.PI * 2;
      while (dAngle < -Math.PI) dAngle += Math.PI * 2;
      actor.curFacing += dAngle * Math.min(1, dt * 10);
      actor.body.rotation.y = actor.curFacing;

      // ── Articulated Limb & Expressive Pose Animation ────────────────────────
      const hasRightProp = actor.role === "NUR" || actor.role === "MED" || actor.role === "ADM";
      const baseRightArmX = actor.role === "ADM" ? -0.7 : hasRightProp ? -0.52 : 0;

      if (target.inBed) {
        // Cozily propped up against the pillow under the blanket!
        actor.legL.visible = false;
        actor.legR.visible = false;
        actor.body.position.y = -0.02 + Math.sin(timeSec * 2.2 + actor.id) * 0.012;
        actor.body.rotation.x = -0.18;
        actor.body.rotation.z = 0;
        actor.armL.rotation.x = -0.45;
        actor.armR.rotation.x = -0.45;
        // Turn head gently toward visiting nurse/doctor when chatting!
        const chatTurn = target.interacting ? Math.sin(timeSec * 3.5 + actor.id) * 0.22 : 0;
        actor.headGroup.rotation.y = chatTurn;
        actor.headGroup.rotation.x = target.interacting ? Math.sin(timeSec * 5 + actor.id) * 0.08 : 0.05;
      } else if (dist > 0.08) {
        // Lively low-poly walking stride!
        actor.legL.visible = true;
        actor.legR.visible = true;
        actor.walkPhase += dt * 15;
        const swing = Math.sin(actor.walkPhase);
        actor.body.position.y = Math.abs(swing) * 0.12;
        actor.body.rotation.x = 0.08;
        actor.body.rotation.z = swing * 0.07;
        actor.legL.rotation.x = swing * 0.65;
        actor.legR.rotation.x = -swing * 0.65;
        actor.armL.rotation.x = -swing * 0.55;
        actor.armR.rotation.x = hasRightProp ? baseRightArmX + swing * 0.15 : swing * 0.55;
        actor.headGroup.rotation.y *= 0.85;
        actor.headGroup.rotation.x = 0;
      } else {
        // Standing / chatting / quarantined idle
        actor.legL.visible = true;
        actor.legR.visible = true;
        actor.body.position.y = Math.sin(timeSec * 2.4 + actor.id) * 0.015;
        actor.body.rotation.x *= 0.85;
        actor.body.rotation.z *= 0.85;
        actor.legL.rotation.x *= 0.8;
        actor.legR.rotation.x *= 0.8;

        if (target.interacting) {
          // Animated hallway/bedside conversation gestures!
          const chat = Math.sin(timeSec * 5.2 + actor.id * 1.7);
          actor.armL.rotation.x = -0.35 + chat * 0.28;
          actor.armR.rotation.x = baseRightArmX + (hasRightProp ? chat * 0.08 : -chat * 0.2);
          actor.headGroup.rotation.x = Math.sin(timeSec * 4.5 + actor.id) * 0.1;
          actor.headGroup.rotation.y = Math.sin(timeSec * 2.1 + actor.id) * 0.15;
        } else {
          actor.armL.rotation.x *= 0.85;
          actor.armR.rotation.x += (baseRightArmX - actor.armR.rotation.x) * 0.15;
          actor.headGroup.rotation.x *= 0.85;
          actor.headGroup.rotation.y = target.quarantined
            ? Math.sin(timeSec * 1.6 + actor.id) * 0.35
            : Math.sin(timeSec * 0.9 + actor.id) * 0.12;
        }
      }

      // ── Clinical Status Cheek Blush + Fever Wobble + Ground Halos ───────────
      const hl = actor.highlight;
      if (hl === "positive") {
        actor.cheekMat.color.setHex(0xff3b47);
        actor.headGroup.rotation.z = Math.sin(timeSec * 18 + actor.id) * 0.045;
      } else if (hl === "incubating") {
        actor.cheekMat.color.setHex(0xf59e2d);
        actor.headGroup.rotation.z = 0;
      } else {
        actor.cheekMat.color.setHex(0xf49797);
        actor.headGroup.rotation.z *= 0.85;
      }

      if (hl !== "none") {
        actor.haloMesh.visible = true;
        const mat = actor.haloMesh.material as THREE.MeshBasicMaterial;
        mat.color.setHex(HALO_COLORS[hl]);
        const pulse = hl === "positive" || hl === "incubating" || hl === "likely-source"
          ? 0.92 + 0.14 * Math.sin(timeSec * 5 + actor.id)
          : 1.0;
        actor.haloMesh.scale.setScalar(pulse);
        mat.opacity = hl === "clean" ? 0.68 : 0.9;
      } else {
        actor.haloMesh.visible = false;
      }

      if (hl === "likely-source") {
        actor.reticleMesh.visible = true;
        actor.reticleMesh.rotation.z = timeSec * 1.5;
      } else {
        actor.reticleMesh.visible = false;
      }

      const isHovered = this.hoveredId === actor.id || this.selectedId === actor.id;
      actor.hoverRing.visible = isHovered;
      if (isHovered) {
        actor.hoverRing.scale.setScalar(1.0 + 0.08 * Math.sin(timeSec * 6));
      }

      // Opening cinematic nurse cough pose override
      if (this.coughingId === actor.id && this.coughIntensity > 0.01) {
        const k = this.coughIntensity;
        actor.body.rotation.x = 0.30 * k;
        actor.body.position.y = -0.04 * k;
        actor.headGroup.rotation.x = 0.42 * k;
        actor.armL.rotation.x = -1.45 * k;
        actor.armL.rotation.z = -0.35 * k;
        actor.cheekMat.color.setHex(0xe03b43);
      }
    }
  }

  private coughingId: number | null = null;
  private coughIntensity = 0;

  setCoughing(personId: number | null, intensity = 0): void {
    this.coughingId = personId;
    this.coughIntensity = Math.max(0, Math.min(1, intensity));
  }

  dispose(): void {
    this.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
        else if (
          obj.material !== MAT_SHADOW &&
          obj.material !== MAT_PICK &&
          obj.material !== MAT_EYE &&
          obj.material !== MAT_GLASS &&
          obj.material !== MAT_WHITE &&
          obj.material !== MAT_SILVER &&
          obj.material !== MAT_CORAL &&
          obj.material !== MAT_WOOD &&
          obj.material !== MAT_COFFEE
        ) {
          (obj.material as THREE.Material).dispose();
        }
      }
    });
  }
}
