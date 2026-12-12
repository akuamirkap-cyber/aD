import * as THREE from "three";
import type { Track } from "./track";
import type { Zone } from "./finland";
import { clamp } from "./math";
import type { RiggedCharacterInstance } from "../peopleAssets/types/character";
import { getCountdownPhase, updateCharacterAnimation } from "../peopleAssets/three/poseEngine";
import { getCountdownBoardTextures } from "../peopleAssets/three/textures";
import {
  buildCleanLivePeopleCharacter,
  getBakedSpectator,
  getBakedSpectatorMaterial,
  getCrowdRosterPool,
  MEDIA_FAN_IDS,
  START_OFFICIAL_IDS,
  SUPPORTER_FAN_IDS,
} from "./peopleRallyBridge";

type HeightFn = (x: number, z: number) => number;

interface BakedCrowdSlot {
  specId: number;
  mesh: THREE.InstancedMesh;
  instanceIdx: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  zoneIdx: number;
}

interface LiveHeroActor {
  specId: number;
  char: RiggedCharacterInstance;
  holder: THREE.Group;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  zoneIdx: number; // -1 for start-line marshalls / flagmen
  role: "official" | "supporter" | "media" | "fan";
  flareEmitterIdx: number;
  invQuat: THREE.Quaternion;
}

interface CameraFlashBurst {
  sprite: THREE.Sprite;
  life: number;
  maxLife: number;
}

interface FlareEmitter {
  x: number;
  y: number;
  z: number;
  baseY: number;
  color: THREE.Color;
  sprite: THREE.Sprite;
  baseScale: number;
  phase: number;
  zoneIdx: number;
}

interface CrowdZone {
  cx: number;
  cz: number;
  excitement: number;
}

const FLAG_VERT = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  uniform float uPhase;
  uniform float uBoost;
  void main() {
    vUv = uv;
    vec3 p = position;
    float w = uv.x;
    float spd = 5.5 + uBoost * 6.5;
    float wave1 = sin(w * 7.2 - uTime * spd + uPhase) * (0.14 + 0.08 * uBoost) * w;
    float wave2 = cos(w * 13.5 - uTime * spd * 1.45 + uv.y * 3.2 + uPhase) * 0.045 * w * w;
    p.z += wave1 + wave2;
    p.y += sin(w * 5.0 - uTime * (spd * 0.7) + uPhase) * 0.04 * w;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const FLAG_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uPhase;
  uniform float uNight;
  void main() {
    vec3 tex = texture2D(uMap, vUv).rgb;
    float fold = 0.86 + 0.14 * cos(vUv.x * 7.2 - uTime * 5.5 + uPhase);
    vec3 col = tex * fold * mix(1.0, 0.36, uNight);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const FLARE_SMOKE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aSeed;
  attribute vec3 aColor;
  varying float vAlpha;
  varying float vSeed;
  varying vec3 vColor;
  uniform float uPixelRatio;
  void main() {
    vAlpha = aAlpha;
    vSeed = aSeed;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float dist = max(-mv.z, 1.0);
    gl_PointSize = clamp(aSize * (310.0 / dist) * uPixelRatio, 1.0, 220.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const FLARE_SMOKE_FRAG = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying float vSeed;
  varying vec3 vColor;
  uniform float uNight;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(uv, uv);
    if (r2 >= 1.0) discard;
    float ang = vSeed * 6.2831;
    float ca = cos(ang), sa = sin(ang);
    vec2 ruv = vec2(ca * uv.x - sa * uv.y, sa * uv.x + ca * uv.y);
    float billow = vnoise(ruv * 2.4 + vSeed * 13.7) * 0.65 + vnoise(ruv * 5.2 - vSeed * 7.1) * 0.35;
    float edge = pow(clamp(1.0 - r2, 0.0, 1.0), 1.35) * (0.58 + 0.65 * billow);
    float a = clamp(edge * vAlpha, 0.0, 0.78);
    if (a < 0.01) discard;
    float shade = 0.72 + 0.36 * clamp(0.5 - uv.y * 0.55 + (billow - 0.5) * 0.3, 0.0, 1.0);
    vec3 col = vColor * shade * mix(1.0, 1.45, uNight);
    gl_FragColor = vec4(col, a);
  }
`;

function makeFlagTexture(kind: "finland" | "red" | "yellow" | "checkered"): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 96;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  if (kind === "finland") {
    ctx.fillStyle = "#f2f5fa";
    ctx.fillRect(0, 0, 96, 64);
    ctx.fillStyle = "#003d8f";
    ctx.fillRect(0, 22, 96, 20);
    ctx.fillRect(26, 0, 20, 64);
  } else if (kind === "red") {
    ctx.fillStyle = "#e01e37";
    ctx.fillRect(0, 0, 96, 64);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 44, 96, 8);
  } else if (kind === "yellow") {
    ctx.fillStyle = "#ffbe0b";
    ctx.fillRect(0, 0, 96, 64);
    ctx.fillStyle = "#181b22";
    ctx.fillRect(0, 26, 96, 12);
  } else {
    const sq = 16;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 6; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? "#f5f5f5" : "#15171c";
        ctx.fillRect(x * sq, y * sq, sq, sq);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFlareGlowTex(): THREE.CanvasTexture {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;
  const h = s / 2;
  const g = ctx.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0.0, "rgba(255,255,255,1.0)");
  g.addColorStop(0.26, "rgba(255,220,190,0.88)");
  g.addColorStop(0.58, "rgba(255,110,80,0.28)");
  g.addColorStop(1.0, "rgba(255,40,40,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const MAX_PUFFS = 480;

/**
 * Lively WRC roadside spectators & officials powered 100% by PeopleAssets:
 *  - Start-line Marshall (#36 Countdown Board) + Checkered Flagman (#37) + Safety Flagman (#38)
 *  - Live animated trackside Supporters: Orange Smoke Flare (#47), Blue Smoke Flare (#48),
 *    Trumpet & Cowbell (#49), Open Umbrella (#50), and DSLR Media (#13)
 *  - Instanced baked PeopleAssets crowds across 12 corner/crest/world zones in BOTH normal & snow weather
 *  - Blazing handheld smoke flares with colored billowing smoke & night PointLights
 */
export class LiveCrowdSystem {
  readonly group = new THREE.Group();
  private zones: CrowdZone[] = [];
  private bakedSlots: BakedCrowdSlot[] = [];
  private bakedMeshes: THREE.InstancedMesh[] = [];
  private liveActors: LiveHeroActor[] = [];
  private flares: FlareEmitter[] = [];
  private flagMats: { mat: THREE.ShaderMaterial; zoneIdx: number }[] = [];
  private disposables: { dispose(): void }[] = [];

  private crowdTimeU = { value: 0 };
  private dummy = new THREE.Object3D();
  private tmpV = new THREE.Vector3();
  private tmpLocalCar = new THREE.Vector3();
  private tmpLocalVel = new THREE.Vector3();
  private flashBursts: CameraFlashBurst[] = [];
  private flashTex!: THREE.CanvasTexture;
  private prevCarX = 0;
  private prevCarZ = 0;
  private hasPrevCar = false;

  private countdownTextures = getCountdownBoardTextures();
  private lastCountdownStep = -1;

  // Rising colored flare smoke particle pool
  private pPos = new Float32Array(MAX_PUFFS * 3);
  private pVel = new Float32Array(MAX_PUFFS * 3);
  private pSize = new Float32Array(MAX_PUFFS);
  private pAlpha = new Float32Array(MAX_PUFFS);
  private pSeed = new Float32Array(MAX_PUFFS);
  private pColor = new Float32Array(MAX_PUFFS * 3);
  private pLife = new Float32Array(MAX_PUFFS);
  private pMax = new Float32Array(MAX_PUFFS);
  private pCursor = 0;
  private pGeo!: THREE.BufferGeometry;
  private pMat!: THREE.ShaderMaterial;
  private pSpawnAcc = 0;

  private flareLightA: THREE.PointLight;
  private flareLightB: THREE.PointLight;
  private nightOn = false;

  constructor(track: Track, hf: HeightFn, isSnow = false, worldZones?: Zone[]) {
    const pt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    const startPt = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
    track.pointAt(0, startPt);

    // Helper that flips side if road verge is blocked by a steep retaining wall / embankment
    const pickClearVerge = (sPos: number, prefSide: number, off: number) => {
      track.pointAt(sPos, pt);
      const lx = Math.cos(pt.hdg);
      const lz = -Math.sin(pt.hdg);
      const evalSide = (sd: number) => {
        const sx = pt.x + lx * sd * off;
        const sz = pt.z + lz * sd * off;
        const sy = hf(sx, sz);
        return { side: sd, x: sx, y: sy, z: sz, roadX: pt.x, roadY: pt.y, roadZ: pt.z };
      };
      const primary = evalSide(prefSide);
      if (primary.y - primary.roadY > 2.2) {
        const alt = evalSide(-prefSide);
        if (alt.y - alt.roadY < primary.y - primary.roadY) return alt;
      }
      return primary;
    };

    const glowTex = makeFlareGlowTex();
    const flagTexs = [
      makeFlagTexture("finland"),
      makeFlagTexture("red"),
      makeFlagTexture("yellow"),
      makeFlagTexture("checkered"),
    ];
    const poleGeo = new THREE.CylinderGeometry(0.025, 0.032, 2.75, 5);
    poleGeo.translate(0, 1.375, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xd8dde4, roughness: 0.5, metalness: 0.4 });
    const flagGeo = new THREE.PlaneGeometry(1.18, 0.76, 10, 4);
    flagGeo.translate(0.59, 0, 0);
    this.disposables.push(glowTex, ...flagTexs, poleGeo, poleMat, flagGeo);

    const addFlareEmitter = (
      x: number,
      y: number,
      z: number,
      col: THREE.Color,
      baseScale: number,
      phase: number,
      zoneIdx: number
    ): number => {
      const spMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: col,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const sp = new THREE.Sprite(spMat);
      sp.position.set(x, y, z);
      sp.scale.set(1.2, 1.2, 1);
      sp.renderOrder = 7;
      this.group.add(sp);
      this.disposables.push(spMat);
      const idx = this.flares.length;
      this.flares.push({
        x,
        y,
        z,
        baseY: y,
        color: col.clone(),
        sprite: sp,
        baseScale,
        phase,
        zoneIdx,
      });
      return idx;
    };

    // Camera flash starburst pool for #13 DSLR Photographers
    this.flashTex = makeFlareGlowTex();
    this.disposables.push(this.flashTex);
    for (let fi = 0; fi < 6; fi++) {
      const fMat = new THREE.SpriteMaterial({
        map: this.flashTex,
        color: new THREE.Color(0xf6f9ff),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const fSp = new THREE.Sprite(fMat);
      fSp.visible = false;
      fSp.renderOrder = 8;
      this.group.add(fSp);
      this.disposables.push(fMat);
      this.flashBursts.push({ sprite: fSp, life: 0, maxLife: 0.14 });
    }

    const spawnLiveHero = (
      specId: number,
      x: number,
      y: number,
      z: number,
      yaw: number,
      scale: number,
      zoneIdx: number,
      role: LiveHeroActor["role"],
      flarePhase = 0
    ) => {
      const char = buildCleanLivePeopleCharacter(specId, {
        omitContactShadow: true,
        omitSeatControls: true,
      });
      char.rootGroup.position.set(0, 0, 0);
      char.rootGroup.rotation.set(0, 0, 0);
      char.rootGroup.scale.setScalar(1);

      const holder = new THREE.Group();
      holder.position.set(x, y, z);
      holder.rotation.y = yaw;
      holder.scale.setScalar(scale);
      holder.add(char.rootGroup);
      holder.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      this.group.add(holder);

      // Run 1 initial pose frame cleanly so skeleton/props align before first draw
      updateCharacterAnimation(
        char,
        role === "official" ? "signature-action" : "rally-drama",
        0.5 + (specId % 7) * 0.37,
        0.016,
        { carX: 0, carZ: 4.5, carSpeed: 0, carVelX: 0, carActive: false, manualRefBlend: null }
      );
      holder.updateMatrixWorld(true);

      let flareEmitterIdx = -1;
      if (char.flareAnchor) {
        char.flareAnchor.getWorldPosition(this.tmpV);
        const col =
          char.flareColor === "blue"
            ? new THREE.Color(0x1e90ff)
            : new THREE.Color(0xff6b1a);
        flareEmitterIdx = addFlareEmitter(
          this.tmpV.x,
          this.tmpV.y,
          this.tmpV.z,
          col,
          1.85,
          flarePhase,
          zoneIdx
        );
      }

      const invQuat = holder.quaternion.clone().invert();
      this.liveActors.push({
        specId,
        char,
        holder,
        x,
        y,
        z,
        yaw,
        scale,
        zoneIdx,
        role,
        flareEmitterIdx,
        invQuat,
      });
    };

    // ------------------------------------------------------------------
    // 1. Start-line Marshalls & Flagmen (#36 Countdown, #37 Checkered, #38 Yellow)
    // ------------------------------------------------------------------
    const startOffBase = Math.min(track.halfWidth + 1.35, track.halfWidth + track.shoulder * 0.85 + 0.65);
    const startSlots: { specId: number; s: number; prefSide: number; faceStart: boolean }[] = [
      { specId: START_OFFICIAL_IDS[0], s: 7.2, prefSide: 1, faceStart: true }, // #36 Countdown Board Marshall
      { specId: START_OFFICIAL_IDS[1], s: 10.2, prefSide: -1, faceStart: true }, // #37 Checkered Flagman
      { specId: START_OFFICIAL_IDS[2], s: 13.6, prefSide: 1, faceStart: false }, // #38 Yellow Safety Flagman
    ];
    for (const st of startSlots) {
      const p = pickClearVerge(st.s, st.prefSide, startOffBase);
      const lookX = st.faceStart ? startPt.x : p.roadX;
      const lookZ = st.faceStart ? startPt.z : p.roadZ;
      const faceYaw = Math.atan2(lookX - p.x, lookZ - p.z);
      spawnLiveHero(st.specId, p.x, p.y, p.z, faceYaw, 1.8, -1, "official");
    }

    // ------------------------------------------------------------------
    // 2. Pick 12 iconic trackside zones (worldZones + corners + crests + early 46m showcase)
    // ------------------------------------------------------------------
    const candidates: { s: number; score: number; side: number }[] = [];
    if (worldZones && worldZones.length > 0) {
      for (const wz of worldZones) {
        const sMid = ((wz.s0 + wz.s1) * 0.5 + track.length) % track.length;
        candidates.push({ s: sMid, score: 2.8, side: wz.side });
      }
    }
    const step = 42;
    for (let s = 45; s < track.length - 45; s += step) {
      track.pointAt(s, pt);
      const k = Math.abs(pt.kappa);
      const side = pt.kappa >= 0 ? -1 : 1;
      candidates.push({ s, score: k * 140 + (s % 168 < 45 ? 0.35 : 0), side });
    }
    if (track.crests && track.crests.length) {
      for (const cr of track.crests) {
        candidates.push({ s: cr.s + 6, score: 2.4, side: Math.floor(cr.s) % 2 === 0 ? 1 : -1 });
      }
    }
    candidates.sort((a, b) => b.score - a.score);

    const chosen: { s: number; side: number }[] = [];
    const minGap = Math.max(82, track.length / 15);
    for (const c of candidates) {
      if (chosen.length >= 12) break;
      if (chosen.every((o) => Math.abs(o.s - c.s) > minGap)) {
        chosen.push({ s: c.s, side: c.side });
      }
    }
    // Always place an exciting supporter zone right after start (~46m) with all flare/cowbell/umbrella supporters!
    if (chosen.every((o) => o.s > 72)) {
      chosen.unshift({ s: 46, side: 1 });
      if (chosen.length > 12) chosen.pop();
    }

    // Deterministic RNG
    let seed = isSnow ? 884127 : 551923;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const flareOrange = new THREE.Color(0xff6b1a);
    const flareBlue = new THREE.Color(0x1e90ff);
    const flareRed = new THREE.Color(0xff2238);
    const flareGold = new THREE.Color(0xffbe1a);

    const rosterPool = getCrowdRosterPool(isSnow);
    const liveFanCycle = isSnow
      ? [1, 3, 4, 5, 6, 7, 9, 10, 11, 13, 15, 16, 17, 18, 19, 20, 29, 30, 31, 32, 33, 34, 35]
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 29, 30, 31, 32, 33, 34, 35];

    interface PendingBaked {
      specId: number;
      x: number;
      y: number;
      z: number;
      yaw: number;
      scale: number;
      zoneIdx: number;
    }
    const groupedIds = new Map<string, { specId: number; pose: "idle" | "ref"; entries: PendingBaked[] }>();

    chosen.forEach((spot, zi) => {
      const baseOff = track.halfWidth + Math.max(track.shoulder, 2.0) + 2.3;
      const center = pickClearVerge(spot.s, spot.side, baseOff);
      const effectiveSide = center.side;
      this.zones.push({ cx: center.x, cz: center.z, excitement: 0 });

      // A. Live animated front-row PeopleAssets cast in EVERY zone:
      //    Supporter heroes (#47/#48/#49/#50), Media (#13 DSLR / #14 Cinema), plus 5 varied fans
      //    so binoculars, phone filmers, clappers, flag wavers, sitting grandpa, squatting fans,
      //    warm parka fans, etc. all perform their full authentic approach -> apex -> pass-by animations!
      const zoneHeroIds: number[] =
        zi === 0
          ? [
              SUPPORTER_FAN_IDS[0], // #47 Orange Flare
              SUPPORTER_FAN_IDS[1], // #48 Blue Flare
              SUPPORTER_FAN_IDS[2], // #49 Trumpet & Cowbell
              SUPPORTER_FAN_IDS[3], // #50 Umbrella
              MEDIA_FAN_IDS[0],     // #13 DSLR Photographer
              liveFanCycle[1],
              liveFanCycle[2],
              liveFanCycle[7],
              liveFanCycle[11],
            ]
          : [
              SUPPORTER_FAN_IDS[zi % SUPPORTER_FAN_IDS.length],
              SUPPORTER_FAN_IDS[(zi + 1) % SUPPORTER_FAN_IDS.length],
              MEDIA_FAN_IDS[zi % 2 === 0 ? 0 : 1],
              liveFanCycle[(zi * 5 + 0) % liveFanCycle.length],
              liveFanCycle[(zi * 5 + 1) % liveFanCycle.length],
              liveFanCycle[(zi * 5 + 2) % liveFanCycle.length],
              liveFanCycle[(zi * 5 + 3) % liveFanCycle.length],
              liveFanCycle[(zi * 5 + 4) % liveFanCycle.length],
            ];

      zoneHeroIds.forEach((heroId, hi) => {
        const ds = (hi - (zoneHeroIds.length - 1) * 0.5) * 1.45;
        const p = pickClearVerge(spot.s + ds, effectiveSide, baseOff + (hi % 2) * 0.58);
        const faceYaw = Math.atan2(p.roadX - p.x, p.roadZ - p.z) + (rnd() - 0.5) * 0.22;
        const scale = (0.94 + rnd() * 0.12) * 1.8;
        const role: LiveHeroActor["role"] = MEDIA_FAN_IDS.includes(heroId)
          ? "media"
          : SUPPORTER_FAN_IDS.includes(heroId)
            ? "supporter"
            : "fan";
        spawnLiveHero(heroId, p.x, p.y, p.z, faceYaw, scale, zi, role, rnd() * 40);
      });

      // B. Grounded baked backdrop PeopleAssets spectators behind the live front row (zero jumping!)
      const bakedCount = 6 + Math.floor(rnd() * 4);
      for (let i = 0; i < bakedCount; i++) {
        const ds = (i - (bakedCount - 1) * 0.5) * (1.42 + rnd() * 0.45);
        const rowOff = baseOff + 1.35 + (i % 2) * 0.78 + rnd() * 0.75;
        const p = pickClearVerge(spot.s + ds, effectiveSide, rowOff);
        const faceYaw = Math.atan2(p.roadX - p.x, p.roadZ - p.z) + (rnd() - 0.5) * 0.35;
        const scale = (0.9 + rnd() * 0.14) * 1.8;

        let specId: number;
        if (i === 1) specId = SUPPORTER_FAN_IDS[0]; // #47 Orange Flare
        else if (i === 4) specId = SUPPORTER_FAN_IDS[1]; // #48 Blue Flare
        else specId = rosterPool[Math.floor(rnd() * rosterPool.length)];

        // Supporter flare/umbrella holders use 'ref' stance to hold flares high; ordinary fans mix calm 'idle' stance
        const pose: "idle" | "ref" =
          specId === 47 || specId === 48 || specId === 49 || specId === 50 || specId === 10
            ? "ref"
            : i % 3 === 0
              ? "ref"
              : "idle";
        const groupKey = `${specId}:${pose}`;
        const entry: PendingBaked = {
          specId,
          x: p.x,
          y: p.y,
          z: p.z,
          yaw: faceYaw,
          scale,
          zoneIdx: zi,
        };
        let grp = groupedIds.get(groupKey);
        if (!grp) {
          grp = { specId, pose, entries: [] };
          groupedIds.set(groupKey, grp);
        }
        grp.entries.push(entry);

        // Attach blazing flare sprite + billowing smoke emitter onto baked #47/#48 supporters!
        if (specId === 47 || specId === 48) {
          const baked = getBakedSpectator(specId, { pose });
          if (baked.flareTip) {
            const tip = baked.flareTip
              .clone()
              .multiplyScalar(scale)
              .applyAxisAngle(new THREE.Vector3(0, 1, 0), faceYaw)
              .add(new THREE.Vector3(p.x, p.y, p.z));
            const col =
              specId === 47
                ? rnd() > 0.35
                  ? flareOrange
                  : flareRed
                : rnd() > 0.3
                  ? flareBlue
                  : flareGold;
            addFlareEmitter(tip.x, tip.y, tip.z, col, (1.0 + rnd() * 0.3) * 1.65, rnd() * 40, zi);
          }
        }
      }

      // C. 2 fluttering rally flags per iconic corner
      for (let fi = 0; fi < 2; fi++) {
        const ds = (fi === 0 ? -3.6 : 3.8) + (rnd() - 0.5) * 1.1;
        const p = pickClearVerge(spot.s + ds, effectiveSide, baseOff + 0.55 + rnd() * 0.9);
        const fg = new THREE.Group();
        fg.position.set(p.x, p.y, p.z);
        track.pointAt(spot.s + ds, pt);
        fg.rotation.y = pt.hdg + (rnd() - 0.5) * 0.8;
        fg.rotation.z = (rnd() - 0.5) * 0.14;

        const pole = new THREE.Mesh(poleGeo, poleMat);
        fg.add(pole);

        const tex = flagTexs[(zi + fi) % flagTexs.length];
        const fMat = new THREE.ShaderMaterial({
          vertexShader: FLAG_VERT,
          fragmentShader: FLAG_FRAG,
          uniforms: {
            uMap: { value: tex },
            uTime: { value: 0 },
            uPhase: { value: rnd() * 12 },
            uBoost: { value: 0 },
            uNight: { value: 0 },
          },
          side: THREE.DoubleSide,
        });
        const flag = new THREE.Mesh(flagGeo, fMat);
        flag.position.set(0, 2.34, 0);
        fg.add(flag);
        this.group.add(fg);
        this.flagMats.push({ mat: fMat, zoneIdx: zi });
        this.disposables.push(fMat);
      }
    });

    // Build ONE InstancedMesh per (specId, pose) with natural planted breathing sway (zero vertical hopping!)
    const crowdMat = getBakedSpectatorMaterial(this.crowdTimeU, 0.012);
    const d = this.dummy;
    for (const grp of groupedIds.values()) {
      const baked = getBakedSpectator(grp.specId, { pose: grp.pose });
      const inst = new THREE.InstancedMesh(baked.geo, crowdMat, grp.entries.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.frustumCulled = false;

      grp.entries.forEach((e, idx) => {
        d.position.set(e.x, e.y, e.z);
        d.rotation.set(0, e.yaw, 0);
        d.scale.setScalar(e.scale);
        d.updateMatrix();
        inst.setMatrixAt(idx, d.matrix);

        this.bakedSlots.push({
          ...e,
          mesh: inst,
          instanceIdx: idx,
        });
      });
      inst.instanceMatrix.needsUpdate = true;
      this.group.add(inst);
      this.bakedMeshes.push(inst);
    }

    // Billowing colored WRC flare smoke particle system
    this.pGeo = new THREE.BufferGeometry();
    this.pGeo.setAttribute("position", new THREE.BufferAttribute(this.pPos, 3));
    this.pGeo.setAttribute("aSize", new THREE.BufferAttribute(this.pSize, 1));
    this.pGeo.setAttribute("aAlpha", new THREE.BufferAttribute(this.pAlpha, 1));
    this.pGeo.setAttribute("aSeed", new THREE.BufferAttribute(this.pSeed, 1));
    this.pGeo.setAttribute("aColor", new THREE.BufferAttribute(this.pColor, 3));
    this.pMat = new THREE.ShaderMaterial({
      vertexShader: FLARE_SMOKE_VERT,
      fragmentShader: FLARE_SMOKE_FRAG,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uNight: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
    });
    const pMesh = new THREE.Points(this.pGeo, this.pMat);
    pMesh.frustumCulled = false;
    pMesh.renderOrder = 6;
    this.group.add(pMesh);
    this.disposables.push(this.pGeo, this.pMat);

    for (let i = 0; i < MAX_PUFFS; i++) {
      this.pLife[i] = 0;
      this.pAlpha[i] = 0;
      this.pPos[i * 3 + 1] = -9999;
    }

    // Two pooled dynamic PointLights tracking the 2 nearest flares in Night mode!
    this.flareLightA = new THREE.PointLight(0xff4a3a, 0, 12, 2.0);
    this.flareLightB = new THREE.PointLight(0x1e90ff, 0, 12, 2.0);
    this.group.add(this.flareLightA, this.flareLightB);

    // Pre-warm flare smoke plumes
    for (let k = 0; k < 28; k++) this.stepSmoke(0.12);
    this.update(0, 0.016, startPt.x, startPt.z, startPt.x, startPt.z);
  }

  setNight(on: boolean) {
    this.nightOn = on;
    this.pMat.uniforms.uNight.value = on ? 1 : 0;
    for (const fm of this.flagMats) fm.mat.uniforms.uNight.value = on ? 1 : 0;
    if (!on) {
      this.flareLightA.intensity = 0;
      this.flareLightB.intensity = 0;
    }
  }

  private spawnFlarePuff(f: FlareEmitter) {
    const i = this.pCursor;
    this.pCursor = (this.pCursor + 1) % MAX_PUFFS;
    this.pPos[i * 3] = f.x + (Math.random() - 0.5) * 0.2;
    this.pPos[i * 3 + 1] = f.y + 0.05;
    this.pPos[i * 3 + 2] = f.z + (Math.random() - 0.5) * 0.2;
    this.pVel[i * 3] = 0.72 + (Math.random() - 0.3) * 0.65;
    this.pVel[i * 3 + 1] = 1.65 + Math.random() * 1.15;
    this.pVel[i * 3 + 2] = 0.42 + (Math.random() - 0.5) * 0.72;
    this.pSize[i] = 0.56 + Math.random() * 0.34;
    this.pAlpha[i] = 0;
    this.pSeed[i] = Math.random();
    const bright = 0.88 + Math.random() * 0.24;
    this.pColor[i * 3] = Math.min(1, f.color.r * bright + 0.06);
    this.pColor[i * 3 + 1] = Math.min(1, f.color.g * bright + 0.04);
    this.pColor[i * 3 + 2] = Math.min(1, f.color.b * bright + 0.04);
    const maxL = 2.8 + Math.random() * 2.1;
    this.pLife[i] = maxL;
    this.pMax[i] = maxL;
  }

  private stepSmoke(dt: number, camX = 0, camZ = 0, filterDist = false) {
    this.pSpawnAcc += dt;
    const interval = 0.11;
    if (this.pSpawnAcc >= interval) {
      this.pSpawnAcc -= interval;
      for (const f of this.flares) {
        if (filterDist) {
          const dx = f.x - camX;
          const dz = f.z - camZ;
          if (dx * dx + dz * dz > 260 * 260) continue;
        }
        this.spawnFlarePuff(f);
      }
    }

    for (let i = 0; i < MAX_PUFFS; i++) {
      if (this.pLife[i] <= 0) continue;
      this.pLife[i] -= dt;
      if (this.pLife[i] <= 0) {
        this.pAlpha[i] = 0;
        this.pPos[i * 3 + 1] = -9999;
        continue;
      }
      const age = 1 - this.pLife[i] / this.pMax[i];
      const drag = Math.exp(-dt * 0.38);
      this.pVel[i * 3] = this.pVel[i * 3] * drag + 0.32 * dt;
      this.pVel[i * 3 + 1] = this.pVel[i * 3 + 1] * drag + 0.12 * dt;
      this.pVel[i * 3 + 2] = this.pVel[i * 3 + 2] * drag + 0.18 * dt;
      this.pPos[i * 3] += this.pVel[i * 3] * dt;
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt;
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      this.pSize[i] += (1.15 + age * 1.45) * dt;
      const fadeIn = clamp(age / 0.12, 0, 1);
      const fadeOut = Math.pow(clamp(1 - age, 0, 1), 1.35);
      this.pAlpha[i] = fadeIn * fadeOut * (this.nightOn ? 0.56 : 0.44);
    }

    (this.pGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.pGeo.getAttribute("aSize") as THREE.BufferAttribute).needsUpdate = true;
    (this.pGeo.getAttribute("aAlpha") as THREE.BufferAttribute).needsUpdate = true;
    (this.pGeo.getAttribute("aSeed") as THREE.BufferAttribute).needsUpdate = true;
    (this.pGeo.getAttribute("aColor") as THREE.BufferAttribute).needsUpdate = true;
  }

  update(
    time: number,
    dt: number,
    carX: number,
    carZ: number,
    camX: number,
    camZ: number,
    countdownSec?: number
  ) {
    this.crowdTimeU.value = time;

    let carSpeed = 0;
    let carVx = 0;
    let carVz = 0;
    if (this.hasPrevCar && dt > 1e-4) {
      carVx = (carX - this.prevCarX) / dt;
      carVz = (carZ - this.prevCarZ) / dt;
      carSpeed = Math.hypot(carVx, carVz);
    }
    this.prevCarX = carX;
    this.prevCarZ = carZ;
    this.hasPrevCar = true;

    // 1. Update spectator zone excitement based on player car proximity (drives rally flags & smoke mood)
    for (const z of this.zones) {
      const d = Math.hypot(carX - z.cx, carZ - z.cz);
      const target = clamp(1 - (d - 12) / 55, 0, 1);
      z.excitement += (target - z.excitement) * Math.min(1, dt * 4.5);
    }

    // 2. Countdown LED board texture index (live race countdown 3..2..1..GO! or looping 5-4-3-2-1-GO!)
    let stepIndex = getCountdownPhase(time).stepIndex;
    if (countdownSec !== undefined) {
      if (countdownSec > 2.4) stepIndex = 2;
      else if (countdownSec > 1.4) stepIndex = 3;
      else if (countdownSec > 0.35) stepIndex = 4;
      else stepIndex = 5;
    }
    const shouldSwapCountdown = stepIndex !== this.lastCountdownStep;
    if (shouldSwapCountdown) {
      this.lastCountdownStep = stepIndex;
    }

    const triggerFlash = (worldPos: THREE.Vector3) => {
      for (const fb of this.flashBursts) {
        if (fb.life <= 0) {
          fb.sprite.position.copy(worldPos);
          fb.sprite.visible = true;
          fb.sprite.scale.setScalar(1.35);
          (fb.sprite.material as THREE.SpriteMaterial).opacity = 1.0;
          fb.life = fb.maxLife;
          break;
        }
      }
    };

    for (const fb of this.flashBursts) {
      if (fb.life <= 0) continue;
      fb.life -= dt;
      if (fb.life <= 0) {
        fb.sprite.visible = false;
        (fb.sprite.material as THREE.SpriteMaterial).opacity = 0;
      } else {
        const u = fb.life / fb.maxLife;
        fb.sprite.scale.setScalar(0.75 + u * 1.15);
        (fb.sprite.material as THREE.SpriteMaterial).opacity = u * u;
      }
    }

    // 3. Update live rigged PeopleAssets marshalls, flagmen, supporters, media & trackside fans near cam or car
    const camRangeSq = 120 * 120;
    const carRangeSq = 90 * 90;
    for (const actor of this.liveActors) {
      const dxCam = actor.x - camX;
      const dzCam = actor.z - camZ;
      const dxCarW = actor.x - carX;
      const dzCarW = actor.z - carZ;
      const inRange =
        dxCam * dxCam + dzCam * dzCam < camRangeSq ||
        dxCarW * dxCarW + dzCarW * dzCarW < carRangeSq;
      if (!inRange) continue;

      if (shouldSwapCountdown && actor.char.countdownScreenMat) {
        actor.char.countdownScreenMat.map = this.countdownTextures[stepIndex];
        actor.char.countdownScreenMat.needsUpdate = true;
      }

      // Transform world car position & velocity vector into holder-local coordinates so
      // approaching -> apex -> departing animations & gaze tracking fire cleanly on every turn!
      this.tmpLocalCar.set(carX, actor.y, carZ);
      actor.holder.worldToLocal(this.tmpLocalCar);
      this.tmpLocalVel.set(carVx, 0, carVz).applyQuaternion(actor.invQuat).divideScalar(actor.scale);

      const useCountdownAction = actor.role === "official" && countdownSec !== undefined;
      updateCharacterAnimation(
        actor.char,
        useCountdownAction ? "signature-action" : "rally-drama",
        time,
        dt,
        {
          carX: this.tmpLocalCar.x,
          carZ: this.tmpLocalCar.z,
          carSpeed,
          carVelX: this.tmpLocalVel.x,
          carActive: carSpeed > 2.0,
          manualRefBlend: null,
          onCameraFlash: actor.specId === 13 ? triggerFlash : undefined,
        }
      );

      if (actor.flareEmitterIdx >= 0 && actor.char.flareAnchor) {
        actor.holder.updateMatrixWorld(true);
        actor.char.flareAnchor.getWorldPosition(this.tmpV);
        const f = this.flares[actor.flareEmitterIdx];
        f.x = this.tmpV.x;
        f.y = this.tmpV.y;
        f.z = this.tmpV.z;
        f.sprite.position.set(f.x, f.y, f.z);
      }
    }

    // 5. Flutter rally flags faster when car gusts past
    for (const fm of this.flagMats) {
      fm.mat.uniforms.uTime.value = time;
      fm.mat.uniforms.uBoost.value = this.zones[fm.zoneIdx].excitement;
    }

    // 6. Flicker handheld flare sprites & track 2 nearest flares with PointLights at night
    let bestA: FlareEmitter | null = null;
    let bestB: FlareEmitter | null = null;
    let dA = Infinity;
    let dB = Infinity;
    for (const f of this.flares) {
      const flick = 0.82 + 0.28 * Math.sin(time * 21 + f.phase) * Math.cos(time * 13 - f.phase);
      const sc = f.baseScale * flick * (this.nightOn ? 1.55 : 0.95);
      f.sprite.scale.set(sc, sc, 1);
      if (this.nightOn) {
        const d2 = (f.x - carX) * (f.x - carX) + (f.z - carZ) * (f.z - carZ);
        if (d2 < dA) {
          dB = dA;
          bestB = bestA;
          dA = d2;
          bestA = f;
        } else if (d2 < dB) {
          dB = d2;
          bestB = f;
        }
      }
    }
    if (this.nightOn) {
      if (bestA && dA < 140 * 140) {
        this.flareLightA.position.set(bestA.x, bestA.y + 0.3, bestA.z);
        this.flareLightA.color.copy(bestA.color);
        this.flareLightA.intensity = 4.2 + 1.2 * Math.sin(time * 8 + bestA.phase);
      } else {
        this.flareLightA.intensity = 0;
      }
      if (bestB && dB < 140 * 140) {
        this.flareLightB.position.set(bestB.x, bestB.y + 0.3, bestB.z);
        this.flareLightB.color.copy(bestB.color);
        this.flareLightB.intensity = 3.8 + 1.0 * Math.cos(time * 7 + bestB.phase);
      } else {
        this.flareLightB.intensity = 0;
      }
    }

    // 7. Step billowing colored flare smoke plumes
    this.stepSmoke(dt, camX, camZ, true);
  }

  dispose() {
    for (const actor of this.liveActors) {
      actor.holder.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (!m.isMesh) return;
        if (m.geometry && !m.geometry.userData?.sharedCached) {
          m.geometry.dispose();
        }
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mt of mats) {
          if (mt && !mt.userData?.sharedCached) {
            mt.dispose();
          }
        }
      });
    }
    this.liveActors.length = 0;
    this.bakedSlots.length = 0;
    this.bakedMeshes.length = 0;
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
