import * as THREE from 'three';
import { BoneName, RiggedCharacterInstance } from '../types/character';

export interface SkeletonVisualizer {
  group: THREE.Group;
  update: (
    visible: boolean,
    selectedCharId: number | null,
    selectedBoneName: BoneName
  ) => void;
  dispose: () => void;
}

export function createSkeletonVisualizer(
  scene: THREE.Scene,
  characters: RiggedCharacterInstance[]
): SkeletonVisualizer {
  const group = new THREE.Group();
  group.name = '__SkeletonVisualizerOverlay';
  scene.add(group);

  const helpers: THREE.SkeletonHelper[] = [];
  const jointGeo = new THREE.OctahedronGeometry(0.022, 0);
  const selectedJointGeo = new THREE.OctahedronGeometry(0.04, 0);

  const matNormal = new THREE.MeshBasicMaterial({
    color: '#22d3ee',
    depthTest: false,
    transparent: true,
    opacity: 0.85,
  });
  const matSelectedChar = new THREE.MeshBasicMaterial({
    color: '#38bdf8',
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const matActiveBone = new THREE.MeshBasicMaterial({
    color: '#facc15',
    depthTest: false,
  });

  const jointMarkers: Array<{
    charId: number;
    boneName: BoneName;
    bone: THREE.Bone;
    mesh: THREE.Mesh;
  }> = [];

  for (const char of characters) {
    const helper = new THREE.SkeletonHelper(char.armatureGroup);
    const hMat = helper.material as THREE.LineBasicMaterial;
    hMat.depthTest = false;
    hMat.transparent = true;
    hMat.opacity = 0.9;
    helper.renderOrder = 998;
    group.add(helper);
    helpers.push(helper);

    for (const bone of char.bones) {
      const m = new THREE.Mesh(jointGeo, matNormal);
      m.renderOrder = 999;
      group.add(m);
      jointMarkers.push({
        charId: char.spec.id,
        boneName: bone.name as BoneName,
        bone,
        mesh: m,
      });
    }
  }

  const tmpPos = new THREE.Vector3();

  const update = (
    visible: boolean,
    selectedCharId: number | null,
    selectedBoneName: BoneName
  ) => {
    group.visible = visible;
    if (!visible) return;

    for (const item of jointMarkers) {
      item.bone.getWorldPosition(tmpPos);
      item.mesh.position.copy(tmpPos);

      const isActiveChar =
        selectedCharId === null || item.charId === selectedCharId;
      const isHighlightedBone =
        item.charId === selectedCharId && item.boneName === selectedBoneName;

      if (isHighlightedBone) {
        item.mesh.geometry = selectedJointGeo;
        item.mesh.material = matActiveBone;
        item.mesh.visible = true;
      } else {
        item.mesh.geometry = jointGeo;
        item.mesh.material =
          item.charId === selectedCharId ? matSelectedChar : matNormal;
        item.mesh.visible = isActiveChar || selectedCharId === null;
      }
    }
  };

  const dispose = () => {
    scene.remove(group);
    jointGeo.dispose();
    selectedJointGeo.dispose();
    matNormal.dispose();
    matSelectedChar.dispose();
    matActiveBone.dispose();
    for (const h of helpers) h.dispose();
  };

  return { group, update, dispose };
}
