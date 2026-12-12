// Terrain (nested LOD rings), gravel road ribbon, playground, lake, and forested horizon ridges
// from stylized-ouninpohja-rally-simulator.zip. Sky, sun, fog, shadows, and post-processing are
// provided by Simulation's Environment & PostPipeline.

import * as THREE from 'three';
import { Stage, SURF_ROAD, SURF_DIRT, SURF_ASPHALT } from './stage';
import { lerp, smoothstep, mulberry32 } from './math';
import { FOG_COLOR } from '../environment';
import { getCompositionAssets } from '../compositionWorld/assets';

/** 0 = summer, 1 = snow theme (shared by every material in this world that takes snow) */
export const SNOW = { value: 0 };

/** snow on objects: up-facing surfaces, or a baked per-vertex snow weight (trees) */
export function addSnow(mat: THREE.Material, amount = 1, attr = false): void {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uSnow = SNOW;
    shader.vertexShader =
      (attr ? 'attribute float aSnow;\n' : '') +
      'uniform float uSnow;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        #ifdef USE_COLOR
          ${attr ? 'float snBase = aSnow;' : 'float snBase = smoothstep(0.2, 0.75, normal.y);'}
          float sn = snBase * uSnow * ${amount.toFixed(2)};
          float snLum = dot(vColor.xyz, vec3(0.3333));
          vec3 snowCol = mix(vec3(0.76, 0.84, 0.95), vec3(0.98, 0.99, 1.0), clamp(snBase * 0.65 + snLum * 1.2, 0.0, 1.0));
          vColor.xyz = mix(vColor.xyz, snowCol, sn);
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => prevKey + '_zip_snow' + amount + (attr ? 'a' : 'n');
}

/** snow on the ground: per-vertex drift height lifts the surface, hollows stay bluish, crests are white */
export function addSnowGround(mat: THREE.Material): void {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : '';
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    shader.uniforms.uSnow = SNOW;
    shader.vertexShader =
      'attribute float aSnow;\nuniform float uSnow;\n' +
      shader.vertexShader
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
          #ifdef USE_COLOR
            float snH = clamp(aSnow / 0.45, 0.0, 1.0);
            vColor.xyz = mix(vColor.xyz, mix(vec3(0.74, 0.83, 0.96), vec3(0.99, 0.995, 1.0), snH), uSnow);
          #endif`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          transformed.y += aSnow * uSnow;`,
        );
  };
  mat.customProgramCacheKey = () => prevKey + '_zip_snowground';
}

let _cachedZipSnowNormalTex: THREE.CanvasTexture | null = null;
let _cachedZipTerrainTex: THREE.CanvasTexture | null = null;
let _cachedZipGravelTex: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;
const _cachedZipAsphaltTex = new Map<boolean, THREE.CanvasTexture>();
let _cachedZipDirtTex: THREE.CanvasTexture | null = null;

/** tileable soft-drift normal map: gives the snow surface fine relief under the low winter sun */
function snowNormalTexture(aniso: number): THREE.CanvasTexture {
  if (_cachedZipSnowNormalTex) return _cachedZipSnowNormalTex;
  const S = 256;
  const t = canvasTexture(S, S, (ctx) => {
    const img = ctx.createImageData(S, S);
    const hgt = (x: number, y: number): number => {
      const u = (x / S) * Math.PI * 2;
      const v = (y / S) * Math.PI * 2;
      return 0.5 * Math.sin(u * 2 + Math.sin(v) * 1.3) + 0.3 * Math.sin(v * 3 + u) + 0.2 * Math.sin(u * 5 - v * 4 + 1.7) + 0.12 * Math.sin(u * 9 + v * 7);
    };
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const nx = -(hgt(x + 1, y) - hgt(x - 1, y)) * 1.7;
        const ny = -(hgt(x, y + 1) - hgt(x, y - 1)) * 1.7;
        const l = Math.hypot(nx, ny, 1);
        const o = (y * S + x) * 4;
        img.data[o] = (nx / l) * 127.5 + 127.5;
        img.data[o + 1] = (ny / l) * 127.5 + 127.5;
        img.data[o + 2] = (1 / l) * 127.5 + 127.5;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, true, false, aniso);
  t.userData.sharedCached = true;
  _cachedZipSnowNormalTex = t;
  return t;
}

const drift = (x: number, z: number): number =>
  Math.max(0, 0.22 + 0.2 * Math.sin(x * 0.17 + z * 0.09) + 0.14 * Math.sin(z * 0.23 - x * 0.07 + 1.3) + 0.08 * Math.sin(x * 0.41 + z * 0.37));
const bump = (e: number, a: number, b: number, c: number): number => smoothstep(a, b, e) * (1 - smoothstep(b, c, e));

export function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, repeat = true, srgb = true, aniso = 8): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  return t;
}

/** fast ImageData radial blotches, tileable */
function stampBlotchesData(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  rnd: () => number,
  count: number,
  rMin: number,
  rMax: number,
  light: readonly [number, number, number],
  dark: readonly [number, number, number],
): void {
  const wm = w - 1;
  const hm = h - 1;
  const pow2 = (w & wm) === 0 && (h & hm) === 0;
  for (let i = 0; i < count; i++) {
    const cx = Math.floor(rnd() * w);
    const cy = Math.floor(rnd() * h);
    const r = rMin + rnd() * (rMax - rMin);
    const col = rnd() < 0.5 ? light : dark;
    const aMax = 0.05 + rnd() * 0.09;
    const ri = Math.ceil(r);
    const r2 = r * r;
    const invR = 1 / r;
    const cr = col[0], cg = col[1], cb = col[2];
    for (let dy = -ri; dy <= ri; dy++) {
      const dy2 = dy * dy;
      const py = pow2 ? (cy + dy) & hm : ((cy + dy) % h + h) % h;
      const row = py * w;
      for (let dx = -ri; dx <= ri; dx++) {
        const d2 = dx * dx + dy2;
        if (d2 >= r2) continue;
        const a = aMax * (1 - Math.sqrt(d2) * invR);
        const px = pow2 ? (cx + dx) & wm : ((cx + dx) % w + w) % w;
        const o = (row + px) * 4;
        data[o] += (cr - data[o]) * a;
        data[o + 1] += (cg - data[o + 1]) * a;
        data[o + 2] += (cb - data[o + 2]) * a;
      }
    }
  }
}

function stampDiscData(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rCol: number,
  gCol: number,
  bCol: number,
  alpha: number,
  erase = false,
): void {
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(w - 1, Math.ceil(cx + rx));
  const y0 = Math.floor(cy - ry);
  const y1 = Math.ceil(cy + ry);
  const invRx2 = 1 / Math.max(0.25, rx * rx);
  const invRy2 = 1 / Math.max(0.25, ry * ry);
  const hm = h - 1;
  const pow2H = (h & hm) === 0;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy * invRy2;
    if (dy2 > 1) continue;
    const py = pow2H ? y & hm : ((y % h) + h) % h;
    const row = py * w;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx * invRx2 + dy2 > 1) continue;
      const o = (row + x) * 4;
      if (erase) {
        data[o + 3] = 0;
      } else {
        data[o] += (rCol - data[o]) * alpha;
        data[o + 1] += (gCol - data[o + 1]) * alpha;
        data[o + 2] += (bCol - data[o + 2]) * alpha;
      }
    }
  }
}

function terrainTexture(aniso: number): THREE.CanvasTexture {
  if (_cachedZipTerrainTex) return _cachedZipTerrainTex;
  const rnd = mulberry32(7);
  const t = canvasTexture(256, 256, (ctx) => {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 239; d[i + 1] = 239; d[i + 2] = 239; d[i + 3] = 255;
    }
    stampBlotchesData(d, 256, 256, rnd, 90, 18, 60, [255, 255, 255], [150, 150, 150]);
    for (let i = 0; i < 520; i++) {
      const x = rnd() * 256;
      const y = rnd() * 256;
      const ang = rnd() * Math.PI;
      const light = rnd() < 0.5;
      const alpha = light ? 0.05 + rnd() * 0.08 : 0.04 + rnd() * 0.07;
      const v = light ? 255 : 120;
      const rx = 5 + rnd() * 10;
      const ry = 1.5 + rnd() * 2.5;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const rad = Math.ceil(rx);
      for (let dy = -rad; dy <= rad; dy++) {
        const py = (Math.round(y) + dy) & 255;
        for (let dx = -rad; dx <= rad; dx++) {
          const lx = dx * ca + dy * sa;
          const ly = -dx * sa + dy * ca;
          if ((lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1) {
            const o = (py * 256 + ((Math.round(x) + dx) & 255)) * 4;
            d[o] += (v - d[o]) * alpha;
            d[o + 1] += (v - d[o + 1]) * alpha;
            d[o + 2] += (v - d[o + 2]) * alpha;
          }
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, true, true, aniso);
  t.userData.sharedCached = true;
  _cachedZipTerrainTex = t;
  return t;
}

function gravelTextures(aniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (_cachedZipGravelTex) return _cachedZipGravelTex;
  const rnd = mulberry32(11);
  const W = 512;
  const H = 1024;
  const map = canvasTexture(W, H, (ctx) => {
    ctx.fillStyle = '#c8ab82';
    ctx.fillRect(0, 0, W, H);
    const blotchSeeds: Array<[number, number, number, boolean, number]> = [];
    for (let i = 0; i < 70; i++) {
      blotchSeeds.push([rnd() * W, rnd() * H, 40 + rnd() * 80, rnd() < 0.5, 0.05 + rnd() * 0.09]);
    }
    for (const side of [-1, 1]) {
      const cx = W * (0.5 + side * 0.118);
      const g = ctx.createLinearGradient(cx - 36, 0, cx + 36, 0);
      g.addColorStop(0, 'rgba(122,96,62,0)');
      g.addColorStop(0.35, 'rgba(122,96,62,0.3)');
      g.addColorStop(0.65, 'rgba(122,96,62,0.3)');
      g.addColorStop(1, 'rgba(122,96,62,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - 36, 0, 72, H);
    }
    const crown = ctx.createLinearGradient(W * 0.42, 0, W * 0.58, 0);
    crown.addColorStop(0, 'rgba(238,220,186,0)');
    crown.addColorStop(0.5, 'rgba(238,220,186,0.3)');
    crown.addColorStop(1, 'rgba(238,220,186,0)');
    ctx.fillStyle = crown;
    ctx.fillRect(W * 0.42, 0, W * 0.16, H);
    for (const e of [0, 1]) {
      const g = ctx.createLinearGradient(e ? W : 0, 0, e ? W * 0.86 : W * 0.14, 0);
      g.addColorStop(0, 'rgba(232,214,180,0.55)');
      g.addColorStop(1, 'rgba(232,214,180,0)');
      ctx.fillStyle = g;
      ctx.fillRect(e ? W * 0.86 : 0, 0, W * 0.14, H);
    }
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    for (const [bx, by, r, isLight, aMax] of blotchSeeds) {
      const col = isLight ? [236, 216, 180] : [178, 150, 112];
      const cx = Math.floor(bx), cy = Math.floor(by);
      const ri = Math.ceil(r), r2 = r * r, invR = 1 / r;
      for (let dy = -ri; dy <= ri; dy++) {
        const dy2 = dy * dy;
        const py = (cy + dy) & (H - 1);
        const row = py * W;
        for (let dx = -ri; dx <= ri; dx++) {
          const d2 = dx * dx + dy2;
          if (d2 >= r2) continue;
          const a = aMax * (1 - Math.sqrt(d2) * invR);
          const o = (row + ((cx + dx) & (W - 1))) * 4;
          d[o] += (col[0] - d[o]) * a;
          d[o + 1] += (col[1] - d[o + 1]) * a;
          d[o + 2] += (col[2] - d[o + 2]) * a;
        }
      }
    }
    for (let i = 0; i < 9000; i++) {
      const u = rnd();
      const edgeBias = rnd() < 0.45 ? (rnd() < 0.5 ? rnd() * 0.13 : 1 - rnd() * 0.13) : u;
      const x = edgeBias * W;
      const y = rnd() * H;
      const s = 0.8 + rnd() * 2.2;
      const lightStone = rnd() < 0.55;
      const alpha = lightStone ? 0.25 + rnd() * 0.4 : 0.2 + rnd() * 0.35;
      const rCol = lightStone ? 244 : 110;
      const gCol = lightStone ? 232 : 88;
      const bCol = lightStone ? 208 : 60;
      const ry = s * (0.6 + rnd() * 0.5);
      rnd();
      stampDiscData(d, W, H, x, y, s, ry, rCol, gCol, bCol, alpha, false);
    }
    for (let i = 0; i < 1500; i++) {
      const left = rnd() < 0.5;
      const x = left ? rnd() * rnd() * W * 0.03 : W - rnd() * rnd() * W * 0.03;
      const y = rnd() * H;
      const r = 4 + rnd() * 16;
      stampDiscData(d, W, H, x, y, r, r, 0, 0, 0, 1, true);
    }
    ctx.putImageData(img, 0, 0);
  }, true, true, aniso);
  map.wrapT = THREE.RepeatWrapping;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.anisotropy = Math.min(16, Math.max(8, aniso));
  map.userData.sharedCached = true;

  const bumpTex = canvasTexture(256, 512, (ctx) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 512);
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(128 + side * 30 - 18, 0, 128 + side * 30 + 18, 0);
      g.addColorStop(0, 'rgba(40,40,40,0)');
      g.addColorStop(0.5, 'rgba(40,40,40,0.5)');
      g.addColorStop(1, 'rgba(40,40,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 512);
    }
    const img = ctx.getImageData(0, 0, 256, 512);
    const d = img.data;
    stampBlotchesData(d, 256, 512, rnd, 50, 30, 80, [170, 170, 170], [100, 100, 100]);
    for (let i = 0; i < 3500; i++) {
      const x = rnd() * 256;
      const y = rnd() * 512;
      const light = rnd() < 0.5;
      const v = light ? 230 : 30;
      const alpha = 0.3 + rnd() * 0.4;
      const r = 0.7 + rnd() * 1.6;
      stampDiscData(d, 256, 512, x, y, r, r, v, v, v, alpha, false);
    }
    ctx.putImageData(img, 0, 0);
  }, true, false, aniso);
  bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.wrapS = THREE.ClampToEdgeWrapping;
  bumpTex.userData.sharedCached = true;
  _cachedZipGravelTex = { map, bump: bumpTex };
  return _cachedZipGravelTex;
}

interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

function gridGeometry(stage: Stage, x0: number, z0: number, nx: number, nz: number, cell: number, hole: Rect | null, coarse: number, eps: number, sink: boolean): THREE.BufferGeometry {
  const vx = nx + 1;
  const vz = nz + 1;
  const count = vx * vz;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const snow = new Float32Array(count);
  const hs = new Float32Array(count);
  const c = [0, 0, 0];
  const n = { x: 0, y: 1, z: 0 };
  for (let j = 0; j < vz; j++) {
    const z = z0 + j * cell;
    for (let i = 0; i < vx; i++) {
      const x = x0 + i * cell;
      const q = stage.nearest(x, z);
      const qCopyI = q.i;
      const qCopyS = q.s;
      const qCopyD = q.d;
      const qCopyDist = q.dist;
      let h = stage.heightAtWithQuery(x, z, q);
      const k = j * vx + i;
      // snow drifts away from the road (the ribbon around the road carries the ploughed banks)
      snow[k] = drift(x, z) * smoothstep(stage.lastHalf + 13, stage.lastHalf + 30, stage.lastDist);
      if (sink) h -= 0.55 * (1 - smoothstep(stage.lastHalf + 5, stage.lastHalf + 11.5, stage.lastDist));
      stage.groundColorWithQuery(x, z, { i: qCopyI, s: qCopyS, d: qCopyD, dist: qCopyDist }, c);
      if (coarse > 0 && (i === 0 || j === 0 || i === nx || j === nz)) {
        // snap border vertices onto the coarser ring so the meshes meet without cracks
        const cx0 = x0 + Math.floor((x - x0) / coarse) * coarse;
        const cz0 = z0 + Math.floor((z - z0) / coarse) * coarse;
        const fx = (x - cx0) / coarse;
        const fz = (z - cz0) / coarse;
        h = lerp(lerp(stage.heightAt(cx0, cz0), stage.heightAt(cx0 + coarse, cz0), fx), lerp(stage.heightAt(cx0, cz0 + coarse), stage.heightAt(cx0 + coarse, cz0 + coarse), fx), fz);
      }
      hs[k] = h;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = z;
      col[k * 3] = c[0];
      col[k * 3 + 1] = c[1];
      col[k * 3 + 2] = c[2];
      uv[k * 2] = x / 9;
      uv[k * 2 + 1] = z / 9;
    }
  }
  const ny2 = 2 * cell;
  for (let j = 0; j < vz; j++) {
    const z = z0 + j * cell;
    for (let i = 0; i < vx; i++) {
      const k = j * vx + i;
      if (i > 0 && i < nx && j > 0 && j < nz) {
        const dnx = hs[k - 1] - hs[k + 1];
        const dnz = hs[k - vx] - hs[k + vx];
        const len = Math.hypot(dnx, ny2, dnz) || 1;
        nor[k * 3] = dnx / len;
        nor[k * 3 + 1] = ny2 / len;
        nor[k * 3 + 2] = dnz / len;
      } else {
        stage.normalAt(x0 + i * cell, z, n, eps);
        nor[k * 3] = n.x;
        nor[k * 3 + 1] = n.y;
        nor[k * 3 + 2] = n.z;
      }
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (hole) {
        const cx = x0 + (i + 0.5) * cell;
        const cz = z0 + (j + 0.5) * cell;
        if (cx > hole.x0 && cx < hole.x1 && cz > hole.z0 && cz < hole.z1) continue;
      }
      const a = j * vx + i;
      const b = a + 1;
      const d = a + vx;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aSnow', new THREE.BufferAttribute(snow, 1));
  g.setIndex(count > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

/** road surface + verge ribbons that follow the stage centreline */
function buildRoad(stage: Stage, groundMat: THREE.Material, aniso: number, v3Mode = false): { group: THREE.Group; setSnow(on: boolean): void } {
  const group = new THREE.Group();
  const n = stage.n;
  const step = 2;
  const rows = Math.floor(n / step);
  const c = [0, 0, 0];
  const { map, bump: bumpTex } = gravelTextures(aniso);
  let roadSetSnow = (_on: boolean): void => {};

  // --- road surface (gravel by default, Composition Zip tarmac asphalt + grass shoulder in V3)
  {
    // 0..1 across the full ribbon (1.3 x the half-width): the outer part fades into the ground colour
    const fr = [0, 0.2, 0.35, 0.45, 0.5, 0.55, 0.65, 0.8, 1.0];
    const cols = fr.length;
    const pos = new Float32Array(rows * cols * 3);
    const col = new Float32Array(rows * cols * 3);
    const uv = new Float32Array(rows * cols * 2);
    const edgeArr = new Float32Array(rows * cols);
    const groundArr = new Float32Array(rows * cols * 3);
    const tintArr = new Float32Array(rows * cols * 3);
    for (let r = 0; r < rows; r++) {
      const i = (r * step) % n;
      const hw = stage.half[i];
      const open = stage.open[i];
      for (let k = 0; k < cols; k++) {
        const d = (fr[k] * 2 - 1) * hw * 1.3;
        const x = stage.px[i] + stage.nx[i] * d;
        const z = stage.pz[i] + stage.nz[i] * d;
        const q = stage.nearest(x, z);
        const y = stage.heightAtWithQuery(x, z, q) + 0.03;
        const v = r * cols + k;
        pos[v * 3] = x;
        pos[v * 3 + 1] = y;
        pos[v * 3 + 2] = z;
        // dust and damp: lighter and dustier in the open, darker and cooler in the forest
        const dust = 0.86 + 0.2 * open + 0.07 * Math.sin(stage.deltaS(i, 0) * 0.013) + 0.05 * Math.sin(stage.deltaS(i, 0) * 0.057 + 1.3);
        // gravel in the middle, blending into the (dusty) verge colour at the edges
        const edge = smoothstep(0.7, 0.93, Math.abs(fr[k] * 2 - 1));
        stage.groundColorWithQuery(x, z, q, c);
        tintArr[v * 3] = dust * lerp(0.94, 1.02, open);
        tintArr[v * 3 + 1] = dust * lerp(0.95, 1.0, open);
        tintArr[v * 3 + 2] = dust * lerp(0.98, 0.97, open);
        groundArr[v * 3] = c[0] / 0.56;
        groundArr[v * 3 + 1] = c[1] / 0.4;
        groundArr[v * 3 + 2] = c[2] / 0.22;
        edgeArr[v] = edge;
        col[v * 3] = lerp(tintArr[v * 3], groundArr[v * 3], edge);
        col[v * 3 + 1] = lerp(tintArr[v * 3 + 1], groundArr[v * 3 + 1], edge);
        col[v * 3 + 2] = lerp(tintArr[v * 3 + 2], groundArr[v * 3 + 2], edge);
        uv[v * 2] = fr[k];
        uv[v * 2 + 1] = (r * step) / 34;
      }
    }
    const idx: number[] = [];
    for (let r = 0; r < rows; r++) {
      const r2 = (r + 1) % rows;
      for (let k = 0; k < cols - 1; k++) {
        const a = r * cols + k;
        const b = a + 1;
        const d = r2 * cols + k;
        const e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aEdge', new THREE.BufferAttribute(edgeArr, 1));
    g.setIndex(idx);
    g.computeVertexNormals();

    if (v3Mode) {
      const comp = getCompositionAssets();
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: comp.winter.asphaltTex,
        bumpMap: bumpTex,
        bumpScale: 0.42,
        roughness: 0.72,
        metalness: 0.04,
      });
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2;
      mat.polygonOffsetUnits = -6;
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.tAsphalt = { value: comp.winter.asphaltTex };
        sh.uniforms.tGrass = { value: comp.grassTex };
        sh.uniforms.tDirt = { value: comp.dirtTex };
        sh.uniforms.tSnowTex = { value: comp.winter.snowTex };
        sh.uniforms.tNoise = { value: comp.noiseTex };
        sh.uniforms.uSnow = SNOW;

        sh.vertexShader = sh.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            attribute float aEdge;
            varying float vV3Edge;
            varying vec2 vV3RoadUv;
            varying vec3 vV3WPos;`,
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            vV3Edge = aEdge;
            vV3RoadUv = uv;
            vV3WPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
          );

        sh.fragmentShader = sh.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform sampler2D tAsphalt;
            uniform sampler2D tGrass;
            uniform sampler2D tDirt;
            uniform sampler2D tSnowTex;
            uniform sampler2D tNoise;
            uniform float uSnow;
            varying float vV3Edge;
            varying vec2 vV3RoadUv;
            varying vec3 vV3WPos;`,
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
            vec3 aTex = texture2D(tAsphalt, vec2(vV3RoadUv.x * 2.2, vV3RoadUv.y * 4.6)).rgb;
            vec3 dTex = texture2D(tDirt, vV3WPos.xz / 9.2).rgb;
            vec3 gTex = texture2D(tGrass, vV3WPos.xz / 7.4).rgb;
            vec3 nzMacro = texture2D(tNoise, vV3WPos.xz * 0.015).rgb;
            gTex *= mix(0.84, 1.12, nzMacro.r);

            float latAbs = abs(vV3RoadUv.x - 0.5) * 2.0; // 0 center .. 0.77 road edge .. 1.0 outer skirt
            float rutU = (latAbs - 0.28) / 0.14;
            float rut = exp(-(rutU * rutU));
            aTex *= 1.0 - 0.14 * rut;
            aTex *= mix(0.94, 1.06, nzMacro.b);

            // Crisp tarmac edge stripe + subtle dashed center line
            float edgeLine = 1.0 - smoothstep(0.015, 0.045, abs(latAbs - 0.68));
            float dashPhase = mod(vV3RoadUv.y * 34.0, 9.0);
            float centerLine = step(dashPhase, 3.2) * (1.0 - smoothstep(0.008, 0.025, latAbs));
            aTex = mix(aTex, vec3(0.88, 0.89, 0.90), clamp((edgeLine * 0.55 + centerLine * 0.48), 0.0, 0.75));

            // Smooth tarmac -> narrow gravel/dirt verge -> Composition grass.jpg
            float dirtBand = smoothstep(0.68, 0.80, latAbs) * (1.0 - smoothstep(0.84, 0.96, latAbs));
            vec3 roadCol = mix(aTex, dTex, dirtBand * 0.78);
            roadCol = mix(roadCol, gTex, smoothstep(0.18, 0.92, vV3Edge));

            if (uSnow > 0.01) {
              vec3 sTex = texture2D(tSnowTex, vV3WPos.xz / 6.2).rgb;
              float snowShoulder = smoothstep(0.54, 0.88, latAbs);
              float snowLight = max(snowShoulder * 0.88, 0.16 * (1.0 - rut));
              roadCol = mix(roadCol, sTex, uSnow * snowLight);
            }
            diffuseColor.rgb = roadCol;`,
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
            roughnessFactor = mix(0.66, 0.94, smoothstep(0.05, 0.85, vV3Edge));`,
          );
      };
      mat.customProgramCacheKey = () => 'ouninv3_comp_asphalt_v1';
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
      roadSetSnow = (_on: boolean): void => {};
    } else {
      const mat = new THREE.MeshStandardMaterial({ map, bumpMap: bumpTex, bumpScale: 1.4, vertexColors: true, alphaTest: 0.5, roughness: 1, metalness: 0 });
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2;
      mat.polygonOffsetUnits = -6;
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
      // winter: the gravel is packed with snow, the edges blend into the snowbanks
      roadSetSnow = (on: boolean): void => {
        mat.color.set(on ? 0xe6edf6 : 0xffffff);
        const attr = g.getAttribute('color') as THREE.BufferAttribute;
        for (let v = 0; v < rows * cols; v++) {
          const e = edgeArr[v];
          if (e <= 0) continue;
          const s0 = on ? 0.9 / 0.56 : groundArr[v * 3];
          const s1 = on ? 0.93 / 0.4 : groundArr[v * 3 + 1];
          const s2 = on ? 0.97 / 0.22 : groundArr[v * 3 + 2];
          attr.setXYZ(v, lerp(tintArr[v * 3], s0, e), lerp(tintArr[v * 3 + 1], s1, e), lerp(tintArr[v * 3 + 2], s2, e));
        }
        attr.needsUpdate = true;
      };
    }
  }

  // --- verges, ditches and banks
  {
    const off = [-13, -10.5, -8, -5.5, -3.5, -2, -0.8, -0.35, 0.35, 0.8, 2, 3.5, 5.5, 8, 10.5, 13];
    const cols = off.length;
    const pos = new Float32Array(rows * cols * 3);
    const col = new Float32Array(rows * cols * 3);
    const uv = new Float32Array(rows * cols * 2);
    const snow = new Float32Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      const i = (r * step) % n;
      const hw = stage.half[i];
      for (let k = 0; k < cols; k++) {
        const side = off[k] < 0 ? -1 : 1;
        const d = side * (hw + Math.abs(off[k]));
        const x = stage.px[i] + stage.nx[i] * d;
        const z = stage.pz[i] + stage.nz[i] * d;
        const q = stage.nearest(x, z);
        let y = stage.heightAtWithQuery(x, z, q);
        // tuck the outer edge and the inner lip under the neighbouring surfaces
        if (Math.abs(off[k]) > 12) y -= 0.8;
        else if (Math.abs(off[k]) < 0.5) y -= 0.04;
        const v = r * cols + k;
        // ploughed snow bank beside the road, drifts further out
        const e = Math.abs(off[k]);
        snow[v] = 0.42 * bump(e, 1.2, 3.2, 6.5) + drift(x, z) * smoothstep(5, 9, e) * (1 - smoothstep(10, 13, e));
        pos[v * 3] = x;
        pos[v * 3 + 1] = y;
        pos[v * 3 + 2] = z;
        stage.groundColorWithQuery(x, z, q, c);
        col[v * 3] = c[0];
        col[v * 3 + 1] = c[1];
        col[v * 3 + 2] = c[2];
        uv[v * 2] = x / 9;
        uv[v * 2 + 1] = z / 9;
      }
    }
    const idx: number[] = [];
    for (let r = 0; r < rows; r++) {
      const r2 = (r + 1) % rows;
      for (let k = 0; k < cols - 1; k++) {
        if (k === cols / 2 - 1) continue; // gap under the road
        const a = r * cols + k;
        const b = a + 1;
        const d = r2 * cols + k;
        const e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aSnow', new THREE.BufferAttribute(snow, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, groundMat);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return { group, setSnow: roadSetSnow };
}

function asphaltTexture(lines: boolean, aniso: number): THREE.CanvasTexture {
  const cached = _cachedZipAsphaltTex.get(lines);
  if (cached) return cached;
  const rnd = mulberry32(lines ? 31 : 37);
  const t = canvasTexture(256, 512, (ctx) => {
    const img = ctx.createImageData(256, 512);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 60; d[i + 1] = 63; d[i + 2] = 69; d[i + 3] = 255;
    }
    stampBlotchesData(d, 256, 512, rnd, 40, 20, 70, [96, 100, 106], [28, 30, 34]);
    for (let i = 0; i < 2600; i++) {
      const light = rnd() < 0.5;
      const a = 0.2 + rnd() * 0.3;
      const rCol = light ? 126 : 18, gCol = light ? 130 : 20, bCol = light ? 136 : 24;
      const x0 = Math.floor(rnd() * 256), y0 = Math.floor(rnd() * 512);
      const sw = Math.ceil(1 + rnd() * 1.6), sh = Math.ceil(1 + rnd() * 1.6);
      for (let dy = 0; dy < sh; dy++) {
        const py = (y0 + dy) & 511;
        for (let dx = 0; dx < sw; dx++) {
          const o = (py * 256 + ((x0 + dx) & 255)) * 4;
          d[o] += (rCol - d[o]) * a;
          d[o + 1] += (gCol - d[o + 1]) * a;
          d[o + 2] += (bCol - d[o + 2]) * a;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    if (lines) {
      ctx.fillStyle = '#e9e7e0';
      ctx.fillRect(7, 0, 7, 512);
      ctx.fillRect(242, 0, 7, 512);
    }
  }, true, true, aniso);
  if (lines) t.wrapS = THREE.ClampToEdgeWrapping;
  t.userData.sharedCached = true;
  _cachedZipAsphaltTex.set(lines, t);
  return t;
}

function dirtTexture(aniso: number): THREE.CanvasTexture {
  if (_cachedZipDirtTex) return _cachedZipDirtTex;
  const rnd = mulberry32(41);
  const t = canvasTexture(256, 256, (ctx) => {
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = 139; d[i + 1] = 107; d[i + 2] = 73; d[i + 3] = 255;
    }
    stampBlotchesData(d, 256, 256, rnd, 60, 18, 60, [164, 134, 96], [96, 70, 44]);
    for (let i = 0; i < 1800; i++) {
      const light = rnd() < 0.5;
      const a = 0.2 + rnd() * 0.3;
      const rCol = light ? 176 : 70, gCol = light ? 150 : 50, bCol = light ? 112 : 32;
      const x = rnd() * 256, y = rnd() * 256, r = 0.8 + rnd() * 1.8;
      stampDiscData(d, 256, 256, x, y, r, r, rCol, gCol, bCol, a, false);
    }
    ctx.putImageData(img, 0, 0);
  }, true, true, aniso);
  t.userData.sharedCached = true;
  _cachedZipDirtTex = t;
  return t;
}

/** rally playground: path ribbons, skid pad with drift circles, dirt field */
function buildPlayground(stage: Stage, aniso: number, v3Mode = false): THREE.Group {
  const group = new THREE.Group();
  const P = stage.play;
  const col = [0, 0, 0];
  const { map: gMap, bump: gBump } = gravelTextures(aniso);
  const comp = v3Mode ? getCompositionAssets() : null;
  const gravelMat = new THREE.MeshStandardMaterial({
    map: comp ? comp.winter.asphaltTex : gMap,
    bumpMap: gBump,
    bumpScale: comp ? 0.45 : 1.2,
    vertexColors: !comp,
    alphaTest: comp ? 0 : 0.5,
    roughness: comp ? 0.72 : 1,
    metalness: comp ? 0.04 : 0,
  });
  const dirtMat = new THREE.MeshStandardMaterial({
    map: comp ? comp.dirtTex : dirtTexture(aniso),
    vertexColors: true,
    roughness: 0.96,
    metalness: 0,
  });
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: comp ? comp.winter.asphaltTex : asphaltTexture(true, aniso),
    vertexColors: !comp,
    roughness: 0.72,
    metalness: 0.04,
  });
  const padMat = new THREE.MeshStandardMaterial({
    map: comp ? comp.winter.asphaltTex : asphaltTexture(false, aniso),
    vertexColors: !comp,
    roughness: 0.72,
    metalness: 0.04,
  });
  for (const m of [gravelMat, dirtMat, asphaltMat, padMat]) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -2;
    m.polygonOffsetUnits = -6;
    addSnow(m, 1);
  }
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material): void => {
    const me = new THREE.Mesh(g, m);
    me.receiveShadow = true;
    me.frustumCulled = false;
    group.add(me);
  };

  for (const path of stage.playPaths) {
    const fade = path.surf === SURF_ROAD ? [0.56, 0.4, 0.22] : path.surf === SURF_DIRT ? [0.258, 0.147, 0.067] : null;
    const fr = fade ? [-1.25, -1.0, -0.62, 0, 0.62, 1.0, 1.25] : [-1, -0.5, 0, 0.5, 1];
    const cols = fr.length;
    const rows = path.samples.length;
    const pos = new Float32Array(rows * cols * 3);
    const uv = new Float32Array(rows * cols * 2);
    const cl = new Float32Array(rows * cols * 3);
    let dist = 0;
    for (let r = 0; r < rows; r++) {
      const a = path.samples[Math.max(0, r - 1)];
      const b = path.samples[Math.min(rows - 1, r + 1)];
      let tx = b[0] - a[0];
      let tz = -(b[1] - a[1]);
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const nx = tz;
      const nz = -tx;
      if (r > 0) dist += Math.hypot(path.samples[r][0] - path.samples[r - 1][0], path.samples[r][1] - path.samples[r - 1][1]);
      const cx = P.x + path.samples[r][0];
      const cz = P.z - path.samples[r][1];
      for (let k = 0; k < cols; k++) {
        const x = cx + nx * fr[k] * path.half;
        const z = cz + nz * fr[k] * path.half;
        const v = r * cols + k;
        pos[v * 3] = x;
        pos[v * 3 + 1] = stage.heightAt(x, z) + 0.03;
        pos[v * 3 + 2] = z;
        uv[v * 2] = fr[k] / (2 * fr[cols - 1]) + 0.5;
        uv[v * 2 + 1] = dist / 9;
        if (fade) {
          stage.groundColor(x, z, col);
          const e = smoothstep(0.8, 1.2, Math.abs(fr[k]));
          for (let c = 0; c < 3; c++) cl[v * 3 + c] = lerp(1, col[c] / fade[c], e);
        } else cl[v * 3] = cl[v * 3 + 1] = cl[v * 3 + 2] = 1;
      }
    }
    const idx: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let k = 0; k < cols - 1; k++) {
        const a = r * cols + k;
        const b = a + 1;
        const d = a + cols;
        const e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    mesh(g, path.surf === SURF_ASPHALT ? asphaltMat : path.surf === SURF_DIRT ? dirtMat : gravelMat);
  }

  // skid pad (asphalt) with two painted drift circles
  {
    const x0 = P.x - 265, x1 = P.x - 115, z0 = P.z - 225, z1 = P.z - 75;
    const y = P.level + 0.04;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 25, 25, 25, 25, 0], 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    mesh(g, padMat);
    for (const [r0, r1] of [[24.5, 25], [49.5, 50]] as [number, number][]) {
      const ring = new THREE.RingGeometry(r0, r1, 72);
      ring.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0xf2f0e8, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
      m.position.set(P.x - 190, P.level + 0.06, P.z - 150);
      group.add(m);
    }
  }

  // dirt field with mounds
  {
    const nx = 16;
    const nz = 13;
    const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
    const uv = new Float32Array((nx + 1) * (nz + 1) * 2);
    const cl = new Float32Array((nx + 1) * (nz + 1) * 3).fill(1);
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = P.x + 195 + (150 * i) / nx;
        const z = P.z - 90 - (120 * j) / nz;
        const v = j * (nx + 1) + i;
        pos[v * 3] = x;
        pos[v * 3 + 1] = stage.heightAt(x, z) + 0.03;
        pos[v * 3 + 2] = z;
        uv[v * 2] = x / 7;
        uv[v * 2 + 1] = z / 7;
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i;
        const b = a + 1;
        const d = a + nx + 1;
        const e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.BufferAttribute(cl, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    mesh(g, dirtMat);
  }
  return group;
}

/** Two-layer distant Finnish forested horizon silhouette matching the zip skybox ridge bands */
function buildHorizonRidges(nightUniform: { value: number }): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uFog: { value: FOG_COLOR },
      uWinter: SNOW,
      uNight: nightUniform,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFog;
      uniform float uWinter;
      uniform float uNight;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float az = atan(d.z, d.x);
        float ridge = 0.012 + 0.018 * noise(vec2(az * 7.0, 3.0)) + 0.007 * noise(vec2(az * 31.0, 7.0));
        float ridge2 = 0.004 + 0.011 * noise(vec2(az * 13.0, 11.0));
        float m1 = smoothstep(ridge + 0.003, ridge, d.y);
        float m2 = smoothstep(ridge2 + 0.003, ridge2, d.y);
        float bot = smoothstep(-0.04, 0.0, d.y);
        float alpha = max(m1, m2) * bot;
        if (alpha < 0.01) discard;
        vec3 r1 = mix(vec3(0.26, 0.39, 0.42), vec3(0.52, 0.62, 0.78), uWinter);
        vec3 r2 = mix(vec3(0.18, 0.31, 0.30), vec3(0.44, 0.55, 0.72), uWinter);
        r1 = mix(r1, vec3(0.03, 0.05, 0.09), uNight);
        r2 = mix(r2, vec3(0.02, 0.035, 0.065), uNight);
        vec3 c1 = mix(uFog, r1, 0.5);
        vec3 c2 = mix(uFog, r2, 0.72);
        vec3 col = mix(c1, c2, m2);
        gl_FragColor = vec4(col, alpha);
      }`,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(4200, 4200, 1200, 128, 1, true), mat);
  ring.frustumCulled = false;
  ring.renderOrder = -20;
  return ring;
}

export function buildOuninZipTerrain(
  stage: Stage,
  group: THREE.Group,
  aniso: number,
  v3Mode = false,
): { setSnow(on: boolean): void; setNight(on: boolean): void; updateHorizon(cam: THREE.Vector3): void } {
  const nightUniform = { value: 0 };
  const horizon = buildHorizonRidges(nightUniform);
  group.add(horizon);

  // ---- terrain rings
  let groundMat: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;
  if (v3Mode) {
    const comp = getCompositionAssets();
    const stdMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
      normalMap: snowNormalTexture(aniso),
      normalScale: new THREE.Vector2(0, 0),
      envMapIntensity: 0.25,
    });
    stdMat.onBeforeCompile = (sh) => {
      sh.uniforms.tGrass = { value: comp.grassTex };
      sh.uniforms.tDirt = { value: comp.dirtTex };
      sh.uniforms.tNoise = { value: comp.noiseTex };
      sh.uniforms.tSnowTex = { value: comp.winter.snowTex };
      sh.uniforms.uSnow = SNOW;

      sh.vertexShader =
        'attribute float aSnow;\nuniform float uSnow;\nvarying vec3 vV3WPos;\nvarying vec3 vV3WNorm;\nvarying float vV3Snow;\n' +
        sh.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vV3Snow = aSnow;
          transformed.y += aSnow * uSnow;
          vV3WPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          vV3WNorm = normalize(mat3(modelMatrix) * objectNormal);`,
        );

      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D tGrass;
          uniform sampler2D tDirt;
          uniform sampler2D tNoise;
          uniform sampler2D tSnowTex;
          uniform float uSnow;
          varying vec3 vV3WPos;
          varying vec3 vV3WNorm;
          varying float vV3Snow;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            float steep = clamp((abs(vV3WNorm.x) + abs(vV3WNorm.z)) * 0.95 - 0.18, 0.0, 1.0);
            float vCoordD = mix(vV3WPos.z, vV3WPos.y * 1.35 + vV3WPos.x * 0.25, steep);
            float vCoordG = mix(vV3WPos.z, vV3WPos.y * 1.15 + vV3WPos.x * 0.20, steep);

            vec3 gTex = texture2D(tGrass, vec2(vV3WPos.x, vCoordG) / 7.4).rgb;
            vec3 dTex = texture2D(tDirt, vec2(vV3WPos.x, vCoordD) / 9.2).rgb;
            vec3 nzMacro = texture2D(tNoise, vV3WPos.xz * 0.015).rgb;
            gTex *= mix(0.84, 1.12, nzMacro.r);

            float vergeSoil = 0.0;
            float canopyShade = 1.0;
            #ifdef USE_COLOR
              vergeSoil = smoothstep(0.0, 0.14, vColor.r - vColor.g);
              canopyShade = clamp(0.70 + dot(vColor.rgb, vec3(0.35, 0.55, 0.10)) * 1.10, 0.72, 1.05);
            #endif
            vec3 v3Ground = mix(gTex, dTex, vergeSoil * 0.85) * canopyShade;
            v3Ground *= 1.0 - 0.18 * nzMacro.r * (1.0 - vergeSoil);

            if (uSnow > 0.01) {
              vec3 sTex = texture2D(tSnowTex, vV3WPos.xz / 6.2).rgb;
              float snMix = clamp(uSnow * (0.76 + 0.22 * smoothstep(0.05, 0.35, vV3Snow)), 0.0, 1.0);
              v3Ground = mix(v3Ground, sTex, snMix);
            }
            diffuseColor.rgb = v3Ground;
          }`,
        );
    };
    stdMat.customProgramCacheKey = () => 'ouninv3_comp_ground_v1';
    groundMat = stdMat;
  } else {
    groundMat = new THREE.MeshLambertMaterial({ vertexColors: true, map: terrainTexture(aniso), normalMap: snowNormalTexture(aniso) });
    groundMat.normalScale.set(0, 0);
    addSnowGround(groundMat);
  }
  const b = stage.bounds;
  const ox = Math.floor((b.minX - 100) / 80) * 80;
  const oz = Math.floor((b.minZ - 100) / 80) * 80;
  const iw = Math.ceil((b.maxX + 100 - ox) / 80) * 80;
  const iz = Math.ceil((b.maxZ + 100 - oz) / 80) * 80;
  const inner: Rect = { x0: ox, z0: oz, x1: ox + iw, z1: oz + iz };
  const mid: Rect = { x0: ox - 800, z0: oz - 800, x1: ox + iw + 800, z1: oz + iz + 800 };
  const far: Rect = { x0: ox - 2800, z0: oz - 2800, x1: ox + iw + 2800, z1: oz + iz + 2800 };

  const innerMesh = new THREE.Mesh(gridGeometry(stage, inner.x0, inner.z0, iw / 5, iz / 5, 5, null, 20, 1.2, true), groundMat);
  innerMesh.receiveShadow = true;
  innerMesh.frustumCulled = false;
  group.add(innerMesh);
  const midMesh = new THREE.Mesh(gridGeometry(stage, mid.x0, mid.z0, (mid.x1 - mid.x0) / 20, (mid.z1 - mid.z0) / 20, 20, inner, 80, 6, false), groundMat);
  midMesh.frustumCulled = false;
  group.add(midMesh);
  const farMesh = new THREE.Mesh(gridGeometry(stage, far.x0, far.z0, (far.x1 - far.x0) / 80, (far.z1 - far.z0) / 80, 80, mid, 0, 20, false), groundMat);
  farMesh.frustumCulled = false;
  group.add(farMesh);

  const road = buildRoad(stage, groundMat, aniso, v3Mode);
  group.add(road.group);
  group.add(buildPlayground(stage, aniso, v3Mode));

  // ---- lake: deep blue in the middle, lighter towards the shore
  const L = stage.lake;
  const waterGeo = new THREE.CircleGeometry(1, 56);
  waterGeo.rotateX(-Math.PI / 2);
  {
    const pos = waterGeo.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const deep = new THREE.Color(0x2a5fa3);
    const shallow = new THREE.Color(0x8cc4ea);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      c.copy(shallow).lerp(deep, smoothstep(0.45, 1.0, Math.hypot(pos.getX(i), pos.getZ(i))));
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    waterGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const waterMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.35, emissive: 0x16406e, emissiveIntensity: 0.55 });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.scale.set(L.rx * 1.45, 1, L.rz * 1.45);
  water.position.set(L.x, L.level, L.z);
  water.receiveShadow = true;
  group.add(water);

  return {
    setSnow(on: boolean) {
      SNOW.value = on ? 1 : 0;
      groundMat.normalScale.set(on ? 0.75 : 0, on ? 0.75 : 0);
      road.setSnow(on);
      waterMat.color.set(on ? 0xeaf2fa : 0xffffff);
      waterMat.emissive.set(on ? 0x9fb4c8 : 0x16406e);
      waterMat.emissiveIntensity = on ? 0.4 : 0.55;
      waterMat.roughness = on ? 0.3 : 0.12;
    },
    setNight(on: boolean) {
      nightUniform.value = on ? 1 : 0;
    },
    updateHorizon(cam: THREE.Vector3) {
      horizon.position.set(cam.x, cam.y, cam.z);
    },
  };
}
