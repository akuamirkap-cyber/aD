import * as THREE from 'three';
import { mulberry32 } from '../ouninWorld/math';
import { OCCLUSION } from '../occlusion';

export interface KeyedBillboardAsset {
  tex: THREE.CanvasTexture;
  aspect: number;
}

export interface RecreationBillboardAssets {
  pine: KeyedBillboardAsset;
  broad: KeyedBillboardAsset;
  bush: KeyedBillboardAsset;
}

export interface RecreationSurfaceTextures {
  dirtTex: THREE.CanvasTexture;
  grassTex: THREE.CanvasTexture;
}

export interface BillboardInstanceEntry {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  r: number;
  g: number;
  b: number;
}

let _cachedBillboardsPromise: Promise<RecreationBillboardAssets> | null = null;
let _cachedBillboards: RecreationBillboardAssets | null = null;
let _cachedSurfaces: RecreationSurfaceTextures | null = null;

/**
 * Chroma-key a photo-cutout PNG on solid magenta (#ff00ff), despill magenta fringes,
 * and tight-crop to the non-transparent alpha bounds (exact pipeline from realistic-plant-scene-recreation.zip).
 */
function loadKeyed(url: string, aniso: number): Promise<KeyedBillboardAsset> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height);
      const p = d.data;
      let minX = c.width;
      let minY = c.height;
      let maxX = 0;
      let maxY = 0;

      for (let i = 0; i < p.length; i += 4) {
        const r = p[i];
        const gg = p[i + 1];
        const b = p[i + 2];
        const m = Math.min(r, b) - gg;
        let a = 255;
        if (m > 45) a = 0;
        else if (m > 8) a = Math.round(255 * (1 - (m - 8) / 37));
        if (m > -20) {
          p[i] = Math.min(r, gg + 8);
          p[i + 2] = Math.min(b, Math.round(gg * 0.7));
        }
        p[i + 3] = a;
        if (a > 128) {
          const px = (i / 4) % c.width;
          const py = Math.floor(i / 4 / c.width);
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
      }
      g.putImageData(d, 0, 0);

      const w = Math.max(1, maxX - minX + 1);
      const h = Math.max(1, maxY - minY + 1);
      const c2 = document.createElement('canvas');
      c2.width = w;
      c2.height = h;
      c2.getContext('2d')!.drawImage(c, minX, minY, w, h, 0, 0, w, h);

      const tex = new THREE.CanvasTexture(c2);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.max(4, Math.min(16, aniso));
      tex.userData.sharedCached = true;
      tex.needsUpdate = true;
      res({ tex, aspect: w / h });
    };
    img.onerror = () => rej(new Error(`Failed to load vegetation cutout: ${url}`));
    img.src = url;
  });
}

/**
 * Preload & cache all 3 chroma-keyed photo-cutout botanical assets once.
 */
export function preloadRecreationAssets(aniso = 8): Promise<RecreationBillboardAssets> {
  if (_cachedBillboards) return Promise.resolve(_cachedBillboards);
  if (_cachedBillboardsPromise) return _cachedBillboardsPromise;

  _cachedBillboardsPromise = Promise.all([
    loadKeyed('/assets/meadow/pine.webp', aniso),
    loadKeyed('/assets/meadow/broadtree.webp', aniso),
    loadKeyed('/assets/meadow/bush.webp', aniso),
  ]).then(([pine, broad, bush]) => {
    _cachedBillboards = { pine, broad, bush };
    return _cachedBillboards;
  });
  return _cachedBillboardsPromise;
}

export function getRecreationBillboardAssets(): RecreationBillboardAssets {
  if (!_cachedBillboards) {
    throw new Error('Recreation billboard assets were not preloaded before world build.');
  }
  return _cachedBillboards;
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function vnoise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbmNoise(x: number, y: number): number {
  let t = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < 4; i++) {
    t += a * vnoise2(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return t;
}

/**
 * Exact dirt road texture from realistic-plant-scene-recreation.zip:
 * - Warm soil base #a97f56 + 400 light/dark moisture blotches wrapped across V seam
 * - 5 overlapping sinuous longitudinal tyre ruts + fine tread groove striations
 * - 26,000 gravel grit flecks + 3,500 shadowed micro-pebbles
 * - Noisy fbm feathered left/right alpha edge so the road melts seamlessly into grass
 */
function buildZipDirtTexture(aniso: number): THREE.CanvasTexture {
  const W = 512;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(8821);

  g.fillStyle = '#a97f56';
  g.fillRect(0, 0, W, H);

  for (let i = 0; i < 400; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = 10 + rnd() * 50;
    const l = rnd();
    g.fillStyle =
      l > 0.5
        ? `rgba(214,180,136,${(0.08 + rnd() * 0.1).toFixed(3)})`
        : `rgba(130,95,60,${(0.06 + rnd() * 0.1).toFixed(3)})`;
    for (const oy of [-H, 0, H]) {
      g.beginPath();
      g.ellipse(x, y + oy, r, r * 2, 0, 0, Math.PI * 2);
      g.fill();
    }
  }

  const tracks = [0.27, 0.37, 0.61, 0.71, 0.48];
  tracks.forEach((t, k) => {
    for (let pass = 0; pass < 3; pass++) {
      g.strokeStyle =
        k === 4
          ? 'rgba(200,165,120,0.12)'
          : `rgba(100,68,40,${(0.2 - pass * 0.05).toFixed(3)})`;
      g.lineWidth = k === 4 ? 30 : 16 + pass * 10;
      g.beginPath();
      for (let y = 0; y <= H; y += 8) {
        const x =
          t * W +
          Math.sin((y / H) * Math.PI * 2 + k) * 6 +
          Math.sin((y / H) * Math.PI * 4 + k * 2) * 2;
        if (y === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }

    for (let j = 0; j < 6; j++) {
      g.strokeStyle = `rgba(90,62,38,${(0.15 + rnd() * 0.15).toFixed(3)})`;
      g.lineWidth = 1 + rnd() * 1.5;
      const off = (rnd() - 0.5) * 30;
      g.beginPath();
      for (let y = 0; y <= H; y += 8) {
        const x = t * W + off + Math.sin((y / H) * Math.PI * 2 + k) * 6;
        if (y === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }
  });

  for (let i = 0; i < 26000; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const v = rnd();
    g.fillStyle =
      v > 0.5
        ? `rgba(235,210,170,${(rnd() * 0.5).toFixed(3)})`
        : `rgba(80,55,35,${(rnd() * 0.45).toFixed(3)})`;
    const s = rnd() < 0.05 ? 2 + rnd() * 2 : 1;
    g.fillRect(x, y, s, s);
  }

  for (let i = 0; i < 3500; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = 0.8 + rnd() * 2.2;
    g.fillStyle = 'rgba(60,40,25,0.35)';
    g.beginPath();
    g.ellipse(x + 0.8, y + 0.8, r, r * 0.8, 0, 0, Math.PI * 2);
    g.fill();
    const l = Math.round(150 + rnd() * 70);
    g.fillStyle = `rgba(${l},${l - 15},${l - 35},0.9)`;
    g.beginPath();
    g.ellipse(x, y, r, r * 0.8, 0, 0, Math.PI * 2);
    g.fill();
  }

  const d = g.getImageData(0, 0, W, H);
  for (let y = 0; y < H; y++) {
    const n = fbmNoise(y / 40, 3.3) * 50;
    const n2 = fbmNoise(y / 40, 8.1) * 50;
    for (let x = 0; x < W; x++) {
      const e = Math.min(x - n, W - x - n2);
      const a = Math.max(0, Math.min(1, (e - 5) / 40));
      d.data[(y * W + x) * 4 + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(d, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(8, Math.min(16, aniso));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Exact grass floor texture from realistic-plant-scene-recreation.zip:
 * - Rich olive base #6e7a3c + 30,000 directional grass/straw brush strokes
 *   in natural green, dry olive, golden straw, shaded moss, and loamy soil tones.
 */
function buildZipGrassTexture(aniso: number): THREE.CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d')!;
  const rnd = mulberry32(9917);

  g.fillStyle = '#6e7a3c';
  g.fillRect(0, 0, S, S);

  const cols = ['#58702c', '#8a8f46', '#a39a5a', '#4a5f25', '#7c8a3a', '#b0a466', '#6b5a38'];
  for (let i = 0; i < 30000; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    g.strokeStyle = cols[Math.floor(rnd() * cols.length)];
    g.globalAlpha = 0.35 + rnd() * 0.5;
    g.lineWidth = 1 + rnd();
    const l = 3 + rnd() * 8;
    const a = -Math.PI / 2 + (rnd() - 0.5) * 1.2;
    const dx = Math.cos(a) * l;
    const dy = Math.sin(a) * l;
    // Wrap strokes cleanly across all edges so tiling at 6m has zero seams
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const px = x + ox;
        const py = y + oy;
        if (px < -12 || px > S + 12 || py < -12 || py > S + 12) continue;
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + dx, py + dy);
        g.stroke();
      }
    }
  }
  g.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(8, Math.min(16, aniso));
  tex.userData.sharedCached = true;
  tex.needsUpdate = true;
  return tex;
}

export function getRecreationSurfaceTextures(aniso = 8): RecreationSurfaceTextures {
  if (_cachedSurfaces) return _cachedSurfaces;
  _cachedSurfaces = {
    dirtTex: buildZipDirtTexture(aniso),
    grassTex: buildZipGrassTexture(aniso),
  };
  return _cachedSurfaces;
}

export function buildBillboardQuad(aspect: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(aspect, 1, 1, 4);
  g.translate(0, 0.5, 0);
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return g;
}

export function createBillboardMaterialPair(
  tex: THREE.Texture,
  tint: string,
  aoStrength: number,
  uCam: { value: THREE.Vector3 },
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
    vec3 bbWorld = bbInst.xyz
      + bbRight * transformed.x * bbSx * bbFlip
      + vec3(0.0, transformed.y * bbSy, 0.0)
      + bbTo * (transformed.y * bbSy * 0.04);
    ${occlusionFade ? 'vOccW = (modelMatrix * vec4(bbWorld, 1.0)).xyz;' : ''}
    vec4 mvPosition = viewMatrix * modelMatrix * vec4(bbWorld, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  `;

  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    color: tint,
  });
  mat.alphaToCoverage = true;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uCam = uCam;
    if (occlusionFade) {
      sh.uniforms.uOccCam = OCCLUSION.uOccCam;
      sh.uniforms.uOccCar = OCCLUSION.uOccCar;
    }

    sh.vertexShader =
      `uniform vec3 uCam;\n${occlusionFade ? 'varying vec3 vOccW;\n' : ''}` +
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
        ao *= mix(1.08, 0.9, edge * 0.6);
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
          float occDitherBB(vec2 p) {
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
            if (occDitherBB(gl_FragCoord.xy) < max(lineK, nearK) * 0.98) discard;
          }`,
        );
    }

    sh.fragmentShader = frag;
  };
  mat.customProgramCacheKey = () => `bb_${cacheTag}_ao${aoStrength}_occ${occlusionFade ? 1 : 0}`;

  const depthMat = new THREE.MeshDepthMaterial({
    map: tex,
    alphaTest: 0.5,
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });
  depthMat.onBeforeCompile = (sh) => {
    sh.uniforms.uCam = uCam;
    sh.vertexShader =
      'uniform vec3 uCam;\n' +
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
        vec3 bbWorld = bbInst.xyz
          + bbRight * transformed.x * bbSx * bbFlip
          + vec3(0.0, transformed.y * bbSy, 0.0)
          + bbTo * (transformed.y * bbSy * 0.04);
        vec4 mvPosition = viewMatrix * modelMatrix * vec4(bbWorld, 1.0);
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  depthMat.customProgramCacheKey = () => `bb_depth_${cacheTag}`;

  return { mat, depthMat };
}

export function spawnBillboardInstances(
  geo: THREE.BufferGeometry,
  mats: { mat: THREE.MeshLambertMaterial; depthMat: THREE.MeshDepthMaterial },
  entries: BillboardInstanceEntry[],
  group: THREE.Group,
  castShadow = true,
  receiveShadow = true,
): THREE.InstancedMesh | null {
  if (entries.length === 0) return null;
  const im = new THREE.InstancedMesh(geo, mats.mat, entries.length);
  im.customDepthMaterial = mats.depthMat;
  im.frustumCulled = false;
  im.castShadow = castShadow;
  im.receiveShadow = receiveShadow;

  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const cc = new THREE.Color();

  for (let i = 0; i < entries.length; i++) {
    const it = entries[i];
    pos.set(it.x, it.y, it.z);
    sv.set(it.w, it.h, 1);
    m4.compose(pos, q, sv);
    im.setMatrixAt(i, m4);
    im.setColorAt(i, cc.setRGB(it.r, it.g, it.b));
  }
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  im.computeBoundingSphere();
  group.add(im);
  return im;
}

/**
 * Color vertex helper matching exact terrain palette from realistic-plant-scene-recreation.zip:
 * cGreen (#6f9a38), cDry (#a8a256), cDark (#4a6e26), cDirt (#9c7650)
 */
const _cGreen = new THREE.Color('#6f9a38');
const _cDry = new THREE.Color('#a8a256');
const _cDirt = new THREE.Color('#9c7650');
const _cDark = new THREE.Color('#4a6e26');
const _cTmp = new THREE.Color();

export function computeRecreationTerrainColor(
  s: number,
  signedLeftDist: number, // + left, - right
  halfWidthRatio: number, // normalized |d| relative to road halfWidth (where ~5.0m is road)
  out: number[],
): void {
  const zipOff = -signedLeftDist; // zip convention: + right, - left
  const n = fbmNoise(s * 0.02 + 10, zipOff * 0.04);
  _cTmp.copy(_cGreen).lerp(_cDry, Math.max(0, Math.min(1, (n - 0.35) * 2.2)));
  if (zipOff > 10) {
    _cTmp.lerp(_cDark, Math.min(0.5, (zipOff - 10) / 30));
  }
  const ad = Math.abs(zipOff) / Math.max(0.45, halfWidthRatio);
  if (ad < 7.5) {
    _cTmp.lerp(_cDirt, Math.min(1, (7.5 - ad) / 2.5));
  }
  out[0] = _cTmp.r;
  out[1] = _cTmp.g;
  out[2] = _cTmp.b;
}
