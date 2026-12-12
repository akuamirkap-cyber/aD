import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import {
  AnimationMode,
  BONE_NAMES,
  RiggedCharacterInstance,
} from '../types/character';
import { resetToTPose, updateCharacterAnimation } from './poseEngine';

function bakeAnimationClip(
  char: RiggedCharacterInstance,
  clipName: string,
  mode: AnimationMode,
  duration: number,
  fps = 24,
  bonePrefix = ''
): THREE.AnimationClip {
  const numFrames = Math.max(2, Math.round(duration * fps) + 1);
  const times: number[] = [];
  const quatData: Record<string, number[]> = {};
  const hipsPosData: number[] = [];

  for (const name of BONE_NAMES) {
    quatData[name] = [];
  }

  const dt = duration / Math.max(1, numFrames - 1);

  for (let f = 0; f < numFrames; f++) {
    const t = f * dt;
    times.push(t);

    let blend: number | null = null;
    if (clipName.includes('Idle_To_Reference')) {
      const u = t / duration;
      blend = u < 0.5 ? Math.min(1, u * 2.2) : Math.max(0, (1 - u) * 2.2);
    }

    updateCharacterAnimation(char, mode, t, f === 0 ? 0.016 : dt, {
      carX: -99,
      carSpeed: 0,
      carActive: false,
      manualRefBlend: blend,
    });
    char.armatureGroup.updateMatrixWorld(true);

    const hp = char.boneMap.Hips.position;
    hipsPosData.push(hp.x, hp.y, hp.z);

    for (const name of BONE_NAMES) {
      const q = char.boneMap[name].quaternion;
      quatData[name].push(q.x, q.y, q.z, q.w);
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];
  tracks.push(
    new THREE.VectorKeyframeTrack(`${bonePrefix}Hips.position`, times, hipsPosData)
  );

  for (const name of BONE_NAMES) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${bonePrefix}${name}.quaternion`,
        times,
        quatData[name]
      )
    );
  }

  return new THREE.AnimationClip(clipName, duration, tracks);
}

function triggerBlobDownload(buffer: ArrayBuffer, filename: string) {
  const blob = new Blob([buffer], { type: 'model/gltf-binary' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export async function exportSingleCharacterGLB(
  char: RiggedCharacterInstance,
  restPoseMode: 'reference' | 't-pose' = 'reference',
  includeSeatAndWheel = true
): Promise<void> {
  const exporter = new GLTFExporter();

  const savedBoneQuats = BONE_NAMES.map((n) => char.boneMap[n].quaternion.clone());
  const savedHipsPos = char.boneMap.Hips.position.clone();

  const clips: THREE.AnimationClip[] = [
    bakeAnimationClip(char, '01_Reference_Pose', 'reference-static', 0.5, 10),
    bakeAnimationClip(char, '02_Natural_Idle', 'natural-idle', 3.2, 20),
    bakeAnimationClip(char, '03_Idle_To_Reference_Transition', 'idle-to-reference', 3.6, 24),
    bakeAnimationClip(
      char,
      char.spec.category === 'rally-crew'
        ? '04_Cockpit_Drive_Or_ReadPacenotes'
        : '04_Signature_Action',
      char.spec.category === 'rally-crew' ? 'cockpit-attack' : 'signature-action',
      3.2,
      24
    ),
    bakeAnimationClip(char, '05_Shared_Cheer', 'shared-cheer', 2.0, 24),
    bakeAnimationClip(char, '06_GroupB_Dodge', 'shared-dodge', 2.2, 24),
  ];

  if (restPoseMode === 't-pose') {
    resetToTPose(char);
  } else {
    updateCharacterAnimation(char, 'reference-static', 0, 0, {
      carX: -99,
      carSpeed: 0,
      carActive: false,
      manualRefBlend: null,
    });
  }
  char.armatureGroup.updateMatrixWorld(true);

  // Temporarily detach runtime-only VFX helpers (volumetric headlamp cones, lights, emitter anchors)
  const detachedVfx: Array<{ obj: THREE.Object3D; parent: THREE.Object3D }> = [];
  char.armatureGroup.traverse((obj) => {
    if (obj.userData?.excludeFromExport && obj.parent) {
      detachedVfx.push({ obj, parent: obj.parent });
    }
  });
  for (const d of detachedVfx) {
    d.parent.remove(d.obj);
  }

  const shouldIncludeChair =
    !!char.chairGroup && includeSeatAndWheel && restPoseMode !== 't-pose';
  const exportRoot = shouldIncludeChair ? new THREE.Group() : char.armatureGroup;
  let chairOrigParent: THREE.Object3D | null = null;
  const armOrigParent = char.armatureGroup.parent!;

  if (shouldIncludeChair && char.chairGroup && exportRoot !== char.armatureGroup) {
    exportRoot.name = `RallyAsset_${char.spec.code}`;
    chairOrigParent = char.chairGroup.parent;
    char.chairGroup.visible = true;
    exportRoot.add(char.armatureGroup);
    exportRoot.add(char.chairGroup);
    exportRoot.updateMatrixWorld(true);
  }

  const restoreSingle = () => {
    for (const d of detachedVfx) {
      d.parent.add(d.obj);
    }
    if (char.chairGroup && chairOrigParent) {
      armOrigParent.add(char.armatureGroup);
      chairOrigParent.add(char.chairGroup);
    }
    BONE_NAMES.forEach((n, idx) => char.boneMap[n].quaternion.copy(savedBoneQuats[idx]));
    char.boneMap.Hips.position.copy(savedHipsPos);
    char.rootGroup.updateMatrixWorld(true);
  };

  return new Promise((resolve, reject) => {
    exporter.parse(
      exportRoot,
      (result) => {
        restoreSingle();
        if (result instanceof ArrayBuffer) {
          triggerBlobDownload(result, `${char.spec.code}_PS1_Rigged.glb`);
          resolve();
        } else {
          reject(new Error('Expected binary GLB output'));
        }
      },
      (err) => {
        restoreSingle();
        reject(err);
      },
      {
        binary: true,
        animations: clips,
      }
    );
  });
}

export async function exportAllPackGLB(
  characters: RiggedCharacterInstance[],
  packLabel = 'All28'
): Promise<void> {
  const exporter = new GLTFExporter();
  const packScene = new THREE.Group();
  packScene.name = `RallyCharacters_${packLabel}_Rigged`;

  const savedParents: Array<{
    armature: THREE.Group;
    parent: THREE.Object3D;
    pos: THREE.Vector3;
    rot: THREE.Euler;
    quats: THREE.Quaternion[];
    hipsPos: THREE.Vector3;
    chair?: THREE.Group;
    chairParent?: THREE.Object3D | null;
    chairPos?: THREE.Vector3;
    chairRot?: THREE.Euler;
  }> = [];

  const detachedPackVfx: Array<{ obj: THREE.Object3D; parent: THREE.Object3D }> = [];

  characters.forEach((char, idx) => {
    char.armatureGroup.traverse((obj) => {
      if (obj.userData?.excludeFromExport && obj.parent) {
        detachedPackVfx.push({ obj, parent: obj.parent });
      }
    });
    const quats = BONE_NAMES.map((n) => char.boneMap[n].quaternion.clone());
    const hipsPos = char.boneMap.Hips.position.clone();

    updateCharacterAnimation(char, 'reference-static', 0, 0, {
      carX: -99,
      carSpeed: 0,
      carActive: false,
      manualRefBlend: null,
    });

    const xSlot =
      characters.length <= 15
        ? (idx - (characters.length - 1) * 0.5) * 0.96
        : char.spec.lineupX;
    const zSlot = characters.length <= 15 ? 0 : char.spec.lineupZ;

    const record: (typeof savedParents)[0] = {
      armature: char.armatureGroup,
      parent: char.armatureGroup.parent!,
      pos: char.armatureGroup.position.clone(),
      rot: char.armatureGroup.rotation.clone(),
      quats,
      hipsPos,
    };

    packScene.add(char.armatureGroup);
    char.armatureGroup.position.set(xSlot, 0, zSlot);
    char.armatureGroup.rotation.set(0, char.spec.lineupYaw, 0);

    if (char.chairGroup) {
      record.chair = char.chairGroup;
      record.chairParent = char.chairGroup.parent;
      record.chairPos = char.chairGroup.position.clone();
      record.chairRot = char.chairGroup.rotation.clone();
      char.chairGroup.visible = true;
      packScene.add(char.chairGroup);
      char.chairGroup.position.set(xSlot, 0, zSlot);
      char.chairGroup.rotation.set(0, char.spec.lineupYaw, 0);
    }

    savedParents.push(record);

    for (const n of BONE_NAMES) {
      char.boneMap[n].name = `C${char.spec.id}_${n}`;
    }
  });

  for (const d of detachedPackVfx) {
    d.parent.remove(d.obj);
  }

  packScene.updateMatrixWorld(true);

  const restoreAll = () => {
    for (const d of detachedPackVfx) {
      d.parent.add(d.obj);
    }
    characters.forEach((char, idx) => {
      const s = savedParents[idx];
      for (const n of BONE_NAMES) {
        char.boneMap[n].name = n;
      }
      s.parent.add(s.armature);
      s.armature.position.copy(s.pos);
      s.armature.rotation.copy(s.rot);
      if (s.chair && s.chairParent && s.chairPos && s.chairRot) {
        s.chairParent.add(s.chair);
        s.chair.position.copy(s.chairPos);
        s.chair.rotation.copy(s.chairRot);
      }
      BONE_NAMES.forEach((n, bIdx) => char.boneMap[n].quaternion.copy(s.quats[bIdx]));
      char.boneMap.Hips.position.copy(s.hipsPos);
      char.rootGroup.updateMatrixWorld(true);
    });
  };

  return new Promise((resolve, reject) => {
    exporter.parse(
      packScene,
      (result) => {
        restoreAll();
        if (result instanceof ArrayBuffer) {
          triggerBlobDownload(
            result,
            `RallyAssets_${packLabel}_PS1_ArtOfRally_Rigged.glb`
          );
          resolve();
        } else {
          reject(new Error('Expected binary GLB output'));
        }
      },
      (err) => {
        restoreAll();
        reject(err);
      },
      { binary: true }
    );
  });
}
