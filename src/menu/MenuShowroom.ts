import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { CarDesign } from "../sim/carModel";
import { buildStyledCarBody, buildStyledWheel, makeBrakeRotorTexture, makeTireAlbedoTexture } from "../sim/sketchfabCars";
import { isCelicaLoaded, onCelicaLoaded, preloadCelicaGlb } from "../sim/celicaCar";
import { ALL_CUSTOM_GLB_IDS, getCustomGlbWheelOffsetX, isCustomGlbLoaded, onCustomGlbLoaded, preloadAllCustomGlbs } from "../sim/customGlbCars";
import { DEFAULT_CONFIG } from "../sim/vehicle";
import type { LiveryStyle, MenuCar } from "./garageData";

export type MenuTheme = "sakura" | "winter" | "autumn";

interface ThemePalette {
  skyTop: number;
  skyMid: number;
  skyHorizon: number;
  fogColor: number;
  fogDensity: number;
  floorColor: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  ambientColor: number;
  ambientIntensity: number;
  sunColor: number;
  sunIntensity: number;
  rimColor: number;
  rimIntensity: number;
  barkColor: number;
  wireColor: number;
  bulbColor: number;
  bulbEmissive: number;
  glowColor: number;
  leafPalette: number[]; // ordered underside -> sunlit highlight
  particlePalette: number[];
  particleVx: number;
  particleVy: number;
  particleFlutter: number;
  contactShadowColor: number;
}

const THEME_PALETTES: Record<MenuTheme, ThemePalette> = {
  sakura: {
    skyTop: 0xfdf0bd,
    skyMid: 0xfef7db,
    skyHorizon: 0xfcf8ee,
    fogColor: 0xfcf8ee,
    fogDensity: 0.030,
    floorColor: 0xe6cfd6,
    hemiSky: 0xfffdf5,
    hemiGround: 0xf3dbe4,
    hemiIntensity: 2.35,
    ambientColor: 0xfcedf2,
    ambientIntensity: 0.85,
    sunColor: 0xfff9ec,
    sunIntensity: 0.54,
    rimColor: 0xfff3f8,
    rimIntensity: 0.28,
    barkColor: 0x876d5d,
    wireColor: 0x624e42,
    bulbColor: 0xfffbe6,
    bulbEmissive: 0xfff2c2,
    glowColor: 0xfff5d4,
    leafPalette: [0xe695b8, 0xefa9c9, 0xf5bed8, 0xfad2e5, 0xfee5f0],
    particlePalette: [0xf19ec1, 0xf7b9d4, 0xe882ae, 0xfad0e2],
    particleVx: -0.34,
    particleVy: -0.25,
    particleFlutter: 0.16,
    contactShadowColor: 0xa28998,
  },
  winter: {
    skyTop: 0xdfecfa,
    skyMid: 0xedf4fc,
    skyHorizon: 0xf5f8fc,
    fogColor: 0xf5f8fc,
    fogDensity: 0.030,
    floorColor: 0xd9e3ef,
    hemiSky: 0xf7fbff,
    hemiGround: 0xdbe6f3,
    hemiIntensity: 2.35,
    ambientColor: 0xeaf2fc,
    ambientIntensity: 0.86,
    sunColor: 0xf8fbff,
    sunIntensity: 0.60,
    rimColor: 0xdbeeff,
    rimIntensity: 0.34,
    barkColor: 0x6d707a,
    wireColor: 0x4c525e,
    bulbColor: 0xfff6dc,
    bulbEmissive: 0xffe4a8,
    glowColor: 0xfff0c8,
    leafPalette: [0xc7dcf2, 0xd7e7f8, 0xe6f0fb, 0xf3f8fe, 0xffffff],
    particlePalette: [0xffffff, 0xf3f8ff, 0xe2eefc, 0xd4e6fa],
    particleVx: -0.14,
    particleVy: -0.34,
    particleFlutter: 0.24,
    contactShadowColor: 0x8491a2,
  },
  autumn: {
    skyTop: 0xfcdba6,
    skyMid: 0xfde7c6,
    skyHorizon: 0xfcf2e3,
    fogColor: 0xfcf2e3,
    fogDensity: 0.030,
    floorColor: 0xe3c2b0,
    hemiSky: 0xfff6e6,
    hemiGround: 0xe6c4b2,
    hemiIntensity: 2.30,
    ambientColor: 0xfae4d2,
    ambientIntensity: 0.84,
    sunColor: 0xffeed6,
    sunIntensity: 0.62,
    rimColor: 0xffd7b0,
    rimIntensity: 0.30,
    barkColor: 0x6b4d3b,
    wireColor: 0x4e372a,
    bulbColor: 0xfff0c2,
    bulbEmissive: 0xffcf75,
    glowColor: 0xffdd94,
    leafPalette: [0xcc4c30, 0xdc6632, 0xeb8438, 0xf4aa46, 0xfac75e],
    particlePalette: [0xd94c28, 0xe8772e, 0xf2a738, 0xc43924],
    particleVx: -0.44,
    particleVy: -0.32,
    particleFlutter: 0.22,
    contactShadowColor: 0x92786a,
  },
};

let _cachedMenuTread: THREE.CanvasTexture | null = null;
let _cachedContactShadow: THREE.CanvasTexture | null = null;
let _cachedGlowSprite: THREE.CanvasTexture | null = null;
const _cachedFoliageTextures: Partial<Record<MenuTheme, THREE.CanvasTexture>> = {};
const _cachedParticleTextures: Partial<Record<MenuTheme, THREE.CanvasTexture>> = {};

function disposeIfNotShared(item: { dispose(): void; userData?: { sharedCached?: boolean } }) {
  if (!item.userData?.sharedCached) item.dispose();
}

function makeMenuTreadTexture() {
  if (_cachedMenuTread) return _cachedMenuTread;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#b0b0b0";
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = "#222";
  for (let i = 0; i < 64; i++) {
    const x = (i / 64) * 512;
    g.save();
    g.translate(x, 0);
    g.transform(1, 0, 0.45, 1, 0, 0);
    g.fillRect(0, 34, 4, 60);
    g.restore();
  }
  g.fillRect(0, 60, 512, 6);
  g.fillStyle = "#000";
  g.fillRect(0, 0, 512, 22);
  g.fillRect(0, 106, 512, 22);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.userData.sharedCached = true;
  _cachedMenuTread = t;
  return t;
}

function createMulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeContactShadowTexture() {
  if (_cachedContactShadow) return _cachedContactShadow;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(128, 256, 20, 128, 256, 126);
  grd.addColorStop(0, "rgba(255, 255, 255, 0.34)");
  grd.addColorStop(0.55, "rgba(255, 255, 255, 0.14)");
  grd.addColorStop(1, "rgba(255, 255, 255, 0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 512);
  const t = new THREE.CanvasTexture(c);
  t.userData.sharedCached = true;
  _cachedContactShadow = t;
  return t;
}

function makeGlowSpriteTexture() {
  if (_cachedGlowSprite) return _cachedGlowSprite;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grd.addColorStop(0, "rgba(255, 252, 232, 0.96)");
  grd.addColorStop(0.35, "rgba(255, 245, 200, 0.40)");
  grd.addColorStop(1, "rgba(255, 240, 185, 0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.userData.sharedCached = true;
  _cachedGlowSprite = t;
  return t;
}

/**
 * Airy feathered foliage cluster textures per theme so canopies read lacy, layered, and soft
 * (white pixels multiplied by per-instance tint colors).
 */
function getCachedFoliageTexture(theme: MenuTheme): THREE.CanvasTexture {
  const cached = _cachedFoliageTextures[theme];
  if (cached) return cached;
  const tex = makeFoliageClusterTexture(theme);
  tex.userData.sharedCached = true;
  _cachedFoliageTextures[theme] = tex;
  return tex;
}

function getCachedParticleTexture(theme: MenuTheme): THREE.CanvasTexture {
  const cached = _cachedParticleTextures[theme];
  if (cached) return cached;
  const tex = makeFallingParticleTexture(theme);
  tex.userData.sharedCached = true;
  _cachedParticleTextures[theme] = tex;
  return tex;
}

function makeFoliageClusterTexture(theme: MenuTheme): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 128, 128);

  if (theme === "sakura") {
    // 3 overlapping dainty 5-petal sakura blossoms + soft bud specks
    const drawBlossom = (bx: number, by: number, rad: number, rot: number, alpha: number) => {
      g.save();
      g.translate(bx, by);
      g.rotate(rot);
      for (let i = 0; i < 5; i++) {
        g.save();
        g.rotate((i / 5) * Math.PI * 2);
        g.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        g.beginPath();
        g.moveTo(0, -rad * 0.14);
        g.bezierCurveTo(-rad * 0.56, -rad * 0.45, -rad * 0.46, -rad * 1.05, -rad * 0.10, -rad * 0.96);
        g.lineTo(0, -rad * 0.80);
        g.lineTo(rad * 0.10, -rad * 0.96);
        g.bezierCurveTo(rad * 0.46, -rad * 1.05, rad * 0.56, -rad * 0.45, 0, -rad * 0.14);
        g.fill();
        g.restore();
      }
      g.restore();
    };
    drawBlossom(54, 52, 29, 0.22, 0.95);
    drawBlossom(84, 72, 23, -0.45, 0.90);
    drawBlossom(36, 86, 20, 0.85, 0.88);
    drawBlossom(86, 32, 14, 0.40, 0.85);
  } else if (theme === "winter") {
    // Soft snow-laden frost tufts + starry crystal tips
    const tufts: [number, number, number, number][] = [
      [64, 62, 26, 0.95],
      [40, 54, 18, 0.90],
      [88, 60, 19, 0.88],
      [56, 86, 17, 0.90],
      [78, 36, 15, 0.86],
      [34, 82, 13, 0.84],
    ];
    for (const [tx, ty, tr, ta] of tufts) {
      const grd = g.createRadialGradient(tx, ty, tr * 0.25, tx, ty, tr);
      grd.addColorStop(0, `rgba(255, 255, 255, ${ta})`);
      grd.addColorStop(0.65, `rgba(255, 255, 255, ${ta * 0.82})`);
      grd.addColorStop(1, "rgba(255, 255, 255, 0)");
      g.fillStyle = grd;
      g.beginPath();
      g.arc(tx, ty, tr, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    // Autumn maple-style multi-lobed leaf cluster
    const drawMaple = (lx: number, ly: number, sz: number, rot: number, alpha: number) => {
      g.save();
      g.translate(lx, ly);
      g.rotate(rot);
      g.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      g.beginPath();
      g.moveTo(0, -sz);
      g.lineTo(sz * 0.22, -sz * 0.45);
      g.lineTo(sz * 0.78, -sz * 0.56);
      g.lineTo(sz * 0.48, -sz * 0.12);
      g.lineTo(sz * 0.92, sz * 0.16);
      g.lineTo(sz * 0.36, sz * 0.36);
      g.lineTo(sz * 0.48, sz * 0.72);
      g.lineTo(0, sz * 0.48);
      g.lineTo(-sz * 0.48, sz * 0.72);
      g.lineTo(-sz * 0.36, sz * 0.36);
      g.lineTo(-sz * 0.92, sz * 0.16);
      g.lineTo(-sz * 0.48, -sz * 0.12);
      g.lineTo(-sz * 0.78, -sz * 0.56);
      g.lineTo(-sz * 0.22, -sz * 0.45);
      g.closePath();
      g.fill();
      g.restore();
    };
    drawMaple(56, 54, 34, -0.25, 0.96);
    drawMaple(86, 78, 24, 0.65, 0.90);
    drawMaple(34, 86, 21, -0.92, 0.88);
    drawMaple(90, 34, 17, 0.30, 0.85);
  }

  // Force pure white RGB on all texels (including transparent padding) so bilinear filtering/mipmaps NEVER bleed dark outlines
  const img = g.getImageData(0, 0, c.width, c.height);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    px[i] = 255;
    px[i + 1] = 255;
    px[i + 2] = 255;
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeFallingParticleTexture(theme: MenuTheme): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.clearRect(0, 0, 64, 64);

  if (theme === "sakura") {
    g.fillStyle = "rgba(255, 255, 255, 0.96)";
    g.beginPath();
    g.moveTo(32, 6);
    g.bezierCurveTo(54, 16, 52, 46, 32, 58);
    g.bezierCurveTo(12, 46, 10, 16, 32, 6);
    g.fill();
  } else if (theme === "winter") {
    g.strokeStyle = "rgba(255, 255, 255, 0.95)";
    g.lineCap = "round";
    g.lineWidth = 4;
    for (let i = 0; i < 6; i++) {
      g.save();
      g.translate(32, 32);
      g.rotate((i / 6) * Math.PI * 2);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -24);
      g.moveTo(0, -14);
      g.lineTo(-6, -19);
      g.moveTo(0, -14);
      g.lineTo(6, -19);
      g.stroke();
      g.restore();
    }
    const grd = g.createRadialGradient(32, 32, 1, 32, 32, 12);
    grd.addColorStop(0, "rgba(255, 255, 255, 0.9)");
    grd.addColorStop(1, "rgba(255, 255, 255, 0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(32, 32, 12, 0, Math.PI * 2);
    g.fill();
  } else {
    g.fillStyle = "rgba(255, 255, 255, 0.96)";
    g.beginPath();
    g.moveTo(32, 5);
    g.lineTo(40, 20);
    g.lineTo(56, 18);
    g.lineTo(44, 32);
    g.lineTo(55, 42);
    g.lineTo(38, 44);
    g.lineTo(32, 59);
    g.lineTo(26, 44);
    g.lineTo(9, 42);
    g.lineTo(20, 32);
    g.lineTo(8, 18);
    g.lineTo(24, 20);
    g.closePath();
    g.fill();
  }

  const img = g.getImageData(0, 0, c.width, c.height);
  const px = img.data;
  for (let i = 0; i < px.length; i += 4) {
    px[i] = 255;
    px[i + 1] = 255;
    px[i + 2] = 255;
  }
  g.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  return tex;
}

interface BranchSway {
  pivot: THREE.Group;
  phase: number;
  freq: number;
  ampZ: number;
  ampX: number;
  axis?: THREE.Vector3;
}

interface CanopyBatch {
  mesh: THREE.InstancedMesh;
  heightFactors: Float32Array;
  colorSeeds: Float32Array;
}

function buildSeasonalTree(
  disposables: { dispose(): void }[],
  glowSprite: THREE.Texture,
  initialLeafTex: THREE.Texture,
  initialTheme: MenuTheme
) {
  const pal = THEME_PALETTES[initialTheme];
  const tree = new THREE.Group();
  const rnd = createMulberry(4207);

  const barkMat = new THREE.MeshStandardMaterial({
    color: pal.barkColor,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: false,
  });
  const wireMat = new THREE.MeshStandardMaterial({ color: pal.wireColor, roughness: 0.92 });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: pal.bulbColor,
    emissive: pal.bulbEmissive,
    emissiveIntensity: 1.35,
    roughness: 0.2,
  });

  const leafTimeUniform = { value: 0 };

  // Overlapping crossed quad geometry gives airy volume from every camera angle
  const p1 = new THREE.PlaneGeometry(0.21, 0.21);
  const p2 = new THREE.PlaneGeometry(0.185, 0.185);
  p2.rotateY(Math.PI * 0.48);
  p2.rotateX(0.32);
  const blossomGeo = new THREE.BufferGeometry();
  {
    const a1 = p1.getAttribute("position");
    const u1 = p1.getAttribute("uv");
    const n1 = p1.getAttribute("normal");
    const i1 = p1.getIndex()!;
    const a2 = p2.getAttribute("position");
    const u2 = p2.getAttribute("uv");
    const n2 = p2.getAttribute("normal");
    const i2 = p2.getIndex()!;

    const pos = new Float32Array((a1.count + a2.count) * 3);
    pos.set(a1.array as Float32Array, 0);
    pos.set(a2.array as Float32Array, a1.count * 3);

    const uv = new Float32Array((u1.count + u2.count) * 2);
    uv.set(u1.array as Float32Array, 0);
    uv.set(u2.array as Float32Array, u1.count * 2);

    const norm = new Float32Array((n1.count + n2.count) * 3);
    norm.set(n1.array as Float32Array, 0);
    norm.set(n2.array as Float32Array, n1.count * 3);

    const idx = new Uint16Array(i1.count + i2.count);
    idx.set(i1.array as Uint16Array, 0);
    for (let k = 0; k < i2.count; k++) idx[i1.count + k] = (i2.array[k] as number) + a1.count;

    blossomGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    blossomGeo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    blossomGeo.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
    blossomGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    p1.dispose();
    p2.dispose();
  }

  // Flat pastel shader (no directional/edge darkening outlines) + fog integration + pure-white texture alpha cutout
  const blossomMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: initialLeafTex,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    fog: true,
  });

  const windVertexPatch = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    sh.uniforms.uLeafTime = leafTimeUniform;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uLeafTime;")
      .replace(
        "#include <project_vertex>",
        `vec3 wLeaf = transformed;
        #ifdef USE_INSTANCING
          vec3 iPos = instanceMatrix[3].xyz;
          float ph = iPos.x * 2.3 + iPos.y * 1.9 + iPos.z * 3.1;
          float tw = sin(uLeafTime * 3.2 + ph) * 0.22;
          float ct = cos(tw);
          float st = sin(tw);
          wLeaf.xy = mat2(ct, -st, st, ct) * wLeaf.xy;
          vec4 mvPosition = instanceMatrix * vec4( wLeaf, 1.0 );
          float gust = sin(uLeafTime * 1.85 + iPos.x * 0.72 + iPos.y * 0.55) * 0.65 + sin(uLeafTime * 3.1 + iPos.x * 0.45) * 0.35;
          float flutter = sin(uLeafTime * 4.4 + ph);
          mvPosition.x += gust * 0.14 + flutter * 0.036;
          mvPosition.y += cos(uLeafTime * 2.25 + ph) * 0.052 + flutter * 0.020;
          mvPosition.z += sin(uLeafTime * 2.6 + ph * 0.9) * 0.085;
        #else
          vec4 mvPosition = vec4( wLeaf, 1.0 );
        #endif
        #ifdef USE_BATCHING
          mvPosition = batchingMatrix * mvPosition;
        #endif
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`
      );
  };
  blossomMat.onBeforeCompile = windVertexPatch;
  blossomMat.customProgramCacheKey = () => "seasonal-leaf-wind-v4";

  const blossomDepthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map: initialLeafTex,
    alphaTest: 0.38,
  });

  const bulbGeo = new THREE.SphereGeometry(0.024, 10, 8);
  disposables.push(barkMat, wireMat, bulbMat, blossomGeo, blossomMat, blossomDepthMat, bulbGeo);

  // Smooth Rotation-Minimizing Parallel Transport tube builder (zero vertical-cross-product twists or rings)
  const makeLimbMesh = (
    pts: THREE.Vector3[],
    rBot: number,
    rTop: number,
    segs = 28,
    radSegs = 14,
    rootFlare = 0
  ) => {
    const curve = new THREE.CatmullRomCurve3(pts);
    const pos: number[] = [];
    const idx: number[] = [];

    const prevTangent = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const q = new THREE.Quaternion();

    curve.getTangent(0, prevTangent).normalize();
    normal.set(1, 0, 0);
    if (Math.abs(prevTangent.dot(normal)) > 0.92) normal.set(0, 0, 1);
    normal.crossVectors(prevTangent, normal).normalize();

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const p = curve.getPoint(t);
      curve.getTangent(t, tangent).normalize();
      if (i > 0) {
        q.setFromUnitVectors(prevTangent, tangent);
        normal.applyQuaternion(q).normalize();
        // Re-orthogonalize to suppress floating-point drift
        normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
        prevTangent.copy(tangent);
      }
      binormal.crossVectors(tangent, normal).normalize();

      let r = rBot + (rTop - rBot) * Math.pow(t, 0.78);
      if (rootFlare > 0 && t < 0.20) {
        const k = 1 - t / 0.20;
        r += rootFlare * k * k * k;
      }

      for (let j = 0; j < radSegs; j++) {
        const th = (j / radSegs) * Math.PI * 2;
        const lobe = rootFlare > 0 && t < 0.24 ? 1 + 0.08 * Math.sin(th * 4 + 0.6) * (1 - t / 0.24) : 1;
        const cs = Math.cos(th) * r * lobe;
        const sn = Math.sin(th) * r * lobe;
        pos.push(
          p.x + normal.x * cs + binormal.x * sn,
          p.y + normal.y * cs + binormal.y * sn,
          p.z + normal.z * cs + binormal.z * sn
        );
      }
    }

    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < radSegs; j++) {
        const jn = (j + 1) % radSegs;
        const a = i * radSegs + j;
        const b = i * radSegs + jn;
        const c = (i + 1) * radSegs + jn;
        const d = (i + 1) * radSegs + j;
        idx.push(a, b, c, a, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, barkMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // Single continuous sculptural S-curve trunk from grounded root flare to upper crown bough (zero mid-trunk splits)
  tree.add(
    makeLimbMesh(
      [
        new THREE.Vector3(0.32, -0.05, 0.0),
        new THREE.Vector3(0.16, 0.72, 0.03),
        new THREE.Vector3(0.18, 1.55, 0.01),
        new THREE.Vector3(0.32, 2.32, -0.02),
        new THREE.Vector3(0.12, 3.05, 0.02),
        new THREE.Vector3(-0.34, 3.72, 0.0),
        new THREE.Vector3(-0.88, 4.25, -0.04),
      ],
      0.38,
      0.085,
      34,
      16,
      0.20
    )
  );

  // Subtle decorative secondary root fork hugging right side (seen in ref image 2)
  tree.add(
    makeLimbMesh(
      [
        new THREE.Vector3(0.26, 2.15, 0.0),
        new THREE.Vector3(0.75, 2.55, 0.08),
        new THREE.Vector3(1.18, 3.22, 0.06),
        new THREE.Vector3(1.48, 3.85, 0.02),
      ],
      0.165,
      0.052,
      20,
      12
    )
  );

  const canopyBatches: CanopyBatch[] = [];
  const paletteColors = pal.leafPalette.map((h) => new THREE.Color(h));

  const addBlossomGroup = (
    parent: THREE.Object3D,
    worldOffset: THREE.Vector3,
    clusters: { center: THREE.Vector3; rx: number; ry: number; rz: number; count: number }[]
  ) => {
    const total = clusters.reduce((s, c) => s + c.count, 0);
    const im = new THREE.InstancedMesh(blossomGeo, blossomMat, total);
    im.castShadow = false;
    const heightFactors = new Float32Array(total);
    const colorSeeds = new Float32Array(total);

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const cl of clusters) {
      for (let i = 0; i < cl.count; i++) {
        const u = rnd() * Math.PI * 2;
        const v = Math.acos(2 * rnd() - 1);
        const rad = 0.22 + 0.78 * Math.pow(rnd(), 0.58);
        const px = cl.center.x + Math.sin(v) * Math.cos(u) * cl.rx * rad;
        const py = cl.center.y + Math.cos(v) * cl.ry * rad;
        const pz = cl.center.z + Math.sin(v) * Math.sin(u) * cl.rz * rad;
        dummy.position.set(px, py, pz);
        dummy.rotation.set((rnd() - 0.5) * 1.1, (rnd() - 0.5) * 1.1, rnd() * Math.PI);
        const sc = 0.58 + rnd() * 0.78;
        dummy.scale.set(sc, sc * (0.82 + rnd() * 0.34), sc);
        dummy.updateMatrix();
        im.setMatrixAt(idx, dummy.matrix);

        const wy = py + worldOffset.y;
        const hNorm = Math.max(0, Math.min(1, (wy - 3.35) / 2.25));
        heightFactors[idx] = hNorm;
        colorSeeds[idx] = rnd();

        const tBlend = Math.max(0, Math.min(0.999, hNorm * 0.72 + rnd() * 0.32)) * (paletteColors.length - 1);
        const c0 = Math.floor(tBlend);
        const c1 = Math.min(paletteColors.length - 1, c0 + 1);
        const col = paletteColors[c0].clone().lerp(paletteColors[c1], tBlend - c0);
        im.setColorAt(idx, col);
        idx++;
      }
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    parent.add(im);
    canopyBatches.push({ mesh: im, heightFactors, colorSeeds });
  };

  const lights: THREE.Sprite[] = [];
  const stringPivots: BranchSway[] = [];
  const glowMaterials: THREE.SpriteMaterial[] = [];

  const addStringLights = (parent: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, sag: number, phase: number, bulbs = 7) => {
    const pivot = new THREE.Group();
    pivot.position.copy(a);
    const la = new THREE.Vector3(0, 0, 0);
    const lb = b.clone().sub(a);
    const mid = la.clone().lerp(lb, 0.5);
    mid.y -= sag;
    const cat = new THREE.CatmullRomCurve3([
      la,
      la.clone().lerp(mid, 0.5).setY(la.y * 0.54 + mid.y * 0.46 - sag * 0.22),
      mid,
      lb.clone().lerp(mid, 0.5).setY(lb.y * 0.54 + mid.y * 0.46 - sag * 0.22),
      lb,
    ]);
    const wGeo = new THREE.TubeGeometry(cat, 26, 0.006, 6, false);
    disposables.push(wGeo);
    pivot.add(new THREE.Mesh(wGeo, wireMat));

    for (let k = 1; k < bulbs; k++) {
      const p = cat.getPoint(k / bulbs);
      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(p.x, p.y - 0.028, p.z);
      pivot.add(bulb);

      const sprMat = new THREE.SpriteMaterial({
        map: glowSprite,
        color: pal.glowColor,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
      });
      disposables.push(sprMat);
      glowMaterials.push(sprMat);
      const spr = new THREE.Sprite(sprMat);
      spr.position.set(p.x, p.y - 0.028, p.z);
      spr.scale.set(0.24, 0.24, 1);
      pivot.add(spr);
      lights.push(spr);
    }
    parent.add(pivot);
    const axis = lb.clone().normalize();
    stringPivots.push({ pivot, phase, freq: 1.75, ampZ: 0, ampX: 0.072, axis });
  };

  const branchSways: BranchSway[] = [];
  const makeBranch = (
    worldOrigin: THREE.Vector3,
    limbDefs: { pts: THREE.Vector3[]; r0: number; r1: number }[],
    extraClusters: { center: THREE.Vector3; rx: number; ry: number; rz: number; count: number }[],
    sway: Omit<BranchSway, "pivot">
  ) => {
    const pivot = new THREE.Group();
    pivot.position.copy(worldOrigin);
    tree.add(pivot);

    // Smooth bark collar sphere inside parent limb so pivot flexure never exposes gaps
    const collarGeo = new THREE.SphereGeometry(limbDefs[0].r0 * 1.04, 12, 10);
    disposables.push(collarGeo);
    const collar = new THREE.Mesh(collarGeo, barkMat);
    collar.castShadow = true;
    pivot.add(collar);

    const clusters = extraClusters.map((c) => ({
      ...c,
      center: c.center.clone().sub(worldOrigin),
    }));

    for (const def of limbDefs) {
      const localPts = def.pts.map((p) => p.clone().sub(worldOrigin));
      pivot.add(makeLimbMesh(localPts, def.r0, def.r1, 20, 10));
      const curve = new THREE.CatmullRomCurve3(localPts);
      for (let t = 0.35; t <= 1.0; t += 0.14) {
        const pt = curve.getPoint(t);
        if (pt.y + worldOrigin.y > 3.25) {
          clusters.push({ center: pt.add(new THREE.Vector3(0, 0.28, 0)), rx: 0.85, ry: 0.56, rz: 0.72, count: 55 });
        }
      }
    }
    addBlossomGroup(pivot, worldOrigin, clusters);
    branchSways.push({ pivot, ...sway });
    return pivot;
  };

  // Left sweeping majestic bonsai bough reaching over the car
  const leftRoot = new THREE.Vector3(0.24, 2.52, -0.01);
  const leftPivot = makeBranch(
    leftRoot,
    [
      {
        pts: [
          new THREE.Vector3(0.24, 2.52, -0.01),
          new THREE.Vector3(-0.78, 3.02, 0.14),
          new THREE.Vector3(-2.15, 3.68, 0.22),
          new THREE.Vector3(-3.35, 4.25, 0.12),
        ],
        r0: 0.155,
        r1: 0.042,
      },
      {
        pts: [
          new THREE.Vector3(-1.25, 3.24, 0.16),
          new THREE.Vector3(-1.92, 4.02, -0.18),
          new THREE.Vector3(-2.78, 4.78, -0.12),
        ],
        r0: 0.088,
        r1: 0.030,
      },
    ],
    [
      { center: new THREE.Vector3(-3.20, 4.60, 0.14), rx: 1.55, ry: 0.88, rz: 1.05, count: 360 },
      { center: new THREE.Vector3(-1.95, 4.82, -0.05), rx: 1.50, ry: 0.95, rz: 1.05, count: 380 },
    ],
    { phase: 0.2, freq: 1.65, ampZ: 0.045, ampX: 0.028 }
  );

  // Upper central sweeping crown arching overhead
  const centerRoot = new THREE.Vector3(-0.22, 3.55, 0.02);
  makeBranch(
    centerRoot,
    [
      {
        pts: [
          new THREE.Vector3(-0.22, 3.55, 0.02),
          new THREE.Vector3(-0.76, 4.25, -0.20),
          new THREE.Vector3(-1.45, 4.92, -0.15),
        ],
        r0: 0.105,
        r1: 0.032,
      },
      {
        pts: [
          new THREE.Vector3(-0.18, 3.62, 0.04),
          new THREE.Vector3(0.45, 4.38, 0.22),
          new THREE.Vector3(1.18, 4.95, 0.16),
        ],
        r0: 0.095,
        r1: 0.030,
      },
    ],
    [
      { center: new THREE.Vector3(-0.42, 5.10, -0.08), rx: 1.75, ry: 0.96, rz: 1.15, count: 440 },
      { center: new THREE.Vector3(-1.28, 5.15, 0.10), rx: 1.35, ry: 0.85, rz: 0.98, count: 310 },
    ],
    { phase: 1.6, freq: 1.95, ampZ: 0.058, ampX: 0.034 }
  );

  // Right sweeping limbs with cascading blossom cloud on the right edge
  const rightRoot = new THREE.Vector3(1.14, 3.16, 0.05);
  const rightPivot = makeBranch(
    rightRoot,
    [
      {
        pts: [
          new THREE.Vector3(1.14, 3.16, 0.05),
          new THREE.Vector3(1.68, 3.72, -0.10),
          new THREE.Vector3(2.38, 4.32, -0.08),
        ],
        r0: 0.095,
        r1: 0.034,
      },
      {
        pts: [
          new THREE.Vector3(1.36, 3.52, 0.04),
          new THREE.Vector3(2.02, 3.68, 0.34),
          new THREE.Vector3(2.82, 4.02, 0.24),
        ],
        r0: 0.072,
        r1: 0.026,
      },
    ],
    [
      { center: new THREE.Vector3(1.25, 4.78, 0.08), rx: 1.55, ry: 0.95, rz: 1.05, count: 410 },
      { center: new THREE.Vector3(2.48, 4.18, 0.18), rx: 1.32, ry: 0.86, rz: 0.95, count: 290 },
    ],
    { phase: 3.1, freq: 1.75, ampZ: 0.044, ampX: 0.026 }
  );

  // 5 graceful festoon string light loops inspired by Image 2
  addStringLights(leftPivot, new THREE.Vector3(-2.78, 3.92, 0.20).sub(leftRoot), new THREE.Vector3(-0.78, 3.04, 0.14).sub(leftRoot), 0.78, 0.4, 8);
  addStringLights(leftPivot, new THREE.Vector3(-3.32, 4.30, 0.12).sub(leftRoot), new THREE.Vector3(-1.82, 4.02, -0.10).sub(leftRoot), 0.48, 1.1, 6);
  addStringLights(tree, new THREE.Vector3(-0.78, 3.04, 0.14), new THREE.Vector3(0.18, 2.86, 0.04), 0.56, 1.5, 6);
  addStringLights(tree, new THREE.Vector3(0.18, 2.86, 0.04), new THREE.Vector3(1.42, 3.74, 0.02), 0.88, 2.2, 8);
  addStringLights(rightPivot, new THREE.Vector3(1.18, 3.22, 0.06).sub(rightRoot), new THREE.Vector3(2.26, 4.22, -0.06).sub(rightRoot), 0.72, 2.9, 7);

  return {
    group: tree,
    lights,
    branchSways,
    stringPivots,
    leafTimeUniform,
    barkMat,
    wireMat,
    bulbMat,
    blossomMat,
    blossomDepthMat,
    canopyBatches,
    glowMaterials,
  };
}

interface PetalState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  sc: number;
  phase: number;
}

export class MenuShowroom {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private raf = 0;
  private disposed = false;
  private carMount = new THREE.Group();
  private carGroup: THREE.Group | null = null;
  private carDisposables: { dispose(): void }[] = [];
  private sceneDisposables: { dispose(): void }[] = [];

  private currentTheme: MenuTheme = "sakura";
  private isSoftGl = false;
  private foliageTextures: Partial<Record<MenuTheme, THREE.CanvasTexture>> = {};
  private particleTextures: Partial<Record<MenuTheme, THREE.CanvasTexture>> = {};
  private skyUniforms!: {
    uTop: { value: THREE.Color };
    uMid: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
  };
  private floorMat!: THREE.MeshStandardMaterial;
  private hemiLight!: THREE.HemisphereLight;
  private ambientLight!: THREE.AmbientLight;
  private sunLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private contactShadowMat!: THREE.MeshBasicMaterial;
  private contactShadowBlob!: THREE.Mesh;

  private treeRefs!: ReturnType<typeof buildSeasonalTree>;
  private petalMesh!: THREE.InstancedMesh;
  private petalMat!: THREE.MeshBasicMaterial;
  private petals: PetalState[] = [];
  private petalColorSeeds: number[] = [];
  private petalDummy = new THREE.Object3D();
  private treeLights: THREE.Sprite[] = [];
  private branchSways: BranchSway[] = [];
  private stringPivots: BranchSway[] = [];
  private leafTimeUniform: { value: number } = { value: 0 };

  private baseCamPos = new THREE.Vector3(-1.35, 2.25, 13.7);
  private lookTarget = new THREE.Vector3(-0.62, 1.08, 0.0);
  private time = 0;
  private last = performance.now();
  private reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private activeCarKey = "";
  private lastCarSpec: { car: MenuCar; livery: LiveryStyle; design: CarDesign } | null = null;
  private unsubCelica: (() => void) | null = null;
  private unsubsCustomGlb: (() => void)[] = [];
  private contextLost = false;
  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
  };
  private onContextRestored = () => {
    this.contextLost = false;
    this.last = performance.now();
  };

  constructor(
    private canvas: HTMLCanvasElement,
    initialCar: MenuCar,
    initialLivery: LiveryStyle,
    initialDesign: CarDesign = "customglb",
    initialTheme: MenuTheme = "sakura"
  ) {
    this.currentTheme = initialTheme;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const glName = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) ?? "");
    this.isSoftGl = /SwiftShader|llvmpipe|Software/i.test(glName);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(this.isSoftGl ? 1 : Math.min(1.5, window.devicePixelRatio || 1));

    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);

    this.camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.2, 120);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(this.lookTarget);

    this.foliageTextures[initialTheme] = getCachedFoliageTexture(initialTheme);
    this.particleTextures[initialTheme] = getCachedParticleTexture(initialTheme);

    this.buildEnvironment();
    this.buildPetals();
    this.scene.add(this.carMount);
    void preloadCelicaGlb();
    void preloadAllCustomGlbs();
    this.setCar(initialCar, initialLivery, initialDesign);

    for (const gid of ALL_CUSTOM_GLB_IDS) {
      if (!isCustomGlbLoaded(gid)) {
        this.unsubsCustomGlb.push(
          onCustomGlbLoaded(gid, () => {
            if (this.disposed) return;
            if (this.lastCarSpec?.design === gid) {
              this.activeCarKey = "";
              this.setCar(this.lastCarSpec.car, this.lastCarSpec.livery, this.lastCarSpec.design);
            }
          })
        );
      }
    }

    if (!isCelicaLoaded()) {
      this.unsubCelica = onCelicaLoaded(() => {
        if (this.disposed) return;
        if (this.lastCarSpec?.design === "celica") {
          this.activeCarKey = "";
          this.setCar(this.lastCarSpec.car, this.lastCarSpec.livery, this.lastCarSpec.design);
        }
      });
    }

    this.resize();
    this.startLoop();
  }

  private buildEnvironment() {
    const pal = THEME_PALETTES[this.currentTheme];

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();
    this.sceneDisposables.push(envTex);
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.72;

    // Exponential mist dissolving foreground floor seamlessly into the luminous horizon glow
    this.scene.fog = new THREE.FogExp2(pal.fogColor, pal.fogDensity);
    this.scene.background = new THREE.Color(pal.skyHorizon);

    this.skyUniforms = {
      uTop: { value: new THREE.Color(pal.skyTop) },
      uMid: { value: new THREE.Color(pal.skyMid) },
      uHorizon: { value: new THREE.Color(pal.skyHorizon) },
    };

    const skyGeo = new THREE.SphereGeometry(220, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vP;
        void main() { vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vP;
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        void main() {
          vec3 d = normalize(vP);
          // Camera FOV places horizon at d.y = 0.0 and top viewport edge around d.y = 0.21
          float y = max(d.y, 0.0);
          float t1 = smoothstep(0.0, 0.135, y);
          float t2 = smoothstep(0.075, 0.26, y);
          vec3 c = mix(uHorizon, uMid, t1);
          c = mix(c, uTop, t2);
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    this.sceneDisposables.push(skyGeo, skyMat);
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Wide 180m showroom ground plane so outer rim dissolves 100% into FogExp2 horizon
    const floorGeo = new THREE.CircleGeometry(180, 64);
    floorGeo.rotateX(-Math.PI / 2);
    this.floorMat = new THREE.MeshStandardMaterial({
      color: pal.floorColor,
      roughness: 1.0,
      metalness: 0.0,
    });
    this.sceneDisposables.push(floorGeo, this.floorMat);
    const floor = new THREE.Mesh(floorGeo, this.floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Soft diffused dawn illumination matching dreamy pastel reference
    this.hemiLight = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(pal.ambientColor, pal.ambientIntensity);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(pal.sunColor, pal.sunIntensity);
    this.sunLight.position.set(-7.5, 11.5, 6.0);
    this.sunLight.castShadow = true;
    const shSz = this.isSoftGl ? 512 : 1024;
    this.sunLight.shadow.mapSize.set(shSz, shSz);
    this.sunLight.shadow.camera.left = -10;
    this.sunLight.shadow.camera.right = 10;
    this.sunLight.shadow.camera.top = 10;
    this.sunLight.shadow.camera.bottom = -10;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 36;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.radius = this.isSoftGl ? 0 : 4;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(pal.rimColor, pal.rimIntensity);
    this.rimLight.position.set(8, 5, -6);
    this.scene.add(this.rimLight);

    const shadowTex = makeContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(2.65, 4.9);
    shadowGeo.rotateX(-Math.PI / 2);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      color: pal.contactShadowColor,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    });
    this.sceneDisposables.push(shadowGeo, this.contactShadowMat);
    const blob = new THREE.Mesh(shadowGeo, this.contactShadowMat);
    blob.position.set(0.16, 0.004, 0.45);
    blob.rotation.y = 0.58;
    this.contactShadowBlob = blob;
    this.scene.add(blob);

    const glowTex = makeGlowSpriteTexture();
    const initialLeafTex = this.foliageTextures[this.currentTheme] ?? getCachedFoliageTexture(this.currentTheme);
    this.treeRefs = buildSeasonalTree(this.sceneDisposables, glowTex, initialLeafTex, this.currentTheme);
    this.treeRefs.group.position.set(3.55, 0, -2.35);
    this.treeRefs.group.rotation.y = -0.18;
    this.scene.add(this.treeRefs.group);
    this.treeLights = this.treeRefs.lights;
    this.branchSways = this.treeRefs.branchSways;
    this.stringPivots = this.treeRefs.stringPivots;
    this.leafTimeUniform = this.treeRefs.leafTimeUniform;
  }

  private buildPetals() {
    const pal = THEME_PALETTES[this.currentTheme];
    const rnd = createMulberry(991);
    const petalGeo = new THREE.PlaneGeometry(0.105, 0.105);
    this.petalMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: this.particleTextures[this.currentTheme] ?? getCachedParticleTexture(this.currentTheme),
      alphaTest: 0.34,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    this.sceneDisposables.push(petalGeo, this.petalMat);

    const N = 120;
    this.petalMesh = new THREE.InstancedMesh(petalGeo, this.petalMat, N);
    const cols = pal.particlePalette.map((h) => new THREE.Color(h));

    for (let i = 0; i < N; i++) {
      this.petals.push({
        x: -7.5 + rnd() * 14.5,
        y: 0.2 + rnd() * 5.8,
        z: -4.0 + rnd() * 11.5,
        vx: pal.particleVx - rnd() * 0.25,
        vy: pal.particleVy - rnd() * 0.22,
        vz: (rnd() - 0.5) * 0.14,
        rx: rnd() * Math.PI * 2,
        ry: rnd() * Math.PI * 2,
        rz: rnd() * Math.PI * 2,
        vrx: (rnd() - 0.5) * 1.6,
        vry: (rnd() - 0.5) * 1.9,
        vrz: (rnd() - 0.5) * 1.4,
        sc: 0.62 + rnd() * 0.72,
        phase: rnd() * Math.PI * 2,
      });
      const seed = rnd();
      this.petalColorSeeds.push(seed);
      this.petalMesh.setColorAt(i, cols[Math.floor(seed * cols.length)]);
    }
    if (this.petalMesh.instanceColor) this.petalMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.petalMesh);
  }

  setTheme(theme: MenuTheme) {
    if (theme === this.currentTheme) return;
    this.currentTheme = theme;
    const pal = THEME_PALETTES[theme];

    this.skyUniforms.uTop.value.setHex(pal.skyTop);
    this.skyUniforms.uMid.value.setHex(pal.skyMid);
    this.skyUniforms.uHorizon.value.setHex(pal.skyHorizon);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(pal.fogColor);
      this.scene.fog.density = pal.fogDensity;
    }
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(pal.skyHorizon);
    }

    this.floorMat.color.setHex(pal.floorColor);
    this.contactShadowMat.color.setHex(pal.contactShadowColor);
    this.hemiLight.color.setHex(pal.hemiSky);
    this.hemiLight.groundColor.setHex(pal.hemiGround);
    this.hemiLight.intensity = pal.hemiIntensity;
    this.ambientLight.color.setHex(pal.ambientColor);
    this.ambientLight.intensity = pal.ambientIntensity;
    this.sunLight.color.setHex(pal.sunColor);
    this.sunLight.intensity = pal.sunIntensity;
    this.rimLight.color.setHex(pal.rimColor);
    this.rimLight.intensity = pal.rimIntensity;

    // Tree bark, wires, lights, and seasonal canopy leaves
    this.treeRefs.barkMat.color.setHex(pal.barkColor);
    this.treeRefs.wireMat.color.setHex(pal.wireColor);
    this.treeRefs.bulbMat.color.setHex(pal.bulbColor);
    this.treeRefs.bulbMat.emissive.setHex(pal.bulbEmissive);
    for (const gm of this.treeRefs.glowMaterials) gm.color.setHex(pal.glowColor);

    const leafTex = this.foliageTextures[theme] ?? (this.foliageTextures[theme] = getCachedFoliageTexture(theme));
    this.treeRefs.blossomMat.map = leafTex;
    this.treeRefs.blossomMat.needsUpdate = true;
    this.treeRefs.blossomDepthMat.map = leafTex;
    this.treeRefs.blossomDepthMat.needsUpdate = true;

    const leafCols = pal.leafPalette.map((h) => new THREE.Color(h));
    for (const batch of this.treeRefs.canopyBatches) {
      for (let i = 0; i < batch.heightFactors.length; i++) {
        const tBlend = Math.max(0, Math.min(0.999, batch.heightFactors[i] * 0.72 + batch.colorSeeds[i] * 0.32)) * (leafCols.length - 1);
        const c0 = Math.floor(tBlend);
        const c1 = Math.min(leafCols.length - 1, c0 + 1);
        const col = leafCols[c0].clone().lerp(leafCols[c1], tBlend - c0);
        batch.mesh.setColorAt(i, col);
      }
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
    }

    // Seasonal drifting particles
    const partTex = this.particleTextures[theme] ?? (this.particleTextures[theme] = getCachedParticleTexture(theme));
    this.petalMat.map = partTex;
    this.petalMat.needsUpdate = true;
    const pCols = pal.particlePalette.map((h) => new THREE.Color(h));
    for (let i = 0; i < this.petals.length; i++) {
      this.petals[i].vx = pal.particleVx - (this.petalColorSeeds[i] * 0.25);
      this.petals[i].vy = pal.particleVy - ((1 - this.petalColorSeeds[i]) * 0.22);
      this.petalMesh.setColorAt(i, pCols[Math.floor(this.petalColorSeeds[i] * pCols.length)]);
    }
    if (this.petalMesh.instanceColor) this.petalMesh.instanceColor.needsUpdate = true;
  }

  setCar(car: MenuCar, livery: LiveryStyle, design: CarDesign = "customglb") {
    this.lastCarSpec = { car, livery, design };
    const key = `${car.id}:${livery.id}:${design}:${livery.vinylPattern ?? ""}:${livery.paintHex}:${livery.stripeColor}:${livery.accentColor}:${livery.number}`;
    if (key === this.activeCarKey) return;
    this.activeCarKey = key;

    if (this.carGroup) {
      this.carMount.remove(this.carGroup);
      this.carGroup.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) disposeIfNotShared(m.geometry);
      });
      this.carGroup = null;
    }
    for (const d of this.carDisposables) disposeIfNotShared(d);
    this.carDisposables = [];

    const carGrp = new THREE.Group();
    const styled = buildStyledCarBody(
      design,
      carGrp,
      {
        color: livery.paintHex,
        metalness: livery.paintMetalness,
        number: livery.number,
        livery,
        withInterior: false,
      },
      this.carDisposables,
      { a: DEFAULT_CONFIG.a, b: DEFAULT_CONFIG.b }
    );
    const tread = makeMenuTreadTexture();
    const tireAlbedo = makeTireAlbedoTexture();
    const rotorTex = makeBrakeRotorTexture();
    const darkBowlMat = new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.72, metalness: 0.2, side: THREE.DoubleSide });
    styled.tireMat.color.setHex(0xffffff);
    styled.tireMat.map = tireAlbedo;
    styled.tireMat.bumpMap = tread;
    styled.tireMat.bumpScale = 1.1;
    styled.discMat.color.setHex(0xffffff);
    styled.discMat.map = rotorTex;
    this.carDisposables.push(tread, tireAlbedo, rotorTex, darkBowlMat);

    const wheelSpecs: [number, number, number, number][] = [
      [DEFAULT_CONFIG.trackF / 2, DEFAULT_CONFIG.a, 0.2, 1],
      [-DEFAULT_CONFIG.trackF / 2, DEFAULT_CONFIG.a, 0.2, -1],
      [DEFAULT_CONFIG.trackR / 2, -DEFAULT_CONFIG.b, 0, 1],
      [-DEFAULT_CONFIG.trackR / 2, -DEFAULT_CONFIG.b, 0, -1],
    ];
    for (const [wx, wz, steerAng, sideSign] of wheelSpecs) {
      const pivot = new THREE.Group();
      pivot.position.set(wx, DEFAULT_CONFIG.wheelRadius, wz);
      pivot.rotation.y = steerAng;
      const mirror = new THREE.Group();
      mirror.position.x = sideSign * getCustomGlbWheelOffsetX(design);
      mirror.scale.x = sideSign;
      const w = buildStyledWheel(design, tread, styled.rimMat, styled.tireMat, styled.discMat, styled.caliperMat, styled.knuckleMat, darkBowlMat);
      w.spin.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      mirror.add(w.spin, ...w.statics);
      pivot.add(mirror);
      carGrp.add(pivot);
    }

    carGrp.position.set(0.14, 0, 0.45);
    carGrp.rotation.y = 0.58;
    carGrp.scale.setScalar(0.92);
    if (this.contactShadowBlob) {
      this.contactShadowBlob.scale.setScalar(1);
    }
    this.carGroup = carGrp;
    this.carMount.add(carGrp);
  }

  resize() {
    if (this.disposed) return;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.fov = this.camera.aspect < 1.35 ? 42 : 34;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private startLoop() {
    const step = (now: number) => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(step);
      if (this.contextLost) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
      this.last = now;
      this.update(dt);
      this.renderer.render(this.scene, this.camera);
    };
    this.raf = requestAnimationFrame(step);
  }

  private update(dt: number) {
    const motionScale = this.reducedMotion ? 0.55 : 1.0;
    const tDelta = dt * motionScale;
    this.time += tDelta;

    if (!this.reducedMotion) {
      this.camera.position.x = this.baseCamPos.x + Math.sin(this.time * 0.25) * 0.025;
      this.camera.position.y = this.baseCamPos.y + Math.cos(this.time * 0.20) * 0.012;
      this.camera.lookAt(this.lookTarget);
    }

    this.leafTimeUniform.value = this.time;

    for (let i = 0; i < this.branchSways.length; i++) {
      const b = this.branchSways[i];
      const w = Math.sin(this.time * b.freq + b.phase) * 0.7 + Math.sin(this.time * (b.freq * 1.9) + b.phase * 1.4) * 0.3;
      b.pivot.rotation.z = w * b.ampZ * motionScale;
      b.pivot.rotation.x = Math.cos(this.time * (b.freq * 0.85) + b.phase) * b.ampX * motionScale;
    }
    for (let i = 0; i < this.stringPivots.length; i++) {
      const s = this.stringPivots[i];
      const swing = (Math.sin(this.time * s.freq + s.phase) * 0.72 + Math.sin(this.time * (s.freq * 1.75) + s.phase) * 0.28) * s.ampX * motionScale;
      if (s.axis) {
        s.pivot.setRotationFromAxisAngle(s.axis, swing);
      } else {
        s.pivot.rotation.x = swing;
        s.pivot.rotation.z = Math.cos(this.time * (s.freq * 0.85) + s.phase) * s.ampZ * motionScale;
      }
    }

    for (let i = 0; i < this.treeLights.length; i++) {
      const spr = this.treeLights[i];
      spr.material.opacity = 0.52 + 0.16 * Math.sin(this.time * 1.35 + i * 1.7);
    }

    const pal = THEME_PALETTES[this.currentTheme];
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      p.x += (p.vx + Math.sin(this.time * 1.3 + p.phase) * pal.particleFlutter) * tDelta;
      p.y += p.vy * tDelta;
      p.z += p.vz * tDelta;
      p.rx += p.vrx * tDelta;
      p.ry += p.vry * tDelta;
      p.rz += p.vrz * tDelta;
      if (p.y < -0.1 || p.x < -8.2) {
        p.y = 5.6 + (i % 7) * 0.25;
        p.x = -2.0 + ((i * 1.73) % 9.5);
      }
      this.petalDummy.position.set(p.x, p.y, p.z);
      this.petalDummy.rotation.set(p.rx, p.ry, p.rz);
      this.petalDummy.scale.setScalar(p.sc);
      this.petalDummy.updateMatrix();
      this.petalMesh.setMatrixAt(i, this.petalDummy.matrix);
    }
    this.petalMesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubCelica?.();
    this.unsubCelica = null;
    for (const unsub of this.unsubsCustomGlb) unsub();
    this.unsubsCustomGlb = [];
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    for (const d of this.carDisposables) disposeIfNotShared(d);
    for (const d of this.sceneDisposables) disposeIfNotShared(d);
    this.renderer.dispose();
  }
}
