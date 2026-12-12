import * as THREE from 'three';
import { ATMOS_STATE, FOG_COLOR, SUN_COLOR, SUN_DIR, SUN_FOG_COLOR } from '../environment';
import { OCCLUSION } from '../occlusion';
import type { ColliderWorld } from '../colliders';
import {
  CELL,
  HALF,
  RecreationStage,
  RoadHit,
  RoadSample,
  WORLD_SEGS,
  WORLD_SIZE,
  roadProfile,
} from './stage';
import {
  fbm,
  getRecreationZipAssets,
  lerp,
  mulberry32,
  smoothstep,
} from './textures';

export interface ShadeBlob {
  x: number;
  z: number;
  r: number;
}

export interface RecreationWorldController {
  updateCam(cam: THREE.Vector3): void;
  setSnow(on: boolean): void;
  setNight(on: boolean): void;
  setLegacyMode(legacy: boolean): void;
}

interface Plant {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  tr: number;
  tg: number;
  tb: number;
  phase: number;
  bush: number;
  flip: number;
}

const FOG_SHADER_SNIPPET = /* glsl */ `
uniform vec3 uRecFogCool;
uniform vec3 uRecFogWarm;
uniform float uRecFogDensity;
uniform float uRecFogPow;
uniform float uRecFogMax;
vec3 applyRecFog(vec3 col, vec3 wpos, vec3 sunDir) {
  vec3 d = wpos - cameraPosition;
  float dist = max(length(d), 1e-3);
  float f = min(1.0 - exp(-pow(max(dist * uRecFogDensity, 1e-5), uRecFogPow)), uRecFogMax);
  float mu = max(dot(d / dist, sunDir), 0.0);
  float s = 0.55 * (mu * mu * mu);
  return mix(col, mix(uRecFogCool, uRecFogWarm, s), f);
}
`;

export function buildRecreationWorldMeshes(
  stage: RecreationStage,
  group: THREE.Group,
  aniso: number,
  uTime: { value: number },
  colliders?: ColliderWorld,
): RecreationWorldController {
  void aniso;
  const assets = getRecreationZipAssets();
  const base = stage.base;
  const wScale = stage.roadWidthScale;

  // Shared lighting / weather uniforms synced cleanly with Simulation Atmosphere + Night/Snow + Zip/Legacy toggles
  const uSunDir = { value: SUN_DIR.clone() };
  const uSunCol = { value: new THREE.Color() };
  const uSkyCol = { value: new THREE.Color() };
  const uGroundCol = { value: new THREE.Color() };
  const uFogCool = { value: FOG_COLOR.clone() };
  const uFogWarm = { value: SUN_FOG_COLOR.clone() };
  const uFogDensity = { value: 0.0016 };
  const uRecFogPow = { value: 1.4 };
  const uRecFogMax = { value: 0.42 };
  const uZipVer = { value: 1.0 };
  const uSnowMix = { value: 0.0 };

  let curNight = false;
  let curSnow = false;
  let curLegacy = false;
  let terrainMatRef: THREE.MeshStandardMaterial | null = null;
  let farMatRef: THREE.MeshStandardMaterial | null = null;
  let roadMatRef: THREE.MeshStandardMaterial | null = null;
  let fenceMatRef: THREE.MeshStandardMaterial | null = null;

  const syncLightUniforms = () => {
    uSunDir.value.copy(SUN_DIR);
    uZipVer.value = curLegacy ? 0.0 : 1.0;
    if (curNight) {
      uSunCol.value.setRGB(0.20, 0.28, 0.46);
      uSkyCol.value.setRGB(0.06, 0.10, 0.20);
      uGroundCol.value.setRGB(0.025, 0.030, 0.045);
      uFogCool.value.setRGB(0.022, 0.032, 0.062);
      uFogWarm.value.setRGB(0.10, 0.15, 0.28);
      uFogDensity.value = 0.0018;
      uRecFogPow.value = 1.35;
      uRecFogMax.value = 0.45;
      if (farMatRef) farMatRef.color.setHex(0xffffff);
    } else if (!curLegacy) {
      // Exact lighting/fog from realistic-plant-scene-recreation (2).zip
      uSunCol.value.copy(SUN_COLOR).multiplyScalar(5.6 / Math.PI);
      uSkyCol.value.setRGB(0.45641, 0.56471, 0.85499).multiplyScalar(1.9 / Math.PI);
      uGroundCol.value.setRGB(0.25415, 0.17465, 0.08022).multiplyScalar(1.9 / Math.PI);
      uFogCool.value.setRGB(0.46, 0.5, 0.62);
      uFogWarm.value.setRGB(1.15, 0.7, 0.36);
      uFogDensity.value = 0.0016;
      uRecFogPow.value = 1.4;
      uRecFogMax.value = 0.42;
      if (farMatRef) farMatRef.color.setHex(0x3d4d1c);
    } else {
      uSunCol.value.copy(SUN_COLOR).multiplyScalar(5.5 / Math.PI);
      uSkyCol.value.setRGB(0.58, 0.68, 0.92).multiplyScalar(1.9 / Math.PI);
      uGroundCol.value.setRGB(0.36, 0.27, 0.14).multiplyScalar(1.9 / Math.PI);
      uFogCool.value.copy(FOG_COLOR);
      uFogWarm.value.copy(SUN_FOG_COLOR);
      uFogDensity.value = 0.0014 * Math.max(0.6, ATMOS_STATE.hazeStrength);
      uRecFogPow.value = 1.35;
      uRecFogMax.value = 0.45;
      if (farMatRef) farMatRef.color.setHex(0xffffff);
    }
    const envGround = !curLegacy && !curNight ? 0.0 : 1.0;
    if (terrainMatRef) terrainMatRef.envMapIntensity = envGround;
    if (farMatRef) farMatRef.envMapIntensity = envGround;
    if (roadMatRef) roadMatRef.envMapIntensity = envGround;
    if (fenceMatRef) fenceMatRef.envMapIntensity = envGround;
    uSnowMix.value = curSnow ? 1.0 : 0.0;
  };
  syncLightUniforms();

  /* ---------------- 1. Splat Map (R = road dirt, G = crown shade) ---------------- */
  const splatCanvas = document.createElement('canvas');
  splatCanvas.width = splatCanvas.height = 1024;
  const sctx = splatCanvas.getContext('2d')!;
  sctx.fillStyle = '#000';
  sctx.fillRect(0, 0, 1024, 1024);
  const splatK = 1024 / WORLD_SIZE;
  sctx.globalCompositeOperation = 'lighter';
  sctx.lineJoin = 'round';
  sctx.lineCap = 'round';
  const SPLAT_STEPS = 10;
  sctx.strokeStyle = 'rgb(255,0,0)';
  for (let s = 0; s < SPLAT_STEPS; s++) {
    const half = lerp(6.6 * wScale, 3.4 * wScale, s / (SPLAT_STEPS - 1));
    sctx.globalAlpha = 1 / SPLAT_STEPS;
    sctx.lineWidth = half * 2 * splatK;
    sctx.beginPath();
    for (let i = 0; i <= stage.n; i++) {
      const j = i % stage.n;
      const X = (stage.px[j] + HALF) * splatK;
      const Y = (stage.pz[j] + HALF) * splatK;
      if (i === 0) sctx.moveTo(X, Y);
      else sctx.lineTo(X, Y);
    }
    sctx.stroke();
  }
  const splat = new THREE.CanvasTexture(splatCanvas);
  splat.flipY = false;
  splat.colorSpace = THREE.NoColorSpace;
  splat.minFilter = THREE.LinearMipmapLinearFilter;
  splat.magFilter = THREE.LinearFilter;
  splat.needsUpdate = true;

  /* ---------------- 2. Fine Terrain (900x900) + Far Horizon Mountains (5600x5600) ---------------- */
  const N = WORLD_SEGS;
  const V = N + 1;
  const pos = new Float32Array(V * V * 3);
  const heights = new Float32Array(V * V);
  for (let j = 0; j < V; j++) {
    const z = -HALF + j * CELL;
    for (let i = 0; i < V; i++) {
      const x = -HALF + i * CELL;
      const h = stage.terrainHeight(x, z);
      const k = j * V + i;
      heights[k] = h;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = z;
    }
  }
  const idx = new Uint32Array(N * N * 6);
  let q = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * V + i;
      const b = a + 1;
      const c = a + V;
      const d = c + 1;
      idx[q++] = a;
      idx[q++] = c;
      idx[q++] = b;
      idx[q++] = b;
      idx[q++] = c;
      idx[q++] = d;
    }
  }
  const tGeo = new THREE.BufferGeometry();
  tGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tGeo.setIndex(new THREE.BufferAttribute(idx, 1));
  tGeo.computeVertexNormals();
  tGeo.computeBoundingSphere();

  const patchGroundMat = (
    mat: THREE.MeshStandardMaterial,
    extraPars: string,
    mapCode: string,
    vertPars: string,
    vertMain: string,
    cacheKey: string,
  ) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.tGrass = { value: assets.grass };
      shader.uniforms.tDirt = { value: assets.dirt };
      shader.uniforms.tNoise = { value: assets.noise };
      shader.uniforms.tSplat = { value: splat };
      shader.uniforms.uSunDir = uSunDir;
      shader.uniforms.uRecFogCool = uFogCool;
      shader.uniforms.uRecFogWarm = uFogWarm;
      shader.uniforms.uRecFogDensity = uFogDensity;
      shader.uniforms.uRecFogPow = uRecFogPow;
      shader.uniforms.uRecFogMax = uRecFogMax;
      shader.uniforms.uZipVer = uZipVer;
      shader.uniforms.uSnowMix = uSnowMix;
      shader.uniforms.uRoadScale = { value: wScale };

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${vertPars}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${vertMain}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec3 uSunDir;\nuniform float uSnowMix;\nuniform float uZipVer;\nuniform float uRoadScale;\n${FOG_SHADER_SNIPPET}\n${extraPars}`)
        .replace('#include <map_fragment>', mapCode)
        .replace('#include <fog_fragment>', 'gl_FragColor.rgb = applyRecFog(gl_FragColor.rgb, vWPos, uSunDir);');
    };
    mat.customProgramCacheKey = () => cacheKey;
  };

  const TERRAIN_PARS = /* glsl */ `
    uniform sampler2D tGrass;
    uniform sampler2D tDirt;
    uniform sampler2D tNoise;
    uniform sampler2D tSplat;
    varying vec3 vWPos;
    varying float vUpY;
  `;
  const TERRAIN_MAP = /* glsl */ `
    {
      vec2 w = vWPos.xz;
      vec3 gA = texture2D(tGrass, w * 0.23).rgb;
      vec3 gB = texture2D(tGrass, w * 0.061 + 0.37).rgb;
      vec3 gC = texture2D(tGrass, w * 0.0137 + 0.11).rgb;
      vec3 grass = gA * 0.5 + gB * 0.32 + gC * 0.18;
      vec4 nz = texture2D(tNoise, w * 0.0041);
      vec4 nz2 = texture2D(tNoise, w * 0.019 + 0.5);
      float dry = smoothstep(0.35, 0.75, nz.r * 0.65 + nz2.g * 0.35);
      grass *= 0.74;
      grass = mix(grass * vec3(0.80, 1.0, 0.72), grass * vec3(1.16, 1.06, 0.78), dry);
      float steep = smoothstep(0.94, 0.80, vUpY);
      grass = mix(grass, grass * vec3(1.20, 1.08, 0.80), steep * 0.6);
      vec4 sp = texture2D(tSplat, w / ${WORLD_SIZE.toFixed(1)} + 0.5);
      vec3 dirt = texture2D(tDirt, w * 0.27).rgb * 0.88 + texture2D(tDirt, w * 0.071).rgb * 0.22;
      float dm = smoothstep(0.30, 0.62, sp.r + (nz2.b - 0.5) * 0.30);
      vec3 col = mix(grass, dirt, dm);
      col *= mix(1.0, 0.55, sp.g);
      if (uSnowMix > 0.01) {
        col = mix(col, vec3(0.84, 0.89, 0.95), uSnowMix * (0.72 + 0.20 * (1.0 - dm)));
      }
      diffuseColor.rgb = col;
    }
  `;

  const terrainMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  terrainMatRef = terrainMat;
  patchGroundMat(
    terrainMat,
    TERRAIN_PARS,
    TERRAIN_MAP,
    'varying vec3 vWPos;\nvarying float vUpY;',
    'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvUpY = normalize(mat3(modelMatrix) * objectNormal).y;',
    'rec_zip_terrain_v1',
  );
  const terrainMesh = new THREE.Mesh(tGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = true;
  terrainMesh.renderOrder = 0;
  group.add(terrainMesh);

  // Far horizon mountains (5600 x 5600m)
  const FS = 5600;
  const FN = 112;
  const FV = FN + 1;
  const fpos = new Float32Array(FV * FV * 3);
  const fcell = FS / FN;
  for (let j = 0; j < FV; j++) {
    const z = -FS / 2 + j * fcell;
    for (let i = 0; i < FV; i++) {
      const x = -FS / 2 + i * fcell;
      const edge = Math.max(Math.abs(x), Math.abs(z));
      const h = base(x, z) - 14 * (1 - smoothstep(425, 485, edge));
      const k = (j * FV + i) * 3;
      fpos[k] = x;
      fpos[k + 1] = h;
      fpos[k + 2] = z;
    }
  }
  const fidx = new Uint32Array(FN * FN * 6);
  q = 0;
  for (let j = 0; j < FN; j++) {
    for (let i = 0; i < FN; i++) {
      const a = j * FV + i;
      const b = a + 1;
      const c = a + FV;
      const d = c + 1;
      fidx[q++] = a;
      fidx[q++] = c;
      fidx[q++] = b;
      fidx[q++] = b;
      fidx[q++] = c;
      fidx[q++] = d;
    }
  }
  const fgeo = new THREE.BufferGeometry();
  fgeo.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
  fgeo.setIndex(new THREE.BufferAttribute(fidx, 1));
  fgeo.computeVertexNormals();
  const FAR_MAP = /* glsl */ `
    {
      float hgt = vWPos.y;
      float n = texture2D(tNoise, vWPos.xz * 0.0017).r;
      vec3 forest = vec3(0.040, 0.062, 0.028);
      vec3 rock = vec3(0.065, 0.085, 0.15);
      vec3 snow = vec3(0.92, 0.94, 0.98);
      vec3 c = mix(forest, rock, smoothstep(130.0, 280.0, hgt + n * 80.0));
      c = mix(c, snow, smoothstep(350.0, 430.0, hgt + n * 90.0));
      if (uSnowMix > 0.01) c = mix(c, snow * 0.85, uSnowMix * 0.8);
      diffuseColor.rgb = c;
    }
  `;
  const farMat = new THREE.MeshStandardMaterial({ color: 0x3d4d1c, roughness: 1, metalness: 0 });
  farMatRef = farMat;
  patchGroundMat(
    farMat,
    'uniform sampler2D tNoise;\nvarying vec3 vWPos;',
    FAR_MAP,
    'varying vec3 vWPos;',
    'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    'rec_zip_far_v1',
  );
  const farMesh = new THREE.Mesh(fgeo, farMat);
  farMesh.receiveShadow = false;
  group.add(farMesh);

  // Height field DataTexture for GPU grass tuft placement
  const halfF = new Uint16Array(V * V);
  for (let i = 0; i < V * V; i++) halfF[i] = THREE.DataUtils.toHalfFloat(heights[i]);
  const heightTex = new THREE.DataTexture(halfF, V, V, THREE.RedFormat, THREE.HalfFloatType);
  heightTex.magFilter = heightTex.minFilter = THREE.LinearFilter;
  heightTex.wrapS = heightTex.wrapT = THREE.ClampToEdgeWrapping;
  heightTex.generateMipmaps = false;
  heightTex.needsUpdate = true;

  /* ---------------- 3. Zero-Bug Opaque Rutted & Pebbled Road Mesh ---------------- */
  const LATS = [-6.5, -5.2, -4.2, -3.4, -2.6, -1.9, -1.3, -0.8, -0.35, 0, 0.35, 0.8, 1.3, 1.9, 2.6, 3.4, 4.2, 5.2, 6.5];
  const M = LATS.length;
  const rn = stage.n;
  const rPos = new Float32Array((rn + 1) * M * 3);
  const rAttr = new Float32Array((rn + 1) * M * 2);

  for (let i = 0; i <= rn; i++) {
    const j = i % rn;
    const rx = -stage.tz[j];
    const rz = stage.tx[j];
    for (let m = 0; m < M; m++) {
      const tLat = LATS[m] * wScale;
      const o = i * M + m;
      const bump =
        (fbm(i * 0.13, LATS[m] * 0.31 + 5, 2, 4096, 77) - 0.5) *
        0.07 *
        (1 - smoothstep(3.0 * wScale, 4.5 * wScale, Math.abs(tLat)));
      rPos[o * 3] = stage.px[j] + rx * tLat;
      rPos[o * 3 + 1] = stage.py[j] + roadProfile(tLat, wScale) + bump;
      rPos[o * 3 + 2] = stage.pz[j] + rz * tLat;
      rAttr[o * 2] = tLat;
      rAttr[o * 2 + 1] = i * stage.ds;
    }
  }

  const rIdx = new Uint32Array(rn * (M - 1) * 6);
  q = 0;
  for (let i = 0; i < rn; i++) {
    for (let m = 0; m < M - 1; m++) {
      const a = i * M + m;
      const b = a + 1;
      const c = a + M;
      const d = c + 1;
      rIdx[q++] = a;
      rIdx[q++] = b;
      rIdx[q++] = c;
      rIdx[q++] = b;
      rIdx[q++] = d;
      rIdx[q++] = c;
    }
  }

  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
  rGeo.setAttribute('aRoad', new THREE.BufferAttribute(rAttr, 2));
  rGeo.setIndex(new THREE.BufferAttribute(rIdx, 1));
  rGeo.computeVertexNormals();
  const nrm = rGeo.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < nrm.count; i++) {
    const k = smoothstep(3.0 * wScale, 4.4 * wScale, Math.abs(rAttr[i * 2]));
    const nx = nrm.getX(i) * (1 - k);
    const ny = nrm.getY(i) * (1 - k) + k;
    const nz = nrm.getZ(i) * (1 - k);
    const len = Math.hypot(nx, ny, nz) || 1;
    nrm.setXYZ(i, nx / len, ny / len, nz / len);
  }

  const ROAD_PARS = /* glsl */ `
    uniform sampler2D tGrass;
    uniform sampler2D tDirt;
    uniform sampler2D tNoise;
    uniform sampler2D tSplat;
    varying vec3 vWPos;
    varying vec2 vRoad;
  `;
  const ROAD_MAP = /* glsl */ `
    {
      float t = vRoad.x / max(0.35, uRoadScale);
      float s = vRoad.y;
      float at = abs(t);
      vec4 n1 = texture2D(tNoise, vec2(t * 0.11, s * 0.009));
      vec4 n2 = texture2D(tNoise, vec2(t * 0.37 + 0.3, s * 0.035));
      vec4 n3 = texture2D(tNoise, vWPos.xz * 0.55);
      vec4 n4 = texture2D(tNoise, vWPos.xz * 0.09 + 0.21);
      float rutAArg = (at - 1.05) / 0.48;
      float rutBArg = (at - 2.55) / 0.32;
      float rutA = exp(-(rutAArg * rutAArg));
      float rutB = exp(-(rutBArg * rutBArg)) * 0.55;
      float trk = clamp(rutA + rutB, 0.0, 1.0);
      float streak = smoothstep(0.25, 0.8, n1.r);
      vec3 loose = vec3(0.72, 0.52, 0.32);
      vec3 packed = vec3(0.52, 0.37, 0.23);
      vec3 dark = vec3(0.33, 0.24, 0.15);
      vec3 col = mix(loose, packed, trk * (0.55 + 0.45 * streak));
      col = mix(col, dark, smoothstep(0.5, 1.0, trk) * (0.25 + 0.6 * n2.g));
      col *= 0.86 + 0.28 * n3.a;
      col *= 0.90 + 0.20 * n4.b;

      // Scattered pale stones
      vec2 pc = vWPos.xz * 3.2;
      vec2 ci = floor(pc);
      vec2 cf = fract(pc);
      float peb = 0.0;
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j));
          vec2 id = ci + g;
          vec2 rnd = fract(sin(vec2(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)))) * 43758.5453);
          vec2 o = g + rnd - cf;
          float rr = 0.07 + 0.13 * fract(rnd.x * 7.31);
          peb = max(peb, (1.0 - smoothstep(rr * 0.7, rr, length(o * vec2(1.0, 1.5)))) * step(0.45, fract(rnd.y * 3.7)));
        }
      }
      peb *= 1.0 - smoothstep(18.0, 45.0, length(vWPos - cameraPosition));
      col = mix(col, vec3(0.80, 0.76, 0.70), peb * 0.85);
      float ridge = 1.0 - smoothstep(0.15, 0.8, at);
      col = mix(col, loose * 1.06, ridge * 0.55);

      // Road/dirt verge transition: tDirt is SRGBColorSpace (already linear when sampled), so convert sRGB road col to linear first
      vec3 dirtLin = texture2D(tDirt, vWPos.xz * 0.27).rgb;
      vec3 colLin = pow(max(col, vec3(1e-5)), vec3(2.2));
      float edgeLegacy = smoothstep(2.7, 4.1, at + (n2.r - 0.5) * 1.2);
      vec3 roadLinLegacy = mix(colLin, dirtLin, edgeLegacy);
      float edgeZip = smoothstep(2.7, 4.2, at + (n2.r - 0.5) * 1.3);
      vec3 roadLinZip = mix(colLin, dirtLin, edgeZip);
      vec3 roadPlusVerge = mix(roadLinLegacy, roadLinZip, uZipVer);

      // Blend seamlessly into exact grass shader near outer tuck so zero alpha seam is needed
      vec2 w = vWPos.xz;
      vec3 gA = texture2D(tGrass, w * 0.23).rgb;
      vec3 gB = texture2D(tGrass, w * 0.061 + 0.37).rgb;
      vec3 gC = texture2D(tGrass, w * 0.0137 + 0.11).rgb;
      vec3 gCol = (gA * 0.5 + gB * 0.32 + gC * 0.18) * 0.74;
      vec4 gNz = texture2D(tNoise, w * 0.0041);
      vec4 gNz2 = texture2D(tNoise, w * 0.019 + 0.5);
      float gDry = smoothstep(0.35, 0.75, gNz.r * 0.65 + gNz2.g * 0.35);
      gCol = mix(gCol * vec3(0.80, 1.0, 0.72), gCol * vec3(1.16, 1.06, 0.78), gDry);
      vec4 sp = texture2D(tSplat, w / ${WORLD_SIZE.toFixed(1)} + 0.5);
      gCol *= mix(1.0, 0.55, sp.g);

      float outerGrass = smoothstep(3.55, 4.70, at + (n2.b - 0.5) * 1.2);
      vec3 finalCol = mix(roadPlusVerge, gCol, outerGrass);
      if (uSnowMix > 0.01) {
        finalCol = mix(finalCol, vec3(0.76, 0.82, 0.89), uSnowMix * 0.72);
      }
      diffuseColor.rgb = finalCol;
    }
  `;

  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0,
    transparent: false,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  roadMatRef = roadMat;
  patchGroundMat(
    roadMat,
    ROAD_PARS,
    ROAD_MAP,
    'attribute vec2 aRoad;\nvarying vec3 vWPos;\nvarying vec2 vRoad;',
    'vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoad = aRoad;',
    'rec_zip_road_v1',
  );
  const roadMesh = new THREE.Mesh(rGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.renderOrder = 0; // Explicitly sits behind TireMarks (2) & WeatherOverlays (1)
  roadMesh.frustumCulled = false;
  group.add(roadMesh);

  /* ---------------- 4. Vegetation (Crossed-Quad Trees/Bushes + Tussocks + Meadow Grass + Fence) ---------------- */
  const shade: ShadeBlob[] = [];
  const rng = mulberry32(20260607);
  const hit: RoadHit = { d: 0, signedLeftDist: 0, h: 0, index: 0, s: 0 };
  const sample: RoadSample = { x: 0, z: 0, h: 0, tx: 0, tz: 0 };
  const plantsA: Plant[] = [];
  const plantsB: Plant[] = [];
  const s0 = 0; // index 0 was rotated to [200, 0]!

  const groundY = (x: number, z: number, radius: number) => {
    let m = stage.terrainHeight(x, z);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      m = Math.min(m, stage.terrainHeight(x + Math.cos(a) * radius, z + Math.sin(a) * radius));
    }
    return m;
  };

  const addTree = (kind: 'A' | 'B', x: number, z: number, h: number, lift = 0) => {
    const w = kind === 'A' ? h * 0.75 * (0.92 + rng() * 0.3) : h * 0.5 * (0.85 + rng() * 0.25);
    const y = groundY(x, z, w * 0.22) - 0.15 + lift;
    const v = 0.78 + rng() * 0.32;
    const p: Plant = {
      x,
      y,
      z,
      w,
      h,
      u0: 0,
      v0: 0,
      u1: 1,
      v1: 1,
      tr: (kind === 'A' ? 1.12 : 1.3) * v,
      tg: (kind === 'A' ? 1.24 : 1.45) * v,
      tb: (kind === 'A' ? 0.92 : 1.05) * v,
      phase: rng() * 100,
      flip: rng() > 0.5 ? 1 : 0,
      bush: 0,
    };
    (kind === 'A' ? plantsA : plantsB).push(p);
    shade.push({ x, z, r: w * 0.42 });
  };

  const addAlong = (s: number, lat: number, kind: 'A' | 'B', h: number) => {
    stage.sample(s, sample);
    const x = sample.x - sample.tz * lat;
    const z = sample.z + sample.tx * lat;
    addTree(kind, x, z, h);
    if (colliders && Math.abs(lat) < 15) colliders.addCircle(x, z, 0.4);
  };

  const addBush = (kind: 'A' | 'B', x: number, z: number, w: number) => {
    const h = kind === 'A' ? w / 1.2 : w;
    const y = groundY(x, z, w * 0.45) - h * 0.08;
    const v = 0.95 + rng() * 0.35;
    const p: Plant = {
      x,
      y,
      z,
      w,
      h,
      u0: kind === 'A' ? 0.06 : 0.1,
      v0: kind === 'A' ? 0.05 : 0.25,
      u1: kind === 'A' ? 0.94 : 0.9,
      v1: kind === 'A' ? 0.6 : 0.65,
      tr: (kind === 'A' ? 1.2 : 1.25) * v,
      tg: (kind === 'A' ? 1.3 : 1.4) * v,
      tb: (kind === 'A' ? 0.95 : 1.0) * v,
      phase: rng() * 100,
      flip: rng() > 0.5 ? 1 : 0,
      bush: 1,
    };
    (kind === 'A' ? plantsA : plantsB).push(p);
    shade.push({ x, z, r: w * 0.4 });
  };

  // Hero oak & spruce wood around start & first 100m bend
  addTree('A', 226, -54, 17, 2.5);
  addTree('A', 233, -88, 15, 1.5);
  for (let s = s0 - 15; s < s0 + 150; s += 15) {
    addAlong(s + (rng() - 0.5) * 5, -(15 + rng() * 12), 'A', 13 + rng() * 6);
  }
  for (let s = s0 - 30; s < s0 + 170; s += 5.5) {
    addAlong(s + (rng() - 0.5) * 3, 10.5 + rng() * 9, 'B', 15 + rng() * 7);
  }
  for (let s = s0 - 40; s < s0 + 210; s += 7) {
    addAlong(s + (rng() - 0.5) * 5, 24 + rng() * 14, rng() > 0.2 ? 'B' : 'A', 15 + rng() * 7);
  }
  for (let s = s0 - 60; s < s0 + 240; s += 12) {
    addAlong(s + (rng() - 0.5) * 8, 45 + rng() * 30, rng() > 0.4 ? 'B' : 'A', 13 + rng() * 8);
  }

  const wood: [number, number, number][] = [
    [213, -72, 16],
    [204, -113, 17],
    [180, -150, 17],
    [143, -174, 17],
    [217, -100, 18],
    [201, -137, 18],
    [176, -167, 17],
    [150, -187, 18],
    [226, -88, 17],
    [232, -122, 18],
    [196, -163, 17],
    [120, -196, 17],
    [240, -150, 17],
    [166, -200, 16],
    [177, -184, 18],
    [163, -193, 17],
    [191, -181, 18],
    [152, -202, 17],
    [135, -205, 18],
    [205, -190, 17],
  ];
  for (const [wx, wz, wh] of wood) addTree('B', wx, wz, wh);

  // Procedural interior forest
  const roadSafeTree = 9.0 * Math.max(0.65, wScale);
  for (let k = 0; k < 9500; k++) {
    const x = (rng() * 2 - 1) * (HALF - 6);
    const z = (rng() * 2 - 1) * (HALF - 6);
    stage.nearest(x, z, hit);
    if (hit.d < roadSafeTree) continue;
    const forest = fbm(x / 150 + 9.1, z / 150 + 4.3, 3, 4096, 555);
    let dens = smoothstep(0.4, 0.58, forest);
    dens *= smoothstep(50, 68, Math.hypot(x - 174, z + 40));
    dens *= smoothstep(9, 24, hit.d) * 0.75 + 0.25;
    if (rng() > dens) continue;
    const kind = fbm(x / 95 + 2.2, z / 95 + 8.8, 2, 4096, 777) + (rng() - 0.5) * 0.25 > 0.62 ? 'A' : 'B';
    addTree(kind, x, z, kind === 'A' ? 9 + rng() * 7 : 12 + rng() * 9);
    if (colliders && hit.d < 15) colliders.addCircle(x, z, 0.36);
  }

  // Distant woods on horizon hills
  for (let k = 0; k < 17000; k++) {
    const ang = rng() * Math.PI * 2;
    const r = 450 + Math.pow(rng(), 1.5) * 1150;
    const x = Math.cos(ang) * r;
    const z = Math.sin(ang) * r;
    const edge = Math.max(Math.abs(x), Math.abs(z));
    if (edge < HALF + 4) continue;
    if (fbm(x / 220 + 3.3, z / 220 + 6.1, 3, 4096, 616) < 0.4) continue;
    const kind = rng() > 0.3 ? 'B' : 'A';
    const h = kind === 'A' ? 11 + rng() * 11 : 14 + rng() * 11;
    const y = base(x, z) - 14 * (1 - smoothstep(425, 485, edge)) - 2.5;
    const w = kind === 'A' ? h * 0.75 : h * 0.5;
    const v = 0.75 + rng() * 0.3;
    (kind === 'A' ? plantsA : plantsB).push({
      x,
      y,
      z,
      w,
      h,
      u0: 0,
      v0: 0,
      u1: 1,
      v1: 1,
      tr: (kind === 'A' ? 1.12 : 1.3) * v,
      tg: (kind === 'A' ? 1.24 : 1.45) * v,
      tb: (kind === 'A' ? 0.92 : 1.05) * v,
      phase: rng() * 100,
      flip: rng() > 0.5 ? 1 : 0,
      bush: 0,
    });
  }

  // Bushes on road verges & open hillside
  for (let s = 0; s < stage.length; s += 2.3) {
    stage.sample(s, sample);
    for (const side of [-1, 1]) {
      if (rng() > 0.3) continue;
      if (side < 0 && s > s0 && s < s0 + 60) continue;
      const lat = side * (6.2 * wScale + rng() * 6);
      const x = sample.x - sample.tz * lat + (rng() - 0.5) * 1.5;
      const z = sample.z + sample.tx * lat + (rng() - 0.5) * 1.5;
      stage.nearest(x, z, hit);
      if (hit.d < 5.4 * wScale) continue;
      addBush(rng() > 0.4 ? 'A' : 'B', x, z, 1.4 + rng() * 1.6);
    }
  }
  for (let k = 0; k < 2600; k++) {
    const x = (rng() * 2 - 1) * (HALF - 10);
    const z = (rng() * 2 - 1) * (HALF - 10);
    stage.nearest(x, z, hit);
    if (hit.d < 7 * wScale) continue;
    const patch = fbm(x / 60 + 4.4, z / 60 + 1.2, 2, 4096, 909);
    if (rng() > smoothstep(0.45, 0.62, patch) * 0.8) continue;
    addBush(rng() > 0.4 ? 'A' : 'B', x, z, 1.8 + rng() * 2.6);
  }

  // Paint crown shade into G channel of splat canvas
  sctx.globalCompositeOperation = 'lighter';
  sctx.fillStyle = 'rgb(0,255,0)';
  sctx.globalAlpha = 0.2;
  for (const b of shade) {
    sctx.beginPath();
    sctx.arc((b.x + HALF) * splatK, (b.z + HALF) * splatK, b.r * splatK, 0, Math.PI * 2);
    sctx.fill();
  }
  sctx.globalAlpha = 1;
  sctx.globalCompositeOperation = 'source-over';
  splat.needsUpdate = true;

  // Crossed-quad plant ShaderMaterial (linear HDR output for Simulation PostPipeline, GLSL ES 1.00 occlusion dither)
  const PLANT_VERT = /* glsl */ `
    #include <common>
    #include <shadowmap_pars_vertex>
    attribute float aPlane;
    attribute vec3 iPos;
    attribute vec2 iScale;
    attribute vec4 iUv;
    attribute vec3 iTint;
    attribute vec3 iMisc;
    uniform float uTime;
    varying vec2 vUv;
    varying vec2 vQuad;
    varying vec3 vTint;
    varying vec3 vWorld;
    varying vec3 vN;
    varying float vH;
    varying float vBush;
    void main() {
      vec2 toCam = cameraPosition.xz - iPos.xz;
      float tl = length(toCam);
      toCam = tl > 1e-3 ? toCam / tl : vec2(0.0, 1.0);
      vec2 right = vec2(toCam.y, -toCam.x);
      float x = position.x;
      float h = position.y;
      vec2 ax = aPlane < 0.5 ? right : toCam;
      float ph = iMisc.x;
      float sway = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.7 + ph * 1.9) * 0.25 + sin(uTime * 5.3 + ph * 3.1 + x * 4.0) * 0.1;
      float bend = h * h * iScale.y * 0.010;
      vec3 wp = vec3(iPos.x + ax.x * x * iScale.x, iPos.y + h * iScale.y, iPos.z + ax.y * x * iScale.x);
      wp.x += sway * bend;
      wp.z += sway * bend * 0.6;
      vec3 rawN = aPlane < 0.5
        ? vec3(right.x * x * 2.0, (h - 0.3) * 1.4, right.y * x * 2.0) + vec3(toCam.x, 0.0, toCam.y) * 0.35
        : vec3(toCam.x * x * 2.0, (h - 0.3) * 1.4, toCam.y * x * 2.0) + vec3(right.x, 0.0, right.y) * 0.3;
      float nLen = length(rawN);
      vec3 nrm = nLen > 1e-4 ? rawN / nLen : vec3(0.0, 1.0, 0.0);
      vec2 quv = vec2(mix(uv.x, 1.0 - uv.x, step(0.5, iMisc.z)), uv.y);
      vUv = mix(iUv.xy, iUv.zw, quv);
      vQuad = quv;
      vTint = iTint;
      vWorld = wp;
      vN = nrm;
      vH = h;
      vBush = iMisc.y;
      vec4 worldPosition = vec4(wp, 1.0);
      vec4 mvPosition = viewMatrix * worldPosition;
      gl_Position = projectionMatrix * mvPosition;
      #include <shadowmap_vertex>
    }
  `;

  const PLANT_FRAG = /* glsl */ `
    #include <common>
    #include <packing>
    #include <bsdfs>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>
    #include <shadowmask_pars_fragment>
    uniform sampler2D map;
    uniform vec3 uSunDir;
    uniform vec3 uSunCol;
    uniform vec3 uSkyCol;
    uniform vec3 uGroundCol;
    uniform vec3 uOccCam;
    uniform vec3 uOccCar;
    uniform float uSnowMix;
    uniform float uZipVer;
    ${FOG_SHADER_SNIPPET}
    varying vec2 vUv;
    varying vec2 vQuad;
    varying vec3 vTint;
    varying vec3 vWorld;
    varying vec3 vN;
    varying float vH;
    varying float vBush;
    float occDitherRec(vec2 p) {
      float x = mod(floor(p.x), 4.0);
      float y = mod(floor(p.y), 4.0);
      float m0 = 2.0 * mod(mod(x, 2.0) + mod(y, 2.0), 2.0) + mod(y, 2.0);
      float m1 = 2.0 * mod(floor(x * 0.5) + floor(y * 0.5), 2.0) + floor(y * 0.5);
      return (4.0 * m0 + m1 + 0.5) / 16.0;
    }
    void main() {
      {
        vec3 sc = uOccCar - uOccCam;
        float L2 = max(dot(sc, sc), 1.0);
        float tOcc = clamp(dot(vWorld - uOccCam, sc) / L2, 0.0, 1.0);
        float dOcc = length(vWorld - (uOccCam + sc * tOcc));
        float camDist = length(vWorld - uOccCam);
        float lineK = (1.0 - smoothstep(0.84, 0.96, tOcc)) * (1.0 - smoothstep(2.4 + 2.8 * tOcc, 4.6 + 4.0 * tOcc, dOcc)) * (1.0 - smoothstep(95.0, 145.0, camDist));
        float nearK = 1.0 - smoothstep(5.5, 11.5, camDist);
        if (occDitherRec(gl_FragCoord.xy) < max(lineK, nearK) * 0.98) discard;
      }

      vec4 t = texture2D(map, vUv);
      float a = t.a;
      if (vBush > 0.5) {
        vec2 q = (vQuad - 0.5) * 2.0;
        float ph = vTint.x * 31.0 + vTint.y * 17.0;
        float wav = sin(vQuad.x * 21.0 + ph) * sin(vQuad.y * 17.0 + ph * 1.3) * 0.17;
        a *= 1.0 - smoothstep(0.68, 0.97, length(q * vec2(1.0, 1.04)) + wav);
        a *= smoothstep(0.0, 0.2, 1.0 - vQuad.y);
      }
      float aa = clamp((a - 0.5) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
      if (aa <= 0.0) discard;

      vec3 alb = pow(clamp(t.rgb / max(t.a, 0.02), vec3(1e-5), vec3(1.0)), vec3(2.2));
      float lum = dot(alb, vec3(0.3, 0.6, 0.1));
      float clump = smoothstep(0.008, 0.17, lum);
      alb *= vTint * mix(0.68, 1.06, clump);
      if (uSnowMix > 0.01) {
        alb = mix(alb, vec3(0.82, 0.87, 0.93), uSnowMix * (0.45 + 0.35 * smoothstep(0.4, 0.9, vH)));
      }

      float vNLen = length(vN);
      vec3 N = vNLen > 1e-4 ? vN / vNLen : vec3(0.0, 1.0, 0.0);
      float ndl = dot(N, uSunDir);
      float sunTerm = smoothstep(-0.45, 0.7, ndl);
      float shadow = getShadowMask();
      vec3 amb = mix(uGroundCol, uSkyCol, N.y * 0.5 + 0.5);
      vec3 toEye = cameraPosition - vWorld;
      float vLen = length(toEye);
      vec3 V = vLen > 1e-4 ? toEye / vLen : vec3(0.0, 0.0, 1.0);
      float backCos = clamp(dot(-V, uSunDir), 0.0, 1.0);
      float back = backCos > 1e-4 ? pow(backCos, 10.0) : 0.0;
      vec3 light = amb * 1.35 * mix(0.85, 1.05, clump)
                 + uSunCol * sunTerm * mix(0.55, 1.0, shadow) * mix(0.7, 1.05, clump)
                 + uSunCol * back * mix(1.45, 1.60, uZipVer) * vec3(0.95, 1.0, 0.35) * clump * mix(0.4, 1.0, shadow);
      vec3 col = max(alb * light, vec3(0.0));
      col *= mix(0.72, 1.0, smoothstep(0.0, 0.45, vH));
      col = applyRecFog(col, vWorld, uSunDir);
      gl_FragColor = vec4(col, aa);
    }
  `;

  const PLANT_DEPTH_VERT = /* glsl */ `
    attribute float aPlane;
    attribute vec3 iPos;
    attribute vec2 iScale;
    attribute vec4 iUv;
    attribute vec3 iTint;
    attribute vec3 iMisc;
    uniform float uTime;
    varying vec2 vUv;
    varying vec2 vQuad;
    varying vec3 vTint;
    varying float vBush;
    void main() {
      vec2 toCam = cameraPosition.xz - iPos.xz;
      float tl = length(toCam);
      toCam = tl > 1e-3 ? toCam / tl : vec2(0.0, 1.0);
      vec2 right = vec2(toCam.y, -toCam.x);
      vec2 ax = aPlane < 0.5 ? right : toCam;
      float x = position.x;
      float h = position.y;
      float ph = iMisc.x;
      float sway = sin(uTime * 1.1 + ph) * 0.6;
      vec3 wp = vec3(iPos.x + ax.x * x * iScale.x, iPos.y + h * iScale.y, iPos.z + ax.y * x * iScale.x);
      wp.x += sway * h * h * iScale.y * 0.010;
      vec2 quv = vec2(mix(uv.x, 1.0 - uv.x, step(0.5, iMisc.z)), uv.y);
      vUv = mix(iUv.xy, iUv.zw, quv);
      vQuad = quv;
      vTint = iTint;
      vBush = iMisc.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }
  `;

  const PLANT_DEPTH_FRAG = /* glsl */ `
    uniform sampler2D map;
    varying vec2 vUv;
    varying vec2 vQuad;
    varying vec3 vTint;
    varying float vBush;
    void main() {
      float a = texture2D(map, vUv).a;
      if (vBush > 0.5) {
        vec2 q = (vQuad - 0.5) * 2.0;
        float ph = vTint.x * 31.0 + vTint.y * 17.0;
        float wav = sin(vQuad.x * 21.0 + ph) * sin(vQuad.y * 17.0 + ph * 1.3) * 0.17;
        a *= 1.0 - smoothstep(0.68, 0.97, length(q * vec2(1.0, 1.04)) + wav);
        a *= smoothstep(0.0, 0.2, 1.0 - vQuad.y);
      }
      if (a < 0.5) discard;
      gl_FragColor = vec4(1.0);
    }
  `;

  const makePlantMesh = (plants: Plant[], map: THREE.Texture) => {
    const pGeo = new THREE.InstancedBufferGeometry();
    const pPos: number[] = [];
    const pUv: number[] = [];
    const pPlane: number[] = [];
    const pIdx: number[] = [];
    for (let p = 0; p < 2; p++) {
      const o = p * 4;
      pPos.push(-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0);
      pUv.push(0, 1, 1, 1, 1, 0, 0, 0);
      pPlane.push(p, p, p, p);
      pIdx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
    pGeo.setAttribute('uv', new THREE.Float32BufferAttribute(pUv, 2));
    pGeo.setAttribute('aPlane', new THREE.Float32BufferAttribute(pPlane, 1));
    pGeo.setIndex(pIdx);

    const n = plants.length;
    const iPos = new Float32Array(n * 3);
    const iScale = new Float32Array(n * 2);
    const iUv = new Float32Array(n * 4);
    const iTint = new Float32Array(n * 3);
    const iMisc = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = plants[i];
      iPos.set([p.x, p.y, p.z], i * 3);
      iScale.set([p.w, p.h], i * 2);
      iUv.set([p.u0, p.v0, p.u1, p.v1], i * 4);
      iTint.set([p.tr, p.tg, p.tb], i * 3);
      iMisc.set([p.phase, p.bush, p.flip], i * 3);
    }
    pGeo.setAttribute('iPos', new THREE.InstancedBufferAttribute(iPos, 3));
    pGeo.setAttribute('iScale', new THREE.InstancedBufferAttribute(iScale, 2));
    pGeo.setAttribute('iUv', new THREE.InstancedBufferAttribute(iUv, 4));
    pGeo.setAttribute('iTint', new THREE.InstancedBufferAttribute(iTint, 3));
    pGeo.setAttribute('iMisc', new THREE.InstancedBufferAttribute(iMisc, 3));
    pGeo.instanceCount = n;
    pGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
        uTime,
        uSunDir,
        uSunCol,
        uSkyCol,
        uGroundCol,
        uRecFogCool: uFogCool,
        uRecFogWarm: uFogWarm,
        uRecFogDensity: uFogDensity,
        uRecFogPow,
        uRecFogMax,
        uZipVer,
        uOccCam: OCCLUSION.uOccCam,
        uOccCar: OCCLUSION.uOccCar,
        uSnowMix,
        map: { value: map },
      },
      vertexShader: PLANT_VERT,
      fragmentShader: PLANT_FRAG,
      lights: true,
      side: THREE.DoubleSide,
      alphaToCoverage: true,
    });

    const mesh = new THREE.Mesh(pGeo, mat);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.customDepthMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime, map: { value: map } },
      vertexShader: PLANT_DEPTH_VERT,
      fragmentShader: PLANT_DEPTH_FRAG,
      side: THREE.DoubleSide,
    });
    return mesh;
  };

  group.add(makePlantMesh(plantsA, assets.treeA));
  group.add(makePlantMesh(plantsB, assets.treeB));

  /* ---------------- 5. Camera-Tiling GPU Meadow Grass Tufts & Tussocks ---------------- */
  const TUFT_VERT = /* glsl */ `
    #include <common>
    #include <shadowmap_pars_vertex>
    attribute vec4 aSeed;
    attribute vec3 aTint;
    attribute vec2 aBlade;
    uniform sampler2D tHeight;
    uniform sampler2D tSplat;
    uniform sampler2D tNoise;
    uniform sampler2D tGrass;
    uniform vec3 uSunDir;
    uniform float uTime;
    uniform float uTile;
    uniform vec3 uGrid;
    varying float vH;
    varying vec3 vTint;
    varying float vSide;
    varying vec3 vGround;
    varying vec3 vWorld;
    varying float vBack;
    void main() {
      vec2 wxz = aSeed.xy;
      float fade = 1.0;
      if (uTile > 0.0) {
        vec2 cell = mod(aSeed.xy - cameraPosition.xz + uTile * 0.5, uTile) - uTile * 0.5;
        wxz = cameraPosition.xz + cell;
        fade = 1.0 - smoothstep(uTile * 0.36, uTile * 0.5, length(cell));
      }
      vec2 huv = clamp(((wxz + uGrid.x) / uGrid.y + 0.5) / uGrid.z, vec2(0.0), vec2(1.0));
      float h = texture2D(tHeight, huv).r;
      vec4 sp = texture2D(tSplat, clamp(wxz / ${WORLD_SIZE.toFixed(1)} + 0.5, vec2(0.0), vec2(1.0)));
      float keep = 1.0 - smoothstep(0.20, 0.52, sp.r);
      float size = aSeed.w * keep * fade;
      float c = cos(aSeed.z);
      float s = sin(aSeed.z);
      vec3 lp = position;
      lp.xz = vec2(c * lp.x - s * lp.z, s * lp.x + c * lp.z) * size;
      lp.y *= size;
      float gust = sin(uTime * 1.7 + wxz.x * 0.35 + wxz.y * 0.27) * 0.5 + sin(uTime * 3.1 + wxz.x * 0.9) * 0.25;
      lp.x += gust * aBlade.x * aBlade.x * 0.12 * size;
      lp.z += gust * aBlade.x * aBlade.x * 0.07 * size;
      vec3 wp = vec3(wxz.x, h, wxz.y) + lp;
      vec4 nz = texture2D(tNoise, wxz * 0.0041);
      vec4 nz2 = texture2D(tNoise, wxz * 0.019 + 0.5);
      float dry = smoothstep(0.35, 0.75, nz.r * 0.65 + nz2.g * 0.35);
      vTint = aTint * mix(vec3(0.80, 1.0, 0.72), vec3(1.16, 1.06, 0.78), dry) * mix(1.0, 0.6, sp.g);
      vGround = texture2D(tGrass, wxz * 0.23).rgb;
      vH = aBlade.x;
      vSide = aBlade.y;
      vWorld = wp;
      vec3 toEye = cameraPosition - wp;
      float vLen = length(toEye);
      vec3 V = vLen > 1e-4 ? toEye / vLen : vec3(0.0, 0.0, 1.0);
      float backCos = max(dot(-V, uSunDir), 0.0);
      float backCos2 = backCos * backCos;
      vBack = backCos2 * backCos2 * backCos2;
      vec4 worldPosition = vec4(wp, 1.0);
      vec4 mvPosition = viewMatrix * worldPosition;
      gl_Position = projectionMatrix * mvPosition;
      #include <shadowmap_vertex>
    }
  `;

  const TUFT_FRAG = /* glsl */ `
    #include <common>
    #include <packing>
    #include <bsdfs>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>
    #include <shadowmask_pars_fragment>
    uniform vec3 uSunDir;
    uniform vec3 uSunCol;
    uniform vec3 uSkyCol;
    uniform vec3 uGroundCol;
    uniform float uSnowMix;
    uniform float uZipVer;
    ${FOG_SHADER_SNIPPET}
    varying float vH;
    varying vec3 vTint;
    varying float vSide;
    varying vec3 vGround;
    varying vec3 vWorld;
    varying float vBack;
    void main() {
      vec3 alb = vGround * mix(0.85, 1.55, pow(max(vH, 1e-4), 1.2)) * vTint;
      alb *= 0.94 + 0.12 * vSide;
      if (uSnowMix > 0.01) {
        alb = mix(alb, vec3(0.84, 0.89, 0.95), uSnowMix * (0.55 + 0.35 * vH));
      }
      float shadow = getShadowMask();
      vec3 light = mix(uGroundCol, uSkyCol, 0.85) * 1.3 + uSunCol * (0.45 + 0.55 * shadow) * (0.8 + 0.2 * vH);
      light += uSunCol * vBack * mix(1.20, 1.30, uZipVer) * vH * vec3(0.95, 1.0, 0.4);
      vec3 col = applyRecFog(alb * light, vWorld, uSunDir);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const buildTuftGeometry = (
    blades: number,
    seed: number,
    bw0: number,
    bw1: number,
    lean0: number,
    lean1: number,
  ) => {
    const tRng = mulberry32(seed);
    const tPos: number[] = [];
    const tBlade: number[] = [];
    const tIdx: number[] = [];
    for (let b = 0; b < blades; b++) {
      const ang = tRng() * Math.PI * 2;
      const r0 = Math.sqrt(tRng()) * 0.32;
      const bx = Math.cos(ang) * r0;
      const bz = Math.sin(ang) * r0;
      const la = ang + (tRng() - 0.5) * 1.2;
      const lean = lean0 + tRng() * (lean1 - lean0);
      const dx = Math.cos(la);
      const dz = Math.sin(la);
      const sx = -dz;
      const sz = dx;
      const bh = 0.55 + tRng() * 0.45;
      const bw = bw0 + tRng() * bw1;
      const o = tPos.length / 3;
      for (const lv of [0, 0.5]) {
        const cx = bx + dx * lean * lv * lv * bh;
        const cz = bz + dz * lean * lv * lv * bh;
        const w = bw * (1 - lv * 0.55);
        tPos.push(cx - sx * w, lv * bh, cz - sz * w, cx + sx * w, lv * bh, cz + sz * w);
        tBlade.push(lv, -1, lv, 1);
      }
      tPos.push(bx + dx * lean * bh, bh, bz + dz * lean * bh);
      tBlade.push(1, 0);
      tIdx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
    geo.setAttribute('aBlade', new THREE.Float32BufferAttribute(tBlade, 2));
    geo.setIndex(tIdx);
    return geo;
  };

  const makeTuftMesh = (
    baseGeo: THREE.BufferGeometry,
    seeds: Float32Array,
    tints: Float32Array,
    count: number,
    tile: number,
  ) => {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', baseGeo.getAttribute('position'));
    geo.setAttribute('aBlade', baseGeo.getAttribute('aBlade'));
    geo.setIndex(baseGeo.getIndex());
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3));
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
        uTime,
        uSunDir,
        uSunCol,
        uSkyCol,
        uGroundCol,
        uRecFogCool: uFogCool,
        uRecFogWarm: uFogWarm,
        uRecFogDensity: uFogDensity,
        uRecFogPow,
        uRecFogMax,
        uZipVer,
        uSnowMix,
        tHeight: { value: heightTex },
        tSplat: { value: splat },
        tNoise: { value: assets.noise },
        tGrass: { value: assets.grass },
        uTile: { value: tile },
        uGrid: { value: new THREE.Vector3(HALF, CELL, V) },
      },
      vertexShader: TUFT_VERT,
      fragmentShader: TUFT_FRAG,
      lights: true,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  };

  const meadowGeo = buildTuftGeometry(7, 31337, 0.012, 0.011, 0.18, 0.5);
  const TILE = 72;
  const COUNT = 20000;
  const mSeeds = new Float32Array(COUNT * 4);
  const mTints = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    mSeeds.set([rng() * TILE, rng() * TILE, rng() * Math.PI * 2, 0.4 + rng() * 0.5], i * 4);
    const v = 0.78 + rng() * 0.5;
    const straw = rng() > 0.8 ? 1.35 : 1;
    mTints.set([v * straw, v, v * (0.85 + rng() * 0.3)], i * 3);
  }
  group.add(makeTuftMesh(meadowGeo, mSeeds, mTints, COUNT, TILE));

  const tussockGeo = buildTuftGeometry(10, 777, 0.026, 0.02, 0.35, 0.75);
  const tuss: number[] = [];
  const tussTint: number[] = [];
  const pushTussock = (x: number, z: number, size: number) => {
    tuss.push(x, z, rng() * Math.PI * 2, size);
    const v = 0.85 + rng() * 0.4;
    tussTint.push(v, v, v * (0.8 + rng() * 0.3));
  };
  for (let s = 0; s < stage.length; s += 0.36) {
    stage.sample(s, sample);
    for (const side of [-1, 1]) {
      if (rng() > (side < 0 ? 0.7 : 0.5)) continue;
      const lat = side * (4.5 * wScale + Math.pow(rng(), 1.5) * 4.5);
      pushTussock(sample.x - sample.tz * lat, sample.z + sample.tx * lat, 0.65 + rng() * 0.55);
    }
  }
  for (let k = 0; k < 2400; k++) {
    const s = s0 - 25 + rng() * 190;
    stage.sample(s, sample);
    const lat = -(5 * wScale + Math.pow(rng(), 1.3) * 20);
    const x = sample.x - sample.tz * lat + (rng() - 0.5) * 2;
    const z = sample.z + sample.tx * lat + (rng() - 0.5) * 2;
    stage.nearest(x, z, hit);
    if (hit.d < 4.6 * wScale) continue;
    pushTussock(x, z, 0.75 + rng() * 0.6);
  }
  group.add(makeTuftMesh(tussockGeo, new Float32Array(tuss), new Float32Array(tussTint), tuss.length / 4, 0));

  /* ---------------- 6. Wooden Fence Posts ---------------- */
  const postGeo = new THREE.BoxGeometry(0.1, 1.2, 0.1);
  postGeo.translate(0, 0.6, 0);
  const posts: THREE.Matrix4[] = [];
  const m4 = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);
  const p3 = new THREE.Vector3();
  const addFence = (sFrom: number, sTo: number, lateral: number) => {
    let prevX = 0;
    let prevZ = 0;
    let hasPrev = false;
    for (let s = sFrom; s < sTo; s += 3.4) {
      stage.sample(s, sample);
      const x = sample.x - sample.tz * lateral;
      const z = sample.z + sample.tx * lateral;
      p3.set(x, stage.terrainHeight(x, z) - 0.12, z);
      euler.set(
        (rng() - 0.5) * 0.14,
        Math.atan2(sample.tx, sample.tz) + (rng() - 0.5) * 0.3,
        (rng() - 0.5) * 0.14,
      );
      quat.setFromEuler(euler);
      m4.compose(p3, quat, one);
      posts.push(m4.clone());
      if (colliders && Math.abs(lateral) < 12) {
        colliders.addCircle(x, z, 0.22);
        if (hasPrev) colliders.addSegment(prevX, prevZ, x, z, 0.18);
      }
      prevX = x;
      prevZ = z;
      hasPrev = true;
    }
  };
  addFence(s0 - 20, s0 + 150, 6.3);
  addFence(s0 + 10, s0 + 110, -33);

  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x2c2219, roughness: 1, metalness: 0 });
  fenceMatRef = fenceMat;
  const fence = new THREE.InstancedMesh(
    postGeo,
    fenceMat,
    posts.length,
  );
  posts.forEach((m, i) => fence.setMatrixAt(i, m));
  fence.instanceMatrix.needsUpdate = true;
  fence.castShadow = true;
  fence.receiveShadow = true;
  fence.frustumCulled = false;
  fence.computeBoundingSphere();
  group.add(fence);
  syncLightUniforms();

  return {
    updateCam(_cam: THREE.Vector3) {
      syncLightUniforms();
    },
    setSnow(on: boolean) {
      curSnow = on;
      syncLightUniforms();
    },
    setNight(on: boolean) {
      curNight = on;
      syncLightUniforms();
    },
    setLegacyMode(legacy: boolean) {
      curLegacy = legacy;
      syncLightUniforms();
    },
  };
}
