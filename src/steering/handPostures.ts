import * as T from "three";

export type BonePose = { p: T.Vector3; q: T.Quaternion };
export type PoseMap = Map<string, BonePose>;
export const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const neutralSillAnchor = vec(-0.344, 0.068, 0.029);
export const digits = [
  "index-finger",
  "middle-finger",
  "ring-finger",
  "pinky-finger",
  "thumb",
];
export const chains = digits.map((digit) =>
  (digit === "thumb"
    ? ["metacarpal", "phalanx-proximal", "phalanx-distal", "tip"]
    : [
        "metacarpal",
        "phalanx-proximal",
        "phalanx-intermediate",
        "phalanx-distal",
        "tip",
      ]
  ).map((part) => `${digit}-${part}`),
);

export const frame = (forward: T.Vector3, across: T.Vector3) => {
  const x = forward.clone().normalize(),
    y = across.clone().addScaledVector(x, -across.dot(x)).normalize();
  return new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().makeBasis(x, y, vec().crossVectors(x, y)),
  );
};

export function relativePose(absolute: PoseMap): PoseMap {
  const local: PoseMap = new Map([
    [
      "wrist",
      {
        p: absolute.get("wrist")!.p.clone(),
        q: absolute.get("wrist")!.q.clone(),
      },
    ],
  ]);
  for (const chain of chains)
    chain.forEach((name, j) => {
      const child = absolute.get(name)!,
        parent = absolute.get(j ? chain[j - 1] : "wrist")!,
        iq = parent.q.clone().invert();
      local.set(name, {
        p: child.p.clone().sub(parent.p).applyQuaternion(iq),
        q: iq.clone().multiply(child.q),
      });
    });
  return local;
}

// All angles are relative to the open, anatomical hand, not the camera.
// The index rests almost extended; the shorter fingers curl progressively.
const sillFingers = [
  { spread: -2.5, mcp: 48, pip: 34, dip: 20 },
  { spread: 2.0, mcp: 55, pip: 37, dip: 22 },
  { spread: 7.5, mcp: 57, pip: 40, dip: 24 },
  { spread: 13, mcp: 54, pip: 43, dip: 23 },
];

export function windowPosture(rest: PoseMap, restFrame: T.Quaternion) {
  const key = (name: string) => rest.get(name)!.p;
  const turn = (axis: T.Vector3, degrees: number) =>
    new T.Quaternion().setFromAxisAngle(axis, T.MathUtils.degToRad(degrees));
  const forward = vec(1, 0.335, -0.62).normalize();
  const handAcross = vec(-0.6, 0.7, -0.38)
    .normalize()
    .applyQuaternion(turn(forward, -28.5));
  const orient = frame(forward, handAcross).multiply(
    restFrame.clone().invert(),
  );
  const dorsal = vec(0, 0, 1).applyQuaternion(restFrame);
  const knuckle = key("middle-finger-phalanx-proximal"),
    result: PoseMap = new Map();
  rest.forEach((r, name) =>
    result.set(name, {
      p: r.p.clone().sub(knuckle).applyQuaternion(orient),
      q: orient.clone().multiply(r.q),
    }),
  );
  chains.forEach((chain, index) => {
    const thumb = index === 4,
      names = thumb ? chain : chain.slice(1);
    const firstDirection = key(names[1]).clone().sub(key(names[0])).normalize();
    const hinge = (thumb ? vec(-1, 0.03, -0.85) : dorsal.clone())
      .cross(firstDirection)
      .normalize();
    const config = sillFingers[index];
    const bends = thumb ? [-16, 15, 17] : [config.mcp, config.pip, config.dip];
    const palmRotation = orient
      .clone()
      .multiply(turn(dorsal, thumb ? -16 : config.spread));
    const position = result.get(names[0])!.p.clone();
    let flexion = 0,
      rotation = palmRotation;
    names.forEach((name, j) => {
      if (j < bends.length) {
        flexion += bends[j];
        rotation = palmRotation.clone().multiply(turn(hinge, flexion));
      }
      result.set(name, {
        p: position.clone(),
        q: rotation.clone().multiply(rest.get(name)!.q),
      });
      if (j + 1 < names.length) {
        position.add(
          key(names[j + 1])
            .clone()
            .sub(key(name))
            .applyQuaternion(rotation),
        );
      }
    });
  });
  return relativePose(result);
}

export function solveChain(
  points: T.Vector3[],
  lengths: number[],
  target: T.Vector3,
  iterations = 7,
) {
  const anchor = points[0].clone(),
    last = points.length - 1,
    d = vec();
  for (let pass = 0; pass < iterations; pass++) {
    points[last].copy(target);
    for (let i = last - 1; i >= 0; i--) {
      d.subVectors(points[i], points[i + 1]).normalize();
      points[i].copy(points[i + 1]).addScaledVector(d, lengths[i]);
    }
    points[0].copy(anchor);
    for (let i = 1; i <= last; i++) {
      d.subVectors(points[i], points[i - 1]).normalize();
      points[i].copy(points[i - 1]).addScaledVector(d, lengths[i - 1]);
    }
    if (points[last].distanceToSquared(target) < 1e-12) break;
  }
}
