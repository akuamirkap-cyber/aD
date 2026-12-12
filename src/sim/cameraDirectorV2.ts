import * as THREE from "three";
import type { Vehicle } from "./vehicle";
import type { Phase } from "./driver";
import { clamp, damp, dampAngle, smoothstep, wrapAngle } from "./math";
import { CameraShake } from "./shake";
import type { CameraStation } from "./stations";
import type { ColliderWorld } from "./colliders";
import { guardCameraPosition } from "./cameraClearance";

export type ShotIdV2 = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "X" | "chase" | "cockpit";
/** the three user-facing camera modes */
export type CamModeV2 = "chase" | "cockpit" | "cinematic";

export const SHOT_NAMES_V2: Record<ShotIdV2, string> = {
  A: "Low-Angle Tracking",
  B: "Side Drift Tracking",
  C: "Rear Three-Quarter",
  D: "Wide Cinematic",
  E: "Smooth Orbit",
  F: "Spectator Crane",
  G: "Jump Cam",
  H: "Jump Head-On",
  X: "Corner Exit Drift",
  chase: "Chase Camera",
  cockpit: "Cockpit",
};

/** how strongly each shot's camera mount couples to a landing impact */
const MOUNT: Record<ShotIdV2, number> = { A: 1.0, B: 0.8, C: 1.0, D: 0.35, E: 0.7, F: 0.5, G: 1.15, H: 1.3, X: 0.95, chase: 0.95, cockpit: 1.25 };
/** continuous rough-road vibration for vehicle-mounted shots */
const RUMBLE: Record<ShotIdV2, number> = { A: 1.0, B: 0.45, C: 0.9, D: 0, E: 0.25, F: 0, G: 0, H: 0, X: 0, chase: 0.55, cockpit: 1.35 };

export interface DirectorContext {
  /** arc length of the car along the stage */
  s: number;
  /** stage length */
  length: number;
  gravel: boolean;
}

interface Rig {
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  omega: number;
}

/**
 * Automotive camera director. Every shot is expressed as a desired (position, look-at, fov) in a
 * smoothed velocity/heading frame around the car; the real camera follows it with a critically
 * damped second-order spring that has velocity feed-forward (zero steady-state lag while tracking
 * a moving car). Side changes sweep through a continuous blend that swings *ahead* of the car so
 * the camera never crosses through it. Cuts blend in with a softened spring.
 */
export class CameraDirectorV2 {
  /** pace multiplier of the car on the clock (see Simulation.setPace) */
  pace = 1;
  mode: CamModeV2 = "cinematic";
  shot: ShotIdV2 = "D";
  onShot?: (s: ShotIdV2) => void;

  // camera state, expressed relative to the car in polar form (angle, radius, height)
  private phi = 0;
  private rad = 8;
  private hgt = 2;
  private vPhi = 0;
  private vRad = 0;
  private vHgt = 0;
  private lookRel = new THREE.Vector3();
  private lookVel = new THREE.Vector3();
  // feed-forward estimate of the desired rig's rates
  private pPhi = 0;
  private pRad = 0;
  private pHgt = 0;
  private pLook = new THREE.Vector3();
  private fPhi = 0;
  private fRad = 0;
  private fHgt = 0;
  private fLook = new THREE.Vector3();
  private ffReset = true;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private fov = 42;
  private t = 0;
  private shotTime = 0;
  private cutTime = 10;
  private shotPhase: Phase = "approach";
  private recent: ShotIdV2[] = ["D"];
  private velAngle = 0;
  private yawS = 0;
  private sideTarget = 1;
  private sideBlend = 1;
  private flipTimer = 0;
  private orbit = 0;
  private fresh = true;
  private shake = 0;
  private tmpF = new THREE.Vector3();
  private tmpL = new THREE.Vector3();
  private rig: Rig = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 40, omega: 3 };

  /** fixed trackside stations (spectator crane / jump cam) */
  stations: CameraStation[] = [];
  colliders: ColliderWorld | null = null;
  readonly shaker = new CameraShake();
  private station: CameraStation | null = null;
  private stLook = new THREE.Vector3();
  private stLookVel = new THREE.Vector3();
  private stFov = 40;
  private stFresh = true;
  private lastStationT = -100;
  private carPos = new THREE.Vector3();
  private ctx: DirectorContext = { s: 0, length: 1, gravel: false };
  // chase / cockpit state
  private chaseAng = 0;
  private chaseY = 0;
  private chaseVy = 0;
  private chaseFresh = true;
  private headX = 0;
  private headZ = 0;
  private lookYaw = 0;
  private tmpQ = new THREE.Quaternion();
  private tmpE = new THREE.Euler();
  private tmpEye = new THREE.Vector3();
  private qFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

  constructor(public camera: THREE.PerspectiveCamera) {}

  reset() {
    this.fresh = true;
    this.t = 0;
    this.shotTime = 0;
    this.cutTime = 10;
    this.station = null;
    this.lastStationT = -100;
    this.shaker.reset();
    this.chaseFresh = true;
    const s: ShotIdV2 = this.mode === "chase" ? "chase" : this.mode === "cockpit" ? "cockpit" : "D";
    this.shot = s;
    this.recent = [this.shot];
    this.onShot?.(this.shot);
  }

  /** hard re-frame (after the car is teleported) */
  snap() {
    this.fresh = true;
    this.chaseFresh = true;
    this.ffReset = true;
  }

  hasStations(kind: CameraStation["kind"]) {
    return this.stations.some((st) => st.kind === kind);
  }

  /** landing impact: physically scaled camera shake (strength 0..1) */
  kick(a: number) {
    this.shake = Math.max(this.shake, a);
    this.shaker.hit(a, this.camera.position.distanceTo(this.carPos), MOUNT[this.shot]);
  }

  setMode(m: CamModeV2) {
    if (m === this.mode) return;
    this.mode = m;
    this.station = null;
    this.fresh = true; // hard cut
    this.chaseFresh = true;
    this.ffReset = true;
    if (m === "cinematic") {
      this.cut(this.pick(this.shotPhase));
      return;
    }
    const s: ShotIdV2 = m;
    if (s !== this.shot) {
      this.shot = s;
      this.onShot?.(s);
    }
    this.shotTime = 0;
    this.cutTime = 0;
  }

  /** nearest station of a kind whose arc position lies [minAhead, maxAhead] metres ahead of the car */
  private findStation(kind: CameraStation["kind"], minAhead: number, maxAhead: number) {
    const L = this.ctx.length;
    let best: CameraStation | null = null;
    let bd = Infinity;
    for (const st of this.stations) {
      if (st.kind !== kind) continue;
      const d = (((st.s - this.ctx.s) % L) + L) % L;
      if (d >= minAhead && d <= maxAhead && d < bd) {
        bd = d;
        best = st;
      }
    }
    return best;
  }

  private cutStation(s: ShotIdV2, st: CameraStation) {
    this.station = st;
    this.stFresh = true;
    this.lastStationT = this.t;
    if (s !== this.shot) {
      this.shot = s;
      this.onShot?.(s);
    }
    this.shotTime = 0;
    this.cutTime = 0;
    this.recent.push(s);
    if (this.recent.length > 3) this.recent.shift();
  }

  private leaveStation(next: ShotIdV2) {
    this.station = null;
    this.fresh = true; // hard cut back into the car-relative rig
    this.cut(next);
  }

  private cut(s: ShotIdV2) {
    if (s !== this.shot) {
      this.shot = s;
      this.onShot?.(s);
    }
    this.shotTime = 0;
    this.cutTime = 0;
    this.recent.push(s);
    if (this.recent.length > 3) this.recent.shift();
    // avoid a velocity spike in the feed-forward estimate
    this.ffReset = true;
  }

  private pick(phase: Phase): ShotIdV2 {
    const prefs: Record<Phase, ShotIdV2[]> = {
      approach: ["D", "A", "E", "C"],
      initiation: ["A", "C", "B"],
      sustained: ["B", "C", "E", "D", "A"],
      transition: ["D", "B", "A"],
      exit: ["C", "D", "E", "B"],
    };
    const list = prefs[phase];
    for (const s of list) if (!this.recent.includes(s)) return s;
    for (const s of list) if (s !== this.shot) return s;
    return list[0];
  }

  update(dt: number, car: Vehicle, phase: Phase, ground: (x: number, z: number) => number, ctx?: DirectorContext) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    this.shotTime += dt;
    this.cutTime += dt;
    if (ctx) this.ctx = ctx;
    this.carPos.set(car.x, car.rootY, car.z);
    this.shaker.update(dt);
    this.shaker.rumble = RUMBLE[this.shot] * smoothstep(6, 36, car.speed) * (this.ctx.gravel ? 1 : 0.35) * (car.air ? 0 : 1);

    // smoothed motion frame
    const th = car.yaw;
    const vx = car.u * Math.sin(th) + car.v * Math.cos(th);
    const vz = car.u * Math.cos(th) - car.v * Math.sin(th);
    const ang = Math.atan2(vx, vz);
    if (this.fresh) this.velAngle = ang;
    this.velAngle = dampAngle(this.velAngle, ang, 4.5 * this.pace, dt);
    this.yawS = damp(this.yawS, car.r, 1.3 * this.pace, dt);

    // which side is "outside" the current drift (sticky, with hysteresis)
    const want = this.yawS > 0.07 ? -1 : this.yawS < -0.07 ? 1 : this.sideTarget;
    if (want !== this.sideTarget) {
      this.flipTimer += dt;
      if (this.flipTimer > 4.0 || this.fresh) {
        this.sideTarget = want;
        this.flipTimer = 0;
      }
    } else this.flipTimer = 0;
    this.sideBlend = this.fresh ? this.sideTarget : damp(this.sideBlend, this.sideTarget, 0.9, dt);
    const swing = 1 - Math.abs(this.sideBlend);

    // cockpit needs a short near plane (roll cage and wheel are centimetres away)
    const wantNear = this.mode === "cockpit" ? 0.08 : 0.3;
    if (this.camera.near !== wantNear) {
      this.camera.near = wantNear;
      this.camera.updateProjectionMatrix();
    }
    if (this.mode === "chase") {
      this.updateChase(dt, car, ground);
      return;
    }
    if (this.mode === "cockpit") {
      this.updateCockpit(dt, car);
      return;
    }

    // ---- fixed trackside station shots (F / G)
    if (this.station) {
      const L = this.ctx.length;
      let d = (((this.station.s - this.ctx.s) % L) + L) % L;
      if (d > L / 2) d -= L; // signed: negative once the car has passed
      const dist = this.station.pos.distanceTo(this.carPos);
      const end = this.station.endAfter ?? (this.station.kind === "jump" ? 55 : 75);
      const done = d < -end * Math.pow(this.pace, 0.75) || (d < 0 && dist > 230 * this.pace) || this.shotTime > 18;
      if (done) this.leaveStation(this.pick(phase));
    }
    if (this.station) {
      this.updateStation(dt, car);
      return;
    }

    // cinematic director
    if (this.mode === "cinematic") {
      const phaseChanged = phase !== this.shotPhase;
      // action opportunities coming up: rotate through head-on jump, side jump, corner-exit drift and
      // spectator crane so the same angle is never used twice in a row
      const canStation = this.shotTime > 2.6 && this.t - this.lastStationT > 8 && this.t > 3;
      if (canStation) {
        const F = Math.pow(this.pace, 0.85); // a faster car needs the cut earlier
        const options: [ShotIdV2, CameraStation | null][] = [
          ["H", this.findStation("headon", 80 * F, 230 * F)],
          ["G", this.findStation("jump", 75 * F, 190 * F)],
          ["X", this.findStation("corner", 70 * F, 190 * F)],
          ["F", this.findStation("crowd", 95 * F, 230 * F)],
        ];
        let pick: [ShotIdV2, CameraStation] | null = null;
        for (const [id, st] of options) if (st && !this.recent.includes(id)) { pick = [id, st]; break; }
        if (!pick) for (const [id, st] of options) if (st && id !== this.shot && this.t - this.lastStationT > 16) { pick = [id, st]; break; }
        if (pick) {
          this.cutStation(pick[0], pick[1]);
          this.updateStation(dt, car);
          return;
        }
      }
      if ((this.shotTime > 5.5 && phaseChanged) || this.shotTime > 11.5) {
        this.shotPhase = phase;
        this.cut(this.pick(phase));
      } else if (phaseChanged && this.shotTime > 3.0) {
        this.shotPhase = phase;
      }
    }

    const base = this.tmpF.set(car.x, car.rootY, car.z);
    const bx = base.x;
    const by = base.y;
    const bz = base.z;
    const sinV = Math.sin(this.velAngle);
    const cosV = Math.cos(this.velAngle);
    const fx = sinV, fz = cosV; // forward
    const lx = cosV, lz = -sinV; // left
    const sb = this.sideBlend;
    const r = this.rig;
    const gy = (x: number, z: number) => ground(x, z);

    const polarShot: ShotIdV2 = this.shot === "F" || this.shot === "G" || this.shot === "chase" || this.shot === "cockpit" ? "D" : this.shot;
    switch (polarShot) {
      case "A": {
        const ahead = 7.8 + swing * 12;
        r.pos.set(bx + fx * ahead + lx * sb * 3.4, 0, bz + fz * ahead + lz * sb * 3.4);
        r.pos.y = gy(r.pos.x, r.pos.z) + 0.55;
        r.look.set(bx + fx * 0.4, by + 0.55, bz + fz * 0.4);
        r.fov = 54;
        r.omega = 3.6;
        break;
      }
      case "B": {
        const ahead = 1.4 + swing * 14;
        r.pos.set(bx + fx * ahead + lx * sb * 9.8, 0, bz + fz * ahead + lz * sb * 9.8);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 1.25, by + 1.2);
        r.look.set(bx - fx * 0.2, by + 0.7, bz - fz * 0.2);
        r.fov = 33;
        r.omega = 3.0;
        break;
      }
      case "C": {
        const hang = this.velAngle + 0.8 * wrapAngle(th - this.velAngle);
        const hf = [Math.sin(hang), Math.cos(hang)];
        const hl = [Math.cos(hang), -Math.sin(hang)];
        const behind = 6.4 - swing * 0;
        r.pos.set(bx - hf[0] * behind + hl[0] * sb * 3.8 + hf[0] * swing * 16, 0, bz - hf[1] * behind + hl[1] * sb * 3.8 + hf[1] * swing * 16);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 1.05, by + 1.0);
        r.look.set(bx - hf[0] * 1.2, by + 0.5, bz - hf[1] * 1.2);
        r.fov = 41;
        r.omega = 3.6;
        break;
      }
      case "D": {
        // forest stages: lift it into a drone angle that looks down over the treetops
        const hi = this.ctx.gravel ? 1 : 0;
        const behind = 16 + 5 * hi;
        const side = 27 - 5 * hi;
        r.pos.set(bx - fx * behind + lx * sb * side + fx * swing * 24, 0, bz - fz * behind + lz * sb * side + fz * swing * 24);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 3, by + 13 + 13 * hi);
        r.look.set(bx + fx * (7 + 5 * hi), by + 0.6, bz + fz * (7 + 5 * hi));
        r.fov = 31 + 5 * hi;
        r.omega = 1.9;
        break;
      }
      case "E": {
        this.orbit += dt * 0.21;
        const rad = 10.5 + Math.sin(this.t * 0.37) * 2.3;
        const h = 1.8 + 1.5 * (0.5 + 0.5 * Math.sin(this.t * 0.23));
        r.pos.set(bx + Math.sin(this.orbit) * rad, 0, bz + Math.cos(this.orbit) * rad);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 0.8, by + h);
        r.look.set(bx, by + 0.65, bz);
        r.fov = 38;
        r.omega = 3.2;
        break;
      }
    }
    // ---- desired rig in car-relative polar coordinates
    const rx = r.pos.x - bx;
    const rz = r.pos.z - bz;
    const phiD = Math.atan2(rx, rz);
    const radD = Math.hypot(rx, rz);
    const hgtD = r.pos.y - by;
    const lx0 = r.look.x - bx;
    const ly0 = r.look.y - by;
    const lz0 = r.look.z - bz;

    if (this.fresh) {
      this.phi = phiD;
      this.rad = radD;
      this.hgt = hgtD;
      this.vPhi = this.vRad = this.vHgt = 0;
      this.lookRel.set(lx0, ly0, lz0);
      this.lookVel.set(0, 0, 0);
      this.fov = r.fov;
      this.fresh = false;
      this.ffReset = true;
    }
    if (this.ffReset) {
      this.pPhi = phiD;
      this.pRad = radD;
      this.pHgt = hgtD;
      this.pLook.set(lx0, ly0, lz0);
      this.fPhi = this.fRad = this.fHgt = 0;
      this.fLook.set(0, 0, 0);
      this.ffReset = false;
    } else {
      const k = 1 - Math.exp(-10 * dt);
      this.fPhi += (wrapAngle(phiD - this.pPhi) / dt - this.fPhi) * k;
      this.fRad += ((radD - this.pRad) / dt - this.fRad) * k;
      this.fHgt += ((hgtD - this.pHgt) / dt - this.fHgt) * k;
      this.fLook.x += ((lx0 - this.pLook.x) / dt - this.fLook.x) * k;
      this.fLook.y += ((ly0 - this.pLook.y) / dt - this.fLook.y) * k;
      this.fLook.z += ((lz0 - this.pLook.z) / dt - this.fLook.z) * k;
      this.pPhi = phiD;
      this.pRad = radD;
      this.pHgt = hgtD;
      this.pLook.set(lx0, ly0, lz0);
    }

    const ramp = 0.28 + 0.72 * smoothstep(0, 3.6, this.cutTime);
    const w = r.omega * ramp;
    const wl = 5.2 * (0.4 + 0.6 * ramp);
    // critically damped second-order springs with velocity feed-forward. Because the camera lives in
    // the car's polar frame, a change of shot sweeps it around the car on an arc instead of cutting
    // straight through it, and it inherits the car's motion with zero steady-state lag.
    const sub = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / sub;
    for (let i = 0; i < sub; i++) {
      const ep = wrapAngle(phiD - this.phi);
      this.vPhi += (w * w * ep + 2 * w * (this.fPhi - this.vPhi)) * h;
      this.phi += this.vPhi * h;
      this.vRad += (w * w * (radD - this.rad) + 2 * w * (this.fRad - this.vRad)) * h;
      this.rad += this.vRad * h;
      this.vHgt += (w * w * (hgtD - this.hgt) + 2 * w * (this.fHgt - this.vHgt)) * h;
      this.hgt += this.vHgt * h;
      this.lookVel.x += (wl * wl * (lx0 - this.lookRel.x) + 2 * wl * (this.fLook.x - this.lookVel.x)) * h;
      this.lookVel.y += (wl * wl * (ly0 - this.lookRel.y) + 2 * wl * (this.fLook.y - this.lookVel.y)) * h;
      this.lookVel.z += (wl * wl * (lz0 - this.lookRel.z) + 2 * wl * (this.fLook.z - this.lookVel.z)) * h;
      this.lookRel.addScaledVector(this.lookVel, h);
    }
    this.rad = Math.max(this.rad, 3.4);
    this.fov = damp(this.fov, r.fov + clamp((car.speed - 18) * 0.12, 0, 1.6), 1.7, dt);

    this.pos.set(bx + Math.sin(this.phi) * this.rad, by + this.hgt, bz + Math.cos(this.phi) * this.rad);
    this.look.set(bx + this.lookRel.x, by + this.lookRel.y, bz + this.lookRel.z);

    // Keep camera above terrain crests and clear of trackside barriers/walls/trunks
    const prevY = this.pos.y;
    guardCameraPosition(this.pos, bx, by + 0.65, bz, ground, this.colliders, polarShot === "D");
    if (this.pos.y > prevY) {
      this.hgt += this.pos.y - prevY;
      if (this.vHgt < 0) this.vHgt = 0;
    }

    // restrained handheld breathing
    const t = this.t;
    const cam = this.camera;
    this.shake *= Math.exp(-dt * 5);
    cam.position.set(
      this.pos.x + Math.sin(t * 0.71) * 0.012 + Math.sin(t * 1.9) * 0.004,
      this.pos.y + Math.sin(t * 0.93 + 1.0) * 0.01,
      this.pos.z + Math.sin(t * 0.53 + 2.0) * 0.012
    );
    this.tmpL.set(this.look.x + Math.sin(t * 0.61) * 0.01, this.look.y + Math.sin(t * 0.83) * 0.008, this.look.z);
    cam.lookAt(this.tmpL);
    // gentle bank into the drift for a more organic feel
    cam.rotateZ(clamp(-this.yawS * 0.012, -0.02, 0.02));
    this.shaker.apply(cam);
    if (Math.abs(cam.fov - this.fov) > 0.005) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  /**
   * Chase camera: rigidly attached behind the car (no positional lag, so it never jitters), aimed along
   * a blend of the travel direction and the body heading so a slide is seen side-on. Height follows a
   * critically damped spring: the camera floats a little over crests and settles after a landing.
   */
  private updateChase(dt: number, car: Vehicle, ground: (x: number, z: number) => number) {
    const cam = this.camera;
    const V = car.speed;
    // reversing: stay behind the car's tail rather than swinging round to its nose
    const travel = V > 3 && car.u > -0.5 ? this.velAngle : car.yaw;
    const target = travel + 0.45 * wrapAngle(car.yaw - travel);
    if (this.chaseFresh) {
      this.chaseAng = target;
      this.chaseY = car.rootY;
      this.chaseVy = 0;
      this.fov = 60;
    }
    this.chaseFresh = false;
    this.chaseAng = dampAngle(this.chaseAng, target, 4.2, dt);
    const w = 6.5;
    this.chaseVy += (w * w * (car.rootY - this.chaseY) - 2 * w * this.chaseVy) * dt;
    this.chaseY += this.chaseVy * dt;
    if (Math.abs(car.rootY - this.chaseY) > 3) this.chaseY = car.rootY - Math.sign(car.rootY - this.chaseY) * 3;
    const dist = 6.2 + clamp((V - 12) * 0.035, 0, 1.1);
    const fx = Math.sin(this.chaseAng);
    const fz = Math.cos(this.chaseAng);
    const px = car.x - fx * dist;
    const pz = car.z - fz * dist;
    const py = Math.max(this.chaseY + 1.95, ground(px, pz) + 0.7);
    this.tmpF.set(px, py, pz);
    guardCameraPosition(this.tmpF, car.x, car.rootY + 0.68, car.z, ground, this.colliders, false);
    cam.position.copy(this.tmpF);
    this.tmpL.set(car.x + fx * 2.4, car.rootY * 0.6 + this.chaseY * 0.4 + 0.95, car.z + fz * 2.4);
    cam.lookAt(this.tmpL);
    cam.rotateZ(clamp(-this.yawS * 0.015, -0.03, 0.03));
    this.shaker.apply(cam);
    this.fov = damp(this.fov, 56 + clamp((V - 12) * 0.3, 0, 12), 2.2, dt);
    if (Math.abs(cam.fov - this.fov) > 0.005) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  /**
   * Cockpit: driver's eye point, fixed to the body so it pitches and rolls with the suspension. The
   * head sways with lateral / longitudinal g and the view turns slightly into a slide.
   */
  private updateCockpit(dt: number, car: Vehicle) {
    const cam = this.camera;
    this.headX = damp(this.headX, clamp(-car.ayF * 0.0065, -0.06, 0.06), 6, dt);
    this.headZ = damp(this.headZ, clamp(-car.axF * 0.004, -0.04, 0.04), 6, dt);
    this.lookYaw = damp(this.lookYaw, clamp(-car.driftAngle * 0.4, -0.32, 0.32), 3.5, dt);
    this.tmpE.set(-car.pitch, car.yaw, car.roll, "YXZ");
    this.tmpQ.setFromEuler(this.tmpE);
    this.tmpEye.set(0.35 + this.headX, 1.19, -0.22 + this.headZ).applyQuaternion(this.tmpQ);
    cam.position.set(car.x + this.tmpEye.x, car.rootY + this.tmpEye.y, car.z + this.tmpEye.z);
    // camera looks down its -Z: flip onto the car's +Z, look into the slide, tilt down a touch
    cam.quaternion.copy(this.tmpQ).multiply(this.qFlip);
    cam.rotateY(this.lookYaw);
    cam.rotateX(-0.035);
    this.shaker.apply(cam);
    this.fov = damp(this.fov, 64 + clamp((car.speed - 15) * 0.18, 0, 6), 2.5, dt);
    if (Math.abs(cam.fov - this.fov) > 0.005) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  /**
   * Broadcast-style fixed camera: the operator pans with a damped follow (slight lag, velocity lead)
   * and zooms to hold the car at a steady size. Crane shots frame wide to include the crowd; the jump
   * cam sits low at the landing with a wide lens so the car flies over the lens.
   */
  private updateStation(dt: number, car: Vehicle) {
    const st = this.station!;
    const cam = this.camera;
    const th = car.yaw;
    const vx = (car.u * Math.sin(th) + car.v * Math.cos(th)) * this.pace;
    const vz = (car.u * Math.cos(th) - car.v * Math.sin(th)) * this.pace;
    const jump = st.kind === "jump";
    const head = st.kind === "headon";
    const corner = st.kind === "corner";
    const lead = head ? 0.06 : jump || corner ? 0.12 : 0.22;
    const tx = car.x + vx * lead;
    const ty = car.rootY + (head ? 0.75 : jump ? 0.9 : corner ? 0.6 : 0.5);
    const tz = car.z + vz * lead;
    if (this.stFresh) {
      this.stLook.set(tx, ty, tz);
      this.stLookVel.set(vx, 0, vz);
    }
    const w = head ? 9.0 : jump ? 7.5 : corner ? 6.5 : 4.2;
    const sub = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / sub;
    for (let i = 0; i < sub; i++) {
      this.stLookVel.x += (w * w * (tx - this.stLook.x) + 2 * w * (vx - this.stLookVel.x)) * h;
      this.stLookVel.y += (w * w * (ty - this.stLook.y) + 2 * w * (0 - this.stLookVel.y)) * h;
      this.stLookVel.z += (w * w * (tz - this.stLook.z) + 2 * w * (vz - this.stLookVel.z)) * h;
      this.stLook.addScaledVector(this.stLookVel, h);
    }
    const dist = st.pos.distanceTo(this.stLook);
    // telephoto while the car is far, widening as it arrives (keeps the car big in frame)
    const frame = head ? 6.0 : jump ? 7.5 : corner ? 7.0 : 16 + 6 * smoothstep(40, 140, dist);
    const fovLo = head ? 7 : jump ? 24 : corner ? 6.5 : 12;
    const fovHi = head ? 72 : jump ? 74 : corner ? 62 : 56;
    const fovT = clamp((2 * Math.atan(frame / Math.max(dist, 1)) * 180) / Math.PI, fovLo, fovHi);
    if (this.stFresh) this.stFov = fovT;
    this.stFov = damp(this.stFov, fovT, head ? 4.0 : jump ? 3.5 : corner ? 3.0 : 1.6, dt);
    // fly-by: air-pressure buffet when the car blasts past the lens
    const dCar = st.pos.distanceTo(this.carPos);
    if (dCar < 16) this.shaker.buffet((1 - dCar / 16) * smoothstep(18, 60, car.speed) * dt * 3.0);
    this.stFresh = false;
    const t = this.t;
    cam.position.set(
      st.pos.x + Math.sin(t * 0.63) * 0.03 + Math.sin(t * 1.7) * 0.008,
      st.pos.y + Math.sin(t * 0.81 + 1.0) * 0.025,
      st.pos.z + Math.sin(t * 0.47 + 2.0) * 0.03
    );
    cam.lookAt(this.stLook);
    cam.rotateZ(Math.sin(t * 0.37) * 0.004);
    this.shaker.apply(cam);
    this.fov = this.stFov;
    if (Math.abs(cam.fov - this.stFov) > 0.005) {
      cam.fov = this.stFov;
      cam.updateProjectionMatrix();
    }
  }
}
