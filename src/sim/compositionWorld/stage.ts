import * as THREE from 'three';
import { clamp, lerp, mulberry32, smoothstep } from '../ouninWorld/math';
import type { StageCrest } from '../ouninWorld/stage';

import {
  blendCompSector,
  COMP_LANDMARKS,
  COMP_SECTORS,
  COMP_V2_SECTORS,
  compSectorOfList,
  type CompLandmarkSpec,
  type CompSectorSpec,
} from './sectors';

/**
 * Closed rally circuit matching realistic-plant-scene-composition (1) & (2).zip:
 * - Starts along -Z with gentle S-curves (curviness & lateral waves inspired by comp_zip)
 * - Loops around a wide ~2400m perimeter with >340m cross-loop separation so opposite
 *   embankments/meadow skirts never intersect or overlap!
 * - In winterMode (from realistic-plant-scene-composition (2).zip), builds the 4 authored
 *   sectors (Bois de Turini, Poste de Contrôle, Balcon des Cimes, Coupe de Roche) with
 *   retaining walls, wet alpine rock cliffs, drop cliffs, plowed snow banks & road paint.
 */
const COMP_CONTROL_POINTS: [number, number][] = [
  [0, 120],
  [0, 0],
  [-12, -135],
  [18, -285],
  [-16, -445],
  [26, -610],
  [125, -755],
  [280, -830],
  [455, -805],
  [595, -695],
  [650, -535],
  [615, -365],
  [665, -200],
  [710, -25],
  [645, 155],
  [520, 290],
  [355, 345],
  [175, 315],
  [45, 225],
];

/**
 * Advance V2 Mountain Pass Route (~3.4 km Alpine Col de Turini circuit):
 * - Clean straight start [0, 130] -> [0, 0] heading North (-Z)
 * - Flowing forest S-bends (Bois de Turini)
 * - Switchback climb into a crisp left-hand Hairpin + Watchtower Plaza (Poste de Contrôle)
 *   followed by a sweeping right switchback onto the upper terrace
 * - High Balcony Cliff Pass (Balcon des Cimes) with tall ashlar retaining wall & valley overlook
 * - Striated Alpine Rock Corniche with snow-capped parapet blocks (Corniche de Pierre)
 * - Rocky canyon cut & Power Maxed descent back to the start straight (Coupe de Roche)
 */
const COMP_V2_CONTROL_POINTS: [number, number][] = [
  [0, 130],
  [0, 0],
  [-18, -145],
  [30, -295],
  [-42, -455],
  [20, -610],
  [135, -735],
  [285, -785],
  [405, -765],
  [474, -796],
  [478, -850],
  [412, -885],
  [322, -912],
  [316, -992],
  [435, -1048],
  [610, -1055],
  [775, -945],
  [885, -765],
  [915, -545],
  [875, -325],
  [790, -125],
  [685, 55],
  [555, 205],
  [395, 315],
  [215, 335],
  [75, 255],
];

export const COMP_ROAD_HALF_BASE = 4.6;
export const COMP_FENCE_D_LEFT = -(COMP_ROAD_HALF_BASE + 7.0); // zip convention (d < 0 = left cutting)
export const COMP_FENCE_STEP = 6;
export const COMP_FENCE_H = 1.7;
export const COMP_WALL_OFF_EXTRA = 2.05;
export const COMP_WALL_BAND = 0.26;

export interface CompCorner {
  s: number;
  end: number;
  dir: 1 | -1;
  severity: number;
  radius: number;
}

export interface CompBarrierRun {
  s0: number;
  s1: number;
  side: -1 | 1;
  off: number;
  style: 1 | 2 | 3 | 4;
}

export class CompositionStage {
  readonly seed = 7412;
  readonly winterMode: boolean;
  readonly advanceV2: boolean;
  readonly sectors: CompSectorSpec[];
  readonly landmarks: CompLandmarkSpec[];
  readonly n: number;
  readonly length: number;
  readonly ds: number;
  readonly roadWidthScale: number;
  readonly roadHalfWidth: number;
  readonly wallOff: number;

  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly nx: Float32Array; // +signedLeftDist = LEFT
  readonly nz: Float32Array;
  readonly hdg: Float32Array;
  readonly kappa: Float32Array;
  readonly half: Float32Array;
  readonly bank: Float32Array;
  readonly profSide: Float32Array;
  readonly profWall: Float32Array;
  readonly profKind: Float32Array;
  readonly profDrop: Float32Array;
  readonly profHill: Float32Array;
  readonly profLines: Float32Array;
  readonly corners: CompCorner[] = [];
  readonly barriers: CompBarrierRun[] = [];
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly crests: StageCrest[];

  private readonly ph: number[];
  private readonly kWave: number;
  private readonly minXCell: number;
  private readonly minZCell: number;
  private readonly cellSize = 18;
  private readonly gridW: number;
  private readonly cells = new Map<number, number[]>();

  constructor(roadWidthScale = 1, winterMode = false, advanceV2 = false) {
    const wScale = clamp(roadWidthScale, 0.35, 1.0);
    this.roadWidthScale = wScale;
    this.winterMode = winterMode;
    this.advanceV2 = winterMode && advanceV2;
    this.sectors = this.advanceV2 ? COMP_V2_SECTORS : COMP_SECTORS;
    this.roadHalfWidth = COMP_ROAD_HALF_BASE * wScale;
    this.wallOff = this.roadHalfWidth + COMP_WALL_OFF_EXTRA;

    const r = mulberry32(this.seed);
    this.ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];

    const ctrlPts = this.advanceV2 ? COMP_V2_CONTROL_POINTS : COMP_CONTROL_POINTS;
    const curve = new THREE.CatmullRomCurve3(
      ctrlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'centripetal',
    );
    curve.arcLengthDivisions = 9000;
    const totalLen = curve.getLength();
    const N = Math.max(2400, Math.round(totalLen));
    this.n = N;
    this.length = totalLen;
    this.ds = totalLen / N;
    this.kWave = (Math.PI * 2) / totalLen;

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
    this.profSide = new Float32Array(N);
    this.profWall = new Float32Array(N);
    this.profKind = new Float32Array(N);
    this.profDrop = new Float32Array(N);
    this.profHill = new Float32Array(N);
    this.profLines = new Float32Array(N);

    const pts = curve.getSpacedPoints(N);
    for (let i = 0; i < N; i++) {
      this.px[i] = pts[i].x;
      this.pz[i] = pts[i].z;
      this.half[i] = this.roadHalfWidth;
    }

    // Rotate samples so index 0 is exactly [0, 0] heading North (-Z)
    let startIdx = 0;
    let bestD2 = Infinity;
    for (let i = 0; i < N; i++) {
      const d2 = this.px[i] * this.px[i] + this.pz[i] * this.pz[i];
      if (d2 < bestD2) {
        bestD2 = d2;
        startIdx = i;
      }
    }
    if (startIdx !== 0) {
      const rotX = new Float32Array(N);
      const rotZ = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const src = (startIdx + i) % N;
        rotX[i] = this.px[src];
        rotZ[i] = this.pz[src];
      }
      this.px.set(rotX);
      this.pz.set(rotZ);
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

    // Bake sector profiles for winter stage
    for (let i = 0; i < N; i++) {
      const s = i * this.ds;
      const { a, b, t } = blendCompSector(s, totalLen, this.sectors);
      const same = a.wallSide === b.wallSide;
      this.profSide[i] = t < 0.5 ? a.wallSide : b.wallSide;
      this.profWall[i] = same
        ? lerp(a.wallH, b.wallH, t)
        : t < 0.5
          ? a.wallH * (1 - t * 2)
          : b.wallH * (t * 2 - 1);
      this.profKind[i] = t < 0.5 ? a.wallKind : b.wallKind;
      this.profDrop[i] = lerp(a.dropSide * a.dropAmt, b.dropSide * b.dropAmt, t);
      this.profHill[i] = lerp(a.hillAmt, b.hillAmt, t);
      this.profLines[i] = lerp(a.lines, b.lines, t);
    }

    // Curvature & periodic elevation
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N;
      const b = (i + 2) % N;
      let dh = this.hdg[b] - this.hdg[a];
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      this.kappa[i] = dh / (4 * this.ds);
      this.bank[i] = clamp(1.5 * this.kappa[i], -0.025, 0.025);
      this.py[i] = this.hillHeight(i * this.ds);
    }

    // Anchor V2 Watchtower compound directly at the peak curvature of the S2 left-hand hairpin
    if (this.advanceV2) {
      let hpIdx = Math.round(N * 0.305);
      let bestK = 0;
      const iStart = Math.round(N * 0.22);
      const iEnd = Math.round(N * 0.39);
      for (let i = iStart; i <= iEnd; i++) {
        // Left turn = +kappa (hdg turns from E toward N toward W -> +kappa)
        if (Math.abs(this.kappa[i]) > bestK) {
          bestK = Math.abs(this.kappa[i]);
          hpIdx = i;
        }
      }
      const hpFrac = hpIdx / N;
      const hpSide = this.kappa[hpIdx] >= 0 ? -1 : 1;
      this.landmarks = [
        { frac: hpFrac, d: hpSide * 18.0, h: 18, kind: 0 },
        { frac: (hpFrac - 0.011 + 1) % 1, d: hpSide * 25.5, h: 14, kind: 1 },
        { frac: (hpFrac + 0.022) % 1, d: -hpSide * 10.6, h: 3.1, kind: 2 },
        { frac: 0.62, d: -12.2, h: 12.0, kind: 1 },
      ];
    } else {
      this.landmarks = COMP_LANDMARKS;
    }

    this.buildCorners();
    if (this.winterMode) this.buildBarriers();

    this.crests = this.advanceV2
      ? [
          { s: Math.round(totalLen * 0.11), kind: 'small' },
          { s: Math.round(totalLen * 0.44), kind: 'medium' },
          { s: Math.round(totalLen * 0.72), kind: 'small' },
        ]
      : [
          { s: Math.round(totalLen * 0.14), kind: 'small' },
          { s: Math.round(totalLen * 0.42), kind: 'medium' },
          { s: Math.round(totalLen * 0.74), kind: 'small' },
        ];

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      if (this.px[i] < minX) minX = this.px[i];
      if (this.px[i] > maxX) maxX = this.px[i];
      if (this.pz[i] < minZ) minZ = this.pz[i];
      if (this.pz[i] > maxZ) maxZ = this.pz[i];
    }
    this.bounds = { minX: minX - 240, maxX: maxX + 240, minZ: minZ - 240, maxZ: maxZ + 240 };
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

  private buildCorners() {
    const step = 4;
    let cur: CompCorner | null = null;
    for (let s = 0; s < this.length; s += step) {
      const f = this.wrapS(s) / this.ds;
      const i0 = Math.floor(f) % this.n;
      const k = this.kappa[i0];
      const mag = Math.abs(k);
      if (mag > 0.0026) {
        const dir: 1 | -1 = k > 0 ? 1 : -1;
        const sev = Math.max(1, Math.min(6, Math.round(mag * 460)));
        if (cur && cur.dir === dir && s - cur.end < 26) {
          cur.end = s;
          if (sev > cur.severity) {
            cur.severity = sev;
            cur.radius = Math.round(1 / mag);
          }
        } else {
          if (cur) this.corners.push(cur);
          cur = { s, end: s, dir, severity: sev, radius: Math.round(1 / mag) };
        }
      }
    }
    if (cur) this.corners.push(cur);
    for (let i = this.corners.length - 1; i >= 0; i--) {
      if (this.corners[i].end - this.corners[i].s <= 10) this.corners.splice(i, 1);
    }
  }

  private buildBarriers() {
    const rh = this.roadHalfWidth;
    const count = this.sectors.length;
    for (let sIdx = 0; sIdx < count; sIdx++) {
      const spec = this.sectors[sIdx];
      const sStart = (spec.frac0 ?? sIdx / count) * this.length;
      const sEnd = (spec.frac1 ?? (sIdx + 1) / count) * this.length;
      for (const side of [-1, 1] as const) {
        const style = side < 0 ? spec.barrierL : spec.barrierR;
        if (style === 0 || style === 5) continue;
        const off =
          style === 3 || style === 4
            ? rh + 1.45
            : style === 2
              ? rh + 1.15
              : rh + 2.05;
        const runLen = this.advanceV2
          ? style === 2
            ? 240
            : style === 3 || style === 4
              ? 135
              : 155
          : style === 3 || style === 4
            ? 105
            : 145;
        const gapLen = this.advanceV2 ? (style === 2 ? 12 : 18) : 22;
        for (let s = sStart + 12; s < sEnd - 24; s += runLen + gapLen) {
          this.barriers.push({
            s0: s,
            s1: Math.min(s + runLen, sEnd - 12),
            side,
            off,
            style: style as 1 | 2 | 3 | 4,
          });
        }
      }
    }
  }

  sampleProfile(s: number): {
    sector: number;
    wallSide: number;
    wallH: number;
    wallKind: number;
    drop: number;
    hillAmt: number;
    lines: number;
  } {
    const sw = this.wrapS(s);
    const f = sw / this.ds;
    const i0 = Math.floor(f) % this.n;
    const i1 = (i0 + 1) % this.n;
    const t = f - Math.floor(f);
    return {
      sector: compSectorOfList(sw, this.length, this.sectors),
      wallSide: t < 0.5 ? this.profSide[i0] : this.profSide[i1],
      wallH: lerp(this.profWall[i0], this.profWall[i1], t),
      wallKind: t < 0.5 ? this.profKind[i0] : this.profKind[i1],
      drop: lerp(this.profDrop[i0], this.profDrop[i1], t),
      hillAmt: lerp(this.profHill[i0], this.profHill[i1], t),
      lines: lerp(this.profLines[i0], this.profLines[i1], t),
    };
  }

  wallRise(zipD: number, s: number): number {
    if (!this.winterMode) return 0;
    const p = this.sampleProfile(s);
    if (p.wallSide === 0 || p.wallH < 0.05) return 0;
    return p.wallH * smoothstep(this.wallOff - COMP_WALL_BAND, this.wallOff + COMP_WALL_BAND, zipD * p.wallSide);
  }

  private hillHeight(s: number): number {
    const p = this.ph;
    const K = this.kWave;
    if (this.advanceV2) {
      // Sustained mountain pass climb peaking across Balcon des Cimes (~55% lap), descending back cleanly to [0,0]
      const th = K * s;
      return (
        13.5 +
        14.8 * (0.5 - 0.5 * Math.cos(th - 0.32)) +
        3.2 * Math.sin(3 * th + p[1]) +
        1.5 * Math.sin(7 * th + p[2])
      );
    }
    if (this.winterMode) {
      return (
        12 +
        7.5 * Math.sin(K * 2 * s + p[0]) +
        3.8 * Math.sin(K * 5 * s + p[1]) +
        1.6 * Math.sin(K * 13 * s + p[2])
      );
    }
    return (
      10 +
      6.0 * Math.sin(K * 3 * s + p[0]) +
      3.0 * Math.sin(K * 8 * s + p[1]) +
      1.4 * Math.sin(K * 20 * s + p[2])
    );
  }

  wrapS(s: number): number {
    const L = this.length;
    return ((s % L) + L) % L;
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
      for (let i = 0; i < this.n; i += 8) {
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
      for (let k = -9; k <= 9; k++) {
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
        // +d = LEFT
        be = (rx * sz - rz * sx) / len;
      }
    }

    return { s: this.wrapS((bi + bt) * this.ds), d: be, dist: bestD, i: bi };
  }

  /**
   * Exact height profile from realistic-plant-scene-composition (1).zip:
   * - Accepts Sim's signedLeftDist (+ = left bank cutting, - = right meadow dip).
   * - Includes wheel ruts, clean shoulder berm, steep left bank (+7.4m), and right meadow dip (-1.15m).
   */
  heightAtSL(s: number, signedLeftDist: number): number {
    const sw = this.wrapS(s);
    const f = sw / this.ds;
    const i0 = Math.floor(f) % this.n;
    const i1 = (i0 + 1) % this.n;
    const t = f - Math.floor(f);
    const yc = lerp(this.py[i0], this.py[i1], t);

    // comp_zip uses d < 0 for LEFT, d > 0 for RIGHT
    const d = -signedLeftDist;
    const ad = Math.abs(d);
    const rh = this.roadHalfWidth;
    const wScale = this.roadWidthScale;
    const p = this.ph;
    const K = this.kWave;

    if (this.winterMode) {
      const drop = lerp(this.profDrop[i0], this.profDrop[i1], t);
      const hillAmt = lerp(this.profHill[i0], this.profHill[i1], t);
      const side = d > 0 ? 1 : -1;
      const falling = drop * side > 0.001;
      const off = smoothstep(rh + 0.1, rh + 1.9, ad);
      let terrain =
        1.4 * Math.sin(d * 0.045 + K * 4 * sw + p[3]) +
        0.75 * Math.sin(d * 0.11 - K * 9 * sw + p[4]);
      const reach = Math.max(0, ad - rh - 1.8);
      if (falling) {
        if (this.advanceV2) {
          terrain -= Math.abs(drop) * 0.56 * reach + 10.5 * smoothstep(24, 92, ad);
        } else {
          terrain -= Math.abs(drop) * 0.34 * reach + 6.0 * smoothstep(30, 96, ad);
        }
      } else {
        if (this.advanceV2) {
          terrain += hillAmt * 1.42 * reach + 5.2 * smoothstep(18, 70, ad);
        } else {
          terrain += hillAmt * reach + 2.4 * smoothstep(20, 70, ad);
        }
      }
      const bank = 0.5 * Math.exp(-(((ad - rh - 1.15) / 1.3) ** 2));
      const crown = -0.05 * (1 - Math.min(1, ad / rh));
      const rutCenter = 1.55 * wScale;
      const rutSig = Math.max(0.32, 0.7 * wScale);
      const track = -0.035 * Math.exp(-(((ad - rutCenter) / rutSig) ** 2));
      const wSide = t < 0.5 ? this.profSide[i0] : this.profSide[i1];
      const wH = lerp(this.profWall[i0], this.profWall[i1], t);
      const wall =
        wSide !== 0 && wH >= 0.05
          ? wH * smoothstep(this.wallOff - COMP_WALL_BAND, this.wallOff + COMP_WALL_BAND, d * wSide)
          : 0;
      return yc + terrain * off + bank + (crown + track) * (1 - off) + wall;
    }

    const off = smoothstep(rh + 0.1, rh + 2.2, ad);

    let terrain =
      2.3 * Math.sin(d * 0.031 + K * 5 * sw + p[3]) +
      1.15 * Math.sin(d * 0.072 - K * 11 * sw + p[4]);

    if (d < 0) {
      terrain +=
        (7.4 + 1.9 * Math.sin(K * 7 * sw + p[5])) * smoothstep(rh + 0.8, rh + 12.5, ad) +
        0.1 * Math.max(0, ad - rh - 12.5);
    } else {
      terrain +=
        -1.15 * smoothstep(rh + 0.4, rh + 4.5, ad) +
        0.085 * Math.max(0, ad - rh - 4.5) +
        2.0 * smoothstep(rh + 16, rh + 52, ad);
    }

    const rutCenter = 1.5 * wScale;
    const rutSigma = Math.max(0.32, 0.66 * wScale);
    const rut = -0.105 * Math.exp(-(((ad - rutCenter) / rutSigma) ** 2));
    const berm = 0.1 * Math.exp(-(((ad - rh - 0.45) / 0.55) ** 2));
    const road = rut - 0.035 * (1 - Math.min(1, ad / rh));

    return yc + (terrain + berm) * off + road * (1 - off) + 0.045 * Math.sin(d * 1.9 + sw * 1.1) * off;
  }

  heightAtWithQuery(_x: number, _z: number, q: { s: number; d: number }): number {
    return this.heightAtSL(q.s, q.d);
  }

  heightAt(x: number, z: number): number {
    const q = this.nearest(x, z);
    return this.heightAtSL(q.s, q.d);
  }
}
