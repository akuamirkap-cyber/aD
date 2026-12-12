import { clamp, smoothstep, wrapAngle } from "./math";

/**
 * Closed rally circuit. Defined by a control polygon turned into a closed uniform cubic
 * B-spline (C2 continuous => continuous curvature, ideal for sweeping drift corners), then
 * resampled at uniform arc-length. Provides spatial queries for physics, driver and terrain.
 *
 * Conventions: world is Y-up. Heading psi = atan2(tx, tz); psi increasing == turning LEFT.
 * Left vector of a heading psi is (cos psi, -sin psi). Signed lateral offset e: left positive.
 */
export type Seg = { len: number } | { R: number; deg: number };
/** [distance along the half lap (design m), height (m), sigma before the crest (m), sigma after it (m)] */
export type Hump = [number, number, number, number?];

export interface TrackOptions {
  segs?: Seg[];
  humps?: Hump[];
  halfWidth?: number;
  shoulder?: number;
  bankGain?: number;
  maxGrade?: number;
  /** minimum crest height (m) that counts as a "jump" for cameras / spectators */
  jumpMin?: number;
  /** multiplies every straight and radius: >1 turns the same stage into a faster, more flowing one */
  layoutScale?: number;
  /** how far the verge falls away below the road edge (m) */
  shoulderDrop?: number;
}

/**
 * Half-lap description (straights and arcs; negative degrees = right turn). The full circuit is the
 * half-lap plus the same half-lap rotated 180 degrees, which closes the loop by construction and
 * gives: two long sweepers, two S-bend transitions, and two fast exits. The B-spline smoothing
 * blends arc/straight joins into clothoid-like transitions.
 */
const HALF_LAP: Seg[] = [
  { len: 300 }, // flat-out straight with a big crest
  { R: 120, deg: -50 }, // fast right sweeper
  { len: 90 },
  { R: 60, deg: 75 }, // ---- esses: left / right / left / right
  { R: 55, deg: -95 },
  { len: 40 },
  { R: 70, deg: 40 },
  { R: 65, deg: -60 },
  { len: 120 }, // crest into the hairpin braking zone
  { R: 38, deg: -110 }, // tight hairpin
  { len: 50 },
  { R: 90, deg: 25 },
  { R: 140, deg: -5 },
  { len: 160 },
];
const designLength = (segs: Seg[]) => segs.reduce((a, sg) => a + ("len" in sg ? sg.len : Math.abs(sg.R * (sg.deg * Math.PI) / 180)), 0);

/** Isle-of-Man style crests: [distance along the half-lap (m), height (m), sigma (m)] */
const HUMPS: Hump[] = [
  [120, 0.9, 7.0], // first straight, flat-out crest
  [425, 0.55, 6.0],
  [540, 0.3, 5.0], // small kick inside the esses
  [850, 0.6, 7.0],
  [1150, 1.0, 8.0], // big crest on the long final straight
  [1225, 0.6, 6.0],
];

function generateControlPoints(segs: Seg[] = HALF_LAP, scale = 1): [number, number][] {
  const step = 22;
  let x = 0;
  let z = 0;
  let psi = Math.PI / 2;
  const half: [number, number][] = [];
  for (const sg of segs) {
    if ("len" in sg) {
      const len = sg.len * scale;
      const n = Math.max(1, Math.ceil(len / step));
      const d = len / n;
      for (let k = 0; k < n; k++) {
        half.push([x, z]);
        x += Math.sin(psi) * d;
        z += Math.cos(psi) * d;
      }
    } else {
      const ang = (sg.deg * Math.PI) / 180;
      const R = sg.R * scale;
      const n = Math.max(2, Math.ceil(Math.abs(R * ang) / Math.min(step, R * 0.3)));
      const dpsi = ang / n;
      const d = Math.abs(R * dpsi);
      for (let k = 0; k < n; k++) {
        half.push([x, z]);
        const pm = psi + dpsi / 2;
        x += Math.sin(pm) * d;
        z += Math.cos(pm) * d;
        psi += dpsi;
      }
    }
  }
  const ex = x;
  const ez = z;
  const pts: [number, number][] = half.slice();
  for (const p of half) pts.push([ex - p[0], ez - p[1]]);
  return pts;
}

export const CONTROL_POINTS: [number, number][] = generateControlPoints();

export interface TrackQuery {
  i: number;
  t: number;
  s: number;
  e: number;
  dist: number;
  /** road surface height at the queried point (centre height + cross slope + shoulder drop) */
  y: number;
  /** road centre height */
  yc: number;
  hdg: number;
  kappa: number;
}

export interface TrackPoint {
  x: number;
  z: number;
  y: number;
  hdg: number;
  kappa: number;
}

export function makeQuery(): TrackQuery {
  return { i: 0, t: 0, s: 0, e: 0, dist: Infinity, y: 0, yc: 0, hdg: 0, kappa: 0 };
}

export class Track {
  halfWidth = 6.0;
  shoulder = 5.5;
  bankGain = 2.0; // metres of cross-fall per (1/m) curvature
  shoulderDrop = 0.55;
  layoutScale = 1;
  /** design-distance -> real arc-length scale */
  scale = 1;
  /** arc-length positions + heights of the crests big enough to launch the car */
  jumps: { s: number; h: number }[] = [];
  /** every crest (also the small ones) — used by the driver's pace notes */
  crests: { s: number; h: number }[] = [];
  private humps: Hump[] = HUMPS;
  private designHalf = designLength(HALF_LAP);
  private maxGrade = 0.085;
  private jumpMin = 0.85;

  length = 0;
  n = 0;
  ds = 0;
  x!: Float32Array;
  z!: Float32Array;
  y!: Float32Array;
  hdg!: Float32Array;
  kappa!: Float32Array;
  slope!: Float32Array; // cross slope (dy per metre of leftward offset, inverted: y = yc - slope*e)
  minX = 0;
  minZ = 0;
  maxX = 0;
  maxZ = 0;

  private cell = 50;
  private cells = new Map<number, number[]>();
  private gw = 1;

  constructor(elev: (x: number, z: number) => number, opts: TrackOptions = {}) {
    if (opts.halfWidth) this.halfWidth = opts.halfWidth;
    if (opts.shoulder) this.shoulder = opts.shoulder;
    if (opts.bankGain !== undefined) this.bankGain = opts.bankGain;
    if (opts.maxGrade) this.maxGrade = opts.maxGrade;
    if (opts.jumpMin) this.jumpMin = opts.jumpMin;
    if (opts.humps) this.humps = opts.humps;
    if (opts.shoulderDrop !== undefined) this.shoulderDrop = opts.shoulderDrop;
    this.layoutScale = opts.layoutScale ?? 1;
    const segs = opts.segs ?? HALF_LAP;
    this.designHalf = designLength(segs);
    this.build(opts.segs || this.layoutScale !== 1 ? generateControlPoints(segs, this.layoutScale) : CONTROL_POINTS, elev);
  }

  /** Map a design distance of the half lap (and which half) to real arc length. */
  designToS(d: number, half = 0) {
    return this.wrapS(d * this.scale + half * (this.length / 2));
  }

  private build(pts: [number, number][], elev: (x: number, z: number) => number) {
    const M = pts.length;
    const per = 160;
    const dx: number[] = [];
    const dz: number[] = [];
    for (let i = 0; i < M; i++) {
      const p0 = pts[(i - 1 + M) % M];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % M];
      const p3 = pts[(i + 2) % M];
      for (let k = 0; k < per; k++) {
        const u = k / per;
        const u2 = u * u;
        const u3 = u2 * u;
        const b0 = (1 - u) * (1 - u) * (1 - u) / 6;
        const b1 = (3 * u3 - 6 * u2 + 4) / 6;
        const b2 = (-3 * u3 + 3 * u2 + 3 * u + 1) / 6;
        const b3 = u3 / 6;
        dx.push(b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0]);
        dz.push(b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1]);
      }
    }
    const D = dx.length;
    const cum = new Float64Array(D + 1);
    for (let i = 0; i < D; i++) {
      const j = (i + 1) % D;
      cum[i + 1] = cum[i] + Math.hypot(dx[j] - dx[i], dz[j] - dz[i]);
    }
    const total = cum[D];
    const N = Math.round(total / 1.5);
    this.n = N;
    this.length = total;
    this.ds = total / N;
    this.x = new Float32Array(N);
    this.z = new Float32Array(N);
    let p = 0;
    for (let j = 0; j < N; j++) {
      const target = j * this.ds;
      while (p < D - 1 && cum[p + 1] < target) p++;
      const seg = cum[p + 1] - cum[p];
      const t = seg > 0 ? (target - cum[p]) / seg : 0;
      const q = (p + 1) % D;
      this.x[j] = dx[p] + (dx[q] - dx[p]) * t;
      this.z[j] = dz[p] + (dz[q] - dz[p]) * t;
    }

    // headings (central difference)
    this.hdg = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N;
      const b = (i + 1) % N;
      this.hdg[i] = Math.atan2(this.x[b] - this.x[a], this.z[b] - this.z[a]);
    }
    // curvature (smoothed)
    let kap: Float32Array = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N;
      const b = (i + 2) % N;
      kap[i] = wrapAngle(this.hdg[b] - this.hdg[a]) / (4 * this.ds);
    }
    kap = this.boxBlur(kap, 6, 3);
    this.kappa = kap;

    // elevation: follow macro terrain, smoothed, grade-limited
    let yy: Float32Array = new Float32Array(N);
    for (let i = 0; i < N; i++) yy[i] = elev(this.x[i], this.z[i]);
    yy = this.boxBlur(yy, 30, 4);
    let mean = 0;
    for (let i = 0; i < N; i++) mean += yy[i];
    mean /= N;
    let maxGrade = 0;
    for (let i = 0; i < N; i++) {
      const g = Math.abs(yy[(i + 1) % N] - yy[i]) / this.ds;
      if (g > maxGrade) maxGrade = g;
    }
    const k = maxGrade > this.maxGrade ? this.maxGrade / maxGrade : 1;
    for (let i = 0; i < N; i++) yy[i] = mean + (yy[i] - mean) * k;
    // crests (applied after grade limiting so they stay sharp)
    const Ltot = this.length;
    const sc = Ltot / 2 / this.designHalf;
    this.scale = sc;
    this.jumps = [];
    this.crests = [];
    for (const [hs, hh] of this.humps) {
      for (let half = 0; half < 2; half++) this.crests.push({ s: (hs * sc + half * (Ltot / 2)) % Ltot, h: hh });
      if (hh < this.jumpMin) continue;
      for (let half = 0; half < 2; half++) this.jumps.push({ s: (hs * sc + half * (Ltot / 2)) % Ltot, h: hh });
    }
    this.jumps.sort((a, b) => a.s - b.s);
    for (let i = 0; i < N; i++) {
      const sPos = i * this.ds;
      let add = 0;
      for (const [hs, hh, sgIn, sgOut] of this.humps) {
        for (let half = 0; half < 2; half++) {
          let d = sPos - (hs * sc + half * (Ltot / 2));
          d = ((d + Ltot / 2) % Ltot + Ltot) % Ltot - Ltot / 2;
          // asymmetric crest: long ramp up, short steep fall-away => a proper jump
          const sg = d < 0 ? sgIn : sgOut ?? sgIn;
          add += hh * Math.exp(-(d * d) / (2 * sg * sg));
        }
      }
      yy[i] += add;
    }
    this.y = yy;

    this.slope = new Float32Array(N);
    for (let i = 0; i < N; i++) this.slope[i] = clamp(this.bankGain * this.kappa[i], -0.05, 0.05);

    // bbox + spatial hash
    this.minX = Infinity;
    this.minZ = Infinity;
    this.maxX = -Infinity;
    this.maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      this.minX = Math.min(this.minX, this.x[i]);
      this.maxX = Math.max(this.maxX, this.x[i]);
      this.minZ = Math.min(this.minZ, this.z[i]);
      this.maxZ = Math.max(this.maxZ, this.z[i]);
    }
    this.minX -= 200;
    this.minZ -= 200;
    this.gw = Math.ceil((this.maxX + 200 - this.minX) / this.cell) + 2;
    for (let i = 0; i < N; i++) {
      const cx = Math.floor((this.x[i] - this.minX) / this.cell);
      const cz = Math.floor((this.z[i] - this.minZ) / this.cell);
      const key = cx + cz * this.gw;
      let arr = this.cells.get(key);
      if (!arr) {
        arr = [];
        this.cells.set(key, arr);
      }
      arr.push(i);
    }
  }

  get centerX() {
    return (this.minX + 200 + this.maxX) / 2;
  }
  get centerZ() {
    return (this.minZ + 200 + this.maxZ) / 2;
  }

  private boxBlur(src: Float32Array, radius: number, passes: number) {
    const N = src.length;
    let a: Float32Array = src;
    for (let p = 0; p < passes; p++) {
      const b = new Float32Array(N);
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += a[(k + N) % N];
      for (let i = 0; i < N; i++) {
        b[i] = sum / (2 * radius + 1);
        sum += a[(i + radius + 1) % N] - a[(i - radius + N) % N];
      }
      a = b;
    }
    return a;
  }

  /** Height offset of the road cross-section (asphalt flat, shoulder falls away). */
  crossSection(yc: number, slope: number, e: number) {
    const ae = Math.abs(e);
    const lean = -slope * clamp(e, -this.halfWidth - this.shoulder, this.halfWidth + this.shoulder);
    const drop = this.shoulderDrop * smoothstep(this.halfWidth + 0.4, this.halfWidth + this.shoulder, ae);
    return yc + lean - drop;
  }

  query(px: number, pz: number, out: TrackQuery): TrackQuery {
    const cx = Math.floor((px - this.minX) / this.cell);
    const cz = Math.floor((pz - this.minZ) / this.cell);
    let best = -1;
    let bd = Infinity;
    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const arr = this.cells.get(cx + ox + (cz + oz) * this.gw);
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const i = arr[k];
          const ddx = this.x[i] - px;
          const ddz = this.z[i] - pz;
          const d = ddx * ddx + ddz * ddz;
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
      }
    }
    if (best < 0) {
      out.dist = Infinity;
      out.e = 0;
      out.i = 0;
      out.t = 0;
      out.s = 0;
      out.y = 0;
      out.yc = 0;
      out.hdg = 0;
      out.kappa = 0;
      return out;
    }
    const N = this.n;
    let bestD = Infinity;
    let bi = best;
    let bt = 0;
    let be = 0;
    for (let jj = -1; jj <= 0; jj++) {
      const i0 = (best + jj + N) % N;
      const i1 = (i0 + 1) % N;
      const ax = this.x[i0];
      const az = this.z[i0];
      const sx = this.x[i1] - ax;
      const sz = this.z[i1] - az;
      const len2 = sx * sx + sz * sz;
      const t = clamp(((px - ax) * sx + (pz - az) * sz) / len2, 0, 1);
      const qx = ax + sx * t;
      const qz = az + sz * t;
      const rx = px - qx;
      const rz = pz - qz;
      const d = Math.sqrt(rx * rx + rz * rz);
      if (d < bestD) {
        bestD = d;
        bi = i0;
        bt = t;
        const len = Math.sqrt(len2);
        be = (rx * sz - rz * sx) / len; // dot with left=(tz,-tx)
      }
    }
    const i1 = (bi + 1) % N;
    out.i = bi;
    out.t = bt;
    out.s = (bi + bt) * this.ds;
    out.e = be;
    out.dist = bestD;
    out.yc = this.y[bi] + (this.y[i1] - this.y[bi]) * bt;
    const sl = this.slope[bi] + (this.slope[i1] - this.slope[bi]) * bt;
    out.y = this.crossSection(out.yc, sl, be);
    out.hdg = this.hdg[bi] + wrapAngle(this.hdg[i1] - this.hdg[bi]) * bt;
    out.kappa = this.kappa[bi] + (this.kappa[i1] - this.kappa[bi]) * bt;
    return out;
  }

  wrapS(s: number) {
    s %= this.length;
    if (s < 0) s += this.length;
    return s;
  }

  pointAt(s: number, out: TrackPoint): TrackPoint {
    s = this.wrapS(s);
    const f = s / this.ds;
    const i = Math.floor(f) % this.n;
    const t = f - Math.floor(f);
    const j = (i + 1) % this.n;
    out.x = this.x[i] + (this.x[j] - this.x[i]) * t;
    out.z = this.z[i] + (this.z[j] - this.z[i]) * t;
    out.y = this.y[i] + (this.y[j] - this.y[i]) * t;
    out.hdg = this.hdg[i] + wrapAngle(this.hdg[j] - this.hdg[i]) * t;
    out.kappa = this.kappa[i] + (this.kappa[j] - this.kappa[i]) * t;
    return out;
  }

  curvatureAt(s: number) {
    s = this.wrapS(s);
    const f = s / this.ds;
    const i = Math.floor(f) % this.n;
    const t = f - Math.floor(f);
    const j = (i + 1) % this.n;
    return this.kappa[i] + (this.kappa[j] - this.kappa[i]) * t;
  }
}
