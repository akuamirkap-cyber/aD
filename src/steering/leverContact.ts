import * as T from "three";
import type { LeverKind } from "./leverGrip";

export type HandleHull = T.Plane[];

// Use the actual knob, cap and shaft triangles. This also accounts for the
// eight flat sides of the original lever instead of assuming a round knob.
export function readHandleHulls(
  lever: T.Object3D,
  localFromWorld: T.Matrix4,
): HandleHull[] {
  const hulls: HandleHull[] = [];
  lever.updateWorldMatrix(true, true);
  lever.traverse((object) => {
    if (!(object as T.Mesh).isMesh) return;
    const mesh = object as T.Mesh,
      g = mesh.geometry,
      pos = g.getAttribute("position");
    const m = new T.Matrix4().multiplyMatrices(
      localFromWorld,
      mesh.matrixWorld,
    );
    const points = Array.from({ length: pos.count }, (_, i) =>
      new T.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m),
    );
    const center = points
      .reduce((sum, p) => sum.add(p), new T.Vector3())
      .divideScalar(points.length);
    const planes: T.Plane[] = [];
    for (let i = 0; i < (g.index?.count ?? pos.count); i += 3) {
      const [a, b, c] = [0, 1, 2].map(
        (k) => points[g.index ? g.index.getX(i + k) : i + k],
      );
      const n = new T.Vector3()
        .subVectors(b, a)
        .cross(new T.Vector3().subVectors(c, a));
      if (n.lengthSq() < 1e-18) continue;
      const plane = new T.Plane().setFromNormalAndCoplanarPoint(
        n.normalize(),
        a,
      );
      if (plane.distanceToPoint(center) > 0) plane.negate();
      if (
        !planes.some(
          (p) =>
            p.normal.dot(plane.normal) > 0.999999 &&
            Math.abs(p.constant - plane.constant) < 1e-6,
        )
      )
        planes.push(plane);
    }
    if (planes.length >= 4) hulls.push(planes);
  });
  return hulls;
}

export function fitLeverPads(
  mesh: T.SkinnedMesh,
  hulls: HandleHull[],
  kind: LeverKind,
  nail: boolean,
) {
  const g = mesh.geometry,
    pos = g.getAttribute("position"),
    ids = g.getAttribute("skinIndex"),
    weights = g.getAttribute("skinWeight");
  const offsets = new Float32Array(pos.count * 3),
    point = new T.Vector3(),
    candidate = new T.Vector3(),
    best = new T.Vector3();
  const weighted = new T.Matrix4(),
    transform = new T.Matrix4(),
    linear = new T.Matrix3();
  const inside = (p: T.Vector3, hull: HandleHull) =>
    hull.every((h) => h.distanceToPoint(p) < 0.00005);
  const padding = nail ? 0.00048 : 0.00016;
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, point);
    if (!hulls.some((h) => inside(point, h))) continue;
    let min = Infinity;
    for (const hull of hulls)
      for (const plane of hull) {
        const shift = padding - plane.distanceToPoint(point);
        if (shift <= 0 || shift >= min) continue;
        candidate.copy(point).addScaledVector(plane.normal, shift);
        if (hulls.some((h) => inside(candidate, h))) continue;
        min = shift;
        best.copy(candidate);
      }
    if (!Number.isFinite(min)) continue;
    weighted.elements.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = weights.getComponent(i, k);
      if (w === 0) continue;
      const j = ids.getComponent(i, k);
      transform.multiplyMatrices(
        mesh.skeleton.bones[j].matrixWorld,
        mesh.skeleton.boneInverses[j],
      );
      for (let e = 0; e < 16; e++)
        weighted.elements[e] += w * transform.elements[e];
    }
    weighted.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    linear.setFromMatrix4(weighted).invert();
    offsets.set(best.sub(point).applyMatrix3(linear).toArray(), i * 3);
  }
  const target = new T.BufferAttribute(offsets, 3);
  target.name = `${kind} pad contact`;
  g.morphTargetsRelative = true;
  g.morphAttributes.position ??= [];
  const index = g.morphAttributes.position.length;
  g.morphAttributes.position.push(target);
  mesh.updateMorphTargets();
  return index;
}
