import * as T from "three";
import {
  chains,
  frame,
  relativePose,
  solveChain,
  vec,
  type PoseMap,
} from "./handPostures";

export type LeverKind = "gear" | "brake";
export type LeverContact = {
  kind: LeverKind;
  amount: number;
  anchor: T.Vector3;
  rotation: T.Quaternion;
};

// The socket is on the black shaft below the amber cap, not at its top.
// Each row of knuckles therefore wraps a different section of the handle.
export function leverGrip(
  rest: PoseMap,
  palmFrame: T.Quaternion,
  across: T.Vector3,
  kind: LeverKind,
): PoseMap {
  const get = (name: string) => rest.get(name)!.p;
  const brake = kind === "brake";
  const middle = get("middle-finger-phalanx-proximal");
  const orientation = frame(
    brake ? vec(-0.02, 0.36, -0.93) : vec(-0.42, 0.44, -0.79),
    brake ? vec(-0.16, -0.94, -0.30) : vec(-0.15, -0.92, -0.36),
  ).multiply(palmFrame.clone().invert());
  const palm = vec(brake ? 0.035 : 0.042, 0.018, 0.003);
  const pose: PoseMap = new Map();
  rest.forEach((r, name) =>
    pose.set(name, {
      p: r.p.clone().sub(middle).applyQuaternion(orientation).add(palm),
      q: orientation.clone().multiply(r.q),
    }),
  );
  for (const [i, chain] of chains.entries()) {
    const thumb = i === 4,
      names = thumb ? chain : chain.slice(1);
    const lengths = names
      .slice(1)
      .map((name, j) => get(name).distanceTo(get(names[j])));
    const points: T.Vector3[] = [];
    if (!thumb) {
      const y = [0.04, 0.018, -0.005, -0.026][i];
      const handle = brake
        ? [0.024, 0.02, 0.02, 0.019][i]
        : [0.0329, 0.023, 0.0211, 0.0208][i];
      const pad = [0.0104, 0.011, 0.0097, 0.0082][i];
      const a = 0.16 - 0.09 * i;
      const cross = new T.Vector2(Math.cos(a), Math.sin(a)).multiplyScalar(
        Math.hypot(handle + pad, lengths[0] * 0.47),
      );
      points.push(vec(cross.x, y, cross.y));
      lengths.forEach((length, j) => {
        const n = cross.clone().normalize();
        const c = Math.min(
          1,
          (handle + pad * [1, 0.81, 0.67][j]) / cross.length(),
        );
        const direction = new T.Vector2(n.y, -n.x)
          .multiplyScalar(c)
          .addScaledVector(n, -Math.sqrt(Math.max(0, 1 - c * c)));
        cross.addScaledVector(direction, length);
        points.push(vec(cross.x, y, cross.y));
      });
    } else {
      const tip = brake
        ? vec(-0.014, 0.043, 0.028)
        : vec(-0.016, 0.05, 0.036);
      const base = pose.get("thumb-metacarpal")!.p.clone();
      const proximal = base
        .clone()
        .lerp(tip, 0.36)
        .add(brake ? vec(0.016, 0.004, 0.02) : vec(0.012, 0.008, 0.016));
      const distal = base
        .clone()
        .lerp(tip, 0.72)
        .add(brake ? vec(0.008, 0.005, 0.013) : vec(0.005, 0.01, 0.012));
      points.push(base, proximal, distal, tip);
      solveChain(points, lengths, tip, 24);
    }
    names.forEach((name, j) => {
      const k = Math.min(j, names.length - 2),
        from = get(names[k + 1])
          .clone()
          .sub(get(names[k]));
      const to = points[k + 1].clone().sub(points[k]);
      const q = frame(
        to,
        thumb ? vec(0.1, 0.15, 0.98) : vec(0, -1, 0),
      ).multiply(frame(from, thumb ? vec(1, 0.03, -0.85) : across).invert());
      if (thumb && j < 2) {
        const swing = new T.Quaternion()
          .setFromUnitVectors(
            from.clone().applyQuaternion(orientation).normalize(),
            to.clone().normalize(),
          )
          .multiply(orientation);
        q.copy(swing.slerp(q, j === 0 ? 0.16 : 0.78));
      }
      pose.set(name, { p: points[j], q: q.multiply(rest.get(name)!.q) });
    });
  }
  return relativePose(pose);
}
