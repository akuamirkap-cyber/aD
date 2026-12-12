// Vegetation: stylised pines, spruces and birches (instanced, two LODs), plus a near-camera
// detail layer of grass tufts, wild flowers, bushes and mossy rocks.

import * as THREE from 'three';
import { Stage } from './stage';
import { lerp, mulberry32, hash2 } from './math';
import { addSnow, SNOW } from './world';
import { applyOcclusionFade } from '../occlusion';
import type { ColliderWorld } from '../colliders';
import {
  applyWatercolorTreeShader,
  buildAorGrassTuftGeometry,
  buildAorWildflowerGeometry,
  createAorGrassMaterial,
} from '../stylizedFoliage';

export type RGB = [number, number, number];
const lin = (hex: number): RGB => {
  const f = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [f(((hex >> 16) & 255) / 255), f(((hex >> 8) & 255) / 255), f((hex & 255) / 255)];
};
const mix3 = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Minimal flat-shaded geometry builder with per-vertex colours. */
export class GeoBuilder {
  pos: number[] = [];
  col: number[] = [];
  /** per-vertex snow weight (0 = none, 1 = fully covered) */
  sw: number[] = [];
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, ca: RGB, cb: RGB, cc: RGB, sa = 1, sb = 1, sc = 1): void {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    this.sw.push(sa, sb, sc);
  }
  quad(a: number[], b: number[], c: number[], d: number[], ca: RGB, cb: RGB, cc: RGB, cd: RGB, s = 1): void {
    this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], ca, cb, cc, s, s, s);
    this.tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], ca, cc, cd, s, s, s);
  }
  /** cone with its base ring at height cy and apex at cy + h */
  cone(cx: number, cy: number, cz: number, r: number, h: number, sides: number, cBase: RGB, cTip: RGB, rot = 0): void {
    for (let i = 0; i < sides; i++) {
      const a0 = rot + (i / sides) * Math.PI * 2;
      const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
      // snow lies thick towards the trunk / top of each tier, the outer rim stays green
      this.tri(cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r, cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r, cx, cy + h, cz, cBase, cBase, cTip, 0.3, 0.3, 1);
    }
  }
  /** tapered cylinder without caps */
  cyl(cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, sides: number, c0: RGB, c1: RGB, rot = 0): void {
    for (let i = 0; i < sides; i++) {
      const a0 = rot + (i / sides) * Math.PI * 2;
      const a1 = rot + ((i + 1) / sides) * Math.PI * 2;
      const b0 = [cx + Math.cos(a0) * r0, y0, cz + Math.sin(a0) * r0];
      const b1 = [cx + Math.cos(a1) * r0, y0, cz + Math.sin(a1) * r0];
      const t0 = [cx + Math.cos(a0) * r1, y1, cz + Math.sin(a0) * r1];
      const t1 = [cx + Math.cos(a1) * r1, y1, cz + Math.sin(a1) * r1];
      this.quad(b1, b0, t0, t1, c0, c0, c1, c1, 0.12);
    }
  }
  /** axis-aligned box */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: RGB, topColor: RGB = color): void {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color, color, color, color, 0.2);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color, color, color, color, 0.2);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color, color, color, color, 0.2);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color, color, color, color, 0.2);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], topColor, topColor, topColor, topColor, 1);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color, color, color, color, 0);
  }
  /** jittered icosahedron blob */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, cLow: RGB, cHigh: RGB, jitter: number, seed: number): void {
    const p = ICO.getAttribute('position');
    const pt = (i: number): number[] => {
      const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
      const key = Math.round(vx * 50) * 73856093 + Math.round(vy * 50) * 19349663 + Math.round(vz * 50) * 83492791;
      const j = 1 + (hash2(key, seed, 3) - 0.5) * 2 * jitter;
      return [cx + vx * rx * j, cy + vy * ry * j, cz + vz * rz * j];
    };
    for (let i = 0; i < p.count; i += 3) {
      const a = pt(i), b = pt(i + 1), c = pt(i + 2);
      const ca = mix3(cLow, cHigh, a[1] > cy ? 1 : 0), cb = mix3(cLow, cHigh, b[1] > cy ? 1 : 0), cc = mix3(cLow, cHigh, c[1] > cy ? 1 : 0);
      // snow cap on the upper half of every crown
      this.tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], ca, cb, cc, a[1] > cy ? 1 : 0.1, b[1] > cy ? 1 : 0.1, c[1] > cy ? 1 : 0.1);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aSnow', new THREE.Float32BufferAttribute(this.sw, 1));
    g.computeVertexNormals();
    return g;
  }
}
const ICO = new THREE.IcosahedronGeometry(1, 0);

// ---------------------------------------------------------------- tree prototypes

const _protoCache = new Map<string, THREE.BufferGeometry>();

function cachedGeo(key: string, buildFn: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = _protoCache.get(key);
  if (!g) {
    g = buildFn();
    g.userData.sharedCached = true;
    _protoCache.set(key, g);
  }
  return g;
}

function pine(variant: number, far: boolean): THREE.BufferGeometry {
  return cachedGeo(`pine_${variant}_${far ? 1 : 0}`, () => {
    const b = new GeoBuilder();
    const bark0 = lin(0x6a5846), bark1 = lin(0xa86a3c);
    const leaf0 = lin(0x63942e), leaf1 = lin(0xa6ca4b);
    const H = variant === 0 ? 17 : 20;
    if (!far) {
      b.cyl(0, 0, 0, H - 1.2, 0.27, 0.1, 5, bark0, bark1);
      const n = variant === 0 ? 4 : 3;
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1);
        const y = H - 4.2 + t * 3.6;
        const r = lerp(2.5, 1.1, t) * (variant === 0 ? 1 : 0.78);
        b.blob(Math.sin(k * 2.4 + variant) * 0.5, y, Math.cos(k * 1.7 + variant) * 0.5, r, lerp(1.5, 1.15, t), r, leaf0, leaf1, 0.22, k + variant * 7);
      }
    } else {
      b.cyl(0, 0, 0, H - 4, 0.27, 0.12, 4, bark0, bark1);
      b.cone(0, H - 6.2, 0, variant === 0 ? 2.6 : 2.0, 3.6, 5, leaf0, leaf1, 0.4);
      b.cone(0, H - 3.6, 0, variant === 0 ? 2.0 : 1.5, 3.9, 5, leaf0, leaf1, 1.1);
    }
    return b.build();
  });
}

function spruce(variant: number, far: boolean): THREE.BufferGeometry {
  return cachedGeo(`spruce_${variant}_${far ? 1 : 0}`, () => {
    const b = new GeoBuilder();
    const bark = lin(0x4d3d30);
    const d0 = lin(0x52862b), d1 = lin(0x95be42);
    const tiers = variant === 0 ? 6 : 7;
    const r0 = variant === 0 ? 2.9 : 2.1;
    const y0 = variant === 0 ? 1.5 : 2.4;
    const step = variant === 0 ? 2.15 : 2.2;
    const top = variant === 0 ? 15.2 : 19.4;
    b.cyl(0, 0, 0, y0 + 1.2, 0.22, 0.15, far ? 4 : 5, bark, bark);
    if (!far) {
      for (let k = 0; k < tiers; k++) {
        const t = k / (tiers - 1);
        const r = lerp(r0, 0.55, t);
        const y = y0 + k * step;
        const h = Math.min(lerp(3.7, 2.9, t), top - y);
        b.cone(0, y, 0, r, h, 7, mix3(d0, d1, 0.15 + 0.3 * t), mix3(d0, d1, 0.55 + 0.45 * t), k * 0.45 + variant);
      }
    } else {
      b.cone(0, y0, 0, r0, top - y0, 6, d0, d1);
      b.cone(0, y0 + (top - y0) * 0.45, 0, r0 * 0.58, (top - y0) * 0.55, 6, mix3(d0, d1, 0.4), d1, 0.5);
    }
    return b.build();
  });
}

function birch(far: boolean): THREE.BufferGeometry {
  return cachedGeo(`birch_${far ? 1 : 0}`, () => {
    const b = new GeoBuilder();
    const t0 = lin(0xcfc9b8), t1 = lin(0xeeeade);
    const l0 = lin(0x7a9c3a), l1 = lin(0xb9d25c);
    b.cyl(0, 0, 0, 9.6, 0.15, 0.05, far ? 4 : 5, t0, t1);
    if (!far) {
      b.blob(0.3, 7.6, 0.1, 2.0, 1.5, 1.9, l0, l1, 0.25, 1);
      b.blob(-0.5, 9.3, -0.3, 1.6, 1.4, 1.6, l0, l1, 0.25, 2);
      b.blob(0.2, 10.7, 0.2, 1.0, 1.05, 1.0, l0, l1, 0.25, 3);
    } else {
      b.cone(0, 6.2, 0, 2.1, 3.2, 5, l0, l1);
      b.cone(0, 9.4, 0, 2.1, 2.6, 5, l1, l1, 0.6);
      b.cone(0, 9.4, 0, 2.1, -3.2, 5, l0, l0, 0.6);
    }
    return b.build();
  });
}

function bush(): THREE.BufferGeometry {
  return cachedGeo('bush', () => {
    const b = new GeoBuilder();
    const c0 = lin(0x476a33), c1 = lin(0x74983f);
    b.blob(0, 0.45, 0, 0.8, 0.55, 0.75, c0, c1, 0.25, 11);
    b.blob(0.55, 0.35, 0.2, 0.5, 0.4, 0.5, c0, c1, 0.25, 12);
    return b.build();
  });
}

function rock(): THREE.BufferGeometry {
  return cachedGeo('rock', () => {
    const b = new GeoBuilder();
    b.blob(0, 0.22, 0, 0.7, 0.42, 0.55, lin(0x76786f), lin(0x71874f), 0.24, 21);
    return b.build();
  });
}

function grassTuft(): THREE.BufferGeometry {
  return cachedGeo('grass', () => buildAorGrassTuftGeometry(19));
}

function flower(): THREE.BufferGeometry {
  return cachedGeo('flower', () => buildAorWildflowerGeometry(37));
}

function addWind(mat: THREE.Material, time: { value: number }, linK: number, quadK: number): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader =
      'uniform float uTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 ip = instanceMatrix[3].xz;
        #else
          vec2 ip = vec2(0.0);
        #endif
        float sw = sin(uTime * 1.3 + ip.x * 0.21 + ip.y * 0.17) * 0.6 + sin(uTime * 2.9 + ip.x * 0.53 - ip.y * 0.31) * 0.4;
        float hh = max(transformed.y, 0.0);
        transformed.x += sw * (${linK.toFixed(5)} * hh + ${quadK.toFixed(6)} * hh * hh);
        transformed.z += cos(uTime * 1.1 + ip.y * 0.27) * 0.6 * (${linK.toFixed(5)} * hh + ${quadK.toFixed(6)} * hh * hh);`,
      );
  };
  mat.customProgramCacheKey = () => `wind_${linK}_${quadK}`;
}

function writeInstance(mesh: THREE.InstancedMesh, idx: number, x: number, y: number, z: number, s: number, rot: number, r: number, g: number, b: number): void {
  const c = Math.cos(rot) * s;
  const sn = Math.sin(rot) * s;
  const e = mesh.instanceMatrix.array;
  const o = idx * 16;
  e[o] = c; e[o + 1] = 0; e[o + 2] = -sn; e[o + 3] = 0;
  e[o + 4] = 0; e[o + 5] = s; e[o + 6] = 0; e[o + 7] = 0;
  e[o + 8] = sn; e[o + 9] = 0; e[o + 10] = c; e[o + 11] = 0;
  e[o + 12] = x; e[o + 13] = y; e[o + 14] = z; e[o + 15] = 1;
  const col = mesh.instanceColor!.array;
  col[idx * 3] = r;
  col[idx * 3 + 1] = g;
  col[idx * 3 + 2] = b;
}

function makeInstanced(geo: THREE.BufferGeometry, mat: THREE.Material, capacity: number, cast: boolean): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, capacity));
  m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, capacity) * 3).fill(1), 3);
  m.count = 0;
  m.frustumCulled = false;
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

export interface TreeField {
  update(cam: THREE.Vector3): void;
  setSnow(on: boolean): void;
}

const TREE_CELL = 64;
const NEAR_R = 185;

/** the plant / rock prototypes */
export function assetGeometries(): { name: string; geo: THREE.BufferGeometry }[] {
  return [
    { name: 'pineA', geo: pine(0, false) },
    { name: 'pineB', geo: pine(1, false) },
    { name: 'spruceA', geo: spruce(0, false) },
    { name: 'spruceB', geo: spruce(1, false) },
    { name: 'birch', geo: birch(false) },
    { name: 'bush', geo: bush() },
    { name: 'rock', geo: rock() },
    { name: 'grass', geo: grassTuft() },
    { name: 'flower', geo: flower() },
  ];
}

export function buildVegetation(
  stage: Stage,
  group: THREE.Group,
  time: { value: number },
  colliders?: ColliderWorld,
  dryDirt = false
): TreeField {
  const rnd = mulberry32(stage.seed + 5);
  const b = stage.bounds;
  const margin = 330;
  const step = stage.variant === 'combined' ? 5.8 : 5.2;
  const nearGeos = [pine(0, false), pine(1, false), spruce(0, false), spruce(1, false), birch(false)];
  const farGeos = [pine(0, true), pine(1, true), spruce(0, true), spruce(1, true), birch(true)];
  const TYPES = 5;

  // ---- placement
  const cells = new Map<number, number[][]>();
  const totals = new Array(TYPES).fill(0);
  for (let gz = b.minZ - margin; gz < b.maxZ + margin; gz += step) {
    for (let gx = b.minX - margin; gx < b.maxX + margin; gx += step) {
      const x = gx + (rnd() - 0.5) * step * 0.92;
      const z = gz + (rnd() - 0.5) * step * 0.92;
      if (stage.lakeR(x, z) < 1.06) continue;
      if (Math.abs(x - stage.play.x) < stage.play.hx + 6 && Math.abs(z - stage.play.z) < stage.play.hz + 6) continue;
      if (Math.abs(x - stage.gallery.x) < stage.gallery.hx + 6 && Math.abs(z - stage.gallery.z) < stage.gallery.hz + 6) continue;
      const q = stage.nearest(x, z);
      const dist = q.dist;
      const i = q.i;
      const clear = q.d >= 0 ? stage.clearL[i] : stage.clearR[i];
      if (dist < Math.max(stage.half[i] + 4.4, clear)) continue;
      const fm = stage.forestMaskWithQuery(q, x, z);
      let p: number;
      let type: number;
      const r = rnd();
      if (fm > 0.55) {
        p = dist > 200 ? 0.6 : 0.86;
        if (dist < 32) type = r < 0.44 ? 2 + (rnd() < 0.5 ? 0 : 1) : r < 0.87 ? (rnd() < 0.5 ? 0 : 1) : 4;
        else type = r < 0.5 ? (rnd() < 0.55 ? 0 : 1) : r < 0.86 ? 2 + (rnd() < 0.5 ? 0 : 1) : 4;
      } else if (fm > 0.12) {
        p = fm * 0.9;
        type = r < 0.55 ? 4 : r < 0.85 ? (rnd() < 0.5 ? 0 : 1) : 2 + (rnd() < 0.5 ? 0 : 1);
      } else {
        p = dist > 14 ? 0.0065 : 0;
        type = r < 0.6 ? 4 : rnd() < 0.5 ? 0 : 1;
      }
      if (rnd() > p) continue;
      const y = stage.heightAtWithQuery(x, z, q) - 0.2;
      const scale = type === 4 ? 0.8 + rnd() * 0.45 : type < 2 ? 0.78 + rnd() * 0.5 : 0.72 + rnd() * 0.62;
      const bright = 0.82 + rnd() * 0.32;
      const warm = (rnd() - 0.5) * 0.12;
      const key = (Math.floor(x / TREE_CELL) + 512) * 4096 + (Math.floor(z / TREE_CELL) + 512);
      let cell = cells.get(key);
      if (!cell) {
        cell = [];
        for (let t = 0; t < TYPES; t++) cell.push([]);
        cells.set(key, cell);
      }
      cell[type].push(x, y, z, scale, rnd() * Math.PI * 2, bright * (1 + warm), bright, bright * (1 - warm));
      totals[type]++;
      if (colliders && dist < 38) colliders.addCircle(x, z, scale * 0.35);
    }
  }

  // ---- instanced meshes
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  addWind(treeMat, time, 0, 0.0021);
  addSnow(treeMat, 1, true);
  {
    const prev = treeMat.onBeforeCompile;
    const prevKey = treeMat.customProgramCacheKey ? treeMat.customProgramCacheKey() : '';
    treeMat.onBeforeCompile = (shader, renderer) => {
      prev.call(treeMat, shader, renderer);
      applyOcclusionFade(shader);
    };
    treeMat.customProgramCacheKey = () => prevKey + '_occ';
  }
  applyWatercolorTreeShader(treeMat);

  const near: THREE.InstancedMesh[] = [];
  const far: THREE.InstancedMesh[] = [];
  for (let t = 0; t < TYPES; t++) {
    const nm = makeInstanced(nearGeos[t], treeMat, Math.min(totals[t], 7000), true);
    const fm = makeInstanced(farGeos[t], treeMat, totals[t], false);
    near.push(nm);
    far.push(fm);
    group.add(nm, fm);
  }
  const cellKeys = Array.from(cells.keys());
  const last = new THREE.Vector3(1e9, 0, 0);

  // ---- detail layer (even art-of-rally grass, wildflowers, bushes, rocks)
  const DETAIL_CELL = 36;
  const detail = new Map<number, number[][]>();
  const pushDetail = (kind: number, x: number, y: number, z: number, s: number, rot: number, r: number, g: number, b: number) => {
    const key = (Math.floor(x / DETAIL_CELL) + 512) * 4096 + (Math.floor(z / DETAIL_CELL) + 512);
    let cell = detail.get(key);
    if (!cell) {
      cell = [[], [], [], []];
      detail.set(key, cell);
    }
    cell[kind].push(x, y, z, s, rot, r, g, b);
  };
  const dstep = 1.95;
  const gc = [0, 0, 0];
  const flowerCols: RGB[] = [
    lin(0xf5de58), // warm buttercup yellow (Image 2)
    lin(0xf078ab), // rose pink wildflowers (Image 4)
    lin(0xa88ee6), // alpine lavender-purple (Image 2)
    lin(0xf9f7ee), // crisp daisy white (Image 4)
  ];
  const minRoadEdge = dryDirt ? 2.3 : 1.05;

  // Pass 1: Crisp 2x Left & Right Roadside Verge Grass Border with organic clumping
  const pass1Step = stage.variant === 'combined' ? 0.72 : 0.52;
  for (let sBase = 0; sBase < stage.n; sBase += pass1Step) {
    for (const side of [1, -1] as const) {
      const bands: [number, number, number][] = [
        [0.0, 1.75, 0.97],
        [1.4, 4.0, 0.91],
      ];
      for (let bIdx = 0; bIdx < bands.length; bIdx++) {
        if (rnd() > bands[bIdx][2]) continue;
        const si = Math.floor((sBase + rnd() * 0.52) % stage.n);
        const cx = stage.px[si], cz = stage.pz[si];
        const nx = stage.nx[si], nz = stage.nz[si];
        const hw = stage.half[si];
        const lat = side * (hw + minRoadEdge + bands[bIdx][0] + rnd() * (bands[bIdx][1] - bands[bIdx][0]));
        const x = cx + nx * lat;
        const z = cz + nz * lat;
        const clump = 0.68 + 0.32 * Math.sin(x * 0.13 + z * 0.09) * Math.cos(z * 0.14 - x * 0.08);
        if (rnd() > clump) continue;
        if (stage.lakeR(x, z) < 1.06) continue;
        const ps = stage.playSurface(x, z);
        if (ps >= 0 && ps !== 2) continue;
        const q = stage.nearest(x, z);
        const e = q.dist - stage.half[q.i];
        if (e < minRoadEdge - 0.1) continue;
        stage.groundColorWithQuery(x, z, q, gc);
        const greenK = Math.max(0, Math.min(1, (gc[1] - gc[0] * 0.82) * 5.2)) * Math.max(0, Math.min(1, (gc[1] - gc[2] * 1.12) * 4.5));
        if (greenK < 0.15) continue;
        const y = stage.heightAtWithQuery(x, z, q);
        const gs = 0.78 + rnd() * 0.54;
        const br = (1.16 + 0.30 * greenK) * (0.90 + rnd() * 0.22);
        const gr = Math.min(1.28, gc[0] * br * 1.10 + 0.02);
        const gg = Math.min(1.38, gc[1] * br * 1.26 + 0.05);
        const gb = Math.min(1.08, gc[2] * br * 0.98 + 0.015);
        pushDetail(0, x, y - 0.025, z, gs, rnd() * 6.28, gr, gg, gb);
        if (clump > 0.72 && rnd() < 0.34) {
          const ang = rnd() * 6.28;
          const d2 = 0.25 + rnd() * 0.42;
          const x2 = x + Math.cos(ang) * d2;
          const z2 = z + Math.sin(ang) * d2;
          if (stage.lakeR(x2, z2) >= 1.06) {
            pushDetail(0, x2, stage.heightAtWithQuery(x2, z2, q) - 0.025, z2, gs * (0.78 + rnd() * 0.3), rnd() * 6.28, gr, gg, gb);
          }
        }
        if (greenK > 0.26 && rnd() < 0.075) {
          const fc = flowerCols[Math.floor(rnd() * flowerCols.length)];
          pushDetail(1, x + (rnd() - 0.5) * 0.3, y - 0.015, z + (rnd() - 0.5) * 0.3, 0.8 + rnd() * 0.46, rnd() * 6.28, fc[0], fc[1], fc[2]);
        }
      }
    }
  }

  // Pass 2: 2x Natural Clumped Green Meadow, Forest Floor & Hillside Carpet up to 56m off-road
  for (let s = 0; s < stage.n; s += 1) {
    const cx = stage.px[s], cz = stage.pz[s];
    const tx = stage.tx[s], tz = stage.tz[s];
    const nx = stage.nx[s], nz = stage.nz[s];
    for (let o = -56; o <= 56; o += dstep) {
      const lat = o + (rnd() - 0.5) * dstep * 0.96;
      const lon = (rnd() - 0.5) * 1.6;
      const x = cx + nx * lat + tx * lon;
      const z = cz + nz * lat + tz * lon;
      if (stage.lakeR(x, z) < 1.06) continue;
      const ps = stage.playSurface(x, z);
      if (ps >= 0 && ps !== 2) continue;
      const q = stage.nearest(x, z);
      const e = q.dist - stage.half[q.i];
      if (e > 56) continue;
      const open = stage.open[q.i];
      const clump = 0.62 + 0.38 * Math.sin(x * 0.13 + z * 0.09) * Math.cos(z * 0.14 - x * 0.08);
      const r = rnd();
      let kind = -1;
      const grassCut = (open > 0.5 ? 0.72 : 0.58) * clump;
      if (open > 0.5) kind = r < grassCut ? 0 : r < grassCut + 0.08 ? 1 : r < grassCut + 0.085 ? 2 : r < grassCut + 0.10 ? 3 : -1;
      else kind = r < grassCut ? 0 : r < grassCut + 0.04 ? 1 : r < grassCut + 0.10 ? 2 : r < grassCut + 0.118 ? 3 : -1;
      if (kind < 0) continue;
      // keep the road verge clear of rocks/bushes so low cameras are never blocked
      if (kind <= 1 ? e < minRoadEdge + 1.4 : e < 5) continue;
      const y = stage.heightAtWithQuery(x, z, q);
      stage.groundColorWithQuery(x, z, q, gc);
      const greenK = Math.max(0, Math.min(1, (gc[1] - gc[0] * 0.82) * 5.0)) * Math.max(0, Math.min(1, (gc[1] - gc[2] * 1.12) * 4.5));
      if (kind <= 1 && greenK < 0.16) continue;
      if (kind === 0) {
        const gs = 0.85 + rnd() * 0.75;
        const br = (1.16 + 0.30 * greenK) * (0.88 + rnd() * 0.24);
        const gr = Math.min(1.28, gc[0] * br * 1.10 + 0.02);
        const gg = Math.min(1.38, gc[1] * br * 1.26 + 0.05);
        const gb = Math.min(1.08, gc[2] * br * 0.98 + 0.015);
        pushDetail(0, x, y - 0.02, z, gs, rnd() * 6.28, gr, gg, gb);
        if (clump > 0.72 && rnd() < 0.36) {
          const ang = rnd() * 6.28;
          const d2 = 0.28 + rnd() * 0.5;
          const x2 = x + Math.cos(ang) * d2;
          const z2 = z + Math.sin(ang) * d2;
          if (stage.lakeR(x2, z2) >= 1.06) {
            pushDetail(0, x2, stage.heightAtWithQuery(x2, z2, q) - 0.02, z2, gs * (0.8 + rnd() * 0.3), rnd() * 6.28, gr, gg, gb);
          }
        }
      } else if (kind === 1) {
        const c = flowerCols[Math.floor(rnd() * flowerCols.length)];
        pushDetail(1, x, y - 0.015, z, 0.82 + rnd() * 0.54, rnd() * 6.28, c[0], c[1], c[2]);
      } else if (kind === 2) {
        const br = 0.85 + rnd() * 0.35;
        pushDetail(2, x, y, z, 0.7 + rnd() * 1.1, rnd() * 6.28, br, br * (0.95 + rnd() * 0.12), br * 0.9);
      } else {
        const br = 0.8 + rnd() * 0.4;
        const rs = 0.5 + rnd() * 1.6;
        pushDetail(3, x, y - 0.1 - 0.1 * rs, z, rs, rnd() * 6.28, br, br, br);
        if (colliders && e < 16) colliders.addCircle(x, z, rs * 0.55);
      }
    }
  }
  const grassMat = createAorGrassMaterial(time, { isFlower: false, windAmp: 0.25, snowUniform: SNOW });
  const flowerMat = createAorGrassMaterial(time, { isFlower: true, windAmp: 0.20, snowUniform: SNOW });
  const detailMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  addSnow(detailMat, 1, true);
  const detailMeshes = [
    makeInstanced(grassTuft(), grassMat, 56000, false),
    makeInstanced(flower(), flowerMat, 8000, false),
    makeInstanced(bush(), detailMat, 3000, true),
    makeInstanced(rock(), detailMat, 1200, true),
  ];
  for (const m of detailMeshes) group.add(m);
  const detailKeys = Array.from(detail.keys());
  const lastDetail = new THREE.Vector3(1e9, 0, 0);

  return {
    setSnow(on: boolean) {
      // grass and flowers are buried under the snow
      detailMeshes[0].visible = !on;
      detailMeshes[1].visible = !on;
    },
    update(cam: THREE.Vector3) {
      if (cam.distanceToSquared(last) > 24 * 24) {
        last.copy(cam);
        const nCount = new Array(TYPES).fill(0);
        const fCount = new Array(TYPES).fill(0);
        const nearR2 = (NEAR_R + TREE_CELL * 0.71) ** 2;
        for (const key of cellKeys) {
          const cx = Math.floor(key / 4096) - 512;
          const cz = (key % 4096) - 512;
          const dx = (cx + 0.5) * TREE_CELL - cam.x;
          const dz = (cz + 0.5) * TREE_CELL - cam.z;
          const isNear = dx * dx + dz * dz < nearR2;
          const cell = cells.get(key)!;
          for (let t = 0; t < TYPES; t++) {
            const arr = cell[t];
            const mesh = isNear ? near[t] : far[t];
            let c = isNear ? nCount[t] : fCount[t];
            for (let k = 0; k < arr.length; k += 8) {
              if (c >= mesh.instanceMatrix.count) break;
              writeInstance(mesh, c++, arr[k], arr[k + 1], arr[k + 2], arr[k + 3], arr[k + 4], arr[k + 5], arr[k + 6], arr[k + 7]);
            }
            if (isNear) nCount[t] = c;
            else fCount[t] = c;
          }
        }
        for (let t = 0; t < TYPES; t++) {
          near[t].count = nCount[t];
          far[t].count = fCount[t];
          near[t].instanceMatrix.needsUpdate = true;
          near[t].instanceColor!.needsUpdate = true;
          far[t].instanceMatrix.needsUpdate = true;
          far[t].instanceColor!.needsUpdate = true;
        }
      }
      if (cam.distanceToSquared(lastDetail) > 12 * 12) {
        lastDetail.copy(cam);
        const cnt = [0, 0, 0, 0];
        const r2 = 135 * 135;
        for (const key of detailKeys) {
          const cx = Math.floor(key / 4096) - 512;
          const cz = (key % 4096) - 512;
          const dx = (cx + 0.5) * DETAIL_CELL - cam.x;
          const dz = (cz + 0.5) * DETAIL_CELL - cam.z;
          if (dx * dx + dz * dz > r2) continue;
          const cell = detail.get(key)!;
          for (let t = 0; t < 4; t++) {
            const arr = cell[t];
            const mesh = detailMeshes[t];
            let c = cnt[t];
            for (let k = 0; k < arr.length; k += 8) {
              if (c >= mesh.instanceMatrix.count) break;
              writeInstance(mesh, c++, arr[k], arr[k + 1], arr[k + 2], arr[k + 3], arr[k + 4], arr[k + 5], arr[k + 6], arr[k + 7]);
            }
            cnt[t] = c;
          }
        }
        for (let t = 0; t < 4; t++) {
          detailMeshes[t].count = cnt[t];
          detailMeshes[t].instanceMatrix.needsUpdate = true;
          detailMeshes[t].instanceColor!.needsUpdate = true;
        }
      }
    },
  };
}
