import * as THREE from 'three';
import { OCCLUSION } from '../occlusion';
import {
  canvasToRepeatTex,
  canvasToSpriteTex,
  makeAsphaltCanvas,
  makeBareTreeCanvas,
  makeCarSideCanvas,
  makeMarkerPoleCanvas,
  makePowerBoardCanvas,
  makeRockCanvas,
  makeSignCanvas,
  makeSnowCanvas,
  makeSpectatorCanvas,
  makeSponsorBoardCanvas,
  makeStoneWallCanvas,
  snowifyCanvas,
} from './winterAssets';

export interface CompSpriteAsset {
  tex: THREE.CanvasTexture;
  aspect: number;
}

export interface CompositionWinterPack {
  spruce: CompSpriteAsset;
  snowLeaf: CompSpriteAsset;
  snowPine: CompSpriteAsset;
  snowBush: CompSpriteAsset;
  bare: CompSpriteAsset[];
  crowd: CompSpriteAsset[];
  pole: CompSpriteAsset;
  peaks: CompSpriteAsset;
  sign: CompSpriteAsset;
  cars: CompSpriteAsset[];
  boards: THREE.CanvasTexture[];
  snowTex: THREE.CanvasTexture;
  asphaltTex: THREE.CanvasTexture;
  wallTex: THREE.CanvasTexture;
  rockTex: THREE.CanvasTexture;
}

export interface CompositionAssetPack {
  broadleaf: CompSpriteAsset;
  pine: CompSpriteAsset;
  bush: CompSpriteAsset;
  treeline: CompSpriteAsset;
  dirtTex: THREE.CanvasTexture;
  grassTex: THREE.CanvasTexture;
  noiseTex: THREE.DataTexture;
  winter: CompositionWinterPack;
}

let _cachedPromise: Promise<CompositionAssetPack> | null = null;
let _cachedPack: CompositionAssetPack | null = null;
let _skyPromise: Promise<THREE.Texture> | null = null;
let _skyTex: THREE.Texture | null = null;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load composition asset: ${src}`));
    img.src = src;
  });
}

const smoothstepJS = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Exact chroma-key + magenta de-spill + alpha feathering + tight trim pipeline
 * from realistic-plant-scene-composition (1) & (2).zip.
 */
function keyBackdrop(img: HTMLImageElement): HTMLCanvasElement {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const im = ctx.getImageData(0, 0, w, h);
  const d = im.data;

  let br = 0;
  let bg = 0;
  let bb = 0;
  let n = 0;
  for (let x = 0; x < w; x += 7) {
    for (const y of [1, h - 2]) {
      const i = (y * w + x) * 4;
      br += d[i];
      bg += d[i + 1];
      bb += d[i + 2];
      n++;
    }
  }
  br /= Math.max(1, n);
  bg /= Math.max(1, n);
  bb /= Math.max(1, n);

  const isMagenta = Math.min(br, bb) - bg > 90;
  if (isMagenta) {
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const m = Math.min(r, b) - g;
      if (m > 24) {
        const a = 1 - smoothstepJS(24, 104, m);
        d[i + 3] = Math.round(d[i + 3] * a);
        const spill = Math.min(m, 120) * 0.85;
        d[i] = Math.max(0, r - spill);
        d[i + 2] = Math.max(0, b - spill);
      }
    }
  } else {
    const seen = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    const tol = 108 * 108;
    const near = (i: number) => {
      const p = i * 4;
      const dr = d[p] - br;
      const dg = d[p + 1] - bg;
      const db = d[p + 2] - bb;
      return dr * dr + dg * dg + db * db < tol;
    };
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const i = y * w + x;
        if (!seen[i] && near(i)) {
          seen[i] = 1;
          queue[tail++] = i;
        }
      }
    }
    for (let y = 0; y < h; y++) {
      for (const x of [0, w - 1]) {
        const i = y * w + x;
        if (!seen[i] && near(i)) {
          seen[i] = 1;
          queue[tail++] = i;
        }
      }
    }
    while (head < tail) {
      const i = queue[head++];
      d[i * 4 + 3] = 0;
      const x = i % w;
      const y = (i / w) | 0;
      const push = (j: number) => {
        if (!seen[j] && near(j)) {
          seen[j] = 1;
          queue[tail++] = j;
        }
      };
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (y > 0) push(i - w);
      if (y < h - 1) push(i + w);
    }
  }

  ctx.putImageData(im, 0, 0);
  return c;
}

function trimCanvas(c: HTMLCanvasElement, pad = 2): HTMLCanvasElement {
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const { width: w, height: h } = c;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return c;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad);
  y1 = Math.min(h - 1, y1 + pad);
  const out = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

function toSpriteCanvas(img: HTMLImageElement, pad = 2): HTMLCanvasElement {
  return trimCanvas(keyBackdrop(img), pad);
}

function toGroundTexture(
  img: HTMLImageElement,
  size: number,
  gain: [number, number, number],
  aniso: number,
): THREE.CanvasTexture {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, size, size);
  if (gain[0] !== 1 || gain[1] !== 1 || gain[2] !== 1) {
    const im = ctx.getImageData(0, 0, size, size);
    const data = im.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = Math.min(255, data[i] * gain[0]);
      data[i + 1] = Math.min(255, data[i + 1] * gain[1]);
      data[i + 2] = Math.min(255, data[i + 2] * gain[2]);
    }
    ctx.putImageData(im, 0, 0);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = Math.max(8, Math.min(16, aniso));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

function makeDappleNoiseTexture(): THREE.DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const ux = (x / S) * Math.PI * 2;
      const vy = (y / S) * Math.PI * 2;
      const v1 =
        0.5 +
        0.24 * Math.sin(ux * 3 + Math.cos(vy * 2)) +
        0.16 * Math.cos(vy * 5 - Math.sin(ux * 4)) +
        0.10 * Math.sin((ux + vy) * 9);
      const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const g = h - Math.floor(h);
      const i = (y * S + x) * 4;
      data[i] = Math.min(255, Math.max(0, Math.round(v1 * 255)));
      data[i + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      data[i + 2] = Math.min(255, Math.max(0, Math.round((v1 * 0.6 + g * 0.4) * 255)));
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

export function preloadCompositionSky(): Promise<THREE.Texture> {
  if (_skyTex) return Promise.resolve(_skyTex);
  if (_skyPromise) return _skyPromise;
  _skyPromise = loadImage('/assets/composition/sky.webp').then((img) => {
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.userData.sharedCached = true;
    tex.needsUpdate = true;
    _skyTex = tex;
    return tex;
  });
  return _skyPromise;
}

export function getCompositionSky(): THREE.Texture | null {
  return _skyTex;
}

export function preloadCompositionAssets(aniso = 8): Promise<CompositionAssetPack> {
  if (_cachedPack) return Promise.resolve(_cachedPack);
  if (_cachedPromise) return _cachedPromise;

  _cachedPromise = Promise.all([
    loadImage('/assets/composition/tree-broadleaf.webp'),
    loadImage('/assets/composition/tree-pine.webp'),
    loadImage('/assets/composition/bush-fern.webp'),
    loadImage('/assets/composition/treeline.webp'),
    loadImage('/assets/composition/dirt.webp'),
    loadImage('/assets/composition/grass.webp'),
    loadImage('/assets/composition/snow-spruce.webp'),
    loadImage('/assets/composition/alpine-peaks.webp'),
    loadImage('/assets/composition/stone-wall.webp'),
    preloadCompositionSky(),
  ]).then(([broadImg, pineImg, bushImg, treelineImg, dirtImg, grassImg, spruceImg, peaksImg, _wallImg]) => {
    const broadCanvas = toSpriteCanvas(broadImg, 2);
    const pineCanvas = toSpriteCanvas(pineImg, 2);
    const bushCanvas = toSpriteCanvas(bushImg, 2);
    const treelineCanvas = toSpriteCanvas(treelineImg, 1);
    const spruceCanvas = toSpriteCanvas(spruceImg, 2);
    const peaksCanvas = toSpriteCanvas(peaksImg, 1);

    const winter: CompositionWinterPack = {
      spruce: canvasToSpriteTex(spruceCanvas, aniso, false),
      snowLeaf: canvasToSpriteTex(snowifyCanvas(broadCanvas, 1), aniso, false),
      snowPine: canvasToSpriteTex(snowifyCanvas(pineCanvas, 1), aniso, false),
      snowBush: canvasToSpriteTex(snowifyCanvas(bushCanvas, 0.9), aniso, false),
      bare: [0, 1, 2].map((i) => canvasToSpriteTex(makeBareTreeCanvas(i), aniso, false)),
      crowd: [0, 1, 2, 3, 4, 5].map((i) => canvasToSpriteTex(makeSpectatorCanvas(i), aniso, false)),
      pole: canvasToSpriteTex(makeMarkerPoleCanvas(), aniso, false),
      peaks: canvasToSpriteTex(peaksCanvas, aniso, true),
      sign: canvasToSpriteTex(makeSignCanvas(), aniso, false),
      cars: [0, 1, 2, 3, 4, 5].map((i) => canvasToSpriteTex(makeCarSideCanvas(i), aniso, false)),
      boards: [0, 1, 2].map((i) => canvasToSpriteTex(makeSponsorBoardCanvas(i), aniso, false).tex).concat([
        canvasToSpriteTex(makePowerBoardCanvas(), aniso, false).tex,
      ]),
      snowTex: canvasToRepeatTex(makeSnowCanvas(512), aniso),
      asphaltTex: canvasToRepeatTex(makeAsphaltCanvas(dirtImg, 512), aniso),
      wallTex: canvasToRepeatTex(makeStoneWallCanvas(512), aniso),
      rockTex: canvasToRepeatTex(makeRockCanvas(512), aniso),
    };

    _cachedPack = {
      broadleaf: canvasToSpriteTex(broadCanvas, aniso, false),
      pine: canvasToSpriteTex(pineCanvas, aniso, false),
      bush: canvasToSpriteTex(bushCanvas, aniso, false),
      treeline: canvasToSpriteTex(treelineCanvas, aniso, true),
      dirtTex: toGroundTexture(dirtImg, 512, [1.04, 1.0, 0.97], aniso),
      grassTex: toGroundTexture(grassImg, 512, [1.3, 1.3, 1.1], aniso),
      noiseTex: makeDappleNoiseTexture(),
      winter,
    };
    return _cachedPack;
  });

  return _cachedPromise;
}

export function getCompositionAssets(): CompositionAssetPack {
  if (!_cachedPack) {
    throw new Error('Composition assets were not preloaded before building world.');
  }
  return _cachedPack;
}

export function buildCompositionBillboardQuad(aspect: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(aspect, 1, 1, 3);
  g.translate(0, 0.5, 0);
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

/**
 * GLSL ES 1.00 compatible camera-facing vegetation billboard material with:
 * - cylindrical Y-axis billboarding
 * - gentle wind sway driven by uTime & instance position
 * - bottom-to-top ambient occlusion gradient
 * - pure arithmetic 4x4 Bayer camera occlusion dissolve (no ES3 literals)
 */
export function createCompositionBillboardMatPair(
  tex: THREE.Texture,
  tint: string,
  aoStrength: number,
  uCam: { value: THREE.Vector3 },
  uTime: { value: number },
  swayStrength: number,
  occlusionFade: boolean,
  cacheTag: string,
): { mat: THREE.MeshLambertMaterial; depthMat: THREE.MeshDepthMaterial } {
  const BB_VERT = /* glsl */ `
    vec4 bbInst = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float bbSx = length(instanceMatrix[0].xyz);
    float bbSy = length(instanceMatrix[1].xyz);
    vec3 bbTo = uCam - bbInst.xyz;
    bbTo.y = 0.0;
    bbTo = normalize(bbTo + vec3(1e-4));
    vec3 bbRight = vec3(bbTo.z, 0.0, -bbTo.x);
    float bbFlip = fract(sin(dot(bbInst.xz, vec2(12.9898, 78.233))) * 43758.5453) > 0.5 ? 1.0 : -1.0;
    float bbPhase = fract(sin(dot(bbInst.xz, vec2(39.17, 91.53))) * 19432.7) * 6.28318;
    float bbSway = sin(uTime * 1.35 + bbPhase) * ${swayStrength.toFixed(3)} * max(0.0, transformed.y);
    vec3 bbWorld = bbInst.xyz
      + bbRight * (transformed.x * bbSx * bbFlip + bbSway)
      + vec3(0.0, transformed.y * bbSy, 0.0)
      + bbTo * (transformed.y * bbSy * 0.035);
    ${occlusionFade ? 'vOccW = (modelMatrix * vec4(bbWorld, 1.0)).xyz;' : ''}
    vec4 mvPosition = viewMatrix * modelMatrix * vec4(bbWorld, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  `;

  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    alphaTest: 0.48,
    side: THREE.DoubleSide,
    color: tint,
  });
  mat.alphaToCoverage = true;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCam = uCam;
    sh.uniforms.uTime = uTime;
    if (occlusionFade) {
      sh.uniforms.uOccCam = OCCLUSION.uOccCam;
      sh.uniforms.uOccCar = OCCLUSION.uOccCar;
    }

    sh.vertexShader =
      `uniform vec3 uCam;\nuniform float uTime;\n${occlusionFade ? 'varying vec3 vOccW;\n' : ''}` +
      sh.vertexShader
        .replace('#include <project_vertex>', BB_VERT)
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = modelMatrix * vec4(bbWorld, 1.0);');

    let frag = sh.fragmentShader
      .replace(
        '#include <normal_fragment_begin>',
        THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''),
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float ao = mix(${(1 - aoStrength).toFixed(2)}, 1.08, smoothstep(0.0, 0.85, vMapUv.y));
        float edge = 1.0 - abs(vMapUv.x - 0.5) * 2.0;
        ao *= mix(1.06, 0.90, edge * 0.55);
        diffuseColor.rgb *= ao;`,
      );

    if (occlusionFade) {
      frag = frag
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vOccW;
          uniform vec3 uOccCam;
          uniform vec3 uOccCar;
          float occDitherComp(vec2 p) {
            float x = mod(floor(p.x), 4.0);
            float y = mod(floor(p.y), 4.0);
            float m0 = 2.0 * mod(mod(x, 2.0) + mod(y, 2.0), 2.0) + mod(y, 2.0);
            float m1 = 2.0 * mod(floor(x * 0.5) + floor(y * 0.5), 2.0) + floor(y * 0.5);
            return (4.0 * m0 + m1 + 0.5) / 16.0;
          }`,
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          {
            vec3 sc = uOccCar - uOccCam;
            float L2 = max(dot(sc, sc), 1.0);
            float t = clamp(dot(vOccW - uOccCam, sc) / L2, 0.0, 1.0);
            float d = length(vOccW - (uOccCam + sc * t));
            float camDist = length(vOccW - uOccCam);
            float lineK = (1.0 - smoothstep(0.84, 0.96, t)) * (1.0 - smoothstep(2.4 + 2.8 * t, 4.6 + 4.0 * t, d)) * (1.0 - smoothstep(95.0, 145.0, camDist));
            float nearK = 1.0 - smoothstep(5.5, 11.5, camDist);
            if (occDitherComp(gl_FragCoord.xy) < max(lineK, nearK) * 0.98) discard;
          }`,
        );
    }

    sh.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => `comp_bb_${cacheTag}_ao${aoStrength}_occ${occlusionFade ? 1 : 0}`;

  const depthMat = new THREE.MeshDepthMaterial({
    map: tex,
    alphaTest: 0.48,
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  depthMat.onBeforeCompile = (sh) => {
    sh.uniforms.uCam = uCam;
    sh.uniforms.uTime = uTime;
    sh.vertexShader =
      'uniform vec3 uCam;\nuniform float uTime;\n' +
      sh.vertexShader.replace(
        '#include <project_vertex>',
        `vec4 bbInst = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float bbSx = length(instanceMatrix[0].xyz);
        float bbSy = length(instanceMatrix[1].xyz);
        vec3 bbTo = uCam - bbInst.xyz;
        bbTo.y = 0.0;
        bbTo = normalize(bbTo + vec3(1e-4));
        vec3 bbRight = vec3(bbTo.z, 0.0, -bbTo.x);
        float bbFlip = fract(sin(dot(bbInst.xz, vec2(12.9898, 78.233))) * 43758.5453) > 0.5 ? 1.0 : -1.0;
        float bbPhase = fract(sin(dot(bbInst.xz, vec2(39.17, 91.53))) * 19432.7) * 6.28318;
        float bbSway = sin(uTime * 1.35 + bbPhase) * ${swayStrength.toFixed(3)} * max(0.0, transformed.y);
        vec3 bbWorld = bbInst.xyz
          + bbRight * (transformed.x * bbSx * bbFlip + bbSway)
          + vec3(0.0, transformed.y * bbSy, 0.0)
          + bbTo * (transformed.y * bbSy * 0.035);
        vec4 mvPosition = viewMatrix * modelMatrix * vec4(bbWorld, 1.0);
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  depthMat.customProgramCacheKey = () => `comp_bb_depth_${cacheTag}`;

  return { mat, depthMat };
}
