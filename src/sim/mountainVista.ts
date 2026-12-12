import * as THREE from "three";
import { FOG_COLOR, HORIZON_COLOR, SUN_DIR, SUN_FOG_COLOR } from "./environment";
import type { WeatherMode } from "./theme";

interface VistaLayer {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  mat: THREE.ShaderMaterial;
  radius: number;
  baseY: number;
  maxH: number;
  hazeBase: number;
  colorNear: THREE.Color;
  colorShadow: THREE.Color;
  parallax: number;
}

const VISTA_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vElev;
  varying vec3 vWorldDir;
  varying vec3 vNormalApprox;
  varying float vAngle;
  attribute float aElev;
  attribute float aAngle;
  void main() {
    vUv = uv;
    vElev = aElev;
    vAngle = aAngle;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(wp.xyz - cameraPosition);
    vNormalApprox = normalize(normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const VISTA_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uSunDir;
  uniform vec3 uHorizon;
  uniform vec3 uFog;
  uniform vec3 uSunFog;
  uniform vec3 uLitCol;
  uniform vec3 uShadeCol;
  uniform float uHaze;
  uniform float uNight;
  uniform float uSnow;
  uniform float uDry2;
  uniform float uLayer; // 0 = near forested hills, 1 = mid sierra ridge, 2 = far alpine peaks
  uniform float uSeed;
  varying vec2 vUv;
  varying float vElev;
  varying vec3 vWorldDir;
  varying vec3 vNormalApprox;
  varying float vAngle;

  float hash11(float p) {
    p = fract(p * 0.1031);
    p *= p + 33.33;
    p *= p + p;
    return fract(p);
  }
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }
  float fbm(vec2 p) {
    float a = 0.52, s = 0.0;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.08 + vec2(4.1, 7.7);
      a *= 0.48;
    }
    return s;
  }

  void main() {
    // Seamless angular coordinate wrapped via sin/cos
    vec2 angP = vec2(cos(vAngle), sin(vAngle));
    float h = clamp(vUv.y, 0.0, 1.0);

    // Fine organic silhouette edge (tiny pine treetops on near hills, craggy rock teeth on far peaks)
    float ridgeFreq = uLayer < 0.5 ? 190.0 : uLayer < 1.5 ? 115.0 : 88.0;
    float micro = vnoise(vec2(vAngle * ridgeFreq + uSeed * 17.0, 1.3)) * 0.65
                + vnoise(vec2(vAngle * ridgeFreq * 2.3 + uSeed * 31.0, 4.7)) * 0.35;
    float edgeAmp = uLayer < 0.5 ? 0.055 : uLayer < 1.5 ? 0.042 : 0.035;
    float alphaEdge = 1.0 - smoothstep(1.0 - edgeAmp - 0.012, 1.0 - edgeAmp + 0.012, h - (micro - 0.5) * edgeAmp * 1.45);
    if (alphaEdge < 0.01) discard;

    // Fake crisp directional mountain facets & ridgeline slopes using derivative-like procedural detail
    vec2 detailUv = vec2(vAngle * (uLayer < 0.5 ? 28.0 : uLayer < 1.5 ? 18.0 : 12.0), h * 6.5) + uSeed * 9.3;
    float n0 = fbm(detailUv);
    float nX = fbm(detailUv + vec2(0.08, 0.0));
    float nY = fbm(detailUv + vec2(0.0, 0.08));
    float slopeX = (nX - n0) * (uLayer < 0.5 ? 2.4 : 4.2);
    float slopeY = (nY - n0) * 2.6;

    // Diagonal rock striations / gullies on mid & far ranges
    float strata = fbm(vec2(vAngle * 24.0 + h * 4.5, h * 14.0 + uSeed * 5.0));
    vec3 tangent = normalize(vec3(-angP.y, 0.0, angP.x));
    vec3 nrm = normalize(vNormalApprox + tangent * slopeX + vec3(0.0, 0.55 - slopeY * 0.4, 0.0));
    float sunLit = clamp(dot(nrm, uSunDir) * 0.62 + 0.38, 0.0, 1.0);
    // Crisp dark gullies vs sunlit flank
    sunLit = smoothstep(0.12, 0.90, sunLit + (strata - 0.5) * 0.22);

    vec3 baseCol = mix(uShadeCol, uLitCol, sunLit);

    // Subtle olive-pine forest patches on lower & mid foothills (matches Forza Horizon vista!)
    if (uLayer < 1.5) {
      float forestMask = smoothstep(0.05, 0.72, 1.0 - h) * smoothstep(0.32, 0.72, n0);
      vec3 pineCol = mix(vec3(0.11, 0.16, 0.12), vec3(0.22, 0.21, 0.15), uDry2);
      pineCol = mix(pineCol, vec3(0.55, 0.62, 0.70), uSnow * 0.55);
      baseCol = mix(baseCol, pineCol, forestMask * (uLayer < 0.5 ? 0.62 : 0.34));
    }

    // Alpine snow dust on upper jagged crests in snow weather (or faint frost on far peaks)
    float snowAmt = uSnow > 0.5
      ? smoothstep(0.30, 0.78, h + (n0 - 0.45) * 0.28) * (0.65 + 0.35 * sunLit)
      : (uLayer > 1.5 && uDry2 < 0.5 ? smoothstep(0.82, 0.98, h + (n0 - 0.5) * 0.14) * 0.22 : 0.0);
    vec3 snowCol = mix(vec3(0.68, 0.76, 0.88), vec3(0.95, 0.96, 1.0), sunLit);
    baseCol = mix(baseCol, snowCol, clamp(snowAmt, 0.0, 0.88));

    // Soft valley mist clinging to the lower slope between layered ranges (key depth cue!)
    float valleyMist = pow(clamp(1.0 - h, 0.0, 1.0), uLayer < 0.5 ? 2.4 : 1.75) * (uLayer < 0.5 ? 0.55 : 0.72);
    float sd = max(dot(vWorldDir, uSunDir), 0.0);
    vec3 mistCol = mix(uHorizon, uFog, 0.38);
    mistCol = mix(mistCol, uSunFog, pow(sd, 3.0) * 0.45 * (1.0 - uNight));

    // Atmospheric aerial perspective haze (farther peaks fade softly into misty blue-grey sky)
    float aerial = clamp(uHaze + valleyMist * (1.0 - uHaze), 0.0, 0.90);
    // Warm sunlit halo along upper silhouette near the sun
    float rimGlow = pow(sd, 5.0) * smoothstep(0.62, 0.98, h) * 0.22 * (1.0 - uNight);
    vec3 col = mix(baseCol, mistCol, aerial) + uSunFog * rimGlow;

    // Night mode: poetic moonlit deep indigo/slate mountain silhouettes against the starfield
    if (uNight > 0.01) {
      vec3 nightPeak = mix(vec3(0.025, 0.036, 0.068), vec3(0.065, 0.095, 0.165), uLayer * 0.42 + (1.0 - h) * 0.28);
      float moonRim = smoothstep(0.78, 0.99, h) * 0.045;
      col = mix(col, nightPeak + vec3(0.08, 0.12, 0.22) * moonRim, uNight);
    }

    gl_FragColor = vec4(col, alphaEdge);
  }
`;

function ridgedNoise1D(angle: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.54;
  let freq = 2.0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const a = angle * freq + seed * (1.7 + i * 3.13);
    const s = Math.sin(a) * 0.55 + Math.cos(a * 1.618 + seed * 2.3 + i) * 0.45;
    const ridge = 1.0 - Math.abs(s);
    sum += Math.pow(ridge, 1.55) * amp;
    norm += amp;
    freq *= 2.05;
    amp *= 0.48;
  }
  return sum / Math.max(norm, 1e-4);
}

/**
 * Multi-layered atmospheric distant mountain & rolling forested foothill panorama
 * inspired by Forza Horizon 5 vistas. Toggleable live via HUD button (hotkey J).
 */
export class MountainVistaSystem {
  readonly group = new THREE.Group();
  private layers: VistaLayer[] = [];
  private _enabled = true;
  private _weather: WeatherMode = "dry";

  constructor(weather: WeatherMode, enabled = true) {
    this._weather = weather;
    this._enabled = enabled;
    this.group.visible = enabled;
    this.group.renderOrder = -10;

    // 3 concentric atmospheric horizon layers (far alpine peaks -> mid sierra ridge -> near misty forested hills)
    const specs = [
      {
        layer: 2,
        radius: 2280,
        baseY: -220,
        minH: 210,
        maxH: 590,
        hazeBase: 0.64,
        seed: 1.7,
        octaves: 5,
        peakExp: 1.45,
        parallax: 0.04,
        lit: new THREE.Color(0x4f6178),
        shade: new THREE.Color(0x2d3a4d),
      },
      {
        layer: 1,
        radius: 1820,
        baseY: -200,
        minH: 150,
        maxH: 410,
        hazeBase: 0.46,
        seed: 4.9,
        octaves: 4,
        peakExp: 1.25,
        parallax: 0.08,
        lit: new THREE.Color(0x46564f),
        shade: new THREE.Color(0x253033),
      },
      {
        layer: 0,
        radius: 1380,
        baseY: -185,
        minH: 95,
        maxH: 265,
        hazeBase: 0.28,
        seed: 8.3,
        octaves: 4,
        peakExp: 1.05,
        parallax: 0.14,
        lit: new THREE.Color(0x3a4a38),
        shade: new THREE.Color(0x1e2822),
      },
    ];

    const segs = 220;
    const rows = 5;

    for (const sp of specs) {
      const vertCount = (segs + 1) * (rows + 1);
      const pos = new Float32Array(vertCount * 3);
      const nrm = new Float32Array(vertCount * 3);
      const uvs = new Float32Array(vertCount * 2);
      const aElev = new Float32Array(vertCount);
      const aAngle = new Float32Array(vertCount);
      const idx: number[] = [];

      // Precompute dramatic landmark peaks (periodic around 2*PI so zero seam!)
      const crestH = new Float32Array(segs + 1);
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const ang = u * Math.PI * 2;
        const n = ridgedNoise1D(ang, sp.seed, sp.octaves);
        // Sculpted hero massifs (like the big left volcanic peak & wide valley dip in the reference photo)
        const massif =
          0.5 +
          0.26 * Math.sin(ang * 2.0 + sp.seed * 1.1) +
          0.16 * Math.cos(ang * 3.0 - sp.seed * 0.7) +
          0.14 * Math.pow(Math.max(0, Math.sin(ang + sp.seed * 2.1)), 3.0);
        const hNorm = Math.pow(Math.min(1.15, Math.max(0, n * 0.72 + massif * 0.45)), sp.peakExp);
        crestH[i] = sp.minH + (sp.maxH - sp.minH) * hNorm;
      }

      let vi = 0;
      for (let r = 0; r <= rows; r++) {
        const v = r / rows;
        for (let i = 0; i <= segs; i++) {
          const u = i / segs;
          const ang = u * Math.PI * 2;
          const ca = Math.cos(ang);
          const sa = Math.sin(ang);
          const ch = crestH[i];
          const y = sp.baseY + v * ch;
          pos[vi * 3] = ca * sp.radius;
          pos[vi * 3 + 1] = y;
          pos[vi * 3 + 2] = sa * sp.radius;

          // Approximate inward normal with ridge slope
          const iL = (i - 1 + segs) % segs;
          const iR = (i + 1) % segs;
          const dh = (crestH[iR] - crestH[iL]) / (2 * ((Math.PI * 2 * sp.radius) / segs));
          const nx = -ca + sa * dh * 2.4;
          const nz = -sa - ca * dh * 2.4;
          const ny = 0.42;
          const invL = 1 / Math.hypot(nx, ny, nz);
          nrm[vi * 3] = nx * invL;
          nrm[vi * 3 + 1] = ny * invL;
          nrm[vi * 3 + 2] = nz * invL;

          uvs[vi * 2] = u;
          uvs[vi * 2 + 1] = v;
          aElev[vi] = y;
          aAngle[vi] = ang;
          vi++;
        }
      }

      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < segs; i++) {
          const a = r * (segs + 1) + i;
          const b = a + 1;
          const c = a + (segs + 1);
          const d = c + 1;
          // Inward-facing triangles (viewed from inside the cylinder ring)
          idx.push(a, b, c, b, d, c);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
      geo.setAttribute("aElev", new THREE.BufferAttribute(aElev, 1));
      geo.setAttribute("aAngle", new THREE.BufferAttribute(aAngle, 1));
      geo.setIndex(idx);

      const mat = new THREE.ShaderMaterial({
        vertexShader: VISTA_VERT,
        fragmentShader: VISTA_FRAG,
        uniforms: {
          uSunDir: { value: SUN_DIR.clone() },
          uHorizon: { value: HORIZON_COLOR.clone() },
          uFog: { value: FOG_COLOR.clone() },
          uSunFog: { value: SUN_FOG_COLOR.clone() },
          uLitCol: { value: sp.lit.clone() },
          uShadeCol: { value: sp.shade.clone() },
          uHaze: { value: sp.hazeBase },
          uNight: { value: 0 },
          uSnow: { value: weather === "snow" ? 1 : 0 },
          uDry2: { value: weather === "dry2" ? 1 : 0 },
          uLayer: { value: sp.layer },
          uSeed: { value: sp.seed },
        },
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.FrontSide,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = -12 + (2 - sp.layer);
      this.group.add(mesh);

      this.layers.push({
        mesh,
        geo,
        mat,
        radius: sp.radius,
        baseY: sp.baseY,
        maxH: sp.maxH,
        hazeBase: sp.hazeBase,
        colorNear: sp.lit,
        colorShadow: sp.shade,
        parallax: sp.parallax,
      });
    }

    this.syncAtmosphere(false);
  }

  get enabled() {
    return this._enabled;
  }

  setEnabled(on: boolean) {
    this._enabled = on;
    this.group.visible = on;
  }

  syncAtmosphere(nightOn: boolean) {
    const isDry2 = this._weather === "dry2";
    const isWet = this._weather === "wet";
    const isSnow = this._weather === "snow";

    for (const l of this.layers) {
      const u = l.mat.uniforms;
      u.uSunDir.value.copy(SUN_DIR);
      u.uHorizon.value.copy(HORIZON_COLOR);
      u.uFog.value.copy(FOG_COLOR);
      u.uSunFog.value.copy(SUN_FOG_COLOR);
      u.uNight.value = nightOn ? 1 : 0;
      u.uSnow.value = isSnow ? 1 : 0;
      u.uDry2.value = isDry2 ? 1 : 0;

      // Adapt peak palette subtly to weather mood
      const lit = l.colorNear.clone();
      const sh = l.colorShadow.clone();
      if (isDry2) {
        lit.lerp(new THREE.Color(0x7c624d), 0.42);
        sh.lerp(new THREE.Color(0x44352d), 0.35);
      } else if (isWet) {
        lit.lerp(new THREE.Color(0x455664), 0.45);
        sh.lerp(new THREE.Color(0x212c36), 0.42);
      } else if (isSnow) {
        lit.lerp(new THREE.Color(0x7f92aa), 0.45);
        sh.lerp(new THREE.Color(0x404f66), 0.38);
      }
      u.uLitCol.value.copy(lit);
      u.uShadeCol.value.copy(sh);
      u.uHaze.value = Math.min(0.84, l.hazeBase + (isWet ? 0.12 : 0));
    }
  }

  update(camera: THREE.PerspectiveCamera) {
    if (!this._enabled) return;
    // Follow camera with gentle parallax so mountain ranges feel truly gigantic & km away
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    for (const l of this.layers) {
      l.mesh.position.set(cx * (1 - l.parallax * 0.2), cy * 0.45, cz * (1 - l.parallax * 0.2));
    }
  }

  dispose() {
    for (const l of this.layers) {
      l.geo.dispose();
      l.mat.dispose();
    }
    this.layers.length = 0;
  }
}
