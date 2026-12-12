import * as THREE from 'three';
import { clamp, smoothstep, wrapAngle } from '../math';
import type { StageTheme } from '../theme';
import type { TerrainField } from '../terrain';
import type { Track, TrackPoint, TrackQuery } from '../track';
import type { World } from '../worldBuilder';
import type { Zone } from '../finland';
import { ColliderWorld } from '../colliders';
import { Stage, type CrestKind } from './stage';
import { buildOuninZipTerrain, SNOW } from './world';
import { buildVegetation } from './vegetation';
import { buildProps } from './props';

const crestHeight = (kind: CrestKind): number => {
  if (kind === 'big') return 2.0;
  if (kind === 'medium') return 1.2;
  if (kind === 'small') return 0.65;
  return 0.35;
};

export function createOuninZipSimWorld(
  theme: StageTheme,
  aniso: number,
  roadWidthScale = 1
): {
  field: TerrainField;
  track: Track;
  world: World;
} {
  const wScale = clamp(roadWidthScale, 0.28, 1.0);
  const st = new Stage(20260, wScale);
  const n = st.n;
  const length = st.n;

  let sumHalf = 0;
  for (let i = 0; i < n; i++) sumHalf += st.half[i];
  const halfWidth = sumHalf / n;
  const shoulder = 1.6 * (0.35 + 0.65 * wScale);
  const shoulderDrop = 0.22;

  const hdg = new Float32Array(n);
  for (let i = 0; i < n; i++) hdg[i] = Math.atan2(st.tx[i], st.tz[i]);

  const kappa = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n;
    const b = (i + 2) % n;
    kappa[i] = wrapAngle(hdg[b] - hdg[a]) / 4;
  }

  const wrapS = (s: number): number => {
    let r = s % length;
    if (r < 0) r += length;
    return r;
  };

  const crests = st.crests.map((c) => ({ s: wrapS(c.s), h: crestHeight(c.kind) }));
  const jumps = st.crests
    .filter((c) => c.kind === 'big' || c.kind === 'medium')
    .map((c) => ({ s: wrapS(c.s), h: crestHeight(c.kind) }))
    .sort((a, b) => a.s - b.s);

  const minX = st.bounds.minX - 200;
  const maxX = st.bounds.maxX + 200;
  const minZ = st.bounds.minZ - 200;
  const maxZ = st.bounds.maxZ + 200;
  const centerX = (st.bounds.minX + st.bounds.maxX) * 0.5;
  const centerZ = (st.bounds.minZ + st.bounds.maxZ) * 0.5;

  const trackObj = {
    halfWidth,
    shoulder,
    bankGain: 3.2,
    shoulderDrop,
    layoutScale: 1,
    scale: 1,
    jumps,
    crests,
    length,
    n,
    ds: 1,
    x: st.px,
    z: st.pz,
    y: st.py,
    hdg,
    kappa,
    slope: st.bank,
    minX,
    minZ,
    maxX,
    maxZ,
    get centerX() {
      return centerX;
    },
    get centerZ() {
      return centerZ;
    },
    designToS(d: number) {
      return wrapS(d);
    },
    crossSection(yc: number, sl: number, e: number) {
      const ae = Math.abs(e);
      const lean = -sl * clamp(e, -halfWidth - shoulder, halfWidth + shoulder);
      const drop = shoulderDrop * smoothstep(halfWidth + 0.4, halfWidth + shoulder, ae);
      return yc + lean - drop;
    },
    query(px: number, pz: number, out: TrackQuery): TrackQuery {
      const q = st.nearest(px, pz);
      const sw = wrapS(q.s);
      const bi = Math.floor(sw) % n;
      const bt = sw - Math.floor(sw);
      const i1 = (bi + 1) % n;
      out.i = bi;
      out.t = bt;
      out.s = sw;
      out.e = q.d;
      out.dist = q.dist;
      out.yc = st.py[bi] + (st.py[i1] - st.py[bi]) * bt;
      out.y = st.heightAt(px, pz);
      out.hdg = hdg[bi] + wrapAngle(hdg[i1] - hdg[bi]) * bt;
      out.kappa = kappa[bi] + (kappa[i1] - kappa[bi]) * bt;
      return out;
    },
    wrapS,
    pointAt(s: number, out: TrackPoint): TrackPoint {
      const sw = wrapS(s);
      const i = Math.floor(sw) % n;
      const j = (i + 1) % n;
      const t = sw - Math.floor(sw);
      out.x = st.px[i] + (st.px[j] - st.px[i]) * t;
      out.z = st.pz[i] + (st.pz[j] - st.pz[i]) * t;
      out.y = st.py[i] + (st.py[j] - st.py[i]) * t;
      out.hdg = hdg[i] + wrapAngle(hdg[j] - hdg[i]) * t;
      out.kappa = kappa[i] + (kappa[j] - kappa[i]) * t;
      return out;
    },
    curvatureAt(s: number) {
      const sw = wrapS(s);
      const i = Math.floor(sw) % n;
      const j = (i + 1) % n;
      const t = sw - Math.floor(sw);
      return kappa[i] + (kappa[j] - kappa[i]) * t;
    },
  } as unknown as Track;

  const fieldObj = {
    track: trackObj,
    cx: centerX,
    cz: centerZ,
    hillAmp: 1,
    mountainAmp: 60,
    foothillAmp: 20,
    scale: 1,
    lakes: true,
    waterLevel: st.lake.level,
    attach() {},
    lakeMask: (x: number, z: number) => clamp(1.1 - st.lakeR(x, z), 0, 1),
    hills: (x: number, z: number) => st.heightAt(x, z),
    roadElevation: (x: number, z: number) => st.heightAt(x, z),
    macro: (x: number, z: number) => st.heightAt(x, z),
    heightAt: (x: number, z: number) => st.heightAt(x, z),
    groundHeight: (x: number, z: number) => st.heightAt(x, z),
  } as unknown as TerrainField;

  const group = new THREE.Group();
  const timeUniform = { value: 0 };
  const colliders = new ColliderWorld();

  const v3Mode = theme.ouninVariant === 'v3';
  const isSnow = !!theme.snow;
  const terrain = buildOuninZipTerrain(st, group, aniso, v3Mode);
  const veg = buildVegetation(st, group, timeUniform, colliders, v3Mode, isSnow);
  const props = buildProps(st, group, timeUniform, colliders, aniso);
  colliders.build();

  terrain.setSnow(isSnow);
  veg.setSnow(isSnow);
  props.setSnow(isSnow);

  const zones: Zone[] = st.zones.map((z) => ({
    s0: z.s0,
    s1: z.s1,
    side: z.side === 0 ? 1 : (z.side as 1 | -1),
    e0: z.rows >= 5 ? Math.max(z.bankFrom, 16) : z.bankFrom,
    e1: z.bankTo,
  }));

  const world: World = {
    group,
    timeUniform,
    water: st.lake.level,
    colliders,
    zones,
    lod(cam: THREE.Vector3) {
      terrain.updateHorizon(cam);
      veg.update(cam);
      props.update(cam);
    },
    setNight(on: boolean) {
      terrain.setNight(on);
    },
    dispose() {
      SNOW.value = 0;
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      const texs = new Set<THREE.Texture>();
      group.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) geos.add(m.geometry);
        if (m.material) {
          const arr = Array.isArray(m.material) ? m.material : [m.material];
          for (const mt of arr) mats.add(mt);
        }
      });
      for (const mt of mats) {
        const std = mt as THREE.MeshStandardMaterial & THREE.MeshLambertMaterial;
        if (std.map) texs.add(std.map);
        if (std.bumpMap) texs.add(std.bumpMap);
        if (std.normalMap) texs.add(std.normalMap);
        if (std.roughnessMap) texs.add(std.roughnessMap);
        mt.dispose();
      }
      for (const tx of texs) if (!tx.userData?.sharedCached) tx.dispose();
      for (const g of geos) if (!g.userData?.sharedCached) g.dispose();
      props.disposeExtra();
    },
  };

  return { field: fieldObj, track: trackObj, world };
}
