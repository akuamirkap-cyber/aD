import * as THREE from "three";
import type { Track } from "./track";
import type { Vehicle } from "./vehicle";
import { clamp } from "./math";
import { SUN_COLOR, SUN_DIR } from "./environment";
import type { Atmosphere } from "./theme";

type HeightFn = (x: number, z: number) => number;

/**
 * Terrain-conforming Dry v2 sun-baked terracotta / ochre-brown rally dirt road overlay.
 * Matches arid desert-rally gravel stages:
 * - Warm sunlit golden-ochre compacted clay base with roasted burnt-sienna loose gravel
 * - Lighter dusty sandy-buff swept rally tire tracks & fine longitudinal scrub grooves
 * - Multi-scale dry micro-relief & cellular scattered stones/pebbles with crisp directional sun bump
 * - Darker chunky churned loose-dirt shoulder berms fading organically into the terrain verge
 * - Completely matte dusty diffuse lighting (Oren-Nayar-inspired backscatter, zero wet sheen)
 */
export class DryDirtRoadOverlay {
  readonly mesh: THREE.Mesh;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(track: Track, hf: HeightFn) {
    const segs = Math.min(2000, Math.max(420, Math.ceil(track.length / 2.2)));
    const cols = 12;
    const halfSpan = track.halfWidth + Math.min(Math.max(track.shoulder * 1.05, 2.2), 3.4);
    const vCount = (segs + 1) * (cols + 1);
    const pos = new Float32Array(vCount * 3);
    const eNorm = new Float32Array(vCount);
    const sDist = new Float32Array(vCount);
    const idx = new Uint32Array(segs * cols * 6);

    const pt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    let vo = 0;
    let eo = 0;
    let so = 0;
    for (let i = 0; i <= segs; i++) {
      const s = (i / segs) * track.length;
      track.pointAt(s, pt);
      const lx = Math.cos(pt.hdg);
      const lz = -Math.sin(pt.hdg);
      for (let j = 0; j <= cols; j++) {
        const u = (j / cols) * 2 - 1;
        const e = u * halfSpan;
        const absE = Math.abs(e) / Math.max(track.halfWidth, 1);
        const wx = pt.x + lx * e;
        const wz = pt.z + lz * e;
        // Subtle tactile loose-dirt berm ridge right outside the driving lane
        const bermEnv = Math.exp(-Math.pow((absE - 1.02) / 0.14, 2));
        const bermVar = 0.65 + 0.35 * Math.sin(s * 0.27 + (u > 0 ? 1.4 : -2.1));
        const bermH = bermEnv * bermVar * 0.085;
        const wy = hf(wx, wz) + 0.026 + bermH;
        pos[vo++] = wx;
        pos[vo++] = wy;
        pos[vo++] = wz;
        eNorm[eo++] = absE;
        sDist[so++] = s;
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
    this.geo.setAttribute("aS", new THREE.BufferAttribute(sDist, 1));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.computeVertexNormals();

    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uSunDir: { value: SUN_DIR.clone() },
          uSunColor: { value: new THREE.Color(SUN_COLOR) },
          uSkyColor: { value: new THREE.Color(0.46, 0.72, 1.0) },
          uGroundBounce: { value: new THREE.Color(0.56, 0.36, 0.20) },
        },
      ]),
      vertexShader: /* glsl */ `
        attribute float aENorm;
        attribute float aS;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vENorm;
        varying float vS;
        #include <fog_pars_vertex>
        void main() {
          vENorm = aENorm;
          vS = aS;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform vec3 uGroundBounce;
        varying vec3 vWorldPos;
        varying vec3 vNormalW;
        varying float vENorm;
        varying float vS;
        #include <fog_pars_fragment>

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        vec2 hash22(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.xx + p3.yz) * p3.zy);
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

        float fbm3(vec2 p) {
          float s = 0.0;
          float a = 0.54;
          for (int i = 0; i < 3; i++) {
            s += a * vnoise(p);
            p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.12 + vec2(3.7, 1.9);
            a *= 0.48;
          }
          return s;
        }

        // Fast cellular stone/pebble field: x = pebble height, y = random rock tone
        vec2 pebbles(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          float minD = 1.0;
          float id = 0.0;
          for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
              vec2 g = vec2(float(x), float(y));
              vec2 o = hash22(i + g);
              vec2 d = g + o - f;
              float dist = dot(d, d);
              if (dist < minD) {
                minD = dist;
                id = hash12(i + g + 17.3);
              }
            }
          }
          float h = smoothstep(0.28, 0.02, minD) * step(0.46, id);
          return vec2(h, id);
        }

        void main() {
          vec2 xz = vWorldPos.xz;
          float broad = fbm3(xz * 0.14);
          float med   = fbm3(xz * 0.72);
          float grain = vnoise(xz * 6.8);
          float micro = vnoise(xz * 22.0);

          // Organic feathered outer edge blending into the stage terrain verge
          float edgeJitter = (broad - 0.5) * 0.18 + (med - 0.5) * 0.08;
          float edgeAlpha = 1.0 - smoothstep(0.98, 1.24, vENorm + edgeJitter);
          if (edgeAlpha <= 0.005) discard;

          // Sweeping rally tire tracks & loose dust lines running longitudinally along vS
          float lineShift = sin(vS * 0.045) * 0.10 + cos(vS * 0.11) * 0.045;
          float eShifted = vENorm + lineShift * 0.45;
          float rutA = exp(-pow((eShifted - 0.34) / 0.115, 2.0));
          float rutB = exp(-pow((eShifted - 0.52) / 0.095, 2.0)) * 0.72;
          float centerDust = exp(-pow(eShifted / 0.22, 2.0)) * 0.45;
          float fineGrooves = 0.5 + 0.5 * sin(eShifted * 62.0 + sin(vS * 0.35) * 2.2 + med * 3.0);
          float sweptTrack = clamp((rutA + rutB) * (0.72 + 0.28 * fineGrooves), 0.0, 1.0);

          // Darker coarse chunky dirt berm piled up along road shoulders (matches Valvoline BRZ foreground!)
          float bermMask = smoothstep(0.76, 1.02, vENorm + (med - 0.5) * 0.10);
          float crownLoose = centerDust * (0.6 + 0.4 * med);

          // Scattered dry gravel pebbles & shoulder stones (distance-faded to prevent aliasing shimmer)
          float camDist = length(cameraPosition - vWorldPos);
          float detailFade = 1.0 - smoothstep(26.0, 95.0, camDist);
          vec2 pebS = detailFade > 0.02 ? pebbles(xz * 5.6) : vec2(0.0, 0.5);
          vec2 pebL = detailFade > 0.02 ? pebbles(xz * 2.1 + vec2(9.2, 4.1)) : vec2(0.0, 0.5);
          float rockDensity = mix(0.32, 1.0, clamp(bermMask * 1.15 + crownLoose * 0.55 - sweptTrack * 0.45, 0.0, 1.0));
          float pebbleH = (pebS.x * 0.55 + pebL.x * 0.95 * bermMask) * rockDensity * detailFade;

          // Rich sun-baked terracotta / ochre-brown dry dirt palette (linear space matched to reference photo)
          vec3 deepSienna   = vec3(0.165, 0.072, 0.026); // shaded loose roasted terracotta / berm soil
          vec3 warmOchre    = vec3(0.355, 0.180, 0.068); // main dry brown-orange rally dirt
          vec3 sunlitClay   = vec3(0.495, 0.275, 0.118); // bright sun-baked ochre patches
          vec3 sandyTrack   = vec3(0.585, 0.355, 0.168); // crushed pale-tan dusty tire tracks
          vec3 darkGravel   = vec3(0.125, 0.068, 0.036); // darker angular gravel clods & stones
          vec3 lightQuartz  = vec3(0.46, 0.34, 0.22);    // dusty buff-tan pebbles

          vec3 albedo = mix(warmOchre, sunlitClay, smoothstep(0.28, 0.76, broad * 0.65 + med * 0.35));
          albedo = mix(albedo, deepSienna, smoothstep(0.52, 0.90, (1.0 - broad) * 0.55 + med * 0.45) * 0.48);
          // Lighter dragged sandy-brown tire grooves
          albedo = mix(albedo, sandyTrack, sweptTrack * (0.42 + 0.26 * (1.0 - grain)));
          // Crisp micro-clod contrast & fine dry sand speckles
          albedo *= mix(0.84, 1.14, grain * 0.6 + micro * 0.4);
          // Loose dark-roasted berm dirt along shoulders
          albedo = mix(albedo, deepSienna * (0.78 + 0.42 * grain), bermMask * 0.62);
          // Scattered rocky pebbles (mix of dark basalt/clods and dusty tan quartz)
          vec3 stoneCol = mix(darkGravel, lightQuartz, smoothstep(0.52, 0.92, pebS.y));
          albedo = mix(albedo, stoneCol, clamp(pebbleH * 0.82, 0.0, 0.85));

          // Procedural dry micro-bump normal for crisp crunchy desert-sun gravel relief
          float eps = 0.09;
          float hC = med * 0.55 + grain * 0.30 + fineGrooves * sweptTrack * 0.22 + pebbleH * 0.65;
          float hX = fbm3((xz + vec2(eps, 0.0)) * 0.72) * 0.55 + vnoise((xz + vec2(eps, 0.0)) * 6.8) * 0.30;
          float hZ = fbm3((xz + vec2(0.0, eps)) * 0.72) * 0.55 + vnoise((xz + vec2(0.0, eps)) * 6.8) * 0.30;
          float bumpGain = mix(0.26, 0.58, bermMask) * (0.35 + 0.65 * detailFade);
          vec3 N = normalize(vNormalW + vec3((hC - hX) * bumpGain, 0.0, (hC - hZ) * bumpGain));

          // Completely matte Oren-Nayar-inspired dusty diffuse lighting (zero wet gloss!)
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndl = max(dot(N, uSunDir), 0.0);
          float ndv = max(dot(N, V), 0.05);
          // Rough dry soil scatters slightly brighter when looking away from the sun (dusty velvet sheen)
          float dustBack = pow(clamp(dot(V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 1.6) * 0.14;
          float wrap = max(dot(N, uSunDir) * 0.78 + 0.22, 0.0);
          // Tiny micro-occlusion in deep gravel crevices & tire-rut valleys
          float ao = mix(0.76, 1.06, clamp(0.45 + 0.55 * grain - bermMask * 0.16 + sweptTrack * 0.08, 0.0, 1.0));

          vec3 direct = uSunColor * (ndl * 1.18 + wrap * 0.22 + dustBack * ndl);
          vec3 hemi = mix(uGroundBounce * 0.72, uSkyColor * 0.56, N.y * 0.5 + 0.5) * 0.62;
          // Very soft broad grazing dust highlight (dry sand feel, NOT wet specular!)
          float rimDust = pow(1.0 - ndv, 3.2) * 0.075 * ndl;
          vec3 col = albedo * (direct + hemi) * ao + vec3(0.42, 0.28, 0.15) * rimDust;

          gl_FragColor = vec4(col, edgeAlpha);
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
    u.uSkyColor.value.setRGB(atmo.hemiSky[0], atmo.hemiSky[1], atmo.hemiSky[2]);
    u.uGroundBounce.value.setRGB(
      Math.max(atmo.hemiGround[0], 0.42),
      Math.max(atmo.hemiGround[1], 0.26),
      Math.max(atmo.hemiGround[2], 0.14)
    );
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ============================================================================
// GPU-ADVECTED DRY GRAVEL PEBBLE, TERRACOTTA CLOD & SANDY ROOST SYSTEM
// ============================================================================
const R_STRIDE = 12; // aA(x,y,z,birth), aB(vx,vy,vz,life), aC(seed,size,type,alpha)
const ROOST_GRAV = -16.5;
const ROOST_KD = 0.62;

const ROOST_VERT = /* glsl */ `
precision highp float;
attribute vec4 aA; // p0.xyz, birth
attribute vec4 aB; // v0.xyz, life
attribute vec4 aC; // seed, size0, type (0=dry pebble/clod, 1=golden sand roost streak), alpha
uniform float uTime;
uniform float uGrav;
uniform float uKd;
varying vec2 vUv;
varying float vT;
varying vec4 vC;

void main() {
  float age = uTime - aA.w;
  float life = aB.w;
  float t = age / max(life, 1e-4);
  vT = t;
  if (age < 0.0 || t >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0); vC = vec4(0.0);
    return;
  }

  bool isSand = aC.z > 0.5;
  float gEff = isSand ? uGrav * 0.42 : uGrav;
  float kEff = isSand ? uKd * 1.9 : uKd;
  float expK = exp(-kEff * age);
  float a1 = (1.0 - expK) / kEff;
  float a2 = (age - a1) / kEff;
  vec3 pos = aA.xyz + aB.xyz * a1 + vec3(0.0, gEff * a2, 0.0);
  vec3 vel = aB.xyz * expK + vec3(0.0, (gEff / kEff) * (1.0 - expK), 0.0);

  if (pos.y < aA.y - 0.05 && age > 0.06) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0); vC = vec4(0.0);
    return;
  }

  float sz = isSand ? aC.y * (0.7 + 2.6 * pow(t, 0.55)) : aC.y * (1.0 - 0.15 * t);
  vec4 mvC = viewMatrix * vec4(pos, 1.0);
  vec2 velV = (viewMatrix * vec4(vel, 0.0)).xy;
  float vLen = length(velV);
  vec2 dir = vLen > 0.08 ? velV / vLen : vec2(0.0, 1.0);
  vec2 perp = vec2(-dir.y, dir.x);
  float stretch = isSand ? 1.1 + clamp(vLen * 0.24, 0.0, 2.4) * (1.0 - 0.5 * t) : 1.0 + clamp(vLen * 0.08, 0.0, 0.8);
  float widthK = isSand ? 0.72 : 0.85;

  vec2 q = position.xy;
  mvC.xy += dir * (q.y * sz * stretch) + perp * (q.x * sz * widthK);
  vUv = q;
  vC = aC;
  gl_Position = projectionMatrix * mvC;
}`;

const ROOST_FRAG = /* glsl */ `
precision highp float;
uniform vec3 uSunColor;
varying vec2 vUv;
varying float vT;
varying vec4 vC;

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
  float seed = vC.x * 47.3;

  if (vC.z > 0.5) {
    // Golden-tan sandy roost wisp flung straight off the tire tread
    float n = noise2(vUv * 2.4 + vec2(seed, seed * 0.5 - vT * 1.4));
    float e = clamp(1.0 - (r2 + (0.50 - n) * 0.85), 0.0, 1.0);
    float fade = smoothstep(0.0, 0.03, vT) * (1.0 - smoothstep(0.32, 1.0, vT));
    float alpha = smoothstep(0.04, 0.62, e) * fade * vC.w;
    if (alpha < 0.006) discard;
    vec3 sandCol = mix(vec3(0.46, 0.27, 0.13), vec3(0.84, 0.62, 0.39), 0.45 + 0.55 * n) * (0.72 + 0.38 * uSunColor);
    gl_FragColor = vec4(sandCol, clamp(alpha, 0.0, 0.72));
    return;
  }

  // Dry matte terracotta gravel pebble / dirt clod
  float n = noise2(vUv * 2.8 + vec2(seed, seed * 0.7));
  float e = clamp(1.0 - (r2 + (0.45 - n) * 0.7), 0.0, 1.0);
  float body = smoothstep(0.02, 0.28, e);
  float fade = smoothstep(0.0, 0.02, vT) * (1.0 - smoothstep(0.75, 1.0, vT));
  float alpha = body * fade * vC.w;
  if (alpha < 0.01) discard;
  float lit = clamp(0.45 + 0.45 * vUv.y + 0.25 * n, 0.0, 1.0);
  vec3 clodCol = mix(vec3(0.20, 0.105, 0.048), vec3(0.56, 0.34, 0.17), lit) * (0.72 + 0.35 * uSunColor);
  gl_FragColor = vec4(clodCol, clamp(alpha, 0.0, 0.95));
}`;

export class DryDirtRoostSystem {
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

  constructor(capacity = 5200) {
    this.capacity = capacity;
    this.data = new Float32Array(capacity * R_STRIDE);
    for (let i = 0; i < capacity; i++) this.data[i * R_STRIDE + 3] = -1e9;

    const quad = new THREE.PlaneGeometry(2, 2);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = quad.index;
    this.geo.setAttribute("position", quad.getAttribute("position"));
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, R_STRIDE, 1);
    this.buf.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("aA", new THREE.InterleavedBufferAttribute(this.buf, 4, 0));
    this.geo.setAttribute("aB", new THREE.InterleavedBufferAttribute(this.buf, 4, 4));
    this.geo.setAttribute("aC", new THREE.InterleavedBufferAttribute(this.buf, 4, 8));
    this.geo.instanceCount = capacity;

    this.mat = new THREE.ShaderMaterial({
      vertexShader: ROOST_VERT,
      fragmentShader: ROOST_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uGrav: { value: ROOST_GRAV },
        uKd: { value: ROOST_KD },
        uSunColor: { value: new THREE.Color(SUN_COLOR) },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  syncAtmosphere() {
    this.mat.uniforms.uSunColor.value.copy(SUN_COLOR);
  }

  clear() {
    for (let i = 0; i < this.capacity; i++) this.data[i * R_STRIDE + 3] = -1e9;
    this.dirty = true;
  }

  private emit(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    birth: number, life: number,
    seed: number, size: number, type: 0 | 1, alpha: number
  ) {
    const o = this.head * R_STRIDE;
    const d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = birth;
    d[o + 4] = vx; d[o + 5] = vy; d[o + 6] = vz; d[o + 7] = life;
    d[o + 8] = seed; d[o + 9] = size; d[o + 10] = type; d[o + 11] = alpha;
    this.head = (this.head + 1) % this.capacity;
    this.dirty = true;
  }

  burst(car: Vehicle, strength: number) {
    const countPerWheel = Math.floor(14 + 26 * clamp(strength, 0.2, 1.4));
    for (let k = 0; k < 4; k++) {
      const w = car.wheels[k];
      for (let i = 0; i < countPerWheel; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = (2.4 + 6.8 * Math.random()) * (0.5 + 0.6 * strength);
        const isSand = Math.random() < 0.45 ? 1 : 0;
        this.emit(
          w.cx + (Math.random() - 0.5) * 0.28, w.roadY + 0.04, w.cz + (Math.random() - 0.5) * 0.28,
          w.vwx * 0.3 + Math.cos(a) * sp, (1.8 + 4.8 * Math.random()) * (0.5 + 0.5 * strength), w.vwz * 0.3 + Math.sin(a) * sp,
          this.time, (isSand ? 0.46 : 0.55) + 0.36 * Math.random(), Math.random(),
          isSand ? 0.11 + 0.12 * Math.random() : 0.028 + 0.042 * Math.random(),
          isSand as 0 | 1, isSand ? 0.48 : 0.90
        );
      }
    }
  }

  emitForCar(car: Vehicle, dt: number, rateScale = 1.0) {
    if (car.air || dt <= 0) return;
    let a = this.acc.get(car);
    if (!a) {
      a = [0, 0, 0, 0];
      this.acc.set(car, a);
    }
    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    const drift = clamp(Math.abs(car.driftAngle) / 0.45, 0, 1.3);
    const wheelR = car.cfg.wheelRadius;

    for (let k = 0; k < 4; k++) {
      const w = car.wheels[k];
      const rear = !w.front;
      const spd = Math.hypot(w.vwx, w.vwz);
      const slipSpd = Math.hypot(w.vlat, Math.abs(w.omega) * wheelR - spd);
      const energy = clamp(spd / 24, 0, 1.4) * 0.45 + clamp(slipSpd / 12, 0, 1.45) * (rear ? 1.0 : 0.55);
      if (energy < 0.20) continue;

      const side = w.left ? 1 : -1;
      const outX = cy * side;
      const outZ = -sy * side;

      const rate = (rear ? 52 : 24) * energy * (1 + 0.55 * drift) * rateScale;
      a[k] += rate * dt;
      let n = Math.floor(a[k]);
      a[k] -= n;
      n = Math.min(n, 18);

      for (let i = 0; i < n; i++) {
        const f = (i + Math.random()) / Math.max(1, n);
        const birth = this.time - dt * (1 - f);
        const isSand = i % 3 === 0 ? 1 : 0;
        const px = w.cx - sy * (0.14 + 0.24 * Math.random()) + outX * (0.04 + 0.16 * Math.random());
        const pz = w.cz - cy * (0.14 + 0.24 * Math.random()) + outZ * (0.04 + 0.16 * Math.random());
        const py = w.roadY + 0.04 + 0.15 * Math.random();
        const back = (3.6 + 9.2 * Math.random()) * clamp(energy, 0.35, 1.5);
        const lat = (0.6 + 3.2 * Math.random()) * (1 + 0.75 * drift);
        const up = (1.6 + 4.4 * Math.random()) * (0.6 + 0.5 * energy);
        this.emit(
          px, py, pz,
          w.vwx * 0.28 - sy * back + outX * lat + (Math.random() - 0.5) * 1.2,
          isSand ? up * 0.65 : up,
          w.vwz * 0.28 - cy * back + outZ * lat + (Math.random() - 0.5) * 1.2,
          birth,
          (isSand ? 0.38 : 0.42) + 0.38 * Math.random(),
          Math.random(),
          isSand ? 0.11 + 0.12 * Math.random() : 0.025 + 0.040 * Math.random(),
          isSand as 0 | 1,
          isSand ? 0.44 + 0.22 * Math.random() : 0.88
        );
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
