import * as THREE from 'three';
import {
  BONE_NAMES,
  BoneName,
  CharacterPhysicsState,
  HandShape,
  RagdollBoneState,
  RiggedCharacterInstance,
  SpectatorSpec,
} from '../types/character';
import { getSpectatorBodyMaterial, getSpectatorPonchoMaterial } from './ps1Shader';
import {
  attachRallyRoleLiveAnchors,
  buildMechanicHeadlamp,
  buildMechanicKneePads,
  buildRallyRoleGarmentDetails,
  buildRallyRoleProp,
} from './rallyRoleProps';
import {
  getContactShadowTexture,
  getOMPBackrestInsertTexture,
  getOMPHeadrestTexture,
  getOMPThighLogoTexture,
} from './textures';

export type SkinWeights = Array<[number, number]>;

const BONE_INDEX: Record<BoneName, number> = BONE_NAMES.reduce(
  (acc, name, idx) => {
    acc[name] = idx;
    return acc;
  },
  {} as Record<BoneName, number>
);

export function bIdx(name: BoneName): number {
  return BONE_INDEX[name];
}

function normalizeWeights(weights: SkinWeights): {
  indices: [number, number, number, number];
  values: [number, number, number, number];
} {
  const sorted = [...weights]
    .filter((w) => w[1] > 0.0001)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  if (sorted.length === 0) {
    return { indices: [0, 0, 0, 0], values: [1, 0, 0, 0] };
  }

  const sum = sorted.reduce((s, item) => s + item[1], 0);
  const indices: [number, number, number, number] = [0, 0, 0, 0];
  const values: [number, number, number, number] = [0, 0, 0, 0];
  for (let i = 0; i < sorted.length; i++) {
    indices[i] = sorted[i][0];
    values[i] = sorted[i][1] / sum;
  }
  return { indices, values };
}

function tintHex(hex: string, factor: number): THREE.Color {
  const c = new THREE.Color(hex);
  c.r = Math.min(1, Math.max(0, c.r * factor));
  c.g = Math.min(1, Math.max(0, c.g * factor));
  c.b = Math.min(1, Math.max(0, c.b * factor));
  return c;
}

export interface LoftRing {
  points: THREE.Vector3[];
  center: THREE.Vector3;
  weights: SkinWeights | SkinWeights[];
  color: THREE.Color | THREE.Color[];
}

class SkinnedMeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private colors: number[] = [];
  private skinIndices: number[] = [];
  private skinWeights: number[] = [];

  private tmpAB = new THREE.Vector3();
  private tmpAC = new THREE.Vector3();
  private tmpNormal = new THREE.Vector3();
  private tmpMid = new THREE.Vector3();
  private tmpDir = new THREE.Vector3();

  public addTri(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    wa: SkinWeights,
    wb: SkinWeights,
    wc: SkinWeights,
    ca: THREE.Color,
    cb: THREE.Color,
    cc: THREE.Color,
    outwardHint?: THREE.Vector3,
    uvScale = 2.2
  ) {
    let p1 = a;
    let p2 = b;
    let p3 = c;
    let w1 = wa;
    let w2 = wb;
    let w3 = wc;
    let c1 = ca;
    let c2 = cb;
    let c3 = cc;

    this.tmpAB.subVectors(p2, p1);
    this.tmpAC.subVectors(p3, p1);
    this.tmpNormal.crossVectors(this.tmpAB, this.tmpAC);
    if (this.tmpNormal.lengthSq() < 1e-12) return;
    this.tmpNormal.normalize();

    if (outwardHint && this.tmpNormal.dot(outwardHint) < 0) {
      p2 = c;
      p3 = b;
      w2 = wc;
      w3 = wb;
      c2 = cc;
      c3 = cb;
      this.tmpNormal.negate();
    }

    const verts = [p1, p2, p3];
    const wList = [w1, w2, w3];
    const cList = [c1, c2, c3];

    for (let i = 0; i < 3; i++) {
      const v = verts[i];
      const col = cList[i];
      const nw = normalizeWeights(wList[i]);

      this.positions.push(v.x, v.y, v.z);
      this.normals.push(this.tmpNormal.x, this.tmpNormal.y, this.tmpNormal.z);
      const u = (v.x + v.z * 0.65) * uvScale;
      const uvY = v.y * uvScale;
      this.uvs.push(u, uvY);

      this.colors.push(col.r, col.g, col.b);
      this.skinIndices.push(nw.indices[0], nw.indices[1], nw.indices[2], nw.indices[3]);
      this.skinWeights.push(nw.values[0], nw.values[1], nw.values[2], nw.values[3]);
    }
  }

  public addQuad(
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    wa: SkinWeights,
    wb: SkinWeights,
    wc: SkinWeights,
    wd: SkinWeights,
    color: THREE.Color,
    outwardOrigin?: THREE.Vector3
  ) {
    let hint: THREE.Vector3 | undefined;
    if (outwardOrigin) {
      this.tmpMid.copy(a).add(b).add(c).add(d).multiplyScalar(0.25);
      this.tmpDir.subVectors(this.tmpMid, outwardOrigin);
      if (this.tmpDir.lengthSq() > 1e-8) {
        hint = this.tmpDir.clone();
      }
    }
    this.addTri(a, b, c, wa, wb, wc, color, color, color, hint);
    this.addTri(a, c, d, wa, wc, wd, color, color, color, hint);
  }

  public addLoft(
    rings: LoftRing[],
    capStart = false,
    capEnd = false,
    facetContrast = 0.03
  ) {
    if (rings.length < 2) return;
    const segs = rings[0].points.length;

    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r];
      const r1 = rings[r + 1];
      const midCenter = r0.center.clone().add(r1.center).multiplyScalar(0.5);

      for (let i = 0; i < segs; i++) {
        const next = (i + 1) % segs;
        const a = r0.points[i];
        const b = r0.points[next];
        const c = r1.points[next];
        const d = r1.points[i];

        const wa = Array.isArray(r0.weights[0]?.[0])
          ? (r0.weights as SkinWeights[])[i]
          : (r0.weights as SkinWeights);
        const wb = Array.isArray(r0.weights[0]?.[0])
          ? (r0.weights as SkinWeights[])[next]
          : (r0.weights as SkinWeights);
        const wc = Array.isArray(r1.weights[0]?.[0])
          ? (r1.weights as SkinWeights[])[next]
          : (r1.weights as SkinWeights);
        const wd = Array.isArray(r1.weights[0]?.[0])
          ? (r1.weights as SkinWeights[])[i]
          : (r1.weights as SkinWeights);

        const baseCol = Array.isArray(r1.color) ? r1.color[i] : r1.color;
        const vGrad = (r / Math.max(1, rings.length - 1) - 0.35) * facetContrast * 0.22;
        const col = baseCol.clone().offsetHSL(0, 0, vGrad);

        this.addQuad(a, b, c, d, wa, wb, wc, wd, col, midCenter);
      }
    }

    if (capStart) {
      const r0 = rings[0];
      const cPos = r0.center.clone();
      const dirHint = r0.center.clone().sub(rings[1].center);
      if (dirHint.lengthSq() < 1e-6) dirHint.set(0, -1, 0);
      const cw = Array.isArray(r0.weights[0]?.[0])
        ? (r0.weights as SkinWeights[])[0]
        : (r0.weights as SkinWeights);
      const baseCol = Array.isArray(r0.color) ? r0.color[0] : r0.color;

      for (let i = 0; i < segs; i++) {
        const next = (i + 1) % segs;
        const wi = Array.isArray(r0.weights[0]?.[0])
          ? (r0.weights as SkinWeights[])[i]
          : (r0.weights as SkinWeights);
        const wn = Array.isArray(r0.weights[0]?.[0])
          ? (r0.weights as SkinWeights[])[next]
          : (r0.weights as SkinWeights);
        this.addTri(
          cPos,
          r0.points[next],
          r0.points[i],
          cw,
          wn,
          wi,
          baseCol,
          baseCol,
          baseCol,
          dirHint
        );
      }
    }

    if (capEnd) {
      const rLast = rings[rings.length - 1];
      const rPrev = rings[rings.length - 2];
      const cPos = rLast.center.clone();
      const dirHint = rLast.center.clone().sub(rPrev.center);
      if (dirHint.lengthSq() < 1e-6) dirHint.set(0, 1, 0);
      const cw = Array.isArray(rLast.weights[0]?.[0])
        ? (rLast.weights as SkinWeights[])[0]
        : (rLast.weights as SkinWeights);
      const baseCol = Array.isArray(rLast.color) ? rLast.color[0] : rLast.color;

      for (let i = 0; i < segs; i++) {
        const next = (i + 1) % segs;
        const wi = Array.isArray(rLast.weights[0]?.[0])
          ? (rLast.weights as SkinWeights[])[i]
          : (rLast.weights as SkinWeights);
        const wn = Array.isArray(rLast.weights[0]?.[0])
          ? (rLast.weights as SkinWeights[])[next]
          : (rLast.weights as SkinWeights);
        this.addTri(
          cPos,
          rLast.points[i],
          rLast.points[next],
          cw,
          wi,
          wn,
          baseCol,
          baseCol,
          baseCol,
          dirHint
        );
      }
    }
  }

  public addBox(
    center: THREE.Vector3,
    size: THREE.Vector3,
    weights: SkinWeights,
    color: THREE.Color,
    rotEuler?: THREE.Euler
  ) {
    const hx = size.x * 0.5;
    const hy = size.y * 0.5;
    const hz = size.z * 0.5;

    const corners = [
      new THREE.Vector3(-hx, -hy, -hz),
      new THREE.Vector3(+hx, -hy, -hz),
      new THREE.Vector3(+hx, +hy, -hz),
      new THREE.Vector3(-hx, +hy, -hz),
      new THREE.Vector3(-hx, -hy, +hz),
      new THREE.Vector3(+hx, -hy, +hz),
      new THREE.Vector3(+hx, +hy, +hz),
      new THREE.Vector3(-hx, +hy, +hz),
    ];

    if (rotEuler) {
      for (const p of corners) p.applyEuler(rotEuler);
    }
    for (const p of corners) p.add(center);

    const faces: Array<[number, number, number, number, number]> = [
      [4, 5, 6, 7, 1.03],
      [1, 0, 3, 2, 0.94],
      [5, 1, 2, 6, 0.98],
      [0, 4, 7, 3, 0.98],
      [7, 6, 2, 3, 1.06],
      [0, 1, 5, 4, 0.88],
    ];

    for (const [i0, i1, i2, i3, mult] of faces) {
      const fCol = color.clone().multiplyScalar(mult);
      this.addQuad(
        corners[i0],
        corners[i1],
        corners[i2],
        corners[i3],
        weights,
        weights,
        weights,
        weights,
        fCol,
        center
      );
    }
  }

  public buildGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinWeights, 4));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

function makeYRing(
  cx: number,
  y: number,
  cz: number,
  rx: number,
  rz: number,
  segs: number,
  weights: SkinWeights | ((angle: number, x: number, z: number) => SkinWeights),
  color: THREE.Color | ((i: number, angle: number) => THREE.Color),
  frontFlatten = 1.0,
  backFlatten = 1.0,
  groinArch = 0.0
): LoftRing {
  const points: THREE.Vector3[] = [];
  const perVertWeights: SkinWeights[] = [];
  const isFuncW = typeof weights === 'function';
  const isFuncC = typeof color === 'function';
  const perVertColors: THREE.Color[] = [];

  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);
    const zScale = cosA >= 0 ? frontFlatten : backFlatten;
    const px = cx + rx * sinA;
    const pz = cz + rz * cosA * zScale;
    const py = y + groinArch * Math.pow(Math.abs(cosA), 2);
    points.push(new THREE.Vector3(px, py, pz));
    if (isFuncW) perVertWeights.push(weights(a, px, pz));
    if (isFuncC) perVertColors.push(color(i, a));
  }

  return {
    points,
    center: new THREE.Vector3(cx, y, cz),
    weights: isFuncW ? perVertWeights : weights,
    color: isFuncC ? perVertColors : color,
  };
}

function makeArmRing(
  x: number,
  cy: number,
  cz: number,
  ry: number,
  rz: number,
  segs: number,
  weights: SkinWeights | ((angle: number, py: number, pz: number) => SkinWeights),
  color: THREE.Color
): LoftRing {
  const points: THREE.Vector3[] = [];
  const perVertWeights: SkinWeights[] = [];
  const isFuncW = typeof weights === 'function';

  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const py = cy + ry * Math.cos(a);
    const pz = cz + rz * Math.sin(a);
    points.push(new THREE.Vector3(x, py, pz));
    if (isFuncW) perVertWeights.push(weights(a, py, pz));
  }

  return {
    points,
    center: new THREE.Vector3(x, cy, cz),
    weights: isFuncW ? perVertWeights : weights,
    color,
  };
}

/**
 * Standardized 24-bone rig in T-Pose.
 * Shoulder & UpperArm pivots sit inside the anatomical glenohumeral socket
 * so the spherical sleeve dome stays 100% flush with the torso shoulder slope at ALL angles!
 */
function createSkeletonRig(spec: SpectatorSpec): {
  bones: THREE.Bone[];
  boneMap: Record<BoneName, THREE.Bone>;
  bindWorldPos: Record<BoneName, THREE.Vector3>;
} {
  const h = spec.heightScale;
  const sw = spec.shoulderScale * h;
  const hw = spec.hipScale * h;

  const boneMap = {} as Record<BoneName, THREE.Bone>;
  const bones: THREE.Bone[] = [];

  for (const name of BONE_NAMES) {
    const b = new THREE.Bone();
    b.name = name;
    boneMap[name] = b;
    bones.push(b);
  }

  boneMap.Root.position.set(0, 0, 0);

  boneMap.Hips.position.set(0, 0.93 * h, 0);
  boneMap.Root.add(boneMap.Hips);

  boneMap.Spine.position.set(0, 0.125 * h, 0);
  boneMap.Hips.add(boneMap.Spine);

  boneMap.Chest.position.set(0, 0.185 * h, 0);
  boneMap.Spine.add(boneMap.Chest);

  // Natural human neck base & skull pivot (eliminates stretched giraffe neck!)
  boneMap.Neck.position.set(0, 0.188 * h, 0);
  boneMap.Chest.add(boneMap.Neck);

  boneMap.Head.position.set(0, 0.052 * h, 0);
  boneMap.Neck.add(boneMap.Head);

  // Articulated Facial Expression Bones (Jaw + Left/Right Eyebrows!)
  const hs = h * spec.headScale;
  boneMap.Jaw.position.set(0, 0.062 * hs, 0.028 * hs);
  boneMap.Head.add(boneMap.Jaw);

  boneMap.Brow_L.position.set(0.032 * hs, 0.143 * hs, 0.096 * hs);
  boneMap.Head.add(boneMap.Brow_L);

  boneMap.Brow_R.position.set(-0.032 * hs, 0.143 * hs, 0.096 * hs);
  boneMap.Head.add(boneMap.Brow_R);

  // Anatomical Glenohumeral Socket Pivot (y = chestY + 0.112*h = 1.352*h, x = 0.164*sw)
  // With sleeve radius ~0.056*h, top of sleeve is at 1.408*h — 100% flush with torso acromion!
  boneMap.Shoulder_L.position.set(0.062 * sw, 0.112 * h, -0.004 * h);
  boneMap.Chest.add(boneMap.Shoulder_L);

  boneMap.UpperArm_L.position.set(0.102 * sw, 0, 0);
  boneMap.Shoulder_L.add(boneMap.UpperArm_L);

  boneMap.LowerArm_L.position.set(0.268 * h, 0, 0);
  boneMap.UpperArm_L.add(boneMap.LowerArm_L);

  boneMap.Hand_L.position.set(0.24 * h, 0, 0);
  boneMap.LowerArm_L.add(boneMap.Hand_L);

  boneMap.Prop_L.position.set(0.062 * h, 0, 0.015 * h);
  boneMap.Hand_L.add(boneMap.Prop_L);

  // Right Arm (-X)
  boneMap.Shoulder_R.position.set(-0.062 * sw, 0.112 * h, -0.004 * h);
  boneMap.Chest.add(boneMap.Shoulder_R);

  boneMap.UpperArm_R.position.set(-0.102 * sw, 0, 0);
  boneMap.Shoulder_R.add(boneMap.UpperArm_R);

  boneMap.LowerArm_R.position.set(-0.268 * h, 0, 0);
  boneMap.UpperArm_R.add(boneMap.LowerArm_R);

  boneMap.Hand_R.position.set(-0.24 * h, 0, 0);
  boneMap.LowerArm_R.add(boneMap.Hand_R);

  boneMap.Prop_R.position.set(-0.062 * h, 0, 0.015 * h);
  boneMap.Hand_R.add(boneMap.Prop_R);

  // Left Leg (+X)
  boneMap.UpperLeg_L.position.set(0.092 * hw, -0.032 * h, 0);
  boneMap.Hips.add(boneMap.UpperLeg_L);

  boneMap.LowerLeg_L.position.set(0, -0.418 * h, 0);
  boneMap.UpperLeg_L.add(boneMap.LowerLeg_L);

  boneMap.Foot_L.position.set(0, -0.41 * h, 0.01 * h);
  boneMap.LowerLeg_L.add(boneMap.Foot_L);

  // Right Leg (-X)
  boneMap.UpperLeg_R.position.set(-0.092 * hw, -0.032 * h, 0);
  boneMap.Hips.add(boneMap.UpperLeg_R);

  boneMap.LowerLeg_R.position.set(0, -0.418 * h, 0);
  boneMap.UpperLeg_R.add(boneMap.LowerLeg_R);

  boneMap.Foot_R.position.set(0, -0.41 * h, 0.01 * h);
  boneMap.LowerLeg_R.add(boneMap.Foot_R);

  // Accessory / Cloth Bones
  boneMap.Accessory_A.position.set(0, 0.145 * h, -0.03 * h);
  boneMap.Chest.add(boneMap.Accessory_A);

  boneMap.Accessory_B.position.set(0, -0.28 * h, -0.02 * h);
  boneMap.Accessory_A.add(boneMap.Accessory_B);

  boneMap.Root.updateMatrixWorld(true);

  const bindWorldPos = {} as Record<BoneName, THREE.Vector3>;
  for (const name of BONE_NAMES) {
    const p = new THREE.Vector3();
    boneMap[name].getWorldPosition(p);
    bindWorldPos[name] = p;
  }

  return { bones, boneMap, bindWorldPos };
}

function buildShoeOrBoot(
  mb: SkinnedMeshBuilder,
  footPos: THREE.Vector3,
  footBoneIdx: number,
  shinBoneIdx: number,
  shoeHex: string,
  soleHex: string,
  scale: number,
  isRainBoot = false
) {
  const shoeCol = new THREE.Color(shoeHex);
  const upperCol = tintHex(shoeHex, 1.08);
  const soleCol = new THREE.Color(soleHex);
  const wFoot: SkinWeights = [[footBoneIdx, 1.0]];
  const wAnkle: SkinWeights = [
    [footBoneIdx, 0.65],
    [shinBoneIdx, 0.35],
  ];
  const wBootShaft: SkinWeights = [[shinBoneIdx, 1.0]];

  const cx = footPos.x;
  const zBack = footPos.z - 0.056 * scale;
  const zMid = footPos.z + 0.044 * scale;
  const zToe = footPos.z + 0.148 * scale;
  const hw = 0.052 * scale;

  const makeFootProfile = (
    y: number,
    shrink: number,
    col: THREE.Color,
    w: SkinWeights
  ): LoftRing => {
    const pts = [
      new THREE.Vector3(cx, y, zToe - shrink * 0.4),
      new THREE.Vector3(cx + hw * 0.84 - shrink, y, zToe - 0.032 * scale),
      new THREE.Vector3(cx + hw - shrink, y, zMid),
      new THREE.Vector3(cx + hw * 0.86 - shrink, y, zBack),
      new THREE.Vector3(cx - hw * 0.86 + shrink, y, zBack),
      new THREE.Vector3(cx - hw + shrink, y, zMid),
      new THREE.Vector3(cx - hw * 0.84 + shrink, y, zToe - 0.032 * scale),
    ];
    return {
      points: pts,
      center: new THREE.Vector3(cx, y, (zBack + zToe) * 0.5),
      weights: w,
      color: col,
    };
  };

  mb.addLoft(
    [
      makeFootProfile(0.0, 0.002 * scale, soleCol, wFoot),
      makeFootProfile(0.028 * scale, 0.0, soleCol, wFoot),
    ],
    true,
    false,
    0.02
  );

  const ankleY = 0.096 * scale;
  const ankleRing = makeYRing(
    cx,
    ankleY,
    footPos.z - 0.004 * scale,
    0.046 * scale,
    0.052 * scale,
    7,
    wAnkle,
    upperCol
  );

  mb.addLoft(
    [
      makeFootProfile(0.028 * scale, 0.001 * scale, shoeCol, wFoot),
      makeFootProfile(0.062 * scale, 0.005 * scale, shoeCol, wFoot),
      ankleRing,
    ],
    false,
    !isRainBoot,
    0.03
  );

  if (isRainBoot) {
    const bootTopY = 0.235 * scale;
    mb.addLoft(
      [
        ankleRing,
        makeYRing(
          cx,
          0.165 * scale,
          footPos.z - 0.005 * scale,
          0.053 * scale,
          0.058 * scale,
          7,
          wBootShaft,
          shoeCol
        ),
        makeYRing(
          cx,
          bootTopY,
          footPos.z - 0.006 * scale,
          0.058 * scale,
          0.063 * scale,
          7,
          wBootShaft,
          soleCol
        ),
      ],
      false,
      true,
      0.025
    );
  }
}

function buildPelvisAndLegs(
  mb: SkinnedMeshBuilder,
  spec: SpectatorSpec,
  bindWorldPos: Record<BoneName, THREE.Vector3>
) {
  const h = spec.heightScale;
  const hw = spec.hipScale * h;
  const ww = spec.waistScale * h;
  const pantsCol = new THREE.Color(spec.pantsColor);
  const pantsDark = tintHex(spec.pantsColor, 0.89);
  const pantsLight = tintHex(spec.pantsColor, 1.06);

  const legSlim =
    spec.gender === 'female' ? 0.9 : spec.buildType === 'athletic' ? 1.04 : 0.98;

  for (const side of [1, -1] as const) {
    const hipPos = side === 1 ? bindWorldPos.UpperLeg_L : bindWorldPos.UpperLeg_R;
    const kneePos = side === 1 ? bindWorldPos.LowerLeg_L : bindWorldPos.LowerLeg_R;
    const footPos = side === 1 ? bindWorldPos.Foot_L : bindWorldPos.Foot_R;

    const uLegIdx = side === 1 ? bIdx('UpperLeg_L') : bIdx('UpperLeg_R');
    const lLegIdx = side === 1 ? bIdx('LowerLeg_L') : bIdx('LowerLeg_R');
    const footIdx = side === 1 ? bIdx('Foot_L') : bIdx('Foot_R');

    buildShoeOrBoot(
      mb,
      footPos,
      footIdx,
      lLegIdx,
      spec.shoeColor,
      spec.shoeSoleColor,
      h,
      spec.isRainBoot
    );

    const wAnkle: SkinWeights = [
      [lLegIdx, 0.85],
      [footIdx, 0.15],
    ];
    const wShin: SkinWeights = [[lLegIdx, 1.0]];
    const wKneeLow: SkinWeights = [
      [uLegIdx, 0.22],
      [lLegIdx, 0.78],
    ];
    const wKneeMid: SkinWeights = [
      [uLegIdx, 0.5],
      [lLegIdx, 0.5],
    ];
    const wKneeHigh: SkinWeights = [
      [uLegIdx, 0.78],
      [lLegIdx, 0.22],
    ];
    const wThigh: SkinWeights = [[uLegIdx, 1.0]];
    const wHipBlend: SkinWeights = [
      [bIdx('Hips'), 0.42],
      [uLegIdx, 0.58],
    ];

    const ankleStartY = spec.isRainBoot ? footPos.y + 0.15 * h : footPos.y + 0.018 * h;
    const calfPeakY = kneePos.y - 0.135 * h;
    const legSegs = 8;

    // Optional racing suit vertical leg stripe for Rally Crew!
    const stripeCol =
      spec.jacketStyle === 'rally-suit'
        ? new THREE.Color(spec.jacketSecondaryColor)
        : pantsLight;
    const thighRingCol = (i: number) =>
      spec.jacketStyle === 'rally-suit' &&
      ((side === 1 && i === 2) || (side === -1 && i === 6))
        ? stripeCol
        : pantsCol;

    mb.addLoft(
      [
        makeYRing(footPos.x, ankleStartY, 0.002 * h, 0.053 * legSlim * h, 0.058 * legSlim * h, legSegs, wAnkle, pantsDark),
        makeYRing(footPos.x, (ankleStartY + calfPeakY) * 0.5, 0.0, 0.058 * legSlim * h, 0.064 * legSlim * h, legSegs, wShin, thighRingCol),
        makeYRing(footPos.x, calfPeakY, -0.008 * h, 0.068 * legSlim * h, 0.076 * legSlim * h, legSegs, wShin, thighRingCol, 0.92, 1.08),
        makeYRing(kneePos.x, kneePos.y - 0.044 * h, 0.004 * h, 0.064 * legSlim * h, 0.071 * legSlim * h, legSegs, wKneeLow, pantsDark),
        makeYRing(kneePos.x, kneePos.y, 0.01 * h, 0.067 * legSlim * h, 0.075 * legSlim * h, legSegs, wKneeMid, pantsCol, 1.06, 0.95),
        makeYRing(kneePos.x, kneePos.y + 0.046 * h, 0.006 * h, 0.072 * legSlim * h, 0.08 * legSlim * h, legSegs, wKneeHigh, thighRingCol),
        makeYRing((kneePos.x + hipPos.x) * 0.5, (kneePos.y + hipPos.y) * 0.54, 0.004 * h, 0.084 * legSlim * hw, 0.094 * legSlim * h, legSegs, wThigh, thighRingCol, 1.05, 1.02),
        makeYRing(hipPos.x * 0.94, hipPos.y - 0.015 * h, -0.004 * h, 0.09 * legSlim * hw, 0.099 * legSlim * h, legSegs, wHipBlend, pantsCol, 0.98, 1.08),
      ],
      false,
      true,
      0.03
    );

    if (spec.jacketStyle === 'mechanic-wearpack') {
      buildMechanicKneePads(
        mb,
        kneePos,
        uLegIdx,
        lLegIdx,
        spec.jacketSecondaryColor,
        h
      );
    }
  }

  const hipsY = bindWorldPos.Hips.y;
  const wPelvisSaddle = (_a: number, px: number): SkinWeights => {
    if (px > 0.045 * h) return [[bIdx('Hips'), 0.62], [bIdx('UpperLeg_L'), 0.38]];
    if (px < -0.045 * h) return [[bIdx('Hips'), 0.62], [bIdx('UpperLeg_R'), 0.38]];
    return [[bIdx('Hips'), 1.0]];
  };
  const wWaistBand: SkinWeights = [
    [bIdx('Hips'), 0.75],
    [bIdx('Spine'), 0.25],
  ];

  mb.addLoft(
    [
      makeYRing(0, hipsY - 0.068 * h, -0.006 * h, 0.164 * hw, 0.096 * h, 10, wPelvisSaddle, pantsDark, 0.95, 1.08, 0.028 * h),
      makeYRing(0, hipsY - 0.005 * h, -0.004 * h, 0.168 * hw, 0.104 * h, 10, [[bIdx('Hips'), 1.0]], pantsCol, 0.96, 1.08),
      makeYRing(0, hipsY + 0.065 * h, 0.0, 0.156 * ww, 0.098 * h, 10, wWaistBand, pantsDark, 0.98, 1.0),
    ],
    true,
    true,
    0.026
  );
}

/**
 * Helper to build an articulated 2-segment 3D finger (proximal + distal phalanx)
 * with clean oriented box segments so all 5 individual fingers read crisply!
 */
function addArticulatedFinger(
  mb: SkinnedMeshBuilder,
  base: THREE.Vector3,
  dir1: THREE.Vector3,
  len1: number,
  dir2: THREE.Vector3,
  len2: number,
  thicknessY: number,
  thicknessZ: number,
  weights: SkinWeights,
  proxCol: THREE.Color,
  tipCol: THREE.Color
) {
  const addOrientedPhalanx = (
    pStart: THREE.Vector3,
    dir: THREE.Vector3,
    len: number,
    ty: number,
    tz: number,
    col: THREE.Color
  ) => {
    const u = dir.clone().normalize();
    const mid = pStart.clone().addScaledVector(u, len * 0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(1, 0, 0),
      u
    );
    const e = new THREE.Euler().setFromQuaternion(q);
    mb.addBox(mid, new THREE.Vector3(len * 1.06, ty, tz), weights, col, e);
  };

  const u1 = dir1.clone().normalize();
  const jointMid = base.clone().addScaledVector(u1, len1);
  addOrientedPhalanx(base, u1, len1, thicknessY, thicknessZ, proxCol);
  addOrientedPhalanx(
    jointMid,
    dir2,
    len2,
    thicknessY * 0.86,
    thicknessZ * 0.86,
    tipCol
  );
}

/**
 * Full 5-Finger Stylized Low-Poly Hand (`Thumb` + `Index` + `Middle` + `Ring` + `Pinky`)!
 * Supports `open` (spread 5 fingers), `grip` (curled 5-finger C-grip), and `fist` (clenched 5-finger fist).
 */
function buildHand(
  mb: SkinnedMeshBuilder,
  handWorldPos: THREE.Vector3,
  dirX: 1 | -1,
  handBoneIdx: number,
  forearmBoneIdx: number,
  handHex: string,
  shape: HandShape,
  scale = 1.0,
  isGloved = false
) {
  const mainCol = new THREE.Color(handHex);
  const knuckleCol = isGloved ? tintHex(handHex, 1.06) : tintHex(handHex, 0.95);
  const tipCol = isGloved ? new THREE.Color('#1a1d24') : tintHex(handHex, 0.89);

  const wWrist: SkinWeights = [
    [handBoneIdx, 0.74],
    [forearmBoneIdx, 0.26],
  ];
  const wHand: SkinWeights = [[handBoneIdx, 1.0]];

  const x0 = handWorldPos.x;
  const cy = handWorldPos.y;
  const cz = handWorldPos.z;

  // 1. True Proportional Human Metacarpal Palm (~16.8 cm total open hand length!)
  const palmLen = 0.084 * scale;
  const xMidPalm = x0 + dirX * (palmLen * 0.52);
  const xKnuckle = x0 + dirX * palmLen;

  const rWrist = makeArmRing(
    x0,
    cy,
    cz,
    0.032 * scale,
    0.038 * scale,
    6,
    wWrist,
    isGloved ? tipCol : mainCol
  );
  const rPalmMid = makeArmRing(
    xMidPalm,
    cy - 0.002 * scale,
    cz + 0.003 * scale,
    0.024 * scale,
    0.048 * scale,
    6,
    wHand,
    mainCol
  );
  const rKnuckle = makeArmRing(
    xKnuckle,
    cy - 0.002 * scale,
    cz,
    0.019 * scale,
    0.046 * scale,
    6,
    wHand,
    knuckleCol
  );
  mb.addLoft(
    dirX === 1 ? [rWrist, rPalmMid, rKnuckle] : [rKnuckle, rPalmMid, rWrist],
    dirX === -1,
    dirX === 1,
    0.02
  );

  // Proportional Thenar thumb muscle pad on radial-palmar base (+Z, -Y)
  mb.addBox(
    new THREE.Vector3(
      x0 + dirX * 0.036 * scale,
      cy - 0.007 * scale,
      cz + 0.033 * scale
    ),
    new THREE.Vector3(0.044 * scale, 0.022 * scale, 0.028 * scale),
    wHand,
    mainCol
  );

  // 2. Four Full-Size Individual Fingers: Index (#2), Middle (#3), Ring (#4), Pinky (#5)
  const fingerSpecs = [
    { zOff: +0.0335, lenMult: 0.93, thick: 0.0152, splayZ: +0.11 }, // Index
    { zOff: +0.0112, lenMult: 1.0, thick: 0.0160, splayZ: +0.02 },  // Middle
    { zOff: -0.0112, lenMult: 0.93, thick: 0.0152, splayZ: -0.04 }, // Ring
    { zOff: -0.0325, lenMult: 0.78, thick: 0.0136, splayZ: -0.13 }, // Pinky
  ];

  for (const f of fingerSpecs) {
    const knucklePos = new THREE.Vector3(
      xKnuckle - dirX * 0.004 * scale,
      cy + 0.001 * scale,
      cz + f.zOff * scale
    );
    const l1 = 0.043 * f.lenMult * scale;
    const l2 = 0.038 * f.lenMult * scale;
    const ty = f.thick * 0.92 * scale;
    const tz = f.thick * scale;

    if (shape === 'open') {
      const d1 = new THREE.Vector3(dirX * 0.98, -0.12, f.splayZ);
      const d2 = new THREE.Vector3(dirX * 0.96, -0.22, f.splayZ * 0.9);
      addArticulatedFinger(
        mb,
        knucklePos,
        d1,
        l1,
        d2,
        l2,
        ty,
        tz,
        wHand,
        mainCol,
        tipCol
      );
    } else if (shape === 'grip') {
      const d1 = new THREE.Vector3(dirX * 0.68, -0.73, f.splayZ * 0.25);
      const d2 = new THREE.Vector3(-dirX * 0.30, -0.95, 0);
      addArticulatedFinger(
        mb,
        knucklePos,
        d1,
        l1,
        d2,
        l2,
        ty,
        tz,
        wHand,
        knuckleCol,
        tipCol
      );
    } else {
      const d1 = new THREE.Vector3(dirX * 0.34, -0.94, 0);
      const d2 = new THREE.Vector3(-dirX * 0.92, -0.38, 0);
      addArticulatedFinger(
        mb,
        knucklePos,
        d1,
        l1,
        d2,
        l2 * 0.92,
        ty * 1.05,
        tz * 1.04,
        wHand,
        knuckleCol,
        tipCol
      );
    }
  }

  // 3. Fifth Finger: Full-Size Articulated 2-Segment Opposable Thumb (#1)!
  const thumbBase = new THREE.Vector3(
    x0 + dirX * 0.032 * scale,
    cy - 0.005 * scale,
    cz + 0.041 * scale
  );
  const tL1 = 0.038 * scale;
  const tL2 = 0.034 * scale;
  const tThick = 0.0176 * scale;

  if (shape === 'open') {
    const td1 = new THREE.Vector3(dirX * 0.74, -0.1, 0.66);
    const td2 = new THREE.Vector3(dirX * 0.84, -0.08, 0.52);
    addArticulatedFinger(
      mb,
      thumbBase,
      td1,
      tL1,
      td2,
      tL2,
      tThick * 0.92,
      tThick,
      wHand,
      mainCol,
      tipCol
    );
  } else if (shape === 'grip') {
    const td1 = new THREE.Vector3(dirX * 0.72, -0.44, 0.52);
    const td2 = new THREE.Vector3(dirX * 0.58, -0.68, -0.36);
    addArticulatedFinger(
      mb,
      thumbBase,
      td1,
      tL1,
      td2,
      tL2,
      tThick,
      tThick,
      wHand,
      knuckleCol,
      tipCol
    );
  } else {
    // 'fist' — Opposable thumb locked firmly across curled index & middle fingers!
    const td1 = new THREE.Vector3(dirX * 0.68, -0.58, 0.42);
    const td2 = new THREE.Vector3(dirX * 0.22, -0.35, -0.9);
    addArticulatedFinger(
      mb,
      thumbBase,
      td1,
      tL1,
      td2,
      tL2,
      tThick,
      tThick,
      wHand,
      knuckleCol,
      tipCol
    );
  }
}

function buildHeadAndHeadwear(
  mb: SkinnedMeshBuilder,
  spec: SpectatorSpec,
  neckPos: THREE.Vector3,
  headPos: THREE.Vector3
) {
  const h = spec.heightScale;
  const hs = h * spec.headScale;

  const wNeckBase: SkinWeights = [
    [bIdx('Neck'), 0.55],
    [bIdx('Chest'), 0.45],
  ];
  const wNeckTop: SkinWeights = [
    [bIdx('Neck'), 0.45],
    [bIdx('Head'), 0.55],
  ];
  const wHead: SkinWeights = [[bIdx('Head'), 1.0]];
  const wJaw: SkinWeights = [[bIdx('Jaw'), 1.0]];
  const wJawBlend: SkinWeights = [
    [bIdx('Head'), 0.35],
    [bIdx('Jaw'), 0.65],
  ];
  const wBrowL: SkinWeights = [[bIdx('Brow_L'), 1.0]];
  const wBrowR: SkinWeights = [[bIdx('Brow_R'), 1.0]];

  const skinCol = new THREE.Color(spec.skinColor);
  const skinShade = tintHex(spec.skinColor, 0.91);
  const skinHighlight = tintHex(spec.skinColor, 1.05);
  const hairCol = new THREE.Color(spec.hairColor);
  const beardCol = tintHex(
    spec.hairColor,
    spec.beardStyle === 'full' ? 0.76 : 0.86
  );
  const balaclavaWhite = new THREE.Color('#f4f6fa');
  const balaclavaShade = new THREE.Color('#dfe5ef');

  // 1. Natural Anatomical Trapezius-to-Sternocleidomastoid Neck (ZERO giraffe column!)
  const wNeckMid: SkinWeights = [
    [bIdx('Neck'), 0.80],
    [bIdx('Chest'), 0.20],
  ];
  mb.addLoft(
    [
      // 15% Slimmer Proportional Neck Root flaring smoothly into the collar
      makeYRing(
        0,
        neckPos.y - 0.022 * h,
        -0.008 * h,
        0.059 * h,
        0.056 * h,
        10,
        wNeckBase,
        spec.hasBalaclava ? balaclavaShade : skinShade
      ),
      // 15% Slimmer Mid Neck Column
      makeYRing(
        0,
        neckPos.y + 0.014 * h,
        -0.005 * h,
        0.049 * h,
        0.049 * h,
        10,
        wNeckMid,
        spec.hasBalaclava ? balaclavaWhite : skinCol
      ),
      // 15% Slimmer Submental Throat/Skull-Base merging cleanly under jaw
      makeYRing(
        0,
        headPos.y + 0.020 * hs,
        0.002 * hs,
        0.047 * hs,
        0.052 * hs,
        10,
        wNeckTop,
        spec.hasBalaclava ? balaclavaWhite : skinCol
      ),
    ],
    false,
    false,
    0.012
  );

  // ===========================================================================
  // 2. HANDSOME CHISELED CRANIUM, STRONG CHIN & FORM-FITTING NOMEX BALACLAVA!
  // 16-segment facial topology ensures a flat-curved forward muzzle so lips sit
  // 100% flush with cheeks, chin projects heroically forward, and `hasBalaclava`
  // conforms like a real stretchable FIA head-sock (ZERO white box stuck on face!).
  // ===========================================================================
  const isKid = spec.ageGroup === 'kid';
  const isFemale = spec.gender === 'female';
  const jawTaper = isKid ? 1.06 : isFemale ? 0.90 : 0.98;
  const zygomaticBoost = isKid ? 1.0 : isFemale ? 1.04 : 1.06;

  const makeHandsomeHeadRing = (
    y: number,
    cz: number,
    rx: number,
    rz: number,
    frontMuzzleBoostZ: number,
    gonionSharpness: number,
    cheekArch: number,
    jawInfluence: number,
    colFn: (i: number, aMid: number) => THREE.Color
  ): LoftRing => {
    const segs = 16;
    const pts: THREE.Vector3[] = [];
    const cols: THREE.Color[] = [];
    const weights: SkinWeights[] = [];

    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const aMid = ((i + 0.5) / segs) * Math.PI * 2;
      const sinA = Math.sin(a);
      const cosA = Math.cos(a);

      let x = rx * sinA;
      let z = cz + rz * cosA;

      // Defined gonial jaw corner & zygomatic cheekbone arch
      if (cosA > -0.05 && Math.abs(sinA) > 0.45) {
        x *= cheekArch;
        z += gonionSharpness * 0.007 * hs;
      }
      // Sculpted forward chin & maxillary muzzle support (so lips never float!)
      if (cosA > 0.65) {
        const f = (cosA - 0.65) / 0.35;
        z += frontMuzzleBoostZ * f;
      }

      pts.push(new THREE.Vector3(x, y, z));
      cols.push(colFn(i, aMid));

      if (jawInfluence > 0.01 && cosA > -0.05) {
        const wJ = jawInfluence * THREE.MathUtils.clamp((cosA + 0.05) / 0.75, 0, 1);
        weights.push([
          [bIdx('Jaw'), wJ],
          [bIdx('Head'), 1 - wJ],
        ]);
      } else {
        weights.push(wHead);
      }
    }
    return {
      points: pts,
      center: new THREE.Vector3(0, y, cz),
      weights,
      color: cols,
    };
  };

  const lowerJawColorFn = (_i: number, aMid: number) => {
    if (spec.hasBalaclava) return balaclavaWhite;
    const cosM = Math.cos(aMid);
    if (cosM < -0.58) return hairCol;
    if (spec.hasBeard && spec.beardStyle !== 'mustache' && cosM > 0.18) {
      return spec.beardStyle === 'full'
        ? beardCol
        : skinCol.clone().lerp(beardCol, 0.22);
    }
    return skinCol;
  };

  const midFaceColorFn = (_i: number, aMid: number) => {
    const cosM = Math.cos(aMid);
    if (spec.hasBalaclava) {
      // Oval FIA Nomex Balaclava Eye-Port Opening (`cosM > 0.76` exposes eyes & nose bridge!)
      return cosM > 0.76 ? skinCol : balaclavaWhite;
    }
    if (cosM > 0.55) return skinHighlight;
    return cosM < -0.15 ? hairCol : skinCol;
  };

  const browRidgeColorFn = (_i: number, aMid: number) => {
    const cosM = Math.cos(aMid);
    if (spec.hasBalaclava) {
      return cosM > 0.78 ? skinHighlight : balaclavaWhite;
    }
    return cosM < -0.15 ? hairCol : skinCol;
  };

  const isHelmeted =
    spec.headwear === 'rally-helmet-pro' || spec.headwear === 'rally-helmet-retro';
  const craniumTuck = isHelmeted ? 0.93 : 1.0;

  const ySubmental = headPos.y + 0.010 * hs;
  const yChin = headPos.y + 0.025 * hs;
  const yMentolabial = headPos.y + 0.046 * hs;
  const yMouth = headPos.y + 0.068 * hs;
  const yCheekMid = headPos.y + 0.094 * hs;
  const yZygoma = headPos.y + 0.118 * hs;
  const yBrow = headPos.y + 0.156 * hs;
  const yForehead = headPos.y + (isHelmeted ? 0.188 : 0.194) * hs;
  const yCrown = headPos.y + (isHelmeted ? 0.208 : 0.220) * hs;

  mb.addLoft(
    [
      // 0: Smooth submental underside connecting chin back into throat (NO double-chin or gap!)
      makeHandsomeHeadRing(
        ySubmental,
        0.022 * hs,
        0.036 * hs * jawTaper,
        0.056 * hs,
        0.014 * hs,
        0.3,
        1.0,
        0.95,
        () =>
          spec.hasBalaclava
            ? balaclavaShade
            : spec.hasBeard && spec.beardStyle === 'full'
            ? beardCol
            : skinShade
      ),
      // 1: Strong Heroic Chiseled Chin Prominence (`z = 0.099*hs`!)
      makeHandsomeHeadRing(
        yChin,
        0.012 * hs,
        0.048 * hs * jawTaper,
        0.074 * hs,
        0.013 * hs,
        0.9,
        1.02,
        1.0,
        lowerJawColorFn
      ),
      // 2: Defined Mentolabial Dip & Lower Jawline (`z = 0.095*hs`)
      makeHandsomeHeadRing(
        yMentolabial,
        0.008 * hs,
        0.068 * hs * jawTaper * craniumTuck,
        0.082 * hs * craniumTuck,
        0.006 * hs,
        1.1,
        1.03,
        0.85,
        lowerJawColorFn
      ),
      // 3: Maxillary Mouth & Upper Lip Plane (`z = 0.098*hs` — lips fuse 100% seamlessly here!)
      makeHandsomeHeadRing(
        yMouth,
        0.006 * hs,
        0.074 * hs * craniumTuck,
        0.086 * hs * craniumTuck,
        0.007 * hs,
        0.7,
        1.03,
        0.30,
        lowerJawColorFn
      ),
      // 4: Sub-nasal / Mid-Cheekbone (`hasBalaclava` curves smoothly across nose & cheeks here!)
      makeHandsomeHeadRing(
        yCheekMid,
        0.005 * hs,
        0.077 * hs * craniumTuck,
        0.091 * hs * craniumTuck,
        0.005 * hs,
        0.4,
        1.04,
        0.0,
        lowerJawColorFn
      ),
      // 5: High Zygomatic Cheekbones (Oval Balaclava Eye-Port opens cleanly here!)
      makeHandsomeHeadRing(
        yZygoma,
        0.004 * hs,
        0.079 * hs * craniumTuck,
        0.094 * hs,
        0.004 * hs,
        0.2,
        isHelmeted ? 1.02 : zygomaticBoost,
        0.0,
        midFaceColorFn
      ),
      // 6: Supraorbital Brow Ridge
      makeHandsomeHeadRing(
        yBrow,
        0.003 * hs,
        0.077 * hs * craniumTuck,
        0.095 * hs,
        0.008 * hs,
        0.0,
        1.02,
        0.0,
        browRidgeColorFn
      ),
      // 7: Forehead
      makeHandsomeHeadRing(
        yForehead,
        -0.004 * hs,
        0.068 * hs * craniumTuck,
        0.084 * hs * craniumTuck,
        0.0,
        0.0,
        1.0,
        0.0,
        () => (spec.hasBalaclava ? balaclavaWhite : hairCol)
      ),
      // 8: Crown
      makeHandsomeHeadRing(
        yCrown,
        -0.008 * hs,
        0.042 * hs * craniumTuck,
        0.052 * hs * craniumTuck,
        0.0,
        0.0,
        1.0,
        0.0,
        () => (spec.hasBalaclava ? balaclavaWhite : tintHex(spec.hairColor, 1.06))
      ),
    ],
    true,
    true,
    0.012
  );

  // 3. Sharp Straight Sculpted Nose (with seamless Nomex Balaclava nose-bridge pull-up like Photo 2!)
  const nGlabella = new THREE.Vector3(0, headPos.y + 0.141 * hs, 0.098 * hs);
  const nBridgeL = new THREE.Vector3(0.0095 * hs, headPos.y + 0.120 * hs, 0.103 * hs);
  const nBridgeR = new THREE.Vector3(-0.0095 * hs, headPos.y + 0.120 * hs, 0.103 * hs);
  const nTipTop = new THREE.Vector3(0, headPos.y + 0.100 * hs, 0.121 * hs);
  const nTipLow = new THREE.Vector3(0, headPos.y + 0.090 * hs, 0.116 * hs);
  const nWingL = new THREE.Vector3(0.0155 * hs, headPos.y + 0.090 * hs, 0.097 * hs);
  const nWingR = new THREE.Vector3(-0.0155 * hs, headPos.y + 0.090 * hs, 0.097 * hs);
  const nBaseCenter = new THREE.Vector3(0, headPos.y + 0.086 * hs, 0.097 * hs);

  const lowerNoseCol = spec.hasBalaclava ? balaclavaWhite : skinCol;
  const lowerNoseShade = spec.hasBalaclava ? balaclavaShade : skinShade;

  mb.addTri(nGlabella, nBridgeR, nTipTop, wHead, wHead, wHead, skinHighlight, skinCol, lowerNoseCol, new THREE.Vector3(-0.3, 0.25, 1));
  mb.addTri(nGlabella, nTipTop, nBridgeL, wHead, wHead, wHead, skinHighlight, lowerNoseCol, skinCol, new THREE.Vector3(0.3, 0.25, 1));
  mb.addTri(nBridgeR, nWingR, nTipLow, wHead, wHead, wHead, lowerNoseCol, lowerNoseShade, lowerNoseCol, new THREE.Vector3(-0.6, 0.1, 0.8));
  mb.addTri(nBridgeR, nTipLow, nTipTop, wHead, wHead, wHead, lowerNoseCol, lowerNoseCol, lowerNoseCol, new THREE.Vector3(-0.4, 0.15, 0.9));
  mb.addTri(nBridgeL, nTipTop, nTipLow, wHead, wHead, wHead, lowerNoseCol, lowerNoseCol, lowerNoseCol, new THREE.Vector3(0.4, 0.15, 0.9));
  mb.addTri(nBridgeL, nTipLow, nWingL, wHead, wHead, wHead, lowerNoseCol, lowerNoseCol, lowerNoseShade, new THREE.Vector3(0.6, 0.1, 0.8));
  mb.addTri(nTipLow, nWingR, nBaseCenter, wHead, wHead, wHead, lowerNoseShade, lowerNoseShade, lowerNoseShade, new THREE.Vector3(-0.2, -0.9, 0.3));
  mb.addTri(nTipLow, nBaseCenter, nWingL, wHead, wHead, wHead, lowerNoseShade, lowerNoseShade, lowerNoseShade, new THREE.Vector3(0.2, -0.9, 0.3));

  // Form-Fitting FIA Nomex Balaclava Stitched Eye-Port Rim & Flush Woven Sponsor Emblem (NO protruding white block!)
  if (spec.hasBalaclava) {
    const seamCol = new THREE.Color('#d8e0ec');
    const logoBlue = new THREE.Color('#1d4ed8');
    // Curved stitched hem under left & right eyes framing the oval eye-port!
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.032 * hs, headPos.y + 0.106 * hs, 0.095 * hs),
        new THREE.Vector3(0.036 * hs, 0.004 * hs, 0.005 * hs),
        wHead,
        seamCol,
        new THREE.Euler(0, s * 0.28, s * 0.14)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.052 * hs, headPos.y + 0.128 * hs, 0.084 * hs),
        new THREE.Vector3(0.004 * hs, 0.044 * hs, 0.006 * hs),
        wHead,
        seamCol,
        new THREE.Euler(0, s * 0.42, s * -0.10)
      );
    }
    // Thin flush blue Sparco/OMP woven embroidery curved right onto the contoured balaclava mouth/nose!
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.072 * hs, 0.0985 * hs),
      new THREE.Vector3(0.034 * hs, 0.009 * hs, 0.004 * hs),
      wHead,
      logoBlue
    );
  }

  // 4. Sculpted 2-Part Anatomical Ears & Sleek Connected Temple Hairline
  if (!isHelmeted && !spec.hasBalaclava) {
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.079 * hs, headPos.y + 0.114 * hs, -0.008 * hs),
        new THREE.Vector3(0.012 * hs, 0.026 * hs, 0.022 * hs),
        wHead,
        skinCol,
        new THREE.Euler(-0.14, s * -0.22, s * -0.08)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.077 * hs, headPos.y + 0.095 * hs, -0.005 * hs),
        new THREE.Vector3(0.010 * hs, 0.016 * hs, 0.016 * hs),
        wHead,
        skinShade,
        new THREE.Euler(0, s * -0.16, 0)
      );

      if (
        !isFemale &&
        !isKid &&
        spec.headwear !== 'wavy-hair' &&
        spec.headwear !== 'curly-afro-fade' &&
        spec.headwear !== 'undercut-manbun'
      ) {
        mb.addBox(
          new THREE.Vector3(s * 0.076 * hs, headPos.y + 0.136 * hs, 0.011 * hs),
          new THREE.Vector3(0.006 * hs, 0.032 * hs, 0.012 * hs),
          wHead,
          hairCol,
          new THREE.Euler(0.12, s * 0.14, s * 0.05)
        );
      }
    }
  }

  // ===========================================================================
  // 5. CONFIDENT HANDSOME 4-LAYER EYES (+Canthal Tilt!) & HEROIC ARCHED BROWS!
  // ("ekspresinya sedih mulu knp dah" -> Fixed! Positive upward outer arch!)
  // ===========================================================================
  const scleraWhite = new THREE.Color('#f4f6fa');
  const irisCol = new THREE.Color(spec.eyeIrisColor ?? '#3b2b20');
  const pupilDark = new THREE.Color('#111317');
  const eyelidFold = tintHex(spec.skinColor, 0.72);
  const browCol = tintHex(spec.hairColor, 0.72);

  for (const side of [-1, 1] as const) {
    const ex = side * 0.031 * hs;
    const ey = headPos.y + 0.126 * hs;
    const ez = 0.095 * hs;

    // Positive handsome canthal tilt (`side * +0.055` lifts outer eye corner subtly UP!)
    mb.addBox(
      new THREE.Vector3(ex, ey, ez),
      new THREE.Vector3(0.023 * hs, 0.0115 * hs, 0.008 * hs),
      wHead,
      scleraWhite,
      new THREE.Euler(0, -side * 0.14, side * 0.055)
    );
    mb.addBox(
      new THREE.Vector3(ex - side * 0.001 * hs, ey, ez + 0.0025 * hs),
      new THREE.Vector3(0.0125 * hs, 0.011 * hs, 0.006 * hs),
      wHead,
      irisCol,
      new THREE.Euler(0, -side * 0.14, 0)
    );
    mb.addBox(
      new THREE.Vector3(ex - side * 0.001 * hs, ey, ez + 0.0042 * hs),
      new THREE.Vector3(0.0068 * hs, 0.0078 * hs, 0.005 * hs),
      wHead,
      pupilDark
    );
    mb.addBox(
      new THREE.Vector3(ex + 0.0028 * hs, ey + 0.0025 * hs, ez + 0.0055 * hs),
      new THREE.Vector3(0.0032 * hs, 0.0032 * hs, 0.004 * hs),
      wHead,
      new THREE.Color('#ffffff')
    );
    mb.addBox(
      new THREE.Vector3(ex, ey + 0.0064 * hs, ez + 0.003 * hs),
      new THREE.Vector3(0.025 * hs, 0.0035 * hs, 0.009 * hs),
      wHead,
      eyelidFold,
      new THREE.Euler(0, -side * 0.14, side * 0.065)
    );

    // Heroic Confident Arched Eyebrow (`side * +0.11` rises UPWARD toward outer peak — ZERO sad droop!)
    const wBrow = side === 1 ? wBrowL : wBrowR;
    mb.addBox(
      new THREE.Vector3(side * 0.022 * hs, headPos.y + 0.141 * hs, 0.099 * hs),
      new THREE.Vector3(0.017 * hs, 0.0075 * hs, 0.010 * hs),
      wBrow,
      browCol,
      new THREE.Euler(0, -side * 0.12, side * 0.11)
    );
    mb.addBox(
      new THREE.Vector3(side * 0.039 * hs, headPos.y + 0.144 * hs, 0.095 * hs),
      new THREE.Vector3(0.018 * hs, 0.0065 * hs, 0.010 * hs),
      wBrow,
      browCol,
      new THREE.Euler(0, -side * 0.26, side * 0.03)
    );
  }

  // Eyeglasses
  if (spec.props.includes('eyeglasses')) {
    const frameCol = new THREE.Color('#2b2622');
    const lensCol = new THREE.Color('#dbeafe');
    for (const s of [-1, 1]) {
      mb.addBox(
        new THREE.Vector3(s * 0.033 * hs, headPos.y + 0.126 * hs, 0.105 * hs),
        new THREE.Vector3(0.032 * hs, 0.022 * hs, 0.005 * hs),
        wHead,
        frameCol
      );
      mb.addBox(
        new THREE.Vector3(s * 0.033 * hs, headPos.y + 0.126 * hs, 0.106 * hs),
        new THREE.Vector3(0.024 * hs, 0.015 * hs, 0.004 * hs),
        wHead,
        lensCol
      );
    }
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.129 * hs, 0.106 * hs),
      new THREE.Vector3(0.018 * hs, 0.0045 * hs, 0.005 * hs),
      wHead,
      frameCol
    );
  }

  // ===========================================================================
  // 6. INTEGRATED CURVED SMILING LIPS & ORAL CAVITY (100% Flush with Face!)
  // ("bibir ga nyambung dg kepala nih dan ekspresinya sedih mulu" -> Fixed!)
  // ===========================================================================
  if (!spec.hasBalaclava) {
    if (spec.hasBeard && spec.beardStyle === 'mustache') {
      mb.addBox(
        new THREE.Vector3(0, headPos.y + 0.075 * hs, 0.098 * hs),
        new THREE.Vector3(0.046 * hs, 0.012 * hs, 0.012 * hs),
        wHead,
        new THREE.Color(spec.hairColor)
      );
    } else if (spec.hasBeard && spec.beardStyle === 'full') {
      mb.addBox(
        new THREE.Vector3(0, headPos.y + 0.032 * hs, 0.062 * hs),
        new THREE.Vector3(0.082 * hs, 0.046 * hs, 0.080 * hs),
        wJaw,
        beardCol
      );
    }

    const lipUpperCol = tintHex(spec.skinColor, isFemale ? 0.79 : 0.86);
    const lipLowerCol = tintHex(spec.skinColor, isFemale ? 0.83 : 0.89);
    const smileCornerCol = tintHex(spec.skinColor, 0.76);

    // Recessed oral cavity & teeth inside muzzle (only visible when `Jaw` opens!)
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.060 * hs, 0.089 * hs),
      new THREE.Vector3(0.028 * hs, 0.020 * hs, 0.012 * hs),
      wJawBlend,
      new THREE.Color('#240f14')
    );
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.066 * hs, 0.093 * hs),
      new THREE.Vector3(0.023 * hs, 0.005 * hs, 0.008 * hs),
      wHead,
      new THREE.Color('#f5f4f0')
    );
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.053 * hs, 0.092 * hs),
      new THREE.Vector3(0.021 * hs, 0.0045 * hs, 0.008 * hs),
      wJaw,
      new THREE.Color('#eeece6')
    );

    // 3-Segment Curved Flush Upper Lip & Lower Lip wrapping INTO the cheeks (`z = 0.0965` center -> `0.092` corners)
    // WITH subtle upward-turned smiling corners (`+0.0022*hs` lift) for a confident, cheerful expression!
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.0645 * hs, 0.0965 * hs),
      new THREE.Vector3(0.016 * hs, 0.0048 * hs, 0.008 * hs),
      wHead,
      lipUpperCol
    );
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.0585 * hs, 0.0962 * hs),
      new THREE.Vector3(0.015 * hs, 0.0052 * hs, 0.008 * hs),
      wJaw,
      lipLowerCol
    );
    for (const s of [-1, 1] as const) {
      // Side lip wings curving back into maxillary cheek + tilted upward into a natural confident smile!
      mb.addBox(
        new THREE.Vector3(s * 0.0125 * hs, headPos.y + 0.0655 * hs, 0.0942 * hs),
        new THREE.Vector3(0.012 * hs, 0.0042 * hs, 0.008 * hs),
        wHead,
        lipUpperCol,
        new THREE.Euler(0, -s * 0.28, s * 0.16)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.0115 * hs, headPos.y + 0.0602 * hs, 0.0940 * hs),
        new THREE.Vector3(0.011 * hs, 0.0045 * hs, 0.008 * hs),
        wJaw,
        lipLowerCol,
        new THREE.Euler(0, -s * 0.28, s * 0.20)
      );
      // Subtle upward smile corner dimple!
      mb.addBox(
        new THREE.Vector3(s * 0.0185 * hs, headPos.y + 0.0668 * hs, 0.0922 * hs),
        new THREE.Vector3(0.0045 * hs, 0.0035 * hs, 0.006 * hs),
        wHead,
        smileCornerCol,
        new THREE.Euler(0, -s * 0.34, s * 0.28)
      );
    }
  }

  // ===========================================================================
  // 7. UPGRADED SLEEK PRO OPEN-FACE RALLY HELMET (Arai GP-J3 / Stilo WRC / Bell)
  // Snug forward-wrapping cheek-pods + thick plush black inner cheek cushions
  // pressing closely against the cheeks/balaclava just like Reference Photo 2!
  // ===========================================================================
  const hatMain = new THREE.Color(spec.hatColor);
  const hatDark = tintHex(spec.hatColor, 0.84);
  const accentCol = new THREE.Color(spec.hatAccentColor ?? spec.hatColor);

  if (isHelmeted) {
    const subStyle =
      spec.helmetSubStyle ??
      (spec.headwear === 'rally-helmet-retro' ? 'bell-groupb-retro' : 'stilo-venti-wrc');
    const stripeCol = new THREE.Color(
      spec.helmetStripeColor ?? spec.hatAccentColor ?? '#ef4444'
    );
    const linerBlack =
      subStyle === 'bell-groupb-retro'
        ? new THREE.Color('#3b281c')
        : new THREE.Color('#161920');
    const gasketRubber = new THREE.Color('#181c22');
    const silverMetal = new THREE.Color('#dbe3ee');
    const micCol = new THREE.Color(spec.helmetMicColor ?? '#1e293b');
    const hasDucktail =
      subStyle === 'agv-monster-pro' || subStyle === 'stilo-venti-wrc';

    const helmCenter = new THREE.Vector3(0, headPos.y + 0.115 * hs, -0.005 * hs);
    const wallThick = 0.018 * hs; // Thicker plush acoustic cheek-pad liner hugging the face!

    // 7A. Forward-Swept Snug Open-Face C-Arc Shell (`openAng = 0.50` rad hugs cheeks closely like Photo 2!)
    const arcRows = [
      { y: headPos.y + 0.020 * hs, rx: 0.090 * hs, rz: 0.104 * hs, openAng: 0.52, rearKick: 0.003 * hs, isNeckTrim: true },
      { y: headPos.y + 0.058 * hs, rx: 0.098 * hs, rz: 0.113 * hs, openAng: 0.48, rearKick: hasDucktail ? 0.008 * hs : 0.002 * hs, isNeckTrim: false },
      { y: headPos.y + 0.100 * hs, rx: 0.101 * hs, rz: 0.116 * hs, openAng: 0.62, rearKick: hasDucktail ? 0.012 * hs : 0.003 * hs, isNeckTrim: false },
      { y: headPos.y + 0.138 * hs, rx: 0.099 * hs, rz: 0.115 * hs, openAng: 0.72, rearKick: hasDucktail ? 0.010 * hs : 0.002 * hs, isNeckTrim: false },
      { y: headPos.y + 0.164 * hs, rx: 0.096 * hs, rz: 0.112 * hs, openAng: 0.68, rearKick: hasDucktail ? 0.009 * hs : 0.002 * hs, isNeckTrim: false },
    ];

    const N_ARC = 15; // j = 0..14 from +openAng around back (PI) to 2*PI - openAng
    const outerGrid: THREE.Vector3[][] = [];
    const innerGrid: THREE.Vector3[][] = [];
    const outerCols: THREE.Color[][] = [];

    for (let r = 0; r < arcRows.length; r++) {
      const row = arcRows[r];
      const oPts: THREE.Vector3[] = [];
      const iPts: THREE.Vector3[] = [];
      const cols: THREE.Color[] = [];

      for (let j = 0; j < N_ARC; j++) {
        const u = j / (N_ARC - 1);
        const a = THREE.MathUtils.lerp(row.openAng, Math.PI * 2 - row.openAng, u);
        const sinA = Math.sin(a);
        const cosA = Math.cos(a);

        let rearDelta = 0;
        if (cosA < -0.55) {
          rearDelta = row.rearKick * ((-cosA - 0.55) / 0.45);
        }

        // Subtle Stilo acoustic ear-cup contour around ±90 deg (j=3,4 and j=10,11)
        const earSwelling =
          subStyle === 'stilo-venti-wrc' &&
          r >= 1 &&
          r <= 3 &&
          Math.abs(sinA) > 0.88
            ? 1.045
            : 1.0;

        const ox = row.rx * earSwelling * sinA;
        const oz = -0.005 * hs + row.rz * cosA - rearDelta;
        oPts.push(new THREE.Vector3(ox, row.y, oz));

        const ix = Math.max(0.055 * hs, row.rx - wallThick) * sinA;
        const iz = -0.005 * hs + Math.max(0.065 * hs, row.rz - wallThick) * cosA - rearDelta * 0.5;
        iPts.push(new THREE.Vector3(ix, row.y, iz));

        if (row.isNeckTrim) {
          cols.push(gasketRubber);
        } else if (j === 7) {
          cols.push(stripeCol); // Rear center stripe
        } else if (j === 2 || j === 3 || j === 11 || j === 12) {
          cols.push(accentCol); // Side racing graphic swoop!
        } else {
          cols.push(hatMain);
        }
      }

      outerGrid.push(oPts);
      innerGrid.push(iPts);
      outerCols.push(cols);
    }

    for (let r = 0; r < arcRows.length - 1; r++) {
      for (let j = 0; j < N_ARC - 1; j++) {
        const col = outerCols[r + 1][j];
        // Outer painted composite shell
        mb.addQuad(
          outerGrid[r][j],
          outerGrid[r][j + 1],
          outerGrid[r + 1][j + 1],
          outerGrid[r + 1][j],
          wHead,
          wHead,
          wHead,
          wHead,
          col,
          helmCenter
        );
        // Inner dark plush EPS / Nomex acoustic liner!
        const inOrigin = outerGrid[r][j]
          .clone()
          .add(outerGrid[r + 1][j + 1])
          .multiplyScalar(0.5);
        mb.addQuad(
          innerGrid[r][j + 1],
          innerGrid[r][j],
          innerGrid[r + 1][j],
          innerGrid[r + 1][j + 1],
          wHead,
          wHead,
          wHead,
          wHead,
          linerBlack,
          inOrigin
        );
      }

      // Clean Flush Cheek-Guard Front Edge Trim along Left Cheek (`+X`, j=0) & Right Cheek (`-X`, j=last)!
      mb.addQuad(
        innerGrid[r][0],
        outerGrid[r][0],
        outerGrid[r + 1][0],
        innerGrid[r + 1][0],
        wHead,
        wHead,
        wHead,
        wHead,
        gasketRubber,
        new THREE.Vector3(0.16 * hs, arcRows[r].y, -0.02 * hs)
      );
      const last = N_ARC - 1;
      mb.addQuad(
        outerGrid[r][last],
        innerGrid[r][last],
        innerGrid[r + 1][last],
        outerGrid[r + 1][last],
        wHead,
        wHead,
        wHead,
        wHead,
        gasketRubber,
        new THREE.Vector3(-0.16 * hs, arcRows[r].y, -0.02 * hs)
      );
    }

    // Seal bottom neck-roll rim cleanly
    for (let j = 0; j < N_ARC - 1; j++) {
      mb.addQuad(
        outerGrid[0][j + 1],
        outerGrid[0][j],
        innerGrid[0][j],
        innerGrid[0][j + 1],
        wHead,
        wHead,
        wHead,
        wHead,
        gasketRubber,
        new THREE.Vector3(0, headPos.y + 0.12 * hs, 0)
      );
    }

    // 7B. Seamless 360-Degree Upper Forehead & Spherical Crown Dome (ZERO black anomaly!)
    const makeCrownDomeRing = (
      y: number,
      rx: number,
      rz: number,
      rearKick: number
    ): LoftRing => {
      const segs = 16;
      const pts: THREE.Vector3[] = [];
      const cols: THREE.Color[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const sinA = Math.sin(a);
        const cosA = Math.cos(a);
        const rKick = cosA < -0.55 ? rearKick * ((-cosA - 0.55) / 0.45) : 0;
        pts.push(new THREE.Vector3(rx * sinA, y, -0.005 * hs + rz * cosA - rKick));

        if (i === 0 || i === 15 || i === 7 || i === 8) {
          cols.push(subStyle === 'arai-gp-jet' ? accentCol : stripeCol);
        } else if (i === 2 || i === 3 || i === 12 || i === 13) {
          cols.push(accentCol);
        } else {
          cols.push(hatMain);
        }
      }
      return {
        points: pts,
        center: new THREE.Vector3(0, y, -0.005 * hs),
        weights: wHead,
        color: cols,
      };
    };

    const yBrowRim = headPos.y + 0.164 * hs;
    mb.addLoft(
      [
        makeCrownDomeRing(yBrowRim, 0.096 * hs, 0.112 * hs, hasDucktail ? 0.009 * hs : 0.002 * hs),
        makeCrownDomeRing(headPos.y + 0.186 * hs, 0.093 * hs, 0.109 * hs, hasDucktail ? 0.008 * hs : 0.001 * hs),
        makeCrownDomeRing(headPos.y + 0.212 * hs, 0.083 * hs, 0.097 * hs, hasDucktail ? 0.004 * hs : 0.0),
        makeCrownDomeRing(headPos.y + 0.232 * hs, 0.062 * hs, 0.072 * hs, 0.0),
        makeCrownDomeRing(headPos.y + 0.244 * hs, 0.028 * hs, 0.032 * hs, 0.0),
      ],
      false,
      true,
      0.010
    );

    // Seal underside of front forehead overhang (`yBrowRim`, -openAng..+openAng) with rubber trim!
    const browArcSteps = 6;
    for (let k = 0; k < browArcSteps; k++) {
      const a0 = THREE.MathUtils.lerp(-0.70, 0.70, k / browArcSteps);
      const a1 = THREE.MathUtils.lerp(-0.70, 0.70, (k + 1) / browArcSteps);
      const pOut0 = new THREE.Vector3(0.096 * hs * Math.sin(a0), yBrowRim, -0.005 * hs + 0.112 * hs * Math.cos(a0));
      const pOut1 = new THREE.Vector3(0.096 * hs * Math.sin(a1), yBrowRim, -0.005 * hs + 0.112 * hs * Math.cos(a1));
      const pIn0 = new THREE.Vector3(0.078 * hs * Math.sin(a0), yBrowRim + 0.002 * hs, -0.005 * hs + 0.094 * hs * Math.cos(a0));
      const pIn1 = new THREE.Vector3(0.078 * hs * Math.sin(a1), yBrowRim + 0.002 * hs, -0.005 * hs + 0.094 * hs * Math.cos(a1));
      mb.addQuad(
        pOut0,
        pOut1,
        pIn1,
        pIn0,
        wHead,
        wHead,
        wHead,
        wHead,
        gasketRubber,
        new THREE.Vector3(0, yBrowRim + 0.05 * hs, 0.1 * hs)
      );
    }

    // 7C. Continuous Curved Wraparound Sun-Visor Peak (Lofted smoothly along forehead contour!)
    const peakSteps = 8;
    const maxPeakLen =
      subStyle === 'bell-groupb-retro' ? 0.038 * hs : 0.052 * hs;
    const peakTopCol =
      subStyle === 'bell-groupb-retro'
        ? gasketRubber
        : subStyle === 'arai-gp-jet'
        ? hatMain
        : accentCol;
    const peakUnderCol =
      subStyle === 'agv-monster-pro'
        ? new THREE.Color('#14532d')
        : new THREE.Color('#14171d');

    const rootTop: THREE.Vector3[] = [];
    const rootBot: THREE.Vector3[] = [];
    const tipTop: THREE.Vector3[] = [];
    const tipBot: THREE.Vector3[] = [];

    for (let k = 0; k <= peakSteps; k++) {
      const u = k / peakSteps;
      const ang = THREE.MathUtils.lerp(-1.12, 1.12, u); // Wraps temple-to-temple!
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);
      const profile = Math.pow(Math.max(0, Math.cos((ang / 1.12) * Math.PI * 0.5)), 0.72);
      const ext = maxPeakLen * profile;

      const rxBase = 0.093 * hs;
      const rzBase = 0.109 * hs;
      const yBase = headPos.y + (0.165 + 0.009 * profile) * hs;

      const bx = rxBase * sinA;
      const bz = -0.005 * hs + rzBase * cosA;

      const tx = (rxBase + ext * 0.35) * sinA;
      const tz = bz + ext * (0.35 + 0.65 * cosA);
      const ty = yBase - ext * 0.18; // Sleek aerodynamic downward rake!

      rootTop.push(new THREE.Vector3(bx, yBase + 0.0055 * hs, bz));
      rootBot.push(new THREE.Vector3(bx, yBase - 0.0035 * hs, bz));
      tipTop.push(new THREE.Vector3(tx, ty + 0.0035 * hs, tz));
      tipBot.push(new THREE.Vector3(tx, ty - 0.0035 * hs, tz));
    }

    for (let k = 0; k < peakSteps; k++) {
      // Top painted sun-peak surface
      mb.addQuad(
        rootTop[k],
        rootTop[k + 1],
        tipTop[k + 1],
        tipTop[k],
        wHead,
        wHead,
        wHead,
        wHead,
        k === 3 || k === 4 ? stripeCol : peakTopCol,
        new THREE.Vector3(0, headPos.y + 0.1 * hs, 0)
      );
      // Matte dark anti-glare underside
      mb.addQuad(
        rootBot[k + 1],
        rootBot[k],
        tipBot[k],
        tipBot[k + 1],
        wHead,
        wHead,
        wHead,
        wHead,
        peakUnderCol,
        new THREE.Vector3(0, headPos.y + 0.25 * hs, 0.1 * hs)
      );
      // Crisp leading front lip
      mb.addQuad(
        tipTop[k],
        tipTop[k + 1],
        tipBot[k + 1],
        tipBot[k],
        wHead,
        wHead,
        wHead,
        wHead,
        gasketRubber,
        new THREE.Vector3(0, headPos.y + 0.16 * hs, 0)
      );
    }

    // Subtle Model-Specific Hardware Details (Temple Pivot Screws, HANS Posts & Low-Profile Vents)
    for (const s of [-1, 1] as const) {
      if (subStyle !== 'bell-groupb-retro') {
        mb.addBox(
          new THREE.Vector3(s * 0.094 * hs, headPos.y + 0.162 * hs, 0.042 * hs),
          new THREE.Vector3(0.01 * hs, 0.018 * hs, 0.022 * hs),
          wHead,
          silverMetal,
          new THREE.Euler(0, s * 0.35, 0)
        );
      }
      if (spec.hasHansDevice) {
        mb.addBox(
          new THREE.Vector3(s * 0.096 * hs, headPos.y + 0.048 * hs, -0.022 * hs),
          new THREE.Vector3(0.012 * hs, 0.016 * hs, 0.016 * hs),
          wHead,
          silverMetal
        );
      }
    }

    if (subStyle === 'bell-groupb-retro') {
      // 3 Classic Chrome Brow Snaps
      for (const sx of [-0.042, 0, 0.042]) {
        mb.addBox(
          new THREE.Vector3(sx * hs, headPos.y + 0.178 * hs, 0.108 * hs),
          new THREE.Vector3(0.01 * hs, 0.01 * hs, 0.006 * hs),
          wHead,
          silverMetal
        );
      }
    }

    // 7D. Smooth Curved Intercom Boom Arm + Sculpted Oval Foam Wind-Muff!
    const boomThick =
      subStyle === 'agv-monster-pro' || subStyle === 'stilo-venti-wrc'
        ? 0.0075 * hs
        : 0.0042 * hs;
    const boomColor =
      subStyle === 'agv-monster-pro' || subStyle === 'stilo-venti-wrc'
        ? micCol
        : silverMetal;

    const boomCurvePts = [
      new THREE.Vector3(0.068 * hs, headPos.y + 0.052 * hs, 0.072 * hs),
      new THREE.Vector3(0.055 * hs, headPos.y + 0.048 * hs, 0.098 * hs),
      new THREE.Vector3(0.032 * hs, headPos.y + 0.046 * hs, 0.114 * hs),
      new THREE.Vector3(0.008 * hs, headPos.y + 0.046 * hs, 0.119 * hs),
    ];
    for (let k = 0; k < boomCurvePts.length - 1; k++) {
      const pA = boomCurvePts[k];
      const pB = boomCurvePts[k + 1];
      const dir = pB.clone().sub(pA);
      const segL = dir.length();
      const mid = pA.clone().add(pB).multiplyScalar(0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(1, 0, 0),
        dir.normalize()
      );
      mb.addBox(
        mid,
        new THREE.Vector3(segL * 1.12, boomThick * 1.35, boomThick),
        wHead,
        boomColor,
        new THREE.Euler().setFromQuaternion(q)
      );
    }

    // Oval Acoustic Wind-Muff Capsule right in front of lower lip
    const muffX = 0.002 * hs;
    const muffY = headPos.y + 0.046 * hs;
    const muffZ = 0.12 * hs;
    mb.addLoft(
      [
        makeArmRing(muffX - 0.015 * hs, muffY, muffZ, 0.007 * hs, 0.007 * hs, 8, wHead, micCol),
        makeArmRing(muffX, muffY, muffZ, 0.011 * hs, 0.01 * hs, 8, wHead, micCol),
        makeArmRing(muffX + 0.015 * hs, muffY, muffZ, 0.007 * hs, 0.007 * hs, 8, wHead, micCol),
      ],
      true,
      true,
      0.02
    );
  } else if (
    spec.headwear === 'cap' ||
    spec.headwear === 'poncho-hood' ||
    spec.headwear === 'kid-earmuffs-cap'
  ) {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.146 * hs, -0.002 * hs, 0.086 * hs, 0.101 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.194 * hs, -0.004 * hs, 0.08 * hs, 0.093 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.222 * hs, -0.006 * hs, 0.04 * hs, 0.046 * hs, 10, wHead, hatDark),
      ],
      false,
      true,
      0.03
    );
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.149 * hs, 0.122 * hs),
      new THREE.Vector3(0.122 * hs, 0.013 * hs, 0.1 * hs),
      wHead,
      hatDark,
      new THREE.Euler(0.14, 0, 0)
    );
    if (spec.hatAccentColor && spec.headwear !== 'kid-earmuffs-cap') {
      mb.addBox(
        new THREE.Vector3(0, headPos.y + 0.18 * hs, 0.096 * hs),
        new THREE.Vector3(0.042 * hs, 0.022 * hs, 0.012 * hs),
        wHead,
        accentCol
      );
    }
    if (spec.headwear === 'kid-earmuffs-cap') {
      mb.addLoft(
        [
          makeYRing(0, headPos.y + 0.222 * hs, -0.005 * hs, 0.095 * hs, 0.025 * hs, 8, wHead, new THREE.Color('#1f2329')),
          makeYRing(0, headPos.y + 0.236 * hs, -0.005 * hs, 0.092 * hs, 0.022 * hs, 8, wHead, new THREE.Color('#1f2329')),
        ],
        true,
        true,
        0.02
      );
      for (const s of [-1, 1]) {
        mb.addBox(
          new THREE.Vector3(s * 0.098 * hs, headPos.y + 0.112 * hs, -0.004 * hs),
          new THREE.Vector3(0.036 * hs, 0.072 * hs, 0.058 * hs),
          wHead,
          accentCol
        );
        mb.addBox(
          new THREE.Vector3(s * 0.082 * hs, headPos.y + 0.112 * hs, -0.004 * hs),
          new THREE.Vector3(0.012 * hs, 0.068 * hs, 0.054 * hs),
          wHead,
          new THREE.Color('#1b1e24')
        );
      }
    }
  } else if (spec.headwear === 'backwards-cap-headset') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.146 * hs, -0.002 * hs, 0.086 * hs, 0.101 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.194 * hs, -0.004 * hs, 0.08 * hs, 0.093 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.222 * hs, -0.006 * hs, 0.04 * hs, 0.046 * hs, 10, wHead, hatDark),
      ],
      false,
      true,
      0.03
    );
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.148 * hs, -0.125 * hs),
      new THREE.Vector3(0.11 * hs, 0.012 * hs, 0.088 * hs),
      wHead,
      hatDark,
      new THREE.Euler(-0.12, 0, 0)
    );
    mb.addBox(
      new THREE.Vector3(0.092 * hs, headPos.y + 0.11 * hs, -0.004 * hs),
      new THREE.Vector3(0.026 * hs, 0.056 * hs, 0.048 * hs),
      wHead,
      new THREE.Color('#181b20')
    );
    mb.addBox(
      new THREE.Vector3(0.065 * hs, headPos.y + 0.068 * hs, 0.062 * hs),
      new THREE.Vector3(0.01 * hs, 0.01 * hs, 0.095 * hs),
      wHead,
      accentCol,
      new THREE.Euler(0.32, -0.35, 0)
    );
  } else if (spec.headwear === 'elderly-flatcap') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.148 * hs, 0.008 * hs, 0.089 * hs, 0.112 * hs, 10, wHead, hatDark),
        makeYRing(0, headPos.y + 0.186 * hs, 0.018 * hs, 0.094 * hs, 0.124 * hs, 10, wHead, hatMain, 1.12, 0.92),
        makeYRing(0, headPos.y + 0.205 * hs, 0.012 * hs, 0.055 * hs, 0.078 * hs, 10, wHead, hatMain),
      ],
      false,
      true,
      0.035
    );
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.152 * hs, 0.118 * hs),
      new THREE.Vector3(0.115 * hs, 0.012 * hs, 0.065 * hs),
      wHead,
      accentCol,
      new THREE.Euler(0.12, 0, 0)
    );
  } else if (spec.headwear === 'elderly-bun-hood') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.135 * hs, -0.008 * hs, 0.088 * hs, 0.104 * hs, 10, wHead, hairCol, 0.88, 1.06),
        makeYRing(0, headPos.y + 0.195 * hs, -0.008 * hs, 0.082 * hs, 0.096 * hs, 10, wHead, hairCol),
        makeYRing(0, headPos.y + 0.22 * hs, -0.01 * hs, 0.046 * hs, 0.054 * hs, 10, wHead, hairCol),
      ],
      false,
      true,
      0.025
    );
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.135 * hs, -0.122 * hs, 0.038 * hs, 0.038 * hs, 8, wHead, hairCol),
        makeYRing(0, headPos.y + 0.178 * hs, -0.122 * hs, 0.042 * hs, 0.042 * hs, 8, wHead, hairCol),
      ],
      true,
      true,
      0.02
    );
  } else if (spec.headwear === 'souwester-rainhat') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.138 * hs, -0.018 * hs, 0.148 * hs, 0.168 * hs, 10, wHead, hatDark, 0.85, 1.25),
        makeYRing(0, headPos.y + 0.158 * hs, -0.01 * hs, 0.102 * hs, 0.118 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.212 * hs, -0.006 * hs, 0.082 * hs, 0.095 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.232 * hs, -0.006 * hs, 0.042 * hs, 0.048 * hs, 10, wHead, hatDark),
      ],
      true,
      true,
      0.03
    );
  } else if (spec.headwear === 'beanie') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.136 * hs, -0.006 * hs, 0.091 * hs, 0.106 * hs, 10, wHead, hatDark),
        makeYRing(0, headPos.y + 0.174 * hs, -0.008 * hs, 0.092 * hs, 0.107 * hs, 10, wHead, hatDark),
      ],
      false,
      false,
      0.025
    );
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.172 * hs, -0.008 * hs, 0.086 * hs, 0.1 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.215 * hs, -0.014 * hs, 0.07 * hs, 0.084 * hs, 10, wHead, hatMain),
        makeYRing(0, headPos.y + 0.238 * hs, -0.022 * hs, 0.032 * hs, 0.04 * hs, 10, wHead, hatDark),
      ],
      false,
      true,
      0.03
    );
  } else if (spec.headwear === 'ponytail') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.132 * hs, -0.01 * hs, 0.087 * hs, 0.102 * hs, 10, wHead, hairCol, 0.88, 1.06),
        makeYRing(0, headPos.y + 0.192 * hs, -0.008 * hs, 0.082 * hs, 0.096 * hs, 10, wHead, hairCol),
        makeYRing(0, headPos.y + 0.218 * hs, -0.008 * hs, 0.046 * hs, 0.054 * hs, 10, wHead, tintHex(spec.hairColor, 1.08)),
      ],
      false,
      true,
      0.03
    );
    for (const s of [-1, 1]) {
      mb.addBox(
        new THREE.Vector3(s * 0.075 * hs, headPos.y + 0.142 * hs, 0.034 * hs),
        new THREE.Vector3(0.024 * hs, 0.056 * hs, 0.064 * hs),
        wHead,
        hairCol,
        new THREE.Euler(0.2, 0, 0)
      );
    }
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.025 * hs, -0.152 * hs, 0.022 * hs, 0.024 * hs, 6, wHead, hairCol),
        makeYRing(0, headPos.y + 0.095 * hs, -0.142 * hs, 0.036 * hs, 0.04 * hs, 6, wHead, hairCol),
        makeYRing(0, headPos.y + 0.152 * hs, -0.122 * hs, 0.03 * hs, 0.032 * hs, 6, wHead, tintHex(spec.hairColor, 1.08)),
      ],
      true,
      true,
      0.03
    );
  } else if (spec.headwear === 'wavy-hair') {
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.135 * hs, -0.008 * hs, 0.09 * hs, 0.104 * hs, 10, wHead, hairCol, 0.92, 1.06),
        makeYRing(0, headPos.y + 0.198 * hs, 0.004 * hs, 0.086 * hs, 0.102 * hs, 10, wHead, hairCol),
        makeYRing(0, headPos.y + 0.232 * hs, 0.01 * hs, 0.052 * hs, 0.066 * hs, 10, wHead, tintHex(spec.hairColor, 1.1)),
      ],
      false,
      true,
      0.03
    );
    mb.addBox(
      new THREE.Vector3(0.012 * hs, headPos.y + 0.205 * hs, 0.076 * hs),
      new THREE.Vector3(0.112 * hs, 0.042 * hs, 0.056 * hs),
      wHead,
      tintHex(spec.hairColor, 1.06),
      new THREE.Euler(-0.18, 0, 0.08)
    );
  } else if (spec.headwear === 'curly-afro-fade') {
    // Unique Hairstyle #1: Textured Curly Tapered Afro-Fade (#33)
    const curlLight = tintHex(spec.hairColor, 1.16);
    const curlDark = tintHex(spec.hairColor, 0.86);
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.150 * hs, -0.004 * hs, 0.084 * hs, 0.098 * hs, 12, wHead, curlDark),
        makeYRing(0, headPos.y + 0.186 * hs, 0.004 * hs, 0.102 * hs, 0.118 * hs, 12, wHead, hairCol),
        makeYRing(0, headPos.y + 0.228 * hs, 0.006 * hs, 0.104 * hs, 0.120 * hs, 12, wHead, curlLight),
        makeYRing(0, headPos.y + 0.256 * hs, 0.002 * hs, 0.072 * hs, 0.086 * hs, 12, wHead, hairCol),
      ],
      false,
      true,
      0.025
    );
    // Sculpted low-poly curl puffs across crown & textured front fringe!
    const curlOffsets: Array<[number, number, number, number]> = [
      [0, 0.246, 0.052, 0.048],
      [-0.045, 0.236, 0.038, 0.045],
      [0.045, 0.236, 0.038, 0.045],
      [-0.056, 0.224, -0.025, 0.048],
      [0.056, 0.224, -0.025, 0.048],
      [0, 0.238, -0.058, 0.050],
      [0, 0.194, 0.094, 0.040],
    ];
    curlOffsets.forEach(([cx, cy, cz, cs], idx) => {
      mb.addBox(
        new THREE.Vector3(cx * hs, headPos.y + cy * hs, cz * hs),
        new THREE.Vector3(cs * 1.3 * hs, cs * 0.9 * hs, cs * 1.2 * hs),
        wHead,
        idx % 2 === 0 ? curlLight : hairCol,
        new THREE.Euler(idx * 0.25, idx * 0.4, idx * 0.15)
      );
    });
  } else if (spec.headwear === 'double-braids') {
    // Unique Hairstyle #2: Center-Parted Nordic Double Braids (#34)
    const hairLight = tintHex(spec.hairColor, 1.12);
    const hairDark = tintHex(spec.hairColor, 0.86);
    const tieCol = new THREE.Color(spec.hatAccentColor ?? '#f8fafc');
    const wBraidMid: SkinWeights = [
      [bIdx('Head'), 0.65],
      [bIdx('Chest'), 0.35],
    ];
    const wBraidTip: SkinWeights = [
      [bIdx('Head'), 0.30],
      [bIdx('Chest'), 0.70],
    ];

    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.134 * hs, -0.008 * hs, 0.088 * hs, 0.103 * hs, 12, wHead, hairCol, 0.88, 1.06),
        makeYRing(0, headPos.y + 0.192 * hs, -0.006 * hs, 0.084 * hs, 0.098 * hs, 12, wHead, hairLight),
        makeYRing(0, headPos.y + 0.220 * hs, -0.008 * hs, 0.048 * hs, 0.056 * hs, 12, wHead, hairDark),
      ],
      false,
      true,
      0.02
    );
    // Soft center-parted curtain bangs framing upper temples
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.046 * hs, headPos.y + 0.172 * hs, 0.078 * hs),
        new THREE.Vector3(0.052 * hs, 0.032 * hs, 0.036 * hs),
        wHead,
        hairLight,
        new THREE.Euler(0.18, -s * 0.28, -s * 0.24)
      );

      // Woven segmented braid draping cleanly behind ear -> forward over outer collarbone (ZERO chest clipping!)
      const braidNodes: Array<{ pos: THREE.Vector3; r: number; w: SkinWeights }> = [
        { pos: new THREE.Vector3(s * 0.086 * hs, headPos.y + 0.092 * hs, -0.042 * hs), r: 0.024 * hs, w: wHead },
        { pos: new THREE.Vector3(s * 0.098 * hs, headPos.y + 0.035 * hs, -0.015 * hs), r: 0.022 * hs, w: wBraidMid },
        { pos: new THREE.Vector3(s * 0.106 * hs, headPos.y - 0.025 * hs, 0.038 * hs), r: 0.020 * hs, w: wBraidMid },
        { pos: new THREE.Vector3(s * 0.102 * hs, headPos.y - 0.088 * hs, 0.095 * hs), r: 0.018 * hs, w: wBraidTip },
        { pos: new THREE.Vector3(s * 0.096 * hs, headPos.y - 0.145 * hs, 0.128 * hs), r: 0.013 * hs, w: wBraidTip },
      ];
      for (let b = 0; b < braidNodes.length; b++) {
        const nd = braidNodes[b];
        mb.addBox(
          nd.pos,
          new THREE.Vector3(nd.r * 1.5, nd.r * 2.1, nd.r * 1.5),
          nd.w,
          b % 2 === 0 ? hairCol : hairLight,
          new THREE.Euler(-0.35, 0, s * 0.18 * (b % 2 === 0 ? 1 : -1))
        );
      }
      // Crisp Hair Tie Band + Braid Tassel Tip!
      mb.addBox(
        new THREE.Vector3(s * 0.094 * hs, headPos.y - 0.168 * hs, 0.136 * hs),
        new THREE.Vector3(0.018 * hs, 0.012 * hs, 0.018 * hs),
        wBraidTip,
        tieCol
      );
      mb.addBox(
        new THREE.Vector3(s * 0.092 * hs, headPos.y - 0.192 * hs, 0.140 * hs),
        new THREE.Vector3(0.015 * hs, 0.034 * hs, 0.015 * hs),
        wBraidTip,
        hairDark
      );
    }
  } else if (spec.headwear === 'undercut-manbun') {
    // Unique Hairstyle #3: Clean Undercut Fade + Swept-Back Top-Knot Man-Bun (#35)
    const hairLight = tintHex(spec.hairColor, 1.12);
    const bunBandCol = new THREE.Color(spec.hatAccentColor ?? '#d97706');

    // Swept-back top deck leaving shaved undercut temples exposed!
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.174 * hs, -0.008 * hs, 0.074 * hs, 0.098 * hs, 10, wHead, hairCol),
        makeYRing(0, headPos.y + 0.212 * hs, -0.016 * hs, 0.068 * hs, 0.092 * hs, 10, wHead, hairLight),
        makeYRing(0, headPos.y + 0.228 * hs, -0.025 * hs, 0.040 * hs, 0.056 * hs, 10, wHead, hairCol),
      ],
      false,
      true,
      0.02
    );
    // Elastic hair tie band at upper-back crown
    mb.addBox(
      new THREE.Vector3(0, headPos.y + 0.205 * hs, -0.092 * hs),
      new THREE.Vector3(0.032 * hs, 0.032 * hs, 0.016 * hs),
      wHead,
      bunBandCol,
      new THREE.Euler(0.45, 0, 0)
    );
    // Sculpted Top-Knot Bun Sphere behind tie!
    mb.addLoft(
      [
        makeYRing(0, headPos.y + 0.188 * hs, -0.118 * hs, 0.026 * hs, 0.026 * hs, 8, wHead, hairCol),
        makeYRing(0, headPos.y + 0.216 * hs, -0.128 * hs, 0.040 * hs, 0.040 * hs, 8, wHead, hairLight),
        makeYRing(0, headPos.y + 0.242 * hs, -0.122 * hs, 0.024 * hs, 0.024 * hs, 8, wHead, hairCol),
      ],
      true,
      true,
      0.02
    );
  } else if (spec.headwear === 'finnish-tophat') {
    const whiteCol = new THREE.Color('#f4f7fc');
    const blueCol = new THREE.Color('#0c47ad');
    const yBrim = headPos.y + 0.152 * hs;

    mb.addLoft(
      [
        makeYRing(0, yBrim, -0.005 * hs, 0.142 * hs, 0.154 * hs, 12, wHead, whiteCol),
        makeYRing(0, yBrim + 0.018 * hs, -0.005 * hs, 0.139 * hs, 0.151 * hs, 12, wHead, whiteCol),
      ],
      true,
      true,
      0.018
    );

    const cylSegs = 12;
    const verticalStripeColor = (i: number) =>
      i === 0 || i === 11 || i === 5 || i === 6 ? blueCol : whiteCol;

    const yH0 = yBrim + 0.016 * hs;
    const yH1 = yBrim + 0.095 * hs;
    const yH2 = yBrim + 0.155 * hs;
    const yH3 = yBrim + 0.246 * hs;

    mb.addLoft(
      [
        makeYRing(0, yH0, -0.006 * hs, 0.09 * hs, 0.1 * hs, cylSegs, wHead, verticalStripeColor),
        makeYRing(0, yH1, -0.01 * hs, 0.096 * hs, 0.106 * hs, cylSegs, wHead, verticalStripeColor),
      ],
      false,
      false,
      0.02
    );
    mb.addLoft(
      [
        makeYRing(0, yH1, -0.01 * hs, 0.097 * hs, 0.107 * hs, cylSegs, wHead, blueCol),
        makeYRing(0, yH2, -0.013 * hs, 0.102 * hs, 0.112 * hs, cylSegs, wHead, blueCol),
      ],
      false,
      false,
      0.02
    );
    mb.addLoft(
      [
        makeYRing(0, yH2, -0.013 * hs, 0.102 * hs, 0.112 * hs, cylSegs, wHead, verticalStripeColor),
        makeYRing(0, yH3, -0.018 * hs, 0.11 * hs, 0.12 * hs, cylSegs, wHead, verticalStripeColor),
      ],
      false,
      true,
      0.025
    );
  }

  if (spec.hasHeadlamp) {
    buildMechanicHeadlamp(mb, headPos, hs);
  }
}

function buildFoldingChairGroup(scale = 1.0): THREE.Group {
  const chair = new THREE.Group();
  chair.name = 'FoldingCampChair';

  const makePart = (geo: THREE.BufferGeometry, hex: string) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    const m = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({
        color: hex,
        flatShading: true,
        roughness: 0.85,
      })
    );
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // Recessed canvas height & compact depth so seated thighs & calves have 100% clearance!
  const seatY = 0.39 * scale;
  const seatW = 0.50 * scale;
  const seatD = 0.36 * scale;
  const zCenter = -0.07 * scale;

  for (const s of [-1, 1]) {
    const x = s * (seatW * 0.46);
    const legA = makePart(
      new THREE.CylinderGeometry(0.014 * scale, 0.014 * scale, 0.62 * scale, 6),
      '#b8c0cc'
    );
    legA.position.set(x, seatY * 0.5, zCenter);
    legA.rotation.x = 0.68;
    chair.add(legA);

    const legB = makePart(
      new THREE.CylinderGeometry(0.014 * scale, 0.014 * scale, 0.62 * scale, 6),
      '#b8c0cc'
    );
    legB.position.set(x, seatY * 0.5, zCenter);
    legB.rotation.x = -0.68;
    chair.add(legB);

    const backPole = makePart(
      new THREE.CylinderGeometry(0.015 * scale, 0.015 * scale, 0.52 * scale, 6),
      '#9da6b4'
    );
    backPole.position.set(x, seatY + 0.24 * scale, zCenter - seatD * 0.48);
    backPole.rotation.x = -0.14;
    chair.add(backPole);

    const arm = makePart(
      new THREE.BoxGeometry(0.055 * scale, 0.022 * scale, 0.42 * scale),
      '#284b3e'
    );
    arm.position.set(x, seatY + 0.19 * scale, zCenter + 0.02 * scale);
    chair.add(arm);
  }

  const seatCanvas = makePart(
    new THREE.BoxGeometry(seatW, 0.028 * scale, seatD),
    '#234538'
  );
  seatCanvas.position.set(0, seatY, zCenter);
  chair.add(seatCanvas);

  const backCanvas = makePart(
    new THREE.BoxGeometry(seatW, 0.34 * scale, 0.028 * scale),
    '#234538'
  );
  backCanvas.position.set(0, seatY + 0.26 * scale, zCenter - seatD * 0.51);
  backCanvas.rotation.x = -0.14;
  chair.add(backCanvas);

  const backStripe = makePart(
    new THREE.BoxGeometry(seatW * 0.96, 0.065 * scale, 0.032 * scale),
    '#e09f3e'
  );
  backStripe.position.set(0, seatY + 0.28 * scale, zCenter - seatD * 0.51);
  backStripe.rotation.x = -0.14;
  chair.add(backStripe);

  return chair;
}

/**
 * Builds a True Continuous Parametric Sculpted **OMP WRC-R** Monocoque Bucket Seat!
 * Zero stacked boxes — uses Catmull-Rom Spine Lofting, sweeping S-curve shoulder wings,
 * real see-through twin harness pass-through holes with rounded 3D silver grommet tubes,
 * continuous 3D white side piping tubes, and contoured textured OMP / WRC-R / GR cushions!
 */
export interface BuildRiggedSpectatorOptions {
  omitGloves?: boolean;
  omitHead?: boolean;
  onlyHead?: boolean;
  omitSeatControls?: boolean;
  omitContactShadow?: boolean;
  compactSeatBracket?: boolean;
}

export function buildRallyBucketSeatAndControls(
  spec: SpectatorSpec,
  options?: BuildRiggedSpectatorOptions
): {
  seatGroup: THREE.Group;
  steeringWheelPivot?: THREE.Group;
  handbrakePivot?: THREE.Group;
  shifterPivot?: THREE.Group;
} {
  const scale = spec.heightScale;
  const seatGroup = new THREE.Group();
  seatGroup.name = `OMP_WRCR_MonocoqueSeat_${spec.code}`;

  const makeSmoothMesh = (
    geo: THREE.BufferGeometry,
    matOpts: THREE.MeshStandardMaterialParameters
  ) => {
    geo.computeVertexNormals();
    const m = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        roughness: 0.88,
        metalness: 0.04,
        ...matOpts,
      })
    );
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  const makePart = (
    geo: THREE.BufferGeometry,
    hex: string,
    rough = 0.72,
    flat = false
  ) => {
    const g = flat && geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    const m = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({
        color: hex,
        flatShading: flat,
        roughness: rough,
      })
    );
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  const harnessHex = spec.harnessColor ?? '#ef3818';
  const suedeBlack = '#16181e';
  const shellBackHex = '#101217';
  const pipingWhite = '#f1f5f9';
  const bezelSilver = '#a4aebc';

  const seatY = (spec.crewRole === 'codriver' ? 0.285 : 0.305) * scale;
  const zSeat = -0.05 * scale;

  // ===========================================================================
  // 1. CONTINUOUS CATMULL-ROM SPINE & S-CURVE WIDTH/BOLSTER PROFILE
  // ===========================================================================
  const spineCtrl = [
    new THREE.Vector3(0, seatY + 0.022 * scale, zSeat + 0.232 * scale), // 0: Front thigh roll
    new THREE.Vector3(0, seatY + 0.012 * scale, zSeat + 0.155 * scale), // 1: Mid-front thigh
    new THREE.Vector3(0, seatY + 0.002 * scale, zSeat + 0.050 * scale), // 2: Rear thigh
    new THREE.Vector3(0, seatY + 0.008 * scale, zSeat - 0.068 * scale), // 3: Deep hip pocket
    new THREE.Vector3(0, seatY + 0.105 * scale, zSeat - 0.148 * scale), // 4: Curved lumbar
    new THREE.Vector3(0, seatY + 0.250 * scale, zSeat - 0.186 * scale), // 5: Narrowed waist S-curve
    new THREE.Vector3(0, seatY + 0.388 * scale, zSeat - 0.215 * scale), // 6: Lower shoulder flare
    new THREE.Vector3(0, seatY + 0.502 * scale, zSeat - 0.240 * scale), // 7: OMP Wide Shoulder Wing Peak!
    new THREE.Vector3(0, seatY + 0.625 * scale, zSeat - 0.266 * scale), // 8: Harness Slot Neck-In
    new THREE.Vector3(0, seatY + 0.748 * scale, zSeat - 0.290 * scale), // 9: Lower teardrop headrest
    new THREE.Vector3(0, seatY + 0.855 * scale, zSeat - 0.310 * scale), // 10: Upper headrest arch
    new THREE.Vector3(0, seatY + 0.918 * scale, zSeat - 0.318 * scale), // 11: Smooth rounded top apex
  ];

  // x = halfWidth, y = forward/upward bolster wrap depth
  const profileCtrl = [
    new THREE.Vector3(0.212 * scale, 0.018 * scale, 0), // 0: Front lip
    new THREE.Vector3(0.236 * scale, 0.112 * scale, 0), // 1: High curved thigh bolster
    new THREE.Vector3(0.240 * scale, 0.142 * scale, 0), // 2: Deep thigh wall
    new THREE.Vector3(0.232 * scale, 0.148 * scale, 0), // 3: Hip cradle
    new THREE.Vector3(0.214 * scale, 0.118 * scale, 0), // 4: Lumbar transition
    new THREE.Vector3(0.204 * scale, 0.100 * scale, 0), // 5: Tapered waist
    new THREE.Vector3(0.258 * scale, 0.136 * scale, 0), // 6: Shoulder wing sweep
    new THREE.Vector3(0.298 * scale, 0.168 * scale, 0), // 7: OMP Flared Shoulder Wing!
    new THREE.Vector3(0.212 * scale, 0.068 * scale, 0), // 8: Neck-in above shoulders
    new THREE.Vector3(0.165 * scale, 0.042 * scale, 0), // 9: Lower headrest
    new THREE.Vector3(0.118 * scale, 0.024 * scale, 0), // 10: Upper headrest
    new THREE.Vector3(0.036 * scale, 0.006 * scale, 0), // 11: Parabolic rounded crown tip
  ];

  const spineCurve = new THREE.CatmullRomCurve3(spineCtrl, false, 'centripetal');
  const profileCurve = new THREE.CatmullRomCurve3(profileCtrl, false, 'centripetal');

  const N_S = 36;
  const U_COLS = [
    -1.0, -0.92, -0.80, -0.66, -0.52, -0.43, -0.28, -0.13, 0.0,
    0.13, 0.28, 0.43, 0.52, 0.66, 0.80, 0.92, 1.0,
  ];
  const N_U = U_COLS.length; // 17

  const innerGrid: THREE.Vector3[][] = [];
  const outerGrid: THREE.Vector3[][] = [];
  const stationNormals: THREE.Vector3[] = [];
  const stationTangents: THREE.Vector3[] = [];

  for (let i = 0; i <= N_S; i++) {
    const t = i / N_S;
    const pCenter = spineCurve.getPoint(t);
    const tang = spineCurve.getTangent(t).normalize();
    const norm = new THREE.Vector3(0, -tang.z, tang.y).normalize();
    const prof = profileCurve.getPoint(t);
    const halfW = prof.x;
    const bolsterD = prof.y;

    stationNormals.push(norm);
    stationTangents.push(tang);

    const rowIn: THREE.Vector3[] = [];
    const rowOut: THREE.Vector3[] = [];

    for (let k = 0; k < N_U; k++) {
      const u = U_COLS[k];
      const absU = Math.abs(u);
      const sgn = Math.sign(u);

      let xIn = 0;
      let nIn = 0;
      if (absU <= 0.52) {
        xIn = u * halfW * 0.98;
        nIn = bolsterD * 0.04 * Math.pow(absU / 0.52, 2);
      } else {
        const w = (absU - 0.52) / 0.48;
        xIn = sgn * halfW * (0.5096 + 0.4904 * Math.sin(w * Math.PI * 0.5));
        nIn = bolsterD * (0.04 + 0.96 * Math.sin(w * Math.PI * 0.64));
      }

      const ptIn = pCenter
        .clone()
        .add(new THREE.Vector3(xIn, 0, 0))
        .addScaledVector(norm, nIn);
      rowIn.push(ptIn);

      const rimBlend = Math.pow(absU, 4);
      const shellThick = THREE.MathUtils.lerp(0.030 * scale, 0.011 * scale, rimBlend);
      const xOut = xIn + sgn * 0.006 * scale * rimBlend;
      const nOut = THREE.MathUtils.lerp(nIn * 0.68 - shellThick, nIn - shellThick, rimBlend);

      const ptOut = pCenter
        .clone()
        .add(new THREE.Vector3(xOut, 0, 0))
        .addScaledVector(norm, nOut);
      rowOut.push(ptOut);
    }

    innerGrid.push(rowIn);
    outerGrid.push(rowOut);
  }

  // ===========================================================================
  // 2. BUILD MONOCOQUE SHELL BUFFERGEOMETRY WITH REAL TWIN HARNESS CUTOUT HOLES!
  // ===========================================================================
  const SLOT_I0 = 25;
  const SLOT_I1 = 29;
  const isHarnessHoleQuad = (i: number, k: number) =>
    i >= SLOT_I0 && i < SLOT_I1 && ((k >= 5 && k < 7) || (k >= 9 && k < 11));

  const shellPositions: number[] = [];
  const shellColors: number[] = [];
  const colSuede = new THREE.Color(suedeBlack);
  const colBack = new THREE.Color(shellBackHex);
  const tmpAB = new THREE.Vector3();
  const tmpAC = new THREE.Vector3();
  const tmpCross = new THREE.Vector3();

  const pushTri = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    outHint: THREE.Vector3,
    col: THREE.Color
  ) => {
    tmpAB.subVectors(b, a);
    tmpAC.subVectors(c, a);
    tmpCross.crossVectors(tmpAB, tmpAC);
    if (tmpCross.lengthSq() < 1e-12) return;
    const flip = tmpCross.dot(outHint) < 0;
    const p2 = flip ? c : b;
    const p3 = flip ? b : c;
    shellPositions.push(a.x, a.y, a.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
    shellColors.push(col.r, col.g, col.b, col.r, col.g, col.b, col.r, col.g, col.b);
  };

  const pushQuad = (
    a: THREE.Vector3,
    b: THREE.Vector3,
    c: THREE.Vector3,
    d: THREE.Vector3,
    outHint: THREE.Vector3,
    col: THREE.Color
  ) => {
    pushTri(a, b, c, outHint, col);
    pushTri(a, c, d, outHint, col);
  };

  for (let i = 0; i < N_S; i++) {
    const nMid = stationNormals[i].clone().add(stationNormals[i + 1]).normalize();
    const backHint = nMid.clone().negate();

    for (let k = 0; k < N_U - 1; k++) {
      if (isHarnessHoleQuad(i, k)) continue;

      const uMid = 0.5 * (U_COLS[k] + U_COLS[k + 1]);
      const inHint = nMid
        .clone()
        .add(new THREE.Vector3(-uMid * 0.45, 0, 0))
        .normalize();
      const outHint = backHint
        .clone()
        .add(new THREE.Vector3(uMid * 0.55, 0, 0))
        .normalize();

      // Plush suede inner bucket surface
      pushQuad(
        innerGrid[i][k],
        innerGrid[i][k + 1],
        innerGrid[i + 1][k + 1],
        innerGrid[i + 1][k],
        inHint,
        colSuede
      );

      // Molded carbon/fiberglass outer shell surface
      pushQuad(
        outerGrid[i][k + 1],
        outerGrid[i][k],
        outerGrid[i + 1][k],
        outerGrid[i + 1][k + 1],
        outHint,
        colBack
      );
    }

    // Seal Left Outer Rolled Rim (`k = 0`) & Right Outer Rolled Rim (`k = N_U - 1`)
    pushQuad(
      outerGrid[i][0],
      innerGrid[i][0],
      innerGrid[i + 1][0],
      outerGrid[i + 1][0],
      new THREE.Vector3(-1, 0.2, 0.2),
      colSuede
    );
    const last = N_U - 1;
    pushQuad(
      innerGrid[i][last],
      outerGrid[i][last],
      outerGrid[i + 1][last],
      innerGrid[i + 1][last],
      new THREE.Vector3(1, 0.2, 0.2),
      colSuede
    );
  }

  // Seal Front Lip (`i = 0`) & Top Rounded Dome Cap (`i = N_S`)
  for (let k = 0; k < N_U - 1; k++) {
    pushQuad(
      innerGrid[0][k + 1],
      innerGrid[0][k],
      outerGrid[0][k],
      outerGrid[0][k + 1],
      stationTangents[0].clone().negate(),
      colSuede
    );
    pushQuad(
      innerGrid[N_S][k],
      innerGrid[N_S][k + 1],
      outerGrid[N_S][k + 1],
      outerGrid[N_S][k],
      stationTangents[N_S],
      colSuede
    );
  }

  // Seal Inner Tunnel Walls of Both See-Through Harness Holes + Build Rounded 3D Silver Grommet Bezels!
  for (const [k0, k1] of [
    [5, 7],
    [9, 11],
  ] as const) {
    // Bottom & Top tunnel walls
    for (let k = k0; k < k1; k++) {
      pushQuad(
        innerGrid[SLOT_I0][k],
        innerGrid[SLOT_I0][k + 1],
        outerGrid[SLOT_I0][k + 1],
        outerGrid[SLOT_I0][k],
        stationTangents[SLOT_I0],
        colBack
      );
      pushQuad(
        innerGrid[SLOT_I1][k + 1],
        innerGrid[SLOT_I1][k],
        outerGrid[SLOT_I1][k],
        outerGrid[SLOT_I1][k + 1],
        stationTangents[SLOT_I1].clone().negate(),
        colBack
      );
    }
    // Left & Right tunnel walls
    for (let i = SLOT_I0; i < SLOT_I1; i++) {
      pushQuad(
        innerGrid[i + 1][k0],
        innerGrid[i][k0],
        outerGrid[i][k0],
        outerGrid[i + 1][k0],
        new THREE.Vector3(1, 0, 0),
        colBack
      );
      pushQuad(
        innerGrid[i][k1],
        innerGrid[i + 1][k1],
        outerGrid[i + 1][k1],
        outerGrid[i][k1],
        new THREE.Vector3(-1, 0, 0),
        colBack
      );
    }

    // Smooth Rounded Stadium 3D Silver-Grey Bezel Ring hugging the real hole!
    const nSlot = stationNormals[SLOT_I0 + 2];
    const inset = 0.12;
    const cornerBL = innerGrid[SLOT_I0][k0].clone();
    const cornerBR = innerGrid[SLOT_I0][k1].clone();
    const cornerTR = innerGrid[SLOT_I1][k1].clone();
    const cornerTL = innerGrid[SLOT_I1][k0].clone();
    const slotCenter = cornerBL
      .clone()
      .add(cornerBR)
      .add(cornerTR)
      .add(cornerTL)
      .multiplyScalar(0.25);

    const pullIn = (p: THREE.Vector3) =>
      p.clone().lerp(slotCenter, inset).addScaledVector(nSlot, 0.003 * scale);

    const loopPts = [
      pullIn(cornerBL).lerp(pullIn(cornerBR), 0.5),
      pullIn(cornerBR).lerp(pullIn(cornerBL), 0.16),
      pullIn(cornerBR).lerp(pullIn(cornerTR), 0.22),
      pullIn(cornerBR).lerp(pullIn(cornerTR), 0.78),
      pullIn(cornerTR).lerp(pullIn(cornerTL), 0.16),
      pullIn(cornerTR).lerp(pullIn(cornerTL), 0.5),
      pullIn(cornerTL).lerp(pullIn(cornerTR), 0.16),
      pullIn(cornerTL).lerp(pullIn(cornerBL), 0.22),
      pullIn(cornerTL).lerp(pullIn(cornerBL), 0.78),
      pullIn(cornerBL).lerp(pullIn(cornerBR), 0.16),
    ];
    const bezelCurve = new THREE.CatmullRomCurve3(loopPts, true, 'centripetal');
    const bezelGeo = new THREE.TubeGeometry(
      bezelCurve,
      28,
      0.0105 * scale,
      8,
      true
    );
    const bezelMesh = makeSmoothMesh(bezelGeo, {
      color: bezelSilver,
      roughness: 0.36,
      metalness: 0.32,
    });
    seatGroup.add(bezelMesh);

    // Red/Orange Harness Webbing Strap passing THROUGH the real hole back toward roll-cage!
    const rearStrap = makePart(
      new THREE.BoxGeometry(0.044 * scale, 0.010 * scale, 0.20 * scale),
      harnessHex,
      0.7,
      true
    );
    rearStrap.position
      .copy(slotCenter)
      .add(new THREE.Vector3(0, -0.015 * scale, -0.09 * scale));
    rearStrap.rotation.x = 0.08;
    seatGroup.add(rearStrap);
  }

  const shellGeo = new THREE.BufferGeometry();
  shellGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(shellPositions, 3)
  );
  shellGeo.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(shellColors, 3)
  );
  const shellMesh = makeSmoothMesh(shellGeo, {
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });
  seatGroup.add(shellMesh);

  // ===========================================================================
  // 3. CONTINUOUS 3D WHITE SIDE PIPING SEAMS (`THREE.TubeGeometry`)
  // ===========================================================================
  for (const rimColIdx of [0, N_U - 1]) {
    const sgn = rimColIdx === 0 ? -1 : 1;
    const pipingPts: THREE.Vector3[] = [];
    for (let i = 2; i <= 30; i++) {
      pipingPts.push(
        innerGrid[i][rimColIdx]
          .clone()
          .add(new THREE.Vector3(sgn * 0.002 * scale, 0.002 * scale, 0.002 * scale))
      );
    }
    const pipeCurve = new THREE.CatmullRomCurve3(pipingPts, false, 'centripetal');
    const pipeMesh = makeSmoothMesh(
      new THREE.TubeGeometry(pipeCurve, 34, 0.0042 * scale, 6, false),
      { color: pipingWhite, roughness: 0.45 }
    );
    seatGroup.add(pipeMesh);
  }

  // ===========================================================================
  // 4. CONTOURED TEXTURED DECAL PATCHES & PLUSH SPLIT THIGH PILLOWS
  // ===========================================================================
  const buildCurvedSurfacePatch = (
    iStart: number,
    iEnd: number,
    kStart: number,
    kEnd: number,
    normalLiftFn: (u01: number, v01: number) => number,
    tex: THREE.CanvasTexture
  ) => {
    const pos: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rows = iEnd - iStart + 1;
    const cols = kEnd - kStart + 1;

    for (let r = 0; r < rows; r++) {
      const i = iStart + r;
      const v01 = r / (rows - 1);
      const nVec = stationNormals[i];
      for (let c = 0; c < cols; c++) {
        const k = kStart + c;
        const u01 = c / (cols - 1);
        const lift = normalLiftFn(u01, v01);
        const p = innerGrid[i][k].clone().addScaledVector(nVec, lift);
        pos.push(p.x, p.y, p.z);
        uvs.push(u01, v01);
      }
    }

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        indices.push(a, b, e, a, e, d);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.88,
        metalness: 0.02,
        side: THREE.DoubleSide,
      })
    );
    mesh.receiveShadow = true;
    seatGroup.add(mesh);
  };

  // 4A. Top Headrest Flush Suede Patch with Curved White U-Piping & Bold "OMP" Logo!
  buildCurvedSurfacePatch(
    30,
    35,
    5,
    11,
    () => 0.0028 * scale,
    getOMPHeadrestTexture()
  );

  // 4B. Contoured Quilted Ribbed Backrest Cushion ("WRC-R" + "GR" Gazoo Racing Badge!)
  buildCurvedSurfacePatch(
    13,
    24,
    4,
    12,
    (u01, v01) => {
      const edgeFade = Math.sin(u01 * Math.PI) * Math.sin(v01 * Math.PI);
      const quiltPuff = 0.008 * scale * Math.abs(Math.sin(v01 * Math.PI * 5));
      return (0.003 * scale + quiltPuff) * (0.25 + 0.75 * edgeFade);
    },
    getOMPBackrestInsertTexture()
  );

  // 4C. Plush Split Dual Rounded Front Thigh Cushions + White "OMP" Front Embroidery!
  // Right Cushion (`k = 4..8`) carries the crisp OMP logo decal just like the reference photo!
  buildCurvedSurfacePatch(
    0,
    9,
    4,
    8,
    (u01, v01) => {
      const dome = Math.sin(u01 * Math.PI) * Math.sin(v01 * Math.PI);
      return 0.002 * scale + 0.022 * scale * Math.pow(dome, 0.65);
    },
    getOMPThighLogoTexture()
  );

  // Left Split Cushion (`k = 8..12`) in matching plush alcantara!
  const leftPillowPos: number[] = [];
  const leftPillowIdx: number[] = [];
  const pRows = 10;
  const pCols = 5;
  for (let r = 0; r < pRows; r++) {
    const v01 = r / (pRows - 1);
    const nVec = stationNormals[r];
    for (let c = 0; c < pCols; c++) {
      const k = 8 + c;
      const u01 = c / (pCols - 1);
      const dome = Math.sin(u01 * Math.PI) * Math.sin(v01 * Math.PI);
      const lift = 0.002 * scale + 0.022 * scale * Math.pow(dome, 0.65);
      const p = innerGrid[r][k].clone().addScaledVector(nVec, lift);
      leftPillowPos.push(p.x, p.y, p.z);
    }
  }
  for (let r = 0; r < pRows - 1; r++) {
    for (let c = 0; c < pCols - 1; c++) {
      const a = r * pCols + c;
      const b = a + 1;
      const d = (r + 1) * pCols + c;
      const e = d + 1;
      leftPillowIdx.push(a, b, e, a, e, d);
    }
  }
  const leftPillowGeo = new THREE.BufferGeometry();
  leftPillowGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(leftPillowPos, 3)
  );
  leftPillowGeo.setIndex(leftPillowIdx);
  seatGroup.add(
    makeSmoothMesh(leftPillowGeo, {
      color: '#191c23',
      roughness: 0.9,
      side: THREE.DoubleSide,
    })
  );

  // 4C-bis. Draped OMP 6-Point Red Harness on Seat (visible when inspecting bare OMP WRC-R seat!)
  const emptySeatHarness = new THREE.Group();
  emptySeatHarness.name = 'EmptySeatDrapedHarness';
  emptySeatHarness.visible = false;
  seatGroup.userData.emptySeatHarness = emptySeatHarness;
  seatGroup.add(emptySeatHarness);

  for (const [kA, kB] of [
    [5, 6],
    [10, 11],
  ] as const) {
    const strapPts: THREE.Vector3[] = [];
    for (let i = 7; i <= 26; i++) {
      const midP = innerGrid[i][kA]
        .clone()
        .lerp(innerGrid[i][kB], 0.5)
        .addScaledVector(stationNormals[i], 0.015 * scale);
      strapPts.push(midP);
    }
    const sCurve = new THREE.CatmullRomCurve3(strapPts, false, 'centripetal');
    const strapTube = makeSmoothMesh(
      new THREE.TubeGeometry(sCurve, 24, 0.019 * scale, 6, false),
      { color: harnessHex, roughness: 0.65 }
    );
    strapTube.scale.set(1.15, 1.0, 1.0);
    emptySeatHarness.add(strapTube);

    // Yellow "OMP" patch + Black/Silver adjuster buckle along draped strap
    const patchPos = sCurve.getPoint(0.45);
    const patchMesh = makePart(
      new THREE.BoxGeometry(0.036 * scale, 0.058 * scale, 0.014 * scale),
      '#facc15',
      0.5,
      true
    );
    patchMesh.position.copy(patchPos);
    patchMesh.rotation.x = -0.22;
    emptySeatHarness.add(patchMesh);

    const bucklePos = sCurve.getPoint(0.28);
    const buckleMesh = makePart(
      new THREE.BoxGeometry(0.048 * scale, 0.024 * scale, 0.018 * scale),
      '#1e222a',
      0.35,
      true
    );
    buckleMesh.position.copy(bucklePos);
    buckleMesh.rotation.x = -0.25;
    emptySeatHarness.add(buckleMesh);
  }

  // Central Rotary Quick-Release Cam-Lock Buckle with Yellow Release Button on seat cushion!
  const camLockPos = innerGrid[7][8]
    .clone()
    .addScaledVector(stationNormals[7], 0.022 * scale);
  const camLock = makePart(
    new THREE.CylinderGeometry(0.032 * scale, 0.032 * scale, 0.018 * scale, 10),
    '#14171d',
    0.4
  );
  camLock.position.copy(camLockPos);
  emptySeatHarness.add(camLock);

  const camYellowDot = makePart(
    new THREE.CylinderGeometry(0.010 * scale, 0.010 * scale, 0.022 * scale, 8),
    '#facc15',
    0.4
  );
  camYellowDot.position.copy(camLockPos);
  emptySeatHarness.add(camYellowDot);

  // 4D. Sleek Contoured Side-Mount FIA Seat Brackets + Lap Harness Anchors
  const bracketBotY = options?.compactSeatBracket ? 0.14 * scale : 0;
  for (const s of [-1, 1]) {
    const bracketShape = new THREE.Shape();
    bracketShape.moveTo(-0.18 * scale, bracketBotY);
    bracketShape.lineTo(0.16 * scale, bracketBotY);
    bracketShape.lineTo(0.13 * scale, seatY + 0.035 * scale);
    bracketShape.quadraticCurveTo(
      0,
      seatY + 0.015 * scale,
      -0.15 * scale,
      seatY + 0.055 * scale
    );
    bracketShape.closePath();

    const bracketGeo = new THREE.ExtrudeGeometry(bracketShape, {
      depth: 0.012 * scale,
      bevelEnabled: false,
    });
    bracketGeo.rotateY(Math.PI * 0.5);
    const bracketMesh = makePart(bracketGeo, '#111318', 0.45, true);
    bracketMesh.position.set(
      (s * 0.222 - 0.006) * scale,
      0,
      zSeat - 0.01 * scale
    );
    seatGroup.add(bracketMesh);

    const lapStrap = makePart(
      new THREE.BoxGeometry(0.042 * scale, 0.10 * scale, 0.012 * scale),
      harnessHex,
      0.7,
      true
    );
    lapStrap.position.set(
      s * 0.168 * scale,
      seatY + 0.068 * scale,
      zSeat + 0.02 * scale
    );
    lapStrap.rotation.z = s * 0.45;
    seatGroup.add(lapStrap);
  }

  // ===========================================================================
  // 5. STEERING WHEEL, RED-STITCHED CENTER ARMREST, SHIFTER & DRILLED HANDBRAKE
  // ===========================================================================
  let steeringWheelPivot: THREE.Group | undefined;
  let handbrakePivot: THREE.Group | undefined;
  let shifterPivot: THREE.Group | undefined;

  if (!options?.omitSeatControls && spec.props.includes('steering-wheel-column')) {
    const colSupport = makePart(
      new THREE.CylinderGeometry(0.036 * scale, 0.045 * scale, 0.42 * scale, 8),
      '#222730',
      0.5,
      true
    );
    colSupport.rotation.x = Math.PI * 0.4;
    colSupport.position.set(0, seatY + 0.51 * scale, zSeat + 0.56 * scale);
    seatGroup.add(colSupport);

    steeringWheelPivot = new THREE.Group();
    steeringWheelPivot.name = 'SteeringWheelPivot';
    steeringWheelPivot.position.set(0, seatY + 0.555 * scale, zSeat + 0.41 * scale);
    steeringWheelPivot.rotation.x = -0.34;
    seatGroup.add(steeringWheelPivot);

    const wheelRadius = 0.165 * scale;
    const rimSegs = 12;
    for (let i = 0; i < rimSegs; i++) {
      const a0 = (i / rimSegs) * Math.PI * 2;
      const a1 = ((i + 1) / rimSegs) * Math.PI * 2;
      const midA = (a0 + a1) * 0.5;
      const segLen = 2 * wheelRadius * Math.sin(Math.PI / rimSegs) * 1.08;
      const isTopStripe = i === 2 || i === 3;
      const rimPiece = makePart(
        new THREE.BoxGeometry(segLen, 0.032 * scale, 0.032 * scale),
        isTopStripe ? '#facc15' : '#1b1e24',
        0.92,
        true
      );
      rimPiece.position.set(
        Math.cos(midA) * wheelRadius,
        Math.sin(midA) * wheelRadius,
        0
      );
      rimPiece.rotation.z = midA + Math.PI * 0.5;
      steeringWheelPivot.add(rimPiece);
    }

    const hub = makePart(
      new THREE.CylinderGeometry(0.044 * scale, 0.048 * scale, 0.045 * scale, 8).rotateX(
        Math.PI * 0.5
      ),
      '#b4bcc8',
      0.45,
      true
    );
    hub.position.z = 0.02 * scale;
    steeringWheelPivot.add(hub);

    for (const spokeAng of [0, Math.PI, -Math.PI * 0.5]) {
      const spoke = makePart(
        new THREE.BoxGeometry(wheelRadius * 0.92, 0.024 * scale, 0.014 * scale),
        '#2b303a',
        0.5,
        true
      );
      spoke.position.set(
        Math.cos(spokeAng) * wheelRadius * 0.46,
        Math.sin(spokeAng) * wheelRadius * 0.46,
        0.01 * scale
      );
      spoke.rotation.z = spokeAng;
      steeringWheelPivot.add(spoke);
    }

    // Center Console + Curved Red-Stitched Leather Armrest!
    const consoleBase = makePart(
      new THREE.BoxGeometry(0.14 * scale, 0.22 * scale, 0.52 * scale),
      '#15181f',
      0.55,
      true
    );
    consoleBase.position.set(-0.32 * scale, 0.11 * scale, zSeat + 0.22 * scale);
    seatGroup.add(consoleBase);

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.008 * scale, -0.115 * scale),
      new THREE.Vector3(0, 0.008 * scale, 0),
      new THREE.Vector3(0, -0.010 * scale, 0.115 * scale),
    ]);
    const armrestPad = makeSmoothMesh(
      new THREE.TubeGeometry(armCurve, 14, 0.058 * scale, 10, false),
      { color: '#22262f', roughness: 0.78 }
    );
    armrestPad.scale.set(1.08, 0.50, 1.0);
    armrestPad.position.set(-0.32 * scale, 0.248 * scale, zSeat + 0.055 * scale);
    seatGroup.add(armrestPad);

    for (const s of [-1, 1]) {
      const stitchCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3((-0.32 + s * 0.050) * scale, 0.270 * scale, zSeat - 0.055 * scale),
        new THREE.Vector3((-0.32 + s * 0.050) * scale, 0.279 * scale, zSeat + 0.055 * scale),
        new THREE.Vector3((-0.32 + s * 0.050) * scale, 0.267 * scale, zSeat + 0.165 * scale),
      ]);
      const stitchTube = makeSmoothMesh(
        new THREE.TubeGeometry(stitchCurve, 12, 0.0028 * scale, 6, false),
        { color: '#ef3218', roughness: 0.5 }
      );
      seatGroup.add(stitchTube);
    }

    // Leather-Booted Shifter + Smooth Spherical Black GR Shift Knob!
    const shiftBoot = makePart(
      new THREE.ConeGeometry(0.05 * scale, 0.088 * scale, 8),
      '#1c2028',
      0.85
    );
    shiftBoot.position.set(-0.28 * scale, 0.26 * scale, zSeat + 0.39 * scale);
    seatGroup.add(shiftBoot);

    shifterPivot = new THREE.Group();
    shifterPivot.position.set(-0.28 * scale, 0.24 * scale, zSeat + 0.39 * scale);
    const seqStick = makePart(
      new THREE.CylinderGeometry(0.010 * scale, 0.012 * scale, 0.20 * scale, 8),
      '#1e222a',
      0.45
    );
    seqStick.position.y = 0.10 * scale;
    shifterPivot.add(seqStick);

    const roundKnob = makePart(
      new THREE.SphereGeometry(0.028 * scale, 12, 10),
      '#14171d',
      0.32
    );
    roundKnob.position.y = 0.215 * scale;
    shifterPivot.add(roundKnob);
    seatGroup.add(shifterPivot);

    // Black Drilled Billet Hydraulic Rally Handbrake Lever (with 5 machined speed-holes!)
    handbrakePivot = new THREE.Group();
    handbrakePivot.position.set(-0.34 * scale, 0.22 * scale, zSeat + 0.27 * scale);
    handbrakePivot.rotation.x = 0.22;

    const billetBlade = makePart(
      new THREE.BoxGeometry(0.016 * scale, 0.34 * scale, 0.034 * scale),
      '#14171d',
      0.38,
      true
    );
    billetBlade.position.y = 0.17 * scale;
    handbrakePivot.add(billetBlade);

    for (let hIdx = 0; hIdx < 5; hIdx++) {
      const holeRing = makePart(
        new THREE.CylinderGeometry(0.009 * scale, 0.009 * scale, 0.020 * scale, 10).rotateZ(
          Math.PI * 0.5
        ),
        '#64748b',
        0.35
      );
      holeRing.position.set(0, (0.09 + hIdx * 0.048) * scale, 0);
      handbrakePivot.add(holeRing);
    }

    const hbTopCap = makePart(
      new THREE.CylinderGeometry(0.018 * scale, 0.018 * scale, 0.065 * scale, 10),
      '#0f1115',
      0.45
    );
    hbTopCap.position.y = 0.35 * scale;
    handbrakePivot.add(hbTopCap);
    seatGroup.add(handbrakePivot);
  }

  return { seatGroup, steeringWheelPivot, handbrakePivot, shifterPivot };
}

function buildPropsAndAccessories(
  mb: SkinnedMeshBuilder,
  ponchoBuilder: SkinnedMeshBuilder | null,
  spec: SpectatorSpec,
  bindPos: Record<BoneName, THREE.Vector3>
) {
  const h = spec.heightScale;
  const sw = spec.shoulderScale * h;

  // ===========================================================================
  // PHYSICALLY-CONNECTED 6-POINT FIA RACING HARNESS + SNUG CARBON HANS DEVICE!
  // Zero floating blocks — continuous lofted 3D webbing ribbons hug the torso
  // from rear seat slots -> over HANS collar -> through buckles -> into waist cam-lock!
  // ===========================================================================
  if (spec.jacketStyle === 'rally-suit' && !spec.isPodiumSuit) {
    const hipsY = bindPos.Hips.y;
    const spineY = bindPos.Spine.y;
    const chestY = bindPos.Chest.y;
    const neckY = bindPos.Neck.y;
    const hw = spec.hipScale * h;

    const wChest: SkinWeights = [[bIdx('Chest'), 1.0]];
    const wRibs: SkinWeights = [
      [bIdx('Chest'), 0.65],
      [bIdx('Spine'), 0.35],
    ];
    const wWaist: SkinWeights = [
      [bIdx('Spine'), 0.72],
      [bIdx('Hips'), 0.28],
    ];
    const wHips: SkinWeights = [[bIdx('Hips'), 1.0]];

    const strapCol = new THREE.Color(spec.harnessColor ?? '#ef3818');
    const padBlack = new THREE.Color('#1a1d24');
    const silverCol = new THREE.Color('#d4dce8');
    const hansCol = new THREE.Color('#12151b');
    const hansPadBlue = new THREE.Color('#0284c7');
    const yellowPull = new THREE.Color('#facc15');

    // Helper to build a watertight, unbroken 3D webbing ribbon along surface stations
    const addContinuousStrapRibbon = (
      stations: Array<{
        pos: THREE.Vector3;
        normal: THREE.Vector3;
        sideAxis: THREE.Vector3;
        halfW: number;
        thick: number;
        w: SkinWeights;
        col: THREE.Color;
      }>
    ) => {
      const rings: LoftRing[] = stations.map((st) => {
        const uSide = st.sideAxis.clone().normalize();
        const uNorm = st.normal.clone().normalize();
        const p0 = st.pos.clone().addScaledVector(uSide, -st.halfW);
        const p1 = st.pos.clone().addScaledVector(uSide, +st.halfW);
        const p2 = p1.clone().addScaledVector(uNorm, st.thick);
        const p3 = p0.clone().addScaledVector(uNorm, st.thick);
        return {
          points: [p0, p1, p2, p3],
          center: st.pos.clone().addScaledVector(uNorm, st.thick * 0.5),
          weights: st.w,
          color: st.col,
        };
      });
      mb.addLoft(rings, true, true, 0.008);
    };

    // 1. Snug Anatomical Carbon-Fiber HANS Yoke + Blue Cushion + Helmet Tethers!
    if (spec.hasHansDevice) {
      // Curved rear carbon upright collar hugging behind the neck (NOT sticking out!)
      mb.addLoft(
        [
          makeYRing(0, neckY - 0.012 * h, -0.052 * h, 0.092 * sw, 0.056 * h, 8, wChest, hansCol, 0.25, 1.0),
          makeYRing(0, neckY + 0.036 * h, -0.058 * h, 0.088 * sw, 0.052 * h, 8, wChest, hansCol, 0.15, 1.0),
        ],
        true,
        true,
        0.01
      );

      for (const s of [-1, 1] as const) {
        const xAxis = new THREE.Vector3(1, 0, 0);
        // Contoured HANS carbon shoulder yoke hugging trapezius & upper collarbone cleanly!
        addContinuousStrapRibbon([
          {
            pos: new THREE.Vector3(s * 0.072 * sw, neckY + 0.018 * h, -0.078 * h),
            normal: new THREE.Vector3(0, 0.5, -0.86),
            sideAxis: xAxis,
            halfW: 0.020 * h,
            thick: 0.012 * h,
            w: wChest,
            col: hansCol,
          },
          {
            pos: new THREE.Vector3(s * 0.076 * sw, chestY + 0.168 * h, -0.012 * h),
            normal: new THREE.Vector3(0, 1, 0),
            sideAxis: xAxis,
            halfW: 0.022 * h,
            thick: 0.012 * h,
            w: wChest,
            col: hansCol,
          },
          {
            pos: new THREE.Vector3(s * 0.075 * sw, chestY + 0.148 * h, 0.066 * h),
            normal: new THREE.Vector3(0, 0.72, 0.69),
            sideAxis: xAxis,
            halfW: 0.022 * h,
            thick: 0.011 * h,
            w: wChest,
            col: hansPadBlue, // Blue HANS collarbone comfort pad (just like Photo 2!)
          },
          {
            pos: new THREE.Vector3(s * 0.072 * sw, chestY + 0.098 * h, 0.114 * h),
            normal: new THREE.Vector3(0, 0.25, 0.96),
            sideAxis: xAxis,
            halfW: 0.020 * h,
            thick: 0.010 * h,
            w: wChest,
            col: hansCol,
          },
        ]);
      }
    }

    // 2. Unbroken Continuous 6-Point Shoulder-to-CamLock Harness Straps!
    const camY = hipsY + 0.068 * h;
    const camZ = 0.108 * h;

    for (const s of [-1, 1] as const) {
      const xAxis = new THREE.Vector3(1, 0, 0);
      addContinuousStrapRibbon([
        // Rear exit toward OMP WRC-R seat harness pass-through holes
        {
          pos: new THREE.Vector3(s * 0.076 * sw, chestY + 0.142 * h, -0.142 * h),
          normal: new THREE.Vector3(0, 0.25, -0.96),
          sideAxis: xAxis,
          halfW: 0.022 * h,
          thick: 0.008 * h,
          w: wChest,
          col: strapCol,
        },
        // Upper shoulder blade
        {
          pos: new THREE.Vector3(s * 0.076 * sw, chestY + 0.162 * h, -0.082 * h),
          normal: new THREE.Vector3(0, 0.72, -0.69),
          sideAxis: xAxis,
          halfW: 0.022 * h,
          thick: 0.008 * h,
          w: wChest,
          col: strapCol,
        },
        // Top of trapezius / HANS channel (sits flush on top of HANS yoke!)
        {
          pos: new THREE.Vector3(s * 0.076 * sw, chestY + 0.178 * h, -0.012 * h),
          normal: new THREE.Vector3(0, 1, 0),
          sideAxis: xAxis,
          halfW: 0.023 * h,
          thick: 0.009 * h,
          w: wChest,
          col: strapCol,
        },
        // Clavicle curve
        {
          pos: new THREE.Vector3(s * 0.074 * sw, chestY + 0.156 * h, 0.068 * h),
          normal: new THREE.Vector3(0, 0.68, 0.73),
          sideAxis: xAxis,
          halfW: 0.024 * h,
          thick: 0.012 * h,
          w: wChest,
          col: spec.hasBalaclava ? padBlack : strapCol, // Cusco/Sparco padded shoulder wrap!
        },
        // Upper pectoral pad
        {
          pos: new THREE.Vector3(s * 0.068 * sw, chestY + 0.105 * h, 0.118 * h),
          normal: new THREE.Vector3(0, 0.18, 0.98),
          sideAxis: xAxis,
          halfW: 0.024 * h,
          thick: 0.012 * h,
          w: wChest,
          col: spec.hasBalaclava ? padBlack : strapCol,
        },
        // Mid chest (Adjuster Buckle station)
        {
          pos: new THREE.Vector3(s * 0.058 * sw, chestY + 0.032 * h, 0.124 * h),
          normal: new THREE.Vector3(0, 0.05, 1.0),
          sideAxis: xAxis,
          halfW: 0.022 * h,
          thick: 0.009 * h,
          w: wRibs,
          col: strapCol,
        },
        // Lower ribs
        {
          pos: new THREE.Vector3(s * 0.042 * sw, spineY + 0.092 * h, 0.119 * h),
          normal: new THREE.Vector3(0, -0.04, 1.0),
          sideAxis: xAxis,
          halfW: 0.021 * h,
          thick: 0.008 * h,
          w: wRibs,
          col: strapCol,
        },
        // Abdomen converging toward central cam-lock
        {
          pos: new THREE.Vector3(s * 0.024 * sw, spineY + 0.018 * h, 0.114 * h),
          normal: new THREE.Vector3(0, -0.06, 1.0),
          sideAxis: xAxis,
          halfW: 0.020 * h,
          thick: 0.008 * h,
          w: wWaist,
          col: strapCol,
        },
        // Directly into Central Rotary Cam-Lock Buckle!
        {
          pos: new THREE.Vector3(s * 0.010 * sw, camY, camZ),
          normal: new THREE.Vector3(0, 0, 1.0),
          sideAxis: xAxis,
          halfW: 0.018 * h,
          thick: 0.008 * h,
          w: wWaist,
          col: strapCol,
        },
      ]);

      // Mounted Hardware directly ON the continuous strap (Adjuster Buckle + OMP/Cusco Patch + Yellow Pull Loop!)
      mb.addBox(
        new THREE.Vector3(s * 0.065 * sw, chestY + 0.082 * h, 0.128 * h),
        new THREE.Vector3(0.034 * h, 0.046 * h, 0.006 * h),
        wChest,
        yellowPull,
        new THREE.Euler(-0.14, 0, s * 0.08)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.058 * sw, chestY + 0.032 * h, 0.130 * h),
        new THREE.Vector3(0.052 * h, 0.028 * h, 0.014 * h),
        wRibs,
        silverCol,
        new THREE.Euler(-0.05, 0, s * 0.10)
      );
      // Yellow tightening grab-loop below buckle (just like Photo 2!)
      mb.addBox(
        new THREE.Vector3(s * 0.050 * sw, chestY - 0.008 * h, 0.128 * h),
        new THREE.Vector3(0.028 * h, 0.032 * h, 0.008 * h),
        wRibs,
        yellowPull,
        new THREE.Euler(0, 0, s * 0.12)
      );

      // 3. Continuous Lap Belt Straps wrapping from Central Cam-Lock across Pelvis down into Seat!
      const lapAxis = new THREE.Vector3(0, 1, 0);
      addContinuousStrapRibbon([
        {
          pos: new THREE.Vector3(s * 0.018 * hw, camY - 0.008 * h, camZ),
          normal: new THREE.Vector3(0, 0, 1),
          sideAxis: lapAxis,
          halfW: 0.020 * h,
          thick: 0.007 * h,
          w: wWaist,
          col: strapCol,
        },
        {
          pos: new THREE.Vector3(s * 0.105 * hw, hipsY + 0.036 * h, 0.096 * h),
          normal: new THREE.Vector3(s * 0.45, 0.1, 0.88),
          sideAxis: lapAxis,
          halfW: 0.020 * h,
          thick: 0.007 * h,
          w: wHips,
          col: strapCol,
        },
        {
          pos: new THREE.Vector3(s * 0.168 * hw, hipsY - 0.015 * h, 0.032 * h),
          normal: new THREE.Vector3(s * 0.92, 0, 0.38),
          sideAxis: lapAxis,
          halfW: 0.020 * h,
          thick: 0.007 * h,
          w: wHips,
          col: strapCol,
        },
      ]);
    }

    // 4. Central Quick-Release Rotary Cam-Lock Dial + Anti-Submarine Crotch Strap!
    mb.addBox(
      new THREE.Vector3(0, camY, camZ + 0.008 * h),
      new THREE.Vector3(0.058 * h, 0.058 * h, 0.018 * h),
      wWaist,
      hansCol,
      new THREE.Euler(0, 0, Math.PI * 0.25)
    );
    mb.addBox(
      new THREE.Vector3(0, camY, camZ + 0.016 * h),
      new THREE.Vector3(0.022 * h, 0.022 * h, 0.008 * h),
      wWaist,
      yellowPull
    );
    // 5th/6th point anti-submarine strap going down into seat pan
    mb.addBox(
      new THREE.Vector3(0, hipsY + 0.005 * h, 0.104 * h),
      new THREE.Vector3(0.036 * h, 0.095 * h, 0.008 * h),
      wHips,
      strapCol,
      new THREE.Euler(0.12, 0, 0)
    );

    // Optional Blue Hydration Drink Tube (#21 & #23) routed cleanly along chest!
    if (spec.hasDrinkTube) {
      mb.addBox(
        new THREE.Vector3(-0.092 * sw, chestY + 0.095 * h, 0.118 * h),
        new THREE.Vector3(0.011 * h, 0.18 * h, 0.011 * h),
        wChest,
        new THREE.Color('#0ea5e9'),
        new THREE.Euler(-0.14, 0, -0.10)
      );
    }
  }

  for (const prop of spec.props) {
    if (buildRallyRoleProp(mb, prop, spec, bindPos)) {
      continue;
    }
    if (prop === 'pacenotes-book') {
      // =======================================================================
      // CO-DRIVER OPEN PAPER PACENOTES NOTEBOOK ("perbaiki cara pegang buku")!
      // Built directly in `Hand_L` space so the upturned 5-finger left palm
      // & right hand cradle underneath the open hardcover with ZERO finger clipping,
      // while the printed white V-spread faces UP toward the Co-Driver's eyes!
      // =======================================================================
      const hL = bindPos.Hand_L;
      const wBook: SkinWeights = [[bIdx('Hand_L'), 1.0]];
      const wFlutter: SkinWeights = [
        [bIdx('Hand_L'), 0.80],
        [bIdx('Prop_L'), 0.20],
      ];

      const paperWhite = new THREE.Color('#fbfbf8');
      const paperCrease = new THREE.Color('#eeefe8');
      const coverDark = new THREE.Color('#1e293b');
      const inkLine = new THREE.Color('#334155');
      const redCallout = new THREE.Color('#dc2626');
      const blueCallout = new THREE.Color('#2563eb');

      // Spine center at `hL.x + 0.142*h` (so Left Page = hL.x+0.02..+0.14 rests right on upturned Hand_L!)
      // Readable pages face `-Y` (upturned palm normal!), back cover rests at `hL.y - 0.025*h`.
      const spineX = hL.x + 0.142 * h;
      const baseCoverY = hL.y - 0.026 * h;
      const centerZ = hL.z + 0.022 * h;
      const pageW = 0.122 * h;
      const pageH = 0.175 * h;

      // Left (`pageSide = -1`) & Right (`pageSide = +1`) Open Pages
      for (const pageSide of [-1, 1] as const) {
        const vDihedral = pageSide * 0.14; // Realistic V-open book dihedral!
        const px = spineX + pageSide * (pageW * 0.5 + 0.004 * h);
        const py = baseCoverY - Math.abs(pageSide) * 0.006 * h;

        // Hard backing cover resting directly on upturned palm & fingers
        mb.addBox(
          new THREE.Vector3(px, py, centerZ),
          new THREE.Vector3(pageW + 0.006 * h, 0.006 * h, pageH + 0.008 * h),
          wBook,
          coverDark,
          new THREE.Euler(0, 0, vDihedral)
        );

        // Thick stack of white pacenote paper sheets on `-Y` (facing Co-Driver's eyes!)
        mb.addBox(
          new THREE.Vector3(px, py - 0.008 * h, centerZ),
          new THREE.Vector3(pageW, 0.011 * h, pageH),
          pageSide === 1 ? wFlutter : wBook,
          pageSide === 1 ? paperWhite : paperCrease,
          new THREE.Euler(0, 0, vDihedral)
        );

        // Printed Pacenote Lines & Red/Blue Corner Callouts ("6L", "CREST!", "2R") on readable `-Y` face!
        for (let row = -2; row <= 2; row++) {
          const lz = centerZ + row * 0.029 * h;
          mb.addBox(
            new THREE.Vector3(px, py - 0.0145 * h, lz),
            new THREE.Vector3(pageW * 0.74, 0.003 * h, 0.008 * h),
            wBook,
            row === 1
              ? redCallout
              : row === -1 && pageSide === -1
              ? blueCallout
              : inkLine,
            new THREE.Euler(0, 0, vDihedral)
          );
        }
      }

      // Center Spiral Wire Binding Spine along Z
      mb.addBox(
        new THREE.Vector3(spineX, baseCoverY - 0.006 * h, centerZ),
        new THREE.Vector3(0.015 * h, 0.015 * h, pageH + 0.006 * h),
        wBook,
        new THREE.Color('#94a3b8')
      );
    } else if (prop === 'binoculars') {
      const pR = bindPos.Prop_R;
      const wProp: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      const bodyCol = new THREE.Color('#1d2025');
      const lensCol = new THREE.Color('#3b6487');

      for (const offsetZ of [-0.032 * h, 0.032 * h]) {
        mb.addBox(
          new THREE.Vector3(pR.x - 0.015 * h, pR.y + 0.015 * h, pR.z + offsetZ),
          new THREE.Vector3(0.112 * h, 0.042 * h, 0.042 * h),
          wProp,
          bodyCol
        );
        mb.addBox(
          new THREE.Vector3(pR.x - 0.074 * h, pR.y + 0.015 * h, pR.z + offsetZ),
          new THREE.Vector3(0.012 * h, 0.034 * h, 0.034 * h),
          wProp,
          lensCol
        );
      }
      mb.addBox(
        new THREE.Vector3(pR.x - 0.01 * h, pR.y + 0.018 * h, pR.z),
        new THREE.Vector3(0.062 * h, 0.02 * h, 0.074 * h),
        wProp,
        new THREE.Color('#2c3038')
      );
    } else if (prop === 'dslr-flash-camera') {
      // =======================================================================
      // PRO DSLR + WHITE TELEPHOTO LENS + SPEEDLIGHT FLASH (#13)
      // Built in `Hand_R` space so Right 5-Finger Grip wraps around the right
      // camera grip, rear LCD faces photographer, lens points forward (`-X` local),
      // and Left Hand cradles cleanly underneath the white telephoto barrel!
      // =======================================================================
      const hR = bindPos.Hand_R;
      const wCam: SkinWeights = [[bIdx('Hand_R'), 1.0]];
      const bodyCol = new THREE.Color('#1a1d22');
      const gripRubber = new THREE.Color('#111317');
      const lensWhite = new THREE.Color('#eaeef5');
      const lensRing = new THREE.Color('#dc2626');
      const glassCol = new THREE.Color('#1e3a5f');
      const lcdGlow = new THREE.Color('#38bdf8');
      const flashDiffuser = new THREE.Color('#f8fafc');

      // Right-hand ergonomic rubberized DSLR grip right inside `Hand_R`'s 5 curled fingers!
      mb.addBox(
        new THREE.Vector3(hR.x - 0.056 * h, hR.y - 0.038 * h, hR.z + 0.004 * h),
        new THREE.Vector3(0.056 * h, 0.038 * h, 0.090 * h),
        wCam,
        gripRubber
      );
      // Main DSLR Magnesium Body & Optical Viewfinder Prism centered at `hR.y - 0.092*h` (in front of eye!)
      mb.addBox(
        new THREE.Vector3(hR.x - 0.054 * h, hR.y - 0.092 * h, hR.z + 0.006 * h),
        new THREE.Vector3(0.062 * h, 0.128 * h, 0.092 * h),
        wCam,
        bodyCol
      );
      // Glowing Rear LCD Preview Screen (`+X` local = rear of camera!)
      mb.addBox(
        new THREE.Vector3(hR.x - 0.021 * h, hR.y - 0.096 * h, hR.z + 0.002 * h),
        new THREE.Vector3(0.006 * h, 0.078 * h, 0.056 * h),
        wCam,
        lcdGlow
      );
      // White Pro 70-200mm f/2.8 Telephoto Barrel extending forward along `-X`
      mb.addBox(
        new THREE.Vector3(hR.x - 0.162 * h, hR.y - 0.092 * h, hR.z + 0.004 * h),
        new THREE.Vector3(0.162 * h, 0.066 * h, 0.066 * h),
        wCam,
        lensWhite
      );
      mb.addBox(
        new THREE.Vector3(hR.x - 0.228 * h, hR.y - 0.092 * h, hR.z + 0.004 * h),
        new THREE.Vector3(0.014 * h, 0.070 * h, 0.070 * h),
        wCam,
        lensRing
      );
      mb.addBox(
        new THREE.Vector3(hR.x - 0.248 * h, hR.y - 0.092 * h, hR.z + 0.004 * h),
        new THREE.Vector3(0.024 * h, 0.064 * h, 0.064 * h),
        wCam,
        glassCol
      );
      // Top Hotshoe Speedlight Flash Unit along `+Z` (World UP!)
      mb.addBox(
        new THREE.Vector3(hR.x - 0.054 * h, hR.y - 0.092 * h, hR.z + 0.080 * h),
        new THREE.Vector3(0.048 * h, 0.048 * h, 0.056 * h),
        wCam,
        bodyCol
      );
      mb.addBox(
        new THREE.Vector3(hR.x - 0.080 * h, hR.y - 0.092 * h, hR.z + 0.092 * h),
        new THREE.Vector3(0.014 * h, 0.054 * h, 0.036 * h),
        wCam,
        flashDiffuser
      );
    } else if (prop === 'pro-cinema-camera') {
      // =======================================================================
      // SHOULDER-MOUNTED BROADCAST / PRO DRIFT CINEMA CAMERA RIG (#14)
      // Locked 100% to `Chest` on right shoulder WITH twin front 15mm rods &
      // dual downward ergonomic handgrips matched 1:1 to `Hand_R` and `Hand_L`!
      // =======================================================================
      const chestY = bindPos.Chest.y;
      const wRig: SkinWeights = [[bIdx('Chest'), 1.0]];
      const bodyDark = new THREE.Color('#191d24');
      const rigMetal = new THREE.Color('#374151');
      const rodSilver = new THREE.Color('#94a3b8');
      const gripBlack = new THREE.Color('#111317');
      const recRed = new THREE.Color('#ef4444');
      const screenGlow = new THREE.Color('#38bdf8');

      const cx = -0.148 * sw;
      const cy = chestY + 0.228 * h;
      const cz = 0.045 * h;

      // Contoured Shoulder Pad resting flush on right shoulder (`y = chestY + 0.165*h`)
      mb.addBox(
        new THREE.Vector3(cx, chestY + 0.168 * h, 0.015 * h),
        new THREE.Vector3(0.105 * h, 0.026 * h, 0.22 * h),
        wRig,
        gripBlack
      );
      // Main Broadcast ENG Cinema Body
      mb.addBox(
        new THREE.Vector3(cx, cy, cz),
        new THREE.Vector3(0.115 * h, 0.135 * h, 0.28 * h),
        wRig,
        bodyDark
      );
      // Cinema Lens Barrel + Wide Carbon Mattebox Flag Hood
      mb.addBox(
        new THREE.Vector3(cx, cy - 0.005 * h, cz + 0.18 * h),
        new THREE.Vector3(0.082 * h, 0.082 * h, 0.095 * h),
        wRig,
        rigMetal
      );
      mb.addBox(
        new THREE.Vector3(cx, cy, cz + 0.245 * h),
        new THREE.Vector3(0.148 * h, 0.118 * h, 0.065 * h),
        wRig,
        gripBlack
      );
      // Twin 15mm Support Rods + Crossbar + Dual Downward Ergonomic Rosette Handgrips!
      for (const rOff of [-0.038 * h, 0.038 * h]) {
        mb.addBox(
          new THREE.Vector3(cx + rOff, chestY + 0.158 * h, 0.155 * h),
          new THREE.Vector3(0.010 * h, 0.010 * h, 0.24 * h),
          wRig,
          rodSilver
        );
      }
      // Crossbar connecting to Right Handgrip (`x = -0.20*sw`) & Left Handgrip (`x = -0.04*sw`)!
      mb.addBox(
        new THREE.Vector3(-0.12 * sw, chestY + 0.145 * h, 0.255 * h),
        new THREE.Vector3(0.19 * sw, 0.018 * h, 0.018 * h),
        wRig,
        rigMetal
      );
      // Right Vertical Handgrip (`Hand_R` target!)
      mb.addBox(
        new THREE.Vector3(-0.20 * sw, chestY + 0.088 * h, 0.255 * h),
        new THREE.Vector3(0.026 * h, 0.115 * h, 0.028 * h),
        wRig,
        gripBlack,
        new THREE.Euler(0.15, 0, -0.08)
      );
      // Left Vertical Handgrip (`Hand_L` target!)
      mb.addBox(
        new THREE.Vector3(-0.038 * sw, chestY + 0.088 * h, 0.265 * h),
        new THREE.Vector3(0.026 * h, 0.115 * h, 0.028 * h),
        wRig,
        gripBlack,
        new THREE.Euler(0.15, 0, 0.08)
      );
      // Top Carry Handle + Fuzzy Shotgun Microphone + REC Light + Flip-out Side LCD Monitor
      mb.addBox(
        new THREE.Vector3(cx, cy + 0.088 * h, cz + 0.02 * h),
        new THREE.Vector3(0.024 * h, 0.034 * h, 0.20 * h),
        wRig,
        rigMetal
      );
      mb.addBox(
        new THREE.Vector3(cx + 0.042 * h, cy + 0.102 * h, cz + 0.11 * h),
        new THREE.Vector3(0.030 * h, 0.030 * h, 0.18 * h),
        wRig,
        new THREE.Color('#6b7280')
      );
      mb.addBox(
        new THREE.Vector3(cx, cy + 0.068 * h, cz + 0.165 * h),
        new THREE.Vector3(0.022 * h, 0.015 * h, 0.015 * h),
        wRig,
        recRed
      );
      mb.addBox(
        new THREE.Vector3(cx + 0.098 * h, cy + 0.005 * h, cz + 0.075 * h),
        new THREE.Vector3(0.076 * h, 0.052 * h, 0.010 * h),
        wRig,
        screenGlow,
        new THREE.Euler(0, -0.35, 0)
      );
    } else if (prop === 'snack-bag') {
      const pL = bindPos.Hand_L;
      const wBag: SkinWeights = [[bIdx('Prop_L'), 1.0]];
      const bagGold = new THREE.Color('#f59e0b');
      const bagRed = new THREE.Color('#dc2626');
      const chipsYellow = new THREE.Color('#fde047');

      const bx = pL.x + 0.045 * h;
      const by = pL.y;
      const bz = pL.z + 0.035 * h;

      mb.addLoft(
        [
          makeYRing(bx, by - 0.085 * h, bz, 0.048 * h, 0.028 * h, 6, wBag, bagRed),
          makeYRing(bx, by - 0.015 * h, bz, 0.062 * h, 0.045 * h, 6, wBag, bagGold),
          makeYRing(bx, by + 0.055 * h, bz, 0.068 * h, 0.048 * h, 6, wBag, bagRed),
          makeYRing(bx, by + 0.085 * h, bz, 0.064 * h, 0.042 * h, 6, wBag, chipsYellow),
        ],
        true,
        true,
        0.04
      );
    } else if (prop === 'snack-bite') {
      const pR = bindPos.Prop_R;
      mb.addBox(
        new THREE.Vector3(pR.x - 0.025 * h, pR.y + 0.012 * h, pR.z + 0.02 * h),
        new THREE.Vector3(0.034 * h, 0.028 * h, 0.012 * h),
        [[bIdx('Prop_R'), 1.0]],
        new THREE.Color('#facc15'),
        new THREE.Euler(0.3, 0.2, -0.2)
      );
    } else if (prop === 'coffee-mug') {
      const pR = bindPos.Hand_R;
      const wMug: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      const mugCream = new THREE.Color('#f3efe6');
      const mugRim = new THREE.Color('#1e3a8a');
      const coffeeCol = new THREE.Color('#3e2723');

      const mx = pR.x - 0.042 * h;
      const my = pR.y;
      const mz = pR.z + 0.035 * h;
      mb.addLoft(
        [
          makeYRing(mx, my - 0.045 * h, mz, 0.036 * h, 0.036 * h, 8, wMug, mugCream),
          makeYRing(mx, my + 0.038 * h, mz, 0.038 * h, 0.038 * h, 8, wMug, mugCream),
          makeYRing(mx, my + 0.046 * h, mz, 0.04 * h, 0.04 * h, 8, wMug, mugRim),
          makeYRing(mx, my + 0.042 * h, mz, 0.032 * h, 0.032 * h, 8, wMug, coffeeCol),
        ],
        true,
        true,
        0.025
      );
    } else if (prop === 'thermos-cup') {
      const pR = bindPos.Hand_R;
      const wTh: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      const redCol = new THREE.Color('#dc2626');
      const silverCol = new THREE.Color('#cbd5e1');
      const tx = pR.x - 0.045 * h;
      const ty = pR.y;
      const tz = pR.z + 0.036 * h;
      mb.addLoft(
        [
          makeYRing(tx, ty - 0.085 * h, tz, 0.034 * h, 0.034 * h, 8, wTh, silverCol),
          makeYRing(tx, ty - 0.065 * h, tz, 0.035 * h, 0.035 * h, 8, wTh, redCol),
          makeYRing(tx, ty + 0.055 * h, tz, 0.035 * h, 0.035 * h, 8, wTh, redCol),
          makeYRing(tx, ty + 0.092 * h, tz, 0.032 * h, 0.032 * h, 8, wTh, silverCol),
        ],
        true,
        true,
        0.025
      );
    } else if (prop === 'marshall-radio') {
      const pR = bindPos.Hand_R;
      const wRad: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      const rx = pR.x - 0.045 * h;
      const ry = pR.y + 0.015 * h;
      const rz = pR.z + 0.032 * h;
      mb.addBox(
        new THREE.Vector3(rx, ry, rz),
        new THREE.Vector3(0.036 * h, 0.105 * h, 0.048 * h),
        wRad,
        new THREE.Color('#181b20')
      );
      mb.addBox(
        new THREE.Vector3(rx, ry + 0.095 * h, rz + 0.012 * h),
        new THREE.Vector3(0.008 * h, 0.095 * h, 0.008 * h),
        wRad,
        new THREE.Color('#111317')
      );
    } else if (prop === 'drink-can') {
      const pR = bindPos.Hand_R;
      const wCan: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      const canBlue = new THREE.Color('#1355c4');
      const canStripe = new THREE.Color('#dce8fa');
      const canSilver = new THREE.Color('#c8ced6');

      const cx = pR.x - 0.045 * h;
      const cz = pR.z + 0.038 * h;
      const cy = pR.y;
      mb.addLoft(
        [
          makeYRing(cx, cy - 0.06 * h, cz, 0.03 * h, 0.03 * h, 8, wCan, canSilver),
          makeYRing(cx, cy - 0.05 * h, cz, 0.032 * h, 0.032 * h, 8, wCan, canBlue),
          makeYRing(cx, cy + 0.015 * h, cz, 0.032 * h, 0.032 * h, 8, wCan, canBlue),
          makeYRing(cx, cy + 0.035 * h, cz, 0.032 * h, 0.032 * h, 8, wCan, canStripe),
          makeYRing(cx, cy + 0.056 * h, cz, 0.031 * h, 0.031 * h, 8, wCan, canBlue),
          makeYRing(cx, cy + 0.064 * h, cz, 0.028 * h, 0.028 * h, 8, wCan, canSilver),
        ],
        true,
        true,
        0.025
      );
    } else if (prop === 'smartphone') {
      const pR = bindPos.Hand_R;
      const wPhone: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      mb.addBox(
        new THREE.Vector3(pR.x - 0.05 * h, pR.y + 0.024 * h, pR.z + 0.032 * h),
        new THREE.Vector3(0.014 * h, 0.128 * h, 0.066 * h),
        wPhone,
        new THREE.Color('#15181e'),
        new THREE.Euler(0.25, 0, -0.35)
      );
      mb.addBox(
        new THREE.Vector3(pR.x - 0.042 * h, pR.y + 0.025 * h, pR.z + 0.034 * h),
        new THREE.Vector3(0.006 * h, 0.112 * h, 0.054 * h),
        wPhone,
        new THREE.Color('#3b516b'),
        new THREE.Euler(0.25, 0, -0.35)
      );
    } else if (prop === 'backpack') {
      const chestY = bindPos.Chest.y;
      const wPack: SkinWeights = [
        [bIdx('Chest'), 0.82],
        [bIdx('Accessory_A'), 0.18],
      ];
      const packCol = new THREE.Color('#242830');
      const strapCol = new THREE.Color('#1b1e24');

      mb.addLoft(
        [
          makeYRing(0, chestY - 0.055 * h, -0.145 * h, 0.132 * sw, 0.065 * h, 6, wPack, tintHex('#242830', 0.9)),
          makeYRing(0, chestY + 0.08 * h, -0.155 * h, 0.145 * sw, 0.08 * h, 6, wPack, packCol),
          makeYRing(0, chestY + 0.19 * h, -0.135 * h, 0.12 * sw, 0.06 * h, 6, wPack, tintHex('#242830', 1.08)),
        ],
        true,
        true,
        0.035
      );

      for (const s of [-1, 1]) {
        const sx = s * 0.108 * sw;
        mb.addBox(
          new THREE.Vector3(sx, chestY + 0.175 * h, 0.004 * h),
          new THREE.Vector3(0.03 * h, 0.016 * h, 0.18 * h),
          [[bIdx('Chest'), 1.0]],
          strapCol
        );
        mb.addBox(
          new THREE.Vector3(sx * 1.02, chestY + 0.075 * h, 0.104 * h),
          new THREE.Vector3(0.028 * h, 0.21 * h, 0.016 * h),
          [[bIdx('Chest'), 1.0]],
          strapCol,
          new THREE.Euler(-0.08, 0, s * -0.05)
        );
      }
    } else if (prop === 'winter-scarf') {
      // =======================================================================
      // CONTOURED ZERO-CLIPPING WINTER KNIT SCARF (#7)
      // Curves smoothly OUTWARD over the parka bust (`z = 0.142..0.152*h`) and
      // deforms 1:1 with `Chest` & `Spine` so it NEVER clips into the body!
      // =======================================================================
      const neckY = bindPos.Neck.y;
      const chestY = bindPos.Chest.y;
      const spineY = bindPos.Spine.y;
      const scarfCol = new THREE.Color('#83878e');
      const scarfLight = new THREE.Color('#969aa2');
      const scarfDark = new THREE.Color('#70747b');

      const wNeckScarf: SkinWeights = [
        [bIdx('Neck'), 0.38],
        [bIdx('Chest'), 0.62],
      ];
      const wChestScarf: SkinWeights = [[bIdx('Chest'), 1.0]];
      const wLowScarf: SkinWeights = [
        [bIdx('Chest'), 0.65],
        [bIdx('Spine'), 0.35],
      ];

      // Cozy thick wrapped neck loop
      mb.addLoft(
        [
          makeYRing(0, neckY - 0.036 * h, 0.010 * h, 0.098 * sw, 0.098 * h, 10, wNeckScarf, scarfCol),
          makeYRing(0, neckY + 0.020 * h, 0.008 * h, 0.092 * sw, 0.092 * h, 10, wNeckScarf, scarfLight),
        ],
        true,
        true,
        0.02
      );

      // Front Overlapping Knot Cushion at Collarbone
      mb.addBox(
        new THREE.Vector3(0.008 * sw, neckY - 0.042 * h, 0.118 * h),
        new THREE.Vector3(0.092 * h, 0.048 * h, 0.032 * h),
        wChestScarf,
        scarfDark,
        new THREE.Euler(-0.18, 0, 0)
      );

      // Helper to loft a contoured flat knit scarf tail strictly OUTSIDE the parka surface!
      const buildContouredScarfTail = (
        xTop: number,
        xBot: number,
        zOffsetExtra: number,
        lenDrop: number,
        halfWidth: number,
        col: THREE.Color
      ) => {
        const stations = [
          { y: neckY - 0.052 * h, z: 0.122 * h + zOffsetExtra, w: wChestScarf },
          { y: chestY + 0.105 * h, z: 0.138 * h + zOffsetExtra, w: wChestScarf },
          { y: chestY + 0.035 * h, z: 0.145 * h + zOffsetExtra, w: wChestScarf }, // Clears bust & zipper cleanly!
          { y: spineY + 0.105 * h, z: 0.142 * h + zOffsetExtra, w: wLowScarf },
          { y: spineY + (0.095 - lenDrop) * h, z: 0.138 * h + zOffsetExtra, w: wLowScarf },
        ];
        const thick = 0.014 * h;
        const rings: LoftRing[] = stations.map((st, idx) => {
          const u = idx / (stations.length - 1);
          const cx = THREE.MathUtils.lerp(xTop, xBot, u);
          return {
            points: [
              new THREE.Vector3(cx - halfWidth, st.y, st.z),
              new THREE.Vector3(cx + halfWidth, st.y, st.z),
              new THREE.Vector3(cx + halfWidth, st.y, st.z + thick),
              new THREE.Vector3(cx - halfWidth, st.y, st.z + thick),
            ],
            center: new THREE.Vector3(cx, st.y, st.z + thick * 0.5),
            weights: st.w,
            color: idx === stations.length - 1 ? scarfDark : col,
          };
        });
        mb.addLoft(rings, true, true, 0.015);
      };

      // Left longer overlapping knit scarf end (+X) & Right shorter knit scarf end (-X)
      buildContouredScarfTail(0.032 * sw, 0.048 * sw, 0.010 * h, 0.095, 0.030 * h, scarfLight);
      buildContouredScarfTail(-0.026 * sw, -0.038 * sw, 0.0, 0.025, 0.028 * h, scarfCol);
    } else if (prop === 'finnish-cape') {
      const white = new THREE.Color('#f6f9ff');
      const blue = new THREE.Color('#0c47ad');
      const neckY = bindPos.Neck.y;

      const wCollar: SkinWeights = [[bIdx('Chest'), 1.0]];
      const wCapeTop: SkinWeights = [
        [bIdx('Chest'), 0.65],
        [bIdx('Accessory_A'), 0.35],
      ];
      const wCapeMid: SkinWeights = [
        [bIdx('Chest'), 0.15],
        [bIdx('Accessory_A'), 0.7],
        [bIdx('Accessory_B'), 0.15],
      ];
      const wCapeLow: SkinWeights = [
        [bIdx('Accessory_A'), 0.35],
        [bIdx('Accessory_B'), 0.65],
      ];
      const wCapeHem: SkinWeights = [[bIdx('Accessory_B'), 1.0]];

      mb.addLoft(
        [
          makeYRing(0, neckY - 0.036 * h, -0.004 * h, 0.138 * sw, 0.106 * h, 10, wCollar, white, 0.92, 1.05),
          makeYRing(0, neckY - 0.01 * h, -0.006 * h, 0.106 * sw, 0.094 * h, 10, wCollar, blue, 0.9, 1.04),
        ],
        false,
        true,
        0.02
      );
      mb.addBox(
        new THREE.Vector3(-0.025 * sw, neckY - 0.048 * h, 0.108 * h),
        new THREE.Vector3(0.064 * h, 0.042 * h, 0.024 * h),
        wCollar,
        blue,
        new THREE.Euler(0.1, 0, -0.15)
      );

      const capeRows = [
        { y: neckY - 0.028 * h, w: wCollar, flare: 0.9, zOff: -0.104 * h },
        { y: neckY - 0.18 * h, w: wCapeTop, flare: 1.04, zOff: -0.136 * h },
        { y: neckY - 0.36 * h, w: wCapeMid, flare: 1.16, zOff: -0.162 * h },
        { y: neckY - 0.54 * h, w: wCapeLow, flare: 1.25, zOff: -0.182 * h },
        { y: neckY - 0.72 * h, w: wCapeHem, flare: 1.33, zOff: -0.198 * h },
        { y: neckY - 0.88 * h, w: wCapeHem, flare: 1.38, zOff: -0.212 * h },
      ];

      const uCoords = [0, 0.18, 0.36, 0.52, 0.68, 0.84, 1.0];
      const makePleatedRow = (row: (typeof capeRows)[0], normalShift: number) => {
        return uCoords.map((u, idx) => {
          const arcAngle = THREE.MathUtils.lerp(-0.52, 2.52, u);
          const pleatWave = (idx % 2 === 0 ? 1 : -1) * 0.012 * h * (row.flare - 0.85);
          const x =
            -0.04 * sw -
            Math.cos(arcAngle) * 0.235 * sw * row.flare +
            normalShift * -Math.cos(arcAngle);
          const z =
            row.zOff * (0.35 + 0.65 * Math.sin(arcAngle * 0.85)) +
            (u < 0.28 ? (0.28 - u) * 0.55 * h : 0) +
            pleatWave -
            normalShift * Math.sin(arcAngle);
          return new THREE.Vector3(x, row.y, z);
        });
      };

      for (let r = 0; r < capeRows.length - 1; r++) {
        const out0 = makePleatedRow(capeRows[r], 0.006 * h);
        const out1 = makePleatedRow(capeRows[r + 1], 0.006 * h);
        const in0 = makePleatedRow(capeRows[r], -0.006 * h);
        const in1 = makePleatedRow(capeRows[r + 1], -0.006 * h);

        for (let c = 0; c < uCoords.length - 1; c++) {
          const isBlueCross = r === 2 || c === 2;
          const colOut = isBlueCross ? blue : white;
          const colIn = isBlueCross ? tintHex('#0c47ad', 0.88) : tintHex('#f6f9ff', 0.91);
          const refOrigin = new THREE.Vector3(0, (capeRows[r].y + capeRows[r + 1].y) * 0.5, 0.05);

          mb.addQuad(
            out0[c],
            out0[c + 1],
            out1[c + 1],
            out1[c],
            capeRows[r].w,
            capeRows[r].w,
            capeRows[r + 1].w,
            capeRows[r + 1].w,
            colOut,
            refOrigin
          );
          mb.addQuad(
            in0[c + 1],
            in0[c],
            in1[c],
            in1[c + 1],
            capeRows[r].w,
            capeRows[r].w,
            capeRows[r + 1].w,
            capeRows[r + 1].w,
            colIn,
            refOrigin.clone().add(new THREE.Vector3(-0.8, 0, -1.4))
          );
        }
      }
    } else if (prop === 'finnish-flag-stick') {
      const pR = bindPos.Prop_R;
      const wStick: SkinWeights = [[bIdx('Prop_R'), 1.0]];
      const woodCol = new THREE.Color('#966d42');
      const white = new THREE.Color('#f4f7fc');
      const blue = new THREE.Color('#0c47ad');

      const poleLen = 0.48 * h;
      mb.addLoft(
        [
          makeYRing(pR.x, pR.y - 0.1 * h, pR.z, 0.011 * h, 0.011 * h, 6, wStick, woodCol),
          makeYRing(pR.x, pR.y + poleLen, pR.z, 0.011 * h, 0.011 * h, 6, wStick, woodCol),
        ],
        true,
        true,
        0.02
      );

      const yStart = pR.y + 0.08 * h;
      const flagH = 0.39 * h;
      const flagW = 0.31 * h;
      const uSteps = [0, 0.36, 0.56, 1.0];
      const vSteps = [0, 0.36, 0.58, 1.0];

      for (let iu = 0; iu < 3; iu++) {
        for (let iv = 0; iv < 3; iv++) {
          const isBlue = iu === 1 || iv === 1;
          const col = isBlue ? blue : white;

          const makeFlagPt = (u: number, v: number, thick: number) =>
            new THREE.Vector3(
              pR.x + thick + Math.sin(u * Math.PI) * v * 0.022 * h,
              yStart + u * flagH - v * 0.05 * h,
              pR.z + 0.01 * h + v * flagW
            );

          const p00 = makeFlagPt(uSteps[iu], vSteps[iv], 0.004);
          const p10 = makeFlagPt(uSteps[iu + 1], vSteps[iv], 0.004);
          const p11 = makeFlagPt(uSteps[iu + 1], vSteps[iv + 1], 0.004);
          const p01 = makeFlagPt(uSteps[iu], vSteps[iv + 1], 0.004);

          mb.addQuad(p00, p10, p11, p01, wStick, wStick, wStick, wStick, col, new THREE.Vector3(pR.x - 1, yStart, pR.z));

          const b00 = makeFlagPt(uSteps[iu], vSteps[iv], -0.004);
          const b10 = makeFlagPt(uSteps[iu + 1], vSteps[iv], -0.004);
          const b11 = makeFlagPt(uSteps[iu + 1], vSteps[iv + 1], -0.004);
          const b01 = makeFlagPt(uSteps[iu], vSteps[iv + 1], -0.004);

          mb.addQuad(b10, b00, b01, b11, wStick, wStick, wStick, wStick, col, new THREE.Vector3(pR.x + 1, yStart, pR.z));
        }
      }
    }
  }

  // =========================================================================
  // TRANSLUCENT RAIN PONCHO LAYER (WITH SMOOTH SPHERICAL SHOULDER SLEEVES!)
  // =========================================================================
  if (spec.ponchoOverlay && ponchoBuilder) {
    const cfg = spec.ponchoOverlay;
    const pMain = new THREE.Color(cfg.color);
    const pCrease = new THREE.Color(cfg.creaseColor);
    const pStripe = cfg.reflectiveStripeColor
      ? new THREE.Color(cfg.reflectiveStripeColor)
      : pMain;

    const hs = h * spec.headScale;
    const headY = bindPos.Head.y;
    const neckY = bindPos.Neck.y;
    const chestY = bindPos.Chest.y;
    const spineY = bindPos.Spine.y;
    const hipsY = bindPos.Hips.y;

    const wHood: SkinWeights = [[bIdx('Head'), 1.0]];
    const wCollar: SkinWeights = [
      [bIdx('Head'), 0.22],
      [bIdx('Chest'), 0.78],
    ];
    const wUpperPoncho: SkinWeights = [
      [bIdx('Chest'), 0.8],
      [bIdx('Accessory_A'), 0.2],
    ];
    const wMidPoncho: SkinWeights = [
      [bIdx('Spine'), 0.55],
      [bIdx('Hips'), 0.3],
      [bIdx('Accessory_A'), 0.15],
    ];
    const wHemPoncho = (_a: number, px: number): SkinWeights => {
      if (px > 0.04 * h) {
        return [
          [bIdx('Hips'), 0.45],
          [bIdx('UpperLeg_L'), 0.4],
          [bIdx('Accessory_B'), 0.15],
        ];
      }
      if (px < -0.04 * h) {
        return [
          [bIdx('Hips'), 0.45],
          [bIdx('UpperLeg_R'), 0.4],
          [bIdx('Accessory_B'), 0.15],
        ];
      }
      return [
        [bIdx('Hips'), 0.8],
        [bIdx('Accessory_B'), 0.2],
      ];
    };

    if (cfg.hasHood) {
      ponchoBuilder.addLoft(
        [
          makeYRing(0, neckY - 0.02 * h, -0.01 * hs, 0.122 * sw, 0.122 * hs, 10, wCollar, pCrease, 0.78, 1.12),
          makeYRing(0, headY + 0.11 * hs, -0.022 * hs, 0.115 * hs, 0.125 * hs, 10, wHood, pMain, 0.68, 1.18),
          makeYRing(0, headY + 0.232 * hs, -0.015 * hs, 0.095 * hs, 0.115 * hs, 10, wHood, pMain, 0.85, 1.12),
          makeYRing(0, headY + 0.26 * hs, -0.02 * hs, 0.04 * hs, 0.05 * hs, 10, wHood, pCrease),
        ],
        false,
        true,
        0.04
      );
    }

    if (cfg.lengthFactor > 0.6) {
      const hemY = hipsY - 0.35 * h * cfg.lengthFactor;
      // Smooth sloped poncho shoulder silhouette (no sharp boxy corners!)
      ponchoBuilder.addLoft(
        [
          makeYRing(0, hemY, 0.005 * h, 0.24 * sw, 0.17 * h, 10, wHemPoncho, pMain),
          makeYRing(0, hipsY - 0.11 * h, 0.005 * h, 0.224 * sw, 0.16 * h, 10, wMidPoncho, pCrease),
          makeYRing(0, spineY + 0.04 * h, 0.005 * h, 0.212 * sw, 0.15 * h, 10, wMidPoncho, pStripe),
          makeYRing(0, chestY + 0.115 * h, 0.0, 0.215 * sw, 0.138 * h, 10, wUpperPoncho, pMain),
          makeYRing(0, chestY + 0.168 * h, 0.0, 0.182 * sw, 0.118 * h, 10, wUpperPoncho, pMain),
          makeYRing(0, neckY - 0.018 * h, -0.005 * h, 0.108 * sw, 0.104 * h, 10, wCollar, pCrease),
        ],
        false,
        false,
        0.045
      );

      // Spherical-capped poncho sleeves centered cleanly on UpperArm!
      for (const side of [1, -1] as const) {
        const upBone = side === 1 ? bIdx('UpperArm_L') : bIdx('UpperArm_R');
        const loBone = side === 1 ? bIdx('LowerArm_L') : bIdx('LowerArm_R');
        const upPos = side === 1 ? bindPos.UpperArm_L : bindPos.UpperArm_R;
        const loPos = side === 1 ? bindPos.LowerArm_L : bindPos.LowerArm_R;
        const handPos = side === 1 ? bindPos.Hand_L : bindPos.Hand_R;

        const rings = [
          makeArmRing(upPos.x - side * 0.042 * h, upPos.y, 0, 0.032 * h, 0.032 * h, 8, [[upBone, 1.0]], pCrease),
          makeArmRing(upPos.x, upPos.y, 0, 0.068 * h, 0.066 * h, 8, [[upBone, 1.0]], pMain),
          makeArmRing(loPos.x, loPos.y - 0.008 * h, 0, 0.078 * h, 0.074 * h, 8, [[upBone, 0.5], [loBone, 0.5]], pCrease),
          makeArmRing(handPos.x - side * 0.03 * h, handPos.y - 0.01 * h, 0, 0.072 * h, 0.068 * h, 8, [[loBone, 1.0]], pMain),
        ];
        ponchoBuilder.addLoft(side === 1 ? rings : [...rings].reverse(), side === -1, side === 1, 0.04);
      }
    } else {
      ponchoBuilder.addLoft(
        [
          makeYRing(0, chestY + 0.04 * h, 0.0, 0.215 * sw, 0.14 * h, 10, wUpperPoncho, pMain),
          makeYRing(0, chestY + 0.165 * h, 0.0, 0.18 * sw, 0.115 * h, 10, wUpperPoncho, pMain),
          makeYRing(0, neckY - 0.018 * h, -0.005 * h, 0.105 * sw, 0.102 * h, 10, wCollar, pCrease),
        ],
        false,
        false,
        0.035
      );
    }
  }
}

export function buildRiggedSpectator(
  spec: SpectatorSpec,
  options?: BuildRiggedSpectatorOptions
): RiggedCharacterInstance {
  const { bones, boneMap, bindWorldPos } = createSkeletonRig(spec);
  const mb = new SkinnedMeshBuilder();
  const ponchoBuilder = spec.ponchoOverlay ? new SkinnedMeshBuilder() : null;

  const h = spec.heightScale;
  const sw = spec.shoulderScale * h;
  const ww = spec.waistScale * h;
  const hw = spec.hipScale * h;

  const jacketCol = new THREE.Color(spec.jacketColor);
  const jacketDark = tintHex(spec.jacketColor, 0.87);
  const jacketLight = tintHex(spec.jacketColor, 1.07);
  const jacketAccent = new THREE.Color(spec.jacketSecondaryColor);

  // =========================================================
  // 1. PELVIS SADDLE, THIGHS, KNEES & BOOTS
  // =========================================================
  if (!options?.onlyHead) {
    buildPelvisAndLegs(mb, spec, bindWorldPos);
  }

  // =========================================================
  // 2. ANATOMICAL CONVEX SHOULDER TORSO & FLUSH COLLAR/ZIPPER
  // =========================================================
  const hipsY = bindWorldPos.Hips.y;
  const spineY = bindWorldPos.Spine.y;
  const chestY = bindWorldPos.Chest.y;
  const neckY = bindWorldPos.Neck.y;

  const wHemLong = (_a: number, px: number): SkinWeights => {
    if (px > 0.04 * h) return [[bIdx('Hips'), 0.52], [bIdx('UpperLeg_L'), 0.48]];
    if (px < -0.04 * h) return [[bIdx('Hips'), 0.52], [bIdx('UpperLeg_R'), 0.48]];
    return [[bIdx('Hips'), 1.0]];
  };
  const wHemStd: SkinWeights = [
    [bIdx('Hips'), 0.7],
    [bIdx('Spine'), 0.3],
  ];
  const wWaist: SkinWeights = [
    [bIdx('Spine'), 0.78],
    [bIdx('Hips'), 0.22],
  ];
  const wRibs: SkinWeights = [
    [bIdx('Chest'), 0.68],
    [bIdx('Spine'), 0.32],
  ];
  const wChestPure: SkinWeights = [[bIdx('Chest'), 1.0]];

  const torsoRings: LoftRing[] = [];
  if (!options?.onlyHead) {
  const isLongCoat =
    spec.jacketStyle === 'long-parka' ||
    spec.jacketStyle === 'storm-slicker' ||
    spec.jacketStyle === 'belted-rain-trench' ||
    spec.jacketStyle === 'tactical-rain-cape';
  const isCasualTeeOrHoodie =
    spec.jacketStyle === 'tshirt-cape' ||
    spec.jacketStyle === 'graphic-tshirt' ||
    spec.jacketStyle === 'long-sleeve-tee' ||
    spec.jacketStyle === 'pullover-hoodie';

  if (isLongCoat) {
    const coatDrop = spec.jacketStyle === 'storm-slicker' ? 0.26 : 0.21;
    torsoRings.push(
      makeYRing(0, hipsY - coatDrop * h, 0.004 * h, 0.204 * hw, 0.132 * h, 10, wHemLong, jacketDark),
      makeYRing(0, hipsY - 0.045 * h, 0.004 * h, 0.186 * hw, 0.122 * h, 10, wHemStd, jacketCol)
    );
  } else if (spec.jacketStyle === 'pullover-hoodie') {
    // Cozy ribbed elastic hoodie waistband overhanging jeans top!
    const ribBandCol = tintHex(spec.jacketColor, 0.82);
    torsoRings.push(
      makeYRing(0, hipsY - 0.048 * h, 0.004 * h, 0.180 * hw, 0.118 * h, 10, wHemStd, ribBandCol),
      makeYRing(0, hipsY - 0.012 * h, 0.005 * h, 0.188 * hw, 0.122 * h, 10, wHemStd, jacketCol)
    );
  } else if (
    spec.jacketStyle === 'tshirt-cape' ||
    spec.jacketStyle === 'graphic-tshirt' ||
    spec.jacketStyle === 'long-sleeve-tee' ||
    spec.jacketStyle === 'rally-suit' ||
    spec.jacketStyle === 'mechanic-wearpack'
  ) {
    torsoRings.push(
      makeYRing(0, hipsY + 0.012 * h, 0.002 * h, 0.168 * ww, 0.106 * h, 10, wHemStd, jacketDark)
    );
  } else {
    torsoRings.push(
      makeYRing(0, hipsY - 0.035 * h, 0.003 * h, 0.18 * hw, 0.116 * h, 10, wHemStd, jacketDark)
    );
  }

  const chestVBoost = spec.buildType === 'athletic' ? 1.04 : 1.0;

  // Clean vertical flank trim on FIA Rally Suit ONLY (ZERO checkerboard horizontal rings!)
  const suitFlankColor =
    spec.jacketStyle === 'rally-suit'
      ? (i: number) => (i === 2 || i === 7 ? jacketAccent : jacketCol)
      : jacketCol;

  torsoRings.push(
    makeYRing(0, spineY + 0.015 * h, 0.004 * h, 0.172 * ww, 0.112 * h, 10, wWaist, suitFlankColor),
    // Mid-ribcage
    makeYRing(
      0,
      chestY + 0.035 * h,
      0.005 * h,
      0.188 * sw * chestVBoost,
      0.122 * h,
      10,
      wRibs,
      spec.jacketStyle === 'rally-suit' ? suitFlankColor : jacketLight,
      1.04,
      0.98
    ),
    // Armpit / Upper Pectoral width peak
    makeYRing(0, chestY + 0.116 * h, 0.002 * h, 0.194 * sw * chestVBoost, 0.116 * h, 10, wChestPure, jacketCol, 1.02, 0.98),
    // Smooth Convex Acromion Shoulder Slope (clean primary color — NO yellow horizontal ring!)
    makeYRing(0, chestY + 0.162 * h, -0.002 * h, 0.166 * sw * chestVBoost, 0.098 * h, 10, wChestPure, jacketCol),
    // Trapezius / Collar Base (`neckY - 0.012*h`)
    makeYRing(0, neckY - 0.012 * h, -0.005 * h, 0.082 * sw, 0.078 * h, 10, wChestPure, jacketDark)
  );

  mb.addLoft(torsoRings, true, true, 0.015);

  // ===========================================================================
  // GARMENT-SPECIFIC DETAILS: RALLY SUIT / HOODIE / GRAPHIC TEES / ZIPPERS!
  // ===========================================================================
  if (spec.jacketStyle === 'rally-suit') {
    // 1. Sleek FIA Nomex Waist Belt + Asymmetric Velcro Closure Tab
    mb.addLoft(
      [
        makeYRing(0, spineY - 0.008 * h, 0.005 * h, 0.175 * ww, 0.115 * h, 10, wWaist, jacketDark),
        makeYRing(0, spineY + 0.032 * h, 0.005 * h, 0.175 * ww, 0.115 * h, 10, wWaist, jacketDark),
      ],
      false,
      false,
      0.01
    );
    mb.addBox(
      new THREE.Vector3(0.025 * ww, spineY + 0.012 * h, 0.118 * h),
      new THREE.Vector3(0.075 * h, 0.034 * h, 0.010 * h),
      wWaist,
      jacketAccent
    );

    // 2. FIA Rescue Shoulder Epaulet Handles lying flat on top of shoulders!
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.128 * sw, chestY + 0.163 * h, 0.0),
        new THREE.Vector3(0.058 * h, 0.010 * h, 0.044 * h),
        wChestPure,
        jacketAccent,
        new THREE.Euler(0, 0, -s * 0.16)
      );
    }

    // 3. Neat Low-Profile FIA Mandarin Suit Collar + Front Velcro Tab (NO tall yellow neck tube!)
    mb.addLoft(
      [
        makeYRing(0, neckY - 0.014 * h, -0.006 * h, 0.076 * sw, 0.074 * h, 10, [[bIdx('Chest'), 0.7], [bIdx('Neck'), 0.3]], jacketDark),
        makeYRing(0, neckY + 0.008 * h, -0.006 * h, 0.072 * sw, 0.071 * h, 10, [[bIdx('Chest'), 0.45], [bIdx('Neck'), 0.55]], jacketCol),
      ],
      false,
      true,
      0.01
    );
    mb.addBox(
      new THREE.Vector3(0.014 * sw, neckY - 0.002 * h, 0.068 * h),
      new THREE.Vector3(0.042 * h, 0.020 * h, 0.010 * h),
      [[bIdx('Chest'), 0.6], [bIdx('Neck'), 0.4]],
      jacketAccent
    );
    if (spec.isPodiumSuit) {
      buildRallyRoleGarmentDetails(mb, spec, bindWorldPos);
    }
  } else if (
    spec.jacketStyle === 'marshall-vest' ||
    spec.jacketStyle === 'mechanic-wearpack'
  ) {
    buildRallyRoleGarmentDetails(mb, spec, bindWorldPos);
  } else if (spec.jacketStyle === 'pullover-hoodie') {
    // 1. Sculpted 3D Draped Fleece Hood resting behind neck & collar!
    const hoodInnerCol = tintHex(spec.jacketColor, 0.72);
    mb.addLoft(
      [
        makeYRing(0, neckY - 0.022 * h, -0.018 * h, 0.118 * sw, 0.106 * h, 10, wChestPure, jacketCol, 0.78, 1.28),
        makeYRing(0, neckY + 0.022 * h, -0.036 * h, 0.126 * sw, 0.116 * h, 10, [[bIdx('Chest'), 0.75], [bIdx('Neck'), 0.25]], jacketLight, 0.55, 1.38),
        makeYRing(0, neckY + 0.042 * h, -0.052 * h, 0.095 * sw, 0.088 * h, 10, [[bIdx('Chest'), 0.7], [bIdx('Neck'), 0.3]], hoodInnerCol, 0.35, 1.25),
      ],
      false,
      true,
      0.015
    );

    // 2. Two Hanging Hoodie Drawstrings + Metal Aglets on upper chest!
    const cordCol = new THREE.Color('#e2e8f0');
    for (const s of [-1, 1] as const) {
      mb.addBox(
        new THREE.Vector3(s * 0.034 * sw, chestY + 0.105 * h, 0.116 * h),
        new THREE.Vector3(0.007 * h, 0.105 * h, 0.007 * h),
        wChestPure,
        cordCol,
        new THREE.Euler(-0.14, 0, s * 0.03)
      );
      mb.addBox(
        new THREE.Vector3(s * 0.036 * sw, chestY + 0.052 * h, 0.123 * h),
        new THREE.Vector3(0.008 * h, 0.016 * h, 0.008 * h),
        wChestPure,
        jacketAccent
      );
    }

    // 3. Sculpted Trapezoid Kangaroo Pouch Pocket on lower hoodie front!
    const pocketCol = tintHex(spec.jacketColor, 0.90);
    mb.addBox(
      new THREE.Vector3(0, hipsY + 0.068 * h, 0.114 * h),
      new THREE.Vector3(0.205 * ww, 0.125 * h, 0.020 * h),
      wWaist,
      pocketCol,
      new THREE.Euler(0.04, 0, 0)
    );
  } else if (
    spec.jacketStyle === 'tshirt-cape' ||
    spec.jacketStyle === 'graphic-tshirt' ||
    spec.jacketStyle === 'long-sleeve-tee'
  ) {
    // Neat Ribbed Crew-Neck Collar Ring tailored to 15%-slimmer neck!
    const ringerCol =
      spec.jacketStyle === 'tshirt-cape' ? jacketDark : jacketAccent;
    mb.addLoft(
      [
        makeYRing(0, neckY - 0.015 * h, -0.005 * h, 0.072 * sw, 0.068 * h, 10, wChestPure, ringerCol),
        makeYRing(0, neckY - 0.001 * h, -0.005 * h, 0.058 * sw, 0.056 * h, 10, [[bIdx('Chest'), 0.6], [bIdx('Neck'), 0.4]], ringerCol),
      ],
      false,
      true,
      0.01
    );
  } else {
    // Windbreaker / Parka / Trench / Slicker Front Zipper & Jacket Collar
    if (spec.jacketStyle === 'belted-rain-trench') {
      mb.addLoft(
        [
          makeYRing(0, spineY - 0.01 * h, 0.004 * h, 0.178 * ww, 0.118 * h, 10, wWaist, jacketAccent),
          makeYRing(0, spineY + 0.038 * h, 0.004 * h, 0.178 * ww, 0.118 * h, 10, wWaist, jacketAccent),
        ],
        false,
        false,
        0.015
      );
      mb.addBox(
        new THREE.Vector3(0, spineY + 0.014 * h, 0.122 * h),
        new THREE.Vector3(0.042 * h, 0.052 * h, 0.016 * h),
        wWaist,
        new THREE.Color('#f8fafc')
      );
    } else if (spec.jacketStyle === 'press-photo-vest') {
      for (const s of [-1, 1]) {
        mb.addBox(
          new THREE.Vector3(s * 0.085 * sw, spineY + 0.05 * h, 0.118 * h),
          new THREE.Vector3(0.068 * h, 0.088 * h, 0.026 * h),
          wWaist,
          jacketDark
        );
      }
    }

    const zipBottomY = isLongCoat ? hipsY - 0.19 * h : hipsY - 0.025 * h;
    const zipTopY = neckY - 0.022 * h;
    const zipMidY = (zipBottomY + zipTopY) * 0.5;
    mb.addBox(
      new THREE.Vector3(0, zipMidY, 0.114 * h),
      new THREE.Vector3(
        spec.jacketStyle === 'storm-slicker' ? 0.032 * h : 0.015 * h,
        zipTopY - zipBottomY,
        0.010 * h
      ),
      wRibs,
      jacketAccent,
      new THREE.Euler(-0.08, 0, 0)
    );

    mb.addLoft(
      [
        makeYRing(0, neckY - 0.018 * h, -0.007 * h, 0.074 * sw, 0.072 * h, 10, [[bIdx('Chest'), 0.7], [bIdx('Neck'), 0.3]], jacketCol, 0.92, 1.08),
        makeYRing(0, neckY + 0.014 * h, -0.008 * h, 0.068 * sw, 0.068 * h, 10, [[bIdx('Chest'), 0.45], [bIdx('Neck'), 0.55]], jacketAccent, 0.9, 1.1),
      ],
      false,
      true,
      0.015
    );
  }

  // ===========================================================================
  // UNIQUE NON-CHECKERBOARD CUSTOM GRAPHIC MOTIFS FOR TEES & HOODIES!
  // ("tolong desain kaosnya jangan kek catur dan lebih unik corak nya")
  // ===========================================================================
  if (spec.shirtGraphic === 'sunset-rally-mountain') {
    // Retro Art-of-Rally 3-Band Sunset + Twin Snowy Mountain Peaks + Group B Silhouette!
    const gY = chestY + 0.068 * h;
    const gZ = 0.121 * h;
    const sunsetCols = ['#f59e0b', '#ea580c', '#dc2626'];
    sunsetCols.forEach((hex, idx) => {
      const wBar = (0.145 - Math.abs(idx - 1) * 0.022) * sw;
      mb.addBox(
        new THREE.Vector3(0, gY + (1 - idx) * 0.026 * h, gZ - idx * 0.001 * h),
        new THREE.Vector3(wBar, 0.020 * h, 0.005 * h),
        wRibs,
        new THREE.Color(hex),
        new THREE.Euler(-0.06, 0, 0)
      );
    });
    // Twin Navy Mountain Peaks + Crisp White Snow Cap
    const mPeak = new THREE.Vector3(-0.015 * sw, gY + 0.042 * h, gZ + 0.004 * h);
    const mLeft = new THREE.Vector3(-0.068 * sw, gY - 0.028 * h, gZ + 0.004 * h);
    const mRight = new THREE.Vector3(0.045 * sw, gY - 0.028 * h, gZ + 0.004 * h);
    const navyCol = new THREE.Color('#1e3a5f');
    mb.addTri(mPeak, mLeft, mRight, wRibs, wRibs, wRibs, navyCol, navyCol, navyCol, new THREE.Vector3(0, 0, 1));
    const mPeak2 = new THREE.Vector3(0.035 * sw, gY + 0.026 * h, gZ + 0.005 * h);
    const mLeft2 = new THREE.Vector3(-0.010 * sw, gY - 0.028 * h, gZ + 0.005 * h);
    const mRight2 = new THREE.Vector3(0.072 * sw, gY - 0.028 * h, gZ + 0.005 * h);
    mb.addTri(mPeak2, mLeft2, mRight2, wRibs, wRibs, wRibs, tintHex('#1e3a5f', 1.2), tintHex('#1e3a5f', 1.2), tintHex('#1e3a5f', 1.2), new THREE.Vector3(0, 0, 1));
  } else if (spec.shirtGraphic === 'stage-01-finland') {
    // Sleek Streetwear Diagonal Orange-and-White Speed Slash + Minimalist Stage Bar!
    const gY = chestY + 0.065 * h;
    const gZ = 0.122 * h;
    mb.addBox(
      new THREE.Vector3(-0.015 * sw, gY + 0.012 * h, gZ),
      new THREE.Vector3(0.145 * sw, 0.022 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#f97316'),
      new THREE.Euler(-0.06, 0, 0.28)
    );
    mb.addBox(
      new THREE.Vector3(0.015 * sw, gY - 0.016 * h, gZ + 0.001 * h),
      new THREE.Vector3(0.115 * sw, 0.012 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#f8fafc'),
      new THREE.Euler(-0.06, 0, 0.28)
    );
  } else if (spec.shirtGraphic === 'nordic-speed-crest') {
    // Sculpted Diamond Rally Club Crest + Twin Chevrons on Heather-Grey Hoodie!
    const gY = chestY + 0.068 * h;
    const gZ = 0.121 * h;
    mb.addBox(
      new THREE.Vector3(0, gY, gZ),
      new THREE.Vector3(0.088 * h, 0.088 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#1e3a8a'),
      new THREE.Euler(-0.06, 0, Math.PI * 0.25)
    );
    mb.addBox(
      new THREE.Vector3(0, gY, gZ + 0.003 * h),
      new THREE.Vector3(0.056 * h, 0.056 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#38bdf8'),
      new THREE.Euler(-0.06, 0, Math.PI * 0.25)
    );
    mb.addBox(
      new THREE.Vector3(0, gY, gZ + 0.005 * h),
      new THREE.Vector3(0.115 * sw, 0.016 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#f8fafc'),
      new THREE.Euler(-0.06, 0, 0)
    );
  } else if (spec.shirtGraphic === 'vintage-037-stripes') {
    // Iconic Asymmetric Motorsport Tricolor Diagonal Sash + Vintage Racing Plaque!
    const gY = chestY + 0.055 * h;
    const gZ = 0.120 * h;
    const sashColors = ['#1e3a8a', '#0284c7', '#be123c'];
    sashColors.forEach((hex, idx) => {
      mb.addBox(
        new THREE.Vector3((-0.032 + idx * 0.022) * sw, gY, gZ),
        new THREE.Vector3(0.018 * h, 0.165 * h, 0.005 * h),
        wRibs,
        new THREE.Color(hex),
        new THREE.Euler(-0.06, 0, -0.36)
      );
    });
    // Crisp White Vintage Door-Number Roundel/Plaque + Dark Border
    mb.addBox(
      new THREE.Vector3(0.015 * sw, gY + 0.008 * h, gZ + 0.003 * h),
      new THREE.Vector3(0.076 * h, 0.058 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#181b20'),
      new THREE.Euler(-0.06, 0, 0)
    );
    mb.addBox(
      new THREE.Vector3(0.015 * sw, gY + 0.008 * h, gZ + 0.005 * h),
      new THREE.Vector3(0.066 * h, 0.048 * h, 0.005 * h),
      wRibs,
      new THREE.Color('#ffffff'),
      new THREE.Euler(-0.06, 0, 0)
    );
  } else if (spec.shirtGraphic === 'suomi-lion-rally') {
    // Golden Vintage Rally Shield Emblem + Twin Wing Bars (#33)!
    const gY = chestY + 0.068 * h;
    const gZ = 0.121 * h;
    const goldCol = new THREE.Color('#f59e0b');
    const creamCol = new THREE.Color('#fef3c7');
    mb.addBox(
      new THREE.Vector3(0, gY, gZ),
      new THREE.Vector3(0.138 * sw, 0.016 * h, 0.005 * h),
      wRibs,
      creamCol,
      new THREE.Euler(-0.06, 0, 0)
    );
    mb.addBox(
      new THREE.Vector3(0, gY, gZ + 0.003 * h),
      new THREE.Vector3(0.068 * h, 0.072 * h, 0.005 * h),
      wRibs,
      goldCol,
      new THREE.Euler(-0.06, 0, 0)
    );
  }

  if (spec.hasChestLogo && !isCasualTeeOrHoodie) {
    mb.addBox(
      new THREE.Vector3(0.082 * sw, chestY + 0.095 * h, 0.118 * h),
      new THREE.Vector3(0.038 * h, 0.016 * h, 0.008 * h),
      wChestPure,
      new THREE.Color('#eef2f8'),
      new THREE.Euler(-0.08, 0.22, 0)
    );
  }

  // =========================================================
  // 3. TRUE SPHERICAL BALL-AND-SOCKET SHOULDERS & SLEEVES!
  // Clean solid/raglan sleeve tailoring — ZERO checkerboard bicep bands!
  // =========================================================
  const isShortSleeve =
    spec.jacketStyle === 'tshirt-cape' || spec.jacketStyle === 'graphic-tshirt';
  const baseSleeveHex =
    spec.sleeveContrastColor ??
    (spec.jacketStyle === 'elderly-vest-flannel' ||
    spec.jacketStyle === 'press-photo-vest'
      ? spec.jacketSecondaryColor
      : spec.jacketColor);

  const sleeveColor = new THREE.Color(baseSleeveHex);
  const sleeveLight = tintHex(baseSleeveHex, 1.04);
  const sleeveDark = tintHex(baseSleeveHex, 0.90);
  const cuffColor =
    spec.jacketStyle === 'pullover-hoodie' || spec.jacketStyle === 'long-sleeve-tee'
      ? tintHex(baseSleeveHex, 0.80)
      : jacketAccent;
  const bareSkinCol = new THREE.Color(spec.skinColor);

  for (const side of [1, -1] as const) {
    const upIdx = side === 1 ? bIdx('UpperArm_L') : bIdx('UpperArm_R');
    const loIdx = side === 1 ? bIdx('LowerArm_L') : bIdx('LowerArm_R');
    const hdIdx = side === 1 ? bIdx('Hand_L') : bIdx('Hand_R');

    const upPos = side === 1 ? bindWorldPos.UpperArm_L : bindWorldPos.UpperArm_R;
    const loPos = side === 1 ? bindWorldPos.LowerArm_L : bindWorldPos.LowerArm_R;
    const hdPos = side === 1 ? bindWorldPos.Hand_L : bindWorldPos.Hand_R;

    const wUpper: SkinWeights = [[upIdx, 1.0]];
    const wElbowPre: SkinWeights = [
      [upIdx, 0.78],
      [loIdx, 0.22],
    ];
    const wElbowCenter: SkinWeights = [
      [upIdx, 0.5],
      [loIdx, 0.5],
    ];
    const wElbowPost: SkinWeights = [
      [upIdx, 0.22],
      [loIdx, 0.78],
    ];
    const wLower: SkinWeights = [[loIdx, 1.0]];
    const wForearmTwist: SkinWeights = [
      [loIdx, 0.65],
      [hdIdx, 0.35],
    ];
    const wCuff: SkinWeights = [
      [loIdx, 0.42],
      [hdIdx, 0.58],
    ];

    const armThick =
      spec.gender === 'female'
        ? 0.89
        : spec.buildType === 'athletic'
        ? 1.04
        : 0.98;
    const armSegs = 8;
    const rCap = 0.057 * armThick * h;

    const xSphere0 = upPos.x - side * 0.048 * armThick * h;
    const xSphere1 = upPos.x - side * 0.028 * armThick * h;
    const xSphereEq = upPos.x;
    const xBicep = (upPos.x + loPos.x) * 0.52;
    const xElbPre = loPos.x - side * 0.036 * h;
    const xElbMid = loPos.x;
    const xElbPost = loPos.x + side * 0.036 * h;
    const xForearm = loPos.x + side * 0.118 * h;
    const xTwist = hdPos.x - side * 0.048 * h;
    const xWrist = hdPos.x;

    if (isShortSleeve) {
      const xSleevePreCuff = upPos.x + side * 0.120 * h;
      const xSleeveEnd = upPos.x + side * 0.138 * h;
      const ringerCuffCol =
        spec.jacketStyle === 'graphic-tshirt' ? jacketAccent : sleeveLight;
      const sleeveRings = [
        makeArmRing(xSphere0, upPos.y, 0, 0.025 * armThick * h, 0.025 * armThick * h, armSegs, wUpper, sleeveDark),
        makeArmRing(xSphere1, upPos.y, 0, 0.048 * armThick * h, 0.047 * armThick * h, armSegs, wUpper, sleeveColor),
        makeArmRing(xSphereEq, upPos.y, 0, rCap, rCap * 0.97, armSegs, wUpper, sleeveLight),
        makeArmRing(xSleevePreCuff, upPos.y, 0, 0.056 * armThick * h, 0.055 * armThick * h, armSegs, wUpper, sleeveColor),
        makeArmRing(xSleeveEnd, upPos.y, 0, 0.055 * armThick * h, 0.054 * armThick * h, armSegs, wUpper, ringerCuffCol),
      ];
      mb.addLoft(side === 1 ? sleeveRings : [...sleeveRings].reverse(), side === -1, false, 0.015);

      const bareRings = [
        makeArmRing(xSleeveEnd - side * 0.010 * h, upPos.y, 0, 0.050 * armThick * h, 0.049 * armThick * h, armSegs, wUpper, bareSkinCol),
        makeArmRing(xElbPre, loPos.y, 0, 0.048 * armThick * h, 0.047 * armThick * h, armSegs, wElbowPre, bareSkinCol),
        makeArmRing(xElbMid, loPos.y, -0.004 * h, 0.046 * armThick * h, 0.046 * armThick * h, armSegs, wElbowCenter, bareSkinCol),
        makeArmRing(xElbPost, loPos.y, 0, 0.047 * armThick * h, 0.047 * armThick * h, armSegs, wElbowPost, bareSkinCol),
        makeArmRing(xForearm, loPos.y, 0, 0.044 * armThick * h, 0.044 * armThick * h, armSegs, wLower, bareSkinCol),
        makeArmRing(xTwist, hdPos.y, 0, 0.038 * armThick * h, 0.039 * armThick * h, armSegs, wForearmTwist, bareSkinCol),
        makeArmRing(xWrist, hdPos.y, 0, 0.034 * armThick * h, 0.036 * armThick * h, armSegs, wCuff, bareSkinCol),
      ];
      mb.addLoft(side === 1 ? bareRings : [...bareRings].reverse(), false, true, 0.015);
    } else {
      const fullRings = [
        makeArmRing(xSphere0, upPos.y, 0, 0.025 * armThick * h, 0.025 * armThick * h, armSegs, wUpper, sleeveDark),
        makeArmRing(xSphere1, upPos.y, 0, 0.048 * armThick * h, 0.047 * armThick * h, armSegs, wUpper, sleeveColor),
        makeArmRing(xSphereEq, upPos.y, 0, rCap, rCap * 0.97, armSegs, wUpper, sleeveLight),
        makeArmRing(xBicep, upPos.y, 0, 0.056 * armThick * h, 0.056 * armThick * h, armSegs, wUpper, sleeveColor),
        makeArmRing(xElbPre, loPos.y, 0, 0.054 * armThick * h, 0.054 * armThick * h, armSegs, wElbowPre, sleeveDark),
        makeArmRing(xElbMid, loPos.y, -0.004 * h, 0.053 * armThick * h, 0.054 * armThick * h, armSegs, wElbowCenter, sleeveDark),
        makeArmRing(xElbPost, loPos.y, 0, 0.052 * armThick * h, 0.053 * armThick * h, armSegs, wElbowPost, sleeveColor),
        makeArmRing(xForearm, loPos.y, 0, 0.049 * armThick * h, 0.049 * armThick * h, armSegs, wLower, sleeveLight),
        makeArmRing(xTwist, hdPos.y, 0, 0.045 * armThick * h, 0.046 * armThick * h, armSegs, wForearmTwist, sleeveColor),
        makeArmRing(xWrist, hdPos.y, 0, 0.041 * armThick * h, 0.043 * armThick * h, armSegs, wCuff, cuffColor),
      ];
      mb.addLoft(
        side === 1 ? fullRings : [...fullRings].reverse(),
        side === -1,
        side === 1,
        0.015
      );
    }

    const effectiveHandShape: HandShape =
      spec.props.includes('pacenotes-book') ||
      (side === 1 && spec.props.includes('dslr-flash-camera'))
        ? 'open'
        : side === 1
        ? spec.leftHandShape
        : spec.rightHandShape;

    if (!options?.omitGloves) {
      buildHand(
        mb,
        hdPos,
        side,
        hdIdx,
        loIdx,
        spec.gloveColor ?? spec.skinColor,
        effectiveHandShape,
        h,
        !!spec.gloveColor
      );
    }
  }
  } // end if (!options?.onlyHead)

  // =========================================================
  // 4. HEAD, HELMETS, BALACLAVA & HEADWEAR
  // =========================================================
  if (!options?.omitHead) {
    buildHeadAndHeadwear(mb, spec, bindWorldPos.Neck, bindWorldPos.Head);
  }

  // =========================================================
  // 5. PROPS, HARNESS, PACENOTES & PONCHO
  // =========================================================
  if (!options?.onlyHead) {
    buildPropsAndAccessories(mb, ponchoBuilder, spec, bindWorldPos);
  }

  // =========================================================
  // 6. ASSEMBLE SKINNED MESH + CHAIR / BUCKET SEAT + RAGDOLL
  // =========================================================
  const bodyGeo = mb.buildGeometry();
  const bodyMat = getSpectatorBodyMaterial();

  const rootGroup = new THREE.Group();
  rootGroup.name = `Spectator_${spec.code}`;

  const armatureGroup = new THREE.Group();
  armatureGroup.name = `Armature_${spec.code}`;
  rootGroup.add(armatureGroup);

  const skinnedMesh = new THREE.SkinnedMesh(bodyGeo, bodyMat);
  skinnedMesh.name = `Mesh_${spec.code}`;
  skinnedMesh.castShadow = true;
  skinnedMesh.receiveShadow = true;
  skinnedMesh.frustumCulled = false;

  armatureGroup.add(boneMap.Root);
  armatureGroup.add(skinnedMesh);

  let ponchoMesh: THREE.SkinnedMesh | undefined;
  if (ponchoBuilder) {
    const ponchoGeo = ponchoBuilder.buildGeometry();
    ponchoMesh = new THREE.SkinnedMesh(ponchoGeo, getSpectatorPonchoMaterial());
    ponchoMesh.name = `Poncho_${spec.code}`;
    ponchoMesh.frustumCulled = false;
    ponchoMesh.renderOrder = 2;
    armatureGroup.add(ponchoMesh);
  }

  let chairGroup: THREE.Group | undefined;
  let steeringWheelPivot: THREE.Group | undefined;
  let handbrakePivot: THREE.Group | undefined;
  let shifterPivot: THREE.Group | undefined;

  if (spec.props.includes('folding-chair')) {
    chairGroup = buildFoldingChairGroup(h);
    rootGroup.add(chairGroup);
  } else if (spec.props.includes('rally-bucket-seat')) {
    const built = buildRallyBucketSeatAndControls(spec, options);
    chairGroup = built.seatGroup;
    steeringWheelPivot = built.steeringWheelPivot;
    handbrakePivot = built.handbrakePivot;
    shifterPivot = built.shifterPivot;
    rootGroup.add(chairGroup);
  }

  let flashAnchor: THREE.Object3D | undefined;
  if (spec.props.includes('dslr-flash-camera')) {
    flashAnchor = new THREE.Object3D();
    flashAnchor.name = 'CameraFlashEmitter';
    flashAnchor.position.set(-0.088 * h, -0.092 * h, 0.092 * h);
    boneMap.Hand_R.add(flashAnchor);
  }

  const liveRoleAnchors = attachRallyRoleLiveAnchors(spec, boneMap);

  rootGroup.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  skinnedMesh.bind(skeleton, skinnedMesh.matrixWorld);
  if (ponchoMesh) {
    ponchoMesh.bind(skeleton, ponchoMesh.matrixWorld);
  }

  if (!options?.omitContactShadow) {
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.76 * h, 0.62 * h),
      new THREE.MeshBasicMaterial({
        map: getContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.82,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.002;
    shadowPlane.name = `__ContactShadow_${spec.code}`;
    shadowPlane.userData.excludeFromExport = true;
    rootGroup.add(shadowPlane);
  }

  const posAttr = bodyGeo.getAttribute('position');
  const ponchoTris = ponchoMesh
    ? ponchoMesh.geometry.getAttribute('position').count / 3
    : 0;
  const triangleCount = Math.round(posAttr.count / 3 + ponchoTris);
  const vertexCount =
    posAttr.count +
    (ponchoMesh ? ponchoMesh.geometry.getAttribute('position').count : 0);

  const ragdollBones = {} as Record<BoneName, RagdollBoneState>;
  for (const name of BONE_NAMES) {
    ragdollBones[name] = {
      currentQuat: new THREE.Quaternion(),
      angVel: new THREE.Vector3(),
    };
  }

  const physics: CharacterPhysicsState = {
    initialized: false,
    bones: ragdollBones,
    hipsPos: new THREE.Vector3(0, 0.93 * h, 0),
    hipsVel: new THREE.Vector3(),
    walkOffsetZ: 0,
    walkVelZ: 0,
    walkOffsetX: 0,
    stepPhase: spec.id * 1.37,
    externalWindImpulse: new THREE.Vector3(),
    flashCooldown: 0,
    steerAngle: 0,
    handbrakePull: 0,
    shifterPull: 0,
  };

  return {
    spec,
    rootGroup,
    armatureGroup,
    chairGroup,
    steeringWheelPivot,
    handbrakePivot,
    shifterPivot,
    flashAnchor,
    ...liveRoleAnchors,
    skinnedMesh,
    ponchoMesh,
    skeleton,
    bones,
    boneMap,
    bindPositions: bindWorldPos,
    refQuats: {},
    idleQuats: {},
    physics,
    triangleCount,
    vertexCount,
  };
}
