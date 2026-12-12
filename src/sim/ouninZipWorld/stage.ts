// Ouninpohja-inspired rally stage: road layout, elevation profile, terrain function and spatial queries.
//
// World axes: +x east, +y up, +z south. The stage is one continuous road described at 1 m resolution.
// The layout is authored with straights and arcs (like a real stage map), smoothed into a flowing
// centreline and closed into a seamless loop so the stage can run forever without any reset.

import { clamp, lerp, smoothstep, saturate, fbm, hash2, boxFilterCircular } from './math';

export const PH_FOREST = 0;
export const PH_FAST = 1;
export const PH_TECH = 2;
export const PH_JUMP = 3;
export const PH_SPEC = 4;
export const PH_SLIDE = 5;
export const PH_DESCENT = 6;
export const PH_LINK = 7;

export const PHASE_NAMES = [
  'Forest Approach',
  'High-Speed Section',
  'Technical Corners',
  'Ouninpohja Jump',
  'Spectator Section',
  'Gravel Slide',
  'Forest Descent',
  'Stage Continuation',
];

export const SURF_ROAD = 0;
export const SURF_SHOULDER = 1;
export const SURF_GRASS = 2;
export const SURF_FOREST = 3;
export const SURF_ASPHALT = 4;
export const SURF_DIRT = 5;

export interface Nearest {
  /** nearest road sample index */
  i: number;
  /** arc length along the road (m) */
  s: number;
  /** signed lateral offset, + = left of travel direction */
  d: number;
  /** true distance to the centreline */
  dist: number;
}

export interface RoadPoint {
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

export type CrestKind = 'big' | 'medium' | 'small' | 'gentle';

export interface Crest {
  s: number;
  kind: CrestKind;
  name: string;
  up: number;
  down: number;
  len: number;
  land: number;
  approach: number;
}

export interface CrowdZone {
  name: string;
  s0: number;
  s1: number;
  /** +1 left, -1 right, 0 both sides */
  side: number;
  /** distance of the safety tape from the centreline */
  dTape: number;
  rows: number;
  bank: number;
  bankFrom: number;
  bankTo: number;
  spacing: number;
}

interface Seg {
  t: 'S' | 'L' | 'R';
  len: number;
  r: number;
  a: number;
  ph: number;
  tag?: string;
  free?: boolean;
}

const S = (len: number, ph: number, tag?: string, free?: boolean): Seg => ({ t: 'S', len, r: 0, a: 0, ph, tag, free });
const L = (r: number, a: number, ph: number, tag?: string): Seg => ({ t: 'L', len: 0, r, a, ph, tag });
const R = (r: number, a: number, ph: number, tag?: string): Seg => ({ t: 'R', len: 0, r, a, ph, tag });

// The stage, phase by phase. Angles in degrees, lengths in metres.
const LAYOUT: Seg[] = [
  // PHASE 01 — forest approach
  S(70, PH_FOREST),
  L(240, 12, PH_FOREST),
  S(35, PH_FOREST),
  R(150, 20, PH_FOREST, 'kinkR'),
  S(30, PH_FOREST),
  L(130, 24, PH_FOREST, 'kinkL'),
  S(70, PH_FOREST),
  R(220, 16, PH_FOREST),
  S(150, PH_FOREST, 'A', true),
  // PHASE 02 — high-speed open countryside
  L(280, 30, PH_FAST),
  S(45, PH_FAST),
  R(260, 34, PH_FAST),
  S(200, PH_FAST, 'crest'),
  L(200, 40, PH_FAST),
  S(70, PH_FAST),
  R(240, 28, PH_FAST),
  S(70, PH_FAST, 'fast2'),
  L(170, 82, PH_FAST, 'eastSweep'),
  // PHASE 03 — technical forest corners
  S(50, PH_TECH, 'tech0'),
  R(30, 88, PH_TECH, 'techR'),
  S(45, PH_TECH),
  L(32, 92, PH_TECH, 'techL'),
  S(80, PH_TECH),
  L(110, 28, PH_TECH),
  S(40, PH_TECH),
  R(45, 58, PH_TECH, 'techR2'),
  S(70, PH_TECH),
  // PHASE 04 — iconic jump
  L(260, 26, PH_JUMP),
  S(320, PH_JUMP, 'jump'),
  L(110, 90, PH_JUMP, 'nwCorner'),
  // PHASE 05 — spectator section
  S(280, PH_SPEC, 'spec0'),
  R(42, 62, PH_SPEC, 'specR'),
  S(100, PH_SPEC),
  L(48, 62, PH_SPEC, 'specL'),
  S(310, PH_SPEC, 'spec3'),
  // PHASE 06 — high-speed gravel slide
  R(190, 50, PH_SLIDE),
  S(90, PH_SLIDE),
  L(150, 75, PH_SLIDE, 'slideL'),
  S(225, PH_SLIDE, 'slideS'),
  R(200, 40, PH_SLIDE, 'slideR'),
  S(275, PH_SLIDE),
  L(165, 105, PH_SLIDE, 'westCorner'),
  // PHASE 07 — forest descent
  S(80, PH_DESCENT),
  L(120, 35, PH_DESCENT),
  S(50, PH_DESCENT),
  R(40, 70, PH_DESCENT, 'descR'),
  S(60, PH_DESCENT),
  L(70, 55, PH_DESCENT),
  S(100, PH_DESCENT, 'desc1'),
  R(160, 30, PH_DESCENT),
  S(60, PH_DESCENT),
  L(90, 50, PH_DESCENT),
  S(70, PH_DESCENT, 'desc2'),
  R(120, 40, PH_DESCENT),
  // PHASE 08 — stage continuation
  S(100, PH_LINK, 'B', true),
  L(180, 40, PH_LINK),
  S(60, PH_LINK),
  R(200, 30, PH_LINK),
  S(60, PH_LINK),
  L(110, 80, PH_LINK, 'swCorner'),
];

export interface PlayPath {
  name: string;
  half: number;
  surf: number;
  pts: [number, number][];
  samples: [number, number][];
}

/** bumps in the playground's dirt field: u, v, radius, height */
const PLAY_MOUNDS: [number, number, number, number][] = [
  [230, 130, 14, 1.6],
  [300, 170, 16, 2.0],
  [260, 185, 12, 1.3],
  [310, 120, 13, 1.5],
];

function samplePath(pts: [number, number][], step: number): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  const get = (i: number): [number, number] => pts[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
    const k = Math.max(1, Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  out.push(pts[n - 1]);
  return out;
}

const segLen = (sg: Seg): number => (sg.t === 'S' ? sg.len : (sg.r * sg.a * Math.PI) / 180);

const HASH_CELL = 16;
const COARSE_CELL = 32;
const FIELD_CELL = 16;

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function hexLin(hex: number): [number, number, number] {
  return [srgbToLinear(((hex >> 16) & 255) / 255), srgbToLinear(((hex >> 8) & 255) / 255), srgbToLinear((hex & 255) / 255)];
}

const bump = (e: number, a: number, b: number, c: number): number => smoothstep(a, b, e) * (1 - smoothstep(b, c, e));

export class Stage {
  readonly n: number;
  readonly length: number;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly nx: Float32Array;
  readonly nz: Float32Array;
  readonly kappa: Float32Array;
  readonly bank: Float32Array;
  readonly half: Float32Array;
  readonly open: Float32Array;
  readonly grade: Float32Array;
  readonly ySmooth: Float32Array;
  readonly phase: Uint8Array;
  readonly phaseStart: number[] = [];
  readonly phaseEnd: number[] = [];
  readonly crests: Crest[] = [];
  readonly zones: CrowdZone[] = [];
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly startS = 30;
  /** rally playground: a flat pad with ramps, banked turns, hills and a network of paths */
  readonly play = { x: 1050, z: -900, hx: 430, hz: 270, level: 0 };
  /** asset gallery: a flat lawn where every asset is lined up */
  readonly gallery = { x: 1050, z: -1330, hx: 95, hz: 60, level: 0 };
  /** playground paths in local coordinates (u east, v north of the centre) */
  readonly playPaths: PlayPath[] = [];
  private readonly playSamples: { u: number; v: number; half: number; surf: number }[] = [];
  /** lake beside the fast section (centre, radii, water level) */
  readonly lake = { x: 0, z: 0, rx: 130, rz: 85, level: 0 };
  /** named segment positions (segment start s and length) */
  readonly tagS: Record<string, number> = {};
  readonly tagLen: Record<string, number> = {};
  readonly seed: number;

  // crowd banks (per road sample, per side)
  private readonly bankL: Float32Array;
  private readonly bankR: Float32Array;
  private readonly bankFrom: Float32Array;
  private readonly bankTo: Float32Array;
  /** lateral extent (from centreline) that must stay clear of trees, per side */
  readonly clearL: Float32Array;
  readonly clearR: Float32Array;

  // spatial acceleration
  private hashMinX = 0;
  private hashMinZ = 0;
  private hashW = 0;
  private hashH = 0;
  private cellHead!: Int32Array;
  private cellItems!: Int32Array;
  private coarseMinX = 0;
  private coarseMinZ = 0;
  private coarseW = 0;
  private coarseH = 0;
  private coarseIdx!: Int32Array;
  private fieldMinX = 0;
  private fieldMinZ = 0;
  private fieldW = 0;
  private fieldH = 0;
  private fieldBase!: Float32Array;
  private fieldOpen!: Float32Array;
  private readonly inner: { minX: number; maxX: number; minZ: number; maxZ: number };

  private readonly q: Nearest = { i: 0, s: 0, d: 0, dist: 0 };

  private readonly pal = {
    grassA: hexLin(0x86a646),
    grassB: hexLin(0xa6bb55),
    grassC: hexLin(0xbcc267),
    grassD: hexLin(0x6c963f),
    forestA: hexLin(0x4a6634),
    forestB: hexLin(0x5d7441),
    forestC: hexLin(0x6a5d3d),
    forestD: hexLin(0x3d5830),
    dust: hexLin(0xc2ad80),
    straw: hexLin(0xc7bd6e),
    sand: hexLin(0xb9ab7c),
    crop: hexLin(0x5c8a3a),
    rape: hexLin(0xd6cc48),
  };

  constructor(seed = 20260, roadWidthScale = 1) {
    this.seed = seed;
    const wScale = clamp(roadWidthScale, 0.28, 1.0);
    const segs = LAYOUT.map((s) => ({ ...s }));
    const freeA = segs.find((s) => s.tag === 'A')!;
    const freeB = segs.find((s) => s.tag === 'B')!;

    // ---- 1. centreline: curvature profile -> smoothing -> integration, closed by solving two free straights
    const totalLen = (a: number, b: number): number => {
      let t = 0;
      for (const sg of segs) t += sg.t === 'S' ? (sg.tag === 'A' ? a : sg.tag === 'B' ? b : sg.len) : segLen(sg);
      return t;
    };
    let n = Math.ceil(totalLen(150, 100));

    const rawKappa = (a: number, b: number): Float32Array => {
      freeA.len = a;
      freeB.len = b;
      const k = new Float32Array(n);
      let s = 0;
      for (const sg of segs) {
        const len = segLen(sg);
        const val = sg.t === 'S' ? 0 : (sg.t === 'L' ? 1 : -1) / sg.r;
        const i0 = Math.floor(s);
        const i1 = Math.min(n, Math.ceil(s + len));
        for (let i = i0; i < i1; i++) {
          const ov = Math.min(i + 1, s + len) - Math.max(i, s);
          if (ov > 0) k[i] += val * ov;
        }
        s += len;
      }
      return k;
    };
    const integrate = (k: Float32Array): { x: Float64Array; z: Float64Array; th: Float64Array } => {
      const x = new Float64Array(n + 1);
      const z = new Float64Array(n + 1);
      const th = new Float64Array(n + 1);
      let h = 0;
      let px = 0;
      let pz = 0;
      for (let i = 0; i < n; i++) {
        th[i] = h;
        x[i] = px;
        z[i] = pz;
        const mid = h + k[i] * 0.5;
        px += Math.cos(mid);
        pz += Math.sin(mid);
        h += k[i];
      }
      th[n] = h;
      x[n] = px;
      z[n] = pz;
      return { x, z, th };
    };

    // headings of the two free straights
    let hA = 0;
    let hB = 0;
    {
      let h = 0;
      for (const sg of segs) {
        if (sg.tag === 'A') hA = h;
        if (sg.tag === 'B') hB = h;
        h += sg.t === 'S' ? 0 : (sg.t === 'L' ? 1 : -1) * ((sg.a * Math.PI) / 180);
      }
    }
    let a = 150;
    let b = 100;
    let smoothed: Float32Array = new Float32Array(0);
    let path: { x: Float64Array; z: Float64Array; th: Float64Array } = { x: new Float64Array(0), z: new Float64Array(0), th: new Float64Array(0) };
    for (let it = 0; it < 24; it++) {
      n = Math.ceil(totalLen(a, b));
      smoothed = boxFilterCircular(rawKappa(a, b), 6, 2);
      path = integrate(smoothed);
      const ex = path.x[n];
      const ez = path.z[n];
      if (Math.hypot(ex, ez) < 0.01) break;
      const det = Math.cos(hA) * Math.sin(hB) - Math.sin(hA) * Math.cos(hB);
      const da = (-ex * Math.sin(hB) + ez * Math.cos(hB)) / det;
      const db = (-Math.cos(hA) * ez + Math.sin(hA) * ex) / det;
      a += da;
      b += db;
    }
    n = Math.ceil(totalLen(a, b));
    smoothed = boxFilterCircular(rawKappa(a, b), 6, 2);
    path = integrate(smoothed);
    // distribute the sub-metre residual so the loop is watertight
    {
      const ex = path.x[n];
      const ez = path.z[n];
      for (let i = 0; i <= n; i++) {
        path.x[i] -= (ex * i) / n;
        path.z[i] -= (ez * i) / n;
      }
    }
    this.n = n;
    this.length = n;
    this.freeLengths = [a, b];

    // segment start positions and phases
    const tagS = this.tagS;
    const tagLen = this.tagLen;
    {
      let s = 0;
      for (const sg of segs) {
        if (sg.tag) {
          tagS[sg.tag] = s;
          tagLen[sg.tag] = segLen(sg);
        }
        if (this.phaseStart[sg.ph] === undefined) this.phaseStart[sg.ph] = s;
        this.phaseEnd[sg.ph] = s + segLen(sg);
        s += segLen(sg);
      }
    }

    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.kappa = new Float32Array(n);
    this.phase = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      this.px[i] = path.x[i];
      this.pz[i] = -path.z[i];
      this.kappa[i] = smoothed[i];
      for (let p = 0; p < 8; p++) if (i >= this.phaseStart[p] && i < this.phaseEnd[p]) this.phase[i] = p;
    }
    this.tx = new Float32Array(n);
    this.tz = new Float32Array(n);
    this.nx = new Float32Array(n);
    this.nz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a0 = (i + n - 1) % n;
      const b0 = (i + 1) % n;
      let dx = this.px[b0] - this.px[a0];
      let dz = this.pz[b0] - this.pz[a0];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      this.tx[i] = dx;
      this.tz[i] = dz;
      this.nx[i] = dz; // left normal
      this.nz[i] = -dx;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, this.px[i]);
      maxX = Math.max(maxX, this.px[i]);
      minZ = Math.min(minZ, this.pz[i]);
      maxZ = Math.max(maxZ, this.pz[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
    this.inner = { minX: minX - 200, maxX: maxX + 200, minZ: minZ - 200, maxZ: maxZ + 200 };

    // ---- 2. elevation profile
    const K = (ph: number, frac: number): number => lerp(this.phaseStart[ph], this.phaseEnd[ph], frac);
    const baseKeys: [number, number][] = [
      [K(PH_FOREST, 0), 0.01],
      [K(PH_FOREST, 0.5), 0.03],
      [K(PH_FOREST, 1), 0.015],
      [K(PH_FAST, 0.12), -0.005],
      [K(PH_FAST, 0.3), 0.02],
      [K(PH_FAST, 0.5), -0.015],
      [K(PH_FAST, 0.72), 0.03],
      [K(PH_FAST, 0.88), -0.02],
      [K(PH_FAST, 1), 0.0],
      [K(PH_TECH, 0.3), 0.03],
      [K(PH_TECH, 0.65), 0.05],
      [K(PH_TECH, 1), 0.02],
      [K(PH_JUMP, 0.25), 0.02],
      [K(PH_JUMP, 0.62), 0.0],
      [K(PH_JUMP, 1), -0.015],
      [K(PH_SPEC, 0.3), -0.03],
      [K(PH_SPEC, 0.7), -0.035],
      [K(PH_SPEC, 1), -0.015],
      [K(PH_SLIDE, 0.3), -0.045],
      [K(PH_SLIDE, 0.6), -0.03],
      [K(PH_SLIDE, 1), -0.02],
      [K(PH_DESCENT, 0.25), -0.06],
      [K(PH_DESCENT, 0.6), -0.055],
      [K(PH_DESCENT, 1), -0.02],
      [K(PH_LINK, 0.3), 0.02],
      [K(PH_LINK, 0.65), 0.045],
      [K(PH_LINK, 1), 0.01],
    ];
    const baseGradeAt = (s: number): number => {
      const ss = ((s % n) + n) % n;
      for (let i = 0; i < baseKeys.length; i++) {
        const k0 = baseKeys[i];
        const k1 = baseKeys[(i + 1) % baseKeys.length];
        const s0 = k0[0];
        const s1 = i + 1 < baseKeys.length ? k1[0] : k1[0] + n;
        const q = ss < s0 ? ss + n : ss;
        if (q >= s0 && q <= s1) return lerp(k0[1], k1[1], (q - s0) / (s1 - s0));
      }
      return 0;
    };

    const crestDefs: Crest[] = [
      { s: tagS.crest + 0.45 * tagLen.crest, kind: 'medium', name: 'Countryside Crest', up: 0.055, down: -0.055, len: 9, land: 70, approach: 60 },
      { s: tagS.fast2 + 0.5 * tagLen.fast2, kind: 'gentle', name: 'Blind Rise', up: 0.03, down: -0.03, len: 24, land: 40, approach: 40 },
      { s: tagS.jump + 0.38 * tagLen.jump, kind: 'big', name: 'Ouninpohja Jump', up: 0.09, down: -0.08, len: 9.5, land: 95, approach: 80 },
      { s: tagS.jump + 0.84 * tagLen.jump, kind: 'small', name: 'Second Crest', up: 0.035, down: -0.045, len: 12, land: 40, approach: 30 },
      { s: tagS.spec3 + 0.5 * tagLen.spec3, kind: 'medium', name: 'Spectator Crest', up: 0.045, down: -0.05, len: 10, land: 50, approach: 45 },
      { s: tagS.desc1 + 0.4 * tagLen.desc1, kind: 'small', name: 'Forest Yump', up: 0.05, down: -0.06, len: 10, land: 40, approach: 35 },
      { s: tagS.desc2 + 0.5 * tagLen.desc2, kind: 'small', name: 'Descent Yump', up: 0.04, down: -0.055, len: 11, land: 35, approach: 30 },
      { s: tagS.tech0 + 0.5 * tagLen.tech0, kind: 'gentle', name: 'Blind Crest', up: 0.03, down: -0.02, len: 16, land: 20, approach: 25 },
      // rhythm section: three quick bumps in a row on the fast straight
      { s: tagS.slideS + 0.28 * tagLen.slideS, kind: 'small', name: 'Rhythm Bump', up: 0.035, down: -0.035, len: 6, land: 8, approach: 18 },
      { s: tagS.slideS + 0.46 * tagLen.slideS, kind: 'small', name: 'Rhythm Bump', up: 0.035, down: -0.035, len: 6, land: 8, approach: 18 },
      { s: tagS.slideS + 0.64 * tagLen.slideS, kind: 'small', name: 'Rhythm Bump', up: 0.035, down: -0.035, len: 6, land: 8, approach: 18 },
    ];
    this.crests.push(...crestDefs);

    const keys: [number, number][] = baseKeys.map((k) => [k[0], k[1]]);
    for (const c of crestDefs) {
      const sUp = c.s - c.approach;
      const sC0 = c.s - c.len / 2;
      const sC1 = c.s + c.len / 2;
      const sEnd = sC1 + c.land;
      keys.push([sUp, baseGradeAt(sUp)]);
      keys.push([sUp + 16, c.up]);
      keys.push([sC0, c.up]);
      keys.push([sC1, c.down]);
      keys.push([sEnd, c.down]);
      keys.push([sEnd + 18, baseGradeAt(sEnd + 18)]);
    }
    keys.sort((p, q) => p[0] - q[0]);
    const gradeRaw = new Float32Array(n);
    {
      let ki = 0;
      for (let i = 0; i < n; i++) {
        while (ki < keys.length - 1 && keys[ki + 1][0] <= i) ki++;
        const k0 = keys[ki];
        const k1 = ki + 1 < keys.length ? keys[ki + 1] : [keys[0][0] + n, keys[0][1]];
        gradeRaw[i] = lerp(k0[1], k1[1], saturate((i - k0[0]) / Math.max(1e-6, k1[0] - k0[0])));
      }
    }
    const gradeS = boxFilterCircular(gradeRaw, 3, 2);
    const pyRaw = new Float32Array(n);
    {
      let y = 0;
      let minY = Infinity;
      for (let i = 0; i < n; i++) {
        pyRaw[i] = y;
        y += gradeS[i];
        minY = Math.min(minY, pyRaw[i]);
      }
      // close the loop vertically: remove the mean grade, then lift so the lowest point is y = 0
      const mean = y / n;
      for (let i = 0; i < n; i++) pyRaw[i] = pyRaw[i] - mean * i - minY;
    }
    this.py = pyRaw;
    this.ySmooth = boxFilterCircular(pyRaw, 80, 2);
    this.grade = new Float32Array(n);
    for (let i = 0; i < n; i++) this.grade[i] = (pyRaw[(i + 1) % n] - pyRaw[(i + n - 1) % n]) * 0.5;

    // ---- 3. openness (forest vs open countryside) along the road
    const openKeys: [number, number][] = [
      [K(PH_FOREST, 0), 0],
      [K(PH_FOREST, 1), 0],
      [K(PH_FAST, 0.05), 1],
      [K(PH_FAST, 0.92), 1],
      [K(PH_FAST, 1), 0.25],
      [K(PH_TECH, 0.06), 0],
      [K(PH_TECH, 0.93), 0],
      [K(PH_JUMP, 0.1), 0.1],
      [K(PH_JUMP, 0.22), 1],
      [K(PH_JUMP, 0.8), 1],
      [K(PH_JUMP, 0.92), 0.5],
      [K(PH_JUMP, 1), 0.6],
      [K(PH_SPEC, 0.1), 1],
      [K(PH_SPEC, 1), 1],
      [K(PH_SLIDE, 0), 1],
      [K(PH_SLIDE, 0.88), 1],
      [K(PH_SLIDE, 1), 0.3],
      [K(PH_DESCENT, 0.06), 0],
      [K(PH_DESCENT, 1), 0],
      [K(PH_LINK, 0), 0],
      [K(PH_LINK, 1), 0],
    ];
    const openRaw = new Float32Array(n);
    {
      let ki = 0;
      for (let i = 0; i < n; i++) {
        while (ki < openKeys.length - 1 && openKeys[ki + 1][0] <= i) ki++;
        const k0 = openKeys[ki];
        const k1 = ki + 1 < openKeys.length ? openKeys[ki + 1] : [openKeys[0][0] + n, openKeys[0][1]];
        openRaw[i] = lerp(k0[1], k1[1], saturate((i - k0[0]) / Math.max(1e-6, k1[0] - k0[0])));
      }
    }
    this.open = boxFilterCircular(openRaw, 25, 1);

    this.half = new Float32Array(n);
    {
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let w = lerp(2.75, 3.45, this.open[i]);
        if (this.phase[i] === PH_JUMP || this.phase[i] === PH_SPEC) w += 0.2;
        raw[i] = w * wScale;
      }
      this.half.set(boxFilterCircular(raw, 20, 1));
    }

    this.bank = new Float32Array(n);
    {
      const raw = new Float32Array(n);
      for (let i = 0; i < n; i++) raw[i] = clamp(this.kappa[i] * 3.2, -0.065, 0.065);
      this.bank.set(boxFilterCircular(raw, 15, 1));
    }

    // ---- 4. spectator areas
    const big = crestDefs.find((c) => c.kind === 'big')!;
    const med = crestDefs[0];
    this.zones.push(
      { name: 'Ouninpohja Jump', s0: big.s - 85, s1: big.s + 105, side: 0, dTape: 3.9 + 7.5, rows: 5, bank: 2.2, bankFrom: 3.9 + 5.5, bankTo: 3.9 + 15, spacing: 0.62 },
      { name: 'Spectator Junction', s0: tagS.specR - 22, s1: tagS.specR + 78, side: 1, dTape: 3.7 + 6.5, rows: 9, bank: 2.6, bankFrom: 3.7 + 5, bankTo: 3.7 + 15, spacing: 0.6 },
      { name: 'Spectator Bend', s0: tagS.specL - 22, s1: tagS.specL + 84, side: -1, dTape: 3.7 + 6.5, rows: 8, bank: 2.2, bankFrom: 3.7 + 5, bankTo: 3.7 + 14, spacing: 0.62 },
      { name: 'Spectator Straight', s0: tagS.spec0 + 40, s1: tagS.spec0 + 210, side: -1, dTape: 3.7 + 7, rows: 3, bank: 0.8, bankFrom: 3.7 + 5, bankTo: 3.7 + 12, spacing: 0.7 },
      { name: 'Countryside Crest', s0: med.s - 55, s1: med.s + 75, side: 0, dTape: 3.5 + 7, rows: 3, bank: 1.4, bankFrom: 3.5 + 5.5, bankTo: 3.5 + 14, spacing: 0.66 },
      { name: 'Slide Sweeper', s0: tagS.slideL + 20, s1: tagS.slideL + 150, side: -1, dTape: 3.5 + 7.5, rows: 3, bank: 1.6, bankFrom: 3.5 + 5.5, bankTo: 3.5 + 14, spacing: 0.7 },
      { name: 'Slide Exit', s0: tagS.slideR + 10, s1: tagS.slideR + 110, side: 1, dTape: 3.5 + 7.5, rows: 2, bank: 1.2, bankFrom: 3.5 + 5.5, bankTo: 3.5 + 13, spacing: 0.72 },
      { name: 'Technical Bend', s0: tagS.techR - 12, s1: tagS.techR + 58, side: 1, dTape: 2.8 + 5.2, rows: 3, bank: 1.0, bankFrom: 2.8 + 4, bankTo: 2.8 + 10, spacing: 0.7 },
      { name: 'Forest Yump', s0: tagS.desc1 + 15, s1: tagS.desc1 + 75, side: 0, dTape: 2.8 + 5.5, rows: 2, bank: 0.8, bankFrom: 2.8 + 4.5, bankTo: 2.8 + 10, spacing: 0.75 },
      { name: 'Final Corner', s0: tagS.swCorner - 5, s1: tagS.swCorner + 120, side: -1, dTape: 2.8 + 5.5, rows: 3, bank: 1.2, bankFrom: 2.8 + 4.5, bankTo: 2.8 + 11, spacing: 0.7 },
    );

    this.bankL = new Float32Array(n);
    this.bankR = new Float32Array(n);
    this.bankFrom = new Float32Array(n);
    this.bankTo = new Float32Array(n);
    this.clearL = new Float32Array(n);
    this.clearR = new Float32Array(n);
    for (const z of this.zones) {
      for (let i = 0; i < n; i++) {
        const f = smoothstep(z.s0 - 28, z.s0, i) * (1 - smoothstep(z.s1, z.s1 + 28, i));
        if (f <= 0) continue;
        const clear = z.dTape + z.rows * z.spacing + 5;
        if (z.side >= 0) {
          this.bankL[i] = Math.max(this.bankL[i], z.bank * f);
          this.clearL[i] = Math.max(this.clearL[i], clear);
        }
        if (z.side <= 0) {
          this.bankR[i] = Math.max(this.bankR[i], z.bank * f);
          this.clearR[i] = Math.max(this.clearR[i], clear);
        }
        if (f > 0.3) {
          this.bankFrom[i] = Math.max(this.bankFrom[i], z.bankFrom);
          this.bankTo[i] = Math.max(this.bankTo[i], z.bankTo);
        }
      }
    }

    this.buildHash();
    this.buildFields();

    // ---- lake in the open countryside, beside the fast section
    {
      const i = Math.floor(this.wrapS(this.tagS.crest + 90));
      this.lake.x = this.px[i] + this.nx[i] * 215;
      this.lake.z = this.pz[i] + this.nz[i] * 215;
      let minH = Infinity;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const x = this.lake.x + Math.cos(a) * this.lake.rx * 1.1;
        const z = this.lake.z + Math.sin(a) * this.lake.rz * 1.1;
        minH = Math.min(minH, this.bilinear(this.fieldBase, x, z) + fbm(x * 0.0091, z * 0.0091, 3, 11) * 3.4 + fbm(x * 0.029, z * 0.029, 2, 23) * 0.85);
      }
      this.lake.level = minH - 0.9;
    }

    // ---- rally playground: flat pad, paths, ramps, banked turns, hills
    {
      const P = this.play;
      P.level = this.bilinear(this.fieldBase, P.x, P.z) + fbm(P.x * 0.0091, P.z * 0.0091, 3, 11) * 3.4 + fbm(P.x * 0.029, P.z * 0.029, 2, 23) * 0.85;
      const arc = (cx: number, cy: number, r: number, a0: number, a1: number): [number, number][] => {
        const out: [number, number][] = [];
        const n = Math.max(4, Math.round(Math.abs(a1 - a0) / 12));
        for (let k = 0; k <= n; k++) {
          const a = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180;
          out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        return out;
      };
      const add = (name: string, half: number, surf: number, pts: [number, number][]): void => {
        const samples = samplePath(pts, 2);
        this.playPaths.push({ name, half, surf, pts, samples });
        for (const s of samples) this.playSamples.push({ u: s[0], v: s[1], half, surf });
      };
      add('Main straight', 5, SURF_ASPHALT, [[-80, -180], [40, -180], [180, -180], [330, -180]]);
      add('Banked turn', 5, SURF_ASPHALT, arc(330, -90, 90, -90, 90));
      add('Gravel straight', 4.5, SURF_ROAD, [[330, 0], [150, 0], [0, 0], [-250, 0]]);
      add('Hairpin', 5, SURF_ASPHALT, arc(-250, -35, 35, 90, 270));
      add('S-bends', 4.5, SURF_ROAD, [[-250, -70], [-205, -82], [-170, -128], [-125, -168], [-80, -180]]);
      add('Pad link', 4, SURF_ROAD, [[-190, 0], [-190, 75]]);
      add('Dirt hills', 5, SURF_DIRT, [[-100, 150], [0, 150], [100, 150], [200, 150]]);
      add('Dirt link', 4.5, SURF_DIRT, [[270, 0], [270, 90]]);
    }
    // ---- asset gallery lawn
    {
      const G = this.gallery;
      G.level = this.bilinear(this.fieldBase, G.x, G.z) + fbm(G.x * 0.0091, G.z * 0.0091, 3, 11) * 3.4 + fbm(G.x * 0.029, G.z * 0.029, 2, 23) * 0.85;
    }
  }

  /** solved lengths of the two closure straights (debug) */
  readonly freeLengths: [number, number];

  // ------------------------------------------------------------------ spatial acceleration

  private buildHash(): void {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const m = 80;
    this.hashMinX = minX - m;
    this.hashMinZ = minZ - m;
    this.hashW = Math.ceil((maxX - minX + 2 * m) / HASH_CELL) + 1;
    this.hashH = Math.ceil((maxZ - minZ + 2 * m) / HASH_CELL) + 1;
    const n = this.n;
    const count = new Int32Array(this.hashW * this.hashH + 1);
    const cellOf = (i: number): number => {
      const cx = clamp(Math.floor((this.px[i] - this.hashMinX) / HASH_CELL), 0, this.hashW - 1);
      const cz = clamp(Math.floor((this.pz[i] - this.hashMinZ) / HASH_CELL), 0, this.hashH - 1);
      return cz * this.hashW + cx;
    };
    for (let i = 0; i < n; i++) count[cellOf(i) + 1]++;
    for (let c = 0; c < this.hashW * this.hashH; c++) count[c + 1] += count[c];
    this.cellHead = count;
    this.cellItems = new Int32Array(n);
    const fill = count.slice(0, this.hashW * this.hashH);
    for (let i = 0; i < n; i++) {
      const c = cellOf(i);
      this.cellItems[fill[c]++] = i;
    }

    // coarse nearest-sample grid for points away from the road
    const cm = 520;
    this.coarseMinX = minX - cm;
    this.coarseMinZ = minZ - cm;
    this.coarseW = Math.ceil((maxX - minX + 2 * cm) / COARSE_CELL) + 1;
    this.coarseH = Math.ceil((maxZ - minZ + 2 * cm) / COARSE_CELL) + 1;
    this.coarseIdx = new Int32Array(this.coarseW * this.coarseH);
    for (let gz = 0; gz < this.coarseH; gz++) {
      const z = this.coarseMinZ + (gz + 0.5) * COARSE_CELL;
      for (let gx = 0; gx < this.coarseW; gx++) {
        const x = this.coarseMinX + (gx + 0.5) * COARSE_CELL;
        let best = 0;
        let bd = Infinity;
        for (let i = 0; i < n; i += 2) {
          const dx = this.px[i] - x;
          const dz = this.pz[i] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bd) {
            bd = d2;
            best = i;
          }
        }
        this.coarseIdx[gz * this.coarseW + gx] = best;
      }
    }
  }

  private buildFields(): void {
    const { minX, maxX, minZ, maxZ } = this.bounds;
    const m = 420;
    this.fieldMinX = minX - m;
    this.fieldMinZ = minZ - m;
    this.fieldW = Math.ceil((maxX - minX + 2 * m) / FIELD_CELL) + 1;
    this.fieldH = Math.ceil((maxZ - minZ + 2 * m) / FIELD_CELL) + 1;
    this.fieldBase = new Float32Array(this.fieldW * this.fieldH);
    this.fieldOpen = new Float32Array(this.fieldW * this.fieldH);
    const n = this.n;
    const step = 6;
    for (let gz = 0; gz < this.fieldH; gz++) {
      const z = this.fieldMinZ + gz * FIELD_CELL;
      for (let gx = 0; gx < this.fieldW; gx++) {
        const x = this.fieldMinX + gx * FIELD_CELL;
        let sw = 0;
        let sb = 0;
        let so = 0;
        for (let i = 0; i < n; i += step) {
          const dx = this.px[i] - x;
          const dz = this.pz[i] - z;
          const d2 = dx * dx + dz * dz + 36;
          const w = 1 / (d2 * Math.sqrt(d2));
          sw += w;
          sb += w * this.ySmooth[i];
          so += w * this.open[i];
        }
        const c = gz * this.fieldW + gx;
        this.fieldBase[c] = sb / sw;
        this.fieldOpen[c] = so / sw;
      }
    }
  }

  private bilinear(field: Float32Array, x: number, z: number): number {
    const fx = clamp((x - this.fieldMinX) / FIELD_CELL, 0, this.fieldW - 1.001);
    const fz = clamp((z - this.fieldMinZ) / FIELD_CELL, 0, this.fieldH - 1.001);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const c = iz * this.fieldW + ix;
    const a = field[c];
    const b = field[c + 1];
    const d = field[c + this.fieldW];
    const e = field[c + this.fieldW + 1];
    return lerp(lerp(a, b, tx), lerp(d, e, tx), tz);
  }

  // ------------------------------------------------------------------ queries

  wrapS(s: number): number {
    const n = this.n;
    return ((s % n) + n) % n;
  }

  /** signed shortest difference a - b along the loop */
  deltaS(a: number, b: number): number {
    const n = this.n;
    let d = (a - b) % n;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;
    return d;
  }

  phaseAt(s: number): number {
    return this.phase[Math.floor(this.wrapS(s)) % this.n];
  }

  /** Closest point on the road. The returned object is reused between calls. */
  nearest(x: number, z: number): Nearest {
    const n = this.n;
    const px = this.px;
    const pz = this.pz;
    let best = -1;
    let bestD2 = Infinity;
    const cx = Math.floor((x - this.hashMinX) / HASH_CELL);
    const cz = Math.floor((z - this.hashMinZ) / HASH_CELL);
    if (cx >= 0 && cz >= 0 && cx < this.hashW && cz < this.hashH) {
      for (let dz = -1; dz <= 1; dz++) {
        const zz = cz + dz;
        if (zz < 0 || zz >= this.hashH) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = cx + dx;
          if (xx < 0 || xx >= this.hashW) continue;
          const c = zz * this.hashW + xx;
          for (let k = this.cellHead[c]; k < this.cellHead[c + 1]; k++) {
            const i = this.cellItems[k];
            const ddx = px[i] - x;
            const ddz = pz[i] - z;
            const d2 = ddx * ddx + ddz * ddz;
            if (d2 < bestD2) {
              bestD2 = d2;
              best = i;
            }
          }
        }
      }
    }
    let lo = -3;
    let hi = 3;
    if (best < 0) {
      const gx = clamp(Math.floor((x - this.coarseMinX) / COARSE_CELL), 0, this.coarseW - 1);
      const gz = clamp(Math.floor((z - this.coarseMinZ) / COARSE_CELL), 0, this.coarseH - 1);
      best = this.coarseIdx[gz * this.coarseW + gx];
      lo = -46;
      hi = 46;
    }
    for (let k = lo; k <= hi; k++) {
      const i = (((best + k) % n) + n) % n;
      const ddx = px[i] - x;
      const ddz = pz[i] - z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }
    let segA = best;
    let segT = 0;
    let bd2 = Infinity;
    for (let k = -1; k <= 0; k++) {
      const a = (((best + k) % n) + n) % n;
      const b = (a + 1) % n;
      const ax = px[a];
      const az = pz[a];
      const bx = px[b] - ax;
      const bz = pz[b] - az;
      const t = clamp(((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz), 0, 1);
      const qx = ax + bx * t - x;
      const qz = az + bz * t - z;
      const d2 = qx * qx + qz * qz;
      if (d2 < bd2) {
        bd2 = d2;
        segA = a;
        segT = t;
      }
    }
    const b = (segA + 1) % n;
    const bx = px[b] - px[segA];
    const bz = pz[b] - pz[segA];
    const q = this.q;
    q.i = segT < 0.5 ? segA : b;
    q.s = segA + segT;
    q.d = ((x - px[segA]) * bz - (z - pz[segA]) * bx) / Math.hypot(bx, bz);
    q.dist = Math.sqrt(bd2);
    return q;
  }

  /** Interpolated road frame at arc length s. */
  frameAt(s: number, out: RoadPoint): RoadPoint {
    const n = this.n;
    const ss = ((s % n) + n) % n;
    const i = Math.floor(ss) % n;
    const j = (i + 1) % n;
    const t = ss - Math.floor(ss);
    out.x = lerp(this.px[i], this.px[j], t);
    out.y = lerp(this.py[i], this.py[j], t);
    out.z = lerp(this.pz[i], this.pz[j], t);
    let tx = lerp(this.tx[i], this.tx[j], t);
    let tz = lerp(this.tz[i], this.tz[j], t);
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    out.tx = tx;
    out.tz = tz;
    out.nx = tz;
    out.nz = -tx;
    out.kappa = lerp(this.kappa[i], this.kappa[j], t);
    out.half = lerp(this.half[i], this.half[j], t);
    out.open = lerp(this.open[i], this.open[j], t);
    out.bank = lerp(this.bank[i], this.bank[j], t);
    out.grade = lerp(this.grade[i], this.grade[j], t);
    out.phase = this.phase[i];
    return out;
  }

  /** World position at arc length s, lateral offset d (+ left). y is the road surface. */
  pointAt(s: number, d: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const f = this.frameAt(s, this.tmpFrame);
    const hw = f.half;
    out.x = f.x + f.nx * d;
    out.z = f.z + f.nz * d;
    out.y = f.y - f.bank * d - 0.035 * (d / hw) * (d / hw);
    return out;
  }
  private readonly tmpFrame: RoadPoint = { x: 0, y: 0, z: 0, tx: 1, tz: 0, nx: 0, nz: -1, kappa: 0, half: 3, open: 0, bank: 0, grade: 0, phase: 0 };

  /** Openness (0 dense forest .. 1 open countryside) at a world position. */
  openAt(x: number, z: number): number {
    const f = this.fieldOpenAt(x, z);
    const q = this.nearest(x, z);
    if (q.dist >= 60) return f;
    return lerp(this.open[q.i], f, smoothstep(20, 60, q.dist));
  }

  private fieldOpenAt(x: number, z: number): number {
    return this.bilinear(this.fieldOpen, x, z);
  }

  /** 0..1 forest density mask, shared by vegetation placement and ground colouring. */
  forestMaskFrom(o: number, x: number, z: number): number {
    const n = fbm(x * 0.0058, z * 0.0058, 3, 5);
    const base = smoothstep(0.38, 0.6, 0.5 + (0.5 - o) * 1.7 + n * 0.42);
    if (base <= 0) return 0;
    const clearing = smoothstep(0.5, 0.68, fbm(x * 0.0105, z * 0.0105, 2, 9));
    return base * (1 - 0.92 * clearing * base);
  }

  forestMaskWithQuery(q: Nearest, x: number, z: number): number {
    const f = this.fieldOpenAt(x, z);
    const o = q.dist >= 60 ? f : lerp(this.open[q.i], f, smoothstep(20, 60, q.dist));
    return this.forestMaskFrom(o, x, z);
  }

  forestMask(x: number, z: number): number {
    return this.forestMaskFrom(this.openAt(x, z), x, z);
  }

  private vergeProfile(e: number, open: number): number {
    if (e <= 0) return 0;
    const forest = -0.28 * bump(e, 0.3, 1.8, 3.6) + 0.36 * smoothstep(3.0, 9.5, e);
    const field = -0.14 * bump(e, 0.6, 2.2, 4.2);
    return lerp(forest, field, open);
  }

  private edgeRise(x: number, z: number): number {
    const r = this.inner;
    const dx = Math.max(r.minX - x, 0, x - r.maxX);
    const dz = Math.max(r.minZ - z, 0, z - r.maxZ);
    const e = Math.hypot(dx, dz);
    if (e <= 0) return 0;
    const near = smoothstep(0, 900, e) * (24 + 30 * (0.5 + 0.5 * fbm(x * 0.0024, z * 0.0024, 2, 77)));
    const far = smoothstep(700, 2600, e) * (55 + 90 * (0.5 + 0.5 * fbm(x * 0.0011, z * 0.0011, 3, 91)));
    return near + far;
  }

  /** distance to the centreline and local road half-width from the most recent heightAt() call */
  lastDist = 0;
  lastHalf = 3;

  /** Terrain height using a precomputed Nearest result (does not invoke nearest()). */
  heightAtWithQuery(x: number, z: number, q: Nearest): number {
    this.lastDist = q.dist;
    this.lastHalf = this.half[q.i];
    const n1 = fbm(x * 0.0091, z * 0.0091, 3, 11) * 3.4;
    const n2 = fbm(x * 0.029, z * 0.029, 2, 23) * 0.85;
    const base = this.bilinear(this.fieldBase, x, z);
    let h = base + n1 + n2 + this.edgeRise(x, z);
    if (q.dist < 110) {
      const n = this.n;
      const i = q.i;
      const frac = q.s - i;
      const j = frac >= 0 ? (i + 1) % n : (i + n - 1) % n;
      const af = Math.abs(frac);
      const hw = lerp(this.half[i], this.half[j], af);
      const yc = lerp(this.py[i], this.py[j], af);
      const bank = lerp(this.bank[i], this.bank[j], af);
      const ad = q.dist;
      const open = this.open[i];
      const yRoad = yc - bank * q.d - 0.035 * (q.d / hw) * (q.d / hw);
      const ys = lerp(this.ySmooth[i], this.ySmooth[j], af);
      const ridge = (yc - ys) * Math.exp(-(ad * ad) / 900);
      const fade = smoothstep(hw + 3, hw + 55, ad);
      const nat = base + ridge + (n1 + n2) * fade;
      const cor = yRoad + this.vergeProfile(ad - hw, open);
      const kap = Math.abs(this.kappa[i]);
      let wb = 46;
      if (q.d * this.kappa[i] > 0 && kap > 1e-4) wb = Math.min(46, 0.72 / kap);
      h = lerp(cor, nat, smoothstep(hw + 4.5, hw + 4.5 + wb, ad));
      const bh = q.d >= 0 ? this.bankL[i] : this.bankR[i];
      if (bh > 0) h += bh * smoothstep(this.bankFrom[i], this.bankTo[i], ad - hw);
    }
    h = this.applyPlayground(x, z, h);
    h = this.applyGallery(x, z, h);
    return this.applyLake(x, z, h);
  }

  /** Terrain height (road surface, verges, banks, fields, forest floor, distant hills). */
  heightAt(x: number, z: number): number {
    return this.heightAtWithQuery(x, z, this.nearest(x, z));
  }

  private applyGallery(x: number, z: number, h: number): number {
    const G = this.gallery;
    const d = Math.hypot(Math.max(Math.abs(x - G.x) - G.hx, 0), Math.max(Math.abs(z - G.z) - G.hz, 0));
    if (d > 60) return h;
    return lerp(h, G.level, 1 - smoothstep(0, 60, d));
  }

  private applyPlayground(x: number, z: number, h: number): number {
    const P = this.play;
    const d = Math.hypot(Math.max(Math.abs(x - P.x) - P.hx, 0), Math.max(Math.abs(z - P.z) - P.hz, 0));
    if (d > 70) return h;
    return lerp(h, P.level + this.playFeatures(x - P.x, P.z - z), 1 - smoothstep(0, 70, d));
  }

  /** ramps, banks, hills and mounds of the playground, in local coordinates */
  private playFeatures(u: number, v: number): number {
    let h = 0;
    const lane = (off: number, half: number): number => 1 - smoothstep(half, half + 5, Math.abs(off));
    // gravel straight (driven westwards): kicker, tabletop, big kicker, washboard
    const onStraight = lane(v, 6.5);
    if (onStraight > 0) {
      if (u < 240 && u > 230) h += 0.9 * Math.pow((240 - u) / 10, 1.5) * onStraight;
      if (u < 140 && u > 96) h += 1.8 * Math.min(smoothstep(140, 128, u), smoothstep(96, 112, u)) * onStraight;
      if (u < 20 && u > 6) h += 3.2 * Math.pow((20 - u) / 14, 1.5) * onStraight;
      if (u < -110 && u > -200) h += 0.07 * Math.sin(u * 2.4) * onStraight * smoothstep(-110, -120, u) * smoothstep(-200, -190, u);
    }
    // banked 180
    {
      const d = Math.hypot(u - 330, v + 90);
      if (d > 80 && d < 110 && u > 318) h += 5.5 * smoothstep(84, 99, d) * smoothstep(318, 334, u) * (1 - smoothstep(100, 110, d));
    }
    // banked hairpin
    {
      const d = Math.hypot(u + 250, v + 35);
      if (d > 28 && d < 50 && u < -245) h += 2.2 * smoothstep(31, 42, d) * smoothstep(-245, -256, u) * (1 - smoothstep(43, 50, d));
    }
    // dirt hills with a natural kicker
    const onHills = lane(v - 150, 14);
    if (onHills > 0) {
      if (u > -70 && u < 30) {
        const s = Math.sin((Math.PI * (u + 70)) / 100);
        h += 5 * s * s * onHills;
      }
      if (u > 95 && u < 205) {
        const s = Math.sin((Math.PI * (u - 95)) / 110);
        h += 7 * s * s * onHills;
      }
      if (u < 62 && u > 48) h += 2.2 * Math.pow((62 - u) / 14, 1.5) * onHills;
    }
    for (const m of PLAY_MOUNDS) {
      const du = u - m[0];
      const dv = v - m[1];
      h += m[3] * Math.exp(-(du * du + dv * dv) / (m[2] * m[2]));
    }
    return h;
  }

  /** surface inside the playground: asphalt pad, gravel / dirt paths, grass elsewhere (-1 = outside) */
  playSurface(x: number, z: number): number {
    const P = this.play;
    const u = x - P.x;
    const v = P.z - z;
    if (Math.abs(u) > P.hx + 10 || Math.abs(v) > P.hz + 10) return -1;
    if (Math.abs(u + 190) < 75 && Math.abs(v - 150) < 75) return SURF_ASPHALT;
    if (Math.abs(u - 270) < 75 && Math.abs(v - 150) < 60) return SURF_DIRT;
    let best = SURF_GRASS;
    let bd = 0;
    for (const s of this.playSamples) {
      const d = Math.hypot(u - s.u, v - s.v) - s.half;
      if (d < bd) {
        bd = d;
        best = s.surf;
      }
    }
    return best;
  }

  /** normalised distance to the lake centre (1 = nominal shore, > 1.5 = far away) */
  lakeR(x: number, z: number): number {
    const L = this.lake;
    const dx = (x - L.x) / L.rx;
    const dz = (z - L.z) / L.rz;
    const r0 = Math.hypot(dx, dz);
    if (r0 > 1.6) return 9;
    const ang = Math.atan2(dz, dx);
    return r0 / (1 + 0.16 * Math.sin(ang * 3 + 1.1) + 0.09 * Math.sin(ang * 7 + 0.4));
  }

  private applyLake(x: number, z: number, h: number): number {
    const r = this.lakeR(x, z);
    if (r > 1.15) return h;
    return lerp(h, this.lake.level - 2.4, smoothstep(1.02, 0.55, r));
  }

  /** Surface normal by central differences. */
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }, eps = 0.3): void {
    const hx = this.heightAt(x + eps, z) - this.heightAt(x - eps, z);
    const hz = this.heightAt(x, z + eps) - this.heightAt(x, z - eps);
    const nx = -hx;
    const ny = 2 * eps;
    const nz = -hz;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l;
    out.y = ny / l;
    out.z = nz / l;
  }

  /** Surface type under a world position. */
  surfaceAt(x: number, z: number): number {
    const ps = this.playSurface(x, z);
    if (ps >= 0) return ps;
    const q = this.nearest(x, z);
    const e = q.dist - this.half[q.i];
    if (e < -0.9) return SURF_ROAD;
    if (e < 0.7) return SURF_SHOULDER;
    return this.open[q.i] > 0.5 ? SURF_GRASS : SURF_FOREST;
  }

  /** Linear RGB ground colour using precomputed Nearest result. */
  groundColorWithQuery(x: number, z: number, q: Nearest, out: number[]): void {
    const p = this.pal;
    const o = q.dist < 60 ? lerp(this.open[q.i], this.bilinear(this.fieldOpen, x, z), smoothstep(20, 60, q.dist)) : this.bilinear(this.fieldOpen, x, z);
    let fm = this.forestMaskFrom(o, x, z);
    if (q.dist > 220) fm = Math.max(fm, smoothstep(220, 520, q.dist) * 0.92);
    const n = fbm(x * 0.011, z * 0.011, 2, 41);
    const m = fbm(x * 0.047, z * 0.047, 2, 43);
    const k1 = saturate(0.5 + n * 0.9 + m * 0.35);
    const k2 = saturate(0.5 + fbm(x * 0.02, z * 0.02, 2, 47) * 1.1);
    const dry = smoothstep(0.6, 0.9, k2) * 0.6;
    const lush = smoothstep(0.6, 0.95, 1 - k2) * 0.5;
    const litter = smoothstep(0.55, 0.85, k2) * 0.55;
    const shade = lerp(1, 0.8, fm);
    const lr = this.lakeR(x, z);
    // farmland parcels: a patchwork of field colours in the open countryside
    const ph = hash2(Math.floor((x * 0.94 + z * 0.34) / 190), Math.floor((-x * 0.34 + z * 0.94) / 120), 77);
    const parcel = ph < 0.22 ? p.straw : ph < 0.45 ? p.crop : ph < 0.56 ? p.rape : null;
    const pw = parcel ? (1 - Math.min(1, fm * 2.5)) * 0.72 : 0;
    for (let c = 0; c < 3; c++) {
      let field = lerp(p.grassA[c], p.grassB[c], k1);
      field = lerp(field, p.grassC[c], dry);
      field = lerp(field, p.grassD[c], lush);
      if (parcel) field = lerp(field, parcel[c], pw);
      let forest = lerp(p.forestA[c], p.forestB[c], k1);
      forest = lerp(forest, p.forestC[c], litter);
      forest = lerp(forest, p.forestD[c], saturate(0.3 + m * 0.8) * 0.5);
      let col = lerp(field, forest, fm) * shade;
      if (q.dist < 14) {
        const hw = this.half[q.i];
        col = lerp(col, p.dust[c], smoothstep(hw + 5.5, hw + 0.2, q.dist) * lerp(0.12, 0.5, o));
      }
      if (lr < 1.14) col = lerp(col, p.sand[c], smoothstep(1.14, 0.96, lr) * 0.85);
      out[c] = col;
    }
  }

  /** Linear RGB ground colour (terrain + verges share this so the two meshes blend seamlessly). */
  groundColor(x: number, z: number, out: number[]): void {
    this.groundColorWithQuery(x, z, this.nearest(x, z), out);
  }
}
