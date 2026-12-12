import * as THREE from "three";
import type { Track } from "./track";
import type { Vehicle } from "./vehicle";
import type { CarDesign } from "./carModel";
import { clamp } from "./math";

type HeightFn = (x: number, z: number) => number;

interface NightCarLayout {
  mainLamps: [number, number, number][];
  auxLamps: [number, number, number][];
  hoodPod: { y: number; z: number; rotX: number } | null;
  tailLamps: [number, number, number][];
  beamOriginZ: number;
  rearBumperZ: number;
}

function getNightCarLayout(design: CarDesign): NightCarLayout {
  if (design === "customglb") {
    return {
      mainLamps: [
        [-0.64, 0.66, 2.08],
        [0.64, 0.66, 2.08],
      ],
      auxLamps: [
        [-0.36, 0.44, 2.18],
        [0.36, 0.44, 2.18],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.62, 0.78, -2.18],
        [0.62, 0.78, -2.18],
      ],
      beamOriginZ: 2.14,
      rearBumperZ: -2.26,
    };
  }
  if (design === "porsche924") {
    return {
      mainLamps: [
        [-0.58, 0.72, 1.88],
        [0.58, 0.72, 1.88],
      ],
      auxLamps: [
        [-0.36, 0.48, 2.08],
        [0.36, 0.48, 2.08],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.56, 0.72, -2.08],
        [0.56, 0.72, -2.08],
      ],
      beamOriginZ: 1.92,
      rearBumperZ: -2.14,
    };
  }
  if (design === "evo9") {
    return {
      mainLamps: [
        [-0.66, 0.62, 1.94],
        [0.66, 0.62, 1.94],
      ],
      auxLamps: [
        [-0.52, 0.40, 2.05],
        [0.52, 0.40, 2.05],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.62, 0.76, -2.06],
        [0.62, 0.76, -2.06],
      ],
      beamOriginZ: 1.98,
      rearBumperZ: -2.14,
    };
  }
  if (design === "imprezawrc") {
    return {
      mainLamps: [
        [-0.62, 0.66, 1.88],
        [0.62, 0.66, 1.88],
      ],
      auxLamps: [
        [-0.30, 0.46, 2.24],
        [0.30, 0.46, 2.24],
        [-0.69, 0.50, 1.92],
        [0.69, 0.50, 1.92],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.60, 0.76, -1.96],
        [0.60, 0.76, -1.96],
      ],
      beamOriginZ: 1.94,
      rearBumperZ: -2.18,
    };
  }
  if (design === "impreza99") {
    return {
      mainLamps: [
        [-0.51, 0.61, 1.99],
        [0.51, 0.61, 1.99],
      ],
      auxLamps: [
        [-0.64, 0.46, 1.96],
        [0.64, 0.46, 1.96],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.58, 0.71, -1.99],
        [0.58, 0.71, -1.99],
      ],
      beamOriginZ: 2.00,
      rearBumperZ: -2.20,
    };
  }
  if (design === "evo9dirt2") {
    return {
      mainLamps: [
        [-0.61, 0.61, 1.84],
        [0.61, 0.61, 1.84],
      ],
      auxLamps: [
        [-0.185, 0.70, 2.17],
        [0.185, 0.70, 2.17],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.62, 0.75, -2.03],
        [0.62, 0.75, -2.03],
      ],
      beamOriginZ: 1.90,
      rearBumperZ: -2.24,
    };
  }
  if (design === "porsche996") {
    return {
      mainLamps: [
        [-0.66, 0.69, 1.76],
        [0.66, 0.69, 1.76],
      ],
      auxLamps: [
        [-0.58, 0.42, 2.18],
        [0.58, 0.42, 2.18],
      ],
      hoodPod: null,
      tailLamps: [
        [-0.56, 0.72, -2.28],
        [0.56, 0.72, -2.28],
      ],
      beamOriginZ: 1.82,
      rearBumperZ: -2.44,
    };
  }
  if (design === "impreza") {
    return {
      mainLamps: [
        [-0.52, 0.605, 1.98],
        [0.52, 0.605, 1.98],
      ],
      auxLamps: [
        [-0.56, 0.36, 2.01],
        [0.56, 0.36, 2.01],
      ],
      hoodPod: { y: 0.77, z: 1.70, rotX: 0.22 },
      tailLamps: [
        [-0.55, 0.68, -2.02],
        [0.55, 0.68, -2.02],
      ],
      beamOriginZ: 1.98,
      rearBumperZ: -2.04,
    };
  }
  // Default: Celica GT-Four ST185 GLB
  return {
    mainLamps: [
      [-0.65, 0.63, 1.94],
      [0.65, 0.63, 1.94],
    ],
    auxLamps: [
      [-0.415, 0.612, 2.075],
      [0.415, 0.612, 2.075],
    ],
    hoodPod: null,
    tailLamps: [
      [-0.58, 0.74, -2.06],
      [0.58, 0.74, -2.06],
    ],
    beamOriginZ: 1.98,
    rearBumperZ: -2.09,
  };
}

/**
 * Radial glow + subtle 6-point photographic diffraction star sprite texture for rally LEDs,
 * halogen headlights, ruby tail-lights, and distant roadside stage lamps.
 */
function makeFlareTexture(starStrength = 0.45): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  const half = size / 2;

  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0.0, "rgba(255,255,255,1.0)");
  g.addColorStop(0.14, "rgba(255,255,255,0.92)");
  g.addColorStop(0.32, "rgba(255,255,255,0.34)");
  g.addColorStop(0.62, "rgba(255,255,255,0.08)");
  g.addColorStop(1.0, "rgba(255,255,255,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  if (starStrength > 0.01) {
    ctx.save();
    ctx.translate(half, half);
    const rays = [0, Math.PI / 3, (2 * Math.PI) / 3];
    for (const a of rays) {
      ctx.save();
      ctx.rotate(a);
      const rg = ctx.createLinearGradient(-half, 0, half, 0);
      rg.addColorStop(0.0, "rgba(255,255,255,0.0)");
      rg.addColorStop(0.42, `rgba(255,255,255,${(starStrength * 0.35).toFixed(3)})`);
      rg.addColorStop(0.5, `rgba(255,255,255,${starStrength.toFixed(3)})`);
      rg.addColorStop(0.58, `rgba(255,255,255,${(starStrength * 0.35).toFixed(3)})`);
      rg.addColorStop(1.0, "rgba(255,255,255,0.0)");
      ctx.fillStyle = rg;
      ctx.fillRect(-half, -1.6, size, 3.2);
      ctx.restore();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/** Soft view-angle-faded Fresnel additive volumetric light cone shader (no harsh cylinder edges). */
function makeBeamConeMaterial(color: number, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float along = pow(clamp(vUv.y, 0.0, 1.0), 1.65) * smoothstep(1.0, 0.92, vUv.y);
        float ndv = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float softEdge = pow(ndv, 1.75);
        float a = along * softEdge * uOpacity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

/** Conformed ground projection beam shader (lights up even custom-shader Wet/DryV2 road overlays). */
function makeGroundPoolMaterial(coreColor: number, rimColor: number, opacity: number, isRear = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCore: { value: new THREE.Color(coreColor) },
      uRim: { value: new THREE.Color(rimColor) },
      uOpacity: { value: opacity },
      uWetBoost: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uCore;
      uniform vec3 uRim;
      uniform float uOpacity;
      uniform float uWetBoost;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec2 gp = floor(vWorldPos.xz * 7.5);
        float sparkle = 0.86 + 0.28 * hash12(gp);
        ${
          isRear
            ? `
          // Twin crimson brake/tail-light splash strictly on ground behind rear bumper
          float lx = (vUv.x - 0.5) * 2.0;
          float lz = vUv.y;
          float dual = exp(-pow((abs(lx) - 0.18) / (0.24 + lz * 0.45), 2.0));
          float along = pow(clamp(1.0 - lz, 0.0, 1.0), 1.9) * smoothstep(0.0, 0.08, lz);
          float m = dual * along;
          vec3 col = mix(uRim, uCore, clamp(m * 1.3, 0.0, 1.0)) * sparkle;
          float a = m * uOpacity * uWetBoost;
          if (a < 0.002) discard;
          gl_FragColor = vec4(col * a, a);
        `
            : `
          // Sweeping dual-headlight + wide cornering pool projecting forward
          float lx = (vUv.x - 0.5) * 2.0;
          float lz = vUv.y;
          float spread = 0.16 + lz * 0.72;
          float dualCore = exp(-pow((abs(lx) - 0.10 - lz * 0.05) / (spread * 0.44), 2.0));
          float wideBeam = exp(-pow(lx / spread, 2.0));
          float along = pow(clamp(1.0 - lz, 0.0, 1.0), 1.35) * smoothstep(0.0, 0.05, lz);
          float hotSpot = exp(-pow(lx / (0.15 + lz * 0.24), 2.0)) * pow(clamp(1.0 - lz * 0.92, 0.0, 1.0), 1.85);
          float m = (wideBeam * 0.48 + dualCore * 0.52) * along;
          vec3 col = mix(uRim, uCore, clamp(hotSpot * 1.25 + 0.25, 0.0, 1.0)) * sparkle;
          float a = m * uOpacity * uWetBoost;
          if (a < 0.002) discard;
          gl_FragColor = vec4(col * a, a);
        `
        }
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

interface CarNightRig {
  root: THREE.Group;
  beamGroup: THREE.Group;
  frontPool: THREE.Mesh;
  frontPoolGeo: THREE.BufferGeometry;
  frontPoolMat: THREE.ShaderMaterial;
  rearPool: THREE.Mesh;
  rearPoolGeo: THREE.BufferGeometry;
  rearPoolMat: THREE.ShaderMaterial;
  frontFlares: { sprite: THREE.Sprite; baseOpacity: number; baseScale: number }[];
  coneMats: { mat: THREE.ShaderMaterial; baseOpacity: number }[];
  podGroup?: THREE.Group;
  tailFlares: THREE.Sprite[];
  tailLight?: THREE.PointLight;
  spotL?: THREE.SpotLight;
  spotR?: THREE.SpotLight;
  spotFill?: THREE.SpotLight;
  rimLight?: THREE.PointLight;
  poolLen: number;
  poolHalfW: number;
  rearLen: number;
  rearHalfW: number;
  beamOriginZ: number;
  rearBumperZ: number;
  smoothPitch: number;
  pitchInit: boolean;
  isPlayer: boolean;
  disposables: { dispose(): void }[];
}

/**
 * Night Rally lighting & atmosphere system:
 * - Starfield sky dome
 * - Per-car-design flush LED / halogen headlamp flares & pods locked 1:1 to car pitch/yaw/roll
 * - Self-leveling stabilized forward SpotLights + soft volumetric cones pivoted at the headlights
 * - Conformed ground light pools & gentle localized road tail-light splash (never bleeding red into cockpit)
 * - Roadside amber stage floodlight poles & spectator flashes
 */
export class NightRallySystem {
  readonly group = new THREE.Group();
  private starfield: THREE.Points;
  private starGeo: THREE.BufferGeometry;
  private starMat: THREE.PointsMaterial;
  private flareTex: THREE.CanvasTexture;
  private softFlareTex: THREE.CanvasTexture;
  private playerRig: CarNightRig;
  private rivalRigs: CarNightRig[] = [];
  private flashSprites: { sprite: THREE.Sprite; phase: number; speed: number; baseScale: number }[] = [];
  private disposables: { dispose(): void }[] = [];
  private _visible = false;
  private _wetBoost = 1.0;
  private lastTime = 0;

  constructor(
    track: Track,
    hf: HeightFn,
    rivalCount: number,
    isWet: boolean,
    playerDesign: CarDesign = "customglb",
    rivalDesigns: CarDesign[] = []
  ) {
    this._wetBoost = isWet ? 1.24 : 1.0;
    this.group.visible = false;
    this.flareTex = makeFlareTexture(0.24);
    this.softFlareTex = makeFlareTexture(0.06);
    this.disposables.push(this.flareTex, this.softFlareTex);

    // ---- 1. Twinkling starfield sky dome ----
    const starN = 2200;
    const sPos = new Float32Array(starN * 3);
    const sCol = new Float32Array(starN * 3);
    for (let i = 0; i < starN; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(0.06 + 0.94 * Math.pow(v, 0.72));
      const r = 2400;
      sPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      sPos[i * 3 + 1] = r * Math.cos(phi);
      sPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
      const tint = Math.random();
      const br = 0.45 + 0.55 * Math.pow(Math.random(), 1.8);
      if (tint < 0.25) {
        sCol[i * 3] = br * 0.78; sCol[i * 3 + 1] = br * 0.88; sCol[i * 3 + 2] = br;
      } else if (tint < 0.42) {
        sCol[i * 3] = br; sCol[i * 3 + 1] = br * 0.90; sCol[i * 3 + 2] = br * 0.74;
      } else {
        sCol[i * 3] = br; sCol[i * 3 + 1] = br; sCol[i * 3 + 2] = br;
      }
    }
    this.starGeo = new THREE.BufferGeometry();
    this.starGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
    this.starGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3));
    this.starMat = new THREE.PointsMaterial({
      size: 9.5,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    this.starfield = new THREE.Points(this.starGeo, this.starMat);
    this.starfield.frustumCulled = false;
    this.group.add(this.starfield);

    // ---- 2. Player car night lighting rig anchored to exact car design ----
    this.playerRig = this.createCarRig(true, true, playerDesign);

    // ---- 3. Rival / Tandem partner car night rigs ----
    const nR = Math.min(7, rivalCount);
    for (let i = 0; i < nR; i++) {
      this.rivalRigs.push(this.createCarRig(false, i === 0, rivalDesigns[i] ?? "celica"));
    }

    // ---- 4. Roadside amber stage floodlight poles & spectator flashes ----
    this.buildStageLamps(track, hf);
  }

  private createPoolMesh(segsZ: number, segsX: number, mat: THREE.ShaderMaterial, localDisposables: { dispose(): void }[]): { mesh: THREE.Mesh; geo: THREE.BufferGeometry } {
    const geo = new THREE.BufferGeometry();
    const vCount = (segsZ + 1) * (segsX + 1);
    const pos = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const idx = new Uint16Array(segsZ * segsX * 6);
    let uo = 0;
    for (let iz = 0; iz <= segsZ; iz++) {
      const v = iz / segsZ;
      for (let ix = 0; ix <= segsX; ix++) {
        uvs[uo++] = ix / segsX;
        uvs[uo++] = v;
      }
    }
    let io = 0;
    const st = segsX + 1;
    for (let iz = 0; iz < segsZ; iz++) {
      for (let ix = 0; ix < segsX; ix++) {
        const a = iz * st + ix;
        const b = a + 1;
        const c = a + st;
        const d = c + 1;
        idx[io++] = a; idx[io++] = c; idx[io++] = b;
        idx[io++] = b; idx[io++] = c; idx[io++] = d;
      }
    }
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    localDisposables.push(geo, mat);
    return { mesh, geo };
  }

  private createCarRig(isPlayer: boolean, withRealSpot: boolean, design: CarDesign): CarNightRig {
    const layout = getNightCarLayout(design);
    const localDisposables: { dispose(): void }[] = [];
    const root = new THREE.Group();
    root.rotation.order = "YXZ";
    this.group.add(root);

    // Pivoted right at the car's front headlights so stabilized beams stay 100% attached to the lenses
    const beamGroup = new THREE.Group();
    beamGroup.position.set(0, 0.62, layout.beamOriginZ);
    root.add(beamGroup);

    const lampColor = isPlayer ? 0xf2f7ff : 0xffdf9e;
    const beamColor = isPlayer ? 0xdbe9ff : 0xffcc7a;
    const poolCore = isPlayer ? 0xeef5ff : 0xffe4ad;
    const poolRim = isPlayer ? 0xffd79e : 0xffa642;

    const frontFlares: { sprite: THREE.Sprite; baseOpacity: number; baseScale: number }[] = [];
    const coneMats: { mat: THREE.ShaderMaterial; baseOpacity: number }[] = [];
    let podGroup: THREE.Group | undefined;

    if (isPlayer && layout.hoodPod) {
      podGroup = new THREE.Group();
      podGroup.position.set(0, layout.hoodPod.y, layout.hoodPod.z);
      podGroup.rotation.x = layout.hoodPod.rotX;
      root.add(podGroup);

      const podGeo = new THREE.BoxGeometry(0.92, 0.11, 0.22);
      const podMat = new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.42, metalness: 0.35 });
      const pod = new THREE.Mesh(podGeo, podMat);
      podGroup.add(pod);
      localDisposables.push(podGeo, podMat);

      const ledGeo = new THREE.CircleGeometry(0.052, 12);
      const ledMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.75, 1.9, 2.15) });
      localDisposables.push(ledGeo, ledMat);
      for (const lx of [-0.34, -0.115, 0.115, 0.34]) {
        const disc = new THREE.Mesh(ledGeo, ledMat);
        disc.position.set(lx, 0, 0.112);
        podGroup.add(disc);
        const fMat = new THREE.SpriteMaterial({
          map: this.flareTex,
          color: 0xeaf4ff,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const sp = new THREE.Sprite(fMat);
        sp.position.set(lx, 0, 0.13);
        sp.scale.set(0.46, 0.46, 1);
        podGroup.add(sp);
        frontFlares.push({ sprite: sp, baseOpacity: 0.45, baseScale: 0.46 });
        localDisposables.push(fMat);
      }
    }

    // Auxiliary / bumper / grille pod flares mounted flush on each car's built-in lamps
    for (const [ax, ay, az] of layout.auxLamps) {
      const fogMat = new THREE.SpriteMaterial({
        map: this.flareTex,
        color: 0xfff0d4,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const fsp = new THREE.Sprite(fogMat);
      fsp.position.set(ax, ay, az + 0.015);
      fsp.scale.set(0.50, 0.50, 1);
      root.add(fsp);
      frontFlares.push({ sprite: fsp, baseOpacity: 0.44, baseScale: 0.50 });
      localDisposables.push(fogMat);
    }

    // Main left & right headlight flares (locked to chassis) + volumetric beam cones (inside beamGroup)
    for (let li = 0; li < layout.mainLamps.length; li++) {
      const [hx, hy, hz] = layout.mainLamps[li];
      const sx = Math.sign(hx) || 1;
      const baseOp = isPlayer ? 0.54 : 0.48;
      const baseSc = isPlayer ? 0.72 : 0.64;
      const hMat = new THREE.SpriteMaterial({
        map: this.flareTex,
        color: lampColor,
        transparent: true,
        opacity: baseOp,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const hsp = new THREE.Sprite(hMat);
      hsp.position.set(hx, hy, hz + 0.015);
      hsp.scale.set(baseSc, baseSc, 1);
      root.add(hsp);
      frontFlares.push({ sprite: hsp, baseOpacity: baseOp, baseScale: baseSc });
      localDisposables.push(hMat);

      const coneLen = isPlayer ? 16.0 : 12.0;
      const coneGeo = new THREE.CylinderGeometry(0.12, isPlayer ? 2.65 : 2.1, coneLen, 18, 1, true);
      coneGeo.translate(0, -coneLen * 0.5, 0);
      coneGeo.rotateX(-Math.PI / 2);
      const coneOp = isPlayer ? 0.056 : 0.048;
      const coneMat = makeBeamConeMaterial(beamColor, coneOp);
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(hx, hy - 0.62, hz - layout.beamOriginZ);
      cone.rotation.x = 0.075;
      cone.rotation.y = sx * 0.045;
      cone.renderOrder = 6;
      beamGroup.add(cone);
      coneMats.push({ mat: coneMat, baseOpacity: coneOp });
      localDisposables.push(coneGeo, coneMat);
    }

    // Compact rear tail/brake-light flares right on taillight clusters (hidden in cockpit view)
    const tailFlares: THREE.Sprite[] = [];
    for (const [tx, ty, tz] of layout.tailLamps) {
      const tMat = new THREE.SpriteMaterial({
        map: this.softFlareTex,
        color: 0xff2434,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const tsp = new THREE.Sprite(tMat);
      tsp.position.set(tx, ty, tz - 0.02);
      tsp.scale.set(0.56, 0.44, 1);
      root.add(tsp);
      tailFlares.push(tsp);
      localDisposables.push(tMat);
    }

    let spotL: THREE.SpotLight | undefined;
    let spotR: THREE.SpotLight | undefined;
    let spotFill: THREE.SpotLight | undefined;
    let tailLight: THREE.PointLight | undefined;
    let rimLight: THREE.PointLight | undefined;

    if (withRealSpot) {
      if (isPlayer) {
        const [lx, ly, lz] = layout.mainLamps[0];
        const [rx, ry, rz] = layout.mainLamps[1] ?? [-lx, ly, lz];

        spotL = new THREE.SpotLight(0xf0f6ff, 215, 110, 0.44, 0.72, 1.48);
        spotL.position.set(lx, ly - 0.62, lz - layout.beamOriginZ + 0.04);
        spotL.target.position.set(-1.5, -1.75, 25);
        beamGroup.add(spotL, spotL.target);

        spotR = new THREE.SpotLight(0xf0f6ff, 215, 110, 0.44, 0.72, 1.48);
        spotR.position.set(rx, ry - 0.62, rz - layout.beamOriginZ + 0.04);
        spotR.target.position.set(1.5, -1.75, 25);
        beamGroup.add(spotR, spotR.target);

        spotFill = new THREE.SpotLight(0xffd28e, 98, 48, 0.80, 0.88, 1.6);
        spotFill.position.set(0, -0.14, 0.05);
        spotFill.target.position.set(0, -2.2, 11.5);
        beamGroup.add(spotFill, spotFill.target);

        // Short-range localized rear bumper ground bounce only (never reaches cabin/cockpit)
        tailLight = new THREE.PointLight(0xff2230, 1.4, 3.2, 2.0);
        tailLight.position.set(0, 0.46, layout.rearBumperZ - 0.40);
        root.add(tailLight);

        // Cool-silver moonlight top rim so livery & cabin stay crisp and clean
        rimLight = new THREE.PointLight(0x88b2f0, 4.2, 10, 1.7);
        rimLight.position.set(0, 2.6, 0.2);
        root.add(rimLight);
      } else {
        // Tandem partner warm halogen beam
        spotL = new THREE.SpotLight(0xffd082, 175, 70, 0.56, 0.74, 1.5);
        spotL.position.set(0, 0.08, 0.04);
        spotL.target.position.set(0, -1.45, 19);
        beamGroup.add(spotL, spotL.target);

        tailLight = new THREE.PointLight(0xff2230, 1.1, 3.0, 2.0);
        tailLight.position.set(0, 0.46, layout.rearBumperZ - 0.36);
        root.add(tailLight);
      }
    }

    const frontPoolMat = makeGroundPoolMaterial(poolCore, poolRim, isPlayer ? 0.30 : 0.24, false);
    frontPoolMat.uniforms.uWetBoost.value = this._wetBoost;
    const front = this.createPoolMesh(8, 4, frontPoolMat, localDisposables);
    this.group.add(front.mesh);

    const rearPoolMat = makeGroundPoolMaterial(0xff2438, 0xa8001c, isPlayer ? 0.24 : 0.18, true);
    rearPoolMat.uniforms.uWetBoost.value = this._wetBoost;
    const rear = this.createPoolMesh(4, 3, rearPoolMat, localDisposables);
    this.group.add(rear.mesh);

    return {
      root,
      beamGroup,
      frontPool: front.mesh,
      frontPoolGeo: front.geo,
      frontPoolMat,
      rearPool: rear.mesh,
      rearPoolGeo: rear.geo,
      rearPoolMat,
      frontFlares,
      coneMats,
      podGroup,
      tailFlares,
      tailLight,
      spotL,
      spotR,
      spotFill,
      rimLight,
      poolLen: isPlayer ? 36 : 25,
      poolHalfW: isPlayer ? 6.2 : 4.6,
      rearLen: isPlayer ? 7.8 : 5.5,
      rearHalfW: isPlayer ? 3.0 : 2.3,
      beamOriginZ: layout.beamOriginZ,
      rearBumperZ: layout.rearBumperZ,
      smoothPitch: 0,
      pitchInit: false,
      isPlayer,
      disposables: localDisposables,
    };
  }

  private disposeCarRig(rig: CarNightRig) {
    this.group.remove(rig.root, rig.frontPool, rig.rearPool);
    for (const d of rig.disposables) d.dispose();
    rig.disposables.length = 0;
  }

  /** Rebuild player headlight/pod anchors immediately when changing car design in-game. */
  setPlayerDesign(design: CarDesign) {
    this.disposeCarRig(this.playerRig);
    this.playerRig = this.createCarRig(true, true, design);
  }

  private buildStageLamps(track: Track, hf: HeightFn) {
    const spacing = Math.max(95, track.length / 24);
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 7.6, 6);
    poleGeo.translate(0, 3.8, 0);
    const armGeo = new THREE.BoxGeometry(1.9, 0.12, 0.12);
    const bulbGeo = new THREE.BoxGeometry(0.58, 0.16, 0.34);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: 0.7, metalness: 0.5 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.45, 0.72) });
    const coneGeo = new THREE.CylinderGeometry(0.28, 5.8, 7.6, 14, 1, true);
    coneGeo.translate(0, -3.8, 0);
    const coneMat = makeBeamConeMaterial(0xffbe6b, 0.052);
    const lampFlareMat = new THREE.SpriteMaterial({
      map: this.flareTex,
      color: 0xffc878,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const poolMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xffb454) },
        uOpacity: { value: 0.16 * (this._wetBoost > 1.1 ? 1.25 : 1.0) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          vec2 d = (vUv - 0.5) * 2.0;
          float r2 = dot(d, d);
          if (r2 >= 1.0) discard;
          float a = exp(-r2 * 3.4) * (1.0 - r2) * uOpacity;
          gl_FragColor = vec4(uColor * a, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -1.8,
      polygonOffsetUnits: -1.8,
    });
    const flashMat = new THREE.SpriteMaterial({
      map: this.softFlareTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const emberMat = new THREE.SpriteMaterial({
      map: this.softFlareTex,
      color: 0xff6228,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.disposables.push(poleGeo, armGeo, bulbGeo, poleMat, bulbMat, coneGeo, coneMat, lampFlareMat, poolMat, flashMat, emberMat);

    const pt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    const count = Math.min(28, Math.floor(track.length / spacing));
    for (let i = 0; i < count; i++) {
      const s = (i + 0.35) * spacing;
      track.pointAt(s, pt);
      const side = Math.abs(pt.kappa) > 0.004 ? (pt.kappa > 0 ? -1 : 1) : i % 2 === 0 ? 1 : -1;
      const lx = Math.cos(pt.hdg);
      const lz = -Math.sin(pt.hdg);
      const off = track.halfWidth + Math.min(track.shoulder * 0.72, 2.8) + 0.8;
      const px = pt.x + lx * side * off;
      const pz = pt.z + lz * side * off;
      const py = hf(px, pz);

      const g = new THREE.Group();
      g.position.set(px, py, pz);
      g.rotation.y = pt.hdg;

      const pole = new THREE.Mesh(poleGeo, poleMat);
      g.add(pole);

      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(-side * 0.85, 7.45, 0);
      g.add(arm);

      const bulb = new THREE.Mesh(bulbGeo, bulbMat);
      bulb.position.set(-side * 1.65, 7.35, 0);
      g.add(bulb);

      const sp = new THREE.Sprite(lampFlareMat);
      sp.position.set(-side * 1.65, 7.3, 0);
      sp.scale.set(3.8, 3.8, 1);
      g.add(sp);

      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(-side * 1.65, 7.3, 0);
      cone.rotation.z = side * 0.14;
      cone.renderOrder = 6;
      g.add(cone);

      this.group.add(g);

      const poolGeo = new THREE.PlaneGeometry(15, 15, 4, 4);
      poolGeo.rotateX(-Math.PI / 2);
      const cx = pt.x + lx * side * (off - 2.6);
      const cz = pt.z + lz * side * (off - 2.6);
      const pAttr = poolGeo.getAttribute("position") as THREE.BufferAttribute;
      for (let vi = 0; vi < pAttr.count; vi++) {
        const vx = cx + pAttr.getX(vi);
        const vz = cz + pAttr.getZ(vi);
        pAttr.setXYZ(vi, vx, hf(vx, vz) + 0.036, vz);
      }
      poolGeo.computeVertexNormals();
      const poolMesh = new THREE.Mesh(poolGeo, poolMat);
      poolMesh.renderOrder = 2;
      this.group.add(poolMesh);
      this.disposables.push(poolGeo);

      for (let f = 0; f < 3; f++) {
        const fs = s + (f - 1) * 4.5 + (Math.random() - 0.5) * 2.5;
        const fpt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
        track.pointAt(fs, fpt);
        const flx = Math.cos(fpt.hdg);
        const flz = -Math.sin(fpt.hdg);
        const foff = off + 1.8 + Math.random() * 2.8;
        const fx = fpt.x + flx * side * foff;
        const fz = fpt.z + flz * side * foff;
        const isRedFlare = i % 4 === 1 && f === 1;
        const fsp = new THREE.Sprite(isRedFlare ? emberMat : flashMat);
        fsp.position.set(fx, hf(fx, fz) + (isRedFlare ? 2.4 + Math.random() * 2.2 : 1.35 + Math.random() * 0.45), fz);
        const baseScale = isRedFlare ? 2.1 : 0.72;
        fsp.scale.set(baseScale, baseScale, 1);
        this.group.add(fsp);
        this.flashSprites.push({
          sprite: fsp,
          phase: Math.random() * 50,
          speed: isRedFlare ? 2.8 : 0.65 + Math.random() * 1.4,
          baseScale,
        });
      }
    }
  }

  private updateRig(rig: CarNightRig, car: Vehicle, hf: HeightFn, visible: boolean, camPos: THREE.Vector3, dt: number) {
    rig.root.visible = visible;
    rig.frontPool.visible = visible;
    rig.rearPool.visible = visible;
    if (!visible) return;

    // Exact match to CarRig rotation: (-car.pitch, car.yaw, car.roll, "YXZ")
    rig.root.position.set(car.x, car.rootY, car.z);
    rig.root.rotation.set(-car.pitch, car.yaw, car.roll, "YXZ");

    // Self-leveling beam stabilization pivoted at headlight origin:
    // physical lamps/flares stay 100% bolted to the chassis, while the long 26m light beam
    // damps out abrupt suspension bump chatter so road illumination stays steady & smooth.
    if (!rig.pitchInit) {
      rig.smoothPitch = car.pitch;
      rig.pitchInit = true;
    } else {
      const kPitch = 1 - Math.exp(-dt * 4.5);
      rig.smoothPitch += (car.pitch - rig.smoothPitch) * kPitch;
    }
    rig.beamGroup.rotation.x = clamp(car.pitch - rig.smoothPitch, -0.075, 0.075);

    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);

    // Directional visibility for front headlight flares & cones so cockpit/chase views never get blinded
    const toCamX = camPos.x - car.x;
    const toCamY = camPos.y - (car.rootY + 0.8);
    const toCamZ = camPos.z - car.z;
    const camDist = Math.hypot(toCamX, toCamY, toCamZ);
    const fwdDot = camDist > 0.01 ? (toCamX * sy + toCamZ * cy) / camDist : -1;
    const isCockpitNear = rig.isPlayer && camDist < 2.6;

    const flareVis = isCockpitNear ? 0 : clamp((fwdDot - 0.14) / 0.52, 0, 1);
    for (const ff of rig.frontFlares) {
      ff.sprite.visible = flareVis > 0.01;
      if (ff.sprite.visible) {
        (ff.sprite.material as THREE.SpriteMaterial).opacity = ff.baseOpacity * flareVis;
        const sc = ff.baseScale * (0.74 + 0.26 * flareVis);
        ff.sprite.scale.set(sc, sc, 1);
      }
    }
    if (rig.podGroup) {
      rig.podGroup.visible = !isCockpitNear;
    }
    const coneFactor = isCockpitNear ? 0.24 : fwdDot < -0.15 ? 0.55 : 1.0;
    for (const cm of rig.coneMats) {
      cm.mat.uniforms.uOpacity.value = cm.baseOpacity * coneFactor;
    }

    // Rear tail flares & short-range rear ground light (strictly hidden in cockpit view)
    const brakeOn = clamp(car.brake * 1.35 + car.handbrake * 0.9, 0, 1);
    const tailScale = rig.isPlayer ? 0.54 + brakeOn * 0.24 : 0.48 + brakeOn * 0.20;
    for (const sp of rig.tailFlares) {
      sp.visible = !isCockpitNear;
      if (sp.visible) {
        sp.scale.set(tailScale, tailScale * 0.80, 1);
        (sp.material as THREE.SpriteMaterial).opacity = 0.42 + brakeOn * 0.26;
      }
    }
    if (rig.tailLight) {
      rig.tailLight.intensity = isCockpitNear ? 0 : (rig.isPlayer ? 1.4 : 1.0) + brakeOn * (rig.isPlayer ? 1.8 : 1.2);
    }
    rig.rearPoolMat.uniforms.uOpacity.value = (rig.isPlayer ? 0.22 : 0.16) + brakeOn * (rig.isPlayer ? 0.20 : 0.14);

    // Conform front headlight ground pool cleanly to terrain elevation ahead of bumper
    const fPos = rig.frontPoolGeo.getAttribute("position") as THREE.BufferAttribute;
    const fzSeg = 8;
    const fxSeg = 4;
    let vi = 0;
    for (let iz = 0; iz <= fzSeg; iz++) {
      const v = iz / fzSeg;
      const dist = rig.beamOriginZ + 0.45 + v * rig.poolLen;
      const hw = 1.35 + v * rig.poolHalfW;
      for (let ix = 0; ix <= fxSeg; ix++) {
        const u = (ix / fxSeg) * 2 - 1;
        const wx = car.x + sy * dist + cy * (u * hw);
        const wz = car.z + cy * dist - sy * (u * hw);
        fPos.setXYZ(vi++, wx, hf(wx, wz) + 0.044, wz);
      }
    }
    fPos.needsUpdate = true;

    // Conform rear crimson tail-light ground splash strictly behind rear bumper
    const rPos = rig.rearPoolGeo.getAttribute("position") as THREE.BufferAttribute;
    const rzSeg = 4;
    const rxSeg = 3;
    vi = 0;
    const rearStart = -rig.rearBumperZ + 0.08;
    for (let iz = 0; iz <= rzSeg; iz++) {
      const v = iz / rzSeg;
      const dist = rearStart + v * rig.rearLen;
      const hw = 1.10 + v * rig.rearHalfW;
      for (let ix = 0; ix <= rxSeg; ix++) {
        const u = (ix / rxSeg) * 2 - 1;
        const wx = car.x - sy * dist + cy * (u * hw);
        const wz = car.z - cy * dist - sy * (u * hw);
        rPos.setXYZ(vi++, wx, hf(wx, wz) + 0.042, wz);
      }
    }
    rPos.needsUpdate = true;
  }

  get enabled() {
    return this._visible;
  }

  setEnabled(on: boolean) {
    this._visible = on;
    this.group.visible = on;
    if (on) {
      this.playerRig.pitchInit = false;
      for (const r of this.rivalRigs) r.pitchInit = false;
    }
  }

  update(
    time: number,
    camera: THREE.PerspectiveCamera,
    playerCar: Vehicle,
    rivals: { car: Vehicle }[],
    raceOn: boolean,
    soloTandem: boolean,
    hf: HeightFn
  ) {
    if (!this._visible) return;
    if (time < this.lastTime) {
      this.lastTime = time;
      this.playerRig.pitchInit = false;
      for (const r of this.rivalRigs) r.pitchInit = false;
    }
    const dt = clamp(time - this.lastTime, 0.001, 0.05);
    this.lastTime = time;

    this.starfield.position.copy(camera.position);

    this.updateRig(this.playerRig, playerCar, hf, true, camera.position, dt);
    for (let i = 0; i < this.rivalRigs.length; i++) {
      const show = (raceOn && i < rivals.length) || (soloTandem && i === 0 && rivals.length > 0);
      if (show) this.updateRig(this.rivalRigs[i], rivals[i].car, hf, true, camera.position, dt);
      else this.updateRig(this.rivalRigs[i], playerCar, hf, false, camera.position, dt);
    }

    for (let i = 0; i < this.flashSprites.length; i++) {
      const f = this.flashSprites[i];
      const wave = Math.sin(time * f.speed + f.phase);
      const pulse = f.baseScale > 1.5 ? 0.85 + 0.25 * wave : 0.35 + 1.15 * Math.pow(Math.max(0, wave), 12);
      const sc = f.baseScale * pulse;
      f.sprite.scale.set(sc, sc, 1);
    }
  }

  dispose() {
    this.starGeo.dispose();
    this.starMat.dispose();
    this.disposeCarRig(this.playerRig);
    for (const r of this.rivalRigs) this.disposeCarRig(r);
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
