import * as T from "three";

type Vertex = { p: T.Vector3; uv: T.Vector2; weights: Map<number, number> };

function mix(vertices: Vertex[], coefficients: number[]): Vertex {
  const p = new T.Vector3(),
    uv = new T.Vector2(),
    weights = new Map<number, number>();
  vertices.forEach((v, i) => {
    p.addScaledVector(v.p, coefficients[i]);
    uv.addScaledVector(v.uv, coefficients[i]);
    v.weights.forEach((w, joint) =>
      weights.set(joint, (weights.get(joint) || 0) + w * coefficients[i]),
    );
  });
  return { p, uv, weights };
}

// Subdivide the skin and its weights together. The open wrist loop is also the
// first forearm loop, so the two surfaces cannot separate during steering.
export function refineHand(source: T.BufferGeometry) {
  const p = source.getAttribute("position"),
    uv = source.getAttribute("uv");
  const joints = source.getAttribute("skinIndex"),
    weights = source.getAttribute("skinWeight");
  const remap: number[] = [],
    unique = new Map<string, number>(),
    verts: Vertex[] = [];
  for (let i = 0; i < p.count; i++) {
    const point = new T.Vector3().fromBufferAttribute(p, i);
    const key = point
      .toArray()
      .map((n) => Math.round(n * 1e6))
      .join(",");
    let index = unique.get(key);
    if (index === undefined) {
      index = verts.length;
      unique.set(key, index);
      const influence = new Map<number, number>();
      for (let j = 0; j < 4; j++)
        if (weights.getComponent(i, j) > 0)
          influence.set(joints.getComponent(i, j), weights.getComponent(i, j));
      verts.push({
        p: point,
        uv: new T.Vector2(uv.getX(i), uv.getY(i)),
        weights: influence,
      });
    }
    remap.push(index);
  }
  const triangles: number[][] = [],
    ix = source.index!,
    normal = new T.Vector3(),
    ab = new T.Vector3(),
    ac = new T.Vector3();
  for (let i = 0; i < ix.count; i += 3) {
    const tri = [
      remap[ix.getX(i)],
      remap[ix.getX(i + 1)],
      remap[ix.getX(i + 2)],
    ];
    const [a, b, c] = tri.map((k) => verts[k].p);
    normal.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
    if (Math.min(a.y, b.y, c.y) > 0.05 && normal.y > 0.85) continue;
    triangles.push(tri);
  }
  const neighbors = verts.map(() => new Set<number>()),
    border = verts.map(() => [] as number[]);
  const edges = new Map<
    string,
    { a: number; b: number; opposite: number[]; index: number }
  >();
  const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  triangles.forEach((tri) =>
    tri.forEach((a, j) => {
      const b = tri[(j + 1) % 3],
        c = tri[(j + 2) % 3],
        key = edgeKey(a, b);
      neighbors[a].add(b);
      neighbors[b].add(a);
      if (!edges.has(key)) edges.set(key, { a, b, opposite: [], index: -1 });
      edges.get(key)!.opposite.push(c);
    }),
  );
  edges.forEach((e) => {
    if (e.opposite.length === 1) {
      border[e.a].push(e.b);
      border[e.b].push(e.a);
    }
  });
  const next = verts.map((v, i) => {
    if (border[i].length === 2)
      return mix([v, ...border[i].map((j) => verts[j])], [0.75, 0.125, 0.125]);
    const ns = [...neighbors[i]],
      beta = ns.length === 3 ? 3 / 16 : 3 / (8 * Math.max(1, ns.length));
    return mix(
      [v, ...ns.map((j) => verts[j])],
      [1 - ns.length * beta, ...ns.map(() => beta)],
    );
  });
  const rim = new Set<number>();
  edges.forEach((edge) => {
    edge.index = next.length;
    if (edge.opposite.length === 1) {
      next.push(mix([verts[edge.a], verts[edge.b]], [0.5, 0.5]));
      rim.add(edge.a);
      rim.add(edge.b);
      rim.add(edge.index);
    } else
      next.push(
        mix(
          [
            verts[edge.a],
            verts[edge.b],
            ...edge.opposite.slice(0, 2).map((j) => verts[j]),
          ],
          [0.375, 0.375, 0.125, 0.125],
        ),
      );
  });
  const indices: number[] = [];
  triangles.forEach(([a, b, c]) => {
    const ab = edges.get(edgeKey(a, b))!.index,
      bc = edges.get(edgeKey(b, c))!.index,
      ca = edges.get(edgeKey(c, a))!.index;
    indices.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  });
  const positions: number[] = [],
    uvs: number[] = [],
    jointIds: number[] = [],
    weightValues: number[] = [],
    colors: number[] = [];
  next.forEach((v) => {
    positions.push(...v.p.toArray());
    uvs.push(...v.uv.toArray());
    const values = [...v.weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = values.reduce((s, a) => s + a[1], 0) || 1;
    for (let i = 0; i < 4; i++) {
      jointIds.push(values[i]?.[0] || 0);
      weightValues.push((values[i]?.[1] || 0) / sum);
    }
    const blush = Math.max(0, -v.p.y * 3.6);
    const variation = 0.98 + 0.018 * Math.sin(v.p.z * 130 + v.p.y * 88);
    const dorsal = Math.min(1, Math.max(0, (Math.abs(v.p.x) - 0.035) * 80));
    const vein =
      Math.exp(
        -Math.pow(
          (v.p.z - 0.007 - v.p.y * 0.18 - Math.sin(v.p.y * 64) * 0.002) /
            0.0022,
          2,
        ),
      ) * dorsal;
    const knuckle = Math.exp(-Math.pow((v.p.y + 0.03) / 0.012, 2)) * dorsal;
    colors.push(
      variation - vein * 0.07,
      variation - blush * 0.12 - knuckle * 0.06 - vein * 0.018,
      variation - blush * 0.11 - knuckle * 0.055,
    );
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("skinIndex", new T.Uint16BufferAttribute(jointIds, 4));
  geometry.setAttribute(
    "skinWeight",
    new T.Float32BufferAttribute(weightValues, 4),
  );
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const center = [...rim]
    .reduce((sum, i) => sum.add(next[i].p), new T.Vector3())
    .divideScalar(rim.size);
  const wristLoop = [...rim].sort(
    (a, b) =>
      Math.atan2(next[a].p.z - center.z, next[a].p.x - center.x) -
      Math.atan2(next[b].p.z - center.z, next[b].p.x - center.x),
  );
  return { geometry, wristLoop };
}
