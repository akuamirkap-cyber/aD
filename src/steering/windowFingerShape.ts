import * as T from "three";
import { chains, digits, type PoseMap } from "./handPostures";

// A rest-only corrective keeps a flexed knuckle round without inflating the
// whole finger. Work in bind space so the skin and its nail deform together.
export function fitWindowFingerShape(mesh: T.SkinnedMesh, rest: PoseMap) {
  const geometry = mesh.geometry,
    p = geometry.getAttribute("position");
  const w = geometry.getAttribute("skinWeight"),
    ids = geometry.getAttribute("skinIndex");
  const boneDigit = mesh.skeleton.bones.map((b) =>
    digits.findIndex(
      (d) => b.name.startsWith(d + "-") && !b.name.endsWith("metacarpal"),
    ),
  );
  const paths = chains.map((chain, d) => {
    const joints = chain.slice(1).map((name) => rest.get(name)!.p);
    const normal = new T.Vector3(-1, 0.03, d === 4 ? -0.85 : 0.04).normalize();
    let arc = 0;
    const segments = joints.slice(1).map((point, i) => {
      const axis = point.clone().sub(joints[i]),
        length = axis.length();
      axis.normalize();
      const side = normal.clone().cross(axis).normalize(),
        back = axis.clone().cross(side);
      const segment = { start: joints[i], axis, length, arc, side, back };
      arc += length;
      return segment;
    });
    return { segments, total: arc, folds: segments.slice(1).map((s) => s.arc) };
  });
  const positions = new Float32Array(p.count * 3),
    normalOffsets = new Float32Array(p.count * 3);
  const posed = new Float32Array(p.count * 3),
    point = new T.Vector3(),
    radial = new T.Vector3();
  const gaussian = (x: number, width: number) => Math.exp(-((x / width) ** 2));
  for (let i = 0; i < p.count; i++) {
    point.fromBufferAttribute(p, i);
    const influence = [0, 0, 0, 0, 0];
    for (let c = 0; c < 4; c++) {
      const digit = boneDigit[ids.getComponent(i, c)];
      if (digit >= 0) influence[digit] += w.getComponent(i, c);
    }
    const delta = new T.Vector3();
    influence.forEach((weight, digit) => {
      if (weight < 0.001) return;
      const path = paths[digit];
      let closest = path.segments[0],
        along = 0,
        best = Infinity;
      for (const s of path.segments) {
        radial.subVectors(point, s.start);
        const projection = radial.dot(s.axis);
        const distance = radial
          .addScaledVector(s.axis, -T.MathUtils.clamp(projection, 0, s.length))
          .lengthSq();
        if (distance < best) {
          best = distance;
          closest = s;
          along = projection;
        }
      }
      radial
        .subVectors(point, closest.start)
        .addScaledVector(closest.axis, -along);
      const u = closest.arc + along,
        height = radial.dot(closest.back),
        width = radial.dot(closest.side);
      const mask = T.MathUtils.smoothstep(u, -0.006, 0.011);
      const dorsal = T.MathUtils.smoothstep(height, -0.001, 0.007);
      const taper = T.MathUtils.smoothstep(u / path.total, 0.06, 0.86);
      let condyle = 0,
        fold = 0;
      for (const joint of path.folds) {
        const d = u - joint;
        condyle += gaussian(d, 0.0077);
        fold += gaussian(d + 0.0034 + width * width * 13, 0.0016);
      }
      const slimming = 0.032 + 0.055 * taper;
      delta.addScaledVector(
        closest.side,
        weight * mask * width * (-slimming + 0.073 * condyle),
      );
      delta.addScaledVector(
        closest.back,
        weight *
          mask *
          (-height * 0.042 * taper +
            dorsal * (0.00105 * condyle - 0.00028 * fold)),
      );
    });
    positions.set(delta.toArray(), i * 3);
    posed.set(point.add(delta).toArray(), i * 3);
  }
  const corrected = new T.BufferGeometry();
  corrected.setAttribute("position", new T.BufferAttribute(posed, 3));
  corrected.setIndex(geometry.index);
  corrected.computeVertexNormals();
  const normal = geometry.getAttribute("normal"),
    newNormal = corrected.getAttribute("normal");
  for (let i = 0; i < p.count; i++) {
    if (
      Math.abs(positions[i * 3]) +
        Math.abs(positions[i * 3 + 1]) +
        Math.abs(positions[i * 3 + 2]) <
      1e-10
    )
      continue;
    const n = point.fromBufferAttribute(newNormal, i),
      old = radial.fromBufferAttribute(normal, i);
    if (n.lengthSq() < 0.5) continue;
    if (n.dot(old) < 0) n.negate();
    normalOffsets.set(n.sub(old).toArray(), i * 3);
  }
  corrected.dispose();
  const target = new T.BufferAttribute(positions, 3);
  target.name = "Window finger flexion";
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [target];
  geometry.morphAttributes.normal = [new T.BufferAttribute(normalOffsets, 3)];
  mesh.updateMorphTargets();
}
