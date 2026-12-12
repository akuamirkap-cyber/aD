import * as THREE from "three";
import type { Vehicle } from "./vehicle";
import { clamp } from "./math";

type HeightFn = (x: number, z: number) => number;

const FLAME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vLen;
  uniform float uIntensity;
  uniform float uSeed;
  void main() {
    vUv = uv;
    // vUv.y: 0 at exhaust tip, 1 at flame tail
    vLen = uv.y;
    vec3 p = position;
    // Smooth pressure bulge & axial jet stretch — zero erratic sideways strobe jitter
    float puff = sin(uv.y * 3.14159) * (0.08 + 0.10 * uIntensity);
    p.x *= (0.78 + puff);
    p.y *= (0.78 + puff);
    p.z *= (0.55 + 0.65 * uIntensity);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const FLAME_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying float vLen;
  uniform float uIntensity;
  uniform float uSeed;
  uniform float uBlue;
  uniform float uNightBoost;

  void main() {
    float t = clamp(vLen, 0.0, 1.0);
    // Crisp continuous shock-diamond core right out of exhaust pipe -> clean amber-orange tail (no stepped strobe flicker)
    float along = smoothstep(0.0, 0.08, t) * pow(clamp(1.0 - t, 0.0, 1.0), 1.45);
    float radFade = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159);
    radFade = pow(radFade, 0.90);
    float diamonds = 0.92 + 0.08 * sin(t * 16.0 - uSeed * 1.5) * (1.0 - t);

    vec3 coreWhite = vec3(1.0, 0.98, 1.0);
    vec3 coreBlue  = vec3(0.34, 0.78, 1.0);
    vec3 midOrange = vec3(1.0, 0.54, 0.12);
    vec3 tipRed    = vec3(0.92, 0.22, 0.05);

    vec3 flameCol = mix(coreWhite, coreBlue, smoothstep(0.02, 0.28, t));
    flameCol = mix(flameCol, midOrange, smoothstep(0.20 + uBlue * 0.22, 0.65, t));
    flameCol = mix(flameCol, tipRed, smoothstep(0.60, 0.96, t));

    float alpha = along * radFade * uIntensity * diamonds;
    if (alpha < 0.015) discard;
    float hdr = (1.10 + 0.45 * uIntensity) * uNightBoost;
    gl_FragColor = vec4(flameCol * alpha * hdr, clamp(alpha, 0.0, 1.0));
  }
`;

function makeHaloTexture(): THREE.CanvasTexture {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d")!;
  const h = s / 2;
  const g = ctx.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0.0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.24, "rgba(180,225,255,0.65)");
  g.addColorStop(0.52, "rgba(255,135,40,0.28)");
  g.addColorStop(0.82, "rgba(255,65,15,0.08)");
  g.addColorStop(1.0, "rgba(255,30,0,0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

interface ExhaustFlameRig {
  root: THREE.Group;
  tip: THREE.Vector3;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  light?: THREE.PointLight;
  prevGear: number;
  prevThr: number;
  prevAir: boolean;
  bursts: { delay: number; dur: number; amp: number; blue: number }[];
  activeT: number;
  activeDur: number;
  activeAmp: number;
  activeBlue: number;
  cool: number;
  seed: number;
  isPlayer: boolean;
}

const MAX_SPARKS = 140;

/**
 * WRC Anti-Lag / Backfire exhaust flame + flying ember spark system.
 * Anchored directly to each car's exact single exhaust muzzle tip with smooth, balanced HDR glow
 * and zero erratic strobe flickering.
 */
export class ExhaustBackfireSystem {
  readonly group = new THREE.Group();
  private playerRig: ExhaustFlameRig;
  private rivalRigs: ExhaustFlameRig[] = [];
  private haloTex: THREE.CanvasTexture;
  private flameGeo: THREE.BufferGeometry;
  private disposables: { dispose(): void }[] = [];
  private nightOn = false;

  // Flying incandescent exhaust spark pool
  private spPos = new Float32Array(MAX_SPARKS * 3);
  private spVel = new Float32Array(MAX_SPARKS * 3);
  private spLife = new Float32Array(MAX_SPARKS);
  private spMax = new Float32Array(MAX_SPARKS);
  private spCol = new Float32Array(MAX_SPARKS * 3);
  private spCursor = 0;
  private spGeo: THREE.BufferGeometry;
  private spMat: THREE.PointsMaterial;
  private spMesh: THREE.Points;

  // Reusable math temporaries (zero per-frame allocations)
  private readonly _eul = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly _vTip = new THREE.Vector3();
  private readonly _vDir = new THREE.Vector3();
  private readonly _vLat = new THREE.Vector3();

  constructor(rivalCount: number, playerTip?: THREE.Vector3) {
    this.haloTex = makeHaloTexture();
    // Tapered jet plume sized cleanly to the ~9-10cm exhaust muzzle; slightly inset (+0.02m) so base emerges from inside pipe
    const len = 0.46;
    const cone = new THREE.CylinderGeometry(0.056, 0.016, len, 12, 5, true);
    cone.translate(0, -len * 0.5 + 0.02, 0);
    cone.rotateX(-Math.PI / 2);
    const uvAttr = cone.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setY(i, 1 - uvAttr.getY(i));
    }
    this.flameGeo = cone;
    this.disposables.push(this.haloTex, this.flameGeo);

    const defTip = playerTip ? playerTip.clone() : new THREE.Vector3(-0.46, 0.26, -2.09);
    this.playerRig = this.makeRig(true, defTip);
    for (let i = 0; i < rivalCount; i++) {
      this.rivalRigs.push(this.makeRig(false, new THREE.Vector3(-0.46, 0.25, -2.07)));
    }

    // Spark particles
    this.spGeo = new THREE.BufferGeometry();
    this.spGeo.setAttribute("position", new THREE.BufferAttribute(this.spPos, 3));
    this.spGeo.setAttribute("color", new THREE.BufferAttribute(this.spCol, 3));
    this.spMat = new THREE.PointsMaterial({
      size: 0.11,
      map: this.haloTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.90,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.spMesh = new THREE.Points(this.spGeo, this.spMat);
    this.spMesh.frustumCulled = false;
    this.spMesh.renderOrder = 8;
    this.group.add(this.spMesh);
    this.disposables.push(this.spGeo, this.spMat);
    this.clear();
  }

  private makeRig(isPlayer: boolean, tip: THREE.Vector3): ExhaustFlameRig {
    const root = new THREE.Group();
    root.visible = false;
    this.group.add(root);

    const mat = new THREE.ShaderMaterial({
      vertexShader: FLAME_VERT,
      fragmentShader: FLAME_FRAG,
      uniforms: {
        uIntensity: { value: 0 },
        uSeed: { value: Math.random() * 10 },
        uBlue: { value: 0.4 },
        uNightBoost: { value: 1.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.flameGeo, mat);
    mesh.position.copy(tip);
    mesh.renderOrder = 9;
    root.add(mesh);

    const haloMat = new THREE.SpriteMaterial({
      map: this.haloTex,
      color: 0xffa04a,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(tip.x, tip.y, tip.z - 0.04);
    halo.scale.set(0.28, 0.28, 1);
    halo.renderOrder = 9;
    root.add(halo);
    this.disposables.push(mat, haloMat);

    let light: THREE.PointLight | undefined;
    if (isPlayer) {
      light = new THREE.PointLight(0xff8433, 0, 5.0, 2.0);
      light.position.set(tip.x, tip.y, tip.z - 0.16);
      root.add(light);
    }

    return {
      root,
      tip: tip.clone(),
      mesh,
      mat,
      halo,
      haloMat,
      light,
      prevGear: 1,
      prevThr: 0,
      prevAir: false,
      bursts: [],
      activeT: 0,
      activeDur: 0.10,
      activeAmp: 0,
      activeBlue: 0.4,
      cool: 0,
      seed: Math.random() * 20,
      isPlayer,
    };
  }

  private applyTip(rig: ExhaustFlameRig, tip: THREE.Vector3) {
    rig.tip.copy(tip);
    rig.mesh.position.copy(tip);
    rig.halo.position.set(tip.x, tip.y, tip.z - 0.04);
    if (rig.light) {
      rig.light.position.set(tip.x, tip.y, tip.z - 0.16);
    }
  }

  setPlayerTip(tip: THREE.Vector3) {
    this.applyTip(this.playerRig, tip);
  }

  setRivalTip(index: number, tip: THREE.Vector3) {
    const rig = this.rivalRigs[index];
    if (rig) this.applyTip(rig, tip);
  }

  setNight(on: boolean) {
    this.nightOn = on;
  }

  clear() {
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.spLife[i] = 0;
      this.spPos[i * 3 + 1] = -9999;
    }
    (this.spGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    const all = [this.playerRig, ...this.rivalRigs];
    for (const r of all) {
      r.bursts.length = 0;
      r.activeAmp = 0;
      r.root.visible = false;
      if (r.light) r.light.intensity = 0;
    }
  }

  private queuePop(rig: ExhaustFlameRig, count: number, baseAmp: number, blueBias: number) {
    if (rig.bursts.length > 4) return;
    let t = 0;
    for (let i = 0; i < count; i++) {
      rig.bursts.push({
        delay: t,
        dur: 0.085 + Math.random() * 0.055,
        amp: clamp(baseAmp * (0.85 + Math.random() * 0.25), 0.4, 1.05),
        blue: clamp(blueBias + (Math.random() - 0.5) * 0.25, 0.12, 0.88),
      });
      t += 0.11 + Math.random() * 0.08;
    }
  }

  private spawnSparks(car: Vehicle, tip: THREE.Vector3, count: number, amp: number) {
    this._eul.set(-car.pitch, car.yaw, car.roll, "YXZ");
    this._vTip.copy(tip).applyEuler(this._eul);
    const wx = car.x + this._vTip.x;
    const wy = car.rootY + this._vTip.y;
    const wz = car.z + this._vTip.z;

    // Backward exhaust direction & lateral vector in rotated car frame
    this._vDir.set(0, 0, -1).applyEuler(this._eul);
    this._vLat.set(1, 0, 0).applyEuler(this._eul);

    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    const carVx = sy * car.speed * 0.45;
    const carVz = cy * car.speed * 0.45;

    for (let i = 0; i < count; i++) {
      const idx = this.spCursor;
      this.spCursor = (this.spCursor + 1) % MAX_SPARKS;
      const eject = (5.8 + Math.random() * 7.5) * (0.75 + 0.35 * amp);
      const spreadX = (Math.random() - 0.5) * 2.1;
      const spreadY = 0.25 + Math.random() * 1.7;
      this.spPos[idx * 3] = wx + (Math.random() - 0.5) * 0.03;
      this.spPos[idx * 3 + 1] = wy + (Math.random() - 0.5) * 0.03;
      this.spPos[idx * 3 + 2] = wz + (Math.random() - 0.5) * 0.03;

      this.spVel[idx * 3] = carVx + this._vDir.x * eject + this._vLat.x * spreadX;
      this.spVel[idx * 3 + 1] = this._vDir.y * eject + spreadY;
      this.spVel[idx * 3 + 2] = carVz + this._vDir.z * eject + this._vLat.z * spreadX;

      const maxL = 0.16 + Math.random() * 0.22;
      this.spLife[idx] = maxL;
      this.spMax[idx] = maxL;
      const hot = Math.random();
      this.spCol[idx * 3] = 1.0;
      this.spCol[idx * 3 + 1] = 0.45 + hot * 0.45;
      this.spCol[idx * 3 + 2] = hot > 0.72 ? 0.50 : 0.12;
    }
  }

  private updateRig(rig: ExhaustFlameRig, car: Vehicle, dt: number, visible: boolean, audioFire: boolean) {
    if (!visible) {
      rig.root.visible = false;
      if (rig.light) rig.light.intensity = 0;
      return;
    }
    rig.cool = Math.max(0, rig.cool - dt);

    const g = car.gear;
    const thr = car.throttle;
    const rpm = car.rpm;
    const air = car.air;

    // 1. Downshift crackle pops
    if (g < rig.prevGear && car.speed > 7 && rpm > 2900 && rig.cool <= 0) {
      this.queuePop(rig, 2, 0.96, 0.58);
      rig.cool = 0.22;
    }
    // 2. High-RPM upshift flash
    else if (g > rig.prevGear && rpm > 5100 && thr > 0.48 && rig.cool <= 0) {
      this.queuePop(rig, 1, 0.85, 0.80);
      rig.cool = 0.22;
    }
    // 3. Sudden throttle lift / overrun bang
    else if (rig.prevThr > 0.55 && thr < 0.22 && rpm > 3900 && car.speed > 10 && rig.cool <= 0) {
      this.queuePop(rig, 1 + (Math.random() > 0.5 ? 1 : 0), 0.90, 0.45);
      rig.cool = 0.30;
    }
    // 4. Crest jump takeoff anti-lag burst
    else if (!rig.prevAir && air && car.speed > 14 && rig.cool <= 0) {
      this.queuePop(rig, 1, 1.0, 0.52);
      rig.cool = 0.40;
    }
    // 5. Audio core backfire/burble event sync
    else if (audioFire && car.speed > 5 && rig.cool <= 0) {
      this.queuePop(rig, 1, 0.86, 0.50);
      rig.cool = 0.18;
    }

    rig.prevGear = g;
    rig.prevThr = thr;
    rig.prevAir = air;

    for (let i = rig.bursts.length - 1; i >= 0; i--) {
      rig.bursts[i].delay -= dt;
      if (rig.bursts[i].delay <= 0) {
        const b = rig.bursts.splice(i, 1)[0];
        rig.activeT = 0;
        rig.activeDur = b.dur;
        rig.activeAmp = b.amp;
        rig.activeBlue = b.blue;
        rig.seed += 1.37;
        const sparkN = rig.isPlayer ? 4 : 2;
        this.spawnSparks(car, rig.tip, sparkN, b.amp);
      }
    }

    let intensity = 0;
    if (rig.activeAmp > 0.01) {
      rig.activeT += dt;
      const u = rig.activeT / Math.max(rig.activeDur, 0.02);
      if (u >= 1) {
        rig.activeAmp = 0;
      } else {
        // Clean ignition spike & smooth monotonic decay (no rapid strobe oscillation)
        const env = u < 0.16 ? u / 0.16 : Math.pow(1 - (u - 0.16) / 0.84, 1.55);
        intensity = rig.activeAmp * env;
      }
    }

    if (intensity <= 0.015) {
      rig.root.visible = false;
      if (rig.light) rig.light.intensity = 0;
      return;
    }

    rig.root.visible = true;
    rig.root.position.set(car.x, car.rootY, car.z);
    rig.root.rotation.set(-car.pitch, car.yaw, car.roll, "YXZ");

    const nightBoost = this.nightOn ? 1.18 : 1.0;
    const inten = clamp(intensity, 0, 1.05);
    rig.mat.uniforms.uIntensity.value = inten;
    rig.mat.uniforms.uSeed.value = rig.seed + rig.activeT * 6.0;
    rig.mat.uniforms.uBlue.value = rig.activeBlue;
    rig.mat.uniforms.uNightBoost.value = nightBoost;

    const sc = 0.78 + inten * 0.28;
    rig.mesh.scale.set(sc, sc, 0.72 + inten * 0.45);
    rig.mesh.rotation.z = rig.seed * 0.7;

    const hs = (0.16 + inten * 0.22) * (this.nightOn ? 1.08 : 0.92);
    rig.halo.scale.set(hs, hs, 1);
    rig.haloMat.opacity = clamp(inten * (this.nightOn ? 0.36 : 0.24), 0, 0.45);
    rig.haloMat.color.setHex(rig.activeBlue > 0.62 ? 0x99dcff : 0xff9438);

    if (rig.light) {
      rig.light.intensity = inten * (this.nightOn ? 5.2 : 2.0);
      rig.light.color.setHex(rig.activeBlue > 0.66 ? 0x8ad2ff : 0xff8433);
    }
  }

  update(
    dt: number,
    playerCar: Vehicle,
    rivals: { car: Vehicle }[],
    raceOn: boolean,
    soloTandem: boolean,
    hf: HeightFn,
    audioFire = false
  ) {
    this.updateRig(this.playerRig, playerCar, dt, true, audioFire);
    for (let i = 0; i < this.rivalRigs.length; i++) {
      const show = (raceOn && i < rivals.length) || (soloTandem && i === 0 && rivals.length > 0);
      if (show) this.updateRig(this.rivalRigs[i], rivals[i].car, dt, true, false);
      else this.updateRig(this.rivalRigs[i], playerCar, dt, false, false);
    }

    // Step flying sparks
    let anyDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (this.spLife[i] <= 0) continue;
      anyDirty = true;
      this.spLife[i] -= dt;
      if (this.spLife[i] <= 0) {
        this.spPos[i * 3 + 1] = -9999;
        continue;
      }
      const drag = Math.exp(-dt * 2.8);
      this.spVel[i * 3] *= drag;
      this.spVel[i * 3 + 1] = this.spVel[i * 3 + 1] * drag - 12.5 * dt;
      this.spVel[i * 3 + 2] *= drag;
      const nx = this.spPos[i * 3] + this.spVel[i * 3] * dt;
      let ny = this.spPos[i * 3 + 1] + this.spVel[i * 3 + 1] * dt;
      const nz = this.spPos[i * 3 + 2] + this.spVel[i * 3 + 2] * dt;
      const gy = hf(nx, nz) + 0.04;
      if (ny < gy) {
        ny = gy;
        this.spVel[i * 3 + 1] = Math.abs(this.spVel[i * 3 + 1]) * 0.42;
      }
      this.spPos[i * 3] = nx;
      this.spPos[i * 3 + 1] = ny;
      this.spPos[i * 3 + 2] = nz;
      const fade = this.spLife[i] / Math.max(this.spMax[i], 0.01);
      this.spCol[i * 3] = fade;
      this.spCol[i * 3 + 1] = fade * fade * 0.65;
      this.spCol[i * 3 + 2] = fade * fade * fade * 0.25;
    }
    if (anyDirty) {
      (this.spGeo.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
      (this.spGeo.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
  }
}
