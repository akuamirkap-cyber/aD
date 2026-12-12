import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Track, makeQuery } from "./track";
import { TerrainField } from "./terrain";
import { FOG_COLOR, SUN_DIR, SUN_FOG_COLOR } from "./environment";
import { ValueNoise, clamp, lerp, mulberry32, smoothstep } from "./math";
import type { StageTheme } from "./theme";
import type { Vehicle } from "./vehicle";
import { StagePlan, buildFinland, planStage } from "./finland";
import { snowBankHeight } from "./snow";
import { ColliderWorld } from "./colliders";
import { applyOcclusionFade } from "./occlusion";
import type { Zone } from "./finland";
import {
  applyWatercolorTreeShader,
  buildAorGrassTuftGeometry,
  buildAorWildflowerGeometry,
  createAorGrassMaterial,
  roadCorridorHeight,
} from "./stylizedFoliage";

export interface World {
  group: THREE.Group;
  timeUniform: { value: number };
  /** where the wildlife stands (for tooling / photo mode) */
  critters?: { species: string; x: number; y: number; z: number }[];
  /** lake surface height */
  water?: number;
  /** level of detail: called every frame with the camera position and a lens factor (1 = 50 deg) */
  lod?(cam: THREE.Vector3, fovK: number): void;
  /** solid obstacles for Drive V2: trunks, rocks, walls, rails, fences, buildings... */
  colliders: ColliderWorld;
  /** spectator areas (for the camera stations) */
  zones: Zone[];
  /** animated stage dressing (helicopter, ...) */
  update?(dt: number, time: number, car: Vehicle): void;
  setNight?(on: boolean): void;
  setVisualVersion?(ver: "zip" | "legacy"): void;
  dispose(): void;
}

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

// ------------------------------------------------------------------ shared LUTs & caches

const GAMMA_LUT = new Uint8Array(4096);
for (let i = 0; i < 4096; i++) {
  GAMMA_LUT[i] = Math.min(255, Math.max(0, Math.round(Math.pow(i / 4095, 1 / 2.2) * 255)));
}
const encLut = (v: number): number => GAMMA_LUT[v <= 0 ? 0 : v >= 1 ? 4095 : (v * 4095) | 0];
const linByte = (v: number): number => Math.pow(v / 255, 2.2);

const ASPHALT_TEX_CACHE = new Map<string, { map: THREE.CanvasTexture; rmap: THREE.CanvasTexture }>();
const GRAVEL_TEX_CACHE = new Map<string, { map: THREE.CanvasTexture; rmap: THREE.CanvasTexture }>();
const SNOW_ROAD_TEX_CACHE = new Map<string, { map: THREE.CanvasTexture; rmap: THREE.CanvasTexture }>();
const DETAIL_TEX_CACHE = new Map<string, THREE.CanvasTexture>();
const STONE_TEX_CACHE = new Map<number, THREE.CanvasTexture>();
let _cachedChevronTex: THREE.CanvasTexture | null = null;
const WORLD_GEO_CACHE = new Map<string, THREE.BufferGeometry>();

// ------------------------------------------------------------------ textures

function makeAsphalt(track: Track, aniso: number) {
  const cacheKey = `${track.halfWidth.toFixed(2)}:${aniso}`;
  const cached = ASPHALT_TEX_CACHE.get(cacheKey);
  if (cached) return cached;
  const W = 1024;
  const H = 2048;
  const noise = new ValueNoise(77);
  const rnd = mulberry32(5);
  // coarse mottling (periodic along v through cross-fade)
  const cw = 256;
  const ch = 512;
  const coarse = document.createElement("canvas");
  coarse.width = cw;
  coarse.height = ch;
  const cctx = coarse.getContext("2d")!;
  const cimg = cctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    const t = y / ch;
    for (let x = 0; x < cw; x++) {
      const a = noise.fbm(x / 26, y / 26, 4);
      const b = noise.fbm(x / 26, (y - ch) / 26, 4);
      const n = a * (1 - t) + b * t;
      const v = 128 + n * 190;
      const o = (y * cw + x) * 4;
      cimg.data[o] = cimg.data[o + 1] = cimg.data[o + 2] = clamp(v, 0, 255);
      cimg.data[o + 3] = 255;
    }
  }
  cctx.putImageData(cimg, 0, 0);

  const color = document.createElement("canvas");
  color.width = W;
  color.height = H;
  const ctx = color.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(coarse, 0, 0, W, H);
  const src = ctx.getImageData(0, 0, W, H);
  const rough = document.createElement("canvas");
  rough.width = W;
  rough.height = H;
  const rctx = rough.getContext("2d")!;
  const rimg = rctx.createImageData(W, H);

  const roadW = track.halfWidth * 2;
  const pxPerM = W / roadW;
  // column profiles: wheel-path wear, edge dust, paint masks
  const wear = new Float32Array(W);
  const paintY = new Float32Array(W);
  const paintW = new Float32Array(W);
  const lineMask = (x: number, c: number, hw: number) => clamp((hw - Math.abs(x - c)) + 0.5, 0, 1);
  for (let x = 0; x < W; x++) {
    const u = x / W;
    const m = (u - 0.5) * roadW; // metres from the centre
    const lane = Math.abs(Math.abs(m) - 2.0);
    wear[x] = Math.exp(-(lane * lane) / (2 * 0.62 * 0.62)) * 0.55 + Math.exp(-(m * m) / (2 * 0.9 * 0.9)) * 0.1;
    const edge = roadW / 2 - Math.abs(m);
    wear[x] -= Math.exp(-edge / 0.55) * 0.35;
    paintY[x] = Math.max(lineMask(x, W / 2 - 0.1 * pxPerM, 0.06 * pxPerM), lineMask(x, W / 2 + 0.1 * pxPerM, 0.06 * pxPerM));
    paintW[x] = Math.max(lineMask(x, 0.5 * pxPerM, 0.08 * pxPerM), lineMask(x, W - 0.5 * pxPerM, 0.08 * pxPerM));
  }
  const d = src.data;
  const rd = rimg.data;
  for (let y = 0; y < H; y++) {
    const slow = 0.5 + 0.5 * Math.sin((y / H) * Math.PI * 2 * 3 + 1.3);
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const mott = (d[o] - 128) / 255; // -0.5..0.5
      const grain = (rnd() + rnd() + rnd() - 1.5) * 0.5; // approx gaussian
      let l = 0.14 + mott * 0.06 + grain * 0.07 - wear[x] * 0.05 * (0.7 + 0.3 * slow);
      // aggregate flecks
      const f = rnd();
      if (f > 0.994) l += 0.13;
      else if (f < 0.004) l -= 0.07;
      let r = l * 1.0;
      let g = l * 0.985;
      let b = l * 0.97 + 0.004;
      let ro = 0.9 - wear[x] * 0.08 + grain * 0.12;
      // subtle dusty aggregate weathering along outer 0.4 m tarmac edges
      const edgeM = (0.5 - Math.abs(x / W - 0.5)) * roadW;
      if (edgeM < 0.42) {
        const dustK = Math.exp(-edgeM / 0.19) * (0.45 + 0.3 * rnd());
        const grit = 0.17 + grain * 0.05;
        r = lerp(r, grit * 1.08, dustK);
        g = lerp(g, grit * 0.96, dustK);
        b = lerp(b, grit * 0.80, dustK);
        ro = lerp(ro, 0.96, dustK);
      }
      // paint
      const pw = paintW[x];
      const py = paintY[x];
      const wearP = 0.78 + 0.22 * rnd();
      const chip = rnd() < 0.045 + 0.05 * slow ? 0.3 : 1.0;
      if (pw > 0) {
        const k = pw * wearP * chip * 0.9;
        r = lerp(r, 0.78, k);
        g = lerp(g, 0.79, k);
        b = lerp(b, 0.8, k);
        ro = lerp(ro, 0.6, k);
      }
      if (py > 0) {
        const k = py * wearP * chip * 0.88;
        r = lerp(r, 0.74, k);
        g = lerp(g, 0.55, k);
        b = lerp(b, 0.06, k);
        ro = lerp(ro, 0.6, k);
      }
      // sRGB encode (texture is stored as sRGB)
      d[o] = encLut(r);
      d[o + 1] = encLut(g);
      d[o + 2] = encLut(b);
      d[o + 3] = 255;
      const rv = clamp(ro, 0.35, 1) * 255;
      rd[o] = rd[o + 1] = rd[o + 2] = rv;
      rd[o + 3] = 255;
    }
  }
  ctx.putImageData(src, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  // cracks, patches, oil
  ctx.lineCap = "round";
  for (let i = 0; i < 90; i++) {
    ctx.strokeStyle = `rgba(8,8,8,${0.06 + rnd() * 0.14})`;
    ctx.lineWidth = 1 + rnd() * 2.2;
    ctx.beginPath();
    let x = rnd() * W;
    let y = rnd() * H;
    ctx.moveTo(x, y);
    const segs = 3 + Math.floor(rnd() * 5);
    for (let k = 0; k < segs; k++) {
      x += (rnd() - 0.5) * 90;
      y += (rnd() - 0.2) * 130;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (let i = 0; i < 26; i++) {
    const x = 150 + rnd() * (W - 300);
    const y = rnd() * H;
    ctx.fillStyle = `rgba(${rnd() < 0.5 ? "5,5,6" : "70,70,72"},${0.03 + rnd() * 0.05})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 20 + rnd() * 70, 40 + rnd() * 160, rnd() * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---- wear patterns: what years of cars leave on a stage ------------------------------------
  // (colour canvas gets the mark, roughness canvas gets a smoother / rougher patch to match)
  const wrapYRange = (yMin: number, yMax: number, fn: (oy: number) => void) => {
    fn(0);
    if (yMax > H) fn(-H);
    if (yMin < 0) fn(H);
  };
  rctx.lineCap = "round";
  // rubber laid down along the wheel paths: hundreds of thin, long, faint streaks
  for (let i = 0; i < 440; i++) {
    const lane = rnd() < 0.5 ? -1 : 1;
    const m = lane * (2.0 + (rnd() + rnd() + rnd() - 1.5) * 0.8);
    const x = W / 2 + m * pxPerM;
    const y = rnd() * H;
    const len = (2 + rnd() * 9) * pxPerM;
    const drift = (rnd() - 0.5) * 0.3 * pxPerM;
    const a = 0.03 + rnd() * 0.055;
    const lw = (0.05 + rnd() * 0.17) * pxPerM;
    wrapYRange(y - lw, y + len + lw, (oy) => {
      for (const [cx, style] of [[ctx, `rgba(6,6,7,${a})`], [rctx, `rgba(150,150,150,${a * 1.6})`]] as [CanvasRenderingContext2D, string][]) {
        cx.strokeStyle = style;
        cx.lineWidth = lw;
        cx.beginPath();
        cx.moveTo(x, y + oy);
        cx.quadraticCurveTo(x + drift * 0.5, y + oy + len * 0.5, x + drift, y + oy + len);
        cx.stroke();
      }
    });
  }
  // braking and slide marks: pairs of parallel black lines a track-width apart, fading in and out;
  // slides sweep across the road
  for (let i = 0; i < 10; i++) {
    const slide = rnd() < 0.6;
    const x0 = W / 2 + (rnd() - 0.5) * 5.5 * pxPerM;
    const y0 = rnd() * H;
    const len = (5 + rnd() * 11) * pxPerM;
    const dx = slide ? (rnd() < 0.5 ? -1 : 1) * (1.2 + rnd() * 3.2) * pxPerM : (rnd() - 0.5) * 0.5 * pxPerM;
    const bend = slide ? dx * (0.2 + rnd() * 0.5) : 0;
    const gap = 1.52 * pxPerM;
    const a = 0.16 + rnd() * 0.2;
    const lw = (0.15 + rnd() * 0.1) * pxPerM;
    for (const gg of [-gap / 2, gap / 2]) {
      wrapYRange(y0 - lw, y0 + len + lw, (oy) => {
        for (const [cx, rgb, k] of [[ctx, "5,5,6", 1], [rctx, "135,135,135", 1.3]] as [CanvasRenderingContext2D, string, number][]) {
          const grd = cx.createLinearGradient(0, y0 + oy, 0, y0 + oy + len);
          grd.addColorStop(0, `rgba(${rgb},0)`);
          grd.addColorStop(0.22, `rgba(${rgb},${Math.min(1, a * k)})`);
          grd.addColorStop(0.8, `rgba(${rgb},${Math.min(1, a * k * 0.8)})`);
          grd.addColorStop(1, `rgba(${rgb},0)`);
          cx.strokeStyle = grd;
          cx.lineWidth = lw;
          cx.beginPath();
          cx.moveTo(x0 + gg, y0 + oy);
          cx.quadraticCurveTo(x0 + gg + bend, y0 + oy + len * 0.5, x0 + gg + dx, y0 + oy + len);
          cx.stroke();
        }
      });
    }
  }
  // patch repairs: newer, darker, rougher asphalt with a tar joint around it
  for (let i = 0; i < 4; i++) {
    const pw2 = (1 + rnd() * 1.8) * pxPerM;
    const ph2 = (1.5 + rnd() * 3.8) * pxPerM;
    const x = pxPerM + rnd() * (W - 2 * pxPerM - pw2);
    const y = rnd() * H;
    wrapYRange(y - 4, y + ph2 + 4, (oy) => {
      ctx.fillStyle = "rgba(9,9,10,0.17)";
      ctx.fillRect(x, y + oy, pw2, ph2);
      ctx.strokeStyle = "rgba(4,4,5,0.5)";
      ctx.lineWidth = 0.035 * pxPerM;
      ctx.strokeRect(x, y + oy, pw2, ph2);
      rctx.fillStyle = "rgba(240,240,240,0.4)";
      rctx.fillRect(x, y + oy, pw2, ph2);
      rctx.strokeStyle = "rgba(80,80,80,0.8)";
      rctx.lineWidth = 0.035 * pxPerM;
      rctx.strokeRect(x, y + oy, pw2, ph2);
    });
  }
  // tar-sealed cracks: glossy black lines wandering across the lanes
  for (let i = 0; i < 5; i++) {
    let x = rnd() * W;
    let y = rnd() * H;
    let dirX = (rnd() - 0.5) * 0.8;
    const pts: [number, number][] = [[x, y]];
    const segs = 14 + Math.floor(rnd() * 14);
    let maxY = y;
    for (let k = 0; k < segs; k++) {
      dirX = dirX * 0.7 + (rnd() - 0.5) * 0.7;
      x += dirX * 0.45 * pxPerM;
      y += (0.15 + rnd() * 0.3) * pxPerM;
      if (y > maxY) maxY = y;
      pts.push([x, y]);
    }
    const lw = (0.018 + rnd() * 0.016) * pxPerM;
    wrapYRange(pts[0][1] - lw, maxY + lw, (oy) => {
      for (const [cx, style] of [[ctx, "rgba(3,3,4,0.45)"], [rctx, "rgba(70,70,70,0.7)"]] as [CanvasRenderingContext2D, string][]) {
        cx.strokeStyle = style;
        cx.lineWidth = lw;
        cx.lineJoin = "round";
        cx.beginPath();
        pts.forEach(([px, py], k) => (k === 0 ? cx.moveTo(px, py + oy) : cx.lineTo(px, py + oy)));
        cx.stroke();
      }
    });
  }

  const map = new THREE.CanvasTexture(color);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = aniso;
  map.userData.sharedCached = true;
  const rmap = new THREE.CanvasTexture(rough);
  rmap.wrapS = THREE.ClampToEdgeWrapping;
  rmap.wrapT = THREE.RepeatWrapping;
  rmap.anisotropy = aniso;
  rmap.userData.sharedCached = true;
  const res = { map, rmap };
  ASPHALT_TEX_CACHE.set(cacheKey, res);
  return res;
}

/** Loose-over-hardpack gravel: a compacted racing band with twin ruts, loose marbles on the crown and edges. */
function makeGravelRoad(track: Track, aniso: number) {
  const cacheKey = `${track.halfWidth.toFixed(2)}:${aniso}`;
  const cached = GRAVEL_TEX_CACHE.get(cacheKey);
  if (cached) return cached;
  const W = 512;
  const H = 1024;
  const rnd = mulberry32(31);
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const img = g.createImageData(W, H);
  const rc = document.createElement("canvas");
  rc.width = W;
  rc.height = H;
  const rg = rc.getContext("2d")!;
  const rimg = rg.createImageData(W, H);
  const roadW = track.halfWidth * 2;
  const id = img.data;
  const rid = rimg.data;
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const wob = 0.5 * Math.sin(v * Math.PI * 2 * 3) + 0.3 * Math.sin(v * Math.PI * 2 * 7 + 1.3);
    for (let x = 0; x < W; x++) {
      const e = (x / (W - 1) - 0.5) * roadW;
      const ae = Math.abs(e + wob * 0.18);
      const packed = 1 - smoothstep(roadW * 0.27, roadW * 0.4, ae);
      const rut = Math.exp(-Math.pow((ae - 1.55) / 0.55, 2));
      const crown = Math.exp(-Math.pow(e / 0.5, 2));
      const loose = clamp(1 - packed + crown * 0.55 - rut * 0.3, 0, 1);
      const n = rnd();
      const speck = (n - 0.5) * (14 + 26 * loose) + (rnd() > 0.985 ? 40 * (rnd() - 0.35) : 0);
      const k = 1 - 0.1 * rut * packed;
      const o = (y * W + x) * 4;
      id[o] = lerp(158, 194, loose) * k + speck;
      id[o + 1] = lerp(133, 169, loose) * k + speck * 0.95;
      id[o + 2] = lerp(101, 132, loose) * k + speck * 0.85;
      id[o + 3] = 255;
      const rough = 215 + 40 * loose * n - 25 * rut * packed + speck * 0.8;
      rid[o] = rid[o + 1] = rid[o + 2] = rough;
      rid[o + 3] = 255;
    }
  }
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const e = Math.abs((x / W - 0.5) * roadW);
    if ((e < roadW * 0.3 && rnd() < 0.8) || e > roadW * 0.42) continue;
    const rad = 0.6 + rnd() * 1.2;
    const v = Math.floor(118 + rnd() * 70);
    const vG = v - 8;
    const vB = v - 20;
    const ir = Math.ceil(rad);
    const r2 = rad * rad;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    for (let dy = -ir; dy <= ir; dy++) {
      const py = (cy + dy + H) & (H - 1);
      const rowO = py * W;
      const dy2 = (cy + dy - y) * (cy + dy - y);
      for (let dx = -ir; dx <= ir; dx++) {
        const px = cx + dx;
        if (px < 0 || px >= W) continue;
        if ((px - x) * (px - x) + dy2 <= r2) {
          const o = (rowO + px) * 4;
          id[o] = v;
          id[o + 1] = vG;
          id[o + 2] = vB;
          rid[o] = rid[o + 1] = rid[o + 2] = v;
        }
      }
    }
  }
  g.putImageData(img, 0, 0);
  rg.putImageData(rimg, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = aniso;
  map.userData.sharedCached = true;
  const rmap = new THREE.CanvasTexture(rc);
  rmap.wrapS = THREE.ClampToEdgeWrapping;
  rmap.wrapT = THREE.RepeatWrapping;
  rmap.anisotropy = aniso;
  rmap.userData.sharedCached = true;
  const res = { map, rmap };
  GRAVEL_TEX_CACHE.set(cacheKey, res);
  return res;
}

/**
 * Winter road, generated the way it forms. Snow covers everything; traffic wears it away along two
 * wandering wheel tracks whose width and edges are irregular; grey slush builds where snow and
 * bare surface meet and spray dirties the snow beside the tracks; wind and sun open a few bare
 * windows near the crown, and islands of packed snow survive inside the tracks. Other cars leave
 * fainter compressed lines with tread ladders. Deep clean snow remains at the edges.
 *  tarmac = true : an asphalt road — what shows through is wet, dark tarmac with its paint.
 *  tarmac = false: a gravel road in winter — what shows through is polished blue-grey ice.
 */
function makeSnowRoad(track: Track, aniso: number, tarmac: boolean) {
  const cacheKey = `${track.halfWidth.toFixed(2)}:${aniso}:${tarmac ? 1 : 0}`;
  const cached = SNOW_ROAD_TEX_CACHE.get(cacheKey);
  if (cached) return cached;
  const W = 1024;
  const H = 2048;
  const roadW = track.halfWidth * 2;
  const pxPerM = W / roadW;
  const rnd = mulberry32(47);
  const nz = new ValueNoise(311);
  // coarse noise fields, periodic along the road (cross-faded), sampled bilinearly per pixel
  const cw = 256;
  const ch = 512;
  const field = (scale: number, off: number) => {
    const f = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      const t = y / ch;
      for (let x = 0; x < cw; x++) f[y * cw + x] = nz.fbm(x / scale + off, y / scale, 4) * (1 - t) + nz.fbm(x / scale + off, (y - ch) / scale, 4) * t;
    }
    return f;
  };
  const fA = field(20, 0); // ~1 m blotches
  const fB = field(58, 40); // ~3 m drifts
  const fC = field(8, 90); // ragged ~0.4 m edges
  const samp = (f: Float32Array, u: number, v: number) => {
    const fx = clamp(u, 0, 0.9999) * (cw - 1);
    const fy = (((v % 1) + 1) % 1) * ch;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy) % ch;
    const y1 = (y0 + 1) % ch;
    const tx = fx - x0;
    const ty = fy - Math.floor(fy);
    const a = f[y0 * cw + x0] * (1 - tx) + f[y0 * cw + x0 + 1] * tx;
    const b = f[y1 * cw + x0] * (1 - tx) + f[y1 * cw + x0 + 1] * tx;
    return a * (1 - ty) + b * ty;
  };
  // fainter lines left by other cars
  const lines: { off: number; w: number; k: number; ph: number; fr: number }[] = [];
  for (let i = 0; i < 8; i++) lines.push({ off: (rnd() - 0.5) * 8.4, w: 0.14 + rnd() * 0.12, k: 0.18 + rnd() * 0.3, ph: rnd() * 6.28, fr: 1 + Math.floor(rnd() * 3) });
  const iceC = [linByte(162), linByte(186), linByte(210)];
  const slushC = [linByte(150), linByte(151), linByte(148)];
  const snowBaseR = linByte(247);
  const snowBaseG = linByte(250);
  const snowBaseB = linByte(254);
  const lineMask = (x: number, c: number, hw: number) => clamp(hw - Math.abs(x - c) + 0.5, 0, 1);
  const paintYCol = new Float32Array(W);
  const paintWCol = new Float32Array(W);
  if (tarmac) {
    for (let x = 0; x < W; x++) {
      paintYCol[x] = Math.max(lineMask(x, W / 2 - 0.1 * pxPerM, 0.06 * pxPerM), lineMask(x, W / 2 + 0.1 * pxPerM, 0.06 * pxPerM)) * 0.6;
      paintWCol[x] = Math.max(lineMask(x, 0.5 * pxPerM, 0.08 * pxPerM), lineMask(x, W - 0.5 * pxPerM, 0.08 * pxPerM)) * 0.6;
    }
  }

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const img = g.createImageData(W, H);
  const rc = document.createElement("canvas");
  rc.width = W;
  rc.height = H;
  const rg = rc.getContext("2d")!;
  const rimg = rg.createImageData(W, H);
  const TP = Math.PI * 2;
  for (let y = 0; y < H; y++) {
    const v = y / H;
    const wl = 0.24 * Math.sin(TP * v * 2 + 0.4) + 0.12 * Math.sin(TP * v * 5 + 1.7);
    const wr = 0.24 * Math.sin(TP * v * 2 + 2.3) + 0.12 * Math.sin(TP * v * 7 + 0.3);
    const widL = 0.66 + 0.2 * Math.sin(TP * v * 3 + 1.0) + 0.1 * Math.sin(TP * v * 8 + 2.0);
    const widR = 0.66 + 0.2 * Math.sin(TP * v * 3 + 3.4) + 0.1 * Math.sin(TP * v * 6 + 0.9);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      const m = (u - 0.5) * roadW;
      const am = Math.abs(m);
      const a = samp(fA, u, v);
      const b = samp(fB, u, v);
      const cc = samp(fC, u, v);
      const grain = (rnd() + rnd() + rnd() - 1.5) * 0.5;
      const dn = Math.min(Math.abs(m + 1.55 - wl) / widL, Math.abs(m - 1.55 - wr) / widR);
      // how much of the surface under the snow shows (0..1)
      let bare = 1 - smoothstep(0.55, 1.3, dn + cc * 1.0 + a * 0.55);
      bare = Math.max(bare, smoothstep(0.3, 0.46, b + a * 0.45) * (1 - smoothstep(2.0, 4.4, am)) * 0.92); // melt windows
      bare *= 1 - 0.9 * smoothstep(0.24, 0.4, cc * 0.7 + a * 0.7 - b * 0.35) * smoothstep(0.2, 0.7, dn + 0.25); // surviving snow islands
      bare *= 1 - smoothstep(4.2, 5.2, am + b * 0.9); // untouched edges
      const slush = smoothstep(0.03, 0.4, bare) * (1 - smoothstep(0.5, 0.95, bare));
      const spray = (1 - smoothstep(0.9, 2.7, dn)) * 0.5;

      // ---- snow (with drift shading, spray dirt, other cars' lines)
      const shade = 1 + b * 0.05 + a * 0.03;
      let sr = snowBaseR * shade;
      let sg = snowBaseG * shade;
      let sb = snowBaseB * shade;
      let line = 0;
      for (let i = 0; i < lines.length; i++) {
        const L = lines[i];
        const d = Math.abs(m - L.off - 0.3 * Math.sin(TP * v * L.fr + L.ph));
        if (d < L.w) {
          const tread = 0.55 + 0.45 * (((y + (d > L.w * 0.45 ? 5 : 0)) % 11) < 6 ? 1 : 0);
          line = Math.max(line, (1 - d / L.w) * L.k * tread);
        }
      }
      sr *= 1 - line * 0.34;
      sg *= 1 - line * 0.27;
      sb *= 1 - line * 0.18;
      const dirt = clamp(spray * (0.6 + a) + slush * 0.9, 0, 0.92);
      sr = lerp(sr, slushC[0], dirt);
      sg = lerp(sg, slushC[1], dirt);
      sb = lerp(sb, slushC[2], dirt);
      let rough = 0.93 - line * 0.25 - dirt * 0.3;

      // ---- what is underneath
      let ur: number;
      let ug: number;
      let ub: number;
      let urough: number;
      if (tarmac) {
        const f = rnd();
        const l = 0.034 + a * 0.012 + grain * 0.022 + (f > 0.994 ? 0.07 : 0);
        ur = l;
        ug = l * 0.99;
        ub = l * 0.985 + 0.003;
        urough = 0.3 + grain * 0.1 - smoothstep(0.1, 0.4, -a) * 0.16; // standing water is glassy
        const py = paintYCol[x];
        const pw = paintWCol[x];
        ur = lerp(lerp(ur, 0.5, pw), 0.5, py);
        ug = lerp(lerp(ug, 0.5, pw), 0.36, py);
        ub = lerp(lerp(ub, 0.52, pw), 0.04, py);
      } else {
        const k = 1 + a * 0.12 + grain * 0.05;
        ur = iceC[0] * k;
        ug = iceC[1] * k;
        ub = iceC[2] * k;
        urough = 0.3 + grain * 0.08 + a * 0.1;
      }
      const o = (y * W + x) * 4;
      img.data[o] = encLut(lerp(sr, ur, bare));
      img.data[o + 1] = encLut(lerp(sg, ug, bare));
      img.data[o + 2] = encLut(lerp(sb, ub, bare));
      img.data[o + 3] = 255;
      rough = lerp(rough, urough, bare);
      rimg.data[o] = rimg.data[o + 1] = rimg.data[o + 2] = clamp(rough, 0.1, 1) * 255;
      rimg.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  rg.putImageData(rimg, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = aniso;
  map.userData.sharedCached = true;
  const rmap = new THREE.CanvasTexture(rc);
  rmap.wrapS = THREE.ClampToEdgeWrapping;
  rmap.wrapT = THREE.RepeatWrapping;
  rmap.anisotropy = aniso;
  rmap.userData.sharedCached = true;
  const res = { map, rmap };
  SNOW_ROAD_TEX_CACHE.set(cacheKey, res);
  return res;
}

/**
 * Snow glitter: sparse ice crystals that each face their own way and flash only when the view
 * direction lines up, so the surface twinkles as the camera moves. Fades out with distance.
 * (Only for non-instanced meshes: terrain, road, verges, snowbanks.)
 */
function addSparkle(mat: THREE.MeshStandardMaterial, strength = 1) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, renderer) => {
    prev.call(mat, sh, renderer);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vSnowW;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSnowW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vSnowW;
        float snowHash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p + 19.19); return fract(p.x * p.y); }`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          float sdist = length(vViewPosition);
          float hsh = snowHash(floor(vSnowW.xz * 34.0));
          float ph = fract(hsh * 57.0 + dot(normalize(vViewPosition).xy, vec2(7.3, 5.1)) + vSnowW.y * 0.7);
          float glint = step(0.986, hsh) * smoothstep(0.72, 1.0, ph) * (1.0 - smoothstep(18.0, 55.0, sdist));
          totalEmissiveRadiance += vec3(1.0, 0.96, 0.88) * glint * ${(2.4 * strength).toFixed(2)};
        }`
      );
  };
  const tag = "snowSparkle:" + strength + ":" + String(prev).length;
  mat.customProgramCacheKey = () => tag;
}

function makeDetailTexture(kind: "grass" | "gravel" | "snow", aniso: number) {
  const cacheKey = `${kind}:${aniso}`;
  const cached = DETAIL_TEX_CACHE.get(cacheKey);
  if (cached) return cached;
  const S = 512;
  const MASK = S - 1;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const g = c.getContext("2d")!;
  const img = g.createImageData(S, S);
  const d = img.data;
  const rnd = mulberry32(kind === "grass" ? 9 : 13);
  const base = kind === "grass" ? 205 : kind === "snow" ? 240 : 190;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = base;
    d[i + 1] = base;
    d[i + 2] = base;
    d[i + 3] = 255;
  }
  // Soft periodic blotches via direct toroidal ImageData blending (avoids 1,440 RadialGradients)
  for (let i = 0; i < 160; i++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const r = 18 + rnd() * 50;
    const v = kind === "snow" ? Math.floor(rnd() * 28 + 226) : Math.floor(rnd() * 70 + 150);
    const ir = Math.ceil(r);
    const invR = 1 / r;
    const x0 = Math.floor(cx);
    const y0 = Math.floor(cy);
    for (let dy = -ir; dy <= ir; dy++) {
      const py = (y0 + dy + S) & MASK;
      const row = py * S;
      const ddy = y0 + dy - cy;
      const ddy2 = ddy * ddy;
      for (let dx = -ir; dx <= ir; dx++) {
        const ddx = x0 + dx - cx;
        const distSq = ddx * ddx + ddy2;
        if (distSq >= r * r) continue;
        const falloff = 1 - Math.sqrt(distSq) * invR;
        const a = 0.35 * falloff;
        const ia = 1 - a;
        const px = (x0 + dx + S) & MASK;
        const o = (row + px) * 4;
        const nv = d[o] * ia + v * a;
        d[o] = nv;
        d[o + 1] = nv;
        d[o + 2] = nv;
      }
    }
  }
  if (kind === "grass") {
    for (let i = 0; i < 9000; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const len = 3 + rnd() * 9;
      const ang = -Math.PI / 2 + (rnd() - 0.5) * 1.1;
      const v = Math.floor(120 + rnd() * 135);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const steps = Math.ceil(len);
      for (let s = 0; s <= steps; s++) {
        const px = Math.round(x + ca * s) & MASK;
        const py = Math.round(y + sa * s) & MASK;
        const o = (py * S + px) * 4;
        d[o] = d[o] * 0.45 + v * 0.55;
        d[o + 1] = d[o + 1] * 0.45 + v * 0.55;
        d[o + 2] = d[o + 2] * 0.45 + v * 0.55;
      }
    }
  } else if (kind === "gravel") {
    for (let i = 0; i < 5000; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const r = 0.8 + rnd() * 2.6;
      const v = Math.floor(90 + rnd() * 165);
      const vG = v - 4;
      const vB = v - 10;
      const ir = Math.ceil(r);
      const r2 = r * r;
      const cx = Math.floor(x);
      const cy = Math.floor(y);
      for (let dy = -ir; dy <= ir; dy++) {
        const py = (cy + dy + S) & MASK;
        const row = py * S;
        const dy2 = (cy + dy - y) * (cy + dy - y);
        for (let dx = -ir; dx <= ir; dx++) {
          const ddx = cx + dx - x;
          if (ddx * ddx + dy2 <= r2) {
            const px = (cx + dx + S) & MASK;
            const o = (row + px) * 4;
            d[o] = v;
            d[o + 1] = vG;
            d[o + 2] = vB;
          }
        }
      }
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.userData.sharedCached = true;
  DETAIL_TEX_CACHE.set(cacheKey, t);
  return t;
}

function makeChevron() {
  if (_cachedChevronTex) return _cachedChevronTex;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 170;
  const g = c.getContext("2d")!;
  g.fillStyle = "#101114";
  g.fillRect(0, 0, 256, 170);
  g.strokeStyle = "#f1c40f";
  g.lineWidth = 26;
  g.lineJoin = "miter";
  for (let i = 0; i < 2; i++) {
    g.beginPath();
    g.moveTo(40 + i * 90, 25);
    g.lineTo(120 + i * 90, 85);
    g.lineTo(40 + i * 90, 145);
    g.stroke();
  }
  g.strokeStyle = "#f1c40f";
  g.lineWidth = 6;
  g.strokeRect(5, 5, 246, 160);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData.sharedCached = true;
  _cachedChevronTex = t;
  return t;
}

// ------------------------------------------------------------------ builders

function sampleGroundBiome(
  x: number,
  z: number,
  h: number,
  slope: number,
  edgeD: number,
  q: { s: number; e: number },
  noise: ValueNoise,
  plan: StagePlan | null,
  snow: boolean,
  gravel: boolean,
  water: number,
  out: THREE.Color,
  applyDirtEdge = true
) {
  const cShore = srgb(0.4, 0.36, 0.25);
  const cSnow = srgb(0.93, 0.95, 0.985);
  const cSnowShade = srgb(0.78, 0.85, 0.95);
  const cSnowRock = srgb(0.36, 0.38, 0.43);
  const cDirt = gravel ? srgb(0.36, 0.45, 0.17) : srgb(0.42, 0.34, 0.24);
  const cMeadow = gravel ? srgb(0.54, 0.62, 0.22) : srgb(0.56, 0.50, 0.24);
  const cGrass = gravel ? srgb(0.28, 0.48, 0.14) : srgb(0.30, 0.42, 0.16);
  const cForest = gravel ? srgb(0.10, 0.22, 0.08) : srgb(0.11, 0.20, 0.09);
  const cRock = srgb(0.40, 0.36, 0.32);
  const cAlpine = srgb(0.46, 0.43, 0.34);

  const forest = smoothstep(-0.1, 0.3, noise.fbm(x / 240 + 11, z / 240, 3));
  const meadow = smoothstep(0.0, 0.5, noise.fbm(x / 170 - 20, z / 170 + 8, 3));
  out.copy(cGrass).lerp(cMeadow, meadow * 0.8);
  out.lerp(cForest, gravel ? (0.35 + 0.65 * forest) * 0.88 * smoothstep(6, 38, edgeD) : forest * 0.85);
  if (plan && edgeD < 60 && plan.inZone(q.s, q.e)) out.copy(cMeadow).lerp(cGrass, 0.25);
  const rockK = smoothstep(0.5, 0.95, slope) + smoothstep(330, 520, h) * 0.8;
  out.lerp(cRock, clamp(rockK, 0, 1));
  out.lerp(cAlpine, smoothstep(420, 640, h) * 0.6);
  if (!snow && h < water + 1.1) out.lerp(cShore, smoothstep(water + 1.1, water + 0.15, h) * 0.8);
  if (snow) {
    const shade = 0.3 * meadow + 0.45 * forest * (gravel ? smoothstep(6, 38, edgeD) : 1);
    out.copy(cSnow).lerp(cSnowShade, clamp(shade, 0, 0.7));
    out.lerp(cSnowRock, smoothstep(0.62, 1.05, slope) * 0.85);
    if (plan && edgeD < 60 && plan.inZone(q.s, q.e)) out.lerp(cSnowShade, 0.45);
  } else if (!gravel && applyDirtEdge && edgeD < 6) {
    const edgeJitter = noise.fbm(x / 10, z / 10, 2) * 2.2;
    out.lerp(cDirt, smoothstep(4.5, -0.5, edgeD + edgeJitter) * 0.55);
  }
  const v = snow ? 0.955 + 0.05 * noise.n2(x / 9, z / 9) : 0.88 + 0.24 * noise.n2(x / 9, z / 9) * 0.5;
  out.multiplyScalar(v);
}

function buildTerrain(field: TerrainField, track: Track, detail: THREE.Texture, noise: ValueNoise, plan: StagePlan | null = null, snow = false, gravel = false, water = -Infinity, k = 1) {
  // (a stretched stage gets a bigger, somewhat denser terrain grid)
  const N = Math.round(210 * (1 + 0.45 * (k - 1)));
  const L = 3700 * k;
  const a = 0.17;
  const p = 2.3;
  const axis: number[] = [];
  for (let i = -N; i <= N; i++) {
    const t = i / N;
    axis.push(L * (a * t + (1 - a) * Math.sign(t) * Math.pow(Math.abs(t), p)));
  }
  const n = axis.length;
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const q = makeQuery();
  const tmp = new THREE.Color();
  const cx = field.cx;
  const cz = field.cz;
  const hs = new Float32Array(n * n);
  const edgeDs = new Float32Array(n * n);
  const qSs = new Float32Array(n * n);
  const qEs = new Float32Array(n * n);
  const shoulderLim = track.halfWidth + track.shoulder;
  for (let j = 0; j < n; j++) {
    const z = cz + axis[j];
    const rowOff = j * n;
    for (let i = 0; i < n; i++) {
      const x = cx + axis[i];
      const idxK = rowOff + i;
      track.query(x, z, q);
      hs[idxK] = field.heightWithQuery(x, z, q);
      if (isFinite(q.dist)) {
        edgeDs[idxK] = Math.abs(q.e) - shoulderLim;
        qSs[idxK] = q.s;
        qEs[idxK] = q.e;
      } else {
        edgeDs[idxK] = 999;
      }
    }
  }
  const qReuse = { s: 0, e: 0 };
  for (let j = 0; j < n; j++) {
    const z = cz + axis[j];
    const dz = axis[Math.min(n - 1, j + 1)] - axis[Math.max(0, j - 1)];
    const rowUp = Math.min(n - 1, j + 1) * n;
    const rowDn = Math.max(0, j - 1) * n;
    for (let i = 0; i < n; i++) {
      const idxK = j * n + i;
      const x = cx + axis[i];
      const h = hs[idxK];
      pos[idxK * 3] = x;
      pos[idxK * 3 + 1] = h;
      pos[idxK * 3 + 2] = z;
      uv[idxK * 2] = x / 11;
      uv[idxK * 2 + 1] = z / 11;
      const hx = hs[j * n + Math.min(n - 1, i + 1)] - hs[j * n + Math.max(0, i - 1)];
      const hz = hs[rowUp + i] - hs[rowDn + i];
      const dx = axis[Math.min(n - 1, i + 1)] - axis[Math.max(0, i - 1)];
      const slope = Math.hypot(hx / dx, hz / dz);
      qReuse.s = qSs[idxK];
      qReuse.e = qEs[idxK];
      sampleGroundBiome(x, z, h, slope, edgeDs[idxK], qReuse, noise, plan, snow, gravel, water, tmp, true);
      col[idxK * 3] = tmp.r;
      col[idxK * 3 + 1] = tmp.g;
      col[idxK * 3 + 2] = tmp.b;
    }
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let t = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a0 = j * n + i;
      const b0 = a0 + 1;
      const c0 = a0 + n;
      const d0 = c0 + 1;
      idx[t++] = a0; idx[t++] = c0; idx[t++] = b0;
      idx[t++] = b0; idx[t++] = c0; idx[t++] = d0;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: detail, roughness: snow ? 0.86 : 1.0, metalness: 0 });
  if (snow) addSparkle(mat, 1);
  else {
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vTWPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vTWPos;
          float th(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
          float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(th(i),th(i+vec2(1,0)),f.x),mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x),f.y); }`
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          {
            float m1 = tn(vTWPos.xz * 0.17);
            float m2 = tn(vTWPos.xz * 0.82 + 9.4);
            float m3 = tn(vTWPos.xz * 3.6 + 21.1);
            diffuseColor.rgb *= 0.90 + 0.16 * m1 + 0.08 * (m2 - 0.5) + 0.05 * (m3 - 0.5);
          }`
        );
    };
    mat.customProgramCacheKey = () => "terrain-grass-detail-v1";
  }
  // Cut into tiles that share the vertex buffers: only the tiles in view are drawn (the terrain
  // reaches kilometres out in every direction, most of it is behind the camera at any time).
  const terrain = new THREE.Group();
  const T = 8;
  const nq = n - 1;
  const pt = new THREE.Vector3();
  for (let tj = 0; tj < T; tj++) {
    for (let ti = 0; ti < T; ti++) {
      const i0 = Math.floor((ti * nq) / T);
      const i1 = Math.floor(((ti + 1) * nq) / T);
      const j0 = Math.floor((tj * nq) / T);
      const j1 = Math.floor(((tj + 1) * nq) / T);
      const tidx = new Uint32Array((i1 - i0) * (j1 - j0) * 6);
      let w = 0;
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const a0 = j * n + i;
          const b0 = a0 + 1;
          const c0 = a0 + n;
          const d0 = c0 + 1;
          tidx[w++] = a0; tidx[w++] = c0; tidx[w++] = b0;
          tidx[w++] = b0; tidx[w++] = c0; tidx[w++] = d0;
        }
      }
      const box = new THREE.Box3();
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) box.expandByPoint(pt.set(pos[(j * n + i) * 3], pos[(j * n + i) * 3 + 1], pos[(j * n + i) * 3 + 2]));
      const tg = new THREE.BufferGeometry();
      for (const name of ["position", "normal", "color", "uv"]) tg.setAttribute(name, g.getAttribute(name));
      tg.setIndex(new THREE.BufferAttribute(tidx, 1));
      tg.boundingBox = box;
      tg.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const tile = new THREE.Mesh(tg, mat);
      tile.receiveShadow = true;
      terrain.add(tile);
    }
  }
  return terrain;
}

function ribbon(
  track: Track,
  offsets: number[],
  opts: {
    vTile?: number;
    uScale?: number;
    yLift?: number;
    liftFn?: (e: number, s: number) => number;
    yFn?: (x: number, z: number, e: number, yc: number, sl: number, i: number) => number;
    colors?: (e: number, i: number, x: number, z: number, y: number) => [number, number, number];
    vergeAttr?: (e: number, i: number) => [number, number];
  }
) {
  const n = track.n;
  const m = offsets.length;
  const pos = new Float32Array((n + 1) * m * 3);
  const uv = new Float32Array((n + 1) * m * 2);
  const col = opts.colors ? new Float32Array((n + 1) * m * 3) : null;
  const verge = opts.vergeAttr ? new Float32Array((n + 1) * m * 2) : null;
  const vTile = opts.vTile ?? 24;
  const lift = opts.yLift ?? 0;
  for (let i = 0; i <= n; i++) {
    const ii = i % n;
    const h = track.hdg[ii];
    const lx = Math.cos(h);
    const lz = -Math.sin(h);
    const yc = track.y[ii];
    const sl = track.slope[ii];
    for (let j = 0; j < m; j++) {
      const e = offsets[j];
      const px = track.x[ii] + lx * e;
      const pz = track.z[ii] + lz * e;
      const py = opts.yFn
        ? opts.yFn(px, pz, e, yc, sl, ii) + lift
        : track.crossSection(yc, sl, e) + lift + (opts.liftFn ? opts.liftFn(e, i * track.ds) : 0);
      const o = (i * m + j) * 3;
      pos[o] = px;
      pos[o + 1] = py;
      pos[o + 2] = pz;
      const u = (i * m + j) * 2;
      uv[u] = opts.uScale ? e * opts.uScale : (e / (track.halfWidth * 2)) + 0.5;
      uv[u + 1] = (i * track.ds) / vTile;
      if (col && opts.colors) {
        const c = opts.colors(e, ii, px, pz, py);
        col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2];
      }
      if (verge && opts.vergeAttr) {
        const v = opts.vergeAttr(e, ii);
        verge[u] = v[0];
        verge[u + 1] = v[1];
      }
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m - 1; j++) {
      const a = i * m + j;
      const b = a + 1;
      const c = a + m;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  if (verge) g.setAttribute("aVerge", new THREE.BufferAttribute(verge, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function flipWinding(g: THREE.BufferGeometry) {
  const idx = g.getIndex()!;
  for (let i = 0; i < idx.count; i += 3) {
    const t = idx.getX(i + 1);
    idx.setX(i + 1, idx.getX(i + 2));
    idx.setX(i + 2, t);
  }
  g.computeVertexNormals();
}

function buildRoad(
  field: TerrainField,
  track: Track,
  aniso: number,
  noise: ValueNoise,
  plan: StagePlan | null,
  water: number,
  gravel = false,
  grassTex: THREE.Texture | null = null,
  snowTex: THREE.Texture | null = null
) {
  const snow = !!snowTex;
  const group = new THREE.Group();
  const hw = track.halfWidth;
  const sh = track.shoulder;
  const tile = track.length / Math.round(track.length / 8);
  const { map, rmap } = snow ? makeSnowRoad(track, aniso, !gravel) : gravel ? makeGravelRoad(track, aniso) : makeAsphalt(track, aniso);
  // road
  const rg = ribbon(track, [-hw, hw], { vTile: tile });
  const pn = rg.getAttribute("normal");
  if (pn.getY(0) < 0) flipWinding(rg);
  const gravelTex = makeDetailTexture("gravel", aniso);
  const grassMap = grassTex ?? makeDetailTexture("grass", aniso);
  const roadMat = new THREE.MeshStandardMaterial({ map, roughnessMap: rmap, bumpMap: rmap, bumpScale: snow ? 1.5 : gravel ? 2.4 : 1.4, roughness: 1.0, metalness: 0.0, envMapIntensity: snow ? 0.95 : gravel ? 0.75 : 0.7 });
  if (!snow) {
    const hwStr = hw.toFixed(2);
    const roadWStr = (hw * 2).toFixed(2);
    roadMat.onBeforeCompile = (shd) => {
      if (gravel) shd.uniforms.uGrassMap = { value: grassMap };
      shd.vertexShader = shd.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nvarying vec2 vRoadUv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoadUv = uv;");
      shd.fragmentShader = shd.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          ${gravel ? "uniform sampler2D uGrassMap;" : ""}
          varying vec3 vWPos;
          varying vec2 vRoadUv;
          float rh(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
          float rn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(rh(i),rh(i+vec2(1,0)),f.x),mix(rh(i+vec2(0,1)),rh(i+vec2(1,1)),f.x),f.y); }`
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          {
            float n1 = rn(vWPos.xz * 0.045);
            float n2 = rn(vWPos.xz * 0.31 + 7.0);
            float n3 = rn(vWPos.xz * 2.7);
            diffuseColor.rgb *= 0.86 + 0.24 * n1 + 0.08 * (n2 - 0.5) + 0.07 * (n3 - 0.5);
            ${
              gravel
                ? `
            float ed = abs(vRoadUv.x - 0.5) * ${roadWStr} - ${hwStr};
            float nBroad = rn(vWPos.xz * 0.085);
            float nMed = rn(vWPos.xz * 0.26 + 11.7);
            float nSoft = rn(vWPos.xz * 0.85 + 29.1);
            float org = (nBroad - 0.5) * 1.35 + (nMed - 0.5) * 0.65 + (nSoft - 0.5) * 0.22;
            float grassBlend = smoothstep(-0.75, 2.25, ed + org);
            vec3 grassSample = texture2D(uGrassMap, vWPos.xz / 11.0).rgb;
            vec3 edgeGrass = vec3(0.085, 0.172, 0.022) * grassSample * (0.90 + 0.16 * nBroad + 0.08 * (nMed - 0.5) + 0.05 * (nSoft - 0.5));
            diffuseColor.rgb = mix(diffuseColor.rgb, edgeGrass, grassBlend);`
                : `
            float edgeDist = (0.5 - abs(vRoadUv.x - 0.5)) * ${roadWStr};
            float edgeN = rn(vWPos.xz * 0.18) * 0.55 + rn(vWPos.xz * 0.72) * 0.30 + rn(vWPos.xz * 2.6) * 0.15;
            float dusty = smoothstep(0.28, 0.0, edgeDist + (edgeN - 0.5) * 0.22);
            vec3 gritCol = vec3(0.145, 0.130, 0.110) * (0.84 + 0.32 * n3);
            diffuseColor.rgb = mix(diffuseColor.rgb, gritCol, dusty * 0.72);`
            }
          }`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          gravel
            ? "#include <roughnessmap_fragment>"
            : `#include <roughnessmap_fragment>
          {
            float edgeDistR = (0.5 - abs(vRoadUv.x - 0.5)) * ${roadWStr};
            float edgeNR = rn(vWPos.xz * 0.18) * 0.55 + rn(vWPos.xz * 0.72) * 0.30 + rn(vWPos.xz * 2.6) * 0.15;
            float dustyR = smoothstep(0.28, 0.0, edgeDistR + (edgeNR - 0.5) * 0.22);
            roughnessFactor = mix(roughnessFactor, 0.96, dustyR * 0.8);
          }`
        );
    };
    roadMat.customProgramCacheKey = () => (gravel ? "road-gravel-v3" : "road-asphalt-v3");
  }
  if (snow) addSparkle(roadMat, 0.7);
  const road = new THREE.Mesh(rg, roadMat);
  road.receiveShadow = true;
  road.renderOrder = 0;
  group.add(road);

  // shoulders & organic verge skirts conforming seamlessly down onto the terrain
  const shoulderTex = snowTex ?? gravelTex;
  const shoulderMat = new THREE.MeshStandardMaterial({ map: shoulderTex, vertexColors: true, roughness: snow ? 0.9 : 1.0, metalness: 0, envMapIntensity: snow ? 0.95 : 0.88 });
  if (!snow) {
    shoulderMat.onBeforeCompile = (shd) => {
      shd.uniforms.uGrassMap = { value: grassMap };
      shd.vertexShader = shd.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec2 aVerge;\nvarying vec3 vSWPos;\nvarying vec2 vVerge;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvVerge = aVerge;");
      shd.fragmentShader = shd.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform sampler2D uGrassMap;
          varying vec3 vSWPos;
          varying vec2 vVerge;
          float shh(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
          float sn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(shh(i),shh(i+vec2(1,0)),f.x),mix(shh(i+vec2(0,1)),shh(i+vec2(1,1)),f.x),f.y); }`
        )
        .replace(
          "#include <color_fragment>",
          `#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
            vec4 cVertex = vColor;
          #else
            vec4 cVertex = vec4( 1.0 );
          #endif
          {
            vec3 gSample = diffuseColor.rgb;
            vec3 grassSample = texture2D(uGrassMap, vSWPos.xz / 11.0).rgb;
            float nBroad = sn(vSWPos.xz * 0.085);
            float nMed = sn(vSWPos.xz * 0.26 + 11.7);
            float nSoft = sn(vSWPos.xz * 0.85 + 29.1);
            float nMi = sn(vSWPos.xz * 10.5);
            float org = (nBroad - 0.5) * 1.35 + (nMed - 0.5) * 0.65 + (nSoft - 0.5) * 0.22;
            float ed = vVerge.x;
            float shW = max(vVerge.y, 1.0);
            ${
              gravel
                ? `
            // Match bright tan gravel from road edge directly into grass — no dark mud strip, no sawtooth triangles
            vec3 tanSoil = vec3(1.02, 0.76, 0.44) * gSample * (0.88 + 0.24 * nMi);
            float grassBlend = smoothstep(-0.75, 2.25, ed + org);
            vec3 grassTarget = mix(vec3(0.085, 0.172, 0.022), cVertex.rgb, smoothstep(0.0, 2.6, ed));
            vec3 lushGrass = grassTarget * grassSample * (0.90 + 0.16 * nBroad + 0.08 * (nMed - 0.5) + 0.05 * (nSoft - 0.5));
            diffuseColor.rgb = mix(tanSoil, lushGrass, grassBlend);`
                : `
            // Asphalt: crushed gravel -> natural warm earth -> smooth meadow grass
            vec3 gravelCol = vec3(0.24, 0.21, 0.17) * gSample * (0.84 + 0.32 * nMi);
            vec3 warmSoil = vec3(0.32, 0.23, 0.145) * mix(gSample, vec3(1.0), 0.35) * (0.90 + 0.20 * nMed);
            float soilM = smoothstep(0.18, 1.25, ed + org * 0.45);
            float grassM = smoothstep(0.95, shW * 0.82, ed + org * 1.05);
            vec3 dryVerge = mix(cVertex.rgb, vec3(0.185, 0.165, 0.068), 0.42) * grassSample;
            vec3 lushGrass = cVertex.rgb * grassSample * (0.90 + 0.16 * nBroad + 0.08 * (nMed - 0.5) + 0.05 * (nSoft - 0.5));
            vec3 grassCol = mix(dryVerge, lushGrass, smoothstep(shW * 0.48, shW + 2.0, ed + org * 0.7));
            diffuseColor.rgb = mix(mix(gravelCol, warmSoil, soilM), grassCol, grassM);`
            }
          }`
        );
    };
    shoulderMat.customProgramCacheKey = () => (gravel ? "shoulder-gravel-blend-v3" : "shoulder-asphalt-blend-v3");
  }
  const tmpCol = new THREE.Color();
  const qS = makeQuery();
  const offsBase = [
    hw - 0.06,
    hw + 0.03,
    hw + Math.min(0.55, sh * 0.16),
    hw + sh * 0.34,
    hw + sh * 0.58,
    hw + sh * 0.82,
    hw + sh,
    hw + sh + 1.5,
    hw + sh + 3.8,
    hw + sh + 6.8,
  ];
  for (const side of [1, -1]) {
    const offs = offsBase.map((v) => side * v);
    const g = ribbon(track, offs, {
      vTile: 3.2,
      uScale: 0.2,
      yFn: (px, pz, e, yc, sl) => {
        const ae = Math.abs(e);
        const roadY = track.crossSection(yc, sl, clamp(e, -hw - sh, hw + sh));
        if (ae < hw) return roadY - 0.008 * smoothstep(hw + 0.02, hw - 0.06, ae);
        if (ae <= hw + sh) return roadY;
        const terrY = field.heightAt(px, pz);
        const tOut = smoothstep(0, 3.8, ae - (hw + sh));
        const skirtSink = 0.06 * smoothstep(3.8, 6.8, ae - (hw + sh));
        return lerp(roadY, terrY, tOut) - skirtSink;
      },
      vergeAttr: (e) => [Math.abs(e) - hw, sh],
      colors: (e, _i, px, pz, py) => {
        if (snow) {
          const kg = clamp((Math.abs(e) - hw) / (sh * 0.55), 0, 1);
          const c = srgb(lerp(0.9, 0.94, kg), lerp(0.93, 0.955, kg), lerp(0.97, 0.985, kg));
          return [c.r, c.g, c.b];
        }
        const edgeD = Math.max(0, Math.abs(e) - hw - sh);
        qS.s = _i * track.ds;
        qS.e = e;
        sampleGroundBiome(px, pz, py, 0.1, edgeD, qS, noise, plan, false, gravel, water, tmpCol, false);
        return [tmpCol.r, tmpCol.g, tmpCol.b];
      },
    });
    if (g.getAttribute("normal").getY(0) < 0) flipWinding(g);
    const m = new THREE.Mesh(g, shoulderMat);
    m.receiveShadow = true;
    group.add(m);
  }

  // ploughed snowbanks on both verges: start just outside the driven line, crest ~0.8 m, and fall
  // away behind the verge down into the terrain
  if (snow && snowTex) {
    addSparkle(shoulderMat, 1);
    const bankMat = new THREE.MeshStandardMaterial({ map: snowTex, vertexColors: true, roughness: 0.84, metalness: 0 });
    addSparkle(bankMat, 1.2);
    const cTop = srgb(0.95, 0.965, 0.99);
    const cFoot = srgb(0.84, 0.89, 0.96);
    for (const side of [1, -1]) {
      const offs = [1.5, 1.85, 2.3, 2.9, 3.6, 4.3, sh + 0.3, sh + 1.4, sh + 3.2].map((v) => side * (hw + v));
      const g = ribbon(track, offs, {
        vTile: 5.0,
        uScale: 0.2,
        liftFn: (e, s) => {
          const ae = Math.abs(e);
          return snowBankHeight(ae, hw, sh, s) + 0.025 - Math.max(0, ae - hw - sh) * 0.45;
        },
        colors: (e, i) => {
          const hgt = snowBankHeight(Math.abs(e), hw, sh, i * track.ds);
          const k = clamp(hgt / 0.7, 0, 1);
          return [lerp(cFoot.r, cTop.r, k), lerp(cFoot.g, cTop.g, k), lerp(cFoot.b, cTop.b, k)];
        },
      });
      if (g.getAttribute("normal").getY(4) < 0) flipWinding(g);
      const m = new THREE.Mesh(g, bankMat);
      m.receiveShadow = true;
      m.castShadow = true;
      group.add(m);
    }
  }
  return { group, dispose: () => {} };
}

function makeStoneTexture(aniso: number) {
  const cached = STONE_TEX_CACHE.get(aniso);
  if (cached) return cached;
  const W = 512;
  const H = 256;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  const rnd = mulberry32(88);
  g.fillStyle = "#2b2926";
  g.fillRect(0, 0, W, H);
  const rows = 6;
  const rh = H / rows;
  for (let r = 0; r < rows; r++) {
    let x = -rnd() * 60;
    while (x < W) {
      const w = 46 + rnd() * 70;
      const v = 105 + rnd() * 70;
      const warm = rnd() * 16;
      g.fillStyle = `rgb(${v + warm},${v + warm * 0.6},${v - 6})`;
      const y = r * rh + 2 + rnd() * 2;
      g.beginPath();
      g.roundRect(x + 2, y, w - 3, rh - 5, 6 + rnd() * 6);
      g.fill();
      g.fillStyle = `rgba(255,255,255,${0.04 + rnd() * 0.06})`;
      g.fillRect(x + 6, y + 3, w - 14, 4);
      x += w;
    }
  }
  // lichen & grime
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${90 + rnd() * 40},${110 + rnd() * 40},${50 + rnd() * 20},${0.06 + rnd() * 0.12})`;
    g.beginPath();
    g.arc(rnd() * W, rnd() * H, 2 + rnd() * 9, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  t.userData.sharedCached = true;
  STONE_TEX_CACHE.set(aniso, t);
  return t;
}

/** dry-stone walls lining the faster sections (Isle of Man flavour) */
function buildWalls(track: Track, field: TerrainField, aniso: number, col: ColliderWorld) {
  const group = new THREE.Group();
  const n = track.n;
  const noise = new ValueNoise(404);
  const off = track.halfWidth + track.shoulder + 1.0;
  const tex = makeStoneTexture(aniso);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96, metalness: 0, side: THREE.DoubleSide });
  for (const side of [1, -1]) {
    const on = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * track.ds;
      on[i] = Math.abs(track.kappa[i]) < 1 / 300 && noise.n2(s / 80 + side * 13, side * 3.7) > -0.1 ? 1 : 0;
    }
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const isOn = i < n && on[i] === 1;
      if (isOn && start < 0) start = i;
      if (!isOn && start >= 0) {
        const len = i - start;
        if (len > 22) {
          for (let k = 0; k + 1 < len; k += 3) {
            const a = (start + k) % n;
            const b = (start + Math.min(k + 3, len - 1)) % n;
            col.addSegment(track.x[a] + Math.cos(track.hdg[a]) * side * off, track.z[a] - Math.sin(track.hdg[a]) * side * off, track.x[b] + Math.cos(track.hdg[b]) * side * off, track.z[b] - Math.sin(track.hdg[b]) * side * off, 0.34);
          }
          const pos: number[] = [];
          const uv: number[] = [];
          const idx: number[] = [];
          for (let k = 0; k < len; k++) {
            const ii = (start + k) % n;
            const h = track.hdg[ii];
            const lx = Math.cos(h);
            const lz = -Math.sin(h);
            const cx = track.x[ii] + lx * side * off;
            const cz = track.z[ii] + lz * side * off;
            const y0 = field.heightAt(cx, cz) - 0.3;
            const y1 = y0 + 1.5 + 0.12 * noise.n2(k * 0.4, side);
            const ein = side * (off - 0.28);
            const eout = side * (off + 0.28);
            const A = [track.x[ii] + lx * ein, y0, track.z[ii] + lz * ein];
            const B = [A[0], y1, A[2]];
            const C = [track.x[ii] + lx * eout, y1, track.z[ii] + lz * eout];
            const D = [C[0], y0, C[2]];
            const u = (ii * track.ds) / 3.2;
            const strips: [number[], number[], number, number][] = [
              [A, B, 0, 1],
              [B, C, 1, 1.2],
              [C, D, 1, 0],
            ];
            for (const [p0, p1, v0, v1] of strips) {
              pos.push(...p0, ...p1);
              uv.push(u, v0, u, v1);
            }
            if (k > 0) {
              for (let j = 0; j < 3; j++) {
                const a = (k - 1) * 6 + j * 2;
                const b = k * 6 + j * 2;
                idx.push(a, b, a + 1, a + 1, b, b + 1);
              }
            }
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
          g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
          g.setIndex(idx);
          g.computeVertexNormals();
          const m = new THREE.Mesh(g, mat);
          m.castShadow = true;
          m.receiveShadow = true;
          group.add(m);
        }
        start = -1;
      }
    }
  }
  return group;
}

function buildRails(track: Track, col: ColliderWorld) {
  const group = new THREE.Group();
  const hw = track.halfWidth;
  const off = hw + 3.4;
  const n = track.n;
  const railMat = new THREE.MeshStandardMaterial({ color: 0xaeb4bb, metalness: 0.88, roughness: 0.36, side: THREE.DoubleSide });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x70767c, metalness: 0.7, roughness: 0.55 });
  const profile: [number, number][] = [[0, -0.17], [0.04, -0.105], [0, -0.04], [0, 0.04], [0.04, 0.105], [0, 0.17]];
  const posts: THREE.Matrix4[] = [];
  const signs: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (const side of [1, -1]) {
    // outer side of a turn: left turn (kappa>0) -> outside is right (side = -1)
    const want = (k: number) => (side === -1 ? k > 1 / 240 : k < -1 / 240);
    const flag = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (want(track.kappa[i])) flag[i] = 1;
    const pad = 28;
    const f2 = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (flag[i]) for (let k = -pad; k <= pad; k++) f2[(i + k + n) % n] = 1;
    // contiguous runs
    let start = -1;
    for (let i = 0; i <= n; i++) {
      const on = i < n && f2[i] === 1;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        const end = i - 1;
        if (end - start > 8) {
          const len = end - start + 1;
          for (let k = 0; k + 1 < len; k += 3) {
            const a = (start + k) % n;
            const b = (start + Math.min(k + 3, len - 1)) % n;
            col.addSegment(track.x[a] + Math.cos(track.hdg[a]) * side * off, track.z[a] - Math.sin(track.hdg[a]) * side * off, track.x[b] + Math.cos(track.hdg[b]) * side * off, track.z[b] - Math.sin(track.hdg[b]) * side * off, 0.24);
          }
          const pos: number[] = [];
          const idx: number[] = [];
          for (let k = 0; k < len; k++) {
            const ii = (start + k) % n;
            const h = track.hdg[ii];
            const lx = Math.cos(h);
            const lz = -Math.sin(h);
            const e = side * off;
            const bx = track.x[ii] + lx * e;
            const bz = track.z[ii] + lz * e;
            const by = track.crossSection(track.y[ii], track.slope[ii], e) + 0.62;
            for (const [p, q] of profile) {
              // p points towards the road
              pos.push(bx - lx * side * p, by + q, bz - lz * side * p);
            }
            if (k > 0) {
              const m = profile.length;
              for (let j = 0; j < m - 1; j++) {
                const a = (k - 1) * m + j;
                idx.push(a, a + m, a + 1, a + 1, a + m, a + m + 1);
              }
            }
            if (k % 3 === 0) {
              dummy.position.set(bx + lx * side * 0.1, by - 0.22, bz + lz * side * 0.1);
              dummy.rotation.set(0, h, 0);
              dummy.updateMatrix();
              posts.push(dummy.matrix.clone());
            }
            // chevron boards on the outside of the tighter corners
            if (k % 9 === 4 && Math.abs(track.kappa[ii]) > 1 / 170) {
              const se = side * (hw + track.shoulder + 1.6);
              const sx = track.x[ii] + lx * se;
              const sz = track.z[ii] + lz * se;
              const sy = track.crossSection(track.y[ii], track.slope[ii], side * (hw + track.shoulder)) - 0.3;
              dummy.position.set(sx, sy + 1.25, sz);
              dummy.rotation.set(0, h + (side === -1 ? Math.PI : 0) + side * -0.5 * Math.PI * 0 + (track.kappa[ii] > 0 ? 0.35 : -0.35) * 0, 0);
              // face the oncoming traffic / the road
              dummy.rotation.y = Math.atan2(-lx * side, -lz * side) + Math.PI;
              dummy.updateMatrix();
              signs.push(dummy.matrix.clone());
            }
          }
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
          g.setIndex(idx);
          g.computeVertexNormals();
          const m = new THREE.Mesh(g, railMat);
          m.castShadow = true;
          m.receiveShadow = true;
          group.add(m);
        }
        start = -1;
      }
    }
  }
  const pg = new THREE.BoxGeometry(0.1, 0.9, 0.14);
  const pm = new THREE.InstancedMesh(pg, postMat, Math.max(1, posts.length));
  posts.forEach((mx, i) => pm.setMatrixAt(i, mx));
  pm.count = posts.length;
  pm.castShadow = true;
  pm.instanceMatrix.needsUpdate = true;
  pm.computeBoundingSphere();
  group.add(pm);

  if (signs.length) {
    const tex = makeChevron();
    const sg = new THREE.BoxGeometry(0.95, 0.63, 0.03);
    const board = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.1 });
    const bm = new THREE.InstancedMesh(sg, [postMat, postMat, postMat, postMat, board, postMat] as THREE.Material[], signs.length);
    signs.forEach((mx, i) => bm.setMatrixAt(i, mx));
    bm.castShadow = true;
    bm.computeBoundingSphere();
    group.add(bm);
    const stg = new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6);
    const stm = new THREE.InstancedMesh(stg, postMat, signs.length);
    const d2 = new THREE.Object3D();
    const p = new THREE.Vector3();
    const qn = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    signs.forEach((mx, i) => {
      mx.decompose(p, qn, sc);
      d2.position.set(p.x, p.y - 0.75, p.z);
      d2.updateMatrix();
      stm.setMatrixAt(i, d2.matrix);
    });
    stm.computeBoundingSphere();
    group.add(stm);
  }
  return group;
}

// ------------------------------------------------------------------ vegetation

function jitterGeometry(g: THREE.BufferGeometry, amp: number, seed: number) {
  // position-hashed so duplicated (non-indexed) vertices move identically => watertight
  const hsh = (x: number, y: number, z: number, k: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + (seed + k) * 13.37) * 43758.5453;
    return v - Math.floor(v);
  };
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = Math.round(p.getX(i) * 1000) / 1000;
    const y = Math.round(p.getY(i) * 1000) / 1000;
    const z = Math.round(p.getZ(i) * 1000) / 1000;
    p.setXYZ(i, x + (hsh(x, y, z, 1) - 0.5) * amp, y + (hsh(x, y, z, 2) - 0.5) * amp * 0.6, z + (hsh(x, y, z, 3) - 0.5) * amp);
  }
  g.computeVertexNormals();
  return g;
}

function paintGeometry(g: THREE.BufferGeometry, c: THREE.Color, vary = 0.0, seed = 1, yGrad?: [number, number]) {
  const r = mulberry32(seed);
  const p = g.getAttribute("position");
  const arr = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    let k = 1 + (r() - 0.5) * vary;
    if (yGrad) k *= lerp(yGrad[0], yGrad[1], clamp(p.getY(i) / 12, 0, 1));
    arr[i * 3] = c.r * k;
    arr[i * 3 + 1] = c.g * k;
    arr[i * 3 + 2] = c.b * k;
  }
  g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return g;
}

function pineGeometry(hi: boolean, snow = false, trunk = false) {
  const key = `pine:${hi ? 1 : 0}:${snow ? 1 : 0}:${trunk ? 1 : 0}`;
  const cached = WORLD_GEO_CACHE.get(key);
  if (cached) return cached;
  const parts: THREE.BufferGeometry[] = [];
  const layers = hi ? 6 : 3;
  const segs = hi ? 9 : 6;
  if (hi || trunk) {
    const tr = hi ? new THREE.CylinderGeometry(0.11, 0.2, 2.6, 6) : new THREE.CylinderGeometry(0.11, 0.2, 2.6, 5, 1, true);
    tr.translate(0, 1.3, 0);
    parts.push(paintGeometry(tr, srgb(0.2, 0.13, 0.08)));
  }
  for (let l = 0; l < layers; l++) {
    const k = l / (layers - 1);
    const r = (hi ? 2.2 : 2.6) * (1 - k * 0.72);
    const h = (hi ? 3.2 : 5.2) * (1 - k * 0.3);
    const cone = new THREE.ConeGeometry(r, h, segs, 1, false);
    cone.rotateY(l * 0.7);
    const yBase = hi ? 1.9 + l * 1.45 : 1.6 + l * 3.2;
    cone.translate(0, yBase + h / 2, 0);
    if (hi) jitterGeometry(cone, 0.28, 100 + l);
    const col = srgb(lerp(0.30, 0.56, k), lerp(0.50, 0.74, k), lerp(0.12, 0.22, k));
    if (snow) {
      const pp = cone.getAttribute("position");
      const pnn = cone.getAttribute("normal");
      const arr = new Float32Array(pp.count * 3);
      const rr = mulberry32(70 + l);
      const sn = srgb(0.95, 0.965, 0.995);
      for (let i = 0; i < pp.count; i++) {
        const under = pnn.getY(i) < -0.5;
        const kk = clamp((pp.getY(i) - yBase) / h, 0, 1);
        const w = under ? 0 : clamp(0.5 + 0.5 * smoothstep(0.0, 0.5, kk) + (rr() - 0.5) * 0.3, 0.3, 1);
        arr[i * 3] = lerp(col.r * 0.8, sn.r, w);
        arr[i * 3 + 1] = lerp(col.g * 0.8, sn.g, w);
        arr[i * 3 + 2] = lerp(col.b * 0.8, sn.b, w);
      }
      cone.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      parts.push(cone);
    } else parts.push(paintGeometry(cone, col, 0.35, 7 + l));
  }
  const m = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  m.userData.sharedCached = true;
  WORLD_GEO_CACHE.set(key, m);
  return m;
}

function smoothBlob(g: THREE.BufferGeometry) {
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  return mergeVertices(g);
}

function aspenGeometry(leaf: THREE.Color = srgb(0.84, 0.64, 0.12), detail = 1) {
  const key = `aspen:${leaf.getHexString()}:${detail}`;
  const cached = WORLD_GEO_CACHE.get(key);
  if (cached) return cached;
  const parts: THREE.BufferGeometry[] = [];
  const tr = new THREE.CylinderGeometry(0.08, 0.14, 5.0, 6);
  tr.deleteAttribute("uv");
  tr.translate(0, 2.5, 0);
  parts.push(paintGeometry(tr, srgb(0.78, 0.76, 0.68), 0.2, 3));
  const blobs: [number, number, number, number][] = [[0, 6.0, 0, 1.9], [0.9, 4.8, 0.3, 1.4], [-0.8, 5.0, -0.4, 1.5], [0.1, 7.3, 0.2, 1.2], [-0.3, 5.9, 0.9, 1.3]];
  blobs.forEach(([x, y, z, r], i) => {
    const b = smoothBlob(new THREE.IcosahedronGeometry(r, detail));
    b.scale(1, 0.85, 1);
    b.translate(x, y, z);
    jitterGeometry(b, 0.85, 40 + i);
    parts.push(paintGeometry(b, leaf, 0.5, 9 + i));
  });
  const m = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  m.userData.sharedCached = true;
  WORLD_GEO_CACHE.set(key, m);
  return m;
}

function rockGeometry(snow = false) {
  const key = `rock:${snow ? 1 : 0}`;
  const cached = WORLD_GEO_CACHE.get(key);
  if (cached) return cached;
  const g = new THREE.IcosahedronGeometry(1, 1);
  jitterGeometry(g, 0.55, 77);
  g.scale(1.0, 0.65, 0.85);
  paintGeometry(g, snow ? srgb(0.8, 0.84, 0.9) : srgb(0.42, 0.38, 0.34), snow ? 0.25 : 0.5, 5);
  g.userData.sharedCached = true;
  WORLD_GEO_CACHE.set(key, g);
  return g;
}

function bushGeometry(snow = false) {
  const key = `bush:${snow ? 1 : 0}`;
  const cached = WORLD_GEO_CACHE.get(key);
  if (cached) return cached;
  const g = smoothBlob(new THREE.IcosahedronGeometry(1, 1));
  jitterGeometry(g, 0.5, 31);
  g.scale(1.2, 0.7, 1.1);
  g.translate(0, 0.45, 0);
  paintGeometry(g, snow ? srgb(0.9, 0.93, 0.98) : srgb(0.25, 0.30, 0.12), snow ? 0.12 : 0.5, 6);
  g.userData.sharedCached = true;
  WORLD_GEO_CACHE.set(key, g);
  return g;
}

interface Inst {
  x: number;
  y: number;
  z: number;
  s: number;
  r: number;
  c: number;
}

function buildVegetation(
  field: TerrainField,
  track: Track,
  timeU: { value: number },
  noise: ValueNoise,
  plan: StagePlan | null = null,
  snow = false,
  forestStage = false,
  water = -Infinity,
  k = 1,
  col: ColliderWorld | null = null,
  dryDirt = false
) {
  const group = new THREE.Group();
  const rnd = mulberry32(2024);
  const q = makeQuery();
  const cx = field.cx;
  const cz = field.cz;
  const hiList: Inst[] = [];
  const loList: Inst[] = [];
  const aspen: Inst[] = [];
  const rocks: Inst[] = [];
  const bushes: Inst[] = [];
  const lim = track.halfWidth + track.shoulder;

  // Spatial cells for lush art-of-rally roadside & even green-biome grass + wildflowers (streamed around camera)
  const GRASS_CELL = 36;
  const grassCells = new Map<number, number[]>();
  const flowerCells = new Map<number, number[]>();
  const pushGrassInst = (
    map: Map<number, number[]>,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    rot: number,
    r: number,
    g: number,
    b: number
  ) => {
    const key = (Math.floor(x / GRASS_CELL) + 512) * 4096 + (Math.floor(z / GRASS_CELL) + 512);
    let arr = map.get(key);
    if (!arr) {
      arr = [];
      map.set(key, arr);
    }
    arr.push(x, y, z, sx, sy, rot, r, g, b);
  };
  const biomeCol = new THREE.Color();
  const flowerPalette: [number, number, number][] = [
    [1.0, 0.88, 0.24], // warm buttercup yellow (Image 2)
    [0.98, 0.48, 0.72], // wild rose pink (Image 4)
    [0.68, 0.54, 0.96], // alpine lavender-purple (Image 2)
    [1.0, 0.98, 0.92], // creamy daisy white (Image 4)
  ];

  const forestR = Math.max(1750, track.length * 0.45) * k;
  const iters = Math.round(70000 * k * Math.max(1.3, track.length / 2600));
  for (let it = 0; it < iters; it++) {
    const R = forestR;
    const x = cx + (rnd() * 2 - 1) * R;
    const z = cz + (rnd() * 2 - 1) * R;
    if (Math.hypot(x - cx, z - cz) > R) continue;
    track.query(x, z, q);
    const near = isFinite(q.dist);
    const edge = near ? Math.abs(q.e) - lim : 999;
    if (near && edge < 5) continue;
    if (plan && near && plan.exclude(q.s, q.e, x, z)) continue;
    const farFromRoad = !near || edge > 47;
    const h = farFromRoad ? field.macro(x, z) : field.heightWithQuery(x, z, q);
    if (h > 430 || h < water + 0.5) continue; // no trees standing in the lake
    const dh = farFromRoad
      ? field.macro(x + 4, z) - field.macro(x - 4, z)
      : field.heightAt(x + 4, z) - field.heightAt(x - 4, z);
    const dh2 = farFromRoad
      ? field.macro(x, z + 4) - field.macro(x, z - 4)
      : field.heightAt(x, z + 4) - field.heightAt(x, z - 4);
    const slope = Math.hypot(dh, dh2) / 8;
    if (slope > 0.7) continue;
    let forest = smoothstep(-0.12, 0.28, noise.fbm(x / 240 + 11, z / 240, 3));
    if (forestStage) forest = 0.42 + 0.58 * forest; // the Finnish stages run through near-continuous forest
    const grove = smoothstep(0.1, 0.45, noise.fbm(x / 120 + 70, z / 120 - 33, 2));
    let dens = forest * (0.35 + 0.65 * smoothstep(5, 26, edge));
    dens *= 1 - smoothstep(330, 430, h);
    const roll = rnd();
    if (near) {
      if (grove > 0.5 && rnd() < 0.5 && edge < 70) {
        aspen.push({ x, y: h, z, s: 0.8 + rnd() * 0.7, r: rnd() * 6.28, c: rnd() });
        continue;
      }
      if (roll < dens) hiList.push({ x, y: h, z, s: 0.75 + rnd() * 0.75, r: rnd() * 6.28, c: rnd() });
      else if (edge < 40 && rnd() < 0.05) rocks.push({ x, y: h - 0.1, z, s: 0.4 + Math.pow(rnd(), 2) * 2.2, r: rnd() * 6.28, c: rnd() });
      else if (edge < 30 && rnd() < 0.08) bushes.push({ x, y: h, z, s: 0.5 + rnd() * 0.9, r: rnd() * 6.28, c: rnd() });

      // Wide green hill / lakeshore scatter beyond the corridor band (2x natural clumped grass)
      if (!snow && edge >= 46 && edge < 130 && slope < 0.48 && h < 315 && h > water + 0.6) {
        sampleGroundBiome(x, z, h, slope, Math.max(0, edge), q, noise, plan, false, forestStage, water, biomeCol, true);
        const greenK = clamp((biomeCol.g - biomeCol.r * 0.84) * 5.0, 0, 1) * clamp((biomeCol.g - biomeCol.b * 1.12) * 4.5, 0, 1);
        if (greenK > 0.22 && rnd() < 0.96 * greenK) {
          const br = 1.18 + rnd() * 0.34;
          const rCol = clamp(biomeCol.r * br * 1.12, 0.07, 1.28);
          const gCol = clamp(biomeCol.g * br * 1.28, 0.14, 1.38);
          const bCol = clamp(biomeCol.b * br * 1.02, 0.04, 1.12);
          const sx = 0.92 + rnd() * 0.75;
          const sy = (0.82 + rnd() * 0.72) * (0.78 + 0.32 * greenK);
          pushGrassInst(grassCells, x, h - 0.03, z, sx, sy, rnd() * 6.28, rCol, gCol, bCol);
          if (greenK > 0.38 && rnd() < 0.72) {
            const ang = rnd() * 6.28;
            const d2 = 0.32 + rnd() * 0.55;
            const x2 = x + Math.cos(ang) * d2;
            const z2 = z + Math.sin(ang) * d2;
            const y2 = edge > 47.5 ? field.macro(x2, z2) : field.heightAt(x2, z2);
            pushGrassInst(grassCells, x2, y2 - 0.03, z2, sx * (0.82 + rnd() * 0.28), sy * (0.78 + rnd() * 0.32), rnd() * 6.28, rCol, gCol, bCol);
          }
          if (forest < 0.68 && rnd() < 0.16) {
            const fc = flowerPalette[Math.floor(rnd() * flowerPalette.length)];
            pushGrassInst(flowerCells, x + (rnd() - 0.5) * 0.4, h - 0.02, z + (rnd() - 0.5) * 0.4, 0.88 + rnd() * 0.45, 0.82 + rnd() * 0.5, rnd() * 6.28, fc[0], fc[1], fc[2]);
          }
        }
      }
    } else if (roll < dens * 0.8) {
      loList.push({ x, y: h, z, s: 0.8 + rnd() * 0.9, r: rnd() * 6.28, c: rnd() });
    } else if (slope > 0.4 && rnd() < 0.02) {
      rocks.push({ x, y: h - 0.2, z, s: 1 + rnd() * 3.5, r: rnd() * 6.28, c: rnd() });
    }
    if (hiList.length > 3400 * Math.sqrt(k) && loList.length > 9200 * k) break;
  }

  // Finnish stage: the road is a corridor cut through tall forest. A dedicated pass plants big
  // pines and birches right along it (the area-wide scatter above is far too sparse for that),
  // which is also what makes the speed readable: trunks flicking past the car.
  if (plan && forestStage) {
    const tp = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    // (a stretched stage is passed at twice the speed: its forest wall can be sparser)
    const step = 2.1 * Math.pow(k, 0.85);
    const n = Math.floor(track.length / step);
    for (let i = 0; i < n; i++) {
      for (const side of [1, -1]) {
        const s = (i + rnd()) * step;
        const e = side * (lim + 8 + Math.pow(rnd(), 1.5) * 44);
        track.pointAt(s, tp);
        const x = tp.x + Math.cos(tp.hdg) * e;
        const z = tp.z - Math.sin(tp.hdg) * e;
        track.query(x, z, q);
        if (!isFinite(q.dist) || Math.abs(q.e) - lim < 5) continue; // another part of the stage runs here
        if (plan.exclude(q.s, q.e, x, z)) continue;
        const h = field.heightWithQuery(x, z, q);
        if (h < water + 0.5) continue;
        if (rnd() < 0.17) aspen.push({ x, y: h, z, s: 1.0 + rnd() * 0.9, r: rnd() * 6.28, c: rnd() });
        else hiList.push({ x, y: h, z, s: 1.05 + rnd() * 1.1, r: rnd() * 6.28, c: rnd() });
      }
    }
  }

  // Dedicated Even Roadside + Green-Zone Meadow Grass Coverage (Image 1, 2, 3, 4)
  if (!snow) {
    const tp = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    const hw = track.halfWidth;
    const eStart = forestStage ? (dryDirt ? hw + 2.35 : hw + 0.85) : hw + 1.65;
    const qSide = makeQuery();
    const isNearBuilding = (px: number, pz: number) => {
      if (!plan) return false;
      for (const b of plan.buildings) {
        if (Math.hypot(px - b.x, pz - b.z) < 11.5) return true;
      }
      return false;
    };
    const passALayers: [number, number, number][] = [
      [0.0, 1.85, 0.97],
      [1.45, 4.3, 0.91],
    ];

    // Pass A: Crisp 2x roadside verge border flanking both sides of the road with organic clumping
    const sStep = 0.50;
    const nGrass = Math.floor(track.length / sStep);
    for (let i = 0; i < nGrass; i++) {
      const sBase = i * sStep;
      for (const side of [1, -1] as const) {
        for (let L = 0; L < passALayers.length; L++) {
          if (rnd() > passALayers[L][2]) continue;
          const s = (sBase + rnd() * sStep) % track.length;
          track.pointAt(s, tp);
          const lx = Math.cos(tp.hdg);
          const lz = -Math.sin(tp.hdg);
          const latDist = eStart + passALayers[L][0] + rnd() * (passALayers[L][1] - passALayers[L][0]);
          const eSigned = side * latDist;
          const x = tp.x + lx * eSigned;
          const z = tp.z + lz * eSigned;

          const clump = clamp(0.68 + 0.48 * noise.fbm(x * 0.11 + 3, z * 0.11 - 7, 2), 0.46, 1.0);
          if (rnd() > clump) continue;

          track.query(x, z, qSide);
          if (!isFinite(qSide.dist)) continue;
          const absE = Math.abs(qSide.e);
          if (absE < eStart - 0.12) continue;
          if (!forestStage && (Math.abs(absE - (hw + 3.4)) < 0.42 || Math.abs(absE - (lim + 1.0)) < 0.5)) continue;
          if (isNearBuilding(x, z)) continue;

          const y = roadCorridorHeight(field, track, x, z, qSide);
          if (y > 325 || y < water + 0.45) continue;

          const edgeD = Math.max(0, absE - lim);
          let slope: number;
          if (edgeD > 45) {
            const ym = field.macro(x, z);
            slope = Math.hypot(field.macro(x + 2, z) - ym, field.macro(x, z + 2) - ym) * 0.5;
          } else {
            const yBase = absE <= lim ? field.heightWithQuery(x, z, qSide) : y;
            slope = Math.hypot(field.heightAt(x + 2, z) - yBase, field.heightAt(x, z + 2) - yBase) * 0.5;
          }
          if (slope > 0.56) continue;

          sampleGroundBiome(x, z, y, slope, edgeD, qSide, noise, plan, false, forestStage, water, biomeCol, true);
          const greenK = clamp((biomeCol.g - biomeCol.r * 0.80) * 5.2, 0, 1) * clamp((biomeCol.g - biomeCol.b * 1.08) * 4.5, 0, 1);
          if (greenK < 0.16) continue;

          const inCrowd = !!plan && absE > lim + 2.2 && plan.inZone(qSide.s, qSide.e);
          if (inCrowd && rnd() < 0.56) continue;

          const trampled = inCrowd ? 0.52 : 1.0;
          const sx = 0.78 + rnd() * 0.52;
          const sy = (0.68 + rnd() * 0.62) * trampled;

          const shadeBoost = lerp(1.16, 1.48, greenK) * (0.90 + rnd() * 0.22);
          const tr = clamp(biomeCol.r * shadeBoost * 1.10 + 0.02, 0.07, 1.28);
          const tg = clamp(biomeCol.g * shadeBoost * 1.26 + 0.05, 0.14, 1.38);
          const tb = clamp(biomeCol.b * shadeBoost * 0.98 + 0.015, 0.04, 1.08);

          pushGrassInst(grassCells, x, y - 0.035, z, sx, sy, rnd() * 6.28, tr, tg, tb);
          if (!inCrowd && clump > 0.72 && rnd() < 0.34) {
            const ang = rnd() * 6.28;
            const d2 = 0.25 + rnd() * 0.42;
            const x2 = x + Math.cos(ang) * d2;
            const z2 = z + Math.sin(ang) * d2;
            track.query(x2, z2, qSide);
            if (isFinite(qSide.dist) && Math.abs(qSide.e) >= eStart - 0.1) {
              const y2 = roadCorridorHeight(field, track, x2, z2, qSide);
              pushGrassInst(grassCells, x2, y2 - 0.035, z2, sx * (0.78 + rnd() * 0.3), sy * (0.74 + rnd() * 0.32), rnd() * 6.28, tr, tg, tb);
            }
          }

          if (!inCrowd && greenK > 0.26 && rnd() < 0.075) {
            const fc = flowerPalette[Math.floor(rnd() * flowerPalette.length)];
            pushGrassInst(flowerCells, x + (rnd() - 0.5) * 0.35, y - 0.02, z + (rnd() - 0.5) * 0.35, 0.82 + rnd() * 0.45, 0.78 + rnd() * 0.48, rnd() * 6.28, fc[0], fc[1], fc[2]);
          }
        }
      }
    }

    // Pass B: Continuous 2x natural clumped green-meadow & forest-floor grass carpet (3.8m..58m both sides)
    const fieldStepS = 2.15;
    const fieldStepLat = 2.15;
    const nFieldS = Math.floor(track.length / fieldStepS);
    for (let i = 0; i < nFieldS; i++) {
      const sBase = i * fieldStepS;
      for (const side of [1, -1] as const) {
        for (let lat = eStart + 3.8; lat <= 58; lat += fieldStepLat) {
          const s = (sBase + rnd() * fieldStepS) % track.length;
          track.pointAt(s, tp);
          const lx = Math.cos(tp.hdg);
          const lz = -Math.sin(tp.hdg);
          const latDist = lat + (rnd() - 0.5) * fieldStepLat * 0.96;
          const x = tp.x + lx * side * latDist;
          const z = tp.z + lz * side * latDist;

          const clump = clamp(0.66 + 0.52 * noise.fbm(x * 0.085 + 7, z * 0.085 - 5, 2), 0.38, 1.0);
          if (rnd() > clump) continue;

          track.query(x, z, qSide);
          if (!isFinite(qSide.dist)) continue;
          const absE = Math.abs(qSide.e);
          if (absE < eStart + 3.4) continue; // handled seamlessly by Pass A
          if (!forestStage && Math.abs(absE - (lim + 1.0)) < 0.55) continue;
          if (isNearBuilding(x, z)) continue;

          const y = roadCorridorHeight(field, track, x, z, qSide);
          if (y > 320 || y < water + 0.45) continue;

          const edgeD = Math.max(0, absE - lim);
          let slope: number;
          if (edgeD > 45) {
            slope = Math.hypot(field.macro(x + 2.5, z) - y, field.macro(x, z + 2.5) - y) * 0.4;
          } else {
            slope = Math.hypot(field.heightAt(x + 2.5, z) - y, field.heightAt(x, z + 2.5) - y) * 0.4;
          }
          if (slope > 0.54) continue;

          sampleGroundBiome(x, z, y, slope, edgeD, qSide, noise, plan, false, forestStage, water, biomeCol, true);
          const greenK = clamp((biomeCol.g - biomeCol.r * 0.80) * 5.2, 0, 1) * clamp((biomeCol.g - biomeCol.b * 1.08) * 4.5, 0, 1);
          if (greenK < 0.16) continue;

          const inCrowd = !!plan && absE > lim + 2.2 && plan.inZone(qSide.s, qSide.e);
          if (inCrowd && rnd() < 0.58) continue;

          const trampled = inCrowd ? 0.52 : 1.0;
          const sx = 0.88 + rnd() * 0.68;
          const sy = (0.76 + rnd() * 0.72) * (0.82 + 0.28 * greenK) * trampled;

          const shadeBoost = lerp(1.16, 1.46, greenK) * (0.88 + rnd() * 0.24);
          const tr = clamp(biomeCol.r * shadeBoost * 1.10 + 0.02, 0.07, 1.28);
          const tg = clamp(biomeCol.g * shadeBoost * 1.26 + 0.05, 0.14, 1.38);
          const tb = clamp(biomeCol.b * shadeBoost * 0.98 + 0.015, 0.04, 1.08);

          pushGrassInst(grassCells, x, y - 0.035, z, sx, sy, rnd() * 6.28, tr, tg, tb);
          if (!inCrowd && clump > 0.72 && rnd() < 0.36) {
            const ang = rnd() * 6.28;
            const d2 = 0.28 + rnd() * 0.52;
            const x2 = x + Math.cos(ang) * d2;
            const z2 = z + Math.sin(ang) * d2;
            track.query(x2, z2, qSide);
            if (isFinite(qSide.dist) && Math.abs(qSide.e) >= eStart + 3.2) {
              const y2 = roadCorridorHeight(field, track, x2, z2, qSide);
              pushGrassInst(grassCells, x2, y2 - 0.035, z2, sx * (0.8 + rnd() * 0.3), sy * (0.76 + rnd() * 0.34), rnd() * 6.28, tr, tg, tb);
            }
          }

          if (!inCrowd && greenK > 0.28 && rnd() < 0.09) {
            const fc = flowerPalette[Math.floor(rnd() * flowerPalette.length)];
            pushGrassInst(flowerCells, x + (rnd() - 0.5) * 0.4, y - 0.02, z + (rnd() - 0.5) * 0.4, 0.84 + rnd() * 0.48, 0.80 + rnd() * 0.52, rnd() * 6.28, fc[0], fc[1], fc[2]);
          }
        }
      }
    }
  }

  if (col) {
    for (const t of hiList) col.addCircle(t.x, t.z, 0.3 * t.s);
    for (const t of aspen) col.addCircle(t.x, t.z, 0.18 * t.s);
    for (const t of rocks) col.addCircle(t.x, t.z, 0.75 * t.s);
  }

  const foliageMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  foliageMat.onBeforeCompile = (sh) => {
    applyOcclusionFade(sh); // trees between the lens and the car dissolve (Cinematic V2 / Drive V2)
    sh.uniforms.uTime = timeU;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        float sway = max(transformed.y, 0.0) * 0.0085;
        transformed.x += sin(uTime * 1.15 + instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.13) * sway;
        transformed.z += cos(uTime * 0.93 + instanceMatrix[3].z * 0.17) * sway * 0.8;
        #endif`
      );
  };
  foliageMat.customProgramCacheKey = () => "world_foliage_base_v1";
  applyWatercolorTreeShader(foliageMat);

  const stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true });
  const bushMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  bushMat.onBeforeCompile = (sh) => applyOcclusionFade(sh);
  bushMat.customProgramCacheKey = () => "world_bush_occ_v1";
  applyWatercolorTreeShader(bushMat);

  const geoHi = pineGeometry(true, snow);
  const geoLo = pineGeometry(false, snow);
  // summer birch / golden aspen / winter: crowns white with hoarfrost
  const geoAspen = aspenGeometry(snow ? srgb(0.9, 0.93, 0.98) : forestStage ? srgb(0.52, 0.64, 0.15) : srgb(0.92, 0.68, 0.14));
  const geoRock = rockGeometry(snow);
  const geoBush = bushGeometry(snow);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  // Trees are drawn in chunks (instanced). Trees near the road exist three times over:
  //   far away        one big chunk (330 m) of simpler trees of the same size and colours
  //   closer          the big chunk is swapped for its small chunks (110 m), still simple
  //   around the car  small chunks in full detail, casting shadows
  // chosen every frame from how large a chunk is on screen (distance x lens). Draw calls stay low
  // far out, detail and shadows are spent only where they can be seen.
  const geoHiFar = pineGeometry(false, snow, true);
  const geoAspenFar = aspenGeometry(snow ? srgb(0.9, 0.93, 0.98) : forestStage ? srgb(0.52, 0.64, 0.15) : srgb(0.92, 0.68, 0.14), 1);
  interface Sub { c: THREE.Vector3; r: number; near: THREE.InstancedMesh; far: THREE.InstancedMesh; isNear: boolean }
  const lods: { c: THREE.Vector3; r: number; big: THREE.InstancedMesh; subs: Sub[]; at: number; isFar: boolean }[] = [];
  const cellsOf = (list: Inst[], size: number) => {
    const cells = new Map<string, Inst[]>();
    for (const it of list) {
      const key = `${Math.floor(it.x / size)}_${Math.floor(it.z / size)}`;
      let a = cells.get(key);
      if (!a) cells.set(key, (a = []));
      a.push(it);
    }
    return cells;
  };
  const chunk = (
    list: Inst[],
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    cast: boolean,
    tint: (i: Inst, c: THREE.Color) => void,
    opts: { yScale?: number; cell?: number; far?: THREE.BufferGeometry; farAt?: number } = {}
  ) => {
    const yScale = opts.yScale ?? 1;
    const build = (arr: Inst[], g: THREE.BufferGeometry, castShadow: boolean) => {
      const mesh = new THREE.InstancedMesh(g, mat, arr.length);
      arr.forEach((it, i) => {
        dummy.position.set(it.x, it.y - 0.15, it.z);
        dummy.rotation.set(0, it.r, 0);
        dummy.scale.set(it.s, it.s * yScale * (0.9 + it.c * 0.3), it.s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        tint(it, color);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      return mesh;
    };
    const farGeo = opts.far;
    if (!farGeo) {
      cellsOf(list, opts.cell ?? 380).forEach((arr) => build(arr, geo, cast));
      return;
    }
    cellsOf(list, 330).forEach((arr) => {
      const big = build(arr, farGeo, false);
      big.visible = false;
      const subs: Sub[] = [];
      cellsOf(arr, 110).forEach((sub) => {
        const near = build(sub, geo, cast);
        const far = build(sub, farGeo, false);
        far.visible = false;
        subs.push({ c: near.boundingSphere!.center.clone(), r: near.boundingSphere!.radius, near, far, isNear: true });
      });
      lods.push({ c: big.boundingSphere!.center.clone(), r: big.boundingSphere!.radius, big, subs, at: opts.farAt ?? 130, isFar: false });
    });
  };
  chunk(hiList, geoHi, foliageMat, true, (it, c) => c.setScalar(0.8 + it.c * 0.4), { far: geoHiFar, farAt: 130 });
  chunk(loList, geoLo, foliageMat, false, (it, c) => c.setScalar(0.75 + it.c * 0.35), { yScale: 1.15 });
  chunk(aspen, geoAspen, foliageMat, true, (it, c) => (snow ? c.setScalar(0.92 + it.c * 0.12) : c.setRGB(0.85 + it.c * 0.3, 0.8 + it.c * 0.3 * (it.c > 0.6 ? 0.7 : 1), 0.7 + it.c * 0.2)), { far: geoAspenFar, farAt: 110 });
  chunk(rocks, geoRock, stoneMat, true, (it, c) => c.setScalar(0.7 + it.c * 0.5));
  chunk(bushes, geoBush, bushMat, false, (it, c) => (snow ? c.setScalar(0.92 + it.c * 0.1) : c.setRGB(0.8 + it.c * 0.4, 0.9 + it.c * 0.3, 0.7 + it.c * 0.2)));

  // Active instanced grass & wildflower meshes streamed dynamically around camera (zero per-frame GC)
  let grassMesh: THREE.InstancedMesh | null = null;
  let flowerMesh: THREE.InstancedMesh | null = null;
  const grassKeys = Array.from(grassCells.keys());
  const flowerKeys = Array.from(flowerCells.keys());
  const lastGrassCam = new THREE.Vector3(1e9, 0, 0);

  if (!snow && grassKeys.length > 0) {
    const grassGeo = buildAorGrassTuftGeometry(17);
    const grassMat = createAorGrassMaterial(timeU, { isFlower: false, windAmp: 0.25 });
    const GRASS_CAP = 64000;
    grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, GRASS_CAP);
    grassMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(GRASS_CAP * 3).fill(1), 3);
    grassMesh.count = 0;
    grassMesh.frustumCulled = false;
    grassMesh.castShadow = false;
    grassMesh.receiveShadow = true;
    grassMesh.userData.dynamic = true;
    group.add(grassMesh);

    const flowerGeo = buildAorWildflowerGeometry(31);
    const flowerMat = createAorGrassMaterial(timeU, { isFlower: true, windAmp: 0.20 });
    const FLOWER_CAP = 9000;
    flowerMesh = new THREE.InstancedMesh(flowerGeo, flowerMat, FLOWER_CAP);
    flowerMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(FLOWER_CAP * 3).fill(1), 3);
    flowerMesh.count = 0;
    flowerMesh.frustumCulled = false;
    flowerMesh.castShadow = false;
    flowerMesh.receiveShadow = true;
    flowerMesh.userData.dynamic = true;
    group.add(flowerMesh);
  }

  const writeGrassCell = (mesh: THREE.InstancedMesh, idx0: number, arr: number[]): number => {
    const mArr = mesh.instanceMatrix.array as Float32Array;
    const cArr = mesh.instanceColor!.array as Float32Array;
    const cap = mesh.instanceMatrix.count;
    let c = idx0;
    for (let i = 0; i < arr.length; i += 9) {
      if (c >= cap) break;
      const sx = arr[i + 3];
      const sy = arr[i + 4];
      const rot = arr[i + 5];
      const cs = Math.cos(rot) * sx;
      const sn = Math.sin(rot) * sx;
      const o = c * 16;
      mArr[o] = cs;
      mArr[o + 1] = 0;
      mArr[o + 2] = -sn;
      mArr[o + 3] = 0;
      mArr[o + 4] = 0;
      mArr[o + 5] = sy;
      mArr[o + 6] = 0;
      mArr[o + 7] = 0;
      mArr[o + 8] = sn;
      mArr[o + 9] = 0;
      mArr[o + 10] = cs;
      mArr[o + 11] = 0;
      mArr[o + 12] = arr[i];
      mArr[o + 13] = arr[i + 1];
      mArr[o + 14] = arr[i + 2];
      mArr[o + 15] = 1;
      cArr[c * 3] = arr[i + 6];
      cArr[c * 3 + 1] = arr[i + 7];
      cArr[c * 3 + 2] = arr[i + 8];
      c++;
    }
    return c;
  };

  const lod = (cam: THREE.Vector3, fovK: number) => {
    for (const L of lods) {
      const far = Math.max(0, L.c.distanceTo(cam) - L.r) * fovK > (L.isFar ? L.at : L.at * 1.12);
      if (far !== L.isFar) {
        L.isFar = far;
        L.big.visible = far;
        for (const sb of L.subs) {
          sb.near.visible = !far && sb.isNear;
          sb.far.visible = !far && !sb.isNear;
        }
      }
      if (far) continue;
      for (const sb of L.subs) {
        const near = Math.max(0, sb.c.distanceTo(cam) - sb.r) * fovK < (sb.isNear ? L.at * 1.12 : L.at);
        if (near !== sb.isNear) {
          sb.isNear = near;
          sb.near.visible = near;
          sb.far.visible = !near;
        }
      }
    }

    if (grassMesh && cam.distanceToSquared(lastGrassCam) > 12 * 12) {
      lastGrassCam.copy(cam);
      const r2 = (135 * clamp(1 / Math.max(fovK, 0.55), 0.85, 1.25)) ** 2;
      let gc = 0;
      for (const key of grassKeys) {
        const gcx = ((Math.floor(key / 4096) - 512) + 0.5) * GRASS_CELL;
        const gcz = (((key % 4096) - 512) + 0.5) * GRASS_CELL;
        const dx = gcx - cam.x;
        const dz = gcz - cam.z;
        if (dx * dx + dz * dz > r2) continue;
        gc = writeGrassCell(grassMesh, gc, grassCells.get(key)!);
      }
      grassMesh.count = gc;
      grassMesh.instanceMatrix.needsUpdate = true;
      grassMesh.instanceColor!.needsUpdate = true;

      if (flowerMesh) {
        let fc = 0;
        const fr2 = 115 * 115;
        for (const key of flowerKeys) {
          const fcx = ((Math.floor(key / 4096) - 512) + 0.5) * GRASS_CELL;
          const fcz = (((key % 4096) - 512) + 0.5) * GRASS_CELL;
          const dx = fcx - cam.x;
          const dz = fcz - cam.z;
          if (dx * dx + dz * dz > fr2) continue;
          fc = writeGrassCell(flowerMesh, fc, flowerCells.get(key)!);
        }
        flowerMesh.count = fc;
        flowerMesh.instanceMatrix.needsUpdate = true;
        flowerMesh.instanceColor!.needsUpdate = true;
      }
    }
  };
  return { group, lod, stats: { hi: hiList.length, lo: loList.length, aspen: aspen.length } };
}

function buildRidges(noise: ValueNoise, low = false, snow = false, k = 1) {
  const group = new THREE.Group();
  const rings: [number, number, number][] = [
    [5200, 560, 0.50],
    [5900, 480, 0.34],
    [6700, 400, 0.20],
  ];
  const mountain = snow ? new THREE.Color(0.52, 0.60, 0.78) : low ? new THREE.Color(0.24, 0.26, 0.38) : new THREE.Color(0.26, 0.25, 0.38);
  const sunH = Math.hypot(SUN_DIR.x, SUN_DIR.z) || 1;
  const sunX = SUN_DIR.x / sunH;
  const sunZ = SUN_DIR.z / sunH;
  const sunTop = new THREE.Color();
  const sunBot = new THREE.Color();
  for (let r = 0; r < rings.length; r++) {
    const [r0, height, blend] = rings[r];
    const radius = r0 * k;
    const S = 360;
    const pos = new Float32Array((S + 1) * 2 * 3);
    const col = new Float32Array((S + 1) * 2 * 3);
    const baseTop = new THREE.Color().copy(FOG_COLOR).lerp(mountain, blend);
    const baseBot = new THREE.Color().copy(FOG_COLOR);
    for (let i = 0; i <= S; i++) {
      const a = (i / S) * Math.PI * 2;
      const cxn = Math.cos(a);
      const szn = Math.sin(a);
      const sunW = Math.pow(Math.max(0, cxn * sunX + szn * sunZ), 2.4);
      sunTop.copy(baseTop).lerp(SUN_FOG_COLOR, sunW * (0.38 - r * 0.08));
      sunBot.copy(baseBot).lerp(SUN_FOG_COLOR, sunW * 0.35);
      const rn = noise.ridged(cxn * 2.2 + r * 5.1, szn * 2.2 - r * 3.7, 5);
      const h = (height * (0.25 + 0.95 * rn) + 40 * noise.n2(a * 9 + r, r)) * (low ? 0.2 : 1);
      pos.set([cxn * radius, h, szn * radius, cxn * radius, -300, szn * radius], i * 6);
      col.set([sunTop.r, sunTop.g, sunTop.b, lerp(sunTop.r, sunBot.r, 0.85), lerp(sunTop.g, sunBot.g, 0.85), lerp(sunTop.b, sunBot.b, 0.85)], i * 6);
    }
    const idx: number[] = [];
    for (let i = 0; i < S; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
    m.frustumCulled = false;
    m.renderOrder = -50 + r;
    group.add(m);
  }
  return group;
}

/**
 * Lake level: the lowest tenth of the land around the stage is flooded — but never higher than
 * well below the lowest point of the road. Wherever the terrain dips under it there is water, so
 * the shoreline is simply the terrain's own contour.
 */
function lakeLevel(field: TerrainField, track: Track) {
  const hs: number[] = [];
  for (let z = -660; z <= 660; z += 30) for (let x = -660; x <= 660; x += 30) if (x * x + z * z < 660 * 660) hs.push(field.heightAt(field.cx + x, field.cz + z));
  hs.sort((a, b) => a - b);
  let roadMin = Infinity;
  for (let i = 0; i < track.n; i++) roadMin = Math.min(roadMin, track.y[i]);
  return Math.min(hs[Math.floor(hs.length * 0.1)], roadMin - 1.8);
}

export function buildWorld(field: TerrainField, track: Track, aniso: number, theme?: StageTheme): World {
  const group = new THREE.Group();
  const timeUniform = { value: 0 };
  const noise = new ValueNoise(909);
  const gravel = theme?.surface === "gravel";
  const snow = !!theme?.snow;
  const k = field.scale;
  const col = new ColliderWorld();
  // v2 maps carve their lakes into the land; the classic stages flood their lowest ground
  const water = field.lakes ? field.waterLevel : lakeLevel(field, track);
  // Ouninpohja is in the Finnish lake district; the asphalt stage is an Alpine pass
  const plan = planStage(track, field, { region: gravel ? "finland" : "alps", snow, water });
  const grass = makeDetailTexture("grass", aniso);
  const snowTex = snow ? makeDetailTexture("snow", aniso) : null;
  group.add(buildTerrain(field, track, snowTex ?? grass, noise, plan, snow, gravel, water, k));
  group.add(buildRoad(field, track, aniso, noise, plan, water, gravel, grass, snowTex).group);
  if (!gravel) {
    group.add(buildRails(track, col));
    group.add(buildWalls(track, field, aniso, col));
  }
  const veg = buildVegetation(field, track, timeUniform, noise, plan, snow, gravel, water, k, col, !!theme?.dryDirt);
  group.add(veg.group);
  group.add(buildRidges(noise, gravel, snow, k));

  // the lake: open water with wind ripples mirroring the sky in summer, snow-dusted ice in winter
  const lakeMat = snow
    ? new THREE.MeshStandardMaterial({ color: srgb(0.84, 0.9, 0.97), roughness: 0.32, metalness: 0.05, envMapIntensity: 1.0 })
    : new THREE.MeshStandardMaterial({ color: srgb(0.07, 0.15, 0.19), roughness: 0.07, metalness: 0.0, envMapIntensity: 1.3 });
  if (!snow) {
    lakeMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = timeUniform;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nuniform float uTime;")
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          {
            vec2 p = vWPos.xz;
            float t = uTime;
            vec2 g = vec2(sin(p.x * 0.11 + t * 0.9) + sin(p.y * 0.07 - t * 0.6) * 0.6, cos(p.y * 0.13 + t * 0.8) + cos(p.x * 0.05 + t * 0.4) * 0.6);
            g += vec2(sin(p.x * 0.53 + p.y * 0.21 + t * 2.1), cos(p.y * 0.47 - p.x * 0.17 + t * 1.8)) * 0.35;
            vec3 nW = normalize(vec3(g.x * 0.03, 1.0, g.y * 0.03));
            normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
          }`
        );
    };
  }
  const lakeGeo = new THREE.CircleGeometry(field.lakes ? 5200 * k : 1000, 96);
  lakeGeo.rotateX(-Math.PI / 2);
  const lake = new THREE.Mesh(lakeGeo, lakeMat);
  lake.position.set(field.cx, water, field.cz);
  lake.receiveShadow = true;
  group.add(lake);

  const props = buildFinland(field, track, timeUniform, plan, snow, col);
  col.build();
  // nothing in the world moves except what is marked dynamic (the helicopter): static objects keep
  // their matrices instead of having them recomposed every frame
  const freeze = (o: THREE.Object3D) => {
    if (o.userData.dynamic) return;
    o.updateMatrix();
    o.matrixAutoUpdate = false;
    for (const ch of o.children) freeze(ch);
  };
  group.updateMatrixWorld(true);
  for (const ch of group.children) freeze(ch);
  group.add(props.group);
  return {
    group,
    timeUniform,
    update: props.update,
    critters: plan.wildlife.critters,
    water,
    lod: veg.lod,
    colliders: col,
    zones: plan.zones,
    dispose() {
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      const texs = new Set<THREE.Texture>();
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) geos.add(m.geometry);
        if (m.material) {
          if (Array.isArray(m.material)) {
            for (const mt of m.material) if (mt) mats.add(mt);
          } else {
            mats.add(m.material);
          }
        }
      });
      for (const mt of mats) {
        const std = mt as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
        if (std.map) texs.add(std.map);
        if (std.bumpMap) texs.add(std.bumpMap);
        if (std.normalMap) texs.add(std.normalMap);
        if (std.roughnessMap) texs.add(std.roughnessMap);
        if (std.metalnessMap) texs.add(std.metalnessMap);
        if (std.aoMap) texs.add(std.aoMap);
        if (std.emissiveMap) texs.add(std.emissiveMap);
        if (std.alphaMap) texs.add(std.alphaMap);
        mt.dispose();
      }
      for (const tx of texs) if (!tx.userData?.sharedCached) tx.dispose();
      for (const g of geos) if (!g.userData?.sharedCached) g.dispose();
    },
  };
}
