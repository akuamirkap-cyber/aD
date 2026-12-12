import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import type { SmokeSystem } from "./smoke";

export type PostVisualMode = "default" | "comp_zip" | "rec_zip";

/**
 * Pass 1: renders the opaque world into an MSAA HDR target that also exposes a depth texture,
 * renders the smoke into its own (scaled) RT using that depth for soft-particle intersection,
 * adds depth-based directional sun-inscattering & valley mist in HDR space before bloom, and
 * composites smoke over scene (premultiplied).
 */
class SceneSmokePass extends Pass {
  sceneRT: THREE.WebGLRenderTarget;
  smokeRT: THREE.WebGLRenderTarget;
  smokeScale = 0.7;
  private fsQuad: FullScreenQuad;
  private mat: THREE.ShaderMaterial;
  private w = 2;
  private h = 2;
  ps1W = 427;
  ps1H = 240;
  ps1Mode = false;
  msaa = 4;
  private _c = new THREE.Color();
  private _invProj = new THREE.Matrix4();

  constructor(
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private smoke: SmokeSystem
  ) {
    super();
    this.needsSwap = false;
    this.sceneRT = this.makeSceneRT(2, 2);
    this.smokeRT = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        tScene: { value: null },
        tSmoke: { value: null },
        tDepth: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(-0.4, 0.28, -0.87).normalize() },
        uFogColor: { value: new THREE.Color(0.95, 0.77, 0.60) },
        uSunFogColor: { value: new THREE.Color(1.0, 0.70, 0.34) },
        uHazeStrength: { value: 1.1 },
        uSmokeSculpted: { value: 1.0 },
        uSmokeVape: { value: 1.0 },
        uSmokeDust: { value: 0.0 },
        uSmokeSun2D: { value: new THREE.Vector2(0.0, 1.0) },
        uPs1Mode: { value: 0.0 },
        uRecZipMode: { value: 0.0 },
        uSunUv: { value: new THREE.Vector2(0.5, 0.5) },
        uRayAmt: { value: 0.0 },
      },
      vertexShader: /* glsl */ `out vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        in vec2 vUv;
        layout(location = 0) out vec4 fragColor;
        uniform sampler2D tScene;
        uniform sampler2D tSmoke;
        uniform sampler2D tDepth;
        uniform mat4 uInvProj;
        uniform mat4 uCamWorld;
        uniform vec3 uCamPos;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform vec3 uSunFogColor;
        uniform float uHazeStrength;
        uniform float uSmokeSculpted;
        uniform float uSmokeVape;
        uniform float uSmokeDust;
        uniform vec2 uSmokeSun2D;
        uniform float uPs1Mode;
        uniform float uRecZipMode;
        uniform vec2 uSunUv;
        uniform float uRayAmt;
        vec3 sanitizeHdr(vec3 c, float hi) {
          bvec3 bad = bvec3(isnan(c.x) || isinf(c.x), isnan(c.y) || isinf(c.y), isnan(c.z) || isinf(c.z));
          return clamp(mix(c, vec3(0.0), vec3(bad)), vec3(0.0), vec3(hi));
        }
        void main() {
          vec4 s = textureLod(tScene, vUv, 0.0);
          s.rgb = sanitizeHdr(s.rgb, 64.0);
          float d = clamp(textureLod(tDepth, vUv, 0.0).x, 0.0, 1.0);

          // True HDR depth-reconstructed atmospheric sun in-scattering + valley mist
          if (d < 0.99999 && (uHazeStrength > 0.001 || uPs1Mode > 0.5)) {
            vec4 clip = vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
            vec4 viewP = uInvProj * clip;
            viewP /= max(viewP.w, 1e-5);
            vec3 worldP = (uCamWorld * vec4(viewP.xyz, 1.0)).xyz;
            vec3 rel = worldP - uCamPos;
            float dist = length(rel);
            vec3 ray = rel / max(dist, 1e-4);

            float sunAlign = max(dot(ray, uSunDir), 0.0);
            float mieWide = sunAlign > 1e-4 ? pow(sunAlign, 3.2) : 0.0;
            float mieTight = sunAlign > 1e-4 ? pow(sunAlign, 12.0) : 0.0;

            float ps1FogBoost = mix(1.0, 1.55, uPs1Mode);
            float fogStart = mix(55.0, 24.0, uPs1Mode);
            float heightAtt = exp(-max(0.0, worldP.y - 3.0) * 0.0085);
            float distScatter = 1.0 - exp(-max(0.0, dist - fogStart) * 0.00105 * max(uHazeStrength, 0.55) * ps1FogBoost);
            float valleyMist = (1.0 - exp(-max(0.0, dist - 22.0) * 0.00155 * max(uHazeStrength, 0.55) * ps1FogBoost)) * heightAtt * 0.28;

            vec3 scatterCol = mix(uFogColor, uSunFogColor * 1.12, clamp(0.10 + 0.78 * mieWide, 0.0, 0.88));
            float hazeAmt = clamp(distScatter * (0.28 + 0.42 * mieWide + 0.22 * mieTight) + valleyMist * (0.40 + 0.50 * mieWide), 0.0, mix(0.68, 0.78, uPs1Mode));
            s.rgb = mix(s.rgb, scatterCol, hazeAmt);
            s.rgb += uSunFogColor * (0.12 * mieTight * distScatter * uHazeStrength * (1.0 - 0.55 * uPs1Mode));
          }

          // Exact linear-HDR light shafts & warm atmospheric lift (uniform-control-flow textureLod, zero break)
          if (uRecZipMode > 0.5 && uPs1Mode < 0.5) {
            if (uRayAmt > 0.001) {
              float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
              vec2 toSun = clamp(uSunUv, vec2(-2.0), vec2(3.0)) - vUv;
              float toLen = length(toSun);
              vec2 dir = toLen > 1e-5 ? toSun / toLen : vec2(0.0);
              vec2 delta = dir * (min(toLen, 1.25) * 0.92 / 24.0);
              vec2 p = vUv + delta * jitter;
              float illum = 0.0;
              float decay = 1.0;
              for (int i = 0; i < 24; i++) {
                float inBounds = step(0.001, p.x) * step(p.x, 0.999) * step(0.001, p.y) * step(p.y, 0.999);
                vec2 sp = clamp(p, 0.001, 0.999);
                vec3 smp = sanitizeHdr(textureLod(tScene, sp, 0.0).rgb, 16.0);
                float edgeFade = smoothstep(0.0, 0.04, min(min(sp.x, 1.0 - sp.x), min(sp.y, 1.0 - sp.y)));
                illum += smoothstep(1.0, 2.6, dot(smp, vec3(0.3, 0.5, 0.2))) * decay * edgeFade * inBounds;
                decay *= 0.95;
                p += delta;
              }
              s.rgb += vec3(1.0, 0.70, 0.40) * illum * clamp(uRayAmt, 0.0, 1.0) * 0.11;
            }
            s.rgb = s.rgb * vec3(1.04, 1.0, 0.94) + vec3(0.012, 0.010, 0.010);
          }

          vec4 sm = textureLod(tSmoke, vUv, 0.0);
          sm.rgb = sanitizeHdr(sm.rgb, 16.0);
          sm.a = clamp(isnan(sm.a) || isinf(sm.a) ? 0.0 : sm.a, 0.0, 1.0);
          float a = sm.a;
          if (uSmokeSculpted > 0.5) {
            if (a > 0.004) {
              float aUp1 = clamp(textureLod(tSmoke, clamp(vUv + uSmokeSun2D * 0.020, 0.0, 1.0), 0.0).a, 0.0, 1.0);
              float aUp2 = clamp(textureLod(tSmoke, clamp(vUv + uSmokeSun2D * 0.048, 0.0, 1.0), 0.0).a, 0.0, 1.0);
              float aAbove = clamp(aUp1 * 0.58 + aUp2 * 0.42, 0.0, 1.0);
              float belly = smoothstep(0.22, 0.95, aAbove) * smoothstep(0.12, 0.78, a);
              float crest = smoothstep(0.05, 0.50, a) * (1.0 - smoothstep(0.08, 0.60, aUp1));
              vec3 bellyTint = mix(vec3(0.76, 0.80, 0.87), vec3(0.74, 0.62, 0.50), uSmokeDust);
              vec3 crestTint = mix(vec3(1.07, 1.07, 1.08), vec3(1.09, 1.03, 0.94), uSmokeDust);
              sm.rgb *= mix(vec3(1.0), bellyTint, belly * 0.34);
              sm.rgb *= mix(vec3(1.0), crestTint, crest * 0.36);
            }
            if (d < 0.9995 && vUv.y < 0.72) {
              float aCast =
                clamp(textureLod(tSmoke, clamp(vUv + vec2(0.0, 0.015), 0.0, 1.0), 0.0).a, 0.0, 1.0) * 0.60 +
                clamp(textureLod(tSmoke, clamp(vUv + vec2(0.0, 0.034), 0.0, 1.0), 0.0).a, 0.0, 1.0) * 0.40;
              float castSh = smoothstep(0.30, 0.90, aCast) * (1.0 - smoothstep(0.16, 0.78, a)) * 0.22;
              s.rgb *= (1.0 - castSh);
            }
            float vapeSoft = clamp(uSmokeVape, 0.0, 1.0);
            float vapeHeavy = clamp(uSmokeVape - 1.0, 0.0, 1.0);
            float knee = mix(0.48, 0.44, vapeSoft) + 0.10 * vapeHeavy;
            float cap = mix(0.89, 0.87, vapeSoft) + 0.07 * vapeHeavy;
            float a2 = a < knee ? a : knee + (cap - knee) * (1.0 - exp(-(a - knee) / (cap - knee)));
            sm *= a > 1e-4 ? a2 / a : 1.0;
          } else {
            float knee = 0.25;
            float cap = 0.56;
            float a2 = a < knee ? a : knee + (cap - knee) * (1.0 - exp(-(a - knee) / (cap - knee)));
            sm *= a > 1e-4 ? a2 / a : 1.0;
          }
          vec3 outCol = sanitizeHdr(s.rgb * (1.0 - clamp(sm.a, 0.0, 1.0)) + sm.rgb, 64.0);
          fragColor = vec4(outCol, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.smokeRT.texture.generateMipmaps = false;
    this.fsQuad = new FullScreenQuad(this.mat);
  }

  private makeSceneRT(w: number, h: number) {
    const rw = this.ps1Mode ? this.ps1W : w;
    const rh = this.ps1Mode ? this.ps1H : h;
    const filter = this.ps1Mode ? THREE.NearestFilter : THREE.LinearFilter;
    const depth = new THREE.DepthTexture(rw, rh);
    depth.type = THREE.UnsignedIntType;
    const rt = new THREE.WebGLRenderTarget(rw, rh, {
      type: THREE.HalfFloatType,
      samples: this.ps1Mode ? 0 : this.msaa,
      minFilter: filter,
      magFilter: filter,
      generateMipmaps: false,
    });
    rt.depthTexture = depth;
    return rt;
  }

  setAtmosphere(sunDir: THREE.Vector3, fogColor: THREE.Color, sunFogColor: THREE.Color, hazeStrength: number) {
    this.mat.uniforms.uSunDir.value.copy(sunDir);
    this.mat.uniforms.uFogColor.value.copy(fogColor);
    this.mat.uniforms.uSunFogColor.value.copy(sunFogColor);
    this.mat.uniforms.uHazeStrength.value = hazeStrength;
  }

  setSize(w: number, h: number) {
    this.w = Math.max(2, Math.floor(w));
    this.h = Math.max(2, Math.floor(h));
    const aspect = this.w / Math.max(1, this.h);
    this.ps1H = 240;
    this.ps1W = Math.max(240, Math.round(this.ps1H * aspect));
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.sceneRT = this.makeSceneRT(this.w, this.h);
    this.applySmokeSize();
  }

  setMsaa(samples: number) {
    this.msaa = samples;
    this.setSize(this.w, this.h);
  }

  setSmokeScale(s: number) {
    this.smokeScale = s;
    this.applySmokeSize();
  }

  setPs1Mode(on: boolean) {
    this.ps1Mode = on;
    this.mat.uniforms.uPs1Mode.value = on ? 1.0 : 0.0;
    this.setSize(this.w, this.h);
  }

  setRecZipMode(on: boolean) {
    this.mat.uniforms.uRecZipMode.value = on ? 1.0 : 0.0;
  }

  setSunRays(u: number, v: number, amt: number) {
    (this.mat.uniforms.uSunUv.value as THREE.Vector2).set(u, v);
    this.mat.uniforms.uRayAmt.value = amt;
  }

  private applySmokeSize() {
    const filter = this.ps1Mode ? THREE.NearestFilter : THREE.LinearFilter;
    if (this.smokeRT.texture.minFilter !== filter || this.smokeRT.texture.magFilter !== filter) {
      this.smokeRT.texture.minFilter = filter;
      this.smokeRT.texture.magFilter = filter;
      this.smokeRT.texture.needsUpdate = true;
    }
    if (this.ps1Mode) {
      this.smokeRT.setSize(this.ps1W, this.ps1H);
    } else {
      this.smokeRT.setSize(Math.max(2, Math.floor(this.w * this.smokeScale)), Math.max(2, Math.floor(this.h * this.smokeScale)));
    }
  }

  render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    this.smoke.prepare(this.camera, this.sceneRT.depthTexture as THREE.Texture, this.smokeRT.width, this.smokeRT.height);
    renderer.setRenderTarget(this.smokeRT);
    renderer.getClearColor(this._c);
    const ca = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(this.smoke.scene, this.camera);
    renderer.setClearColor(this._c, ca);

    this._invProj.copy(this.camera.projectionMatrixInverse);
    this.mat.uniforms.uInvProj.value.copy(this._invProj);
    this.mat.uniforms.uCamWorld.value.copy(this.camera.matrixWorld);
    this.mat.uniforms.uCamPos.value.copy(this.camera.position);
    this.mat.uniforms.tScene.value = this.sceneRT.texture;
    this.mat.uniforms.tSmoke.value = this.smokeRT.texture;
    this.mat.uniforms.tDepth.value = this.sceneRT.depthTexture;
    this.mat.uniforms.uSmokeSculpted.value = this.smoke.shaderMode === "classic" ? 0.0 : 1.0;
    this.mat.uniforms.uSmokeVape.value =
      this.smoke.shaderMode === "vape_fluid" ? 1.0 : this.smoke.shaderMode === "vape_fluid_v2" ? 2.0 : 0.0;
    this.mat.uniforms.uSmokeDust.value =
      this.smoke.style === "dust"
        ? 1.0
        : this.smoke.style === "snow"
          ? 0.35
          : this.smoke.style === "spray"
            ? this.smoke.gravel
              ? 0.42
              : 0.04
            : 0.0;
    const ce = this.camera.matrixWorld.elements;
    const sun = this.mat.uniforms.uSunDir.value as THREE.Vector3;
    const s2x = sun.x * ce[0] + sun.y * ce[1] + sun.z * ce[2];
    const s2y = Math.max(0.55, sun.x * ce[4] + sun.y * ce[5] + sun.z * ce[6]);
    const s2l = Math.hypot(s2x, s2y) || 1;
    (this.mat.uniforms.uSmokeSun2D.value as THREE.Vector2).set((s2x / s2l) * 0.65, s2y / s2l);
    renderer.setRenderTarget(this.renderToScreen ? null : read);
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.smokeRT.dispose();
    this.mat.dispose();
    this.fsQuad.dispose();
  }
}

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uFade: { value: 0 },
    uVignette: { value: 0.34 },
    uSpeedBlur: { value: 0 },
    uPanBlur: { value: new THREE.Vector2() },
    uPanMask: { value: new THREE.Vector2(0.2, 0.2) },
    uPanCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uSunScreen: { value: new THREE.Vector3(0.5, 0.5, 0) },
    uSaturation: { value: 1.24 },
    uSunTint: { value: new THREE.Color(1.0, 0.72, 0.40) },
    uShadowTint: { value: new THREE.Vector3(0.94, 0.96, 1.08) },
    uHighlightTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
    uContrast: { value: 0.24 },
    uSunVeil: { value: 1.0 },
    uPs1Mode: { value: 0.0 },
    uPs1Grid: { value: new THREE.Vector2(427, 240) },
    uZipGradeMode: { value: 0.0 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uFade;
    uniform float uVignette;
    uniform float uSpeedBlur;
    uniform vec2 uPanBlur;
    uniform vec2 uPanMask;
    uniform vec2 uPanCenter;
    uniform vec3 uSunScreen;
    uniform float uSaturation;
    uniform vec3 uSunTint;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uContrast;
    uniform float uSunVeil;
    uniform float uPs1Mode;
    uniform vec2 uPs1Grid;
    uniform float uZipGradeMode;
    varying vec2 vUv;
    float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p + 19.19); return fract(p.x * p.y); }
    float ps1Bayer(vec2 p) {
      float x = mod(floor(p.x), 4.0);
      float y = mod(floor(p.y), 4.0);
      float x0 = mod(x, 2.0);
      float y0 = mod(y, 2.0);
      float x1 = floor(x * 0.5);
      float y1 = floor(y * 0.5);
      float m0 = 2.0 * mod(x0 + y0, 2.0) + y0;
      float m1 = 2.0 * mod(x1 + y1, 2.0) + y1;
      float b = (4.0 * m0 + m1 + 0.5) / 16.0 - 0.5;
      return b;
    }
    void main() {
      vec2 baseUv = uPs1Mode > 0.5 ? (floor(vUv * uPs1Grid) + 0.5) / uPs1Grid : vUv;
      vec2 c = baseUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = uPs1Mode > 0.5 ? vec2(0.0) : c * (0.0005 + 0.0020 * r2);
      vec3 col;
      // motion blur vector
      float edge = smoothstep(0.012, 0.3, r2);
      vec2 bl = c * (uSpeedBlur * edge * 0.072);
      vec2 pd = (baseUv - clamp(uPanCenter, vec2(0.0), vec2(1.0))) / max(uPanMask, vec2(0.001));
      bl += uPanBlur * smoothstep(1.0, 2.4, length(pd));
      if (length(bl) > 0.16) bl = normalize(bl) * 0.16;
      if (uPs1Mode < 0.5 && dot(bl, bl) > 2e-7) {
        float jit = hash(baseUv * 917.0 + fract(uTime) * 31.7);
        col = vec3(0.0);
        for (int i = 0; i < 9; i++) {
          vec2 uvTap = clamp(baseUv + bl * ((float(i) + jit) / 9.0 - 0.5), vec2(0.0005), vec2(0.9995));
          col += max(texture2D(tDiffuse, uvTap).rgb, vec3(0.0));
        }
        col /= 9.0;
      } else {
        col.r = max(texture2D(tDiffuse, clamp(baseUv + off, vec2(0.0005), vec2(0.9995))).r, 0.0);
        col.g = max(texture2D(tDiffuse, baseUv).g, 0.0);
        col.b = max(texture2D(tDiffuse, clamp(baseUv - off, vec2(0.0005), vec2(0.9995))).b, 0.0);
      }

      if (uZipGradeMode > 1.5) {
        // Recreation Zip exact post vignette (0.22) + clean 1.06 saturation (HDR shafts & lift already ran before OutputPass)
        float vRec = smoothstep(1.0, 0.35, length((baseUv - 0.5) * vec2(1.15, 1.0)));
        col *= mix(1.0 - 0.22, 1.0, vRec);
        float lRec = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = max(vec3(0.0), mix(vec3(lRec), col, uSaturation));
      } else if (uZipGradeMode > 0.5) {
        // Composition Zip exact post grade: saturate(1.13) contrast(1.06) + subtle top-white / bottom-cool soft-light wash
        float lComp = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = max(vec3(0.0), mix(vec3(lComp), col, uSaturation));
        col = clamp((col - 0.5) * 1.06 + 0.5, 0.0, 1.0);
        float gy = clamp(1.0 - baseUv.y, 0.0, 1.0);
        vec3 washSrc = mix(vec3(1.0), vec3(0.157, 0.282, 0.431), gy);
        float washAlpha = mix(0.14, 0.18, gy);
        vec3 sl = mix(2.0 * col * washSrc + col * col * (1.0 - 2.0 * washSrc), sqrt(max(col, vec3(1e-4))) * (2.0 * washSrc - 1.0) + 2.0 * col * (1.0 - washSrc), step(0.5, washSrc));
        col = mix(col, clamp(sl, 0.0, 1.0), washAlpha);
      } else {
        // Painterly Art-of-Rally color grade: rich vibrance + style split-toning
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float satTarget = uPs1Mode > 0.5 ? mix(uSaturation, 0.94, 0.45) : uSaturation;
        float satBoost = mix(satTarget, satTarget + 0.14, (1.0 - clamp(max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b)), 0.0, 1.0)) * 0.50);
        col = max(vec3(0.0), mix(vec3(l), col, satBoost));
        col = mix(col, col * uShadowTint, smoothstep(0.45, 0.0, l) * 0.58);
        col = mix(col, col * uHighlightTint, smoothstep(0.42, 1.0, l) * 0.55);
        col = clamp(col, vec3(0.0), vec3(1.0));
        col = col * col * (3.0 - 2.0 * col) * uContrast + col * (1.0 - uContrast);

        // Delicate solar lens kiss when looking directly into the sun
        float sd = distance(baseUv, uSunScreen.xy);
        col += uSunTint * uSunScreen.z * uSunVeil * (0.045 * exp(-sd * 3.0) + 0.020 * exp(-sd * 1.1)) * (1.0 - 0.75 * uPs1Mode);
      }

      if (uPs1Mode > 0.5) {
        col = pow(clamp(col, vec3(1e-5), vec3(1.0)), vec3(1.06));
        float lumPs1 = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, col * vec3(0.91, 0.96, 1.04), smoothstep(0.55, 0.05, lumPs1) * 0.35);
        float bayer = ps1Bayer(floor(vUv * uPs1Grid));
        col = floor(clamp(col + bayer / 31.0, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
        float scan = mix(0.92, 1.0, 0.5 + 0.5 * cos(vUv.y * uPs1Grid.y * 6.2831853));
        float crtVig = 1.0 - smoothstep(0.26, 0.72, r2) * 0.24;
        col *= scan * crtVig;
      } else {
        col += (hash(vUv * 1400.0 + fract(uTime) * 91.7) - 0.5) * 0.010;
      }

      col = clamp(col * uFade, vec3(0.0), vec3(1.0));
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export interface PostQuality {
  smokeScale: number;
  bloom: number;
  msaa: number;
}

export class PostPipeline {
  composer: EffectComposer;
  private scenePass: SceneSmokePass;
  private bloom: UnrealBloomPass;
  private baseBloom = 0.14;
  private nightOn = false;
  private ps1On = false;
  private visualMode: PostVisualMode = "default";
  private grade: ShaderPass;
  private fade = 0;
  private time = 0;
  private fadeTarget = 1;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    smoke: SmokeSystem
  ) {
    this.composer = new EffectComposer(renderer);
    this.composer.renderTarget1.texture.generateMipmaps = false;
    this.composer.renderTarget2.texture.generateMipmaps = false;
    this.scenePass = new SceneSmokePass(scene, camera, smoke);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.14, 0.50, 2.25);
    this.grade = new ShaderPass(GRADE_SHADER);
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.grade);
  }

  setAtmosphere(
    sunDir: THREE.Vector3,
    fogColor: THREE.Color,
    sunFogColor: THREE.Color,
    hazeStrength: number,
    saturation: number,
    grade?: { shadowTint: [number, number, number]; highlightTint: [number, number, number]; contrast: number; sunVeil: number }
  ) {
    this.scenePass.setAtmosphere(sunDir, fogColor, sunFogColor, hazeStrength);
    this.grade.uniforms.uSaturation.value = saturation;
    this.grade.uniforms.uSunTint.value.copy(sunFogColor);
    if (grade) {
      this.grade.uniforms.uShadowTint.value.set(grade.shadowTint[0], grade.shadowTint[1], grade.shadowTint[2]);
      this.grade.uniforms.uHighlightTint.value.set(grade.highlightTint[0], grade.highlightTint[1], grade.highlightTint[2]);
      this.grade.uniforms.uContrast.value = grade.contrast;
      this.grade.uniforms.uSunVeil.value = grade.sunVeil;
    }
  }

  setSize(w: number, h: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    const bw = Math.floor(w * pixelRatio);
    const bh = Math.floor(h * pixelRatio);
    this.scenePass.setSize(bw, bh);
    this.grade.uniforms.uPs1Grid.value.set(this.scenePass.ps1W, this.scenePass.ps1H);
  }

  setQuality(q: PostQuality, w: number, h: number, pixelRatio: number) {
    this.scenePass.msaa = q.msaa;
    this.scenePass.smokeScale = q.smokeScale;
    this.baseBloom = q.bloom;
    this.applyBloom();
    this.setSize(w, h, pixelRatio);
  }

  setNight(on: boolean) {
    this.nightOn = on;
    this.applyBloom();
  }

  setPs1Mode(on: boolean) {
    if (this.ps1On === on) return;
    this.ps1On = on;
    this.scenePass.setPs1Mode(on);
    this.grade.uniforms.uPs1Mode.value = on ? 1.0 : 0.0;
    this.grade.uniforms.uPs1Grid.value.set(this.scenePass.ps1W, this.scenePass.ps1H);
    this.applyBloom();
  }

  setVisualMode(mode: PostVisualMode) {
    if (this.visualMode === mode) return;
    this.visualMode = mode;
    this.scenePass.setRecZipMode(mode === "rec_zip");
    this.grade.uniforms.uZipGradeMode.value = mode === "rec_zip" ? 2.0 : mode === "comp_zip" ? 1.0 : 0.0;
    this.applyBloom();
  }

  setSunRays(u: number, v: number, amt: number) {
    this.scenePass.setSunRays(u, v, amt);
  }

  private applyBloom() {
    if (this.ps1On || (this.visualMode === "rec_zip" && !this.nightOn)) {
      this.bloom.enabled = false;
      return;
    }
    if (this.nightOn) {
      this.bloom.threshold = 1.38;
      this.bloom.radius = 0.46;
      this.bloom.strength = this.baseBloom > 0 ? Math.max(0.24, this.baseBloom * 1.35) : 0.16;
      this.bloom.enabled = true;
    } else if (this.visualMode === "comp_zip") {
      this.bloom.threshold = 1.85;
      this.bloom.radius = 0.42;
      this.bloom.strength = this.baseBloom > 0 ? Math.min(0.11, this.baseBloom * 0.75) : 0;
      this.bloom.enabled = this.baseBloom > 0;
    } else {
      this.bloom.threshold = 2.25;
      this.bloom.radius = 0.50;
      this.bloom.strength = this.baseBloom;
      this.bloom.enabled = this.baseBloom > 0;
    }
  }

  restartFade() {
    this.fade = 0;
  }

  finishFade() {
    this.fade = 1;
  }

  /** 0..1: radial motion blur strength (speed on the driving cameras) */
  setSpeedBlur(k: number) {
    this.grade.uniforms.uSpeedBlur.value = k;
  }

  setPanBlur(blur: THREE.Vector2, mask: THREE.Vector2, center: THREE.Vector2) {
    this.grade.uniforms.uPanBlur.value.copy(blur);
    this.grade.uniforms.uPanMask.value.copy(mask);
    this.grade.uniforms.uPanCenter.value.copy(center);
  }

  setSunScreen(x: number, y: number, k: number) {
    this.grade.uniforms.uSunScreen.value.set(x, y, k);
  }

  render(dt: number) {
    this.time += dt;
    this.fade += (this.fadeTarget - this.fade) * Math.min(1, dt * 1.6);
    this.grade.uniforms.uTime.value = this.time;
    this.grade.uniforms.uFade.value = Math.min(1, this.fade * 1.15);
    this.composer.render(dt);
  }

  dispose() {
    this.scenePass.dispose();
    this.composer.dispose();
  }
}
