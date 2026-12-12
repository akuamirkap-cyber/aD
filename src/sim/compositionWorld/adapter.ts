import * as THREE from 'three';
import { clamp, smoothstep, wrapAngle } from '../math';
import type { StageTheme, ZipVisualVersion } from '../theme';
import type { TerrainField } from '../terrain';
import type { Track, TrackPoint, TrackQuery } from '../track';
import type { World } from '../worldBuilder';
import type { Zone } from '../finland';
import { ColliderWorld } from '../colliders';
import { CompositionStage } from './stage';
import { buildCompositionWorldMeshes } from './world';

export function createCompositionSimWorld(
  theme: StageTheme,
  aniso: number,
  roadWidthScale = 1,
  visualVersion: ZipVisualVersion = 'zip',
): {
  field: TerrainField;
  track: Track;
  world: World;
} {
  const wScale = clamp(roadWidthScale, 0.35, 1.0);
  const winterMode = !!theme.snow;
  const advanceV2 = theme.id === 'composition_snow_v2';
  const st = new CompositionStage(wScale, winterMode, advanceV2);
  const n = st.n;
  const length = st.length;
  const halfWidth = st.roadHalfWidth;
  const shoulder = 1.65 * (0.4 + 0.6 * wScale);
  const shoulderDrop = 0.06;

  const hdg = st.hdg;
  const kappa = st.kappa;

  const wrapS = (s: number): number => st.wrapS(s);
  const crests = st.crests.map((c) => ({ s: wrapS(c.s), h: c.kind === 'medium' ? 1.0 : 0.55 }));
  const jumps = crests.filter((c) => c.h >= 0.9);

  const minX = st.bounds.minX - 200;
  const maxX = st.bounds.maxX + 200;
  const minZ = st.bounds.minZ - 200;
  const maxZ = st.bounds.maxZ + 200;
  const centerX = (st.bounds.minX + st.bounds.maxX) * 0.5;
  const centerZ = (st.bounds.minZ + st.bounds.maxZ) * 0.5;

  const trackObj = {
    halfWidth,
    shoulder,
    bankGain: 1.5,
    shoulderDrop,
    layoutScale: 1,
    scale: 1,
    jumps,
    crests,
    length,
    n,
    ds: st.ds,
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
      const drop = shoulderDrop * smoothstep(halfWidth + 0.3, halfWidth + shoulder, ae);
      return yc + lean - drop;
    },
    query(px: number, pz: number, out: TrackQuery): TrackQuery {
      const q = st.nearest(px, pz);
      const sw = wrapS(q.s);
      const f = sw / st.ds;
      const bi = Math.floor(f) % n;
      const bt = f - Math.floor(f);
      const i1 = (bi + 1) % n;
      out.i = bi;
      out.t = bt;
      out.s = sw;
      out.e = q.d;
      out.dist = q.dist;
      out.yc = st.py[bi] + (st.py[i1] - st.py[bi]) * bt;
      out.y = st.heightAtWithQuery(px, pz, q);
      out.hdg = hdg[bi] + wrapAngle(hdg[i1] - hdg[bi]) * bt;
      out.kappa = kappa[bi] + (kappa[i1] - kappa[bi]) * bt;
      return out;
    },
    wrapS,
    pointAt(s: number, out: TrackPoint): TrackPoint {
      const sw = wrapS(s);
      const f = sw / st.ds;
      const i = Math.floor(f) % n;
      const j = (i + 1) % n;
      const t = f - Math.floor(f);
      out.x = st.px[i] + (st.px[j] - st.px[i]) * t;
      out.z = st.pz[i] + (st.pz[j] - st.pz[i]) * t;
      out.y = st.py[i] + (st.py[j] - st.py[i]) * t;
      out.hdg = hdg[i] + wrapAngle(hdg[j] - hdg[i]) * t;
      out.kappa = kappa[i] + (kappa[j] - kappa[i]) * t;
      return out;
    },
    curvatureAt(s: number) {
      const sw = wrapS(s);
      const f = sw / st.ds;
      const i = Math.floor(f) % n;
      const j = (i + 1) % n;
      const t = f - Math.floor(f);
      return kappa[i] + (kappa[j] - kappa[i]) * t;
    },
  } as unknown as Track;

  const fieldObj = {
    track: trackObj,
    cx: centerX,
    cz: centerZ,
    hillAmp: 1,
    mountainAmp: 0,
    foothillAmp: 0,
    scale: 1,
    lakes: false,
    waterLevel: -999,
    attach() {},
    lakeMask: () => 0,
    hills: (x: number, z: number) => st.heightAt(x, z),
    roadElevation: (x: number, z: number) => st.heightAt(x, z),
    macro: (x: number, z: number) => st.heightAt(x, z),
    heightAt: (x: number, z: number) => st.heightAt(x, z),
    groundHeight: (x: number, z: number) => st.heightAt(x, z),
  } as unknown as TerrainField;

  const group = new THREE.Group();
  const timeUniform = { value: 0 };
  const colliders = new ColliderWorld();
  const winterCrowdZones: Zone[] = [];

  const ctrl = buildCompositionWorldMeshes(
    st,
    group,
    aniso,
    timeUniform,
    colliders,
    winterMode ? winterCrowdZones : undefined,
  );
  ctrl.setSnow(winterMode);
  ctrl.setLegacyMode(visualVersion === 'legacy');
  colliders.build();

  const zones: Zone[] =
    winterMode && winterCrowdZones.length > 0
      ? winterCrowdZones
      : [
          { s0: 45, s1: 145, side: -1, e0: 8.5, e1: 15 },
          { s0: Math.round(length * 0.25), s1: Math.round(length * 0.34), side: -1, e0: 8.5, e1: 15 },
        ];

  const world: World = {
    group,
    timeUniform,
    colliders,
    zones,
    lod(cam: THREE.Vector3) {
      ctrl.updateCam(cam);
    },
    setNight(on: boolean) {
      ctrl.setNight(on);
    },
    setVisualVersion(ver: ZipVisualVersion) {
      ctrl.setLegacyMode(ver === 'legacy');
    },
    dispose() {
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
        if (m.customDepthMaterial) mats.add(m.customDepthMaterial);
      });
      for (const mt of mats) {
        const std = mt as THREE.MeshStandardMaterial & THREE.MeshDepthMaterial;
        if (std.map) texs.add(std.map);
        if (std.bumpMap) texs.add(std.bumpMap);
        if (!mt.userData?.sharedCached) mt.dispose();
      }
      for (const tx of texs) if (!tx.userData?.sharedCached) tx.dispose();
      for (const g of geos) if (!g.userData?.sharedCached) g.dispose();
    },
  };

  return { field: fieldObj, track: trackObj, world };
}
