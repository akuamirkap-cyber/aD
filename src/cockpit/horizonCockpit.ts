import * as THREE from 'three';
import { createSuperGtCabin } from './superGtCockpit';
import { createSteeringAssembly } from '../steering/assembly';
import { followDisplayAngle, steeringDisplayAngle } from '../steering/displaySteering';
import { neutralSillAnchor } from '../steering/handPostures';
import { readHandleHulls } from '../steering/leverContact';
import type { LeverContact } from '../steering/leverGrip';

import type { SuperGtShellMode } from './superGtCockpit';

export type HorizonCockpitMode = 'horizon' | 'horizon-hands';
export type HorizonCockpitShell = SuperGtShellMode;
export type HorizonMood = 'day' | 'dusk' | 'night';

export type HorizonCockpitUpdate = {
  dt: number;
  realDt: number;
  elapsed: number;
  forwardSpeed: number;
  speed: number;
  steerAngle: number;
  rpm: number;
  gear: string | number;
  distanceM: number;
  braking: boolean;
  handbrake?: boolean;
  isManual?: boolean;
  headlights: boolean;
  nightMix: number;
  bodyPitch: number;
  bodyRoll: number;
  bodyHeave: number;
};

export type HorizonCockpit = {
  readonly host: THREE.Group;
  readonly eyeSocket: THREE.Object3D;
  setVisible(visible: boolean): void;
  setShellMode(shell: HorizonCockpitShell): void;
  setMode(mode: HorizonCockpitMode): void;
  setHandPose(pose: 'wheel' | 'window'): void;
  setMood(mood: HorizonMood): void;
  setPaint(color: number | string | THREE.Color): void;
  update(state: HorizonCockpitUpdate): void;
  dispose(): void;
};

const SHIFT_REACH_S = 0.14;
const SHIFT_HOLD_S = 0.24;
const SHIFT_RETURN_S = 0.22;
const SHIFT_TOTAL_S = SHIFT_REACH_S + SHIFT_HOLD_S + SHIFT_RETURN_S;

export function createHorizonCockpit({
  scene,
  renderer,
  layer,
  color,
  initialMode = 'horizon-hands',
  initialShell = 'car',
  initialHandPose = 'wheel',
}: {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  layer: number;
  color?: number | string | THREE.Color;
  initialMode?: HorizonCockpitMode;
  initialShell?: HorizonCockpitShell;
  initialHandPose?: 'wheel' | 'window';
}): HorizonCockpit {
  const host = new THREE.Group();
  host.name = 'HorizonCockpitHost';
  host.visible = false;

  // Horizon Drive shell + SuperGT telemetry & controls
  const cabin = createSuperGtCabin(scene, renderer, color);
  cabin.setShellMode(initialShell);
  host.add(cabin.group);

  const eyeSocket = cabin.eyeSocket;
  let rig: ReturnType<typeof createSteeringAssembly> | undefined;
  let disposed = false;

  const setLayerRecursive = (obj: THREE.Object3D) => {
    obj.traverse((node) => {
      node.layers.set(layer);
      const mesh = node as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = false;
      }
    });
  };

  // Pre-allocated math helpers for zero-allocation lever contact computation.
  // Both wheelMount and shifters share Horizon body axes (+X driver right, +Y up, +Z driver back).
  const gearGripOffset = new THREE.Matrix4().makeTranslation(0, -0.004, 0);
  const brakeGripOffset = new THREE.Matrix4().makeTranslation(0, -0.008, 0);
  const rigWorldInv = new THREE.Matrix4();
  const handleMat = new THREE.Matrix4();
  const leverAnchor = new THREE.Vector3();
  const leverQuat = new THREE.Quaternion();
  const leverScale = new THREE.Vector3();
  const leverContact: LeverContact = {
    kind: 'gear',
    amount: 0,
    anchor: leverAnchor,
    rotation: leverQuat,
  };

  try {
    rig = createSteeringAssembly();
    rig.root.scale.setScalar(1.0);
    rig.root.visible = false;
    cabin.wheelMount.add(rig.root);

    // Anchor left hand "window" pose along the Horizon Drive left door sill.
    cabin.group.updateWorldMatrix(true, true);
    rig.root.updateWorldMatrix(true, false);
    const sill = cabin.sillAnchorLocal.clone();
    rig.root.worldToLocal(cabin.group.localToWorld(sill));
    const eyeInRig = rig.root.worldToLocal(
      eyeSocket.getWorldPosition(new THREE.Vector3()),
    );
    const refView = new THREE.Vector3(0, 0.035, 0.585)
      .applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.17)
      .sub(neutralSillAnchor)
      .normalize();
    const seatView = eyeInRig.sub(sill).normalize();
    rig.setWindowAnchor(
      sill,
      new THREE.Quaternion().setFromUnitVectors(refView, seatView),
    );

    void rig.ready.then(() => {
      if (disposed || !rig) return;
      setLayerRecursive(rig.root);

      // Fit finger pads to the actual SuperGT SEQ knob and hydraulic handbrake handle
      cabin.group.updateWorldMatrix(true, true);
      const gearCanonical = new THREE.Matrix4()
        .multiplyMatrices(cabin.gearHandle.matrixWorld, gearGripOffset)
        .invert();
      rig.fitLever('gear', readHandleHulls(cabin.gearHandle, gearCanonical));

      const brakeCanonical = new THREE.Matrix4()
        .multiplyMatrices(cabin.brakeHandle.matrixWorld, brakeGripOffset)
        .invert();
      rig.fitLever('brake', readHandleHulls(cabin.brakeHandle, brakeCanonical));
    });
  } catch (err) {
    console.warn('SuperGT steering assembly unavailable in cockpit:', err);
    rig?.dispose();
    rig = undefined;
  }

  setLayerRecursive(host);

  let mode: HorizonCockpitMode = initialMode;
  let handPose: 'wheel' | 'window' = initialHandPose;
  let visible = false;
  let rigAngle = 0;
  let windowBlend = initialHandPose === 'window' ? 1 : 0;

  let gearInit = false;
  let lastGearKey = '';
  let shiftTimer = SHIFT_TOTAL_S;
  let gearAmount = 0;
  let brakeAmount = 0;

  const syncWheelVisibility = () => {
    const showWheel = !!rig && visible;
    if (rig) {
      rig.root.visible = showWheel;
      rig.setDriverVisible(showWheel && mode === 'horizon-hands');
    }
  };

  syncWheelVisibility();

  const computeLeverTransform = (
    handle: THREE.Object3D,
    offset: THREE.Matrix4,
  ) => {
    cabin.cabinRoot.updateWorldMatrix(true, true);
    rig!.root.updateWorldMatrix(true, false);
    rigWorldInv.copy(rig!.root.matrixWorld).invert();
    handleMat
      .multiplyMatrices(rigWorldInv, handle.matrixWorld)
      .multiply(offset);
    handleMat.decompose(leverAnchor, leverQuat, leverScale);
  };

  return {
    host,
    eyeSocket,
    setVisible(nextVisible) {
      visible = nextVisible;
      host.visible = nextVisible;
      syncWheelVisibility();
    },
    setShellMode(shell) {
      cabin.setShellMode(shell);
    },
    setMode(nextMode) {
      mode = nextMode;
      syncWheelVisibility();
    },
    setHandPose(nextPose) {
      handPose = nextPose;
    },
    setMood(mood) {
      cabin.setMood(mood);
    },
    setPaint(nextColor) {
      cabin.setPaint(nextColor);
    },
    update(s) {
      if (!visible || disposed) return;

      cabin.update(s);

      if (rig) {
        const goal = steeringDisplayAngle(s.steerAngle, s.speed);
        rigAngle = followDisplayAngle(rigAngle, goal, s.dt);

        if (mode === 'horizon-hands') {
          const targetWindow = handPose === 'window' ? 1 : 0;
          windowBlend = THREE.MathUtils.damp(windowBlend, targetWindow, 10, s.dt);

          const gearStr = String(s.gear);
          if (!gearInit) {
            gearInit = true;
            lastGearKey = gearStr;
          } else if (gearStr !== lastGearKey) {
            lastGearKey = gearStr;
            shiftTimer = gearAmount > 0.08 ? SHIFT_REACH_S * 0.5 : 0;
          }

          let gearTarget = 0;
          if (shiftTimer < SHIFT_TOTAL_S) {
            shiftTimer += s.dt;
            if (shiftTimer < SHIFT_REACH_S) {
              gearTarget = THREE.MathUtils.smootherstep(
                shiftTimer / SHIFT_REACH_S,
                0,
                1,
              );
            } else if (shiftTimer < SHIFT_REACH_S + SHIFT_HOLD_S) {
              gearTarget = 1;
            } else if (shiftTimer < SHIFT_TOTAL_S) {
              const ret =
                (shiftTimer - SHIFT_REACH_S - SHIFT_HOLD_S) / SHIFT_RETURN_S;
              gearTarget = 1 - THREE.MathUtils.smootherstep(ret, 0, 1);
            }
          }
          gearAmount = THREE.MathUtils.damp(gearAmount, gearTarget, 22, s.dt);

          const wantBrake =
            !!s.handbrake &&
            gearTarget <= 0.01 &&
            gearAmount < 0.05;
          brakeAmount = THREE.MathUtils.damp(
            brakeAmount,
            wantBrake ? 1 : 0,
            wantBrake ? 16 : 14,
            s.dt,
          );

          let activeControl: LeverContact | undefined;
          if (gearAmount > 0.002) {
            computeLeverTransform(cabin.gearHandle, gearGripOffset);
            leverContact.kind = 'gear';
            leverContact.amount = gearAmount;
            activeControl = leverContact;
          } else if (brakeAmount > 0.002) {
            computeLeverTransform(cabin.brakeHandle, brakeGripOffset);
            leverContact.kind = 'brake';
            leverContact.amount = brakeAmount;
            activeControl = leverContact;
          }

          rig.setDriveFrame(rigAngle, rigAngle, windowBlend, activeControl);
        } else {
          rig.setDriveFrame(rigAngle, rigAngle, 0);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rig?.dispose();
      cabin.dispose();
      host.removeFromParent();
    },
  };
}
