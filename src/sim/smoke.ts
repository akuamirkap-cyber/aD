import * as THREE from "three";
import type { Vehicle } from "./vehicle";
import { clamp, smoothstep } from "./math";
import { SUN_COLOR, SUN_DIR } from "./environment";
import type { SmokeStyle } from "./theme";
import { puddleAtWorld } from "./wet";

/**
 * Volumetric tyre smoke.
 *
 * - Particles are instanced camera-facing quads that are shaded as *volumetric spheres*: the fragment
 *   shader ray-marches nothing, it evaluates the analytic chord through the sphere (thickness), a
 *   procedural 3D fbm density, analytic optical depth towards the sun, a dual-lobe Henyey-Greenstein
 *   phase function (silver lining / backlit glow) and soft-particle depth intersection against the
 *   scene depth buffer. Edges are eroded by noise, so no circular sprite silhouettes.
 * - Motion is evaluated entirely on the GPU in closed form from (emission pos, velocity, birth):
 *   drag-integrated advection + wind + buoyancy + curl-noise-style divergence-free turbulence whose
 *   amplitude grows with age, plus size expansion and dissipation.
 * - CPU only emits (ring-buffer pool, sub-frame interpolated along the contact path) and performs an
 *   O(n) radix depth sort every frame so premultiplied alpha blending is order-correct.
 * - Rendered into its own half-resolution RT and composited over the scene.
 */

export type SmokeShaderMode = "vape_fluid" | "vape_fluid_v2" | "chimera_soft" | "chimera" | "volumetric" | "classic";

const STRIDE = 12;
const KD = 1.05; // aerodynamic drag on emitted velocity (1/s)
const RISE = 0.32; // buoyancy m/s
const WIND = new THREE.Vector3(1.7, 0.0, 0.9);

const VERT = /* glsl */ `
precision highp float;
attribute vec4 aA; // p0.xyz, birth
attribute vec4 aB; // v0.xyz, life
attribute vec4 aC; // seed, r0, density, spin
uniform float uTime;
uniform vec3 uWind;
uniform float uRise;
uniform float uKd;
uniform float uGrow;
uniform float uShaderMode; // 0 = classic, 1 = chimera 3D (4tGfDW), 2 = volumetric billow 3D (4dK3zc), 3 = chimera soft, 4 = vape fluid, 5 = vape fluid v2 (thick 0.1-0.5s exit)
uniform vec4 uCars[8]; // xyz = car world base pos, w = yaw rad
uniform int uCarN;
varying float vThin;
varying vec2 vUv;
varying float vRad;
varying float vDepth;
varying float vT;
varying vec4 vC;
varying vec2 vRot;
varying vec3 vViewDirW;
varying vec3 vWorldPos;
varying vec2 vStretch;
varying vec2 vStreamDir;
varying float vJetMask;
varying float vAge;

// divergence-free swirl from the curl of a trigonometric vector potential (cheap curl-noise)
vec3 curlish(vec3 p, float t) {
  vec3 r = vec3(0.0);
  float amp = 1.0;
  vec2 fg = vec2(0.93, 0.51);
  for (int i = 0; i < 3; i++) {
    float ax = p.y * fg.x + p.z * fg.y + t * (0.31 + float(i) * 0.17);
    float ay = p.z * fg.x + p.x * fg.y - t * (0.27 + float(i) * 0.11);
    float az = p.x * fg.x + p.y * fg.y + t * (0.23 + float(i) * 0.13);
    r += amp * vec3(fg.y * cos(az) - fg.x * cos(ay), fg.y * cos(ax) - fg.x * cos(az), fg.y * cos(ay) - fg.x * cos(ax));
    fg = vec2(fg.x * 1.93 + 0.21, fg.y * 2.11 - 0.13);
    p = p.yzx + vec3(3.1, 1.7, 5.3);
    amp *= 0.5;
  }
  return r;
}

void main() {
  float age = uTime - aA.w;
  float life = aB.w;
  float t = age / life;
  vT = t;
  vAge = age;
  if (age < 0.0 || t >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = vec2(0.0); vRad = 1.0; vDepth = 1.0; vC = vec4(0.0); vRot = vec2(1.0, 0.0);
    vViewDirW = vec3(0.0, 0.0, -1.0); vWorldPos = vec3(0.0); vStretch = vec2(1.0, 0.0);
    vStreamDir = vec2(1.0, 0.0); vJetMask = 0.0; vAge = 0.0;
    return;
  }
  float e = 1.0 - exp(-uKd * age);
  float a1 = e / uKd;
  float a2 = age - a1;
  vec3 pos = aA.xyz + aB.xyz * a1 + (uWind + vec3(0.0, uRise, 0.0)) * a2;

  // turbulence: coherent field sampled at the advected position, stronger vortex curl in Chimera / Vape modes
  float ta = smoothstep(0.0, 0.45, age);
  bool isChimera = uShaderMode > 0.5 && uShaderMode < 1.5;
  bool isBillow = uShaderMode > 1.5 && uShaderMode < 2.5;
  bool isChimeraSoft = uShaderMode > 2.5 && uShaderMode < 3.5;
  bool isVapeFluid = uShaderMode > 3.5;
  bool isVapeV2 = uShaderMode > 4.5;
  bool isSculpted = isChimera || isBillow || isChimeraSoft || isVapeFluid;
  float pSeed = fract(aC.x);
  // Keep curl advection spatially coherent across neighboring puffs in Vape mode so clouds move as one unified veil
  vec3 seedCurlOff = isVapeFluid ? vec3(pSeed * 0.45, 0.0, pSeed * 0.25) : vec3(pSeed * 7.0, 0.0, pSeed * 3.0);
  vec3 q = pos * (isChimera ? 0.68 : isVapeFluid ? 0.52 : isChimeraSoft ? 0.62 : isBillow ? 0.46 : 0.33) + seedCurlOff;
  float curlAmp = isChimera ? 0.58 : isVapeFluid ? 0.52 : isChimeraSoft ? 0.56 : isBillow ? 0.34 : 0.55;
  pos += curlish(q, uTime * (isChimera ? 0.95 : isVapeFluid ? 0.90 : isChimeraSoft ? 0.88 : 0.55)) * (0.12 + 0.52 * sqrt(age)) * ta * curlAmp;

  // Subtle young-particle vortex roll right out of the wheel gap (high |spin| marks wheel-arch / contact-patch puffs)
  float wheelSpinTag = smoothstep(2.2, 4.5, abs(aC.w));
  float vapeGapTag = isVapeFluid ? smoothstep(5.4, 7.6, abs(aC.w)) : 0.0;

  // Smooth, overlapping plume growth; in Fluid Vape V2 add a fuller, thicker swell across 0.1-0.5s initial exit
  float growEff = isChimera ? min(uGrow, 2.35) : isVapeFluid ? min(uGrow, 3.05) : isChimeraSoft ? min(uGrow, 2.55) : isBillow ? min(uGrow, 2.65) : uGrow;
  float ageExpand = isVapeFluid ? 0.11 * age : isSculpted ? 0.06 * age : 0.16 * age;
  float spokeGrowCurve = smoothstep(0.08, 0.72, t) * 0.85 + smoothstep(0.0, 0.16, t) * 0.15;
  float growT = mix(pow(t, 0.58), spokeGrowCurve, vapeGapTag);
  float v2EarlySwell = isVapeV2 ? smoothstep(0.02, 0.11, age) * (1.0 - smoothstep(0.42, 0.76, age)) : 0.0;
  float rad = (aC.y * (1.0 + growEff * growT) + ageExpand) * (1.0 + 0.28 * v2EarlySwell);
  if (isChimera) rad = min(rad, 1.85);
  else if (isChimeraSoft) rad = min(rad, 2.05);
  else if (isBillow) rad = min(rad, 2.15);
  else if (isVapeFluid) rad = min(rad, 2.45);

  if (wheelSpinTag > 0.01 && t < 0.52 && !isVapeFluid) {
    float sAng = pSeed * 6.2831 + age * aC.w * 2.2;
    float sRad = 0.045 * (1.0 - smoothstep(0.0, 0.52, t)) * wheelSpinTag;
    pos.y += sin(sAng) * sRad;
    pos.x += cos(sAng) * sRad * 0.7;
    pos.z += sin(sAng + 1.57) * sRad * 0.7;
  }

  // Ground-hugging roll: real drift smoke & thick vape clouds hug asphalt & fenders
  float floorOff = isSculpted ? 0.025 + mix(0.28, 0.14, wheelSpinTag) * rad : 0.05 + 0.16 * rad;
  pos.y = max(pos.y, aA.y + floorOff);
  if (isSculpted) {
    float maxH = aA.y + (isVapeFluid ? 0.72 : isChimeraSoft ? 0.62 : 0.55) + (isVapeFluid ? 2.05 : isChimeraSoft ? 1.80 : 1.65) * pow(t, 0.7);
    pos.y = min(pos.y, maxH);
  }

  // Real 3D car-body OBB aerodynamic deflection + cylindrical wheel-well pocket for wheel-hugging Vape Fluid
  float nearCar = 1.0e9;
  float bodyKeep = 1.0;
  vec3 spokeFlowW = vec3(0.0);
  float hasSpokeFlow = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i < uCarN) {
      vec4 car = uCars[i];
      vec3 dc = pos - car.xyz;
      nearCar = min(nearCar, length(dc - vec3(0.0, 0.55, 0.0)));
      if (abs(dc.x) < 4.2 && abs(dc.z) < 4.2 && dc.y > -0.6 && dc.y < 2.8) {
        float csy = sin(car.w);
        float ccy = cos(car.w);
        float lz = dc.x * csy + dc.z * ccy; // + front, - rear
        float lx = dc.x * ccy - dc.z * csy; // + left, - right
        float ly = dc.y;                    // height above road/chassis base

        // In Vape Fluid mode, spoke smoke coherently fills the spoke cutout zone (0.0-0.18s) then sweeps smoothly outward & back!
        if (vapeGapTag > 0.05 && t < 0.62) {
          float nearestAxle = lz >= 0.0 ? 1.26 : -1.29;
          float dzW = lz - nearestAxle;
          float dyW = ly - 0.335;
          float dHub = length(vec2(dzW, dyW));
          if (dHub < 0.92 && abs(lx) > 0.35 && abs(lx) < 1.45) {
            float sgnSide = lx >= 0.0 ? 1.0 : -1.0;
            vec3 tanL = vec3(sgnSide * (0.28 + 0.55 * smoothstep(0.14, 0.40, age)), -dzW * 1.25 + 0.08, dyW * 1.25 - 0.32);
            if (length(tanL) < 0.05) tanL = vec3(sgnSide, 0.2, -0.6);
            tanL = normalize(tanL);
            spokeFlowW = vec3(tanL.z * csy + tanL.x * ccy, tanL.y, tanL.z * ccy - tanL.x * csy);
            hasSpokeFlow = 1.0;
          }
          if (dHub < 0.78 && abs(lx) > 0.42 && abs(lx) < 1.28) {
            // Birth-time coherent flow phase (no per-particle pSeed scatter that breaks smoke into isolated bubbles!)
            float swirlPhase = aA.w * 4.2 + age * aC.w * 1.35 + pSeed * 0.45;
            float hugSpoke = 1.0 - smoothstep(0.10, 0.38, age);
            float eject = smoothstep(0.14, 0.44, age) * vapeGapTag;
            vec2 radHub = dHub > 0.02 ? vec2(dzW, dyW) / dHub : vec2(0.0, 1.0);
            float orbLat = sin(swirlPhase) * 0.022 * hugSpoke * vapeGapTag + sign(lx) * (eject * 0.24);
            float orbZ = cos(swirlPhase) * 0.025 * hugSpoke * vapeGapTag + (radHub.x * 0.14 - 0.34) * eject;
            float orbY = sin(swirlPhase) * 0.025 * hugSpoke * vapeGapTag + (radHub.y * 0.12 + 0.04) * eject;
            pos.x += ccy * orbLat + csy * orbZ;
            pos.z += -csy * orbLat + ccy * orbZ;
            pos.y = max(pos.y + orbY, aA.y + 0.025);
            dc = pos - car.xyz;
            lz = dc.x * csy + dc.z * ccy;
            lx = dc.x * ccy - dc.z * csy;
            ly = dc.y;
          }
        }

        float frontSlope = 1.0 - smoothstep(0.25, 0.95, lz);
        float rearSlope  = smoothstep(-1.32, -0.56, lz);
        float shellH = mix(lz > 0.0 ? 0.88 : 0.95, 1.40, frontSlope * rearSlope);

        float beltF = smoothstep(0.82, 1.26, ly);
        float baseW = mix(0.95, 0.74, beltF);

        float dRearHub = length(vec2(lz + 1.29, ly - 0.335));
        float dFrontHub = length(vec2(lz - 1.26, ly - 0.335));
        float dMinHub = min(dRearHub, dFrontHub);
        bool inRearArch  = lz < -0.80 && lz > -1.76 && ly < 0.78;
        bool inFrontArch = lz >  0.78 && lz <  1.74 && ly < 0.78;
        float archRadial = isVapeFluid ? (1.0 - smoothstep(0.38, 0.60, dMinHub)) : 1.0;
        float archAllow = (inRearArch || inFrontArch) ? (1.0 - smoothstep(0.22, 0.55, rad)) * archRadial : 0.0;
        float targetInnerW = isVapeFluid ? 0.50 : 0.71;
        float shellW = mix(baseW, targetInnerW, archAllow);

        float pad = min(rad * (1.0 - (isVapeFluid ? 0.90 : 0.62) * archAllow) * 0.42, 0.28);
        float halfW = shellW + pad;
        float zF = 2.08 + pad;
        float zR = -2.02 - pad;
        float topY = shellH + pad * 0.72;

        if (abs(lx) < halfW && lz < zF && lz > zR && ly < topY && ly > -0.15) {
          float penX = halfW - abs(lx);
          float penRear = lz - zR;
          float penFront = zF - lz;
          float penTop = topY - ly;
          float sgnX = lx >= 0.0 ? 1.0 : -1.0;

          if (penX <= penTop * 1.15 && penX <= penRear * 1.12 && penX <= penFront) {
            // Slide smoothly outward along fender/side flank + gentle upward fender-lip curl
            pos.x += ccy * sgnX * penX;
            pos.z -= csy * sgnX * penX;
            pos.y += min(penX, 0.24) * 0.20;
          } else if (penRear <= penTop && penRear <= penFront) {
            // Wrap around behind rear bumper
            pos.x -= csy * penRear;
            pos.z -= ccy * penRear;
            pos.y += min(penRear, 0.28) * 0.16;
          } else if (penTop <= penFront) {
            // Roll smoothly over trunk decklid / roof
            pos.y += penTop;
          } else {
            pos.x += csy * penFront;
            pos.z += ccy * penFront;
          }

          // Extra guard so hood, windshield, and interior stay razor-clean with zero clipping, while keeping wheel-arch spoke pockets intact
          vec3 d2 = pos - car.xyz;
          float lz2 = d2.x * csy + d2.z * ccy;
          float lx2 = d2.x * ccy - d2.z * csy;
          float ly2 = d2.y;
          float dHub2 = min(length(vec2(lz2 + 1.29, ly2 - 0.335)), length(vec2(lz2 - 1.26, ly2 - 0.335)));
          float hubSafe = isVapeFluid ? smoothstep(0.38, 0.58, dHub2) : 1.0;
          float guardIn = mix(0.89, 0.50, archAllow);
          if (lz2 > -0.86 && lz2 < 2.04 && abs(lx2) < guardIn && ly2 < shellH - 0.03) {
            bodyKeep = min(bodyKeep, mix(1.0, smoothstep(guardIn * 0.65, guardIn, abs(lx2)), hubSafe));
          }
        }
      }
    }
  }

  vec4 mvC = viewMatrix * vec4(pos, 1.0);
  vDepth = -mvC.z;
  vRad = rad;
  vC = aC;
  vWorldPos = pos;

  vThin = isSculpted ? bodyKeep : bodyKeep * mix(0.35, 1.0, smoothstep(0.7, 5.5, nearCar));

  float spinGain = isChimera ? 2.25 : isVapeFluid ? 2.65 : isChimeraSoft ? 2.05 : isBillow ? 0.95 : 1.0;
  float ang = pSeed * 6.2831 + age * aC.w * mix(spinGain, spinGain * 1.45, wheelSpinTag);
  vRot = vec2(cos(ang), sin(ang));

  // Subtle airflow shear on wheel-spoke wisps (soft airy smoke drift, never rigid spheres or sharp liquid darts)
  vec3 velW = aB.xyz * exp(-uKd * age) + uWind;
  vec2 velV = (viewMatrix * vec4(velW, 0.0)).xy;
  vec2 spokeV = (viewMatrix * vec4(spokeFlowW, 0.0)).xy;
  float vLen = length(velV);
  float sLen = length(spokeV);

  float jetWindow = vapeGapTag * (1.0 - smoothstep(0.20, 0.46, age));
  vec2 vDirVel = vLen > 0.01 ? velV / vLen : vec2(1.0, 0.0);
  vec2 vDirSpoke = sLen > 0.01 ? spokeV / sLen : vDirVel;
  vec2 vDir = normalize(mix(vDirVel, vDirSpoke, hasSpokeFlow * jetWindow));

  float maxStretch = isChimera ? 0.88 : isChimeraSoft ? 0.78 : isVapeFluid ? 0.42 : isBillow ? 0.24 : 0.0;
  float stretchAmt = smoothstep(1.0, 9.0, vLen) * (1.0 - smoothstep(0.0, 0.55, t)) * maxStretch;
  vec2 quad = position.xy * 1.06;

  float alongScale = mix(1.0 + stretchAmt, 1.38, jetWindow);
  float perpScale = mix(1.0, 0.84, jetWindow);
  float qAlong = dot(quad, vDir);
  vec2 qPerp = quad - vDir * qAlong;
  vec2 stretched = vDir * (qAlong * alongScale) + qPerp * perpScale;

  vStretch = vec2(alongScale, stretchAmt);
  vStreamDir = vDir;
  vJetMask = jetWindow;

  vec4 mv = mvC;
  mv.xy += stretched * rad;
  vUv = quad;
  vViewDirW = normalize(pos - cameraPosition);
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamBack;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uOpacity;
uniform vec3 uAlbedo;
uniform float uDust;
uniform float uDirt;
uniform float uShaderMode;
uniform float uNight;
uniform float uNightBrake;
uniform vec4 uCars[8];
uniform int uCarN;
varying float vThin;
uniform vec2 uNearFade;
uniform float uNearFloor;
varying vec2 vUv;
varying float vRad;
varying float vDepth;
varying float vT;
varying vec4 vC;
varying vec2 vRot;
varying vec3 vViewDirW;
varying vec3 vWorldPos;
varying vec2 vStretch;
varying vec2 vStreamDir;
varying float vJetMask;
varying float vAge;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i);
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
             mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float fbm3(vec3 p) {
  float a = 0.55;
  float s = 0.0;
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = p * 2.07 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s / 0.96;
}
float hg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5);
}

// Orthonormal 3D rotation for recursive vorticity advection (nimitz Chimera's Breath 4tGfDW inspired)
const mat3 ROT3 = mat3(
   0.80,  0.60,  0.00,
  -0.48,  0.64,  0.60,
   0.36, -0.48,  0.80
);

// 3D divergence-free recursive vorticity/gyroid advection (nimitz "Chimera's Breath" 4tGfDW in 3D)
// Produces unmistakable sharp, lacy, silky swirling fluid tendrils with open negative-space curls
vec2 chimeraField(vec3 p, float t, float r2Norm) {
  vec3 q = p;
  float wisps = 0.0;
  float body = 0.0;
  float amp = 0.55;
  float freq = 1.95;
  float flowT = t * 0.85;
  for (int i = 0; i < 4; i++) {
    // strong rotational curl displacement (fluid vortex eddy roll-up)
    vec3 w = sin(q.yzx * freq + vec3(flowT, -flowT * 0.85, flowT * 0.65)) *
             cos(q.zxy * freq - vec3(flowT * 0.72, flowT * 0.94, -flowT * 0.55));
    q += w * (0.68 / freq);
    q = ROT3 * q;
    // sharp silky gyroid ridge (bright thin vortex ribbons separated by dark swirling gaps)
    float gy = abs(dot(sin(q * freq), cos(q.yzx * freq)));
    float ribbon = exp(-gy * 2.8);
    float n = vnoise(q * (freq * 1.1) + vec3(0.0, -flowT * 0.5, flowT * 0.3));
    wisps += amp * ribbon;
    body += amp * n;
    freq *= 1.92;
    amp *= 0.48;
  }
  float radial = clamp(1.0 - r2Norm, 0.0, 1.0);
  float fil = mix(body * 0.75, wisps * 1.25, 0.68);
  // carve crisp negative space between swirling tendrils so fluid motion reads clearly!
  float d = smoothstep(0.24, 0.78, radial * (0.18 + 1.85 * fil));
  return vec2(d * (0.35 + 1.25 * wisps), wisps);
}

// Natural, non-circular Chimera Soft 3D field:
// Uses recursive 3D curl advection (4tGfDW) + multi-octave soft FBM to *erode* the radial edge itself,
// breaking every trace of circular sprite silhouettes while keeping silky swirling fluid folds.
vec2 chimeraSoftField(vec3 p, float t, float r2Norm) {
  vec3 q = p;
  float flowT = t * 0.62;
  // Low-frequency world-continuous lobe warp to tear the circular silhouette into organic puffs
  float macroN = fbm3(q * 0.85 + vec3(0.0, -flowT * 0.22, flowT * 0.16));

  float swirl = 0.0;
  float mist = 0.0;
  float amp = 0.54;
  float freq = 1.38;
  for (int i = 0; i < 3; i++) {
    vec3 w = sin(q.yzx * freq + vec3(flowT, -flowT * 0.82, flowT * 0.60)) *
             cos(q.zxy * freq - vec3(flowT * 0.68, flowT * 0.90, -flowT * 0.52));
    q += w * (0.58 / freq);
    q = ROT3 * q;
    float n = vnoise(q * (freq * 0.92) + vec3(0.0, -flowT * 0.28, flowT * 0.18));
    float gy = abs(dot(sin(q * freq), cos(q.yzx * freq)));
    float silk = exp(-gy * 1.15);
    mist += amp * n;
    swirl += amp * silk;
    freq *= 1.98;
    amp *= 0.48;
  }
  float tex = mix(mist / 0.95, swirl / 0.92, 0.42);
  // Erode the radius itself with organic noise so outer boundary is wispy, irregular & NEVER a round ball
  float erodedR = r2Norm + (0.58 - mix(macroN, tex, 0.52)) * 0.82;
  float edge = clamp(1.0 - erodedR, 0.0, 1.0);
  edge = edge * edge * (3.0 - 2.0 * edge);
  float d = edge * smoothstep(0.18, 0.88, 0.22 + 0.95 * tex);
  return vec2(d, tex);
}

// Seamless, airy, world-continuous swirling smoke field for Mode 4:
// Uses smooth radial puff envelopes + coherent curl-advected internal turbulence so overlapping particles
// fuse into ONE unbroken misty cloud instead of breaking into separate bubble dots.
vec2 vapeFluidField(vec3 p, float t, float r2Norm) {
  vec3 q = p;
  float flowT = t * 0.62;
  float macroN = vnoise(q * 0.72 + vec3(0.0, -flowT * 0.20, flowT * 0.14));

  float wisps = 0.0;
  float mist = 0.0;
  float amp = 0.54;
  float freq = 1.24;
  for (int i = 0; i < 3; i++) {
    vec3 w = sin(q.yzx * freq + vec3(flowT, -flowT * 0.80, flowT * 0.58)) *
             cos(q.zxy * freq - vec3(flowT * 0.68, flowT * 0.88, -flowT * 0.50));
    q += w * (0.56 / freq);
    q = ROT3 * q;
    float n = vnoise(q * (freq * 0.86) + vec3(0.0, -flowT * 0.24, flowT * 0.16));
    float gy = abs(dot(sin(q * freq), cos(q.yzx * freq)));
    float silk = exp(-gy * 0.88);
    mist += amp * n;
    wisps += amp * silk;
    freq *= 1.88;
    amp *= 0.48;
  }
  float tex = mix(mist / 0.94, wisps / 0.92, 0.34);
  // Smooth continuous Hermite puff envelope (no harsh island carving that isolates small particles into bubbles)
  float radial = clamp(1.0 - r2Norm, 0.0, 1.0);
  float softEnv = radial * radial * (3.0 - 2.0 * radial);
  float warpEnv = clamp(softEnv * (0.76 + 0.52 * mix(macroN, tex, 0.55)), 0.0, 1.0);
  float d = warpEnv * smoothstep(0.08, 0.85, 0.32 + 0.84 * tex);
  return vec2(d, clamp(tex, 0.0, 1.0));
}

// High-contrast 3D cauliflower billow cloud density (Shadertoy 4dK3zc volumetric cloud inspired)
// Plump opaque rounded cloud domes separated by deep dark sculpted crevices
float billowDensity(vec3 p, float t, float r2Norm) {
  vec3 warp = vec3(
    vnoise(p * 1.45 + vec3(0.0, -t * 0.28, t * 0.18)),
    vnoise(p * 1.45 + vec3(5.2, 1.3 - t * 0.32, 2.8)),
    vnoise(p * 1.45 + vec3(2.4, 7.1, 4.3 + t * 0.22))
  ) - 0.5;
  vec3 q = p * 1.35 + warp * 0.85;
  float s = 0.0;
  float amp = 0.56;
  for (int i = 0; i < 4; i++) {
    float n = vnoise(q);
    // crisp rounded cauliflower puff lobes with sharp tucked valleys
    float lobe = 1.0 - abs(n * 2.0 - 1.0);
    lobe = lobe * lobe * (3.0 - 2.0 * lobe);
    s += amp * lobe;
    q = ROT3 * (q * 2.15 + vec3(1.7, 3.1 - t * 0.14, 2.3));
    amp *= 0.48;
  }
  float radial = clamp(1.0 - r2Norm, 0.0, 1.0);
  // sharp cloud silhouette (not fuzzy fog!) matching real dense drift & rally dust photos
  float mask = smoothstep(0.20, 0.58, radial * (0.28 + 1.72 * s));
  return mask * (0.65 + 1.35 * s);
}

// Photographic night-rally volumetric smoke lighting:
// - Deep moonlit cobalt-indigo outer smoke (Photo 3)
// - Blazing ruby-crimson tail/brake-light scatter directly behind the car (Photo 3)
// - Xenon-white (player) & warm-amber halogen (tandem/rivals) headlight cone scatter ahead (Photos 1 & 2)
vec3 applyNightSmokeLight(vec3 dayCol, vec3 wp, float effDust, float pWater) {
  if (uNight <= 0.005) return dayCol;
  float luma = dot(dayCol, vec3(0.30, 0.55, 0.15));
  vec3 moonTint = mix(vec3(0.18, 0.25, 0.44), vec3(0.28, 0.22, 0.18), effDust * 0.65);
  moonTint = mix(moonTint, vec3(0.24, 0.32, 0.48), pWater * 0.6);
  vec3 nightCol = dayCol * 0.14 + moonTint * (0.20 + 0.42 * clamp(luma, 0.0, 1.8));

  for (int i = 0; i < 8; i++) {
    if (i >= uCarN) break;
    vec4 car = uCars[i];
    vec3 d = wp - car.xyz;
    float d2 = dot(d.xz, d.xz);
    if (d2 > 680.0 || d.y < -1.5 || d.y > 7.5) continue;
    float sy = sin(car.w);
    float cy = cos(car.w);
    float lz = d.x * sy + d.z * cy;
    float lx = d.x * cy - d.z * sy;
    float ly = max(d.y - 0.72, -0.72);

    // Subtle ruby tail & brake-light glow strictly behind rear bumper in trailing drift smoke
    if (lz < -2.15 && lz > -14.5) {
      float bz = -lz - 2.35;
      float backMask = smoothstep(-2.15, -3.15, lz);
      float distTail = sqrt(lx * lx * 0.55 + max(bz, 0.0) * max(bz, 0.0) * 0.42 + ly * ly * 0.90);
      float fall = exp(-distTail * 0.38) / (1.0 + distTail * distTail * 0.14);
      float brakeBoost = i == 0 ? (0.85 + uNightBrake * 0.55) : 0.50;
      vec3 rubyCol = mix(vec3(0.82, 0.11, 0.18), vec3(0.78, 0.18, 0.12), effDust * 0.45);
      nightCol += rubyCol * fall * backMask * brakeBoost * (0.48 + 0.22 * clamp(luma, 0.0, 1.4));
    }

    // Front headlight cone cutting through drifting smoke/dust/spray
    if (lz > 0.8 && lz < 26.0) {
      float fz = lz - 1.5;
      float fwdMask = smoothstep(0.8, 2.2, lz);
      float coneW = 1.25 + max(fz, 0.0) * 0.42;
      float lxN = lx / coneW;
      float latFall = exp(-(lxN * lxN) * 1.45);
      float lyN = ly / (1.35 + max(fz, 0.0) * 0.22);
      float vFall = exp(-(lyN * lyN));
      float dFall = exp(-max(fz, 0.0) * 0.11);
      vec3 beamCol = i == 0
        ? mix(vec3(1.15, 1.26, 1.42), vec3(1.32, 1.04, 0.72), effDust * 0.55)
        : vec3(1.40, 0.96, 0.48);
      nightCol += beamCol * fwdMask * latFall * vFall * dFall * (i == 0 ? 0.68 : 0.58);
    }
  }
  return mix(dayCol, nightCol, uNight);
}

void main() {
  if (vT >= 1.0) discard;
  float pSeedEarly = fract(vC.x);
  float r2Circle = dot(vUv, vUv);
  float r2 = r2Circle;
  vec2 jetDir = normalize(vStreamDir + vec2(1e-5, 0.0));
  vec2 jetPerp = vec2(-jetDir.y, jetDir.x);
  float jetAlong = dot(vUv, jetDir);
  float jetAcross = dot(vUv, jetPerp);
  if (vJetMask > 0.005) {
    // Gentle organic smoky drift sway (breaks round sprite shape softly without sharp flame/water tips)
    float sway = sin(jetAlong * 3.1 - uTime * 5.2 + pSeedEarly * 19.0) * 0.14;
    float r2Soft = jetAlong * jetAlong * 0.88 + (jetAcross - sway) * (jetAcross - sway) * 1.04;
    r2 = mix(r2Circle, r2Soft, vJetMask * 0.85);
  }
  if (r2 >= 1.0) discard;
  float zS = sqrt(1.0 - r2);

  // ---- soft depth: analytic intersection of the view ray chord with the scene depth
  float front = vDepth - vRad * zS;
  float back = vDepth + vRad * zS;
  vec2 suv = gl_FragCoord.xy / uResolution;
  float dz = texture2D(tDepth, suv).x * 2.0 - 1.0;
  float sceneDepth = 2.0 * uNear * uFar / (uFar + uNear - dz * (uFar - uNear));
  float vis = clamp((min(back, sceneDepth) - front) / max(back - front, 1e-4), 0.0, 1.0);
  float nearFade = smoothstep(0.25, 1.5, front) * mix(uNearFloor, 1.0, smoothstep(uNearFade.x, uNearFade.y, front));
  float lifeFade = smoothstep(0.0, 0.012, vT) * (1.0 - smoothstep(0.44, 1.0, vT));
  if (vThin * nearFade * lifeFade <= 0.004) discard;
  if (vis <= 0.002 && uShaderMode < 3.5) discard;
  // Slightly crisper depth occlusion against car bodywork so smoke hugs metal cleanly without milky bleed
  vis = vis > 1e-4 ? pow(vis, 1.18) : 0.0;

  vec3 viewDir = normalize(vViewDirW);
  float cosT = dot(viewDir, uSunDir);
  vec3 Lv = vec3(dot(uSunDir, uCamRight), dot(uSunDir, uCamUp), dot(uSunDir, uCamBack));
  float ageDecay = mix(1.0, 0.36, smoothstep(0.15, 1.0, vT));
  float wheelSpinTag = smoothstep(2.2, 4.5, abs(vC.w));
  float contactBoost = mix(1.55 + 0.55 * wheelSpinTag, 1.0, smoothstep(0.0, 0.30, vT));
  float pSeed = fract(vC.x);
  float pWater = clamp(floor(vC.x + 0.01) / 15.0, 0.0, 1.0);
  float effDust = mix(uDust, 0.0, pWater);
  float effDirt = mix(uDirt, 0.0, pWater);
  vec3 waterAlbedo = vec3(0.95, 0.98, 1.00);
  vec3 waterSky = vec3(0.76, 0.84, 0.95);
  vec3 waterGround = vec3(0.46, 0.51, 0.56);
  vec3 baseAlbedo = mix(uAlbedo, uAlbedo * vec3(0.42, 0.30, 0.19), effDirt * smoothstep(0.95, 1.25, vC.z));
  baseAlbedo = mix(baseAlbedo, waterAlbedo, pWater);
  vec3 effSkyCol = mix(uSkyColor, waterSky, pWater);
  vec3 effGroundCol = mix(uGroundColor, waterGround, pWater);

  // =========================================================================
  // MODE 1: CHIMERA 3D (Shadertoy 4tGfDW "Chimera's Breath" in true 3D)
  // Silky swirling fluid filaments with crisp gradient relief & translucent curls
  // =========================================================================
  if (uShaderMode > 0.5 && uShaderMode < 1.5) {
    float jitter = hash12(gl_FragCoord.xy + fract(uTime * 17.3) * 100.0);
    const int STEPS = 4;
    float chord = 2.0 * zS * vis;
    float stepL = chord / float(STEPS);
    float worldStep = stepL * vRad;

    vec3 seedOff = vec3(pSeed * 37.0, pSeed * 19.0, pSeed * 11.0);
    float phase = mix(hg(cosT, -0.22), hg(cosT, 0.76), 0.52) * 0.42 * mix(1.0, 0.45, effDust);

    vec3 accum = vec3(0.0);
    float trans = 1.0;

    for (int i = 0; i < STEPS; i++) {
      float fi = (float(i) + jitter) / float(STEPS);
      float zLocal = zS - fi * chord;
      vec3 P = vec3(vUv, zLocal);
      float r2s = dot(P, P);
      vec3 Pr = P;
      Pr.xy = vec2(vRot.x * Pr.x - vRot.y * Pr.y, vRot.y * Pr.x + vRot.x * Pr.y);
      // tight frequency so swirling tendrils stay razor-crisp on compact car-height particles
      vec3 dom = Pr * 1.15 + vWorldPos * 0.42 + seedOff;
      vec2 cf = chimeraField(dom, uTime + pSeed * 4.0, r2s);
      float d = cf.x;
      float wisp = cf.y;
      if (d > 0.012) {
        // 3D finite-difference fluid normal gradient for signature glossy Chimera ribbon shading
        float dL = chimeraField(dom + Lv * 0.16, uTime + pSeed * 4.0, clamp(r2s, 0.0, 1.0)).x;
        float dU = chimeraField(dom + vec3(0.0, 0.16, 0.0), uTime + pSeed * 4.0, clamp(r2s, 0.0, 1.0)).x;
        float relief = clamp((d - dL) * 4.2, -0.85, 1.0);
        float topEdge = clamp((d - dU) * 3.0, -0.65, 0.85);

        // Strong light/dark separation: luminous white-silver (smoke/water) vs rich earthy ochre-sienna (dirt)
        vec3 deepCol = mix(mix(vec3(0.30, 0.39, 0.52), vec3(0.56, 0.64, 0.72), pWater), vec3(0.28, 0.16, 0.08), effDust);
        vec3 midCol = mix(mix(vec3(0.84, 0.89, 0.96), vec3(0.92, 0.96, 1.00), pWater), vec3(0.76, 0.52, 0.30), effDust);
        vec3 crestCol = mix(mix(vec3(1.24, 1.24, 1.26), vec3(1.28, 1.32, 1.36), pWater), vec3(1.12, 0.86, 0.56), effDust);

        float lit = clamp(0.45 + relief * 0.55 + topEdge * 0.22, 0.0, 1.0);
        float sunT = exp(-(dL * 1.55 + d * 0.55));
        float groundShade = mix(mix(0.42, 0.70, pWater), 1.0, smoothstep(-0.92, 0.18, vUv.y));

        vec3 ribbonCol = mix(deepCol, midCol, smoothstep(0.08, 0.62, lit));
        ribbonCol = mix(ribbonCol, crestCol, smoothstep(0.56, 0.98, lit) * (0.55 + 0.45 * wisp));
        // silky luminous sheen on razor-thin vortex crests + backlit silver lining
        ribbonCol *= groundShade * (0.68 + 0.52 * sunT);
        ribbonCol += uSunColor * (0.22 * smoothstep(0.55, 0.95, wisp) * sunT + phase * 0.52 * sunT) * mix(1.0, 0.45, effDust);

        float dens = d * vC.z * ageDecay * 1.18 * contactBoost;
        float stepA = 1.0 - exp(-dens * worldStep * 1.48);
        accum += trans * ribbonCol * stepA;
        trans *= (1.0 - stepA);
        if (trans < 0.03) break;
      }
    }

    // Thick creamy opacity right at the spinning tire/asphalt, gently more translucent downstream so curls layer
    float modeOp = mix(0.97, 0.87, smoothstep(0.0, 0.32, vT));
    float alpha = (1.0 - trans) * lifeFade * nearFade * min(0.98, uOpacity * modeOp) * vThin;
    if (alpha < 0.002) discard;
    vec3 outCol = accum / max(1.0 - trans, 1e-4);
    outCol = applyNightSmokeLight(outCol, vWorldPos, effDust, pWater);
    gl_FragColor = vec4(outCol * alpha, alpha);
    return;
  }

  // =========================================================================
  // MODE 4: LIGHT AIRY SPOKE-BLANKETING SMOKE
  // Soft, lightweight smoke wisps that seep into wheel spoke cutouts, fill
  // the mesh openings with misty haze, and whip outward into a silky plume.
  // =========================================================================
  if (uShaderMode > 3.5) {
    float jitter = hash12(gl_FragCoord.xy + fract(uTime * 15.1) * 100.0);
    const int STEPS = 3;
    float vapeRimTag = smoothstep(5.4, 7.6, abs(vC.w));
    // Honor solid spokes in front of inner rim smoke so smoke visibly weaves *between* the spoke cutouts
    float rimVis = mix(vis, max(vis, smoothstep(-0.004, 0.036, sceneDepth - front) * 0.86), vapeRimTag * 0.48);
    if (rimVis <= 0.003) discard;

    float isVapeV2 = step(4.5, uShaderMode);
    // V2 extra-thick initial exit window peaking strongly across 0.1-0.5s before blending into normal trail
    float v2EarlyThick = isVapeV2 * smoothstep(0.02, 0.10, vAge) * (1.0 - smoothstep(0.42, 0.76, vAge));
    float chord = 2.0 * zS * rimVis;
    float stepL = chord / float(STEPS);
    float worldStep = stepL * vRad;

    // Shared world/car-coherent noise phase (tiny per-particle offset only) so overlapping puffs fuse seamlessly without bubble edges!
    float flowTime = uTime + pSeed * 0.18;
    vec3 seedOff = vec3(pSeed * 0.32, pSeed * 0.20, pSeed * 0.24);
    float phase = mix(hg(cosT, -0.18), hg(cosT, 0.72), 0.45) * 0.28 * mix(1.0, 0.34, effDust);
    float youngK = 1.0 - smoothstep(0.0, 0.36, vT);
    float smallBoost = clamp(0.32 / max(vRad, 0.10), 1.0, 2.0);

    vec3 accum = vec3(0.0);
    float trans = 1.0;
    float cachedOcc = 0.0;
    bool hasOcc = false;

    for (int i = 0; i < STEPS; i++) {
      float fi = (float(i) + jitter) / float(STEPS);
      float zLocal = zS - fi * chord;
      vec3 P = vec3(vUv, zLocal);
      float r2s = mix(dot(P, P), r2 + zLocal * zLocal * 0.48, vJetMask * 0.45);
      vec3 Pr = P;
      Pr.xy = vec2(vRot.x * Pr.x - vRot.y * Pr.y, vRot.y * Pr.x + vRot.x * Pr.y);

      // Pure world-space anchoring (minor local Pr) so neighboring spoke/wake puffs share one continuous curl field
      vec3 dom = Pr * 0.38 + vWorldPos * 0.74 + seedOff;
      vec2 vf = vapeFluidField(dom, flowTime, r2s);
      float dBase = vf.x;
      float d = mix(dBase, clamp(dBase * 1.48 + 0.11 * smoothstep(0.95, 0.22, r2s), 0.0, 1.0), v2EarlyThick);
      float swirl = vf.y;
      if (d > 0.005) {
        if (!hasOcc) {
          cachedOcc = vapeFluidField(dom + Lv * 0.28, flowTime, clamp(r2s, 0.0, 1.0)).x;
          hasOcc = true;
        }
        float occ = cachedOcc * (1.0 - float(i) * 0.12);

        float sunTau = (occ * 0.85 + d * 0.22) * mix(1.0, 1.45, v2EarlyThick);
        float beer = exp(-sunTau);
        float powder = 1.0 - exp(-sunTau * 1.7);
        float scatter = mix(beer, beer * powder * 1.9, 0.36);

        float bump = clamp((d - occ) * 1.25, -0.22, 0.30);
        vec3 Nv = normalize(vec3(vUv * 0.38, zLocal + 0.14));
        vec3 Nw = normalize(mix(uCamRight * Nv.x + uCamUp * Nv.y + uCamBack * Nv.z, vec3(0.0, 1.0, 0.0), 0.46));
        float lit = clamp(dot(Nw, uSunDir) * 0.36 + 0.64 + bump * 0.32, 0.0, 1.0);
        float groundAO = mix(mix(0.72, 0.86, pWater), 1.0, smoothstep(-0.92, 0.16, vUv.y));
        float foldAO = mix(0.86, 1.06, clamp(1.0 - occ * 0.40, 0.0, 1.0));

        vec3 shadowCol = mix(mix(vec3(0.65, 0.71, 0.80), vec3(0.75, 0.81, 0.89), pWater), vec3(0.50, 0.34, 0.21), effDust);
        vec3 midCol = mix(mix(vec3(0.95, 0.97, 0.99), vec3(0.97, 0.99, 1.00), pWater), vec3(0.86, 0.65, 0.41), effDust);
        vec3 crestCol = mix(mix(vec3(1.15, 1.17, 1.20), vec3(1.19, 1.23, 1.27), pWater), vec3(1.05, 0.83, 0.56), effDust);

        vec3 stepCol = mix(shadowCol, midCol, smoothstep(0.08, 0.62, lit * (0.66 + 0.44 * scatter)));
        stepCol = mix(stepCol, crestCol, smoothstep(0.56, 0.96, lit) * (0.34 + 0.42 * swirl));
        stepCol *= groundAO * foldAO;
        stepCol += uSunColor * (0.08 * smoothstep(0.42, 0.88, swirl) * beer + phase * 0.34 * beer) * mix(1.0, 0.36, effDust);

        float rimBoost = mix(0.86, 1.14, youngK) * (1.0 + 0.18 * vapeRimTag) * smallBoost * mix(1.0, 2.25, v2EarlyThick);
        float dens = d * vC.z * ageDecay * rimBoost;
        float stepA = 1.0 - exp(-dens * worldStep * mix(1.46, 2.65, v2EarlyThick));
        accum += trans * stepCol * stepA;
        trans *= (1.0 - stepA);
        if (trans < 0.035) break;
      }
    }

    float modeOp = mix(mix(0.78, 0.74, smoothstep(0.0, 0.45, vT)), 0.95, v2EarlyThick);
    float alpha = (1.0 - trans) * lifeFade * nearFade * min(mix(0.86, 0.96, v2EarlyThick), uOpacity * modeOp) * vThin;
    if (alpha < 0.002) discard;
    vec3 outCol = accum / max(1.0 - trans, 1e-4);
    outCol = mix(outCol, outCol * 1.10 + vec3(0.04, 0.06, 0.08), pWater * 0.55);
    outCol = applyNightSmokeLight(outCol, vWorldPos, effDust, pWater);
    gl_FragColor = vec4(outCol * alpha, alpha);
    return;
  }

  // =========================================================================
  // MODE 3: CHIMERA SOFT (Organic windswept Chimera 3D swirls + Classic natural beauty)
  // World-continuous non-circular erosion + luminous atmospheric lighting (no round balls!)
  // =========================================================================
  if (uShaderMode > 2.5) {
    float flowTime = uTime + pSeed * 2.5;
    // Anchor domain strongly in world space so overlapping puffs fuse into one continuous swirling plume
    vec2 uvR = vec2(vRot.x * vUv.x - vRot.y * vUv.y, vRot.y * vUv.x + vRot.x * vUv.y);
    vec3 seedOff = vec3(pSeed * 13.0, pSeed * 7.0, pSeed * 5.0);
    vec3 P1 = vec3(uvR, zS * 0.52);
    vec3 P2 = vec3(uvR * 1.12, -zS * 0.26);
    vec3 dom1 = P1 * 0.92 + vWorldPos * 0.52 + seedOff;
    vec3 dom2 = P2 * 0.84 + vWorldPos * 0.46 + seedOff + vec3(2.3, -1.1, 1.7);

    vec2 cf1 = chimeraSoftField(dom1, flowTime, r2);
    vec2 cf2 = chimeraSoftField(dom2, flowTime, r2 * 0.94);

    float d = cf1.x * 0.64 + cf2.x * 0.36;
    float swirlTex = cf1.y * 0.62 + cf2.y * 0.38;
    if (d <= 0.002) discard;

    // Smooth optical depth: dense & creamy near the tire/asphalt, airy & feathery along outer edges
    float youngK = 1.0 - smoothstep(0.0, 0.34, vT);
    float dens = d * vC.z * ageDecay * mix(0.88, 1.48, youngK);
    float thick = 2.0 * zS * vRad * vis;
    float tau = dens * thick * mix(0.68, 1.08, youngK);
    float alpha = (1.0 - exp(-tau)) * lifeFade * nearFade * min(0.92, uOpacity * mix(0.82, 0.94, youngK)) * vThin;
    if (alpha < 0.0015) discard;

    // Gentle internal vorticity fold relief (no harsh dark bands!)
    float dSun = chimeraSoftField(dom1 + Lv * 0.34, flowTime, r2).x;
    float bump = clamp((cf1.x - dSun) * 1.65, -0.28, 0.34);

    // Flatten the per-particle sphere normal slightly toward sky-up so particles fuse instead of reading as balls
    vec3 Nv = normalize(vec3(vUv * 0.52, zS));
    vec3 Nw = normalize(mix(uCamRight * Nv.x + uCamUp * Nv.y + uCamBack * Nv.z, vec3(0.0, 1.0, 0.0), 0.38));

    // Authentic Classic atmospheric scattering (always bright, clean, and harmonious with every stage!)
    vec3 Pm = vec3(vUv * 0.55, 0.0);
    float b = dot(Pm, Lv);
    float exitDist = -b + sqrt(max(b * b + 1.0 - dot(Pm.xy, Pm.xy), 0.0));
    float sunTau = exitDist * vRad * (0.20 + dens * 0.58 + dSun * 0.18) * vC.z * ageDecay * 0.62;
    float sunT = mix(0.42, 1.0, exp(-sunTau));

    float wrap = clamp(dot(Nw, uSunDir) * 0.42 + 0.58 + bump * 0.48, 0.0, 1.0);
    float phase = mix(hg(cosT, -0.20), hg(cosT, 0.72), 0.44) * 0.26 * mix(1.0, 0.34, effDust);
    float thin = 1.0 - exp(-tau * 1.05);
    float core = exp(-tau * 0.45);

    vec3 sky = mix(effGroundCol, effSkyCol, Nw.y * 0.5 + 0.5);
    vec3 direct = uSunColor * sunT * (0.50 * wrap * wrap + 1.38 * phase * (0.38 + 0.62 * (1.0 - thin * 0.5)));
    vec3 amb = sky * mix(0.68, 1.04, core * 0.65 + 0.35) * (0.90 + 0.18 * wrap);
    vec3 col = baseAlbedo * (direct * 0.62 + amb * 0.88);
    // Soft luminous silk highlight along swirling Chimera eddies (tinted warm on dirt, crisp white on water spray)
    vec3 specTint = mix(uSunColor, baseAlbedo * uSunColor, effDust * 0.75);
    col += specTint * (0.055 * smoothstep(0.42, 0.88, swirlTex) * sunT + phase * 0.42 * (1.0 - core) * sunT);
    // Extra airy brightness on clean rally water-spray plumes so they pop against dark wet mud
    col = mix(col, col * 1.16 + vec3(0.06, 0.08, 0.10), pWater * 0.65);
    col = applyNightSmokeLight(col, vWorldPos, effDust, pWater);

    gl_FragColor = vec4(col * alpha, alpha);
    return;
  }

  // =========================================================================
  // MODE 2: VOLUMETRIC BILLOW 3D (Shadertoy 4dK3zc sculpted cloud)
  // Thick, plush, high-contrast cauliflower smoke & gravel billows like the 3 photos
  // =========================================================================
  if (uShaderMode > 1.5) {
    float jitter = hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 100.0);
    const int STEPS = 5;
    float chord = 2.0 * zS * vis;
    float stepL = chord / float(STEPS);
    float worldStep = stepL * vRad;

    vec3 seedOff = vec3(pSeed * 43.0, pSeed * 23.0, pSeed * 17.0);
    float phase = mix(hg(cosT, -0.18), hg(cosT, 0.65), 0.38) * 0.28 * mix(1.0, 0.32, effDust);

    vec3 accum = vec3(0.0);
    float trans = 1.0;

    for (int i = 0; i < STEPS; i++) {
      float fi = (float(i) + jitter) / float(STEPS);
      float zLocal = zS - fi * chord;
      vec3 P = vec3(vUv, zLocal);
      float r2s = dot(P, P);
      vec3 Pr = P;
      Pr.xy = vec2(vRot.x * Pr.x - vRot.y * Pr.y, vRot.y * Pr.x + vRot.x * Pr.y);
      vec3 dom = Pr * 1.35 + vWorldPos * 0.38 + seedOff;
      float d = billowDensity(dom, uTime + pSeed * 5.0, r2s);
      if (d > 0.015) {
        // 2-tap deep self-shadowing inside thick cauliflower cloud domes
        float dL1 = billowDensity(dom + Lv * 0.24, uTime + pSeed * 5.0, clamp(r2s, 0.0, 1.0));
        float dL2 = billowDensity(dom + Lv * 0.58, uTime + pSeed * 5.0, clamp(r2s + 0.12, 0.0, 1.0));
        float occ = dL1 * 0.62 + dL2 * 0.38;

        vec3 Nv = normalize(P + vec3(0.0, 0.0, 0.001));
        vec3 Nw = uCamRight * Nv.x + uCamUp * Nv.y + uCamBack * Nv.z;
        float sunTau = occ * 2.15 + d * 0.45;
        float beer = exp(-sunTau);
        // Pixar/Nubis Beer-Powder scattering: bright creamy tops + dramatic dark interior folds
        float powder = 1.0 - exp(-sunTau * 2.2);
        float scatter = mix(beer, beer * powder * 2.35, 0.55);
        float energy = clamp(scatter * 1.35 + exp(-sunTau * 0.35) * 0.22, 0.0, 1.5);

        float bump = clamp((d - dL1) * 3.8, -0.75, 0.85);
        float topLit = clamp(dot(Nw, uSunDir) * 0.55 + 0.45 + bump * 0.52, 0.0, 1.0);
        // Crisp dark ground-contact shadow underneath the low tire plume (matches photos 1 & 2)
        float groundAO = mix(mix(0.32, 0.65, pWater), 1.0, smoothstep(-0.95, 0.16, vUv.y));
        float creviceAO = mix(0.38, 1.12, clamp(1.0 - occ * 0.78, 0.0, 1.0));

        // High-contrast photo palette: creamy white tops (smoke/water) OR rich earthy ochre-brown (gravel)
        vec3 shadowCol = mix(mix(vec3(0.36, 0.42, 0.52), vec3(0.58, 0.66, 0.74), pWater), vec3(0.24, 0.13, 0.06), effDust);
        vec3 sunlitCol = mix(mix(vec3(1.16, 1.15, 1.14), vec3(1.24, 1.28, 1.32), pWater), vec3(1.08, 0.78, 0.46), effDust);
        vec3 colStep = mix(shadowCol, sunlitCol, smoothstep(0.08, 0.88, topLit * energy)) * creviceAO * groundAO;
        colStep += uSunColor * phase * 0.32 * beer * mix(1.0, 0.45, effDust);

        float dens = d * vC.z * ageDecay * 2.15 * contactBoost;
        float stepA = 1.0 - exp(-dens * worldStep * 1.95);
        accum += trans * colStep * stepA;
        trans *= (1.0 - stepA);
        if (trans < 0.02) break;
      }
    }

    float alpha = (1.0 - trans) * lifeFade * nearFade * min(1.0, uOpacity * 0.99) * vThin;
    if (alpha < 0.002) discard;
    vec3 outCol = accum / max(1.0 - trans, 1e-4);
    outCol = applyNightSmokeLight(outCol, vWorldPos, effDust, pWater);
    gl_FragColor = vec4(outCol * alpha, alpha);
    return;
  }

  // =========================================================================
  // MODE 0: CLASSIC (fast single-chord volumetric sphere FBM)
  // =========================================================================
  vec3 P = vec3(vUv, zS);
  P.xy = vec2(vRot.x * P.x - vRot.y * P.y, vRot.y * P.x + vRot.x * P.y);
  P.xz = vec2(0.8 * P.x - 0.6 * P.z, 0.6 * P.x + 0.8 * P.z);
  vec3 dom = P * 1.85 + vec3(pSeed * 41.0, pSeed * 13.0, pSeed * 7.0 + uTime * 0.14);
  float n1 = fbm3(dom);
  float edge = 1.0 - r2;
  float shape = smoothstep(0.0, 0.8, edge * (0.30 + 1.65 * n1));
  float dens = shape * (0.45 + 0.95 * n1) * vC.z * ageDecay;

  float thick = 2.0 * zS * vRad * vis;
  float tau = dens * thick * 0.62;
  float alpha = (1.0 - exp(-tau)) * lifeFade * nearFade * uOpacity * vThin;
  if (alpha < 0.0015) discard;

  vec3 Nv = normalize(vec3(vUv, zS));
  vec3 Nw = uCamRight * Nv.x + uCamUp * Nv.y + uCamBack * Nv.z;
  vec3 Pm = vec3(vUv, 0.0);
  float b = dot(Pm, Lv);
  float exitDist = -b + sqrt(max(b * b + 1.0 - r2, 0.0));
  float sunTau = exitDist * vRad * (0.35 + dens * 1.1) * vC.z * ageDecay * 0.85;
  float sunT = exp(-sunTau);

  float nL = fbm3(dom + Lv * 0.42);
  float bump = clamp((n1 - nL) * 2.4, -0.55, 0.55);
  float wrap = clamp(dot(Nw, uSunDir) * 0.5 + 0.5 + bump * 0.40, 0.0, 1.0);
  float phase = mix(hg(cosT, -0.22), hg(cosT, 0.74), 0.42) * 0.26 * mix(1.0, 0.36, effDust);

  float thin = 1.0 - exp(-tau * 1.2);
  vec3 sky = mix(effGroundCol, effSkyCol, Nw.y * 0.5 + 0.5);
  float core = exp(-tau * 0.55);
  vec3 direct = uSunColor * sunT * (0.50 * wrap * wrap + 1.55 * phase * (0.35 + 0.65 * (1.0 - thin * 0.5)));
  vec3 amb = sky * mix(0.52, 1.0, core * 0.7 + 0.3) * (0.85 + 0.25 * wrap);
  vec3 col = baseAlbedo * (direct * 0.62 + amb * 0.82);
  col += mix(uSunColor, baseAlbedo * uSunColor, effDust * 0.7) * phase * 0.55 * (1.0 - core) * sunT;
  col = mix(col, col * 1.14 + vec3(0.05, 0.07, 0.09), pWater * 0.6);
  col = applyNightSmokeLight(col, vWorldPos, effDust, pWater);

  gl_FragColor = vec4(col * alpha, alpha);
}`;

export class SmokeSystem {
  readonly scene = new THREE.Scene();
  readonly material: THREE.ShaderMaterial;
  capacity: number;
  time = 0;
  alive = 0;
  style: SmokeStyle = "smoke";
  shaderMode: SmokeShaderMode = "vape_fluid";
  gravel = false;
  wetMode = false;
  dryDirtMode = false;
  private rise = RISE;
  private master: Float32Array;
  private gpu: Float32Array;
  private head = 0;
  private buffer: THREE.InstancedInterleavedBuffer;
  private geometry: THREE.InstancedBufferGeometry;
  private mesh: THREE.Mesh;
  private ids: Uint32Array;
  private keys: Uint16Array;
  private tmp: Uint32Array;
  private sorted: Uint32Array;
  private counts = new Uint32Array(256);
  private camPos = new THREE.Vector3();

  constructor(capacity = 9000) {
    this.capacity = capacity;
    this.master = new Float32Array(capacity * STRIDE);
    this.gpu = new Float32Array(capacity * STRIDE);
    for (let i = 0; i < capacity; i++) this.master[i * STRIDE + 3] = -1e9;
    this.ids = new Uint32Array(capacity);
    this.keys = new Uint16Array(capacity);
    this.tmp = new Uint32Array(capacity);
    this.sorted = new Uint32Array(capacity);

    const quad = new THREE.PlaneGeometry(2, 2);
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.index = quad.index;
    this.geometry.setAttribute("position", quad.getAttribute("position"));
    this.buffer = new THREE.InstancedInterleavedBuffer(this.gpu, STRIDE, 1);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute("aA", new THREE.InterleavedBufferAttribute(this.buffer, 4, 0));
    this.geometry.setAttribute("aB", new THREE.InterleavedBufferAttribute(this.buffer, 4, 4));
    this.geometry.setAttribute("aC", new THREE.InterleavedBufferAttribute(this.buffer, 4, 8));
    this.geometry.instanceCount = 0;

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tDepth: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uNear: { value: 0.3 },
        uFar: { value: 9000 },
        uTime: { value: 0 },
        uWind: { value: WIND.clone() },
        uRise: { value: RISE },
        uKd: { value: KD },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
        uCamBack: { value: new THREE.Vector3(0, 0, 1) },
        uSunDir: { value: SUN_DIR.clone() },
        uSunColor: { value: new THREE.Color(SUN_COLOR).multiplyScalar(2.9) },
        uSkyColor: { value: new THREE.Color(0.50, 0.62, 0.86).multiplyScalar(0.95) },
        uGroundColor: { value: new THREE.Color(0.34, 0.30, 0.26) },
        uOpacity: { value: 1.0 },
        uAlbedo: { value: new THREE.Color(0.94, 0.945, 0.96) },
        uDust: { value: 0 },
        uDirt: { value: 0 },
        uNearFade: { value: new THREE.Vector2(0.35, 2.2) },
        uNearFloor: { value: 1 },
        uGrow: { value: 6.2 },
        uShaderMode: { value: 4 }, // default to Vape Fluid (thick swirling wheel-spoke vapor)
        uNight: { value: 0 },
        uNightBrake: { value: 0 },
        uCars: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -1e5, 0, 0)) },
        uCarN: { value: 0 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  setSurfaceContext(gravel: boolean, wet: boolean) {
    this.gravel = gravel;
    this.wetMode = wet;
    this.setStyle(this.style);
  }

  /**
   * White tyre smoke, warm earthy gravel dust, snow powder, or hybrid after-rain spray.
   * On wet gravel stages, "spray" uses rich damp-earth brown on mud and smoothly switches
   * per-wheel to bright silky-white rally water spray inside puddles via packed pWater.
   */
  setStyle(style: SmokeStyle) {
    this.style = style;
    const u = this.material.uniforms;
    const loose = style !== "smoke";
    const wetGravelSpray = style === "spray" && this.gravel;
    this.rise = style === "spray" ? 0.11 : loose ? 0.14 : RISE;
    u.uRise.value = this.rise;
    u.uDust.value = style === "dust" ? 1 : wetGravelSpray ? 0.94 : style === "snow" ? 0.35 : style === "spray" ? 0.0 : 0;
    u.uDirt.value = style === "dust" || wetGravelSpray ? 1 : 0;
    u.uGrow.value = style === "spray" ? 4.8 : loose ? 6.6 : 4.8;
    u.uOpacity.value = style === "spray" ? (this.gravel ? 0.88 : 0.78) : loose ? 1.05 : 0.92;
    if (style === "dust") {
      if (this.dryDirtMode) {
        // Sun-baked arid golden-tan / creamy terracotta dust (matches Valvoline BRZ photo)
        u.uAlbedo.value.setRGB(0.93, 0.71, 0.46);
        u.uSkyColor.value.setRGB(0.76, 0.63, 0.48);
        u.uGroundColor.value.setRGB(0.48, 0.29, 0.14);
      } else {
        // Rich, unmistakable warm earthy dirt / ochre-terracotta gravel dust
        u.uAlbedo.value.setRGB(0.84, 0.58, 0.35);
        u.uSkyColor.value.setRGB(0.68, 0.55, 0.43);
        u.uGroundColor.value.setRGB(0.37, 0.24, 0.14);
      }
    } else if (style === "snow") {
      u.uAlbedo.value.setRGB(0.96, 0.97, 1.0);
      u.uSkyColor.value.setRGB(0.62, 0.72, 0.94);
      u.uGroundColor.value.setRGB(0.72, 0.78, 0.88);
    } else if (style === "spray") {
      if (this.gravel) {
        // Damp muddy-earth brown when tires are on dirt; puddles override per-particle to bright white water spray
        u.uAlbedo.value.setRGB(0.70, 0.48, 0.28);
        u.uSkyColor.value.setRGB(0.60, 0.50, 0.40);
        u.uGroundColor.value.setRGB(0.30, 0.20, 0.12);
      } else {
        // Luminous cool silky-white rally water mist on wet asphalt
        u.uAlbedo.value.setRGB(0.92, 0.96, 1.00);
        u.uSkyColor.value.setRGB(0.72, 0.82, 0.94);
        u.uGroundColor.value.setRGB(0.42, 0.47, 0.54);
      }
    } else {
      u.uAlbedo.value.setRGB(0.96, 0.95, 0.96);
      u.uSkyColor.value.setRGB(0.62, 0.68, 0.90);
      u.uGroundColor.value.setRGB(0.36, 0.31, 0.27);
    }
    this.syncAtmosphere();
  }

  /** Switch live between Fluid Vape, Fluid Vape V2, Chimera Soft, Chimera 3D (4tGfDW), Billow 3D (4dK3zc), and Classic. */
  setShaderMode(mode: SmokeShaderMode) {
    this.shaderMode = mode;
    this.material.uniforms.uShaderMode.value =
      mode === "chimera" ? 1 : mode === "volumetric" ? 2 : mode === "chimera_soft" ? 3 : mode === "vape_fluid" ? 4 : mode === "vape_fluid_v2" ? 5 : 0;
  }

  /** Sync particle sun direction & sun color from current active stage atmosphere. */
  syncAtmosphere() {
    const u = this.material.uniforms;
    u.uSunDir.value.copy(SUN_DIR);
    u.uSunColor.value.copy(SUN_COLOR).multiplyScalar(3.15);
  }

  /** Switch live night-rally volumetric tail-light & headlight smoke lighting. */
  setNight(on: boolean, brake = 0) {
    this.material.uniforms.uNight.value = on ? 1.0 : 0.0;
    this.material.uniforms.uNightBrake.value = clamp(brake, 0, 1);
  }

  /** Where the cars are (up to 8): world base pos + yaw so smoke physically wraps around the body without clipping. */
  setCar(i: number, x: number, y: number, z: number, yaw = 0) {
    if (i < 8) (this.material.uniforms.uCars.value as THREE.Vector4[])[i].set(x, y, z, yaw);
  }

  setCarCount(n: number) {
    this.material.uniforms.uCarN.value = Math.min(8, n);
  }

  /** Distance range over which particles fade in front of the lens (a chase camera sits in the car's own trail). */
  setNearFade(start: number, end: number, floor = 1) {
    this.material.uniforms.uNearFade.value.set(start, end);
    this.material.uniforms.uNearFloor.value = floor;
  }

  clear() {
    for (let i = 0; i < this.capacity; i++) this.master[i * STRIDE + 3] = -1e9;
    this.geometry.instanceCount = 0;
    this.alive = 0;
  }

  emit(px: number, py: number, pz: number, vx: number, vy: number, vz: number, birth: number, life: number, seed: number, r0: number, dens: number, spin: number, waterMask = 0) {
    const o = this.head * STRIDE;
    const m = this.master;
    const packedSeed = (waterMask > 0.01 ? Math.round(clamp(waterMask, 0, 1) * 15) : 0) + (seed - Math.floor(seed)) * 0.999;
    m[o] = px; m[o + 1] = py; m[o + 2] = pz; m[o + 3] = birth;
    m[o + 4] = vx; m[o + 5] = vy; m[o + 6] = vz; m[o + 7] = life;
    m[o + 8] = packedSeed; m[o + 9] = r0; m[o + 10] = dens; m[o + 11] = spin;
    this.head = (this.head + 1) % this.capacity;
  }

  /** Cull dead particles, depth sort (radix, back-to-front) and upload. Time is advanced by the owner. */
  update(camera: THREE.PerspectiveCamera) {
    const t = this.time;
    const m = this.master;
    camera.getWorldPosition(this.camPos);
    const cx = this.camPos.x, cy = this.camPos.y, cz = this.camPos.z;
    let n = 0;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * STRIDE;
      const age = t - m[o + 3];
      if (age < 0 || age >= m[o + 7]) continue;
      const e = 1 - Math.exp(-KD * age);
      const a1 = e / KD;
      const a2 = age - a1;
      const px = m[o] + m[o + 4] * a1 + WIND.x * a2 - cx;
      const py = m[o + 1] + m[o + 5] * a1 + (WIND.y + this.rise) * a2 - cy;
      const pz = m[o + 2] + m[o + 6] * a1 + WIND.z * a2 - cz;
      const d = Math.sqrt(px * px + py * py + pz * pz);
      this.keys[n] = Math.min(65535, (d * 160) | 0);
      this.ids[n] = i;
      n++;
    }
    if (n > 1) {
      // LSD radix sort on the 16-bit keys, descending distance (far first)
      const counts = this.counts;
      for (let pass = 0; pass < 2; pass++) {
        const shift = pass * 8;
        counts.fill(0);
        for (let k = 0; k < n; k++) counts[255 - ((this.keys[pass === 0 ? k : this.sorted[k]] >> shift) & 255)]++;
        let sum = 0;
        for (let b = 0; b < 256; b++) {
          const c = counts[b];
          counts[b] = sum;
          sum += c;
        }
        if (pass === 0) {
          for (let k = 0; k < n; k++) this.tmp[counts[255 - (this.keys[k] & 255)]++] = k;
          for (let k = 0; k < n; k++) this.sorted[k] = this.tmp[k];
        } else {
          for (let k = 0; k < n; k++) {
            const idx = this.sorted[k];
            this.tmp[counts[255 - (this.keys[idx] >> 8)]++] = idx;
          }
        }
      }
    } else if (n === 1) {
      this.tmp[0] = 0;
    }
    const order = this.tmp;
    const g = this.gpu;
    for (let k = 0; k < n; k++) {
      const s = this.ids[order[k]] * STRIDE;
      const d = k * STRIDE;
      g[d] = m[s]; g[d + 1] = m[s + 1]; g[d + 2] = m[s + 2]; g[d + 3] = m[s + 3];
      g[d + 4] = m[s + 4]; g[d + 5] = m[s + 5]; g[d + 6] = m[s + 6]; g[d + 7] = m[s + 7];
      g[d + 8] = m[s + 8]; g[d + 9] = m[s + 9]; g[d + 10] = m[s + 10]; g[d + 11] = m[s + 11];
    }
    this.alive = n;
    this.geometry.instanceCount = n;
    this.buffer.clearUpdateRanges();
    if (n > 0) this.buffer.addUpdateRange(0, n * STRIDE);
    this.buffer.needsUpdate = n > 0;
  }

  /** Per-frame uniforms that depend on the camera and the scene depth buffer. */
  prepare(camera: THREE.PerspectiveCamera, depth: THREE.Texture, w: number, h: number) {
    const u = this.material.uniforms;
    u.tDepth.value = depth;
    u.uResolution.value.set(w, h);
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uTime.value = this.time;
    const e = camera.matrixWorld.elements;
    u.uCamRight.value.set(e[0], e[1], e[2]);
    u.uCamUp.value.set(e[4], e[5], e[6]);
    u.uCamBack.value.set(e[8], e[9], e[10]);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/**
 * Contact-patch emitters. "smoke": two independent rear-tyre emitters driven by friction power and
 * tyre temperature. "dust": all four wheels lift gravel dust — a rolling component that grows with
 * speed plus a slip component, and a spray of roost thrown back by the spinning rear tyres.
 */
export class SmokeEmitters {
  private acc = [0, 0, 0, 0];
  private prev: { x: number; y: number; z: number; ok: boolean }[] = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, z: 0, ok: false }));
  /** current emission intensity per wheel (FL, FR, RL, RR) */
  intensity = [0, 0, 0, 0];
  maxRate = 300;
  densityScale = 1;
  style: SmokeStyle = "smoke";

  reset() {
    this.acc = [0, 0, 0, 0];
    for (const p of this.prev) p.ok = false;
  }

  /** Dust / tyre-smoke burst when the car lands after a crest. */
  burst(sys: SmokeSystem, car: Vehicle, strength: number) {
    const dust = this.style !== "smoke"; // dust, spray and snow powder behave alike
    const n = Math.floor((dust ? 9 : 5) + (dust ? 22 : 16) * strength);
    for (const w of car.wheels) {
      const pm = sys.wetMode ? puddleAtWorld(w.cx, w.cz, 0.40) : 0;
      const wm = sys.wetMode ? (sys.gravel ? smoothstep(0.18, 0.50, pm) : smoothstep(0.10, 0.35, pm)) : 0;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = (1.2 + 3.2 * Math.random()) * (0.4 + strength) * (dust ? 1.35 : 1);
        sys.emit(
          w.cx + (Math.random() - 0.5) * 0.3, w.roadY + 0.08, w.cz + (Math.random() - 0.5) * 0.3,
          w.vwx * 0.25 + Math.cos(a) * sp, 0.8 + 2.2 * Math.random() * strength, w.vwz * 0.25 + Math.sin(a) * sp,
          sys.time, (dust ? 2.4 : 1.6) + 1.8 * Math.random(), Math.random(), (dust ? 0.45 : 0.35) + 0.35 * Math.random(), ((dust ? 0.28 : 0.22) + 0.2 * strength) * this.densityScale, (Math.random() - 0.5) * 0.5, wm
        );
      }
    }
  }

  /** Seed a realistic car-height billowing trail behind the car (for instant dramatic drift showcase entries). */
  seedTrail(sys: SmokeSystem, x: number, y: number, z: number, fx: number, fz: number, len = 24, count = 80) {
    const dust = this.style !== "smoke";
    const sculpted = sys.shaderMode !== "classic";
    const rx = fz;
    const rz = -fx;
    for (let i = 0; i < count; i++) {
      const f = i / Math.max(1, count - 1);
      const dist = 1.6 + f * len;
      const spread = (0.55 + f * (sculpted ? 1.8 : 3.2)) * (Math.random() - 0.5) * 2;
      const px = x - fx * dist + rx * spread;
      const pz = z - fz * dist + rz * spread;
      const py = y + 0.18 + Math.random() * (sculpted ? 0.45 + f * 0.95 : 1.0 + f * 2.2);
      const r0 = sculpted
        ? (0.28 + Math.random() * 0.28) * (1 + f * 0.65)
        : (0.65 + Math.random() * 0.85) * (1 + f * 0.7);
      const life = (dust ? 2.6 : 2.1) + Math.random() * 1.5;
      const dens = (dust ? 0.30 : 0.26) * (0.75 + 0.45 * Math.random()) * this.densityScale;
      sys.emit(
        px, py, pz,
        -fx * (1.2 + Math.random() * 2.0) + (Math.random() - 0.5) * 1.1,
        sculpted ? 0.18 + Math.random() * 0.45 : 0.55 + Math.random() * 1.1,
        -fz * (1.2 + Math.random() * 2.0) + (Math.random() - 0.5) * 1.1,
        sys.time - f * 0.55,
        life,
        Math.random(),
        r0,
        dens,
        (Math.random() - 0.5) * 0.75
      );
    }
  }

  update(sys: SmokeSystem, car: Vehicle, dt: number) {
    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    const drift = Math.min(Math.abs(car.driftAngle) / 0.5, 1);
    const accel = Math.min(Math.abs(car.axF) / 6, 1);
    const dust = this.style !== "smoke";
    const vapeV2 = sys.shaderMode === "vape_fluid_v2";
    const vapeMode = sys.shaderMode === "vape_fluid" || vapeV2;
    const startWheel = dust || vapeMode ? 0 : 2;
    for (let k = startWheel; k < 4; k++) {
      const w = car.wheels[k];
      const p = this.prev[k];
      const rear = !w.front;
      let inten: number;
      const pm = sys.wetMode ? puddleAtWorld(w.cx, w.cz, 0.40) : 0;
      // On dirt in Wet mode: mud/tanah color outside puddles, pure luminous white water spray inside puddles!
      const wm = sys.wetMode
        ? this.style === "spray"
          ? sys.gravel
            ? smoothstep(0.14, 0.42, pm)
            : smoothstep(0.05, 0.30, pm) * 0.85 + 0.15
          : this.style === "dust"
            ? smoothstep(0.24, 0.58, pm)
            : smoothstep(0.20, 0.52, pm)
        : 0;
      const inPuddleBoost = sys.wetMode ? 1.0 + smoothstep(0.16, 0.55, pm) * (rear ? 0.65 : 1.15) : 1.0;

      if (dust) {
        if (car.air) {
          // no contact, no dust: the trail breaks cleanly while the car flies
          p.ok = false;
          this.intensity[k] = 0;
          continue;
        }
        const roll = clamp(Math.hypot(w.vwx, w.vwz) / 30, 0, 1.25);
        const slip = Math.pow(clamp(w.power / 11000, 0, 1.7), 0.8);
        inten = clamp(((rear ? 0.32 : 0.16) * roll + slip * (rear ? 1.0 : 0.5) * (1 + 0.3 * drift)) * inPuddleBoost, 0, 2.2);
      } else {
        // intensity from friction power at the contact patch (slip ratio, lateral slip, tyre force)
        // gated by tyre temperature so sustained slip builds dense smoke
        const heat = smoothstep(0.05, 0.85, w.heat);
        const slip = Math.pow(clamp((w.power - 7500) / 18000, 0, 1.5), 0.9);
        const boost = 1 + 0.45 * drift + 0.25 * accel + 0.35 * clamp(Math.abs(w.slipRatio), 0, 1);
        if (rear) {
          inten = clamp(slip * heat * boost, 0, 1.9);
        } else {
          // In Vape Fluid mode, front wheels also pull swirling fender & spoke vapor during drifts
          const rearAvg = (this.intensity[2] + this.intensity[3]) * 0.5;
          const frontDrift = smoothstep(0.14, 0.65, drift) * clamp(Math.max(slip * heat, rearAvg * 0.72), 0, 1.2);
          inten = frontDrift * 0.78;
        }
      }
      this.intensity[k] = inten;

      const side = w.left ? 1 : -1;
      const outX = cy * side;
      const outZ = -sy * side;
      const wheelR = car.cfg.wheelRadius;
      // Start main wake right behind & slightly outboard of the tire tread so it never spawns inside the quarter panel
      const cx = w.cx - sy * 0.24 + outX * 0.08;
      const cz = w.cz - cy * 0.24 + outZ * 0.08;
      const cyY = w.roadY + 0.04;
      if (!p.ok) {
        p.x = cx; p.y = cyY; p.z = cz; p.ok = true;
      }
      const denseMode = sys.shaderMode !== "classic";
      const rateScaleV2 = vapeV2 ? 1.22 : 1.0;
      const rateK = (dust
        ? rear
          ? vapeMode ? 0.74 : denseMode ? 0.56 : 0.52
          : vapeMode ? 0.44 : denseMode ? 0.28 : 0.20
        : rear
          ? vapeMode ? 0.74 : denseMode ? 0.50 : 0.30
          : vapeMode ? 0.42 : 0) * rateScaleV2;
      this.acc[k] += inten * this.maxRate * rateK * dt;
      let n = Math.floor(this.acc[k]);
      this.acc[k] -= n;
      n = Math.min(n, vapeV2 ? 48 : vapeMode ? 40 : denseMode ? 28 : 22);
      const sr = clamp(Math.abs(w.slipRatio), 0, 1);
      const spinSpeed = clamp(Math.abs(w.omega) * wheelR, 0, 42);
      const wheelRollFactor = clamp(spinSpeed / 16, 0.35, 1.8);

      for (let i = 0; i < n; i++) {
        const f = (i + Math.random()) / n;
        const birth = sys.time - dt * (1 - f);

        // ---- LAYER A & B (Sculpted modes): Dedicated wheel-arch / spoke-mesh mist & contact-patch transition
        const emitContact = denseMode && (rear || (dust && inten > 0.28)) && (vapeMode ? i % 4 === 1 : i % 4 === 0);
        const emitArchSwirl = vapeMode
          ? (rear || inten > 0.34 || drift > 0.24) && (i % 2 === 0 || (i % 5 === 3 && inten > 0.18))
          : denseMode && (rear || (dust && inten > 0.28)) && i % 4 === 1;

        if (emitContact) {
          // Smooth, overlapping contact-patch mist connecting tire scrub seamlessly into spoke & main wake
          const backOff = 0.04 + 0.24 * Math.random();
          const latOff = (vapeMode ? 0.01 : 0.05) + 0.14 * Math.random();
          const cpx = w.cx - sy * backOff + outX * latOff + (p.x - cx) * (1 - f) * 0.5;
          const cpz = w.cz - cy * backOff + outZ * latOff + (p.z - cz) * (1 - f) * 0.5;
          const cpy = w.roadY + 0.03 + 0.045 * Math.random();
          const r0 = (vapeMode ? 0.165 : 0.11) + 0.065 * Math.random() + 0.025 * Math.min(inten, 1.4);
          const life = (dust ? 0.92 : vapeMode ? 1.05 : 0.68) + 0.45 * Math.random();
          const dens = Math.min(vapeMode ? 0.66 : 1.02, (dust ? 0.52 : vapeMode ? 0.58 : 0.64) + 0.22 * Math.min(inten, 1.3)) * (0.85 + 0.3 * Math.random()) * this.densityScale * (this.style === "snow" ? 0.84 : 1);
          const scrubBack = (1.6 + 3.8 * sr) * (0.7 + 0.4 * Math.random());
          const scrubOut = (0.45 + 1.15 * Math.random()) * (1 + 0.65 * drift);
          const vx = w.vwx * (vapeMode ? 0.72 : 0.62) - sy * scrubBack + outX * scrubOut;
          const vy = 0.04 + 0.18 * Math.random();
          const vz = w.vwz * (vapeMode ? 0.72 : 0.62) - cy * scrubBack + outZ * scrubOut;
          const spin = side * (vapeMode ? 3.2 + 1.8 * Math.random() : 3.6 + 3.2 * Math.random()) * wheelRollFactor;
          sys.emit(cpx, cpy, cpz, vx, vy + wm * 0.35, vz, birth, life * (1 - wm * 0.25), Math.random(), r0 * (1 + wm * 0.2), dens * (1 + wm * 0.18), spin, wm);
          continue;
        }

        if (emitArchSwirl) {
          if (vapeMode) {
            // Coherent wheel-spoke mist veil: broad overlapping soft puffs fill the lower/rear spoke cutouts and sweep seamlessly into the wake!
            const basePhase = sys.time * 4.8 + k * 1.57 + f * 1.4;
            const theta = rear
              ? -Math.PI * 0.72 + ((basePhase % (Math.PI * 1.35)) + (Math.random() - 0.5) * 0.40)
              : -Math.PI * 0.68 + (((basePhase * 0.85) % (Math.PI * 0.78)) + (Math.random() - 0.5) * 0.24);
            const inSpokeGap = Math.random() < 0.78;
            const rArc = inSpokeGap
              ? wheelR * (0.28 + 0.56 * Math.random())
              : wheelR + 0.01 + 0.06 * Math.random();
            const latOut = inSpokeGap
              ? -0.02 + 0.11 * Math.random()
              : 0.03 + 0.11 * Math.random();
            const cth = Math.cos(theta);
            const sth = Math.sin(theta);
            const apx = w.cx - sy * (cth * rArc) + outX * latOut + (p.x - cx) * (1 - f) * 0.14;
            const apz = w.cz - cy * (cth * rArc) + outZ * latOut + (p.z - cz) * (1 - f) * 0.14;
            const apy = Math.max(w.roadY + 0.04, w.roadY + wheelR + sth * rArc);

            const tanSpd = (1.15 + 1.65 * Math.random()) * wheelRollFactor;
            const tanFwd = sth * tanSpd * 0.58 - (0.30 + 0.85 * sr);
            const tanUp = cth * tanSpd * 0.62 + 0.06;
            const flareOut = (inSpokeGap ? 0.12 + 0.24 * Math.random() : 0.24 + 0.48 * Math.random()) * (0.55 + 0.55 * drift);

            // Slightly larger soft puffs with balanced density so reduced particle count stays equally seamless & lush
            const r0 = ((inSpokeGap ? 0.148 : 0.172) + 0.055 * Math.random() + 0.02 * Math.min(inten, 1.3)) * (vapeV2 ? 1.15 : 1.0);
            const life = (dust ? 1.15 : 1.12) + 0.45 * Math.random();
            const dens = Math.min(vapeV2 ? 0.95 : 0.74, ((dust ? 0.48 : 0.56) + 0.20 * Math.min(inten, 1.3)) * (vapeV2 ? 1.32 : 1.0)) * (0.90 + 0.20 * Math.random()) * this.densityScale * (this.style === "snow" ? 0.84 : 1);
            const vx = w.vwx * 0.985 + sy * tanFwd + outX * flareOut;
            const vy = clamp(tanUp, -0.18, 1.25);
            const vz = w.vwz * 0.985 + cy * tanFwd + outZ * flareOut;
            const spin = side * (8.0 + 3.2 * Math.random()) * Math.max(1.0, wheelRollFactor);
            sys.emit(apx, apy, apz, vx, vy + wm * 0.35, vz, birth, life * (1 - wm * 0.20), Math.random(), r0 * (1 + wm * 0.18), dens * (1 + wm * 0.15), spin, wm);
            continue;
          }

          // Swirling vortex ribbon rolling UP & AROUND the spinning tire perimeter inside the outer wheel-arch gap
          // theta: -1.15 rad (rear-bottom) -> 0 (back of tire) -> +1.25 rad (top-rear arch lip)
          const theta = rear
            ? -1.15 + Math.random() * 2.40
            : -1.05 + Math.random() * 1.45; // front wheel dust erupts cleanly out the back of the front fender gap
          const rArc = wheelR + 0.035 + 0.065 * Math.random();
          const latOut = 0.11 + 0.10 * Math.random(); // strictly outboard of wheel tub so it hugs the fender lip without clipping body
          const cth = Math.cos(theta);
          const sth = Math.sin(theta);
          const apx = w.cx - sy * (cth * rArc) + outX * latOut + (p.x - cx) * (1 - f) * 0.35;
          const apz = w.cz - cy * (cth * rArc) + outZ * latOut + (p.z - cz) * (1 - f) * 0.35;
          const apy = Math.max(w.roadY + 0.04, w.roadY + wheelR + sth * rArc);

          // Tangential tire-rotation velocity (carries smoke up the back of the tire, then curls over lip & whips backward)
          const tanSpd = (1.15 + 1.95 * Math.random()) * wheelRollFactor;
          const tanFwd = sth * tanSpd * 0.55 - (1.05 + 2.2 * sr + 0.8 * Math.max(0, sth));
          const tanUp = cth * tanSpd * 0.72 + 0.15;
          const flareOut = (0.55 + 1.05 * Math.random()) * (1 + 0.55 * drift) * (0.75 + 0.5 * Math.max(0, sth));

          const r0 = 0.095 + 0.08 * Math.random() + 0.025 * Math.min(inten, 1.3);
          const life = (dust ? 0.78 : 0.62) + 0.42 * Math.random();
          const dens = Math.min(0.88, (dust ? 0.48 : 0.54) + 0.30 * Math.min(inten, 1.3)) * (0.85 + 0.3 * Math.random()) * this.densityScale * (this.style === "snow" ? 0.82 : 1);
          const vx = w.vwx * 0.72 + sy * tanFwd + outX * flareOut;
          const vy = clamp(tanUp, -0.1, 1.65);
          const vz = w.vwz * 0.72 + cy * tanFwd + outZ * flareOut;
          const spin = side * (4.4 + 3.6 * Math.random()) * wheelRollFactor;
          sys.emit(apx, apy, apz, vx, vy + wm * 0.45, vz, birth, life * (1 - wm * 0.22), Math.random(), r0 * (1 + wm * 0.22), dens * (1 + wm * 0.18), spin, wm);
          continue;
        }

        // ---- LAYER C: Main billowing wake trail flowing outboard & behind the rear quarter panel / bumper
        const px = p.x + (cx - p.x) * f + outX * (denseMode ? 0.05 + 0.10 * Math.random() : 0) + (Math.random() - 0.5) * (denseMode ? 0.12 : 0.18);
        const py = p.y + (cyY - p.y) * f + (rear && denseMode && i % 3 === 0 ? 0.08 + Math.random() * 0.18 : 0);
        const pz = p.z + (cz - p.z) * f + outZ * (denseMode ? 0.05 + 0.10 * Math.random() : 0) + (Math.random() - 0.5) * (denseMode ? 0.12 : 0.18);

        if (dust) {
          if (rear && wm < 0.65 && Math.random() < (vapeMode ? 0.08 : 0.16) * Math.min(1, w.slipSpeed / 5)) {
            const back = 3.5 + 7.0 * Math.random();
            const lat = (Math.random() - 0.5) * 1.4 + side * (0.4 + 0.9 * Math.random()) - Math.sign(w.vlat) * (1.0 + 2.4 * Math.random()) * Math.min(1, Math.abs(w.vlat) / 6);
            sys.emit(px, py, pz, w.vwx * 0.2 - sy * back + cy * lat, 1.2 + 2.6 * Math.random(), w.vwz * 0.2 - cy * back - sy * lat,
              birth, (vapeMode ? 0.55 : 0.38) + 0.4 * Math.random(), Math.random(), (vapeMode ? 0.17 : 0.09) + 0.09 * Math.random(), (vapeMode ? 0.58 : 1.25) + 0.18 * Math.random(), (Math.random() - 0.5) * 2, 0);
            continue;
          }
          const big = Math.random() < (denseMode ? 0.14 + 0.10 * drift : 0.18 + 0.14 * drift);
          const r0 = denseMode
            ? (0.20 + 0.16 * Math.random() + 0.10 * Math.min(inten, 1.4)) * (big ? 1.42 : 1) * (1 + 0.18 * drift) * (1 + wm * 0.18)
            : (0.44 + 0.42 * Math.random() + 0.26 * Math.min(inten, 1.4)) * (big ? 1.85 : 1) * (1 + 0.25 * drift);
          const life = (denseMode
            ? (2.0 + 1.4 * Math.random() + 0.5 * Math.min(inten, 1.5)) * (big ? 1.15 : 1)
            : (3.4 + 2.6 * Math.random() + 0.8 * Math.min(inten, 1.5)) * (big ? 1.25 : 1)) * (1 - wm * 0.36);
          const dens = Math.min(0.92, (denseMode ? 0.30 + 0.36 * Math.min(inten, 1.4) : 0.14 + 0.25 * Math.min(inten, 1.4)) * (1 + 0.30 * drift) * (0.78 + 0.45 * Math.random()) * this.densityScale * (1 + wm * 0.25)) * (this.style === "snow" ? 0.78 : 1);
          const thr = (0.9 + 3.4 * sr) + wm * 2.4;
          const vx = w.vwx * (0.26 + wm * 0.14) - sy * thr + outX * (0.42 + 0.85 * Math.random() + wm * 1.15) + (Math.random() - 0.5) * (denseMode ? 0.95 : 2.1);
          const vy = (denseMode ? 0.20 + 0.55 * Math.random() + 0.34 * inten : 0.65 + 1.4 * Math.random() + 0.75 * inten + 0.45 * drift) + wm * (0.55 + 0.75 * Math.random());
          const vz = w.vwz * (0.26 + wm * 0.14) - cy * thr + outZ * (0.42 + 0.85 * Math.random() + wm * 1.15) + (Math.random() - 0.5) * (denseMode ? 0.95 : 2.1);
          sys.emit(px, py, pz, vx, vy, vz, birth, life, Math.random(), r0, dens, side * (0.65 + 1.1 * Math.random()), wm);
        } else {
          const big = Math.random() < (vapeMode ? 0.22 + 0.14 * drift : denseMode ? 0.15 + 0.12 * drift : 0.18 + 0.16 * drift);
          const r0 = vapeMode
            ? (0.24 + 0.19 * Math.random() + 0.12 * Math.min(inten, 1.4)) * (big ? 1.48 : 1) * (1 + 0.24 * drift)
            : denseMode
              ? (0.20 + 0.17 * Math.random() + 0.10 * Math.min(inten, 1.4)) * (big ? 1.45 : 1) * (1 + 0.22 * drift)
              : (0.40 + 0.36 * Math.random() + 0.24 * Math.min(inten, 1.4)) * (big ? 1.8 : 1) * (1 + 0.32 * drift);
          const life = vapeMode
            ? (1.95 + 1.35 * Math.random() + 0.55 * Math.min(inten, 1.5)) * (big ? 1.18 : 1)
            : denseMode
              ? (1.55 + 1.15 * Math.random() + 0.45 * Math.min(inten, 1.5)) * (big ? 1.15 : 1)
              : (2.1 + 1.6 * Math.random() + 0.7 * Math.min(inten, 1.5)) * (big ? 1.25 : 1);
          const dens = vapeMode
            ? Math.min(0.98, (0.46 + 0.42 * Math.min(inten, 1.4)) * (1 + 0.35 * drift) * (0.86 + 0.32 * Math.random()) * this.densityScale)
            : denseMode
              ? Math.min(0.86, (0.28 + 0.30 * Math.min(inten, 1.4)) * (1 + 0.35 * drift) * (0.82 + 0.38 * Math.random()) * this.densityScale)
              : (0.095 + 0.13 * Math.min(inten, 1.4)) * (1 + 0.4 * drift) * (0.78 + 0.45 * Math.random()) * this.densityScale;
          const thr = (vapeMode ? 0.95 : 1.2) + 3.1 * sr;
          const vx = w.vwx * (vapeMode ? 0.42 : 0.34) - sy * thr + outX * (0.38 + 0.78 * Math.random()) + (Math.random() - 0.5) * (denseMode ? 0.85 : 1.8);
          const vy = vapeMode
            ? 0.14 + 0.42 * Math.random() + 0.26 * inten
            : denseMode
              ? 0.24 + 0.58 * Math.random() + 0.30 * inten
              : 0.85 + 1.45 * Math.random() + 0.75 * inten;
          const vz = w.vwz * (vapeMode ? 0.42 : 0.34) - cy * thr + outZ * (0.38 + 0.78 * Math.random()) + (Math.random() - 0.5) * (denseMode ? 0.85 : 1.8);
          sys.emit(px, py, pz, vx, vy, vz, birth, life, Math.random(), r0, dens, side * (0.85 + 1.35 * Math.random()), wm);
        }
      }
      p.x = cx; p.y = cyY; p.z = cz;
    }
  }
}
