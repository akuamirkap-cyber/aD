import * as THREE from 'three';
import { lerp, mulberry32 } from '../ouninWorld/math';
import type { ColliderWorld } from '../colliders';
import type { Zone } from '../finland';
import {
  buildCompositionBillboardQuad,
  createCompositionBillboardMatPair,
  getCompositionAssets,
} from './assets';
import { COMP_V2_SECTORS } from './sectors';
import {
  COMP_FENCE_H,
  COMP_FENCE_STEP,
  CompositionStage,
} from './stage';
import {
  getBakedSpectator,
  getBakedSpectatorMaterial,
  getCrowdRosterPool,
} from '../peopleRallyBridge';

export interface CompBillboardEntry {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  r: number;
  g: number;
  b: number;
}

export interface CompositionWorldController {
  updateCam(cam: THREE.Vector3): void;
  setSnow(on: boolean): void;
  setNight(on: boolean): void;
  setLegacyMode(legacy: boolean): void;
}

const BUSH_ASPECT = 1.5;
const clearance = (h: number) => 0.85 + h * BUSH_ASPECT * 0.5 * 0.72;

export function buildCompositionWorldMeshes(
  stage: CompositionStage,
  group: THREE.Group,
  aniso: number,
  uTime: { value: number },
  colliders?: ColliderWorld,
  crowdZonesOut?: Zone[],
): CompositionWorldController {
  if (stage.winterMode) {
    return buildWinterCompositionWorldMeshes(stage, group, aniso, uTime, colliders, crowdZonesOut);
  }
  return buildForestCompositionWorldMeshes(stage, group, aniso, uTime, colliders);
}

/* ============================================================================
 * 1. FOREST COMPOSITION MODE (realistic-plant-scene-composition (1).zip)
 * ============================================================================ */
function buildForestCompositionWorldMeshes(
  stage: CompositionStage,
  group: THREE.Group,
  aniso: number,
  uTime: { value: number },
  colliders?: ColliderWorld,
): CompositionWorldController {
  void aniso;
  const assets = getCompositionAssets();
  const rnd = mulberry32(stage.seed);
  const wScale = stage.roadWidthScale;
  const rh = stage.roadHalfWidth;
  const fenceD = -(rh + 7.0);
  const fenceClear = 1.7;

  const N = stage.n;
  const step = 2;
  const rows = Math.floor(N / step);

  const rutD = 1.5 * wScale;
  const posOffs = [
    0,
    0.55 * wScale,
    1.05 * wScale,
    rutD,
    2.1 * wScale,
    3.0 * wScale,
    rh - 0.5,
    rh,
    rh + 0.45,
    rh + 1.2,
    rh + 2.4,
    rh + 4.4,
    rh + 7.0,
    rh + 10.2,
    rh + 14.0,
    19.5,
    25.5,
    33,
    43,
    56,
    72,
    92,
    114,
  ];
  const dOffs: number[] = [];
  for (let i = posOffs.length - 1; i > 0; i--) dOffs.push(-posOffs[i]);
  dOffs.push(...posOffs);

  const M = dOffs.length;
  const vCount = (rows + 1) * M;
  const pos = new Float32Array(vCount * 3);
  const roadDAttr = new Float32Array(vCount);
  const tmp = new THREE.Vector3();

  const evalVertex = (s: number, zipD: number, applySkirtClamp: boolean, out = tmp): THREE.Vector3 => {
    const sw = stage.wrapS(s);
    const f = sw / stage.ds;
    const i0 = Math.floor(f) % N;
    const i1 = (i0 + 1) % N;
    const t = f - Math.floor(f);

    const cx = lerp(stage.px[i0], stage.px[i1], t);
    const cz = lerp(stage.pz[i0], stage.pz[i1], t);
    const rx = -(stage.nx[i0] + (stage.nx[i1] - stage.nx[i0]) * t);
    const rz = -(stage.nz[i0] + (stage.nz[i1] - stage.nz[i0]) * t);
    const rl = Math.hypot(rx, rz) || 1;
    const rux = rx / rl;
    const ruz = rz / rl;

    let dGeom = zipD;
    if (applySkirtClamp && Math.abs(zipD) > 16) {
      const kap = stage.kappa[i0] + (stage.kappa[i1] - stage.kappa[i0]) * t;
      const eSign = -Math.sign(zipD);
      const turnInto = kap * eSign;
      if (turnInto > 1e-4) {
        const maxSafe = 0.82 / turnInto;
        if (Math.abs(zipD) > maxSafe && maxSafe > 16) {
          dGeom = Math.sign(zipD) * (maxSafe + (Math.abs(zipD) - maxSafe) * 0.08);
        }
      }
    }

    const h = stage.heightAtSL(sw, -zipD);
    out.set(cx + rux * dGeom, h, cz + ruz * dGeom);
    return out;
  };

  for (let r = 0; r <= rows; r++) {
    const isWrap = r === rows;
    const s = isWrap ? 0 : r * step * stage.ds;
    for (let j = 0; j < M; j++) {
      const d = dOffs[j];
      evalVertex(s, d, true, tmp);
      let y = tmp.y;
      if (Math.abs(d) > 85) {
        y -= (Math.abs(d) - 85) * 0.18;
      }
      const k = r * M + j;
      pos[k * 3] = tmp.x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = tmp.z;
      roadDAttr[k] = d;
    }
  }

  const idx = new Uint32Array(rows * (M - 1) * 6);
  let q = 0;
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < M - 1; j++) {
      const a = r * M + j;
      const b = a + 1;
      const c = a + M;
      const d = c + 1;
      idx[q++] = a;
      idx[q++] = b;
      idx[q++] = c;
      idx[q++] = b;
      idx[q++] = d;
      idx[q++] = c;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRoadD', new THREE.BufferAttribute(roadDAttr, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const uSnowMix = { value: 0.0 };
  const uNightMix = { value: 0.0 };
  const uZipVer = { value: 1.0 };
  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
  });
  terrainMat.onBeforeCompile = (sh) => {
    sh.uniforms.tDirt = { value: assets.dirtTex };
    sh.uniforms.tGrass = { value: assets.grassTex };
    sh.uniforms.tNoise = { value: assets.noiseTex };
    sh.uniforms.uRoadHalf = { value: rh };
    sh.uniforms.uRoadScale = { value: wScale };
    sh.uniforms.uSnowMix = uSnowMix;
    sh.uniforms.uNightMix = uNightMix;
    sh.uniforms.uZipVer = uZipVer;

    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aRoadD;
        varying float vRoadD;
        varying vec3 vWPos;
        varying vec3 vWNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRoadD = aRoadD;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tDirt;
        uniform sampler2D tGrass;
        uniform sampler2D tNoise;
        uniform float uRoadHalf;
        uniform float uRoadScale;
        uniform float uSnowMix;
        uniform float uNightMix;
        uniform float uZipVer;
        varying float vRoadD;
        varying vec3 vWPos;
        varying vec3 vWNorm;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float ad = abs(vRoadD);
        float roadMix = 1.0 - smoothstep(uRoadHalf - 0.32, uRoadHalf + 0.55, ad);

        float steep = clamp((abs(vWNorm.x) + abs(vWNorm.z)) * 0.95 - 0.18, 0.0, 1.0);
        float vCoordD = mix(vWPos.z, vWPos.y * 1.35 + vWPos.x * 0.25, steep);
        float vCoordG = mix(vWPos.z, vWPos.y * 1.15 + vWPos.x * 0.20, steep);

        vec3 dTex = texture2D(tDirt, vec2(vWPos.x, vCoordD) / 9.2).rgb;
        vec3 gTex = texture2D(tGrass, vec2(vWPos.x, vCoordG) / 7.4).rgb;

        vec3 nzMacro = texture2D(tNoise, vWPos.xz * 0.015).rgb;
        gTex *= mix(0.84, 1.12, nzMacro.r);

        float rutCenter = 1.5 * uRoadScale;
        float rutSig = max(0.32, 0.72 * uRoadScale);
        float rutU = (ad - rutCenter) / rutSig;
        float rut = exp(-(rutU * rutU));
        dTex *= 1.0 - mix(0.18, 0.16, uZipVer) * rut * roadMix;
        dTex *= mix(0.92, 1.06, nzMacro.b);

        vec3 groundCol = mix(gTex, dTex, roadMix);

        float offMask = 1.0 - roadMix;
        groundCol *= 1.0 - (mix(0.26, 0.30, uZipVer) * nzMacro.r * offMask + 0.05 * nzMacro.r * roadMix);

        if (uSnowMix > 0.01) {
          vec3 snowRoad = vec3(0.76, 0.81, 0.87) * (0.92 + 0.08 * nzMacro.b);
          vec3 snowBank = vec3(0.88, 0.92, 0.96);
          vec3 snowTarget = mix(snowBank, snowRoad, roadMix);
          groundCol = mix(groundCol, snowTarget, uSnowMix * (0.68 + 0.28 * offMask));
        }

        diffuseColor.rgb = groundCol;`,
      );
  };
  terrainMat.customProgramCacheKey = () => 'comp_unified_ground_v1';

  const groundMesh = new THREE.Mesh(geo, terrainMat);
  groundMesh.receiveShadow = true;
  groundMesh.castShadow = false;
  groundMesh.renderOrder = 0;
  groundMesh.frustumCulled = false;
  group.add(groundMesh);

  /* ---------------- 2. Real 3D Fence Posts + 3-Strand Wire Along Left Cutting ---------------- */
  const postPositions: THREE.Vector3[] = [];
  const wireMid: THREE.Vector3[] = [];
  const wireDir: THREE.Vector3[] = [];
  const wireLen: number[] = [];

  for (let s = 0; s < stage.length - COMP_FENCE_STEP * 0.5; s += COMP_FENCE_STEP) {
    evalVertex(s, fenceD, false, tmp);
    const pVec = tmp.clone();
    postPositions.push(pVec);
    if (colliders) colliders.addCircle(pVec.x, pVec.z, 0.24);
  }

  const postGeo = new THREE.BoxGeometry(0.14, COMP_FENCE_H, 0.14);
  postGeo.translate(0, COMP_FENCE_H * 0.5 - 0.12, 0);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x4b3d2b, roughness: 0.95, metalness: 0.0 });
  const postIm = new THREE.InstancedMesh(postGeo, postMat, postPositions.length);
  const m4 = new THREE.Matrix4();
  const qRot = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const vScale = new THREE.Vector3(1, 1, 1);

  for (let i = 0; i < postPositions.length; i++) {
    const p0 = postPositions[i];
    const lean = Math.sin(i * 0.73) * 0.035;
    euler.set(lean, rnd() * Math.PI, Math.cos(i * 0.41) * 0.03);
    qRot.setFromEuler(euler);
    m4.compose(p0, qRot, vScale);
    postIm.setMatrixAt(i, m4);
  }
  postIm.instanceMatrix.needsUpdate = true;
  postIm.castShadow = true;
  postIm.receiveShadow = true;
  postIm.computeBoundingSphere();
  group.add(postIm);

  const wireHeights = [1.44, 1.04, 0.62];
  for (let i = 0; i < postPositions.length; i++) {
    const a = postPositions[i];
    const b = postPositions[(i + 1) % postPositions.length];
    if (a.distanceToSquared(b) > 250) continue;
    for (const hOff of wireHeights) {
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5 + hOff - 0.08;
      const mz = (a.z + b.z) * 0.5;
      const pStart = new THREE.Vector3(a.x, a.y + hOff, a.z);
      const pMid = new THREE.Vector3(mx, my, mz);
      const pEnd = new THREE.Vector3(b.x, b.y + hOff, b.z);
      for (const [u, v] of [
        [pStart, pMid],
        [pMid, pEnd],
      ]) {
        const diff = new THREE.Vector3().subVectors(v, u);
        const len = diff.length();
        if (len < 0.05) continue;
        wireMid.push(new THREE.Vector3().addVectors(u, v).multiplyScalar(0.5));
        wireDir.push(diff.normalize());
        wireLen.push(len);
      }
    }
  }
  if (wireMid.length > 0) {
    const wireGeo = new THREE.BoxGeometry(0.022, 0.022, 1.0);
    const wireMat = new THREE.MeshLambertMaterial({ color: 0x52483b });
    const wireIm = new THREE.InstancedMesh(wireGeo, wireMat, wireMid.length);
    const zAxis = new THREE.Vector3(0, 0, 1);
    for (let i = 0; i < wireMid.length; i++) {
      qRot.setFromUnitVectors(zAxis, wireDir[i]);
      vScale.set(1, 1, wireLen[i]);
      m4.compose(wireMid[i], qRot, vScale);
      wireIm.setMatrixAt(i, m4);
    }
    wireIm.instanceMatrix.needsUpdate = true;
    wireIm.computeBoundingSphere();
    group.add(wireIm);
  }

  /* ---------------- 3. Photorealistic Photo-Cutout Flora ---------------- */
  const uCam = { value: new THREE.Vector3() };
  const broadMats = createCompositionBillboardMatPair(
    assets.broadleaf.tex,
    '#ffffff',
    0.34,
    uCam,
    uTime,
    0.012,
    true,
    'comp_broad',
  );
  const pineMats = createCompositionBillboardMatPair(
    assets.pine.tex,
    '#f6ffe6',
    0.42,
    uCam,
    uTime,
    0.010,
    true,
    'comp_pine',
  );
  const bushMats = createCompositionBillboardMatPair(
    assets.bush.tex,
    '#fbfff0',
    0.48,
    uCam,
    uTime,
    0.018,
    true,
    'comp_bush',
  );

  const broads: CompBillboardEntry[] = [];
  const pines: CompBillboardEntry[] = [];
  const bushes: CompBillboardEntry[] = [];

  const pushBillboard = (
    list: CompBillboardEntry[],
    s: number,
    zipD: number,
    h: number,
    aspectJitter: number,
    shade: number,
    sink: number,
    addCollRad = 0,
  ) => {
    let dUse = zipD;
    if (list === bushes && dUse < 0 && Math.abs(dUse - fenceD) < fenceClear) {
      dUse = fenceD - fenceClear - rnd() * 2.2;
    }
    evalVertex(s, dUse, true, tmp);
    const warm = rnd() * 0.08;
    list.push({
      x: tmp.x,
      y: tmp.y - sink * h,
      z: tmp.z,
      w: h * aspectJitter,
      h,
      r: shade * (0.98 + warm),
      g: shade * (1.0 + warm * 0.5),
      b: shade * 0.92,
    });
    if (addCollRad > 0 && colliders && Math.abs(dUse) < 18) {
      colliders.addCircle(tmp.x, tmp.z, addCollRad);
    }
  };

  const L = stage.length;

  for (let s = 0; s < L; s += 1.15) {
    for (const side of [-1, 1]) {
      if (rnd() < 0.94) {
        const h = 0.85 + rnd() * 1.35;
        const d = side * (rh + clearance(h) + rnd() * rnd() * 3.6);
        pushBillboard(bushes, s + rnd(), d, h, 0.9 + rnd() * 0.25, 0.88 + rnd() * 0.24, 0.06);
      }
    }
  }

  for (let s = 0; s < L; s += 1.6) {
    for (let j = 0; j < 3; j++) {
      const h = 1.1 + rnd() * 1.6;
      const d = -(rh + clearance(h) + Math.pow(rnd(), 0.85) * 15);
      pushBillboard(bushes, s + rnd() * 1.6, d, h, 0.9 + rnd() * 0.25, 0.86 + rnd() * 0.26, 0.06);
    }
    const hR = 0.95 + rnd() * 1.5;
    const dR = rh + clearance(hR) + Math.pow(rnd(), 0.9) * 8;
    pushBillboard(bushes, s + rnd() * 1.6, dR, hR, 0.9 + rnd() * 0.25, 0.88 + rnd() * 0.24, 0.06);
  }

  for (let s = 0; s < L; s += 2.6) {
    for (let j = 0; j < 4; j++) {
      const d = rh + 6.8 + Math.pow(rnd(), 1.55) * 52;
      const isPine = rnd() < 0.68;
      const h = isPine ? 12 + rnd() * 9 : 10 + rnd() * 8;
      pushBillboard(
        isPine ? pines : broads,
        s + rnd() * 2.6,
        d,
        h,
        0.88 + rnd() * 0.28,
        0.86 + rnd() * 0.28,
        0.015,
        d < rh + 14 ? 0.35 : 0,
      );
    }
  }

  for (let s = 0; s < L; s += 3.2) {
    for (let j = 0; j < 3; j++) {
      const d = -(rh + 10.5 + Math.pow(rnd(), 1.55) * 50);
      const isPine = rnd() < 0.42;
      const h = isPine ? 13 + rnd() * 9 : 12 + rnd() * 9;
      pushBillboard(
        isPine ? pines : broads,
        s + rnd() * 3.2,
        d,
        h,
        0.88 + rnd() * 0.28,
        0.85 + rnd() * 0.28,
        0.015,
        0,
      );
    }
  }

  pushBillboard(broads, 62, -(rh + 6.2), 21, 1.0, 0.98, 0.02, 0.45);
  for (let s = 145; s < L; s += 165) {
    const d = -(rh + 5.5 + rnd() * 3.2);
    pushBillboard(broads, s + rnd() * 26, d, 20 + rnd() * 6, 0.95 + rnd() * 0.16, 0.95, 0.02, 0.45);
  }

  spawnInstancedBillboards(group, assets.broadleaf.aspect, broadMats, broads, true);
  spawnInstancedBillboards(group, assets.pine.aspect, pineMats, pines, true);
  spawnInstancedBillboards(group, assets.bush.aspect, bushMats, bushes, true);

  /* ---------------- 4. Panoramic Distant Treeline Backdrop Ring ---------------- */
  const ringR = 540;
  const ringCenterX = (stage.bounds.minX + stage.bounds.maxX) * 0.5;
  const ringCenterZ = (stage.bounds.minZ + stage.bounds.maxZ) * 0.5;
  const ringSegs = 64;
  const treeH = 56;
  const treeGeo = new THREE.CylinderGeometry(ringR, ringR, treeH, ringSegs, 1, true);
  treeGeo.scale(-1, 1, 1);
  const uvAttr = treeGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setX(i, uvAttr.getX(i) * 8);
  }
  const treelineMat = new THREE.MeshBasicMaterial({
    map: assets.treeline.tex,
    transparent: true,
    alphaTest: 0.08,
    opacity: 0.62,
    color: '#dce6eb',
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: true,
  });
  const treelineMesh = new THREE.Mesh(treeGeo, treelineMat);
  treelineMesh.position.set(ringCenterX, 4 + treeH * 0.42, ringCenterZ);
  treelineMesh.renderOrder = -1;
  group.add(treelineMesh);

  let curLegacy = false;
  let curSnow = false;
  let curNight = false;

  const syncVisuals = () => {
    uZipVer.value = curLegacy ? 0.0 : 1.0;
    uSnowMix.value = curSnow ? 1.0 : 0.0;
    uNightMix.value = curNight ? 1.0 : 0.0;

    const envGround = !curLegacy && !curNight ? 0.0 : 1.0;
    terrainMat.envMapIntensity = envGround;
    postMat.envMapIntensity = envGround;

    broadMats.mat.color.set(curSnow ? '#e2ecf5' : '#ffffff');
    pineMats.mat.color.set(curSnow ? '#dce9f2' : '#f6ffe6');
    bushMats.mat.color.set(curSnow ? '#dfe9f3' : '#fbfff0');

    const wantAlpha = curNight || curLegacy ? 0.35 : 0.08;
    const wantOp = curNight || curLegacy ? 1.0 : 0.62;
    if (treelineMat.alphaTest !== wantAlpha) {
      treelineMat.alphaTest = wantAlpha;
      treelineMat.needsUpdate = true;
    }
    treelineMat.opacity = wantOp;
    treelineMat.color.set(
      curNight ? '#202b40' : curSnow ? '#c9d7e6' : curLegacy ? '#ffffff' : '#dce6eb',
    );
  };
  syncVisuals();

  return {
    updateCam(cam: THREE.Vector3) {
      uCam.value.copy(cam);
    },
    setSnow(on: boolean) {
      curSnow = on;
      syncVisuals();
    },
    setNight(on: boolean) {
      curNight = on;
      syncVisuals();
    },
    setLegacyMode(legacy: boolean) {
      curLegacy = legacy;
      syncVisuals();
    },
  };
}

/* ============================================================================
 * 2. WINTER / ALPINE SNOW MODE (realistic-plant-scene-composition (2).zip)
 * ============================================================================ */
function buildWinterCompositionWorldMeshes(
  stage: CompositionStage,
  group: THREE.Group,
  aniso: number,
  uTime: { value: number },
  colliders?: ColliderWorld,
  crowdZonesOut?: Zone[],
): CompositionWorldController {
  void aniso;
  const assets = getCompositionAssets();
  const wPack = assets.winter;
  const rnd = mulberry32(stage.seed + 2026);
  const wScale = stage.roadWidthScale;
  const rh = stage.roadHalfWidth;
  const wallOff = stage.wallOff;

  const N = stage.n;
  const step = 2;
  const rows = Math.floor(N / step);

  // Dense cross-section including razor-crisp wall band samples [wallOff-0.34..wallOff+0.34]
  const rutD = 1.55 * wScale;
  const posOffs = [
    0,
    0.55 * wScale,
    1.05 * wScale,
    rutD,
    2.15 * wScale,
    3.0 * wScale,
    Math.max(0.5, rh - 0.78),
    Math.max(0.6, rh - 0.56),
    rh - 0.14,
    rh,
    rh + 0.55,
    rh + 1.15,
    rh + 1.65,
    wallOff - 0.34,
    wallOff - 0.14,
    wallOff,
    wallOff + 0.14,
    wallOff + 0.34,
    rh + 3.8,
    rh + 6.5,
    rh + 10.2,
    rh + 14.5,
    19.5,
    25.5,
    33,
    43,
    56,
    72,
    92,
    114,
  ].sort((a, b) => a - b);

  // Deduplicate nearly-identical offsets
  const cleanPos: number[] = [];
  for (const v of posOffs) {
    if (cleanPos.length === 0 || v - cleanPos[cleanPos.length - 1] > 0.04) cleanPos.push(v);
  }
  const dOffs: number[] = [];
  for (let i = cleanPos.length - 1; i > 0; i--) dOffs.push(-cleanPos[i]);
  dOffs.push(...cleanPos);

  const M = dOffs.length;
  const vCount = (rows + 1) * M;
  const pos = new Float32Array(vCount * 3);
  const roadDAttr = new Float32Array(vCount);
  const wallInfoAttr = new Float32Array(vCount * 3);
  const wallRiseAttr = new Float32Array(vCount);
  const linesSAttr = new Float32Array(vCount * 2);
  const tmp = new THREE.Vector3();

  const evalVertex = (
    s: number,
    zipD: number,
    applySkirtClamp: boolean,
    out = tmp,
  ): { pos: THREE.Vector3; tx: number; tz: number; rux: number; ruz: number } => {
    const sw = stage.wrapS(s);
    const f = sw / stage.ds;
    const i0 = Math.floor(f) % N;
    const i1 = (i0 + 1) % N;
    const t = f - Math.floor(f);

    const cx = lerp(stage.px[i0], stage.px[i1], t);
    const cz = lerp(stage.pz[i0], stage.pz[i1], t);
    const tx = stage.tx[i0] + (stage.tx[i1] - stage.tx[i0]) * t;
    const tz = stage.tz[i0] + (stage.tz[i1] - stage.tz[i0]) * t;
    const tl = Math.hypot(tx, tz) || 1;
    const rx = -(stage.nx[i0] + (stage.nx[i1] - stage.nx[i0]) * t);
    const rz = -(stage.nz[i0] + (stage.nz[i1] - stage.nz[i0]) * t);
    const rl = Math.hypot(rx, rz) || 1;
    const rux = rx / rl;
    const ruz = rz / rl;

    let dGeom = zipD;
    if (applySkirtClamp && Math.abs(zipD) > 16) {
      const kap = stage.kappa[i0] + (stage.kappa[i1] - stage.kappa[i0]) * t;
      const eSign = -Math.sign(zipD);
      const turnInto = kap * eSign;
      if (turnInto > 1e-4) {
        const maxSafe = 0.82 / turnInto;
        if (Math.abs(zipD) > maxSafe && maxSafe > 16) {
          dGeom = Math.sign(zipD) * (maxSafe + (Math.abs(zipD) - maxSafe) * 0.08);
        }
      }
    }

    const h = stage.heightAtSL(sw, -zipD);
    out.set(cx + rux * dGeom, h, cz + ruz * dGeom);
    return { pos: out, tx: tx / tl, tz: tz / tl, rux, ruz };
  };

  for (let r = 0; r <= rows; r++) {
    const isWrap = r === rows;
    const s = isWrap ? 0 : r * step * stage.ds;
    const prof = stage.sampleProfile(s);
    for (let j = 0; j < M; j++) {
      const d = dOffs[j];
      evalVertex(s, d, true, tmp);
      let y = tmp.y;
      if (Math.abs(d) > 85) {
        y -= (Math.abs(d) - 85) * 0.18;
      }
      const k = r * M + j;
      pos[k * 3] = tmp.x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = tmp.z;
      roadDAttr[k] = d;
      wallInfoAttr[k * 3] = prof.wallSide;
      wallInfoAttr[k * 3 + 1] = prof.wallH;
      wallInfoAttr[k * 3 + 2] = prof.wallKind;
      wallRiseAttr[k] = stage.wallRise(d, s);
      linesSAttr[k * 2] = prof.lines;
      linesSAttr[k * 2 + 1] = s;
    }
  }

  const idx = new Uint32Array(rows * (M - 1) * 6);
  let q = 0;
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < M - 1; j++) {
      const a = r * M + j;
      const b = a + 1;
      const c = a + M;
      const d = c + 1;
      idx[q++] = a;
      idx[q++] = b;
      idx[q++] = c;
      idx[q++] = b;
      idx[q++] = d;
      idx[q++] = c;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRoadD', new THREE.BufferAttribute(roadDAttr, 1));
  geo.setAttribute('aWallInfo', new THREE.BufferAttribute(wallInfoAttr, 3));
  geo.setAttribute('aWallRise', new THREE.BufferAttribute(wallRiseAttr, 1));
  geo.setAttribute('aLinesS', new THREE.BufferAttribute(linesSAttr, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const uNightMix = { value: 0.0 };
  const uWetness = { value: 0.55 };
  const uAdvanceV2 = { value: stage.advanceV2 ? 1.0 : 0.0 };

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.03,
  });
  terrainMat.onBeforeCompile = (sh) => {
    sh.uniforms.tAsphalt = { value: wPack.asphaltTex };
    sh.uniforms.tSnow = { value: wPack.snowTex };
    sh.uniforms.tWall = { value: wPack.wallTex };
    sh.uniforms.tRock = { value: wPack.rockTex };
    sh.uniforms.tNoise = { value: assets.noiseTex };
    sh.uniforms.uRoadHalf = { value: rh };
    sh.uniforms.uRoadScale = { value: wScale };
    sh.uniforms.uWallOff = { value: wallOff };
    sh.uniforms.uWetness = uWetness;
    sh.uniforms.uNightMix = uNightMix;
    sh.uniforms.uAdvanceV2 = uAdvanceV2;

    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aRoadD;
        attribute vec3 aWallInfo;
        attribute float aWallRise;
        attribute vec2 aLinesS;
        varying float vRoadD;
        varying vec3 vWallInfo;
        varying float vWallRise;
        varying vec2 vLinesS;
        varying vec3 vWPos;
        varying vec3 vWNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRoadD = aRoadD;
        vWallInfo = aWallInfo;
        vWallRise = aWallRise;
        vLinesS = aLinesS;
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tAsphalt;
        uniform sampler2D tSnow;
        uniform sampler2D tWall;
        uniform sampler2D tRock;
        uniform sampler2D tNoise;
        uniform float uRoadHalf;
        uniform float uRoadScale;
        uniform float uWallOff;
        uniform float uWetness;
        uniform float uNightMix;
        uniform float uAdvanceV2;
        varying float vRoadD;
        varying vec3 vWallInfo;
        varying float vWallRise;
        varying vec2 vLinesS;
        varying vec3 vWPos;
        varying vec3 vWNorm;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float ad = abs(vRoadD);
        float roadMix = 1.0 - smoothstep(uRoadHalf - 1.45, uRoadHalf + 0.4, ad);

        float steep = clamp((abs(vWNorm.x) + abs(vWNorm.z)) * 0.95 - 0.18, 0.0, 1.0);
        float vWorldD = vWPos.z + vWPos.y * 0.50;
        float vWorldG = vWPos.z + vWPos.y * 0.55;

        vec3 aTex = texture2D(tAsphalt, vec2(vWPos.x, vWorldD) / 7.5).rgb;
        vec3 sTex = texture2D(tSnow, vec2(vWPos.x, vWorldG) / 6.2).rgb;
        vec3 nzMacro = texture2D(tNoise, vWPos.xz * 0.015).rgb;

        // Wheel ruts on asphalt (in V2, coherent dual-wheel axle weave + wet-dark cleared tracks + left/right/middle natural slush)
        float laneShift = uAdvanceV2 * sin(vLinesS.y * 0.026) * 0.32 * uRoadScale;
        float adTrack = abs(vRoadD - laneShift);
        float rutCenter = (1.55 - 0.09 * uAdvanceV2) * uRoadScale;
        float rutSig = max(0.30, (0.72 - 0.11 * uAdvanceV2) * uRoadScale);
        float rutU = (adTrack - rutCenter) / rutSig;
        float rut = exp(-(rutU * rutU));
        aTex *= 1.0 - mix(0.16, 0.28, uAdvanceV2) * rut;

        float roadSnowK = 0.0;
        if (uAdvanceV2 > 0.5) {
          // Longitudinal slush streaks & feathered snow accumulation along left, right, and center spine
          vec3 nLong1 = texture2D(tNoise, vec2(vLinesS.y * 0.012, vRoadD * 0.16)).rgb;
          vec3 nLong2 = texture2D(tNoise, vec2(vLinesS.y * 0.038 + vRoadD * 0.06, vRoadD * 0.42 + 0.31)).rgb;
          vec3 nFine  = texture2D(tNoise, vec2(vLinesS.y * 0.11, vRoadD * 0.95)).rgb;
          float slushFbm = nLong1.r * 0.50 + nLong2.g * 0.34 + nFine.b * 0.16;

          // Left & right snow edges creeping naturally onto asphalt border
          float asym = sign(vRoadD) * 0.14 * (nLong1.b - 0.5);
          float edgeThresh = uRoadHalf - 1.15 + (slushFbm - 0.48) * 0.98 + asym;
          float edgeSnow = smoothstep(edgeThresh - 0.45, edgeThresh + 0.55, ad);

          // Outer shoulder frost wisps outside tire tracks
          float outerShoulder = smoothstep(rutCenter + 0.42 * uRoadScale, uRoadHalf - 0.12, adTrack);
          float outerSlush = outerShoulder * smoothstep(0.40, 0.76, slushFbm + 0.14 * nFine.r) * 0.80;

          // Broken snow & slush ribbon along middle centerline between carved wheel tracks
          float midBand = 1.0 - smoothstep(0.16 * uRoadScale, 0.98 * uRoadScale, adTrack);
          float midSlush = midBand * smoothstep(0.32, 0.72, slushFbm * 0.84 + nLong2.r * 0.28) * 0.90;

          // Subtle diagonal wind-drifted snow tongues crossing the crown, carved open by tires
          float diag = smoothstep(0.54, 0.84, nLong1.g * 0.65 + nLong2.b * 0.35) * 0.38;

          float rawSnow = clamp(max(edgeSnow, max(midSlush, max(outerSlush, diag))), 0.0, 0.95);
          float tireClear = 1.0 - rut * 0.94;
          roadSnowK = rawSnow * tireClear * roadMix;

          // Damp dark tarmac sheen bordering snow
          float dampRing = smoothstep(0.06, 0.32, roadSnowK) * (1.0 - smoothstep(0.32, 0.72, roadSnowK));
          aTex *= 1.0 - 0.22 * dampRing;
          // Blend powdery snow onto asphalt surface (textured by sTex)
          vec3 roadSnowCol = mix(sTex * vec3(0.95, 0.97, 1.0), vec3(0.88, 0.91, 0.95), 0.28 * (1.0 - roadSnowK));
          aTex = mix(aTex, roadSnowCol, roadSnowK);
        }

        // Exposed alpine rock crags on steep slope cuts
        float crag = smoothstep(0.74, 0.98, steep);
        vec3 cragTex = texture2D(tRock, vec2(vLinesS.y * 0.11, vWPos.y * 0.14)).rgb;
        vec3 offCol = mix(sTex, cragTex, crag * 0.88);
        offCol *= mix(0.92, 1.05, nzMacro.b);

        // Retaining wall / masonry / natural cliff face
        float wSide = vWallInfo.x;
        float wH = vWallInfo.y;
        float isRock = step(0.5, vWallInfo.z);
        float dWall = vRoadD * wSide;
        float wallBand = (1.0 - smoothstep(0.35, 0.72, abs(dWall - uWallOff))) * step(0.15, wH);
        float wallElev = smoothstep(0.03, 0.18, vWallRise) * (1.0 - smoothstep(max(0.2, wH - 0.28), max(0.25, wH - 0.04), vWallRise));
        float wallMask = clamp(wallBand * wallElev, 0.0, 1.0);

        vec2 wallUV = vec2(vLinesS.y * mix(0.16, 0.11, isRock), max(0.0, vWallRise) * mix(0.28, 0.14, isRock));
        vec3 mWallTex = texture2D(tWall, wallUV).rgb;
        vec3 rWallTex = texture2D(tRock, wallUV).rgb;
        vec3 wallCol = mix(mWallTex, rWallTex, isRock);
        // Snow drift banked at wall footing + subtle coping dusting on top edge
        float foot = 1.0 - smoothstep(0.04, mix(1.15, 0.7, isRock), max(0.0, vWallRise));
        wallCol = mix(wallCol, sTex, foot * 0.86);

        // Crisp road edge markings & dashed center line per sector (partially covered where snow/slush sits)
        float lines = vLinesS.x;
        float lp = max(0.4, uRoadHalf - 0.62);
        float edgeCov = 1.0 - smoothstep(0.04, 0.14, abs(ad - lp));
        float dashPhase = mod(vLinesS.y, 9.0);
        float dashMask = step(dashPhase, 3.4);
        float centerCov = dashMask * (1.0 - smoothstep(0.03, 0.12, ad));
        float paintFade = 1.0 - smoothstep(0.22, 0.68, roadSnowK);
        float paint = clamp((edgeCov + centerCov) * lines * 1.4, 0.0, 1.0) * roadMix * paintFade;

        vec3 groundCol = mix(offCol, aTex, roadMix);
        groundCol = mix(groundCol, vec3(0.91, 0.93, 0.96), paint);
        groundCol = mix(groundCol, wallCol, wallMask);

        // Subtle canopy / bank shade variation
        float offMask = 1.0 - roadMix;
        groundCol *= 1.0 - (0.14 * nzMacro.r * offMask * (1.0 - wallMask) + 0.05 * nzMacro.r * roadMix);

        diffuseColor.rgb = max(groundCol, vec3(0.0));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float adR = abs(vRoadD);
        float rMixR = 1.0 - smoothstep(uRoadHalf - 1.45, uRoadHalf + 0.4, adR);
        float laneShiftR = uAdvanceV2 * sin(vLinesS.y * 0.026) * 0.32 * uRoadScale;
        float adTrackR = abs(vRoadD - laneShiftR);
        float rutUR = (adTrackR - (1.55 - 0.09 * uAdvanceV2) * uRoadScale) / max(0.30, (0.72 - 0.11 * uAdvanceV2) * uRoadScale);
        float rutR = exp(-(rutUR * rutUR));
        float wetSheen = uWetness * rMixR * (1.0 - 0.3 * paint) * mix(1.0, 0.65 + 0.55 * rutR, uAdvanceV2);
        float tarmacRough = mix(0.55, 0.21, clamp(wetSheen, 0.0, 1.0));
        float roadRough = mix(tarmacRough, 0.87, clamp(roadSnowK * 1.15, 0.0, 1.0));
        roughnessFactor = mix(0.92, roadRough, rMixR);`,
      );
  };
  terrainMat.customProgramCacheKey = () =>
    stage.advanceV2 ? 'comp_winter_ground_v2' : 'comp_winter_ground_v1';

  const groundMesh = new THREE.Mesh(geo, terrainMat);
  groundMesh.receiveShadow = true;
  groundMesh.castShadow = false;
  groundMesh.renderOrder = 0;
  groundMesh.frustumCulled = false;
  group.add(groundMesh);

  // Add continuous segment colliders along solid retaining walls (zero gaps between points)
  if (colliders) {
    let prevWallSide = 0;
    let prevWallX = 0;
    let prevWallZ = 0;
    for (let s = 0; s < stage.length; s += 2.5) {
      const p = stage.sampleProfile(s);
      if (p.wallSide !== 0 && p.wallH > 0.65) {
        const res = evalVertex(s, p.wallSide * (wallOff + 0.35), false, tmp);
        if (prevWallSide === p.wallSide) {
          const dx = res.pos.x - prevWallX;
          const dz = res.pos.z - prevWallZ;
          if (dx * dx + dz * dz < 25) {
            colliders.addSegment(prevWallX, prevWallZ, res.pos.x, res.pos.z, 0.52);
          }
        }
        colliders.addCircle(res.pos.x, res.pos.z, 0.52);
        prevWallSide = p.wallSide;
        prevWallX = res.pos.x;
        prevWallZ = res.pos.z;
      } else {
        prevWallSide = 0;
      }
    }
  }

  /* ---------------- 2. Distant Alpine Peaks Panorama Ring ---------------- */
  const ringR = stage.advanceV2 ? 820 : 640;
  const ringCenterX = (stage.bounds.minX + stage.bounds.maxX) * 0.5;
  const ringCenterZ = (stage.bounds.minZ + stage.bounds.maxZ) * 0.5;
  const peakH = stage.advanceV2 ? 220 : 148;
  const peakGeo = new THREE.CylinderGeometry(ringR, ringR, peakH, 72, 1, true);
  peakGeo.scale(-1, 1, 1);
  const uvPeak = peakGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uvPeak.count; i++) uvPeak.setX(i, uvPeak.getX(i) * (stage.advanceV2 ? 7 : 6));
  const peakMat = new THREE.MeshBasicMaterial({
    map: wPack.peaks.tex,
    transparent: true,
    alphaTest: 0.08,
    opacity: 0.94,
    color: '#dce8f5',
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: true,
  });
  const peakMesh = new THREE.Mesh(peakGeo, peakMat);
  peakMesh.position.set(ringCenterX, (stage.advanceV2 ? 24 : 16) + peakH * 0.36, ringCenterZ);
  peakMesh.renderOrder = -1;
  group.add(peakMesh);

  /* ---------------- 3. Barriers: Tape, Steel Guardrail, Sponsor Hoardings, Power Boards ---------------- */
  const qRot = new THREE.Quaternion();
  const upY = new THREE.Vector3(0, 1, 0);
  const segMat = new THREE.Matrix4();

  const bPostMatrices: THREE.Matrix4[] = [];
  const tapeMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const railSnowMatrices: THREE.Matrix4[] = [];
  const boardGroups: THREE.Matrix4[][] = [[], [], [], []]; // 0..2 sponsor, 3 power

  for (const run of stage.barriers) {
    const d = run.side * run.off;
    const isBoard = run.style === 3 || run.style === 4;
    const stepB = isBoard ? 2.6 : 2.2;
    const hgt = isBoard ? 1.15 : run.style === 2 ? 0.78 : 0.95;
    const lift = isBoard ? 0.12 : 0;

    for (let s = run.s0; s < run.s1 - 0.35; s += stepB) {
      const sb = Math.min(run.s1, s + stepB);
      const segLen = sb - s;
      if (segLen < 0.35) continue;

      const va = evalVertex(s, d, false, new THREE.Vector3()).pos.clone();
      const vb = evalVertex(sb, d, false, new THREE.Vector3()).pos.clone();
      const diff = new THREE.Vector3().subVectors(vb, va);
      const worldLen = diff.length();
      if (worldLen < 0.3) continue;

      const fwd = diff.clone().divideScalar(worldLen);
      // Local X along road forward, local Y up, local Z facing track
      const inward = new THREE.Vector3().crossVectors(upY, fwd).normalize();
      if (inward.dot(new THREE.Vector3(va.x, 0, va.z)) > 0) {
        // Make Z face inward toward road centerline regardless of left/right side
        const centerMid = evalVertex((s + sb) * 0.5, 0, false, new THREE.Vector3()).pos;
        const toCenter = centerMid.sub(va);
        toCenter.y = 0;
        if (inward.dot(toCenter) < 0) inward.negate();
      }
      const xAxis = new THREE.Vector3().crossVectors(upY, inward).normalize();
      const basis = new THREE.Matrix4().makeBasis(xAxis, upY, inward);
      qRot.setFromRotationMatrix(basis);

      const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);

      if (colliders && (run.style === 2 || isBoard)) {
        colliders.addSegment(va.x, va.z, vb.x, vb.z, 0.26);
      }

      if (run.style === 1) {
        // Tape stake post + upper orange/yellow warning tape band
        segMat.compose(va.clone().add(new THREE.Vector3(0, 0.48, 0)), qRot, new THREE.Vector3(0.06, 0.96, 0.06));
        bPostMatrices.push(segMat.clone());
        segMat.compose(
          mid.clone().add(new THREE.Vector3(0, 0.84, 0)),
          qRot,
          new THREE.Vector3(worldLen, 0.09, 0.02),
        );
        tapeMatrices.push(segMat.clone());
      } else if (run.style === 2) {
        // Steel I-post + W-beam galvanized rail + snow lip
        segMat.compose(va.clone().add(new THREE.Vector3(0, hgt * 0.5, 0)), qRot, new THREE.Vector3(0.11, hgt, 0.11));
        bPostMatrices.push(segMat.clone());
        segMat.compose(
          mid.clone().add(new THREE.Vector3(0, 0.54, 0)),
          qRot,
          new THREE.Vector3(worldLen + 0.04, 0.30, 0.12),
        );
        railMatrices.push(segMat.clone());
        segMat.compose(
          mid.clone().add(new THREE.Vector3(0, 0.72, 0)),
          qRot,
          new THREE.Vector3(worldLen + 0.04, 0.06, 0.13),
        );
        railSnowMatrices.push(segMat.clone());
      } else {
        // Sponsor or Power Maxed boards
        segMat.compose(va.clone().add(new THREE.Vector3(0, hgt * 0.55, 0)), qRot, new THREE.Vector3(0.08, hgt, 0.08));
        bPostMatrices.push(segMat.clone());
        const bIdx = run.style === 4 ? 3 : Math.abs(Math.round(s / 4)) % 3;
        segMat.compose(
          mid.clone().add(new THREE.Vector3(0, lift + hgt * 0.5, 0)),
          qRot,
          new THREE.Vector3(worldLen - 0.03, hgt, 0.08),
        );
        boardGroups[bIdx].push(segMat.clone());
      }
    }
  }

  const addMatrixBatch = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    mats: THREE.Matrix4[],
    cast = true,
  ) => {
    if (mats.length === 0) return;
    const im = new THREE.InstancedMesh(geometry, material, mats.length);
    im.frustumCulled = false;
    im.castShadow = cast;
    im.receiveShadow = true;
    for (let i = 0; i < mats.length; i++) im.setMatrixAt(i, mats[i]);
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  };

  addMatrixBatch(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x565f68, roughness: 0.7, metalness: 0.45 }),
    bPostMatrices,
  );
  addMatrixBatch(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial({ color: 0xf0c22e }),
    tapeMatrices,
    false,
  );
  addMatrixBatch(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xbac4ce, roughness: 0.36, metalness: 0.65 }),
    railMatrices,
  );
  addMatrixBatch(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshLambertMaterial({ color: 0xf1f6fc }),
    railSnowMatrices,
    false,
  );
  for (let bi = 0; bi < 4; bi++) {
    addMatrixBatch(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({
        map: wPack.boards[bi],
        roughness: 0.52,
        metalness: 0.06,
      }),
      boardGroups[bi],
    );
  }

  /* ---------------- 3b. V2 Cliff-Edge Parapet Blocks & Low Rustic Stone Walls ---------------- */
  if (stage.advanceV2) {
    const stoneBlocks: THREE.Matrix4[] = [];
    const stoneCaps: THREE.Matrix4[] = [];
    const lowWallSegs: THREE.Matrix4[] = [];
    const lowWallCoping: THREE.Matrix4[] = [];
    const lowWallSnow: THREE.Matrix4[] = [];

    for (let sIdx = 0; sIdx < COMP_V2_SECTORS.length; sIdx++) {
      const spec = COMP_V2_SECTORS[sIdx];
      if (!spec.parapetSide || !spec.parapetKind) continue;
      const sStart = (spec.frac0 ?? sIdx / COMP_V2_SECTORS.length) * stage.length + 14;
      const sEnd = (spec.frac1 ?? (sIdx + 1) / COMP_V2_SECTORS.length) * stage.length - 14;
      const pOff = spec.parapetSide * (rh + 1.15);

      if (spec.parapetKind === 1) {
        // Panel 1: segmented low snow-capped stone parapet blocks along cliff drop
        for (let s = sStart; s < sEnd - 2.6; s += 2.85) {
          const sb = Math.min(sEnd, s + 2.32);
          const va = evalVertex(s, pOff, false, new THREE.Vector3()).pos.clone();
          const vb = evalVertex(sb, pOff, false, new THREE.Vector3()).pos.clone();
          const diff = new THREE.Vector3().subVectors(vb, va);
          const worldLen = diff.length();
          if (worldLen < 0.8) continue;
          const fwd = diff.clone().divideScalar(worldLen);
          const inward = new THREE.Vector3().crossVectors(upY, fwd).normalize();
          const xAxis = new THREE.Vector3().crossVectors(upY, inward).normalize();
          qRot.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, upY, inward));
          const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);

          segMat.compose(mid.clone().add(new THREE.Vector3(0, 0.34, 0)), qRot, new THREE.Vector3(worldLen, 0.72, 0.48));
          stoneBlocks.push(segMat.clone());
          segMat.compose(mid.clone().add(new THREE.Vector3(0, 0.74, 0)), qRot, new THREE.Vector3(worldLen + 0.04, 0.16, 0.52));
          stoneCaps.push(segMat.clone());

          if (colliders) colliders.addSegment(va.x, va.z, vb.x, vb.z, 0.34);
        }
      } else if (spec.parapetKind === 2) {
        // Panel 4: continuous low rustic stone parapet wall overlooking steep alpine drop
        for (let s = sStart; s < sEnd - 1.5; s += 2.55) {
          const sb = Math.min(sEnd, s + 2.60);
          const va = evalVertex(s, pOff, false, new THREE.Vector3()).pos.clone();
          const vb = evalVertex(sb, pOff, false, new THREE.Vector3()).pos.clone();
          const diff = new THREE.Vector3().subVectors(vb, va);
          const worldLen = diff.length();
          if (worldLen < 0.6) continue;
          const fwd = diff.clone().divideScalar(worldLen);
          const inward = new THREE.Vector3().crossVectors(upY, fwd).normalize();
          const xAxis = new THREE.Vector3().crossVectors(upY, inward).normalize();
          qRot.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, upY, inward));
          const mid = new THREE.Vector3().addVectors(va, vb).multiplyScalar(0.5);

          segMat.compose(mid.clone().add(new THREE.Vector3(0, 0.44, 0)), qRot, new THREE.Vector3(worldLen + 0.05, 0.88, 0.44));
          lowWallSegs.push(segMat.clone());
          segMat.compose(mid.clone().add(new THREE.Vector3(0, 0.90, 0)), qRot, new THREE.Vector3(worldLen + 0.05, 0.10, 0.50));
          lowWallCoping.push(segMat.clone());
          segMat.compose(mid.clone().add(new THREE.Vector3(0, 0.96, 0)), qRot, new THREE.Vector3(worldLen + 0.02, 0.06, 0.36));
          lowWallSnow.push(segMat.clone());

          if (colliders) colliders.addSegment(va.x, va.z, vb.x, vb.z, 0.32);
        }
      }
    }

    const parapetWallMat = new THREE.MeshStandardMaterial({
      map: wPack.wallTex,
      roughness: 0.92,
      color: 0xd8d2c9,
    });
    const parapetCapMat = new THREE.MeshStandardMaterial({
      color: 0x9aa2aa,
      roughness: 0.88,
    });
    const parapetSnowMat = new THREE.MeshLambertMaterial({ color: 0xf1f6fc });

    addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), parapetWallMat, stoneBlocks);
    addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), parapetSnowMat, stoneCaps, false);
    addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), parapetWallMat, lowWallSegs);
    addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), parapetCapMat, lowWallCoping);
    addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), parapetSnowMat, lowWallSnow, false);
  }

  /* ---------------- 4. Red & White Snow Marker Poles ---------------- */
  const poleMatrices: THREE.Matrix4[] = [];
  const poleCapMatrices: THREE.Matrix4[] = [];
  const sectorsList = stage.sectors;
  const sectorCount = sectorsList.length;
  for (let sIdx = 0; sIdx < sectorCount; sIdx++) {
    const spec = sectorsList[sIdx];
    const sStart = (spec.frac0 ?? sIdx / sectorCount) * stage.length;
    const sEnd = (spec.frac1 ?? (sIdx + 1) / sectorCount) * stage.length;
    const side = spec.wallSide === 1 ? -1 : 1;
    if (spec.dropSide === side && spec.dropAmt > 0.6) continue;
    if (spec.parapetSide === side && (spec.parapetKind ?? 0) > 0) continue;
    for (let s = sStart; s < sEnd; s += 11) {
      const p = evalVertex(s, side * (rh + 1.55), false, new THREE.Vector3()).pos;
      qRot.identity();
      segMat.compose(new THREE.Vector3(p.x, p.y + 0.56, p.z), qRot, new THREE.Vector3(1, 1, 1));
      poleMatrices.push(segMat.clone());
      segMat.compose(new THREE.Vector3(p.x, p.y + 1.15, p.z), qRot, new THREE.Vector3(1, 1, 1));
      poleCapMatrices.push(segMat.clone());
      if (colliders) colliders.addCircle(p.x, p.z, 0.14);
    }
  }
  addMatrixBatch(
    new THREE.CylinderGeometry(0.045, 0.045, 1.15, 6),
    new THREE.MeshStandardMaterial({ map: wPack.pole.tex, roughness: 0.45 }),
    poleMatrices,
  );
  addMatrixBatch(
    new THREE.SphereGeometry(0.055, 6, 4),
    new THREE.MeshLambertMaterial({ color: 0xf4f8ff }),
    poleCapMatrices,
    false,
  );

  /* ---------------- 5. Winter Flora (Snow Leaf, Spruce, Snow Bush, Bare Trees — exact 2-card design) ---------------- */
  const uCam = { value: new THREE.Vector3() };
  const spruceMats = createCompositionBillboardMatPair(
    wPack.spruce.tex,
    '#ffffff',
    0.36,
    uCam,
    uTime,
    0.008,
    true,
    'comp_w_spruce',
  );
  const snowLeafMats = createCompositionBillboardMatPair(
    wPack.snowLeaf.tex,
    '#ffffff',
    0.34,
    uCam,
    uTime,
    0.009,
    true,
    'comp_w_leaf',
  );
  const snowBushMats = createCompositionBillboardMatPair(
    wPack.snowBush.tex,
    '#f6f9fe',
    0.42,
    uCam,
    uTime,
    0.014,
    true,
    'comp_w_bush',
  );
  const bareMatsList = wPack.bare.map((b, idxB) =>
    createCompositionBillboardMatPair(b.tex, '#ffffff', 0.28, uCam, uTime, 0.007, true, `comp_w_bare_${idxB}`),
  );
  const spruceEntries: CompBillboardEntry[] = [];
  const snowLeafEntries: CompBillboardEntry[] = [];
  const snowBushEntries: CompBillboardEntry[] = [];
  const bareEntries: CompBillboardEntry[][] = [[], [], []];
  const snowCrowdPool = getCrowdRosterPool(true);
  const crowdClusters = new Map<number, THREE.Matrix4[]>();
  const crowdMat4 = new THREE.Matrix4();
  const roadTmp = new THREE.Vector3();

  const pushEntry = (
    list: CompBillboardEntry[],
    s: number,
    zipD: number,
    h: number,
    jitter = 1.0,
    shade = 1.0,
    sink = 0.015,
    collRad = 0,
  ) => {
    const res = evalVertex(s, zipD, true, tmp);
    list.push({
      x: res.pos.x,
      y: res.pos.y - sink * h,
      z: res.pos.z,
      w: h * jitter,
      h,
      r: shade * 0.96,
      g: shade * 0.98,
      b: shade * 1.02,
    });
    if (collRad > 0 && colliders && Math.abs(zipD) < 18) {
      colliders.addCircle(res.pos.x, res.pos.z, collRad);
    }
  };

  for (let sIdx = 0; sIdx < sectorCount; sIdx++) {
    const spec = sectorsList[sIdx];
    const s0 = (spec.frac0 ?? sIdx / sectorCount) * stage.length;
    const s1 = (spec.frac1 ?? (sIdx + 1) / sectorCount) * stage.length;

    // Forest verges + V2 valley conifer slopes down drop cliffs
    for (let s = s0; s < s1; s += 2.7) {
      for (const side of [-1, 1] as const) {
        const dens = side < 0 ? spec.treesL : spec.treesR;
        const count = side < 0 ? 3 : 4;
        for (let j = 0; j < count; j++) {
          if (rnd() > dens) continue;
          const isDropSide = stage.advanceV2 && spec.dropSide === side && spec.dropAmt > 0.6;
          const near =
            isDropSide
              ? 12.5
              : side === spec.wallSide && spec.wallH > 1
                ? 8.5
                : 5.4;
          const reach = isDropSide ? 86 : 56;
          const d = side * (rh + near + Math.pow(rnd(), isDropSide ? 1.15 : 1.4) * reach);
          // Leave clean sightline courtyard around V2 Watchtower plaza in S2
          if (stage.advanceV2 && sIdx === 1 && side < 0 && Math.abs(d) < 34) {
            const towerS = stage.landmarks[0].frac * stage.length;
            if (Math.abs(s - towerS) < 34) continue;
          }
          const bare = rnd() < (isDropSide && rnd() < 0.72 ? spec.bareMix * 0.45 : spec.bareMix);
          const h = bare ? 11 + rnd() * 9 : 10 + rnd() * 12;
          const shade = 0.86 + rnd() * 0.24;
          if (bare) {
            const bi = Math.floor(rnd() * 3) % 3;
            pushEntry(bareEntries[bi], s + rnd() * 2.7, d, h, 0.9 + rnd() * 0.2, shade, 0.02, Math.abs(d) < rh + 13 ? 0.35 : 0);
          } else if (rnd() < 0.14) {
            pushEntry(snowLeafEntries, s + rnd() * 2.7, d, h, 0.9 + rnd() * 0.22, shade, 0.015, Math.abs(d) < rh + 13 ? 0.35 : 0);
          } else {
            pushEntry(spruceEntries, s + rnd() * 2.7, d, h, 0.88 + rnd() * 0.24, shade, 0.015, Math.abs(d) < rh + 13 ? 0.35 : 0);
          }
        }
      }

      // Panel 4 silhouette bare trees & valley spruces hugging the outside of low cliff parapet
      if (stage.advanceV2 && spec.dropSide !== 0 && spec.dropAmt > 0.85 && rnd() < 0.18) {
        const dSil = spec.dropSide * (rh + 3.4 + rnd() * 4.5);
        const bi = Math.floor(rnd() * 3) % 3;
        pushEntry(bareEntries[bi], s + rnd() * 2.2, dSil, 12.5 + rnd() * 5.5, 0.92 + rnd() * 0.16, 0.92, 0.03);
      }
    }

    // Frozen scrub through banks (including along Panel 5 rock ledge curb)
    for (let s = s0; s < s1; s += 3.4) {
      for (const side of [-1, 1] as const) {
        if (rnd() < (stage.advanceV2 ? 0.56 : 0.5)) {
          const h = 0.65 + rnd() * 1.1;
          const d = side * (rh + 1.8 + rnd() * 4.8);
          if (spec.wallSide === side && Math.abs(d) < wallOff + 1.2) continue;
          if (spec.dropSide === side && spec.dropAmt > 0.55) continue;
          pushEntry(snowBushEntries, s + rnd() * 3.4, d, h, 0.9 + rnd() * 0.22, 0.88 + rnd() * 0.18, 0.05);
        }
      }
    }

    // Clustered winter spectators
    for (let s = s0 + 40; s < s1 - 30; s += 46 + rnd() * 54) {
      for (const side of [-1, 1] as const) {
        const dens = side < 0 ? spec.crowdL : spec.crowdR;
        if (dens < 0.08 || rnd() > dens + 0.15) continue;
        const count = Math.round((9 + rnd() * 22) * dens);
        if (count < 3) continue;
        const onWall = spec.wallSide === side && spec.wallH > 1;
        const baseOff = onWall ? wallOff + 0.55 : rh + 2.6 + rnd() * 1.6;
        if (crowdZonesOut) {
          crowdZonesOut.push({
            s0: Math.max(0, s - 12),
            s1: Math.min(stage.length, s + count * 0.75 + 12),
            side: side === -1 ? -1 : 1,
            e0: Math.max(rh + 1.2, baseOff - 1),
            e1: baseOff + 5,
          });
        }
        for (let i = 0; i < count; i++) {
          const numRows = onWall ? 2 : 3;
          const row = i % numRows;
          const cs = s + i * (0.52 + rnd() * 0.34);
          const cd = side * (baseOff + row * (0.85 + rnd() * 0.5));
          const pRes = evalVertex(cs, cd, true, tmp);
          const rRes = evalVertex(cs, 0, false, roadTmp);
          const yaw = Math.atan2(rRes.pos.x - pRes.pos.x, rRes.pos.z - pRes.pos.z) + (rnd() - 0.5) * 0.45;
          const sc = 0.92 + rnd() * 0.16;
          qRot.setFromAxisAngle(upY, yaw);
          crowdMat4.compose(pRes.pos.clone(), qRot, new THREE.Vector3(sc, sc, sc));
          const specId = snowCrowdPool[Math.floor(rnd() * snowCrowdPool.length)];
          let list = crowdClusters.get(specId);
          if (!list) {
            list = [];
            crowdClusters.set(specId, list);
          }
          list.push(crowdMat4.clone());
        }
      }
    }

    // Parked snow-topped spectator cars in 3D along verge
    if (spec.parked > 0) {
      const carPaints = [0xd9dee4, 0xb8352c, 0x2f5f9e, 0x3d4a3a, 0x8d9099, 0xc9a227];
      const carBodies: THREE.Matrix4[] = [];
      const carCabins: THREE.Matrix4[] = [];
      const carSnow: THREE.Matrix4[] = [];
      const carPaintCols: THREE.Color[] = [];
      for (let s = s0 + 55; s < s1 - 40; s += 9 + rnd() * 7) {
        if (rnd() > spec.parked) continue;
        const side: -1 | 1 = spec.wallSide === 1 ? -1 : 1;
        if (spec.dropSide === side && spec.dropAmt > 0.6) continue;
        const d = side * (rh + 4.4 + rnd() * 3.2);
        const res = evalVertex(s, d, false, new THREE.Vector3());
        const flip = rnd() < 0.5 ? Math.PI : 0;
        const angle = Math.atan2(res.tx, res.tz) + flip + (rnd() - 0.5) * 0.14;
        const cLen = 3.85 + rnd() * 0.45;
        const cH = 1.42 + (rnd() > 0.65 ? 0.18 : 0);
        const cW = 1.72;
        qRot.setFromAxisAngle(upY, angle);
        segMat.compose(new THREE.Vector3(res.pos.x, res.pos.y + 0.45, res.pos.z), qRot, new THREE.Vector3(cW, 0.72, cLen));
        carBodies.push(segMat.clone());
        segMat.compose(new THREE.Vector3(res.pos.x, res.pos.y + cH * 0.72, res.pos.z), qRot, new THREE.Vector3(cW * 0.84, 0.56, cLen * 0.52));
        carCabins.push(segMat.clone());
        segMat.compose(new THREE.Vector3(res.pos.x, res.pos.y + cH * 0.92 + 0.08, res.pos.z), qRot, new THREE.Vector3(cW * 0.78, 0.12, cLen * 0.48));
        carSnow.push(segMat.clone());
        carPaintCols.push(new THREE.Color(carPaints[Math.floor(rnd() * carPaints.length)]));
        if (colliders) colliders.addCircle(res.pos.x, res.pos.z, 1.45);
      }
      if (carBodies.length > 0) {
        const bodyIm = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.35 }), carBodies.length);
        for (let i = 0; i < carBodies.length; i++) {
          bodyIm.setMatrixAt(i, carBodies[i]);
          bodyIm.setColorAt(i, carPaintCols[i]);
        }
        bodyIm.instanceMatrix.needsUpdate = true;
        if (bodyIm.instanceColor) bodyIm.instanceColor.needsUpdate = true;
        bodyIm.castShadow = true;
        bodyIm.receiveShadow = true;
        bodyIm.computeBoundingSphere();
        group.add(bodyIm);
        addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x202933, roughness: 0.25, metalness: 0.55 }), carCabins);
        addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xf4f8ff }), carSnow, false);
      }
    }
  }

  spawnInstancedBillboards(group, wPack.spruce.aspect, spruceMats, spruceEntries, true);
  spawnInstancedBillboards(group, wPack.snowLeaf.aspect, snowLeafMats, snowLeafEntries, true);
  spawnInstancedBillboards(group, wPack.snowBush.aspect, snowBushMats, snowBushEntries, false);
  for (let i = 0; i < 3; i++) spawnInstancedBillboards(group, wPack.bare[i].aspect, bareMatsList[i], bareEntries[i], true);
  const winterCrowdMat = getBakedSpectatorMaterial(uTime, 0.045);
  crowdClusters.forEach((mats, specId) => {
    const baked = getBakedSpectator(specId, { pose: 'ref' });
    addMatrixBatch(baked.geo, winterCrowdMat, mats, true);
  });

  /* ---------------- 6. VIRAGE Warning Signs Ahead of Tight Corners ---------------- */
  const signPostMats: THREE.Matrix4[] = [];
  const signFaceMats: THREE.Matrix4[] = [];
  for (const c of stage.corners) {
    if (c.severity < 4) continue;
    const sSign = stage.wrapS(c.s - 28);
    const prof = stage.sampleProfile(sSign);
    const side: -1 | 1 = c.dir > 0 ? 1 : -1;
    if (prof.wallSide === side && prof.wallH > 1) continue;
    const res = evalVertex(sSign, side * (rh + 2.3), false, new THREE.Vector3());
    // Face oncoming driver along -tangent
    const yaw = Math.atan2(-res.tx, -res.tz);
    qRot.setFromAxisAngle(upY, yaw);
    segMat.compose(new THREE.Vector3(res.pos.x, res.pos.y + 1.0, res.pos.z), qRot, new THREE.Vector3(0.08, 2.0, 0.08));
    signPostMats.push(segMat.clone());
    segMat.compose(new THREE.Vector3(res.pos.x, res.pos.y + 1.45, res.pos.z), qRot, new THREE.Vector3(1, 1, 1));
    signFaceMats.push(segMat.clone());
  }
  addMatrixBatch(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x7d848c, roughness: 0.6 }), signPostMats);
  addMatrixBatch(
    new THREE.PlaneGeometry(1.35, 2.35),
    new THREE.MeshLambertMaterial({ map: wPack.sign.tex, transparent: true, alphaTest: 0.45, side: THREE.DoubleSide }),
    signFaceMats,
  );

  /* ---------------- 7. Authored Landmarks (Tower, Floodlight Masts, Marshal Van) ---------------- */
  const nightEmissiveMats: THREE.MeshStandardMaterial[] = [];
  for (const lm of stage.landmarks) {
    const sLm = lm.frac * stage.length;
    const res = evalVertex(sLm, lm.d, false, new THREE.Vector3());
    const lmGroup = new THREE.Group();
    lmGroup.position.copy(res.pos);
    lmGroup.rotation.y = Math.atan2(-res.tx, -res.tz);

    if (lm.kind === 0) {
      // Stone Control Tower with turret, conical snow roof, balcony & (in V2) gable house + stairs + iron fence gate
      const stoneMat = new THREE.MeshStandardMaterial({ map: wPack.wallTex, roughness: 0.9 });
      const darkSlateMat = new THREE.MeshStandardMaterial({ color: 0x3b3d42, roughness: 0.85 });
      const snowCapMat = new THREE.MeshLambertMaterial({ color: 0xf1f7ff });
      const winMat = new THREE.MeshStandardMaterial({
        color: 0xffd98a,
        emissive: new THREE.Color(0xffb84d),
        emissiveIntensity: 0.65,
        roughness: 0.2,
      });
      nightEmissiveMats.push(winMat);

      if (stage.advanceV2) {
        // Raised stone terrace plinth & steps
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.4, 8.8), stoneMat);
        plinth.position.y = 0.5;
        plinth.receiveShadow = true;
        plinth.castShadow = true;
        lmGroup.add(plinth);

        // Two-story stone watchhouse block
        const house = new THREE.Mesh(new THREE.BoxGeometry(6.8, 7.6, 5.4), stoneMat);
        house.position.set(-0.6, 4.9, 0);
        house.castShadow = true;
        house.receiveShadow = true;
        lmGroup.add(house);

        // Sloped chalet slate roof + thick snow layer
        const gable = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.36, 6.2), darkSlateMat);
        gable.position.set(-0.6, 8.9, 0);
        gable.rotation.z = 0.14;
        gable.castShadow = true;
        lmGroup.add(gable);
        const gableSnow = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.22, 6.0), snowCapMat);
        gableSnow.position.set(-0.6, 9.16, 0);
        gableSnow.rotation.z = 0.14;
        lmGroup.add(gableSnow);

        // Tall cylindrical stone staircase turret + conical snow roof (Panel 2 centerpiece)
        const turret = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.25, 13.6, 14), stoneMat);
        turret.position.set(2.4, 7.4, -1.2);
        turret.castShadow = true;
        turret.receiveShadow = true;
        lmGroup.add(turret);

        const roof = new THREE.Mesh(new THREE.ConeGeometry(2.75, 2.9, 14), darkSlateMat);
        roof.position.set(2.4, 15.5, -1.2);
        roof.castShadow = true;
        lmGroup.add(roof);
        const snowRoof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 2.2, 14), snowCapMat);
        snowRoof.position.set(2.4, 15.9, -1.2);
        lmGroup.add(snowRoof);

        // Observation windows across watchhouse & upper turret
        for (const wy of [4.2, 6.9]) {
          for (const wx of [-2.4, -0.6, 1.2]) {
            const wMesh = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.35, 5.52), winMat);
            wMesh.position.set(wx, wy, 0);
            lmGroup.add(wMesh);
          }
        }
        const tWin = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.1, 4.2), winMat);
        tWin.position.set(2.4, 11.4, -1.2);
        lmGroup.add(tWin);

        // Balcony deck & exterior stone staircase steps
        const balc = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.35, 6.6), new THREE.MeshStandardMaterial({ color: 0x6c6154, roughness: 0.9 }));
        balc.position.set(-0.6, 3.2, 0.4);
        lmGroup.add(balc);
        const snowBalc = new THREE.Mesh(new THREE.BoxGeometry(7.9, 0.14, 6.7), snowCapMat);
        snowBalc.position.set(-0.6, 3.42, 0.4);
        lmGroup.add(snowBalc);
        for (let st = 0; st < 5; st++) {
          const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.42, 0.65), stoneMat);
          stepMesh.position.set(2.7 + st * 0.42, 1.2 + st * 0.42, 2.8);
          lmGroup.add(stepMesh);
        }

        // Courtyard stone gate pillars + iron perimeter fence rails (Panel 2)
        const ironMat = new THREE.MeshStandardMaterial({ color: 0x262b31, roughness: 0.55, metalness: 0.7 });
        for (const px of [-5.8, 0.4, 5.8]) {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.4, 0.65), stoneMat);
          pillar.position.set(px, 1.2, 5.6);
          pillar.castShadow = true;
          lmGroup.add(pillar);
          const cap = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.18, 0.76), snowCapMat);
          cap.position.set(px, 2.46, 5.6);
          lmGroup.add(cap);
        }
        const fenceRail = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.95, 0.10), ironMat);
        fenceRail.position.set(0, 1.0, 5.6);
        lmGroup.add(fenceRail);
        const sideFenceL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.95, 11.2), ironMat);
        sideFenceL.position.set(-5.8, 1.0, 0);
        lmGroup.add(sideFenceL);
        const sideFenceR = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.95, 11.2), ironMat);
        sideFenceR.position.set(5.8, 1.0, 0);
        lmGroup.add(sideFenceR);
        if (colliders) colliders.addCircle(res.pos.x, res.pos.z, 5.8);
      } else {
        const block = new THREE.Mesh(new THREE.BoxGeometry(6.8, 9.8, 6.2), stoneMat);
        block.position.y = 4.9;
        block.castShadow = true;
        block.receiveShadow = true;
        lmGroup.add(block);

        const turret = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.25, 4.9, 12), stoneMat);
        turret.position.set(0, 12.2, 0);
        turret.castShadow = true;
        lmGroup.add(turret);

        const roof = new THREE.Mesh(new THREE.ConeGeometry(2.75, 2.8, 12), new THREE.MeshStandardMaterial({ color: 0x4b433a, roughness: 0.85 }));
        roof.position.set(0, 15.9, 0);
        lmGroup.add(roof);

        const snowRoof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 2.0, 12), snowCapMat);
        snowRoof.position.set(0, 16.3, 0);
        lmGroup.add(snowRoof);

        for (const wy of [4.2, 6.9]) {
          for (const wx of [-1.9, 0, 1.9]) {
            const wMesh = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 6.32), winMat);
            wMesh.position.set(wx, wy, 0);
            lmGroup.add(wMesh);
          }
        }
        // Balcony ledge + marshals
        const balc = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.35, 7.0), new THREE.MeshStandardMaterial({ color: 0x6c6154, roughness: 0.9 }));
        balc.position.y = 3.2;
        lmGroup.add(balc);
        const snowBalc = new THREE.Mesh(new THREE.BoxGeometry(7.7, 0.14, 7.1), snowCapMat);
        snowBalc.position.y = 3.42;
        lmGroup.add(snowBalc);
        if (colliders) colliders.addCircle(res.pos.x, res.pos.z, 3.8);
      }
    } else if (lm.kind === 1) {
      // Lattice Floodlight Mast
      const steelMat = new THREE.MeshStandardMaterial({ color: 0x6a7078, roughness: 0.55, metalness: 0.6 });
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.68, lm.h * 0.88, 4), steelMat);
      tower.position.y = lm.h * 0.44;
      tower.castShadow = true;
      lmGroup.add(tower);

      const head = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.3, 0.55), new THREE.MeshStandardMaterial({ color: 0x3d434a, roughness: 0.6 }));
      head.position.y = lm.h * 0.92;
      lmGroup.add(head);

      const lampMat = new THREE.MeshStandardMaterial({
        color: 0xfff6d8,
        emissive: new THREE.Color(0xffe6a3),
        emissiveIntensity: 1.2,
      });
      nightEmissiveMats.push(lampMat);
      const lamps = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.95, 0.6), lampMat);
      lamps.position.y = lm.h * 0.92;
      lmGroup.add(lamps);

      const snowCap = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.16, 0.62), new THREE.MeshLambertMaterial({ color: 0xf2f7ff }));
      snowCap.position.y = lm.h * 0.92 + 0.72;
      lmGroup.add(snowCap);
      if (colliders) colliders.addCircle(res.pos.x, res.pos.z, 0.9);
    } else {
      // Marshal Ambulance Van
      const vanBody = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.85, 5.2), new THREE.MeshStandardMaterial({ color: 0xf3f5f8, roughness: 0.38 }));
      vanBody.position.y = 1.2;
      vanBody.castShadow = true;
      lmGroup.add(vanBody);

      const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.34, 5.24), new THREE.MeshLambertMaterial({ color: 0xd8232a }));
      stripe.position.y = 1.15;
      lmGroup.add(stripe);

      const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.68, 0.25), new THREE.MeshStandardMaterial({ color: 0x222c38, roughness: 0.15, metalness: 0.6 }));
      windshield.position.set(0, 1.65, 2.55);
      lmGroup.add(windshield);

      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0x2b76ff,
        emissive: new THREE.Color(0x2b8aff),
        emissiveIntensity: 1.1,
      });
      nightEmissiveMats.push(beaconMat);
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.2, 0.36), beaconMat);
      beacon.position.set(0, 2.22, 1.6);
      lmGroup.add(beacon);

      const roofSnow = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.14, 4.4), new THREE.MeshLambertMaterial({ color: 0xf4f8ff }));
      roofSnow.position.set(0, 2.18, -0.2);
      lmGroup.add(roofSnow);
      if (colliders) colliders.addCircle(res.pos.x, res.pos.z, 2.0);
    }
    group.add(lmGroup);
  }

  let curNight = false;
  let curLegacy = false;

  const syncWinter = () => {
    uNightMix.value = curNight ? 1.0 : 0.0;
    uWetness.value = curNight ? 0.68 : 0.55;
    const envGround = !curLegacy && !curNight ? 0.55 : 0.35;
    terrainMat.envMapIntensity = envGround;
    peakMat.color.set(curNight ? '#22324d' : '#dce8f5');
    for (const em of nightEmissiveMats) {
      em.emissiveIntensity = curNight ? 2.4 : 0.7;
    }
  };
  syncWinter();

  return {
    updateCam(cam: THREE.Vector3) {
      uCam.value.copy(cam);
    },
    setSnow(_on: boolean) {},
    setNight(on: boolean) {
      curNight = on;
      syncWinter();
    },
    setLegacyMode(legacy: boolean) {
      curLegacy = legacy;
      syncWinter();
    },
  };
}

function spawnInstancedBillboards(
  group: THREE.Group,
  assetAspect: number,
  mats: { mat: THREE.MeshLambertMaterial; depthMat: THREE.MeshDepthMaterial },
  entries: CompBillboardEntry[],
  castShadow: boolean,
) {
  if (entries.length === 0) return;
  const g = buildCompositionBillboardQuad(assetAspect);
  const im = new THREE.InstancedMesh(g, mats.mat, entries.length);
  im.customDepthMaterial = mats.depthMat;
  im.frustumCulled = false;
  im.castShadow = castShadow;
  im.receiveShadow = true;
  const posV = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const cc = new THREE.Color();
  const qRot = new THREE.Quaternion();
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < entries.length; i++) {
    const it = entries[i];
    posV.set(it.x, it.y, it.z);
    sv.set(it.w, it.h, 1);
    m4.compose(posV, qRot, sv);
    im.setMatrixAt(i, m4);
    im.setColorAt(i, cc.setRGB(it.r, it.g, it.b));
  }
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.computeBoundingSphere();
  group.add(im);
}
