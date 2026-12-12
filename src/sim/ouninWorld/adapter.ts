import * as THREE from 'three';
import { clamp, smoothstep, wrapAngle } from '../math';
import type { StageTheme } from '../theme';
import type { TerrainField } from '../terrain';
import type { Track, TrackPoint, TrackQuery } from '../track';
import type { World } from '../worldBuilder';
import type { Zone } from '../finland';
import { ColliderWorld } from '../colliders';
import { Stage, type CrestKind } from './stage';
import { buildOuninTerrain, SNOW } from './world';
import { buildVegetation } from './vegetation';
import { buildProps } from './props';

const crestHeight = (kind: CrestKind): number => {
  if (kind === 'big') return 2.0;
  if (kind === 'medium') return 1.2;
  if (kind === 'small') return 0.65;
  return 0.35;
};

export function createOuninSimWorld(
  theme: StageTheme,
  aniso: number,
  roadWidthScale = 1
): {
  field: TerrainField;
  track: Track;
  world: World;
} {
  const wScale = clamp(roadWidthScale, 0.28, 1.0);
  const variant = theme.ouninVariant === 'combined' ? 'combined' : 'stylized';
  const st = new Stage(20260, wScale, variant);
  const n = st.n;
  const length = st.n;
  const halfWidth = 4.8 * wScale;
  const shoulder = 3.6 * (0.35 + 0.65 * wScale);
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
    mountainAmp: 90,
    foothillAmp: 24,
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

  const terrain = buildOuninTerrain(st, group, aniso);
  const veg = buildVegetation(st, group, timeUniform, colliders, !!theme.dryDirt);
  const props = buildProps(st, group, timeUniform, colliders);
  colliders.build();

  // ---- TV helicopter (shared Ouninpohja broadcast detail on combined stage)
  let heli: { group: THREE.Group; rotor: THREE.Group; tail: THREE.Group } | null = null;
  let hInit = false;
  let hYaw = 0;
  const hp = new THREE.Vector3();
  if (variant === 'combined') {
    const hg = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: 0xf0f2f4, roughness: 0.42, metalness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.5, metalness: 0.35 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x124799, roughness: 0.45, metalness: 0.25 });
    const fus = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 9), body);
    fus.scale.set(1.0, 1.05, 2.0);
    hg.add(fus);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.84, 10, 8), dark);
    nose.scale.set(0.98, 0.9, 1.1);
    nose.position.set(0, 0.12, 1.05);
    hg.add(nose);
    const boom = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 4.4), blue);
    boom.position.set(0, 0.25, -3.6);
    hg.add(boom);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.3, 0.7), blue);
    fin.position.set(0, 0.8, -5.6);
    hg.add(fin);
    for (const sx of [-1, 1]) {
      const skid = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.2), dark);
      skid.position.set(sx * 0.95, -1.35, 0.1);
      hg.add(skid);
      for (const sz of [-0.8, 0.9]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.06), dark);
        strut.position.set(sx * 0.85, -1.05, sz);
        hg.add(strut);
      }
    }
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.5, 8), dark);
    mast.position.y = 1.25;
    hg.add(mast);
    const rotor = new THREE.Group();
    rotor.position.y = 1.5;
    for (let i = 0; i < 2; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.04, 0.3), dark);
      blade.rotation.y = (i * Math.PI) / 2;
      rotor.add(blade);
    }
    hg.add(rotor);
    const tail = new THREE.Group();
    tail.position.set(0.14, 0.9, -5.6);
    tail.add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.7, 0.14), dark));
    hg.add(tail);
    hg.scale.setScalar(1.15);
    hg.userData.dynamic = true;
    group.add(hg);
    heli = { group: hg, rotor, tail };
  }

  const isSnow = !!theme.snow;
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
      veg.update(cam);
      props.update(cam);
    },
    update(dt: number, time: number, car) {
      if (!heli) return;
      heli.rotor.rotation.y += dt * 41;
      heli.tail.rotation.x += dt * 63;
      const fx = Math.sin(car.yaw);
      const fz = Math.cos(car.yaw);
      const tx = car.x - fx * 36 + fz * 28;
      const tz = car.z - fz * 36 - fx * 28;
      const ty = car.rootY + 54 + Math.sin(time * 0.6) * 1.8;
      if (!hInit) {
        hp.set(tx, ty, tz);
        hYaw = car.yaw;
        hInit = true;
      }
      const k = 1 - Math.exp(-1.6 * dt);
      hp.x += (tx - hp.x) * k;
      hp.y += (ty - hp.y) * k;
      hp.z += (tz - hp.z) * k;
      const dx = car.x - hp.x;
      const dz = car.z - hp.z;
      hYaw += wrapAngle(Math.atan2(dx, dz) - hYaw) * (1 - Math.exp(-2.8 * dt));
      heli.group.position.copy(hp);
      heli.group.rotation.set(0.14, hYaw, 0.05 * Math.sin(time * 0.7), 'YXZ');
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
