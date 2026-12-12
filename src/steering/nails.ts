import * as T from "three";

// Fit each nail only to its own distal phalanx. Nearby curled fingers must
// never contribute a surface hit or a skin weight to the nail plate.
export function fitNail(
  hand: T.SkinnedMesh,
  start: T.Vector3,
  tip: T.Vector3,
  side: number,
  finger: string,
  material: T.Material,
) {
  const thumb = finger === "thumb",
    little = finger === "pinky-finger";
  const skin = hand.geometry;
  const positions = skin.getAttribute("position"),
    normals = skin.getAttribute("normal");
  const ids = skin.getAttribute("skinIndex"),
    weights = skin.getAttribute("skinWeight");
  const axial = tip.clone().sub(start).normalize();
  const up = new T.Vector3(side, 0.03, thumb ? -0.85 : 0.04);
  const cross = new T.Vector3().crossVectors(axial, up).normalize();
  up.crossVectors(cross, axial).normalize();
  const digitBones = new Set(
    hand.skeleton.bones.flatMap((b, i) =>
      b.name.startsWith(finger + "-") ? [i] : [],
    ),
  );
  const candidates: number[] = [],
    point = new T.Vector3();
  let distalEnd = -Infinity;
  const belongs = (i: number) => {
    let influence = 0;
    for (let j = 0; j < 4; j++)
      if (digitBones.has(ids.getComponent(i, j)))
        influence += weights.getComponent(i, j);
    return influence > 0.65;
  };
  for (let i = 0; i < skin.index!.count; i += 3) {
    const face = [0, 1, 2].map((j) => skin.index!.getX(i + j));
    if (!face.every(belongs)) continue;
    if (
      !face.some(
        (j) =>
          point.fromBufferAttribute(positions, j).distanceToSquared(tip) <
          0.0008,
      )
    )
      continue;
    candidates.push(...face);
    for (const j of face)
      distalEnd = Math.max(
        distalEnd,
        point.fromBufferAttribute(positions, j).sub(tip).dot(axial),
      );
  }
  const surface = new T.BufferGeometry();
  surface.setAttribute("position", positions);
  surface.setIndex(candidates);
  const temporary = new T.Mesh(
    surface,
    new T.MeshBasicMaterial({ side: T.DoubleSide }),
  );
  const ray = new T.Raycaster();
  const length = thumb ? 0.0156 : little ? 0.0094 : 0.0126;
  const halfWidth = thumb ? 0.0058 : little ? 0.0036 : 0.0048;
  const center = tip
    .clone()
    .addScaledVector(
      axial,
      distalEnd - length * 0.54 - (thumb ? 0.0037 : 0.0031),
    );
  const p: number[] = [],
    n: number[] = [],
    colors: number[] = [],
    si: number[] = [],
    sw: number[] = [],
    ix: number[] = [];
  const bed = new T.Color("#e9b5a0"),
    edge = new T.Color("#e9bca3"),
    ivory = new T.Color("#f3d9be");
  const count = 36,
    rings = 9;
  for (let r = 0; r <= rings; r++)
    for (let j = 0; j <= count; j++) {
      const a = (j / count) * Math.PI * 2,
        k = r / rings;
      const cosine = Math.cos(a),
        sine = Math.sin(a);
      const y = Math.sign(sine) * Math.abs(sine) ** 0.56 * k;
      const x =
        Math.sign(cosine) * Math.abs(cosine) ** 0.68 * k * (0.98 + 0.09 * y);
      const foot = center
        .clone()
        .addScaledVector(axial, y * length * 0.5)
        .addScaledVector(cross, x * halfWidth);
      ray.set(foot.clone().addScaledVector(up, 0.031), up.clone().negate());
      const hit = ray.intersectObject(temporary, false)[0];
      const influence = new Map<number, number>();
      const normal = new T.Vector3();
      if (hit?.face) {
        const corners = [hit.face.a, hit.face.b, hit.face.c];
        const tri = corners.map((i) =>
          new T.Vector3().fromBufferAttribute(positions, i),
        );
        const bary = T.Triangle.getBarycoord(
          hit.point,
          tri[0],
          tri[1],
          tri[2],
          new T.Vector3(),
        )!;
        foot.copy(hit.point);
        corners.forEach((v, c) => {
          const b = Math.max(0, bary.getComponent(c));
          normal.addScaledVector(
            new T.Vector3().fromBufferAttribute(normals, v),
            b,
          );
          for (let h = 0; h < 4; h++) {
            const bone = ids.getComponent(v, h);
            influence.set(
              bone,
              (influence.get(bone) || 0) + b * weights.getComponent(v, h),
            );
          }
        });
      } else {
        let nearest = candidates[0],
          distance = Infinity;
        for (const v of candidates) {
          const d = point
            .fromBufferAttribute(positions, v)
            .distanceToSquared(foot);
          if (d < distance) {
            nearest = v;
            distance = d;
          }
        }
        foot.fromBufferAttribute(positions, nearest);
        normal.fromBufferAttribute(normals, nearest);
        for (let h = 0; h < 4; h++) {
          const bone = ids.getComponent(nearest, h);
          influence.set(
            bone,
            (influence.get(bone) || 0) + weights.getComponent(nearest, h),
          );
        }
      }
      normal.normalize();
      // The edges are flush, with a shallow convex crown and a narrow free edge.
      const crown = 0.00013 + 0.0002 * (1 - k * k);
      foot.addScaledVector(normal, crown);
      const col = bed.clone().lerp(edge, T.MathUtils.smoothstep(k, 0.72, 1));
      col.lerp(
        ivory,
        0.7 * T.MathUtils.smoothstep(y, 0.81 + x * x * 0.09, 0.99),
      );
      col.lerp(
        ivory,
        0.12 * Math.exp(-((y + 0.73) ** 2 + x * x * 0.64) / 0.05),
      );
      colors.push(
        ...col.toArray(),
        0.89 * (1 - T.MathUtils.smoothstep(k, 0.8, 1)),
      );
      p.push(...foot.toArray());
      n.push(...normal.toArray());
      const ranked = [...influence].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = ranked.reduce((s, pair) => s + pair[1], 0) || 1;
      for (let b = 0; b < 4; b++) {
        si.push(ranked[b]?.[0] ?? 0);
        sw.push((ranked[b]?.[1] || 0) / sum);
      }
      if (j < count && r < rings) {
        const i = r * (count + 1) + j;
        ix.push(i, i + count + 1, i + 1, i + 1, i + count + 1, i + count + 2);
      }
    }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(n, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(colors, 4));
  g.setAttribute("skinIndex", new T.Uint16BufferAttribute(si, 4));
  g.setAttribute("skinWeight", new T.Float32BufferAttribute(sw, 4));
  g.setIndex(ix);
  const nail = new T.SkinnedMesh(g, material);
  nail.name = `${finger} fitted nail`;
  nail.frustumCulled = false;
  nail.bind(hand.skeleton, hand.bindMatrix);
  hand.parent!.add(nail);
  temporary.material.dispose();
  surface.dispose();
  return nail;
}
