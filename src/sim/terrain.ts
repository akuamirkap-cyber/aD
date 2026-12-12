import { ValueNoise, clamp, lerp, smoothstep } from "./math";
import { Track, TrackQuery, makeQuery } from "./track";

/**
 * Analytic terrain field. Rolling hills in the valley around the circuit, large mountain
 * ranges beyond. Near the circuit the ground is carved into a road bed and blended out.
 * Pure (no three.js) so physics, camera and mesh builders share exactly the same ground.
 */
export class TerrainField {
  private nA = new ValueNoise(11);
  private nB = new ValueNoise(23);
  private nC = new ValueNoise(41);
  cx = 0;
  cz = 100;
  private q = makeQuery();

  /** stage shaping: hill amplitude near the road, far mountain height, foothill height */
  hillAmp = 1;
  mountainAmp = 640;
  foothillAmp = 55;

  /** horizontal stretch matching the stage layout scale (keeps crests gentle relative to speed) */
  scale = 1;
  /** carve big lakes into the land around the stage */
  lakes = false;
  /** lake surface height (only meaningful with lakes) */
  waterLevel = -1e9;
  private nL = new ValueNoise(57);

  constructor(public track: Track | null = null, opts?: { hillAmp?: number; mountainAmp?: number; foothillAmp?: number; scale?: number; lakes?: boolean }) {
    if (opts?.scale) this.scale = opts.scale;
    if (opts?.lakes) this.lakes = true;
    if (opts?.hillAmp !== undefined) this.hillAmp = opts.hillAmp;
    if (opts?.mountainAmp !== undefined) this.mountainAmp = opts.mountainAmp;
    if (opts?.foothillAmp !== undefined) this.foothillAmp = opts.foothillAmp;
  }

  attach(track: Track) {
    this.track = track;
    this.cx = track.centerX;
    this.cz = track.centerZ;
    if (this.lakes) {
      let lo = Infinity;
      for (let i = 0; i < track.n; i++) lo = Math.min(lo, track.y[i]);
      // well below the stage: lakes sit in real depressions, never flooding the verges
      this.waterLevel = lo - 6.5;
    }
  }

  /** 0..1 mask of the big lakes (kept away from the stage centre) */
  lakeMask(x: number, z: number) {
    if (!this.lakes) return 0;
    const k = this.scale;
    const d = Math.hypot(x - this.cx, z - this.cz) / k;
    const n = this.nL.fbm(x / (950 * k) + 4.2, z / (950 * k) - 7.7, 3);
    return smoothstep(0.06, 0.24, n) * smoothstep(420, 760, d);
  }

  /** Smooth hills the road follows. */
  hills(x: number, z: number) {
    x /= this.scale;
    z /= this.scale;
    return this.hillAmp * (15 * this.nA.fbm(x / 340, z / 340, 3) + 4.5 * this.nA.fbm(x / 120 + 31, z / 120 + 7, 2));
  }

  roadElevation = (x: number, z: number) => 1.0 * this.hills(x, z) + 8;

  macro(x: number, z: number) {
    const sc = this.scale;
    const d = Math.hypot(x - this.cx, z - this.cz) / sc;
    const k = smoothstep(620, 2500, d);
    const ridge = 0.45 + 1.0 * this.nB.ridged(x / (1700 * sc) + 3.1, z / (1700 * sc) - 1.7, 4);
    const mountains = this.mountainAmp * Math.pow(k, 1.55) * ridge;
    const foothills = this.foothillAmp * smoothstep(380, 1300, d) * (0.5 + 0.5 * this.nC.fbm(x / (520 * sc), z / (520 * sc), 3));
    let h = this.hills(x, z) + 6 + foothills + mountains;
    if (this.lakes) {
      const m = this.lakeMask(x, z);
      if (m > 0) h = lerp(h, this.waterLevel - 9, m);
    }
    return h;
  }

  /** Terrain mesh height using an already-computed TrackQuery (avoids duplicate track.query calls). */
  heightWithQuery(x: number, z: number, q: TrackQuery | null, precomputedMacro?: number) {
    const m = precomputedMacro !== undefined ? precomputedMacro : this.macro(x, z);
    const tr = this.track;
    if (!tr || !q || !isFinite(q.dist)) return m;
    const edgeLimit = tr.halfWidth + tr.shoulder;
    const ae = Math.abs(q.e);
    const eClamped = clamp(q.e, -edgeLimit, edgeLimit);
    const yc = q.yc;
    const slope = 0; // lateral lean is already in crossSection through yc and slope
    const bedY = tr.crossSection(yc, tr.slope[q.i], eClamped) - 0.6 + slope;
    const w = smoothstep(0, 42, Math.max(0, ae - edgeLimit));
    return lerp(bedY, m, w);
  }

  /** Terrain mesh height (road bed carved below the road surface). */
  heightAt(x: number, z: number) {
    const m = this.macro(x, z);
    const tr = this.track;
    if (!tr) return m;
    const q: TrackQuery = tr.query(x, z, this.q);
    return this.heightWithQuery(x, z, q, m);
  }

  /** Surface that wheels / cameras ride on: asphalt+shoulder inside the road corridor, terrain elsewhere. */
  groundHeight(x: number, z: number) {
    const tr = this.track;
    if (tr) {
      const q = tr.query(x, z, this.q);
      if (isFinite(q.dist) && Math.abs(q.e) <= tr.halfWidth + tr.shoulder) return q.y;
    }
    return this.heightAt(x, z);
  }
}
