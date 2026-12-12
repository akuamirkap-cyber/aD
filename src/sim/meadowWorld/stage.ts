import { clamp, smoothstep, lerp, vnoise, fbm } from '../ouninWorld/math';
import type { StageCrest } from '../ouninWorld/stage';
import { computeRecreationTerrainColor } from './recreationAssets';

type SegSpec = { len: number } | { R: number; deg: number };

/**
 * Closed sunny countryside circuit starting with a sweeping left gravel bend
 * flanked by a steep sunlit grassy embankment on the left and a tall bright-green treeline on the right.
 */
const MEADOW_SEGS: SegSpec[] = [
  { len: 24 },           // quick entry straight from s = 0
  { R: 68, deg: 76 },    // opening scenic left curve (matches reference shot!)
  { len: 85 },
  { R: 74, deg: -62 },   // sweeping right through tree-lined lane
  { len: 95 },
  { R: 58, deg: 82 },    // rolling meadow left
  { len: 70 },
  { R: 82, deg: -54 },
  { len: 120 },          // fast ridge crest straight
  { R: 46, deg: -96 },   // tight farm hairpin
  { len: 65 },
  { R: 94, deg: 44 },
  { len: 115 },
  { R: 70, deg: -32 },
  { len: 110 },
];

function buildHalfControl(segs: SegSpec[]): [number, number][] {
  const step = 18;
  let x = 0;
  let z = 0;
  let psi = Math.PI / 2;
  const half: [number, number][] = [];
  for (const sg of segs) {
    if ('len' in sg) {
      const n = Math.max(1, Math.ceil(sg.len / step));
      const d = sg.len / n;
      for (let k = 0; k < n; k++) {
        half.push([x, z]);
        x += Math.sin(psi) * d;
        z += Math.cos(psi) * d;
      }
    } else {
      const ang = (sg.deg * Math.PI) / 180;
      const n = Math.max(2, Math.ceil(Math.abs(sg.R * ang) / Math.min(step, sg.R * 0.3)));
      const dpsi = ang / n;
      const d = Math.abs(sg.R * dpsi);
      for (let k = 0; k < n; k++) {
        half.push([x, z]);
        const pm = psi + dpsi * 0.5;
        x += Math.sin(pm) * d;
        z += Math.cos(pm) * d;
        psi += dpsi;
      }
    }
  }
  const ex = x;
  const ez = z;
  const pts = half.slice();
  for (const p of half) pts.push([ex - p[0], ez - p[1]]);
  return pts;
}

function evalBSpline(ctrl: [number, number][], u: number): [number, number] {
  const M = ctrl.length;
  const s = ((u % M) + M) % M;
  const i = Math.floor(s);
  const t = s - i;
  const t2 = t * t;
  const t3 = t2 * t;
  const b0 = (-t3 + 3 * t2 - 3 * t + 1) / 6;
  const b1 = (3 * t3 - 6 * t2 + 4) / 6;
  const b2 = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6;
  const b3 = t3 / 6;
  const p0 = ctrl[(i - 1 + M) % M];
  const p1 = ctrl[i % M];
  const p2 = ctrl[(i + 1) % M];
  const p3 = ctrl[(i + 2) % M];
  return [
    b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
    b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
  ];
}

export class MeadowStage {
  readonly seed = 41119;
  readonly n: number;
  readonly roadWidthScale: number;
  lastHalf = 4.6;
  lastDist = 100;

  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly nx: Float32Array; // LEFT vector of forward travel (+d is LEFT)
  readonly nz: Float32Array;
  readonly hdg: Float32Array;
  readonly kappa: Float32Array;
  readonly half: Float32Array;
  readonly bank: Float32Array;
  readonly bankHeightL: Float32Array; // steep left embankment height profile (0..1)
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly crests: StageCrest[];

  private readonly minXCell: number;
  private readonly minZCell: number;
  private readonly cellSize = 18;
  private readonly gridW: number;
  private readonly cells = new Map<number, number[]>();

  constructor(roadWidthScale = 1) {
    const wScale = clamp(roadWidthScale, 0.35, 1.0);
    this.roadWidthScale = wScale;
    const ctrl = buildHalfControl(MEADOW_SEGS);

    const fineN = ctrl.length * 44;
    const fx = new Float64Array(fineN);
    const fz = new Float64Array(fineN);
    const arc = new Float64Array(fineN + 1);
    for (let k = 0; k < fineN; k++) {
      const [px, pz] = evalBSpline(ctrl, (k / fineN) * ctrl.length);
      fx[k] = px;
      fz[k] = pz;
    }
    for (let k = 0; k < fineN; k++) {
      const kn = (k + 1) % fineN;
      arc[k + 1] = arc[k] + Math.hypot(fx[kn] - fx[k], fz[kn] - fz[k]);
    }
    const totalLen = arc[fineN];
    const N = Math.max(1200, Math.round(totalLen));
    this.n = N;
    const ds = totalLen / N;

    this.px = new Float32Array(N);
    this.py = new Float32Array(N);
    this.pz = new Float32Array(N);
    this.tx = new Float32Array(N);
    this.tz = new Float32Array(N);
    this.nx = new Float32Array(N);
    this.nz = new Float32Array(N);
    this.hdg = new Float32Array(N);
    this.kappa = new Float32Array(N);
    this.half = new Float32Array(N);
    this.bank = new Float32Array(N);
    this.bankHeightL = new Float32Array(N);

    let fi = 0;
    for (let i = 0; i < N; i++) {
      const target = i * ds;
      while (fi + 1 < fineN && arc[fi + 1] < target) fi++;
      const span = Math.max(1e-6, arc[fi + 1] - arc[fi]);
      const t = clamp((target - arc[fi]) / span, 0, 1);
      const fn = (fi + 1) % fineN;
      this.px[i] = lerp(fx[fi], fx[fn], t);
      this.pz[i] = lerp(fz[fi], fz[fn], t);
      this.half[i] = 4.55 * wScale;
    }

    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N;
      const b = (i + 2) % N;
      const dx = this.px[b] - this.px[a];
      const dz = this.pz[b] - this.pz[a];
      const len = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / len;
      this.tz[i] = dz / len;
      // Left-hand normal: when facing (tx, tz) with Y up, (tz, -tx) points LEFT
      this.nx[i] = this.tz[i];
      this.nz[i] = -this.tx[i];
      this.hdg[i] = Math.atan2(this.tx[i], this.tz[i]);
    }

    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N;
      const b = (i + 2) % N;
      let dh = this.hdg[b] - this.hdg[a];
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      this.kappa[i] = dh / 4;
      this.bank[i] = clamp(2.4 * this.kappa[i], -0.045, 0.045);

      // Strong embankment along the opening curve & around scenic left curves
      const aNorm = (i / N) * Math.PI * 2;
      const openingBoost = i < 165 ? 1.0 : smoothstep(230, 145, i);
      const hillWave = 0.55 + 0.45 * Math.sin(aNorm * 4 + 0.4);
      this.bankHeightL[i] = clamp(Math.max(openingBoost, hillWave * 0.92), 0.35, 1.0);
    }

    this.crests = [
      { s: Math.round(N * 0.28), kind: 'medium' },
      { s: Math.round(N * 0.62), kind: 'medium' },
      { s: Math.round(N * 0.85), kind: 'small' },
    ];

    for (let i = 0; i < N; i++) {
      const a = (i - 0) / N * Math.PI * 2;
      // Keep opening curve s = 0..140 gently rising slightly into the horizon bend (just like the reference photo!)
      let y =
        10.0 +
        2.2 * Math.sin(a * 2 + 0.35) +
        1.4 * Math.cos(a * 3 - 0.5) +
        0.7 * vnoise(this.px[i] * 0.004, this.pz[i] * 0.004);
      if (i < 150) {
        y += 0.9 * smoothstep(20, 120, i);
      }
      for (const c of this.crests) {
        let d = i - c.s;
        if (d > N * 0.5) d -= N;
        if (d < -N * 0.5) d += N;
        const h = c.kind === 'medium' ? 1.25 : 0.7;
        const sg = d < 0 ? 18 : 12;
        y += h * Math.exp(-(d * d) / (2 * sg * sg));
      }
      this.py[i] = y;
    }

    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      if (this.px[i] < minX) minX = this.px[i];
      if (this.px[i] > maxX) maxX = this.px[i];
      if (this.pz[i] < minZ) minZ = this.pz[i];
      if (this.pz[i] > maxZ) maxZ = this.pz[i];
    }
    this.bounds = { minX: minX - 180, maxX: maxX + 180, minZ: minZ - 180, maxZ: maxZ + 180 };
    this.minXCell = this.bounds.minX - 60;
    this.minZCell = this.bounds.minZ - 60;
    this.gridW = Math.ceil((this.bounds.maxX + 60 - this.minXCell) / this.cellSize) + 2;
    for (let i = 0; i < N; i++) {
      const cx = Math.floor((this.px[i] - this.minXCell) / this.cellSize);
      const cz = Math.floor((this.pz[i] - this.minZCell) / this.cellSize);
      const key = cx + cz * this.gridW;
      let arr = this.cells.get(key);
      if (!arr) {
        arr = [];
        this.cells.set(key, arr);
      }
      arr.push(i);
    }
  }

  wrapS(s: number): number {
    let r = s % this.n;
    if (r < 0) r += this.n;
    return r;
  }

  nearest(x: number, z: number): { s: number; d: number; dist: number; i: number } {
    const cx = Math.floor((x - this.minXCell) / this.cellSize);
    const cz = Math.floor((z - this.minZCell) / this.cellSize);
    let best = -1;
    let bd2 = Infinity;

    for (let oz = -2; oz <= 2; oz++) {
      for (let ox = -2; ox <= 2; ox++) {
        const arr = this.cells.get(cx + ox + (cz + oz) * this.gridW);
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const i = arr[k];
          const dx = this.px[i] - x;
          const dz = this.pz[i] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bd2) {
            bd2 = d2;
            best = i;
          }
        }
      }
    }

    if (best < 0) {
      for (let i = 0; i < this.n; i += 6) {
        const dx = this.px[i] - x;
        const dz = this.pz[i] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd2) {
          bd2 = d2;
          best = i;
        }
      }
      const center = best < 0 ? 0 : best;
      bd2 = Infinity;
      for (let k = -7; k <= 7; k++) {
        const i = (center + k + this.n) % this.n;
        const dx = this.px[i] - x;
        const dz = this.pz[i] - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bd2) {
          bd2 = d2;
          best = i;
        }
      }
    }

    let bestD = Infinity;
    let bi = best;
    let bt = 0;
    let be = 0;
    for (let jj = -1; jj <= 0; jj++) {
      const i0 = (best + jj + this.n) % this.n;
      const i1 = (i0 + 1) % this.n;
      const ax = this.px[i0];
      const az = this.pz[i0];
      const sx = this.px[i1] - ax;
      const sz = this.pz[i1] - az;
      const len2 = Math.max(1e-6, sx * sx + sz * sz);
      const t = clamp(((x - ax) * sx + (z - az) * sz) / len2, 0, 1);
      const rx = x - (ax + sx * t);
      const rz = z - (az + sz * t);
      const dist = Math.hypot(rx, rz);
      if (dist < bestD) {
        bestD = dist;
        bi = i0;
        bt = t;
        const len = Math.sqrt(len2);
        // Signed lateral offset: positive = LEFT (+nx, +nz)
        be = (rx * sz - rz * sx) / len;
      }
    }

    const s = this.wrapS(bi + bt);
    this.lastHalf = this.half[bi];
    this.lastDist = bestD;
    return { s, d: be, dist: bestD, i: bi };
  }

  heightAtWithQuery(x: number, z: number, q: { s: number; d: number; dist: number; i: number }): number {
    this.lastHalf = this.half[q.i];
    this.lastDist = q.dist;
    const i0 = q.i;
    const i1 = (i0 + 1) % this.n;
    const t = this.wrapS(q.s - i0);
    const hw = lerp(this.half[i0], this.half[i1], t);
    const yc = lerp(this.py[i0], this.py[i1], t);
    const sl = lerp(this.bank[i0], this.bank[i1], t);
    const bankL = lerp(this.bankHeightL[i0], this.bankHeightL[i1], t);

    const shoulder = 1.6;
    const eClamped = clamp(q.d, -(hw + shoulder), hw + shoulder);
    const lean = -sl * eClamped;
    const crownDrop = 0.09 * smoothstep(0, hw, Math.abs(eClamped));
    const roadY = yc + lean - crownDrop;

    // Asymmetric countryside cross-section:
    // Left side (q.d > 0): rises steeply (+5.8m..+7.5m) up a grassy embankment starting right outside left verge!
    // Right side (q.d < 0): stays low, gently undulating verge backing into the tall treeline.
    const edgeOut = Math.max(0, Math.abs(q.d) - (hw + 0.35));
    let sideOffset = 0;
    if (q.d > 0) {
      // Steep embankment climbing up to ~6.8m over ~14m width, then rolling gently beyond
      const bankClimb = smoothstep(0.2, 14.5, edgeOut) * (5.2 + 2.1 * bankL);
      const ridgeRoll = 1.6 * fbm(x * 0.018, z * 0.018, 2);
      const outerFall = smoothstep(26, 75, edgeOut) * ridgeRoll;
      sideOffset = bankClimb + outerFall + 0.22 * vnoise(x * 0.09, z * 0.09) * smoothstep(1.5, 8.0, edgeOut);
    } else {
      // Flat/gently dipping right verge under the tree wall
      const vergeDip = -0.18 * smoothstep(0.3, 3.8, edgeOut);
      const gentleBack = 1.2 * fbm(x * 0.016, z * 0.016, 2) * smoothstep(5.0, 26.0, edgeOut);
      sideOffset = vergeDip + gentleBack;
    }

    const blend = smoothstep(0.1, 2.2, edgeOut);
    const micro = 0.14 * vnoise(x * 0.12, z * 0.12) * smoothstep(0.6, 5.0, edgeOut);
    return lerp(roadY, yc + sideOffset + micro, blend);
  }

  heightAt(x: number, z: number): number {
    return this.heightAtWithQuery(x, z, this.nearest(x, z));
  }

  normalAt(x: number, z: number, out: { x: number; y: number; z: number }, eps = 0.65): { x: number; y: number; z: number } {
    const hL = this.heightAt(x - eps, z);
    const hR = this.heightAt(x + eps, z);
    const hD = this.heightAt(x, z - eps);
    const hU = this.heightAt(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const len = Math.hypot(nx, ny, nz) || 1;
    out.x = nx / len;
    out.y = ny / len;
    out.z = nz / len;
    return out;
  }

  groundColorWithQuery(_x: number, _z: number, q: { s: number; d: number }, out: number[]): void {
    computeRecreationTerrainColor(q.s, q.d, this.roadWidthScale, out);
  }
}
