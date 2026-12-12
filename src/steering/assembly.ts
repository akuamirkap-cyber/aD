import * as T from "three";
import { makeMaterials } from "./materials";
import { createWheel } from "./wheel";
import { createHand } from "./hands";
import { neutralSillAnchor } from "./handPostures";
import type { LeverContact } from "./leverGrip";
import type { HandleHull } from "./leverContact";

// This module owns only the steering asset. The host supplies its existing
// mounting transform, steering angle, lighting, camera, and render loop.
export function createSteeringAssembly() {
  const root = new T.Group();
  root.name = "GT Sport steering assembly";
  const materials = makeMaterials(),
    wheel = createWheel(materials);
  const driver = new T.Group(),
    grips = new T.Group();
  driver.name = "APEX driver";
  grips.name = "APEX grip stations";
  driver.add(grips);
  root.add(wheel, driver);
  const sillAnchor = neutralSillAnchor.clone();
  const sillOrientation = new T.Quaternion();
  let restAmount = 0;
  let hands: Awaited<ReturnType<typeof createHand>>[] = [],
    disposed = false;
  const release = () => {
    const geometries = new Set<T.BufferGeometry>(),
      surfaces = new Set<T.Material>(),
      maps = new Set<T.Texture>(),
      skeletons = new Set<T.Skeleton>();
    root.traverse((object) => {
      const m = object as T.Mesh;
      if (m.geometry) geometries.add(m.geometry);
      if (m.material)
        for (const surface of Array.isArray(m.material)
          ? m.material
          : [m.material])
          surfaces.add(surface);
      if (m.customDepthMaterial) surfaces.add(m.customDepthMaterial);
      if ((m as T.SkinnedMesh).skeleton)
        skeletons.add((m as T.SkinnedMesh).skeleton);
    });
    surfaces.forEach((surface) => {
      Object.values(surface).forEach((v) => {
        if (v instanceof T.Texture) maps.add(v);
      });
      surface.dispose();
    });
    geometries.forEach((g) => g.dispose());
    maps.forEach((map) => map.dispose());
    skeletons.forEach((s) => s.dispose());
  };
  const ready = Promise.all([
    createHand(-1, materials, grips, driver),
    createHand(1, materials, grips, driver),
  ]).then((result) => {
    hands = result;
    if (disposed) {
      release();
      return;
    }
    hands[0].setWindowAnchor(sillAnchor, sillOrientation);
    hands.forEach((h) => h.update(0, 0.8, false));
  });
  return {
    root,
    ready,
    fitLever(kind: "gear" | "brake", hulls: HandleHull[]) {
      hands[1]?.fitLever(kind, hulls);
    },
    setWindowAnchor(point: T.Vector3, orientation?: T.Quaternion) {
      if (!point.toArray().every(Number.isFinite)) return;
      sillAnchor.copy(point);
      sillOrientation.copy(orientation ?? new T.Quaternion()).normalize();
      hands[0]?.setWindowAnchor(sillAnchor, sillOrientation);
    },
    setPose(
      steeringRadians: number,
      gripPressure = 0.8,
      showJoints = false,
      leftHandRest = 0,
    ) {
      if (disposed || !Number.isFinite(steeringRadians)) return;
      const rotation = -T.MathUtils.clamp(
        steeringRadians,
        -Math.PI * 0.48,
        Math.PI * 0.48,
      );
      wheel.rotation.z = rotation;
      grips.rotation.z = rotation;
      restAmount = T.MathUtils.clamp(leftHandRest, 0, 1);
      hands.forEach((h, i) =>
        h.update(
          rotation,
          T.MathUtils.clamp(gripPressure, 0.4, 1),
          showJoints,
          i === 0 ? restAmount : 0,
        ),
      );
    },
    setDriverVisible(show: boolean) {
      driver.visible = show;
    },
    setDriveFrame(
      wheelRadians: number,
      handRadians: number,
      windowRest: number,
      control?: LeverContact,
    ) {
      if (
        disposed ||
        !Number.isFinite(wheelRadians) ||
        !Number.isFinite(handRadians)
      )
        return;
      wheel.rotation.z = -wheelRadians;
      grips.rotation.z = -handRadians;
      restAmount = T.MathUtils.clamp(windowRest, 0, 1);
      if (!driver.visible) return;
      const slip = grips.rotation.z - wheel.rotation.z;
      hands[0]?.update(
        grips.rotation.z,
        0.8,
        false,
        restAmount,
        undefined,
        slip,
      );
      hands[1]?.update(grips.rotation.z, 0.8, false, 0, control, slip);
    },
    diagnostics() {
      return {
        joints: hands.reduce((n, h) => n + h.jointCount, 0),
        hands: hands.length,
        fingertips: hands.length * 5,
        leftHandRest: restAmount,
        grippingHands: hands.length ? (restAmount > 0 ? 1 : 2) : 0,
        maxTargetErrorMm: Math.max(
          0,
          ...hands.map((h) => h.getContactError() * 1000),
        ),
        maxPhalanxLengthErrorMm: Math.max(
          0,
          ...hands.map((h) => h.getLengthError() * 1000),
        ),
        wristVertices: hands.map((h) => h.wristLoopCount),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      release();
    },
  };
}
