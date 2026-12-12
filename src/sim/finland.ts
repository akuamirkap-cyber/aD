import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Track } from "./track";
import type { TerrainField } from "./terrain";
import type { Vehicle } from "./vehicle";
import { damp, dampAngle, mulberry32 } from "./math";
import { snowBankHeight } from "./snow";
import { Region, WildlifePlan, buildWildlife, planWildlife } from "./wildlife";
import type { ColliderWorld } from "./colliders";
import {
  getBakedSpectator,
  getBakedSpectatorMaterial,
  getCrowdRosterPool,
  MEDIA_FAN_IDS,
  START_OFFICIAL_IDS,
} from "./peopleRallyBridge";

/**
 * Rally Finland stage dressing: spectator banks at every big jump and every corner (inside close,
 * outside set back), marshal tape, Finnish flags, wrapped silage bales on the apexes, red barns,
 * the yellow house, service tents, stage arches and a TV helicopter that shadows the car.
 * Everything is instanced / merged and chunked for frustum culling.
 */

export interface Zone {
  s0: number;
  s1: number;
  side: 1 | -1;
  e0: number;
  e1: number;
}

interface Building {
  x: number;
  z: number;
  yaw: number;
  kind: "barn" | "house";
  /** rough footprint clearance already checked against the water */
}

export interface StagePlan {
  zones: Zone[];
  buildings: Building[];
  apexes: { s: number; side: 1 | -1 }[];
  /** true where trees must not grow (spectator areas, buildings) */
  exclude(s: number, e: number, x: number, z: number): boolean;
  /** true on trampled spectator meadow */
  inZone(s: number, e: number): boolean;
  /** where the stage is: decides flags, buildings, signs and wildlife */
  region: Region;
  snow: boolean;
  /** lake surface height (-Infinity = no water) */
  water: number;
  wildlife: WildlifePlan;
}

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const TP = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };

function at(track: Track, s: number, e: number, out: { x: number; z: number; hdg: number }) {
  track.pointAt(s, TP);
  out.x = TP.x + Math.cos(TP.hdg) * e;
  out.z = TP.z - Math.sin(TP.hdg) * e;
  out.hdg = TP.hdg;
  return out;
}

export function planStage(track: Track, field: TerrainField | null = null, opts: { region?: Region; snow?: boolean; water?: number } = {}): StagePlan {
  const region = opts.region ?? "finland";
  const snow = !!opts.snow;
  const water = opts.water ?? -Infinity;
  const L = track.length;
  const lim = track.halfWidth + track.shoulder;
  const zones: Zone[] = [];
  const apexes: { s: number; side: 1 | -1 }[] = [];

  // jumps: both sides, from well before the crest to past the landing (Picture 1 embankment)
  for (const j of track.jumps) {
    const ext = j.h >= 1.8 ? 112 : 82;
    for (const side of [1, -1] as const) zones.push({ s0: j.s - 28, s1: j.s + ext, side, e0: lim + 3.2, e1: lim + 12.2 });
  }
  // corners: contiguous runs of real curvature
  const n = track.n;
  const thr = 1 / 105;
  let start = 0;
  while (start < n && Math.abs(track.kappa[start]) > thr) start++;
  let i = start;
  let guard = 0;
  while (guard < n) {
    const ii = (i + guard) % n;
    if (Math.abs(track.kappa[ii]) > thr) {
      const sgn = Math.sign(track.kappa[ii]);
      let len = 0;
      let peak = 0;
      let peakAt = guard;
      while (guard + len < n && Math.abs(track.kappa[(i + guard + len) % n]) > thr && Math.sign(track.kappa[(i + guard + len) % n]) === sgn) {
        const k = Math.abs(track.kappa[(i + guard + len) % n]);
        if (k > peak) {
          peak = k;
          peakAt = guard + len;
        }
        len++;
      }
      const s0 = ((i + guard) % n) * track.ds;
      const run = len * track.ds;
      if (run > 34) {
        const inside = (sgn > 0 ? 1 : -1) as 1 | -1;
        zones.push({ s0: s0 - 6, s1: s0 + run + 6, side: inside, e0: lim + 3, e1: lim + 12.5 });
        zones.push({ s0: s0 - 4, s1: s0 + run + 14, side: -inside as 1 | -1, e0: lim + 12, e1: lim + 20 });
        apexes.push({ s: ((i + peakAt) % n) * track.ds, side: inside });
      }
      guard += Math.max(len, 1);
    } else guard++;
  }

  const inRange = (s: number, a: number, b: number) => {
    const d = (((s - a) % L) + L) % L;
    return d <= b - a;
  };

  // farm buildings set back from the road
  const buildings: Building[] = [];
  const o = { x: 0, z: 0, hdg: 0 };
  const spots: [number, number, Building["kind"]][] = [
    [0.035, 1, "barn"],
    [0.16, -1, "house"],
    [0.3, 1, "barn"],
    [0.41, -1, "barn"],
    [0.535, -1, "barn"],
    [0.66, 1, "house"],
    [0.8, -1, "barn"],
    [0.91, 1, "barn"],
  ];
  for (const [f, side, kind] of spots) {
    at(track, f * L, side * (lim + 37), o);
    if (field && field.heightAt(o.x, o.z) < water + 0.8) continue; // not in the lake
    buildings.push({ x: o.x, z: o.z, yaw: o.hdg - Math.PI / 2, kind });
  }
  // the famous yellow house, right beside the biggest jump
  let big = track.jumps[0];
  for (const j of track.jumps) if (big && j.h > big.h) big = j;
  if (big) {
    for (const half of [0, 1]) {
      at(track, big.s + 26 + half * (L / 2), -(lim + 31), o);
      buildings.push({ x: o.x, z: o.z, yaw: o.hdg - Math.PI / 2, kind: "house" });
    }
  }

  const inZone = (s: number, e: number) => {
    for (const z of zones) {
      const ee = e * z.side;
      if (ee >= lim - 1 && ee <= z.e1 + 4 && inRange(s, z.s0 - 4, z.s1 + 4)) return true;
    }
    return false;
  };
  const baseExclude = (s: number, e: number, x: number, z: number) => {
    for (const zn of zones) {
      const ee = e * zn.side;
      if (ee >= 0 && ee <= zn.e1 + 4.5 && inRange(s, zn.s0 - 8, zn.s1 + 8)) return true;
    }
    for (const b of buildings) if (Math.hypot(x - b.x, z - b.z) < 13) return true;
    return false;
  };
  // animals are planned against the spectator areas and buildings, then get clearings of their own
  const wildlife: WildlifePlan = field ? planWildlife(track, field, region, snow, water, baseExclude) : { critters: [], clearings: [] };
  const exclude = (s: number, e: number, x: number, z: number) => {
    if (baseExclude(s, e, x, z)) return true;
    for (const c of wildlife.clearings) if (Math.hypot(x - c.x, z - c.z) < c.r) return true;
    return false;
  };
  return { zones, buildings, apexes, exclude, inZone, region, snow, water, wildlife };
}

// ------------------------------------------------------------------ geometry helpers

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

function merge(parts: THREE.BufferGeometry[]) {
  const m = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  return m;
}

function flat(g: THREE.BufferGeometry) {
  const f = g.toNonIndexed();
  g.dispose();
  f.computeVertexNormals();
  return f;
}



function houseGeometry(w: number, d: number, h: number, roofH: number, wall: THREE.Color, roof: THREE.Color, trim: THREE.Color, barn: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  const walls = new THREE.BoxGeometry(w, h + 1.5, d);
  walls.translate(0, (h + 1.5) / 2 - 1.5, 0);
  parts.push(tint(flat(walls), wall));
  // gable roof: triangular prism along the long axis, apex up
  let prism: THREE.BufferGeometry = new THREE.CylinderGeometry(1, 1, w + 0.7, 3, 1);
  prism.rotateZ(Math.PI / 2);
  prism.rotateX(-Math.PI / 2);
  prism.scale(1, roofH / 1.5, (d + 0.8) / 1.732);
  prism.translate(0, h + roofH / 3, 0);
  prism = flat(prism);
  const pn = prism.getAttribute("normal");
  const pc = new Float32Array(pn.count * 3);
  for (let i = 0; i < pn.count; i++) {
    const c = Math.abs(pn.getX(i)) > 0.9 ? wall : roof;
    pc[i * 3] = c.r;
    pc[i * 3 + 1] = c.g;
    pc[i * 3 + 2] = c.b;
  }
  prism.setAttribute("color", new THREE.BufferAttribute(pc, 3));
  parts.push(prism);
  const box = (bw: number, bh: number, bd: number, x: number, y: number, z: number, c: THREE.Color) => {
    const g = new THREE.BoxGeometry(bw, bh, bd);
    g.translate(x, y, z);
    parts.push(tint(flat(g), c));
  };
  // corner boards
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.2, h, 0.2, (sx * w) / 2, h / 2, (sz * d) / 2, trim);
  const dark = lin(0.07, 0.08, 0.1);
  if (barn) {
    for (const sz of [-1, 1]) {
      box(2.6, 2.7, 0.1, 0, 1.35, sz * (d / 2 + 0.03), trim);
      box(2.2, 2.4, 0.12, 0, 1.25, sz * (d / 2 + 0.05), lin(0.3, 0.07, 0.05));
    }
  } else {
    for (const sz of [-1, 1]) {
      for (const fx of [-0.3, 0, 0.3]) {
        box(1.1, 1.25, 0.08, fx * w, h * 0.56, sz * (d / 2 + 0.03), trim);
        box(0.86, 1.0, 0.1, fx * w, h * 0.56, sz * (d / 2 + 0.05), dark);
      }
    }
    box(0.7, 0.9, 0.7, w * 0.22, h + roofH * 0.75, 0, lin(0.45, 0.2, 0.16)); // chimney
  }
  return merge(parts);
}

function tentGeometry() {
  const white = new THREE.Color(1, 1, 1);
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const g = new THREE.BoxGeometry(0.07, 2.1, 0.07);
      g.translate(sx * 1.42, 1.05, sz * 1.42);
      parts.push(tint(g, lin(0.75, 0.76, 0.78)));
    }
  const top = new THREE.ConeGeometry(2.15, 1.0, 4);
  top.rotateY(Math.PI / 4);
  top.translate(0, 2.7, 0);
  parts.push(tint(top, white));
  const val = new THREE.BoxGeometry(3.0, 0.28, 3.0);
  val.translate(0, 2.08, 0);
  parts.push(tint(val, white));
  return merge(parts);
}

function flagTexture(kind: number) {
  const c = document.createElement("canvas");
  c.width = 180;
  c.height = 110;
  const g = c.getContext("2d")!;
  if (kind === 0) {
    // Finland: white field, blue Nordic cross (18:11, cross 3 units wide)
    g.fillStyle = "#f7f7f5";
    g.fillRect(0, 0, 180, 110);
    g.fillStyle = "#0f3f86";
    g.fillRect(50, 0, 30, 110);
    g.fillRect(0, 40, 180, 30);
  } else if (kind === 1) {
    // Estonia — always well represented on the Jyväskylä stages
    g.fillStyle = "#1272ce";
    g.fillRect(0, 0, 180, 37);
    g.fillStyle = "#0b0b0c";
    g.fillRect(0, 37, 180, 37);
    g.fillStyle = "#f7f7f5";
    g.fillRect(0, 74, 180, 36);
  } else {
    // team fan flag
    g.fillStyle = "#d21f26";
    g.fillRect(0, 0, 180, 110);
    g.fillStyle = "#f7f7f5";
    g.fillRect(0, 44, 180, 22);
    g.fillStyle = "#0b0b0c";
    g.fillRect(0, 66, 180, 6);
  }
  if (kind === 3 || kind === 4) {
    // France / Italy: vertical tricolours
    const cols = kind === 3 ? ["#1f3f94", "#f7f7f5", "#d8222b"] : ["#1b8f45", "#f7f7f5", "#d8222b"];
    cols.forEach((col, i) => {
      g.fillStyle = col;
      g.fillRect(i * 60, 0, 60, 110);
    });
  } else if (kind === 5) {
    // Switzerland
    g.fillStyle = "#d8222b";
    g.fillRect(0, 0, 180, 110);
    g.fillStyle = "#f7f7f5";
    g.fillRect(78, 22, 24, 66);
    g.fillRect(57, 43, 66, 24);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function tapeTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 16;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f4f4f2";
  g.fillRect(0, 0, 128, 16);
  g.fillStyle = "#d3202a";
  for (let i = -1; i < 5; i++) {
    g.beginPath();
    g.moveTo(i * 32, 16);
    g.lineTo(i * 32 + 16, 16);
    g.lineTo(i * 32 + 32, 0);
    g.lineTo(i * 32 + 16, 0);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

function orangeNetTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 128, 64);
  g.fillStyle = "rgba(255, 86, 18, 0.42)";
  g.fillRect(0, 0, 128, 64);
  g.strokeStyle = "#ff520d";
  g.lineWidth = 4;
  for (let x = 0; x <= 128; x += 16) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 64);
    g.stroke();
  }
  for (let y = 4; y < 64; y += 14) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(128, y);
    g.stroke();
  }
  g.fillStyle = "#ff4500";
  g.fillRect(0, 0, 128, 7);
  g.fillRect(0, 57, 128, 7);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Jump-distance boards: 15 m ... 50 m after every big crest, alternating blue / yellow. */
function boardTexture() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 160;
  const g = c.getContext("2d")!;
  for (let i = 0; i < 8; i++) {
    const blue = i % 2 === 0;
    g.fillStyle = blue ? "#1a3f96" : "#f4d21a";
    g.fillRect(i * 128, 0, 128, 160);
    g.fillStyle = blue ? "#f4d21a" : "#1a3f96";
    g.fillRect(i * 128 + 10, 12, 108, 10);
    g.fillStyle = blue ? "#ffffff" : "#1a3f96";
    g.font = "800 78px Helvetica, Arial, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(15 + i * 5), i * 128 + 64, 96);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function bannerTexture(text: string) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 96;
  const g = c.getContext("2d")!;
  g.fillStyle = "#0f3f86";
  g.fillRect(0, 0, 1024, 96);
  g.fillStyle = "#f7f7f5";
  g.fillRect(0, 0, 1024, 8);
  g.fillRect(0, 88, 1024, 8);
  g.font = "700 44px Helvetica, Arial, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 512, 50, 940);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function buildHelicopter() {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: 0xe9e9e6, roughness: 0.45, metalness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.5, metalness: 0.4 });
  const blue = new THREE.MeshStandardMaterial({ color: 0x0f3f86, roughness: 0.5, metalness: 0.3 });
  const fus = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), body);
  fus.scale.set(1.0, 1.05, 2.0);
  g.add(fus);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.86, 12, 8), dark);
  nose.scale.set(0.98, 0.9, 1.1);
  nose.position.set(0, 0.12, 1.05);
  g.add(nose);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 4.4), blue);
  boom.position.set(0, 0.25, -3.6);
  g.add(boom);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.3, 0.7), blue);
  fin.position.set(0, 0.8, -5.6);
  g.add(fin);
  for (const sx of [-1, 1]) {
    const skid = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 3.2), dark);
    skid.position.set(sx * 0.95, -1.35, 0.1);
    g.add(skid);
    for (const sz of [-0.8, 0.9]) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.06), dark);
      strut.position.set(sx * 0.85, -1.05, sz);
      g.add(strut);
    }
  }
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.5, 8), dark);
  mast.position.y = 1.25;
  g.add(mast);
  const rotor = new THREE.Group();
  rotor.position.y = 1.5;
  for (let i = 0; i < 2; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.04, 0.3), dark);
    blade.rotation.y = (i * Math.PI) / 2;
    rotor.add(blade);
  }
  g.add(rotor);
  const tail = new THREE.Group();
  tail.position.set(0.14, 0.9, -5.6);
  const tb = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.7, 0.14), dark);
  tail.add(tb);
  g.add(tail);
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = false;
  });
  return { group: g, rotor, tail };
}

// ------------------------------------------------------------------ assembly

export function buildFinland(field: TerrainField, track: Track, timeU: { value: number }, plan: StagePlan, snow = false, solid: ColliderWorld | null = null) {
  const sh = track.shoulder;
  // winter: things standing on the verge sit on top of the snowbank
  const bank = (e: number, s: number) => (snow ? snowBankHeight(Math.abs(e), track.halfWidth, sh, s) * 0.85 : 0);
  const group = new THREE.Group();
  const rnd = mulberry32(1951); // first running of the Jyväskylän Suurajot
  const L = track.length;
  const hw = track.halfWidth;
  const o = { x: 0, z: 0, hdg: 0 };
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const crowdRoster = getCrowdRosterPool(snow);

  // ---- crowd (baked 3D PeopleAssets spectators per 240m spatial cell) ----
  interface Person { x: number; y: number; z: number; r: number; s: number; specId: number }
  const CELL = 240;
  const cells = new Map<string, Person[]>();
  const flagPos: { x: number; y: number; z: number; r: number; s: number; h: number }[][] = [[], [], []];
  let total = 0;
  plan.zones.forEach((zn, zi) => {
    const len = zn.s1 - zn.s0;
    const depth = zn.e1 - zn.e0;
    const count = Math.floor(len * depth * 0.11);
    for (let k = 0; k < count && total < 7800; k++) {
      const s = zn.s0 + rnd() * len;
      // clumps along the fence, denser in the front rows
      if (0.3 + 0.7 * (0.5 + 0.5 * Math.sin(s * 0.19 + zi * 1.7)) < rnd()) continue;
      const e = zn.side * (zn.e0 + depth * Math.pow(rnd(), 1.6));
      at(track, s, e, o);
      const y = field.heightAt(o.x, o.z);
      if (y < plan.water + 0.35) continue; // nobody stands in the lake
      track.pointAt(s, TP);
      const face = Math.atan2(TP.x - o.x, TP.z - o.z) + (rnd() - 0.5) * 0.9;
      const specId = crowdRoster[Math.floor(rnd() * crowdRoster.length)];
      const p: Person = { x: o.x, y, z: o.z, r: face, s: 0.9 + rnd() * 0.18, specId };
      const key = `${Math.floor(o.x / CELL)}_${Math.floor(o.z / CELL)}`;
      let arr = cells.get(key);
      if (!arr) cells.set(key, (arr = []));
      arr.push(p);
      total++;
      // hand-held flags above the crowd
      if (rnd() < 0.085) {
        const r = rnd();
        flagPos[r < 0.62 ? 0 : r < 0.82 ? 1 : 2].push({ x: o.x + 0.25, y, z: o.z, r: 0.6 + (rnd() - 0.5) * 0.8, s: 0.62, h: 2.5 + rnd() * 0.5 });
      }
    }
  });

  // Safety marshalls (#38) & media photographers (#13/#14) near jump landings
  for (const j of track.jumps) {
    let pIdx = 0;
    for (const [ds, side, isPhoto] of [[-14, 1, false], [-14, -1, false], [6, 1, false], [32, 1, true], [38, -1, true], [46, 1, true], [52, -1, false]] as [number, number, boolean][]) {
      const e = side * (hw + (isPhoto ? 3.55 : 4.1));
      at(track, j.s + ds, e, o);
      track.pointAt(j.s + ds, TP);
      const specId = isPhoto ? MEDIA_FAN_IDS[pIdx++ % MEDIA_FAN_IDS.length] : START_OFFICIAL_IDS[2];
      const p: Person = {
        x: o.x,
        y: field.groundHeight(o.x, o.z) + bank(e, j.s + ds),
        z: o.z,
        r: Math.atan2(TP.x - o.x, TP.z - o.z) + (isPhoto ? 0.15 : 0.45),
        s: isPhoto ? 0.96 : 1.0,
        specId,
      };
      const key = `${Math.floor(o.x / CELL)}_${Math.floor(o.z / CELL)}`;
      let arr = cells.get(key);
      if (!arr) cells.set(key, (arr = []));
      arr.push(p);
      total++;
    }
  }

  const crowdMat = getBakedSpectatorMaterial(timeU, 0.048);
  cells.forEach((arr) => {
    const bySpec = new Map<number, Person[]>();
    for (const p of arr) {
      let bucket = bySpec.get(p.specId);
      if (!bucket) {
        bucket = [];
        bySpec.set(p.specId, bucket);
      }
      bucket.push(p);
    }
    bySpec.forEach((list, specId) => {
      const baked = getBakedSpectator(specId, { pose: "ref" });
      const mesh = new THREE.InstancedMesh(baked.geo, crowdMat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p.x, p.y - 0.04, p.z);
        dummy.rotation.set(0, p.r, 0);
        dummy.scale.set(p.s, p.s, p.s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    });
  });

  // ---- marshal tape, orange safety netting, posts and big flag poles along every zone -----
  const tapePos: number[] = [];
  const tapeUv: number[] = [];
  const tapeIdx: number[] = [];
  const netPos: number[] = [];
  const netUv: number[] = [];
  const netIdx: number[] = [];
  const posts: { x: number; y: number; z: number }[] = [];
  const poles: { x: number; y: number; z: number; h: number }[] = [];
  for (const zn of plan.zones) {
    const e = zn.side * (zn.e0 - 1.3);
    const len = zn.s1 - zn.s0;
    const steps = Math.max(2, Math.round(len / 2.6));
    const base = tapePos.length / 3;
    const netBase = netPos.length / 3;
    const useNet = len > 80;
    let prevPostX = 0;
    let prevPostZ = 0;
    for (let k = 0; k <= steps; k++) {
      const s = zn.s0 + (len * k) / steps;
      at(track, s, e, o);
      const y = field.heightAt(o.x, o.z);
      posts.push({ x: o.x, y, z: o.z });
      if (k > 0 && solid) {
        solid.addSegment(prevPostX, prevPostZ, o.x, o.z, 0.24);
      }
      solid?.addCircle(o.x, o.z, 0.28);
      prevPostX = o.x;
      prevPostZ = o.z;
      tapePos.push(o.x, y + 1.02, o.z, o.x, y + 0.90, o.z);
      tapeUv.push((k * 2.6) / 0.9, 1, (k * 2.6) / 0.9, 0);
      if (k < steps) {
        const a = base + k * 2;
        tapeIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      if (useNet) {
        netPos.push(o.x, y + 0.86, o.z, o.x, y + 0.14, o.z);
        netUv.push((k * 2.6) / 1.4, 1, (k * 2.6) / 1.4, 0);
        if (k < steps) {
          const na = netBase + k * 2;
          netIdx.push(na, na + 1, na + 2, na + 1, na + 3, na + 2);
        }
      }
      if (k % 4 === 2) {
        at(track, s, zn.side * (zn.e0 + 0.6 + rnd() * 2.5), o);
        const fy = field.heightAt(o.x, o.z);
        const h = 4.2 + rnd() * 1.6;
        poles.push({ x: o.x, y: fy, z: o.z, h });
        const r = rnd();
        flagPos[r < 0.66 ? 0 : r < 0.84 ? 1 : 2].push({ x: o.x, y: fy, z: o.z, r: 0.6 + (rnd() - 0.5) * 0.7, s: 1, h: h - 1.05 });
      }
    }
  }
  if (tapeIdx.length) {
    const tg = new THREE.BufferGeometry();
    tg.setAttribute("position", new THREE.Float32BufferAttribute(tapePos, 3));
    tg.setAttribute("uv", new THREE.Float32BufferAttribute(tapeUv, 2));
    tg.setIndex(tapeIdx);
    tg.computeVertexNormals();
    const tape = new THREE.Mesh(tg, new THREE.MeshStandardMaterial({ map: tapeTexture(), side: THREE.DoubleSide, roughness: 0.6 }));
    tape.frustumCulled = false;
    group.add(tape);
  }
  if (netIdx.length) {
    const ng = new THREE.BufferGeometry();
    ng.setAttribute("position", new THREE.Float32BufferAttribute(netPos, 3));
    ng.setAttribute("uv", new THREE.Float32BufferAttribute(netUv, 2));
    ng.setIndex(netIdx);
    ng.computeVertexNormals();
    const net = new THREE.Mesh(ng, new THREE.MeshStandardMaterial({ map: orangeNetTexture(), transparent: true, alphaTest: 0.1, side: THREE.DoubleSide, roughness: 0.75 }));
    net.frustumCulled = false;
    group.add(net);
  }
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5a3c, roughness: 0.9 });
  const postGeo = new THREE.BoxGeometry(0.07, 1.15, 0.07);
  postGeo.translate(0, 0.5, 0);
  const postMesh = new THREE.InstancedMesh(postGeo, woodMat, posts.length);
  posts.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    postMesh.setMatrixAt(i, dummy.matrix);
  });
  postMesh.frustumCulled = false;
  group.add(postMesh);

  const poleGeo = new THREE.CylinderGeometry(0.035, 0.045, 1, 6);
  poleGeo.translate(0, 0.5, 0);
  const poleMesh = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0xd9d9d6, roughness: 0.5, metalness: 0.4 }), poles.length);
  poles.forEach((p, i) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, p.h, 1);
    dummy.updateMatrix();
    poleMesh.setMatrixAt(i, dummy.matrix);
  });
  poleMesh.frustumCulled = false;
  poleMesh.castShadow = true;
  group.add(poleMesh);

  // ---- flags (waving in the vertex shader) -----------------------------------
  const flagGeo = new THREE.PlaneGeometry(1.6, 1.0, 10, 3);
  flagGeo.translate(0.8, 0.5, 0);
  for (let kind = 0; kind < 3; kind++) {
    const list = flagPos[kind];
    if (!list.length) continue;
    const mat = new THREE.MeshStandardMaterial({ map: flagTexture(plan.region === "alps" ? kind + 3 : kind), side: THREE.DoubleSide, roughness: 0.85 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = timeU;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uTime;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
          float fw = transformed.x / 1.6;
          float fp = instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 1.3;
          transformed.z += sin(transformed.x * 4.2 - uTime * 7.5 + fp) * 0.17 * fw;
          transformed.y += sin(transformed.x * 2.6 - uTime * 5.0 + fp) * 0.05 * fw - 0.1 * fw * fw;
          #endif`
        );
    };
    const mesh = new THREE.InstancedMesh(flagGeo, mat, list.length);
    list.forEach((f, i) => {
      dummy.position.set(f.x, f.y + f.h, f.z);
      dummy.rotation.set(0, f.r, 0);
      dummy.scale.set(f.s, f.s, f.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // ---- wrapped silage bales on the inside of every apex ------------------------
  const baleGeo = new THREE.CylinderGeometry(0.64, 0.64, 1.25, 18);
  baleGeo.translate(0, 0.62, 0);
  const baleMat = new THREE.MeshStandardMaterial({ color: lin(0.62, 0.85, 0.75), roughness: 0.42, metalness: 0 });
  const bales: { x: number; y: number; z: number }[] = [];
  for (const a of plan.apexes) {
    for (const ds of [-0.72, 0.72]) {
      at(track, a.s + ds, a.side * (hw + 3.3), o);
      bales.push({ x: o.x, y: field.groundHeight(o.x, o.z) - 0.06 + bank(hw + 3.3, a.s + ds) * 0.7, z: o.z });
    }
  }
  for (const b of bales) solid?.addCircle(b.x, b.z, 0.72);
  const baleMesh = new THREE.InstancedMesh(baleGeo, baleMat, Math.max(1, bales.length));
  baleMesh.count = bales.length;
  bales.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(0, rnd() * 6.28, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    baleMesh.setMatrixAt(i, dummy.matrix);
  });
  baleMesh.castShadow = true;
  baleMesh.receiveShadow = true;
  baleMesh.frustumCulled = false;
  group.add(baleMesh);

  // ---- farm buildings ---------------------------------------------------------
  const buildMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  const white = lin(0.93, 0.93, 0.9);
  const roofSnow = lin(0.94, 0.96, 0.99);
  const barnGeo = houseGeometry(11, 6.5, 3.8, 2.6, lin(0.5, 0.1, 0.07), snow ? roofSnow : lin(0.15, 0.15, 0.16), white, true);
  const houseGeo = houseGeometry(8.5, 6.5, 3.3, 2.5, lin(0.92, 0.76, 0.3), snow ? roofSnow : lin(0.2, 0.2, 0.22), white, false);
  // the Alps get timber chalets and hay barns instead
  const wood = lin(0.36, 0.22, 0.12);
  const chaletGeo = houseGeometry(9.5, 7.5, 3.6, 2.0, wood, snow ? roofSnow : lin(0.26, 0.24, 0.22), lin(0.9, 0.86, 0.76), false);
  const hayBarnGeo = houseGeometry(8, 6, 3.0, 2.2, lin(0.28, 0.18, 0.1), snow ? roofSnow : lin(0.3, 0.27, 0.24), wood, true);
  const alps = plan.region === "alps";
  for (const b of plan.buildings) {
    const m = new THREE.Mesh(b.kind === "barn" ? (alps ? hayBarnGeo : barnGeo) : alps ? chaletGeo : houseGeo, buildMat);
    let y = Infinity;
    for (const [dx, dz] of [[0, 0], [4, 3], [-4, 3], [4, -3], [-4, -3]]) y = Math.min(y, field.heightAt(b.x + dx, b.z + dz));
    m.position.set(b.x, y + 0.15, b.z);
    m.rotation.y = b.yaw;
    {
      // footprint as a fat capsule along the long wall
      const half = b.kind === "barn" ? 2.3 : 1.1;
      solid?.addSegment(b.x - Math.cos(b.yaw) * half, b.z + Math.sin(b.yaw) * half, b.x + Math.cos(b.yaw) * half, b.z - Math.sin(b.yaw) * half, 3.5);
    }
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  // ---- service / hospitality tents behind the jump banks -----------------------
  const tents: { x: number; y: number; z: number; r: number }[] = [];
  plan.zones.forEach((zn, zi) => {
    if (zn.e0 > hw + track.shoulder + 5 || zi % 2 === 1) return;
    at(track, zn.s0 + (zn.s1 - zn.s0) * (0.3 + 0.4 * rnd()), zn.side * (zn.e1 + 3.5), o);
    tents.push({ x: o.x, y: field.heightAt(o.x, o.z), z: o.z, r: o.hdg });
  });
  for (const t of tents) solid?.addCircle(t.x, t.z, 1.7);
  if (tents.length) {
    const tentMesh = new THREE.InstancedMesh(tentGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }), tents.length);
    const tc: [number, number, number][] = [[1, 1, 1], [0.2, 0.4, 0.8], [1, 1, 1], [0.85, 0.2, 0.2]];
    tents.forEach((t, i) => {
      dummy.position.set(t.x, t.y - 0.1, t.z);
      dummy.rotation.set(0, t.r, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tentMesh.setMatrixAt(i, dummy.matrix);
      const c = tc[i % tc.length];
      tentMesh.setColorAt(i, col.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace));
    });
    tentMesh.castShadow = true;
    tentMesh.frustumCulled = false;
    group.add(tentMesh);
  }

  // ---- Ounin-Stylized wooden viewing platforms & colorful dome tents behind main crowds --------
  {
    const edgeLim = hw + sh;
    const platWood = lin(0.55, 0.43, 0.29);
    const platDark = lin(0.36, 0.28, 0.20);
    const pp: THREE.BufferGeometry[] = [];
    const pbx = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      pp.push(tint(g, c));
    };
    for (const sx of [-1.8, 1.8]) for (const sz of [-1.1, 1.1]) pbx(0.18, 2.2, 0.18, sx, 1.1, sz, platDark);
    pbx(4.2, 0.18, 2.8, 0, 2.2, 0, platWood);
    pbx(4.2, 0.12, 0.1, 0, 3.1, 1.35, platDark);
    pbx(4.2, 0.12, 0.1, 0, 3.1, -1.35, platDark);
    const platGeo = merge(pp);
    const plats: { x: number; y: number; z: number; r: number }[] = [];
    for (const a of plan.apexes.slice(0, 3)) {
      at(track, a.s + 10, a.side * (edgeLim + 14.5), o);
      const y = field.heightAt(o.x, o.z);
      if (y > plan.water + 0.5) plats.push({ x: o.x, y, z: o.z, r: o.hdg });
    }
    if (plats.length) {
      const pm = new THREE.InstancedMesh(platGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), plats.length);
      plats.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.r, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pm.setMatrixAt(i, dummy.matrix);
        solid?.addCircle(p.x, p.z, 2.1);
      });
      pm.castShadow = true;
      pm.frustumCulled = false;
      group.add(pm);
    }

    const domeGeo = new THREE.SphereGeometry(1.45, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const domeCols = [0x3f6fb5, 0xd9822b, 0x4f8f5a, 0xb8483c, 0x6a5fb0];
    const domes: { x: number; y: number; z: number; r: number; c: number }[] = [];
    plan.zones.forEach((zn) => {
      if (zn.e0 > edgeLim + 5) return;
      for (let k = 0; k < 2; k++) {
        at(track, zn.s0 + (zn.s1 - zn.s0) * (0.2 + 0.6 * rnd()), zn.side * (zn.e1 + 4.5 + rnd() * 5.0), o);
        const y = field.heightAt(o.x, o.z);
        if (y > plan.water + 0.5) domes.push({ x: o.x, y: y - 0.08, z: o.z, r: rnd() * 6.28, c: domeCols[Math.floor(rnd() * domeCols.length)] });
      }
    });
    if (domes.length) {
      const dm = new THREE.InstancedMesh(domeGeo, new THREE.MeshStandardMaterial({ roughness: 0.8 }), domes.length);
      domes.forEach((d, i) => {
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(0, d.r, 0);
        dummy.scale.set(1, 0.85, 1.15);
        dummy.updateMatrix();
        dm.setMatrixAt(i, dummy.matrix);
        dm.setColorAt(i, col.setHex(d.c, THREE.SRGBColorSpace));
      });
      dm.castShadow = true;
      dm.frustumCulled = false;
      group.add(dm);
    }
  }

  // ---- stage arches -------------------------------------------------------------
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTexture(plan.region === "alps" ? "RALLYE DES ALPES  ·  COL APEX" : "RALLY FINLAND  ·  OUNINPOHJA"), roughness: 0.7 });
  const trussMat = new THREE.MeshStandardMaterial({ color: 0xb9bcc0, roughness: 0.4, metalness: 0.8 });
  for (const half of [0, 1]) {
    const s = 22 + half * (L / 2);
    track.pointAt(s, TP);
    const span = (hw + 1.6) * 2;
    const arch = new THREE.Group();
    const banner = new THREE.Mesh(new THREE.BoxGeometry(span + 0.4, 1.15, 0.22), bannerMat);
    banner.position.y = 5.9;
    arch.add(banner);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.34, 7.6, 0.34), trussMat);
      post.position.set((sx * span) / 2, 2.7, 0);
      post.castShadow = true;
      arch.add(post);
    }
    arch.position.set(TP.x, TP.y, TP.z);
    arch.rotation.y = TP.hdg;
    for (const sx of [-1, 1]) solid?.addCircle(TP.x + (Math.cos(TP.hdg) * sx * span) / 2, TP.z - (Math.sin(TP.hdg) * sx * span) / 2, 0.3);
    group.add(arch);
  }

  // ---- jump distance boards (two printed faces each, so they read from both directions) ----
  {
    const pos: number[] = [];
    const uv: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    const W = 0.95;
    const Hh = 1.2;
    for (const j of track.jumps) {
      for (let k = 0; k < 8; k++) {
        for (const side of [1, -1]) {
          at(track, j.s + 15 + k * 5, side * (hw + 2.7), o);
          const y0 = field.groundHeight(o.x, o.z) + 0.02 + bank(hw + 2.7, j.s + 15 + k * 5);
          const fx = Math.sin(o.hdg);
          const fz = Math.cos(o.hdg);
          for (const dir of [-1, 1]) {
            // face normal n = dir * forward; viewer's right = up x n
            const nx = dir * fx;
            const nz = dir * fz;
            const rx = nz;
            const rz = -nx;
            const cx = o.x + nx * 0.02;
            const cz = o.z + nz * 0.02;
            const b = pos.length / 3;
            pos.push(cx - (rx * W) / 2, y0, cz - (rz * W) / 2, cx + (rx * W) / 2, y0, cz + (rz * W) / 2, cx + (rx * W) / 2, y0 + Hh, cz + (rz * W) / 2, cx - (rx * W) / 2, y0 + Hh, cz - (rz * W) / 2);
            const u0 = k / 8;
            const u1 = (k + 1) / 8;
            uv.push(u0, 0, u1, 0, u1, 1, u0, 1);
            for (let q = 0; q < 4; q++) nor.push(nx, 0, nz);
            idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
          }
        }
      }
    }
    if (idx.length) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      bg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      bg.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      bg.setIndex(idx);
      const boards = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.6 }));
      boards.frustumCulled = false;
      boards.castShadow = true;
      group.add(boards);
    }
  }

  // ============================================================== more dressing
  const lim = hw + sh;
  const inRangeS = (v: number, a: number, b: number) => ((((v - a) % L) + L) % L) <= b - a;
  const nearZone = (sv: number, e: number) => plan.zones.some((zn) => zn.side * e > 0 && inRangeS(sv, zn.s0 - 6, zn.s1 + 6));

  // ---- sponsor boards along the spectator tape (two printed faces) ------------------------
  {
    const names = alps ? ["RALLYE ALPIN", "COL TURBO", "MONT OIL", "PNEUS ALPES", "GRAN PREMIO"] : ["SUOMI RALLY", "NORDIC TYRES", "SISU OIL", "1000 LAKES", "JARVI RACING"];
    const cols: [string, string][] = [["#0f3f86", "#ffffff"], ["#e6b400", "#111111"], ["#c81f25", "#ffffff"], ["#f4f4f2", "#0f3f86"], ["#111316", "#e6b400"]];
    const cv = document.createElement("canvas");
    cv.width = 512;
    cv.height = 5 * 96;
    const g2 = cv.getContext("2d")!;
    names.forEach((nm, i) => {
      g2.fillStyle = cols[i][0];
      g2.fillRect(0, i * 96, 512, 96);
      g2.fillStyle = cols[i][1];
      g2.fillRect(0, i * 96 + 86, 512, 4);
      g2.font = "800 52px Helvetica, Arial, sans-serif";
      g2.textAlign = "center";
      g2.textBaseline = "middle";
      g2.fillText(nm, 256, i * 96 + 46, 480);
    });
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const pos: number[] = [];
    const uv: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    const BW = 2.5;
    const BH = 0.72;
    for (const zn of plan.zones) {
      const e = zn.side * (zn.e0 - 1.0);
      const len = zn.s1 - zn.s0;
      for (let d = 4; d < len - 4; d += 7.8) {
        if (rnd() < 0.42) continue;
        at(track, zn.s0 + d, e, o);
        const y0 = field.heightAt(o.x, o.z) + 0.1;
        if (y0 < plan.water + 0.3) continue;
        const row = Math.floor(rnd() * 5);
        for (const dir of [1, -1]) {
          // toward the road first, then the back
          const nx = -zn.side * Math.cos(o.hdg) * dir;
          const nz = zn.side * Math.sin(o.hdg) * dir;
          const rx = nz;
          const rz = -nx;
          const cx = o.x + nx * 0.03;
          const cz = o.z + nz * 0.03;
          const b = pos.length / 3;
          pos.push(cx - (rx * BW) / 2, y0, cz - (rz * BW) / 2, cx + (rx * BW) / 2, y0, cz + (rz * BW) / 2, cx + (rx * BW) / 2, y0 + BH, cz + (rz * BW) / 2, cx - (rx * BW) / 2, y0 + BH, cz - (rz * BW) / 2);
          const v0 = 1 - (row + 1) / 5;
          const v1 = 1 - row / 5;
          uv.push(0, v0, 1, v0, 1, v1, 0, v1);
          for (let k = 0; k < 4; k++) nor.push(nx, 0, nz);
          idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
        }
      }
    }
    if (idx.length) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      bg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      bg.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      bg.setIndex(idx);
      const m = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65 }));
      m.frustumCulled = false;
      group.add(m);
    }
  }

  // ---- the spectators' cars and camper vans, parked behind the crowd ------------------------
  {
    const wC = new THREE.Color(1, 1, 1);
    const glass = lin(0.1, 0.12, 0.15);
    const tyre = lin(0.05, 0.05, 0.055);
    const wheel = (x: number, z: number, r: number) => {
      const g2 = new THREE.CylinderGeometry(r, r, 0.24, 12);
      g2.rotateZ(Math.PI / 2);
      g2.translate(x, r, z);
      return tint(g2, tyre);
    };
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color) => {
      const g2 = new THREE.BoxGeometry(w, h, d);
      g2.translate(x, y, z);
      return tint(g2, c);
    };
    const carGeo = merge([box(1.8, 0.62, 4.3, 0, 0.66, 0, wC), box(1.6, 0.52, 2.3, 0, 1.2, -0.25, glass), box(1.62, 0.06, 2.2, 0, 1.47, -0.25, wC), wheel(0.86, 1.35, 0.32), wheel(-0.86, 1.35, 0.32), wheel(0.86, -1.4, 0.32), wheel(-0.86, -1.4, 0.32)]);
    const vanGeo = merge([box(2.05, 1.95, 5.6, 0, 1.33, 0, wC), box(1.9, 0.7, 0.1, 0, 1.75, 2.78, glass), box(2.08, 0.5, 1.6, 0, 1.7, 1.3, glass), wheel(0.98, 1.9, 0.36), wheel(-0.98, 1.9, 0.36), wheel(0.98, -1.9, 0.36), wheel(-0.98, -1.9, 0.36)]);
    const paints: [number, number, number][] = [[0.9, 0.9, 0.88], [0.12, 0.13, 0.15], [0.55, 0.08, 0.08], [0.1, 0.25, 0.5], [0.5, 0.52, 0.55], [0.16, 0.36, 0.2], [0.85, 0.75, 0.2]];
    const cars: { x: number; y: number; z: number; r: number; van: boolean }[] = [];
    for (const zn of plan.zones) {
      if (zn.e0 > lim + 5) continue;
      const len = zn.s1 - zn.s0;
      const n = Math.floor(len / 26);
      for (let k = 0; k < n; k++) {
        const sv = zn.s0 + ((k + 0.2 + rnd() * 0.6) / n) * len;
        at(track, sv, zn.side * (zn.e1 + 2.6), o);
        const y = field.heightAt(o.x, o.z);
        if (y < plan.water + 0.5 || plan.buildings.some((b) => Math.hypot(b.x - o.x, b.z - o.z) < 9)) continue;
        cars.push({ x: o.x, y: y - 0.05, z: o.z, r: o.hdg + (rnd() - 0.5) * 0.35 + (rnd() < 0.5 ? Math.PI : 0), van: rnd() < 0.3 });
      }
    }
    for (const c2 of cars) solid?.addSegment(c2.x - Math.sin(c2.r) * 1.3, c2.z - Math.cos(c2.r) * 1.3, c2.x + Math.sin(c2.r) * 1.3, c2.z + Math.cos(c2.r) * 1.3, 1.0);
    for (const van of [false, true]) {
      const list = cars.filter((c2) => c2.van === van);
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(van ? vanGeo : carGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 }), list.length);
      list.forEach((c2, i) => {
        dummy.position.set(c2.x, c2.y, c2.z);
        dummy.rotation.set(0, c2.r, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        const pc = van ? paints[0] : paints[Math.floor(rnd() * paints.length)];
        mesh.setColorAt(i, col.setRGB(pc[0], pc[1], pc[2], THREE.SRGBColorSpace));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }

  // ---- timber stacked at the roadside ---------------------------------------------------------
  {
    const bark = lin(0.36, 0.24, 0.14);
    const cut = lin(0.8, 0.66, 0.42);
    const parts: THREE.BufferGeometry[] = [];
    const rows = [4, 3, 2, 1];
    rows.forEach((n, r) => {
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 0.5;
        const y = 0.25 + r * 0.43;
        const lg = new THREE.CylinderGeometry(0.245, 0.245, 4, 8);
        lg.rotateX(Math.PI / 2);
        lg.translate(x, y, 0);
        parts.push(tint(lg, bark));
        for (const sz of [-1, 1]) {
          const dg = new THREE.CylinderGeometry(0.2, 0.2, 0.03, 8);
          dg.rotateX(Math.PI / 2);
          dg.translate(x, y, sz * 2.01);
          parts.push(tint(dg, cut));
        }
      }
    });
    if (snow) {
      const cap = new THREE.SphereGeometry(1, 10, 6);
      cap.scale(0.72, 0.16, 2.05);
      cap.translate(0, 1.76, 0);
      parts.push(tint(cap, lin(0.95, 0.96, 0.99)));
    }
    const logGeo = merge(parts);
    const piles: { x: number; y: number; z: number; r: number }[] = [];
    for (let tries = 0; tries < 80 && piles.length < 12; tries++) {
      const sv = rnd() * L;
      const side = rnd() < 0.5 ? 1 : -1;
      const e = side * (lim + 4.4 + rnd() * 1.8);
      if (nearZone(sv, e)) continue;
      at(track, sv, e, o);
      if (plan.exclude(sv, e, o.x, o.z)) continue;
      const y = field.heightAt(o.x, o.z);
      if (y < plan.water + 0.5) continue;
      piles.push({ x: o.x, y: y - 0.06, z: o.z, r: o.hdg + (rnd() - 0.5) * 0.2 });
    }
    for (const pl of piles) solid?.addSegment(pl.x - Math.sin(pl.r) * 1.6, pl.z - Math.cos(pl.r) * 1.6, pl.x + Math.sin(pl.r) * 1.6, pl.z + Math.cos(pl.r) * 1.6, 1.05);
    if (piles.length) {
      const mesh = new THREE.InstancedMesh(logGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), piles.length);
      piles.forEach((pl, i) => {
        dummy.position.set(pl.x, pl.y, pl.z);
        dummy.rotation.set(0, pl.r, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }

  // ---- wildlife warning signs (moose in Finland, cattle in the Alps) -----------------------------
  {
    const cv = document.createElement("canvas");
    cv.width = 256;
    cv.height = 256;
    const g2 = cv.getContext("2d")!;
    g2.clearRect(0, 0, 256, 256);
    g2.lineJoin = "round";
    g2.beginPath();
    g2.moveTo(128, 18);
    g2.lineTo(244, 228);
    g2.lineTo(12, 228);
    g2.closePath();
    g2.fillStyle = alps ? "#f6f6f4" : "#f5cf12"; // Finnish warning signs are yellow
    g2.fill();
    g2.lineWidth = 20;
    g2.strokeStyle = "#cf1f26";
    g2.stroke();
    // the animal: body, legs, neck, head (+ antlers / horns)
    g2.fillStyle = "#111";
    g2.beginPath();
    g2.ellipse(124, 150, 42, 20, 0, 0, Math.PI * 2);
    g2.fill();
    for (const lx of [92, 106, 142, 156]) g2.fillRect(lx - 4, 158, 8, 46);
    g2.beginPath();
    g2.moveTo(150, 140);
    g2.lineTo(176, 108);
    g2.lineTo(188, 116);
    g2.lineTo(166, 152);
    g2.fill();
    g2.beginPath();
    g2.ellipse(190, 112, 17, 9, 0.35, 0, Math.PI * 2);
    g2.fill();
    g2.lineWidth = 6;
    g2.strokeStyle = "#111";
    g2.beginPath();
    if (alps) {
      g2.moveTo(178, 104);
      g2.quadraticCurveTo(172, 90, 182, 86);
      g2.moveTo(186, 104);
      g2.quadraticCurveTo(196, 92, 190, 86);
    } else {
      g2.moveTo(178, 104);
      g2.lineTo(166, 84);
      g2.lineTo(150, 82);
      g2.moveTo(166, 84);
      g2.lineTo(168, 70);
      g2.moveTo(182, 102);
      g2.lineTo(190, 82);
      g2.lineTo(206, 78);
      g2.moveTo(190, 82);
      g2.lineTo(186, 68);
    }
    g2.stroke();
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const nS = 10;
    const plate = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.95, 0.95), new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55 }), nS);
    const pg2 = new THREE.CylinderGeometry(0.035, 0.035, 2.3, 8);
    pg2.translate(0, 1.15, 0);
    const pole = new THREE.InstancedMesh(pg2, new THREE.MeshStandardMaterial({ color: 0x9a9da2, roughness: 0.45, metalness: 0.7 }), nS);
    for (let i = 0; i < nS; i++) {
      const sv = ((i + 0.3 + rnd() * 0.4) / nS) * L;
      const e = -(hw + 2.35);
      at(track, sv, e, o);
      const y = field.groundHeight(o.x, o.z) + bank(e, sv);
      solid?.addCircle(o.x, o.z, 0.1);
      dummy.position.set(o.x, y, o.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      pole.setMatrixAt(i, dummy.matrix);
      dummy.position.set(o.x, y + 2.05, o.z);
      dummy.rotation.set(0, o.hdg + Math.PI, 0); // faces the oncoming cars
      dummy.updateMatrix();
      plate.setMatrixAt(i, dummy.matrix);
    }
    plate.frustumCulled = false;
    pole.frustumCulled = false;
    group.add(plate, pole);
  }

  // ---- Picture-1 wooden utility power line with multi-span sagging catenary wires ----------------
  {
    const wood2 = lin(0.32, 0.23, 0.15);
    const pg2 = new THREE.CylinderGeometry(0.11, 0.145, 7.8, 8);
    pg2.translate(0, 3.9, 0);
    const arm = new THREE.BoxGeometry(1.9, 0.11, 0.11);
    arm.translate(0, 7.15, 0);
    const insL = new THREE.CylinderGeometry(0.05, 0.05, 0.18, 6);
    insL.translate(-0.78, 7.26, 0);
    const insR = new THREE.CylinderGeometry(0.05, 0.05, 0.18, 6);
    insR.translate(0.78, 7.26, 0);
    const poleGeo2 = merge([tint(pg2, wood2), tint(arm, wood2), tint(insL, lin(0.75, 0.82, 0.86)), tint(insR, lin(0.75, 0.82, 0.86))]);
    const tops: { x: number; y: number; z: number; r: number; run: number; k: number }[] = [];
    // Run long power pole lines along both classic straights & the extended Picture-1 corridor
    const runs: [number, number, number][] = [
      [0.02, 1, 16],
      [0.32, -1, 18],
      [0.52, -1, 16],
      [0.80, 1, 18],
    ];
    runs.forEach(([f, side, count], run) => {
      for (let k = 0; k < count; k++) {
        const sv = (f * L + k * 34) % L;
        const onZone = nearZone(sv, side * (lim + 2.5));
        const e = side * (onZone ? lim + 1.9 : lim + 2.5);
        at(track, sv, e, o);
        const y = field.heightAt(o.x, o.z);
        if (y < plan.water + 0.4) continue;
        tops.push({ x: o.x, y: y - 0.2, z: o.z, r: o.hdg, run, k });
        solid?.addCircle(o.x, o.z, 0.22);
      }
    });
    if (tops.length) {
      const mesh = new THREE.InstancedMesh(poleGeo2, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), tops.length);
      const wires: THREE.BufferGeometry[] = [];
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const p0 = new THREE.Vector3();
      const p1 = new THREE.Vector3();
      tops.forEach((t, i) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.r, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        const nx = tops[i + 1];
        if (nx && nx.run === t.run && nx.k === t.k + 1) {
          for (const off of [-0.78, 0.78]) {
            a.set(t.x + Math.cos(t.r) * off, t.y + 7.28, t.z - Math.sin(t.r) * off);
            b.set(nx.x + Math.cos(nx.r) * off, nx.y + 7.28, nx.z - Math.sin(nx.r) * off);
            const segs = 5;
            for (let s = 0; s < segs; s++) {
              const t0 = s / segs;
              const t1 = (s + 1) / segs;
              const sag0 = -1.35 * 4 * t0 * (1 - t0);
              const sag1 = -1.35 * 4 * t1 * (1 - t1);
              p0.lerpVectors(a, b, t0);
              p0.y += sag0;
              p1.lerpVectors(a, b, t1);
              p1.y += sag1;
              const wg = new THREE.BoxGeometry(0.032, 0.032, 1);
              dummy.position.copy(p0).add(p1).multiplyScalar(0.5);
              dummy.lookAt(p1);
              dummy.scale.set(1, 1, Math.max(0.1, p0.distanceTo(p1)));
              dummy.updateMatrix();
              wg.applyMatrix4(dummy.matrix);
              wires.push(wg);
            }
          }
        }
      });
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
      if (wires.length) {
        const wm = new THREE.Mesh(mergeGeometries(wires)!, new THREE.MeshStandardMaterial({ color: 0x181a1e, roughness: 0.6 }));
        wm.frustumCulled = false;
        group.add(wm);
        wires.forEach((w2) => w2.dispose());
      }
    }
  }

  // ---- winter: orange plough-marker sticks along both edges --------------------------------------------
  if (snow) {
    const n = Math.floor(L / 28);
    const sg = new THREE.CylinderGeometry(0.022, 0.022, 1.7, 6);
    sg.translate(0, 0.85, 0);
    const sticks = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ color: 0xff5a00, emissive: 0xff4a00, emissiveIntensity: 0.25, roughness: 0.5 }), n * 2);
    let c2 = 0;
    for (let i = 0; i < n; i++) {
      for (const side of [1, -1]) {
        const e = side * (hw + 1.85);
        at(track, i * 28 + (side > 0 ? 0 : 14), e, o);
        dummy.position.set(o.x, field.groundHeight(o.x, o.z) + bank(e, i * 28) - 0.1, o.z);
        dummy.rotation.set((rnd() - 0.5) * 0.1, 0, (rnd() - 0.5) * 0.1);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        sticks.setMatrixAt(c2++, dummy.matrix);
      }
    }
    dummy.rotation.set(0, 0, 0);
    sticks.frustumCulled = false;
    group.add(sticks);
  }

  // ---- wildlife -------------------------------------------------------------------------------------------
  let ySum = 0;
  for (let i = 0; i < track.n; i += 20) ySum += track.y[i];
  // a moose does not move for a rally car
  for (const c2 of plan.wildlife.critters) if (c2.species !== "swan" && c2.species !== "hare" && c2.species !== "marmot") solid?.addCircle(c2.x, c2.z, 0.42 * c2.s);
  const wild = buildWildlife(plan.wildlife, plan.region, snow, timeU, { x: field.cx, z: field.cz }, ySum / Math.ceil(track.n / 20));
  group.add(wild.group);

  // ---- TV helicopter ---------------------------------------------------------------
  const heli = buildHelicopter();
  heli.group.scale.setScalar(1.15);
  heli.group.userData.dynamic = true;
  group.add(heli.group);
  let hInit = false;
  let hYaw = 0;
  const hp = new THREE.Vector3();

  return {
    group,
    stats: { spectators: total, zones: plan.zones.length, animals: plan.wildlife.critters.length },
    update(dt: number, time: number, car: Vehicle) {
      wild.update(time, car.x, car.z);
      heli.rotor.rotation.y += dt * 41;
      heli.tail.rotation.x += dt * 63;
      const fx = Math.sin(car.yaw);
      const fz = Math.cos(car.yaw);
      // hold station behind and to the side of the car, well above the tree line
      const tx = car.x - fx * 34 + fz * 26;
      const tz = car.z - fz * 34 - fx * 26;
      const ty = car.rootY + 52 + Math.sin(time * 0.6) * 1.6;
      if (!hInit) {
        hp.set(tx, ty, tz);
        hYaw = car.yaw;
        hInit = true;
      }
      hp.x = damp(hp.x, tx, 0.7, dt);
      hp.y = damp(hp.y, ty, 0.7, dt);
      hp.z = damp(hp.z, tz, 0.7, dt);
      hYaw = dampAngle(hYaw, Math.atan2(car.x - hp.x, car.z - hp.z), 1.2, dt);
      heli.group.position.copy(hp);
      heli.group.rotation.set(0.1, hYaw, Math.sin(time * 0.8) * 0.04, "YXZ");
    },
  };
}
