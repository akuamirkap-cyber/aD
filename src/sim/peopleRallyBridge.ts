import * as THREE from 'three';
import { SPECTATOR_SPECS } from '../peopleAssets/data/spectatorSpecs';
import { BONE_NAMES, type RiggedCharacterInstance, type SpectatorSpec } from '../peopleAssets/types/character';
import {
  buildRallyBucketSeatAndControls,
  buildRiggedSpectator,
  type BuildRiggedSpectatorOptions,
} from '../peopleAssets/three/geometryBuilder';
import { computeAndCachePoses } from '../peopleAssets/three/poseEngine';

const BONE_ORDER = BONE_NAMES;

/** General trackside fans suitable for normal/dry/wet weather */
export const NORMAL_FAN_IDS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 29, 30, 31, 32, 33, 34, 35, 16, 18,
];

/** Cold-weather / rain-coat / parka / hoodie fans emphasized during Snow stages */
export const SNOW_FAN_IDS: readonly number[] = [
  1, 3, 4, 5, 6, 7, 9, 10, 11, 13, 15, 16, 17, 18, 19, 20, 29, 30, 31, 33, 34, 35,
];

/** Supporter-zone special roles: #47 Orange Flare, #48 Blue Flare, #49 Trumpet+Cowbell, #50 Umbrella */
export const SUPPORTER_FAN_IDS: readonly number[] = [47, 48, 49, 50];

/** Start-line race officials: #36 Countdown Board Marshall, #37 Checkered Flagman, #38 Yellow Safety Marshall */
export const START_OFFICIAL_IDS: readonly number[] = [36, 37, 38];

/** Photographer/Media IDs */
export const MEDIA_FAN_IDS: readonly number[] = [13, 14];

const specMap = new Map<number, SpectatorSpec>(SPECTATOR_SPECS.map((s) => [s.id, s]));

export function getSpectatorSpecById(id: number): SpectatorSpec {
  const s = specMap.get(id);
  if (!s) {
    throw new Error(`Unknown PeopleAssets SpectatorSpec id: ${id}`);
  }
  return s;
}

export function getCrowdRosterPool(isSnow: boolean): number[] {
  const base = isSnow ? SNOW_FAN_IDS : NORMAL_FAN_IDS;
  // Always mix in supporter zone characters (#47 Orange Flare, #48 Blue Flare, #49 Cowbell+Trumpet, #50 Umbrella)
  // in BOTH normal and snow weather!
  return [...base, ...SUPPORTER_FAN_IDS];
}

/**
 * Paired [normalSpecId, snowSpecId] roster slots so stages with live setSnow(on) toggling
 * can swap geometries 1-for-1 across InstancedMeshes without reallocating instances,
 * keeping supporter-zone heroes (#47, #48, #49, #50) and media (#13) present in BOTH weather modes.
 */
export const PAIRED_CROWD_ROSTER: readonly [number, number][] = [
  [1, 1],
  [2, 16],
  [3, 3],
  [4, 4],
  [5, 5],
  [6, 17],
  [7, 7],
  [8, 18],
  [9, 9],
  [10, 10],
  [11, 11],
  [12, 19],
  [13, 13], // #13 DSLR Photographer
  [14, 15],
  [29, 29],
  [30, 30],
  [31, 31],
  [33, 33],
  [47, 47], // #47 Orange Smoke Flare
  [48, 48], // #48 Blue Smoke Flare
  [49, 49], // #49 Trumpet & Cowbell
  [50, 50], // #50 Open Umbrella
];

export interface BakedSpectatorAsset {
  specId: number;
  geo: THREE.BufferGeometry;
  flareTip?: THREE.Vector3;
  flareColor?: 'orange' | 'blue';
  height: number;
}

const bakedCache = new Map<string, BakedSpectatorAsset>();
const bakedBodyMatCache = new Map<string, THREE.MeshStandardMaterial>();
let cachedSeatTemplate: THREE.Group | null = null;

function disposeCharTemporaryGeos(char: RiggedCharacterInstance) {
  char.rootGroup.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh && m.geometry && !m.geometry.userData?.sharedCached) {
      m.geometry.dispose();
    }
  });
}

function appendSkinnedOrStaticMeshToArrays(
  mesh: THREE.Mesh,
  outPos: number[],
  outNorm: number[],
  outCol: number[],
  colorTint?: THREE.Color,
  colorMix = 0,
  skipMatWithMap = false
) {
  const geo = mesh.geometry as THREE.BufferGeometry | undefined;
  if (!geo) return;
  const posAttr = geo.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return;

  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const stdMat = mat as THREE.MeshStandardMaterial | undefined;
  if (skipMatWithMap && stdMat?.map) return;

  const colAttr = geo.getAttribute('color');
  const normAttr = geo.getAttribute('normal');
  const matColor = stdMat?.color ? stdMat.color : new THREE.Color(0xd8dde5);

  const isSkinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
  const skinned = isSkinned ? (mesh as THREE.SkinnedMesh) : null;

  const mw = mesh.matrixWorld;
  const normalMat = new THREE.Matrix3().getNormalMatrix(mw);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();
  const edge1 = new THREE.Vector3();
  const edge2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const cTmp = new THREE.Color();

  const index = geo.index;
  const count = index ? index.count : posAttr.count;

  const evalVertPosAndNorm = (vi: number, pOut: THREE.Vector3, nOut: THREE.Vector3) => {
    pOut.fromBufferAttribute(posAttr, vi);
    if (skinned) {
      if (normAttr) {
        nOut.fromBufferAttribute(normAttr, vi).normalize();
        const p2 = pOut.clone().addScaledVector(nOut, 0.012);
        skinned.applyBoneTransform(vi, pOut);
        skinned.applyBoneTransform(vi, p2);
        nOut.subVectors(p2, pOut);
        if (nOut.lengthSq() > 1e-10) {
          nOut.applyMatrix3(normalMat).normalize();
        } else {
          nOut.set(0, 1, 0);
        }
      } else {
        skinned.applyBoneTransform(vi, pOut);
        nOut.set(0, 1, 0);
      }
      pOut.applyMatrix4(mw);
    } else {
      pOut.applyMatrix4(mw);
      if (normAttr) {
        nOut.fromBufferAttribute(normAttr, vi).applyMatrix3(normalMat).normalize();
      } else {
        nOut.set(0, 1, 0);
      }
    }
  };

  const pushColor = (vi: number) => {
    if (colAttr) {
      cTmp.setRGB(colAttr.getX(vi), colAttr.getY(vi), colAttr.getZ(vi));
    } else {
      cTmp.copy(matColor);
    }
    if (colorTint && colorMix > 0) {
      cTmp.lerp(colorTint, colorMix);
    }
    outCol.push(cTmp.r, cTmp.g, cTmp.b);
  };

  for (let i = 0; i + 2 < count; i += 3) {
    const i0 = index ? index.getX(i) : i;
    const i1 = index ? index.getX(i + 1) : i + 1;
    const i2 = index ? index.getX(i + 2) : i + 2;

    evalVertPosAndNorm(i0, vA, nA);
    evalVertPosAndNorm(i1, vB, nB);
    evalVertPosAndNorm(i2, vC, nC);

    if (!normAttr) {
      edge1.subVectors(vB, vA);
      edge2.subVectors(vC, vA);
      faceN.crossVectors(edge1, edge2);
      if (faceN.lengthSq() > 1e-12) faceN.normalize();
      else faceN.set(0, 1, 0);
      nA.copy(faceN);
      nB.copy(faceN);
      nC.copy(faceN);
    }

    outPos.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z);
    outNorm.push(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, nC.x, nC.y, nC.z);
    pushColor(i0);
    pushColor(i1);
    pushColor(i2);
  }
}

export function getBakedSpectator(
  specId: number,
  opts?: {
    pose?: 'ref' | 'idle';
    buildOptions?: BuildRiggedSpectatorOptions;
    cacheKeySuffix?: string;
    includeChair?: boolean;
  }
): BakedSpectatorAsset {
  const pose = opts?.pose ?? 'ref';
  const suffix = opts?.cacheKeySuffix ?? (opts?.includeChair === false ? 'nochair' : 'full');
  const key = `${specId}:${pose}:${suffix}`;
  const hit = bakedCache.get(key);
  if (hit) return hit;

  const spec = getSpectatorSpecById(specId);
  const char = buildRiggedSpectator(spec, {
    omitContactShadow: true,
    omitSeatControls: true,
    ...opts?.buildOptions,
  });
  computeAndCachePoses(char);

  const targetQuats = pose === 'idle' ? char.idleQuats : char.refQuats;
  for (const bName of BONE_ORDER) {
    const q = targetQuats[bName];
    if (q) char.boneMap[bName].quaternion.copy(q);
  }
  char.rootGroup.updateMatrixWorld(true);
  char.skeleton.update();

  let flareTip: THREE.Vector3 | undefined;
  if (char.flareAnchor) {
    flareTip = new THREE.Vector3();
    char.flareAnchor.getWorldPosition(flareTip);
  }

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outCol: number[] = [];

  appendSkinnedOrStaticMeshToArrays(char.skinnedMesh, outPos, outNorm, outCol);

  if (char.ponchoMesh && spec.ponchoOverlay) {
    appendSkinnedOrStaticMeshToArrays(
      char.ponchoMesh,
      outPos,
      outNorm,
      outCol,
      new THREE.Color(spec.ponchoOverlay.color),
      0.35
    );
  }

  const skipChair = opts?.includeChair === false;
  char.rootGroup.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    if (m === char.skinnedMesh || m === char.ponchoMesh) return;
    if (!m.visible || m.userData?.excludeFromExport) return;
    if (m.name.startsWith('__') || m.name === 'StartCountdownLEDDisplay') return;
    if (skipChair && char.chairGroup && isDescendantOf(m, char.chairGroup)) return;
    // Skip checking hidden ancestors
    let p: THREE.Object3D | null = m;
    while (p) {
      if (!p.visible) return;
      p = p.parent;
    }
    appendSkinnedOrStaticMeshToArrays(m, outPos, outNorm, outCol, undefined, 0, true);
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(outCol, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.userData.sharedCached = true;

  const height = geo.boundingBox ? geo.boundingBox.max.y - geo.boundingBox.min.y : 1.75;
  const asset: BakedSpectatorAsset = {
    specId,
    geo,
    flareTip,
    flareColor: char.flareColor,
    height,
  };
  bakedCache.set(key, asset);

  disposeCharTemporaryGeos(char);
  return asset;
}

function isDescendantOf(node: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parent;
  }
  return false;
}

/**
 * Shared vertex-color MeshStandardMaterial for instanced baked PeopleAssets spectators.
 * Supports optional GPU cheerful jump/sway animation driven by `uTime` without CPU overhead.
 */
export function getBakedSpectatorMaterial(
  timeUniform?: { value: number },
  bounceAmp = 0.055
): THREE.MeshStandardMaterial {
  if (!timeUniform || bounceAmp <= 0.0001) {
    const hit = bakedBodyMatCache.get('static');
    if (hit) return hit;
    const mat = new THREE.MeshStandardMaterial({
      name: 'PeopleAssets_BakedCrowd_static',
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });
    mat.userData.sharedCached = true;
    bakedBodyMatCache.set('static', mat);
    return mat;
  }

  // Animated material bound specifically to caller's uTime uniform (reuses shader program via customProgramCacheKey)
  const ampKey = bounceAmp.toFixed(4);
  const mat = new THREE.MeshStandardMaterial({
    name: `PeopleAssets_BakedCrowd_anim_${ampKey}`,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeUniform;
    sh.vertexShader =
      `uniform float uTime;\n` +
      sh.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float pHash = instanceMatrix[3].x * 1.73 + instanceMatrix[3].z * 2.31;
          // Feet and legs remain planted cleanly on the ground; only subtle upper-body posture sway/breath
          float upperWeight = smoothstep(0.68, 1.52, transformed.y);
          float sway = sin(uTime * 0.92 + pHash * 1.3);
          float breath = sin(uTime * 1.65 + pHash);
          transformed.x += sway * 0.012 * upperWeight;
          transformed.z += breath * 0.007 * upperWeight;
        #endif`
      );
  };
  mat.customProgramCacheKey = () => `people_baked_sway_${ampKey}`;
  return mat;
}

/**
 * Clean PBR material for live animated PeopleAssets SkinnedMesh characters inside Simulation/Cockpit
 * (no PS1 vertex quantization snapping).
 */
let cachedCleanSkinnedMat: THREE.MeshStandardMaterial | null = null;
export function getCleanPeopleSkinnedMaterial(): THREE.MeshStandardMaterial {
  if (cachedCleanSkinnedMat) return cachedCleanSkinnedMat;
  const mat = new THREE.MeshStandardMaterial({
    name: 'PeopleAssets_CleanPBR_Body',
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.04,
  });
  mat.userData.sharedCached = true;
  cachedCleanSkinnedMat = mat;
  return mat;
}

let cachedCleanPonchoMat: THREE.MeshStandardMaterial | null = null;
export function getCleanPeoplePonchoMaterial(): THREE.MeshStandardMaterial {
  if (cachedCleanPonchoMat) return cachedCleanPonchoMat;
  const mat = new THREE.MeshStandardMaterial({
    name: 'PeopleAssets_CleanPBR_Poncho',
    vertexColors: true,
    transparent: true,
    opacity: 0.56,
    roughness: 0.35,
    metalness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  mat.userData.sharedCached = true;
  cachedCleanPonchoMat = mat;
  return mat;
}

/**
 * Prepares a live animated PeopleAssets character with clean PBR materials (no PS1 jitter)
 * for hero trackside marshalls/supporters or cockpit driver.
 */
export function buildCleanLivePeopleCharacter(
  specId: number,
  options?: BuildRiggedSpectatorOptions
): RiggedCharacterInstance {
  const spec = getSpectatorSpecById(specId);
  const char = buildRiggedSpectator(spec, options);
  computeAndCachePoses(char);
  char.skinnedMesh.material = getCleanPeopleSkinnedMaterial();
  if (char.ponchoMesh) {
    char.ponchoMesh.material = getCleanPeoplePonchoMaterial();
  }
  return char;
}

/**
 * Clones a cached OMP WRC-R monocoque bucket seat mesh group (with shared geometries & textures)
 * WITHOUT PeopleAssets' wheel/shifter/console (preserving the rally game's original wheel & gear).
 */
function getTemplateOmpSeat(): THREE.Group {
  if (cachedSeatTemplate) return cachedSeatTemplate;
  const spec = getSpectatorSpecById(21);
  const built = buildRallyBucketSeatAndControls(spec, {
    omitSeatControls: true,
    compactSeatBracket: true,
  });
  const grp = built.seatGroup;
  grp.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      if (m.geometry) m.geometry.userData.sharedCached = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mt of mats) {
        if (!mt) continue;
        mt.userData.sharedCached = true;
        const std = mt as THREE.MeshStandardMaterial;
        if (std.map) std.map.userData.sharedCached = true;
      }
    }
  });
  cachedSeatTemplate = grp;
  return grp;
}

export function clonePeopleOmpSeat(scale = 1.0): THREE.Group {
  const seat = getTemplateOmpSeat().clone(true);
  seat.scale.setScalar(scale);
  return seat;
}

/**
 * Creates a complete exterior car cabin crew + OMP WRC-R bucket seat overlay from PeopleAssets
 * aligned cleanly to each car model's helmet anchor `[hx, hy, hz]`.
 *
 * Returns `helmet` pivoted at the driver's head so `CarRig.update` turns the helmet with steering
 * and `CarRig.setCockpit(true)` hides only the exterior helmet cleanly.
 */
export function createExteriorPeopleCrewOverlay(opts: {
  parent: THREE.Group;
  driverHelmetPos: [number, number, number];
  coDriverHelmetPos?: [number, number, number];
  driverSpecId?: number;
  coDriverSpecId?: number;
  seatScale?: number;
  includeSeats?: boolean;
  includeBodies?: boolean;
}): { helmet: THREE.Group; crewGroup: THREE.Group } {
  const {
    parent,
    driverHelmetPos,
    coDriverHelmetPos,
    driverSpecId = 21,
    coDriverSpecId = 22,
    seatScale = 0.85,
    includeSeats = true,
    includeBodies = true,
  } = opts;

  const effScale = seatScale * 1.65;
  const roofDrop = (effScale - seatScale) * 0.085;
  const [hx, rawHy, hz] = driverHelmetPos;
  const hy = rawHy - roofDrop;
  // In PeopleAssets pose, seated driver's head sits around (0, 1.09, -0.09) at scale=1
  const localHeadY = 1.09;
  const localHeadZ = -0.09;

  const bodyMat = getBakedSpectatorMaterial();
  const crewGroup = new THREE.Group();
  crewGroup.name = 'PeopleExteriorCrew';
  crewGroup.userData.skipBake = true;
  crewGroup.userData.detail = true;
  parent.add(crewGroup);

  const mountCrewMember = (
    specId: number,
    tx: number,
    ty: number,
    tz: number,
    isDriver: boolean
  ): THREE.Group | null => {
    const originY = ty - localHeadY * effScale;
    const originZ = tz - localHeadZ * effScale;

    if (includeSeats) {
      const seat = clonePeopleOmpSeat(effScale);
      seat.position.set(tx, originY, originZ);
      crewGroup.add(seat);
    }

    if (includeBodies) {
      const bodyAsset = getBakedSpectator(specId, {
        pose: 'ref',
        includeChair: false,
        cacheKeySuffix: 'ext_body',
        buildOptions: {
          omitHead: true,
          omitSeatControls: true,
          omitContactShadow: true,
        },
      });
      const bodyMesh = new THREE.Mesh(bodyAsset.geo, bodyMat);
      bodyMesh.scale.setScalar(effScale);
      bodyMesh.position.set(tx, originY, originZ);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      crewGroup.add(bodyMesh);
    }

    const headAsset = getBakedSpectator(specId, {
      pose: 'ref',
      includeChair: false,
      cacheKeySuffix: 'ext_head',
      buildOptions: {
        onlyHead: true,
        omitSeatControls: true,
        omitContactShadow: true,
      },
    });
    // Center head pivot cleanly at helmetPos so helmet.rotation.y pivots around neck center!
    const headMesh = new THREE.Mesh(headAsset.geo, bodyMat);
    headMesh.scale.setScalar(effScale);
    headMesh.position.set(0, -localHeadY * effScale, -localHeadZ * effScale);
    headMesh.castShadow = true;

    const headPivot = new THREE.Group();
    headPivot.name = isDriver ? 'PeopleDriverHelmet' : 'PeopleCoDriverHelmet';
    headPivot.position.set(tx, ty, tz);
    headPivot.userData.skipBake = true;
    headPivot.userData.detail = true;
    headPivot.add(headMesh);
    if (isDriver) {
      parent.add(headPivot);
      return headPivot;
    }
    crewGroup.add(headPivot);
    return null;
  };

  const driverHelmet = mountCrewMember(driverSpecId, hx, hy, hz, true)!;

  if (coDriverHelmetPos) {
    mountCrewMember(
      coDriverSpecId,
      coDriverHelmetPos[0],
      coDriverHelmetPos[1] - roofDrop,
      coDriverHelmetPos[2],
      false
    );
  } else {
    mountCrewMember(coDriverSpecId, -hx, hy - 0.015, hz, false);
  }

  return { helmet: driverHelmet, crewGroup };
}
