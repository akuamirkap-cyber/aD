import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CarDesignId, LiveryStyle, VinylPattern } from "../menu/garageData";
import type { CarBodyLook, CarBodyResult, CarWheelMesh } from "./carTypes";
import { buildCelicaBody, buildCelicaWheel } from "./celicaCar";
import { buildCustomGlbBody, buildCustomGlbWheel, isCustomGlbCarId } from "./customGlbCars";
import { createExteriorPeopleCrewOverlay } from "./peopleRallyBridge";

export type StyledCarResult = CarBodyResult & {
  skipMeshes?: THREE.Object3D[];
};
export type StyledWheelMesh = CarWheelMesh;

export interface BotCarPreset {
  design: CarDesignId;
  livery: LiveryStyle;
}

/**
 * Default hero palettes for procedural styled cars:
 *  - celica  : 1991 Toyota Celica GT-Four (Castrol white + sweeping red/green waves)
 *  - impreza : 2004 Subaru Impreza WRX STI (WR Blue Pearl + yellow comet/stars + #1 Monte Carlo)
 */
export const SKETCHFAB_DEFAULT_LIVERIES: Record<"celica" | "impreza", LiveryStyle> = {
  celica: {
    id: 1,
    bodyColor: "#f4f5f2",
    hoodColor: "#14171c",
    roofColor: "#f4f5f2",
    stripeColor: "#0e8543",
    accentColor: "#d61e26",
    hoodStripeColor: "#d61e26",
    plateColor: "#f4f5f2",
    hubColor: "#f2f4f7",
    paintHex: 0xf4f5f2,
    paintMetalness: 0.14,
    number: "3",
    vinylPattern: "castrol",
  },
  impreza: {
    id: 1,
    bodyColor: "#1646b6",
    hoodColor: "#1646b6",
    roofColor: "#1646b6",
    stripeColor: "#f2cf1d",
    accentColor: "#d62228",
    hoodStripeColor: "#f2cf1d",
    plateColor: "#f7f7f5",
    hubColor: "#cfb060",
    paintHex: 0x1646b6,
    paintMetalness: 0.44,
    number: "1",
    vinylPattern: "subaruComet",
  },
};

/**
 * 7 distinct Rival Rallycross & Tandem bot configurations exclusively using
 * Impreza, Celica, Evo IX, and Porsche cars.
 */
export const BOT_FLEET_PRESETS: BotCarPreset[] = [
  {
    design: "imprezawrc",
    livery: {
      id: 1,
      bodyColor: "#1646b6",
      hoodColor: "#1646b6",
      roofColor: "#1646b6",
      stripeColor: "#f2cf1d",
      accentColor: "#ffffff",
      hoodStripeColor: "#f2cf1d",
      plateColor: "#ffffff",
      hubColor: "#d4a638",
      paintHex: 0x1646b6,
      paintMetalness: 0.38,
      number: "5",
    },
  },
  {
    design: "celica",
    livery: {
      id: 2,
      bodyColor: "#d61e26",
      hoodColor: "#16181c",
      roofColor: "#f4f4f0",
      stripeColor: "#f4c41c",
      accentColor: "#f4f4f0",
      hoodStripeColor: "#f4c41c",
      plateColor: "#ffffff",
      hubColor: "#f2f3f5",
      paintHex: 0xd61e26,
      paintMetalness: 0.24,
      number: "7",
      vinylPattern: "chevron",
    },
  },
  {
    design: "evo9",
    livery: {
      id: 1,
      bodyColor: "#c8cdd4",
      hoodColor: "#16191f",
      roofColor: "#c8cdd4",
      stripeColor: "#d61e26",
      accentColor: "#14181c",
      hoodStripeColor: "#d61e26",
      plateColor: "#ffffff",
      hubColor: "#d4d8de",
      paintHex: 0xc8cdd4,
      paintMetalness: 0.36,
      number: "9",
    },
  },
  {
    design: "celica",
    livery: {
      ...SKETCHFAB_DEFAULT_LIVERIES.celica,
      id: 1,
      paintHex: 0xffffff,
      number: "1",
    },
  },
  {
    design: "porsche924",
    livery: {
      id: 1,
      bodyColor: "#f2f4f7",
      hoodColor: "#16181c",
      roofColor: "#f2f4f7",
      stripeColor: "#d61e26",
      accentColor: "#181a1f",
      hoodStripeColor: "#d61e26",
      plateColor: "#ffffff",
      hubColor: "#c9a042",
      paintHex: 0xf2f4f7,
      paintMetalness: 0.24,
      number: "4",
    },
  },
  {
    design: "evo9dirt2",
    livery: {
      id: 1,
      bodyColor: "#d82228",
      hoodColor: "#16181c",
      roofColor: "#f4f5f7",
      stripeColor: "#f4f5f7",
      accentColor: "#16181c",
      hoodStripeColor: "#f4f5f7",
      plateColor: "#ffffff",
      hubColor: "#e6e9ef",
      paintHex: 0xd82228,
      paintMetalness: 0.24,
      number: "43",
    },
  },
  {
    design: "impreza99",
    livery: {
      id: 2,
      bodyColor: "#f4f5f7",
      hoodColor: "#16181c",
      roofColor: "#f4f5f7",
      stripeColor: "#1546b8",
      accentColor: "#f2cf1d",
      hoodStripeColor: "#1546b8",
      plateColor: "#ffffff",
      hubColor: "#d4a638",
      paintHex: 0xf4f5f7,
      paintMetalness: 0.16,
      number: "6",
    },
  },
];

function defaultPatternFor(design: "celica" | "impreza"): VinylPattern {
  return design === "celica" ? "castrol" : "subaruComet";
}

function hexToCss(hex: number): string {
  return "#" + new THREE.Color(hex).getHexString();
}

function resolveStyledPalette(
  design: "celica" | "impreza",
  look: CarBodyLook
): LiveryStyle {
  const heroDef = SKETCHFAB_DEFAULT_LIVERIES[design];
  if (look.livery) {
    if (look.livery.id === 1 && (!look.livery.vinylPattern || look.livery.vinylPattern !== defaultPatternFor(design))) {
      return { ...heroDef };
    }
    return {
      ...heroDef,
      ...look.livery,
      vinylPattern: look.livery.vinylPattern ?? defaultPatternFor(design),
    };
  }
  if (look.color !== undefined) {
    const css = hexToCss(look.color);
    return {
      ...heroDef,
      bodyColor: css,
      paintHex: look.color,
      paintMetalness: look.metalness ?? heroDef.paintMetalness,
      number: look.number ?? heroDef.number,
    };
  }
  return { ...heroDef };
}

// ------------------------------------------------------------------ 3D Parametric Lofted Shell Builder

type Pts = [number, number][];

function hermite(pts: Pts) {
  const n = pts.length;
  const m: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    m[i] = (b[1] - a[1]) / Math.max(1e-4, b[0] - a[0]);
  }
  return (z: number) => {
    if (z <= pts[0][0]) return pts[0][1];
    if (z >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    while (z > pts[i + 1][0]) i++;
    const h = pts[i + 1][0] - pts[i][0];
    const t = (z - pts[i][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * pts[i][1] +
      (t3 - 2 * t2 + t) * h * m[i] +
      (-2 * t3 + 3 * t2) * pts[i + 1][1] +
      (t3 - t2) * h * m[i + 1]
    );
  };
}

interface LoftSpec {
  zRear: number;
  zFront: number;
  ns: number;
  m: number;
  yTop: (z: number) => number;
  yBot: (z: number) => number;
  halfW: (z: number) => number;
  nUp: number;
  nLo: number;
  tumbleStart: number;
  tumbleAmount: number;
  taperR: number;
  taperF: number;
  flareAmp: number;
  wheelA: number;
  wheelB: number;
  archR: number;
  /** glass boundaries */
  beltY: number;
  zA0: number;
  zASlope: number;
  zC0: number;
  zCSlope: number;
  zB: number;
  wsZFront: number;
  wsZBack: number;
  rwZFront: number;
  rwZBack: number;
  wsHalfW: number;
  rwHalfW: number;
  sideGlassMinX: number;
  pillarWidth: number;
}

function buildLoftedShell(spec: LoftSpec): THREE.BufferGeometry {
  const { ns, m, zRear, zFront, yTop, yBot, halfW, nUp, nLo, tumbleStart, tumbleAmount, taperR, taperF, flareAmp, wheelA, wheelB, archR } = spec;
  const pos = new Float32Array(ns * m * 3);
  const glass = new Float32Array(ns * m);

  const tumble = (y: number) => 1 - tumbleAmount * THREE.MathUtils.smoothstep(y, tumbleStart, tumbleStart + 0.46);
  const endTaper = (z: number) => {
    const tr = (z - zRear) / taperR;
    const tf = (zFront - z) / taperF;
    let s = 1;
    if (tr < 1) s = Math.min(s, Math.sqrt(Math.max(0.08, 1 - (1 - tr) * (1 - tr))));
    if (tf < 1) s = Math.min(s, Math.sqrt(Math.max(0.08, 1 - (1 - tf) * (1 - tf))));
    return s;
  };
  const archFlare = (z: number, y: number) => {
    if (flareAmp <= 0) return 0;
    const dF = Math.hypot(z - wheelA, (y - 0.34) * 1.15);
    const dR = Math.hypot(z + wheelB, (y - 0.34) * 1.15);
    const d = Math.min(dF, dR);
    if (d > archR + 0.24 || d < archR - 0.05) return 0;
    const u = 1 - Math.abs(d - (archR + 0.08)) / 0.17;
    return Math.max(0, u) * flareAmp;
  };
  const glassField = (x: number, y: number, z: number) => {
    const ax = Math.abs(x);
    const yt = yTop(z);
    const above = y - spec.beltY;
    const rail = yt - 0.072 - y;
    const zA = spec.zA0 - spec.zASlope * (y - spec.beltY);
    const zC = spec.zC0 + spec.zCSlope * (y - spec.beltY);
    const side = Math.min(above, rail, zA - z, z - zC, ax - spec.sideGlassMinX);
    let sideWin = side;
    if (spec.pillarWidth > 0) {
      const f = Math.min(side, z - (spec.zB + spec.pillarWidth));
      const r = Math.min(side, spec.zB - spec.pillarWidth - z);
      sideWin = Math.max(f, r);
    }
    const ws = Math.min(spec.wsZFront - z, z - spec.wsZBack, y - (spec.beltY + 0.015), spec.wsHalfW - ax);
    const rg = Math.min(spec.rwZFront - z, z - spec.rwZBack, y - (spec.beltY + 0.025), spec.rwHalfW - ax);
    return Math.max(sideWin, ws, rg);
  };

  for (let j = 0; j < ns; j++) {
    const t = j / (ns - 1);
    const z = zRear + (zFront - zRear) * (0.5 - 0.5 * Math.cos(Math.PI * t));
    const s = endTaper(z);
    const yt = yTop(z);
    const yb = yBot(z);
    const yc = (yt + yb) * 0.5;
    const hh = ((yt - yb) * 0.5) * s;
    const w = halfW(z) * s;
    for (let k = 0; k < m; k++) {
      const phi = (k / m) * Math.PI * 2;
      const c = Math.cos(phi);
      const sn = Math.sin(phi);
      const n = sn >= 0 ? nUp : nLo;
      const px = Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
      const py = Math.sign(sn) * Math.pow(Math.abs(sn), 2 / n);
      const y = yc + hh * py;
      const flare = Math.abs(px) > 0.72 && y < spec.beltY + 0.04 ? archFlare(z, y) * Math.sign(px) : 0;
      const x = w * px * tumble(y) + flare;
      const o = (j * m + k) * 3;
      pos[o] = x;
      pos[o + 1] = y;
      pos[o + 2] = z;
      glass[j * m + k] = glassField(x, y, z);
    }
  }

  const idx: number[] = [];
  for (let j = 0; j < ns - 1; j++) {
    for (let k = 0; k < m; k++) {
      const kn = (k + 1) % m;
      const a = j * m + k;
      const b = j * m + kn;
      const c = (j + 1) * m + kn;
      const d = (j + 1) * m + k;
      idx.push(a, b, c, a, c, d);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aGlass", new THREE.BufferAttribute(glass, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function getLoftSpec(design: "celica" | "impreza", wheelA: number, wheelB: number): LoftSpec {
  if (design === "celica") {
    // 1991 Toyota Celica ST185 GT-Four: low, super-round Japanese fastback sports coupe
    return {
      zRear: -2.04,
      zFront: 2.08,
      ns: 148,
      m: 58,
      yTop: hermite([
        [-2.04, 0.70],
        [-1.92, 0.85],
        [-1.72, 0.90],
        [-1.36, 1.03],
        [-0.95, 1.25],
        [-0.44, 1.33],
        [0.05, 1.32],
        [0.58, 0.91],
        [0.95, 0.84],
        [1.46, 0.76],
        [1.82, 0.67],
        [2.00, 0.56],
        [2.08, 0.36],
      ]),
      yBot: hermite([
        [-2.04, 0.31],
        [-1.84, 0.235],
        [-1.45, 0.215],
        [1.55, 0.215],
        [1.92, 0.205],
        [2.08, 0.29],
      ]),
      halfW: hermite([
        [-2.04, 0.62],
        [-1.90, 0.80],
        [-1.60, 0.895],
        [-1.29, 0.91],
        [-0.84, 0.875],
        [0.0, 0.865],
        [0.84, 0.87],
        [1.26, 0.91],
        [1.62, 0.88],
        [1.92, 0.79],
        [2.08, 0.62],
      ]),
      nUp: 2.6,
      nLo: 5.4,
      tumbleStart: 0.86,
      tumbleAmount: 0.23,
      taperR: 0.14,
      taperF: 0.15,
      flareAmp: 0.042,
      wheelA,
      wheelB,
      archR: 0.422,
      beltY: 0.905,
      zA0: 0.55,
      zASlope: 0.95,
      zC0: -1.35,
      zCSlope: 0.98,
      zB: -0.34,
      wsZFront: 0.66,
      wsZBack: 0.04,
      rwZFront: -0.78,
      rwZBack: -1.52,
      wsHalfW: 0.61,
      rwHalfW: 0.59,
      sideGlassMinX: 0.56,
      pillarWidth: 0.0,
    };
  }
  // 2004 Subaru Impreza WRX STI Sedan: sculpted 3-box 4-door WRC rally sedan
  return {
    zRear: -2.04,
    zFront: 2.06,
    ns: 148,
    m: 58,
    yTop: hermite([
      [-2.04, 0.80],
      [-1.94, 0.87],
      [-1.32, 0.89],
      [-0.90, 1.335],
      [0.06, 1.34],
      [0.60, 0.895],
      [1.40, 0.81],
      [1.84, 0.74],
      [2.00, 0.57],
      [2.06, 0.35],
    ]),
    yBot: hermite([
      [-2.04, 0.27],
      [-1.78, 0.22],
      [1.76, 0.21],
      [2.06, 0.24],
    ]),
    halfW: hermite([
      [-2.04, 0.68],
      [-1.90, 0.82],
      [-1.29, 0.885],
      [-0.80, 0.855],
      [0.0, 0.85],
      [0.80, 0.855],
      [1.26, 0.885],
      [1.86, 0.82],
      [2.06, 0.65],
    ]),
    nUp: 3.1,
    nLo: 5.5,
    tumbleStart: 0.87,
    tumbleAmount: 0.19,
    taperR: 0.12,
    taperF: 0.14,
    flareAmp: 0.036,
    wheelA,
    wheelB,
    archR: 0.422,
    beltY: 0.90,
    zA0: 0.53,
    zASlope: 0.95,
    zC0: -1.24,
    zCSlope: 0.78,
    zB: -0.34,
    wsZFront: 0.62,
    wsZBack: 0.05,
    rwZFront: -0.86,
    rwZBack: -1.32,
    wsHalfW: 0.61,
    rwHalfW: 0.59,
    sideGlassMinX: 0.56,
    pillarWidth: 0.045,
  };
}

// ------------------------------------------------------------------ 4-View Livery Textures (Side, Top, Front, Rear)

function makeSideVinylTexture(design: "celica" | "impreza", liv: LiveryStyle): THREE.CanvasTexture {
  const W = 2048;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;

  // u=0 front (+2.25), u=W rear (-2.25) so decals & numbers read forward-to-rear without mirroring
  const X = (z: number) => ((2.25 - z) / 4.5) * W;
  const Y = (y: number) => (1 - y / 1.5) * H;
  const pat = liv.vinylPattern ?? defaultPatternFor(design);

  g.fillStyle = liv.bodyColor;
  g.fillRect(0, 0, W, H);

  if (pat === "castrol") {
    // Celica 1991 (sf1.jpg): CLEAN white doors + flowing red & green curves at front bumper/fender, arch edges, rear quarter & C-pillar!
    const green = liv.stripeColor;
    const red = liv.accentColor;

    // Front bumper corner red bar + amber wraparound indicator + green wave rising over front fender
    g.fillStyle = green;
    g.beginPath();
    g.moveTo(X(1.78), Y(0.56));
    g.bezierCurveTo(X(1.45), Y(0.62), X(1.25), Y(0.84), X(0.82), Y(0.84));
    g.lineTo(X(0.76), Y(0.74));
    g.bezierCurveTo(X(1.14), Y(0.75), X(1.38), Y(0.50), X(1.74), Y(0.49));
    g.closePath();
    g.fill();

    g.fillStyle = red;
    g.beginPath();
    g.moveTo(X(1.62), Y(0.60));
    g.bezierCurveTo(X(1.36), Y(0.66), X(1.18), Y(0.81), X(0.90), Y(0.82));
    g.lineTo(X(0.86), Y(0.76));
    g.bezierCurveTo(X(1.12), Y(0.74), X(1.30), Y(0.58), X(1.56), Y(0.55));
    g.closePath();
    g.fill();

    // Amber wraparound front corner signal + red lower corner tip
    g.fillStyle = "#ef8a16";
    g.beginPath();
    g.moveTo(X(1.94), Y(0.54));
    g.lineTo(X(1.64), Y(0.55));
    g.lineTo(X(1.60), Y(0.45));
    g.lineTo(X(1.94), Y(0.45));
    g.closePath();
    g.fill();
    g.fillStyle = red;
    g.fillRect(X(2.08), Y(0.51), X(1.88) - X(2.08), Y(0.43) - Y(0.51));

    // Curved red+green curl immediately behind the front wheel arch (door remains crisp white!)
    g.fillStyle = green;
    g.beginPath();
    g.moveTo(X(0.90), Y(0.22));
    g.bezierCurveTo(X(0.64), Y(0.32), X(0.68), Y(0.60), X(0.95), Y(0.60));
    g.lineTo(X(0.95), Y(0.49));
    g.bezierCurveTo(X(0.78), Y(0.49), X(0.77), Y(0.32), X(0.92), Y(0.22));
    g.closePath();
    g.fill();

    g.fillStyle = red;
    g.beginPath();
    g.moveTo(X(0.84), Y(0.22));
    g.bezierCurveTo(X(0.70), Y(0.32), X(0.74), Y(0.54), X(0.94), Y(0.54));
    g.lineTo(X(0.94), Y(0.38));
    g.bezierCurveTo(X(0.84), Y(0.38), X(0.82), Y(0.30), X(0.90), Y(0.22));
    g.closePath();
    g.fill();

    // Bold sweeping rear quarter red & green C-wave wrapping rear wheel arch
    g.fillStyle = green;
    g.beginPath();
    g.moveTo(X(-0.66), Y(0.42));
    g.bezierCurveTo(X(-0.88), Y(0.78), X(-1.42), Y(0.84), X(-2.06), Y(0.72));
    g.lineTo(X(-2.06), Y(0.54));
    g.bezierCurveTo(X(-1.45), Y(0.66), X(-0.98), Y(0.62), X(-0.80), Y(0.34));
    g.closePath();
    g.fill();

    g.fillStyle = red;
    g.beginPath();
    g.moveTo(X(-0.56), Y(0.32));
    g.bezierCurveTo(X(-0.80), Y(0.65), X(-1.35), Y(0.70), X(-2.06), Y(0.52));
    g.lineTo(X(-2.06), Y(0.30));
    g.bezierCurveTo(X(-1.35), Y(0.48), X(-0.92), Y(0.48), X(-0.68), Y(0.21));
    g.closePath();
    g.fill();

    // Upper window frame green & red sweeping C-pillar curve
    g.fillStyle = green;
    g.beginPath();
    g.moveTo(X(0.50), Y(0.94));
    g.bezierCurveTo(X(0.10), Y(1.36), X(-0.78), Y(1.36), X(-1.36), Y(0.94));
    g.lineTo(X(-1.48), Y(0.94));
    g.bezierCurveTo(X(-0.86), Y(1.44), X(0.14), Y(1.44), X(0.58), Y(0.94));
    g.closePath();
    g.fill();

    g.fillStyle = red;
    g.beginPath();
    g.moveTo(X(-0.22), Y(1.32));
    g.bezierCurveTo(X(-0.76), Y(1.34), X(-1.24), Y(1.06), X(-1.72), Y(0.86));
    g.lineTo(X(-1.86), Y(0.86));
    g.bezierCurveTo(X(-1.36), Y(1.14), X(-0.80), Y(1.42), X(-0.22), Y(1.40));
    g.closePath();
    g.fill();

    // Crisp little black door handle on white door
    g.fillStyle = "#14161a";
    g.fillRect(X(-0.34), Y(0.77), X(-0.49) - X(-0.34), Y(0.72) - Y(0.77));
  } else if (pat === "subaruComet") {
    // 2004 Subaru Impreza WRC (sf3.jpg): Giant yellow crescent + 6 Pleiades 4-point stars + 3 comet streaks + Monte-Carlo #1
    const yellow = liv.stripeColor;

    // Upper sweeping comet streak across doors & rear quarter
    g.fillStyle = yellow;
    g.beginPath();
    g.moveTo(X(0.46), Y(0.32));
    g.bezierCurveTo(X(0.08), Y(0.48), X(-0.58), Y(0.68), X(-1.72), Y(0.79));
    g.lineTo(X(-1.78), Y(0.71));
    g.bezierCurveTo(X(-0.68), Y(0.60), X(-0.08), Y(0.40), X(0.38), Y(0.27));
    g.closePath();
    g.fill();

    // Bold sweeping lower elliptical crescent wrapping star cluster
    g.beginPath();
    g.moveTo(X(0.42), Y(0.30));
    g.bezierCurveTo(X(0.02), Y(0.24), X(-0.62), Y(0.28), X(-1.24), Y(0.38));
    g.lineTo(X(-1.32), Y(0.30));
    g.bezierCurveTo(X(-0.62), Y(0.18), X(0.05), Y(0.16), X(0.42), Y(0.30));
    g.closePath();
    g.fill();

    // Two intermediate sweeping yellow comet ribbons shooting onto rear flank
    g.beginPath();
    g.moveTo(X(-0.08), Y(0.49));
    g.bezierCurveTo(X(-0.56), Y(0.58), X(-1.12), Y(0.68), X(-1.74), Y(0.68));
    g.lineTo(X(-1.72), Y(0.61));
    g.bezierCurveTo(X(-1.08), Y(0.58), X(-0.54), Y(0.50), X(-0.08), Y(0.49));
    g.closePath();
    g.fill();

    g.beginPath();
    g.moveTo(X(-0.34), Y(0.42));
    g.bezierCurveTo(X(-0.78), Y(0.49), X(-1.26), Y(0.56), X(-1.76), Y(0.58));
    g.lineTo(X(-1.74), Y(0.52));
    g.bezierCurveTo(X(-1.24), Y(0.49), X(-0.78), Y(0.42), X(-0.34), Y(0.42));
    g.closePath();
    g.fill();

    // Classic 6-star Subaru Pleiades cluster inside the ellipse
    const drawStar = (cx: number, cy: number, r: number) => {
      g.fillStyle = yellow;
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        const rad = i % 2 === 0 ? r : r * 0.25;
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
      g.fill();
    };
    drawStar(X(-0.16), Y(0.43), 38);
    drawStar(X(-0.40), Y(0.50), 18);
    drawStar(X(-0.53), Y(0.42), 16);
    drawStar(X(-0.39), Y(0.36), 16);
    drawStar(X(-0.65), Y(0.47), 15);
    drawStar(X(-0.64), Y(0.37), 14);

    // "SUBARU" yellow script along bottom of door star field
    g.fillStyle = yellow;
    g.font = "900 32px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.fillText("SUBARU", X(-0.48), Y(0.28));

    // Red & white Rallye Monte Carlo #1 plate right below side mirror
    const rpX0 = X(0.62);
    const rpX1 = X(0.14);
    const rpY0 = Y(0.75);
    const rpY1 = Y(0.58);
    g.fillStyle = "#d61e26";
    g.fillRect(rpX0, rpY0, rpX1 - rpX0, rpY1 - rpY0);
    g.fillStyle = "#ffffff";
    g.fillRect(rpX0 + 4, rpY0 + 4, 42, rpY1 - rpY0 - 8);
    g.fillStyle = "#111216";
    g.font = "900 42px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(liv.number, rpX0 + 25, (rpY0 + rpY1) * 0.5 + 2);

    // Tiny sponsor markings (DENSO, PIAA, STI, MOTUL) matching sf3.jpg
    g.fillStyle = yellow;
    g.font = "800 22px Arial, Helvetica, sans-serif";
    g.fillText("DENSO", X(0.92), Y(0.55));
    g.fillText("MOTUL", X(-1.84), Y(0.34));
    g.fillStyle = "#ffffff";
    g.font = "800 24px Arial, Helvetica, sans-serif";
    g.fillText("STI", X(-1.72), Y(0.73));
  } else if (pat === "chevron") {
    g.fillStyle = "#16181d";
    g.fillRect(0, Y(0.30), W, Y(0.0) - Y(0.30));
    for (const [oz, col] of [[0.45, liv.stripeColor], [0.10, liv.accentColor], [-0.25, liv.stripeColor]] as [number, string][]) {
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(X(oz), Y(0.28));
      g.lineTo(X(oz - 0.16), Y(0.28));
      g.lineTo(X(oz - 0.52), Y(0.56));
      g.lineTo(X(oz - 0.16), Y(0.84));
      g.lineTo(X(oz), Y(0.84));
      g.lineTo(X(oz - 0.36), Y(0.56));
      g.closePath();
      g.fill();
    }
    g.fillStyle = liv.plateColor;
    g.beginPath();
    g.arc(X(-0.92), Y(0.56), 72, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#14161a";
    g.font = "900 88px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(liv.number, X(-0.92), Y(0.56) + 3);
  } else if (pat === "racingStripes") {
    g.fillStyle = liv.stripeColor;
    g.fillRect(0, Y(0.58), W, Y(0.46) - Y(0.58));
    g.fillStyle = liv.accentColor;
    g.fillRect(0, Y(0.44), W, Y(0.38) - Y(0.44));
    g.fillStyle = "#121418";
    g.fillRect(0, Y(0.25), W, Y(0.0) - Y(0.25));
    g.fillStyle = liv.plateColor;
    g.beginPath();
    g.arc(X(0.05), Y(0.58), 80, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = "#14161a";
    g.stroke();
    g.fillStyle = "#14161a";
    g.font = "900 96px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(liv.number, X(0.05), Y(0.58) + 3);
  } else {
    g.fillStyle = liv.stripeColor;
    g.beginPath();
    g.moveTo(X(2.15), Y(0.18));
    g.lineTo(X(0.55), Y(0.18));
    g.lineTo(X(-0.65), Y(0.88));
    g.lineTo(X(-2.15), Y(0.88));
    g.lineTo(X(-2.15), Y(0.18));
    g.closePath();
    g.fill();
    g.fillStyle = liv.accentColor;
    g.beginPath();
    g.moveTo(X(0.68), Y(0.18));
    g.lineTo(X(0.48), Y(0.18));
    g.lineTo(X(-0.72), Y(0.88));
    g.lineTo(X(-0.52), Y(0.88));
    g.closePath();
    g.fill();
    g.fillStyle = liv.plateColor;
    g.fillRect(X(0.25), Y(0.68), X(-0.30) - X(0.25), Y(0.38) - Y(0.68));
    g.fillStyle = "#14161a";
    g.font = "900 90px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(liv.number, (X(0.25) + X(-0.30)) * 0.5, (Y(0.68) + Y(0.38)) * 0.5 + 3);
  }

  // Subtle door cut panel seams
  g.strokeStyle = "rgba(18, 20, 24, 0.16)";
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(X(0.52), Y(0.24));
  g.lineTo(X(0.52), Y(0.88));
  g.moveTo(X(-0.64), Y(0.24));
  g.lineTo(X(-0.64), Y(0.88));
  g.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeTopVinylTexture(design: "celica" | "impreza", liv: LiveryStyle): THREE.CanvasTexture {
  const W = 512;
  const H = 1024;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;

  const X = (x: number) => ((1.05 - x) / 2.1) * W;
  const Y = (z: number) => (1 - (z + 2.25) / 4.5) * H;
  const pat = liv.vinylPattern ?? defaultPatternFor(design);

  g.fillStyle = liv.bodyColor;
  g.fillRect(0, 0, W, H);

  if (pat === "castrol") {
    // Celica 1991 (sf1.jpg): green + red outer hood splashes + roof edge curves + hood vent black louver
    for (const s of [-1, 1]) {
      g.fillStyle = liv.stripeColor;
      g.beginPath();
      g.moveTo(X(s * 0.36), Y(1.76));
      g.bezierCurveTo(X(s * 0.64), Y(1.54), X(s * 0.80), Y(1.20), X(s * 0.72), Y(0.74));
      g.lineTo(X(s * 0.56), Y(0.74));
      g.bezierCurveTo(X(s * 0.64), Y(1.16), X(s * 0.48), Y(1.48), X(s * 0.24), Y(1.72));
      g.closePath();
      g.fill();

      g.fillStyle = liv.accentColor;
      g.beginPath();
      g.moveTo(X(s * 0.44), Y(1.66));
      g.bezierCurveTo(X(s * 0.68), Y(1.42), X(s * 0.84), Y(1.10), X(s * 0.78), Y(0.74));
      g.lineTo(X(s * 0.68), Y(0.74));
      g.bezierCurveTo(X(s * 0.74), Y(1.08), X(s * 0.56), Y(1.38), X(s * 0.34), Y(1.62));
      g.closePath();
      g.fill();
    }
    // Black hood center intercooler intake patch
    g.fillStyle = "#16191e";
    g.fillRect(X(0.28), Y(1.40), X(-0.28) - X(0.28), Y(1.16) - Y(1.40));

    // Curved green & red roof wrap framing rear roof corners
    g.fillStyle = liv.stripeColor;
    g.fillRect(X(0.68), Y(-0.22), X(-0.68) - X(0.68), Y(-0.46) - Y(-0.22));
    g.fillStyle = liv.accentColor;
    g.fillRect(X(0.68), Y(-0.46), X(-0.68) - X(0.68), Y(-0.72) - Y(-0.46));
    g.fillStyle = liv.roofColor;
    g.fillRect(X(0.46), Y(-0.24), X(-0.46) - X(0.46), Y(-0.70) - Y(-0.24));
  } else if (pat === "subaruComet") {
    // 2004 Impreza (sf3.jpg): roof Rallye Monte Carlo #1 plate + hood Monte-Carlo emblem
    g.fillStyle = liv.roofColor;
    g.fillRect(X(0.72), Y(0.05), X(-0.72) - X(0.72), Y(-1.05) - Y(0.05));
    const px0 = X(0.31);
    const px1 = X(-0.31);
    const py0 = Y(-0.18);
    const py1 = Y(-0.82);
    g.fillStyle = "#d61e26";
    g.fillRect(px0 - 6, py0 - 6, px1 - px0 + 12, py1 - py0 + 12);
    g.fillStyle = "#ffffff";
    g.fillRect(px0, py0 + 28, px1 - px0, py1 - py0 - 34);
    g.fillStyle = "#14161a";
    g.font = "900 104px Arial, Helvetica, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(liv.number, (px0 + px1) * 0.5, (py0 + py1) * 0.5 + 14);

    // Small red Rallye Monte-Carlo plaque in front of hood scoop
    g.fillStyle = "#d61e26";
    g.fillRect(X(0.20), Y(1.72), X(-0.20) - X(0.20), Y(1.48) - Y(1.72));
    g.fillStyle = "#ffffff";
    g.fillRect(X(0.17), Y(1.66), X(-0.17) - X(0.17), Y(1.52) - Y(1.66));
  } else if (pat === "racingStripes") {
    g.fillStyle = liv.roofColor;
    g.fillRect(X(0.74), Y(0.05), X(-0.74) - X(0.74), Y(-1.04) - Y(0.05));
    g.fillStyle = liv.stripeColor;
    g.fillRect(X(0.24), Y(2.05), X(0.04) - X(0.24), Y(-2.05) - Y(2.05));
    g.fillRect(X(-0.04), Y(2.05), X(-0.24) - X(-0.04), Y(-2.05) - Y(2.05));
  } else if (pat === "chevron") {
    g.fillStyle = liv.roofColor;
    g.fillRect(X(0.74), Y(0.05), X(-0.74) - X(0.74), Y(-1.04) - Y(0.05));
    g.fillStyle = liv.stripeColor;
    g.beginPath();
    g.moveTo(X(0), Y(1.85));
    g.lineTo(X(0.68), Y(1.02));
    g.lineTo(X(0.68), Y(0.78));
    g.lineTo(X(0), Y(1.56));
    g.lineTo(X(-0.68), Y(0.78));
    g.lineTo(X(-0.68), Y(1.02));
    g.closePath();
    g.fill();
  } else {
    g.fillStyle = liv.hoodColor;
    g.fillRect(X(0.74), Y(2.05), X(-0.74) - X(0.74), Y(0.68) - Y(2.05));
    g.fillStyle = liv.roofColor;
    g.fillRect(X(0.74), Y(0.05), X(-0.74) - X(0.74), Y(-1.04) - Y(0.05));
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFrontRearTexture(design: "celica" | "impreza", liv: LiveryStyle, isRear: boolean): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;

  const X = (x: number) => ((1.05 - x) / 2.1) * W;
  const Y = (y: number) => (1 - y / 1.5) * H;

  g.fillStyle = liv.bodyColor;
  g.fillRect(0, 0, W, H);

  if (!isRear) {
    if (design === "celica") {
      // Celica 1991 (sf1.jpg): black nose strip between pop-ups, red corner bars, amber turn lights, upper & lower mesh bumper openings!
      g.fillStyle = "#14171c";
      g.fillRect(X(0.68), Y(0.66), X(-0.68) - X(0.68), Y(0.58) - Y(0.66));
      // Red horizontal accent strips under headlights
      g.fillStyle = liv.accentColor;
      for (const s of [-1, 1]) {
        g.fillRect(X(s * 0.66), Y(0.54), X(s * 0.38) - X(s * 0.66), Y(0.49) - Y(0.54));
        g.fillStyle = "#ef8a16";
        g.fillRect(X(s * 0.78), Y(0.54), X(s * 0.65) - X(s * 0.78), Y(0.45) - Y(0.54));
        g.fillStyle = liv.accentColor;
      }
      // Upper black mesh slot + wide lower trapezoidal mesh grille + corner brake ducts
      g.fillStyle = "#1c2026";
      g.fillRect(X(0.36), Y(0.545), X(-0.36) - X(0.36), Y(0.49) - Y(0.545));
      g.fillRect(X(0.42), Y(0.415), X(-0.42) - X(0.42), Y(0.245) - Y(0.415));
      for (const s of [-1, 1]) {
        g.fillRect(X(s * 0.68), Y(0.39), X(s * 0.50) - X(s * 0.68), Y(0.26) - Y(0.39));
      }
      // Tiny red tow triangle below front left corner
      g.fillStyle = liv.accentColor;
      g.beginPath();
      g.moveTo(X(0.38), Y(0.23));
      g.lineTo(X(0.30), Y(0.23));
      g.lineTo(X(0.34), Y(0.18));
      g.closePath();
      g.fill();
    } else {
      // 2004 Impreza (sf3.jpg): black center STI grille + Subaru oval + wide lower mesh bumper + yellow SUBARU nose text + STI fog covers
      g.fillStyle = "#16191f";
      g.fillRect(X(0.26), Y(0.66), X(-0.26) - X(0.26), Y(0.52) - Y(0.66));
      g.fillRect(X(0.42), Y(0.41), X(-0.42) - X(0.42), Y(0.23) - Y(0.41));
      // Subaru oval badge + pink STI corner mark
      g.fillStyle = "#2b62d8";
      g.beginPath();
      g.ellipse(X(0), Y(0.59), 26, 14, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#e83878";
      g.fillRect(X(-0.15), Y(0.60), X(-0.23) - X(-0.15), Y(0.57) - Y(0.60));
      // Yellow SUBARU script above grille
      g.fillStyle = liv.stripeColor;
      g.font = "900 28px Arial, Helvetica, sans-serif";
      g.textAlign = "center";
      g.fillText("SUBARU", X(0), Y(0.70));
      // Fog cover accents & MOTUL/PIAA bumper sponsors
      g.fillStyle = liv.stripeColor;
      g.font = "800 18px Arial, Helvetica, sans-serif";
      g.fillText("MOTUL", X(0.54), Y(0.45));
      g.fillText("MOTUL", X(-0.54), Y(0.45));
    }
  } else {
    // Rear tail fascia
    g.fillStyle = "#16181d";
    g.fillRect(X(0.74), Y(0.72), X(-0.74) - X(0.74), Y(0.56) - Y(0.72));
    for (const s of [-1, 1]) {
      g.fillStyle = "#b81d18";
      g.fillRect(X(s * 0.72), Y(0.71), X(s * 0.42) - X(s * 0.72), Y(0.57) - Y(0.71));
    }
    if (design === "celica") {
      // Rear bumper red & green corner wraps
      g.fillStyle = liv.accentColor;
      g.fillRect(X(0.84), Y(0.52), X(0.60) - X(0.84), Y(0.32) - Y(0.52));
      g.fillRect(X(-0.60), Y(0.52), X(-0.84) - X(-0.60), Y(0.32) - Y(0.52));
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeLoftedPaintMaterial(
  sideTex: THREE.CanvasTexture,
  topTex: THREE.CanvasTexture,
  frontTex: THREE.CanvasTexture,
  rearTex: THREE.CanvasTexture,
  liv: LiveryStyle,
  archR: number,
  wheelA: number,
  wheelB: number,
  flatShaded: boolean
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: liv.paintMetalness,
    roughness: flatShaded ? 0.56 : 0.34,
    clearcoat: flatShaded ? 0.16 : 0.85,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    envMapIntensity: flatShaded ? 0.62 : 0.92,
    flatShading: flatShaded,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCarSide = { value: sideTex };
    sh.uniforms.uCarTop = { value: topTex };
    sh.uniforms.uCarFront = { value: frontTex };
    sh.uniforms.uCarRear = { value: rearTex };
    sh.uniforms.uArch = { value: new THREE.Vector3(wheelA, -wheelB, archR) };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aGlass;\nvarying float vGlass;\nvarying vec3 vCarPos;\nvarying vec3 vCarNorm;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlass = aGlass;\nvCarPos = position;\nvCarNorm = normal;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vGlass;\nvarying vec3 vCarPos;\nvarying vec3 vCarNorm;\nuniform sampler2D uCarSide;\nuniform sampler2D uCarTop;\nuniform sampler2D uCarFront;\nuniform sampler2D uCarRear;\nuniform vec3 uArch;"
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          float gw = max(fwidth(vGlass) * 0.9, 1e-4);
          float bodyA = smoothstep(-gw, gw, -vGlass);
          float aF = length(vCarPos.zy - vec2(uArch.x, 0.335));
          float aR = length(vCarPos.zy - vec2(uArch.y, 0.335));
          float arch = min(aF, aR) - uArch.z;
          if (abs(vCarPos.x) > 0.44) bodyA *= smoothstep(-0.004, 0.004, arch);
          diffuseColor.a = bodyA;
          if (bodyA < 0.02) discard;

          vec3 n = normalize(vCarNorm);
          float sideW = smoothstep(0.45, 0.78, abs(n.x));
          float topW = smoothstep(0.42, 0.76, n.y);
          float frontW = smoothstep(0.45, 0.78, n.z);
          float rearW = smoothstep(0.45, 0.78, -n.z);

          float uS = vCarPos.x >= 0.0
            ? clamp((2.25 - vCarPos.z) / 4.5, 0.004, 0.996)
            : clamp((vCarPos.z + 2.25) / 4.5, 0.004, 0.996);
          float vS = clamp(vCarPos.y / 1.5, 0.004, 0.996);
          vec3 sc = texture2D(uCarSide, vec2(uS, vS)).rgb;

          float uT = clamp((1.05 - vCarPos.x) / 2.1, 0.004, 0.996);
          float vT = clamp((vCarPos.z + 2.25) / 4.5, 0.004, 0.996);
          vec3 tc = texture2D(uCarTop, vec2(uT, vT)).rgb;

          float uFR = clamp((1.05 - vCarPos.x) / 2.1, 0.004, 0.996);
          float vFR = clamp(vCarPos.y / 1.5, 0.004, 0.996);
          vec3 fc = texture2D(uCarFront, vec2(uFR, vFR)).rgb;
          vec3 rc = texture2D(uCarRear, vec2(uFR, vFR)).rgb;

          vec3 col = sc;
          col = mix(col, fc, frontW);
          col = mix(col, rc, rearW);
          col = mix(col, tc, topW);
          col = mix(col, sc, sideW * (1.0 - topW) * 0.65);
          diffuseColor.rgb = col;
          if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.02);
        }`
      );
  };
  mat.customProgramCacheKey = () => (flatShaded ? "sketchfab-loft-flat-v2" : "sketchfab-loft-smooth-v2");
  return mat;
}

function makeLoftedGlassMaterial(design: "celica" | "impreza", withInterior: boolean): THREE.MeshPhysicalMaterial {
  const isClearWrc = design === "impreza";
  const isCelica = design === "celica";
  const mat = new THREE.MeshPhysicalMaterial({
    color: isCelica ? 0x090e26 : isClearWrc ? 0x0e1522 : 0x181c26,
    metalness: 0.04,
    roughness: 0.055,
    ior: 1.54,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.025,
    transparent: true,
    opacity: isClearWrc ? 0.44 : withInterior ? 0.80 : 0.94,
    depthWrite: false,
    envMapIntensity: isClearWrc ? 2.05 : 1.5,
    side: THREE.DoubleSide,
    specularIntensity: 1.0,
  });
  const uCockpitGlass = { value: 0 };
  mat.userData.uCockpit = uCockpitGlass;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCockpit = uCockpitGlass;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aGlass;\nvarying float vGlass;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlass = aGlass;");
    sh.fragmentShader =
      "uniform float uCockpit;\n" +
      sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vGlass;")
        .replace("#include <color_fragment>", "#include <color_fragment>\nif (vGlass < 0.0) discard;")
        .replace(
          "#include <opaque_fragment>",
          `vec3 sfViewDir = normalize(vViewPosition);
          vec3 sfSurfN = normalize(vNormal);
          vec3 sfFaceN = gl_FrontFacing ? sfSurfN : -sfSurfN;
          float sfNdotV = abs(dot(sfSurfN, sfViewDir));
          float sfFresnel = pow(clamp(1.0 - sfNdotV, 0.0, 1.0), 1.5);
          vec3 sfRefl = reflect(-sfViewDir, sfFaceN);
          float sfReflBand = clamp(sfRefl.y * 0.60 + 0.52, 0.0, 1.0);
          float sfGlint = pow(clamp(sfRefl.y * 0.52 + 0.54, 0.0, 1.0), 2.8) * 0.24;
          vec3 sfSkyRefl = mix(vec3(0.56, 0.70, 0.84), vec3(0.95, 0.98, 1.00), sfReflBand) + vec3(sfGlint);
          if (uCockpit > 0.5) {
            diffuseColor.a = 0.0;
            outgoingLight = vec3(0.0);
          }
          #include <opaque_fragment>`
        );
  };
  mat.customProgramCacheKey = () => `sketchfab-glass-${design}-v3`;
  return mat;
}

// ------------------------------------------------------------------ Wheels

let _cachedTireAlbedo: THREE.CanvasTexture | null = null;
let _cachedBrakeRotor: THREE.CanvasTexture | null = null;

/**
 * Clean vulcanized dark rubber tire texture matching LatheGeometry UVs:
 * - Subtle dark charcoal shoulder & crown tread lugs for crisp rolling motion
 * - Clean matte black/dark-charcoal sidewall (no painted white bars) matching Celica rally tires
 */
export function makeTireAlbedoTexture(): THREE.CanvasTexture {
  if (_cachedTireAlbedo) return _cachedTireAlbedo;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d")!;

  g.fillStyle = "#16181c";
  g.fillRect(0, 0, 512, 128);

  // Subtle gravel tread block contrast on the crown (v ~ 0.28..0.72)
  g.fillStyle = "#24282f";
  for (let i = 0; i < 48; i++) {
    const x = (i / 48) * 512;
    g.save();
    g.translate(x, 0);
    g.transform(1, 0, 0.42, 1, 0, 0);
    g.fillRect(0, 34, 6, 60);
    g.restore();
  }
  g.fillStyle = "#121417";
  g.fillRect(0, 61, 512, 6);

  // Subtle molded sidewall rib ring (charcoal on matte rubber)
  g.strokeStyle = "#1f2228";
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 20);
  g.lineTo(512, 20);
  g.moveTo(0, 108);
  g.lineTo(512, 108);
  g.stroke();

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.userData.sharedCached = true;
  _cachedTireAlbedo = t;
  return t;
}

/**
 * Slotted & cross-drilled steel brake rotor face texture (radial cylinder cap UVs centered at 0.5, 0.5)
 */
export function makeBrakeRotorTexture(): THREE.CanvasTexture {
  if (_cachedBrakeRotor) return _cachedBrakeRotor;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d")!;

  g.fillStyle = "#7c838e";
  g.fillRect(0, 0, 256, 256);

  const cx = 128;
  const cy = 128;

  // Brushed concentric steel rings
  for (let r = 46; r <= 122; r += 6) {
    g.strokeStyle = r % 12 === 0 ? "#8d94a0" : "#6b717c";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
  }

  // Dark inner rotor hat
  g.fillStyle = "#2b2f36";
  g.beginPath();
  g.arc(cx, cy, 46, 0, Math.PI * 2);
  g.fill();

  // Swept J-slots + cross-drilled cooling holes for clear rotation readout behind spokes
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.save();
    g.translate(cx, cy);
    g.rotate(a);
    g.strokeStyle = "#202328";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(54, -4);
    g.lineTo(116, 16);
    g.stroke();
    for (let h = 0; h < 3; h++) {
      g.fillStyle = "#191c20";
      g.beginPath();
      g.arc(62 + h * 20, -14 + h * 2, 3.2, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData.sharedCached = true;
  _cachedBrakeRotor = t;
  return t;
}

function buildProceduralWheel(
  wheelStyle: "celica" | "impreza",
  tread: THREE.Texture,
  rimMat: THREE.Material,
  tireMat: THREE.Material,
  discMat: THREE.Material,
  caliperMat: THREE.Material,
  knuckleMat: THREE.Material,
  darkBowlMat: THREE.Material
): StyledWheelMesh {
  const spin = new THREE.Group();
  const tireR = 0.335;
  const rimR = wheelStyle === "impreza" ? 0.228 : 0.224;

  const prof: THREE.Vector2[] = [
    [rimR - 0.004, -0.106],
    [rimR + 0.032, -0.118],
    [tireR - 0.028, -0.120],
    [tireR - 0.006, -0.098],
    [tireR, -0.058],
    [tireR + 0.001, 0.0],
    [tireR, 0.058],
    [tireR - 0.006, 0.098],
    [tireR - 0.028, 0.120],
    [rimR + 0.032, 0.118],
    [rimR - 0.004, 0.106],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const tg = new THREE.LatheGeometry(prof, 64);
  tg.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tg, tireMat);
  tire.castShadow = true;
  spin.add(tire);

  // Dark inner dish bowl behind spokes
  const bowlParts: THREE.BufferGeometry[] = [];
  const innerBacking = new THREE.CylinderGeometry(rimR - 0.018, rimR - 0.018, 0.032, 32);
  innerBacking.rotateZ(Math.PI / 2);
  innerBacking.translate(0.044, 0, 0);
  bowlParts.push(innerBacking);
  const centerCap = new THREE.CylinderGeometry(0.048, 0.054, 0.046, 20);
  centerCap.rotateZ(Math.PI / 2);
  centerCap.translate(0.072, 0, 0);
  bowlParts.push(centerCap);
  const bowlMesh = new THREE.Mesh(mergeGeometries(bowlParts)!, darkBowlMat);
  bowlParts.forEach((p) => p.dispose());
  spin.add(bowlMesh);

  const rimParts: THREE.BufferGeometry[] = [];
  const outerLip = new THREE.TorusGeometry(rimR - 0.004, 0.014, 10, 48);
  outerLip.rotateY(Math.PI / 2);
  outerLip.translate(0.10, 0, 0);
  rimParts.push(outerLip);

  const stepRing = new THREE.CylinderGeometry(rimR, rimR - 0.018, 0.05, 36, 1, true);
  stepRing.rotateZ(Math.PI / 2);
  stepRing.translate(0.076, 0, 0);
  rimParts.push(stepRing);

  const innerBarrel = new THREE.CylinderGeometry(rimR - 0.016, rimR - 0.016, 0.16, 36, 1, true);
  innerBarrel.rotateZ(Math.PI / 2);
  innerBarrel.translate(-0.01, 0, 0);
  rimParts.push(innerBarrel);

  const spokeCount = wheelStyle === "impreza" ? 12 : 5;
  const spokeThick = wheelStyle === "impreza" ? 0.018 : 0.048;
  const spokeLen = rimR - 0.054;
  for (let i = 0; i < spokeCount; i++) {
    const sp = new THREE.BoxGeometry(0.024, spokeLen, spokeThick);
    sp.rotateZ(-0.10);
    sp.translate(0.074, 0.05 + spokeLen * 0.5, 0);
    sp.rotateX((i / spokeCount) * Math.PI * 2);
    rimParts.push(sp);
  }
  // 5 metallic lug studs + discreet valve stem so rotation reads naturally without garish stripes
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const lug = new THREE.CylinderGeometry(0.0095, 0.0095, 0.024, 8);
    lug.rotateZ(Math.PI / 2);
    lug.translate(0.095, Math.cos(a) * 0.034, Math.sin(a) * 0.034);
    rimParts.push(lug);
  }
  const valveStem = new THREE.CylinderGeometry(0.0055, 0.0055, 0.022, 8);
  valveStem.rotateZ(Math.PI / 2);
  valveStem.translate(0.101, -(rimR - 0.020), 0);
  rimParts.push(valveStem);

  const hubRing = new THREE.TorusGeometry(0.056, 0.011, 8, 24);
  hubRing.rotateY(Math.PI / 2);
  hubRing.translate(0.074, 0, 0);
  rimParts.push(hubRing);

  const rim = new THREE.Mesh(mergeGeometries(rimParts)!, rimMat);
  rimParts.forEach((p) => p.dispose());
  rim.castShadow = true;
  spin.add(rim);

  // Polished silver outer rim lip ring on Celica & Widebody OZ wheels
  if (wheelStyle === "celica") {
    const lipGeo = new THREE.TorusGeometry(rimR - 0.002, 0.012, 10, 48);
    lipGeo.rotateY(Math.PI / 2);
    lipGeo.translate(0.103, 0, 0);
    const lipMat = new THREE.MeshStandardMaterial({ color: 0xe6eaf0, metalness: 0.88, roughness: 0.18 });
    spin.add(new THREE.Mesh(lipGeo, lipMat));
  }

  const dg = new THREE.CylinderGeometry(rimR - 0.042, rimR - 0.042, 0.022, 36);
  dg.rotateZ(Math.PI / 2);
  dg.translate(0.014, 0, 0);
  spin.add(new THREE.Mesh(dg, discMat));
  void tread;

  const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.105, 0.088), caliperMat);
  caliper.position.set(0.028, 0.018, -0.135);
  const carrier = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.04, 14), knuckleMat);
  carrier.rotation.z = Math.PI / 2;
  carrier.position.set(-0.022, 0, 0);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.11, 0.06), knuckleMat);
  spine.position.set(-0.055, -0.012, 0);
  const ballLug = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.026, 0.036), knuckleMat);
  ballLug.position.set(-0.1, -0.055, 0);

  return { spin, statics: [caliper, carrier, spine, ballLug] };
}

export function buildStyledWheel(
  design: CarDesignId,
  tread: THREE.Texture,
  rimMat: THREE.Material,
  tireMat: THREE.Material,
  discMat: THREE.Material,
  caliperMat: THREE.Material,
  knuckleMat: THREE.Material,
  darkBowlMat: THREE.Material
): StyledWheelMesh {
  if (design === "celica") {
    const cw = buildCelicaWheel(discMat, caliperMat, knuckleMat, () =>
      buildProceduralWheel("celica", tread, rimMat, tireMat, discMat, caliperMat, knuckleMat, darkBowlMat)
    );
    if (cw) return cw;
  }
  if (isCustomGlbCarId(design)) {
    const cw = buildCustomGlbWheel(design, discMat, caliperMat, knuckleMat, () =>
      buildProceduralWheel("celica", tread, rimMat, tireMat, discMat, caliperMat, knuckleMat, darkBowlMat)
    );
    if (cw) return cw;
  }
  return buildProceduralWheel(
    design === "impreza" ? "impreza" : "celica",
    tread,
    rimMat,
    tireMat,
    discMat,
    caliperMat,
    knuckleMat,
    darkBowlMat
  );
}

// ------------------------------------------------------------------ Interior

function beam(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, disposables: { dispose(): void }[]) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, 8);
  disposables.push(g);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

export function buildInterior(
  root: THREE.Group,
  disposables: { dispose(): void }[],
  matteBlack: THREE.Material,
  redHarness = false,
  cageWidthScale = 1
): {
  interiorGroup: THREE.Group;
  wheelWheel: THREE.Group;
  helmet: THREE.Group | null;
  shiftLeds: THREE.MeshStandardMaterial[];
} {
  const interiorGroup = new THREE.Group();
  root.add(interiorGroup);
  const steel = new THREE.MeshStandardMaterial({ color: 0x8c9199, roughness: 0.42, metalness: 0.85 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.9 });
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x131417, roughness: 0.95 });
  const harnessMat = new THREE.MeshStandardMaterial({ color: 0xd61e26, roughness: 0.7 });
  disposables.push(steel, seatMat, dashMat, harnessMat);

  const iBox = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    disposables.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    interiorGroup.add(m);
    return m;
  };

  iBox(1.32 * cageWidthScale, 0.16, 0.32, matteBlack, 0, 0.86, 0.44);
  iBox(1.32 * cageWidthScale, 0.62, 0.26, dashMat, 0, 0.55, 0.56);
  iBox(0.42, 0.08, 0.22, dashMat, 0.35, 0.96, 0.42);

  const hx = cageWidthScale < 0.85 ? 0.31 : 0.35;
  const crew = createExteriorPeopleCrewOverlay({
    parent: interiorGroup,
    driverHelmetPos: [hx, 1.10, -0.24],
    driverSpecId: redHarness ? 23 : 21,
    coDriverSpecId: 22,
    seatScale: Math.min(0.85, 0.84 * cageWidthScale + 0.155),
    includeSeats: true,
    includeBodies: true,
  });
  const helmet: THREE.Group | null = crew.helmet;

  const wheelWheel = new THREE.Group();
  const swGeo = new THREE.TorusGeometry(0.145, 0.016, 8, 24);
  disposables.push(swGeo);
  const sw = new THREE.Mesh(swGeo, matteBlack);
  sw.rotation.x = -1.0;
  const wheelMetal = new THREE.MeshStandardMaterial({ color: 0x4a4e55, roughness: 0.45, metalness: 0.7 });
  const hubGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.028, 16);
  const markerGeo = new THREE.BoxGeometry(0.022, 0.036, 0.036);
  const markerMat = new THREE.MeshStandardMaterial({ color: 0xf2c300, roughness: 0.6 });
  disposables.push(wheelMetal, hubGeo, markerGeo, markerMat);
  const hub = new THREE.Mesh(hubGeo, wheelMetal);
  hub.rotation.x = Math.PI / 2;
  sw.add(hub);
  for (const ang of [0, Math.PI, -Math.PI / 2]) {
    const spGeo = new THREE.BoxGeometry(0.105, 0.022, 0.012);
    disposables.push(spGeo);
    const spoke = new THREE.Mesh(spGeo, wheelMetal);
    spoke.position.set(Math.cos(ang) * 0.09, Math.sin(ang) * 0.09, 0);
    spoke.rotation.z = ang;
    sw.add(spoke);
  }
  const marker = new THREE.Mesh(markerGeo, markerMat);
  marker.position.set(0, 0.145, 0);
  sw.add(marker);
  wheelWheel.position.set(0.35, 0.95, 0.25);
  wheelWheel.add(sw);
  interiorGroup.add(wheelWheel);

  const shiftLeds: THREE.MeshStandardMaterial[] = [];
  const ledColors = [0x2bff5a, 0x2bff5a, 0xffd21f, 0xffd21f, 0xff2a1f, 0xff2a1f];
  ledColors.forEach((col, i) => {
    const m = new THREE.MeshStandardMaterial({ color: 0x08090a, emissive: col, emissiveIntensity: 0.05, roughness: 0.4 });
    disposables.push(m);
    iBox(0.018, 0.012, 0.012, m, 0.35 + (2.5 - i) * 0.028, 1.005, 0.32);
    shiftLeds.push(m);
  });

  const P = (x: number, y: number, z: number) => new THREE.Vector3(x * cageWidthScale, y, z);
  const bars: [THREE.Vector3, THREE.Vector3][] = [
    [P(0.66, 0.28, -0.68), P(0.62, 1.24, -0.68)],
    [P(-0.66, 0.28, -0.68), P(-0.62, 1.24, -0.68)],
    [P(0.62, 1.24, -0.68), P(-0.62, 1.24, -0.68)],
    [P(0.62, 1.24, -0.68), P(0.58, 1.26, -0.06)],
    [P(-0.62, 1.24, -0.68), P(-0.58, 1.26, -0.06)],
    [P(0.58, 1.26, -0.06), P(0.69, 0.90, 0.50)],
    [P(-0.58, 1.26, -0.06), P(-0.69, 0.90, 0.50)],
  ];
  for (const [a, b] of bars) interiorGroup.add(beam(a, b, 0.019, steel, disposables));

  return { interiorGroup, wheelWheel, helmet, shiftLeds };
}

// ------------------------------------------------------------------ Main Unified Builder

export function buildStyledCarBody(
  design: CarDesignId,
  root: THREE.Group,
  look: CarBodyLook,
  disposables: { dispose(): void }[],
  wheelPos: { a: number; b: number } = { a: 1.26, b: 1.29 }
): StyledCarResult {
  if (design === "celica") {
    const cel = buildCelicaBody(root, look, disposables, wheelPos);
    if (cel) return cel;
  }
  if (isCustomGlbCarId(design)) {
    const cb = buildCustomGlbBody(design, root, look, disposables, wheelPos);
    if (cb) return cb;
  }

  const procDesign: "celica" | "impreza" = design === "impreza" ? "impreza" : "celica";
  const liv = resolveStyledPalette(procDesign, look);
  const spec = getLoftSpec(procDesign, wheelPos.a, wheelPos.b);

  const sideTex = makeSideVinylTexture(procDesign, liv);
  const topTex = makeTopVinylTexture(procDesign, liv);
  const frontTex = makeFrontRearTexture(procDesign, liv, false);
  const rearTex = makeFrontRearTexture(procDesign, liv, true);
  const paintMat = makeLoftedPaintMaterial(sideTex, topTex, frontTex, rearTex, liv, spec.archR, wheelPos.a, wheelPos.b, false);
  const glassMat = makeLoftedGlassMaterial(procDesign, !!look.withInterior);

  const matteBlack = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.85, metalness: 0.05 });
  const darkCharcoal = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.72, metalness: 0.14 });
  const meshGrille = new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.82, metalness: 0.24 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.14, metalness: 0.92 });
  const headlampLens = new THREE.MeshStandardMaterial({
    color: 0xf7f9fc,
    emissive: 0xfff8ea,
    emissiveIntensity: 0.40,
    roughness: 0.14,
    metalness: 0.1,
  });
  const amberMat = new THREE.MeshStandardMaterial({ color: 0xeb7814, emissive: 0x702600, emissiveIntensity: 0.25, roughness: 0.26 });
  const accentMat = new THREE.MeshStandardMaterial({ color: liv.accentColor, roughness: 0.42, metalness: 0.08 });
  const whiteTrimMat = new THREE.MeshStandardMaterial({ color: liv.bodyColor, roughness: 0.44, metalness: liv.paintMetalness });
  const roofTrimMat = new THREE.MeshStandardMaterial({ color: liv.roofColor, roughness: 0.42, metalness: liv.paintMetalness });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x450505, emissive: 0xff1a0d, emissiveIntensity: 1.05, roughness: 0.22 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.92, metalness: 0.0 });
  const rimMat = new THREE.MeshStandardMaterial({ color: liv.hubColor, metalness: procDesign === "impreza" ? 0.58 : 0.38, roughness: 0.30, side: THREE.DoubleSide });
  const discMat = new THREE.MeshStandardMaterial({ color: 0x4a4d52, metalness: 0.9, roughness: 0.5 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0xd8252b, metalness: 0.2, roughness: 0.35 });
  const knuckleMat = new THREE.MeshStandardMaterial({ color: 0x5c626b, roughness: 0.42, metalness: 0.82 });

  disposables.push(
    sideTex,
    topTex,
    frontTex,
    rearTex,
    paintMat,
    glassMat,
    matteBlack,
    darkCharcoal,
    meshGrille,
    chrome,
    headlampLens,
    amberMat,
    accentMat,
    whiteTrimMat,
    roofTrimMat,
    tailMat,
    tireMat,
    rimMat,
    discMat,
    caliperMat,
    knuckleMat
  );

  // Main lofted 3D body shell + flush curved glass shell
  const loftGeo = buildLoftedShell(spec);
  disposables.push(loftGeo);

  const bodyMesh = new THREE.Mesh(loftGeo, paintMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  root.add(bodyMesh);

  const glassMesh = new THREE.Mesh(loftGeo, glassMat);
  glassMesh.renderOrder = 3;
  root.add(glassMesh);

  const bodyParts: THREE.Mesh[] = [bodyMesh];
  const skipMeshes: THREE.Object3D[] = [bodyMesh, glassMesh];

  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, cast = true) => {
    disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = cast;
    m.receiveShadow = true;
    root.add(m);
    bodyParts.push(m);
    return m;
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, cast = true) => {
    return addMesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, rx, ry, rz, cast);
  };

  // Deep matte-black wheelhouse core & curved inner arch liners inside the circular arch cutouts
  box(1.12, 0.36, 3.38, matteBlack, 0, 0.42, 0.0, 0, 0, 0, true);
  for (const s of [1, -1]) {
    for (const wz of [wheelPos.a, -wheelPos.b]) {
      const lg = new THREE.CylinderGeometry(spec.archR - 0.005, spec.archR - 0.005, 0.44, 28, 1, true, 0, Math.PI);
      lg.rotateZ(Math.PI / 2);
      addMesh(lg, matteBlack, s * 0.62, 0.335, wz, 0, 0, 0, false);
    }
  }

  if (procDesign === "celica") {
    // ---- TOYOTA CELICA GT-FOUR 1991 (ST185 fallback shell) ----
    for (const s of [1, -1]) {
      box(0.26, 0.13, 0.22, matteBlack, s * 0.51, 0.72, 1.72, -0.18, s * 0.05, 0, true);
      box(0.255, 0.025, 0.23, whiteTrimMat, s * 0.51, 0.79, 1.715, -0.18, s * 0.05, 0, true);
      box(0.215, 0.102, 0.026, headlampLens, s * 0.51, 0.715, 1.835, -0.10, s * 0.05, 0, false);
      box(0.115, 0.068, 0.145, darkCharcoal, s * 0.81, 0.90, 0.44, 0, s * 0.14, 0, true);
      box(0.20, 0.17, 0.024, accentMat, s * 0.74, 0.18, -1.70, 0.10, 0, 0, true);
      box(0.18, 0.15, 0.024, accentMat, s * 0.72, 0.18, 0.84, 0.10, 0, 0, true);
      box(0.32, 0.095, 0.032, tailMat, s * 0.54, 0.65, -2.01, 0, -s * 0.12, 0, false);
    }
    box(0.54, 0.024, 0.20, darkCharcoal, 0, 0.775, 1.28, 0.14, 0, 0, false);
    box(0.48, 0.018, 0.15, meshGrille, 0, 0.783, 1.29, 0.14, 0, 0, false);
    const scoopGeo = new THREE.BoxGeometry(0.36, 0.078, 0.42);
    addMesh(scoopGeo, roofTrimMat, 0, 1.355, 0.04, 0.05, 0, 0, true);
    box(0.30, 0.054, 0.035, headlampLens, 0, 1.355, 0.25, 0, 0, 0, false);
    box(1.52, 0.048, 0.22, whiteTrimMat, 0, 0.89, -1.90, 0.18, 0, 0, true);
    const exGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.14, 16, 1, true);
    exGeo.rotateX(Math.PI / 2);
    addMesh(exGeo, chrome, -0.46, 0.26, -2.02, 0, 0, 0, false);
  } else {
    // ---- SUBARU IMPREZA WRX STI 2004 SEDAN (Blobeye WRC) ----
    for (const s of [1, -1]) {
      box(0.28, 0.14, 0.075, chrome, s * 0.53, 0.60, 1.94, -0.08, s * 0.18, 0, false);
      const bigOrb = new THREE.CylinderGeometry(0.056, 0.056, 0.04, 20);
      bigOrb.rotateX(Math.PI / 2);
      addMesh(bigOrb, headlampLens, s * 0.49, 0.605, 1.97, 0, s * 0.18, 0, false);
      const smOrb = new THREE.CylinderGeometry(0.038, 0.038, 0.04, 18);
      smOrb.rotateX(Math.PI / 2);
      addMesh(smOrb, headlampLens, s * 0.61, 0.615, 1.945, 0, s * 0.24, 0, false);
      box(0.05, 0.08, 0.05, amberMat, s * 0.68, 0.59, 1.91, 0, s * 0.28, 0, false);
      box(0.115, 0.072, 0.145, matteBlack, s * 0.80, 0.90, 0.44, 0, s * 0.12, 0, true);
      box(0.32, 0.12, 0.036, tailMat, s * 0.55, 0.68, -2.01, 0, -s * 0.10, 0, false);
    }
    const scoop = new THREE.Shape();
    scoop.moveTo(-0.26, 0);
    scoop.lineTo(0.24, 0);
    scoop.lineTo(0.21, 0.095);
    scoop.lineTo(-0.16, 0.03);
    scoop.closePath();
    const scoopGeo = new THREE.ExtrudeGeometry(scoop, { depth: 0.54, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.016, bevelSegments: 2 });
    scoopGeo.translate(0, 0, -0.27);
    scoopGeo.rotateY(-Math.PI / 2);
    addMesh(scoopGeo, whiteTrimMat, 0, 0.81, 1.24, 0.11, 0, 0, true);
    box(0.46, 0.06, 0.035, meshGrille, 0, 0.85, 1.45, 0, 0, 0, false);
    box(0.22, 0.04, 0.28, whiteTrimMat, 0, 1.35, -0.06, 0.04, 0, 0, true);
    box(1.12, 0.10, 0.022, matteBlack, 0, 1.28, 0.12, -0.84, 0, 0, false);
    for (const s of [1, -1]) {
      const ep = new THREE.Shape();
      ep.moveTo(-1.58, 0.87);
      ep.lineTo(-1.98, 0.87);
      ep.lineTo(-2.06, 1.34);
      ep.lineTo(-1.66, 1.34);
      ep.closePath();
      const epGeo = new THREE.ExtrudeGeometry(ep, { depth: 0.038, bevelEnabled: false });
      epGeo.translate(0, 0, -0.019);
      epGeo.rotateY(-Math.PI / 2);
      addMesh(epGeo, whiteTrimMat, s * 0.70, 0, 0, 0, 0, 0, true);
    }
    box(1.44, 0.046, 0.34, whiteTrimMat, 0, 1.32, -1.86, 0.04, 0, 0, true);
    const exGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.14, 16, 1, true);
    exGeo.rotateX(Math.PI / 2);
    addMesh(exGeo, chrome, -0.46, 0.25, -2.02, 0, 0, 0, false);
  }

  // Interior: always visible in gameplay, and also shown inside 2004 Impreza clear windows in the menu!
  let interiorGroup: THREE.Group | null = null;
  let wheelWheel: THREE.Group | null = null;
  let helmet: THREE.Group | null = null;
  let shiftLeds: THREE.MeshStandardMaterial[] = [];

  if (look.withInterior || procDesign === "impreza") {
    const cabin = buildInterior(root, disposables, matteBlack, procDesign === "impreza");
    interiorGroup = cabin.interiorGroup;
    wheelWheel = cabin.wheelWheel;
    helmet = cabin.helmet;
    shiftLeds = cabin.shiftLeds;
  }

  return {
    tailMat,
    glassMat,
    paintMat,
    rimMat,
    tireMat,
    discMat,
    caliperMat,
    knuckleMat,
    interiorGroup,
    wheelWheel,
    helmet,
    shiftLeds,
    bodyParts,
    skipMeshes,
    cockpitHidden: [glassMesh],
  };
}
