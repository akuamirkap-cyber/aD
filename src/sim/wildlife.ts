import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Track } from "./track";
import type { TerrainField } from "./terrain";
import { mulberry32 } from "./math";

/**
 * Wildlife native to each stage's home.
 *  Finland (Ouninpohja): moose at the forest edge, reindeer herds, the brown bear (national animal),
 *    mountain hares (white in winter), whooper swans on the lake (national bird) and a V of
 *    migrating geese overhead.
 *  Alps (Apex): dairy cows on the summer pasture, ibex with their swept-back horns, marmots standing
 *    guard by the road, roe deer, and golden eagles circling on the thermals.
 * Every species is one low-poly merged geometry drawn as an InstancedMesh.
 */

export type Region = "finland" | "alps";
export type Species = "moose" | "mooseCow" | "reindeer" | "bear" | "hare" | "swan" | "cow" | "ibex" | "marmot" | "deer";

export interface Critter {
  species: Species;
  x: number;
  y: number;
  z: number;
  r: number;
  s: number;
}

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);

function tint(g: THREE.BufferGeometry, c: THREE.Color) {
  const n = g.getAttribute("position").count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r;
    a[i * 3 + 1] = c.g;
    a[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}

function bx(w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return tint(g, c);
}

function el(rx: number, ry: number, rz: number, x: number, y: number, z: number, c: THREE.Color) {
  const g = new THREE.SphereGeometry(1, 10, 7);
  g.scale(rx, ry, rz);
  g.translate(x, y, z);
  return tint(g, c);
}

function merge(parts: THREE.BufferGeometry[]) {
  const m = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return m;
}

interface Quad {
  L: number; // body length
  H: number; // body depth
  W: number; // body width
  leg: number;
  legW: number;
  neck: number;
  neckA: number; // neck angle from vertical (rad), forward
  headL: number;
  headH: number;
  coat: THREE.Color;
  legC: THREE.Color;
  headC: THREE.Color;
}

/** Four-legged animal facing +Z. Returns the parts and where the head is, so species can add horns etc. */
function quadruped(q: Quad) {
  const parts: THREE.BufferGeometry[] = [];
  const yB = q.leg + q.H / 2;
  parts.push(el(q.W / 2, q.H / 2, q.L / 2, 0, yB, 0, q.coat));
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const lx = sx * (q.W / 2 - q.legW * 0.75);
      const lz = sz * (q.L / 2 - q.legW * 1.6);
      // lower leg + a muscled upper leg that runs into the body, so the animal does not stand on stilts
      parts.push(bx(q.legW, q.leg + q.H * 0.2, q.legW, lx, (q.leg + q.H * 0.2) / 2, lz, q.legC));
      parts.push(el(q.legW * 1.15, q.leg * 0.42 + q.H * 0.22, q.legW * 1.75, lx * 0.92, q.leg * 0.72 + q.H * 0.1, lz, q.coat));
    }
  const nz0 = q.L * 0.36;
  const ny0 = yB + q.H * 0.18;
  const nz1 = nz0 + Math.sin(q.neckA) * q.neck;
  const ny1 = ny0 + Math.cos(q.neckA) * q.neck;
  parts.push(bx(q.W * 0.42, q.neck * 1.15, q.W * 0.5, 0, (ny0 + ny1) / 2, (nz0 + nz1) / 2, q.coat, q.neckA));
  const hy = ny1 + q.headH * 0.1;
  const hz = nz1 + q.headL * 0.32;
  parts.push(el(q.W * 0.3, q.headH / 2, q.headL / 2, 0, hy, hz, q.headC));
  parts.push(bx(q.legW * 0.6, q.H * 0.45, q.legW * 0.6, 0, yB + q.H * 0.05, -q.L / 2 - q.legW * 0.2, q.coat, -0.3)); // tail
  return { parts, hx: q.W * 0.2, hy: hy + q.headH * 0.3, hz: hz - q.headL * 0.15, yB };
}

function speciesGeometry(sp: Species, snow: boolean): THREE.BufferGeometry {
  const bone = lin(0.74, 0.68, 0.54);
  switch (sp) {
    case "moose":
    case "mooseCow": {
      const coat = lin(0.2, 0.14, 0.09);
      const a = quadruped({ L: 2.3, H: 1.0, W: 0.82, leg: 1.0, legW: 0.16, neck: 0.72, neckA: 0.8, headL: 0.78, headH: 0.34, coat, legC: lin(0.36, 0.31, 0.26), headC: lin(0.16, 0.11, 0.07) });
      a.parts.push(el(0.3, 0.32, 0.5, 0, a.yB + 0.42, 0.55, coat)); // shoulder hump
      a.parts.push(bx(0.1, 0.3, 0.1, 0, a.hy - 0.62, a.hz + 0.02, coat)); // bell
      if (sp === "moose") {
        for (const sx of [-1, 1]) {
          a.parts.push(bx(0.62, 0.05, 0.36, sx * 0.5, a.hy + 0.2, a.hz - 0.1, bone, 0, 0, sx * 0.42));
          for (let t = 0; t < 3; t++) a.parts.push(bx(0.05, 0.22, 0.05, sx * (0.58 + t * 0.1), a.hy + 0.4 + t * 0.05, a.hz - 0.2 + t * 0.12, bone, 0, 0, sx * -0.3));
        }
      }
      return merge(a.parts);
    }
    case "reindeer": {
      const coat = snow ? lin(0.55, 0.5, 0.45) : lin(0.42, 0.35, 0.29);
      const a = quadruped({ L: 1.5, H: 0.6, W: 0.5, leg: 0.68, legW: 0.09, neck: 0.5, neckA: 0.62, headL: 0.4, headH: 0.22, coat, legC: lin(0.24, 0.2, 0.17), headC: coat });
      a.parts.push(el(0.22, 0.26, 0.2, 0, a.yB + 0.2, 0.52, lin(0.88, 0.86, 0.82))); // pale neck ruff
      a.parts.push(el(0.18, 0.2, 0.12, 0, a.yB + 0.02, -0.72, lin(0.9, 0.88, 0.84))); // white rump
      for (const sx of [-1, 1]) {
        a.parts.push(bx(0.04, 0.72, 0.04, sx * 0.2, a.hy + 0.34, a.hz - 0.12, bone, -0.45, 0, sx * -0.4));
        a.parts.push(bx(0.035, 0.3, 0.035, sx * 0.3, a.hy + 0.62, a.hz - 0.18, bone, 0.5, 0, sx * -0.5));
        a.parts.push(bx(0.035, 0.26, 0.035, sx * 0.14, a.hy + 0.2, a.hz + 0.1, bone, 1.0, 0, 0));
      }
      return merge(a.parts);
    }
    case "deer": {
      const coat = lin(0.52, 0.31, 0.16);
      const a = quadruped({ L: 1.15, H: 0.42, W: 0.36, leg: 0.52, legW: 0.065, neck: 0.42, neckA: 0.45, headL: 0.28, headH: 0.17, coat, legC: lin(0.42, 0.26, 0.14), headC: coat });
      a.parts.push(el(0.13, 0.15, 0.08, 0, a.yB + 0.02, -0.56, lin(0.92, 0.9, 0.86)));
      for (const sx of [-1, 1]) a.parts.push(bx(0.03, 0.13, 0.07, sx * 0.08, a.hy + 0.08, a.hz - 0.06, coat)); // ears
      return merge(a.parts);
    }
    case "bear": {
      const coat = lin(0.26, 0.16, 0.085);
      const a = quadruped({ L: 1.75, H: 0.95, W: 0.92, leg: 0.42, legW: 0.27, neck: 0.36, neckA: 1.15, headL: 0.52, headH: 0.44, coat, legC: lin(0.2, 0.12, 0.065), headC: coat });
      a.parts.push(el(0.4, 0.38, 0.45, 0, a.yB + 0.3, 0.38, coat)); // shoulders
      a.parts.push(el(0.13, 0.12, 0.18, 0, a.hy - 0.2, a.hz + 0.3, lin(0.4, 0.28, 0.17))); // muzzle
      for (const sx of [-1, 1]) a.parts.push(el(0.08, 0.08, 0.05, sx * 0.2, a.hy + 0.02, a.hz - 0.12, coat)); // ears
      return merge(a.parts);
    }
    case "hare": {
      // the mountain hare turns white for the winter
      const coat = snow ? lin(0.94, 0.94, 0.93) : lin(0.5, 0.4, 0.28);
      const a = quadruped({ L: 0.44, H: 0.2, W: 0.18, leg: 0.11, legW: 0.05, neck: 0.1, neckA: 0.35, headL: 0.14, headH: 0.12, coat, legC: coat, headC: coat });
      for (const sx of [-1, 1]) a.parts.push(bx(0.03, 0.17, 0.02, sx * 0.035, a.hy + 0.09, a.hz - 0.05, coat, -0.15));
      return merge(a.parts);
    }
    case "cow": {
      // Simmental: red-brown and white
      const coat = lin(0.5, 0.26, 0.11);
      const wht = lin(0.93, 0.91, 0.86);
      const a = quadruped({ L: 2.0, H: 0.82, W: 0.76, leg: 0.58, legW: 0.13, neck: 0.42, neckA: 1.05, headL: 0.5, headH: 0.3, coat, legC: wht, headC: wht });
      a.parts.push(el(0.4, 0.3, 0.42, 0, a.yB - 0.12, -0.2, wht)); // belly
      a.parts.push(el(0.39, 0.3, 0.3, 0, a.yB + 0.14, 0.72, wht)); // white shoulder blaze
      a.parts.push(el(0.39, 0.24, 0.26, 0.02, a.yB + 0.2, -0.75, wht));
      for (const sx of [-1, 1]) a.parts.push(bx(0.04, 0.16, 0.04, sx * 0.17, a.hy + 0.04, a.hz - 0.14, bone, 0, 0, sx * -0.9));
      return merge(a.parts);
    }
    case "ibex": {
      const coat = lin(0.46, 0.36, 0.26);
      const horn = lin(0.3, 0.26, 0.2);
      const a = quadruped({ L: 1.3, H: 0.56, W: 0.46, leg: 0.52, legW: 0.09, neck: 0.38, neckA: 0.5, headL: 0.32, headH: 0.2, coat, legC: lin(0.26, 0.2, 0.15), headC: coat });
      a.parts.push(bx(0.05, 0.16, 0.05, 0, a.hy - 0.34, a.hz + 0.08, lin(0.2, 0.16, 0.12))); // beard
      // long ridged horns sweeping back in an arc
      for (const sx of [-1, 1]) {
        let y = a.hy;
        let z = a.hz - 0.08;
        let ang = -0.25;
        for (let t = 0; t < 5; t++) {
          const len = 0.2;
          a.parts.push(bx(0.055 - t * 0.006, len, 0.07 - t * 0.008, sx * (0.07 + t * 0.012), y + (Math.cos(ang) * len) / 2, z + (Math.sin(ang) * len) / 2, horn, ang));
          y += Math.cos(ang) * len;
          z += Math.sin(ang) * len;
          ang -= 0.42;
        }
      }
      return merge(a.parts);
    }
    case "marmot": {
      // upright, on watch
      const coat = lin(0.46, 0.34, 0.2);
      const parts = [el(0.15, 0.25, 0.15, 0, 0.26, 0, coat), el(0.1, 0.09, 0.1, 0, 0.56, 0.02, lin(0.36, 0.27, 0.17)), el(0.11, 0.14, 0.1, 0, 0.3, 0.08, lin(0.62, 0.5, 0.33))];
      for (const sx of [-1, 1]) parts.push(bx(0.04, 0.14, 0.04, sx * 0.1, 0.36, 0.1, coat, 0.6));
      return merge(parts);
    }
    case "swan": {
      const w = lin(0.97, 0.97, 0.96);
      const parts = [el(0.26, 0.2, 0.5, 0, 0.1, 0, w), bx(0.2, 0.1, 0.3, 0, 0.22, -0.38, w, -0.5)];
      parts.push(bx(0.075, 0.34, 0.075, 0, 0.33, 0.36, w, 0.25));
      parts.push(bx(0.07, 0.3, 0.07, 0, 0.6, 0.42, w, -0.1));
      parts.push(el(0.065, 0.065, 0.1, 0, 0.78, 0.46, w));
      parts.push(bx(0.04, 0.035, 0.11, 0, 0.77, 0.58, lin(0.95, 0.75, 0.1))); // the whooper's yellow bill
      return merge(parts);
    }
  }
}

export interface WildlifePlan {
  critters: Critter[];
  /** tree-free spots around the animals */
  clearings: { x: number; z: number; r: number }[];
}

/**
 * Decide where the animals stand: along the stage, at the forest edge / on the pasture, clear of
 * the spectator areas, the buildings and the water, each one turned to watch the road.
 */
export function planWildlife(
  track: Track,
  field: TerrainField,
  region: Region,
  snow: boolean,
  water: number,
  blocked: (s: number, e: number, x: number, z: number) => boolean
): WildlifePlan {
  const rnd = mulberry32(region === "finland" ? 1917 : 4810); // Finnish independence / Mont Blanc
  const critters: Critter[] = [];
  const clearings: { x: number; z: number; r: number }[] = [];
  const L = track.length;
  const lim = track.halfWidth + track.shoulder;
  const tp = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
  const q = { i: 0, t: 0, s: 0, e: 0, dist: Infinity, y: 0, yc: 0, hdg: 0, kappa: 0 };
  const slopeAt = (x: number, z: number) => Math.hypot(field.heightAt(x + 3, z) - field.heightAt(x - 3, z), field.heightAt(x, z + 3) - field.heightAt(x, z - 3)) / 6;

  const herd = (sp: Species[], groups: number, size: [number, number], eRange: [number, number], spread: number, scale: [number, number], ok?: (slope: number, h: number) => boolean) => {
    let placed = 0;
    for (let tries = 0; tries < groups * 40 && placed < groups; tries++) {
      const s = rnd() * L;
      const side = rnd() < 0.5 ? 1 : -1;
      const e = side * (lim + eRange[0] + rnd() * (eRange[1] - eRange[0]));
      track.pointAt(s, tp);
      const cx = tp.x + Math.cos(tp.hdg) * e;
      const cz = tp.z - Math.sin(tp.hdg) * e;
      track.query(cx, cz, q);
      if (!isFinite(q.dist) || Math.abs(q.e) < lim + eRange[0] - 1.5) continue; // another part of the stage is closer
      if (blocked(q.s, q.e, cx, cz)) continue;
      const h0 = field.heightAt(cx, cz);
      if (h0 < water + 0.7) continue;
      if (ok && !ok(slopeAt(cx, cz), h0)) continue;
      if (clearings.some((c) => Math.hypot(c.x - cx, c.z - cz) < c.r + spread + 6)) continue;
      const n = Math.round(size[0] + rnd() * (size[1] - size[0]));
      for (let k = 0; k < n; k++) {
        const a = rnd() * 6.283;
        const d = k === 0 ? 0 : (0.35 + 0.65 * rnd()) * spread;
        const x = cx + Math.cos(a) * d;
        const z = cz + Math.sin(a) * d;
        const y = field.heightAt(x, z);
        if (y < water + 0.5) continue;
        track.query(x, z, q);
        if (isFinite(q.dist) && Math.abs(q.e) < lim + Math.min(eRange[0], 3)) continue;
        // most of them have stopped to watch the road; a few carry on grazing
        const face = rnd() < 0.7 ? Math.atan2(tp.x - x, tp.z - z) + (rnd() - 0.5) * 1.1 : rnd() * 6.283;
        critters.push({ species: sp[Math.floor(rnd() * sp.length)], x, y: y - 0.04, z, r: face, s: scale[0] + rnd() * (scale[1] - scale[0]) });
      }
      clearings.push({ x: cx, z: cz, r: spread + 3.5 });
      placed++;
    }
  };

  if (region === "finland") {
    herd(["moose", "mooseCow"], 6, [1, 2], [9, 26], 4, [0.92, 1.1]);
    herd(["reindeer"], snow ? 5 : 3, [5, 8], [11, 30], 7, [0.9, 1.08]);
    herd(["bear"], 2, [1, 1], [24, 40], 2, [0.95, 1.1]);
    herd(["hare"], 12, [1, 2], [3.6, 8], 1.5, [0.9, 1.2]);
    if (!snow && isFinite(water)) {
      // swans out on the open water
      let groups = 0;
      for (let tries = 0; tries < 500 && groups < 4; tries++) {
        const s = rnd() * L;
        const e = (rnd() < 0.5 ? 1 : -1) * (lim + 20 + rnd() * 150);
        track.pointAt(s, tp);
        const cx = tp.x + Math.cos(tp.hdg) * e;
        const cz = tp.z - Math.sin(tp.hdg) * e;
        if (field.heightAt(cx, cz) > water - 0.6) continue;
        const n = 2 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) {
          const x = cx + (rnd() - 0.5) * 9;
          const z = cz + (rnd() - 0.5) * 9;
          if (field.heightAt(x, z) > water - 0.3) continue;
          critters.push({ species: "swan", x, y: water + 0.02, z, r: rnd() * 6.283, s: 0.95 + rnd() * 0.2 });
        }
        groups++;
      }
    }
  } else {
    if (!snow) herd(["cow"], 4, [4, 6], [11, 34], 8, [0.92, 1.08], (sl) => sl < 0.3);
    herd(["ibex"], snow ? 5 : 4, [3, 5], [22, 70], 7, [0.9, 1.12], (sl) => sl > 0.12);
    herd(["deer"], 5, [2, 3], [12, 32], 4, [0.9, 1.1]);
    herd(["marmot"], snow ? 0 : 12, [1, 3], [3.6, 9], 2, [0.9, 1.25]); // marmots hibernate
  }
  return { critters, clearings };
}

/** Instanced meshes for the planned animals + the birds in the sky. */
export function buildWildlife(plan: WildlifePlan, region: Region, snow: boolean, timeU: { value: number }, center: { x: number; z: number }, baseY: number) {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const by = new Map<Species, Critter[]>();
  for (const c of plan.critters) {
    let a = by.get(c.species);
    if (!a) by.set(c.species, (a = []));
    a.push(c);
  }
  const dummy = new THREE.Object3D();
  by.forEach((list, sp) => {
    const mesh = new THREE.InstancedMesh(speciesGeometry(sp, snow), mat, list.length);
    list.forEach((c, i) => {
      dummy.position.set(c.x, c.y, c.z);
      dummy.rotation.set(0, c.r, 0);
      dummy.scale.setScalar(c.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  });

  // ---- birds on the wing: flapping in the vertex shader, flight path on the CPU -----------------
  const finland = region === "finland";
  const bodyC = finland ? lin(0.97, 0.98, 0.99) : lin(0.22, 0.15, 0.09);
  const span = finland ? 0.95 : 1.25;
  const parts = [bx(0.15, 0.11, 0.7, 0, 0, 0, bodyC), bx(0.07, 0.07, 0.36, 0, 0.02, 0.5, finland ? lin(0.92, 0.65, 0.22) : lin(0.85, 0.75, 0.5))];
  for (const sx of [-1, 1]) parts.push(bx(span, 0.025, 0.34, sx * (0.08 + span / 2), 0.03, 0.02, bodyC));
  parts.push(bx(0.22, 0.02, 0.26, 0, 0, -0.45, bodyC));
  const birdGeo = merge(parts);
  const birdMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const flap = finland ? [9.0, 0.5] : [2.0, 0.1]; // geese beat steadily, eagles soar
  birdMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeU;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        transformed.y += max(abs(transformed.x) - 0.1, 0.0) * sin(uTime * ${flap[0].toFixed(1)} + float(gl_InstanceID) * 1.7) * ${flap[1].toFixed(2)};
        #endif`
      );
  };
  const nBirds = finland ? 9 : 3;
  const birds = new THREE.InstancedMesh(birdGeo, birdMat, nBirds);
  birds.frustumCulled = false;
  birds.scale.setScalar(1);
  group.add(birds);
  const scale = finland ? 1.25 : 1.9;
  let ex = center.x;
  let ez = center.z;
  let lastT = 0;

  return {
    group,
    stats: { animals: plan.critters.length },
    update(time: number, carX: number, carZ: number) {
      if (finland) {
        // a V of geese crossing over the stage on a wide loop
        const R = 230;
        const th = time * (15 / R);
        const fx = Math.cos(th);
        const fz = -Math.sin(th);
        const lx = center.x + Math.sin(th) * R;
        const lz = center.z + Math.cos(th) * R;
        for (let i = 0; i < nBirds; i++) {
          const row = Math.ceil(i / 2);
          const side = i % 2 === 1 ? 1 : -1;
          dummy.position.set(lx - fx * row * 2.4 + fz * side * row * 1.9, baseY + 46 + Math.sin(time * 0.7 + i) * 0.5, lz - fz * row * 2.4 - fx * side * row * 1.9);
          dummy.rotation.set(0, Math.atan2(fx, fz), 0);
          dummy.scale.setScalar(scale);
          dummy.updateMatrix();
          birds.setMatrixAt(i, dummy.matrix);
        }
      } else {
        // eagles turning lazy circles, drifting slowly toward wherever the action is
        const dtE = Math.min(0.1, Math.max(0, time - lastT));
        lastT = time;
        ex += (carX - ex) * Math.min(1, dtE * 0.25);
        ez += (carZ - ez) * Math.min(1, dtE * 0.25);
        for (let i = 0; i < nBirds; i++) {
          const R = 42 + i * 16;
          const th = time * (9 / R) * (i % 2 ? -1 : 1) + i * 2.1;
          const dir = i % 2 ? -1 : 1;
          dummy.position.set(ex + Math.sin(th) * R + (i - 1) * 30, baseY + 62 + i * 9 + Math.sin(time * 0.3 + i) * 2, ez + Math.cos(th) * R);
          dummy.rotation.set(0, th + (dir > 0 ? Math.PI / 2 : -Math.PI / 2), -0.32 * dir, "YXZ");
          dummy.scale.setScalar(scale);
          dummy.updateMatrix();
          birds.setMatrixAt(i, dummy.matrix);
        }
      }
      birds.instanceMatrix.needsUpdate = true;
    },
  };
}
