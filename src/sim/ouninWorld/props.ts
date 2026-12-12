// Stage dressing: spectator crowds, flags, safety tape, barriers, farm buildings, fences,
// hay bales, utility poles, signage, wildlife, and lake props. Player/gallery cars are omitted.

import * as THREE from 'three';
import { Stage, CrowdZone } from './stage';
import { mulberry32, lerp } from './math';
import { GeoBuilder, RGB } from './vegetation';
import { canvasTexture, addSnow } from './world';
import type { ColliderWorld } from '../colliders';
import {
  getBakedSpectator,
  getBakedSpectatorMaterial,
  MEDIA_FAN_IDS,
  PAIRED_CROWD_ROSTER,
} from '../peopleRallyBridge';

const lin = (hex: number): RGB => {
  const f = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [f(((hex >> 16) & 255) / 255), f(((hex >> 8) & 255) / 255), f((hex & 255) / 255)];
};

/** append a local-space builder into another one with a Y rotation and translation */
function append(dst: GeoBuilder, src: GeoBuilder, x: number, y: number, z: number, rot: number, scale = 1): void {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (let i = 0; i < src.pos.length; i += 3) {
    const px = src.pos[i] * scale;
    const pz = src.pos[i + 2] * scale;
    dst.pos.push(x + px * c + pz * s, y + src.pos[i + 1] * scale, z - px * s + pz * c);
    dst.col.push(src.col[i], src.col[i + 1], src.col[i + 2]);
  }
}

function beam(dst: GeoBuilder, ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, c: RGB): void {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / len, uy = dy / len, uz = dz / len;
  let sx = -uz, sz = ux;
  const sl = Math.hypot(sx, sz) || 1;
  sx /= sl;
  sz /= sl;
  const vx = -sz * uy, vy = sz * ux - sx * uz, vz = sx * uy;
  const hw = w / 2, hh = h / 2;
  const corner = (px: number, py: number, pz: number, i: number): number[] => [
    px + sx * hw * (i === 0 || i === 3 ? 1 : -1) + vx * hh * (i < 2 ? 1 : -1),
    py + vy * hh * (i < 2 ? 1 : -1),
    pz + sz * hw * (i === 0 || i === 3 ? 1 : -1) + vz * hh * (i < 2 ? 1 : -1),
  ];
  const mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2;
  for (let f = 0; f < 4; f++) {
    const i0 = f, i1 = (f + 1) % 4;
    const p0 = corner(ax, ay, az, i0), p1 = corner(ax, ay, az, i1), p2 = corner(bx, by, bz, i1), p3 = corner(bx, by, bz, i0);
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const ox = (p0[0] + p2[0]) / 2 - mx, oy = (p0[1] + p2[1]) / 2 - my, oz = (p0[2] + p2[2]) / 2 - mz;
    if (nx * ox + ny * oy + nz * oz >= 0) dst.quad(p0, p1, p2, p3, c, c, c, c);
    else dst.quad(p0, p3, p2, p1, c, c, c, c);
  }
}



// ---------------------------------------------------------------- buildings (local space, front faces +z)

function gableRoof(b: GeoBuilder, w: number, d: number, y0: number, h: number, roof: RGB, wall: RGB): void {
  const A = [-w, y0, d], B = [w, y0, d], C = [w, y0, -d], D = [-w, y0, -d], R1 = [-w, y0 + h, 0], R2 = [w, y0 + h, 0];
  b.quad(A, B, R2, R1, roof, roof, roof, roof);
  b.quad(C, D, R1, R2, roof, roof, roof, roof);
  b.tri(D[0], D[1], D[2], A[0], A[1], A[2], R1[0], R1[1], R1[2], wall, wall, wall);
  b.tri(B[0], B[1], B[2], C[0], C[1], C[2], R2[0], R2[1], R2[2], wall, wall, wall);
}

function house(wallHex: number, roofHex: number, w: number, h: number, d: number): GeoBuilder {
  const b = new GeoBuilder();
  const wall = lin(wallHex), trim = lin(0xf2efe6), roof = lin(roofHex), dark = lin(0x2a3238), glass = lin(0x3b4a5a);
  b.box(0, h / 2 - 0.4, 0, w, h + 0.8, d, wall);
  gableRoof(b, w / 2 + 0.45, d / 2 + 0.45, h, d * 0.36, roof, wall);
  // corner trims, door and windows on the front
  for (const sx of [-1, 1]) b.box((sx * w) / 2, h / 2, d / 2, 0.18, h, 0.18, trim);
  b.box(0, 1.05, d / 2 + 0.03, 1.1, 2.1, 0.1, dark);
  const nWin = Math.max(2, Math.floor(w / 3.2));
  for (let i = 0; i < nWin; i++) {
    const x = -w / 2 + (w / nWin) * (i + 0.5);
    if (Math.abs(x) < 1.1) continue;
    b.box(x, h * 0.56, d / 2 + 0.03, 1.1, 1.25, 0.1, glass);
    b.box(x, h * 0.56 - 0.72, d / 2 + 0.05, 1.35, 0.1, 0.14, trim);
    b.box(x, h * 0.56 + 0.7, d / 2 + 0.05, 1.35, 0.1, 0.14, trim);
  }
  for (const sx of [-1, 1]) for (const zz of [-d * 0.22, d * 0.22]) b.box((sx * w) / 2 + sx * 0.03, h * 0.56, zz, 0.1, 1.2, 1.0, glass);
  b.box(w * 0.28, h + d * 0.3, -d * 0.15, 0.7, 1.6, 0.7, lin(0x7a4a3a));
  return b;
}

function barn(): GeoBuilder {
  const b = new GeoBuilder();
  const wall = lin(0x8e2f24), trim = lin(0xf0ece2), roof = lin(0x3c4046), dark = lin(0x2b2420);
  b.box(0, 2.6, 0, 14, 6.0, 8, wall);
  gableRoof(b, 7.5, 4.5, 5.6, 3.0, roof, wall);
  b.box(0, 2.1, 4.03, 3.6, 4.2, 0.1, dark);
  b.box(0, 4.25, 4.06, 4.0, 0.2, 0.14, trim);
  for (const sx of [-1, 1]) {
    b.box(sx * 7, 2.8, 4.03, 0.22, 5.6, 0.16, trim);
    b.box(sx * 3.4, 1.3, 4.04, 1.2, 1.0, 0.1, lin(0x3b4a5a));
  }
  b.box(0, 5.6, 4.04, 14.1, 0.2, 0.14, trim);
  return b;
}

function shed(hex: number): GeoBuilder {
  const b = new GeoBuilder();
  const wall = lin(hex), roof = lin(0x4a4038), door = lin(0x3a2e26);
  b.box(0, 1.2, 0, 4.2, 3.2, 3.4, wall);
  gableRoof(b, 2.4, 2.0, 2.8, 1.1, roof, wall);
  b.box(0.6, 1.0, 1.72, 1.0, 2.0, 0.08, door);
  return b;
}

function tent(): GeoBuilder {
  const b = new GeoBuilder();
  const white = lin(0xf4f2ec), shade = lin(0xdcd8ce), pole = lin(0x8a8f96);
  b.box(0, 1.2, 0, 9, 3.6, 6, shade);
  const w = 4.8, d = 3.3, y0 = 3.0, y1 = 5.4;
  const A = [-w, y0, d], B = [w, y0, d], C = [w, y0, -d], D = [-w, y0, -d], T = [0, y1, 0];
  b.tri(A[0], A[1], A[2], B[0], B[1], B[2], T[0], T[1], T[2], white, white, white);
  b.tri(B[0], B[1], B[2], C[0], C[1], C[2], T[0], T[1], T[2], white, white, white);
  b.tri(C[0], C[1], C[2], D[0], D[1], D[2], T[0], T[1], T[2], white, white, white);
  b.tri(D[0], D[1], D[2], A[0], A[1], A[2], T[0], T[1], T[2], white, white, white);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * 4.5, 1.5, sz * 3, 0.12, 3, 0.12, pole);
  return b;
}

function platform(): GeoBuilder {
  const b = new GeoBuilder();
  const wood = lin(0xa98458), dark = lin(0x7b5f40);
  b.box(0, 1.5, 0, 5, 0.18, 3.2, wood);
  for (const sx of [-2.3, 0, 2.3]) for (const sz of [-1.4, 1.4]) b.box(sx, 0.3, sz, 0.16, 2.4, 0.16, dark);
  for (const sz of [-1.5, 1.5]) b.box(0, 2.45, sz, 5, 0.1, 0.08, dark);
  for (const sx of [-2.4, 2.4]) b.box(sx, 2.45, 0, 0.08, 0.1, 3.1, dark);
  for (const sx of [-2.4, -1.2, 0, 1.2, 2.4]) for (const sz of [-1.5, 1.5]) b.box(sx, 2.0, sz, 0.08, 0.9, 0.08, dark);
  return b;
}

function bale(): GeoBuilder {
  const b = new GeoBuilder();
  const c0 = lin(0x7fb09b), c1 = lin(0x9cc9b4), end = lin(0x6c9a87);
  const r = 0.62, len = 1.25, sides = 10;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = [Math.cos(a0) * r, r + Math.sin(a0) * r, -len / 2], p1 = [Math.cos(a1) * r, r + Math.sin(a1) * r, -len / 2];
    const q0 = [p0[0], p0[1], len / 2], q1 = [p1[0], p1[1], len / 2];
    b.quad(p1, p0, q0, q1, c0, c0, c1, c1);
    b.tri(0, r, len / 2, q0[0], q0[1], q0[2], q1[0], q1[1], q1[2], end, end, end);
    b.tri(0, r, -len / 2, p1[0], p1[1], p1[2], p0[0], p0[1], p0[2], end, end, end);
  }
  return b;
}

function camper(hex: number): GeoBuilder {
  const b = new GeoBuilder();
  const body = lin(hex), glass = lin(0x2c3640), tyre = lin(0x1e1f22), stripe = lin(0x2f5fa8), roof = lin(0xdcdad4);
  b.box(0, 1.75, -0.4, 2.3, 2.4, 5.4, body, roof);
  b.box(0, 1.25, 3.0, 2.2, 1.5, 1.5, body, roof);
  b.box(0, 1.6, 3.76, 1.9, 0.6, 0.06, glass);
  b.box(0, 1.0, -0.4, 2.34, 0.22, 5.42, stripe);
  for (const sz of [-2.2, -0.6, 1.0]) for (const sx of [-1, 1]) b.box(sx * 1.16, 2.1, sz, 0.04, 0.6, 1.0, glass);
  b.box(0, 3.05, -0.6, 1.5, 0.2, 2.2, roof);
  for (const sx of [-1, 1]) for (const sz of [-2.0, 2.7]) b.box(sx * 1.05, 0.36, sz, 0.26, 0.72, 0.72, tyre);
  return b;
}

function domeTent(hex: number): GeoBuilder {
  const b = new GeoBuilder();
  const c = lin(hex);
  const lo: RGB = [c[0] * 0.75, c[1] * 0.75, c[2] * 0.75];
  b.blob(0, 0.05, 0, 1.9, 1.45, 1.9, lo, c, 0.06, hex % 17);
  b.box(0, 0.5, 1.75, 0.9, 1.0, 0.1, lin(0x2a2f36));
  return b;
}

function ridgeTent(): GeoBuilder {
  const b = new GeoBuilder();
  const c = lin(0xe8b830), dark = lin(0x3a3426);
  b.box(0, 0.6, 0, 4.2, 1.2, 3.2, c);
  gableRoof(b, 2.3, 1.8, 1.2, 1.2, c, c);
  b.box(0, 0.6, 1.62, 1.1, 1.1, 0.06, dark);
  return b;
}

function moose(): GeoBuilder {
  const b = new GeoBuilder();
  const coat = lin(0x4a3728), dark = lin(0x35271c), legs = lin(0x8c7c68), antler = lin(0xd8cdb4);
  b.box(0, 1.55, 0, 0.85, 0.95, 2.1, coat);
  b.box(0, 2.1, 0.55, 0.8, 0.45, 0.9, coat);
  b.box(0, 2.05, 1.3, 0.42, 0.95, 0.5, coat);
  b.box(0, 2.45, 1.8, 0.4, 0.42, 0.85, coat);
  b.box(0, 2.32, 2.35, 0.3, 0.3, 0.45, dark);
  for (const sx of [-1, 1]) {
    b.box(sx * 0.24, 2.75, 1.55, 0.1, 0.22, 0.08, coat);
    for (const sz of [-0.8, 0.8]) b.box(sx * 0.28, 0.6, sz, 0.2, 1.2, 0.2, legs);
    b.box(sx * 0.3, 2.95, 1.6, 0.08, 0.5, 0.08, antler);
    b.box(sx * 0.6, 3.2, 1.55, 0.6, 0.07, 0.5, antler);
    for (const t of [-0.2, 0, 0.2]) b.box(sx * 0.85, 3.38, 1.55 + t, 0.07, 0.32, 0.07, antler);
  }
  return b;
}

function deer(): GeoBuilder {
  const b = new GeoBuilder();
  const coat = lin(0x9a6e44), pale = lin(0xe8dcc8), dark = lin(0x3a2c20);
  b.box(0, 0.98, 0, 0.48, 0.55, 1.25, coat);
  b.box(0, 1.0, -0.66, 0.4, 0.4, 0.1, pale);
  b.box(0, 1.4, 0.6, 0.2, 0.6, 0.24, coat);
  b.box(0, 1.72, 0.78, 0.22, 0.22, 0.42, coat);
  b.box(0, 1.68, 1.02, 0.12, 0.12, 0.12, dark);
  for (const sx of [-1, 1]) {
    for (const sz of [-0.48, 0.48]) b.box(sx * 0.17, 0.36, sz, 0.1, 0.72, 0.1, coat);
    b.box(sx * 0.12, 1.9, 0.66, 0.06, 0.2, 0.05, coat);
  }
  return b;
}

function swan(): GeoBuilder {
  const b = new GeoBuilder();
  const white = lin(0xf6f5f0), beak = lin(0xe8862a), dark = lin(0x222426);
  b.blob(0, 0.22, 0, 0.42, 0.28, 0.68, lin(0xe6e6e0), white, 0.05, 3);
  b.box(0, 0.62, 0.5, 0.09, 0.6, 0.09, white);
  b.box(0, 0.95, 0.58, 0.13, 0.13, 0.2, white);
  b.box(0, 0.93, 0.74, 0.07, 0.06, 0.16, beak);
  b.box(0, 0.99, 0.66, 0.06, 0.05, 0.05, dark);
  return b;
}

function crane(): GeoBuilder {
  const b = new GeoBuilder();
  const grey = lin(0x9aa0a6), dark = lin(0x3a3d42), red = lin(0xc8262c);
  b.blob(0, 1.1, 0, 0.42, 0.36, 0.8, grey, lin(0xb8bdc2), 0.05, 5);
  b.box(0, 1.65, 0.6, 0.09, 0.8, 0.09, grey);
  b.box(0, 2.1, 0.68, 0.12, 0.12, 0.2, grey);
  b.box(0, 2.18, 0.68, 0.08, 0.05, 0.1, red);
  b.box(0, 2.08, 0.9, 0.05, 0.05, 0.28, dark);
  for (const sx of [-1, 1]) b.box(sx * 0.12, 0.5, 0, 0.05, 1.0, 0.05, dark);
  b.box(0, 1.05, -0.75, 0.5, 0.12, 0.5, dark);
  return b;
}

function fox(): GeoBuilder {
  const b = new GeoBuilder();
  const coat = lin(0xd9722a), white = lin(0xf2efe6), dark = lin(0x2a2420);
  b.box(0, 0.4, 0, 0.24, 0.26, 0.7, coat);
  b.box(0, 0.52, 0.46, 0.22, 0.2, 0.26, coat);
  b.box(0, 0.47, 0.62, 0.1, 0.08, 0.1, white);
  for (const sx of [-1, 1]) {
    b.box(sx * 0.08, 0.67, 0.42, 0.06, 0.12, 0.04, dark);
    for (const sz of [-0.26, 0.26]) b.box(sx * 0.09, 0.14, sz, 0.06, 0.28, 0.06, dark);
  }
  b.box(0, 0.44, -0.5, 0.13, 0.13, 0.42, coat);
  b.box(0, 0.44, -0.78, 0.11, 0.11, 0.16, white);
  return b;
}

function hare(): GeoBuilder {
  const b = new GeoBuilder();
  const coat = lin(0xffffff); // tinted by the material: brown in summer, white in winter
  b.blob(0, 0.2, 0, 0.15, 0.16, 0.27, coat, coat, 0.05, 7);
  b.box(0, 0.33, 0.22, 0.13, 0.13, 0.16, coat);
  for (const sx of [-1, 1]) b.box(sx * 0.04, 0.5, 0.2, 0.04, 0.2, 0.05, coat);
  b.box(0, 0.2, -0.28, 0.08, 0.08, 0.08, coat);
  return b;
}

function church(): GeoBuilder {
  const b = new GeoBuilder();
  const white = lin(0xf0ece2), roof = lin(0x8a3a2c), dark = lin(0x3c4046), glass = lin(0x3b4a5a);
  b.box(0, 4, 0, 22, 8, 12, white);
  gableRoof(b, 11.6, 6.6, 8, 5, roof, white);
  b.box(14, 9, 0, 5.5, 18, 5.5, white);
  b.cone(14, 18, 0, 4.2, 10, 4, dark, dark, Math.PI / 4);
  b.box(14, 28.6, 0, 0.2, 1.6, 0.2, dark);
  b.box(14, 28.9, 0, 0.9, 0.2, 0.2, dark);
  for (const sz of [-7, -2.5, 2.5, 7]) for (const sx of [-1, 1]) b.box(sx * 11.03, 4.5, sz * 0.8, 0.1, 3, 1.2, glass);
  return b;
}

function waterTower(): GeoBuilder {
  const b = new GeoBuilder();
  const c = lin(0xdcdfe2), band = lin(0x2f6fb5), dark = lin(0x8a9096);
  b.cyl(0, 0, 0, 22, 1.7, 1.3, 10, dark, c);
  b.cyl(0, 0, 22, 29, 5.2, 5.2, 14, c, c);
  b.cyl(0, 0, 24, 25.6, 5.3, 5.3, 14, band, band);
  b.cone(0, 29, 0, 5.4, 2.4, 14, dark, dark);
  return b;
}

function pier(): GeoBuilder {
  const b = new GeoBuilder();
  const wood = lin(0xa98458), dark = lin(0x7b5f40);
  b.box(0, 0.5, 0, 1.6, 0.12, 9, wood);
  for (const sz of [-4, -1.3, 1.3, 4]) for (const sx of [-0.7, 0.7]) b.box(sx, -0.2, sz, 0.14, 1.5, 0.14, dark);
  return b;
}

function boat(): GeoBuilder {
  const b = new GeoBuilder();
  const hull = lin(0xc23a30), wood = lin(0xa98458);
  b.box(0, 0.2, 0, 1.3, 0.45, 3.8, hull);
  b.box(0, 0.46, 0, 1.1, 0.08, 3.4, wood);
  b.box(0, 0.52, 0.3, 1.2, 0.08, 0.3, wood);
  return b;
}

// ---------------------------------------------------------------- flags (vertex coloured cloth)

interface FlagDef {
  draw: (q: (x0: number, y0: number, x1: number, y1: number, c: RGB, lift: number) => void, W: number, H: number) => void;
}
const FLAGS: FlagDef[] = [
  // Finland
  { draw: (q, W, H) => { q(0, 0, W, H, lin(0xf7f7f4), 0); q(W * 0.2, 0, W * 0.38, H, lin(0x1f4f9c), 1); q(0, H * 0.36, W, H * 0.64, lin(0x1f4f9c), 1); } },
  // Sweden
  { draw: (q, W, H) => { q(0, 0, W, H, lin(0x1c5cab), 0); q(W * 0.2, 0, W * 0.38, H, lin(0xf2c230), 1); q(0, H * 0.36, W, H * 0.64, lin(0xf2c230), 1); } },
  // Norway
  { draw: (q, W, H) => { q(0, 0, W, H, lin(0xc8262c), 0); q(W * 0.17, 0, W * 0.41, H, lin(0xf5f5f0), 1); q(0, H * 0.3, W, H * 0.7, lin(0xf5f5f0), 1); q(W * 0.23, 0, W * 0.35, H, lin(0x1b3a7c), 2); q(0, H * 0.41, W, H * 0.59, lin(0x1b3a7c), 2); } },
  // Estonia
  { draw: (q, W, H) => { q(0, H * 0.66, W, H, lin(0x2f6fc0), 0); q(0, H * 0.33, W, H * 0.66, lin(0x1c1c1c), 0); q(0, 0, W, H * 0.33, lin(0xf4f4f0), 0); } },
  // Germany
  { draw: (q, W, H) => { q(0, H * 0.66, W, H, lin(0x1c1c1c), 0); q(0, H * 0.33, W, H * 0.66, lin(0xc8262c), 0); q(0, 0, W, H * 0.33, lin(0xf0c22e), 0); } },
  // France
  { draw: (q, W, H) => { q(0, 0, W / 3, H, lin(0x1f3f8f), 0); q(W / 3, 0, (2 * W) / 3, H, lin(0xf4f4f0), 0); q((2 * W) / 3, 0, W, H, lin(0xc8262c), 0); } },
  // Italy
  { draw: (q, W, H) => { q(0, 0, W / 3, H, lin(0x2a8a4a), 0); q(W / 3, 0, (2 * W) / 3, H, lin(0xf4f4f0), 0); q((2 * W) / 3, 0, W, H, lin(0xc8262c), 0); } },
  // Japan
  { draw: (q, W, H) => { q(0, 0, W, H, lin(0xf7f7f4), 0); q(W * 0.36, H * 0.22, W * 0.64, H * 0.78, lin(0xbc1c2c), 1); } },
  // Poland
  { draw: (q, W, H) => { q(0, H * 0.5, W, H, lin(0xf4f4f0), 0); q(0, 0, W, H * 0.5, lin(0xc8262c), 0); } },
  // Denmark
  { draw: (q, W, H) => { q(0, 0, W, H, lin(0xc8262c), 0); q(W * 0.2, 0, W * 0.36, H, lin(0xf4f4f0), 1); q(0, H * 0.38, W, H * 0.62, lin(0xf4f4f0), 1); } },
  // Switzerland
  { draw: (q, W, H) => { q(0, 0, W, H, lin(0xd0262c), 0); q(W * 0.42, H * 0.2, W * 0.58, H * 0.8, lin(0xf7f7f4), 1); q(W * 0.26, H * 0.4, W * 0.74, H * 0.6, lin(0xf7f7f4), 1); } },
];
const FLAG_WEIGHTS = [0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10];

/** sign atlas: rows 0-1 countdown boards (yellow / blue), row 2 chevrons + jump warning, row 3 banners */
function signAtlas(): THREE.CanvasTexture {
  return canvasTexture(2048, 1024, (ctx) => {
    const font = (px: number): string => `bold ${px}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const numbers = [45, 40, 35, 30, 25, 20, 15, 10, 5];
    for (let row = 0; row < 2; row++) {
      const cw = 2048 / 9;
      numbers.forEach((n, k) => {
        const x0 = k * cw;
        const y0 = row * 256;
        ctx.fillStyle = row === 0 ? '#f2c81e' : '#1f4fb0';
        ctx.fillRect(x0, y0, cw, 256);
        ctx.strokeStyle = row === 0 ? '#14161a' : '#f4f4f0';
        ctx.lineWidth = 10;
        ctx.strokeRect(x0 + 12, y0 + 12, cw - 24, 232);
        ctx.fillStyle = row === 0 ? '#14161a' : '#f4f4f0';
        ctx.font = font(150);
        ctx.fillText(String(n), x0 + cw / 2, y0 + 138);
      });
    }
    // chevrons
    for (let k = 0; k < 2; k++) {
      const x0 = k * 256;
      const y0 = 512;
      ctx.fillStyle = '#f2c81e';
      ctx.fillRect(x0, y0, 256, 256);
      ctx.strokeStyle = '#14161a';
      ctx.lineWidth = 10;
      ctx.strokeRect(x0 + 10, y0 + 10, 236, 236);
      ctx.fillStyle = '#14161a';
      for (const off of [0, 84]) {
        const dir = k === 0 ? -1 : 1;
        const cx = x0 + 128 + dir * (42 - off) * -1;
        ctx.beginPath();
        ctx.moveTo(cx + dir * 44, y0 + 44);
        ctx.lineTo(cx - dir * 22, y0 + 128);
        ctx.lineTo(cx + dir * 44, y0 + 212);
        ctx.lineTo(cx + dir * 6, y0 + 212);
        ctx.lineTo(cx - dir * 62, y0 + 128);
        ctx.lineTo(cx + dir * 6, y0 + 44);
        ctx.closePath();
        ctx.fill();
      }
    }
    // jump warning
    {
      const x0 = 512;
      const y0 = 512;
      ctx.fillStyle = '#f2c81e';
      ctx.fillRect(x0, y0, 256, 256);
      ctx.strokeStyle = '#14161a';
      ctx.lineWidth = 10;
      ctx.strokeRect(x0 + 10, y0 + 10, 236, 236);
      ctx.fillStyle = '#c8262c';
      ctx.beginPath();
      ctx.moveTo(x0 + 128, y0 + 30);
      ctx.lineTo(x0 + 204, y0 + 150);
      ctx.lineTo(x0 + 52, y0 + 150);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f4f4f0';
      ctx.font = font(86);
      ctx.fillText('!', x0 + 128, y0 + 108);
      ctx.fillStyle = '#14161a';
      ctx.font = font(58);
      ctx.fillText('JUMP', x0 + 128, y0 + 202);
    }
    // banners
    const banner = (x0: number, text: string): void => {
      ctx.fillStyle = '#1c2f6b';
      ctx.fillRect(x0, 768, 1024, 256);
      ctx.fillStyle = '#f2c81e';
      ctx.fillRect(x0, 768, 1024, 18);
      ctx.fillRect(x0, 1006, 1024, 18);
      ctx.fillStyle = '#f4f4f0';
      ctx.font = font(text.length > 6 ? 132 : 170);
      ctx.fillText(text, x0 + 512, 896);
    };
    banner(0, 'STAGE FINISH');
    banner(1024, 'START');
    // Mid-stage transition banner (row 2, right half: u = 0.5..1.0, v = 0.25..0.5)
    ctx.fillStyle = '#1b356e';
    ctx.fillRect(1024, 512, 1024, 256);
    ctx.fillStyle = '#f2c81e';
    ctx.fillRect(1024, 512, 1024, 18);
    ctx.fillRect(1024, 750, 1024, 18);
    ctx.fillStyle = '#f4f4f0';
    ctx.font = font(96);
    ctx.fillText('OUNIN × STYLIZED', 1536, 642);
  }, false, true);
}

export function buildProps(
  stage: Stage,
  group: THREE.Group,
  time: { value: number },
  colliders?: ColliderWorld,
): { update(cam: THREE.Vector3): void; setSnow(on: boolean): void; disposeExtra(): void } {
  const rnd = mulberry32(stage.seed + 99);
  const stat = new GeoBuilder();
  const wires = new GeoBuilder();
  const P = { x: 0, y: 0, z: 0 };
  const F = { x: 0, y: 0, z: 0, tx: 1, tz: 0, nx: 0, nz: -1, kappa: 0, half: 3, open: 0, bank: 0, grade: 0, phase: 0 };
  const wood = lin(0xa98458), woodDark = lin(0x7b5f40);
  const tapeRed = lin(0xd8342c), tapeWhite = lin(0xf4f1ea);
  const cloth = { pos: [] as number[], col: [] as number[], uv: [] as number[] };
  const tapeBuf = { pos: [] as number[], col: [] as number[] };

  const tapeE = (z: CrowdZone, hw: number): number => z.bankFrom - hw + 1.9;

  // ---- spectators, tape, barriers, flags
  const people: number[][][] = stage.zones.map(() => PAIRED_CROWD_ROSTER.map(() => []));
  const jumpMediaSpots: number[] = [];
  const zoneCenters: { x: number; z: number }[] = [];
  const bales = bale();
  const post = new GeoBuilder();
  post.box(0, 0.55, 0, 0.09, 1.1, 0.09, woodDark);
  const plank = new GeoBuilder();
  const paint = lin(0xf0ede4);
  plank.box(0, 0.5, 0, 2.3, 0.2, 0.05, paint);
  plank.box(0, 0.9, 0, 2.3, 0.2, 0.05, paint);

  stage.zones.forEach((z, zi) => {
    const sides = z.side === 0 ? [1, -1] : [z.side];
    const mid = (z.s0 + z.s1) / 2;
    stage.pointAt(mid, 0, P);
    zoneCenters.push({ x: P.x, z: P.z });
    for (const side of sides) {
      // safety tape + stakes
      const pts: number[][] = [];
      for (let s = z.s0 - 6; s <= z.s1 + 6; s += 1) {
        stage.frameAt(s, F);
        const d = side * (F.half + tapeE(z, F.half));
        const x = F.x + F.nx * d;
        const zz = F.z + F.nz * d;
        pts.push([x, stage.heightAt(x, zz) + 0.95, zz]);
        if (Math.round(s) % 4 === 0) append(stat, post, x, stage.heightAt(x, zz), zz, 0);
      }
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const c = k % 2 === 0 ? tapeRed : tapeWhite;
        const top = 0.045;
        tapeBuf.pos.push(a[0], a[1] - top, a[2], b[0], b[1] - top, b[2], b[0], b[1] + top, b[2], a[0], a[1] - top, a[2], b[0], b[1] + top, b[2], a[0], a[1] + top, a[2]);
        for (let q = 0; q < 6; q++) tapeBuf.col.push(c[0], c[1], c[2]);
      }
      // wooden barriers in front of the bigger crowds
      if (z.rows >= 5) {
        for (let s = z.s0; s < z.s1; s += 2.45) {
          stage.frameAt(s + 1.2, F);
          const d = side * (F.half + tapeE(z, F.half) - 0.7);
          const x = F.x + F.nx * d;
          const zz = F.z + F.nz * d;
          append(stat, plank, x, stage.heightAt(x, zz), zz, Math.atan2(-F.tz, F.tx));
        }
      }
      // crowd rows
      for (let row = 0; row < z.rows; row++) {
        for (let s = z.s0 + rnd() * 0.6; s < z.s1; s += z.spacing * (0.85 + rnd() * 0.55)) {
          const endFade = Math.min(1, (s - z.s0) / 16, (z.s1 - s) / 16);
          if (rnd() > 0.92 * endFade + 0.04) continue;
          stage.frameAt(s, F);
          const d = side * (F.half + tapeE(z, F.half) + 0.5 + row * z.spacing + (rnd() - 0.5) * 0.25);
          const x = F.x + F.nx * d + F.tx * (rnd() - 0.5) * 0.3;
          const zz = F.z + F.nz * d + F.tz * (rnd() - 0.5) * 0.3;
          const y = stage.heightAt(x, zz);
          const rot = Math.atan2(-side * F.nx, -side * F.nz) + (rnd() - 0.5) * 0.6;
          const sc = 0.92 + rnd() * 0.16;
          const slotIdx = Math.floor(rnd() * PAIRED_CROWD_ROSTER.length);
          people[zi][slotIdx].push(x, y, zz, rot, sc);
        }
      }
      // flags among the crowd
      const flagCount = Math.max(2, Math.round((z.s1 - z.s0) / 17));
      for (let f = 0; f < flagCount; f++) {
        const s = lerp(z.s0 + 4, z.s1 - 4, (f + rnd() * 0.8) / flagCount);
        stage.frameAt(s, F);
        const d = side * (F.half + tapeE(z, F.half) + 0.6 + rnd() * z.rows * z.spacing);
        const x = F.x + F.nx * d;
        const zz = F.z + F.nz * d;
        const y = stage.heightAt(x, zz);
        const ph = 5.2 + rnd() * 2.2;
        const def = FLAGS[FLAG_WEIGHTS[Math.floor(rnd() * FLAG_WEIGHTS.length)]];
        const W = 1.75, H = 1.1;
        const rot = rnd() * Math.PI * 2;
        const cr = Math.cos(rot), sr = Math.sin(rot);
        const pole = new GeoBuilder();
        pole.cyl(0, 0, 0, ph, 0.045, 0.03, 5, lin(0xdcdcdc), lin(0xf2f2f2));
        append(stat, pole, x, y, zz, 0);
        const q = (x0: number, y0: number, x1: number, y1: number, c: RGB, lift: number): void => {
          const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]];
          for (const [cx, cy] of corners) {
            const lx = 0.06 + cx + lift * 0.012;
            const lz = lift * 0.012;
            cloth.pos.push(x + lx * cr + lz * sr, y + ph - H - 0.1 + cy, zz - lx * sr + lz * cr);
            cloth.col.push(c[0], c[1], c[2]);
            cloth.uv.push(cx / W, cy / H);
          }
        };
        def.draw(q, W, H);
      }
      // camper vans and colourful dome tents in the field behind the crowd
      if (z.rows >= 3) {
        for (let k = 0; k < 3; k++) {
          stage.frameAt(lerp(z.s0 - 10, z.s1 + 10, rnd()), F);
          const d = side * (F.half + tapeE(z, F.half) + z.rows * z.spacing + 6 + rnd() * 10);
          const x = F.x + F.nx * d, zz = F.z + F.nz * d;
          if (stage.forestMask(x, zz) > 0.3) continue;
          append(stat, camper([0xf2f0ea, 0xe8e6e0, 0xdfe6ee][k]), x, stage.heightAt(x, zz) - 0.05, zz, rnd() * Math.PI * 2);
        }
        const tentCols = [0x3f6fb5, 0x8a94a0, 0xd9822b, 0x4f8f5a, 0xb8483c, 0x6a5fb0];
        for (let k = 0; k < 6; k++) {
          stage.frameAt(lerp(z.s0 - 20, z.s1 + 20, rnd()), F);
          const d = side * (F.half + tapeE(z, F.half) + z.rows * z.spacing + 4 + rnd() * 22);
          const x = F.x + F.nx * d, zz = F.z + F.nz * d;
          if (stage.forestMask(x, zz) > 0.3) continue;
          append(stat, k === 0 ? ridgeTent() : domeTent(tentCols[k]), x, stage.heightAt(x, zz) - 0.03, zz, rnd() * Math.PI * 2);
        }
      }
    }
    // hay bales on the inside of tight spectator corners
    for (let s = z.s0; s < z.s1; s += 9) {
      stage.frameAt(s, F);
      if (Math.abs(F.kappa) < 1 / 90) continue;
      const inside = F.kappa > 0 ? 1 : -1;
      if (z.side !== 0 && z.side === inside) continue;
      const d = inside * (F.half + 1.3);
      const x = F.x + F.nx * d;
      const zz = F.z + F.nz * d;
      append(stat, bales, x, stage.heightAt(x, zz) - 0.05, zz, Math.atan2(-F.tz, F.tx) + (rnd() - 0.5) * 0.3);
      if (colliders) colliders.addCircle(x, zz, 0.75);
    }
  });

  // ---- rural fences along open sections
  const fence = (sA: number, sB: number, side: number, e: number): void => {
    let prev: number[] | null = null;
    for (let s = sA; s <= sB; s += 3) {
      stage.frameAt(s, F);
      if (stage.open[Math.floor(stage.wrapS(s)) % stage.n] < 0.75) {
        prev = null;
        continue;
      }
      const d = side * (F.half + e);
      const x = F.x + F.nx * d;
      const zz = F.z + F.nz * d;
      const y = stage.heightAt(x, zz);
      append(stat, post, x, y - 0.1, zz, Math.atan2(-F.tz, F.tx));
      if (prev) {
        const dx = x - prev[0], dz = zz - prev[2];
        if (dx * dx + dz * dz < 16) {
          beam(stat, prev[0], prev[1] + 0.4, prev[2], x, y + 0.4, zz, 0.05, 0.1, wood);
          beam(stat, prev[0], prev[1] + 0.85, prev[2], x, y + 0.85, zz, 0.05, 0.1, wood);
          if (colliders) colliders.addSegment(prev[0], prev[2], x, zz, 0.18);
        }
      }
      prev = [x, y, zz];
    }
  };
  fence(stage.phaseStart[1] + 120, stage.phaseStart[1] + 760, -1, 6.2);
  fence(stage.phaseStart[4] + 10, stage.phaseStart[4] + 210, 1, 6.2);
  fence(stage.phaseStart[4] + 430, stage.phaseStart[4] + 760, 1, 6.2);
  fence(stage.phaseStart[5] + 60, stage.phaseStart[5] + 330, -1, 6.5);
  fence(stage.phaseStart[3] + 60, stage.phaseStart[3] + 330, 1, 6.5);

  // ---- utility poles with wires (and orange rally netting + photographers on combined Picture-1 stage)
  {
    const pole = new GeoBuilder();
    pole.cyl(0, 0, -0.6, 8.6, 0.14, 0.1, 6, woodDark, wood);
    pole.box(0, 8.0, 0, 1.9, 0.12, 0.12, woodDark);
    const insulCol = lin(0xf2f4f7);
    pole.box(-0.78, 8.12, 0, 0.1, 0.14, 0.1, insulCol);
    pole.box(0.78, 8.12, 0, 0.1, 0.14, 0.1, insulCol);
    const wireCol = lin(0x2a2d32);
    const addPoleLine = (sA: number, sB: number, side: number, offsetOut: number, requireOpen: boolean): void => {
      let prev: number[] | null = null;
      for (let s = sA; s < sB; s += 54) {
        stage.frameAt(s, F);
        if (requireOpen && stage.open[Math.floor(stage.wrapS(s)) % stage.n] < 0.72) {
          prev = null;
          continue;
        }
        const d = side * (F.half + offsetOut);
        const x = F.x + F.nx * d;
        const zz = F.z + F.nz * d;
        const y = stage.heightAt(x, zz);
        append(stat, pole, x, y, zz, Math.atan2(-F.tz, F.tx));
        if (colliders) colliders.addCircle(x, zz, 0.25);
        if (prev) {
          const dx = x - prev[0], dz = zz - prev[2], dy = y - prev[1];
          for (const off of [-0.78, 0.78]) {
            const ox = F.nx * off;
            const oz = F.nz * off;
            const segs = 5;
            for (let k = 0; k < segs; k++) {
              const t0 = k / segs, t1 = (k + 1) / segs;
              const sag0 = -1.45 * 4 * t0 * (1 - t0), sag1 = -1.45 * 4 * t1 * (1 - t1);
              const ax = prev[0] + ox + dx * t0, az = prev[2] + oz + dz * t0, ay = prev[1] + 8.12 + dy * t0 + sag0;
              const bx = prev[0] + ox + dx * t1, bz = prev[2] + oz + dz * t1, by = prev[1] + 8.12 + dy * t1 + sag1;
              beam(wires, ax, ay, az, bx, by, bz, 0.03, 0.03, wireCol);
            }
          }
        }
        prev = [x, y, zz];
      }
    };
    addPoleLine(stage.phaseStart[1] + 40, stage.phaseEnd[1] - 50, 1, 9.5, true);
    if (stage.variant === 'combined') {
      if (stage.tagS.pic1Straight !== undefined) {
        addPoleLine(stage.tagS.pic1Straight - 80, stage.tagS.pic1Straight + stage.tagLen.pic1Straight + 90, -1, 10.2, false);
      }
      addPoleLine(stage.phaseStart[3] + 25, stage.phaseEnd[3] - 40, 1, 9.5, false);
      addPoleLine(stage.tagS.spec0 + 20, stage.tagS.spec3 + stage.tagLen.spec3 - 20, 1, 10.0, true);

      // Picture-1 orange safety netting along jump embankments
      const netCol = lin(0xf26318);
      const netDark = lin(0xd6480c);
      const addOrangeNet = (sA: number, sB: number, side: number, eOff: number): void => {
        let prevNet: number[] | null = null;
        for (let s = sA; s <= sB; s += 3.2) {
          stage.frameAt(s, F);
          const d = side * (F.half + eOff);
          const x = F.x + F.nx * d;
          const zz = F.z + F.nz * d;
          const y = stage.heightAt(x, zz);
          append(stat, post, x, y, zz, 0);
          if (prevNet) {
            const dx = x - prevNet[0], dz = zz - prevNet[2];
            if (dx * dx + dz * dz < 16) {
              beam(stat, prevNet[0], prevNet[1] + 0.38, prevNet[2], x, y + 0.38, zz, 0.04, 0.22, netDark);
              beam(stat, prevNet[0], prevNet[1] + 0.78, prevNet[2], x, y + 0.78, zz, 0.04, 0.24, netCol);
            }
          }
          prevNet = [x, y, zz];
        }
      };
      if (stage.tagS.pic1Straight !== undefined) {
        addOrangeNet(stage.tagS.pic1Straight + 15, stage.tagS.pic1Straight + stage.tagLen.pic1Straight - 15, 1, 6.8);
        addOrangeNet(stage.tagS.pic1Straight + 15, stage.tagS.pic1Straight + stage.tagLen.pic1Straight - 15, -1, 6.8);
      }
      const oJump = stage.crests.find((c) => c.name === 'Ouninpohja Jump');
      if (oJump) {
        addOrangeNet(oJump.s - 65, oJump.s + 85, 1, 7.0);
        addOrangeNet(oJump.s - 65, oJump.s + 85, -1, 7.0);
      }

      // PeopleAssets photographers beside hero jumps
      const photogSpots: number[] = [];
      if (stage.tagS.pic1Straight !== undefined) {
        const p1j = stage.crests.find((c) => c.name === 'Picture-1 Big Jump');
        if (p1j) {
          for (let k = 0; k < 10; k++) photogSpots.push(p1j.s + 18 + k * 5.2);
        }
      }
      if (oJump) {
        for (let k = 0; k < 8; k++) photogSpots.push(oJump.s + 22 + k * 5.6);
      }
      photogSpots.forEach((ps, idx) => {
        const side = idx % 2 === 0 ? 1 : -1;
        stage.frameAt(ps, F);
        const d = side * (F.half + 5.2 + (idx % 3) * 0.8);
        const x = F.x + F.nx * d, zz = F.z + F.nz * d;
        const y = stage.heightAt(x, zz);
        const rot = Math.atan2(-side * F.nx, -side * F.nz) + (rnd() - 0.5) * 0.3;
        jumpMediaSpots.push(x, y, zz, rot, 0.96);
      });
    }
  }

  // ---- farm buildings
  const place = (b: GeoBuilder, s: number, d: number, faceRoad = true, scale = 1, colR = 0): void => {
    stage.frameAt(s, F);
    const x = F.x + F.nx * d;
    const zz = F.z + F.nz * d;
    const y = stage.heightAt(x, zz);
    const rot = faceRoad ? Math.atan2(-Math.sign(d) * F.nx, -Math.sign(d) * F.nz) + (rnd() - 0.5) * 0.5 : rnd() * 6.28;
    append(stat, b, x, y, zz, rot, scale);
    if (colliders && colR > 0) colliders.addCircle(x, zz, colR * scale);
  };
  const bigCrest = stage.crests.find((c) => c.name === 'Ouninpohja Jump') ?? stage.crests.find((c) => c.kind === 'big')!;
  const houseYellow = house(0xd9b24e, 0x4a4f57, 9.5, 4.4, 7), houseWhite = house(0xeeeae0, 0x7a3b2e, 10, 4.6, 7.2), houseRed = house(0x93342a, 0x3c4046, 8.5, 4.2, 6.6);
  place(houseYellow, bigCrest.s - 55, -52, true, 1, 4.8);
  place(barn(), bigCrest.s - 30, -78, true, 1, 6.5);
  place(houseWhite, stage.phaseStart[1] + 420, 62, true, 1, 5.0);
  place(barn(), stage.phaseStart[1] + 470, 84, true, 1, 6.5);
  place(shed(0x8e2f24), stage.phaseStart[1] + 395, 74, true, 1, 2.2);
  place(houseRed, stage.phaseStart[4] + 70, -58, true, 1, 4.4);
  place(barn(), stage.phaseStart[4] + 330, 70, true, 1, 6.5);
  place(tent(), stage.tagS.specR - 45, -(3.7 + 26), true, 1, 4.2);
  place(platform(), stage.tagS.specR + 30, 3.7 + 21, true, 1, 2.6);
  place(houseWhite, stage.phaseStart[5] + 520, 66, true, 1, 5.0);
  place(shed(0x8a8478), stage.phaseStart[5] + 560, 80, true, 1, 2.2);
  place(barn(), stage.phaseStart[5] + 1010, -72, true, 1, 6.5);
  place(houseYellow, stage.phaseStart[5] + 1060, -52, true, 1, 4.8);
  place(tent(), bigCrest.s + 40, 3.9 + 34, true, 1, 4.2);
  place(houseYellow, stage.crests[0].s - 28, 40, true, 1, 4.8);
  place(ridgeTent(), stage.crests[0].s + 30, 34, true, 1, 2.4);
  place(barn(), stage.tagS.specR - 12, 3.7 + 44, true, 1, 6.5);
  place(tent(), stage.tagS.specR + 52, 3.7 + 30, true, 1, 4.2);
  if (stage.variant === 'combined' && stage.tagS.pic1Straight !== undefined) {
    const p1s = stage.tagS.pic1Straight;
    place(houseYellow, p1s + 85, -48, true, 1, 4.8);
    place(barn(), p1s + 125, -70, true, 1, 6.5);
    place(platform(), p1s + 150, 26, true, 1, 2.6);
    place(tent(), p1s + 195, -36, true, 1, 4.2);
    place(domeTent(0xd9822b), p1s + 240, 32, true, 1, 1.8);
    place(domeTent(0x3f6fb5), p1s + 248, 35, true, 1, 1.8);
  }

  // ---- spectator junction: hay bales and a signpost on the inside of the bend
  {
    for (let k = 0; k < 3; k++) {
      stage.frameAt(stage.tagS.specR + 16 + k * 2.1, F);
      const d = -(F.half + 1.5 + (k === 1 ? 0.5 : 0));
      const x = F.x + F.nx * d, zz = F.z + F.nz * d;
      append(stat, bales, x, stage.heightAt(x, zz) - 0.05, zz, Math.atan2(-F.tz, F.tx) + Math.PI / 2);
      if (colliders) colliders.addCircle(x, zz, 0.75);
    }
    const postSign = new GeoBuilder();
    postSign.box(0, 1.0, 0, 0.07, 2.0, 0.07, lin(0x8a8f96));
    postSign.box(0, 1.75, 0.04, 0.95, 0.5, 0.04, lin(0xf4f2ec));
    postSign.box(0, 1.75, 0.065, 0.7, 0.09, 0.02, lin(0x1c1c1c));
    stage.frameAt(stage.tagS.specR + 24, F);
    const d = -(F.half + 3.2);
    const x = F.x + F.nx * d, zz = F.z + F.nz * d;
    append(stat, postSign, x, stage.heightAt(x, zz), zz, Math.atan2(-F.nx, -F.nz));
  }

  // ---- signage: countdown boards, corner chevrons, jump warnings, start and finish arches
  const signs = { pos: [] as number[], uv: [] as number[] };
  const signQuad = (cx: number, cy: number, cz: number, w: number, h: number, rot: number, u0: number, v0: number, u1: number, v1: number): void => {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const corner = (lx: number, ly: number, u: number, v: number): void => {
      signs.pos.push(cx + lx * c, cy + ly, cz - lx * s);
      signs.uv.push(u, v);
    };
    corner(-w / 2, 0, u0, v0);
    corner(w / 2, 0, u1, v0);
    corner(w / 2, h, u1, v1);
    corner(-w / 2, 0, u0, v0);
    corner(w / 2, h, u1, v1);
    corner(-w / 2, h, u0, v1);
  };
  const cell = (col: number, row: number): [number, number, number, number] => [col / 9, 1 - (row + 1) / 4, (col + 1) / 9, 1 - row / 4];
  const stake = new GeoBuilder();
  stake.box(-0.3, 0.35, -0.04, 0.06, 0.7, 0.06, woodDark);
  stake.box(0.3, 0.35, -0.04, 0.06, 0.7, 0.06, woodDark);
  const boardAt = (s: number, side: number, e: number, uv: [number, number, number, number], size = 0.9): void => {
    stage.frameAt(s, F);
    const d = side * (F.half + e);
    const x = F.x + F.nx * d;
    const zz = F.z + F.nz * d;
    const y = stage.heightAt(x, zz);
    const rot = Math.atan2(F.nz, -F.nx);
    append(stat, stake, x, y, zz, rot);
    signQuad(x, y + 0.3, zz, size, size, rot, uv[0], uv[1], uv[2], uv[3]);
  };
  const sFin = bigCrest.s + 150;
  [45, 40, 35, 30, 25, 20, 15, 10, 5].forEach((dist, k) => {
    boardAt(sFin - dist, k % 2 === 0 ? 1 : -1, 1.0, cell(k, k % 2));
  });
  for (let s = 0; s < stage.n; s += 16) {
    const k = stage.kappa[s];
    if (Math.abs(k) < 1 / 70) continue;
    boardAt(s, k > 0 ? -1 : 1, 3.2, k > 0 ? cell(0, 2) : cell(1, 2), 1.15);
  }
  for (const c of stage.crests) {
    if (c.kind !== 'big' && c.kind !== 'medium') continue;
    for (const back of [130, 60]) boardAt(c.s - back, -1, 1.3, cell(2, 2), 1.05);
  }
  // inflatable arches over the road
  const arch = (s: number, uv: [number, number, number, number]): void => {
    stage.frameAt(s, F);
    const y = stage.heightAt(F.x, F.z);
    const span = F.half + 2.5;
    const a = new GeoBuilder();
    const navy = lin(0x1c2f6b), yellow = lin(0xf2c81e), white = lin(0xf4f2ec);
    for (const sx of [-1, 1]) {
      a.box(sx * span, 2.7, 0, 0.95, 5.4, 0.95, navy);
      a.box(sx * span, 0.45, 0, 1.06, 0.9, 1.06, yellow);
      a.box(sx * span, 5.2, 0, 1.06, 0.25, 1.06, white);
      if (colliders) colliders.addCircle(F.x + F.nx * sx * span, F.z + F.nz * sx * span, 0.65);
    }
    a.box(0, 5.95, 0, span * 2 + 0.95, 1.3, 0.95, navy);
    append(stat, a, F.x, y, F.z, Math.atan2(-F.nz, F.nx));
    const w = span * 2 - 1.1;
    signQuad(F.x - F.tx * 0.49, y + 5.38, F.z - F.tz * 0.49, w, 1.15, Math.atan2(F.nz, -F.nx), uv[0], uv[1], uv[2], uv[3]);
    signQuad(F.x + F.tx * 0.49, y + 5.38, F.z + F.tz * 0.49, w, 1.15, Math.atan2(-F.nz, F.nx), uv[0], uv[1], uv[2], uv[3]);
  };
  arch(sFin, [0, 0, 0.5, 0.25]);
  arch(stage.startS + 6, [0.5, 0, 1, 0.25]);
  if (stage.variant === 'combined') {
    arch(stage.phaseStart[3] + 18, [0.5, 0.25, 1, 0.5]);
    const p1j = stage.crests.find((c) => c.name === 'Picture-1 Big Jump');
    if (p1j) {
      [45, 40, 35, 30, 25, 20, 15, 10, 5].forEach((dist, k) => {
        boardAt(p1j.s + 140 - dist, k % 2 === 0 ? 1 : -1, 1.0, cell(k, k % 2));
      });
    }
  }

  // ---- wildlife, lake dressing and distant landmarks
  const hares = new GeoBuilder();
  const animal = (b: GeoBuilder, s: number, d: number, turn: number, into: GeoBuilder = stat): void => {
    stage.frameAt(s, F);
    const x = F.x + F.nx * d;
    const zz = F.z + F.nz * d;
    append(into, b, x, stage.heightAt(x, zz) - 0.03, zz, Math.atan2(F.tx, F.tz) + turn);
  };
  const P4 = stage.phaseStart[4];
  const P5 = stage.phaseStart[5];
  for (const [s, d] of [[560, -48], [P4 + 150, 74], [P5 + 420, -62], [P5 + 1150, 80]] as [number, number][]) animal(moose(), s, d, d > 0 ? -1.9 : 1.9);
  for (const [s, d] of [[1050, 62], [1085, 78], [1110, 58], [P5 + 880, -70], [P5 + 905, -84]] as [number, number][]) animal(deer(), s, d, rnd() * 6.28);
  for (const [s, d] of [[P4 + 400, -95], [P4 + 425, -108], [P4 + 445, -88]] as [number, number][]) animal(crane(), s, d, rnd() * 6.28);
  for (const [s, d] of [[150, -10], [5330, 11]] as [number, number][]) animal(fox(), s, d, d > 0 ? -1.6 : 1.6);
  for (const [s, d] of [[640, -17], [1250, 19], [P4 + 60, -21], [P5 + 200, 23]] as [number, number][]) animal(hare(), s, d, rnd() * 6.28, hares);
  {
    const Lk = stage.lake;
    for (let k = 0; k < 7; k++) {
      const a = rnd() * 6.28;
      const r = 0.25 + rnd() * 0.45;
      append(stat, swan(), Lk.x + Math.cos(a) * Lk.rx * r, Lk.level - 0.07, Lk.z + Math.sin(a) * Lk.rz * r, rnd() * 6.28);
    }
    const q = stage.nearest(Lk.x, Lk.z);
    const i = q.i;
    const sgn = q.d >= 0 ? -1 : 1;
    const dx = stage.nx[i] * sgn, dz = stage.nz[i] * sgn;
    let r = 1.15;
    while (r > 0.6 && stage.heightAt(Lk.x + dx * Lk.rx * r, Lk.z + dz * Lk.rz * r) > Lk.level + 0.05) r -= 0.02;
    const sx = Lk.x + dx * Lk.rx * r, sz = Lk.z + dz * Lk.rz * r;
    append(stat, pier(), sx - dx * 4, Lk.level + 0.3, sz - dz * 4, Math.atan2(-dx, -dz));
    append(stat, boat(), sx - dx * 10 - dz * 2.6, Lk.level - 0.08, sz - dz * 10 + dx * 2.6, Math.atan2(-dx, -dz) + 0.4);
  }
  place(church(), 900, -430, false, 1.4);
  place(waterTower(), P4 + 520, 400, false, 1.2);

  // a flock of crisp white cranes circling over the lake
  const flockGeo = new GeoBuilder();
  {
    const whiteBody = lin(0xf9fafc);
    const wingTip = lin(0xe8eef6);
    for (let k = 0; k < 9; k++) {
      const row = Math.ceil(k / 2);
      const x = (k % 2 === 0 ? 1 : -1) * row * 2.6;
      const z = -row * 2.2;
      const y = row * 0.15;
      flockGeo.tri(x - 1.25, y + 0.34, z, x, y, z + 0.36, x, y, z - 0.36, wingTip, whiteBody, whiteBody);
      flockGeo.tri(x, y, z + 0.36, x + 1.25, y + 0.34, z, x, y, z - 0.36, whiteBody, wingTip, whiteBody);
    }
  }
  const flock = new THREE.Mesh(flockGeo.build(), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  flock.frustumCulled = false;
  group.add(flock);

  const hareMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  hareMat.color.set(0x9a7a56);
  addSnow(hareMat, 1);
  const hareMesh = new THREE.Mesh(hares.build(), hareMat);
  hareMesh.castShadow = true;
  hareMesh.frustumCulled = false;
  group.add(hareMesh);

  // ---- meshes
  const signGeo = new THREE.BufferGeometry();
  signGeo.setAttribute('position', new THREE.Float32BufferAttribute(signs.pos, 3));
  signGeo.setAttribute('uv', new THREE.Float32BufferAttribute(signs.uv, 2));
  signGeo.computeVertexNormals();
  const signMesh = new THREE.Mesh(signGeo, new THREE.MeshLambertMaterial({ map: signAtlas(), side: THREE.DoubleSide }));
  signMesh.frustumCulled = false;
  signMesh.receiveShadow = true;
  group.add(signMesh);

  const statMesh = new THREE.Mesh(stat.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  addSnow(statMesh.material as THREE.MeshLambertMaterial, 1);
  statMesh.castShadow = true;
  statMesh.receiveShadow = true;
  statMesh.frustumCulled = false;
  group.add(statMesh);

  const wireMesh = new THREE.Mesh(wires.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  wireMesh.frustumCulled = false;
  group.add(wireMesh);

  const tapeGeo = new THREE.BufferGeometry();
  tapeGeo.setAttribute('position', new THREE.Float32BufferAttribute(tapeBuf.pos, 3));
  tapeGeo.setAttribute('color', new THREE.Float32BufferAttribute(tapeBuf.col, 3));
  tapeGeo.computeVertexNormals();
  const tapeMesh = new THREE.Mesh(tapeGeo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  tapeMesh.frustumCulled = false;
  group.add(tapeMesh);

  const clothGeo = new THREE.BufferGeometry();
  clothGeo.setAttribute('position', new THREE.Float32BufferAttribute(cloth.pos, 3));
  clothGeo.setAttribute('color', new THREE.Float32BufferAttribute(cloth.col, 3));
  clothGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cloth.uv, 2));
  clothGeo.computeVertexNormals();
  const clothMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  clothMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader =
      'uniform float uTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float fw = sin(uTime * 5.5 + position.x * 0.9 + position.z * 0.7 + uv.x * 5.0) * 0.16 * uv.x;
        transformed += normal * fw;
        transformed.y += sin(uTime * 4.1 + position.x * 1.3 + uv.x * 3.0) * 0.05 * uv.x;`,
      );
  };
  clothMat.customProgramCacheKey = () => 'flag';
  const clothMesh = new THREE.Mesh(clothGeo, clothMat);
  clothMesh.frustumCulled = false;
  group.add(clothMesh);

  const pairedGeos = PAIRED_CROWD_ROSTER.map(([normalId, snowId]) => ({
    normalGeo: getBakedSpectator(normalId, { pose: 'ref' }).geo,
    winterGeo: getBakedSpectator(snowId, { pose: 'ref' }).geo,
  }));
  const personMat = getBakedSpectatorMaterial(time, 0.048);
  const crowdMeshes: { mesh: THREE.InstancedMesh; c: { x: number; z: number }; slotIdx: number }[] = [];
  const m4 = new THREE.Matrix4();
  const sVec = new THREE.Vector3();

  stage.zones.forEach((_z, zi) => {
    for (let slotIdx = 0; slotIdx < pairedGeos.length; slotIdx++) {
      const arr = people[zi][slotIdx];
      if (!arr.length) continue;
      const count = arr.length / 5;
      const mesh = new THREE.InstancedMesh(pairedGeos[slotIdx].normalGeo, personMat, count);
      for (let k = 0; k < arr.length; k += 5) {
        const idx = k / 5;
        m4.makeRotationY(arr[k + 3]);
        m4.scale(sVec.setScalar(arr[k + 4]));
        m4.setPosition(arr[k], arr[k + 1], arr[k + 2]);
        mesh.setMatrixAt(idx, m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      crowdMeshes.push({ mesh, c: zoneCenters[zi], slotIdx });
    }
  });

  if (jumpMediaSpots.length > 0) {
    const mCount = jumpMediaSpots.length / 5;
    const mediaGeo = getBakedSpectator(MEDIA_FAN_IDS[0], { pose: 'ref' }).geo;
    const mediaMesh = new THREE.InstancedMesh(mediaGeo, personMat, mCount);
    for (let k = 0; k < jumpMediaSpots.length; k += 5) {
      m4.makeRotationY(jumpMediaSpots[k + 3]);
      m4.scale(sVec.setScalar(jumpMediaSpots[k + 4]));
      m4.setPosition(jumpMediaSpots[k], jumpMediaSpots[k + 1], jumpMediaSpots[k + 2]);
      mediaMesh.setMatrixAt(k / 5, m4);
    }
    mediaMesh.instanceMatrix.needsUpdate = true;
    mediaMesh.computeBoundingSphere();
    mediaMesh.castShadow = true;
    mediaMesh.receiveShadow = true;
    group.add(mediaMesh);
  }

  return {
    setSnow(on: boolean) {
      for (const c of crowdMeshes) {
        c.mesh.geometry = on ? pairedGeos[c.slotIdx].winterGeo : pairedGeos[c.slotIdx].normalGeo;
      }
      hareMat.color.set(on ? 0xf4f4f0 : 0x9a7a56);
    },
    update(cam: THREE.Vector3) {
      for (const c of crowdMeshes) {
        const dx = c.c.x - cam.x;
        const dz = c.c.z - cam.z;
        c.mesh.visible = dx * dx + dz * dz < 560 * 560;
      }
      const a = time.value * 0.05;
      flock.position.set(stage.lake.x + Math.cos(a) * 260, stage.lake.level + 95, stage.lake.z + Math.sin(a) * 260);
      flock.rotation.y = -a;
    },
    disposeExtra() {
      // Baked PeopleAssets geometries are shared & cached globally
    },
  };
}
