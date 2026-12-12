import * as THREE from 'three';
import { mulberry32, clamp } from '../ouninWorld/math';

export interface MeadowTextures {
  treeLeafMap: THREE.CanvasTexture;
  groundFloraMap: THREE.CanvasTexture;
  gravelMap: THREE.CanvasTexture;
  gravelBump: THREE.CanvasTexture;
  turfMap: THREE.CanvasTexture;
  turfBump: THREE.CanvasTexture;
  barkMap: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
}

let _cachedMeadowTex: MeadowTextures | null = null;

function makeCanvasTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  srgb: boolean,
  aniso: number,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = wrapS;
  t.wrapT = wrapT;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/**
 * Paint a soft, natural, lineless organic leaf (no hard cartoon border) with translucent backlit center.
 */
function paintOrganicLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ang: number,
  len: number,
  wid: number,
  cBase: string,
  cMid: string,
  cTip: string,
  alpha = 0.94,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.globalAlpha = alpha;

  const grad = ctx.createLinearGradient(0, -wid * 0.4, len, wid * 0.4);
  grad.addColorStop(0, cBase);
  grad.addColorStop(0.55, cMid);
  grad.addColorStop(1, cTip);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.22, -wid * 1.05, len * 0.68, -wid * 0.9, len, 0);
  ctx.bezierCurveTo(len * 0.68, wid * 0.9, len * 0.22, wid * 1.05, 0, 0);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Soft vein highlight without dark cartoon outline
  ctx.beginPath();
  ctx.moveTo(len * 0.12, 0);
  ctx.lineTo(len * 0.82, 0);
  ctx.strokeStyle = 'rgba(220, 240, 145, 0.24)';
  ctx.lineWidth = Math.max(0.8, len * 0.025);
  ctx.stroke();

  ctx.restore();
}

/**
 * Botanical Asset #1 (1024x1024 2x2 Quadrant Atlas):
 * 4 distinct realistic deciduous branch/foliage clusters inside a single image texture:
 * - TL (0,0): Dense olive-shadowed oak/alder interior bough
 * - TR (1,0): Bright sunlit chartreuse outer poplar spray
 * - BL (0,1): Airy asymmetric sweeping twig cluster with open sky gaps
 * - BR (1,1): Rich mid-green clustered broadleaf crown spray
 */
function buildTreeLeafAtlas(aniso: number): THREE.CanvasTexture {
  const rnd = mulberry32(4117);
  const t = makeCanvasTex(
    1024,
    1024,
    (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      const qW = W * 0.5;
      const qH = H * 0.5;

      const drawQuadrant = (
        qx: number,
        qy: number,
        variant: 'deep' | 'sunlit' | 'airy' | 'broad',
      ) => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(qx + 4, qy + 4, qW - 8, qH - 8);
        ctx.clip();

        const cx = qx + qW * (variant === 'airy' ? 0.45 : 0.5);
        const cy = qy + qH * (variant === 'airy' ? 0.52 : 0.5);

        // Delicate radiating woody twigs
        const twigs: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
        const addTwig = (x0: number, y0: number, ang: number, len: number, w: number, depth: number) => {
          const x1 = x0 + Math.cos(ang) * len;
          const y1 = y0 + Math.sin(ang) * len;
          twigs.push({ x0, y0, x1, y1 });
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.quadraticCurveTo(
            (x0 + x1) * 0.5 + (rnd() - 0.5) * 14,
            (y0 + y1) * 0.5 + (rnd() - 0.5) * 14,
            x1,
            y1,
          );
          ctx.strokeStyle = depth === 0 ? '#3a2f20' : '#4a3d28';
          ctx.lineWidth = w;
          ctx.lineCap = 'round';
          ctx.stroke();

          if (depth < 2) {
            const count = depth === 0 ? 4 : 2;
            for (let b = 0; b < count; b++) {
              const f = 0.3 + (b / Math.max(1, count - 1)) * 0.64;
              const bx = x0 + (x1 - x0) * f;
              const by = y0 + (y1 - y0) * f;
              const side = b % 2 === 0 ? 1 : -1;
              const bAng = ang + side * (0.45 + rnd() * 0.5) + (rnd() - 0.5) * 0.25;
              addTwig(bx, by, bAng, len * (0.52 + rnd() * 0.22), w * 0.55, depth + 1);
            }
          }
        };

        const rootX = qx + qW * (variant === 'airy' ? 0.35 : 0.5);
        const rootY = qy + qH * 0.91;
        addTwig(rootX, rootY, -Math.PI * 0.5 + (variant === 'airy' ? 0.25 : 0), qH * 0.42, 6.5, 0);
        addTwig(rootX - 18, rootY - 22, -Math.PI * 0.68, qH * 0.34, 4.5, 1);
        addTwig(rootX + 20, rootY - 22, -Math.PI * 0.30, qH * 0.34, 4.5, 1);

        const subClusterCenters: Array<[number, number, number]> = [];
        const clusters = variant === 'airy' ? 9 : 12;
        for (let k = 0; k < clusters; k++) {
          const tw = twigs[k % twigs.length];
          const f = 0.35 + rnd() * 0.65;
          subClusterCenters.push([
            tw.x0 + (tw.x1 - tw.x0) * f + (rnd() - 0.5) * 44,
            tw.y0 + (tw.y1 - tw.y0) * f + (rnd() - 0.5) * 44,
            42 + rnd() * 42,
          ]);
        }

        const palettes =
          variant === 'deep'
            ? [
                ['#1c320d', '#2b4a14', '#3d631d'],
                ['#233c11', '#355818', '#4c7622'],
                ['#2c4b15', '#426b1e', '#5d8c29'],
              ]
            : variant === 'sunlit'
              ? [
                  ['#3c6618', '#5c8e22', '#7cb32e'],
                  ['#4d7c1e', '#74a82a', '#96ca3c'],
                  ['#609124', '#89be34', '#aedb4c'],
                ]
              : variant === 'airy'
                ? [
                    ['#2a4a13', '#46701e', '#659628'],
                    ['#406b1a', '#689c27', '#8dc138'],
                    ['#568621', '#81b532', '#a5d446'],
                  ]
                : [
                    ['#243e11', '#395e19', '#537e23'],
                    ['#345716', '#528020', '#73a62c'],
                    ['#466f1c', '#699c28', '#8ec138'],
                  ];

        // Paint layered leaf clusters around twig hubs (natural depth & airy gaps)
        const totalLeaves = variant === 'airy' ? 280 : 380;
        for (let i = 0; i < totalLeaves; i++) {
          const hub = subClusterCenters[i % subClusterCenters.length];
          const r = Math.pow(rnd(), 0.72) * hub[2];
          const aPos = rnd() * Math.PI * 2;
          const lx = hub[0] + Math.cos(aPos) * r;
          const ly = hub[1] + Math.sin(aPos) * r;

          // Keep clean margin inside quadrant border so UV bleeding never happens
          const edgeDist = Math.min(lx - qx, qx + qW - lx, ly - qy, qy + qH - ly);
          if (edgeDist < 22) continue;

          // Depth layer: earlier leaves are shadowed interior, later leaves are sunlit tips
          const layer = i / totalLeaves;
          const pal =
            layer < 0.38
              ? palettes[0]
              : layer < 0.76
                ? palettes[1]
                : palettes[2];

          const len = (variant === 'broad' ? 18 : 15) + rnd() * (variant === 'airy' ? 14 : 18);
          const wid = len * (0.30 + rnd() * 0.16);
          const leafAng = Math.atan2(ly - cy * 1.04, lx - cx) + (rnd() - 0.5) * 1.5;
          paintOrganicLeaf(ctx, lx, ly, leafAng, len, wid, pal[0], pal[1], pal[2], 0.92);
        }

        ctx.restore();
      };

      drawQuadrant(0, 0, 'deep');
      drawQuadrant(qW, 0, 'sunlit');
      drawQuadrant(0, qH, 'airy');
      drawQuadrant(qW, qH, 'broad');
    },
    true,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
  );
  t.userData.sharedCached = true;
  return t;
}

function drawFernFrond(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  lean: number,
  height: number,
  span: number,
  darkHex: string,
  midHex: string,
  brightHex: string,
): void {
  const steps = 15;
  ctx.save();
  ctx.strokeStyle = darkHex;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  const tipX = x0 + lean * height * 0.62;
  const tipY = y0 - height;
  const ctrlX = x0 + lean * height * 0.24;
  const ctrlY = y0 - height * 0.56;
  ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
  ctx.stroke();

  for (let i = 2; i <= steps; i++) {
    const t = i / (steps + 1);
    const mt = 1 - t;
    const sx = mt * mt * x0 + 2 * mt * t * ctrlX + t * t * tipX;
    const sy = mt * mt * y0 + 2 * mt * t * ctrlY + t * t * tipY;
    const dx = 2 * mt * (ctrlX - x0) + 2 * t * (tipX - ctrlX);
    const dy = 2 * mt * (ctrlY - y0) + 2 * t * (tipY - ctrlY);
    const stemAng = Math.atan2(dy, dx);
    const w = span * Math.sin(Math.pow(t, 0.72) * Math.PI * 0.94);

    for (const side of [-1, 1]) {
      const pAng = stemAng + side * (1.14 - t * 0.38);
      paintOrganicLeaf(
        ctx,
        sx,
        sy,
        pAng,
        Math.max(8, w),
        Math.max(2.6, w * 0.24),
        darkHex,
        midHex,
        t > 0.45 ? brightHex : midHex,
        0.95,
      );
    }
  }
  ctx.restore();
}

function drawFineGrassTuft(
  ctx: CanvasRenderingContext2D,
  qx: number,
  qy: number,
  qW: number,
  qH: number,
  rnd: () => number,
  mode: 'lush' | 'fern' | 'wildflower' | 'tall',
): void {
  const baseY = qy + qH - 4;
  const cx = qx + qW * 0.5;

  const drawBlade = (
    gx: number,
    h: number,
    lean: number,
    wBase: number,
    c0: string,
    c1: string,
  ) => {
    const g = ctx.createLinearGradient(gx, baseY, gx + lean, baseY - h);
    g.addColorStop(0, c0);
    g.addColorStop(0.65, c1);
    g.addColorStop(1, c1);
    ctx.beginPath();
    ctx.moveTo(gx - wBase * 0.5, baseY);
    ctx.quadraticCurveTo(gx + lean * 0.42 - wBase * 0.2, baseY - h * 0.55, gx + lean, baseY - h);
    ctx.quadraticCurveTo(gx + lean * 0.42 + wBase * 0.2, baseY - h * 0.52, gx + wBase * 0.5, baseY);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
  };

  if (mode === 'fern') {
    // Rich asymmetric arching bracken fern cluster + low mossy grass base
    drawFernFrond(ctx, cx - 22, baseY, -0.78, qH * 0.54, 40, '#2a4f12', '#4c7e1f', '#7cb32e');
    drawFernFrond(ctx, cx + 18, baseY, 0.74, qH * 0.52, 38, '#2c5313', '#528521', '#82b932');
    drawFernFrond(ctx, cx - 8, baseY, -0.30, qH * 0.70, 44, '#325b15', '#5d9324', '#8ec438');
    drawFernFrond(ctx, cx + 10, baseY, 0.34, qH * 0.66, 42, '#356017', '#629826', '#94ca3b');
    drawFernFrond(ctx, cx, baseY, 0.04, qH * 0.46, 36, '#396618', '#6ca42a', '#9cd142');
    for (let i = 0; i < 65; i++) {
      const gx = qx + qW * (0.20 + rnd() * 0.60);
      const h = qH * (0.18 + rnd() * 0.34);
      const lean = (gx - cx) * 0.42 + (rnd() - 0.5) * 45;
      drawBlade(gx, h, lean, 2.2 + rnd() * 2.8, '#2d4614', '#5b8225');
    }
    return;
  }

  // Natural fanned silhouette: tallest blades near center, shorter arching wisps at outer edges!
  const bladeCount = mode === 'lush' ? 210 : mode === 'wildflower' ? 185 : 165;
  const cols = [
    ['#2a4113', '#4b6c20'],
    ['#344f17', '#5d8326'],
    ['#3f5d1c', '#71982e'],
    ['#4f6e22', '#86aa38'],
    ['#6b782b', '#a89f48'], // dry warm grass accents
  ];

  for (let i = 0; i < bladeCount; i++) {
    // Gaussian-like lateral concentration so edges feather out cleanly!
    const u = (rnd() + rnd()) * 0.5; // 0..1 clustered around 0.5
    const gx = qx + qW * (0.10 + u * 0.80);
    const centerBell = 1 - Math.abs(u - 0.5) * 1.45;
    const hMax = mode === 'tall' ? 0.88 : mode === 'wildflower' ? 0.74 : 0.68;
    const h = qH * (0.20 + rnd() * hMax * clamp(centerBell + 0.32, 0.35, 1.0));
    const spreadBias = (u - 0.5) * (mode === 'tall' ? 135 : 170);
    const lean = spreadBias + (rnd() - 0.5) * 75;
    const w = 1.8 + rnd() * (mode === 'tall' ? 3.0 : 3.6);
    const pal = cols[Math.floor(rnd() * cols.length)];
    drawBlade(gx, h, lean, w, pal[0], pal[1]);
  }

  if (mode === 'wildflower') {
    for (let i = 0; i < 24; i++) {
      const u = 0.20 + rnd() * 0.60;
      const fx = qx + qW * u;
      const fh = qH * (0.36 + rnd() * 0.42);
      const lean = (u - 0.5) * 110 + (rnd() - 0.5) * 40;
      const tx = fx + lean;
      const ty = baseY - fh;
      drawBlade(fx, fh, lean, 1.6, '#3b5819', '#678d29');

      const isYellow = i % 3 !== 0;
      if (isYellow) {
        const pr = 2.8 + rnd() * 1.6;
        ctx.fillStyle = rnd() < 0.5 ? '#eed13c' : '#f7e05c';
        for (let p = 0; p < 5; p++) {
          const pa = (p / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(tx + Math.cos(pa) * pr * 0.65, ty + Math.sin(pa) * pr * 0.65, pr * 0.52, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#bd8e18';
        ctx.beginPath();
        ctx.arc(tx, ty, pr * 0.34, 0, Math.PI * 2);
        ctx.fill();
      } else {
        for (let k = 0; k < 4; k++) {
          ctx.fillStyle = rnd() < 0.5 ? '#b36b8e' : '#cb84a7';
          ctx.beginPath();
          ctx.arc(tx + (rnd() - 0.5) * 11, ty + k * 5 - 8, 2.3 + rnd() * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
}

/**
 * Botanical Asset #2 (1024x1024 2x2 Quadrant Atlas):
 * - TL (0,0): Fine wispy lush meadow grass & straw tuft
 * - TR (1,0): Arching bracken fern frond clump
 * - BL (0,1): Slope grass with tiny yellow buttercups & pink heather wildflowers
 * - BR (1,1): Tall slender windswept meadow stalks
 */
function buildGroundFloraAtlas(aniso: number): THREE.CanvasTexture {
  const rnd = mulberry32(8219);
  const t = makeCanvasTex(
    1024,
    1024,
    (ctx, W, H) => {
      ctx.clearRect(0, 0, W, H);
      const qW = W * 0.5;
      const qH = H * 0.5;

      const drawCell = (qx: number, qy: number, mode: 'lush' | 'fern' | 'wildflower' | 'tall') => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(qx + 2, qy + 2, qW - 4, qH - 4);
        ctx.clip();
        drawFineGrassTuft(ctx, qx, qy, qW, qH, rnd, mode);
        ctx.restore();
      };

      drawCell(0, 0, 'lush');
      drawCell(qW, 0, 'fern');
      drawCell(0, qH, 'wildflower');
      drawCell(qW, qH, 'tall');
    },
    true,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
  );
  t.userData.sharedCached = true;
  return t;
}

function buildGravelRoadTextures(aniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const rnd = mulberry32(1904);
  const W = 1024;
  const H = 2048;

  const map = makeCanvasTex(
    W,
    H,
    (ctx) => {
      ctx.fillStyle = '#b48450';
      ctx.fillRect(0, 0, W, H);

      const crown = ctx.createLinearGradient(W * 0.38, 0, W * 0.62, 0);
      crown.addColorStop(0, 'rgba(208,172,130,0)');
      crown.addColorStop(0.5, 'rgba(216,180,136,0.34)');
      crown.addColorStop(1, 'rgba(208,172,130,0)');
      ctx.fillStyle = crown;
      ctx.fillRect(W * 0.38, 0, W * 0.24, H);

      for (const side of [-1, 1]) {
        const cx = W * (0.5 + side * 0.145);
        const rutG = ctx.createLinearGradient(cx - 95, 0, cx + 95, 0);
        rutG.addColorStop(0, 'rgba(116,74,38,0)');
        rutG.addColorStop(0.28, 'rgba(116,74,38,0.38)');
        rutG.addColorStop(0.5, 'rgba(102,63,31,0.48)');
        rutG.addColorStop(0.72, 'rgba(116,74,38,0.38)');
        rutG.addColorStop(1, 'rgba(116,74,38,0)');
        ctx.fillStyle = rutG;
        ctx.fillRect(cx - 95, 0, 190, H);

        for (let k = -4; k <= 4; k++) {
          const sx = cx + k * 14 + (rnd() - 0.5) * 5;
          ctx.fillStyle = k % 2 === 0 ? 'rgba(92,56,28,0.22)' : 'rgba(214,174,126,0.18)';
          ctx.fillRect(sx - 3, 0, 6, H);
        }
      }

      for (const edge of [0, 1]) {
        const g = ctx.createLinearGradient(edge ? W : 0, 0, edge ? W * 0.84 : W * 0.16, 0);
        g.addColorStop(0, 'rgba(182,146,104,0.45)');
        g.addColorStop(1, 'rgba(182,146,104,0)');
        ctx.fillStyle = g;
        ctx.fillRect(edge ? W * 0.84 : 0, 0, W * 0.16, H);
      }

      const img = ctx.getImageData(0, 0, W, H);
      const d = img.data;

      for (let i = 0; i < 160; i++) {
        const bx = Math.floor(rnd() * W);
        const by = Math.floor(rnd() * H);
        const r = 34 + rnd() * 75;
        const light = rnd() < 0.5;
        const col = light ? [216, 178, 134] : [132, 92, 54];
        const aMax = 0.04 + rnd() * 0.08;
        const ri = Math.ceil(r);
        const r2 = r * r;
        for (let dy = -ri; dy <= ri; dy++) {
          const py = (by + dy + H) % H;
          const row = py * W;
          for (let dx = -ri; dx <= ri; dx++) {
            const d2 = dx * dx + dy * dy;
            if (d2 >= r2) continue;
            const px = clamp(bx + dx, 0, W - 1);
            const a = aMax * (1 - Math.sqrt(d2) / r);
            const o = (row + px) * 4;
            d[o] += (col[0] - d[o]) * a;
            d[o + 1] += (col[1] - d[o + 1]) * a;
            d[o + 2] += (col[2] - d[o + 2]) * a;
          }
        }
      }

      for (let i = 0; i < 24000; i++) {
        const u = rnd();
        const edgeOrCrown =
          rnd() < 0.55
            ? rnd() < 0.5
              ? rnd() * 0.19
              : 1 - rnd() * 0.19
            : rnd() < 0.35
              ? 0.43 + rnd() * 0.14
              : u;
        const px = Math.floor(edgeOrCrown * (W - 1));
        const py = Math.floor(rnd() * H);
        const pr = 1.0 + rnd() * 2.9;
        const light = rnd() < 0.58;
        const rCol = light ? 228 + rnd() * 22 : 98 + rnd() * 34;
        const gCol = light ? 206 + rnd() * 22 : 74 + rnd() * 26;
        const bCol = light ? 176 + rnd() * 22 : 52 + rnd() * 20;
        const alpha = 0.28 + rnd() * 0.46;
        const ri = Math.ceil(pr);
        for (let dy = -ri; dy <= ri; dy++) {
          const y2 = (py + dy + H) % H;
          for (let dx = -ri; dx <= ri; dx++) {
            if (dx * dx + dy * dy > pr * pr) continue;
            const x2 = clamp(px + dx, 0, W - 1);
            const o = (y2 * W + x2) * 4;
            d[o] += (rCol - d[o]) * alpha;
            d[o + 1] += (gCol - d[o + 1]) * alpha;
            d[o + 2] += (bCol - d[o + 2]) * alpha;
          }
        }
      }

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < 48; x++) {
          const tL = x / 48;
          const jitter = Math.sin(y * 0.08 + x * 0.25) * 0.12;
          const aL = clamp((tL + jitter) * 255, 0, 255);
          d[(y * W + x) * 4 + 3] = aL;
          const xR = W - 1 - x;
          const aR = clamp((tL - jitter) * 255, 0, 255);
          d[(y * W + xR) * 4 + 3] = aR;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    true,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
  );
  map.userData.sharedCached = true;

  const bump = makeCanvasTex(
    512,
    1024,
    (ctx, BW, BH) => {
      ctx.fillStyle = '#868686';
      ctx.fillRect(0, 0, BW, BH);

      for (const side of [-1, 1]) {
        const cx = BW * (0.5 + side * 0.145);
        const g = ctx.createLinearGradient(cx - 48, 0, cx + 48, 0);
        g.addColorStop(0, 'rgba(42,42,42,0)');
        g.addColorStop(0.5, 'rgba(32,32,32,0.58)');
        g.addColorStop(1, 'rgba(42,42,42,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - 48, 0, 96, BH);

        for (let k = -4; k <= 4; k++) {
          ctx.fillStyle = k % 2 === 0 ? 'rgba(24,24,24,0.34)' : 'rgba(182,182,182,0.24)';
          ctx.fillRect(cx + k * 7 - 1.5, 0, 3, BH);
        }
      }

      const img = ctx.getImageData(0, 0, BW, BH);
      const d = img.data;
      for (let i = 0; i < 12000; i++) {
        const px = Math.floor(rnd() * BW);
        const py = Math.floor(rnd() * BH);
        const v = rnd() < 0.55 ? 218 : 44;
        const a = 0.25 + rnd() * 0.45;
        const r = 0.8 + rnd() * 1.5;
        const ri = Math.ceil(r);
        for (let dy = -ri; dy <= ri; dy++) {
          const y2 = (py + dy + BH) % BH;
          for (let dx = -ri; dx <= ri; dx++) {
            if (dx * dx + dy * dy > r * r) continue;
            const x2 = clamp(px + dx, 0, BW - 1);
            const o = (y2 * BW + x2) * 4;
            d[o] = d[o + 1] = d[o + 2] = d[o] + (v - d[o]) * a;
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    false,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.RepeatWrapping,
  );
  bump.userData.sharedCached = true;
  return { map, bump };
}

/**
 * Rich, high-contrast organic hillside grass, mossy soil, dry straw & stone grit texture (1024x1024)
 * so the ground surface never looks flat or solid!
 */
function buildTurfTextures(aniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const rnd = mulberry32(3311);
  const S = 1024;

  const map = makeCanvasTex(
    S,
    S,
    (ctx) => {
      // Base mossy loam soil (neutral-bright multiplier for vertexColors)
      ctx.fillStyle = '#aeb38c';
      ctx.fillRect(0, 0, S, S);
      const img = ctx.getImageData(0, 0, S, S);
      const d = img.data;

      // High-contrast exposed dark earth & sunlit mossy patches
      for (let i = 0; i < 260; i++) {
        const bx = Math.floor(rnd() * S);
        const by = Math.floor(rnd() * S);
        const r = 18 + rnd() * 68;
        const kind = rnd();
        const col =
          kind < 0.42
            ? [112, 96, 62]   // dark exposed soil patch
            : kind < 0.78
              ? [196, 218, 126] // bright moss/grass clump
              : [176, 162, 102]; // dry straw/thatch patch
        const aMax = 0.16 + rnd() * 0.22;
        const ri = Math.ceil(r);
        for (let dy = -ri; dy <= ri; dy++) {
          const py = (by + dy + S) & (S - 1);
          for (let dx = -ri; dx <= ri; dx++) {
            const d2 = dx * dx + dy * dy;
            if (d2 >= r * r) continue;
            const px = (bx + dx + S) & (S - 1);
            const a = aMax * (1 - Math.sqrt(d2) / r);
            const o = (py * S + px) * 4;
            d[o] += (col[0] - d[o]) * a;
            d[o + 1] += (col[1] - d[o + 1]) * a;
            d[o + 2] += (col[2] - d[o + 2]) * a;
          }
        }
      }

      // Fine matted grass blades, shadow crevices & dirt grit across entire surface
      for (let i = 0; i < 28000; i++) {
        const x = rnd() * S;
        const y = rnd() * S;
        const ang = rnd() * Math.PI * 2;
        const len = 5 + rnd() * 14;
        const roll = rnd();
        const col =
          roll < 0.32
            ? [86, 82, 46]    // dark crevice shadow between blades
            : roll < 0.68
              ? [186, 216, 108] // crisp green grass blade
              : roll < 0.88
                ? [222, 232, 144] // sunlit blade tip
                : [198, 174, 106]; // dry summer grass/pebble fleck
        const a = 0.28 + rnd() * 0.34;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (let s = 0; s <= len; s += 1) {
          const px = Math.floor(x + ca * s) & (S - 1);
          const py = Math.floor(y + sa * s) & (S - 1);
          const o = (py * S + px) * 4;
          d[o] += (col[0] - d[o]) * a;
          d[o + 1] += (col[1] - d[o + 1]) * a;
          d[o + 2] += (col[2] - d[o + 2]) * a;
        }
      }

      // Tiny wildflower & pebble dots baked directly into turf carpet
      for (let i = 0; i < 950; i++) {
        const px = Math.floor(rnd() * S);
        const py = Math.floor(rnd() * S);
        const isFlower = rnd() < 0.45;
        const col = isFlower
          ? rnd() < 0.65
            ? [244, 218, 86] // yellow buttercup fleck
            : [204, 134, 174] // pink heather fleck
          : [132, 120, 96]; // soil/grit stone
        const rad = isFlower ? 2 : 1;
        for (let dy = -rad; dy <= rad; dy++) {
          const y2 = (py + dy + S) & (S - 1);
          for (let dx = -rad; dx <= rad; dx++) {
            const x2 = (px + dx + S) & (S - 1);
            const o = (y2 * S + x2) * 4;
            d[o] = col[0];
            d[o + 1] = col[1];
            d[o + 2] = col[2];
          }
        }
      }

      ctx.putImageData(img, 0, 0);
    },
    true,
    aniso,
  );
  map.userData.sharedCached = true;

  const bump = makeCanvasTex(
    S,
    S,
    (ctx) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, S, S);
      const img = ctx.createImageData(S, S);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = 128 + (rnd() - 0.5) * 86;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
      // Crisp blade ridges in bump map
      for (let i = 0; i < 16000; i++) {
        const x = rnd() * S;
        const y = rnd() * S;
        const ang = rnd() * Math.PI * 2;
        const len = 5 + rnd() * 12;
        const v = rnd() < 0.5 ? 235 : 32;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        for (let s = 0; s <= len; s += 1) {
          const px = Math.floor(x + ca * s) & (S - 1);
          const py = Math.floor(y + sa * s) & (S - 1);
          const o = (py * S + px) * 4;
          d[o] = d[o + 1] = d[o + 2] = v;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    false,
    aniso,
  );
  bump.userData.sharedCached = true;
  return { map, bump };
}

function buildBarkTextures(aniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const rnd = mulberry32(9973);
  const W = 256;
  const H = 512;

  const map = makeCanvasTex(
    W,
    H,
    (ctx) => {
      ctx.fillStyle = '#4c3f2e';
      ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 260; i++) {
        const x = rnd() * W;
        const y = rnd() * H;
        const bw = 3 + rnd() * 7;
        const bh = 28 + rnd() * 76;
        ctx.fillStyle = rnd() < 0.5 ? '#352b1e' : rnd() < 0.7 ? '#63533e' : '#585d40';
        ctx.fillRect(x, y, bw, bh);
        if (y + bh > H) ctx.fillRect(x, y - H, bw, bh);
      }
    },
    true,
    aniso,
  );
  map.userData.sharedCached = true;

  const bump = makeCanvasTex(
    W,
    H,
    (ctx) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, W, H);
      for (let i = 0; i < 260; i++) {
        const x = rnd() * W;
        const y = rnd() * H;
        const bw = 2 + rnd() * 6;
        const bh = 28 + rnd() * 76;
        ctx.fillStyle = rnd() < 0.5 ? '#282828' : '#d2d2d2';
        ctx.fillRect(x, y, bw, bh);
        if (y + bh > H) ctx.fillRect(x, y - H, bw, bh);
      }
    },
    false,
    aniso,
  );
  bump.userData.sharedCached = true;
  return { map, bump };
}

export function getMeadowTextures(aniso: number): MeadowTextures {
  if (_cachedMeadowTex) return _cachedMeadowTex;
  const treeLeafMap = buildTreeLeafAtlas(aniso);
  const groundFloraMap = buildGroundFloraAtlas(aniso);
  const gravel = buildGravelRoadTextures(aniso);
  const turf = buildTurfTextures(aniso);
  const bark = buildBarkTextures(aniso);
  _cachedMeadowTex = {
    treeLeafMap,
    groundFloraMap,
    gravelMap: gravel.map,
    gravelBump: gravel.bump,
    turfMap: turf.map,
    turfBump: turf.bump,
    barkMap: bark.map,
    barkBump: bark.bump,
  };
  return _cachedMeadowTex;
}
