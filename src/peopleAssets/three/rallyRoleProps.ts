import * as THREE from 'three';
import { BONE_NAMES, BoneName, PropType, SpectatorSpec } from '../types/character';
import { getCountdownBoardTextures } from './textures';

export type PropSkinWeights = Array<[number, number]>;

export interface PropLoftRing {
  points: THREE.Vector3[];
  center: THREE.Vector3;
  weights: PropSkinWeights | PropSkinWeights[];
  color: THREE.Color | THREE.Color[];
}

export interface MeshBuilderLike {
  addTri(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    wa: PropSkinWeights,
    wb: PropSkinWeights,
    wc: PropSkinWeights,
    ca: THREE.Color,
    cb: THREE.Color,
    cc: THREE.Color,
    outwardHint?: THREE.Vector3,
    uvScale?: number
  ): void;
  addQuad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    wa: PropSkinWeights,
    wb: PropSkinWeights,
    wc: PropSkinWeights,
    wd: PropSkinWeights,
    color: THREE.Color,
    outwardOrigin?: THREE.Vector3
  ): void;
  addLoft(
    rings: PropLoftRing[],
    capStart?: boolean,
    capEnd?: boolean,
    facetContrast?: number
  ): void;
  addBox(
    center: THREE.Vector3,
    size: THREE.Vector3,
    weights: PropSkinWeights,
    color: THREE.Color,
    rotEuler?: THREE.Euler
  ): void;
}

const BONE_IDX: Record<BoneName, number> = BONE_NAMES.reduce(
  (acc, name, idx) => {
    acc[name] = idx;
    return acc;
  },
  {} as Record<BoneName, number>
);

function bi(name: BoneName): number {
  return BONE_IDX[name];
}

function shadeHex(hex: string, mult: number): THREE.Color {
  const c = new THREE.Color(hex);
  c.multiplyScalar(mult);
  c.r = Math.min(1, Math.max(0, c.r));
  c.g = Math.min(1, Math.max(0, c.g));
  c.b = Math.min(1, Math.max(0, c.b));
  return c;
}

function ringY(
  cx: number,
  y: number,
  cz: number,
  rx: number,
  rz: number,
  segs: number,
  weights: PropSkinWeights,
  color: THREE.Color | ((i: number) => THREE.Color)
): PropLoftRing {
  const points: THREE.Vector3[] = [];
  const colors: THREE.Color[] = [];
  const isFn = typeof color === 'function';
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    points.push(new THREE.Vector3(cx + Math.sin(a) * rx, y, cz + Math.cos(a) * rz));
    if (isFn) colors.push(color(i));
  }
  return {
    points,
    center: new THREE.Vector3(cx, y, cz),
    weights,
    color: isFn ? colors : color,
  };
}

function ringZ(
  cx: number,
  cy: number,
  z: number,
  rx: number,
  ry: number,
  segs: number,
  weights: PropSkinWeights,
  color: THREE.Color
): PropLoftRing {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    points.push(new THREE.Vector3(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, z));
  }
  return {
    points,
    center: new THREE.Vector3(cx, cy, z),
    weights,
    color,
  };
}

function ringX(
  x: number,
  cy: number,
  cz: number,
  ry: number,
  rz: number,
  segs: number,
  weights: PropSkinWeights,
  color: THREE.Color
): PropLoftRing {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    points.push(new THREE.Vector3(x, cy + Math.cos(a) * ry, cz + Math.sin(a) * rz));
  }
  return {
    points,
    center: new THREE.Vector3(x, cy, cz),
    weights,
    color,
  };
}

function addTubeSegment(
  mb: MeshBuilderLike,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  r0: number,
  r1: number,
  segs: number,
  weights: PropSkinWeights,
  color: THREE.Color,
  cap = true
) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  if (dir.lengthSq() < 1e-10) return;
  dir.normalize();
  const upRef =
    Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(dir, upRef).normalize();
  const v = new THREE.Vector3().crossVectors(dir, u).normalize();

  const makePts = (center: THREE.Vector3, r: number) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(
        center
          .clone()
          .addScaledVector(u, Math.cos(a) * r)
          .addScaledVector(v, Math.sin(a) * r)
      );
    }
    return pts;
  };

  mb.addLoft(
    [
      { points: makePts(p0, r0), center: p0.clone(), weights, color },
      { points: makePts(p1, r1), center: p1.clone(), weights, color },
    ],
    cap,
    cap,
    0.018
  );
}

/**
 * Adds a crisp 3D Night-Service Headlamp (elastic band + angled dual-LED pod + rear battery pack)
 * around the character's head/beanie/cap!
 */
export function buildMechanicHeadlamp(
  mb: MeshBuilderLike,
  headPos: THREE.Vector3,
  hs: number
) {
  const wHead: PropSkinWeights = [[bi('Head'), 1.0]];
  const strapCol = new THREE.Color('#14181f');
  const bodyCol = new THREE.Color('#27303d');
  const trimCol = new THREE.Color('#f59e0b');
  const bezelCol = new THREE.Color('#cbd5e1');
  const lensCol = new THREE.Color('#fef9c3');
  const rearLedCol = new THREE.Color('#ef4444');

  // Snug elastic headband around forehead (clears beanie/backwards-cap seamlessly)
  mb.addLoft(
    [
      ringY(0, headPos.y + 0.156 * hs, -0.004 * hs, 0.097 * hs, 0.112 * hs, 12, wHead, strapCol),
      ringY(0, headPos.y + 0.178 * hs, -0.005 * hs, 0.096 * hs, 0.111 * hs, 12, wHead, strapCol),
    ],
    false,
    false,
    0.01
  );

  // Front mounting bracket + angled rugged aluminum dual-LED lamp housing
  mb.addBox(
    new THREE.Vector3(0, headPos.y + 0.168 * hs, 0.111 * hs),
    new THREE.Vector3(0.068 * hs, 0.036 * hs, 0.022 * hs),
    wHead,
    bodyCol,
    new THREE.Euler(0.16, 0, 0)
  );
  // Safety-amber top accent bar & rubber power button
  mb.addBox(
    new THREE.Vector3(0, headPos.y + 0.186 * hs, 0.113 * hs),
    new THREE.Vector3(0.056 * hs, 0.008 * hs, 0.020 * hs),
    wHead,
    trimCol,
    new THREE.Euler(0.16, 0, 0)
  );

  // Twin recessed metal bezels + bright warm-white LED lenses
  for (const sx of [-0.017, 0.017]) {
    mb.addBox(
      new THREE.Vector3(sx * hs, headPos.y + 0.167 * hs, 0.123 * hs),
      new THREE.Vector3(0.024 * hs, 0.024 * hs, 0.009 * hs),
      wHead,
      bezelCol,
      new THREE.Euler(0.16, 0, 0)
    );
    mb.addBox(
      new THREE.Vector3(sx * hs, headPos.y + 0.167 * hs, 0.128 * hs),
      new THREE.Vector3(0.017 * hs, 0.017 * hs, 0.005 * hs),
      wHead,
      lensCol,
      new THREE.Euler(0.16, 0, 0)
    );
  }

  // Rear counterweight battery pack + tiny red safety tail indicator
  mb.addBox(
    new THREE.Vector3(0, headPos.y + 0.168 * hs, -0.119 * hs),
    new THREE.Vector3(0.058 * hs, 0.032 * hs, 0.018 * hs),
    wHead,
    bodyCol
  );
  mb.addBox(
    new THREE.Vector3(0, headPos.y + 0.168 * hs, -0.129 * hs),
    new THREE.Vector3(0.026 * hs, 0.008 * hs, 0.005 * hs),
    wHead,
    rearLedCol
  );
}

/**
 * Adds garment details for Hi-Vis Rally Marshall Vests, Workshop Mechanic Wearpacks,
 * and clean Standing Podium Rally Suits!
 */
export function buildRallyRoleGarmentDetails(
  mb: MeshBuilderLike,
  spec: SpectatorSpec,
  bindPos: Record<BoneName, THREE.Vector3>
) {
  const h = spec.heightScale;
  const sw = spec.shoulderScale * h;
  const ww = spec.waistScale * h;
  const hipsY = bindPos.Hips.y;
  const spineY = bindPos.Spine.y;
  const chestY = bindPos.Chest.y;
  const neckY = bindPos.Neck.y;

  const wWaist: PropSkinWeights = [
    [bi('Spine'), 0.78],
    [bi('Hips'), 0.22],
  ];
  const wRibs: PropSkinWeights = [
    [bi('Chest'), 0.68],
    [bi('Spine'), 0.32],
  ];
  const wChest: PropSkinWeights = [[bi('Chest'), 1.0]];
  const wHips: PropSkinWeights = [[bi('Hips'), 1.0]];

  if (spec.jacketStyle === 'marshall-vest') {
    const reflectCol = new THREE.Color('#f1f5f9');
    const darkTrim = new THREE.Color('#181c24');
    const badgeBlue = new THREE.Color('#1d4ed8');
    const chestBoost = spec.buildType === 'athletic' ? 1.04 : 1.0;

    // Two crisp 360-degree silver-white reflective safety bands wrapping waist & mid-chest
    mb.addLoft(
      [
        ringY(0, hipsY + 0.032 * h, 0.004 * h, 0.178 * ww, 0.117 * h, 10, wWaist, reflectCol),
        ringY(0, hipsY + 0.064 * h, 0.004 * h, 0.178 * ww, 0.118 * h, 10, wWaist, reflectCol),
      ],
      false,
      false,
      0.005
    );
    mb.addLoft(
      [
        ringY(0, spineY + 0.072 * h, 0.005 * h, 0.184 * sw * chestBoost, 0.121 * h, 10, wRibs, reflectCol),
        ringY(0, spineY + 0.104 * h, 0.005 * h, 0.186 * sw * chestBoost, 0.123 * h, 10, wRibs, reflectCol),
      ],
      false,
      false,
      0.005
    );

    // Vertical H-pattern reflective shoulder braces (front & back!)
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.095 * sw, chestY + 0.055 * h, 0.119 * h),
        new THREE.Vector3(0.028 * h, 0.175 * h, 0.008 * h),
        wRibs,
        reflectCol,
        new THREE.Euler(-0.08, 0, 0)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.095 * sw, chestY + 0.055 * h, -0.112 * h),
        new THREE.Vector3(0.028 * h, 0.175 * h, 0.008 * h),
        wRibs,
        reflectCol,
        new THREE.Euler(0.08, 0, 0)
      );
      // Over-shoulder strap join
      mb.addBox(
        new THREE.Vector3(s * 0.095 * sw, chestY + 0.163 * h, 0.002 * h),
        new THREE.Vector3(0.030 * h, 0.012 * h, 0.145 * h),
        wChest,
        reflectCol
      );
    }

    // Center dark front zipper + official FIA Marshall ID lanyard card + shoulder radio mic
    mb.addBox(
      new THREE.Vector3(0, (hipsY + neckY) * 0.5 - 0.01 * h, 0.116 * h),
      new THREE.Vector3(0.018 * h, neckY - hipsY - 0.01 * h, 0.010 * h),
      wRibs,
      darkTrim,
      new THREE.Euler(-0.08, 0, 0)
    );
    // Transparent ID badge on left chest
    mb.addBox(
      new THREE.Vector3(0.048 * sw, chestY + 0.082 * h, 0.126 * h),
      new THREE.Vector3(0.046 * h, 0.058 * h, 0.007 * h),
      wChest,
      reflectCol,
      new THREE.Euler(-0.08, 0, 0)
    );
    mb.addBox(
      new THREE.Vector3(0.048 * sw, chestY + 0.102 * h, 0.128 * h),
      new THREE.Vector3(0.046 * h, 0.016 * h, 0.007 * h),
      wChest,
      badgeBlue,
      new THREE.Euler(-0.08, 0, 0)
    );
    // Clipped shoulder speaker-mic on right chest
    mb.addBox(
      new THREE.Vector3(-0.055 * sw, chestY + 0.108 * h, 0.122 * h),
      new THREE.Vector3(0.032 * h, 0.048 * h, 0.018 * h),
      wChest,
      darkTrim,
      new THREE.Euler(-0.1, 0, 0.08)
    );
    // Dark inner shirt collar
    const sleeveCol = new THREE.Color(spec.sleeveContrastColor ?? '#1e2530');
    mb.addLoft(
      [
        ringY(0, neckY - 0.018 * h, -0.006 * h, 0.075 * sw, 0.073 * h, 10, wChest, sleeveCol),
        ringY(0, neckY + 0.012 * h, -0.006 * h, 0.068 * sw, 0.067 * h, 10, [[bi('Chest'), 0.45], [bi('Neck'), 0.55]], sleeveCol),
      ],
      false,
      true,
      0.015
    );
  } else if (spec.jacketStyle === 'mechanic-wearpack') {
    const accent = new THREE.Color(spec.jacketSecondaryColor);
    const pocketDark = shadeHex(spec.jacketColor, 0.82);
    const beltBlack = new THREE.Color('#161920');
    const metalCol = new THREE.Color('#cbd5e1');
    const chestBoost = spec.buildType === 'athletic' ? 1.04 : 1.0;

    // 1. Contrast team shoulder yoke & reflective chest piping band
    mb.addLoft(
      [
        ringY(0, chestY + 0.105 * h, 0.003 * h, 0.197 * sw * chestBoost, 0.119 * h, 10, wChest, accent),
        ringY(0, chestY + 0.132 * h, 0.001 * h, 0.188 * sw * chestBoost, 0.112 * h, 10, wChest, accent),
      ],
      false,
      false,
      0.01
    );

    // 2. Twin workshop buttoned chest pockets + pen/screwdriver clip
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.078 * sw, chestY + 0.056 * h, 0.122 * h),
        new THREE.Vector3(0.064 * h, 0.068 * h, 0.014 * h),
        wRibs,
        pocketDark,
        new THREE.Euler(-0.06, 0, 0)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.078 * sw, chestY + 0.084 * h, 0.125 * h),
        new THREE.Vector3(0.066 * h, 0.016 * h, 0.016 * h),
        wRibs,
        accent,
        new THREE.Euler(-0.06, 0, 0)
      );
    }
    // Tiny silver pen/driver in left chest pocket
    mb.addBox(
      new THREE.Vector3(0.092 * sw, chestY + 0.098 * h, 0.124 * h),
      new THREE.Vector3(0.008 * h, 0.032 * h, 0.008 * h),
      wChest,
      metalCol
    );

    // 3. Center coverall zipper & neat stand-up workshop collar
    mb.addBox(
      new THREE.Vector3(0, (hipsY + neckY) * 0.5, 0.116 * h),
      new THREE.Vector3(0.016 * h, neckY - hipsY - 0.02 * h, 0.010 * h),
      wRibs,
      beltBlack,
      new THREE.Euler(-0.08, 0, 0)
    );
    mb.addLoft(
      [
        ringY(0, neckY - 0.016 * h, -0.006 * h, 0.076 * sw, 0.073 * h, 10, wChest, pocketDark),
        ringY(0, neckY + 0.010 * h, -0.006 * h, 0.070 * sw, 0.068 * h, 10, [[bi('Chest'), 0.45], [bi('Neck'), 0.55]], accent),
      ],
      false,
      true,
      0.012
    );

    // 4. Heavy-duty nylon mechanic tool belt + silver buckle + side tool pouch!
    mb.addLoft(
      [
        ringY(0, spineY - 0.022 * h, 0.004 * h, 0.178 * ww, 0.118 * h, 10, wWaist, beltBlack),
        ringY(0, spineY + 0.022 * h, 0.004 * h, 0.178 * ww, 0.118 * h, 10, wWaist, beltBlack),
      ],
      false,
      false,
      0.01
    );
    mb.addBox(
      new THREE.Vector3(0, spineY, 0.123 * h),
      new THREE.Vector3(0.048 * h, 0.038 * h, 0.014 * h),
      wWaist,
      metalCol
    );
    // Side utility tool pouch on left hip (+X) with protruding silver spanner tip
    mb.addBox(
      new THREE.Vector3(0.178 * ww, hipsY + 0.048 * h, 0.02 * h),
      new THREE.Vector3(0.034 * h, 0.105 * h, 0.076 * h),
      wHips,
      beltBlack,
      new THREE.Euler(0, 0, -0.08)
    );
    mb.addBox(
      new THREE.Vector3(0.184 * ww, hipsY + 0.112 * h, 0.032 * h),
      new THREE.Vector3(0.012 * h, 0.044 * h, 0.022 * h),
      wHips,
      metalCol,
      new THREE.Euler(0, 0, -0.1)
    );
  } else if (spec.jacketStyle === 'rally-suit' && spec.isPodiumSuit) {
    // Crisp motorsport sponsor patches & clean chest stripe on standing Podium Rally Suits
    const accent = new THREE.Color(spec.jacketSecondaryColor);
    const white = new THREE.Color('#f8fafc');
    const gold = new THREE.Color('#f59e0b');
    const chestBoost = spec.buildType === 'athletic' ? 1.04 : 1.0;

    // Front horizontal team chest band (only on front, super sleek!)
    mb.addBox(
      new THREE.Vector3(0, chestY + 0.068 * h, 0.122 * h),
      new THREE.Vector3(0.22 * sw * chestBoost, 0.042 * h, 0.007 * h),
      wRibs,
      accent,
      new THREE.Euler(-0.06, 0, 0)
    );
    // Crisp white central sponsor logo plaque + twin upper-chest badges
    mb.addBox(
      new THREE.Vector3(0, chestY + 0.068 * h, 0.126 * h),
      new THREE.Vector3(0.096 * h, 0.022 * h, 0.005 * h),
      wRibs,
      white,
      new THREE.Euler(-0.06, 0, 0)
    );
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.076 * sw, chestY + 0.120 * h, 0.115 * h),
        new THREE.Vector3(0.044 * h, 0.018 * h, 0.006 * h),
        wChest,
        s === 1 ? gold : white,
        new THREE.Euler(-0.18, 0, 0)
      );
    }
    // Subtle center front Nomex zipper line
    mb.addBox(
      new THREE.Vector3(0, (spineY + neckY) * 0.5, 0.119 * h),
      new THREE.Vector3(0.011 * h, neckY - spineY - 0.03 * h, 0.006 * h),
      wRibs,
      shadeHex(spec.jacketColor, 0.72),
      new THREE.Euler(-0.08, 0, 0)
    );
  }
}

/**
 * Adds reinforced dark workshop knee pads on Mechanic Wearpack legs!
 */
export function buildMechanicKneePads(
  mb: MeshBuilderLike,
  kneePos: THREE.Vector3,
  uLegIdx: number,
  lLegIdx: number,
  accentHex: string,
  h: number
) {
  const wKnee: PropSkinWeights = [
    [uLegIdx, 0.45],
    [lLegIdx, 0.55],
  ];
  const padCol = new THREE.Color('#161920');
  const accent = new THREE.Color(accentHex);

  mb.addBox(
    new THREE.Vector3(kneePos.x, kneePos.y + 0.004 * h, 0.068 * h),
    new THREE.Vector3(0.096 * h, 0.118 * h, 0.026 * h),
    wKnee,
    padCol
  );
  mb.addBox(
    new THREE.Vector3(kneePos.x, kneePos.y + 0.048 * h, 0.076 * h),
    new THREE.Vector3(0.082 * h, 0.014 * h, 0.014 * h),
    wKnee,
    accent
  );
}

/**
 * Builds all 16 new skinned 3D Rally World Props!
 * Returns true if the prop was handled here.
 */
export function buildRallyRoleProp(
  mb: MeshBuilderLike,
  prop: PropType,
  spec: SpectatorSpec,
  bindPos: Record<BoneName, THREE.Vector3>
): boolean {
  const h = spec.heightScale;

  if (prop === 'start-countdown-board') {
    const pR = bindPos.Prop_R;
    const wBoard: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const frameDark = new THREE.Color('#181d26');
    const aluminum = new THREE.Color('#94a3b8');
    const bumperYellow = new THREE.Color('#f59e0b');
    const gripBlack = new THREE.Color('#0f1319');

    // Centered at +0.21*h from Prop_R so right hand grabs right handle (dx=0) & left hand grabs left handle (dx=0.42*h)!
    const cx = pR.x + 0.21 * h;
    const cy = pR.y + 0.02 * h;
    const cz = pR.z + 0.015 * h;

    // Main beveled display chassis
    mb.addBox(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Vector3(0.36 * h, 0.36 * h, 0.028 * h),
      wBoard,
      frameDark
    );
    // Silver brushed outer perimeter frame rails
    for (const sy of [-0.175, 0.175]) {
      mb.addBox(
        new THREE.Vector3(cx, cy + sy * h, cz),
        new THREE.Vector3(0.372 * h, 0.020 * h, 0.033 * h),
        wBoard,
        aluminum
      );
    }
    for (const sx of [-0.175, 0.175]) {
      mb.addBox(
        new THREE.Vector3(cx + sx * h, cy, cz),
        new THREE.Vector3(0.020 * h, 0.36 * h, 0.033 * h),
        wBoard,
        aluminum
      );
    }
    // 4 High-Vis safety bumper corners
    for (const sx of [-0.172, 0.172]) {
      for (const sy of [-0.172, 0.172]) {
        mb.addBox(
          new THREE.Vector3(cx + sx * h, cy + sy * h, cz),
          new THREE.Vector3(0.044 * h, 0.044 * h, 0.038 * h),
          wBoard,
          bumperYellow
        );
      }
    }
    // Twin side tubular handles (right handle at pR.x, left handle at pR.x + 0.42*h)
    for (const side of [-1, 1] as const) {
      const hx = side === -1 ? pR.x : pR.x + 0.42 * h;
      const attachX = cx + side * 0.18 * h;
      addTubeSegment(
        mb,
        new THREE.Vector3(hx, pR.y - 0.075 * h, pR.z),
        new THREE.Vector3(hx, pR.y + 0.075 * h, pR.z),
        0.013 * h,
        0.013 * h,
        6,
        wBoard,
        gripBlack
      );
      for (const by of [-0.068, 0.068]) {
        addTubeSegment(
          mb,
          new THREE.Vector3(hx, pR.y + by * h, pR.z),
          new THREE.Vector3(attachX, pR.y + by * h, cz),
          0.010 * h,
          0.010 * h,
          6,
          wBoard,
          aluminum
        );
      }
    }
    // Rear electronics/battery enclosure + antenna stub on top
    mb.addBox(
      new THREE.Vector3(cx, cy - 0.02 * h, cz - 0.024 * h),
      new THREE.Vector3(0.20 * h, 0.16 * h, 0.026 * h),
      wBoard,
      new THREE.Color('#27303f')
    );
    mb.addBox(
      new THREE.Vector3(cx + 0.11 * h, cy + 0.22 * h, cz - 0.004 * h),
      new THREE.Vector3(0.010 * h, 0.095 * h, 0.010 * h),
      wBoard,
      gripBlack
    );
    return true;
  }

  if (prop === 'checkered-flag' || prop === 'yellow-flag') {
    const pR = bindPos.Prop_R;
    const wFlag: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const isCheckered = prop === 'checkered-flag';
    const poleCol = new THREE.Color(isCheckered ? '#cbd5e1' : '#a16207');
    const gripCol = new THREE.Color('#181c22');
    const finialCol = new THREE.Color('#f59e0b');

    const poleTop = pR.y + 0.68 * h;
    // Rubber grip sleeve around hand
    mb.addLoft(
      [
        ringY(pR.x, pR.y - 0.13 * h, pR.z, 0.015 * h, 0.015 * h, 6, wFlag, gripCol),
        ringY(pR.x, pR.y + 0.08 * h, pR.z, 0.015 * h, 0.015 * h, 6, wFlag, gripCol),
      ],
      true,
      true,
      0.015
    );
    // Main sturdy flag pole
    mb.addLoft(
      [
        ringY(pR.x, pR.y + 0.08 * h, pR.z, 0.011 * h, 0.011 * h, 6, wFlag, poleCol),
        ringY(pR.x, poleTop, pR.z, 0.010 * h, 0.010 * h, 6, wFlag, poleCol),
      ],
      false,
      true,
      0.018
    );
    // Golden top finial knob
    mb.addBox(
      new THREE.Vector3(pR.x, poleTop + 0.018 * h, pR.z),
      new THREE.Vector3(0.026 * h, 0.028 * h, 0.026 * h),
      wFlag,
      finialCol
    );

    // Double-sided undulating flag cloth along +Z from pole
    const cols = isCheckered ? 8 : 6;
    const rows = isCheckered ? 6 : 5;
    const flagW = (isCheckered ? 0.49 : 0.46) * h;
    const flagH = (isCheckered ? 0.39 : 0.36) * h;
    const yBase = poleTop - flagH - 0.01 * h;

    const white = new THREE.Color('#f8fafc');
    const black = new THREE.Color('#14171d');
    const yellowBright = new THREE.Color('#facc15');
    const yellowDeep = new THREE.Color('#eab308');
    const sleeveBlack = new THREE.Color('#1f242c');

    const makePt = (u: number, v: number, thick: number) => {
      // u = 0..1 vertically (bottom->top), v = 0..1 horizontally (pole->tip)
      const wave =
        Math.sin(v * Math.PI * 1.9 + u * 0.6) * v * 0.044 * h +
        Math.cos(u * Math.PI) * v * 0.01 * h;
      const droop = -v * v * 0.055 * h;
      return new THREE.Vector3(
        pR.x + wave + thick,
        yBase + u * flagH + droop,
        pR.z + 0.011 * h + v * flagW
      );
    };

    for (let ir = 0; ir < rows; ir++) {
      for (let ic = 0; ic < cols; ic++) {
        const u0 = ir / rows;
        const u1 = (ir + 1) / rows;
        const v0 = ic / cols;
        const v1 = (ic + 1) / cols;

        let col: THREE.Color;
        if (isCheckered) {
          col = (ir + ic) % 2 === 0 ? white : black;
        } else {
          // Authentic bright FIA Yellow hazard flag with crisp dark pole sleeve & subtle wave shading
          col = ic === 0 && v1 <= 0.18 ? yellowDeep : (ir + ic) % 2 === 0 ? yellowBright : yellowDeep;
          if (ic === 0 && (ir === 0 || ir === rows - 1)) col = sleeveBlack;
        }

        const p00 = makePt(u0, v0, 0.0045 * h);
        const p10 = makePt(u1, v0, 0.0045 * h);
        const p11 = makePt(u1, v1, 0.0045 * h);
        const p01 = makePt(u0, v1, 0.0045 * h);
        mb.addQuad(
          p00,
          p10,
          p11,
          p01,
          wFlag,
          wFlag,
          wFlag,
          wFlag,
          col,
          new THREE.Vector3(pR.x - 1, yBase + flagH * 0.5, pR.z + flagW * 0.5)
        );

        const b00 = makePt(u0, v0, -0.0045 * h);
        const b10 = makePt(u1, v0, -0.0045 * h);
        const b11 = makePt(u1, v1, -0.0045 * h);
        const b01 = makePt(u0, v1, -0.0045 * h);
        const colBack = col.clone().multiplyScalar(0.94);
        mb.addQuad(
          b00,
          b01,
          b11,
          b10,
          wFlag,
          wFlag,
          wFlag,
          wFlag,
          colBack,
          new THREE.Vector3(pR.x + 1, yBase + flagH * 0.5, pR.z + flagW * 0.5)
        );
      }
    }
    return true;
  }

  if (prop === 'marshall-radio-left') {
    const pL = bindPos.Prop_L;
    const wRad: PropSkinWeights = [[bi('Prop_L'), 1.0]];
    const bodyCol = new THREE.Color('#181c22');
    const accent = new THREE.Color('#f97316');
    const ledGreen = new THREE.Color('#22c55e');

    mb.addBox(
      new THREE.Vector3(pL.x, pL.y + 0.015 * h, pL.z),
      new THREE.Vector3(0.038 * h, 0.112 * h, 0.052 * h),
      wRad,
      bodyCol
    );
    // PTT button on side
    mb.addBox(
      new THREE.Vector3(pL.x + 0.021 * h, pL.y + 0.03 * h, pL.z),
      new THREE.Vector3(0.008 * h, 0.034 * h, 0.018 * h),
      wRad,
      accent
    );
    // Top whip antenna + status LED
    mb.addBox(
      new THREE.Vector3(pL.x - 0.008 * h, pL.y + 0.118 * h, pL.z - 0.008 * h),
      new THREE.Vector3(0.009 * h, 0.102 * h, 0.009 * h),
      wRad,
      new THREE.Color('#0f1318')
    );
    mb.addBox(
      new THREE.Vector3(pL.x + 0.008 * h, pL.y + 0.074 * h, pL.z + 0.012 * h),
      new THREE.Vector3(0.010 * h, 0.008 * h, 0.010 * h),
      wRad,
      ledGreen
    );
    return true;
  }

  if (prop === 'impact-wrench') {
    const pR = bindPos.Prop_R;
    const wGun: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const redBody = new THREE.Color(spec.id === 42 ? '#0284c7' : '#dc2626');
    const gripBlack = new THREE.Color('#191d24');
    const silverNose = new THREE.Color('#cbd5e1');
    const darkSteel = new THREE.Color('#334155');
    const socketCol = new THREE.Color('#e2e8f0');
    const accentRing = new THREE.Color('#facc15');

    // Ergonomic rubber pistol grip right inside hand (Prop_R)
    mb.addBox(
      new THREE.Vector3(pR.x, pR.y - 0.012 * h, pR.z - 0.006 * h),
      new THREE.Vector3(0.038 * h, 0.118 * h, 0.048 * h),
      wGun,
      gripBlack,
      new THREE.Euler(-0.18, 0, 0)
    );
    // Bottom lithium battery pack + trim
    mb.addBox(
      new THREE.Vector3(pR.x, pR.y - 0.088 * h, pR.z + 0.004 * h),
      new THREE.Vector3(0.068 * h, 0.046 * h, 0.095 * h),
      wGun,
      gripBlack
    );
    mb.addBox(
      new THREE.Vector3(pR.x, pR.y - 0.068 * h, pR.z + 0.004 * h),
      new THREE.Vector3(0.070 * h, 0.010 * h, 0.097 * h),
      wGun,
      redBody
    );
    // Trigger finger button
    mb.addBox(
      new THREE.Vector3(pR.x, pR.y + 0.024 * h, pR.z + 0.028 * h),
      new THREE.Vector3(0.016 * h, 0.026 * h, 0.020 * h),
      wGun,
      accentRing
    );
    // Upper motor housing + metallic front hammer barrel along +Z
    const by = pR.y + 0.066 * h;
    mb.addLoft(
      [
        ringZ(pR.x, by, pR.z - 0.072 * h, 0.036 * h, 0.040 * h, 8, wGun, gripBlack),
        ringZ(pR.x, by, pR.z - 0.056 * h, 0.042 * h, 0.045 * h, 8, wGun, redBody),
        ringZ(pR.x, by, pR.z + 0.042 * h, 0.041 * h, 0.044 * h, 8, wGun, redBody),
        ringZ(pR.x, by, pR.z + 0.052 * h, 0.038 * h, 0.040 * h, 8, wGun, silverNose),
        ringZ(pR.x, by, pR.z + 0.112 * h, 0.028 * h, 0.028 * h, 8, wGun, silverNose),
        ringZ(pR.x, by, pR.z + 0.130 * h, 0.016 * h, 0.016 * h, 8, wGun, darkSteel),
      ],
      true,
      true,
      0.02
    );
    // Extended motorsport 19mm wheel-nut impact socket!
    mb.addLoft(
      [
        ringZ(pR.x, by, pR.z + 0.130 * h, 0.022 * h, 0.022 * h, 6, wGun, socketCol),
        ringZ(pR.x, by, pR.z + 0.155 * h, 0.023 * h, 0.023 * h, 6, wGun, accentRing),
        ringZ(pR.x, by, pR.z + 0.205 * h, 0.022 * h, 0.022 * h, 6, wGun, socketCol),
      ],
      true,
      true,
      0.018
    );
    return true;
  }

  if (prop === 'rally-quick-jack') {
    const pR = bindPos.Prop_R;
    const wJack: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const redFrame = new THREE.Color('#dc2626');
    const silverBar = new THREE.Color('#cbd5e1');
    const gripBlack = new THREE.Color('#181c22');
    const yellowPad = new THREE.Color('#f59e0b');
    const wheelRubber = new THREE.Color('#1e2229');

    // Right hand at pR.x, center line at pR.x + 0.19*h, left hand at pR.x + 0.38*h
    const cx = pR.x + 0.19 * h;
    const cy = pR.y;
    const cz = pR.z;

    // Top T-bar cross handle + twin black rubber grips
    addTubeSegment(
      mb,
      new THREE.Vector3(pR.x - 0.03 * h, cy, cz),
      new THREE.Vector3(pR.x + 0.41 * h, cy, cz),
      0.015 * h,
      0.015 * h,
      8,
      wJack,
      silverBar
    );
    for (const gx of [pR.x, pR.x + 0.38 * h]) {
      addTubeSegment(
        mb,
        new THREE.Vector3(gx - 0.055 * h, cy, cz),
        new THREE.Vector3(gx + 0.055 * h, cy, cz),
        0.020 * h,
        0.020 * h,
        8,
        wJack,
        gripBlack
      );
    }

    // Pivot axle rests cleanly so wheel bottoms hit y=0 when Prop_R is at y = 0.96*h!
    const axleY = cy - 0.895 * h;
    const axleZ = cz + 0.26 * h;

    // Main angled crimson leverage shaft
    addTubeSegment(
      mb,
      new THREE.Vector3(cx, cy, cz),
      new THREE.Vector3(cx, axleY + 0.02 * h, axleZ),
      0.022 * h,
      0.025 * h,
      8,
      wJack,
      redFrame
    );

    // Triangular motorsport truss braces connecting lower shaft to wheel axle ends
    const braceMidY = cy - 0.56 * h;
    const braceMidZ = cz + 0.16 * h;
    for (const s of [-1, 1] as const) {
      addTubeSegment(
        mb,
        new THREE.Vector3(cx, braceMidY, braceMidZ),
        new THREE.Vector3(cx + s * 0.145 * h, axleY + 0.01 * h, axleZ),
        0.013 * h,
        0.013 * h,
        6,
        wJack,
        redFrame
      );
    }

    // Wide horizontal steel wheel axle + twin heavy-duty rollers (radius 0.065*h -> bottom at -0.96*h!)
    addTubeSegment(
      mb,
      new THREE.Vector3(cx - 0.175 * h, axleY, axleZ),
      new THREE.Vector3(cx + 0.175 * h, axleY, axleZ),
      0.016 * h,
      0.016 * h,
      8,
      wJack,
      silverBar
    );
    for (const s of [-1, 1] as const) {
      const wx = cx + s * 0.155 * h;
      mb.addLoft(
        [
          ringX(wx - 0.022 * h, axleY, axleZ, 0.065 * h, 0.065 * h, 10, wJack, wheelRubber),
          ringX(wx + 0.022 * h, axleY, axleZ, 0.065 * h, 0.065 * h, 10, wJack, wheelRubber),
        ],
        true,
        true,
        0.02
      );
      mb.addLoft(
        [
          ringX(wx - 0.024 * h, axleY, axleZ, 0.032 * h, 0.032 * h, 6, wJack, silverBar),
          ringX(wx + 0.024 * h, axleY, axleZ, 0.032 * h, 0.032 * h, 6, wJack, silverBar),
        ],
        true,
        true,
        0.015
      );
    }

    // Forward horizontal rally quick-lift cradle arm + safety-yellow rubber lifting pad
    addTubeSegment(
      mb,
      new THREE.Vector3(cx - 0.08 * h, axleY + 0.02 * h, axleZ),
      new THREE.Vector3(cx - 0.06 * h, axleY + 0.055 * h, axleZ + 0.27 * h),
      0.018 * h,
      0.016 * h,
      6,
      wJack,
      redFrame
    );
    addTubeSegment(
      mb,
      new THREE.Vector3(cx + 0.08 * h, axleY + 0.02 * h, axleZ),
      new THREE.Vector3(cx + 0.06 * h, axleY + 0.055 * h, axleZ + 0.27 * h),
      0.018 * h,
      0.016 * h,
      6,
      wJack,
      redFrame
    );
    mb.addBox(
      new THREE.Vector3(cx, axleY + 0.072 * h, axleZ + 0.285 * h),
      new THREE.Vector3(0.19 * h, 0.036 * h, 0.085 * h),
      wJack,
      yellowPad
    );
    mb.addBox(
      new THREE.Vector3(cx, axleY + 0.098 * h, axleZ + 0.285 * h),
      new THREE.Vector3(0.16 * h, 0.018 * h, 0.068 * h),
      wJack,
      gripBlack
    );
    return true;
  }

  if (prop === 'gravel-spare-tire') {
    // Bound to Chest so both IK arms cradle the heavy gravel wheel cleanly with zero drift!
    const wTire: PropSkinWeights = [[bi('Chest'), 1.0]];
    const cx = 0;
    const cy = bindPos.Chest.y - 0.11 * h;
    const cz = 0.265 * h;
    const halfW = 0.086 * h;
    const rOuter = 0.238 * h;
    const rShoulder = 0.224 * h;
    const rRim = 0.132 * h;
    const segs = 16;

    const rubberDark = new THREE.Color('#1c1f24');
    const rubberMid = new THREE.Color('#262a31');
    const treadCol = new THREE.Color('#14171b');
    const rimWhite = new THREE.Color('#f4f7fb');
    const rimShade = new THREE.Color('#cbd5e1');
    const hubDark = new THREE.Color('#1f2937');
    const stencilYellow = new THREE.Color('#facc15');

    // Outer tire carcass loft along Z (slight axial taper guarantees outward normals on both sidewalls!)
    mb.addLoft(
      [
        ringZ(cx, cy, cz - halfW * 1.02, rRim, rRim, segs, wTire, rimShade),
        ringZ(cx, cy, cz - halfW * 0.94, rShoulder, rShoulder, segs, wTire, rubberMid),
        ringZ(cx, cy, cz - halfW * 0.70, rOuter, rOuter, segs, wTire, rubberDark),
        ringZ(cx, cy, cz + halfW * 0.70, rOuter, rOuter, segs, wTire, rubberDark),
        ringZ(cx, cy, cz + halfW * 0.94, rShoulder, rShoulder, segs, wTire, rubberMid),
        ringZ(cx, cy, cz + halfW * 1.02, rRim, rRim, segs, wTire, rubberMid),
      ],
      true,
      false,
      0.018
    );

    // Chunky directional rally gravel tread blocks around circumference
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      for (const zOff of [-0.042, 0.042]) {
        const bx = cx + cosA * (rOuter + 0.008 * h);
        const by = cy + sinA * (rOuter + 0.008 * h);
        mb.addBox(
          new THREE.Vector3(bx, by, cz + zOff * h),
          new THREE.Vector3(0.020 * h, 0.056 * h, 0.058 * h),
          wTire,
          treadCol,
          new THREE.Euler(0, 0, a)
        );
      }
    }

    // White rally OZ/Speedline multi-spoke rim on front (+Z)
    mb.addLoft(
      [
        ringZ(cx, cy, cz + halfW * 0.52, rRim * 0.94, rRim * 0.94, 12, wTire, hubDark),
        ringZ(cx, cy, cz + halfW * 0.95, rRim * 0.98, rRim * 0.98, 12, wTire, rimWhite),
      ],
      true,
      false,
      0.015
    );
    // 8 radial gravel-wheel spokes
    for (let s = 0; s < 8; s++) {
      const a = (s / 8) * Math.PI * 2;
      const sx = cx + Math.cos(a) * (rRim * 0.56);
      const sy = cy + Math.sin(a) * (rRim * 0.56);
      mb.addBox(
        new THREE.Vector3(sx, sy, cz + halfW * 0.88),
        new THREE.Vector3(rRim * 0.84, 0.024 * h, 0.018 * h),
        wTire,
        rimWhite,
        new THREE.Euler(0, 0, a)
      );
    }
    // Recessed center hub + red rally center cap
    mb.addLoft(
      [
        ringZ(cx, cy, cz + halfW * 0.72, 0.052 * h, 0.052 * h, 10, wTire, rimShade),
        ringZ(cx, cy, cz + halfW * 0.96, 0.048 * h, 0.048 * h, 10, wTire, rimWhite),
        ringZ(cx, cy, cz + halfW * 1.04, 0.024 * h, 0.024 * h, 10, wTire, new THREE.Color('#dc2626')),
      ],
      true,
      true,
      0.015
    );
    // Yellow sidewall tire-brand stencil arcs at top & bottom
    for (const dir of [-1, 1]) {
      for (const da of [-0.24, 0, 0.24]) {
        const a = dir * Math.PI * 0.5 + da;
        mb.addBox(
          new THREE.Vector3(cx + Math.cos(a) * 0.178 * h, cy + Math.sin(a) * 0.178 * h, cz + halfW + 0.003 * h),
          new THREE.Vector3(0.024 * h, 0.036 * h, 0.006 * h),
          wTire,
          stencilYellow,
          new THREE.Euler(0, 0, a)
        );
      }
    }
    return true;
  }

  if (prop === 'hip-rally-helmet') {
    const pL = bindPos.Prop_L;
    const wHelm: PropSkinWeights = [[bi('Prop_L'), 1.0]];
    const shellHex = spec.hipHelmetColor ?? spec.jacketColor;
    const stripeHex = spec.hipHelmetStripeColor ?? spec.jacketSecondaryColor;
    const shellCol = new THREE.Color(shellHex);
    const stripeCol = new THREE.Color(stripeHex);
    const linerBlack = new THREE.Color('#14171c');
    const silverCol = new THREE.Color('#cbd5e1');

    // Rests cleanly on top of left hand/forearm tucked beside the hip!
    const hx = pL.x + 0.008 * h;
    const hy = pL.y + 0.095 * h;
    const hz = pL.z - 0.008 * h;

    const stripeRing = (i: number) => (i === 0 || i === 5 ? stripeCol : shellCol);
    // Sculpted 10-segment rounded WRC open-face shell
    mb.addLoft(
      [
        ringY(hx, hy - 0.072 * h, hz - 0.006 * h, 0.098 * h, 0.112 * h, 10, wHelm, linerBlack),
        ringY(hx, hy - 0.048 * h, hz - 0.004 * h, 0.112 * h, 0.128 * h, 10, wHelm, stripeRing),
        ringY(hx, hy + 0.008 * h, hz, 0.120 * h, 0.136 * h, 10, wHelm, stripeRing),
        ringY(hx, hy + 0.068 * h, hz - 0.004 * h, 0.106 * h, 0.122 * h, 10, wHelm, stripeRing),
        ringY(hx, hy + 0.108 * h, hz - 0.008 * h, 0.064 * h, 0.076 * h, 10, wHelm, stripeCol),
      ],
      true,
      true,
      0.022
    );
    // Dark open-face inner cavity visor opening facing forward (+Z)
    mb.addBox(
      new THREE.Vector3(hx, hy - 0.008 * h, hz + 0.102 * h),
      new THREE.Vector3(0.145 * h, 0.112 * h, 0.058 * h),
      wHelm,
      linerBlack
    );
    // Rally sun-peak visor overhanging the forehead of the carried helmet
    mb.addBox(
      new THREE.Vector3(hx, hy + 0.056 * h, hz + 0.132 * h),
      new THREE.Vector3(0.168 * h, 0.014 * h, 0.088 * h),
      wHelm,
      stripeCol,
      new THREE.Euler(0.18, 0, 0)
    );
    // Integrated Stilo-style curved cheek-boom intercom mic + foam tip
    mb.addBox(
      new THREE.Vector3(hx + 0.068 * h, hy - 0.036 * h, hz + 0.136 * h),
      new THREE.Vector3(0.082 * h, 0.024 * h, 0.022 * h),
      wHelm,
      linerBlack,
      new THREE.Euler(0, 0.35, 0)
    );
    // Side HANS metal anchor posts
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(hx + s * 0.116 * h, hy - 0.018 * h, hz - 0.02 * h),
        new THREE.Vector3(0.012 * h, 0.024 * h, 0.024 * h),
        wHelm,
        silverCol
      );
    }
    return true;
  }

  if (prop === 'victory-trophy') {
    // Grand 2-handed golden WRC Championship Trophy Cup (center at dx = +0.135*h, handles at 0 and +0.27*h!)
    const pR = bindPos.Prop_R;
    const wCup: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const cx = pR.x + 0.135 * h;
    const cy = pR.y;
    const cz = pR.z;

    const ebony = new THREE.Color('#18181b');
    const goldBright = new THREE.Color('#fde047');
    const goldMain = new THREE.Color('#f59e0b');
    const goldDeep = new THREE.Color('#b45309');

    // Stepped ebony pedestal base + front engraved gold nameplate
    mb.addBox(
      new THREE.Vector3(cx, cy - 0.125 * h, cz),
      new THREE.Vector3(0.155 * h, 0.036 * h, 0.145 * h),
      wCup,
      ebony
    );
    mb.addBox(
      new THREE.Vector3(cx, cy - 0.075 * h, cz),
      new THREE.Vector3(0.128 * h, 0.072 * h, 0.120 * h),
      wCup,
      ebony
    );
    mb.addBox(
      new THREE.Vector3(cx, cy - 0.075 * h, cz + 0.062 * h),
      new THREE.Vector3(0.088 * h, 0.042 * h, 0.008 * h),
      wCup,
      goldBright
    );

    // Fluted gold stem + wide flared championship chalice bowl
    mb.addLoft(
      [
        ringY(cx, cy - 0.038 * h, cz, 0.056 * h, 0.056 * h, 10, wCup, goldMain),
        ringY(cx, cy - 0.015 * h, cz, 0.028 * h, 0.028 * h, 10, wCup, goldDeep),
        ringY(cx, cy + 0.022 * h, cz, 0.042 * h, 0.042 * h, 10, wCup, goldBright),
        ringY(cx, cy + 0.052 * h, cz, 0.032 * h, 0.032 * h, 10, wCup, goldDeep),
        ringY(cx, cy + 0.095 * h, cz, 0.078 * h, 0.078 * h, 10, wCup, goldMain),
        ringY(cx, cy + 0.195 * h, cz, 0.102 * h, 0.102 * h, 10, wCup, goldBright),
        ringY(cx, cy + 0.258 * h, cz, 0.118 * h, 0.118 * h, 10, wCup, goldBright),
        ringY(cx, cy + 0.274 * h, cz, 0.124 * h, 0.124 * h, 10, wCup, goldMain),
        ringY(cx, cy + 0.242 * h, cz, 0.096 * h, 0.096 * h, 10, wCup, goldDeep),
      ],
      true,
      true,
      0.025
    );

    // Sweeping twin curved golden ear-handles reaching right down to both hands (cx ± 0.135*h, cy)
    for (const s of [-1, 1] as const) {
      const pts = [
        new THREE.Vector3(cx + s * 0.052 * h, cy - 0.045 * h, cz),
        new THREE.Vector3(cx + s * 0.135 * h, cy - 0.02 * h, cz),
        new THREE.Vector3(cx + s * 0.148 * h, cy + 0.11 * h, cz),
        new THREE.Vector3(cx + s * 0.155 * h, cy + 0.21 * h, cz),
        new THREE.Vector3(cx + s * 0.108 * h, cy + 0.242 * h, cz),
      ];
      for (let i = 0; i < pts.length - 1; i++) {
        addTubeSegment(mb, pts[i], pts[i + 1], 0.012 * h, 0.012 * h, 6, wCup, goldBright);
      }
    }
    return true;
  }

  if (prop === 'codriver-trophy') {
    const pR = bindPos.Prop_R;
    const wCup: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const cx = pR.x;
    const cy = pR.y;
    const cz = pR.z;

    const ebony = new THREE.Color('#18181b');
    const silver = new THREE.Color('#e2e8f0');
    const silverDark = new THREE.Color('#94a3b8');
    const gold = new THREE.Color('#f59e0b');

    // Pedestal base gripped directly in right hand!
    mb.addBox(
      new THREE.Vector3(cx, cy - 0.055 * h, cz),
      new THREE.Vector3(0.092 * h, 0.058 * h, 0.092 * h),
      wCup,
      ebony
    );
    mb.addBox(
      new THREE.Vector3(cx, cy - 0.055 * h, cz + 0.048 * h),
      new THREE.Vector3(0.056 * h, 0.028 * h, 0.006 * h),
      wCup,
      gold
    );
    mb.addLoft(
      [
        ringY(cx, cy - 0.024 * h, cz, 0.036 * h, 0.036 * h, 8, wCup, gold),
        ringY(cx, cy + 0.025 * h, cz, 0.020 * h, 0.020 * h, 8, wCup, silverDark),
        ringY(cx, cy + 0.075 * h, cz, 0.058 * h, 0.058 * h, 8, wCup, silver),
        ringY(cx, cy + 0.185 * h, cz, 0.078 * h, 0.078 * h, 8, wCup, silver),
        ringY(cx, cy + 0.205 * h, cz, 0.084 * h, 0.084 * h, 8, wCup, gold),
      ],
      true,
      true,
      0.024
    );
    for (const s of [-1, 1] as const) {
      addTubeSegment(
        mb,
        new THREE.Vector3(cx + s * 0.052 * h, cy + 0.08 * h, cz),
        new THREE.Vector3(cx + s * 0.105 * h, cy + 0.145 * h, cz),
        0.008 * h,
        0.008 * h,
        6,
        wCup,
        gold
      );
      addTubeSegment(
        mb,
        new THREE.Vector3(cx + s * 0.105 * h, cy + 0.145 * h, cz),
        new THREE.Vector3(cx + s * 0.076 * h, cy + 0.185 * h, cz),
        0.008 * h,
        0.008 * h,
        6,
        wCup,
        gold
      );
    }
    return true;
  }

  if (prop === 'champagne-bottle') {
    const pR = bindPos.Prop_R;
    const wBot: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const glassGreen = new THREE.Color('#14532d');
    const glassDark = new THREE.Color('#0b351c');
    const labelCream = new THREE.Color('#fef3c7');
    const goldFoil = new THREE.Color('#eab308');
    const foamWhite = new THREE.Color('#ffffff');

    const cx = pR.x;
    const cy = pR.y;
    const cz = pR.z;

    mb.addLoft(
      [
        ringY(cx, cy - 0.115 * h, cz, 0.044 * h, 0.044 * h, 10, wBot, glassDark),
        ringY(cx, cy - 0.045 * h, cz, 0.046 * h, 0.046 * h, 10, wBot, glassGreen),
        ringY(cx, cy - 0.040 * h, cz, 0.047 * h, 0.047 * h, 10, wBot, labelCream),
        ringY(cx, cy + 0.048 * h, cz, 0.047 * h, 0.047 * h, 10, wBot, labelCream),
        ringY(cx, cy + 0.052 * h, cz, 0.046 * h, 0.046 * h, 10, wBot, glassGreen),
        ringY(cx, cy + 0.105 * h, cz, 0.042 * h, 0.042 * h, 10, wBot, glassGreen),
        ringY(cx, cy + 0.168 * h, cz, 0.023 * h, 0.023 * h, 10, wBot, goldFoil),
        ringY(cx, cy + 0.285 * h, cz, 0.019 * h, 0.019 * h, 10, wBot, goldFoil),
        ringY(cx, cy + 0.305 * h, cz, 0.024 * h, 0.024 * h, 10, wBot, foamWhite),
      ],
      true,
      true,
      0.022
    );
    // Gold badge stripe on label
    mb.addBox(
      new THREE.Vector3(cx, cy + 0.004 * h, cz + 0.047 * h),
      new THREE.Vector3(0.052 * h, 0.024 * h, 0.005 * h),
      wBot,
      goldFoil
    );
    return true;
  }

  if (prop === 'smoke-flare-orange' || prop === 'smoke-flare-blue') {
    const isOrange = prop === 'smoke-flare-orange';
    const p = isOrange ? bindPos.Prop_R : bindPos.Prop_L;
    const wFl: PropSkinWeights = [[bi(isOrange ? 'Prop_R' : 'Prop_L'), 1.0]];

    const gripBlack = new THREE.Color('#181c22');
    const bodyCol = new THREE.Color(isOrange ? '#ff5a00' : '#0284c7');
    const bandWhite = new THREE.Color('#f8fafc');
    const capMetal = new THREE.Color('#cbd5e1');
    const emberCol = new THREE.Color(isOrange ? '#fde047' : '#bae6fd');

    mb.addLoft(
      [
        ringY(p.x, p.y - 0.075 * h, p.z, 0.020 * h, 0.020 * h, 8, wFl, gripBlack),
        ringY(p.x, p.y + 0.045 * h, p.z, 0.021 * h, 0.021 * h, 8, wFl, gripBlack),
        ringY(p.x, p.y + 0.052 * h, p.z, 0.026 * h, 0.026 * h, 8, wFl, bodyCol),
        ringY(p.x, p.y + 0.115 * h, p.z, 0.026 * h, 0.026 * h, 8, wFl, bandWhite),
        ringY(p.x, p.y + 0.145 * h, p.z, 0.026 * h, 0.026 * h, 8, wFl, bodyCol),
        ringY(p.x, p.y + 0.215 * h, p.z, 0.026 * h, 0.026 * h, 8, wFl, bodyCol),
        ringY(p.x, p.y + 0.235 * h, p.z, 0.022 * h, 0.022 * h, 8, wFl, capMetal),
        ringY(p.x, p.y + 0.258 * h, p.z, 0.012 * h, 0.012 * h, 8, wFl, emberCol),
      ],
      true,
      true,
      0.02
    );
    return true;
  }

  if (prop === 'rally-trumpet') {
    const pR = bindPos.Prop_R;
    const wTr: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const hornRed = new THREE.Color('#dc2626');
    const brassGold = new THREE.Color('#facc15');
    const mouthDark = new THREE.Color('#1f2937');
    const insideDark = new THREE.Color('#271216');

    // Oriented along +Z: mouthpiece at dz=-0.13*h (lips), grip at dz=0, wide bell at dz=+0.26*h!
    mb.addLoft(
      [
        ringZ(pR.x, pR.y, pR.z - 0.13 * h, 0.011 * h, 0.011 * h, 10, wTr, mouthDark),
        ringZ(pR.x, pR.y, pR.z - 0.095 * h, 0.013 * h, 0.013 * h, 10, wTr, brassGold),
        ringZ(pR.x, pR.y, pR.z - 0.02 * h, 0.017 * h, 0.017 * h, 10, wTr, hornRed),
        ringZ(pR.x, pR.y, pR.z + 0.025 * h, 0.020 * h, 0.020 * h, 10, wTr, brassGold),
        ringZ(pR.x, pR.y, pR.z + 0.13 * h, 0.028 * h, 0.028 * h, 10, wTr, hornRed),
        ringZ(pR.x, pR.y, pR.z + 0.21 * h, 0.048 * h, 0.048 * h, 10, wTr, hornRed),
        ringZ(pR.x, pR.y, pR.z + 0.265 * h, 0.072 * h, 0.072 * h, 10, wTr, brassGold),
        ringZ(pR.x, pR.y, pR.z + 0.245 * h, 0.056 * h, 0.056 * h, 10, wTr, insideDark),
      ],
      true,
      true,
      0.02
    );
    return true;
  }

  if (prop === 'rally-cowbell') {
    const pL = bindPos.Prop_L;
    const wBell: PropSkinWeights = [[bi('Prop_L'), 1.0]];
    const leather = new THREE.Color('#5c3820');
    const bronzeMain = new THREE.Color('#d97706');
    const bronzeDark = new THREE.Color('#92400e');
    const brassBand = new THREE.Color('#facc15');
    const clapperSteel = new THREE.Color('#475569');

    // Leather grip loop around left hand (Prop_L)
    addTubeSegment(
      mb,
      new THREE.Vector3(pL.x - 0.032 * h, pL.y, pL.z),
      new THREE.Vector3(pL.x + 0.032 * h, pL.y, pL.z),
      0.010 * h,
      0.010 * h,
      6,
      wBell,
      leather
    );
    for (const s of [-1, 1] as const) {
      addTubeSegment(
        mb,
        new THREE.Vector3(pL.x + s * 0.028 * h, pL.y, pL.z),
        new THREE.Vector3(pL.x + s * 0.024 * h, pL.y - 0.048 * h, pL.z),
        0.009 * h,
        0.009 * h,
        6,
        wBell,
        leather
      );
    }
    // Classic trapezoidal flattened alpine-rally cowbell hanging below hand
    mb.addLoft(
      [
        ringY(pL.x, pL.y - 0.168 * h, pL.z, 0.062 * h, 0.038 * h, 8, wBell, bronzeDark),
        ringY(pL.x, pL.y - 0.125 * h, pL.z, 0.056 * h, 0.035 * h, 8, wBell, brassBand),
        ringY(pL.x, pL.y - 0.105 * h, pL.z, 0.052 * h, 0.033 * h, 8, wBell, bronzeMain),
        ringY(pL.x, pL.y - 0.046 * h, pL.z, 0.038 * h, 0.025 * h, 8, wBell, bronzeDark),
      ],
      false,
      true,
      0.028
    );
    // Hanging steel clapper ball visible at bell opening
    mb.addBox(
      new THREE.Vector3(pL.x, pL.y - 0.174 * h, pL.z),
      new THREE.Vector3(0.022 * h, 0.026 * h, 0.022 * h),
      wBell,
      clapperSteel
    );
    return true;
  }

  if (prop === 'open-umbrella') {
    const pR = bindPos.Prop_R;
    const wUmb: PropSkinWeights = [[bi('Prop_R'), 1.0]];
    const [colHexA, colHexB] = spec.umbrellaColors ?? ['#0f5cd6', '#f8fafc'];
    const panelA = new THREE.Color(colHexA);
    const panelB = new THREE.Color(colHexB);
    const panelAInner = shadeHex(colHexA, 0.78);
    const panelBInner = shadeHex(colHexB, 0.84);
    const woodHandle = new THREE.Color('#5c3a21');
    const shaftMetal = new THREE.Color('#cbd5e1');
    const ribDark = new THREE.Color('#334155');

    const cx = pR.x;
    const cy = pR.y;
    const cz = pR.z;

    // Curved wooden J-hook handle at Prop_R
    const jPts = [
      new THREE.Vector3(cx, cy + 0.055 * h, cz),
      new THREE.Vector3(cx, cy - 0.068 * h, cz),
      new THREE.Vector3(cx + 0.016 * h, cy - 0.105 * h, cz),
      new THREE.Vector3(cx + 0.048 * h, cy - 0.102 * h, cz),
      new THREE.Vector3(cx + 0.058 * h, cy - 0.068 * h, cz),
    ];
    for (let i = 0; i < jPts.length - 1; i++) {
      addTubeSegment(mb, jPts[i], jPts[i + 1], 0.013 * h, 0.013 * h, 6, wUmb, woodHandle);
    }

    // Slender metallic center shaft rising comfortably above head!
    const yRunner = cy + 0.50 * h;
    const yRim = cy + 0.59 * h;
    const yMid = cy + 0.72 * h;
    const yApex = cy + 0.78 * h;
    const yFerrule = cy + 0.85 * h;

    addTubeSegment(
      mb,
      new THREE.Vector3(cx, cy + 0.05 * h, cz),
      new THREE.Vector3(cx, yApex, cz),
      0.0085 * h,
      0.0085 * h,
      6,
      wUmb,
      shaftMetal
    );
    // Top ferrule tip & sliding runner collar
    addTubeSegment(
      mb,
      new THREE.Vector3(cx, yApex, cz),
      new THREE.Vector3(cx, yFerrule, cz),
      0.011 * h,
      0.004 * h,
      6,
      wUmb,
      woodHandle
    );
    mb.addLoft(
      [
        ringY(cx, yRunner - 0.02 * h, cz, 0.016 * h, 0.016 * h, 8, wUmb, ribDark),
        ringY(cx, yRunner + 0.02 * h, cz, 0.016 * h, 0.016 * h, 8, wUmb, ribDark),
      ],
      true,
      true,
      0.015
    );

    // 8-panel alternating motorsport rally dome canopy (watertight double-sided + inner ribs!)
    const panels = 8;
    const rMid = 0.285 * h;
    const rOuter = 0.49 * h;
    const apexOut = new THREE.Vector3(cx, yApex + 0.004 * h, cz);
    const apexIn = new THREE.Vector3(cx, yApex - 0.005 * h, cz);
    const runnerPt = new THREE.Vector3(cx, yRunner, cz);
    const domeCenterLow = new THREE.Vector3(cx, cy + 0.35 * h, cz);
    const domeCenterHigh = new THREE.Vector3(cx, cy + 1.2 * h, cz);

    for (let i = 0; i < panels; i++) {
      const a0 = (i / panels) * Math.PI * 2;
      const a1 = ((i + 1) / panels) * Math.PI * 2;
      const colOut = i % 2 === 0 ? panelA : panelB;
      const colIn = i % 2 === 0 ? panelAInner : panelBInner;

      const m0Out = new THREE.Vector3(cx + Math.cos(a0) * rMid, yMid + 0.004 * h, cz + Math.sin(a0) * rMid);
      const m1Out = new THREE.Vector3(cx + Math.cos(a1) * rMid, yMid + 0.004 * h, cz + Math.sin(a1) * rMid);
      const o0Out = new THREE.Vector3(cx + Math.cos(a0) * rOuter, yRim + 0.004 * h, cz + Math.sin(a0) * rOuter);
      const o1Out = new THREE.Vector3(cx + Math.cos(a1) * rOuter, yRim + 0.004 * h, cz + Math.sin(a1) * rOuter);

      // Outer upper triangle + outer lower skirt quad
      mb.addTri(apexOut, m1Out, m0Out, wUmb, wUmb, wUmb, colOut, colOut, colOut, new THREE.Vector3(0, 1, 0));
      mb.addQuad(m0Out, m1Out, o1Out, o0Out, wUmb, wUmb, wUmb, wUmb, colOut, domeCenterLow);

      const m0In = new THREE.Vector3(cx + Math.cos(a0) * rMid, yMid - 0.005 * h, cz + Math.sin(a0) * rMid);
      const m1In = new THREE.Vector3(cx + Math.cos(a1) * rMid, yMid - 0.005 * h, cz + Math.sin(a1) * rMid);
      const o0In = new THREE.Vector3(cx + Math.cos(a0) * rOuter, yRim - 0.005 * h, cz + Math.sin(a0) * rOuter);
      const o1In = new THREE.Vector3(cx + Math.cos(a1) * rOuter, yRim - 0.005 * h, cz + Math.sin(a1) * rOuter);

      // Inner shaded canopy surface (no backface holes looking up!)
      mb.addTri(apexIn, m0In, m1In, wUmb, wUmb, wUmb, colIn, colIn, colIn, new THREE.Vector3(0, -1, 0));
      mb.addQuad(m0In, o0In, o1In, m1In, wUmb, wUmb, wUmb, wUmb, colIn, domeCenterHigh);

      // Interior metal stretcher strut from runner to mid-rib
      addTubeSegment(mb, runnerPt, m0In, 0.0038 * h, 0.0038 * h, 4, wUmb, ribDark, false);
    }
    return true;
  }

  return false;
}

/**
 * Attaches live dynamic 3D sub-meshes / VFX emitter anchors to the character's skeleton bones:
 * - Animated 5-4-3-2-1-GO! Start Countdown display panel on #36
 * - Glowing LED lens + translucent volumetric light-beam cone on #39 & #42 headlamps
 * - Glowing pyrotechnic flare tip + smoke emitter anchors on #47 (Orange) & #48 (Blue)
 * - Champagne bottle foam-jet origin & direction anchors on #45
 */
export function attachRallyRoleLiveAnchors(
  spec: SpectatorSpec,
  boneMap: Record<BoneName, THREE.Bone>
): {
  countdownScreenMat?: THREE.MeshBasicMaterial;
  headlampBeamGroup?: THREE.Group;
  headlampLight?: THREE.PointLight;
  flareAnchor?: THREE.Object3D;
  flareColor?: 'orange' | 'blue';
  champagneAnchor?: THREE.Object3D;
  champagneDirAnchor?: THREE.Object3D;
} {
  const h = spec.heightScale;
  const hs = h * spec.headScale;

  let countdownScreenMat: THREE.MeshBasicMaterial | undefined;
  let headlampBeamGroup: THREE.Group | undefined;
  let headlampLight: THREE.PointLight | undefined;
  let flareAnchor: THREE.Object3D | undefined;
  let flareColor: 'orange' | 'blue' | undefined;
  let champagneAnchor: THREE.Object3D | undefined;
  let champagneDirAnchor: THREE.Object3D | undefined;

  if (spec.props.includes('start-countdown-board')) {
    const textures = getCountdownBoardTextures();
    countdownScreenMat = new THREE.MeshBasicMaterial({
      map: textures[0],
      toneMapped: false,
    });
    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.325 * h, 0.325 * h),
      countdownScreenMat
    );
    screenMesh.name = 'StartCountdownLEDDisplay';
    screenMesh.position.set(0.21 * h, 0.02 * h, 0.0305 * h);
    boneMap.Prop_R.add(screenMesh);
  }

  if (spec.hasHeadlamp) {
    headlampBeamGroup = new THREE.Group();
    headlampBeamGroup.name = '__HeadlampBeamVFX';
    headlampBeamGroup.userData.excludeFromExport = true;
    headlampBeamGroup.position.set(0, 0.167 * hs, 0.130 * hs);
    headlampBeamGroup.rotation.x = 0.22;

    // Bright emissive dual-LED glow face
    const glowMat = new THREE.MeshBasicMaterial({
      color: '#fffce0',
      transparent: true,
      opacity: 0.96,
    });
    const glowDisc = new THREE.Mesh(new THREE.PlaneGeometry(0.056 * hs, 0.022 * hs), glowMat);
    headlampBeamGroup.add(glowDisc);

    // Soft volumetric low-poly light cone extending forward (+Z)
    const coneLen = spec.id === 42 ? 1.35 * h : 0.85 * h;
    const coneGeo = new THREE.ConeGeometry(0.36 * h, coneLen, 10, 1, true);
    // Cone tip is at +Y/2, base at -Y/2 -> translate so tip is at origin, then rotate so base opens along +Z!
    coneGeo.translate(0, -coneLen * 0.5, 0);
    coneGeo.rotateX(-Math.PI * 0.5);
    const coneMat = new THREE.MeshBasicMaterial({
      color: '#fff7cc',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const coneMesh = new THREE.Mesh(coneGeo, coneMat);
    coneMesh.name = '__HeadlampCone';
    headlampBeamGroup.add(coneMesh);

    if (spec.id === 42) {
      headlampLight = new THREE.PointLight('#fff4cc', 0.4, 3.8, 1.6);
      headlampLight.position.set(0, -0.04, 0.32);
      headlampLight.userData.excludeFromExport = true;
      headlampBeamGroup.add(headlampLight);
    }

    boneMap.Head.add(headlampBeamGroup);
  }

  if (spec.props.includes('smoke-flare-orange')) {
    flareColor = 'orange';
    flareAnchor = new THREE.Object3D();
    flareAnchor.name = '__OrangeFlareEmitter';
    flareAnchor.userData.excludeFromExport = true;
    flareAnchor.position.set(0, 0.258 * h, 0);

    const spark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.028 * h, 0),
      new THREE.MeshBasicMaterial({ color: '#ffedd5' })
    );
    spark.name = '__FlareSpark';
    flareAnchor.add(spark);
    boneMap.Prop_R.add(flareAnchor);
  } else if (spec.props.includes('smoke-flare-blue')) {
    flareColor = 'blue';
    flareAnchor = new THREE.Object3D();
    flareAnchor.name = '__BlueFlareEmitter';
    flareAnchor.userData.excludeFromExport = true;
    flareAnchor.position.set(0, 0.258 * h, 0);

    const spark = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.028 * h, 0),
      new THREE.MeshBasicMaterial({ color: '#e0f2fe' })
    );
    spark.name = '__FlareSpark';
    flareAnchor.add(spark);
    boneMap.Prop_L.add(flareAnchor);
  }

  if (spec.props.includes('champagne-bottle')) {
    champagneAnchor = new THREE.Object3D();
    champagneAnchor.name = '__ChampagneNozzle';
    champagneAnchor.userData.excludeFromExport = true;
    champagneAnchor.position.set(0, 0.308 * h, 0);
    boneMap.Prop_R.add(champagneAnchor);

    champagneDirAnchor = new THREE.Object3D();
    champagneDirAnchor.name = '__ChampagneDir';
    champagneDirAnchor.userData.excludeFromExport = true;
    champagneDirAnchor.position.set(0, 0.55 * h, 0);
    boneMap.Prop_R.add(champagneDirAnchor);
  }

  return {
    countdownScreenMat,
    headlampBeamGroup,
    headlampLight,
    flareAnchor,
    flareColor,
    champagneAnchor,
    champagneDirAnchor,
  };
}
