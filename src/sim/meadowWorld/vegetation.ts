import * as THREE from 'three';
import { MeadowStage } from './stage';
import { mulberry32 } from '../ouninWorld/math';
import type { ColliderWorld } from '../colliders';
import {
  BillboardInstanceEntry,
  buildBillboardQuad,
  createBillboardMaterialPair,
  getRecreationBillboardAssets,
  spawnBillboardInstances,
} from './recreationAssets';

export interface MeadowVegetationField {
  update(cam: THREE.Vector3): void;
  setSnow(on: boolean): void;
}

export function buildMeadowVegetation(
  stage: MeadowStage,
  group: THREE.Group,
  _aniso: number,
  _timeUniform: { value: number },
  colliders?: ColliderWorld,
): MeadowVegetationField {
  const assets = getRecreationBillboardAssets();
  const rnd = mulberry32(stage.seed + 37);
  const N = stage.n;
  const hwAvg = 4.55 * stage.roadWidthScale;

  const uCam = { value: new THREE.Vector3() };
  const pineMats = createBillboardMaterialPair(assets.pine.tex, '#f2ffd6', 0.45, uCam, true, 'meadow_pine');
  const broadMats = createBillboardMaterialPair(assets.broad.tex, '#fbffef', 0.35, uCam, true, 'meadow_broad');
  const bushMats = createBillboardMaterialPair(assets.bush.tex, '#f6ffe8', 0.50, uCam, false, 'meadow_bush');

  const pines: BillboardInstanceEntry[] = [];
  const broads: BillboardInstanceEntry[] = [];
  const bushes: BillboardInstanceEntry[] = [];

  const pushAtSL = (
    list: BillboardInstanceEntry[],
    s: number,
    signedLeftDist: number,
    h: number,
    c: number,
    sink: number,
    minClearanceFromCenter: number,
    colliderRadius = 0,
  ) => {
    const sw = stage.wrapS(s);
    const i = Math.floor(sw) % N;
    const x = stage.px[i] + stage.nx[i] * signedLeftDist + (rnd() - 0.5) * 0.45;
    const z = stage.pz[i] + stage.nz[i] * signedLeftDist + (rnd() - 0.5) * 0.45;
    const q = stage.nearest(x, z);
    if (q.dist < stage.half[q.i] + minClearanceFromCenter) return;
    const y = stage.heightAtWithQuery(x, z, q) - sink * h;
    const warm = rnd() * 0.08;
    list.push({
      x,
      y,
      z,
      w: h * (0.85 + rnd() * 0.3),
      h,
      r: c + warm,
      g: c + warm * 0.6,
      b: c * 0.9,
    });
    if (colliderRadius > 0 && colliders && q.dist < 18) {
      colliders.addCircle(x, z, colliderRadius);
    }
  };

  // Scale counts proportionally (~1x to ~1.2x of zip counts) so Meadow Ridge matches zip lushness everywhere
  const loopScale = Math.max(1.0, N / 2000);
  const rightPineCount = Math.round(4400 * loopScale);
  const leftPineCount = Math.round(1500 * loopScale);
  const broadCount = Math.round(420 * loopScale);
  const bushCount = Math.round(16000 * loopScale);

  // 1. Dense right-side pine forest casting dappled shadows onto the dirt road (-d is RIGHT)
  for (let i = 0; i < rightPineCount; i++) {
    const dOff = hwAvg + 4.8 + Math.pow(rnd(), 1.25) * 105;
    const h = 11 + rnd() * 12;
    pushAtSL(pines, rnd() * N, -dOff, h, 0.92 + rnd() * 0.3, 0.01, 4.4, dOff < hwAvg + 10 ? 0.32 : 0);
  }

  // Background left-hilltop pines behind the sunny grassy embankment (+d is LEFT)
  for (let i = 0; i < leftPineCount; i++) {
    const dOff = hwAvg + 21 + rnd() * 88;
    const h = 12 + rnd() * 12;
    pushAtSL(pines, rnd() * N, dOff, h, 0.88 + rnd() * 0.3, 0.01, 18.0, 0);
  }

  // 2. Signature broadleaf trees perched on the left embankment ridge + mixed into right forest
  const placeHeroBroad = (s: number, edgeDist: number, h: number) => {
    pushAtSL(broads, s, hwAvg + edgeDist, h, 0.98, 0.01, 4.2, 0.45);
  };
  placeHeroBroad(58, 13.8, 19.5);
  placeHeroBroad(Math.round(N * 0.24), 14.5, 20.5);
  placeHeroBroad(Math.round(N * 0.48), 14.0, 18.8);
  placeHeroBroad(Math.round(N * 0.74), 14.2, 20.0);

  for (let i = 0; i < broadCount; i++) {
    const left = rnd() < 0.7;
    const dOff = left
      ? hwAvg + 4.2 + Math.pow(rnd(), 1.5) * 48
      : -(hwAvg + 5.2 + rnd() * 36);
    const h = 17 + rnd() * 11;
    pushAtSL(broads, rnd() * N, dOff, h, 0.9 + rnd() * 0.25, 0.01, 3.9, Math.abs(dOff) < hwAvg + 11 ? 0.42 : 0);
  }

  // 3. Lush dense bushes, ferns, and tussock grass mounds covering BOTH hillsides and verges (zero bald spots!)
  for (let i = 0; i < bushCount; i++) {
    const left = rnd() < 0.62;
    const dOff = left
      ? hwAvg + 0.6 + Math.pow(rnd(), 1.6) * 44
      : -(hwAvg + 0.7 + Math.pow(rnd(), 1.9) * 38);
    const near = Math.abs(dOff) < hwAvg + 4.5;
    const h = (near ? 0.82 : 1.1) + rnd() * (left ? 1.8 : 1.45);
    pushAtSL(bushes, rnd() * N, dOff, h, 0.82 + rnd() * 0.3, 0.06, 0.45, 0);
  }

  // Continuous roadside shoulder skirt pass so no bare gravel seams show on curve verges
  for (let s = 0; s < N; s += 0.85) {
    for (const side of [1, -1] as const) {
      const dOff = side * (hwAvg + 0.55 + rnd() * 2.4);
      const h = 0.78 + rnd() * 0.92;
      pushAtSL(bushes, s + rnd() * 0.5, dOff, h, 0.88 + rnd() * 0.25, 0.06, 0.35, 0);
    }
  }

  spawnBillboardInstances(buildBillboardQuad(assets.pine.aspect), pineMats, pines, group, true, true);
  spawnBillboardInstances(buildBillboardQuad(assets.broad.aspect), broadMats, broads, group, true, true);
  spawnBillboardInstances(buildBillboardQuad(assets.bush.aspect), bushMats, bushes, group, true, true);

  return {
    setSnow(on: boolean) {
      pineMats.mat.color.set(on ? '#dce9f2' : '#f2ffd6');
      broadMats.mat.color.set(on ? '#e2ecf5' : '#fbffef');
      bushMats.mat.color.set(on ? '#dde8f2' : '#f6ffe8');
    },
    update(cam: THREE.Vector3) {
      uCam.value.copy(cam);
    },
  };
}
