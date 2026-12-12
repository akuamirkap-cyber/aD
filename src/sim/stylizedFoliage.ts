import * as THREE from "three";
import { FOG_COLOR } from "./environment";
import { lerp, mulberry32 } from "./math";

/**
 * Shared live uniform for Tree Style across all stages (worldBuilder & ouninWorld).
 * 0 = Natural crisp 3D trees, 0.52 = Natural × Watercolor hybrid blend, 1 = full painterly watercolor wash.
 */
export type TreeStyleMode = "natural" | "hybrid" | "watercolor";
export const WATERCOLOR_TREES = { value: 0 };
export const treeStyleToFactor = (mode: TreeStyleMode): number =>
  mode === "watercolor" ? 1 : mode === "hybrid" ? 0.52 : 0;

type Shader = THREE.WebGLProgramParametersWithUniforms;

/**
 * Injects an instant, zero-rebuild Watercolor / Gouache tree effect into any MeshLambertMaterial
 * or MeshStandardMaterial used for trees: soft pastel gouache wash, subtle vertical crown gradient,
 * watercolor pigment blotch/edge grain, smoothed painterly normals, and light sage atmospheric haze.
 */
export function applyWatercolorTreeShader(mat: THREE.Material) {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : "";

  mat.onBeforeCompile = (shader: Shader, renderer: THREE.WebGLRenderer) => {
    if (prev) prev.call(mat, shader, renderer);
    shader.uniforms.uWatercolor = WATERCOLOR_TREES;
    shader.uniforms.uWcFogColor = { value: FOG_COLOR };

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWcWPos;
        varying vec3 vWcLocalPos;
        varying vec3 vWcSmoothNormalW;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vWcLocalPos = transformed;
        vec4 wcWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wcWp = instanceMatrix * wcWp;
        #endif
        wcWp = modelMatrix * wcWp;
        vWcWPos = wcWp.xyz;
        // Soft outward-upward painterly canopy normal to melt harsh flat-shaded polygon creases
        vec3 wcRadial = vec3(transformed.x, max(0.35, transformed.y * 0.14), transformed.z);
        if (length(wcRadial) < 0.001) wcRadial = vec3(0.0, 1.0, 0.0);
        vec3 wcN = normalize(wcRadial);
        #ifdef USE_INSTANCING
          wcN = normalize(mat3(instanceMatrix) * wcN);
        #endif
        vWcSmoothNormalW = normalize(mat3(modelMatrix) * wcN);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uWatercolor;
        uniform vec3 uWcFogColor;
        varying vec3 vWcWPos;
        varying vec3 vWcLocalPos;
        varying vec3 vWcSmoothNormalW;

        float wcHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 41.3);
          return fract(p.x * p.y);
        }
        float wcNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(wcHash(i), wcHash(i + vec2(1.0, 0.0)), f.x),
            mix(wcHash(i + vec2(0.0, 1.0)), wcHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float wcFbm(vec2 p) {
          float s = 0.0;
          float a = 0.55;
          for (int i = 0; i < 3; i++) {
            s += a * wcNoise(p);
            p = p * 2.07 + vec2(3.1, 7.4);
            a *= 0.48;
          }
          return s;
        }`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (uWatercolor > 0.001) {
          float wLarge = wcFbm(vWcWPos.xz * 0.14 + vec2(vWcLocalPos.y * 0.25, -vWcLocalPos.y * 0.18));
          float wDetail = wcFbm(vWcWPos.xz * 0.65 - vec2(vWcLocalPos.y * 0.55));
          float wEdge = exp(-pow((wLarge - 0.52) / 0.11, 2.0));

          // Convert linear vertex/instance albedo to perceptual sRGB before classifying foliage, bark & snow
          vec3 wcLin = max(diffuseColor.rgb, vec3(0.0));
          vec3 wcSrgb = pow(wcLin, vec3(1.0 / 2.2));
          float lumS = dot(wcSrgb, vec3(0.299, 0.587, 0.114));
          float satS = max(wcSrgb.r, max(wcSrgb.g, wcSrgb.b)) - min(wcSrgb.r, min(wcSrgb.g, wcSrgb.b));

          float isGreen = smoothstep(0.015, 0.065, wcSrgb.g - wcSrgb.b * 1.05) * smoothstep(-0.02, 0.035, wcSrgb.g - wcSrgb.r * 0.85);
          float isWarmLeaf = smoothstep(0.04, 0.16, wcSrgb.r - wcSrgb.b * 1.15) * (1.0 - isGreen) * smoothstep(0.22, 0.42, lumS);
          float isSnowOrBirch = smoothstep(0.56, 0.78, lumS) * (1.0 - smoothstep(0.14, 0.34, satS)) * (1.0 - isGreen);

          float hGrad = clamp((vWcLocalPos.y - 1.0) / 11.5, 0.0, 1.0);

          // Bright sunlit leafy pine/birch watercolor palette in sRGB
          vec3 wcDarkS = vec3(0.24, 0.45, 0.16);
          vec3 wcMidS  = vec3(0.42, 0.65, 0.22);
          vec3 wcTopS  = vec3(0.64, 0.82, 0.31);
          vec3 wcGreenS = mix(wcDarkS, wcMidS, smoothstep(0.0, 0.58, hGrad + (wLarge - 0.5) * 0.32));
          wcGreenS = mix(wcGreenS, wcTopS, smoothstep(0.45, 1.0, hGrad + (wDetail - 0.5) * 0.24));
          wcGreenS *= 0.92 + 0.20 * wDetail;
          wcGreenS = mix(wcGreenS, wcGreenS * vec3(0.88, 0.96, 0.92), wEdge * 0.24);
          vec3 wcGreen = pow(max(wcGreenS, vec3(0.001)), vec3(2.2));

          // Golden / autumn aspen foliage watercolor boost
          vec3 wcWarmS = mix(wcSrgb, vec3(lumS * 1.15, lumS * 0.92, lumS * 0.38), 0.36) * (0.90 + 0.18 * wLarge);
          vec3 wcWarm = pow(max(wcWarmS, vec3(0.001)), vec3(2.2));

          // Dark tree trunks / bark
          vec3 wcBarkS = mix(wcSrgb, vec3(0.22, 0.16, 0.12), 0.35) * (0.92 + 0.15 * wDetail);
          vec3 wcBark = pow(max(wcBarkS, vec3(0.001)), vec3(2.2));

          // Snow caps & white birch trunks
          vec3 wcLightS = mix(wcSrgb, vec3(0.84, 0.89, 0.92), 0.24) * (0.94 + 0.10 * wLarge);
          vec3 wcLight = pow(max(wcLightS, vec3(0.001)), vec3(2.2));

          vec3 wcTarget = mix(wcBark, wcWarm, isWarmLeaf);
          wcTarget = mix(wcTarget, wcGreen, isGreen);
          wcTarget = mix(wcTarget, wcLight, isSnowOrBirch * 0.88);

          diffuseColor.rgb = mix(diffuseColor.rgb, wcTarget, uWatercolor);
        }`
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        if (uWatercolor > 0.001) {
          vec3 wcViewN = normalize((viewMatrix * vec4(vWcSmoothNormalW, 0.0)).xyz);
          normal = normalize(mix(normal, wcViewN, uWatercolor * 0.58));
        }`
      )
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        if (uWatercolor > 0.001) {
          float wcL = dot(reflectedLight.directDiffuse, vec3(0.333));
          float wcA = dot(reflectedLight.indirectDiffuse, vec3(0.333));
          vec3 wcCoolWash = reflectedLight.indirectDiffuse * vec3(0.90, 1.05, 1.08);
          reflectedLight.indirectDiffuse = mix(
            reflectedLight.indirectDiffuse,
            max(wcCoolWash, vec3(wcA * 1.12 + 0.012 * wcL) * vec3(0.84, 0.98, 0.96)),
            uWatercolor * 0.62
          );
          vec3 wcSoftDirect = reflectedLight.directDiffuse * (0.84 + 0.16 * smoothstep(0.0, 0.35, wcL));
          reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, wcSoftDirect, uWatercolor * 0.55);
        }`
      )
      .replace(
        "#include <opaque_fragment>",
        `if (uWatercolor > 0.001) {
          vec3 wcV = normalize(vViewPosition);
          float wcNdv = abs(dot(normalize(normal), wcV));
          float wcRim = pow(1.0 - clamp(wcNdv, 0.0, 1.0), 2.1);
          float wcDist = length(vWcWPos - cameraPosition);
          float wcDistWash = smoothstep(55.0, 260.0, wcDist) * 0.46;
          float wcPaper = wcNoise(vWcWPos.xz * 1.8 + vWcLocalPos.y * 2.2);
          vec3 wcFogLin = pow(max(uWcFogColor, vec3(0.0)), vec3(2.2));
          float wcAmbScale = clamp(dot(wcFogLin, vec3(0.3, 0.59, 0.11)) * 2.2, 0.02, 1.0);
          vec3 wcHazeCol = mix(wcFogLin, pow(vec3(0.62, 0.78, 0.58), vec3(2.2)) * wcAmbScale, 0.44);
          float wcVeil = clamp((wcDistWash + wcRim * 0.06) * (0.88 + 0.22 * wcPaper), 0.0, 0.50);
          outgoingLight = mix(outgoingLight, wcHazeCol, wcVeil * uWatercolor);
        }
        #include <opaque_fragment>`
      );
  };

  mat.customProgramCacheKey = () => prevKey + "_wc_tree_v2";
}

/**
 * Stylized art-of-rally 2-segment curved grass clump geometry:
 * 9 tapered curved blades fanning out cleanly with a dark-moss root -> sunlit lime-emerald tip gradient
 * and upward-biased normals so blades glow cohesively from every camera angle.
 */
export function buildAorGrassTuftGeometry(seed = 17): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const rnd = mulberry32(seed);

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    ca: [number, number, number],
    cb: [number, number, number],
    cc: [number, number, number],
    nx: number, ny: number, nz: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  };

  // Root -> mid -> sunlit tip color multipliers (multiplied by instanceColor terrain tint)
  const cRoot: [number, number, number] = [0.26, 0.42, 0.16];
  const cMid: [number, number, number] = [0.68, 0.94, 0.34];
  const cTip: [number, number, number] = [1.06, 1.28, 0.48];

  const blades = 9;
  for (let i = 0; i < blades; i++) {
    const inner = i >= 6;
    const a = ((i % 6) / 6) * Math.PI * 2 + (inner ? 0.52 : 0) + (rnd() - 0.5) * 0.42;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = -sa;
    const pz = ca;

    const rBase = inner ? 0.04 + rnd() * 0.05 : 0.08 + rnd() * 0.11;
    const ox = ca * rBase;
    const oz = sa * rBase;

    const h = inner ? 0.34 + rnd() * 0.18 : 0.46 + rnd() * 0.32;
    const lean = (inner ? 0.11 : 0.22) + rnd() * 0.22;
    const w0 = inner ? 0.044 : 0.056 + rnd() * 0.016;
    const w1 = w0 * 0.58;

    const y1 = h * 0.54;
    const l1 = lean * 0.38;
    const l2 = lean;

    const bL: [number, number, number] = [ox - px * w0, 0, oz - pz * w0];
    const bR: [number, number, number] = [ox + px * w0, 0, oz + pz * w0];
    const mL: [number, number, number] = [ox + ca * l1 - px * w1, y1, oz + sa * l1 - pz * w1];
    const mR: [number, number, number] = [ox + ca * l1 + px * w1, y1, oz + sa * l1 + pz * w1];
    const tip: [number, number, number] = [ox + ca * l2, h, oz + sa * l2];

    // Upward-softened normal for lush painterly shading without harsh black backfaces
    const nLen = Math.hypot(ca * 0.28, 0.96, sa * 0.28);
    const nx = (ca * 0.28) / nLen;
    const ny = 0.96 / nLen;
    const nz = (sa * 0.28) / nLen;

    // Subtle per-blade brightness variation
    const bv = 0.88 + rnd() * 0.24;
    const cr: [number, number, number] = [cRoot[0] * bv, cRoot[1] * bv, cRoot[2] * bv];
    const cm: [number, number, number] = [cMid[0] * bv, cMid[1] * bv, cMid[2] * bv];
    const ct: [number, number, number] = [cTip[0] * bv, cTip[1] * bv, cTip[2] * bv];

    pushTri(bL[0], bL[1], bL[2], bR[0], bR[1], bR[2], mR[0], mR[1], mR[2], cr, cr, cm, nx, ny, nz);
    pushTri(bL[0], bL[1], bL[2], mR[0], mR[1], mR[2], mL[0], mL[1], mL[2], cr, cm, cm, nx, ny, nz);
    pushTri(mL[0], mL[1], mL[2], mR[0], mR[1], mR[2], tip[0], tip[1], tip[2], cm, cm, ct, nx, ny, nz);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  // Mark zero petal weight so flower shader/grass shader can share or stay consistent
  g.setAttribute("aSnow", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(0.85), 1));
  return g;
}

/**
 * Stylized art-of-rally wildflower cluster geometry:
 * 3 slender curved green leaves + 3 tilted 4-petal blossoms with `aPetal` attribute (1 on petals, 0 on stems)
 * so stems stay lush green while `instanceColor` paints petals golden yellow, rose pink, violet, or white.
 */
export function buildAorWildflowerGeometry(seed = 31): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const petal: number[] = [];
  const rnd = mulberry32(seed);

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    ca: [number, number, number],
    cb: [number, number, number],
    cc: [number, number, number],
    pVal: number,
    nx = 0, ny = 1, nz = 0
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
    petal.push(pVal, pVal, pVal);
  };

  const cStem0: [number, number, number] = [0.16, 0.34, 0.10];
  const cStem1: [number, number, number] = [0.34, 0.58, 0.18];

  // Small green basal blades
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.35 + rnd() * 0.4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = -sa;
    const pz = ca;
    const h = 0.28 + rnd() * 0.14;
    const lean = 0.14 + rnd() * 0.10;
    pushTri(
      -px * 0.03, 0, -pz * 0.03,
      px * 0.03, 0, pz * 0.03,
      ca * lean, h, sa * lean,
      cStem0, cStem0, cStem1,
      0, ca * 0.25, 0.96, sa * 0.25
    );
  }

  // 3 flowering stems with crisp tilted blossom heads
  const heads = 3;
  for (let i = 0; i < heads; i++) {
    const a = (i / heads) * Math.PI * 2 + rnd() * 0.6;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = -sa;
    const pz = ca;
    const r = i === 0 ? 0.03 : 0.09 + rnd() * 0.05;
    const h = i === 0 ? 0.48 + rnd() * 0.12 : 0.36 + rnd() * 0.14;
    const hx = ca * r;
    const hz = sa * r;

    // Slender stem
    pushTri(-px * 0.014, 0, -pz * 0.014, px * 0.014, 0, pz * 0.014, hx, h, hz, cStem0, cStem0, cStem1, 0, 0, 1, 0);

    // 4-petal cross blossom tilted gently upward
    const pr = 0.068 + rnd() * 0.025;
    const cPet: [number, number, number] = [1.0, 1.0, 1.0];
    const cCore: [number, number, number] = [0.95, 0.85, 0.45];
    for (let k = 0; k < 4; k++) {
      const pa = (k / 4) * Math.PI * 2 + i * 0.5;
      const p1a = pa - 0.48;
      const p2a = pa + 0.48;
      const lift = 0.018;
      pushTri(
        hx, h, hz,
        hx + Math.cos(p1a) * pr, h + lift, hz + Math.sin(p1a) * pr,
        hx + Math.cos(p2a) * pr, h + lift, hz + Math.sin(p2a) * pr,
        cCore, cPet, cPet,
        1, 0, 1, 0
      );
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aPetal", new THREE.Float32BufferAttribute(petal, 1));
  g.setAttribute("aSnow", new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3).fill(0.85), 1));
  return g;
}

/**
 * Shared Lambert material for stylized art-of-rally grass tufts & wildflowers.
 * Supports live toggle between:
 *  - Lush gradient mode (`GRASS_FLAT_COLOR = 0`)
 *  - 1-Color exact ground-matched green mode (`GRASS_FLAT_COLOR = 1`)
 * Uses height-weighted breeze sway + night-compatible diffuse lighting.
 */
export function createAorGrassMaterial(
  timeUniform: { value: number },
  opts: { isFlower?: boolean; windAmp?: number; snowUniform?: { value: number } } = {}
): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const isFlower = !!opts.isFlower;
  const windAmp = opts.windAmp ?? (isFlower ? 0.20 : 0.26);
  const snowU = opts.snowUniform;

  mat.onBeforeCompile = (shader: Shader) => {
    shader.uniforms.uTime = timeUniform;
    if (snowU) shader.uniforms.uSnow = snowU;

    const colorPatch = [
      `#include <color_vertex>`,
      isFlower
        ? `#if defined( USE_COLOR ) && defined( USE_INSTANCING_COLOR )
             vColor.rgb = mix(color.rgb * 1.15, color.rgb * instanceColor.rgb, aPetal);
           #endif`
        : `#if defined( USE_COLOR ) && defined( USE_INSTANCING_COLOR )
             vColor.rgb = color.rgb * instanceColor.rgb;
           #endif`,
      snowU
        ? `#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
             vColor.rgb = mix(vColor.rgb, vec3(0.88, 0.93, 0.98), aSnow * uSnow * 0.85);
           #endif`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    shader.vertexShader =
      `uniform float uTime;\n` +
      (snowU ? `uniform float uSnow;\nattribute float aSnow;\n` : "") +
      (isFlower ? `attribute float aPetal;\n` : "") +
      shader.vertexShader
        .replace("#include <color_vertex>", colorPatch)
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec2 gPos = instanceMatrix[3].xz;
          #else
            vec2 gPos = vec2(0.0);
          #endif
          float gh = max(transformed.y, 0.0);
          float gust = sin(uTime * 1.45 + gPos.x * 0.16 + gPos.y * 0.12) * 0.58
                     + sin(uTime * 3.1 + gPos.x * 0.44 - gPos.y * 0.29) * 0.32
                     + cos(uTime * 0.75 + (gPos.x + gPos.y) * 0.07) * 0.25;
          float bend = ${windAmp.toFixed(4)} * pow(gh, 1.35);
          transformed.x += gust * bend;
          transformed.z += cos(uTime * 1.2 + gPos.y * 0.22 - gPos.x * 0.11) * 0.55 * bend;
          // Gentle vertical dip as blade leans in strong gusts
          transformed.y -= abs(gust) * bend * 0.12;`
        );
  };

  mat.customProgramCacheKey = () => `aor_grass_${isFlower ? "flower" : "tuft"}_${windAmp}_${snowU ? "sn" : "ns"}_v1`;
  return mat;
}

/** Smooth road-corridor + terrain surface height matching worldBuilder.buildRoad shoulder skirts. */
export function roadCorridorHeight(
  field: {
    heightAt: (x: number, z: number) => number;
    heightWithQuery?: (x: number, z: number, q: { i: number; e: number; yc: number; dist: number; s: number; t: number; y: number; hdg: number; kappa: number }) => number;
  },
  track: {
    halfWidth: number;
    shoulder: number;
    slope: Float32Array;
    crossSection: (yc: number, sl: number, e: number) => number;
  },
  x: number,
  z: number,
  q: { i: number; e: number; yc: number; dist?: number; s?: number; t?: number; y?: number; hdg?: number; kappa?: number }
): number {
  const getTerr = () =>
    field.heightWithQuery && q.dist !== undefined
      ? field.heightWithQuery(x, z, q as { i: number; e: number; yc: number; dist: number; s: number; t: number; y: number; hdg: number; kappa: number })
      : field.heightAt(x, z);
  const ae = Math.abs(q.e);
  const hw = track.halfWidth;
  const sh = track.shoulder;
  if (ae <= hw + sh + 6.8) {
    const sl = track.slope[q.i];
    const eClamped = q.e < -hw - sh ? -hw - sh : q.e > hw + sh ? hw + sh : q.e;
    const roadY = track.crossSection(q.yc, sl, eClamped);
    if (ae <= hw + sh) return roadY;
    const terrY = getTerr();
    const t = Math.max(0, Math.min(1, (ae - (hw + sh)) / 3.8));
    const tOut = t * t * (3 - 2 * t);
    const ts = Math.max(0, Math.min(1, (ae - (hw + sh) - 3.8) / 3.0));
    const skirtSink = 0.06 * (ts * ts * (3 - 2 * ts));
    return lerp(roadY, terrY, tOut) - skirtSink;
  }
  return getTerr();
}
