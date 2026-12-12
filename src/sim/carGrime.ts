import * as THREE from "three";
import type { Vehicle } from "./vehicle";
import type { WeatherMode } from "./theme";
import { puddleAtWorld } from "./wet";
import { clamp } from "./math";

interface GrimeUniforms {
  uGrimeProgress: { value: number };
  uGrimeSnow: { value: number };
  uGrimeWet: { value: number };
  uGrimeColor: { value: THREE.Color };
  uGrimeSecondary: { value: THREE.Color };
  uGrimeWheelColor: { value: THREE.Color };
  uGrimeWheelSecondary: { value: THREE.Color };
  uGrimeRough: { value: number };
  uGrimeWheelRough: { value: number };
  uGrimeIsWheel: { value: number };
}

interface TrackedMat {
  mat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  baseRough: number;
  baseMetal: number;
  isWheel: boolean;
  localUniforms: GrimeUniforms;
}

const GRIME_VERT_VARS = /* glsl */ `
varying vec3 vGrimeLocalPos;
varying vec3 vGrimeLocalNorm;
`;

const GRIME_VERT_BODY = /* glsl */ `
vGrimeLocalPos = position;
vGrimeLocalNorm = normal;
`;

const GRIME_FRAG_VARS = /* glsl */ `
varying vec3 vGrimeLocalPos;
varying vec3 vGrimeLocalNorm;
uniform float uGrimeProgress;
uniform float uGrimeSnow;
uniform float uGrimeWet;
uniform vec3 uGrimeColor;
uniform vec3 uGrimeSecondary;
uniform vec3 uGrimeWheelColor;
uniform vec3 uGrimeWheelSecondary;
uniform float uGrimeRough;
uniform float uGrimeWheelRough;
uniform float uGrimeIsWheel;

float grimeHash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float grimeNoise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(grimeHash31(i + vec3(0.0, 0.0, 0.0)), grimeHash31(i + vec3(1.0, 0.0, 0.0)), f.x),
      mix(grimeHash31(i + vec3(0.0, 1.0, 0.0)), grimeHash31(i + vec3(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(grimeHash31(i + vec3(0.0, 0.0, 1.0)), grimeHash31(i + vec3(1.0, 0.0, 1.0)), f.x),
      mix(grimeHash31(i + vec3(0.0, 1.0, 1.0)), grimeHash31(i + vec3(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

float grimeFbm(vec3 p) {
  float v = 0.0;
  v += 0.56 * grimeNoise3D(p);
  v += 0.29 * grimeNoise3D(p * 2.13 + vec3(7.4, 2.1, 5.3));
  v += 0.15 * grimeNoise3D(p * 4.71 + vec3(1.9, 9.2, 3.8));
  return v;
}

float computeGrimeMask(out float secMix) {
  secMix = 0.0;
  if (uGrimeProgress <= 0.004) return 0.0;

  vec3 p = vGrimeLocalPos;
  vec3 n = normalize(vGrimeLocalNorm);
  float prog = clamp(uGrimeProgress, 0.0, 1.0);

  if (uGrimeIsWheel > 0.5) {
    // Wheel-local coordinates: hub center at (0,0,0), outer tire radius ~0.335 in YZ plane
    float rad = length(p.yz);
    float ang = atan(p.z, p.y);
    float cs = cos(ang);
    float sn = sin(ang);
    float sideFacing = abs(n.x);

    // Polar-warped sampling produces realistic centrifugal streaks & scattered droplets instead of flat paint
    vec3 polarP = vec3(p.x * 26.0, rad * 18.0, cs * 6.5 + sn * 6.5);
    float patchN = grimeFbm(polarP + vec3(2.3, 1.1, 4.7));
    float streakN = grimeFbm(vec3(p.x * 34.0, rad * 11.0, cs * 14.0 - sn * 14.0));
    float specks = grimeNoise3D(p * 68.0 + vec3(cs * 3.0, sn * 3.0, rad * 8.0));
    float fineSpecks = grimeNoise3D(p * 115.0);

    // 1. Alloy rim / spokes (rad < 0.215): stay clean metal with tiny sparse centrifugal specks only
    float rimMask = (1.0 - smoothstep(0.19, 0.23, rad))
      * smoothstep(0.76 - prog * 0.10, 0.92 - prog * 0.06, specks * 0.65 + streakN * 0.35)
      * 0.24;

    // 2. Tire sidewall (rad 0.215 .. 0.305): scattered radial flung streaks & splatter droplets, dark rubber stays dominant
    float swBand = smoothstep(0.20, 0.235, rad) * (1.0 - smoothstep(0.292, 0.315, rad)) * smoothstep(0.25, 0.72, sideFacing);
    float radialSplat = smoothstep(0.56 - prog * 0.16, 0.84 - prog * 0.10, streakN * 0.64 + patchN * 0.36);
    float dropletSplat = smoothstep(0.68 - prog * 0.14, 0.88 - prog * 0.08, specks * 0.6 + fineSpecks * 0.4);
    float sidewallMask = swBand * max(radialSplat * 0.44, dropletSplat * 0.50);

    // 3. Tire tread crown & shoulder (rad > 0.295): broken irregular patches & tread-groove packed slush/dust
    //    Dark tread blocks remain visible through broken texture so tires never look dipped in solid paint!
    float treadBand = smoothstep(0.285, 0.318, rad);
    float treadGroove = 0.38 + 0.62 * smoothstep(0.18, 0.78, 0.5 + 0.5 * sin(ang * 36.0 + sign(p.x) * 0.65));
    float treadBreakup = smoothstep(0.46 - prog * 0.20, 0.78 - prog * 0.14, patchN * 0.62 + specks * 0.38);
    float treadSplat = max(treadBreakup * treadGroove, smoothstep(0.64, 0.88, fineSpecks) * 0.65);
    float treadCap = uGrimeSnow > 0.5 ? 0.56 : 0.62;
    float treadMask = treadBand * clamp(treadSplat, 0.0, 1.0) * treadCap;

    float totalWheel = max(rimMask, max(sidewallMask, treadMask));
    // Damp wet-slush/mud color mix at outer edges and fine specks
    secMix = clamp(smoothstep(0.32, 0.78, streakN) * 0.65 + (1.0 - treadBreakup) * 0.35, 0.0, 1.0);
    return clamp(totalWheel * smoothstep(0.02, 0.36, prog), 0.0, 0.64);
  }

  // Swept 3D coordinates stretched slightly along Z so wheel roost forms aerodynamic streaks along body panels
  vec3 pStreak = vec3(p.x * 5.2, p.y * 6.0 - p.z * 1.4, p.z * 2.1);
  float fbmCoarse = grimeFbm(pStreak);
  float fbmSpray = grimeFbm(vec3(p.x * 13.5, p.y * 16.0 - p.z * 4.5, p.z * 5.0));
  float dots = grimeNoise3D(p * 28.0);

  float ax = abs(p.x);
  // 1. Lower skirt & wheel-arch roost band (follows curved body Y regardless of car silhouette)
  float lowerHeight = mix(0.24, 0.60, prog);
  float skirt = 1.0 - smoothstep(0.14, lowerHeight, p.y);
  // Extra spray plume behind front axle (+1.26) & rear axle (-1.29)
  float frontRoost = exp(-pow(max(0.0, 1.24 - p.z) * 0.92, 2.0)) * (1.0 - smoothstep(0.18, 0.64 + prog * 0.24, p.y)) * smoothstep(0.36, 0.72, ax);
  float rearRoost = exp(-pow(max(0.0, -1.25 - p.z) * 1.15, 2.0)) * (1.0 - smoothstep(0.20, 0.78 + prog * 0.26, p.y)) * smoothstep(0.30, 0.72, ax);

  // 2. Rear wake turbulence (coats curved rear bumper, diffuser, boot lip & hatch)
  float rearWake = smoothstep(-1.42, -2.02, p.z) * (1.0 - smoothstep(0.28, 0.96 + prog * 0.25, p.y)) * smoothstep(-0.15, 0.55, -n.z);

  // 3. Front lower chin & bumper spray
  float frontSpray = smoothstep(1.52, 2.16, p.z) * (1.0 - smoothstep(0.18, 0.54 + prog * 0.16, p.y)) * smoothstep(0.0, 0.6, n.z);

  float geoReach = clamp(max(max(skirt * 0.78, max(frontRoost, rearRoost)), max(rearWake * 0.95, frontSpray * 0.72)), 0.0, 1.0);

  // Combine aerodynamic spray reach with breakup + fine splatter droplets
  float spraySignal = geoReach * (0.58 + 0.52 * fbmCoarse) + fbmSpray * geoReach * 0.42 + smoothstep(0.70, 0.94, dots) * geoReach * 0.45;
  float threshold = mix(0.86, 0.34, prog);
  float mask = smoothstep(threshold, threshold + 0.26, spraySignal);

  // In Snow stages, cling fine frost / powder snow on upward ledges while keeping natural icy-slush breakup
  if (uGrimeSnow > 0.5) {
    float upFace = smoothstep(0.45, 0.88, n.y);
    float snowFrost = upFace * (0.45 * fbmCoarse + 0.40 * fbmSpray) * smoothstep(0.08, 0.85, prog);
    float fenderLip = smoothstep(0.50, 0.86, ax) * (1.0 - smoothstep(0.26, 0.72, p.y)) * (0.5 + 0.5 * fbmSpray);
    float snowMask = smoothstep(0.48 - prog * 0.20, 0.74 - prog * 0.14, max(snowFrost, fenderLip * prog));
    mask = max(mask, snowMask * 0.74);
    // Lower sill snow turns slightly icy-grey slush vs frost powder higher up
    secMix = clamp((1.0 - smoothstep(0.22, 0.56, p.y)) * 0.62 + fbmSpray * 0.38, 0.0, 1.0);
  } else {
    secMix = clamp(smoothstep(0.48, 0.88, fbmSpray) * 0.7 + smoothstep(0.68, 0.92, dots) * 0.4, 0.0, 1.0);
  }

  // Keep clean interior seats/dash/rollcage behind cabin un-caked when inside cockpit footprint
  float inCabin = step(0.44, p.y) * step(-0.78, p.z) * step(p.z, 0.55) * (1.0 - smoothstep(0.52, 0.70, ax)) * (1.0 - smoothstep(0.95, 1.24, p.y));
  mask *= (1.0 - inCabin * 0.90);

  float maxBodyMask = uGrimeSnow > 0.5 ? 0.80 : 0.88;
  return clamp(mask * smoothstep(0.015, 0.18, prog), 0.0, maxBodyMask);
}
`;

function injectGrimeShader(mat: THREE.MeshStandardMaterial, uniforms: GrimeUniforms, isWheel: boolean) {
  if (mat.userData.grimePatched) return;
  mat.userData.grimePatched = true;
  mat.userData.grimeUniforms = uniforms;

  const prevOnBeforeCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => "";

  mat.onBeforeCompile = (shader, renderer) => {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(mat, shader, renderer);
    }
    const u = (mat.userData.grimeUniforms as GrimeUniforms | undefined) ?? uniforms;
    u.uGrimeIsWheel.value = isWheel ? 1 : 0;

    shader.uniforms.uGrimeProgress = u.uGrimeProgress;
    shader.uniforms.uGrimeSnow = u.uGrimeSnow;
    shader.uniforms.uGrimeWet = u.uGrimeWet;
    shader.uniforms.uGrimeColor = u.uGrimeColor;
    shader.uniforms.uGrimeSecondary = u.uGrimeSecondary;
    shader.uniforms.uGrimeWheelColor = u.uGrimeWheelColor;
    shader.uniforms.uGrimeWheelSecondary = u.uGrimeWheelSecondary;
    shader.uniforms.uGrimeRough = u.uGrimeRough;
    shader.uniforms.uGrimeWheelRough = u.uGrimeWheelRough;
    shader.uniforms.uGrimeIsWheel = u.uGrimeIsWheel;

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${GRIME_VERT_VARS}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${GRIME_VERT_BODY}`);

    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${GRIME_FRAG_VARS}`)
      .replace(
        "#include <alphamap_fragment>",
        `float gSecMix = 0.0;
        float gMask = computeGrimeMask(gSecMix);
        if (gMask > 0.005) {
          vec3 baseCol = uGrimeIsWheel > 0.5 ? uGrimeWheelColor : uGrimeColor;
          vec3 altCol = uGrimeIsWheel > 0.5 ? uGrimeWheelSecondary : uGrimeSecondary;
          vec3 gCol = mix(baseCol, altCol, gSecMix);
          diffuseColor.rgb = mix(diffuseColor.rgb, gCol, gMask);
        }
        #include <alphamap_fragment>`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        if (gMask > 0.005) {
          float targetRough = uGrimeIsWheel > 0.5 ? uGrimeWheelRough : uGrimeRough;
          roughnessFactor = mix(roughnessFactor, targetRough, gMask * 0.85);
        }`
      )
      .replace(
        "#include <metalnessmap_fragment>",
        `#include <metalnessmap_fragment>
        if (gMask > 0.005) {
          metalnessFactor *= (1.0 - gMask * 0.78);
        }`
      );
  };

  mat.customProgramCacheKey = () => {
    const base = prevCacheKey();
    return `${base}|cargrime-v3-${isWheel ? "w" : "b"}`;
  };
  mat.needsUpdate = true;
}

/**
 * Conformal 3D car body & wheel snow / mud / terracotta-dust accumulation system.
 * Injects directly into car-mesh surface shaders via car-local 3D position + surface normal so snow
 * and dirt form realistic centrifugal splatters and tread-groove slush without looking like thick paint.
 */
export class CarGrimeSystem {
  /** Empty compatibility group kept so callers can toggle `.visible` cleanly */
  readonly group = new THREE.Group();
  private tracked: TrackedMat[] = [];
  private sharedUniforms: GrimeUniforms;
  private targetCol: THREE.Color;
  private secondaryCol: THREE.Color;
  private wheelTargetCol: THREE.Color;
  private wheelSecondaryCol: THREE.Color;
  private weather: WeatherMode;
  private isGravel: boolean;
  private boundRoot: THREE.Object3D | null = null;
  private rescanT = 0;

  /** Overall dirt/mud/snow coverage on car body [0..1] */
  grime = 0;
  /** Instantaneous muddy puddle splash impulse [0..1] for cockpit windshield */
  splashPulse = 0;

  constructor(weather: WeatherMode, isGravel: boolean) {
    this.weather = weather;
    this.isGravel = isGravel;

    if (weather === "wet") {
      this.targetCol = new THREE.Color(0x3a2a1c);
      this.secondaryCol = new THREE.Color(0x23170e);
      this.wheelTargetCol = new THREE.Color(0x35271a);
      this.wheelSecondaryCol = new THREE.Color(0x1b130c);
    } else if (weather === "dry2") {
      this.targetCol = new THREE.Color(0xa66d42);
      this.secondaryCol = new THREE.Color(0x7c4c2a);
      this.wheelTargetCol = new THREE.Color(0x8e5936);
      this.wheelSecondaryCol = new THREE.Color(0x4d301d);
    } else if (weather === "snow") {
      this.targetCol = new THREE.Color(0xd9e5f1);
      this.secondaryCol = new THREE.Color(0x9fb0c2);
      // Natural packed road-slush frost on tires rather than stark white "Tipp-Ex" paint
      this.wheelTargetCol = new THREE.Color(0xa8b9ca);
      this.wheelSecondaryCol = new THREE.Color(0x5e6c7a);
    } else if (isGravel) {
      this.targetCol = new THREE.Color(0x967c5e);
      this.secondaryCol = new THREE.Color(0x6e583f);
      this.wheelTargetCol = new THREE.Color(0x846e56);
      this.wheelSecondaryCol = new THREE.Color(0x463a2d);
    } else {
      this.targetCol = new THREE.Color(0x5b5c60);
      this.secondaryCol = new THREE.Color(0x3a3b3e);
      this.wheelTargetCol = new THREE.Color(0x4c4d52);
      this.wheelSecondaryCol = new THREE.Color(0x2a2b2e);
    }

    this.sharedUniforms = {
      uGrimeProgress: { value: 0 },
      uGrimeSnow: { value: weather === "snow" ? 1 : 0 },
      uGrimeWet: { value: weather === "wet" ? 1 : 0 },
      uGrimeColor: { value: this.targetCol.clone() },
      uGrimeSecondary: { value: this.secondaryCol.clone() },
      uGrimeWheelColor: { value: this.wheelTargetCol.clone() },
      uGrimeWheelSecondary: { value: this.wheelSecondaryCol.clone() },
      uGrimeRough: { value: weather === "wet" ? 0.34 : weather === "snow" ? 0.82 : 0.90 },
      uGrimeWheelRough: { value: weather === "wet" ? 0.36 : weather === "snow" ? 0.64 : 0.86 },
      uGrimeIsWheel: { value: 0 },
    };
  }

  /** Attach & scan all body/wheel MeshStandardMaterials of a CarRig (re-scans lazily if async GLB loads). */
  bindCarRoot(root: THREE.Object3D) {
    this.restoreMaterials();
    this.boundRoot = root;
    this.tracked.length = 0;
    this.scanRoot();
  }

  private isWheelMesh(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    let depth = 0;
    while (cur && cur !== this.boundRoot) {
      depth++;
      cur = cur.parent;
    }
    // In CarRig (`root -> pivot -> steer -> mirror -> spin -> wheelMesh`), spinning wheel meshes sit at depth >= 5.
    if (depth >= 5) return true;
    const mesh = obj as THREE.Mesh;
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const mn = (mat?.name ?? obj.name ?? "").toLowerCase();
    return /(?:^|[_-])(tarmac_tyre|tarmac_wheel|tyre|tire|wheel_canon)(?:$|[_-])/.test(mn);
  }

  private scanRoot() {
    if (!this.boundRoot) return;
    const seen = new Set<THREE.Material>(this.tracked.map((t) => t.mat));
    this.boundRoot.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      const isWheel = this.isWheelMesh(mesh);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (seen.has(m)) continue;
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        // Skip transparent window glass, glowing tail/dash lights, and spin-blur sprites
        if (m.transparent && m.opacity < 0.85) continue;
        if (m.emissiveIntensity > 0.6 && m.emissive.r + m.emissive.g + m.emissive.b > 0.5) continue;
        seen.add(m);

        const localUniforms: GrimeUniforms = {
          uGrimeProgress: this.sharedUniforms.uGrimeProgress,
          uGrimeSnow: this.sharedUniforms.uGrimeSnow,
          uGrimeWet: this.sharedUniforms.uGrimeWet,
          uGrimeColor: this.sharedUniforms.uGrimeColor,
          uGrimeSecondary: this.sharedUniforms.uGrimeSecondary,
          uGrimeWheelColor: this.sharedUniforms.uGrimeWheelColor,
          uGrimeWheelSecondary: this.sharedUniforms.uGrimeWheelSecondary,
          uGrimeRough: this.sharedUniforms.uGrimeRough,
          uGrimeWheelRough: this.sharedUniforms.uGrimeWheelRough,
          uGrimeIsWheel: { value: isWheel ? 1 : 0 },
        };
        injectGrimeShader(m, localUniforms, isWheel);
        if (m.userData.grimeUniforms) {
          const gu = m.userData.grimeUniforms as GrimeUniforms;
          gu.uGrimeProgress = this.sharedUniforms.uGrimeProgress;
          gu.uGrimeSnow = this.sharedUniforms.uGrimeSnow;
          gu.uGrimeWet = this.sharedUniforms.uGrimeWet;
          gu.uGrimeColor = this.sharedUniforms.uGrimeColor;
          gu.uGrimeSecondary = this.sharedUniforms.uGrimeSecondary;
          gu.uGrimeWheelColor = this.sharedUniforms.uGrimeWheelColor;
          gu.uGrimeWheelSecondary = this.sharedUniforms.uGrimeWheelSecondary;
          gu.uGrimeRough = this.sharedUniforms.uGrimeRough;
          gu.uGrimeWheelRough = this.sharedUniforms.uGrimeWheelRough;
          gu.uGrimeIsWheel.value = isWheel ? 1 : 0;
        }

        this.tracked.push({
          mat: m,
          baseColor: m.color.clone(),
          baseRough: m.roughness,
          baseMetal: m.metalness,
          isWheel,
          localUniforms,
        });
      }
    });
  }

  private restoreMaterials() {
    this.sharedUniforms.uGrimeProgress.value = 0;
    for (const t of this.tracked) {
      t.mat.color.copy(t.baseColor);
      t.mat.roughness = t.baseRough;
      t.mat.metalness = t.baseMetal;
      if (t.mat.userData.grimeUniforms) {
        (t.mat.userData.grimeUniforms as GrimeUniforms).uGrimeProgress.value = 0;
      }
    }
  }

  reset() {
    this.grime = 0;
    this.splashPulse = 0;
    this.restoreMaterials();
  }

  update(dt: number, car: Vehicle, eAbsNorm: number, hideDecals: boolean) {
    // Re-scan briefly in case an async GLB swaps in after initialization
    this.rescanT += dt;
    if (this.rescanT > 1.2 && this.boundRoot) {
      this.rescanT = 0;
      this.scanRoot();
    }

    const speed = car.speed;
    const slide = clamp(Math.abs(car.driftAngle) * 1.85, 0, 1.3);
    const inPuddle =
      !car.air && this.weather === "wet"
        ? puddleAtWorld(car.x, car.z, clamp(eAbsNorm, 0, 1))
        : 0;

    if (!car.air && speed > 2.5) {
      const speedK = clamp(speed / 28, 0, 1.4);
      const surfaceRate =
        this.weather === "wet"
          ? 0.016 + inPuddle * 0.090
          : this.weather === "dry2"
            ? 0.020
            : this.weather === "snow"
              ? 0.016
              : this.isGravel
                ? 0.014
                : 0.005;
      const offRoadBoost = eAbsNorm > 0.88 ? 2.1 : 1.0;
      this.grime = clamp(this.grime + dt * surfaceRate * speedK * (0.45 + slide * 1.45) * offRoadBoost, 0, 1);
    }

    // Splash impulse for cockpit windshield when hitting a deep puddle or kicking wet spray
    const rawSplash = inPuddle > 0.18 && speed > 8 ? clamp(inPuddle * (speed / 24) * (1 + slide * 0.6), 0, 1) : 0;
    this.splashPulse = rawSplash > this.splashPulse ? rawSplash : Math.max(0, this.splashPulse - dt * 1.9);

    // Drive conformal 3D surface shader directly on the actual car geometry (never floats)
    const effective = hideDecals ? 0 : this.grime;
    this.sharedUniforms.uGrimeProgress.value = effective;
  }

  dispose() {
    this.restoreMaterials();
    this.tracked.length = 0;
  }
}
