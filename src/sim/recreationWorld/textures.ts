import * as THREE from 'three';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function hash2(x: number, y: number, s: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x: number, y: number, octaves: number, period: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(x * f, y * f, period * f, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const contrast = (v: number, k = 1.6) => clamp((v - 0.5) * k + 0.5, 0, 1);

export function makeNoiseTexture(): THREE.DataTexture {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const i = (y * S + x) * 4;
      data[i] = contrast(fbm(u * 8, v * 8, 5, 8, 11)) * 255;
      data[i + 1] = contrast(fbm(u * 16, v * 16, 4, 16, 37)) * 255;
      data[i + 2] = contrast(fbm(u * 32, v * 32, 3, 32, 71)) * 255;
      data[i + 3] = contrast(fbm(u * 64, v * 64, 2, 64, 97)) * 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

function strokeWrapped(
  ctx: CanvasRenderingContext2D,
  S: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
) {
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const x0 = x + ox * S;
      const y0 = y + oy * S;
      if (Math.max(x0, x0 + dx) < 0 || Math.min(x0, x0 + dx) > S) continue;
      if (Math.max(y0, y0 + dy) < 0 || Math.min(y0, y0 + dy) > S) continue;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + dx, y0 + dy);
      ctx.stroke();
    }
  }
}

function canvasTexture(canvas: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(4, Math.min(16, anisotropy));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

export function makeGrassTexture(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = fbm((x / S) * 6, (y / S) * 6, 4, 6, 11);
      const n2 = fbm((x / S) * 24, (y / S) * 24, 3, 24, 29);
      const t = clamp((n - 0.32) / 0.36, 0, 1);
      const u = clamp((n2 - 0.35) / 0.3, 0, 1);
      let r = lerp(48, 106, t);
      let g = lerp(62, 120, t);
      let b = lerp(24, 46, t);
      r = lerp(r, 150, u * 0.35);
      g = lerp(g, 142, u * 0.35);
      b = lerp(b, 78, u * 0.35);
      const grain = (hash2(x, y, 5) - 0.5) * 22;
      const i = (y * S + x) * 4;
      d[i] = clamp(r + grain, 0, 255);
      d[i + 1] = clamp(g + grain, 0, 255);
      d[i + 2] = clamp(b + grain * 0.6, 0, 255);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const rng = mulberry32(9001);
  const palette = ['#2c3a15', '#3c4d1e', '#4f6427', '#627a30', '#7b8c3c', '#93964a', '#a59c58', '#b9b068', '#c4b872'];
  ctx.lineCap = 'round';
  for (let k = 0; k < 110000; k++) {
    const x = rng() * S;
    const y = rng() * S;
    const len = 4 + rng() * 10;
    const ang = -Math.PI / 2 + (rng() - 0.5) * 1.3;
    ctx.strokeStyle = palette[(rng() * palette.length) | 0];
    ctx.globalAlpha = 0.3 + rng() * 0.45;
    ctx.lineWidth = 0.6 + rng() * 0.7;
    strokeWrapped(ctx, S, x, y, Math.cos(ang) * len, Math.sin(ang) * len);
  }
  ctx.globalAlpha = 1;
  return canvasTexture(canvas, anisotropy);
}

export function makeDirtTexture(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = fbm((x / S) * 5, (y / S) * 5, 5, 5, 41);
      const t = clamp((n - 0.3) / 0.4, 0, 1);
      const grain = (hash2(x, y, 9) - 0.5) * 30;
      const i = (y * S + x) * 4;
      d[i] = clamp(lerp(118, 198, t) + grain, 0, 255);
      d[i + 1] = clamp(lerp(88, 158, t) + grain, 0, 255);
      d[i + 2] = clamp(lerp(56, 110, t) + grain * 0.7, 0, 255);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const rng = mulberry32(4242);
  for (let k = 0; k < 5200; k++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 0.6 + rng() * 1.8;
    ctx.fillStyle = rng() > 0.45 ? 'rgba(222,198,160,0.55)' : 'rgba(78,58,38,0.5)';
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const x0 = x + ox * S;
        const y0 = y + oy * S;
        if (x0 < -3 || x0 > S + 3 || y0 < -3 || y0 > S + 3) continue;
        ctx.beginPath();
        ctx.arc(x0, y0, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return canvasTexture(canvas, anisotropy);
}

interface MipLevel {
  data: Uint8Array;
  width: number;
  height: number;
}

/**
 * Exact coverage-preserving premultiplied alpha mipmap loader from realistic-plant-scene-recreation (1).zip.
 */
export async function loadCutout(url: string, aniso = 4): Promise<THREE.DataTexture> {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const src = ctx.getImageData(0, 0, w, h).data;
  const l0 = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h * 4; i += 4) {
    const a = src[i + 3];
    l0[i] = (src[i] * a) / 255;
    l0[i + 1] = (src[i + 1] * a) / 255;
    l0[i + 2] = (src[i + 2] * a) / 255;
    l0[i + 3] = a;
  }

  const levels: MipLevel[] = [{ data: l0, width: w, height: h }];
  let prev = levels[0];
  while (prev.width > 1 || prev.height > 1) {
    const pw = prev.width;
    const ph = prev.height;
    const nw = Math.max(1, pw >> 1);
    const nh = Math.max(1, ph >> 1);
    const p = prev.data;
    const d = new Uint8Array(nw * nh * 4);
    let covered = 0;
    for (let i = 3; i < p.length; i += 4) if (p[i] > 127) covered++;
    const target = covered / (pw * ph);

    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        let sa = 0;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let dy = 0; dy < 2; dy++) {
          const sy = Math.min(y * 2 + dy, ph - 1);
          for (let dx = 0; dx < 2; dx++) {
            const sx = Math.min(x * 2 + dx, pw - 1);
            const i = (sy * pw + sx) * 4;
            sa += p[i + 3];
            sr += p[i];
            sg += p[i + 1];
            sb += p[i + 2];
          }
        }
        const o = (y * nw + x) * 4;
        if (sa > 0) {
          d[o] = (sr * 255) / sa;
          d[o + 1] = (sg * 255) / sa;
          d[o + 2] = (sb * 255) / sa;
        }
        d[o + 3] = sa / 4;
      }
    }

    if (target > 0.02 && target < 0.98) {
      let lo = 0.25;
      let hi = 6;
      for (let it = 0; it < 12; it++) {
        const mid = (lo + hi) * 0.5;
        let c = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] * mid > 127) c++;
        if (c / (nw * nh) < target) lo = mid;
        else hi = mid;
      }
      const scale = (lo + hi) * 0.5;
      for (let i = 0; i < d.length; i += 4) d[i + 3] = Math.min(255, d[i + 3] * scale);
    }

    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      d[i] *= a;
      d[i + 1] *= a;
      d[i + 2] *= a;
    }
    prev = { data: d, width: nw, height: nh };
    levels.push(prev);
  }

  const tex = new THREE.DataTexture(l0, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mipmaps = levels as unknown as THREE.DataTexture['mipmaps'];
  tex.generateMipmaps = false;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.max(4, Math.min(16, aniso));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

export interface RecreationZipAssetPack {
  treeA: THREE.DataTexture;
  treeB: THREE.DataTexture;
  grass: THREE.CanvasTexture;
  dirt: THREE.CanvasTexture;
  noise: THREE.DataTexture;
}

let _cachedPromise: Promise<RecreationZipAssetPack> | null = null;
let _cachedPack: RecreationZipAssetPack | null = null;

export function preloadRecreationZipAssets(aniso = 8): Promise<RecreationZipAssetPack> {
  if (_cachedPack) return Promise.resolve(_cachedPack);
  if (_cachedPromise) return _cachedPromise;

  _cachedPromise = Promise.all([
    loadCutout('/assets/recreation/treeA.webp', aniso),
    loadCutout('/assets/recreation/treeB.webp', aniso),
  ]).then(([treeA, treeB]) => {
    _cachedPack = {
      treeA,
      treeB,
      grass: makeGrassTexture(aniso),
      dirt: makeDirtTexture(aniso),
      noise: makeNoiseTexture(),
    };
    return _cachedPack;
  });

  return _cachedPromise;
}

export function getRecreationZipAssets(): RecreationZipAssetPack {
  if (!_cachedPack) {
    throw new Error('Recreation Zip assets were not preloaded before building world.');
  }
  return _cachedPack;
}
