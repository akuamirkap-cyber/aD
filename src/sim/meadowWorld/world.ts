import * as THREE from 'three';
import { MeadowStage } from './stage';
import { getRecreationSurfaceTextures } from './recreationAssets';
import { lerp, smoothstep, mulberry32 } from '../ouninWorld/math';
import type { ColliderWorld } from '../colliders';

function gridGeometry(
  stage: MeadowStage,
  x0: number,
  z0: number,
  nx: number,
  nz: number,
  cell: number,
  hole: { x0: number; z0: number; x1: number; z1: number } | null,
  coarse: number,
  eps: number,
  sinkNearRoad: boolean,
): THREE.BufferGeometry {
  const vx = nx + 1;
  const vz = nz + 1;
  const count = vx * vz;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const hs = new Float32Array(count);
  const c = [0, 0, 0];
  const n = { x: 0, y: 1, z: 0 };

  for (let j = 0; j < vz; j++) {
    const z = z0 + j * cell;
    for (let i = 0; i < vx; i++) {
      const x = x0 + i * cell;
      const q = stage.nearest(x, z);
      let h = stage.heightAtWithQuery(x, z, q);
      if (sinkNearRoad) {
        h -= 0.45 * (1 - smoothstep(stage.lastHalf + 2.5, stage.lastHalf + 8.5, stage.lastDist));
      }
      if (coarse > 0 && (i === 0 || j === 0 || i === nx || j === nz)) {
        const cx0 = x0 + Math.floor((x - x0) / coarse) * coarse;
        const cz0 = z0 + Math.floor((z - z0) / coarse) * coarse;
        const fx = (x - cx0) / coarse;
        const fz = (z - cz0) / coarse;
        h = lerp(
          lerp(stage.heightAt(cx0, cz0), stage.heightAt(cx0 + coarse, cz0), fx),
          lerp(stage.heightAt(cx0, cz0 + coarse), stage.heightAt(cx0 + coarse, cz0 + coarse), fx),
          fz,
        );
      }
      const k = j * vx + i;
      hs[k] = h;
      pos[k * 3] = x;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = z;
      stage.groundColorWithQuery(x, z, q, c);
      col[k * 3] = c[0];
      col[k * 3 + 1] = c[1];
      col[k * 3 + 2] = c[2];
      uv[k * 2] = x / 6;
      uv[k * 2 + 1] = z / 6;
    }
  }

  const ny2 = 2 * cell;
  for (let j = 0; j < vz; j++) {
    const z = z0 + j * cell;
    for (let i = 0; i < vx; i++) {
      const k = j * vx + i;
      if (i > 0 && i < nx && j > 0 && j < nz) {
        const dnx = hs[k - 1] - hs[k + 1];
        const dnz = hs[k - vx] - hs[k + vx];
        const len = Math.hypot(dnx, ny2, dnz) || 1;
        nor[k * 3] = dnx / len;
        nor[k * 3 + 1] = ny2 / len;
        nor[k * 3 + 2] = dnz / len;
      } else {
        stage.normalAt(x0 + i * cell, z, n, eps);
        nor[k * 3] = n.x;
        nor[k * 3 + 1] = n.y;
        nor[k * 3 + 2] = n.z;
      }
    }
  }

  const idx: number[] = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (hole) {
        const cx = x0 + (i + 0.5) * cell;
        const cz = z0 + (j + 0.5) * cell;
        if (cx > hole.x0 && cx < hole.x1 && cz > hole.z0 && cz < hole.z1) continue;
      }
      const a = j * vx + i;
      const b = a + 1;
      const d = a + vx;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(count > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

function buildRoadAndVerges(
  stage: MeadowStage,
  groundMat: THREE.Material,
  aniso: number,
  group: THREE.Group,
): { setSnow(on: boolean): void } {
  const surfaces = getRecreationSurfaceTextures(aniso);
  const n = stage.n;
  const step = 2;
  const rows = Math.floor(n / step);
  const uvRepeats = Math.max(1, Math.round((rows * step) / 22));
  const c = [0, 0, 0];

  // --- Sinuous tyre-tracked dirt road ribbon (exact dirtTexture from zip recreation)
  const RC = 13;
  const pos = new Float32Array((rows + 1) * RC * 3);
  const uv = new Float32Array((rows + 1) * RC * 2);

  for (let r = 0; r <= rows; r++) {
    const i = r === rows ? 0 : (r * step) % n;
    const hw = stage.half[i];
    const RW = hw * 1.36;
    for (let k = 0; k < RC; k++) {
      const d = -RW + (2 * RW * k) / (RC - 1);
      const x = stage.px[i] + stage.nx[i] * d;
      const z = stage.pz[i] + stage.nz[i] * d;
      const q = stage.nearest(x, z);
      const y = stage.heightAtWithQuery(x, z, q) + 0.045;
      const v = r * RC + k;
      pos[v * 3] = x;
      pos[v * 3 + 1] = y;
      pos[v * 3 + 2] = z;
      uv[v * 2] = k / (RC - 1);
      uv[v * 2 + 1] = (r / rows) * uvRepeats;
    }
  }

  const idx: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < RC - 1; k++) {
      const a = r * RC + k;
      const b = a + 1;
      const d = a + RC;
      const e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  roadGeo.setIndex((rows + 1) * RC > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  roadGeo.computeVertexNormals();

  const roadMat = new THREE.MeshLambertMaterial({
    map: surfaces.dirtTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
  });

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.renderOrder = 1;
  roadMesh.frustumCulled = false;
  group.add(roadMesh);

  // --- High-detail embankment & verge ribbon along road edges (-18m .. +25m)
  const offsets = [
    -18, -12, -7.5, -4.5, -2.2, -0.8, -0.15,
    0.15, 0.8, 2.2, 4.5, 7.5, 11.0, 14.5, 19.0, 25.0,
  ];
  const vCols = offsets.length;
  const vPos = new Float32Array(rows * vCols * 3);
  const vCol = new Float32Array(rows * vCols * 3);
  const vUv = new Float32Array(rows * vCols * 2);

  for (let r = 0; r < rows; r++) {
    const i = (r * step) % n;
    const hw = stage.half[i];
    for (let k = 0; k < vCols; k++) {
      const side = offsets[k] < 0 ? -1 : 1;
      const d = side * (hw + Math.abs(offsets[k]));
      const x = stage.px[i] + stage.nx[i] * d;
      const z = stage.pz[i] + stage.nz[i] * d;
      const q = stage.nearest(x, z);
      let y = stage.heightAtWithQuery(x, z, q);
      if (Math.abs(offsets[k]) > 17 && offsets[k] < 0) y -= 0.45;
      else if (offsets[k] > 23) y -= 0.45;
      const v = r * vCols + k;
      vPos[v * 3] = x;
      vPos[v * 3 + 1] = y;
      vPos[v * 3 + 2] = z;
      stage.groundColorWithQuery(x, z, q, c);
      vCol[v * 3] = c[0];
      vCol[v * 3 + 1] = c[1];
      vCol[v * 3 + 2] = c[2];
      vUv[v * 2] = x / 6;
      vUv[v * 2 + 1] = z / 6;
    }
  }

  const vIdx: number[] = [];
  for (let r = 0; r < rows; r++) {
    const r2 = (r + 1) % rows;
    for (let k = 0; k < vCols - 1; k++) {
      if (offsets[k] < 0 && offsets[k + 1] > 0) continue;
      const a = r * vCols + k;
      const b = a + 1;
      const d = r2 * vCols + k;
      const e = d + 1;
      vIdx.push(a, d, b, b, d, e);
    }
  }

  const vergeGeo = new THREE.BufferGeometry();
  vergeGeo.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
  vergeGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));
  vergeGeo.setAttribute('uv', new THREE.BufferAttribute(vUv, 2));
  vergeGeo.setIndex(vIdx);
  vergeGeo.computeVertexNormals();

  const vergeMesh = new THREE.Mesh(vergeGeo, groundMat);
  vergeMesh.receiveShadow = true;
  vergeMesh.castShadow = true;
  vergeMesh.frustumCulled = false;
  group.add(vergeMesh);

  return {
    setSnow(on: boolean) {
      roadMat.color.set(on ? 0xe7eef6 : 0xffffff);
    },
  };
}

/**
 * Rustic wooden post & multi-strand wire farm fences along the left embankment crest
 * and the right roadside verge (matching the foreground & ridge fences in the reference photo).
 */
function buildFences(stage: MeadowStage, group: THREE.Group, colliders?: ColliderWorld): void {
  const rnd = mulberry32(stage.seed + 91);
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x5c4734,
    roughness: 0.92,
    metalness: 0.02,
  });
  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x45494e,
    roughness: 0.45,
    metalness: 0.6,
  });

  const postGeo = new THREE.CylinderGeometry(0.068, 0.088, 1.38, 6);
  postGeo.translate(0, 0.62, 0);

  const posts: Array<{ x: number; y: number; z: number; yaw: number; tilt: number; scaleY: number }> = [];
  const wirePos: number[] = [];

  const pushWireSegment = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    halfW = 0.012,
  ) => {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const px = (-dz / len) * halfW;
    const pz = (dx / len) * halfW;
    // Two crossed ribbon faces so wires catch sky highlights cleanly from any angle
    wirePos.push(
      ax - px, ay, az - pz,
      bx - px, by, bz - pz,
      bx + px, by, bz + pz,
      ax - px, ay, az - pz,
      bx + px, by, bz + pz,
      ax + px, ay, az + pz,

      ax, ay - halfW, az,
      bx, by - halfW, bz,
      bx, by + halfW, bz,
      ax, ay - halfW, az,
      bx, by + halfW, bz,
      ax, ay + halfW, az,
    );
  };

  const addFenceRun = (sStart: number, sEnd: number, latOffsetFromEdge: number, spacing: number, postH: number) => {
    let prev: { x: number; y: number; z: number } | null = null;
    for (let s = sStart; s <= sEnd; s += spacing) {
      const i = Math.floor(stage.wrapS(s));
      const lat =
        latOffsetFromEdge > 0
          ? stage.half[i] + latOffsetFromEdge
          : -(stage.half[i] + Math.abs(latOffsetFromEdge));
      const jx = (rnd() - 0.5) * 0.16;
      const jz = (rnd() - 0.5) * 0.16;
      const x = stage.px[i] + stage.nx[i] * lat + jx;
      const z = stage.pz[i] + stage.nz[i] * lat + jz;
      const y = stage.heightAt(x, z);
      const scaleY = postH * (0.92 + rnd() * 0.16);
      posts.push({ x, y, z, yaw: rnd() * Math.PI * 2, tilt: (rnd() - 0.5) * 0.09, scaleY });
      if (colliders && Math.abs(latOffsetFromEdge) < 5) {
        colliders.addCircle(x, z, 0.25);
        if (prev) colliders.addSegment(prev.x, prev.z, x, z, 0.18);
      }
      if (prev) {
        for (const hFrac of [0.36, 0.64, 0.90]) {
          pushWireSegment(
            prev.x,
            prev.y + scaleY * hFrac,
            prev.z,
            x,
            y + scaleY * hFrac,
            z,
            0.011,
          );
        }
      }
      prev = { x, y, z };
    }
  };

  // Left embankment crest fence (clearly visible silhouetted on the top-left ridge!)
  addFenceRun(4, 155, 13.6, 3.8, 1.05);
  addFenceRun(240, 480, 12.8, 4.2, 1.0);
  addFenceRun(560, 820, 13.2, 4.2, 1.0);

  // Right roadside verge fence in front of the tall trees
  addFenceRun(6, 180, -3.2, 3.9, 0.92);
  addFenceRun(220, 520, -3.4, 4.2, 0.92);
  addFenceRun(600, 920, -3.3, 4.2, 0.92);

  if (posts.length > 0) {
    const inst = new THREE.InstancedMesh(postGeo, postMat, posts.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    for (let k = 0; k < posts.length; k++) {
      const p = posts[k];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.tilt, p.yaw, p.tilt * 0.7);
      dummy.scale.set(1, p.scaleY, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(k, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }

  if (wirePos.length > 0) {
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePos, 3));
    wg.computeVertexNormals();
    const wireMesh = new THREE.Mesh(wg, wireMat);
    wireMesh.frustumCulled = false;
    group.add(wireMesh);
  }
}

export function buildMeadowTerrain(
  stage: MeadowStage,
  group: THREE.Group,
  aniso: number,
  colliders?: ColliderWorld,
): { setSnow(on: boolean): void } {
  const surfaces = getRecreationSurfaceTextures(aniso);
  const groundMat = new THREE.MeshLambertMaterial({
    map: surfaces.grassTex,
    vertexColors: true,
  });

  const roadCtrl = buildRoadAndVerges(stage, groundMat, aniso, group);
  buildFences(stage, group, colliders);

  const b = stage.bounds;
  const cx = (b.minX + b.maxX) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;
  const nearCell = 3.0;
  const nearX0 = Math.floor((b.minX - 40) / nearCell) * nearCell;
  const nearZ0 = Math.floor((b.minZ - 40) / nearCell) * nearCell;
  const nearW = Math.ceil((b.maxX - b.minX + 80) / nearCell);
  const nearH = Math.ceil((b.maxZ - b.minZ + 80) / nearCell);
  const nearBox = {
    x0: nearX0,
    z0: nearZ0,
    x1: nearX0 + nearW * nearCell,
    z1: nearZ0 + nearH * nearCell,
  };

  const midCell = 15;
  const midX0 = Math.floor((cx - 1200) / midCell) * midCell;
  const midZ0 = Math.floor((cz - 1200) / midCell) * midCell;
  const midW = Math.ceil(2400 / midCell);
  const midBox = {
    x0: midX0,
    z0: midZ0,
    x1: midX0 + midW * midCell,
    z1: midZ0 + midW * midCell,
  };

  const farCell = 45;
  const farX0 = Math.floor((cx - 2700) / farCell) * farCell;
  const farZ0 = Math.floor((cz - 2700) / farCell) * farCell;
  const farW = Math.ceil(5400 / farCell);

  const rings = [
    gridGeometry(stage, nearX0, nearZ0, nearW, nearH, nearCell, null, midCell, 0.9, true),
    gridGeometry(stage, midX0, midZ0, midW, midW, midCell, nearBox, farCell, 4.0, false),
    gridGeometry(stage, farX0, farZ0, farW, farW, farCell, midBox, 0, 10.0, false),
  ];

  for (const geo of rings) {
    const m = new THREE.Mesh(geo, groundMat);
    m.receiveShadow = true;
    group.add(m);
  }

  return {
    setSnow(on: boolean) {
      roadCtrl.setSnow(on);
      groundMat.color.set(on ? 0xeef4fa : 0xffffff);
    },
  };
}
