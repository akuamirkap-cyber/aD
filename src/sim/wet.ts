import * as THREE from "three";
import type { Track } from "./track";
import type { Vehicle } from "./vehicle";
import { clamp, smoothstep } from "./math";
import { SUN_COLOR, SUN_DIR } from "./environment";
import type { Atmosphere } from "./theme";

type HeightFn = (x: number, z: number) => number;

/**
 * Deterministic multi-harmonic world-space puddle mask shared 1:1 between CPU (splash & smoke
 * emitters) and GPU (wet road shader) so bright white water plumes & ripple rings erupt *exactly*
 * when tires slash through visible mirror puddles.
 *
 * Includes broad full-width rally water crossings plus pooled water in churned wheel ruts & shoulders.
 * Returns 0 (damp/muddy road) .. 1 (deep glossy mirror puddle).
 */
export function puddleAtWorld(x: number, z: number, eAbsNorm = 0.40): number {
  // Broad low-frequency shallow water crossings spanning most of the road
  const crossing =
    Math.sin(x * 0.036 + Math.cos(z * 0.031) * 1.6) *
    Math.cos(z * 0.033 - Math.sin(x * 0.028) * 1.4);
  const n1 =
    Math.sin(x * 0.078 + Math.cos(z * 0.058) * 1.45) *
    Math.cos(z * 0.072 - Math.sin(x * 0.052) * 1.25);
  const n2 =
    Math.sin(x * 0.18 - z * 0.15 + 1.7) *
    Math.cos(x * 0.13 + z * 0.20 - 0.8);
  const n3 = Math.sin(x * 0.39 + z * 0.31 + n1 * 2.2);
  const base = 0.48 + 0.24 * crossing + 0.28 * n1 + 0.14 * n2 + 0.07 * n3;
  // Water naturally pools inside churned rally wheel ruts and low muddy shoulders
  const rutWarp = Math.sin(x * 0.11 - z * 0.09) * 0.06;
  const dRut = (eAbsNorm - (0.37 + rutWarp)) / 0.23;
  const dSh = (eAbsNorm - 0.72) / 0.20;
  const rut = Math.exp(-dRut * dRut) * 0.21 + Math.exp(-dSh * dSh) * 0.15;
  const edgeFade = 1 - smoothstep(0.86, 1.06, eAbsNorm);
  return clamp(smoothstep(0.39, 0.65, (base + rut) * edgeFade), 0, 1);
}

const MAX_RIPPLES = 20;

/**
 * Terrain-conforming after-rain muddy-road & mirror-puddle overlay ribbon with:
 * - Sculpted glossy wet-mud tire ruts, churned shoreline rims, and dappled mud splatters
 * - Murky earthy-olive silt depth tint under shallow puddles
 * - High-contrast mirror Fresnel reflection (blurred dark pine/earth treeline band + bright post-rain sky & clouds)
 * - Animated wind shimmer, post-rain drip rings, and 20 live expanding tire-splash ripples with foamy wakes
 */
export class WetRoadOverlay {
  readonly mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;
  private ripples: THREE.Vector4[];
  private ripHead = 0;
  private lastRipTime = [0, 0, 0, 0];

  constructor(track: Track, hf: HeightFn, gravel: boolean) {
    const segs = Math.min(2000, Math.max(420, Math.ceil(track.length / 2.2)));
    const cols = 10; // smooth conformation across camber, wheel ruts & muddy shoulders
    const halfSpan = track.halfWidth + Math.min(track.shoulder * 0.92, 2.5);
    const vCount = (segs + 1) * (cols + 1);
    const pos = new Float32Array(vCount * 3);
    const eNorm = new Float32Array(vCount);
    const idx = new Uint32Array(segs * cols * 6);

    const pt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    let vo = 0;
    let eo = 0;
    for (let i = 0; i <= segs; i++) {
      const s = (i / segs) * track.length;
      track.pointAt(s, pt);
      const lx = Math.cos(pt.hdg);
      const lz = -Math.sin(pt.hdg);
      for (let j = 0; j <= cols; j++) {
        const u = (j / cols) * 2 - 1;
        const e = u * halfSpan;
        const wx = pt.x + lx * e;
        const wz = pt.z + lz * e;
        const wy = hf(wx, wz) + 0.024;
        pos[vo++] = wx;
        pos[vo++] = wy;
        pos[vo++] = wz;
        eNorm[eo++] = Math.abs(e) / Math.max(track.halfWidth, 1);
      }
    }

    let io = 0;
    const stride = cols + 1;
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < cols; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx[io++] = a; idx[io++] = c; idx[io++] = b;
        idx[io++] = b; idx[io++] = c; idx[io++] = d;
      }
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute("aENorm", new THREE.BufferAttribute(eNorm, 1));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.computeVertexNormals();

    this.ripples = Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4(0, 0, -100, 0));

    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uGravel: { value: gravel ? 1.0 : 0.0 },
          uSunDir: { value: SUN_DIR.clone() },
          uSunColor: { value: new THREE.Color(SUN_COLOR) },
          uZenith: { value: new THREE.Color(0.09, 0.21, 0.44) },
          uMidSky: { value: new THREE.Color(0.27, 0.43, 0.64) },
          uHorizon: { value: new THREE.Color(0.76, 0.83, 0.90) },
          uRipples: { value: this.ripples },
        },
      ]),
      vertexShader: /* glsl */ `
        attribute float aENorm;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vENorm;
        #include <fog_pars_vertex>
        void main() {
          vENorm = aENorm;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        uniform float uGravel;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec4 uRipples[${MAX_RIPPLES}];
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vENorm;
        #include <fog_pars_fragment>

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float vnoise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
            mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        float fbm2(vec2 p) {
          float s = 0.0;
          float a = 0.52;
          for (int i = 0; i < 3; i++) {
            s += a * vnoise2(p);
            p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.13 + vec2(4.1, 1.9);
            a *= 0.48;
          }
          return s;
        }

        // Exact 1:1 mirror of puddleAtWorld() on CPU
        float puddleMask(vec2 xz, float eAbs) {
          float crossing = sin(xz.x * 0.036 + cos(xz.y * 0.031) * 1.6) *
                           cos(xz.y * 0.033 - sin(xz.x * 0.028) * 1.4);
          float n1 = sin(xz.x * 0.078 + cos(xz.y * 0.058) * 1.45) *
                     cos(xz.y * 0.072 - sin(xz.x * 0.052) * 1.25);
          float n2 = sin(xz.x * 0.18 - xz.y * 0.15 + 1.7) *
                     cos(xz.x * 0.13 + xz.y * 0.20 - 0.8);
          float n3 = sin(xz.x * 0.39 + xz.y * 0.31 + n1 * 2.2);
          float base = 0.48 + 0.24 * crossing + 0.28 * n1 + 0.14 * n2 + 0.07 * n3;
          float rutWarp = sin(xz.x * 0.11 - xz.y * 0.09) * 0.06;
          float dRut = (eAbs - (0.37 + rutWarp)) / 0.23;
          float dSh  = (eAbs - 0.72) / 0.20;
          float rut = exp(-dRut * dRut) * 0.21 + exp(-dSh * dSh) * 0.15;
          float edgeFade = 1.0 - smoothstep(0.86, 1.06, eAbs);
          return clamp(smoothstep(0.39, 0.65, (base + rut) * edgeFade), 0.0, 1.0);
        }

        // Returns xy = wave normal gradient, z = foamy tire wake intensity
        vec3 waterWaveAndWake(vec2 xz, float t) {
          float w1 = sin(xz.x * 3.4 + xz.y * 2.2 + t * 2.0);
          float w2 = cos(xz.x * 6.1 - xz.y * 4.8 - t * 2.5);
          float w3 = sin(xz.x * 13.0 + xz.y * 10.5 + t * 3.6);
          vec2 g = vec2(w1 * 0.009 + w2 * 0.006 + w3 * 0.004,
                        w2 * 0.009 - w1 * 0.006 + w3 * 0.003);

          // Tiny occasional post-rain drip rings
          vec2 cell = floor(xz * 0.82);
          vec2 f = fract(xz * 0.82) - 0.5;
          float h = hash12(cell);
          float phase = fract(t * 0.40 + h * 7.3);
          float d = length(f - (vec2(hash12(cell + 3.1), hash12(cell + 9.7)) - 0.5) * 0.42);
          float ring = sin((d - phase * 0.44) * 52.0) * exp(-abs(d - phase * 0.44) * 18.0) * (1.0 - phase) * step(0.62, h);
          g += normalize(f + 1e-4) * ring * 0.026;

          float wakeFoam = 0.0;
          // Live expanding concentric tire-splash ripples & churned white wake streaks
          for (int i = 0; i < ${MAX_RIPPLES}; i++) {
            vec4 rp = uRipples[i];
            float age = t - rp.z;
            if (age > 0.0 && age < 2.6 && rp.w > 0.01) {
              vec2 dv = xz - rp.xy;
              float dist = length(dv);
              float front = age * 2.35;
              float env = exp(-abs(dist - front) * 2.2) * exp(-age * 0.95) * rp.w;
              float wave = sin((dist - front) * 13.5) * env;
              g += (dv / max(dist, 0.04)) * wave * 0.16;
              // Crisp white foam splash mark at impact core + leading ripple crest
              float coreFoam = exp(-dist * dist * 1.8) * exp(-age * 2.2) * rp.w * 0.55;
              float crestFoam = smoothstep(0.35, 0.95, wave) * exp(-age * 1.45) * 0.35;
              wakeFoam += coreFoam + crestFoam;
            }
          }
          return vec3(g, clamp(wakeFoam, 0.0, 0.85));
        }

        // High-contrast mirror reflection: blurred dark-green/earth treeline near horizon + luminous silver-white sky
        vec3 sampleMirrorEnv(vec3 r) {
          float ry = clamp(r.y, 0.0, 1.0);
          vec3 brightHoriz = mix(uHorizon, vec3(0.88, 0.91, 0.93), 0.38);
          vec3 col = mix(brightHoriz, uMidSky, smoothstep(0.0, 0.30, ry));
          col = mix(col, uZenith, smoothstep(0.24, 0.88, ry));

          // Soft reflected post-rain clouds (bright silvery overcast gleam like Rally1 puddle photo)
          if (ry > 0.015) {
            vec2 cuv = r.xz / (ry + 0.16) * 0.62 + vec2(uTime * 0.005, 0.0);
            float cl = sin(cuv.x * 2.0 + cos(cuv.y * 1.6)) * cos(cuv.y * 2.2 - sin(cuv.x * 1.8));
            cl = smoothstep(-0.18, 0.58, cl);
            vec3 clCol = mix(vec3(0.76, 0.80, 0.84), vec3(1.0, 0.99, 0.96), smoothstep(-0.1, 0.65, max(dot(r, uSunDir), 0.0)));
            col = mix(col, clCol, cl * 0.56 * smoothstep(0.015, 0.24, ry));
          }

          // Blurred dark pine-forest & warm earthy bank reflection band near horizon for realistic mirror depth
          float az = atan(r.z, r.x);
          float canopy = 0.075 + 0.055 * sin(az * 7.0 + 1.2) + 0.032 * cos(az * 17.0 - 0.7) + 0.018 * sin(az * 31.0);
          float treeMask = (1.0 - smoothstep(canopy * 0.55, canopy + 0.055, ry)) * mix(0.45, 0.82, uGravel);
          float barkNoise = 0.5 + 0.5 * sin(az * 23.0 + ry * 18.0);
          vec3 treeCol = mix(vec3(0.065, 0.105, 0.055), vec3(0.14, 0.11, 0.07), barkNoise * 0.48);
          col = mix(col, treeCol, treeMask * 0.72);

          // Crisp sunlit sky sheen reflected across the puddle
          float sDot = max(dot(r, uSunDir), 0.0);
          col += uSunColor * (pow(sDot, 7.0) * 0.34 + pow(sDot, 110.0) * 1.75);
          return col;
        }

        void main() {
          float shoulderFade = 1.0 - smoothstep(0.88, 1.18, vENorm);
          if (shoulderFade <= 0.005) discard;

          vec2 xz = vWorldPos.xz;
          float rawPm = puddleMask(xz, vENorm);
          // Organic fine-grain fractal breakup along muddy puddle edges so shorelines look hand-churned
          float mudTex = fbm2(xz * 1.15);
          float fineMud = vnoise2(xz * 5.2);
          float pm = clamp(rawPm + (mudTex - 0.5) * 0.20 * smoothstep(0.0, 0.45, rawPm) * (1.0 - smoothstep(0.55, 1.0, rawPm)), 0.0, 1.0);
          float isWater = smoothstep(0.10, 0.42, pm);

          // Continuous sculpted muddy rally tire ruts (bekas ban & lumpur) along wheel paths & edges
          float rutShift = sin(xz.x * 0.13 - xz.y * 0.11) * 0.055 + (mudTex - 0.5) * 0.04;
          float rutMain = exp(-pow((vENorm - (0.35 + rutShift)) / 0.085, 2.0));
          float rutSec  = exp(-pow((vENorm - (0.49 - rutShift * 0.7)) / 0.065, 2.0)) * 0.75;
          float rutEdge = exp(-pow((vENorm - 0.74) / 0.12, 2.0)) * 0.85;
          float rutTrack = clamp(rutMain + rutSec + rutEdge, 0.0, 1.0);
          // Muddy churned rim outlining each puddle + outer mud splash splatter band
          float mudRim = smoothstep(0.0, 0.18, pm) * (1.0 - smoothstep(0.18, 0.52, pm));
          float mudSplatter = smoothstep(0.42, 0.78, mudTex * 0.7 + fineMud * 0.45) * (1.0 - isWater) * (0.45 + 0.55 * rutTrack + 0.65 * mudRim);
          float mudAmt = clamp((mudRim * 0.95 + rutTrack * 0.72 + mudSplatter * 0.68) * mix(0.42, 1.0, uGravel), 0.0, 1.0);

          float dampVar = 0.70 + 0.30 * sin(xz.x * 0.35 + cos(xz.y * 0.29) * 1.5);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 ww = waterWaveAndWake(xz, uTime);
          vec2 wg = ww.xy;
          float wakeFoam = ww.z;

          vec3 Nbase = normalize(vNormalW);
          // Glossy bumpy churned wet-mud ridges outside puddles vs razor-smooth liquid mirror inside puddles
          float mb1 = vnoise2(xz * 4.6 + vec2(0.15, 0.0)) - vnoise2(xz * 4.6 - vec2(0.15, 0.0));
          float mb2 = vnoise2(xz * 4.6 + vec2(0.0, 0.15)) - vnoise2(xz * 4.6 - vec2(0.0, 0.15));
          vec3 Nmud = normalize(Nbase + vec3(mb1, 0.0, mb2) * mix(0.12, 0.28, mudAmt));
          vec3 Nwater = normalize(mix(Nbase, vec3(0.0, 1.0, 0.0), 0.82) + vec3(wg.x, 0.0, wg.y));
          vec3 N = normalize(mix(Nmud, Nwater, isWater));

          float ndv = max(dot(N, V), 0.001);
          float fresnel = 0.06 + 0.94 * pow(1.0 - ndv, 3.6);

          vec3 R = reflect(-V, N);
          R.y = abs(R.y);
          vec3 mirrorRefl = sampleMirrorEnv(R);

          vec3 H = normalize(uSunDir + V);
          float ndh = max(dot(N, H), 0.0);
          float specMud = pow(ndh, mix(26.0, 42.0, mudAmt)) * mix(0.24, 0.52, mudAmt) * dampVar;
          float specPuddle = pow(ndh, 260.0) * 3.1 + pow(ndh, 38.0) * 0.58;
          vec3 specCol = uSunColor * mix(specMud, specPuddle, isWater);

          // Rich wet darkened surface colors: dark wet asphalt vs deep chocolate-umber muddy clay
          vec3 dampCol = mix(vec3(0.030, 0.036, 0.044), vec3(0.092, 0.058, 0.031), uGravel);
          vec3 thickMudCol = mix(vec3(0.062, 0.044, 0.028), vec3(0.056, 0.033, 0.017), fineMud);
          dampCol = mix(dampCol, thickMudCol, mudAmt * 0.88);
          // Warm brownish-olive silt water base visible underneath shallow mirror reflections
          float siltSwirl = fbm2(xz * 0.85 + vec2(uTime * 0.015, -uTime * 0.01));
          vec3 murkyWater = mix(
            vec3(0.052, 0.066, 0.076),
            mix(vec3(0.115, 0.082, 0.048), vec3(0.165, 0.122, 0.074), siltSwirl),
            mix(0.32, 1.0, uGravel)
          );

          // Strong mirror reflections inside puddles + slick glossy sheen in wet muddy tire ruts
          float mudGloss = fresnel * mix(0.28, 0.56, mudAmt) * dampVar;
          float puddleRefl = clamp(0.24 + fresnel * 0.92, 0.0, 0.95);
          vec3 col = mix(dampCol, murkyWater, isWater);
          col = mix(col, mirrorRefl, mix(mudGloss, puddleRefl, isWater));

          // Extra-dark saturated mud rim hugging the water edge so puddles pop vividly against damp earth
          col *= mix(1.0, 0.54, mudRim * mix(0.55, 0.95, uGravel));
          // Subtle warm-ochre churned mud ridge highlight right beside tire ruts
          col += vec3(0.07, 0.045, 0.022) * rutTrack * (1.0 - isWater) * smoothstep(0.55, 0.88, fineMud) * uGravel;
          // Crisp frothy white wake where tires just slashed through the puddle
          vec3 foamCol = mix(vec3(0.88, 0.93, 0.97), vec3(0.92, 0.90, 0.86), uGravel * 0.25);
          col = mix(col, foamCol, wakeFoam * isWater * 0.72);
          col += specCol;

          float dampAlpha = mix(0.32, 0.48, uGravel) * dampVar + mudAmt * 0.34 + fresnel * 0.16 * dampVar;
          float puddleAlpha = mix(0.72, 0.95, fresnel * 0.58 + pm * 0.42);
          float alpha = mix(dampAlpha, puddleAlpha, isWater) * shoulderFade;
          alpha = clamp(alpha + mudRim * 0.24 * shoulderFade + wakeFoam * 0.2 * isWater, 0.0, 0.96);

          gl_FragColor = vec4(col, alpha);
          #include <fog_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -1.5,
      polygonOffsetUnits: -1.5,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.renderOrder = 1;
    this.mesh.receiveShadow = true;
  }

  syncAtmosphere(atmo: Atmosphere) {
    const u = this.mat.uniforms;
    u.uSunDir.value.copy(SUN_DIR);
    u.uSunColor.value.copy(SUN_COLOR);
    u.uZenith.value.setRGB(atmo.zenith[0], atmo.zenith[1], atmo.zenith[2]);
    u.uMidSky.value.setRGB(atmo.mid[0], atmo.mid[1], atmo.mid[2]);
    const h = atmo.horizonColor ?? atmo.fogColor;
    u.uHorizon.value.setRGB(h[0], h[1], h[2]);
  }

  addRipple(x: number, z: number, time: number, strength = 1.0, wheelSlot = -1) {
    if (wheelSlot >= 0 && wheelSlot < 4) {
      if (time - this.lastRipTime[wheelSlot] < 0.09) return;
      this.lastRipTime[wheelSlot] = time;
    }
    this.ripples[this.ripHead].set(x, z, time, clamp(strength, 0.1, 1.6));
    this.ripHead = (this.ripHead + 1) % MAX_RIPPLES;
  }

  update(time: number) {
    this.mat.uniforms.uTime.value = time;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ============================================================================
// GPU-ADVECTED 3D RALLY WATER PLUME, BOW-WAVE FAN, DROPLET STREAK & MUD SYSTEM
// ============================================================================
const S_STRIDE = 12; // aA(x,y,z,birth), aB(vx,vy,vz,life), aC(seed,size,type,alpha)
const SPLASH_GRAV = -14.2;
const SPLASH_KD = 0.78;

const SPLASH_VERT = /* glsl */ `
precision highp float;
attribute vec4 aA; // p0.xyz, birth
attribute vec4 aB; // v0.xyz, life
attribute vec4 aC; // seed, size0, type (0=lacy water fan, 1=crystal droplet, 2=wet mud clod, 3=silky Rally1 spray plume), alpha
uniform float uTime;
uniform float uGrav;
uniform float uKd;
uniform vec4 uCars[8];
uniform int uCarN;
varying vec2 vUv;
varying float vT;
varying vec4 vC;
varying vec3 vViewDirW;
varying float vSpeed;

void main() {
  float age = uTime - aA.w;
  float life = aB.w;
  float t = age / max(life, 1e-4);
  vT = t;
  if (age < 0.0 || t >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0); vC = vec4(0.0); vViewDirW = vec3(0.0, 0.0, -1.0); vSpeed = 0.0;
    return;
  }

  float pType = aC.z;
  bool isFan = pType < 0.5;
  bool isDrop = pType >= 0.5 && pType < 1.5;
  bool isPlume = pType >= 2.5;

  // Silky Rally1 water plume mist hangs gently in the slipstream with much lighter gravity than heavy drops/mud
  float gEff = isPlume ? uGrav * 0.24 : isFan ? uGrav * 0.68 : uGrav;
  float kEff = isPlume ? uKd * 1.45 : uKd;
  float expK = exp(-kEff * age);
  float a1 = (1.0 - expK) / kEff;
  float a2 = (age - a1) / kEff;
  vec3 pos = aA.xyz + aB.xyz * a1 + vec3(0.0, gEff * a2, 0.0);
  vec3 vel = aB.xyz * expK + vec3(0.0, (gEff / kEff) * (1.0 - expK), 0.0);

  if (isPlume) {
    // Keep the sweeping waterline edge crisp right above the puddle surface (just like Rally1 photo!)
    pos.y = max(pos.y, aA.y + 0.02 + 0.14 * t);
  } else if (pos.y < aA.y - 0.06 && age > 0.08) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0); vC = vec4(0.0); vViewDirW = vec3(0.0, 0.0, -1.0); vSpeed = 0.0;
    return;
  }

  // Keep splash particles outside the car cabin/body shell
  for (int i = 0; i < 8; i++) {
    if (i < uCarN) {
      vec4 car = uCars[i];
      vec3 dc = pos - car.xyz;
      if (abs(dc.x) < 3.0 && abs(dc.z) < 3.0 && dc.y > 0.0 && dc.y < 1.65) {
        float sy = sin(car.w);
        float cy = cos(car.w);
        float lz = dc.x * sy + dc.z * cy;
        float lx = dc.x * cy - dc.z * sy;
        if (abs(lx) < 0.94 && lz < 2.02 && lz > -1.96 && dc.y < 1.38) {
          float penX = 0.97 - abs(lx);
          float sgn = lx >= 0.0 ? 1.0 : -1.0;
          pos.x += cy * sgn * penX;
          pos.z -= sy * sgn * penX;
        }
      }
    }
  }

  // Plume balloons smoothly into a towering silky wall of spray; fan arcs stay feathery; droplets stay crisp
  float sz = isPlume
    ? aC.y * (0.55 + 3.85 * pow(t, 0.56))
    : isFan
      ? aC.y * (0.65 + 2.85 * pow(t, 0.50))
      : isDrop
        ? aC.y * (1.0 - 0.25 * t)
        : aC.y * (1.0 - 0.15 * t);

  vec4 mvC = viewMatrix * vec4(pos, 1.0);
  vec2 velV = (viewMatrix * vec4(vel, 0.0)).xy;
  float vLen = length(velV);
  vSpeed = length(vel);

  vec2 dir = vLen > 0.08 ? velV / vLen : vec2(0.0, 1.0);
  vec2 perp = vec2(-dir.y, dir.x);

  float stretch = isPlume
    ? 1.15 + clamp(vLen * 0.22, 0.0, 2.35) * (1.0 - 0.55 * t)
    : isFan
      ? 1.0 + clamp(vLen * 0.18, 0.0, 2.1) * (1.0 - 0.42 * t)
      : isDrop
        ? 1.0 + clamp(vLen * 0.38, 0.4, 5.0)
        : 1.0 + clamp(vLen * 0.14, 0.0, 1.4);
  float widthK = isDrop ? 0.40 : isPlume ? 0.92 : isFan ? 0.88 : 0.74;

  vec2 q = position.xy;
  vec2 offset = dir * (q.y * sz * stretch) + perp * (q.x * sz * widthK);

  vec4 mv = mvC;
  mv.xy += offset;
  vUv = q;
  vC = aC;
  vViewDirW = normalize(pos - cameraPosition);
  gl_Position = projectionMatrix * mv;
}`;

const SPLASH_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform float uTime;
uniform float uGravel;
varying vec2 vUv;
varying float vT;
varying vec4 vC;
varying vec3 vViewDirW;
varying float vSpeed;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  if (vT >= 1.0) discard;
  float r2 = dot(vUv, vUv);
  if (r2 >= 1.0) discard;

  float pType = vC.z;
  float seed = vC.x * 53.7;
  vec3 V = normalize(vViewDirW);
  float cosT = dot(V, uSunDir);
  float fwdScatter = pow(max(cosT, 0.0), 3.8) * 1.15 + pow(max(cosT, 0.0), 15.0) * 1.45;
  float sideLit = 0.68 + 0.32 * max(cosT * 0.5 + 0.5, 0.0);

  if (pType >= 2.5) {
    // TYPE 3: Silky, luminous Rally1 aerodynamic water-spray plume wedge (matches reference photo!)
    vec2 nuv = vec2(vUv.x * 1.85, vUv.y * 1.15 - vT * 1.55) + vec2(seed, seed * 0.43);
    float n1 = noise2(nuv);
    float n2 = noise2(nuv * 2.5 + vec2(4.7, 2.3));
    float mist = n1 * 0.65 + n2 * 0.35;
    // Soft windswept silky streaks with zero hard circular outline
    float edge = clamp(1.0 - (r2 + (0.48 - mist) * 0.72), 0.0, 1.0);
    float body = smoothstep(0.0, 0.72, edge) * (0.62 + 0.48 * mist);
    float fade = smoothstep(0.0, 0.035, vT) * (1.0 - smoothstep(0.36, 1.0, vT));
    float alpha = body * fade * vC.w;
    if (alpha < 0.004) discard;

    // Pure bright silky-white water mist with delicate cool-silver shadow underside
    vec3 mistBright = vec3(0.96, 0.985, 1.00);
    vec3 mistShadow = mix(vec3(0.68, 0.75, 0.82), uSkyColor * 0.96, 0.35);
    float heightLit = smoothstep(-0.75, 0.65, vUv.y * 0.65 + mist * 0.45);
    vec3 col = mix(mistShadow, mistBright, clamp(0.46 + 0.38 * heightLit + 0.22 * sideLit, 0.0, 1.0));
    col += uSunColor * (0.24 * fwdScatter + 0.12 * smoothstep(0.5, 0.95, n2));
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.78));
    return;
  }

  if (pType < 0.5) {
    // TYPE 0: Feathery, glistening pure-white water-sheet bow-wave fan arc
    vec2 nuv = vec2(vUv.x * 2.9, vUv.y * 1.5 - vT * 1.35) + vec2(seed, seed * 0.37);
    float n1 = noise2(nuv);
    float n2 = noise2(nuv * 2.6 + vec2(3.1, 7.4));
    float spray = n1 * 0.56 + n2 * 0.44;
    float edge = clamp(1.0 - (r2 + (0.52 - spray) * 0.90), 0.0, 1.0);
    float lacy = smoothstep(0.03, 0.56, edge) * (0.48 + 0.86 * smoothstep(0.26, 0.82, n2));
    float fade = smoothstep(0.0, 0.035, vT) * (1.0 - smoothstep(0.34, 1.0, vT));
    float alpha = lacy * fade * vC.w;
    if (alpha < 0.005) discard;

    // Crisp luminous white-silver water spray (even on muddy gravel, splashed water looks bright & clean!)
    vec3 waterBase = mix(vec3(0.94, 0.98, 1.00), vec3(0.95, 0.95, 0.94), uGravel * 0.18);
    vec3 shadowBase = mix(vec3(0.64, 0.74, 0.86), vec3(0.66, 0.70, 0.72), uGravel * 0.22);
    float rim = smoothstep(0.16, 0.86, n2) * (1.0 - edge * 0.42);
    vec3 col = mix(shadowBase, waterBase, clamp(0.54 + 0.40 * sideLit + 0.24 * rim, 0.0, 1.0));
    col += uSunColor * (0.38 * fwdScatter + 0.30 * pow(rim, 2.0));
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
    return;
  }

  if (pType < 1.5) {
    // TYPE 1: Crisp stretched crystal water droplet streak with diamond specular glint
    float taper = mix(0.52, 1.06, smoothstep(-1.0, 0.85, vUv.y));
    float rx = vUv.x / max(taper, 0.25);
    float d2 = rx * rx + vUv.y * vUv.y;
    if (d2 >= 1.0) discard;

    float core = smoothstep(1.0, 0.10, d2);
    float glint = pow(clamp(1.0 - length(vUv - vec2(0.12, 0.28)) * 1.65, 0.0, 1.0), 4.0);
    float sparkle = 0.68 + 0.58 * sin(uTime * 24.0 + seed * 11.0);
    float fade = smoothstep(0.0, 0.02, vT) * (1.0 - smoothstep(0.55, 1.0, vT));
    float alpha = core * fade * vC.w;
    if (alpha < 0.008) discard;

    vec3 dropCol = mix(uSkyColor * 0.96, vec3(0.94, 0.98, 1.00), 0.78);
    dropCol += uSunColor * ((0.92 * glint + 0.48 * fwdScatter) * sparkle);
    gl_FragColor = vec4(dropCol, clamp(alpha, 0.0, 0.96));
    return;
  }

  // TYPE 2: Heavy wet dark chocolate-umber mud clod (thrown on muddy gravel & puddle rims)
  float n = noise2(vUv * 2.6 + vec2(seed, seed * 0.6));
  float e = clamp(1.0 - (r2 + (0.48 - n) * 0.65), 0.0, 1.0);
  float body = smoothstep(0.02, 0.34, e);
  float fade = smoothstep(0.0, 0.02, vT) * (1.0 - smoothstep(0.72, 1.0, vT));
  float alpha = body * fade * vC.w;
  if (alpha < 0.01) discard;

  float wetSpec = pow(clamp(1.0 - length(vUv - vec2(0.15, 0.22)) * 1.8, 0.0, 1.0), 3.0) * 0.45;
  vec3 mudCol = mix(vec3(0.12, 0.075, 0.042), vec3(0.24, 0.155, 0.092), n) + uSunColor * wetSpec;
  gl_FragColor = vec4(mudCol, clamp(alpha, 0.0, 0.95));
}`;

export class WaterSplashSystem {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private data: Float32Array;
  private buf: THREE.InstancedInterleavedBuffer;
  private capacity: number;
  private head = 0;
  private acc = new WeakMap<Vehicle, number[]>();
  private dirty = false;
  time = 0;

  constructor(private gravel: boolean, capacity = 10500) {
    this.capacity = capacity;
    this.data = new Float32Array(capacity * S_STRIDE);
    for (let i = 0; i < capacity; i++) this.data[i * S_STRIDE + 3] = -1e9;

    const quad = new THREE.PlaneGeometry(2, 2);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute("position", quad.getAttribute("position"));
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, S_STRIDE, 1);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("aA", new THREE.InterleavedBufferAttribute(this.buf, 4, 0));
    this.geo.setAttribute("aB", new THREE.InterleavedBufferAttribute(this.buf, 4, 4));
    this.geo.setAttribute("aC", new THREE.InterleavedBufferAttribute(this.buf, 4, 8));
    this.geo.instanceCount = capacity;

    this.mat = new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERT,
      fragmentShader: SPLASH_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uGrav: { value: SPLASH_GRAV },
        uKd: { value: SPLASH_KD },
        uSunDir: { value: SUN_DIR.clone() },
        uSunColor: { value: new THREE.Color(SUN_COLOR).multiplyScalar(1.38) },
        uSkyColor: { value: new THREE.Color(0.62, 0.74, 0.90) },
        uGravel: { value: gravel ? 1.0 : 0.0 },
        uCars: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -1e5, 0, 0)) },
        uCarN: { value: 0 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  syncAtmosphere(atmo: Atmosphere) {
    const u = this.mat.uniforms;
    u.uSunDir.value.copy(SUN_DIR);
    u.uSunColor.value.copy(SUN_COLOR).multiplyScalar(1.38);
    u.uSkyColor.value.setRGB(atmo.hemiSky[0], atmo.hemiSky[1], atmo.hemiSky[2]);
  }

  setCar(i: number, x: number, y: number, z: number, yaw: number) {
    if (i < 8) (this.mat.uniforms.uCars.value as THREE.Vector4[])[i].set(x, y, z, yaw);
  }

  setCarCount(n: number) {
    this.mat.uniforms.uCarN.value = Math.min(8, n);
  }

  clear() {
    for (let i = 0; i < this.capacity; i++) this.data[i * S_STRIDE + 3] = -1e9;
    this.dirty = true;
  }

  private emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    birth: number, life: number,
    seed: number, size: number, type: 0 | 1 | 2 | 3, alpha: number
  ) {
    const o = this.head * S_STRIDE;
    const d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = birth;
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
    d[o + 8] = seed; d[o + 9] = size; d[o + 10] = type; d[o + 11] = alpha;
    this.head = (this.head + 1) % this.capacity;
    this.dirty = true;
  }

  /** Dramatic puddle splash explosion when a car lands off a crest jump onto wet ground. */
  burst(car: Vehicle, strength: number, overlay?: WetRoadOverlay) {
    const countPerWheel = Math.floor(24 + 42 * clamp(strength, 0.25, 1.5));
    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    for (let k = 0; k < 4; k++) {
      const w = car.wheels[k];
      const pm = puddleAtWorld(w.cx, w.cz, 0.40);
      overlay?.addRipple(w.cx, w.cz, this.time, 1.5 * clamp(strength, 0.45, 1.35));
      const side = w.left ? 1 : -1;
      for (let i = 0; i < countPerWheel; i++) {
        const a = Math.random() * Math.PI * 2;
        const outBias = 0.5 + 0.5 * Math.cos(a);
        const sp = (3.2 + 8.2 * Math.random()) * (0.55 + 0.65 * strength) * (0.7 + 0.5 * outBias);
        const ox = Math.cos(a) * sp + cy * side * (1.4 + 2.2 * Math.random());
        const oz = Math.sin(a) * sp - sy * side * (1.4 + 2.2 * Math.random());
        const oy = (2.8 + 6.0 * Math.random()) * (0.55 + 0.55 * strength);
        const roll = Math.random();
        const type: 0 | 1 | 2 | 3 =
          this.gravel && pm < 0.45 && roll < 0.34
            ? 2
            : roll < 0.34
              ? 3
              : roll < 0.68
                ? 0
                : 1;
        const size =
          type === 3
            ? 0.22 + 0.22 * Math.random()
            : type === 0
              ? 0.16 + 0.18 * Math.random()
              : type === 1
                ? 0.048 + 0.058 * Math.random()
                : 0.042 + 0.052 * Math.random();
        const life = (type === 3 ? 0.68 : type === 0 ? 0.52 : 0.60) + 0.45 * Math.random();
        const alpha = type === 3 ? 0.44 + 0.24 * Math.random() : type === 0 ? 0.58 + 0.28 * Math.random() : 0.78 + 0.20 * Math.random();
        this.emit(
          w.cx + (Math.random() - 0.5) * 0.32, w.roadY + 0.04, w.cz + (Math.random() - 0.5) * 0.32,
          w.vwx * 0.35 + ox, type === 3 ? oy * 0.52 : oy, w.vwz * 0.35 + oz,
          this.time, life, Math.random(), size, type, alpha
        );
      }
    }
  }

  /**
   * Surface-aware wet splash emitter:
   * - On damp muddy gravel (pm < 0.18): throws dark glossy wet mud clods & light fine droplets.
   * - Inside visible mirror puddles (pm >= 0.18): explodes a HUGE sweeping bright-white Rally1
   *   water-spray plume wedge + lacy bow-wave curtains + dazzling crystal droplet streaks!
   */
  emitForCar(car: Vehicle, dt: number, overlay?: WetRoadOverlay, rateScale = 1.0, isPlayer = true) {
    if (car.air || dt <= 0) return;
    let a = this.acc.get(car);
    if (!a) {
      a = [0, 0, 0, 0];
      this.acc.set(car, a);
    }
    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    const drift = clamp(Math.abs(car.driftAngle) / 0.48, 0, 1.25);
    const wheelR = car.cfg.wheelRadius;

    for (let k = 0; k < 4; k++) {
      const w = car.wheels[k];
      const rear = !w.front;
      const spd = Math.hypot(w.vwx, w.vwz);
      const slipSpd = Math.hypot(w.vlat, Math.abs(w.omega) * wheelR - spd);
      const energy = clamp(spd / 20, 0, 1.65) + clamp(slipSpd / 15, 0, 1.15) * (rear ? 1.0 : 0.50);
      if (energy < 0.12) continue;

      const pm = puddleAtWorld(w.cx, w.cz, 0.40);
      const inPuddle = pm > 0.16;
      if (inPuddle && isPlayer && spd > 3.5) {
        overlay?.addRipple(w.cx, w.cz, this.time, clamp(0.55 + pm * 1.05 * (spd / 22), 0.4, 1.55), k);
      }

      const side = w.left ? 1 : -1;
      const outX = cy * side;
      const outZ = -sy * side;

      // On muddy gravel outside puddles, keep emission modest (mud clods + damp droplets).
      // Inside a puddle, blast a massive 5x luminous white Rally1 water plume!
      const puddleMult = inPuddle ? 1.8 + pm * 4.2 : this.gravel ? 0.65 : 0.85;
      const baseRate = (rear ? 64 : inPuddle ? 58 : 26) * energy * puddleMult * (1 + 0.38 * drift) * rateScale;
      a[k] += baseRate * dt;
      let n = Math.floor(a[k]);
      a[k] -= n;
      n = Math.min(n, inPuddle ? 40 : 12);

      for (let i = 0; i < n; i++) {
        const f = (i + Math.random()) / Math.max(1, n);
        const birth = this.time - dt * (1 - f);

        if (!inPuddle) {
          // Outside puddles: wet muddy gravel throws rich dark mud clods + tiny damp mist beads
          const roll = Math.random();
          if (this.gravel && roll < 0.62) {
            const px = w.cx - sy * (0.16 + 0.20 * Math.random()) + outX * (0.04 + 0.14 * Math.random());
            const pz = w.cz - cy * (0.16 + 0.20 * Math.random()) + outZ * (0.04 + 0.14 * Math.random());
            const py = w.roadY + 0.05 + 0.14 * Math.random();
            const back = (4.2 + 9.4 * Math.random()) * clamp(energy, 0.4, 1.45);
            const lat = outX * (0.6 + 2.8 * Math.random()) + (Math.random() - 0.5) * 1.4;
            const latZ = outZ * (0.6 + 2.8 * Math.random()) + (Math.random() - 0.5) * 1.4;
            const up = 1.9 + 4.4 * Math.random();
            this.emit(px, py, pz, w.vwx * 0.25 - sy * back + lat, up, w.vwz * 0.25 - cy * back + latZ, birth, 0.36 + 0.38 * Math.random(), Math.random(), 0.034 + 0.048 * Math.random(), 2, 0.88);
          } else {
            // Subtle crisp damp-road water droplet fling
            const px = w.cx - sy * (0.18 + 0.22 * Math.random()) + outX * (0.06 + 0.14 * Math.random());
            const pz = w.cz - cy * (0.18 + 0.22 * Math.random()) + outZ * (0.06 + 0.14 * Math.random());
            const py = w.roadY + 0.05 + 0.20 * Math.random();
            const flingBack = (3.2 + 7.2 * Math.random()) * (0.5 + 0.5 * energy);
            const flingOut = (0.5 + 2.2 * Math.random()) * (1 + 0.5 * drift);
            const flingUp = (1.2 + 3.2 * Math.random()) * clamp(energy, 0.35, 1.2);
            this.emit(px, py, pz, w.vwx * 0.35 - sy * flingBack + outX * flingOut, flingUp, w.vwz * 0.35 - cy * flingBack + outZ * flingOut, birth, 0.30 + 0.32 * Math.random(), Math.random(), 0.032 + 0.036 * Math.random(), 1, 0.55);
          }
          continue;
        }

        // ---- INSIDE A VISIBLE MIRROR PUDDLE: Dramatic Hyundai Rally1 white water eruption! ----
        const mod = i % 5;
        if (mod === 0 || mod === 1) {
          // TYPE 3: Iconic sweeping triangular white water-spray plume wedge trailing low -> wing-high behind car!
          const backOff = 0.02 + 0.32 * Math.random();
          const latOut = 0.10 + 0.18 * Math.random();
          const px = w.cx - sy * backOff + outX * latOut;
          const pz = w.cz - cy * backOff + outZ * latOut;
          const py = w.roadY + 0.03 + 0.09 * Math.random();

          // Velocity sweeps backward & slightly outward with clean progressive upward fan angle
          const speedK = clamp(spd / 19, 0.45, 1.6);
          const plumeBack = (3.4 + 7.4 * Math.random()) * speedK;
          const plumeOut = (1.6 + 4.4 * Math.random()) * (0.65 + 0.65 * pm) * (1 + 0.4 * drift);
          const plumeUp = (1.35 + 3.45 * Math.random()) * (0.62 + 0.65 * pm) * speedK;
          const vx = w.vwx * 0.42 - sy * plumeBack + outX * plumeOut;
          const vz = w.vwz * 0.42 - cy * plumeBack + outZ * plumeOut;
          const size = 0.16 + 0.18 * Math.random() + 0.10 * pm;
          const life = 0.52 + 0.48 * Math.random() + 0.18 * pm;
          const alpha = 0.34 + 0.28 * pm;
          this.emit(px, py, pz, vx, plumeUp, vz, birth, life, Math.random(), size, 3, alpha);
        } else if (mod === 2) {
          // TYPE 0: Graceful pure-white lacy V-shaped bow-wave curtain blasting diagonally off the tire sidewall
          const backOff = 0.0 + 0.24 * Math.random();
          const latOut = 0.12 + 0.16 * Math.random();
          const px = w.cx - sy * backOff + outX * latOut;
          const pz = w.cz - cy * backOff + outZ * latOut;
          const py = w.roadY + 0.03 + 0.07 * Math.random();

          const fanOut = (2.8 + 6.4 * Math.random()) * (0.7 + 0.65 * pm) * clamp(spd / 19, 0.45, 1.5) * (1 + 0.45 * drift);
          const fanUp = (2.4 + 5.2 * Math.random()) * (0.65 + 0.65 * pm) * clamp(spd / 21, 0.45, 1.4);
          const fanBack = (1.6 + 4.2 * Math.random()) + spd * 0.14;
          const vx = w.vwx * 0.46 - sy * fanBack + outX * fanOut;
          const vz = w.vwz * 0.46 - cy * fanBack + outZ * fanOut;
          const size = 0.15 + 0.17 * Math.random() + 0.08 * pm;
          const life = 0.46 + 0.38 * Math.random();
          const alpha = 0.52 + 0.30 * pm;
          this.emit(px, py, pz, vx, fanUp, vz, birth, life, Math.random(), size, 0, alpha);
        } else if (this.gravel && pm < 0.48 && mod === 4 && Math.random() < 0.28) {
          // TYPE 2: Occasional dark wet mud clods tossed from shallow puddle shoreline rims
          const px = w.cx - sy * (0.18 + 0.18 * Math.random()) + outX * (0.06 + 0.14 * Math.random());
          const pz = w.cz - cy * (0.18 + 0.18 * Math.random()) + outZ * (0.06 + 0.14 * Math.random());
          const py = w.roadY + 0.05 + 0.12 * Math.random();
          const back = (4.6 + 8.8 * Math.random()) * clamp(energy, 0.4, 1.45);
          const lat = outX * (1.2 + 3.2 * Math.random());
          const latZ = outZ * (1.2 + 3.2 * Math.random());
          this.emit(px, py, pz, w.vwx * 0.26 - sy * back + lat, 2.2 + 4.6 * Math.random(), w.vwz * 0.26 - cy * back + latZ, birth, 0.38 + 0.34 * Math.random(), Math.random(), 0.032 + 0.042 * Math.random(), 2, 0.85);
        } else {
          // TYPE 1: Dazzling stretched crystal water droplet streaks flung high & wide off the spinning tire
          const theta = -0.95 + Math.random() * 1.5;
          const rArc = wheelR + 0.02 + 0.04 * Math.random();
          const px = w.cx - sy * (Math.cos(theta) * rArc) + outX * (0.08 + 0.16 * Math.random());
          const pz = w.cz - cy * (Math.cos(theta) * rArc) + outZ * (0.08 + 0.16 * Math.random());
          const py = Math.max(w.roadY + 0.03, w.roadY + wheelR + Math.sin(theta) * rArc);

          const flingBack = (3.8 + 9.4 * Math.random()) * (0.55 + 0.55 * energy);
          const flingOut = (1.4 + 5.2 * Math.random()) * (0.65 + 0.85 * pm + 0.5 * drift);
          const flingUp = (2.1 + 5.8 * Math.random()) * (0.55 + 0.65 * pm + 0.3 * clamp(slipSpd / 14, 0, 1));
          const vx = w.vwx * 0.38 - sy * flingBack + outX * flingOut;
          const vz = w.vwz * 0.38 - cy * flingBack + outZ * flingOut;
          const size = 0.038 + 0.052 * Math.random() * (0.85 + 0.5 * pm);
          const life = 0.38 + 0.46 * Math.random();
          const alpha = 0.72 + 0.26 * Math.random();
          this.emit(px, py, pz, vx, flingUp, vz, birth, life, Math.random(), size, 1, alpha);
        }
      }
    }
  }

  update(dt: number) {
    this.time += dt;
    this.mat.uniforms.uTime.value = this.time;
    if (this.dirty) {
      this.buf.needsUpdate = true;
      this.dirty = false;
    }
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
