import * as THREE from 'three';

const cv = (w: number, h: number): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeGrid(n: number, seed: number): Float32Array {
  const r = rng(seed);
  const g = new Float32Array(n * n);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return g;
}

function sampleGrid(g: Float32Array, n: number, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const q = (a: number, b: number) => g[(((b % n) + n) % n) * n + (((a % n) + n) % n)];
  const u = q(xi, yi) + (q(xi + 1, yi) - q(xi, yi)) * sx;
  const v = q(xi, yi + 1) + (q(xi + 1, yi + 1) - q(xi, yi + 1)) * sx;
  return u + (v - u) * sy;
}

/** Wind-packed snow field: soft drifts, blue hollows, sparse sparkle (zip winter.ts). */
export function makeSnowCanvas(size = 512): HTMLCanvasElement {
  const c = cv(size, size);
  const ctx = c.getContext('2d')!;
  const im = ctx.createImageData(size, size);
  const d = im.data;
  const g1 = makeGrid(16, 9137);
  const g2 = makeGrid(48, 2281);
  const g3 = makeGrid(128, 7717);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 16;
      const v = (y / size) * 16;
      const n =
        sampleGrid(g1, 16, u, v) * 0.6 +
        sampleGrid(g2, 48, u * 3, v * 3) * 0.28 +
        sampleGrid(g3, 128, u * 8, v * 8) * 0.12;
      const drift = Math.pow(n, 1.4);
      const base = 176 + drift * 62;
      const i = (y * size + x) * 4;
      d[i] = Math.min(255, base * 0.955);
      d[i + 1] = Math.min(255, base * 0.985);
      d[i + 2] = Math.min(255, base + 16);
      d[i + 3] = 255;
    }
  }
  const rand = rng(4242);
  for (let k = 0; k < size * 2.2; k++) {
    const x = (rand() * size) | 0;
    const y = (rand() * size) | 0;
    const i = (y * size + x) * 4;
    const b = 235 + rand() * 20;
    d[i] = d[i + 1] = d[i + 2] = b;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

/** Re-mill the gravel photo into dark, wet, salted asphalt (zip winter.ts). */
export function makeAsphaltCanvas(src: HTMLImageElement, size = 512): HTMLCanvasElement {
  const c = cv(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, size, size);
  const im = ctx.getImageData(0, 0, size, size);
  const d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 0.3 + d[i + 1] * 0.55 + d[i + 2] * 0.15) / 255;
    let v = Math.pow(l, 1.75) * 124 + 22;
    if (l > 0.72) v += (l - 0.72) * 165;
    d[i] = Math.min(255, v * 0.96);
    d[i + 1] = Math.min(255, v * 0.98);
    d[i + 2] = Math.min(255, v * 1.04);
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

/** Wet alpine rock: strata, fracture planes, meltwater streaks, snow ledges (zip props.ts). */
export function makeRockCanvas(size = 512): HTMLCanvasElement {
  const c = cv(size, size);
  const ctx = c.getContext('2d')!;
  const im = ctx.createImageData(size, size);
  const d = im.data;
  const g1 = makeGrid(8, 5511);
  const g2 = makeGrid(24, 9137);
  const g3 = makeGrid(64, 3301);
  const g4 = makeGrid(128, 7717);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 8;
      const v = (y / size) * 8;
      const strata = Math.sin(v * 3.1 + sampleGrid(g1, 8, u * 0.6, v * 0.6) * 4.2) * 0.5 + 0.5;
      const n =
        sampleGrid(g1, 8, u, v) * 0.44 +
        sampleGrid(g2, 24, u * 3, v * 3) * 0.3 +
        sampleGrid(g3, 64, u * 8, v * 8) * 0.18 +
        sampleGrid(g4, 128, u * 16, v * 16) * 0.08;
      let l = 0.15 + n * 0.44 + strata * 0.13;
      const frac = Math.abs(Math.sin(u * 2.3 + v * 1.1 + sampleGrid(g2, 24, u, v) * 3));
      if (frac < 0.085) l *= 0.52;
      const wet = Math.max(0, sampleGrid(g3, 64, u * 5, v * 0.35) - 0.55) * 1.5;
      l *= 1 - wet * 0.42;
      const warm = 0.5 + strata * 0.5;
      let r = l * 255 * (0.92 + warm * 0.2);
      let g = l * 255 * (0.88 + warm * 0.13);
      let b = l * 255 * (0.82 + warm * 0.05);
      const shelf = Math.max(0, Math.sin(v * 3.1 + sampleGrid(g1, 8, u * 0.6, v * 0.6) * 4.2));
      const patch = sampleGrid(g2, 24, u * 2.2, v * 2.2);
      const snow = Math.max(0, shelf * 0.82 + patch * 0.5 - 0.88) * 3.1;
      if (snow > 0) {
        const k = Math.min(0.92, snow);
        r += (244 - r) * k;
        g += (248 - g) * k;
        b += (255 - b) * k;
      }
      const i = (y * size + x) * 4;
      d[i] = Math.min(255, r);
      d[i + 1] = Math.min(255, g);
      d[i + 2] = Math.min(255, b);
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

/** Ashlar cut-stone masonry wall texture with clean rectangular blocks and mortar joints (Panel 4 reference). */
export function makeStoneWallCanvas(size = 512): HTMLCanvasElement {
  const c = cv(size, size);
  const ctx = c.getContext('2d')!;
  const im = ctx.createImageData(size, size);
  const d = im.data;
  const rand = rng(3133);
  const rows = 12;
  const rh = size / rows;

  for (let y = 0; y < size; y++) {
    const rowIdx = Math.floor(y / rh);
    const rowOffset = (rowIdx % 2 === 0 ? 0 : 0.5) * (size / 4);
    for (let x = 0; x < size; x++) {
      const colX = x + rowOffset;
      const cols = 4;
      const cw = size / cols;
      const colIdx = Math.floor(colX / cw);
      const localX = colX - colIdx * cw;
      const localY = y - rowIdx * rh;

      const mortarX = localX < 6 || localX > cw - 6;
      const mortarY = localY < 6 || localY > rh - 6;

      const i = (y * size + x) * 4;
      if (mortarX || mortarY) {
        d[i] = 78;
        d[i + 1] = 82;
        d[i + 2] = 88;
      } else {
        const blockSeed = Math.sin(rowIdx * 37.1 + colIdx * 123.4) * 43758.5453;
        const tone = 155 + (blockSeed - Math.floor(blockSeed)) * 52;
        const grain = (rand() - 0.5) * 18;
        const v = Math.min(255, Math.max(40, tone + grain));
        d[i] = v * 1.04;
        d[i + 1] = v * 0.98;
        d[i + 2] = v * 0.92;
      }
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

/** Grows a snow load onto sky-exposed silhouettes of plant cut-outs (zip winter.ts). */
export function snowifyCanvas(src: HTMLCanvasElement, load = 1): HTMLCanvasElement {
  const w = src.width;
  const h = src.height;
  const c = cv(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const im = ctx.getImageData(0, 0, w, h);
  const d = im.data;
  const alpha = new Uint8Array(w * h);
  for (let i = 0, p = 3; i < alpha.length; i++, p += 4) alpha[i] = d[p];
  const cover = new Float32Array(w * h);
  const depth = Math.max(2, Math.round(h * 0.02 * load));
  const skyGap = depth * 1.6;
  for (let x = 0; x < w; x++) {
    let run = 0;
    let gap = skyGap;
    for (let y = 0; y < h; y++) {
      const i = y * w + x;
      const a = alpha[i];
      if (a < 40) {
        gap++;
        if (gap >= skyGap) run = 0;
        continue;
      }
      if (gap >= skyGap) run = 1;
      else if (run > 0) run++;
      gap = 0;
      if (run > 0) {
        const l = x > 0 ? alpha[i - 1] : a;
        const r = x < w - 1 ? alpha[i + 1] : a;
        const shelf = (l > 40 ? 1 : 0) + (r > 40 ? 1 : 0);
        const thick = depth * (0.5 + shelf * 0.4);
        if (run <= thick) {
          const t = 1 - (run - 1) / thick;
          cover[i] = Math.min(1, Math.pow(t, 0.6) * (0.7 + shelf * 0.2));
        }
      }
    }
  }
  for (let i = 0, p = 0; i < cover.length; i++, p += 4) {
    const a = alpha[i];
    if (a < 8) continue;
    const lum = (d[p] * 0.3 + d[p + 1] * 0.55 + d[p + 2] * 0.15) / 255;
    let r = d[p] * 0.62 + lum * 46;
    let g = d[p + 1] * 0.68 + lum * 52;
    let b = d[p + 2] * 0.74 + lum * 74;
    const k = cover[i] * load;
    if (k > 0.01) {
      const shade = 0.86 + 0.14 * (1 - Math.min(1, k));
      r += (246 * shade - r) * Math.min(1, k);
      g += (250 * shade - g) * Math.min(1, k);
      b += (255 * shade - b) * Math.min(1, k);
    }
    d[p] = Math.min(255, r);
    d[p + 1] = Math.min(255, g);
    d[p + 2] = Math.min(255, b);
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

const PARKAS: [string, string][] = [
  ['#c8342a', '#2b2f3a'],
  ['#1f4f9c', '#d8d3c6'],
  ['#e0a52a', '#2a2622'],
  ['#1f7a52', '#33383f'],
  ['#8e2f6d', '#d6cdc0'],
  ['#2b2f38', '#c9552e'],
];

export function makeSpectatorCanvas(variant: number): HTMLCanvasElement {
  const W = 64;
  const H = 168;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  const [coat, trousers] = PARKAS[variant % PARKAS.length];
  const cx = W / 2;
  ctx.fillStyle = trousers;
  ctx.fillRect(cx - 13, 104, 11, 58);
  ctx.fillRect(cx + 2, 104, 11, 58);
  ctx.fillStyle = '#1a1a1e';
  ctx.fillRect(cx - 15, 158, 14, 9);
  ctx.fillRect(cx + 1, 158, 14, 9);

  const g = ctx.createLinearGradient(cx - 22, 0, cx + 22, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.35)');
  g.addColorStop(0.4, coat);
  g.addColorStop(1, 'rgba(255,255,255,0.18)');
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.moveTo(cx - 21, 60);
  ctx.quadraticCurveTo(cx - 26, 92, cx - 20, 112);
  ctx.lineTo(cx + 20, 112);
  ctx.quadraticCurveTo(cx + 26, 92, cx + 21, 60);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = g;
  ctx.fill();

  ctx.strokeStyle = coat;
  ctx.lineWidth = 11;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 19, 66);
  ctx.lineTo(cx - 25, variant % 2 ? 40 : 96);
  ctx.moveTo(cx + 19, 66);
  ctx.lineTo(cx + 25, variant % 3 ? 96 : 38);
  ctx.stroke();

  ctx.fillStyle = '#e8c39a';
  ctx.beginPath();
  ctx.arc(cx, 42, 13, 0, 6.2832);
  ctx.fill();
  ctx.fillStyle = coat;
  ctx.beginPath();
  ctx.arc(cx, 38, 16, Math.PI * 0.98, Math.PI * 2.02);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, 38, 16.5, Math.PI * 1.06, Math.PI * 1.94);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#efe9df';
  ctx.stroke();

  ctx.fillStyle = 'rgba(248,251,255,0.88)';
  ctx.beginPath();
  ctx.ellipse(cx - 15, 60, 9, 3.4, -0.2, 0, 6.2832);
  ctx.ellipse(cx + 15, 60, 9, 3.4, 0.2, 0, 6.2832);
  ctx.fill();
  return c;
}

export function makeMarkerPoleCanvas(): HTMLCanvasElement {
  const W = 26;
  const H = 220;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(6, 0, 20, 0);
  g.addColorStop(0, '#8d1f16');
  g.addColorStop(0.45, '#e2452f');
  g.addColorStop(1, '#7a1a12');
  ctx.fillStyle = g;
  ctx.fillRect(7, 4, 12, H - 4);
  ctx.fillStyle = 'rgba(250,250,255,0.94)';
  for (let i = 0; i < 3; i++) ctx.fillRect(7, 26 + i * 62, 12, 22);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(9, 4, 3, H - 4);
  ctx.fillStyle = '#f4f8ff';
  ctx.beginPath();
  ctx.ellipse(13, 5, 7, 4, 0, 0, 6.2832);
  ctx.fill();
  return c;
}

const DISPLAY_FONT = '700 74px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';

function boardBase(ctx: CanvasRenderingContext2D, w: number, h: number, top: string, bottom: string) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(30,34,40,0.55)';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, w - 6, h - 6);
}

function snowLip(ctx: CanvasRenderingContext2D, w: number) {
  ctx.fillStyle = 'rgba(248,251,255,0.95)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let x = 0; x <= w; x += 24) ctx.lineTo(x, 7 + Math.sin(x * 0.06) * 4);
  ctx.lineTo(w, 0);
  ctx.closePath();
  ctx.fill();
}

export function makeSponsorBoardCanvas(variant: number): HTMLCanvasElement {
  const W = 512;
  const H = 168;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  boardBase(ctx, W, H, '#ffffff', '#dfe4ea');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (variant % 3 === 0) {
    ctx.fillStyle = '#d8232a';
    ctx.beginPath();
    ctx.arc(108, H / 2, 42, 0, 6.2832);
    ctx.fill();
    ctx.fillStyle = '#1f5fbf';
    ctx.beginPath();
    ctx.arc(108, H / 2, 27, 0.5, 4.3);
    ctx.fill();
    ctx.fillStyle = '#f2c230';
    ctx.beginPath();
    ctx.arc(108, H / 2, 13, 0, 6.2832);
    ctx.fill();
    ctx.font = '700 84px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
    ctx.fillStyle = '#d8232a';
    ctx.fillText('TOTAL', 318, H / 2 + 5);
  } else if (variant % 3 === 1) {
    ctx.fillStyle = '#12379e';
    ctx.fillRect(24, 34, W - 48, H - 68);
    ctx.font = DISPLAY_FONT;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('ANTELUC', W / 2, H / 2 - 6);
    ctx.font = '600 20px "Barlow", "Arial", sans-serif';
    ctx.fillStyle = '#9fc0ff';
    ctx.fillText('OILS & LUBRIFIANTS', W / 2, H / 2 + 34);
  } else {
    ctx.font = DISPLAY_FONT;
    ctx.fillStyle = '#16324f';
    ctx.fillText('COL RALLY', W / 2, H / 2 - 8);
    ctx.font = '600 22px "Barlow", "Arial", sans-serif';
    ctx.fillStyle = '#d8232a';
    ctx.fillText('ÉPREUVE SPÉCIALE 07', W / 2, H / 2 + 34);
  }
  snowLip(ctx, W);
  return c;
}

export function makePowerBoardCanvas(): HTMLCanvasElement {
  const W = 512;
  const H = 168;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  boardBase(ctx, W, H, '#15161a', '#08090b');
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 62, H);
  ctx.clip();
  ctx.fillStyle = '#f2c230';
  for (let i = -3; i < 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 26, H);
    ctx.lineTo(i * 26 + 20, H);
    ctx.lineTo(i * 26 + 52, 0);
    ctx.lineTo(i * 26 + 32, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 78px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
  ctx.fillStyle = '#f2c230';
  ctx.fillText('POWER', 300, 58);
  ctx.fillStyle = '#f4f6f8';
  ctx.fillText('MAXED', 300, 122);
  snowLip(ctx, W);
  return c;
}

const CAR_PAINT = ['#d9dee4', '#b8352c', '#2f5f9e', '#3d4a3a', '#8d9099', '#c9a227'];

export function makeCarSideCanvas(variant: number): HTMLCanvasElement {
  const W = 380;
  const H = 180;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  const paint = CAR_PAINT[variant % CAR_PAINT.length];
  const tall = variant % 3 === 1;
  const roof = tall ? 34 : 52;
  const g = ctx.createLinearGradient(0, roof, 0, 150);
  g.addColorStop(0, paint);
  g.addColorStop(0.6, paint);
  g.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(18, 148);
  ctx.lineTo(18, 104);
  ctx.quadraticCurveTo(24, 92, 62, 88);
  ctx.lineTo(104, roof + 8);
  ctx.quadraticCurveTo(112, roof, 140, roof);
  ctx.lineTo(268, roof);
  ctx.quadraticCurveTo(300, roof + 4, 318, 90);
  ctx.lineTo(356, 100);
  ctx.quadraticCurveTo(366, 106, 366, 122);
  ctx.lineTo(366, 148);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(28,36,46,0.88)';
  ctx.beginPath();
  ctx.moveTo(112, roof + 12);
  ctx.lineTo(190, roof + 12);
  ctx.lineTo(190, 86);
  ctx.lineTo(78, 86);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(202, roof + 12);
  ctx.lineTo(300, roof + 12);
  ctx.lineTo(292, 86);
  ctx.lineTo(202, 86);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(20, 116, 344, 4);
  ctx.fillStyle = '#15171b';
  for (const x of [92, 292]) {
    ctx.beginPath();
    ctx.arc(x, 150, 27, 0, 6.2832);
    ctx.fill();
    ctx.fillStyle = '#9aa1a9';
    ctx.beginPath();
    ctx.arc(x, 150, 11, 0, 6.2832);
    ctx.fill();
    ctx.fillStyle = '#15171b';
  }
  ctx.fillStyle = '#ffe9a8';
  ctx.fillRect(352, 108, 14, 12);
  ctx.fillStyle = '#d8232a';
  ctx.fillRect(18, 108, 12, 12);
  ctx.fillStyle = 'rgba(247,251,255,0.96)';
  ctx.beginPath();
  ctx.moveTo(100, roof + 4);
  ctx.quadraticCurveTo(200, roof - 16, 316, roof + 6);
  ctx.lineTo(316, roof + 12);
  ctx.quadraticCurveTo(200, roof - 4, 100, roof + 12);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(20, 96, 74, 8);
  ctx.fillRect(320, 96, 46, 8);
  return c;
}

export function makeSignCanvas(): HTMLCanvasElement {
  const W = 150;
  const H = 260;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#7d848c';
  ctx.fillRect(68, 96, 12, 164);
  ctx.fillStyle = '#d8232a';
  ctx.beginPath();
  ctx.moveTo(75, 8);
  ctx.lineTo(142, 116);
  ctx.lineTo(8, 116);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f6f8fa';
  ctx.beginPath();
  ctx.moveTo(75, 30);
  ctx.lineTo(126, 108);
  ctx.lineTo(24, 108);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#1b1e22';
  ctx.fillRect(70, 52, 10, 32);
  ctx.beginPath();
  ctx.arc(75, 96, 6, 0, 6.2832);
  ctx.fill();
  ctx.fillStyle = '#f6f8fa';
  ctx.fillRect(34, 122, 82, 26);
  ctx.strokeStyle = '#1b1e22';
  ctx.lineWidth = 3;
  ctx.strokeRect(34, 122, 82, 26);
  ctx.fillStyle = '#1b1e22';
  ctx.font = '700 19px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VIRAGE', 75, 142);
  ctx.fillStyle = 'rgba(247,251,255,0.95)';
  ctx.beginPath();
  ctx.moveTo(60, 26);
  ctx.lineTo(75, 6);
  ctx.lineTo(90, 26);
  ctx.closePath();
  ctx.fill();
  return c;
}

export function makeBareTreeCanvas(variant: number): HTMLCanvasElement {
  const W = 460;
  const H = 620;
  const c = cv(W, H);
  const ctx = c.getContext('2d')!;
  const r = rng(1201 + variant * 7717);
  ctx.lineCap = 'round';
  const snowStrokes: Array<[number, number, number, number, number]> = [];
  const branch = (x: number, y: number, ang: number, len: number, w: number, depth: number) => {
    const x2 = x + Math.cos(ang) * len;
    const y2 = y + Math.sin(ang) * len;
    const shade = 44 + depth * 9;
    ctx.strokeStyle = `rgb(${shade + 18},${shade + 12},${shade + 6})`;
    ctx.lineWidth = Math.max(0.7, w);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const mx = (x + x2) / 2 + (r() - 0.5) * len * 0.22;
    const my = (y + y2) / 2 + (r() - 0.5) * len * 0.12;
    ctx.quadraticCurveTo(mx, my, x2, y2);
    ctx.stroke();
    if (w > 2.6 && Math.sin(ang) > -0.42 && Math.sin(ang) < 0.5) snowStrokes.push([x, y, x2, y2, w]);
    if (depth > 7 || len < 7) return;
    const n = depth < 2 ? 2 : r() < 0.32 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const spread = 0.42 + r() * 0.55;
      const a = ang + (i - (n - 1) / 2) * spread + (r() - 0.5) * 0.24;
      branch(x2, y2, a, len * (0.66 + r() * 0.16), w * 0.66, depth + 1);
    }
  };
  branch(W / 2, H - 6, -Math.PI / 2 + (r() - 0.5) * 0.14, 128, 22, 0);
  ctx.globalAlpha = 0.9;
  for (const [x, y, x2, y2, w] of snowStrokes) {
    ctx.strokeStyle = 'rgba(240,247,255,0.72)';
    ctx.lineWidth = Math.max(0.6, Math.min(3.2, w * 0.3));
    ctx.beginPath();
    ctx.moveTo(x, y - w * 0.42);
    ctx.lineTo(x2, y2 - w * 0.42);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return c;
}

export function canvasToSpriteTex(
  c: HTMLCanvasElement,
  aniso: number,
  wrapS = false,
): { tex: THREE.CanvasTexture; aspect: number } {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = wrapS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = Math.max(4, Math.min(16, aniso));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return { tex, aspect: c.width / Math.max(1, c.height) };
}

export function canvasToRepeatTex(c: HTMLCanvasElement, aniso: number): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(8, Math.min(16, aniso));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}
