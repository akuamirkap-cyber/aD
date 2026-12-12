import * as THREE from 'three';
import {
  AnimationMode,
  BONE_NAMES,
  BoneName,
  EulerTuple,
  PoseMap,
  QuatPoseMap,
  RiggedCharacterInstance,
} from '../types/character';

const tmpS = new THREE.Vector3();
const tmpE0 = new THREE.Vector3();
const tmpW0 = new THREE.Vector3();
const tmpST = new THREE.Vector3();
const tmpUST = new THREE.Vector3();
const tmpPole = new THREE.Vector3();
const tmpElbow = new THREE.Vector3();
const tmpWrist = new THREE.Vector3();
const tmpDirUpper = new THREE.Vector3();
const tmpDirLower = new THREE.Vector3();
const tmpAxisBind = new THREE.Vector3();
const tmpPoleCur = new THREE.Vector3();
const tmpCross = new THREE.Vector3();

const tmpQParent = new THREE.Quaternion();
const tmpQSwing = new THREE.Quaternion();
const tmpQTwist = new THREE.Quaternion();
const tmpQUpperWorld = new THREE.Quaternion();
const tmpQLowerWorld = new THREE.Quaternion();
const tmpQDelta = new THREE.Quaternion();
const tmpQTarget = new THREE.Quaternion();
const tmpQIdle = new THREE.Quaternion();
const tmpQRef = new THREE.Quaternion();
const tmpQOffset = new THREE.Quaternion();
const tmpEuler = new THREE.Euler();

export interface RallyAnimationContext {
  carX: number;
  carZ?: number;
  carSpeed: number;
  carVelX?: number;
  carActive: boolean;
  manualRefBlend: number | null;
  onCameraFlash?: (worldPos: THREE.Vector3) => void;
}

/**
 * Shared 6.6-second rally start countdown phase helper:
 * indices 0..4 => '5', '4', '3', '2', '1' (1.0s each), index 5 => 'GO!' (1.6s)
 */
export function getCountdownPhase(time: number): {
  stepIndex: number;
  stepProgress: number;
  isGo: boolean;
} {
  const cycle = 6.6;
  const t = ((time % cycle) + cycle) % cycle;
  if (t < 5.0) {
    const stepIndex = Math.min(4, Math.floor(t));
    return { stepIndex, stepProgress: t - stepIndex, isGo: false };
  }
  return { stepIndex: 5, stepProgress: (t - 5.0) / 1.6, isGo: true };
}

function setBoneWorldQuaternion(bone: THREE.Bone, worldQuat: THREE.Quaternion) {
  const parent = bone.parent;
  if (parent) {
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(tmpQParent);
    bone.quaternion.copy(tmpQParent).invert().multiply(worldQuat);
  } else {
    bone.quaternion.copy(worldQuat);
  }
  bone.updateMatrixWorld(true);
}

/**
 * Twist-Free Two-Bone Arm IK with Subtle Natural Clavicle Motion.
 * Works seamlessly with the spherical shoulder socket so shoulders stay 100% smooth!
 */
function solveTwoBoneArmIK(
  char: RiggedCharacterInstance,
  side: 'L' | 'R',
  wristTarget: THREE.Vector3,
  elbowPole: THREE.Vector3
) {
  const clavicle = side === 'L' ? char.boneMap.Shoulder_L : char.boneMap.Shoulder_R;
  const upperBone = side === 'L' ? char.boneMap.UpperArm_L : char.boneMap.UpperArm_R;
  const lowerBone = side === 'L' ? char.boneMap.LowerArm_L : char.boneMap.LowerArm_R;
  const handBone = side === 'L' ? char.boneMap.Hand_L : char.boneMap.Hand_R;
  const restDir = new THREE.Vector3(side === 'L' ? 1 : -1, 0, 0);
  const sgn = side === 'L' ? 1 : -1;

  const chestWorldPos = new THREE.Vector3();
  char.boneMap.Chest.getWorldPosition(chestWorldPos);
  const h = char.spec.heightScale;
  const socketHeight = chestWorldPos.y + 0.112 * h;

  const relY = (wristTarget.y - socketHeight) / Math.max(0.35, 0.5 * h);
  const elevZ = THREE.MathUtils.clamp(relY * 0.08, -0.03, 0.12) * sgn;
  const protractY = THREE.MathUtils.clamp(
    (wristTarget.z - chestWorldPos.z) * 0.18,
    -0.04,
    0.1
  );
  clavicle.rotation.set(0, -sgn * protractY, elevZ);

  upperBone.quaternion.identity();
  lowerBone.quaternion.identity();
  char.armatureGroup.updateMatrixWorld(true);

  upperBone.getWorldPosition(tmpS);
  lowerBone.getWorldPosition(tmpE0);
  handBone.getWorldPosition(tmpW0);

  const L1 = tmpS.distanceTo(tmpE0);
  const L2 = tmpE0.distanceTo(tmpW0);

  tmpST.subVectors(wristTarget, tmpS);
  const rawDist = tmpST.length();
  const minDist = Math.abs(L1 - L2) + 0.015;
  const maxDist = (L1 + L2) * 0.985;
  const dist = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

  if (rawDist < 1e-5) {
    tmpUST.set(0, -1, 0);
  } else {
    tmpUST.copy(tmpST).divideScalar(rawDist);
  }

  tmpPole.subVectors(elbowPole, tmpS);
  tmpPole.addScaledVector(tmpUST, -tmpPole.dot(tmpUST));
  if (tmpPole.lengthSq() < 1e-6) {
    tmpPole.set(0, 0, -1);
  } else {
    tmpPole.normalize();
  }

  const cosAlpha = THREE.MathUtils.clamp(
    (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist),
    -1,
    1
  );
  const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

  tmpElbow
    .copy(tmpS)
    .addScaledVector(tmpUST, L1 * cosAlpha)
    .addScaledVector(tmpPole, L1 * sinAlpha);

  tmpWrist.copy(tmpS).addScaledVector(tmpUST, dist);

  const shoulderParent = upperBone.parent!;
  shoulderParent.getWorldQuaternion(tmpQParent);
  tmpAxisBind.copy(restDir).applyQuaternion(tmpQParent).normalize();
  tmpDirUpper.subVectors(tmpElbow, tmpS).normalize();

  tmpQSwing.setFromUnitVectors(tmpAxisBind, tmpDirUpper);
  tmpQUpperWorld.copy(tmpQSwing).multiply(tmpQParent);

  tmpPoleCur.set(0, 0, -1).applyQuaternion(tmpQUpperWorld);
  tmpPoleCur.addScaledVector(tmpDirUpper, -tmpPoleCur.dot(tmpDirUpper));
  const desiredBack = tmpPole.clone();
  desiredBack.addScaledVector(tmpDirUpper, -desiredBack.dot(tmpDirUpper));

  if (tmpPoleCur.lengthSq() > 1e-5 && desiredBack.lengthSq() > 1e-5) {
    tmpPoleCur.normalize();
    desiredBack.normalize();
    const dotP = THREE.MathUtils.clamp(tmpPoleCur.dot(desiredBack), -1, 1);
    tmpCross.crossVectors(tmpPoleCur, desiredBack);
    let twistAngle = Math.atan2(tmpCross.dot(tmpDirUpper), dotP);
    twistAngle = THREE.MathUtils.clamp(twistAngle, -0.52, 0.52);
    tmpQTwist.setFromAxisAngle(tmpDirUpper, twistAngle);
    tmpQUpperWorld.premultiply(tmpQTwist);
  }

  setBoneWorldQuaternion(upperBone, tmpQUpperWorld);

  tmpAxisBind.copy(restDir).applyQuaternion(tmpQUpperWorld).normalize();
  tmpDirLower.subVectors(tmpWrist, tmpElbow).normalize();

  tmpQSwing.setFromUnitVectors(tmpAxisBind, tmpDirLower);
  tmpQLowerWorld.copy(tmpQSwing).multiply(tmpQUpperWorld);
  setBoneWorldQuaternion(lowerBone, tmpQLowerWorld);
}

export function resetToTPose(char: RiggedCharacterInstance) {
  const h = char.spec.heightScale;
  for (const name of BONE_NAMES) {
    char.boneMap[name].rotation.set(0, 0, 0);
  }
  char.boneMap.Hips.position.set(0, 0.93 * h, 0);
  char.armatureGroup.updateMatrixWorld(true);
}

function captureCurrentBonesAsPose(
  char: RiggedCharacterInstance
): { eulerMap: PoseMap; quatMap: QuatPoseMap } {
  const eulerMap: PoseMap = {};
  const quatMap: QuatPoseMap = {};
  for (const name of BONE_NAMES) {
    const b = char.boneMap[name];
    eulerMap[name] = [b.rotation.x, b.rotation.y, b.rotation.z];
    quatMap[name] = b.quaternion.clone();
  }
  return { eulerMap, quatMap };
}

function makeOrthonormalQuat(
  axisX: THREE.Vector3,
  axisYHint: THREE.Vector3
): THREE.Quaternion {
  const ux = axisX.clone().normalize();
  const uy = axisYHint.clone().addScaledVector(ux, -axisYHint.dot(ux)).normalize();
  const uz = new THREE.Vector3().crossVectors(ux, uy).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(ux, uy, uz)
  );
}

function getSeatedBaseHips(char: RiggedCharacterInstance): { y: number; z: number } {
  const h = char.spec.heightScale;
  if (char.spec.category === 'rally-crew') {
    const y = (char.spec.crewRole === 'codriver' ? 0.44 : 0.46) * h;
    return { y, z: -0.055 * h };
  }
  if (char.spec.isSeated) {
    return { y: 0.525 * h, z: -0.05 * h };
  }
  if (char.spec.isSquatting) {
    // Deep natural trackside squat with soles 100% flat on floor!
    return { y: 0.385 * h, z: -0.085 * h };
  }
  return { y: 0.93 * h, z: 0 };
}

export function computeAndCachePoses(char: RiggedCharacterInstance) {
  const savedPos = char.rootGroup.position.clone();
  const savedQuat = char.rootGroup.quaternion.clone();

  char.rootGroup.position.set(0, 0, 0);
  char.rootGroup.quaternion.identity();

  const h = char.spec.heightScale;
  const sw = char.spec.shoulderScale * h;
  const hs = h * char.spec.headScale;
  const b = char.boneMap;
  const id = char.spec.id;

  // ===========================================================================
  // PART A: NATURAL RELAXED IDLE POSE
  // ===========================================================================
  resetToTPose(char);

  if (char.spec.category === 'rally-crew') {
    const baseHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, baseHips.y, baseHips.z);
    // Reclined motorsport bucket seat posture, legs extended forward toward pedalbox/footrest!
    b.Spine.rotation.set(-0.12, 0, 0);
    b.Chest.rotation.set(0.06, 0, 0);
    b.Neck.rotation.set(0.08, 0, 0);
    b.Head.rotation.set(0.02, 0.04, 0);

    // Thighs angled cleanly at -1.58 rad (~90.5 deg) so knees clear the front seat cushion with zero clipping!
    b.UpperLeg_L.rotation.set(-1.58, 0.04, 0.03);
    b.LowerLeg_L.rotation.set(1.04, 0, 0);
    b.Foot_L.rotation.set(0.28, 0.04, -0.03);

    b.UpperLeg_R.rotation.set(-1.58, -0.04, -0.03);
    b.LowerLeg_R.rotation.set(1.04, 0, 0);
    b.Foot_R.rotation.set(0.28, -0.04, 0.03);
    char.armatureGroup.updateMatrixWorld(true);

    if (char.spec.crewRole === 'driver') {
      // Pre-stage Start-Line Idle: Left hand resting casually on top of steering wheel, right hand resting on lap/shifter!
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.05 * sw, 0.99 * h, 0.34 * h),
        new THREE.Vector3(0.28 * sw, 0.68 * h, 0.12 * h)
      );
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.18 * sw, 0.68 * h, 0.24 * h),
        new THREE.Vector3(-0.28 * sw, 0.66 * h, 0.02 * h)
      );
    } else {
      // Co-Driver Pre-Stage Idle: Both upturned 5-finger hands supporting the open Pacenotes Book on lap!
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.138 * h, 0.70 * h, 0.22 * h),
        new THREE.Vector3(0.28 * sw, 0.63 * h, 0.02 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_L,
        makeOrthonormalQuat(
          new THREE.Vector3(-0.98, 0.0, 0.18),
          new THREE.Vector3(0.0, -0.88, 0.47)
        )
      );
      b.Prop_L.rotation.set(0, 0, 0);

      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.138 * h, 0.70 * h, 0.24 * h),
        new THREE.Vector3(-0.28 * sw, 0.63 * h, 0.02 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_R,
        makeOrthonormalQuat(
          new THREE.Vector3(-0.98, 0.0, -0.18),
          new THREE.Vector3(0.0, -0.88, 0.47)
        )
      );
    }
  } else if (char.spec.isSquatting) {
    // Natural Relaxed Trackside Squat ("jongkok santai siku bertumpu di lutut")!
    const sqHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, sqHips.y, sqHips.z);
    b.Spine.rotation.set(0.28, 0.04, 0);
    b.Chest.rotation.set(0.18, 0.05, 0);
    b.Neck.rotation.set(-0.24, 0.06, 0);
    b.Head.rotation.set(-0.18, 0.08, 0);

    b.UpperLeg_L.rotation.set(-1.89, 0.22, 0.15);
    b.LowerLeg_L.rotation.set(2.17, 0, 0);
    b.Foot_L.rotation.set(-0.28, 0.18, -0.06);

    b.UpperLeg_R.rotation.set(-1.89, -0.22, -0.15);
    b.LowerLeg_R.rotation.set(2.17, 0, 0);
    b.Foot_R.rotation.set(-0.28, -0.18, 0.06);
    char.armatureGroup.updateMatrixWorld(true);

    if (id === 39) {
      // #39 Crouching Impact-Wrench Mechanic Idle: Holding wheel gun ready beside right knee
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.14 * sw, 0.54 * h, 0.32 * h),
        new THREE.Vector3(-0.28 * sw, 0.60 * h, 0.16 * h)
      );
      setBoneWorldQuaternion(
        b.Prop_R,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0.28, 0.08, 0))
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.10 * sw, 0.52 * h, 0.36 * h),
        new THREE.Vector3(0.24 * sw, 0.56 * h, 0.22 * h)
      );
    } else {
      // Forearms draped casually over knees with hands relaxed in front!
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.07 * sw, 0.50 * h, 0.38 * h),
        new THREE.Vector3(-0.22 * sw, 0.54 * h, 0.26 * h)
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.07 * sw, 0.51 * h, 0.38 * h),
        new THREE.Vector3(0.22 * sw, 0.54 * h, 0.26 * h)
      );
    }
    b.Jaw.rotation.set(0.01, 0, 0);
    b.Brow_L.rotation.set(-0.02, 0, 0.05);
    b.Brow_R.rotation.set(-0.02, 0, -0.05);
  } else if (char.spec.isSeated) {
    // #12 Elderly Grandpa Seated in Folding Camp Chair (Zero leg-canvas clipping!)
    b.Hips.position.set(0, 0.525 * h, -0.05 * h);
    b.Spine.rotation.set(-0.08, 0.03, 0);
    b.Chest.rotation.set(-0.06, 0.04, 0);
    b.Neck.rotation.set(0.1, 0.06, 0);
    b.Head.rotation.set(0.04, 0.08, 0);

    b.UpperLeg_L.rotation.set(-1.54, 0.09, 0.05);
    b.LowerLeg_L.rotation.set(1.48, 0, 0);
    b.Foot_L.rotation.set(0.06, 0.08, -0.04);

    b.UpperLeg_R.rotation.set(-1.54, -0.09, -0.05);
    b.LowerLeg_R.rotation.set(1.48, 0, 0);
    b.Foot_R.rotation.set(0.06, -0.08, 0.04);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.18 * sw, 0.67 * h, 0.12 * h),
      new THREE.Vector3(-0.28 * sw, 0.68 * h, -0.1 * h)
    );
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.2 * sw, 0.65 * h, 0.1 * h),
      new THREE.Vector3(0.28 * sw, 0.68 * h, -0.1 * h)
    );
  } else {
    const leanDir = id % 2 === 0 ? 1 : -1;
    b.Spine.rotation.set(0.015, leanDir * 0.03, -leanDir * 0.025);
    b.Chest.rotation.set(0.01, leanDir * 0.03, -leanDir * 0.02);
    b.Neck.rotation.set(0.01, -leanDir * 0.05, 0);
    b.Head.rotation.set(0.01, -leanDir * 0.07, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.05, -0.055);
    b.LowerLeg_R.rotation.set(0.04, 0, 0);
    b.Foot_R.rotation.set(-0.04, -0.05, 0.05);

    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.055);
    b.LowerLeg_L.rotation.set(0.07, 0, 0);
    b.Foot_L.rotation.set(-0.03, 0.06, -0.05);
    char.armatureGroup.updateMatrixWorld(true);

    if (id === 2) {
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.05 * sw, 1.12 * h, 0.19 * h),
        new THREE.Vector3(-0.28 * sw, 1.1 * h, 0.02 * h)
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.21 * sw, 0.9 * h, 0.09 * h),
        new THREE.Vector3(0.31 * sw, 1.12 * h, -0.06 * h)
      );
      setBoneWorldQuaternion(
        b.Prop_R,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, Math.PI * 0.5, 0))
      );
    } else if (id === 6 || id === 19) {
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.14 * sw, 1.04 * h, 0.17 * h),
        new THREE.Vector3(-0.29 * sw, 1.1 * h, -0.02 * h)
      );
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.21 * sw, 0.9 * h, 0.08 * h),
        new THREE.Vector3(0.31 * sw, 1.12 * h, -0.06 * h)
      );
    } else if (id === 8) {
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.08 * sw, 1.08 * h, 0.19 * h),
        new THREE.Vector3(-0.28 * sw, 1.08 * h, 0.02 * h)
      );
      setBoneWorldQuaternion(
        b.Prop_R,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.55, -Math.PI * 0.4, 0, 'YXZ'))
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.21 * sw, 0.9 * h, 0.09 * h),
        new THREE.Vector3(0.31 * sw, 1.12 * h, -0.05 * h)
      );
    } else if (id === 10) {
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.18 * sw, 0.89 * h, 0.12 * h),
        new THREE.Vector3(-0.31 * sw, 1.12 * h, -0.04 * h)
      );
      const poleY = new THREE.Vector3(0.35, 0.92, 0.15).normalize();
      const hangHint = new THREE.Vector3(0.3, -0.85, 0.4).normalize();
      const bx = new THREE.Vector3().crossVectors(poleY, hangHint).normalize();
      const bz = new THREE.Vector3().crossVectors(bx, poleY).normalize();
      setBoneWorldQuaternion(
        b.Prop_R,
        new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(bx, poleY, bz))
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.21 * sw, 0.9 * h, 0.08 * h),
        new THREE.Vector3(0.31 * sw, 1.12 * h, -0.06 * h)
      );
    } else if (id === 13) {
      // DSLR Photographer Idle: Holding DSLR grip with Right Hand + Cradling White Lens with upturned Left Hand at chest!
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.088 * h, 1.15 * h, 0.145 * h),
        new THREE.Vector3(-0.29 * sw, 1.04 * h, 0.04 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_R,
        makeOrthonormalQuat(
          new THREE.Vector3(0.0, 0.24, -0.97),
          new THREE.Vector3(-1.0, 0.0, 0.0)
        )
      );
      b.Prop_R.rotation.set(0, 0, 0);

      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.042 * h, 1.07 * h, 0.265 * h),
        new THREE.Vector3(0.27 * sw, 1.02 * h, 0.06 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_L,
        makeOrthonormalQuat(
          new THREE.Vector3(-0.80, 0.12, 0.58),
          new THREE.Vector3(0.0, -0.96, -0.26)
        )
      );
    } else if (id === 14) {
      // Pro Cinema Videographer Idle: Both 5-finger hands gripping the twin front rosette handles on Chest!
      char.armatureGroup.updateMatrixWorld(true);
      const gripR = b.Chest.localToWorld(
        new THREE.Vector3(-0.20 * sw, 0.068 * h, 0.245 * h)
      );
      const gripL = b.Chest.localToWorld(
        new THREE.Vector3(-0.038 * sw, 0.068 * h, 0.255 * h)
      );
      solveTwoBoneArmIK(
        char,
        'R',
        gripR,
        new THREE.Vector3(-0.33 * sw, 1.08 * h, 0.10 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_R,
        makeOrthonormalQuat(
          new THREE.Vector3(-0.15, 0.0, -0.98),
          new THREE.Vector3(-0.98, 0.0, 0.15)
        )
      );
      solveTwoBoneArmIK(
        char,
        'L',
        gripL,
        new THREE.Vector3(0.25 * sw, 1.08 * h, 0.12 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_L,
        makeOrthonormalQuat(
          new THREE.Vector3(-0.15, 0.0, 0.98),
          new THREE.Vector3(0.98, 0.0, 0.15)
        )
      );
    } else if (id === 15) {
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.11 * sw, 1.14 * h, 0.2 * h),
        new THREE.Vector3(0.29 * sw, 1.06 * h, 0.04 * h)
      );
      setBoneWorldQuaternion(b.Prop_L, new THREE.Quaternion());
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(0.04 * sw, 1.2 * h, 0.21 * h),
        new THREE.Vector3(-0.27 * sw, 1.06 * h, 0.08 * h)
      );
    } else if (id === 30 || id === 31) {
      // Streetwear Pullover Hoodie Idle: Hands resting coolly at front kangaroo pouch pocket!
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.11 * sw, 0.99 * h, 0.16 * h),
        new THREE.Vector3(-0.29 * sw, 1.10 * h, -0.02 * h)
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.11 * sw, 0.99 * h, 0.16 * h),
        new THREE.Vector3(0.29 * sw, 1.10 * h, -0.02 * h)
      );
    } else if (id === 36) {
      // #36 Start Marshall Idle: Countdown board lowered comfortably at waist height
      const wR = new THREE.Vector3(-0.22 * h, 1.01 * h, 0.22 * h);
      const poleR = new THREE.Vector3(-0.34 * sw, 1.12 * h, -0.02 * h);
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      char.armatureGroup.updateMatrixWorld(true);
      const pRCur = new THREE.Vector3();
      b.Prop_R.getWorldPosition(pRCur);
      wR.add(new THREE.Vector3(-0.21 * h, 0.96 * h, 0.25 * h).sub(pRCur));
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0, 0)));
      char.armatureGroup.updateMatrixWorld(true);
      const handleL = b.Prop_R.localToWorld(new THREE.Vector3(0.42 * h, 0, 0));
      solveTwoBoneArmIK(char, 'L', handleL.add(new THREE.Vector3(0.02 * h, 0.03 * h, -0.03 * h)), new THREE.Vector3(0.34 * sw, 1.12 * h, -0.02 * h));
    } else if (id === 37 || id === 38) {
      // #37 Checkered / #38 Yellow Flagman Idle: Flag held poised at side, cloth clearly visible
      solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.21 * sw, 0.94 * h, 0.14 * h), new THREE.Vector3(-0.32 * sw, 1.12 * h, -0.04 * h));
      const poleY = new THREE.Vector3(-0.24, 0.95, 0.18).normalize();
      const clothHint = new THREE.Vector3(0.86, -0.1, 0.48).normalize();
      const bx = new THREE.Vector3().crossVectors(poleY, clothHint).normalize();
      const bz = new THREE.Vector3().crossVectors(bx, poleY).normalize();
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(bx, poleY, bz)));
      if (id === 38) {
        solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.18 * sw, 1.02 * h, 0.16 * h), new THREE.Vector3(0.30 * sw, 1.10 * h, -0.02 * h));
        setBoneWorldQuaternion(b.Prop_L, new THREE.Quaternion());
      } else {
        solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.21 * sw, 0.90 * h, 0.08 * h), new THREE.Vector3(0.31 * sw, 1.12 * h, -0.06 * h));
      }
    } else if (id === 40) {
      // #40 Quick-Jack Mechanic Idle: Resting both hands on T-bar with rollers grounded cleanly at y=0!
      const wR = new THREE.Vector3(-0.20 * h, 1.00 * h, 0.23 * h);
      const poleR = new THREE.Vector3(-0.33 * sw, 1.12 * h, -0.02 * h);
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      char.armatureGroup.updateMatrixWorld(true);
      const pRCur = new THREE.Vector3();
      b.Prop_R.getWorldPosition(pRCur);
      wR.add(new THREE.Vector3(-0.19 * h, 0.968 * h, 0.25 * h).sub(pRCur));
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
      char.armatureGroup.updateMatrixWorld(true);
      const handleL = b.Prop_R.localToWorld(new THREE.Vector3(0.38 * h, 0, 0));
      solveTwoBoneArmIK(char, 'L', handleL.add(new THREE.Vector3(0.015 * h, 0.035 * h, -0.02 * h)), new THREE.Vector3(0.33 * sw, 1.12 * h, -0.02 * h));
    } else if (id === 41) {
      // #41 Gravel Spare Tire Mechanic Idle: Both hands firmly gripping outer tire treads!
      char.armatureGroup.updateMatrixWorld(true);
      const gripR = b.Chest.localToWorld(new THREE.Vector3(-0.278 * h, -0.105 * h, 0.225 * h));
      const gripL = b.Chest.localToWorld(new THREE.Vector3(0.278 * h, -0.105 * h, 0.225 * h));
      solveTwoBoneArmIK(char, 'R', gripR, new THREE.Vector3(-0.40 * sw, 1.07 * h, 0.05 * h));
      solveTwoBoneArmIK(char, 'L', gripL, new THREE.Vector3(0.40 * sw, 1.07 * h, 0.05 * h));
    } else if (id === 42) {
      // #42 Night Headlamp Mechanic Idle: Wrench lowered at side, scanning with headlamp
      solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.21 * sw, 0.94 * h, 0.15 * h), new THREE.Vector3(-0.31 * sw, 1.12 * h, -0.04 * h));
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38, 0, 0)));
      solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.20 * sw, 0.93 * h, 0.10 * h), new THREE.Vector3(0.30 * sw, 1.12 * h, -0.05 * h));
    } else if (id === 43 || id === 46) {
      // #43 / #46 Podium Crew carrying Rally Helmet cleanly outside Left Hip flank (zero clipping!)
      solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.298 * sw, 0.93 * h, 0.06 * h), new THREE.Vector3(0.40 * sw, 1.13 * h, -0.08 * h));
      setBoneWorldQuaternion(b.Prop_L, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.06, 0.28, -0.08)));
      if (id === 46) {
        solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.16 * sw, 1.06 * h, 0.20 * h), new THREE.Vector3(-0.30 * sw, 1.08 * h, -0.02 * h));
        setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
      } else {
        solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.21 * sw, 0.92 * h, 0.09 * h), new THREE.Vector3(-0.31 * sw, 1.12 * h, -0.05 * h));
      }
    } else if (id === 44) {
      // #44 Podium Winner Idle: Holding Gold Trophy proudly at chest level with both hands
      const wR = new THREE.Vector3(-0.15 * h, 1.15 * h, 0.22 * h);
      const poleR = new THREE.Vector3(-0.32 * sw, 1.06 * h, 0.02 * h);
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      char.armatureGroup.updateMatrixWorld(true);
      const pRCur = new THREE.Vector3();
      b.Prop_R.getWorldPosition(pRCur);
      wR.add(new THREE.Vector3(-0.135 * h, 1.12 * h, 0.26 * h).sub(pRCur));
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
      char.armatureGroup.updateMatrixWorld(true);
      const handleL = b.Prop_R.localToWorld(new THREE.Vector3(0.27 * h, 0, 0));
      solveTwoBoneArmIK(char, 'L', handleL.add(new THREE.Vector3(0.02 * h, 0.01 * h, -0.03 * h)), new THREE.Vector3(0.32 * sw, 1.06 * h, 0.02 * h));
    } else if (id === 45) {
      // #45 Champagne Co-Driver Idle: Bottle held upright angled gently forward
      solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.10 * sw, 1.06 * h, 0.21 * h), new THREE.Vector3(-0.28 * sw, 1.04 * h, 0.02 * h));
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.32, 0.08, -0.22)));
      char.armatureGroup.updateMatrixWorld(true);
      const neckL = b.Prop_R.localToWorld(new THREE.Vector3(0.01 * h, 0.16 * h, 0));
      solveTwoBoneArmIK(char, 'L', neckL.add(new THREE.Vector3(0.04 * h, -0.01 * h, -0.02 * h)), new THREE.Vector3(0.28 * sw, 1.08 * h, 0.04 * h));
    } else if (id === 47) {
      // #47 Orange Flare Fan Idle: Holding lit flare safely outward away from body
      solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.27 * sw, 1.24 * h, 0.16 * h), new THREE.Vector3(-0.36 * sw, 1.12 * h, -0.02 * h));
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0, 0.28)));
      solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.19 * sw, 0.94 * h, 0.10 * h), new THREE.Vector3(0.30 * sw, 1.12 * h, -0.05 * h));
    } else if (id === 48) {
      // #48 Blue Flare Fan Idle: Holding lit blue flare safely outward on left side
      solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.27 * sw, 1.24 * h, 0.16 * h), new THREE.Vector3(0.36 * sw, 1.12 * h, -0.02 * h));
      setBoneWorldQuaternion(b.Prop_L, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0, -0.28)));
      solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.19 * sw, 0.94 * h, 0.10 * h), new THREE.Vector3(-0.30 * sw, 1.12 * h, -0.05 * h));
    } else if (id === 49) {
      // #49 Trumpet & Cowbell Idle: Trumpet lowered at chest, cowbell hanging naturally at left hand
      solveTwoBoneArmIK(char, 'R', new THREE.Vector3(-0.14 * sw, 1.08 * h, 0.20 * h), new THREE.Vector3(-0.30 * sw, 1.08 * h, 0.0 * h));
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromEuler(new THREE.Euler(0.45, -0.18, 0)));
      solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.24 * sw, 0.96 * h, 0.12 * h), new THREE.Vector3(0.32 * sw, 1.12 * h, -0.04 * h));
      setBoneWorldQuaternion(b.Prop_L, new THREE.Quaternion());
    } else if (id === 50) {
      // #50 Rain Umbrella Fan Idle: Open umbrella held steady centered over her head!
      const wR = new THREE.Vector3(-0.18 * h, 1.18 * h, 0.14 * h);
      const poleR = new THREE.Vector3(-0.30 * sw, 1.04 * h, 0.02 * h);
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      char.armatureGroup.updateMatrixWorld(true);
      const pRCur = new THREE.Vector3();
      b.Prop_R.getWorldPosition(pRCur);
      wR.add(new THREE.Vector3(-0.17 * h, 1.20 * h, 0.16 * h).sub(pRCur));
      solveTwoBoneArmIK(char, 'R', wR, poleR);
      setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.16, 0, -0.20)));
      solveTwoBoneArmIK(char, 'L', new THREE.Vector3(0.18 * sw, 0.94 * h, 0.11 * h), new THREE.Vector3(0.29 * sw, 1.12 * h, -0.04 * h));
    } else {
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.21 * sw, 0.9 * h, 0.08 * h),
        new THREE.Vector3(-0.31 * sw, 1.12 * h, -0.06 * h)
      );
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.21 * sw, 0.9 * h, 0.08 * h),
        new THREE.Vector3(0.31 * sw, 1.12 * h, -0.06 * h)
      );
    }

    // Upbeat, relaxed charismatic facial pose during Idle (never drooping/sad!)
    b.Jaw.rotation.set(0.01, 0, 0);
    b.Brow_L.rotation.set(-0.02, 0, 0.04);
    b.Brow_R.rotation.set(-0.02, 0, -0.04);
  }

  const idleSnap = captureCurrentBonesAsPose(char);
  char.spec.idlePose = idleSnap.eulerMap;
  char.idleQuats = idleSnap.quatMap;

  // ===========================================================================
  // PART B: 100% ACCURATE REFERENCE / COCKPIT RACE-ATTACK POSE
  // ===========================================================================
  resetToTPose(char);

  if (char.spec.category === 'rally-crew') {
    const baseHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, baseHips.y, baseHips.z);
    b.Spine.rotation.set(-0.1, 0, 0);
    b.Chest.rotation.set(0.08, 0, 0);

    // Zero-clipping OMP WRC-R bucket seat leg geometry: thighs clear front cushions & side bolsters!
    b.UpperLeg_L.rotation.set(-1.58, 0.04, 0.03);
    b.LowerLeg_L.rotation.set(1.04, 0, 0);
    b.Foot_L.rotation.set(0.28, 0.04, -0.03);

    b.UpperLeg_R.rotation.set(-1.58, -0.04, -0.03);
    b.LowerLeg_R.rotation.set(1.04, 0, 0);
    b.Foot_R.rotation.set(0.28, -0.04, 0.03);

    if (char.spec.crewRole === 'driver') {
      // Focused Rally Driver gripping the 9 & 3 positions of the Suede Steering Wheel with 5-finger hands!
      b.Neck.rotation.set(0.02, 0.03, 0);
      b.Head.rotation.set(-0.02, 0.04, 0);
      char.armatureGroup.updateMatrixWorld(true);

      const wheelY = (0.305 + 0.555) * h;
      const wheelZ = (-0.05 + 0.41) * h;

      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.162 * h, wheelY, wheelZ - 0.025 * h),
        new THREE.Vector3(0.28 * sw, wheelY - 0.16 * h, wheelZ - 0.22 * h)
      );
      solveTwoBoneArmIK(
        char,
        'R',
        new THREE.Vector3(-0.162 * h, wheelY, wheelZ - 0.025 * h),
        new THREE.Vector3(-0.28 * sw, wheelY - 0.16 * h, wheelZ - 0.22 * h)
      );
      b.Hand_L.rotation.set(-0.32, -0.45, 0.28);
      b.Hand_R.rotation.set(-0.32, 0.45, -0.28);
    } else {
      // Rally Co-Driver: Head tilted DOWN reading the open white Paper Pacenotes Book!
      b.Neck.rotation.set(0.17, -0.03, 0);
      b.Head.rotation.set(0.21, -0.04, 0);
      char.armatureGroup.updateMatrixWorld(true);

      // Upturned 5-finger Left Hand cradles underneath the Left Hardcover (`x = +0.138*h`),
      // tilting the open 2-page white spread 41 deg UP toward the Co-Driver's eyes!
      solveTwoBoneArmIK(
        char,
        'L',
        new THREE.Vector3(0.138 * h, 0.77 * h, 0.24 * h),
        new THREE.Vector3(0.29 * sw, 0.65 * h, 0.05 * h)
      );
      setBoneWorldQuaternion(
        b.Hand_L,
        makeOrthonormalQuat(
          new THREE.Vector3(-0.98, 0.0, 0.18),
          new THREE.Vector3(0.0, -0.76, 0.65)
        )
      );
      b.Prop_L.rotation.set(0, 0, 0);

      if (id === 26) {
        // #26 Co-Driver: Right hand raised giving a crisp corner callout gesture ("Right 3 Don't Cut!")!
        solveTwoBoneArmIK(
          char,
          'R',
          new THREE.Vector3(-0.15 * sw, 0.96 * h, 0.32 * h),
          new THREE.Vector3(-0.30 * sw, 0.72 * h, 0.10 * h)
        );
        b.Hand_R.rotation.set(-0.2, 0.35, -0.15);
      } else {
        // #22, #24, #28 Co-Drivers: Upturned 5-finger Right Hand cradles underneath the Right Hardcover!
        solveTwoBoneArmIK(
          char,
          'R',
          new THREE.Vector3(-0.138 * h, 0.77 * h, 0.26 * h),
          new THREE.Vector3(-0.29 * sw, 0.65 * h, 0.06 * h)
        );
        setBoneWorldQuaternion(
          b.Hand_R,
          makeOrthonormalQuat(
            new THREE.Vector3(-0.98, 0.0, -0.18),
            new THREE.Vector3(0.0, -0.76, 0.65)
          )
        );
      }
    }
  } else if (id === 1) {
    b.Spine.rotation.set(-0.03, 0.05, -0.035);
    b.Chest.rotation.set(-0.04, 0.06, -0.035);
    b.Neck.rotation.set(-0.04, 0.14, 0.02);
    b.Head.rotation.set(-0.06, 0.16, 0.02);

    b.UpperLeg_R.rotation.set(0.03, -0.04, -0.1);
    b.LowerLeg_R.rotation.set(0.05, 0, 0);
    b.Foot_R.rotation.set(-0.04, -0.05, 0.08);
    b.UpperLeg_L.rotation.set(-0.06, 0.08, 0.095);
    b.LowerLeg_L.rotation.set(0.08, 0, 0);
    b.Foot_L.rotation.set(-0.02, 0.08, -0.08);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 1.8 * h, 0.13 * h),
      new THREE.Vector3(-0.5 * sw, 1.5 * h, 0.16 * h)
    );
    b.Hand_R.rotation.set(0.12, 0.18, 0.05);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.22 * sw, 0.91 * h, 0.09 * h),
      new THREE.Vector3(0.34 * sw, 1.14 * h, -0.05 * h)
    );
  } else if (id === 2) {
    b.Spine.rotation.set(-0.02, 0.05, 0);
    b.Chest.rotation.set(-0.02, 0.06, 0);
    b.Neck.rotation.set(0.02, 0.08, 0);
    b.Head.rotation.set(-0.02, 0.1, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.06);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.05);
    b.UpperLeg_L.rotation.set(-0.03, 0.05, 0.06);
    b.Foot_L.rotation.set(0.02, 0.06, -0.05);
    char.armatureGroup.updateMatrixWorld(true);

    const headWorldPos = new THREE.Vector3();
    const headWorldQuat = new THREE.Quaternion();
    b.Head.getWorldPosition(headWorldPos);
    b.Head.getWorldQuaternion(headWorldQuat);

    const wristBinocY = headWorldPos.y + 0.072 * hs;
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.052 * h, wristBinocY, 0.168 * h),
      new THREE.Vector3(-0.3 * sw, 1.15 * h, 0.24 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.064 * h, wristBinocY, 0.168 * h),
      new THREE.Vector3(0.3 * sw, 1.15 * h, 0.24 * h)
    );

    const binoQuat = headWorldQuat
      .clone()
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)));
    setBoneWorldQuaternion(b.Prop_R, binoQuat);
  } else if (id === 3) {
    b.Spine.rotation.set(0.02, 0.04, 0);
    b.Chest.rotation.set(0.02, 0.06, 0);
    b.Neck.rotation.set(0, 0.12, 0);
    b.Head.rotation.set(-0.02, 0.14, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.06);
    b.Foot_R.rotation.set(-0.02, 0, 0.05);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.06);
    b.Foot_L.rotation.set(0.02, 0.06, -0.05);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(0.015 * sw, 1.32 * h, 0.25 * h),
      new THREE.Vector3(-0.26 * sw, 1.05 * h, 0.16 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.08 * sw, 1.33 * h, 0.24 * h),
      new THREE.Vector3(0.29 * sw, 1.05 * h, 0.14 * h)
    );
    b.Hand_R.rotation.set(-0.3, 0.22, -0.12);
    b.Hand_L.rotation.set(0.3, -0.22, 0.12);
  } else if (id === 4) {
    b.Spine.rotation.set(-0.03, 0.03, 0);
    b.Chest.rotation.set(-0.03, 0.04, 0);
    b.Neck.rotation.set(0.01, 0.12, 0);
    b.Head.rotation.set(-0.02, 0.14, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.065);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.06);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.065);
    b.Foot_L.rotation.set(0.02, 0.06, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(0.11 * sw, 1.21 * h, 0.215 * h),
      new THREE.Vector3(-0.24 * sw, 1.08 * h, 0.18 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(-0.105 * sw, 1.17 * h, 0.2 * h),
      new THREE.Vector3(0.24 * sw, 1.06 * h, 0.17 * h)
    );
  } else if (id === 5) {
    b.Spine.rotation.set(-0.045, 0.05, 0.035);
    b.Chest.rotation.set(-0.05, 0.06, 0.035);
    b.Neck.rotation.set(-0.04, 0.12, -0.03);
    b.Head.rotation.set(-0.06, 0.15, -0.03);

    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.08);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.07);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.085);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.07, -0.07);

    b.Accessory_A.rotation.set(0.07, 0.02, -0.04);
    b.Accessory_B.rotation.set(0.09, 0.02, -0.05);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.25 * sw, 1.8 * h, 0.14 * h),
      new THREE.Vector3(0.5 * sw, 1.49 * h, 0.16 * h)
    );
    b.Hand_L.rotation.set(0.12, -0.18, -0.05);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.21 * sw, 0.94 * h, 0.1 * h),
      new THREE.Vector3(-0.33 * sw, 1.14 * h, -0.04 * h)
    );
  } else if (id === 6) {
    b.Spine.rotation.set(0, 0.04, 0);
    b.Chest.rotation.set(0, 0.05, 0);
    b.Neck.rotation.set(0.02, 0.12, 0);
    b.Head.rotation.set(0.01, 0.14, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.06);
    b.Foot_R.rotation.set(-0.02, -0.03, 0.05);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.065);
    b.Foot_L.rotation.set(0.02, 0.06, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.01 * sw, 1.21 * h, 0.21 * h),
      new THREE.Vector3(-0.29 * sw, 1.06 * h, 0.08 * h)
    );
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.22 * sw, 0.91 * h, 0.08 * h),
      new THREE.Vector3(0.33 * sw, 1.14 * h, -0.05 * h)
    );
  } else if (id === 7) {
    b.Spine.rotation.set(-0.04, 0.04, 0);
    b.Chest.rotation.set(-0.05, 0.05, 0);
    b.Neck.rotation.set(-0.03, 0.12, 0);
    b.Head.rotation.set(-0.05, 0.15, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.065);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.06);
    b.UpperLeg_L.rotation.set(-0.04, 0.06, 0.07);
    b.LowerLeg_L.rotation.set(0.05, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.06, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 1.78 * h, 0.11 * h),
      new THREE.Vector3(-0.45 * sw, 1.48 * h, 0.15 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.24 * sw, 1.78 * h, 0.11 * h),
      new THREE.Vector3(0.45 * sw, 1.48 * h, 0.15 * h)
    );
  } else if (id === 8) {
    b.Spine.rotation.set(0.02, 0.03, 0);
    b.Chest.rotation.set(0.02, 0.04, 0);
    b.Neck.rotation.set(0.03, 0.12, 0);
    b.Head.rotation.set(0.02, 0.14, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.06);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.05);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.065);
    b.Foot_L.rotation.set(0.02, 0.06, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.01 * sw, 1.19 * h, 0.22 * h),
      new THREE.Vector3(-0.29 * sw, 1.05 * h, 0.08 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.42, -Math.PI * 0.42, 0, 'YXZ'))
    );

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.18 * sw, 1.04 * h, 0.14 * h),
      new THREE.Vector3(0.31 * sw, 1.12 * h, -0.02 * h)
    );
  } else if (id === 9) {
    b.Spine.rotation.set(0.01, 0.05, 0);
    b.Chest.rotation.set(0.01, 0.06, 0);
    b.Neck.rotation.set(-0.03, 0.14, 0);
    b.Head.rotation.set(-0.04, 0.16, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.065);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.06);
    b.UpperLeg_L.rotation.set(-0.04, 0.06, 0.07);
    b.LowerLeg_L.rotation.set(0.05, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.06, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    const headWorldPos = new THREE.Vector3();
    b.Head.getWorldPosition(headWorldPos);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.085 * sw, headWorldPos.y + 0.045 * hs, 0.155 * h),
      new THREE.Vector3(0.34 * sw, 1.18 * h, 0.24 * h)
    );
    b.Hand_L.rotation.set(0.22, -0.42, 0.14);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.22 * sw, 0.9 * h, 0.06 * h),
      new THREE.Vector3(-0.32 * sw, 1.14 * h, -0.06 * h)
    );
  } else if (id === 10) {
    b.Spine.rotation.set(0, 0.04, 0);
    b.Chest.rotation.set(0, 0.05, 0);
    b.Neck.rotation.set(0, 0.14, 0);
    b.Head.rotation.set(-0.02, 0.16, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.03, -0.065);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.06);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.065);
    b.Foot_L.rotation.set(0.02, 0.06, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.13 * sw, 0.91 * h, 0.165 * h),
      new THREE.Vector3(-0.31 * sw, 1.13 * h, 0.01 * h)
    );
    const poleY = new THREE.Vector3(0.81, 0.56, 0.17).normalize();
    const hangHint = new THREE.Vector3(0.45, -0.82, 0.35).normalize();
    const basisX = new THREE.Vector3().crossVectors(poleY, hangHint).normalize();
    const basisZ = new THREE.Vector3().crossVectors(basisX, poleY).normalize();
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().makeBasis(basisX, poleY, basisZ)
      )
    );

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.22 * sw, 0.94 * h, 0.1 * h),
      new THREE.Vector3(0.32 * sw, 1.14 * h, -0.04 * h)
    );
  } else if (id === 11) {
    b.Spine.rotation.set(-0.05, 0.05, 0.03);
    b.Chest.rotation.set(-0.05, 0.06, 0.02);
    b.Head.rotation.set(-0.08, 0.12, 0);
    b.UpperLeg_R.rotation.set(-0.06, -0.06, -0.1);
    b.LowerLeg_R.rotation.set(0.12, 0, 0);
    b.UpperLeg_L.rotation.set(-0.06, 0.06, 0.1);
    b.LowerLeg_L.rotation.set(0.12, 0, 0);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.26 * sw, 1.78 * h, 0.14 * h),
      new THREE.Vector3(-0.44 * sw, 1.46 * h, 0.15 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.26 * sw, 1.74 * h, 0.14 * h),
      new THREE.Vector3(0.44 * sw, 1.46 * h, 0.15 * h)
    );
  } else if (id === 12) {
    b.Hips.position.set(0, 0.525 * h, -0.045 * h);
    b.Spine.rotation.set(0.14, 0.06, 0);
    b.Chest.rotation.set(0.12, 0.08, 0);
    b.Neck.rotation.set(-0.14, 0.12, 0);
    b.Head.rotation.set(-0.1, 0.14, 0);

    b.UpperLeg_L.rotation.set(-1.55, 0.09, 0.05);
    b.LowerLeg_L.rotation.set(1.48, 0, 0);
    b.Foot_L.rotation.set(0.06, 0.08, -0.04);

    b.UpperLeg_R.rotation.set(-1.55, -0.09, -0.05);
    b.LowerLeg_R.rotation.set(1.48, 0, 0);
    b.Foot_R.rotation.set(0.06, -0.08, 0.04);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.14 * sw, 0.78 * h, 0.22 * h),
      new THREE.Vector3(-0.29 * sw, 0.7 * h, 0.02 * h)
    );
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.25 * sw, 1.22 * h, 0.26 * h),
      new THREE.Vector3(0.35 * sw, 0.9 * h, 0.12 * h)
    );
  } else if (id === 13) {
    // #13 DSLR Flash Photographer — Right 5-Finger Hand Gripping DSLR Side-Grip at Eye Level
    // + Upturned Left 5-Finger Palm Cradling Underneath the White 70-200mm Telephoto Barrel!
    b.Spine.rotation.set(0.03, 0.06, 0);
    b.Chest.rotation.set(0.03, 0.08, 0);
    b.Neck.rotation.set(-0.02, 0.04, 0);
    b.Head.rotation.set(-0.01, 0.05, 0);

    b.UpperLeg_R.rotation.set(0.06, -0.08, -0.09);
    b.LowerLeg_R.rotation.set(0.08, 0, 0);
    b.UpperLeg_L.rotation.set(-0.08, 0.10, 0.09);
    b.LowerLeg_L.rotation.set(0.12, 0, 0);
    char.armatureGroup.updateMatrixWorld(true);

    const headWorldPos = new THREE.Vector3();
    b.Head.getWorldPosition(headWorldPos);
    const eyeY = headWorldPos.y + 0.118 * hs;
    const camYaw = 0.18; // Aligned along torso+head gaze!
    const sinY = Math.sin(camYaw);
    const cosY = Math.cos(camYaw);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.082 * h, eyeY - 0.012 * h, 0.128 * h),
      new THREE.Vector3(-0.31 * sw, 1.12 * h, 0.18 * h)
    );
    setBoneWorldQuaternion(
      b.Hand_R,
      makeOrthonormalQuat(
        new THREE.Vector3(-sinY, 0, -cosY), // `-X` local points forward along camera gaze!
        new THREE.Vector3(-cosY, 0, sinY)   // `-Y` local points inward centering viewfinder at eye!
      )
    );
    b.Prop_R.rotation.set(0, 0, 0);

    // Left upturned open palm supporting directly under the white telephoto barrel!
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.058 * h, eyeY - 0.052 * h, 0.255 * h),
      new THREE.Vector3(0.28 * sw, 1.08 * h, 0.20 * h)
    );
    setBoneWorldQuaternion(
      b.Hand_L,
      makeOrthonormalQuat(
        new THREE.Vector3(-0.82, 0.08, 0.56),
        new THREE.Vector3(0.0, -1.0, 0.05) // `-Y` palm faces UP cradling bottom of lens!
      )
    );
  } else if (id === 14) {
    // #14 Pro Drift Cinema Videographer — Both 5-Finger Hands Locked onto Twin Front Rosette Handles!
    b.Spine.rotation.set(0.02, 0.10, 0);
    b.Chest.rotation.set(0.02, 0.12, 0);
    b.Neck.rotation.set(0, -0.03, 0);
    b.Head.rotation.set(-0.01, -0.03, 0.02);

    b.UpperLeg_R.rotation.set(0.05, -0.08, -0.10);
    b.LowerLeg_R.rotation.set(0.10, 0, 0);
    b.UpperLeg_L.rotation.set(-0.08, 0.12, 0.10);
    b.LowerLeg_L.rotation.set(0.14, 0, 0);
    char.armatureGroup.updateMatrixWorld(true);

    const gripR = b.Chest.localToWorld(
      new THREE.Vector3(-0.20 * sw, 0.068 * h, 0.245 * h)
    );
    const gripL = b.Chest.localToWorld(
      new THREE.Vector3(-0.038 * sw, 0.068 * h, 0.255 * h)
    );
    solveTwoBoneArmIK(
      char,
      'R',
      gripR,
      new THREE.Vector3(-0.34 * sw, 1.08 * h, 0.12 * h)
    );
    setBoneWorldQuaternion(
      b.Hand_R,
      makeOrthonormalQuat(
        new THREE.Vector3(-0.22, 0.0, -0.97),
        new THREE.Vector3(-0.97, 0.0, 0.22)
      )
    );
    solveTwoBoneArmIK(
      char,
      'L',
      gripL,
      new THREE.Vector3(0.25 * sw, 1.08 * h, 0.15 * h)
    );
    setBoneWorldQuaternion(
      b.Hand_L,
      makeOrthonormalQuat(
        new THREE.Vector3(-0.22, 0.0, 0.97),
        new THREE.Vector3(0.97, 0.0, 0.22)
      )
    );
  } else if (id === 15) {
    b.Spine.rotation.set(0.02, 0.04, 0);
    b.Chest.rotation.set(0.02, 0.05, 0);
    b.Head.rotation.set(0.04, 0.08, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.06);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.06);
    char.armatureGroup.updateMatrixWorld(true);

    const headWorldPos = new THREE.Vector3();
    b.Head.getWorldPosition(headWorldPos);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.12 * sw, 1.17 * h, 0.22 * h),
      new THREE.Vector3(0.31 * sw, 1.08 * h, 0.05 * h)
    );
    setBoneWorldQuaternion(b.Prop_L, new THREE.Quaternion());

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.02 * sw, headWorldPos.y + 0.035 * hs, 0.155 * h),
      new THREE.Vector3(-0.29 * sw, 1.14 * h, 0.22 * h)
    );
  } else if (id === 16) {
    b.Spine.rotation.set(-0.04, 0.06, -0.03);
    b.Chest.rotation.set(-0.05, 0.07, -0.03);
    b.Head.rotation.set(-0.06, 0.15, 0);
    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.09);
    b.UpperLeg_L.rotation.set(-0.05, 0.08, 0.09);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 1.78 * h, 0.15 * h),
      new THREE.Vector3(-0.46 * sw, 1.48 * h, 0.16 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.2 * sw, 1.32 * h, 0.22 * h),
      new THREE.Vector3(0.36 * sw, 1.12 * h, 0.08 * h)
    );
  } else if (id === 17) {
    b.Spine.rotation.set(-0.04, 0.05, 0.03);
    b.Chest.rotation.set(-0.04, 0.06, 0.03);
    b.Head.rotation.set(-0.07, 0.14, -0.03);
    b.UpperLeg_R.rotation.set(-0.04, -0.05, -0.08);
    b.LowerLeg_R.rotation.set(0.08, 0, 0);
    b.UpperLeg_L.rotation.set(-0.04, 0.05, 0.08);
    b.LowerLeg_L.rotation.set(0.08, 0, 0);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.25 * sw, 1.78 * h, 0.14 * h),
      new THREE.Vector3(0.45 * sw, 1.46 * h, 0.15 * h)
    );
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.21 * sw, 1.22 * h, 0.18 * h),
      new THREE.Vector3(-0.34 * sw, 1.08 * h, 0.06 * h)
    );
  } else if (id === 18) {
    b.Spine.rotation.set(0.03, 0.08, 0);
    b.Chest.rotation.set(0.03, 0.1, 0);
    b.Head.rotation.set(-0.02, 0.22, 0);
    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.08);
    b.UpperLeg_L.rotation.set(-0.05, 0.08, 0.08);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.06 * sw, 1.36 * h, 0.19 * h),
      new THREE.Vector3(-0.31 * sw, 1.12 * h, 0.14 * h)
    );
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.36 * sw, 1.5 * h, 0.24 * h),
      new THREE.Vector3(0.34 * sw, 1.24 * h, 0.12 * h)
    );
  } else if (id === 19) {
    b.Spine.rotation.set(0.02, 0.04, 0);
    b.Chest.rotation.set(0.02, 0.05, 0);
    b.Head.rotation.set(-0.02, 0.12, 0.03);
    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.055);
    b.UpperLeg_L.rotation.set(-0.02, 0.05, 0.055);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.04 * sw, 1.17 * h, 0.21 * h),
      new THREE.Vector3(-0.28 * sw, 1.06 * h, 0.06 * h)
    );
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.23 * sw, 1.46 * h, 0.2 * h),
      new THREE.Vector3(0.34 * sw, 1.16 * h, 0.1 * h)
    );
  } else if (id === 29) {
    // #29 Sunset Graphic Tee — Athletic Right Fist Pump + Left Hand Open Wave!
    b.Spine.rotation.set(-0.03, 0.05, -0.03);
    b.Chest.rotation.set(-0.04, 0.06, -0.03);
    b.Head.rotation.set(-0.05, 0.14, 0.02);
    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.09);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.09);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 1.76 * h, 0.15 * h),
      new THREE.Vector3(-0.46 * sw, 1.45 * h, 0.16 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.22 * sw, 1.02 * h, 0.14 * h),
      new THREE.Vector3(0.34 * sw, 1.14 * h, -0.02 * h)
    );
  } else if (id === 30) {
    // #30 Jet-Black Streetwear Hoodie — Cool Relaxed Applause / Ready Stance!
    b.Spine.rotation.set(0.01, 0.04, 0);
    b.Chest.rotation.set(0.02, 0.05, 0);
    b.Head.rotation.set(-0.02, 0.12, 0);
    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.07);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.07);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.02 * sw, 1.28 * h, 0.24 * h),
      new THREE.Vector3(-0.28 * sw, 1.06 * h, 0.14 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.07 * sw, 1.29 * h, 0.23 * h),
      new THREE.Vector3(0.29 * sw, 1.06 * h, 0.14 * h)
    );
    b.Hand_R.rotation.set(-0.25, 0.22, -0.12);
    b.Hand_L.rotation.set(0.25, -0.22, 0.12);
  } else if (id === 31) {
    // #31 Heather-Grey Hoodie — Enthusiastic High Right Open-Hand Wave!
    b.Spine.rotation.set(-0.03, 0.05, 0.03);
    b.Chest.rotation.set(-0.04, 0.06, 0.03);
    b.Head.rotation.set(-0.05, 0.14, -0.02);
    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.07);
    b.UpperLeg_L.rotation.set(-0.04, 0.06, 0.07);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.26 * sw, 1.76 * h, 0.14 * h),
      new THREE.Vector3(-0.46 * sw, 1.45 * h, 0.15 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.14 * sw, 1.02 * h, 0.16 * h),
      new THREE.Vector3(0.30 * sw, 1.12 * h, 0.0 * h)
    );
  } else if (id === 32) {
    // #32 Raglan Long-Sleeve Motorsport Tee — Heroic Left Fist Pump!
    b.Spine.rotation.set(-0.03, 0.05, 0.03);
    b.Chest.rotation.set(-0.04, 0.06, 0.03);
    b.Head.rotation.set(-0.04, 0.15, 0);
    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.08);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.08);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.25 * sw, 1.76 * h, 0.15 * h),
      new THREE.Vector3(0.47 * sw, 1.45 * h, 0.16 * h)
    );
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.21 * sw, 0.94 * h, 0.10 * h),
      new THREE.Vector3(-0.33 * sw, 1.14 * h, -0.04 * h)
    );
  } else if (id === 33) {
    // #33 Squatting Curly Afro-Fade — Left Elbow on Knee + Right Hand Pointing Down Rally Stage!
    const sqHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, sqHips.y, sqHips.z);
    b.Spine.rotation.set(0.24, 0.08, 0);
    b.Chest.rotation.set(0.15, 0.10, 0);
    b.Neck.rotation.set(-0.22, 0.10, 0);
    b.Head.rotation.set(-0.16, 0.12, 0);

    b.UpperLeg_L.rotation.set(-1.89, 0.22, 0.15);
    b.LowerLeg_L.rotation.set(2.17, 0, 0);
    b.Foot_L.rotation.set(-0.28, 0.18, -0.06);

    b.UpperLeg_R.rotation.set(-1.89, -0.22, -0.15);
    b.LowerLeg_R.rotation.set(2.17, 0, 0);
    b.Foot_R.rotation.set(-0.28, -0.18, 0.06);
    char.armatureGroup.updateMatrixWorld(true);

    // Left forearm balanced on left knee
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.08 * sw, 0.52 * h, 0.39 * h),
      new THREE.Vector3(0.22 * sw, 0.55 * h, 0.27 * h)
    );
    // Right arm pointing/waving toward incoming rally car from low squat!
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 0.88 * h, 0.34 * h),
      new THREE.Vector3(-0.32 * sw, 0.68 * h, 0.16 * h)
    );
  } else if (id === 34) {
    // #34 Double Braids Nordic Fan — Cheerful Enthusiastic Applause / Friendly Wave!
    b.Spine.rotation.set(0.01, 0.05, 0);
    b.Chest.rotation.set(0.02, 0.06, 0);
    b.Head.rotation.set(-0.03, 0.14, 0.03);
    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.06);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.22 * sw, 1.56 * h, 0.18 * h),
      new THREE.Vector3(0.38 * sw, 1.24 * h, 0.12 * h)
    );
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.06 * sw, 1.18 * h, 0.22 * h),
      new THREE.Vector3(-0.28 * sw, 1.06 * h, 0.10 * h)
    );
  } else if (id === 35) {
    // #35 Squatting Undercut Man-Bun — Cool Low Trackside Squat, Right Arm on Knee + Left Relaxed Salute!
    const sqHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, sqHips.y, sqHips.z);
    b.Spine.rotation.set(0.26, -0.05, 0);
    b.Chest.rotation.set(0.16, -0.04, 0);
    b.Neck.rotation.set(-0.23, 0.14, 0);
    b.Head.rotation.set(-0.17, 0.16, 0);

    b.UpperLeg_L.rotation.set(-1.89, 0.22, 0.15);
    b.LowerLeg_L.rotation.set(2.17, 0, 0);
    b.Foot_L.rotation.set(-0.28, 0.18, -0.06);

    b.UpperLeg_R.rotation.set(-1.89, -0.22, -0.15);
    b.LowerLeg_R.rotation.set(2.17, 0, 0);
    b.Foot_R.rotation.set(-0.28, -0.18, 0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.08 * sw, 0.52 * h, 0.39 * h),
      new THREE.Vector3(-0.22 * sw, 0.55 * h, 0.27 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.22 * sw, 0.84 * h, 0.32 * h),
      new THREE.Vector3(0.30 * sw, 0.66 * h, 0.14 * h)
    );
  } else if (id === 36) {
    // #36 Start Marshall — Holding 5-4-3-2-1-GO Countdown Board clearly in front of chest (face 100% visible!)
    b.Spine.rotation.set(-0.02, 0.02, 0);
    b.Chest.rotation.set(-0.02, 0.02, 0);
    b.Head.rotation.set(-0.04, 0.05, 0);
    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.08);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.07);
    b.UpperLeg_L.rotation.set(-0.05, 0.06, 0.08);
    b.LowerLeg_L.rotation.set(0.05, 0, 0);
    b.Foot_L.rotation.set(0.0, 0.06, -0.07);
    char.armatureGroup.updateMatrixWorld(true);

    const wR = new THREE.Vector3(-0.22 * h, 1.22 * h, 0.28 * h);
    const poleR = new THREE.Vector3(-0.38 * sw, 1.12 * h, 0.08 * h);
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    char.armatureGroup.updateMatrixWorld(true);
    const pRCur = new THREE.Vector3();
    b.Prop_R.getWorldPosition(pRCur);
    wR.add(new THREE.Vector3(-0.21 * h, 1.22 * h, 0.31 * h).sub(pRCur));
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
    char.armatureGroup.updateMatrixWorld(true);
    const handleL = b.Prop_R.localToWorld(new THREE.Vector3(0.42 * h, 0, 0));
    solveTwoBoneArmIK(
      char,
      'L',
      handleL.add(new THREE.Vector3(0.025 * h, 0.0, -0.03 * h)),
      new THREE.Vector3(0.38 * sw, 1.12 * h, 0.08 * h)
    );
  } else if (id === 37) {
    // #37 Finish Line Flagman — Sweeping Checkered Flag held boldly up and across!
    b.Spine.rotation.set(-0.03, -0.06, -0.03);
    b.Chest.rotation.set(-0.04, -0.08, -0.03);
    b.Head.rotation.set(-0.05, 0.06, 0.02);
    b.UpperLeg_R.rotation.set(0.04, -0.06, -0.09);
    b.Foot_R.rotation.set(-0.04, -0.06, 0.08);
    b.UpperLeg_L.rotation.set(-0.06, 0.08, 0.09);
    b.LowerLeg_L.rotation.set(0.08, 0, 0);
    b.Foot_L.rotation.set(-0.02, 0.08, -0.08);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.26 * sw, 1.48 * h, 0.22 * h),
      new THREE.Vector3(-0.42 * sw, 1.24 * h, 0.08 * h)
    );
    const poleY = new THREE.Vector3(-0.34, 0.90, 0.26).normalize();
    const clothHint = new THREE.Vector3(0.88, -0.08, 0.46).normalize();
    const bx = new THREE.Vector3().crossVectors(poleY, clothHint).normalize();
    const bz = new THREE.Vector3().crossVectors(bx, poleY).normalize();
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(bx, poleY, bz))
    );
    // Left arm balanced cheerfully outward/back
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.24 * sw, 1.18 * h, 0.14 * h),
      new THREE.Vector3(0.34 * sw, 1.10 * h, -0.04 * h)
    );
  } else if (id === 38) {
    // #38 Safety Marshall — Urgent Yellow Warning Flag raised high + Radio held near mouth!
    b.Spine.rotation.set(0.02, 0.06, 0);
    b.Chest.rotation.set(0.02, 0.06, 0);
    b.Head.rotation.set(-0.03, -0.08, 0);
    b.UpperLeg_R.rotation.set(0.04, -0.05, -0.09);
    b.Foot_R.rotation.set(-0.04, -0.05, 0.08);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.09);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.07, -0.08);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.28 * sw, 1.52 * h, 0.18 * h),
      new THREE.Vector3(-0.44 * sw, 1.28 * h, 0.08 * h)
    );
    const poleY = new THREE.Vector3(-0.28, 0.93, 0.22).normalize();
    const clothHint = new THREE.Vector3(0.90, -0.06, 0.42).normalize();
    const bx = new THREE.Vector3().crossVectors(poleY, clothHint).normalize();
    const bz = new THREE.Vector3().crossVectors(bx, poleY).normalize();
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(bx, poleY, bz))
    );
    // Left hand holding walkie-talkie radio close to chin/shoulder calling hazard
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.11 * sw, 1.38 * h, 0.19 * h),
      new THREE.Vector3(0.32 * sw, 1.16 * h, 0.14 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_L,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.14, -0.22, 0.16))
    );
  } else if (id === 39) {
    // #39 Crouching Pit Crew Mechanic — Thrusting Impact Wrench forward at wheel-hub height!
    const sqHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, sqHips.y, sqHips.z);
    b.Spine.rotation.set(0.24, 0.06, 0);
    b.Chest.rotation.set(0.16, 0.08, 0);
    b.Neck.rotation.set(-0.20, -0.04, 0);
    b.Head.rotation.set(-0.10, -0.04, 0);

    b.UpperLeg_L.rotation.set(-1.89, 0.22, 0.15);
    b.LowerLeg_L.rotation.set(2.17, 0, 0);
    b.Foot_L.rotation.set(-0.28, 0.18, -0.06);

    b.UpperLeg_R.rotation.set(-1.89, -0.22, -0.15);
    b.LowerLeg_R.rotation.set(2.17, 0, 0);
    b.Foot_R.rotation.set(-0.28, -0.18, 0.06);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.08 * sw, 0.62 * h, 0.36 * h),
      new THREE.Vector3(-0.28 * sw, 0.66 * h, 0.16 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, 0.04, 0))
    );
    char.armatureGroup.updateMatrixWorld(true);
    // Left hand steadying rear/side of impact wrench motor housing!
    const gunBrace = b.Prop_R.localToWorld(new THREE.Vector3(0.065 * h, 0.055 * h, -0.02 * h));
    solveTwoBoneArmIK(
      char,
      'L',
      gunBrace,
      new THREE.Vector3(0.26 * sw, 0.66 * h, 0.18 * h)
    );
  } else if (id === 40) {
    // #40 Pit Crew Mechanic — Operating Rally Quick-Jack (exact floor contact on both rollers at y=0!)
    b.Spine.rotation.set(0.08, 0.0, 0);
    b.Chest.rotation.set(0.08, 0.0, 0);
    b.Neck.rotation.set(-0.08, 0.0, 0);
    b.Head.rotation.set(0.04, 0.02, 0);

    b.UpperLeg_R.rotation.set(0.06, -0.06, -0.10);
    b.LowerLeg_R.rotation.set(0.04, 0, 0);
    b.Foot_R.rotation.set(-0.08, -0.06, 0.09);
    b.UpperLeg_L.rotation.set(-0.10, 0.06, 0.10);
    b.LowerLeg_L.rotation.set(0.12, 0, 0);
    b.Foot_L.rotation.set(-0.02, 0.06, -0.09);
    char.armatureGroup.updateMatrixWorld(true);

    const wR = new THREE.Vector3(-0.20 * h, 0.99 * h, 0.25 * h);
    const poleR = new THREE.Vector3(-0.34 * sw, 1.12 * h, 0.02 * h);
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    char.armatureGroup.updateMatrixWorld(true);
    const pRCur = new THREE.Vector3();
    b.Prop_R.getWorldPosition(pRCur);
    wR.add(new THREE.Vector3(-0.19 * h, 0.966 * h, 0.28 * h).sub(pRCur));
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
    char.armatureGroup.updateMatrixWorld(true);
    const handleL = b.Prop_R.localToWorld(new THREE.Vector3(0.38 * h, 0, 0));
    solveTwoBoneArmIK(
      char,
      'L',
      handleL.add(new THREE.Vector3(0.015 * h, 0.03 * h, -0.025 * h)),
      new THREE.Vector3(0.34 * sw, 1.12 * h, 0.02 * h)
    );
  } else if (id === 41) {
    // #41 Pit Crew Mechanic — Carrying Chunky Gravel Spare Tire with both hands locked cleanly on outer treads!
    b.Spine.rotation.set(-0.05, 0.03, 0);
    b.Chest.rotation.set(-0.04, 0.03, 0);
    b.Neck.rotation.set(0.06, 0.04, 0);
    b.Head.rotation.set(0.02, 0.06, 0);

    b.UpperLeg_R.rotation.set(0.04, -0.06, -0.10);
    b.Foot_R.rotation.set(-0.04, -0.06, 0.09);
    b.UpperLeg_L.rotation.set(-0.06, 0.07, 0.10);
    b.LowerLeg_L.rotation.set(0.07, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.07, -0.09);
    char.armatureGroup.updateMatrixWorld(true);

    const gripR = b.Chest.localToWorld(new THREE.Vector3(-0.278 * h, -0.105 * h, 0.225 * h));
    const gripL = b.Chest.localToWorld(new THREE.Vector3(0.278 * h, -0.105 * h, 0.225 * h));
    solveTwoBoneArmIK(char, 'R', gripR, new THREE.Vector3(-0.41 * sw, 1.08 * h, 0.06 * h));
    solveTwoBoneArmIK(char, 'L', gripL, new THREE.Vector3(0.41 * sw, 1.08 * h, 0.06 * h));
  } else if (id === 42) {
    // #42 Night Service Mechanic — Aiming Dual-LED Headlamp forward/down + Impact Wrench at ready!
    b.Spine.rotation.set(0.05, -0.04, 0);
    b.Chest.rotation.set(0.05, -0.05, 0);
    b.Head.rotation.set(0.08, 0.08, 0);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.08);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.07);
    b.UpperLeg_L.rotation.set(-0.06, 0.06, 0.08);
    b.LowerLeg_L.rotation.set(0.07, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.06, -0.07);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.14 * sw, 1.14 * h, 0.28 * h),
      new THREE.Vector3(-0.32 * sw, 1.04 * h, 0.06 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, 0.12, 0))
    );
    // Left hand checking/pointing slightly ahead into headlamp beam
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.16 * sw, 1.24 * h, 0.22 * h),
      new THREE.Vector3(0.32 * sw, 1.10 * h, 0.06 * h)
    );
  } else if (id === 43) {
    // #43 Standing Podium Driver — Carrying Rally Helmet tucked on Left Hip + Heroic Right Wave!
    b.Spine.rotation.set(-0.02, 0.05, -0.03);
    b.Chest.rotation.set(-0.03, 0.06, -0.02);
    b.Head.rotation.set(-0.03, 0.06, 0.02);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.08);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.07);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.09);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.07, -0.08);
    char.armatureGroup.updateMatrixWorld(true);

    // Left hand cradling helmet smoothly outside left hip (zero waist clipping!)
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.298 * sw, 0.94 * h, 0.06 * h),
      new THREE.Vector3(0.41 * sw, 1.14 * h, -0.08 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_L,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0.24, -0.06))
    );
    // Confident right-hand open podium wave to the fans!
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 1.56 * h, 0.18 * h),
      new THREE.Vector3(-0.40 * sw, 1.26 * h, 0.10 * h)
    );
  } else if (id === 44) {
    // #44 Standing Podium Champion — Lifting Grand Gold Championship Trophy high overhead!
    b.Spine.rotation.set(-0.05, 0, 0);
    b.Chest.rotation.set(-0.06, 0, 0);
    b.Head.rotation.set(-0.06, 0, 0);

    b.UpperLeg_R.rotation.set(0.02, -0.06, -0.095);
    b.Foot_R.rotation.set(-0.02, -0.06, 0.085);
    b.UpperLeg_L.rotation.set(-0.03, 0.06, 0.095);
    b.Foot_L.rotation.set(0.02, 0.06, -0.085);
    char.armatureGroup.updateMatrixWorld(true);

    const wR = new THREE.Vector3(-0.16 * h, 1.72 * h, 0.18 * h);
    const poleR = new THREE.Vector3(-0.40 * sw, 1.48 * h, 0.14 * h);
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    char.armatureGroup.updateMatrixWorld(true);
    const pRCur = new THREE.Vector3();
    b.Prop_R.getWorldPosition(pRCur);
    wR.add(new THREE.Vector3(-0.135 * h, 1.75 * h, 0.22 * h).sub(pRCur));
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
    char.armatureGroup.updateMatrixWorld(true);
    const handleL = b.Prop_R.localToWorld(new THREE.Vector3(0.27 * h, 0, 0));
    solveTwoBoneArmIK(
      char,
      'L',
      handleL.add(new THREE.Vector3(0.02 * h, -0.025 * h, -0.02 * h)),
      new THREE.Vector3(0.40 * sw, 1.48 * h, 0.14 * h)
    );
  } else if (id === 45) {
    // #45 Standing Podium Co-Driver — Spraying Magnum Champagne Bottle diagonally upward & forward!
    b.Spine.rotation.set(-0.04, 0.06, 0.03);
    b.Chest.rotation.set(-0.05, 0.08, 0.03);
    b.Head.rotation.set(-0.06, 0.06, -0.02);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.085);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.075);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.085);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.07, -0.075);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.08 * sw, 1.24 * h, 0.24 * h),
      new THREE.Vector3(-0.30 * sw, 1.12 * h, 0.06 * h)
    );
    // Tilt bottle upward, forward (+Z), and slightly left (+X) in celebratory spray angle!
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.76, 0.12, -0.26))
    );
    char.armatureGroup.updateMatrixWorld(true);
    const neckL = b.Prop_R.localToWorld(new THREE.Vector3(0.0, 0.18 * h, 0.0));
    solveTwoBoneArmIK(
      char,
      'L',
      neckL.add(new THREE.Vector3(0.04 * h, -0.02 * h, -0.025 * h)),
      new THREE.Vector3(0.30 * sw, 1.16 * h, 0.10 * h)
    );
  } else if (id === 46) {
    // #46 Standing Podium Co-Driver — Helmet tucked on Left Hip + Silver/Gold Cup raised high in Right Hand!
    b.Spine.rotation.set(-0.03, -0.04, 0.02);
    b.Chest.rotation.set(-0.04, -0.05, 0.02);
    b.Head.rotation.set(-0.05, 0.05, 0);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.08);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.07);
    b.UpperLeg_L.rotation.set(-0.04, 0.06, 0.085);
    b.Foot_L.rotation.set(0.02, 0.06, -0.075);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.298 * sw, 0.94 * h, 0.06 * h),
      new THREE.Vector3(0.41 * sw, 1.14 * h, -0.08 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_L,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0.24, -0.06))
    );
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.22 * sw, 1.66 * h, 0.18 * h),
      new THREE.Vector3(-0.42 * sw, 1.38 * h, 0.12 * h)
    );
    setBoneWorldQuaternion(b.Prop_R, new THREE.Quaternion());
  } else if (id === 47) {
    // #47 Orange Smoke Flare Fan — Lit Orange Rally Flare raised high overhead in Right Hand!
    b.Spine.rotation.set(-0.04, 0.04, -0.03);
    b.Chest.rotation.set(-0.05, 0.05, -0.03);
    b.Head.rotation.set(-0.06, 0.08, 0);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.09);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.08);
    b.UpperLeg_L.rotation.set(-0.05, 0.07, 0.09);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.07, -0.08);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.27 * sw, 1.72 * h, 0.16 * h),
      new THREE.Vector3(-0.46 * sw, 1.44 * h, 0.12 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0, 0.24))
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.20 * sw, 1.18 * h, 0.18 * h),
      new THREE.Vector3(0.34 * sw, 1.08 * h, 0.0 * h)
    );
  } else if (id === 48) {
    // #48 Blue Smoke Flare Fan — Lit Blue Rally Flare raised high overhead in Left Hand!
    b.Spine.rotation.set(-0.04, -0.04, 0.03);
    b.Chest.rotation.set(-0.05, -0.05, 0.03);
    b.Head.rotation.set(-0.06, -0.06, 0);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.085);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.075);
    b.UpperLeg_L.rotation.set(-0.05, 0.06, 0.085);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.06, -0.075);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.27 * sw, 1.70 * h, 0.16 * h),
      new THREE.Vector3(0.46 * sw, 1.42 * h, 0.12 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_L,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0, -0.24))
    );
    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.20 * sw, 1.24 * h, 0.18 * h),
      new THREE.Vector3(-0.34 * sw, 1.10 * h, 0.04 * h)
    );
  } else if (id === 49) {
    // #49 Loud Rally Supporter — Blowing Red/Gold Stadium Trumpet at mouth + Ringing Bronze Cowbell high!
    b.Spine.rotation.set(-0.03, 0.03, 0);
    b.Chest.rotation.set(-0.04, 0.04, 0);
    b.Head.rotation.set(-0.06, 0.04, 0);

    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.09);
    b.Foot_R.rotation.set(-0.03, -0.05, 0.08);
    b.UpperLeg_L.rotation.set(-0.05, 0.06, 0.09);
    b.LowerLeg_L.rotation.set(0.06, 0, 0);
    b.Foot_L.rotation.set(-0.01, 0.06, -0.08);
    char.armatureGroup.updateMatrixWorld(true);

    const mouthPos = b.Head.localToWorld(new THREE.Vector3(0, 0.058 * hs, 0.102 * hs));
    const desiredPropR = mouthPos.clone().add(new THREE.Vector3(0.0, 0.012 * h, 0.135 * h));
    const wR = desiredPropR.clone().add(new THREE.Vector3(-0.04 * h, -0.04 * h, -0.02 * h));
    const poleR = new THREE.Vector3(-0.32 * sw, 1.22 * h, 0.18 * h);
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    char.armatureGroup.updateMatrixWorld(true);
    const pRCur = new THREE.Vector3();
    b.Prop_R.getWorldPosition(pRCur);
    wR.add(desiredPropR.sub(pRCur));
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.14, 0.06, 0))
    );

    // Left arm raised energetically shaking the hanging bronze cowbell!
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.28 * sw, 1.56 * h, 0.18 * h),
      new THREE.Vector3(0.44 * sw, 1.28 * h, 0.08 * h)
    );
    setBoneWorldQuaternion(
      b.Prop_L,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.14))
    );
  } else if (id === 50) {
    // #50 Rain Stage Spectator — Open 8-Panel Rally Umbrella sheltered over head + Cheerful Left Wave!
    b.Spine.rotation.set(0.0, 0.03, 0);
    b.Chest.rotation.set(-0.01, 0.04, 0);
    b.Head.rotation.set(-0.02, 0.06, 0.02);

    b.UpperLeg_R.rotation.set(0.02, -0.04, -0.065);
    b.Foot_R.rotation.set(-0.02, -0.04, 0.06);
    b.UpperLeg_L.rotation.set(-0.03, 0.05, 0.065);
    b.Foot_L.rotation.set(0.02, 0.05, -0.06);
    char.armatureGroup.updateMatrixWorld(true);

    const wR = new THREE.Vector3(-0.18 * h, 1.18 * h, 0.14 * h);
    const poleR = new THREE.Vector3(-0.30 * sw, 1.04 * h, 0.02 * h);
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    char.armatureGroup.updateMatrixWorld(true);
    const pRCur = new THREE.Vector3();
    b.Prop_R.getWorldPosition(pRCur);
    wR.add(new THREE.Vector3(-0.17 * h, 1.20 * h, 0.16 * h).sub(pRCur));
    solveTwoBoneArmIK(char, 'R', wR, poleR);
    setBoneWorldQuaternion(
      b.Prop_R,
      new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.16, 0, -0.20))
    );

    // Friendly open-hand wave with free left hand under the rain umbrella!
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.24 * sw, 1.42 * h, 0.20 * h),
      new THREE.Vector3(0.36 * sw, 1.18 * h, 0.10 * h)
    );
  } else {
    // #20 Olive Tactical Rain Cape
    b.Spine.rotation.set(-0.03, 0.06, 0);
    b.Chest.rotation.set(-0.04, 0.07, 0);
    b.Head.rotation.set(-0.05, 0.16, 0);
    b.UpperLeg_R.rotation.set(0.03, -0.05, -0.09);
    b.UpperLeg_L.rotation.set(-0.05, 0.08, 0.09);
    char.armatureGroup.updateMatrixWorld(true);

    solveTwoBoneArmIK(
      char,
      'R',
      new THREE.Vector3(-0.24 * sw, 1.76 * h, 0.16 * h),
      new THREE.Vector3(-0.46 * sw, 1.46 * h, 0.16 * h)
    );
    solveTwoBoneArmIK(
      char,
      'L',
      new THREE.Vector3(0.24 * sw, 1.74 * h, 0.16 * h),
      new THREE.Vector3(0.46 * sw, 1.46 * h, 0.16 * h)
    );
  }

  // Expressive Charismatic Facial Bones (`Jaw`, `Brow_L`, `Brow_R`) — POSITIVE heroic arch (ZERO sad brow!)
  if (char.spec.category === 'rally-crew') {
    if (char.spec.crewRole === 'driver') {
      // Handsome fierce concentration (`+0.12` on Brow_L, `-0.12` on Brow_R lifts outer brow into sharp `\ /` focus!)
      b.Jaw.rotation.set(0.02, 0, 0);
      b.Brow_L.rotation.set(0.02, 0, 0.12);
      b.Brow_R.rotation.set(0.02, 0, -0.12);
    } else {
      // Co-Driver calling out pacenotes aloud with articulated open jaw & upbeat brows!
      b.Jaw.rotation.set(char.spec.hasBalaclava ? 0.06 : 0.22, 0, 0);
      b.Brow_L.rotation.set(-0.06, 0, 0.08);
      b.Brow_R.rotation.set(-0.06, 0, -0.08);
    }
  } else if (char.spec.mouthOpen) {
    // Joyful cheering spectators: happy open smile-shout + lifted outer brow arch!
    b.Jaw.rotation.set(id === 15 ? 0.15 : 0.28, 0, 0);
    b.Brow_L.rotation.set(-0.08, 0, 0.10);
    b.Brow_R.rotation.set(-0.08, 0, -0.10);
  } else if (id === 4 || id === 13 || id === 14 || id === 30) {
    // Cool confident charismatic smirk-brow!
    b.Jaw.rotation.set(0.01, 0, 0);
    b.Brow_L.rotation.set(-0.02, 0, 0.10);
    b.Brow_R.rotation.set(0.01, 0, -0.06);
  } else {
    // Warm, friendly, upbeat expression!
    b.Jaw.rotation.set(0.01, 0, 0);
    b.Brow_L.rotation.set(-0.04, 0, 0.06);
    b.Brow_R.rotation.set(-0.04, 0, -0.06);
  }
  char.armatureGroup.updateMatrixWorld(true);

  const refSnap = captureCurrentBonesAsPose(char);
  char.spec.referencePose = refSnap.eulerMap;
  char.refQuats = refSnap.quatMap;

  for (const name of BONE_NAMES) {
    char.physics.bones[name].currentQuat.copy(char.refQuats[name]!);
    char.physics.bones[name].angVel.set(0, 0, 0);
  }
  char.physics.hipsPos.copy(b.Hips.position);
  char.physics.initialized = true;

  char.rootGroup.position.copy(savedPos);
  char.rootGroup.quaternion.copy(savedQuat);
  char.rootGroup.updateMatrixWorld(true);
}

export function applyWindRagdollImpulse(
  characters: RiggedCharacterInstance[],
  strength = 1.0
) {
  for (const char of characters) {
    const jitter = 0.75 + ((char.spec.id * 37) % 50) / 100;
    char.physics.externalWindImpulse.set(
      (0.35 + 0.15 * Math.sin(char.spec.id)) * strength * jitter,
      Math.cos(char.spec.id * 2.1) * 0.25 * strength,
      (-0.45 - 0.2 * Math.cos(char.spec.id)) * strength * jitter
    );
  }
}

function getJointSpringParams(
  boneName: BoneName,
  looseness: number
): { stiffness: number; damping: number; windFactor: number } {
  const invL = 1 / Math.max(0.6, looseness);
  if (boneName === 'Jaw' || boneName === 'Brow_L' || boneName === 'Brow_R') {
    // Crisp, snappy facial syllable & expression responsiveness!
    return { stiffness: 155, damping: 19.0, windFactor: 0.05 };
  }
  if (boneName === 'Accessory_A' || boneName === 'Accessory_B') {
    return { stiffness: 26 * invL, damping: 4.8, windFactor: 2.2 };
  }
  if (boneName === 'Hand_L' || boneName === 'Hand_R') {
    return { stiffness: 48 * invL, damping: 7.8, windFactor: 0.65 };
  }
  if (boneName === 'LowerArm_L' || boneName === 'LowerArm_R') {
    return { stiffness: 60 * invL, damping: 9.0, windFactor: 0.55 };
  }
  if (boneName === 'UpperArm_L' || boneName === 'UpperArm_R') {
    return { stiffness: 74 * invL, damping: 10.8, windFactor: 0.35 };
  }
  if (boneName === 'Head' || boneName === 'Neck') {
    return { stiffness: 66 * invL, damping: 10.0, windFactor: 0.45 };
  }
  if (boneName === 'Spine' || boneName === 'Chest') {
    return { stiffness: 78 * invL, damping: 11.8, windFactor: 0.4 };
  }
  return { stiffness: 95 * invL, damping: 14.5, windFactor: 0.1 };
}

function organicWave(t: number, seed: number): number {
  return (
    0.55 * Math.sin(t + seed) +
    0.3 * Math.sin(t * 1.618 + seed * 2.3) +
    0.15 * Math.cos(t * 2.718 - seed * 1.7)
  );
}

function smoothstep01(x: number): number {
  const c = THREE.MathUtils.clamp(x, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Animates Rally Drivers (steering wheel + handbrake + G-force bumps)
 * & Rally Co-Drivers (reading pacenotes + glancing at road + calling turns!)
 */
function applyRallyCrewCockpitMotion(
  char: RiggedCharacterInstance,
  localT: number,
  seed: number,
  targetHipsPos: THREE.Vector3,
  addOffset: (bone: BoneName, rx: number, ry: number, rz: number) => void
) {
  const spec = char.spec;
  const h = spec.heightScale;
  const phys = char.physics;

  // Shared Stage Gravel Bumps, Cornering G-Force & Finland Ouninpohja Crest Jump!
  const teamPhase = (spec.teamId ?? 1) * 1.9;
  const cornerSweep =
    0.65 * Math.sin(localT * 1.45 + teamPhase) +
    0.35 * Math.sin(localT * 3.25 + teamPhase * 0.7);
  const gravelBump =
    0.011 * Math.sin(localT * 20.0 + seed) +
    0.007 * Math.cos(localT * 28.0 + teamPhase);

  // Periodic Big Crest Jump (airborne float -> heavy landing compression!)
  const jumpCycle = ((localT * 0.42 + teamPhase * 0.3) % 4.0 + 4.0) % 4.0;
  let crestAir = 0;
  let landingThud = 0;
  if (jumpCycle > 3.1 && jumpCycle < 3.65) {
    crestAir = Math.sin(((jumpCycle - 3.1) / 0.55) * Math.PI);
  } else if (jumpCycle >= 3.65 && jumpCycle < 3.92) {
    landingThud = Math.sin(((jumpCycle - 3.65) / 0.27) * Math.PI);
  }

  targetHipsPos.y +=
    (Math.max(-0.008, gravelBump) + crestAir * 0.032 - landingThud * 0.012) * h;

  // Lateral G-force + landing compression lean inside bucket seat
  addOffset(
    'Spine',
    landingThud * 0.08 - crestAir * 0.04,
    0,
    -cornerSweep * 0.04
  );
  addOffset(
    'Chest',
    gravelBump * 1.2 + landingThud * 0.1,
    0,
    -cornerSweep * 0.065
  );

  if (spec.crewRole === 'driver') {
    // 1. Dynamic Scandi-Flick & Fast Counter-Steer (-0.82 .. +0.82 rad!)
    const microCorrection = 0.21 * Math.sin(localT * 6.8 + teamPhase);
    const steer = cornerSweep * 0.74 + microCorrection * (1 - crestAir * 0.7);
    phys.steerAngle = steer;
    if (char.steeringWheelPivot) {
      char.steeringWheelPivot.rotation.z = steer;
    }

    // 2. Periodic Hairpin Hydraulic Handbrake Yank!
    const hbRaw = Math.sin(localT * 0.88 + teamPhase);
    const hbPull = hbRaw > 0.8 ? smoothstep01((hbRaw - 0.8) / 0.2) : 0;
    phys.handbrakePull = hbPull;
    if (char.handbrakePivot) {
      char.handbrakePivot.rotation.x = 0.22 - hbPull * 0.38;
    }

    // 3. Snappy Sequential Gear Bang-Shifts (when not pulling handbrake)!
    const shiftWave = Math.sin(localT * 2.35 + teamPhase * 1.4);
    const shiftPull =
      hbPull < 0.05 && shiftWave > 0.86
        ? smoothstep01((shiftWave - 0.86) / 0.14)
        : 0;
    phys.shifterPull = shiftPull;
    if (char.shifterPivot) {
      char.shifterPivot.rotation.x = -shiftPull * 0.28;
    }

    // Torque head-snap on upshift + looking deep into corner apex!
    const shiftHeadSnap = -shiftPull * 0.09;
    addOffset(
      'Head',
      -gravelBump * 1.6 + shiftHeadSnap + landingThud * 0.14 - crestAir * 0.08,
      -steer * 0.32,
      -steer * 0.09
    );

    // Expressive Handsome Driver Face:
    // - Fierce focused brow furrow during hard counter-steer & handbrake
    // - Wide-eyed raised brows + excited open shout on Big Crest Jump!
    // - Brief vocal confirmation call ("Copy! / Yeah!") to Co-Driver
    const steerIntensity = Math.min(1, Math.abs(steer) + hbPull);
    const driverShout = Math.max(hbPull * 0.22, crestAir * 0.34);
    addOffset('Jaw', driverShout, 0, 0);
    addOffset(
      'Brow_L',
      crestAir * -0.14 + steerIntensity * 0.03,
      0,
      crestAir * 0.12 + steerIntensity * 0.14
    );
    addOffset(
      'Brow_R',
      crestAir * -0.14 + steerIntensity * 0.03,
      0,
      -crestAir * 0.12 - steerIntensity * 0.14
    );

    // Left Arm drives the left side of the suede steering wheel vigorously
    addOffset('UpperArm_L', -steer * 0.16, 0, steer * 0.35);
    addOffset('LowerArm_L', 0, -steer * 0.14, steer * 0.24);

    // Right Arm: Steering Wheel -> Snappy Sequential Gear Shift -> Hydraulic Handbrake Rip!
    if (hbPull > 0.02) {
      addOffset('UpperArm_R', 0.24 * hbPull, -0.3 * hbPull, -0.26 * hbPull);
      addOffset('LowerArm_R', 0, -0.38 * hbPull, 0.3 * hbPull);
    } else if (shiftPull > 0.02) {
      addOffset('UpperArm_R', 0.14 * shiftPull, -0.22 * shiftPull, -0.18 * shiftPull);
      addOffset('LowerArm_R', 0, -0.28 * shiftPull, 0.22 * shiftPull);
    } else {
      addOffset('UpperArm_R', steer * 0.16, 0, steer * 0.35);
      addOffset('LowerArm_R', 0, -steer * 0.14, steer * 0.24);
    }

    // Active heel-and-toe throttle / left-foot braking pedal dance!
    addOffset('Foot_R', Math.sin(localT * 5.2 + seed) * 0.16, 0, 0);
    addOffset('Foot_L', Math.cos(localT * 4.1 + seed) * 0.14, 0, 0);
  } else {
    // =========================================================================
    // EXPRESSIVE CO-DRIVER READING & SHOUTING PAPER PACENOTES!
    // =========================================================================
    const glanceWave = Math.sin(localT * 1.28 + seed);
    const glanceUp =
      glanceWave > 0.48 ? smoothstep01((glanceWave - 0.48) / 0.52) : 0;
    // Occasional quick glance sideways (+Y yaw toward Driver at +X) during urgent callout!
    const lookAtDriverRaw = Math.sin(localT * 0.72 + seed * 1.7);
    const lookAtDriver =
      lookAtDriverRaw > 0.84
        ? smoothstep01((lookAtDriverRaw - 0.84) / 0.16)
        : 0;

    const lineScan = Math.sin(localT * 4.4 + seed);
    const vocalNod = Math.sin(localT * 8.2 + seed) * 0.038;

    // Multi-harmonic syllabic jaw articulation ("Six Left over Crest Jump — Keep In — Caution Hairpin Right!")
    const syllableStream =
      Math.max(0, Math.sin(localT * 11.5 + seed)) * 0.55 +
      Math.max(0, Math.sin(localT * 17.3 + seed * 2.1)) * 0.45;
    const phraseGate = 0.25 + 0.75 * smoothstep01(0.5 + 0.5 * Math.sin(localT * 1.9 + seed));
    const jawSpeech = spec.hasBalaclava
      ? syllableStream * phraseGate * 0.08
      : -0.18 + syllableStream * phraseGate * 0.28 + crestAir * 0.16;

    addOffset('Jaw', jawSpeech, 0, 0);

    // Expressive Co-Driver Eyebrows: raised high on Crest Jump & urgent corner warnings!
    const urgentCall = Math.max(crestAir, lookAtDriver, glanceUp * 0.6);
    addOffset('Brow_L', -urgentCall * 0.12, 0, urgentCall * 0.16);
    addOffset('Brow_R', -urgentCall * 0.12, 0, -urgentCall * 0.16);

    addOffset(
      'Head',
      -glanceUp * 0.35 - crestAir * 0.22 + landingThud * 0.16 + vocalNod * (1 - glanceUp * 0.4),
      lineScan * 0.08 * (1 - glanceUp) + lookAtDriver * 0.28 - cornerSweep * 0.12 * glanceUp,
      -cornerSweep * 0.055
    );
    addOffset('Neck', -glanceUp * 0.12, lookAtDriver * 0.12, 0);

    // Left hand cushions the open Paper Pacenotes Book against gravel bumps
    addOffset('LowerArm_L', gravelBump * 1.6 - crestAir * 0.08, lineScan * 0.035, 0);
    // Paper sheet flutter (`Accessory_B`)!
    addOffset(
      'Accessory_B',
      Math.sin(localT * 15.0 + seed) * 0.14 + crestAir * 0.22,
      0,
      gravelBump * 3.2
    );

    // Right hand: energetic turn-direction hand signals & page flipping!
    const callGesture = Math.max(0, Math.sin(localT * 2.85 + seed));
    if (spec.id === 26 || glanceUp > 0.45) {
      // Pointing / slicing hand forward-sideways calling out turn severity!
      const gAmt = spec.id === 26 ? callGesture : glanceUp * callGesture;
      addOffset('UpperArm_R', -0.12 * gAmt, gAmt * 0.18, -gAmt * 0.28);
      addOffset(
        'LowerArm_R',
        0,
        gAmt * 0.24,
        -Math.sin(localT * 5.8 + seed) * 0.2
      );
      addOffset('Hand_R', gAmt * 0.28, cornerSweep * 0.2, 0);
    } else {
      // Tracing finger rapidly across paper lines & flicking page corner!
      addOffset('LowerArm_R', 0, lineScan * 0.14, -callGesture * 0.18);
      addOffset('Hand_R', Math.sin(localT * 5.8 + seed) * 0.18, lineScan * 0.16, 0);
    }
  }
}

export function updateCharacterAnimation(
  char: RiggedCharacterInstance,
  mode: AnimationMode,
  time: number,
  dt: number,
  ctx: RallyAnimationContext,
  manualOverrides?: PoseMap
) {
  const spec = char.spec;
  const id = spec.id;
  const h = spec.heightScale;
  const b = char.boneMap;
  const phys = char.physics;

  const seed = id * 2.39996;
  const localT = time * spec.naturalTempo;

  // Hide chair/bucket-seat during standing T-Pose inspection so legs never intersect seat!
  if (char.chairGroup) {
    char.chairGroup.visible = mode !== 't-pose';
  }

  if (mode === 't-pose') {
    resetToTPose(char);
    char.armatureGroup.position.set(0, 0, 0);
    applyManualEulerOverrides(b, manualOverrides);
    return;
  }

  if (mode === 'reference-static') {
    const baseHips = getSeatedBaseHips(char);
    b.Hips.position.set(0, baseHips.y, baseHips.z);
    for (const name of BONE_NAMES) {
      b[name].quaternion.copy(char.refQuats[name]!);
    }
    if (char.steeringWheelPivot) char.steeringWheelPivot.rotation.z = 0;
    if (char.handbrakePivot) char.handbrakePivot.rotation.x = 0;
    char.armatureGroup.position.set(0, 0, 0);
    applyManualEulerOverrides(b, manualOverrides);
    return;
  }

  const targetQuats: Record<BoneName, THREE.Quaternion> = {} as Record<
    BoneName,
    THREE.Quaternion
  >;
  for (const name of BONE_NAMES) {
    targetQuats[name] = new THREE.Quaternion();
  }

  const baseHips = getSeatedBaseHips(char);
  const targetHipsPos = new THREE.Vector3(0, baseHips.y, baseHips.z);
  let targetWalkZ = 0;

  const addLocalEulerOffset = (
    boneName: BoneName,
    rx: number,
    ry: number,
    rz: number
  ) => {
    tmpEuler.set(rx, ry, rz, 'XYZ');
    tmpQOffset.setFromEuler(tmpEuler);
    targetQuats[boneName].multiply(tmpQOffset);
  };

  // ===========================================================================
  // RALLY CREW COCKPIT ATTACK OVERRIDE (Active Driving + Reading Pacenotes!)
  // ===========================================================================
  if (
    spec.category === 'rally-crew' &&
    (mode === 'cockpit-attack' || mode === 'rally-drama' || mode === 'signature-action')
  ) {
    for (const name of BONE_NAMES) {
      targetQuats[name].copy(char.refQuats[name]!);
    }
    applyRallyCrewCockpitMotion(
      char,
      localT,
      seed,
      targetHipsPos,
      addLocalEulerOffset
    );
  } else if (mode === 'natural-idle' || mode === 'idle-to-reference') {
    let blendToRef = 0;
    if (mode === 'idle-to-reference') {
      if (ctx.manualRefBlend !== null) {
        blendToRef = smoothstep01(ctx.manualRefBlend);
      } else {
        const cycLen = spec.idleCycleSeconds + 1.8;
        const uCyc =
          ((((time - spec.reactionDelay * 1.4) % cycLen) + cycLen) % cycLen) /
          cycLen;
        if (uCyc < 0.26) {
          blendToRef = 0;
        } else if (uCyc < 0.45) {
          blendToRef = smoothstep01((uCyc - 0.26) / 0.19);
        } else if (uCyc < 0.78) {
          blendToRef = 1;
        } else if (uCyc < 0.96) {
          blendToRef = 1 - smoothstep01((uCyc - 0.78) / 0.18);
        } else {
          blendToRef = 0;
        }
      }
    }

    for (const name of BONE_NAMES) {
      tmpQIdle.copy(char.idleQuats[name]!);
      tmpQRef.copy(char.refQuats[name]!);
      targetQuats[name].copy(tmpQIdle).slerp(tmpQRef, blendToRef);
    }

    // If Rally Crew is blended into Reference Pose (>0.5), give subtle live steering / reading life!
    if (spec.category === 'rally-crew' && blendToRef > 0.35) {
      applyRallyCrewCockpitMotion(
        char,
        localT * 0.75,
        seed,
        targetHipsPos,
        (bn, rx, ry, rz) =>
          addLocalEulerOffset(bn, rx * blendToRef, ry * blendToRef, rz * blendToRef)
      );
    } else {
      if (char.steeringWheelPivot) char.steeringWheelPivot.rotation.z *= 0.9;
      if (char.handbrakePivot) char.handbrakePivot.rotation.x *= 0.9;
    }

    const breath = organicWave(localT * 1.7, seed);
    const lookWander = organicWave(localT * 0.75, seed + 4.1);
    const weightShift = organicWave(localT * 0.62, seed + 1.9);
    const idleWeight = 1 - blendToRef * 0.55;

    if (!spec.isSeated && !spec.isSquatting) {
      targetHipsPos.x = weightShift * 0.018 * h * idleWeight;
      targetHipsPos.y = baseHips.y - Math.abs(weightShift) * 0.008 * h;
      addLocalEulerOffset(
        'Hips',
        0,
        weightShift * 0.03 * idleWeight,
        -weightShift * 0.035 * idleWeight
      );
    } else if (spec.isSquatting) {
      // Subtle natural haunch bounce while squatting!
      targetHipsPos.y = baseHips.y + breath * 0.008 * h;
    }

    addLocalEulerOffset(
      'Spine',
      breath * 0.018,
      lookWander * 0.03 * idleWeight,
      weightShift * 0.02 * idleWeight
    );
    addLocalEulerOffset('Chest', breath * 0.024, lookWander * 0.04 * idleWeight, 0);
    addLocalEulerOffset(
      'Head',
      -breath * 0.02,
      lookWander * 0.11 * idleWeight,
      lookWander * 0.025
    );

    if (id === 15 && blendToRef < 0.6) {
      const munch = smoothstep01(0.5 + 0.5 * Math.sin(localT * 1.9 + seed));
      for (const armBone of [
        'Shoulder_R',
        'UpperArm_R',
        'LowerArm_R',
        'Hand_R',
      ] as BoneName[]) {
        targetQuats[armBone]
          .copy(char.idleQuats[armBone]!)
          .slerp(char.refQuats[armBone]!, munch);
      }
      const chewOsc = Math.abs(Math.sin(localT * 8.5)) * 0.18;
      addLocalEulerOffset('Jaw', chewOsc * (0.4 + 0.6 * munch), 0, 0);
      addLocalEulerOffset('Head', Math.sin(localT * 7.5) * 0.025 * munch, 0, 0);
    }

    const breeze = organicWave(localT * 2.6, seed * 0.7);
    addLocalEulerOffset('Accessory_A', 0.04 + breeze * 0.06, breeze * 0.03, breeze * 0.04);
    addLocalEulerOffset(
      'Accessory_B',
      0.06 + organicWave(localT * 3.3, seed + 1.1) * 0.09,
      0,
      breeze * 0.06
    );
  } else if (mode === 'reference-alive') {
    for (const name of BONE_NAMES) {
      targetQuats[name].copy(char.refQuats[name]!);
    }
    if (spec.category === 'rally-crew') {
      applyRallyCrewCockpitMotion(
        char,
        localT,
        seed,
        targetHipsPos,
        addLocalEulerOffset
      );
    } else {
      const breath = organicWave(localT * 1.9, seed);
      const sway = organicWave(localT * 0.85, seed + 2.2);
      const breeze = organicWave(localT * 3.1, seed + 0.8);

      if (!spec.isSeated && !spec.isSquatting) {
        targetHipsPos.x = sway * 0.012 * h;
      } else if (spec.isSquatting) {
        targetHipsPos.y = baseHips.y + breath * 0.008 * h;
      }
      addLocalEulerOffset('Spine', breath * 0.018, sway * 0.025, sway * 0.018);
      addLocalEulerOffset('Chest', breath * 0.025, sway * 0.03, 0);
      addLocalEulerOffset('Head', -breath * 0.02, sway * 0.075, 0);
      addLocalEulerOffset('Accessory_A', breeze * 0.065, breeze * 0.03, breeze * 0.045);
      addLocalEulerOffset(
        'Accessory_B',
        organicWave(localT * 3.9, seed + 1.4) * 0.1,
        0,
        breeze * 0.065
      );
      if (id === 10) {
        addLocalEulerOffset('Prop_R', breeze * 0.055, breeze * 0.04, 0);
      }
    }
  } else if (mode === 'signature-action' || mode === 'cockpit-attack') {
    for (const name of BONE_NAMES) {
      targetQuats[name].copy(char.refQuats[name]!);
    }
    applySignatureActionOffsets(
      char,
      localT,
      seed,
      targetHipsPos,
      addLocalEulerOffset,
      targetQuats
    );
  } else if (mode === 'rally-drama') {
    const charWorldX = char.rootGroup.position.x;
    const travelSign =
      ctx.carVelX !== undefined && Math.abs(ctx.carVelX) > 0.25
        ? Math.sign(ctx.carVelX)
        : 1;
    const signedVel =
      ctx.carVelX !== undefined ? ctx.carVelX : ctx.carSpeed;
    const perceivedCarX = ctx.carX - signedVel * spec.reactionDelay * 0.45;
    const rawDx = perceivedCarX - charWorldX;
    // Directional progress along car travel: dx < 0 approaching, 0 apex, dx > 0 departed
    const dx = rawDx * travelSign;
    const isFixedLow = !!(spec.isSeated || spec.isSquatting);

    // Preserve exact PeopleAssets stage timings at low speed (<=16 m/s) while widening reach
    // smoothly for fast rally cars (30-55 m/s) so spectators react well before and after pass-by.
    const speedExtra = Math.min(24, Math.max(0, ctx.carSpeed - 16) * 0.65);
    const appSpan = 16.5 + speedExtra;
    const appFade = 5.5 + speedExtra * 0.35;
    const aftSpan = 11.5 + speedExtra * 0.72;
    const aftFade = 4.5 + speedExtra * 0.28;
    const apexWidth = 5.2 + speedExtra * 0.45;

    const wApproach =
      smoothstep01((dx + appSpan) / appFade) * (1 - smoothstep01((dx + 0.8) / 2.6));
    const wApex = Math.exp(-(dx * dx) / apexWidth);
    const wAfter =
      smoothstep01((dx - 0.3) / 1.8) * (1 - smoothstep01((dx - aftSpan) / aftFade));

    const activeExcitement = Math.min(1, wApproach * 0.65 + wApex + wAfter);

    // Subtle natural idle wait motion while car is far away (zero vertical hopping)
    const waitWeight = Math.max(0, 1 - activeExcitement);
    if (waitWeight > 0.02) {
      const waitBreath = organicWave(localT * 1.65, seed);
      const waitSway = organicWave(localT * 0.58, seed + 1.9);
      const waitLook = organicWave(localT * 0.72, seed + 4.1);
      if (!isFixedLow) {
        targetHipsPos.x = waitSway * 0.015 * h * waitWeight;
        addLocalEulerOffset(
          'Hips',
          0,
          waitSway * 0.024 * waitWeight,
          -waitSway * 0.028 * waitWeight
        );
      }
      addLocalEulerOffset(
        'Spine',
        waitBreath * 0.015 * waitWeight,
        waitLook * 0.025 * waitWeight,
        waitSway * 0.016 * waitWeight
      );
      addLocalEulerOffset(
        'Head',
        -waitBreath * 0.018 * waitWeight,
        waitLook * 0.095 * waitWeight,
        waitLook * 0.02 * waitWeight
      );
    }

    // Photographers (#13) & Smartphone (#8) raise gear as car approaches/passes,
    // then lower gear to chest (`idleQuats`) during `wAfter` to check their LCD screen!
    let refWeight = Math.min(1, wApproach * 0.35 + wApex * 0.85 + wAfter);
    if (id === 13 || id === 8 || id === 2) {
      refWeight = Math.min(1, wApproach * 0.95 + wApex) * (1 - wAfter * 0.82);
    } else if (id === 14) {
      refWeight = Math.min(1, wApproach * 0.95 + wApex + wAfter * 0.95);
    } else if (id === 4 || id === 6 || id === 15) {
      // Casual / Stoic fans keep their natural signature pose without frantic flailing!
      refWeight = Math.min(1, wApproach * 0.5 + wApex * 0.9 + wAfter * 0.85);
    }

    for (const name of BONE_NAMES) {
      targetQuats[name]
        .copy(char.idleQuats[name]!)
        .slerp(char.refQuats[name]!, refWeight);
    }

    // Only select curious standing spectators step closer to the road edge!
    // Keep marshalls, pit crew, podium crew, and heavy-prop holders planted solidly at their posts!
    if (
      !isFixedLow &&
      id !== 4 &&
      id !== 14 &&
      id !== 19 &&
      !(id >= 36 && id <= 46) &&
      id !== 50
    ) {
      const personalStepDist = 0.16 + ((id * 19) % 16) * 0.011;
      targetWalkZ =
        personalStepDist *
        smoothstep01(wApproach + wApex * 0.85 + wAfter * 0.35);
    }

    const dzToRoad =
      ctx.carZ !== undefined
        ? Math.max(1.1, ctx.carZ)
        : Math.max(1.1, 2.65 - char.rootGroup.position.z);
    const worldAngleToCar = Math.atan2(rawDx, dzToRoad);
    const localLookYaw = THREE.MathUtils.clamp(
      worldAngleToCar - char.rootGroup.rotation.y,
      -0.95,
      0.95
    );

    const isCheckingScreen = (id === 13 || id === 8) && wAfter > 0.15;
    const gazeTrackFactor = isCheckingScreen
      ? activeExcitement * (1 - wAfter * 0.85)
      : activeExcitement;

    const peekPitch = wApproach * (isFixedLow ? 0.13 : 0.14);
    addLocalEulerOffset(
      'Spine',
      peekPitch * 0.45 - wApex * 0.08,
      localLookYaw * 0.22 * gazeTrackFactor,
      0
    );
    addLocalEulerOffset(
      'Chest',
      peekPitch * 0.55 - wApex * 0.09,
      localLookYaw * 0.32 * gazeTrackFactor,
      0
    );
    addLocalEulerOffset('Neck', -peekPitch * 0.35, localLookYaw * 0.22 * gazeTrackFactor, 0);
    addLocalEulerOffset('Head', -peekPitch * 0.45, localLookYaw * 0.32 * gazeTrackFactor, 0);

    // Awestruck gasp right as Group B car drifts past (`wApex`)!
    addLocalEulerOffset('Jaw', wApex * 0.24, 0, 0);
    addLocalEulerOffset('Brow_L', -(wApproach * 0.08 + wApex * 0.15), 0, wApex * 0.14);
    addLocalEulerOffset('Brow_R', -(wApproach * 0.08 + wApex * 0.15), 0, -wApex * 0.14);

    if (dx > -0.6 && dx < 1.8 && dt > 0) {
      const gust = Math.exp(-Math.pow(dx - 0.5, 2) / 0.75) * 8.5 * dt;
      phys.externalWindImpulse.x += gust * 0.55 * travelSign;
      phys.externalWindImpulse.z -= gust * 0.85;
      phys.externalWindImpulse.y += gust * 0.25;
    }

    if (id === 13) {
      phys.flashCooldown = Math.max(0, phys.flashCooldown - dt);
      const flashPad = ctx.carSpeed > 18 ? 0.75 : 0;
      if (
        ctx.carActive &&
        ((dx > -3.4 - flashPad && dx < -2.6 + flashPad * 0.5) ||
          (dx > -0.3 - flashPad * 0.6 && dx < 0.5 + flashPad * 0.6)) &&
        phys.flashCooldown <= 0
      ) {
        phys.flashCooldown = 0.55;
        if (char.flashAnchor && ctx.onCameraFlash) {
          const flashPos = new THREE.Vector3();
          char.flashAnchor.getWorldPosition(flashPos);
          ctx.onCameraFlash(flashPos);
        }
      }
    } else if (id === 14) {
      addLocalEulerOffset('Spine', 0, localLookYaw * 0.22, 0);
      addLocalEulerOffset('Chest', 0, localLookYaw * 0.28, 0);
    } else if (id === 15 && activeExcitement < 0.25) {
      const munch = smoothstep01(0.5 + 0.5 * Math.sin(localT * 2.1 + seed));
      for (const armBone of [
        'Shoulder_R',
        'UpperArm_R',
        'LowerArm_R',
        'Hand_R',
      ] as BoneName[]) {
        targetQuats[armBone]
          .copy(char.idleQuats[armBone]!)
          .slerp(char.refQuats[armBone]!, munch);
      }
      addLocalEulerOffset('Head', Math.sin(localT * 8.0) * 0.025 * munch, 0, 0);
    }

    // =========================================================================
    // 7 DISTINCT NATURAL EXPRESSIONS OF HAPPINESS AFTER CAR FLIES PAST (`wAfter`)!
    // ("yg yuhuunya gausah semua biar natural dan beda beda cara ungkapin bahagia")
    // =========================================================================
    if (id >= 36 && id <= 50) {
      // Dedicated Rally World Roles keep performing crisp, prop-safe role animations during Rally Drama!
      const intensity =
        id >= 36 && id <= 38
          ? Math.max(0.45, activeExcitement)
          : id >= 39 && id <= 42
          ? 0.65
          : Math.max(0.35, wAfter + wApex * 0.7);
      if (intensity > 0.05) {
        applySignatureActionOffsets(
          char,
          id === 36 ? time : localT,
          seed,
          targetHipsPos,
          (bn, rx, ry, rz) =>
            addLocalEulerOffset(bn, rx * intensity, ry * intensity, rz * intensity),
          targetQuats
        );
      }
    } else if (wAfter > 0.04 && id !== 14) {
      const rate = 5.0 * spec.naturalTempo;
      const osc = Math.sin(time * rate + seed);
      const pulse = Math.max(0, osc) * wAfter;

      if (id === 1 || id === 5 || id === 16 || id === 29 || id === 32) {
        // STYLE 1: Energetic "Yuhuuu!" Fist-Pumpers (Only 5 super-hype fans!)
        targetHipsPos.y += pulse * 0.038 * h;
        addLocalEulerOffset('Chest', -pulse * 0.08, 0, osc * 0.04 * wAfter);
        addLocalEulerOffset('Head', -pulse * 0.09, 0, 0);
        addLocalEulerOffset('Jaw', (0.14 + pulse * 0.20) * wAfter, 0, 0);
        addLocalEulerOffset('Brow_L', -0.10 * wAfter, 0, 0.12 * wAfter);
        addLocalEulerOffset('Brow_R', -0.10 * wAfter, 0, -0.12 * wAfter);
        if (id === 5 || id === 32) {
          addLocalEulerOffset('UpperArm_L', 0, 0, osc * 0.20 * wAfter);
          addLocalEulerOffset('LowerArm_L', 0, 0, pulse * 0.22);
        } else {
          addLocalEulerOffset('UpperArm_R', 0, 0, -osc * 0.20 * wAfter);
          addLocalEulerOffset('LowerArm_R', 0, 0, -pulse * 0.22);
        }
      } else if (id === 3 || id === 30 || id === 34) {
        // STYLE 2: Warm Rhythmic Applause & Happy Nod (NO high fist-pump, NO jumping!)
        const clap = Math.abs(Math.sin(time * 6.4 * spec.naturalTempo + seed)) * wAfter;
        if (id === 34) {
          // Bring left raised hand slightly down to clap/wave happily!
          addLocalEulerOffset('LowerArm_L', 0, clap * 0.28, -clap * 0.12);
          addLocalEulerOffset('LowerArm_R', 0, -clap * 0.22, 0);
        } else {
          addLocalEulerOffset('LowerArm_R', 0, -clap * 0.25, -clap * 0.08);
          addLocalEulerOffset('LowerArm_L', 0, clap * 0.25, clap * 0.08);
        }
        addLocalEulerOffset('Head', Math.sin(time * 3.2 + seed) * 0.05 * wAfter, 0, 0);
        addLocalEulerOffset('Jaw', 0.08 * wAfter, 0, 0);
        addLocalEulerOffset('Brow_L', -0.06 * wAfter, 0, 0.08 * wAfter);
        addLocalEulerOffset('Brow_R', -0.06 * wAfter, 0, -0.08 * wAfter);
      } else if (id === 13 || id === 8) {
        // STYLE 3: Photographer (#13) & Smartphone (#8) Looking Down Checking Their LCD Screen with Satisfied Nod!
        const nod = Math.max(0, Math.sin(time * 3.4 + seed)) * wAfter;
        addLocalEulerOffset('Neck', 0.16 * wAfter, 0, 0);
        addLocalEulerOffset('Head', (0.20 + nod * 0.07) * wAfter, 0, 0);
        addLocalEulerOffset('Brow_L', -0.06 * wAfter, 0, 0.08 * wAfter);
        addLocalEulerOffset('Brow_R', -0.06 * wAfter, 0, -0.08 * wAfter);
      } else if (id === 4 || id === 6 || id === 9 || id === 18 || id === 20) {
        // STYLE 4: Cool Impressed Nod / Drink Toast / Marshall Radio Call!
        const slowNod = Math.max(0, Math.sin(time * 2.8 + seed)) * wAfter;
        addLocalEulerOffset('Head', slowNod * 0.11, 0, 0);
        addLocalEulerOffset('Brow_L', -0.05 * wAfter, 0, 0.09 * wAfter);
        addLocalEulerOffset('Brow_R', -0.05 * wAfter, 0, -0.05 * wAfter);
        if (id === 6) {
          // Raising blue drink can in a casual "Cheers!" toast!
          addLocalEulerOffset('UpperArm_R', -0.18 * wAfter, 0, -0.22 * wAfter);
          addLocalEulerOffset('LowerArm_R', 0, 0.15 * wAfter, -0.18 * wAfter);
        } else if (id === 9) {
          // Shouting "Wooo!" through cupped hand without jumping
          addLocalEulerOffset('Jaw', (0.16 + slowNod * 0.14) * wAfter, 0, 0);
        } else if (id === 18) {
          // Marshall speaking "Stage Clear!" into radio
          addLocalEulerOffset('Jaw', Math.abs(osc) * 0.14 * wAfter, 0, 0);
        }
      } else if (spec.isSquatting) {
        // STYLE 5: Squatting Fans (#33, #35) — Laughing, Bouncing Gently on Haunches & Pointing at Dust Trail!
        targetHipsPos.y += pulse * 0.022 * h;
        addLocalEulerOffset('Head', -pulse * 0.07, 0.08 * wAfter, 0);
        addLocalEulerOffset('Jaw', (0.12 + pulse * 0.14) * wAfter, 0, 0);
        addLocalEulerOffset('Brow_L', -0.08 * wAfter, 0, 0.10 * wAfter);
        addLocalEulerOffset('Brow_R', -0.08 * wAfter, 0, -0.10 * wAfter);
        if (id === 33) {
          addLocalEulerOffset('UpperArm_R', 0, osc * 0.12 * wAfter, -pulse * 0.18);
        } else {
          addLocalEulerOffset('UpperArm_L', 0, -osc * 0.12 * wAfter, pulse * 0.18);
        }
      } else if (id === 10 || id === 12 || id === 2 || id === 15) {
        // STYLE 6: Flag Waving (#10), Grandpa Coffee Salute (#12), Lowering Binoculars (#2) & Happy Snacking (#15)!
        if (id === 10) {
          addLocalEulerOffset('Hand_R', osc * 0.24 * wAfter, osc * 0.34 * wAfter, 0);
          addLocalEulerOffset('Prop_R', Math.cos(time * rate + seed) * 0.24 * wAfter, 0, 0);
          addLocalEulerOffset('Jaw', 0.10 * wAfter, 0, 0);
        } else if (id === 12) {
          // Grandpa waving left hand warmly from his folding camp chair!
          addLocalEulerOffset('LowerArm_L', 0, 0, osc * 0.24 * wAfter);
          addLocalEulerOffset('Hand_L', 0, 0, osc * 0.25 * wAfter);
          addLocalEulerOffset('Head', pulse * 0.06, 0, 0);
        } else if (id === 15) {
          // Happy chuckle & taking another crunchy snack bite!
          addLocalEulerOffset('Jaw', Math.abs(osc) * 0.18 * wAfter, 0, 0);
          addLocalEulerOffset('Head', pulse * 0.05, 0, 0);
        } else {
          // #2 smiling & watching with naked eyes after lowering binoculars!
          addLocalEulerOffset('Jaw', 0.08 * wAfter, 0, 0);
        }
      } else {
        // STYLE 7: Joyful Open-Hand Wave & Kid Hops (#7, #11, #17, #19, #31)
        if (spec.ageGroup === 'kid') {
          targetHipsPos.y += pulse * 0.058 * h;
        }
        addLocalEulerOffset('Jaw', (0.12 + pulse * 0.15) * wAfter, 0, 0);
        addLocalEulerOffset('Brow_L', -0.09 * wAfter, 0, 0.11 * wAfter);
        addLocalEulerOffset('Brow_R', -0.09 * wAfter, 0, -0.11 * wAfter);
        addLocalEulerOffset('UpperArm_L', 0, 0, osc * 0.18 * wAfter);
        addLocalEulerOffset('Hand_L', 0, 0, osc * 0.26 * wAfter);
        if (id !== 19 && id !== 31) {
          addLocalEulerOffset('UpperArm_R', 0, 0, osc * 0.18 * wAfter);
          addLocalEulerOffset('Hand_R', 0, 0, osc * 0.26 * wAfter);
        }
      }
    }

    const breath = organicWave(localT * 1.8, seed);
    addLocalEulerOffset('Chest', breath * 0.02, 0, 0);
    addLocalEulerOffset('Accessory_A', 0.05 + breath * 0.05, 0, 0);
    addLocalEulerOffset('Accessory_B', 0.07 + organicWave(localT * 3.2, seed) * 0.08, 0, 0);
  } else if (mode === 'shared-cheer') {
    const cyc = localT * 4.8 + seed;
    const jump = Math.max(0, Math.sin(cyc));
    const wave = Math.sin(cyc);

    for (const name of BONE_NAMES) {
      targetQuats[name].identity();
    }

    if (spec.isSeated || spec.isSquatting) {
      for (const leg of [
        'UpperLeg_L',
        'LowerLeg_L',
        'Foot_L',
        'UpperLeg_R',
        'LowerLeg_R',
        'Foot_R',
      ] as BoneName[]) {
        targetQuats[leg].copy(char.refQuats[leg]!);
      }
      targetHipsPos.set(0, baseHips.y + jump * 0.02 * h, baseHips.z);
    } else {
      targetHipsPos.set(0, (0.93 + jump * 0.055) * h, 0);
      const kneeBend = (1 - jump) * 0.16;
      addLocalEulerOffset('UpperLeg_L', -kneeBend * 0.6, 0.05, 0.07);
      addLocalEulerOffset('LowerLeg_L', kneeBend, 0, 0);
      addLocalEulerOffset('Foot_L', -kneeBend * 0.4, 0, -0.06);
      addLocalEulerOffset('UpperLeg_R', -kneeBend * 0.6, -0.05, -0.07);
      addLocalEulerOffset('LowerLeg_R', kneeBend, 0, 0);
      addLocalEulerOffset('Foot_R', -kneeBend * 0.4, 0, 0.06);
    }

    addLocalEulerOffset('Spine', (spec.isSquatting ? 0.22 : 0) - 0.05 * jump, 0, wave * 0.04);
    addLocalEulerOffset('Chest', (spec.isSquatting ? 0.14 : 0) - 0.06 * jump, 0, wave * 0.05);
    addLocalEulerOffset('Head', (spec.isSquatting ? -0.22 : 0) - 0.08 * jump, wave * 0.08, 0);
    addLocalEulerOffset('Jaw', 0.1 + jump * 0.26, 0, 0);
    addLocalEulerOffset('Brow_L', -0.1 * jump, 0, 0.14 * jump);
    addLocalEulerOffset('Brow_R', -0.1 * jump, 0, -0.14 * jump);
    addLocalEulerOffset('Shoulder_L', 0, 0, 0.08);
    addLocalEulerOffset('UpperArm_L', 0, -0.2, 0.88 + wave * 0.18);
    addLocalEulerOffset('LowerArm_L', 0, -0.35, 0.42 + jump * 0.2);
    addLocalEulerOffset('Shoulder_R', 0, 0, -0.08);
    addLocalEulerOffset('UpperArm_R', 0, 0.2, -0.88 + wave * 0.18);
    addLocalEulerOffset('LowerArm_R', 0, 0.35, -0.42 - jump * 0.2);
    addLocalEulerOffset('Accessory_A', jump * 0.14, 0, wave * 0.08);
    addLocalEulerOffset('Accessory_B', jump * 0.22, 0, wave * 0.12);
  } else if (mode === 'shared-dodge') {
    const dodge = smoothstep01(0.5 + 0.5 * organicWave(localT * 2.4, seed));
    for (const name of BONE_NAMES) {
      targetQuats[name].copy(char.idleQuats[name]!);
    }

    if (!spec.isSeated && !spec.isSquatting) {
      targetWalkZ = -dodge * 0.22;
      targetHipsPos.y = (0.93 - dodge * 0.05) * h;
    }
    addLocalEulerOffset('Spine', -dodge * 0.15, dodge * 0.12, 0);
    addLocalEulerOffset('Chest', -dodge * 0.16, dodge * 0.15, 0);
    addLocalEulerOffset('Head', dodge * 0.22, -dodge * 0.18, 0);
    addLocalEulerOffset('Jaw', dodge * 0.34, 0, 0);
    addLocalEulerOffset('Brow_L', -dodge * 0.18, 0, dodge * 0.2);
    addLocalEulerOffset('Brow_R', -dodge * 0.18, 0, -dodge * 0.2);
    addLocalEulerOffset('UpperArm_L', -0.25 * dodge, -0.4 * dodge, 0.65 * dodge);
    addLocalEulerOffset('LowerArm_L', 0, -0.55 * dodge, 0.25 * dodge);
    addLocalEulerOffset('UpperArm_R', -0.25 * dodge, 0.4 * dodge, -0.65 * dodge);
    addLocalEulerOffset('LowerArm_R', 0, 0.55 * dodge, -0.25 * dodge);
  }

  // Foot-stepping gait for standing spectators
  const safeDt = Math.min(0.033, Math.max(0, dt));
  if (!spec.isSeated && !spec.isSquatting && safeDt > 0) {
    const zDiff = targetWalkZ - phys.walkOffsetZ;
    const walkAccel = zDiff * 18.0 - phys.walkVelZ * 8.5;
    phys.walkVelZ += walkAccel * safeDt;
    phys.walkOffsetZ += phys.walkVelZ * safeDt;

    const speedAbs = Math.abs(phys.walkVelZ);
    if (speedAbs > 0.012) {
      phys.stepPhase += safeDt * (6.5 + speedAbs * 14.0);
      const stride = Math.min(1, speedAbs * 3.8);
      const stepL = Math.sin(phys.stepPhase);
      const stepR = -stepL;
      const liftL = Math.max(0, stepL) * stride;
      const liftR = Math.max(0, stepR) * stride;

      targetHipsPos.y += Math.abs(stepL) * 0.016 * stride * h;
      addLocalEulerOffset('UpperLeg_L', -stepL * 0.28 * stride, 0, 0);
      addLocalEulerOffset('LowerLeg_L', liftL * 0.48, 0, 0);
      addLocalEulerOffset('Foot_L', -liftL * 0.22, 0, 0);

      addLocalEulerOffset('UpperLeg_R', -stepR * 0.28 * stride, 0, 0);
      addLocalEulerOffset('LowerLeg_R', liftR * 0.48, 0, 0);
      addLocalEulerOffset('Foot_R', -liftR * 0.22, 0, 0);
    }
    char.armatureGroup.position.set(0, 0, phys.walkOffsetZ);
  } else {
    char.armatureGroup.position.set(0, 0, 0);
  }

  // Ragdoll Spring-Damper Integration
  if (safeDt <= 0.00001) {
    for (const name of BONE_NAMES) {
      b[name].quaternion.copy(phys.bones[name].currentQuat);
    }
    b.Hips.position.copy(phys.hipsPos);
    applyManualEulerOverrides(b, manualOverrides);
    return;
  }

  phys.externalWindImpulse.multiplyScalar(Math.exp(-5.5 * safeDt));

  const hipsStiff = 115 / Math.max(0.7, spec.ragdollLooseness);
  const hipsDamp = 16.0;
  const hxAcc =
    (targetHipsPos.x - phys.hipsPos.x) * hipsStiff - phys.hipsVel.x * hipsDamp;
  const hyAcc =
    (targetHipsPos.y - phys.hipsPos.y) * hipsStiff - phys.hipsVel.y * hipsDamp;
  const hzAcc =
    (targetHipsPos.z - phys.hipsPos.z) * hipsStiff - phys.hipsVel.z * hipsDamp;
  phys.hipsVel.x += hxAcc * safeDt;
  phys.hipsVel.y += hyAcc * safeDt;
  phys.hipsVel.z += hzAcc * safeDt;
  phys.hipsPos.addScaledVector(phys.hipsVel, safeDt);
  b.Hips.position.copy(phys.hipsPos);

  for (const name of BONE_NAMES) {
    const rState = phys.bones[name];
    const tQuat = targetQuats[name];
    const { stiffness, damping, windFactor } = getJointSpringParams(
      name,
      spec.ragdollLooseness
    );

    if (rState.currentQuat.dot(tQuat) < 0) {
      tQuat.set(-tQuat.x, -tQuat.y, -tQuat.z, -tQuat.w);
    }

    tmpQDelta.copy(rState.currentQuat).invert().multiply(tQuat);
    if (tmpQDelta.w < 0) {
      tmpQDelta.set(-tmpQDelta.x, -tmpQDelta.y, -tmpQDelta.z, -tmpQDelta.w);
    }

    const sinHalf = Math.hypot(tmpQDelta.x, tmpQDelta.y, tmpQDelta.z);
    let errX = 0;
    let errY = 0;
    let errZ = 0;
    if (sinHalf > 1e-5) {
      const angle = 2 * Math.atan2(sinHalf, tmpQDelta.w);
      const scale = angle / sinHalf;
      errX = tmpQDelta.x * scale;
      errY = tmpQDelta.y * scale;
      errZ = tmpQDelta.z * scale;
    }

    const accX =
      errX * stiffness -
      rState.angVel.x * damping +
      phys.externalWindImpulse.z * windFactor * 8.0;
    const accY =
      errY * stiffness -
      rState.angVel.y * damping +
      phys.externalWindImpulse.y * windFactor * 6.0;
    const accZ =
      errZ * stiffness -
      rState.angVel.z * damping -
      phys.externalWindImpulse.x * windFactor * 8.0;

    rState.angVel.x = THREE.MathUtils.clamp(rState.angVel.x + accX * safeDt, -14, 14);
    rState.angVel.y = THREE.MathUtils.clamp(rState.angVel.y + accY * safeDt, -14, 14);
    rState.angVel.z = THREE.MathUtils.clamp(rState.angVel.z + accZ * safeDt, -14, 14);

    const omegaMag = rState.angVel.length();
    if (omegaMag > 1e-5) {
      const dTheta = omegaMag * safeDt;
      tmpQTarget.setFromAxisAngle(
        tmpCross.copy(rState.angVel).divideScalar(omegaMag),
        dTheta
      );
      rState.currentQuat.multiply(tmpQTarget).normalize();
    }

    b[name].quaternion.copy(rState.currentQuat);
  }

  applyManualEulerOverrides(b, manualOverrides);
}

function applyManualEulerOverrides(
  boneMap: Record<BoneName, THREE.Bone>,
  manualOverrides?: PoseMap
) {
  if (!manualOverrides) return;
  for (const [boneName, euler] of Object.entries(manualOverrides) as Array<
    [BoneName, EulerTuple]
  >) {
    if (euler && boneMap[boneName]) {
      tmpEuler.set(euler[0], euler[1], euler[2], 'XYZ');
      tmpQOffset.setFromEuler(tmpEuler);
      boneMap[boneName].quaternion.multiply(tmpQOffset);
    }
  }
}

function applySignatureActionOffsets(
  char: RiggedCharacterInstance,
  localT: number,
  seed: number,
  targetHipsPos: THREE.Vector3,
  addOffset: (bone: BoneName, rx: number, ry: number, rz: number) => void,
  targetQuats: Record<BoneName, THREE.Quaternion>
) {
  if (char.spec.category === 'rally-crew') {
    applyRallyCrewCockpitMotion(char, localT, seed, targetHipsPos, addOffset);
    return;
  }

  const id = char.spec.id;
  const h = char.spec.heightScale;
  const sFast = Math.sin(localT * 4.8 + seed);
  const sSlow = organicWave(localT * 1.4, seed);

  if (id === 1 || id === 16 || id === 20 || id === 29 || id === 31) {
    const pump = Math.max(0, sFast);
    targetHipsPos.y += pump * 0.03 * h;
    addOffset('Chest', -pump * 0.06, 0, -pump * 0.035);
    addOffset('UpperArm_R', 0, 0, -sFast * 0.18);
    addOffset('LowerArm_R', 0, sFast * 0.1, -sFast * 0.16);
    addOffset('Head', -pump * 0.06, sSlow * 0.09, 0);
  } else if (id === 2) {
    const scan = sSlow * 0.38;
    addOffset('Spine', 0, scan * 0.35, 0);
    addOffset('Chest', 0, scan * 0.55, 0);
  } else if (id === 3 || id === 30) {
    const clap = Math.abs(Math.sin(localT * 6.2 + seed));
    addOffset('LowerArm_R', 0, -clap * 0.24, -clap * 0.08);
    addOffset('LowerArm_L', 0, clap * 0.24, clap * 0.08);
    addOffset('Head', Math.sin(localT * 6.2 + seed) * 0.03, sSlow * 0.08, 0);
  } else if (id === 4) {
    const nod = Math.max(0, Math.sin(localT * 2.4 + seed));
    addOffset('Head', nod * 0.09, sSlow * 0.12, 0);
    addOffset('Spine', 0, sSlow * 0.06, sSlow * 0.03);
  } else if (id === 5 || id === 32) {
    const hop = Math.max(0, sFast);
    targetHipsPos.y += hop * 0.042 * h;
    addOffset('UpperArm_L', 0, 0, sFast * 0.19);
    addOffset('LowerArm_L', 0, -sFast * 0.1, sFast * 0.16);
    addOffset('Accessory_A', 0.08 + Math.sin(localT * 4.8 + seed) * 0.14, 0.05, -0.07 * hop);
    addOffset('Accessory_B', 0.1 + Math.cos(localT * 5.6 + seed) * 0.19, 0, -0.12 * sFast);
  } else if (id === 6 || id === 19) {
    const sip = smoothstep01(0.5 + 0.5 * Math.sin(localT * 1.35 + seed));
    addOffset('LowerArm_R', 0, sip * 0.2, -sip * 0.25);
    addOffset('Head', -sip * 0.1, (1 - sip) * sSlow * 0.12, 0);
    if (id === 19) {
      addOffset('LowerArm_L', 0, 0, Math.sin(localT * 4.5 + seed) * 0.22);
    }
  } else if (id === 7 || id === 11 || id === 17) {
    const wave = Math.sin(localT * 4.6 + seed);
    const bounce = Math.abs(wave);
    targetHipsPos.y += bounce * (char.spec.ageGroup === 'kid' ? 0.055 : 0.032) * h;
    addOffset('UpperArm_L', 0, 0, wave * 0.18);
    addOffset('UpperArm_R', 0, 0, wave * 0.18);
    addOffset('Accessory_A', bounce * 0.08, 0, wave * 0.08);
  } else if (id === 8) {
    const pan = sSlow * 0.3;
    addOffset('Spine', 0, pan * 0.35, 0);
    addOffset('Chest', 0, pan * 0.55, 0);
  } else if (id === 9) {
    const shout = Math.max(0, Math.sin(localT * 3.1 + seed));
    addOffset('Spine', shout * 0.06, 0, 0);
    addOffset('Chest', shout * 0.08, shout * 0.05, 0);
    addOffset('Head', -shout * 0.08, 0, 0);
  } else if (id === 10) {
    const wave = Math.sin(localT * 4.8 + seed);
    addOffset('LowerArm_R', 0, wave * 0.18, -wave * 0.14);
    addOffset('Hand_R', wave * 0.16, wave * 0.24, 0);
    addOffset('Prop_R', Math.cos(localT * 4.8 + seed) * 0.16, wave * 0.12, 0);
  } else if (id === 12) {
    const wave = Math.sin(localT * 3.8 + seed);
    addOffset('LowerArm_L', 0, 0, wave * 0.22);
    addOffset('Hand_L', 0, 0, wave * 0.25);
    addOffset('Head', Math.abs(wave) * 0.06, sSlow * 0.14, 0);
  } else if (id === 13 || id === 14) {
    const pan = sSlow * 0.45;
    addOffset('Spine', 0, pan * 0.38, 0);
    addOffset('Chest', 0, pan * 0.52, 0);
  } else if (id === 15) {
    const munch = smoothstep01(0.5 + 0.5 * Math.sin(localT * 2.0 + seed));
    for (const armBone of [
      'Shoulder_R',
      'UpperArm_R',
      'LowerArm_R',
      'Hand_R',
    ] as BoneName[]) {
      targetQuats[armBone]
        .copy(char.idleQuats[armBone]!)
        .slerp(char.refQuats[armBone]!, munch);
    }
    addOffset('Head', Math.sin(localT * 7.5) * 0.03 * munch, sSlow * 0.08, 0);
  } else if (id === 18) {
    const sig = Math.sin(localT * 3.6 + seed);
    addOffset('UpperArm_L', 0, 0, sig * 0.18);
    addOffset('Head', 0, sSlow * 0.22, 0);
  } else if (id === 33 || id === 35) {
    // Squatting fans subtly bouncing on haunches, scanning stage & waving!
    const bounce = Math.max(0, Math.sin(localT * 3.4 + seed));
    targetHipsPos.y += bounce * 0.018 * h;
    addOffset('Head', -bounce * 0.05, sSlow * 0.20, 0);
    if (id === 33) {
      addOffset('LowerArm_R', 0, Math.sin(localT * 4.2 + seed) * 0.18, -bounce * 0.15);
    } else {
      addOffset('LowerArm_L', 0, -Math.sin(localT * 4.0 + seed) * 0.18, bounce * 0.15);
    }
  } else if (id === 34) {
    // Double-Braids Nordic fan waving left hand cheerfully!
    const wave = Math.sin(localT * 4.6 + seed);
    addOffset('LowerArm_L', 0, 0, wave * 0.22);
    addOffset('Hand_L', 0, 0, wave * 0.26);
    addOffset('Head', 0, sSlow * 0.12, wave * 0.03);
  } else if (id === 36) {
    // #36 Start Marshall — Synced to 6.6s 5-4-3-2-1-GO! board cycle!
    const { stepProgress, isGo } = getCountdownPhase(localT);
    const beatPulse = Math.exp(-stepProgress * 6.0);
    if (isGo) {
      const goLift = Math.sin(Math.min(1, stepProgress * 1.4) * Math.PI);
      targetHipsPos.y += goLift * 0.026 * h;
      addOffset('Chest', -goLift * 0.09, 0, 0);
      addOffset('Head', -goLift * 0.08, 0, 0);
      addOffset('Jaw', 0.16 + goLift * 0.18, 0, 0);
      addOffset('UpperArm_R', -goLift * 0.18, 0, -goLift * 0.06);
      addOffset('UpperArm_L', -goLift * 0.18, 0, goLift * 0.06);
    } else {
      addOffset('Chest', -beatPulse * 0.035, 0, 0);
      addOffset('Head', beatPulse * 0.06, 0, 0);
      addOffset('Jaw', beatPulse * 0.22, 0, 0);
      addOffset('UpperArm_R', -beatPulse * 0.05, 0, 0);
      addOffset('UpperArm_L', -beatPulse * 0.05, 0, 0);
    }
  } else if (id === 37) {
    // #37 Finish Flagman — Energetic diagonal figure-8 Checkered Flag sweep!
    const wave = Math.sin(localT * 4.6 + seed);
    const wave2 = Math.cos(localT * 9.2 + seed);
    targetHipsPos.y += Math.max(0, wave2) * 0.018 * h;
    addOffset('Spine', 0, wave * 0.10, wave * 0.04);
    addOffset('Chest', -0.02, wave * 0.14, wave * 0.04);
    addOffset('UpperArm_R', wave2 * 0.10, wave * 0.20, -wave * 0.24);
    addOffset('Prop_R', wave2 * 0.14, wave * 0.30, -wave * 0.18);
    addOffset('Head', -Math.abs(wave) * 0.05, wave * 0.10, 0);
    addOffset('Jaw', 0.10 + Math.max(0, wave) * 0.12, 0, 0);
  } else if (id === 38) {
    // #38 Safety Marshall — Urgent brisk Yellow Warning Flag wave + radio call!
    const urgent = Math.sin(localT * 6.4 + seed);
    addOffset('UpperArm_R', 0, urgent * 0.14, -urgent * 0.26);
    addOffset('Prop_R', Math.cos(localT * 6.4 + seed) * 0.16, urgent * 0.22, 0);
    addOffset('Head', 0, sSlow * 0.26, 0);
    addOffset('Jaw', Math.abs(Math.sin(localT * 7.2)) * 0.18, 0, 0);
  } else if (id === 39) {
    // #39 Crouching Mechanic — Twin high-torque "BRRT-BRRT!" impact wrench bursts!
    const burstCycle = (localT * 0.85) % 2.0;
    const isBursting = (burstCycle > 0.2 && burstCycle < 0.65) || (burstCycle > 0.9 && burstCycle < 1.35);
    const buzz = isBursting ? Math.sin(localT * 46.0) : 0;
    const lean = isBursting ? 0.06 : 0;
    targetHipsPos.y += Math.sin(localT * 2.2) * 0.008 * h;
    addOffset('Spine', lean, 0, 0);
    addOffset('Chest', lean * 0.7, 0, 0);
    addOffset('UpperArm_R', -lean * 0.9 + buzz * 0.025, buzz * 0.02, 0);
    addOffset('Prop_R', buzz * 0.04, buzz * 0.03, buzz * 0.06);
    addOffset('Head', -lean * 0.6, sSlow * 0.08, 0);
  } else if (id === 40) {
    // #40 Quick-Jack Mechanic — Powerful two-handed rally lever-jack pumping!
    const pump = Math.sin(localT * 2.6 + seed);
    const press = 0.5 + 0.5 * pump;
    targetHipsPos.y -= press * 0.038 * h;
    addOffset('UpperLeg_L', -press * 0.09, 0, 0);
    addOffset('LowerLeg_L', press * 0.16, 0, 0);
    addOffset('UpperLeg_R', -press * 0.09, 0, 0);
    addOffset('LowerLeg_R', press * 0.16, 0, 0);
    addOffset('Spine', press * 0.08, 0, 0);
    addOffset('Chest', press * 0.07, 0, 0);
    addOffset('Prop_R', -press * 0.12, 0, 0);
    addOffset('Head', -press * 0.08, sSlow * 0.08, 0);
  } else if (id === 41) {
    // #41 Gravel Spare Tire Mechanic — Sturdy balanced sway & slight heft of heavy gravel tire!
    const heft = Math.sin(localT * 2.2 + seed);
    const lift = Math.max(0, heft);
    targetHipsPos.y += lift * 0.016 * h;
    addOffset('Spine', -lift * 0.04, sSlow * 0.12, sSlow * 0.03);
    addOffset('Chest', -lift * 0.03, sSlow * 0.08, 0);
    addOffset('Head', lift * 0.03, -sSlow * 0.12, 0);
  } else if (id === 42) {
    // #42 Night Service Headlamp Mechanic — Sweeping headlamp beam & angling impact wrench!
    const scanYaw = Math.sin(localT * 1.65 + seed) * 0.34;
    const scanPitch = Math.sin(localT * 2.8 + seed) * 0.12;
    addOffset('Spine', 0, scanYaw * 0.25, 0);
    addOffset('Chest', 0, scanYaw * 0.35, 0);
    addOffset('Head', scanPitch, scanYaw * 0.65, 0);
    addOffset('UpperArm_R', Math.sin(localT * 3.1) * 0.06, scanYaw * 0.2, 0);
    addOffset('Prop_R', 0, 0, Math.sin(localT * 18.0) * 0.02);
  } else if (id === 43) {
    // #43 Podium Driver (Helmet on Hip) — Cool heroic podium wave while holding helmet steady!
    const wave = Math.sin(localT * 4.0 + seed);
    addOffset('Spine', 0, sSlow * 0.08, sSlow * 0.02);
    addOffset('Head', -Math.abs(sSlow) * 0.04, sSlow * 0.14, 0);
    addOffset('LowerArm_R', 0, 0, -wave * 0.22);
    addOffset('Hand_R', 0, 0, -wave * 0.24);
  } else if (id === 44) {
    // #44 Podium Champion — Triumphant overhead Gold Trophy pump & happy bounce!
    const pump = Math.max(0, Math.sin(localT * 4.2 + seed));
    targetHipsPos.y += pump * 0.036 * h;
    addOffset('Spine', -pump * 0.06, sSlow * 0.10, 0);
    addOffset('Chest', -pump * 0.07, sSlow * 0.12, 0);
    addOffset('UpperArm_R', -pump * 0.12, 0, 0);
    addOffset('UpperArm_L', -pump * 0.12, 0, 0);
    addOffset('Head', -pump * 0.08, sSlow * 0.12, 0);
    addOffset('Jaw', 0.14 + pump * 0.16, 0, 0);
  } else if (id === 45) {
    // #45 Podium Co-Driver — Ecstatic rhythmic Champagne Bottle shake & sweeping spray arc!
    const shake = Math.sin(localT * 9.5 + seed);
    const sweep = Math.sin(localT * 2.4 + seed);
    targetHipsPos.y += Math.abs(Math.sin(localT * 4.75 + seed)) * 0.028 * h;
    addOffset('Spine', 0, sweep * 0.18, sweep * 0.04);
    addOffset('Chest', -0.02, sweep * 0.24, 0);
    addOffset('UpperArm_R', shake * 0.09, 0, 0);
    addOffset('UpperArm_L', shake * 0.08, 0, 0);
    addOffset('Prop_R', shake * 0.08, 0, sweep * 0.16);
    addOffset('Head', -0.04 + Math.abs(shake) * 0.04, sweep * 0.14, 0);
    addOffset('Jaw', 0.14 + Math.abs(shake) * 0.12, 0, 0);
  } else if (id === 46) {
    // #46 Podium Co-Driver (Helmet + Silver/Gold Cup) — Rhythmic cup salute!
    const pump = Math.max(0, Math.sin(localT * 4.4 + seed));
    targetHipsPos.y += pump * 0.024 * h;
    addOffset('Chest', -pump * 0.05, sSlow * 0.10, 0);
    addOffset('UpperArm_R', -pump * 0.10, 0, -pump * 0.14);
    addOffset('Head', -pump * 0.06, sSlow * 0.12, 0);
    addOffset('Jaw', 0.10 + pump * 0.12, 0, 0);
  } else if (id === 47) {
    // #47 Orange Smoke Flare Fan — Big sweeping circular flare wave + cheering bounce!
    const wave = Math.sin(localT * 4.2 + seed);
    const circ = Math.cos(localT * 4.2 + seed);
    targetHipsPos.y += Math.max(0, wave) * 0.032 * h;
    addOffset('Chest', -Math.max(0, wave) * 0.05, wave * 0.10, wave * 0.04);
    addOffset('UpperArm_R', circ * 0.14, 0, -wave * 0.24);
    addOffset('Prop_R', circ * 0.16, 0, -wave * 0.18);
    addOffset('LowerArm_L', 0, 0, Math.max(0, wave) * 0.18);
    addOffset('Jaw', 0.14 + Math.max(0, wave) * 0.14, 0, 0);
  } else if (id === 48) {
    // #48 Blue Smoke Flare Fan — Mirrored sweeping blue flare wave + happy bounce!
    const wave = Math.sin(localT * 4.4 + seed);
    const circ = Math.cos(localT * 4.4 + seed);
    targetHipsPos.y += Math.max(0, wave) * 0.030 * h;
    addOffset('Chest', -Math.max(0, wave) * 0.05, -wave * 0.10, -wave * 0.04);
    addOffset('UpperArm_L', circ * 0.14, 0, wave * 0.24);
    addOffset('Prop_L', circ * 0.16, 0, wave * 0.18);
    addOffset('LowerArm_R', 0, 0, -Math.max(0, wave) * 0.18);
    addOffset('Jaw', 0.12 + Math.max(0, wave) * 0.14, 0, 0);
  } else if (id === 49) {
    // #49 Trumpet & Cowbell Fan — Double-blast stadium horn + rapid cowbell ringing!
    const ring = Math.sin(localT * 11.5 + seed);
    const blast = Math.max(0, Math.sin(localT * 3.8 + seed));
    targetHipsPos.y += blast * 0.025 * h;
    addOffset('Chest', -blast * 0.06, sSlow * 0.10, 0);
    addOffset('Head', -blast * 0.06, 0, 0);
    addOffset('Prop_R', -blast * 0.08, 0, 0);
    addOffset('LowerArm_L', 0, 0, ring * 0.18);
    addOffset('Hand_L', 0, 0, ring * 0.22);
    addOffset('Prop_L', 0, 0, ring * 0.28);
  } else if (id === 50) {
    // #50 Open Umbrella Fan — Steady upright umbrella sheltering head + cozy wave with free left hand!
    const wave = Math.sin(localT * 3.8 + seed);
    addOffset('Spine', 0, sSlow * 0.06, sSlow * 0.02);
    addOffset('Head', 0, sSlow * 0.14, 0);
    addOffset('LowerArm_L', 0, 0, wave * 0.20);
    addOffset('Hand_L', 0, 0, wave * 0.24);
    addOffset('Prop_R', Math.sin(localT * 1.9 + seed) * 0.03, 0, Math.cos(localT * 1.6 + seed) * 0.03);
  }
}
