import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type CrowdStyle = "stylized" | "classic";

export interface StylizedVariantSpec {
  id: number;
  name: string;
  geometry: THREE.BufferGeometry;
  isCheering: boolean;
  /** Local-space raised fist anchor (feet at y=0, +Z forward) for handheld flares */
  raisedHandOffset?: THREE.Vector3;
}

const srgb = (hex: number) => new THREE.Color().setHex(hex, THREE.SRGBColorSpace);

interface RingSpec {
  y: number;
  rx: number;
  rz: number;
  ox?: number;
  oz?: number;
  colorHex?: number;
}

/** Deterministic integer hash for subtle per-facet fabric fold shading */
function facetHash(i: number): number {
  let h = (i * 374761393 + 668265263) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

/**
 * Builds a clean non-indexed faceted lofted prism with optional closed caps,
 * crisp per-triangle flat shading, and fabric fold lightness variation.
 */
function buildLoft(
  rings: RingSpec[],
  segs: number,
  baseHex: number,
  opts?: {
    capBottom?: boolean;
    capTop?: boolean;
    jitter?: number;
    swayBase?: number;
    swayTop?: number;
    flagBase?: number;
    flagTop?: number;
    rotY?: number;
  }
): THREE.BufferGeometry {
  const capBottom = opts?.capBottom ?? true;
  const capTop = opts?.capTop ?? true;
  const jitter = opts?.jitter ?? 0.065;
  const swayBase = opts?.swayBase ?? 0;
  const swayTop = opts?.swayTop ?? 0;
  const flagBase = opts?.flagBase ?? 0;
  const flagTop = opts?.flagTop ?? 0;
  const rotY = opts?.rotY ?? 0;

  const minY = rings[0].y;
  const maxY = rings[rings.length - 1].y;
  const rawSpan = maxY - minY;

  const pos: number[] = [];
  const col: number[] = [];
  const mov: number[] = [];

  const ringPts: [number, number, number][][] = [];
  const ringCols: THREE.Color[] = [];
  const ringSway: number[] = [];
  const ringFlag: number[] = [];

  for (let r = 0; r < rings.length; r++) {
    const sp = rings[r];
    const t =
      Math.abs(rawSpan) > 1e-4
        ? Math.max(0, Math.min(1, (sp.y - minY) / rawSpan))
        : rings.length > 1
          ? r / (rings.length - 1)
          : 0;
    const ox = sp.ox ?? 0;
    const oz = sp.oz ?? 0;
    const pts: [number, number, number][] = [];
    for (let s = 0; s < segs; s++) {
      const a = ((s + 0.5) / segs) * Math.PI * 2 + rotY;
      pts.push([ox + Math.cos(a) * sp.rx, sp.y, oz + Math.sin(a) * sp.rz]);
    }
    ringPts.push(pts);
    ringCols.push(srgb(sp.colorHex ?? baseHex));
    ringSway.push(swayBase + (swayTop - swayBase) * t);
    ringFlag.push(flagBase + (flagTop - flagBase) * t);
  }

  let triIdx = Math.round((minY * 100 + segs * 17) * 13);
  const pushTri = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    c0: THREE.Color,
    c1: THREE.Color,
    c2: THREE.Color,
    m0: [number, number],
    m1: [number, number],
    m2: [number, number]
  ) => {
    triIdx++;
    const shade = 1 + (facetHash(triIdx) - 0.5) * 2 * jitter;
    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    col.push(
      Math.min(1, c0.r * shade), Math.min(1, c0.g * shade), Math.min(1, c0.b * shade),
      Math.min(1, c1.r * shade), Math.min(1, c1.g * shade), Math.min(1, c1.b * shade),
      Math.min(1, c2.r * shade), Math.min(1, c2.g * shade), Math.min(1, c2.b * shade)
    );
    mov.push(m0[0], m0[1], m1[0], m1[1], m2[0], m2[1]);
  };

  for (let r = 0; r < rings.length - 1; r++) {
    const a = ringPts[r];
    const b = ringPts[r + 1];
    const ca = ringCols[r];
    const cb = ringCols[r + 1];
    const ma: [number, number] = [ringSway[r], ringFlag[r]];
    const mb: [number, number] = [ringSway[r + 1], ringFlag[r + 1]];
    for (let s = 0; s < segs; s++) {
      const n = (s + 1) % segs;
      pushTri(a[s], b[n], a[n], ca, cb, ca, ma, mb, ma);
      pushTri(a[s], b[s], b[n], ca, cb, cb, ma, mb, mb);
    }
  }

  if (capBottom) {
    const r0 = rings[0];
    const pts = ringPts[0];
    const c = ringCols[0];
    const ctr: [number, number, number] = [r0.ox ?? 0, r0.y, r0.oz ?? 0];
    const m: [number, number] = [ringSway[0], ringFlag[0]];
    for (let s = 0; s < segs; s++) {
      const n = (s + 1) % segs;
      pushTri(ctr, pts[s], pts[n], c, c, c, m, m, m);
    }
  }

  if (capTop) {
    const last = rings.length - 1;
    const rt = rings[last];
    const pts = ringPts[last];
    const c = ringCols[last];
    const ctr: [number, number, number] = [rt.ox ?? 0, rt.y, rt.oz ?? 0];
    const m: [number, number] = [ringSway[last], ringFlag[last]];
    for (let s = 0; s < segs; s++) {
      const n = (s + 1) % segs;
      pushTri(ctr, pts[n], pts[s], c, c, c, m, m, m);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aMove", new THREE.Float32BufferAttribute(mov, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Builds a clean non-indexed faceted tube between two 3D points (arms, boots, straps, poles).
 */
function buildLimb(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  r0: number,
  r1: number,
  segs: number,
  hex: number,
  opts?: {
    sx?: number;
    sz?: number;
    jitter?: number;
    sway0?: number;
    sway1?: number;
    flag0?: number;
    flag1?: number;
  }
): THREE.BufferGeometry {
  const dir = p1.clone().sub(p0);
  const len = Math.max(0.001, dir.length());
  const localRings: RingSpec[] = [
    { y: 0, rx: r0 * (opts?.sx ?? 1), rz: r0 * (opts?.sz ?? 1) },
    { y: len, rx: r1 * (opts?.sx ?? 1), rz: r1 * (opts?.sz ?? 1) },
  ];
  const g = buildLoft(localRings, segs, hex, {
    jitter: opts?.jitter ?? 0.06,
    swayBase: opts?.sway0 ?? 0,
    swayTop: opts?.sway1 ?? 0,
    flagBase: opts?.flag0 ?? 0,
    flagTop: opts?.flag1 ?? 0,
  });
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const mat = new THREE.Matrix4().compose(p0, quat, new THREE.Vector3(1, 1, 1));
  g.applyMatrix4(mat);
  g.computeVertexNormals();
  return g;
}

function buildBoxPart(
  w: number,
  h: number,
  d: number,
  hex: number,
  pos: [number, number, number],
  rot?: [number, number, number],
  opts?: { jitter?: number; sway?: number; flag?: number }
): THREE.BufferGeometry {
  const base = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  base.deleteAttribute("uv");
  const count = base.getAttribute("position").count;
  const c = srgb(hex);
  const col = new Float32Array(count * 3);
  const mov = new Float32Array(count * 2);
  const jitter = opts?.jitter ?? 0.05;
  const sway = opts?.sway ?? 0;
  const flag = opts?.flag ?? 0;
  for (let i = 0; i < count; i += 3) {
    const shade = 1 + (facetHash(i + Math.round(pos[0] * 31 + pos[1] * 19)) - 0.5) * 2 * jitter;
    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      col[idx * 3] = Math.min(1, c.r * shade);
      col[idx * 3 + 1] = Math.min(1, c.g * shade);
      col[idx * 3 + 2] = Math.min(1, c.b * shade);
      mov[idx * 2] = sway;
      mov[idx * 2 + 1] = flag;
    }
  }
  base.setAttribute("color", new THREE.BufferAttribute(col, 3));
  base.setAttribute("aMove", new THREE.BufferAttribute(mov, 2));
  if (rot) {
    const e = new THREE.Euler(rot[0], rot[1], rot[2], "YXZ");
    base.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(e));
  }
  base.translate(pos[0], pos[1], pos[2]);
  base.computeVertexNormals();
  return base;
}

/** Builds a clean two-sided faceted quad (used for capes, flags, scarf tails) */
function buildQuad(
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  hex: number,
  movA: [number, number],
  movB: [number, number],
  movC: [number, number],
  movD: [number, number],
  jitter = 0.04
): THREE.BufferGeometry {
  const clr = srgb(hex);
  const shade1 = 1 + (facetHash(Math.round((a[0] + b[1] + c[2]) * 100)) - 0.5) * 2 * jitter;
  const shade2 = 1 + (facetHash(Math.round((c[0] + d[1] + a[2]) * 100) + 7) - 0.5) * 2 * jitter;
  const pos = [
    ...a, ...b, ...c, ...a, ...c, ...d,
    ...a, ...c, ...b, ...a, ...d, ...c,
  ];
  const col = [
    clr.r * shade1, clr.g * shade1, clr.b * shade1,
    clr.r * shade1, clr.g * shade1, clr.b * shade1,
    clr.r * shade1, clr.g * shade1, clr.b * shade1,
    clr.r * shade2, clr.g * shade2, clr.b * shade2,
    clr.r * shade2, clr.g * shade2, clr.b * shade2,
    clr.r * shade2, clr.g * shade2, clr.b * shade2,
    clr.r * shade1, clr.g * shade1, clr.b * shade1,
    clr.r * shade1, clr.g * shade1, clr.b * shade1,
    clr.r * shade1, clr.g * shade1, clr.b * shade1,
    clr.r * shade2, clr.g * shade2, clr.b * shade2,
    clr.r * shade2, clr.g * shade2, clr.b * shade2,
    clr.r * shade2, clr.g * shade2, clr.b * shade2,
  ];
  const mov = [
    ...movA, ...movB, ...movC, ...movA, ...movC, ...movD,
    ...movA, ...movC, ...movB, ...movA, ...movD, ...movC,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aMove", new THREE.Float32BufferAttribute(mov, 2));
  g.computeVertexNormals();
  return g;
}

interface CharacterStyle {
  id: number;
  name: string;
  jacketHex: number;
  pantsHex: number;
  bootHex: number;
  skinHex: number;
  hairHex: number;
  slim?: boolean;
  longCoat?: boolean;
  /** Shoulder -> Elbow -> Wrist (local coordinates: +X left, -X right, +Z forward) */
  armL: [[number, number, number], [number, number, number], [number, number, number]];
  armR: [[number, number, number], [number, number, number], [number, number, number]];
  sleeveHex?: number;
  headwear?:
    | { kind: "cap"; hex: number; patchHex?: number }
    | { kind: "beanie"; hex: number }
    | { kind: "ponytail"; hex: number }
    | { kind: "tophat" }
    | { kind: "poncho_hood"; hex: number; beanieHex: number }
    | { kind: "hair" };
  beard?: boolean;
  mouthOpen?: boolean;
  chestLogo?: number;
  capeFinland?: boolean;
  ponchoShell?: number;
  scarfHex?: number;
  backpackHex?: number;
  prop?: "binoculars" | "can" | "phone" | "finland_flag";
  raisedHandOffset?: THREE.Vector3;
}

const SKIN_LIGHT = 0xe8bfa0;
const SKIN_WARM = 0xdfb190;
const SKIN_FAIR = 0xf0cbb0;
const JEANS_BLUE = 0x26426c;
const JEANS_DARK = 0x22334d;
const PANTS_CHARCOAL = 0x2a2d33;
const PANTS_SLATE = 0x353b45;
const BOOT_BLACK = 0x22252a;
const BOOT_TAN = 0x8a775e;
const BOOT_BROWN = 0x67503d;

const STYLES: CharacterStyle[] = [
  // 0: Blue Jacket Fan — cobalt jacket & cap, right arm raised pumping fist, cheering!
  {
    id: 0,
    name: "Cobalt Cheer Fan",
    jacketHex: 0x165cd4,
    pantsHex: JEANS_DARK,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_LIGHT,
    hairHex: 0x2a221d,
    beard: true,
    mouthOpen: true,
    chestLogo: 0xeaf0ff,
    headwear: { kind: "cap", hex: 0x1450c4, patchHex: 0xf4f7ff },
    armR: [[-0.20, 1.33, 0.0], [-0.28, 1.59, 0.08], [-0.23, 1.84, 0.14]],
    armL: [[0.20, 1.33, 0.0], [0.23, 1.07, 0.03], [0.22, 0.84, 0.08]],
    raisedHandOffset: new THREE.Vector3(-0.23, 1.88, 0.14),
  },
  // 1: Berry Parka Binoculars Woman — ponytail, crimson parka, holding twin binoculars to eyes
  {
    id: 1,
    name: "Binoculars Woman",
    jacketHex: 0x962441,
    pantsHex: PANTS_CHARCOAL,
    bootHex: BOOT_TAN,
    skinHex: SKIN_FAIR,
    hairHex: 0x5c3c28,
    slim: true,
    chestLogo: 0xf4e4ea,
    headwear: { kind: "ponytail", hex: 0x5c3c28 },
    armR: [[-0.18, 1.30, 0.0], [-0.22, 1.24, 0.20], [-0.07, 1.53, 0.17]],
    armL: [[0.18, 1.30, 0.0], [0.22, 1.24, 0.20], [0.07, 1.53, 0.17]],
    prop: "binoculars",
  },
  // 2: Safety-Orange Clapping Fan — charcoal cap, clapping hands in front of chest
  {
    id: 2,
    name: "Orange Clapping Fan",
    jacketHex: 0xff7812,
    pantsHex: PANTS_CHARCOAL,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_WARM,
    hairHex: 0x2d241e,
    beard: true,
    headwear: { kind: "cap", hex: 0x2e3138 },
    armR: [[-0.20, 1.33, 0.0], [-0.24, 1.08, 0.14], [-0.04, 1.21, 0.26]],
    armL: [[0.20, 1.33, 0.0], [0.24, 1.08, 0.14], [0.04, 1.21, 0.26]],
  },
  // 3: Olive Parka Crossed-Arms Fan — black beanie, blue jeans, arms folded across chest
  {
    id: 3,
    name: "Olive Beanie Fan",
    jacketHex: 0x45533c,
    pantsHex: JEANS_BLUE,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_LIGHT,
    hairHex: 0x302620,
    headwear: { kind: "beanie", hex: 0x23262c },
    armR: [[-0.20, 1.33, 0.0], [-0.22, 1.09, 0.14], [0.11, 1.15, 0.18]],
    armL: [[0.20, 1.33, 0.0], [0.22, 1.12, 0.13], [-0.10, 1.17, 0.17]],
  },
  // 4: Finland Superfan — Nordic cross top hat + Finland cape, left fist cheering
  {
    id: 4,
    name: "Finland Superfan",
    jacketHex: 0x103da6,
    pantsHex: JEANS_BLUE,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_FAIR,
    hairHex: 0x362a23,
    mouthOpen: true,
    chestLogo: 0xf4f7ff,
    headwear: { kind: "tophat" },
    capeFinland: true,
    armR: [[-0.20, 1.33, 0.0], [-0.22, 1.07, 0.03], [-0.22, 0.85, 0.07]],
    armL: [[0.20, 1.33, 0.0], [0.29, 1.59, 0.07], [0.24, 1.84, 0.13]],
    raisedHandOffset: new THREE.Vector3(0.24, 1.88, 0.13),
  },
  // 5: Neon Hi-Vis Jacket Fan — bright neon yellow-lime jacket, black cap, drink can
  {
    id: 5,
    name: "Hi-Vis Drink Can Fan",
    jacketHex: 0xc2e619,
    pantsHex: PANTS_SLATE,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_WARM,
    hairHex: 0x2b241f,
    headwear: { kind: "cap", hex: 0x22252b },
    armR: [[-0.20, 1.33, 0.0], [-0.23, 1.07, 0.05], [-0.20, 0.86, 0.10]],
    armL: [[0.20, 1.33, 0.0], [0.23, 1.07, 0.16], [0.06, 1.22, 0.24]],
    prop: "can",
  },
  // 6: Scarf Cheering Woman — grey knit scarf, knee-length coat, both arms V-victory
  {
    id: 6,
    name: "Scarf Victory Woman",
    jacketHex: 0x2f3237,
    pantsHex: JEANS_BLUE,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_FAIR,
    hairHex: 0x563927,
    slim: true,
    longCoat: true,
    mouthOpen: true,
    scarfHex: 0x7d838b,
    headwear: { kind: "ponytail", hex: 0x563927 },
    armR: [[-0.18, 1.31, 0.0], [-0.29, 1.58, 0.06], [-0.26, 1.85, 0.12]],
    armL: [[0.18, 1.31, 0.0], [0.29, 1.58, 0.06], [0.26, 1.85, 0.12]],
    raisedHandOffset: new THREE.Vector3(0.26, 1.89, 0.12),
  },
  // 7: Frosted Clear Rain Poncho Fan — translucent-look hooded poncho + smartphone
  {
    id: 7,
    name: "Clear Poncho Phone Fan",
    jacketHex: 0x3b3f47,
    sleeveHex: 0x9aa1aa,
    pantsHex: JEANS_BLUE,
    bootHex: BOOT_BROWN,
    skinHex: SKIN_WARM,
    hairHex: 0x26201c,
    beard: true,
    ponchoShell: 0xc8cdd4,
    headwear: { kind: "poncho_hood", hex: 0xd0d5dc, beanieHex: 0x262930 },
    armR: [[-0.20, 1.32, 0.0], [-0.22, 1.09, 0.14], [-0.04, 1.25, 0.25]],
    armL: [[0.20, 1.32, 0.0], [0.22, 1.09, 0.14], [0.05, 1.25, 0.25]],
    prop: "phone",
  },
  // 8: Slate Jacket Backpack Shouting Fan — backpack straps, hand cupped to mouth
  {
    id: 8,
    name: "Backpack Shouting Fan",
    jacketHex: 0x2f5077,
    pantsHex: PANTS_SLATE,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_LIGHT,
    hairHex: 0x26201d,
    mouthOpen: true,
    chestLogo: 0xe6eefc,
    backpackHex: 0x232730,
    headwear: { kind: "hair" },
    armR: [[-0.20, 1.33, 0.0], [-0.23, 1.06, 0.03], [-0.22, 0.83, 0.07]],
    armL: [[0.20, 1.33, 0.0], [0.24, 1.25, 0.17], [0.09, 1.48, 0.16]],
  },
  // 9: Charcoal Finland Flag Fan — knit beanie, diagonal wooden pole + Finland flag
  {
    id: 9,
    name: "Finland Flag Fan",
    jacketHex: 0x3c4046,
    pantsHex: JEANS_BLUE,
    bootHex: BOOT_BLACK,
    skinHex: SKIN_WARM,
    hairHex: 0x2c241f,
    beard: true,
    headwear: { kind: "beanie", hex: 0x34383f },
    armR: [[-0.20, 1.33, 0.0], [-0.23, 1.07, 0.04], [-0.22, 0.84, 0.08]],
    armL: [[0.20, 1.33, 0.0], [0.23, 1.08, 0.08], [0.21, 0.88, 0.16]],
    prop: "finland_flag",
  },
];

function buildCharacterGeometry(st: CharacterStyle): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const wScale = st.slim ? 0.90 : 1.0;

  // --- 1. Boots & Separated Tapered Jeans/Trousers (feet strictly grounded at y = 0) ---
  for (const side of [-1, 1]) {
    const hipX = side * (st.slim ? 0.082 : 0.092);
    const footX = side * (st.slim ? 0.095 : 0.11);
    const footZ = side === -1 ? 0.02 : -0.02;

    // Boot heel/ankle collar + tapered faceted toe box
    parts.push(
      buildLoft(
        [
          { y: 0.0, rx: 0.056, rz: 0.085, ox: footX, oz: footZ },
          { y: 0.055, rx: 0.054, rz: 0.075, ox: footX, oz: footZ - 0.01 },
          { y: 0.105, rx: 0.052, rz: 0.058, ox: footX, oz: footZ - 0.015 },
        ],
        7,
        st.bootHex,
        { jitter: 0.05 }
      ),
      // Boot toe cap extending slightly forward (+Z)
      buildLoft(
        [
          { y: 0.0, rx: 0.050, rz: 0.060, ox: footX, oz: footZ + 0.092 },
          { y: 0.038, rx: 0.044, rz: 0.052, ox: footX, oz: footZ + 0.085 },
        ],
        6,
        st.bootHex,
        { jitter: 0.05 }
      ),
      // Pant leg (ankle -> calf -> knee -> upper thigh)
      buildLoft(
        [
          { y: 0.095, rx: 0.062, rz: 0.066, ox: footX, oz: footZ - 0.01 },
          { y: 0.36, rx: 0.070, rz: 0.076, ox: (footX + hipX) * 0.52, oz: footZ * 0.5 },
          { y: 0.50, rx: 0.074, rz: 0.080, ox: (footX + hipX) * 0.45, oz: 0.012 },
          { y: 0.80, rx: 0.088 * wScale, rz: 0.094, ox: hipX, oz: 0.0 },
        ],
        7,
        st.pantsHex,
        { jitter: 0.075 }
      )
    );
  }

  // Pelvis bridge connecting trousers seamlessly under jacket hem
  parts.push(
    buildLoft(
      [
        { y: 0.72, rx: 0.165 * wScale, rz: 0.105 },
        { y: 0.84, rx: 0.172 * wScale, rz: 0.108 },
      ],
      8,
      st.pantsHex,
      { jitter: 0.06, swayBase: 0.08, swayTop: 0.18 }
    )
  );

  // --- 2. Jacket / Coat / Frosted Poncho Torso ---
  if (st.ponchoShell) {
    // Inner dark shirt collar + sleeves emerging below frosted poncho
    parts.push(
      buildLoft(
        [
          { y: 0.82, rx: 0.168, rz: 0.112 },
          { y: 1.35, rx: 0.188, rz: 0.122 },
          { y: 1.40, rx: 0.088, rz: 0.082 },
        ],
        8,
        st.jacketHex,
        { jitter: 0.05, swayBase: 0.15, swayTop: 0.62 }
      ),
      // Frosted faceted clear-style rain poncho outer drape (flared cape-like hem!)
      buildLoft(
        [
          { y: 0.66, rx: 0.255, rz: 0.178, oz: -0.01 },
          { y: 0.94, rx: 0.242, rz: 0.168 },
          { y: 1.24, rx: 0.232, rz: 0.152 },
          { y: 1.39, rx: 0.145, rz: 0.120 },
        ],
        8,
        st.ponchoShell,
        { jitter: 0.085, swayBase: 0.15, swayTop: 0.62, flagBase: 0.35, flagTop: 0.0 }
      )
    );
  } else {
    const hemY = st.longCoat ? 0.64 : 0.75;
    const torsoRings: RingSpec[] = [
      { y: hemY, rx: (st.longCoat ? 0.202 : 0.194) * wScale, rz: 0.125 },
      { y: 0.98, rx: 0.178 * wScale, rz: 0.116 },
      { y: 1.23, rx: 0.204 * wScale, rz: 0.124 },
      { y: 1.36, rx: 0.182 * wScale, rz: 0.110 },
      { y: 1.41, rx: 0.086, rz: 0.080 },
    ];
    parts.push(
      buildLoft(torsoRings, 8, st.jacketHex, {
        jitter: 0.075,
        swayBase: 0.12,
        swayTop: 0.65,
      })
    );
    // Crisp popped jacket collar / hood ridge behind neck
    parts.push(
      buildLoft(
        [
          { y: 1.36, rx: 0.095, rz: 0.095, oz: -0.018 },
          { y: 1.445, rx: 0.098, rz: 0.096, oz: -0.025 },
        ],
        7,
        st.jacketHex,
        { jitter: 0.06, swayBase: 0.62, swayTop: 0.72 }
      )
    );
  }

  // Optional small chest rally team logo patch
  if (st.chestLogo !== undefined) {
    parts.push(
      buildBoxPart(0.052, 0.022, 0.016, st.chestLogo, [-0.085 * wScale, 1.24, 0.118], [0, -0.25, 0], {
        jitter: 0.02,
        sway: 0.56,
      })
    );
  }

  // Optional grey chunky knit scarf (Variant 6)
  if (st.scarfHex !== undefined) {
    parts.push(
      buildLoft(
        [
          { y: 1.34, rx: 0.115, rz: 0.108, oz: 0.008 },
          { y: 1.45, rx: 0.108, rz: 0.104, oz: 0.006 },
        ],
        8,
        st.scarfHex,
        { jitter: 0.08, swayBase: 0.62, swayTop: 0.72 }
      ),
      buildBoxPart(0.062, 0.34, 0.038, st.scarfHex, [0.036, 1.18, 0.118], [0.04, 0.08, -0.04], {
        jitter: 0.07,
        sway: 0.45,
        flag: 0.25,
      }),
      buildBoxPart(0.058, 0.26, 0.034, st.scarfHex, [-0.028, 1.22, 0.122], [0.04, -0.08, 0.03], {
        jitter: 0.07,
        sway: 0.48,
        flag: 0.2,
      })
    );
  }

  // Optional dark backpack + shoulder straps (Variant 8)
  if (st.backpackHex !== undefined) {
    parts.push(
      buildBoxPart(0.24, 0.36, 0.13, st.backpackHex, [0, 1.16, -0.155], [-0.06, 0, 0], {
        jitter: 0.06,
        sway: 0.48,
      }),
      buildBoxPart(0.038, 0.34, 0.025, st.backpackHex, [-0.105, 1.21, 0.108], [-0.14, 0.12, 0], {
        jitter: 0.04,
        sway: 0.52,
      }),
      buildBoxPart(0.038, 0.34, 0.025, st.backpackHex, [0.105, 1.21, 0.108], [-0.14, -0.12, 0], {
        jitter: 0.04,
        sway: 0.52,
      })
    );
  }

  // Optional Finland Nordic-cross cape draped from shoulders behind back (Variant 4)
  if (st.capeFinland) {
    const sy = 1.38;
    const hy = 0.42;
    // Center white panel + left/right white wings + bold royal-blue Nordic cross stripes
    const FL_BLUE = 0x1043b8;
    const FL_WHITE = 0xf4f6fa;
    // Main white cape sheet across back (3 vertical strips for crisp shoulder wrap)
    parts.push(
      buildQuad([-0.19, sy, -0.07], [0.19, sy, -0.07], [0.27, hy, -0.22], [-0.27, hy, -0.22], FL_WHITE, [0.65, 0], [0.65, 0], [0.2, 0.85], [0.2, 0.85]),
      // Vertical Nordic cross blue stripe down center
      buildQuad([-0.055, sy - 0.02, -0.075], [0.055, sy - 0.02, -0.075], [0.07, hy, -0.225], [-0.07, hy, -0.225], FL_BLUE, [0.64, 0], [0.64, 0], [0.2, 0.85], [0.2, 0.85]),
      // Horizontal Nordic cross blue stripe across mid cape
      buildQuad([-0.23, 0.98, -0.14], [0.23, 0.98, -0.14], [0.245, 0.82, -0.17], [-0.245, 0.82, -0.17], FL_BLUE, [0.42, 0.42], [0.42, 0.42], [0.35, 0.55], [0.35, 0.55]),
      // Side wrap drapes around shoulders/sides
      buildQuad([-0.20, sy, 0.04], [-0.19, sy, -0.07], [-0.27, hy, -0.22], [-0.29, hy + 0.04, 0.04], FL_WHITE, [0.65, 0], [0.65, 0], [0.2, 0.85], [0.2, 0.82]),
      buildQuad([0.19, sy, -0.07], [0.20, sy, 0.04], [0.29, hy + 0.04, 0.04], [0.27, hy, -0.22], FL_BLUE, [0.65, 0], [0.65, 0], [0.2, 0.82], [0.2, 0.85])
    );
  }

  // --- 3. Articulated Two-Segment Arms & Hands ---
  const addArm = (pts: [[number, number, number], [number, number, number], [number, number, number]]) => {
    const sh = new THREE.Vector3(...pts[0]);
    const el = new THREE.Vector3(...pts[1]);
    const wr = new THREE.Vector3(...pts[2]);
    const colArm = st.sleeveHex ?? st.jacketHex;
    const isRaised = wr.y > 1.55;
    const upperSway = 0.65;
    const midSway = isRaised ? 0.90 : 0.55;
    const wristSway = isRaised ? 1.0 : 0.45;

    parts.push(
      buildLimb(sh, el, 0.058 * wScale, 0.050 * wScale, 6, colArm, {
        jitter: 0.07,
        sway0: upperSway,
        sway1: midSway,
      }),
      buildLimb(el, wr, 0.050 * wScale, 0.042 * wScale, 6, colArm, {
        jitter: 0.07,
        sway0: midSway,
        sway1: wristSway,
      }),
      // Skin hand / clenched fist
      buildBoxPart(0.062, 0.068, 0.058, st.skinHex, [wr.x, wr.y, wr.z], [0.15, 0, 0], {
        jitter: 0.04,
        sway: wristSway,
      })
    );
  };
  addArm(st.armL);
  addArm(st.armR);

  // --- 4. Neck, Sculpted Low-Poly Head, Nose, Mouth, Beard & Hair / Hat / Poncho Hood ---
  parts.push(
    // Neck
    buildLoft(
      [
        { y: 1.38, rx: 0.050, rz: 0.052 },
        { y: 1.46, rx: 0.046, rz: 0.048 },
      ],
      6,
      st.skinHex,
      { jitter: 0.03, swayBase: 0.68, swayTop: 0.72 }
    ),
    // Sculpted faceted head (jaw -> cheekbones -> brow -> crown)
    buildLoft(
      [
        { y: 1.44, rx: 0.058 * wScale, rz: 0.068, oz: 0.015 },
        { y: 1.49, rx: 0.076 * wScale, rz: 0.088, oz: 0.012 },
        { y: 1.57, rx: 0.082 * wScale, rz: 0.095, oz: 0.005 },
        { y: 1.65, rx: 0.072 * wScale, rz: 0.084, oz: -0.005 },
      ],
      7,
      st.skinHex,
      { jitter: 0.04, swayBase: 0.72, swayTop: 0.80 }
    ),
    // Low-poly nose wedge
    buildBoxPart(0.024, 0.036, 0.030, st.skinHex, [0, 1.545, 0.098], [-0.25, 0, 0], {
      jitter: 0.03,
      sway: 0.76,
    })
  );

  // Subtle dark brow / eyes band for facial expression readability
  parts.push(
    buildBoxPart(0.084, 0.014, 0.016, 0x26201c, [0, 1.578, 0.090], undefined, { jitter: 0.02, sway: 0.77 })
  );

  if (st.beard) {
    parts.push(
      buildLoft(
        [
          { y: 1.44, rx: 0.061 * wScale, rz: 0.072, oz: 0.016 },
          { y: 1.495, rx: 0.078 * wScale, rz: 0.084, oz: 0.012 },
        ],
        7,
        st.hairHex,
        { jitter: 0.05, swayBase: 0.72, swayTop: 0.74 }
      )
    );
  }

  if (st.mouthOpen) {
    parts.push(
      buildBoxPart(0.032, 0.024, 0.016, 0x2a1414, [0, 1.488, 0.088], undefined, { jitter: 0.01, sway: 0.74 })
    );
  }

  // Headwear / Hairstyle
  const hw = st.headwear ?? { kind: "hair" };
  if (hw.kind === "cap") {
    parts.push(
      buildLoft(
        [
          { y: 1.585, rx: 0.088, rz: 0.102, oz: -0.002 },
          { y: 1.665, rx: 0.080, rz: 0.092, oz: -0.006 },
          { y: 1.69, rx: 0.042, rz: 0.048, oz: -0.006 },
        ],
        7,
        hw.hex,
        { jitter: 0.05, swayBase: 0.78, swayTop: 0.82 }
      ),
      // Curved baseball visor projecting forward (+Z)
      buildBoxPart(0.145, 0.014, 0.095, hw.hex, [0, 1.592, 0.118], [0.16, 0, 0], {
        jitter: 0.03,
        sway: 0.79,
      })
    );
    if (hw.patchHex !== undefined) {
      parts.push(
        buildBoxPart(0.042, 0.024, 0.014, hw.patchHex, [0, 1.632, 0.094], [-0.18, 0, 0], {
          jitter: 0.01,
          sway: 0.80,
        })
      );
    }
  } else if (hw.kind === "beanie") {
    parts.push(
      buildLoft(
        [
          { y: 1.585, rx: 0.090, rz: 0.104, oz: -0.005 },
          { y: 1.63, rx: 0.086, rz: 0.098, oz: -0.008 },
          { y: 1.69, rx: 0.068, rz: 0.078, oz: -0.010 },
          { y: 1.72, rx: 0.032, rz: 0.036, oz: -0.012 },
        ],
        7,
        hw.hex,
        { jitter: 0.07, swayBase: 0.78, swayTop: 0.82 }
      )
    );
  } else if (hw.kind === "ponytail") {
    parts.push(
      buildLoft(
        [
          { y: 1.58, rx: 0.086 * wScale, rz: 0.100, oz: -0.006 },
          { y: 1.665, rx: 0.076 * wScale, rz: 0.088, oz: -0.008 },
        ],
        7,
        hw.hex,
        { jitter: 0.06, swayBase: 0.78, swayTop: 0.81 }
      ),
      // Ponytail sweeping out back (ordered bottom-to-top for outward normals and [0..1] sway/wind blend)
      buildLoft(
        [
          { y: 1.42, rx: 0.018, rz: 0.020, oz: -0.155 },
          { y: 1.48, rx: 0.034, rz: 0.036, oz: -0.145 },
          { y: 1.59, rx: 0.026, rz: 0.028, oz: -0.10 },
        ],
        6,
        hw.hex,
        { jitter: 0.06, swayBase: 0.72, swayTop: 0.78, flagBase: 0.45, flagTop: 0.25 }
      )
    );
  } else if (hw.kind === "tophat") {
    const H_WHITE = 0xf4f6fa;
    const H_BLUE = 0x1043b8;
    parts.push(
      // Wide brim
      buildLoft(
        [
          { y: 1.61, rx: 0.155, rz: 0.165, oz: -0.004 },
          { y: 1.628, rx: 0.152, rz: 0.162, oz: -0.004 },
        ],
        8,
        H_WHITE,
        { jitter: 0.03, swayBase: 0.80, swayTop: 0.81 }
      ),
      // Tall white cylindrical crown
      buildLoft(
        [
          { y: 1.625, rx: 0.095, rz: 0.102, oz: -0.004 },
          { y: 1.885, rx: 0.106, rz: 0.112, oz: -0.004 },
        ],
        8,
        H_WHITE,
        { jitter: 0.03, swayBase: 0.81, swayTop: 0.88 }
      ),
      // Bold Finland Nordic cross stripes around crown
      buildBoxPart(0.214, 0.056, 0.224, H_BLUE, [0, 1.755, -0.004], undefined, { jitter: 0.02, sway: 0.84 }),
      buildBoxPart(0.056, 0.255, 0.228, H_BLUE, [0, 1.755, -0.004], undefined, { jitter: 0.02, sway: 0.84 })
    );
  } else if (hw.kind === "poncho_hood") {
    parts.push(
      // Dark knit beanie peek inside hood
      buildLoft(
        [
          { y: 1.59, rx: 0.084, rz: 0.095, oz: -0.004 },
          { y: 1.66, rx: 0.072, rz: 0.082, oz: -0.006 },
        ],
        7,
        hw.beanieHex,
        { jitter: 0.05, swayBase: 0.78, swayTop: 0.81 }
      ),
      // Outer frosted hooded cowl framing head/sides
      buildLoft(
        [
          { y: 1.38, rx: 0.135, rz: 0.125, oz: -0.015 },
          { y: 1.58, rx: 0.115, rz: 0.118, oz: -0.018 },
          { y: 1.70, rx: 0.095, rz: 0.110, oz: -0.018 },
        ],
        7,
        hw.hex,
        { jitter: 0.07, swayBase: 0.65, swayTop: 0.82 }
      )
    );
  } else {
    // Sculpted swept-back hair
    parts.push(
      buildLoft(
        [
          { y: 1.585, rx: 0.088, rz: 0.102, oz: -0.004 },
          { y: 1.655, rx: 0.085, rz: 0.098, oz: -0.002 },
          { y: 1.69, rx: 0.062, rz: 0.076, oz: -0.006 },
        ],
        7,
        st.hairHex,
        { jitter: 0.06, swayBase: 0.78, swayTop: 0.82 }
      )
    );
  }

  // --- 5. Signature Handheld Props ---
  if (st.prop === "binoculars") {
    parts.push(
      buildBoxPart(0.044, 0.042, 0.115, 0x1a1d22, [-0.036, 1.565, 0.135], undefined, { jitter: 0.04, sway: 0.78 }),
      buildBoxPart(0.044, 0.042, 0.115, 0x1a1d22, [0.036, 1.565, 0.135], undefined, { jitter: 0.04, sway: 0.78 }),
      buildBoxPart(0.05, 0.022, 0.04, 0x2e343e, [0, 1.565, 0.125], undefined, { jitter: 0.03, sway: 0.78 })
    );
  } else if (st.prop === "can") {
    parts.push(
      buildLoft(
        [
          { y: 1.19, rx: 0.032, rz: 0.032, ox: 0.035, oz: 0.255 },
          { y: 1.30, rx: 0.032, rz: 0.032, ox: 0.035, oz: 0.255 },
        ],
        7,
        0x1d70d8,
        { jitter: 0.03, swayBase: 0.50, swayTop: 0.52 }
      ),
      buildLoft(
        [
          { y: 1.30, rx: 0.029, rz: 0.029, ox: 0.035, oz: 0.255 },
          { y: 1.312, rx: 0.026, rz: 0.026, ox: 0.035, oz: 0.255 },
        ],
        7,
        0xdde3ec,
        { jitter: 0.02, swayBase: 0.52, swayTop: 0.52 }
      )
    );
  } else if (st.prop === "phone") {
    parts.push(
      buildBoxPart(0.058, 0.110, 0.014, 0x15181d, [0.01, 1.28, 0.27], [-0.22, 0.1, 0], {
        jitter: 0.02,
        sway: 0.52,
      })
    );
  } else if (st.prop === "finland_flag") {
    // Diagonal wooden stick held in left hand + crisp draping Finland Nordic-cross hand flag
    const pBase = new THREE.Vector3(0.16, 0.90, 0.05);
    const pTip = new THREE.Vector3(0.42, 0.52, 0.44);
    parts.push(buildLimb(pBase, pTip, 0.014, 0.012, 5, 0x8b623c, { jitter: 0.04, sway0: 0.45, sway1: 0.3 }));

    // Draped triangle/quad flag hanging below diagonal stick
    const F_WHITE = 0xf4f6fa;
    const F_BLUE = 0x1043b8;
    const midPole: [number, number, number] = [0.27, 0.74, 0.21];
    const tipPole: [number, number, number] = [0.41, 0.53, 0.42];
    const botMid: [number, number, number] = [0.24, 0.36, 0.18];
    const botTip: [number, number, number] = [0.36, 0.22, 0.38];
    parts.push(
      buildQuad(midPole, tipPole, botTip, botMid, F_WHITE, [0.35, 0.1], [0.25, 0.75], [0.15, 0.9], [0.2, 0.3]),
      // Crisp blue Nordic cross bands printed onto the hanging hand flag
      buildQuad([0.31, 0.68, 0.27], [0.36, 0.60, 0.35], [0.31, 0.28, 0.30], [0.26, 0.33, 0.22], F_BLUE, [0.3, 0.35], [0.27, 0.55], [0.17, 0.72], [0.2, 0.45]),
      buildQuad([0.255, 0.55, 0.20], [0.385, 0.38, 0.40], [0.375, 0.31, 0.39], [0.248, 0.48, 0.19], F_BLUE, [0.28, 0.25], [0.2, 0.8], [0.18, 0.85], [0.25, 0.3])
    );
  }

  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  if (!merged) throw new Error(`Failed to merge stylized spectator ${st.id}`);
  merged.computeBoundingSphere();
  return merged;
}

export function buildStylizedSpectatorVariants(): StylizedVariantSpec[] {
  return STYLES.map((st) => ({
    id: st.id,
    name: st.name,
    geometry: buildCharacterGeometry(st),
    isCheering: st.id === 0 || st.id === 2 || st.id === 4 || st.id === 6 || st.id === 8,
    raisedHandOffset: st.raisedHandOffset?.clone(),
  }));
}

/**
 * Crisp faceted MeshStandardMaterial for stylized low-poly spectators.
 * - `liveAnimated: true` reads `attribute vec3 aAnim` (`phase, freq, excite`) for energetic
 *   jump/arm-pump excitement when rally cars blast past.
 * - `liveAnimated: false` uses deterministic `instanceMatrix[3]` world coords for zero-overhead
 *   gentle crowd cheering & cape/flag wind flutter across thousands of stage spectators.
 */
export function createStylizedSpectatorMaterial(
  timeU: { value: number },
  opts?: { liveAnimated?: boolean }
): THREE.MeshStandardMaterial {
  const liveAnimated = !!opts?.liveAnimated;
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.85,
    metalness: 0.03,
  });

  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeU;
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uTime;
        attribute vec2 aMove;
        ${liveAnimated ? "attribute vec3 aAnim;" : ""}`
      )
      .replace(
        "#include <begin_vertex>",
        liveAnimated
          ? `#include <begin_vertex>
            #ifdef USE_INSTANCING
            float ph = aAnim.x;
            float fr = aAnim.y;
            float ex = aAnim.z;
            float hopPhase = uTime * (fr + ex * 4.4) + ph;
            float hop = pow(max(0.0, sin(hopPhase)), 2.2) * (0.025 + ex * 0.19);
            float lean = sin(hopPhase * 0.5) * (0.02 + ex * 0.065) * aMove.x;
            float pump = sin(uTime * (4.6 + ex * 5.2) + ph) * (0.028 + ex * 0.055) * max(0.0, aMove.x - 0.72) * 3.5;
            float wind = sin(uTime * 5.4 + ph * 2.1 + transformed.y * 5.0) * (0.035 + ex * 0.045) * aMove.y;
            transformed.y += hop + pump;
            transformed.z += lean + wind;
            transformed.x += sin(uTime * 2.3 + ph) * 0.014 * aMove.x + wind * 0.45;
            #endif`
          : `#include <begin_vertex>
            #ifdef USE_INSTANCING
            float ph = instanceMatrix[3].x * 1.73 + instanceMatrix[3].z * 2.31;
            float fan = step(0.45, fract(ph * 0.37));
            float hop = abs(sin(uTime * 4.3 + ph)) * 0.045 * fan * (0.35 + aMove.x * 0.65);
            float sway = sin(uTime * 1.6 + ph) * 0.022 * aMove.x;
            float wind = sin(uTime * 4.8 + ph * 1.7 + transformed.y * 4.5) * 0.035 * aMove.y;
            transformed.y += hop;
            transformed.x += sway + wind * 0.4;
            transformed.z += wind;
            #endif`
      );
  };
  mat.customProgramCacheKey = () => (liveAnimated ? "stylized_spec_live_v1" : "stylized_spec_stage_v1");
  return mat;
}
