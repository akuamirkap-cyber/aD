import { clamp, smoothstep, lerp, hash2, vnoise, fbm } from './math';

export const SURF_ROAD = 0;
export const SURF_DIRT = 1;
export const SURF_ASPHALT = 2;

export type CrestKind = 'big' | 'medium' | 'small' | 'micro';

export interface CrowdZone {
  s0: number;
  s1: number;
  side: 1 | -1 | 0;
  rows: number;
  spacing: number;
  bankFrom: number;
  bankTo: number;
}

export interface StageCrest {
  s: number;
  name?: string;
  kind: CrestKind;
}

export interface PlayPath {
  surf: number;
  half: number;
  samples: [number, number][];
}

type SegSpec = { len: number } | { R: number; deg: number };

const STYLIZED_SEGS: SegSpec[] = [
  { len: 290 },
  { R: 128, deg: -52 },
  { len: 105 },
  { R: 66, deg: 78 },
  { R: 60, deg: -92 },
  { len: 55 },
  { R: 74, deg: 44 },
  { R: 68, deg: -64 },
  { len: 150 },
  { R: 44, deg: -112 },
  { len: 70 },
  { R: 110, deg: 36 },
  { R: 150, deg: -12 },
  { len: 185 },
  { R: 84, deg: 58 },
  { R: 92, deg: -50 },
  { len: 160 },
];

const COMBINED_SEGS: SegSpec[] = [
  { len: 360 },
  { R: 145, deg: -48 },
  { len: 140 },
  { R: 72, deg: 82 },
  { R: 66, deg: -96 },
  { len: 75 },
  { R: 82, deg: 48 },
  { R: 74, deg: -68 },
  { len: 190 },
  { R: 48, deg: -114 },
  { len: 105 },
  { R: 120, deg: 38 },
  { R: 165, deg: -10 },
  { len: 240 },
  { R: 90, deg: 62 },
  { R: 98, deg: -54 },
  { len: 210 },
];

function buildHalfControl(segs: SegSpec[]): [number, number][] {
  const step = 22;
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

export class Stage {
  readonly seed: number;
  readonly variant: 'stylized' | 'combined';
  readonly n: number;
  readonly startS: number;

  lastHalf = 4.8;
  lastDist = 100;

  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly nx: Float32Array;
  readonly nz: Float32Array;
  readonly kappa: Float32Array;
  readonly half: Float32Array;
  readonly open: Float32Array;
  readonly bank: Float32Array;
  readonly clearL: Float32Array;
  readonly clearR: Float32Array;

  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly crests: StageCrest[];
  readonly zones: CrowdZone[];
  readonly lake: { x: number; z: number; rx: number; rz: number; level: number };
  readonly play: { x: number; z: number; hx: number; hz: number; level: number };
  readonly gallery: { x: number; z: number; hx: number; hz: number; level: number };
  readonly playPaths: PlayPath[];
  readonly phaseStart: number[];
  readonly phaseEnd: number[];
  readonly tagS: Record<string, number>;
  readonly tagLen: Record<string, number>;

  private readonly minXCell: number;
  private readonly minZCell: number;
  private readonly cellSize = 18;
  private readonly gridW: number;
  private readonly cells = new Map<number, number[]>();
  private readonly hdg: Float32Array;
  private readonly gradeArr: Float32Array;
  private readonly phaseAt: Uint8Array;

  constructor(seed = 20260, roadWidthScale = 1, variant: 'stylized' | 'combined' = 'stylized') {
    this.seed = seed;
    this.variant = variant;
    const wScale = clamp(roadWidthScale, 0.28, 1.0);
    const ctrl = buildHalfControl(variant === 'combined' ? COMBINED_SEGS : STYLIZED_SEGS);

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
    this.kappa = new Float32Array(N);
    this.half = new Float32Array(N);
    this.open = new Float32Array(N);
    this.bank = new Float32Array(N);
    this.clearL = new Float32Array(N);
    this.clearR = new Float32Array(N);
    this.hdg = new Float32Array(N);
    this.gradeArr = new Float32Array(N);
    this.phaseAt = new Uint8Array(N);

    let fi = 0;
    for (let i = 0; i < N; i++) {
      const target = i * ds;
      while (fi + 1 < fineN && arc[fi + 1] < target) fi++;
      const span = Math.max(1e-6, arc[fi + 1] - arc[fi]);
      const t = clamp((target - arc[fi]) / span, 0, 1);
      const fn = (fi + 1) % fineN;
      this.px[i] = lerp(fx[fi], fx[fn], t);
      this.pz[i] = lerp(fz[fi], fz[fn], t);
      this.half[i] = 4.8 * wScale;
    }

    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N;
      const b = (i + 2) % N;
      const dx = this.px[b] - this.px[a];
      const dz = this.pz[b] - this.pz[a];
      const len = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / len;
      this.tz[i] = dz / len;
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
      this.bank[i] = clamp(3.2 * this.kappa[i], -0.055, 0.055);
      this.open[i] = clamp(0.42 + 0.55 * (0.5 + 0.5 * vnoise(this.px[i] * 0.008, this.pz[i] * 0.008)), 0, 1);
      this.clearL[i] = this.half[i] + 4.4 + 4.5 * this.open[i];
      this.clearR[i] = this.half[i] + 4.4 + 4.5 * this.open[i];
    }

    this.startS = 0;
    const p1Start = Math.round(N * 0.06);
    const p1End = Math.round(N * 0.27);
    const p2Start = p1End;
    const p2End = Math.round(N * 0.42);
    const p3Start = p2End;
    const p3End = Math.round(N * 0.58);
    const p4Start = p3End;
    const p4End = Math.round(N * 0.76);
    const p5Start = p4End;
    const p5End = N - 40;
    this.phaseStart = [0, p1Start, p2Start, p3Start, p4Start, p5Start];
    this.phaseEnd = [p1Start, p1End, p2End, p3End, p4End, p5End];

    for (let i = 0; i < N; i++) {
      let ph = 0;
      for (let k = 1; k < this.phaseStart.length; k++) {
        if (i >= this.phaseStart[k]) ph = k;
      }
      this.phaseAt[i] = ph;
    }

    const oJumpS = Math.round(N * 0.14);
    const p1JumpS = Math.round(N * 0.52);
    this.crests = [
      { s: oJumpS, name: 'Ouninpohja Jump', kind: 'big' },
      { s: Math.round(N * 0.30), kind: 'medium' },
      { s: Math.round(N * 0.70), kind: 'medium' },
      { s: Math.round(N * 0.86), kind: 'small' },
    ];
    if (variant === 'combined') {
      this.crests.push({ s: p1JumpS, name: 'Picture-1 Big Jump', kind: 'big' });
    }

    this.tagS = {
      specR: this.wrapS(oJumpS - 18),
      spec0: this.wrapS(p1Start + 80),
      spec3: this.wrapS(p3Start + 60),
    };
    this.tagLen = {
      specR: 96,
      spec0: 70,
      spec3: 75,
    };
    if (variant === 'combined') {
      this.tagS.pic1Straight = this.wrapS(p1JumpS - 90);
      this.tagLen.pic1Straight = 210;
    }

    // Road profile elevation along s (base hills + jump crests)
    const rawY = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      let y =
        11.0 +
        4.2 * Math.sin(a * 2 + 0.5) +
        2.6 * Math.cos(a * 3 - 0.7) +
        1.5 * vnoise(this.px[i] * 0.005, this.pz[i] * 0.005);
      for (const c of this.crests) {
        let d = i - c.s;
        if (d > N * 0.5) d -= N;
        if (d < -N * 0.5) d += N;
        const h = c.kind === 'big' ? 2.6 : c.kind === 'medium' ? 1.45 : 0.8;
        const sg = d < 0 ? 18 : 11;
        y += h * Math.exp(-(d * d) / (2 * sg * sg));
      }
      rawY[i] = y;
    }
    for (let i = 0; i < N; i++) this.py[i] = rawY[i];
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N;
      const b = (i + 1) % N;
      this.gradeArr[i] = (this.py[b] - this.py[a]) * 0.5;
    }

    // Bounds & spatial grid
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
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

    // Open meadow corridors around jumps & spectator banks
    const openCorridor = (s0: number, s1: number, clr: number) => {
      for (let s = s0; s <= s1; s++) {
        const idx = Math.floor(this.wrapS(s));
        this.open[idx] = 1;
        this.clearL[idx] = Math.max(this.clearL[idx], clr);
        this.clearR[idx] = Math.max(this.clearR[idx], clr);
      }
    };
    openCorridor(oJumpS - 75, oJumpS + 145, 22);
    if (variant === 'combined') openCorridor(p1JumpS - 85, p1JumpS + 140, 22);

    // Spectator zones
    this.zones = [
      { s0: oJumpS - 32, s1: oJumpS + 76, side: 0, rows: 6, spacing: 1.45, bankFrom: 9.2, bankTo: 22.0 },
      { s0: p1Start + 35, s1: p1Start + 105, side: 1, rows: 4, spacing: 1.6, bankFrom: 8.8, bankTo: 18.0 },
      { s0: p3Start + 40, s1: p3Start + 115, side: -1, rows: 5, spacing: 1.5, bankFrom: 9.0, bankTo: 20.0 },
      { s0: p4Start + 80, s1: p4Start + 150, side: 1, rows: 4, spacing: 1.6, bankFrom: 8.8, bankTo: 18.0 },
    ];
    if (variant === 'combined') {
      this.zones.push({ s0: p1JumpS - 30, s1: p1JumpS + 78, side: 0, rows: 6, spacing: 1.45, bankFrom: 9.2, bankTo: 22.0 });
    }

    // Place scenic lake cleanly outside the loop center-right
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    let roadMinY = Infinity;
    for (let i = 0; i < N; i++) roadMinY = Math.min(roadMinY, this.py[i]);
    const lakeLvl = roadMinY - 4.2;

    // Pick a lake anchor far enough from road segments
    let lx = maxX + 120;
    let lz = cz;
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      const candX = cx + Math.cos(ang) * 420;
      const candZ = cz + Math.sin(ang) * 420;
      const q = this.nearest(candX, candZ);
      if (q.dist > 175) {
        lx = candX;
        lz = candZ;
        break;
      }
    }
    this.lake = { x: lx, z: lz, rx: 145, rz: 115, level: lakeLvl };

    // Rally playground and gallery clearings outside loop
    let pxPlay = minX - 240;
    let pzPlay = minZ - 120;
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2 + 1.1;
      const candX = cx + Math.cos(ang) * 520;
      const candZ = cz + Math.sin(ang) * 520;
      if (Math.hypot(candX - lx, candZ - lz) < 340) continue;
      const q = this.nearest(candX, candZ);
      if (q.dist > 220) {
        pxPlay = candX;
        pzPlay = candZ;
        break;
      }
    }
    const playLevel = 10.5;
    this.play = { x: pxPlay, z: pzPlay, hx: 360, hz: 260, level: playLevel };
    this.gallery = { x: pxPlay + 100, z: pzPlay + 180, hx: 90, hz: 70, level: playLevel };

    const loopPts: [number, number][] = [];
    for (let k = 0; k <= 36; k++) {
      const a = (k / 36) * Math.PI * 2;
      loopPts.push([-120 + Math.cos(a) * 95, -60 + Math.sin(a) * 70]);
    }
    const dirtPts: [number, number][] = [];
    for (let k = 0; k <= 24; k++) {
      const t = k / 24;
      dirtPts.push([120 + Math.sin(t * Math.PI * 2) * 80, 40 + (t - 0.5) * 180]);
    }
    this.playPaths = [
      { surf: SURF_ASPHALT, half: 4.5, samples: loopPts },
      { surf: SURF_DIRT, half: 4.0, samples: dirtPts },
    ];
  }

  wrapS(s: number): number {
    let r = s % this.n;
    if (r < 0) r += this.n;
    return r;
  }

  deltaS(a: number, b: number): number {
    let d = b - a;
    if (d > this.n * 0.5) d -= this.n;
    if (d < -this.n * 0.5) d += this.n;
    return d;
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
        be = (rx * sz - rz * sx) / len;
      }
    }

    const s = this.wrapS(bi + bt);
    this.lastHalf = this.half[bi];
    this.lastDist = bestD;
    return { s, d: be, dist: bestD, i: bi };
  }

  lakeR(x: number, z: number): number {
    const dx = (x - this.lake.x) / this.lake.rx;
    const dz = (z - this.lake.z) / this.lake.rz;
    const wob = 0.08 * Math.sin(Math.atan2(dz, dx) * 3 + 0.8);
    return Math.hypot(dx, dz) + wob;
  }

  playSurface(x: number, z: number): number {
    if (
      Math.abs(x - this.play.x) > this.play.hx &&
      Math.abs(z - this.play.z) > this.play.hz
    ) {
      return -1;
    }
    // Skid pad rectangle matching world.ts
    if (
      x >= this.play.x - 270 &&
      x <= this.play.x - 110 &&
      z >= this.play.z - 230 &&
      z <= this.play.z - 70
    ) {
      return SURF_ASPHALT;
    }
    // Dirt pad matching world.ts
    if (
      x >= this.play.x + 190 &&
      x <= this.play.x + 350 &&
      z >= this.play.z - 215 &&
      z <= this.play.z - 85
    ) {
      return SURF_DIRT;
    }
    return -1;
  }

  forestMaskWithQuery(q: { i: number; dist: number }, x: number, z: number): number {
    const roadClear = smoothstep(this.half[q.i] + 5.0, this.half[q.i] + 15.0, q.dist);
    const lakeClear = smoothstep(1.02, 1.24, this.lakeR(x, z));
    const playClear =
      Math.abs(x - this.play.x) < this.play.hx && Math.abs(z - this.play.z) < this.play.hz
        ? 0
        : 1;
    const n = 0.5 + 0.5 * vnoise(x * 0.015 + 12.3, z * 0.015 - 7.1);
    const clearing = smoothstep(0.24, 0.56, n + 0.18 * (1 - this.open[q.i]));
    return clamp(roadClear * lakeClear * playClear * clearing, 0, 1);
  }

  forestMask(x: number, z: number): number {
    return this.forestMaskWithQuery(this.nearest(x, z), x, z);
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
    const shoulder = 3.6 * (0.35 + 0.65 * (hw / 4.8));
    const eClamped = clamp(q.d, -(hw + shoulder), hw + shoulder);
    const lean = -sl * eClamped;
    const drop = 0.22 * smoothstep(hw + 0.4, hw + shoulder, Math.abs(q.d));
    const roadY = yc + lean - drop;

    const n1 = fbm(x * 0.014, z * 0.014, 3);
    const n2 = vnoise(x * 0.042 + 9.2, z * 0.042 - 4.7);
    const ambient = yc + 5.5 * n1 + 1.4 * n2;

    const distEdge = Math.max(0, Math.abs(q.d) - (hw + shoulder));
    const roadBlend = smoothstep(0, 34, distEdge);
    let h = lerp(roadY, ambient, roadBlend);

    const lr = this.lakeR(x, z);
    if (lr < 1.35) {
      const lakeDepth = (1 - smoothstep(0.45, 1.25, lr)) * 7.2;
      h = lerp(h, this.lake.level - lakeDepth, 1 - smoothstep(0.85, 1.32, lr));
    }

    if (Math.abs(x - this.play.x) < this.play.hx && Math.abs(z - this.play.z) < this.play.hz) {
      const px = smoothstep(this.play.hx, this.play.hx - 35, Math.abs(x - this.play.x));
      const pz = smoothstep(this.play.hz, this.play.hz - 35, Math.abs(z - this.play.z));
      h = lerp(h, this.play.level, px * pz);
    }

    return h;
  }

  heightAt(x: number, z: number): number {
    return this.heightAtWithQuery(x, z, this.nearest(x, z));
  }

  normalAt(x: number, z: number, out: { x: number; y: number; z: number }, eps = 0.8): { x: number; y: number; z: number } {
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

  groundColorWithQuery(x: number, z: number, q: { i: number; dist: number }, out: number[]): void {
    const hw = this.half[q.i];
    const roadMask = 1 - smoothstep(hw * 0.92, hw + 2.4, q.dist);
    const n = 0.5 + 0.5 * vnoise(x * 0.05, z * 0.05);
    const lr = this.lakeR(x, z);

    // Rich lush Nordic meadow & mossy forest floor greens
    let r = lerp(0.16, 0.25, n);
    let g = lerp(0.32, 0.44, n);
    let b = lerp(0.08, 0.13, n);

    const fm = this.forestMaskWithQuery(q, x, z);
    r = lerp(r, 0.13 + 0.04 * hash2(Math.floor(x * 0.3), Math.floor(z * 0.3), 1), fm * 0.55);
    g = lerp(g, 0.27 + 0.05 * n, fm * 0.55);
    b = lerp(b, 0.07, fm * 0.55);

    if (roadMask > 0) {
      r = lerp(r, 0.52, roadMask);
      g = lerp(g, 0.38, roadMask);
      b = lerp(b, 0.22, roadMask);
    }
    if (lr < 1.15) {
      const shore = 1 - smoothstep(0.92, 1.15, lr);
      r = lerp(r, 0.46, shore * 0.75);
      g = lerp(g, 0.41, shore * 0.75);
      b = lerp(b, 0.30, shore * 0.75);
    }

    out[0] = r;
    out[1] = g;
    out[2] = b;
  }

  groundColor(x: number, z: number, out: number[]): void {
    this.groundColorWithQuery(x, z, this.nearest(x, z), out);
  }

  pointAt(s: number, e: number, out: { x: number; y?: number; z: number; hdg?: number }): void {
    const sw = this.wrapS(s);
    const i = Math.floor(sw) % this.n;
    const j = (i + 1) % this.n;
    const t = sw - Math.floor(sw);
    const cx = lerp(this.px[i], this.px[j], t);
    const cz = lerp(this.pz[i], this.pz[j], t);
    const nx = lerp(this.nx[i], this.nx[j], t);
    const nz = lerp(this.nz[i], this.nz[j], t);
    const x = cx + nx * e;
    const z = cz + nz * e;
    out.x = x;
    out.z = z;
    if (out.y !== undefined) out.y = this.heightAt(x, z);
    if (out.hdg !== undefined) {
      let dh = this.hdg[j] - this.hdg[i];
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      out.hdg = this.hdg[i] + dh * t;
    }
  }

  frameAt(
    s: number,
    out: {
      x: number;
      y: number;
      z: number;
      tx: number;
      tz: number;
      nx: number;
      nz: number;
      kappa: number;
      half: number;
      open: number;
      bank: number;
      grade: number;
      phase: number;
    }
  ): void {
    const sw = this.wrapS(s);
    const i = Math.floor(sw) % this.n;
    const j = (i + 1) % this.n;
    const t = sw - Math.floor(sw);
    out.x = lerp(this.px[i], this.px[j], t);
    out.y = lerp(this.py[i], this.py[j], t);
    out.z = lerp(this.pz[i], this.pz[j], t);
    const tx = lerp(this.tx[i], this.tx[j], t);
    const tz = lerp(this.tz[i], this.tz[j], t);
    const tl = Math.hypot(tx, tz) || 1;
    out.tx = tx / tl;
    out.tz = tz / tl;
    out.nx = out.tz;
    out.nz = -out.tx;
    out.kappa = lerp(this.kappa[i], this.kappa[j], t);
    out.half = lerp(this.half[i], this.half[j], t);
    out.open = lerp(this.open[i], this.open[j], t);
    out.bank = lerp(this.bank[i], this.bank[j], t);
    out.grade = lerp(this.gradeArr[i], this.gradeArr[j], t);
    out.phase = this.phaseAt[i];
  }
}
