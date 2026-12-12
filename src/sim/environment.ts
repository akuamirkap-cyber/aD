import * as THREE from "three";
import { Atmosphere, HdriMode, STAGES, ZipVisualVersion } from "./theme";

export type EffectiveHdriMode = Exclude<HdriMode, "auto">;

let ATMOS: Atmosphere = STAGES.apex.atmosphere;

export const SUN_FOG_COLOR = new THREE.Color(1.0, 0.76, 0.44);
export const HORIZON_COLOR = new THREE.Color(0.80, 0.90, 0.99);
export const ATMOS_STATE = {
  hazeStrength: 0.72,
  saturation: 1.24,
};

/** Select the stage atmosphere. Mutates the shared constants in place; call before building the scene. */
export function applyAtmosphere(a: Atmosphere) {
  ATMOS = a;
  const el = THREE.MathUtils.degToRad(a.sunElevation);
  const az = THREE.MathUtils.degToRad(a.sunAzimuth);
  SUN_DIR.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  SUN_COLOR.setRGB(a.sunColor[0], a.sunColor[1], a.sunColor[2]);
  FOG_COLOR.setRGB(a.fogColor[0], a.fogColor[1], a.fogColor[2]);
  if (a.sunFogColor) SUN_FOG_COLOR.setRGB(a.sunFogColor[0], a.sunFogColor[1], a.sunFogColor[2]);
  else SUN_FOG_COLOR.copy(SUN_COLOR).lerp(FOG_COLOR, 0.3);
  if (a.horizonColor) HORIZON_COLOR.setRGB(a.horizonColor[0], a.horizonColor[1], a.horizonColor[2]);
  else HORIZON_COLOR.copy(FOG_COLOR).multiplyScalar(1.05);
  ATMOS_STATE.hazeStrength = a.hazeStrength ?? 0.75;
  ATMOS_STATE.saturation = a.saturation ?? 1.22;
}

/** Shared atmosphere constants so sky, fog, mountains and smoke all agree. */
export const FOG_COLOR = new THREE.Color(0.70, 0.84, 0.98);
const SUN_ELEVATION = THREE.MathUtils.degToRad(22);
const SUN_AZIMUTH = THREE.MathUtils.degToRad(205);

export const SUN_DIR = new THREE.Vector3(
  Math.cos(SUN_ELEVATION) * Math.sin(SUN_AZIMUTH),
  Math.sin(SUN_ELEVATION),
  Math.cos(SUN_ELEVATION) * Math.cos(SUN_AZIMUTH)
).normalize();

export const SUN_COLOR = new THREE.Color(1.0, 0.86, 0.66);

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uSunDir;
uniform float uSunDisc;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform float uTime;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform float uWarmth;
uniform float uCover;
uniform vec3 uSunFog;
uniform float uSkyMode;
uniform sampler2D tCompSky;
uniform float uHasCompSky;
uniform float uNightMix;
uniform float uVersionLegacy;

float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i=0;i<5;i++){ s += a*noise(p); p = p*2.05 + 7.3; a *= 0.5; } return s; }
float safePow(float b, float e){ return b > 1e-5 ? pow(b, e) : 0.0; }

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float sd = max(dot(d, uSunDir), 0.0);

  // Mode 1: Composition Zip HDRI panorama (sky.jpg)
  if (uSkyMode > 0.5 && uSkyMode < 1.5 && uHasCompSky > 0.5) {
    float az = atan(d.x, -d.z);
    float sunAz = atan(uSunDir.x, -uSunDir.z);
    float u = fract((az - sunAz) / 6.2831853 + 0.94);
    float v = clamp(asin(clamp(h, 0.0, 1.0)) / 1.5707963, 0.004, 0.996);
    vec3 texLin = texture2D(tCompSky, vec2(u, v)).rgb;
    float discK = clamp(uSunDisc / 30.0, 0.25, 1.0);
    vec3 compSky;
    if (uVersionLegacy < 0.5) {
      // Exact composition zip sky: base zenith-to-fog gradient + sky.jpg @ 0.86 + horizon wash + soft sun radial glow
      vec3 baseGrad = mix(uHorizon, vec3(0.2015, 0.4793, 0.8069), smoothstep(0.0, 0.55, max(h, 0.0)));
      compSky = mix(baseGrad, texLin, 0.86);
      float washTop = 0.05 * smoothstep(0.45, 0.95, max(h, 0.0));
      float washBot = (1.0 - smoothstep(0.0, 0.20, max(h, 0.0))) * 0.92;
      compSky = mix(compSky, vec3(1.0), washTop);
      compSky = mix(compSky, uHorizon, washBot);
      compSky += vec3(1.0, 0.94, 0.78) * (safePow(sd, 14.0) * 0.14 + safePow(sd, 96.0) * 0.28 + safePow(sd, 520.0) * 1.15 * discK) * (1.0 - 0.88 * uNightMix);
    } else {
      float lum = dot(texLin, vec3(0.2126, 0.7152, 0.0722));
      compSky = texLin * (1.06 + 0.42 * smoothstep(0.45, 0.95, lum) + 1.65 * smoothstep(0.88, 1.0, lum));
      compSky += vec3(1.0, 0.94, 0.82) * (safePow(sd, 64.0) * 0.45 + safePow(sd, 480.0) * 1.6 * discK) * (1.0 - 0.88 * uNightMix);
      vec3 compHor = mix(uHorizon, uSunFog * 1.04, safePow(sd, 2.2) * 0.40 * uWarmth);
      compSky = mix(compSky, compHor, (1.0 - smoothstep(0.0, 0.09, max(h, 0.0))) * 0.60);
    }
    compSky = mix(compSky, compSky * vec3(0.07, 0.12, 0.28) * 0.26, uNightMix);
    compSky = mix(compSky, uGround, smoothstep(0.0, -0.06, h));
    gl_FragColor = vec4(compSky, 1.0);
    return;
  }

  // Mode 2: Recreation Zip golden-hour HDRI sky & mauve/orange backlit clouds
  if (uSkyMode >= 1.5) {
    float y = clamp(h, 0.0, 1.0);
    vec3 zen = vec3(0.11, 0.24, 0.58);
    vec3 mid = vec3(0.30, 0.40, 0.66);
    vec3 horCool = vec3(0.62, 0.56, 0.60);
    vec3 horWarm = vec3(1.30, 0.78, 0.38);
    vec3 hor = mix(horCool, horWarm, sd * sd);
    float ty = sqrt(max(y, 1e-5));
    vec3 recSky = mix(hor, mid, smoothstep(0.0, 0.5, ty));
    recSky = mix(recSky, zen, smoothstep(0.4, 1.0, ty));
    if (h > 0.0) {
      vec2 cuv = d.xz / (h + 0.22) * 0.62 + vec2(uTime * 0.004, uTime * 0.0015);
      float c = fbm(cuv);
      float body = smoothstep(0.54, 0.66, c);
      float billow = fbm(cuv * 3.4 + 11.0);
      float dens = smoothstep(0.36, 0.60, body * 0.72 + billow * 0.42);
      float lit = fbm(cuv + uSunDir.xz * 0.22);
      float shade = clamp((c - lit) * 3.6 + 0.6, 0.0, 1.0);
      vec3 core = vec3(0.50, 0.42, 0.54);
      vec3 rim = mix(vec3(0.95, 0.78, 0.72), vec3(1.9, 1.15, 0.55), safePow(sd, 1.5));
      vec3 cc = mix(core, rim, shade);
      float fade = smoothstep(0.015, 0.16, h);
      recSky = mix(recSky, cc, dens * fade * 0.95);
    }
    float discK = clamp(uSunDisc / 30.0, 0.18, 1.0);
    float sunCoreMul = mix(30.0, 18.0, uVersionLegacy);
    recSky += vec3(1.0, 0.72, 0.40) * (safePow(sd, 1500.0) * sunCoreMul * discK + safePow(sd, 70.0) * 1.3 + safePow(sd, 9.0) * 0.4) * (1.0 - 0.88 * uNightMix);
    recSky = mix(recSky, recSky * vec3(0.05, 0.09, 0.22) * 0.24, uNightMix);
    vec3 zipGnd = mix(vec3(0.45, 0.42, 0.40), vec3(0.03, 0.04, 0.07), uNightMix);
    vec3 legGnd = mix(uGround, vec3(0.45, 0.42, 0.40), 0.45 * (1.0 - uNightMix));
    recSky = mix(recSky, mix(zipGnd, legGnd, uVersionLegacy), smoothstep(0.0, -0.06, h));
    gl_FragColor = vec4(recSky, 1.0);
    return;
  }

  // Mode 0: Default Simulation Procedural Sky
  vec3 zenith = uZenith;
  vec3 mid = uMid;
  float t = clamp(h, 0.0, 1.0);
  float horBand = 1.0 - smoothstep(0.0, 0.16, t);
  vec3 hor = mix(uHorizon, uSunFog * 1.04, safePow(sd, 2.2) * 0.68 * uWarmth);
  vec3 sky = mix(hor, mid, smoothstep(0.0, 0.11, t));
  sky = mix(sky, zenith, smoothstep(0.07, 0.38, t));

  vec3 warm = mix(vec3(1.0, 0.94, 0.84), uSunFog, clamp(uWarmth, 0.0, 1.0));
  sky += warm * (safePow(sd, 6.0) * 0.25 * uWarmth + safePow(sd, 20.0) * 0.50 * uWarmth + safePow(sd, 96.0) * 1.15 + safePow(sd, 320.0) * 2.2) * (0.45 + 0.55 * horBand);
  sky += vec3(1.0, 0.90, 0.72) * smoothstep(0.99945, 0.99985, sd) * uSunDisc;

  if (h > 0.0) {
    vec2 cp = d.xz / (h + 0.16) * 0.85 + vec2(uTime * 0.0035, uTime * 0.001);
    float c1 = fbm(cp * 1.25);
    float c2 = fbm(cp * 3.2 + 4.0);
    float cov = smoothstep(uCover, uCover + 0.30, c1) * smoothstep(0.02, 0.22, h);
    cov *= 0.55 + 0.45 * c2;
    float lit = smoothstep(uCover - 0.18, uCover + 0.28, c1);
    vec3 cloudShade = mix(vec3(0.56, 0.68, 0.88), uHorizon * 0.92, 0.25);
    vec3 cloudCol = mix(cloudShade, vec3(0.99, 0.98, 1.0), lit);
    cloudCol = mix(cloudCol, uSunFog * 1.08, safePow(sd, 5.0) * 0.58 * uWarmth);
    sky = mix(sky, cloudCol, clamp(cov * 0.76, 0.0, 0.80));
    float ci = fbm(vec2(cp.x * 0.35 + cp.y * 1.9, cp.y * 0.5) * 2.0);
    sky += mix(vec3(0.96, 0.96, 1.0), uSunFog, 0.25 * (sd * sd)) * smoothstep(0.56, 0.86, ci) * 0.08 * smoothstep(0.08, 0.5, h);
  }
  sky = mix(sky, uGround, smoothstep(0.0, -0.05, h));
  gl_FragColor = vec4(sky, 1.0);
}`;

function modeToFloat(m: EffectiveHdriMode): number {
  return m === "composition" ? 1.0 : m === "recreation" ? 2.0 : 0.0;
}

function makeSkyMaterial(
  disc: number,
  ground: THREE.Color,
  horizon: THREE.Color,
  skyMode: EffectiveHdriMode,
  compSkyTex: THREE.Texture,
  hasCompSky: boolean,
  nightMix: number,
  versionLegacy: number,
) {
  return new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uSunDir: { value: SUN_DIR.clone() },
      uSunDisc: { value: disc },
      uHorizon: { value: horizon },
      uGround: { value: ground },
      uTime: { value: 0 },
      uZenith: { value: new THREE.Vector3(ATMOS.zenith[0], ATMOS.zenith[1], ATMOS.zenith[2]) },
      uMid: { value: new THREE.Vector3(ATMOS.mid[0], ATMOS.mid[1], ATMOS.mid[2]) },
      uWarmth: { value: ATMOS.warmth },
      uCover: { value: ATMOS.cloudCover },
      uSunFog: { value: SUN_FOG_COLOR.clone() },
      uSkyMode: { value: modeToFloat(skyMode) },
      tCompSky: { value: compSkyTex },
      uHasCompSky: { value: hasCompSky ? 1.0 : 0.0 },
      uNightMix: { value: nightMix },
      uVersionLegacy: { value: versionLegacy },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
}

export class Environment {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private dummySkyTex: THREE.DataTexture;
  private compSkyTex: THREE.Texture | null = null;
  private skyMode: EffectiveHdriMode = "procedural";
  private nightMix = 0;
  private versionLegacy = 0;
  private extent = 64;
  private mapSize = 4096;
  private rt: THREE.WebGLRenderTarget | null = null;
  private _r = new THREE.Vector3();
  private _u = new THREE.Vector3();
  private _c = new THREE.Vector3();
  private _worldUp = new THREE.Vector3(0, 1, 0);
  private geom: THREE.SphereGeometry;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    initialShadowSize = 4096,
    initialHdriMode: EffectiveHdriMode = "procedural",
    initialCompSkyTex: THREE.Texture | null = null,
    initialNightOn = false,
    initialVisualVersion: ZipVisualVersion = "zip",
  ) {
    this.mapSize = initialShadowSize;
    this.skyMode = initialHdriMode;
    this.compSkyTex = initialCompSkyTex;
    this.nightMix = initialNightOn ? 1 : 0;
    this.versionLegacy = initialVisualVersion === "legacy" ? 1 : 0;

    this.dummySkyTex = new THREE.DataTexture(new Uint8Array([120, 175, 235, 255]), 1, 1, THREE.RGBAFormat);
    this.dummySkyTex.colorSpace = THREE.SRGBColorSpace;
    this.dummySkyTex.needsUpdate = true;

    scene.fog = new THREE.FogExp2(FOG_COLOR.getHex(), ATMOS.fogDensity);
    scene.fog.color.copy(FOG_COLOR);

    this.hemi = new THREE.HemisphereLight(
      new THREE.Color(ATMOS.hemiSky[0], ATMOS.hemiSky[1], ATMOS.hemiSky[2]),
      new THREE.Color(ATMOS.hemiGround[0], ATMOS.hemiGround[1], ATMOS.hemiGround[2]),
      ATMOS.hemiIntensity,
    );
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(SUN_COLOR, ATMOS.sunIntensity);
    this.sun.castShadow = true;
    const sh = this.sun.shadow;
    sh.mapSize.set(this.mapSize, this.mapSize);
    sh.camera.left = -this.extent;
    sh.camera.right = this.extent;
    sh.camera.top = this.extent;
    sh.camera.bottom = -this.extent;
    sh.camera.near = 1;
    sh.camera.far = 420;
    sh.bias = -0.00022;
    sh.normalBias = 0.05;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.skyMat = makeSkyMaterial(
      30,
      FOG_COLOR.clone().multiplyScalar(0.95),
      HORIZON_COLOR.clone(),
      this.skyMode,
      this.compSkyTex ?? this.dummySkyTex,
      !!this.compSkyTex,
      this.nightMix,
      this.versionLegacy,
    );
    this.geom = new THREE.SphereGeometry(1, 48, 24);
    this.sky = new THREE.Mesh(this.geom, this.skyMat);
    this.sky.scale.setScalar(5000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    scene.add(this.sky);

    this.buildEnvironmentMap();
  }

  /** Bake the active sky (Procedural, Composition sky.jpg HDRI, or Recreation golden-hour HDRI) into a PMREM environment map for IBL / reflections. */
  private buildEnvironmentMap() {
    this.rt?.dispose();
    this.rt = null;
    const envScene = new THREE.Scene();
    const mat = makeSkyMaterial(
      9,
      new THREE.Color(0.32, 0.25, 0.22),
      HORIZON_COLOR.clone(),
      this.skyMode,
      this.compSkyTex ?? this.dummySkyTex,
      !!this.compSkyTex,
      this.nightMix,
      this.versionLegacy,
    );
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), mat);
    envScene.add(dome);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.rt = pmrem.fromScene(envScene, 0.0, 0.1, 200);
    this.scene.environment = this.rt.texture;
    this.scene.environmentIntensity = ATMOS.envIntensity;
    pmrem.dispose();
    dome.geometry.dispose();
    mat.dispose();
  }

  setVisualVersion(ver: ZipVisualVersion) {
    const next = ver === "legacy" ? 1 : 0;
    if (this.versionLegacy === next) return;
    this.versionLegacy = next;
    this.skyMat.uniforms.uVersionLegacy.value = next;
    this.buildEnvironmentMap();
  }

  setHdriMode(mode: EffectiveHdriMode, compSkyTex?: THREE.Texture | null, nightOn?: boolean) {
    if (compSkyTex !== undefined) this.compSkyTex = compSkyTex;
    if (nightOn !== undefined) this.nightMix = nightOn ? 1 : 0;
    this.skyMode = mode;

    const u = this.skyMat.uniforms;
    u.uSkyMode.value = modeToFloat(mode);
    u.tCompSky.value = this.compSkyTex ?? this.dummySkyTex;
    u.uHasCompSky.value = this.compSkyTex ? 1.0 : 0.0;
    u.uNightMix.value = this.nightMix;
    u.uVersionLegacy.value = this.versionLegacy;

    this.buildEnvironmentMap();
  }

  setShadowMapSize(size: number) {
    if (size === this.mapSize) return;
    this.mapSize = size;
    const sh = this.sun.shadow;
    sh.mapSize.set(size, size);
    if (sh.map) {
      sh.map.dispose();
      sh.map = null;
    }
  }

  /** Keep the shadow frustum centred on the action; snap to texel increments to avoid shimmering. */
  updateShadow(center: THREE.Vector3) {
    const L = SUN_DIR;
    this._r.crossVectors(this._worldUp, L).normalize();
    this._u.crossVectors(L, this._r).normalize();
    const texel = (2 * this.extent) / this.mapSize;
    const a = Math.round(center.dot(this._r) / texel) * texel;
    const b = Math.round(center.dot(this._u) / texel) * texel;
    const d = center.dot(L);
    this._c.set(0, 0, 0).addScaledVector(this._r, a).addScaledVector(this._u, b).addScaledVector(L, d);
    this.sun.target.position.copy(this._c);
    this.sun.position.copy(this._c).addScaledVector(L, 200);
    this.sun.target.updateMatrixWorld();
  }

  /** Update lighting, fog, sky shader uniforms and PMREM reflections live without rebuilding the stage. */
  applyAtmosphere(a: Atmosphere, nightOn?: boolean) {
    applyAtmosphere(a);
    if (nightOn !== undefined) this.nightMix = nightOn ? 1 : 0;
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.copy(FOG_COLOR);
      fog.density = a.fogDensity;
    }
    this.hemi.color.setRGB(a.hemiSky[0], a.hemiSky[1], a.hemiSky[2]);
    this.hemi.groundColor.setRGB(a.hemiGround[0], a.hemiGround[1], a.hemiGround[2]);
    this.hemi.intensity = a.hemiIntensity;
    this.sun.color.copy(SUN_COLOR);
    this.sun.intensity = a.sunIntensity;

    const u = this.skyMat.uniforms;
    u.uSunDir.value.copy(SUN_DIR);
    u.uHorizon.value.copy(HORIZON_COLOR);
    u.uGround.value.copy(FOG_COLOR).multiplyScalar(0.95);
    u.uZenith.value.set(a.zenith[0], a.zenith[1], a.zenith[2]);
    u.uMid.value.set(a.mid[0], a.mid[1], a.mid[2]);
    u.uWarmth.value = a.warmth;
    u.uCover.value = a.cloudCover;
    u.uSunFog.value.copy(SUN_FOG_COLOR);
    u.uNightMix.value = this.nightMix;

    this.buildEnvironmentMap();
  }

  update(camera: THREE.Camera, time: number) {
    this.sky.position.copy(camera.position);
    this.skyMat.uniforms.uTime.value = time;
  }

  dispose() {
    this.rt?.dispose();
    this.dummySkyTex.dispose();
    this.geom.dispose();
    this.skyMat.dispose();
  }
}
