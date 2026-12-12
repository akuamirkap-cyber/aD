import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  mergeGeometries,
  mergeVertices,
} from "three/addons/utils/BufferGeometryUtils.js";
import { printedDetail, type Materials } from "./materials";

export const RIM_RADIUS = 0.166;
export const rimThickness = (a: number) =>
  0.0161 + 0.0034 * Math.pow(Math.abs(Math.cos(a)), 5);
export function rimCenter(a: number) {
  const y = RIM_RADIUS * Math.sin(a);
  return new T.Vector3(
    RIM_RADIUS * Math.cos(a),
    y < -0.113 ? -0.113 + (y + 0.113) * 0.69 : y,
    0,
  );
}

function rimSurface(a: number, b: number, offset = 0) {
  const c = rimCenter(a),
    d = rimCenter(a + 0.0001)
      .sub(rimCenter(a - 0.0001))
      .normalize();
  const rest =
    Math.exp(-Math.pow((Math.sin(a) - 0.425) / 0.135, 2)) *
    Math.pow(Math.max(0, -Math.cos(b)), 2) *
    0.0085;
  const r = rimThickness(a) + rest + offset;
  return c
    .addScaledVector(new T.Vector3(d.y, -d.x, 0), r * Math.cos(b))
    .addScaledVector(new T.Vector3(0, 0, 1), r * 1.08 * Math.sin(b));
}

function rimPatch(start: number, end: number, offset = 0) {
  const segments = Math.max(5, Math.ceil((end - start) * 65)),
    section = 36;
  const positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = start + ((end - start) * i) / segments;
    for (let j = 0; j <= section; j++) {
      const p = rimSurface(a, (j / section) * Math.PI * 2, offset);
      positions.push(p.x, p.y, p.z);
      uvs.push(a / (Math.PI * 2), j / section);
      if (i < segments && j < section) {
        const k = i * (section + 1) + j;
        indices.push(
          k,
          k + section + 1,
          k + 1,
          k + section + 1,
          k + section + 2,
          k + 1,
        );
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

type Point = [number, number];
function contour(points: Point[], smoothing = 0.15) {
  const shape = new T.Shape();
  const first = points[0],
    last = points[points.length - 1];
  shape.moveTo(
    first[0] + (last[0] - first[0]) * smoothing,
    first[1] + (last[1] - first[1]) * smoothing,
  );
  points.forEach((p, i) => {
    const next = points[(i + 1) % points.length];
    shape.quadraticCurveTo(
      p[0],
      p[1],
      p[0] + (next[0] - p[0]) * smoothing,
      p[1] + (next[1] - p[1]) * smoothing,
    );
    shape.lineTo(
      next[0] + (p[0] - next[0]) * smoothing,
      next[1] + (p[1] - next[1]) * smoothing,
    );
  });
  shape.closePath();
  return shape;
}

function solid(
  parent: T.Object3D,
  shape: T.Shape,
  depth: number,
  z: number,
  material: T.Material,
  bevel = 0.0015,
) {
  const mesh = new T.Mesh(
    new T.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      curveSegments: 12,
      bevelThickness: bevel,
      bevelSize: bevel,
    }),
    material,
  );
  mesh.position.z = z;
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(
  parent: T.Object3D,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: T.Material,
  radius = 0.001,
) {
  const mesh = new T.Mesh(
    new RoundedBoxGeometry(w, h, d, radius < 0.0005 ? 1 : 3, radius),
    mat,
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function lettering(
  parent: T.Object3D,
  word: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  color = "#cdceca",
  font = "600 90px Arial",
) {
  return printedDetail(parent, w, h, x, y, z, (ctx) => {
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = font;
    ctx.fillText(word, 256, 83);
  });
}

export function createWheel(m: Materials) {
  const wheel = new T.Group();
  wheel.name = "GT-Sport-Steering-Wheel";
  const pi = Math.PI;
  const parts = [
    [-0.62, 0.68, 1],
    [0.68, pi - 0.68, 0],
    [pi - 0.68, pi + 0.62, 1],
    [pi + 0.62, pi * 2 - 0.62, 0],
  ];
  for (const [start, end, perforated] of parts) {
    const mesh = new T.Mesh(
      rimPatch(start, end),
      perforated ? m.grip : m.leather,
    );
    mesh.name = perforated ? "Perforated leather grip" : "Nappa leather rim";
    mesh.castShadow = mesh.receiveShadow = true;
    wheel.add(mesh);
    const seam = new T.Mesh(
      rimPatch(start - 0.0038, start + 0.0038, 0.00018),
      m.black,
    );
    wheel.add(seam);
  }
  const marker = new T.Mesh(
    rimPatch(pi / 2 - 0.044, pi / 2 + 0.044, 0.00042),
    m.marker,
  );
  marker.name = "Twelve o'clock alignment band";
  marker.castShadow = true;
  wheel.add(marker);

  // The two stitch runs follow the actual inner leather surface, including the flat bottom.
  const count = 336;
  const stitch = new T.InstancedMesh(
    new T.SphereGeometry(1, 5, 4),
    m.thread,
    count * 2,
  );
  const stamp = new T.Object3D(),
    up = new T.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++)
    for (let row = 0; row < 2; row++) {
      const a = (i / count) * pi * 2,
        b = 2.47 + row * 0.18;
      const p = rimSurface(a, b, 0.00015),
        q = rimSurface(a + 0.009, b + (row ? -0.065 : 0.065), 0.00015);
      stamp.position.copy(p).lerp(q, 0.5);
      stamp.scale.set(0.0003, p.distanceTo(q) * 0.55, 0.00026);
      stamp.quaternion.setFromUnitVectors(up, q.sub(p).normalize());
      stamp.updateMatrix();
      stitch.setMatrixAt(i * 2 + row, stamp.matrix);
    }
  stitch.name = "Double needle saddle stitching";
  wheel.add(stitch);

  const column = new T.Mesh(
    new T.CylinderGeometry(0.043, 0.039, 0.105, 64),
    m.black,
  );
  column.rotation.x = pi / 2;
  column.position.z = -0.058;
  wheel.add(column);
  for (const side of [-1, 1]) {
    const mirror = (points: Point[]) =>
      points.map(([x, y]) => [x * side, y] as Point);
    const paddle = contour(
      mirror([
        [0.097, -0.038],
        [0.104, 0.058],
        [0.115, 0.078],
        [0.126, 0.073],
        [0.133, 0.041],
        [0.127, -0.031],
        [0.115, -0.041],
      ]),
      0.27,
    );
    const paddleMesh = solid(wheel, paddle, 0.004, -0.033, m.metal, 0.0011);
    const pp = paddleMesh.geometry.getAttribute("position");
    for (let i = 0; i < pp.count; i++)
      pp.setZ(
        i,
        pp.getZ(i) - Math.pow(Math.max(0, pp.getY(i) - 0.025), 2) * 2.8,
      );
    paddleMesh.geometry.computeVertexNormals();
    lettering(
      wheel,
      side === 1 ? "+" : "\u2212",
      side * 0.116,
      0.06,
      -0.0302,
      0.043,
      0.015,
      "#d8dbd6",
      "500 120px Arial",
    );
    solid(
      wheel,
      contour(
        mirror([
          [0.033, 0.022],
          [0.084, 0.029],
          [0.156, 0.034],
          [0.166, 0.017],
          [0.156, -0.022],
          [0.071, -0.029],
          [0.04, -0.042],
        ]),
      ),
      0.012,
      -0.004,
      m.gunmetal,
      0.0023,
    );
    solid(
      wheel,
      contour(
        mirror([
          [0.04, 0.021],
          [0.098, 0.028],
          [0.155, 0.031],
          [0.161, 0.014],
          [0.153, -0.018],
          [0.071, -0.024],
          [0.043, -0.035],
        ]),
      ),
      0.006,
      0.007,
      m.carbon,
      0.002,
    );
    solid(
      wheel,
      contour(
        mirror([
          [0.068, 0.014],
          [0.092, 0.021],
          [0.142, 0.022],
          [0.146, -0.012],
          [0.079, -0.018],
        ]),
      ),
      0.003,
      0.0145,
      m.black,
      0.0012,
    );
    const controls = new T.Group();
    controls.position.set(side * 0.11, 0.003, 0.019);
    wheel.add(controls);
    controls.rotation.z = 0.07 * side;
    const rollerX = -side * 0.006;
    box(controls, 0.023, 0.0105, 0.003, rollerX, 0.0023, 0, m.gunmetal, 0.0023);
    for (let i = 0; i < 15; i++)
      box(
        controls,
        0.00058,
        0.008,
        0.0014,
        rollerX + (i - 7) * 0.00129,
        0.0023,
        0.002,
        m.metal,
        0.00023,
      );
    printedDetail(controls, 0.054, 0.014, 0.001, -0.008, 0.0022, (ctx) => {
      ctx.fillStyle = "#d1d3ce";
      ctx.font = "600 50px Arial";
      ctx.textAlign = "center";
      ctx.fillText(side > 0 ? "MODE" : "VIEW", 205, 99);
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#d1d3ce";
      ctx.beginPath();
      ctx.moveTo(370, 53);
      ctx.lineTo(346, 75);
      ctx.lineTo(370, 96);
      ctx.stroke();
    });
    printedDetail(controls, 0.015, 0.009, side * 0.02, 0.004, 0.0022, (ctx) => {
      ctx.strokeStyle = "#d6d8d3";
      ctx.lineWidth = 9;
      ctx.beginPath();
      if (side === 1) {
        ctx.moveTo(180, 45);
        ctx.lineTo(290, 80);
        ctx.lineTo(180, 115);
        ctx.closePath();
      } else {
        ctx.moveTo(135, 75);
        ctx.lineTo(205, 75);
        ctx.lineTo(270, 34);
        ctx.lineTo(270, 125);
        ctx.lineTo(205, 91);
        ctx.lineTo(135, 91);
        ctx.closePath();
      }
      ctx.stroke();
    });
  }
  const lower = contour(
    [
      [-0.054, -0.024],
      [-0.032, -0.074],
      [-0.021, -0.143],
      [0.021, -0.143],
      [0.032, -0.074],
      [0.054, -0.024],
    ],
    0.18,
  );
  lower.holes.push(
    contour(
      [
        [-0.022, -0.065],
        [0.022, -0.065],
        [0.009, -0.124],
        [-0.009, -0.124],
      ],
      0.2,
    ),
  );
  solid(wheel, lower, 0.01, -0.003, m.metal, 0.0018);
  const lowerFace = contour(
    [
      [-0.046, -0.032],
      [-0.027, -0.077],
      [-0.016, -0.142],
      [0.016, -0.142],
      [0.027, -0.077],
      [0.046, -0.032],
    ],
    0.15,
  );
  lowerFace.holes.push(
    contour(
      [
        [-0.023, -0.06],
        [0.023, -0.06],
        [0.009, -0.125],
        [-0.009, -0.125],
      ],
      0.19,
    ),
  );
  solid(wheel, lowerFace, 0.004, 0.007, m.carbon, 0.0011);
  lettering(
    wheel,
    "GT",
    0,
    -0.135,
    0.0126,
    0.027,
    0.0075,
    "#bfc2bf",
    "italic 700 110px Arial",
  );

  const dial = new T.Group();
  dial.position.set(0.088, -0.043, 0.009);
  wheel.add(dial);
  box(wheel, 0.019, 0.038, 0.009, 0.087, -0.027, -0.003, m.black, 0.004);
  const dialBody = new T.Mesh(
    new T.CylinderGeometry(0.0144, 0.0137, 0.011, 64),
    m.gunmetal,
  );
  dialBody.rotation.x = Math.PI / 2;
  dial.add(dialBody);
  const dialFace = new T.Mesh(
    new T.CylinderGeometry(0.0129, 0.0139, 0.002, 64),
    m.black,
  );
  dialFace.rotation.x = Math.PI / 2;
  dialFace.position.z = 0.006;
  dial.add(dialFace);
  for (let i = 0; i < 37; i++) {
    const a = (i / 37) * Math.PI * 2;
    const ridge = box(
      dial,
      0.0006,
      0.0013,
      0.007,
      Math.sin(a) * 0.0143,
      Math.cos(a) * 0.0143,
      0,
      m.black,
      0.0002,
    );
    ridge.rotation.z = -a;
  }
  box(dial, 0.0015, 0.0035, 0.0005, 0, 0.0096, 0.0072, m.marker, 0.0002);
  lettering(
    dial,
    "D R I V E",
    0,
    -0.0008,
    0.0071,
    0.026,
    0.0064,
    "#afb2ac",
    "600 73px Arial",
  );

  const cushion: Point[] = [
    [-0.045, 0.03],
    [-0.028, 0.045],
    [0.028, 0.045],
    [0.045, 0.03],
    [0.056, 0.006],
    [0.047, -0.026],
    [0.024, -0.047],
    [-0.024, -0.047],
    [-0.047, -0.026],
    [-0.056, 0.006],
  ];
  solid(
    wheel,
    contour(
      cushion.map(([x, y]) => [x * 1.06, y * 1.1] as Point),
      0.43,
    ),
    0.015,
    0.0005,
    m.black,
    0.0045,
  );
  const profile = [
    [0, 0.009],
    [0.052, 0.009],
    [0.057, 0.014],
    [0.059, 0.021],
    [0.0585, 0.026],
    [0.055, 0.031],
    [0.049, 0.035],
    [0.04, 0.0377],
    [0.025, 0.0397],
    [0, 0.0404],
  ];
  const hubGeo = new T.LatheGeometry(
    profile.map(([r, z]) => new T.Vector2(r, z)),
    128,
  );
  hubGeo.rotateX(Math.PI / 2);
  hubGeo.scale(1.02, 0.9, 1);
  const hp = hubGeo.getAttribute("position"),
    huv = hubGeo.getAttribute("uv");
  for (let i = 0; i < hp.count; i++) huv.setXY(i, hp.getX(i), hp.getY(i));
  const hubPad = new T.Mesh(hubGeo, m.hub);
  hubPad.castShadow = hubPad.receiveShadow = true;
  wheel.add(hubPad);
  const gasket = new T.Mesh(
    new T.TorusGeometry(0.056, 0.00072, 10, 128),
    m.black,
  );
  gasket.scale.set(1.02, 0.9, 1);
  gasket.position.z = 0.03017;
  wheel.add(gasket);
  const medallion = new T.Mesh(
    new T.CylinderGeometry(0.0217, 0.0223, 0.0025, 96),
    m.gunmetal,
  );
  medallion.rotation.x = Math.PI / 2;
  medallion.position.z = 0.0403;
  wheel.add(medallion);
  const enamel = new T.Mesh(
    new T.CylinderGeometry(0.0205, 0.021, 0.0012, 96),
    m.black,
  );
  enamel.rotation.x = Math.PI / 2;
  enamel.position.z = 0.0418;
  wheel.add(enamel);
  const emblem = new T.Group();
  emblem.position.set(-0.0008, 0.0036, 0.0426);
  wheel.add(emblem);
  solid(
    emblem,
    contour(
      [
        [-0.012, -0.004],
        [-0.0013, 0.011],
        [0.0038, 0.011],
        [-0.0069, -0.004],
      ],
      0.015,
    ),
    0.0005,
    0,
    m.marker,
    0.00016,
  );
  solid(
    emblem,
    contour(
      [
        [-0.0033, -0.004],
        [0.0019, 0.0034],
        [0.0093, -0.004],
      ],
      0.015,
    ),
    0.0005,
    0,
    m.marker,
    0.00016,
  );
  lettering(
    wheel,
    "A P E X",
    0,
    -0.008,
    0.04255,
    0.034,
    0.008,
    "#d2d4cd",
    "italic 700 101px Arial",
  );
  const airbag = lettering(
    wheel,
    "A I R B A G",
    0,
    -0.031,
    0.0373,
    0.042,
    0.0068,
    "#777a72",
    "600 68px Arial",
  );
  airbag.rotation.x = 0.2;
  // Stitching stays instanced; small rigid details sharing a surface are
  // batched so a knurled roller does not cost a draw call per tooth.
  wheel.updateMatrixWorld(true);
  const batches = new Map<T.Material, T.Mesh[]>();
  wheel.traverse((o) => {
    const part = o as T.Mesh;
    if (
      !part.isMesh ||
      (part as T.InstancedMesh).isInstancedMesh ||
      Array.isArray(part.material) ||
      part.material.transparent
    )
      return;
    const group = batches.get(part.material) || [];
    group.push(part);
    batches.set(part.material, group);
  });
  batches.forEach((parts, material) => {
    if (parts.length < 2) return;
    const pieces = parts.map((p) =>
      (p.geometry.index
        ? p.geometry.clone()
        : mergeVertices(p.geometry, 0.000001)
      ).applyMatrix4(p.matrixWorld),
    );
    const combined = mergeGeometries(pieces, false);
    if (combined) {
      const batch = new T.Mesh(combined, material);
      batch.castShadow = batch.receiveShadow = true;
      batch.name = `GT ${Object.entries(m).find(([, value]) => value === material)?.[0] || "detail"} surfaces`;
      wheel.add(batch);
      parts.forEach((part) => {
        part.removeFromParent();
        part.geometry.dispose();
      });
    }
    pieces.forEach((piece) => piece.dispose());
  });
  return wheel;
}
