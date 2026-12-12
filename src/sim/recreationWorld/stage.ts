import * as THREE from 'three';
import type { StageCrest } from '../ouninWorld/stage';
import { clamp, fbm, lerp, smoothstep } from './textures';

/**
 * Exact 20-point closed rally circuit from realistic-plant-scene-recreation (1).zip:
 * Starts at [200, 0] heading North (-Z) into a clean 100m-radius left bend.
 * Sample arrays are rotated so index 0 is [200, 0], letting Simulation start right in the hero view!
 */
export const CONTROL_POINTS: [number, number][] = [
  [200, 100],
  [200, 0],
  [200, -70],
  [192.4, -108.3],
  [170.7, -140.7],
  [138.3, -162.4],
  [100, -170],
  [30, -174],
  [-40, -158],
  [-110, -172],
  [-175, -150],
  [-215, -95],
  [-225, -20],
  [-200, 50],
  [-215, 120],
  [-180, 190],
  [-100, 215],
  [-20, 192],
  [60, 215],
  [140, 200],
];

export const WORLD_SIZE = 900;
export const WORLD_SEGS = 320;
export const CELL = WORLD_SIZE / WORLD_SEGS;
export const HALF = WORLD_SIZE / 2;

export interface RoadHit {
  d: number;
  signedLeftDist: number;
  h: number;
  index: number;
  s: number;
}

export interface RoadSample {
  x: number;
  z: number;
  h: number;
  tx: number;
  tz: number;
}

const wrapIdx = (i: number, n: number) => ((i % n) + n) % n;

function smoothLoop(src: Float32Array, radius: number): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += src[wrapIdx(i + k, n)];
    out[i] = sum / (2 * radius + 1);
  }
  return out;
}

export function createBaseHeight() {
  return (x: number, z: number): number => {
    let h = (fbm(x / 260 + 3.1, z / 260 + 7.7, 4, 4096, 101) - 0.5) * 2 * 20;
    h += (fbm(x / 75 + 11.3, z / 75 + 1.9, 3, 4096, 202) - 0.5) * 2 * 4.5;
    h += (fbm(x / 19 + 5.5, z / 19 + 9.2, 2, 4096, 303) - 0.5) * 2 * 0.55;
    const r = Math.hypot(x, z);
    h += smoothstep(400, 1300, r) * (25 + 95 * fbm(x / 700 + 1.7, z / 700 + 4.2, 3, 4096, 404));
    // Grassy hill on the left of the start straight
    h += 22 * Math.exp(-((x - 160) ** 2 + (z + 45) ** 2) / (2 * 26 * 26));
    // Road ahead rises gently to a crest
    h += 3.2 * Math.exp(-((x - 185) ** 2 + (z + 85) ** 2) / (2 * 55 * 55));
    // Horizon mountain ring + hero peak
    const ridge = Math.pow(1 - Math.abs(2 * fbm(x / 800 + 2.3, z / 800 + 7.1, 4, 4096, 808) - 1), 1.5);
    h += smoothstep(1250, 2300, r) * (60 + 480 * ridge);
    h += 240 * Math.exp(-((x - 120) ** 2 + (z + 1700) ** 2) / (2 * 300 * 300));
    return h;
  };
}

export function roadProfile(dAbs: number, wScale = 1): number {
  const a = Math.abs(dAbs) / Math.max(0.35, wScale);
  let y = 0.05 - 0.012 * a * a;
  y -= 0.045 * Math.exp(-(((a - 1.05) / 0.45) ** 2));
  y -= 0.75 * smoothstep(3.6, 6.5, a);
  return y;
}

export class RecreationStage {
  readonly seed = 20260607;
  readonly n = 1200;
  readonly ds: number;
  readonly length: number;
  readonly roadWidthScale: number;
  readonly roadHalfWidth: number;
  readonly base: (x: number, z: number) => number;

  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly hdg: Float32Array;
  readonly kappa: Float32Array;
  readonly bank: Float32Array;
  readonly bounds = { minX: -HALF, maxX: HALF, minZ: -HALF, maxZ: HALF };
  readonly crests: StageCrest[];

  private readonly cells = new Map<number, number[]>();
  private readonly cellSize = 28;
  private readonly hitTmp: RoadHit = { d: 0, signedLeftDist: 0, h: 0, index: 0, s: 0 };

  constructor(roadWidthScale = 1) {
    const wScale = clamp(roadWidthScale, 0.35, 1.0);
    this.roadWidthScale = wScale;
    this.roadHalfWidth = 3.8 * wScale;
    this.base = createBaseHeight();

    const n = this.n;
    const curve = new THREE.CatmullRomCurve3(
      CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'centripetal',
    );
    curve.arcLengthDivisions = 6000;
    this.length = curve.getLength();
    this.ds = this.length / n;
    const pts = curve.getSpacedPoints(n);

    const rawX = new Float32Array(n);
    const rawZ = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      rawX[i] = pts[i].x;
      rawZ[i] = pts[i].z;
    }

    // Rotate so index 0 is closest to [200, 0] heading North (-Z)
    let startIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < n; i++) {
      const dx = rawX[i] - 200;
      const dz = rawZ[i] - 0;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        startIdx = i;
      }
    }

    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const src = (startIdx + i) % n;
      this.px[i] = rawX[src];
      this.pz[i] = rawZ[src];
    }

    this.tx = new Float32Array(n);
    this.tz = new Float32Array(n);
    this.hdg = new Float32Array(n);
    this.kappa = new Float32Array(n);
    this.py = new Float32Array(n);
    this.bank = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const a = wrapIdx(i - 1, n);
      const b = wrapIdx(i + 1, n);
      const dx = this.px[b] - this.px[a];
      const dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
      this.hdg[i] = Math.atan2(this.tx[i], this.tz[i]);
    }

    // Signed curvature (+ = turning left in Sim heading convention)
    const k = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = wrapIdx(i - 1, n);
      const b = wrapIdx(i + 1, n);
      let dh = this.hdg[b] - this.hdg[a];
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      k[i] = dh / (2 * this.ds);
    }
    this.kappa.set(smoothLoop(smoothLoop(k, 5), 5));

    const rawH = new Float32Array(n);
    for (let i = 0; i < n; i++) rawH[i] = this.base(this.px[i], this.pz[i]);
    this.py.set(smoothLoop(smoothLoop(rawH, 36), 36));
    for (let i = 0; i < n; i++) {
      this.bank[i] = clamp(1.5 * this.kappa[i], -0.028, 0.028);
    }

    this.crests = [
      { s: Math.round(this.length * 0.12), kind: 'medium' },
      { s: Math.round(this.length * 0.45), kind: 'small' },
      { s: Math.round(this.length * 0.78), kind: 'small' },
    ];

    for (let i = 0; i < n; i++) {
      const key = this.cellKey(Math.floor(this.px[i] / this.cellSize), Math.floor(this.pz[i] / this.cellSize));
      let list = this.cells.get(key);
      if (!list) this.cells.set(key, (list = []));
      list.push(i);
    }
  }

  private cellKey(cx: number, cz: number): number {
    return (cx + 512) * 2048 + (cz + 512);
  }

  wrapS(s: number): number {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  nearest(x: number, z: number, out: RoadHit = { d: 0, signedLeftDist: 0, h: 0, index: 0, s: 0 }): RoadHit {
    const cs = this.cellSize;
    const cx = Math.floor(x / cs);
    const cz = Math.floor(z / cs);
    const n = this.n;
    let best2 = Infinity;
    let bi = -1;
    let bt = 0;

    for (let oz = -1; oz <= 1; oz++) {
      for (let ox = -1; ox <= 1; ox++) {
        const list = this.cells.get(this.cellKey(cx + ox, cz + oz));
        if (!list) continue;
        for (let q = 0; q < list.length; q++) {
          const j = list[q];
          const j2 = (j + 1) % n;
          const sx = this.px[j2] - this.px[j];
          const sz = this.pz[j2] - this.pz[j];
          const len2 = Math.max(1e-6, sx * sx + sz * sz);
          const t = clamp(((x - this.px[j]) * sx + (z - this.pz[j]) * sz) / len2, 0, 1);
          const dx = x - (this.px[j] + sx * t);
          const dz = z - (this.pz[j] + sz * t);
          const d2 = dx * dx + dz * dz;
          if (d2 < best2) {
            best2 = d2;
            bi = j;
            bt = t;
          }
        }
      }
    }

    if (bi < 0) {
      out.d = Infinity;
      out.signedLeftDist = 0;
      out.h = 0;
      out.index = 0;
      out.s = 0;
      return out;
    }

    const j2 = (bi + 1) % n;
    const sx = this.px[j2] - this.px[bi];
    const sz = this.pz[j2] - this.pz[bi];
    const len = Math.hypot(sx, sz) || 1;
    const rx = x - (this.px[bi] + sx * bt);
    const rz = z - (this.pz[bi] + sz * bt);
    out.d = Math.sqrt(best2);
    out.signedLeftDist = (rx * sz - rz * sx) / len;
    out.index = bi + bt;
    out.s = this.wrapS(out.index * this.ds);
    out.h = this.py[bi] + (this.py[j2] - this.py[bi]) * bt;
    return out;
  }

  sample(s: number, out: RoadSample): RoadSample {
    const f = this.wrapS(s) / this.ds;
    const i = Math.floor(f) % this.n;
    const t = f - Math.floor(f);
    const j = (i + 1) % this.n;
    out.x = this.px[i] + (this.px[j] - this.px[i]) * t;
    out.z = this.pz[i] + (this.pz[j] - this.pz[i]) * t;
    out.h = this.py[i] + (this.py[j] - this.py[i]) * t;
    const tx = this.tx[i] + (this.tx[j] - this.tx[i]) * t;
    const tz = this.tz[i] + (this.tz[j] - this.tz[i]) * t;
    const l = Math.hypot(tx, tz) || 1;
    out.tx = tx / l;
    out.tz = tz / l;
    return out;
  }

  /** Terrain mesh height: carved down by -0.5m under the road mesh so coarse terrain triangles never clip up through the road. */
  terrainHeight(x: number, z: number): number {
    const nat = this.base(x, z);
    const hit = this.nearest(x, z, this.hitTmp);
    const rh = 4.6 * this.roadWidthScale;
    const outer = 26;
    if (hit.d > outer) return nat;
    const shoulder = lerp(hit.h - 0.5, hit.h + 0.12, smoothstep(rh, rh + 2.6, hit.d));
    return lerp(shoulder, nat, smoothstep(rh + 2.6, outer, hit.d));
  }

  /** Exact drivable ground height (road surface with wheel ruts on the road, carved bank/meadow outside). */
  surfaceHeightWithHit(x: number, z: number, hit: RoadHit): number {
    const nat = this.base(x, z);
    const wScale = this.roadWidthScale;
    const outer = 26;
    const rh = 4.6 * wScale;
    if (hit.d > outer) return nat;
    const shoulder = lerp(hit.h - 0.5, hit.h + 0.12, smoothstep(rh, rh + 2.6, hit.d));
    const terr = lerp(shoulder, nat, smoothstep(rh + 2.6, outer, hit.d));
    if (hit.d < 4.3 * wScale) {
      return hit.h + roadProfile(hit.d, wScale);
    }
    const blend = smoothstep(3.4 * wScale, 4.4 * wScale, hit.d);
    return lerp(hit.h + roadProfile(hit.d, wScale), terr, blend);
  }

  surfaceHeight(x: number, z: number): number {
    const hit = this.nearest(x, z, this.hitTmp);
    return this.surfaceHeightWithHit(x, z, hit);
  }
}
