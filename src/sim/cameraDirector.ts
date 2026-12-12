import * as THREE from "three";
import type { Vehicle } from "./vehicle";
import type { Phase } from "./driver";
import type { Track, TrackPoint } from "./track";
import type { ColliderWorld } from "./colliders";
import { guardCameraPosition, pickClearTracksidePos } from "./cameraClearance";
import { clamp, damp, dampAngle, smoothstep, wrapAngle } from "./math";

export type ShotId = "A" | "B" | "C" | "D" | "E" | "F" | "P" | "J" | "T" | "chase" | "cockpit" | "aor";
/**
 * Four clear camera styles:
 *  - chase:     classic behind-the-car follow camera
 *  - cockpit:   driver's eye, rigidly mounted in the cabin
 *  - cinematic: the automatic director cut (shots A-F chosen from the action)
 *  - aor:       art of rally 8-level isometric camera presets (Cam 1–8, rotation %, FOV 35–48°)
 */
export type CamMode = "chase" | "cockpit" | "cinematic" | "aor";

export interface AorLevelSpec {
  level: number;
  label: string;
  dist: number;
  height: number;
  ahead: number;
  pitchDeg: number;
  slantDist: number;
}

export const AOR_LEVELS: AorLevelSpec[] = [
  { level: 1, label: "Low Follow", dist: 9.0, height: 5.2, ahead: 3.0, pitchDeg: 23, slantDist: 10.4 },
  { level: 2, label: "Close Isometric", dist: 11.0, height: 7.4, ahead: 3.8, pitchDeg: 27, slantDist: 13.3 },
  { level: 3, label: "Classic Rally", dist: 13.5, height: 10.2, ahead: 4.5, pitchDeg: 30, slantDist: 16.9 },
  { level: 4, label: "Mid Isometric", dist: 16.5, height: 13.8, ahead: 5.2, pitchDeg: 33, slantDist: 21.5 },
  { level: 5, label: "Tactical View", dist: 19.5, height: 18.2, ahead: 6.0, pitchDeg: 36, slantDist: 26.7 },
  { level: 6, label: "Wide Isometric", dist: 23.0, height: 23.8, ahead: 6.8, pitchDeg: 39, slantDist: 33.1 },
  { level: 7, label: "High Aerial", dist: 26.5, height: 30.5, ahead: 7.5, pitchDeg: 42, slantDist: 40.4 },
  { level: 8, label: "Bird's Eye", dist: 30.0, height: 38.5, ahead: 8.5, pitchDeg: 45, slantDist: 48.8 },
];

export const SHOT_NAMES: Record<ShotId, string> = {
  A: "Low-Angle Tracking",
  B: "Side Drift Tracking",
  C: "Rear Three-Quarter",
  D: "Wide Cinematic",
  E: "Smooth Orbit",
  F: "Aerial Spectator",
  P: "Trackside Pan",
  J: "Jump Cam",
  T: "Telephoto",
  chase: "Chase Camera",
  cockpit: "Cockpit",
  aor: "Art of Rally",
};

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
export class CameraDirector {
  mode: CamMode = "chase";
  /** driver's-eye anchor (a child of the car rig), provided by the simulation */
  eye: THREE.Object3D | null = null;
  private headYaw = 0;
  private tmpQ = new THREE.Quaternion();
  shot: ShotId = "D";
  /** first shot of the director cut after a (re)start */
  opening: ShotId = "D";
  onShot?: (s: ShotId) => void;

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
  private recent: ShotId[] = ["D"];
  private velAngle = 0;
  private yawS = 0;
  private sideTarget = 1;
  private sideBlend = 1;
  private flipTimer = 0;
  private orbit = 0;
  private fresh = true;
  // art of rally camera preset state
  aorLevel = 3;
  aorRot = 85; // 0..100%
  aorFov = 42; // 35..48 deg
  private aorPhi = 0;
  private aorPhiInit = false;
  // landing shake: trauma (0..1) drives hand-held rotation noise, an under-damped spring gives the vertical jolt
  private trauma = 0;
  private jolt = 0;
  private joltV = 0;
  private pend: { t: number; a: number; base: number }[] = [];
  private jumpAlt = false;
  /** user option: 0 = off, 1 = realistic, >1 = heavy */
  shakeGain = 1;
  /** seconds until the car reaches the next big crest (fed by the simulation) */
  jumpIn = 99;
  /** surface roughness felt through the camera at speed (gravel 1, asphalt ~0.45) */
  rough = 0.5;
  /** 0..1 radial motion-blur drive for the post pipeline (speed x how much the shot looks down the road) */
  speedBlur = 0;
  /** panning motion blur (uv units per exposure) + the sharp window that stays on the car */
  panBlur = new THREE.Vector2();
  panMask = new THREE.Vector2(0.2, 0.2);
  panCenter = new THREE.Vector2(0.5, 0.5);
  /** circuit + the car's arc-length on it: lets the director put real trackside cameras ahead of the car */
  track: Track | null = null;
  carS = 0;
  /** pace multiplier of the car (see Simulation.setPace): the car moves this many times faster on the clock */
  pace = 1;
  /** racing in a pack: the chase view rides higher, above the roof of whoever is right behind */
  crowded = false;
  /** winter: the verges carry snowbanks, trackside cameras stay on the road side of them */
  snowBanks = false;
  /** half-width of the tree-free corridor around the road (forest stages); Infinity on open stages */
  clear = Infinity;
  /** static obstacle world (walls, guardrails, trunks, rocks) used to avoid obstructed camera spots */
  colliders: ColliderWorld | null = null;
  // trackside (world-fixed) camera state
  private sPos = new THREE.Vector3();
  private sDirX = 0;
  private sDirZ = 1;
  private sEnd = 30;
  private sMaxDist = 260;
  private sFovK = 2.4;
  private sFovMin = 5;
  private sFovMax = 58;
  private sFresh = false;
  private sideFlip = 1;
  private jumpHandled = false;
  private jumpCount = 0;
  private tp: TrackPoint = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
  private carPrev = new THREE.Vector3();
  private havePrev = false;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpF = new THREE.Vector3();
  private tmpL = new THREE.Vector3();
  private rig: Rig = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 40, omega: 3 };

  constructor(public camera: THREE.PerspectiveCamera) {}

  reset() {
    this.fresh = true;
    this.t = 0;
    this.shotTime = 0;
    this.cutTime = 10;
    this.shot = this.mode === "cinematic" ? this.opening : this.mode;
    this.headYaw = 0;
    this.recent = [this.shot];
    this.onShot?.(this.shot);
    this.trauma = 0;
    this.jolt = 0;
    this.joltV = 0;
    this.pend.length = 0;
    this.jumpIn = 99;
    this.havePrev = false;
    this.jumpHandled = false;
    this.aorPhiInit = false;
    this.panBlur.set(0, 0);
    if (this.isStatic(this.shot)) this.shot = "D";
  }

  /**
   * Landing impact (a = 0..1 from the vertical touchdown speed). A real landing is not one hit:
   * the rear axle touches first, the nose slams down ~0.1 s later and the dampers rebound once.
   * Each hit feeds the trauma (rotational shake) and kicks the vertical jolt spring.
   */
  /** hard re-frame (the car was teleported, or another director had the camera) */
  snap() {
    this.fresh = true;
    this.ffReset = true;
    this.havePrev = false;
    this.aorPhiInit = false;
    this.panBlur.set(0, 0);
  }

  kick(a: number) {
    if (a < 0.04) return;
    this.impulse(a, 0.2);
    this.pend.push({ t: 0.1 / this.pace, a: a * 0.55, base: 0.07 });
    this.pend.push({ t: 0.29 / this.pace, a: a * 0.22, base: 0.02 });
  }

  private impulse(a: number, base: number) {
    this.trauma = Math.min(1, this.trauma + base + 0.8 * a);
    this.joltV -= base * 4 + 3.1 * a;
  }

  setMode(m: CamMode) {
    this.mode = m;
    if (m === "cinematic") {
      // hand over to the director: start from the stage's opening shot
      if (this.shot === "chase" || this.shot === "cockpit" || this.shot === "aor") {
        this.recent = [];
        this.cut(this.opening);
      }
    } else {
      // leaving a trackside camera: its car-relative state is stale, start the new view cleanly
      if (this.isStatic(this.shot)) this.fresh = true;
      if (m === "aor") this.aorPhiInit = false;
      this.cut(m);
    }
  }

  setAorOptions(opts: { level?: number; rotation?: number; fov?: number }) {
    if (opts.level !== undefined) this.aorLevel = clamp(Math.round(opts.level), 1, 8);
    if (opts.rotation !== undefined) this.aorRot = clamp(opts.rotation, 0, 100);
    if (opts.fov !== undefined) this.aorFov = clamp(opts.fov, 35, 48);
  }

  get aorShotLabel(): string {
    const lv = AOR_LEVELS[clamp(Math.round(this.aorLevel), 1, 8) - 1];
    return `Cam ${lv.level} · ${lv.label} (${lv.slantDist.toFixed(0)}m · ${lv.pitchDeg}°)`;
  }

  private cut(s: ShotId) {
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

  private isStatic(s: ShotId) {
    return s === "P" || s === "J" || s === "T";
  }

  /**
   * Put a real trackside camera ahead of the car.
   *  P: low, on the inside edge of the road — the car slides past at arm's length (panning blur)
   *  J: on the ground beyond the landing zone of the next crest, looking back up at it
   *  T: long lens far down the road on the outside — the car comes at it sideways with its dust behind
   */
  private placeStatic(kind: ShotId, car: Vehicle, ground: (x: number, z: number) => number): boolean {
    const tr = this.track;
    if (!tr) return false;
    const V = Math.max(car.speed, 12);
    const hw = tr.halfWidth;
    let s = 0;
    let targetS = 0;
    let prefSide = 1;
    let offsets: number[] = [];
    let heights: number[] = [];
    if (kind === "J") {
      let best: { s: number; h: number } | null = null;
      let bd = Infinity;
      for (const j of tr.jumps) {
        let d = j.s - this.carS;
        if (d < -4) d += tr.length;
        if (d < bd) {
          bd = d;
          best = j;
        }
      }
      if (!best || bd > 170) return false;
      this.sideFlip = -this.sideFlip;
      s = best.s + 30 + 15 * best.h;
      targetS = best.s + 3;
      prefSide = this.sideFlip;
      offsets = [hw + 0.9, hw + 0.4, hw + 1.8];
      heights = [0.48, 1.15, 2.2];
      this.sFovK = 2.5;
      this.sFovMin = 4.6;
      this.sFovMax = 60;
      this.sEnd = 34;
    } else if (kind === "P") {
      // (at a higher pace the camera goes further up the road, so the approach still lasts)
      s = this.carS + clamp(V * (this.pace > 1 ? 2.3 : 1.5) * this.pace, 30, 110 * this.pace);
      // not in among the jump-distance boards (they would stand right in front of the lens)
      for (const j of tr.jumps) {
        const dj = (((s - j.s) % tr.length) + tr.length) % tr.length;
        if (dj > 8 && dj < 58) s += 60 - dj;
      }
      const k = tr.curvatureAt(s);
      prefSide = Math.abs(k) > 1 / 300 ? Math.sign(k) : (this.sideFlip = -this.sideFlip);
      targetS = s - 16;
      // (on a walled / railed circuit the camera stays on the road side of the barrier or slightly elevated)
      const primaryOff = this.clear < 100 ? (this.snowBanks ? hw + 1.15 : hw + 1.9) : hw + 0.55;
      offsets = [primaryOff, hw + 0.45, hw + 1.45];
      heights = [0.62, 1.35, 2.35];
      this.sFovK = 2.3;
      this.sFovMin = 10;
      this.sFovMax = 58;
      this.sEnd = 30;
    } else {
      const far = Math.pow(this.pace, 0.7);
      s = this.carS + clamp(V * 3.3 * far, 95, 170 * far);
      const k = tr.curvatureAt(s - 30);
      prefSide = Math.abs(k) > 1 / 400 ? -Math.sign(k) : (this.sideFlip = -this.sideFlip);
      targetS = s - 28;
      // (close to the road edge: a sight line along the verge would run into bales and boards)
      const primaryOff = this.clear < 100 ? hw + 1.1 : hw + 0.75;
      offsets = [primaryOff, hw + 0.4, hw + 1.8];
      heights = [1.35, 2.35, 3.2];
      this.sFovK = 2.6;
      this.sFovMin = this.pace > 1 ? 3.2 : 4.6;
      this.sFovMax = 44;
      this.sEnd = 24;
    }
    // the car is gone sooner at a higher pace: follow it further before cutting away
    this.sEnd *= Math.pow(this.pace, 0.75);
    let ahead = s - this.carS;
    if (ahead < 0) ahead += tr.length;
    this.sMaxDist = ahead + 100;
    tr.pointAt(targetS, this.tp);
    const picked = pickClearTracksidePos(
      s,
      this.tp.x,
      this.tp.y + 0.68,
      this.tp.z,
      prefSide,
      offsets,
      heights,
      tr,
      ground,
      this.colliders
    );
    tr.pointAt(s, this.tp);
    this.sPos.copy(picked.pos);
    this.sDirX = Math.sin(this.tp.hdg);
    this.sDirZ = Math.cos(this.tp.hdg);
    return true;
  }

  /** Director cut. Trackside cameras are hard cuts (TV style); tracking shots swing around the car. */
  private cutAuto(s: ShotId, car: Vehicle, ground: (x: number, z: number) => number) {
    const wasStatic = this.isStatic(this.shot);
    if (this.isStatic(s)) {
      if (!this.placeStatic(s, car, ground)) s = wasStatic ? "B" : this.shot === "B" ? "A" : "B";
      else this.sFresh = true;
    }
    if (wasStatic && !this.isStatic(s)) this.fresh = true;
    this.cut(s);
  }

  private pick(phase: Phase): ShotId {
    const prefs: Record<Phase, ShotId[]> = {
      approach: ["T", "D", "P", "F", "A", "E", "C"],
      initiation: ["P", "A", "C", "B"],
      sustained: ["P", "B", "T", "F", "C", "E", "D", "A"],
      transition: ["D", "P", "F", "B", "A"],
      exit: ["T", "C", "F", "D", "E", "B"],
    };
    const list = prefs[phase];
    for (const s of list) if (!this.recent.includes(s)) return s;
    for (const s of list) if (s !== this.shot) return s;
    return list[0];
  }

  update(dt: number, car: Vehicle, phase: Phase, ground: (x: number, z: number) => number) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    this.shotTime += dt;
    this.cutTime += dt;

    // smoothed motion frame
    const th = car.yaw;
    const vx = car.u * Math.sin(th) + car.v * Math.cos(th);
    const vz = car.u * Math.cos(th) - car.v * Math.sin(th);
    // direction of travel — but a velocity direction means nothing at walking pace or in reverse,
    // so it fades into the car's heading there (the camera stays behind the car when it stops,
    // crawls or backs up instead of swinging around it)
    const wv = smoothstep(2.5, 9, Math.hypot(vx, vz)) * (car.u > 0 ? 1 : 0);
    const ang = th + wrapAngle(Math.atan2(vx, vz) - th) * wv;
    if (this.fresh) this.velAngle = ang;
    this.velAngle = dampAngle(this.velAngle, ang, 4.5 * this.pace, dt);
    this.yawS = damp(this.yawS, car.r, 1.3 * this.pace, dt);

    // which side is "outside" the current drift (sticky, with hysteresis)
    const want = this.yawS > 0.07 ? -1 : this.yawS < -0.07 ? 1 : this.sideTarget;
    if (want !== this.sideTarget) {
      this.flipTimer += dt;
      if (this.flipTimer > 4.0 / Math.sqrt(this.pace) || this.fresh) {
        this.sideTarget = want;
        this.flipTimer = 0;
      }
    } else this.flipTimer = 0;
    this.sideBlend = this.fresh ? this.sideTarget : damp(this.sideBlend, this.sideTarget, 0.9, dt);
    const swing = 1 - Math.abs(this.sideBlend);

    // auto director
    if (this.mode === "cinematic") {
      const phaseChanged = phase !== this.shotPhase;
      // (all in seconds on the clock; at a higher pace the crest arrives sooner, so the lead shrinks —
      // but never below the time the jump camera needs to be worth cutting to)
      const lead = Math.max(0.95, 1.9 / this.pace);
      const jumpSoon = this.jumpIn < lead;
      const st = this.isStatic(this.shot);
      if (!jumpSoon && !car.air) this.jumpHandled = false;
      if (jumpSoon && !this.jumpHandled && this.shot !== "J" && this.shotTime > 1.0) {
        // a big crest is coming. Two times out of three: the camera lying on the ground beyond the
        // landing zone. Otherwise get low and close with the car.
        this.jumpHandled = true;
        this.jumpCount++;
        this.shotPhase = phase;
        if (this.jumpCount % 3 !== 0) this.cutAuto("J", car, ground);
        else if (st || (this.shot !== "A" && this.shot !== "B")) {
          this.jumpAlt = !this.jumpAlt;
          this.cutAuto(this.jumpAlt ? "A" : "B", car, ground);
        }
      } else if (st) {
        // a trackside camera holds its ground until the car has gone by
        const dx = car.x - this.sPos.x;
        const dz = car.z - this.sPos.z;
        const dist = Math.hypot(dx, dz);
        if ((dx * this.sDirX + dz * this.sDirZ > 0 && dist > this.sEnd) || this.shotTime > 9 || dist > this.sMaxDist) {
          this.shotPhase = phase;
          if (this.jumpIn < lead + 0.6) {
            // a crest is nearly here: go straight to the jump camera instead of a one-second filler
            this.jumpHandled = true;
            this.jumpCount++;
            this.cutAuto("J", car, ground);
          } else this.cutAuto(this.pick(phase), car, ground);
        }
      } else if (jumpSoon || car.air) {
        // never cut away in the middle of a jump
        this.shotTime = Math.min(this.shotTime, 3.0);
      } else if (this.jumpIn < lead + 1.3) {
        // hold the shot through the approach; the jump trigger takes over in a moment
      } else if ((this.shotTime > 3.8 && phaseChanged) || this.shotTime > 8) {
        this.shotPhase = phase;
        this.cutAuto(this.pick(phase), car, ground);
      } else if (phaseChanged && this.shotTime > 2.5) {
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

    switch (this.shot) {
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
        // in a forest the crane has to stay inside the corridor the road cuts through the trees
        const behind = 16;
        const sideD = Math.min(27, Math.max(4.5, this.clear - 7));
        r.pos.set(bx - fx * behind + lx * sb * sideD + fx * swing * 24, 0, bz - fz * behind + lz * sb * sideD + fz * swing * 24);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 3, by + (this.clear < 100 ? 8 : 13));
        r.look.set(bx + fx * 7, by + 0.6, bz + fz * 7);
        r.fov = 31;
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
      case "chase":
      case "cockpit": {
        // behind the car on a blend of the velocity direction and the heading: the car stays framed
        // and the slide angle reads clearly. (The cockpit keeps this rig warm so that leaving the
        // cabin lands straight in the chase position.)
        const hang = this.velAngle + 0.4 * wrapAngle(th - this.velAngle);
        const hx = Math.sin(hang);
        const hz = Math.cos(hang);
        // the camera hangs back under acceleration and closes up under braking, and drops lower
        // as the speed builds so the road rushes underneath
        const spd = smoothstep(12, 58, car.speed);
        const dist = (this.crowded ? 5.3 : 5.05) + 0.38 * spd + clamp(car.axF * 0.06, -0.40, 0.55);
        r.pos.set(bx - hx * dist, 0, bz - hz * dist);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 0.85, by + (this.crowded ? 3.25 - 0.3 * spd : 1.98 - 0.32 * spd));
        const la = this.crowded ? 6.0 : 3.6;
        r.look.set(bx + hx * la, by + 0.92, bz + hz * la);
        r.fov = this.shot === "cockpit" ? 65 : 62;
        r.omega = 5.2;
        break;
      }
      case "aor": {
        const lv = AOR_LEVELS[clamp(Math.round(this.aorLevel), 1, 8) - 1];
        const targetAng = this.velAngle + 0.45 * wrapAngle(th - this.velAngle);
        if (!this.aorPhiInit || this.fresh) {
          this.aorPhi = targetAng;
          this.aorPhiInit = true;
        } else if (this.aorRot > 0) {
          // 0% = fixed world orientation, 100% = tight tail-locked tracking like Art of Rally's rotation slider
          const rotK = this.aorRot / 100;
          const rate = 0.2 + 7.5 * rotK * rotK;
          this.aorPhi = dampAngle(this.aorPhi, targetAng, rate, dt);
        }
        const ax = Math.sin(this.aorPhi);
        const az = Math.cos(this.aorPhi);
        r.pos.set(bx - ax * lv.dist, 0, bz - az * lv.dist);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 1.2, by + lv.height);
        r.look.set(bx + ax * lv.ahead, by + 0.55, bz + az * lv.ahead);
        r.fov = this.aorFov;
        r.omega = 4.6 + 2.4 * (this.aorRot / 100);
        break;
      }
      case "P":
      case "J":
      case "T":
        break; // trackside cameras: handled below
      case "F": {
        // elevated spectator-bank / crane view from ahead of the car, looking back down the road so
        // the dust trail and the crowd-lined corner stay in frame
        const ahead = 25 + swing * 10;
        const sideF = Math.min(17, Math.max(4.0, this.clear - 8.5));
        r.pos.set(bx + fx * ahead + lx * sb * sideF, 0, bz + fz * ahead + lz * sb * sideF);
        r.pos.y = Math.max(gy(r.pos.x, r.pos.z) + 6, by + (this.clear < 100 ? 11 : 15.5));
        r.look.set(bx - fx * 5.5, by + 0.4, bz - fz * 5.5);
        r.fov = 37;
        r.omega = 1.7;
        break;
      }
    }
    const st = this.isStatic(this.shot);
    const spK = clamp(0.42 * smoothstep(6, 30, car.speed) + 0.58 * smoothstep(20, 60, car.speed), 0, 1);
    const driving = this.shot === "chase" || this.shot === "cockpit" || this.shot === "aor";
    let camDist = this.rad;
    if (st) {
      // ---- trackside camera: fixed in the world, pans with the car, zooms to hold the framing
      const ty = by + 0.55;
      camDist = Math.hypot(bx - this.sPos.x, ty - this.sPos.y, bz - this.sPos.z);
      const fT = clamp(2 * Math.atan(this.sFovK / Math.max(camDist, 1)) * 57.2958, this.sFovMin, this.sFovMax);
      this.fov = this.sFresh ? fT : damp(this.fov, fT, 6, dt);
      this.sFresh = false;
      this.pos.copy(this.sPos);
      this.look.set(bx, ty, bz);
      // the car blasting past at arm's length shakes the ground under the tripod
      const near = clamp(1 - camDist / 11, 0, 1);
      if (near > 0) this.trauma = Math.max(this.trauma, 0.6 * near * spK);
    } else {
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
    camDist = this.rad;
    // speed widens the lens: strongly on the two driving cameras, subtle on aor/cinematic shots
    this.fov = damp(this.fov, r.fov + spK * (this.shot === "chase" ? 16 : this.shot === "cockpit" ? 9.5 : this.shot === "aor" ? 2.5 : 3.5), 2.4, dt);
    // (the cockpit gets only a little: the blur is screen-space and would smear the cabin itself)
    this.pos.set(bx + Math.sin(this.phi) * this.rad, by + this.hgt, bz + Math.cos(this.phi) * this.rad);
    this.look.set(bx + this.lookRel.x, by + this.lookRel.y, bz + this.lookRel.z);

    // Keep moving exterior shots above terrain crests and clear of trackside walls/barriers/trunks
    if (this.shot !== "cockpit") {
      const prevY = this.pos.y;
      guardCameraPosition(
        this.pos,
        bx,
        by + 0.65,
        bz,
        ground,
        this.colliders,
        this.shot === "D" || this.shot === "F" || this.shot === "aor"
      );
      if (this.pos.y > prevY) {
        this.hgt += this.pos.y - prevY;
        if (this.vHgt < 0) this.vHgt = 0;
      }
    }
    }
    this.speedBlur = spK * (this.shot === "chase" ? 1 : this.shot === "cockpit" ? 0.28 : this.shot === "aor" ? 0.14 : st ? 0 : 0.2);
    // high-speed vibration: the surface coming up through the car / camera mount
    const vib = spK * spK * this.rough * Math.min(1, this.shakeGain) * (this.shot === "aor" ? 0.28 : driving ? 1 : st ? 0 : 0.3);

    // restrained handheld breathing
    const t = this.t;
    const cam = this.camera;
    // ---- landing shake
    for (let i = this.pend.length - 1; i >= 0; i--) {
      const pd = this.pend[i];
      pd.t -= dt;
      if (pd.t <= 0) {
        this.impulse(pd.a, pd.base);
        this.pend.splice(i, 1);
      }
    }
    // vertical jolt: under-damped spring (4.4 Hz, zeta 0.34) — dips on impact, rebounds once, settles
    const wn = 27.5;
    const zeta = 0.34;
    const js = Math.max(1, Math.ceil(dt / 0.004));
    const jh = dt / js;
    for (let i = 0; i < js; i++) {
      this.joltV += (-wn * wn * this.jolt - 2 * zeta * wn * this.joltV) * jh;
      this.jolt += this.joltV * jh;
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.45);
    // the ground-borne shock fades with distance: close tracking cameras get hit hard, the far
    // spectator / aerial cameras only shiver
    // (a long lens magnifies every tremor, so the shake is scaled back with the focal length)
    const dg = clamp(8 / Math.max(camDist, 1), 0.34, 1.3) * this.shakeGain * Math.min(1, this.fov / 38);
    const sk = this.trauma * this.trauma * dg;
    const n1 = (Math.sin(t * 97) + 0.6 * Math.sin(t * 61 + 1.3) + 0.35 * Math.sin(t * 139 + 2.1)) / 1.95;
    const n2 = (Math.sin(t * 83 + 0.7) + 0.6 * Math.sin(t * 113 + 2.9) + 0.35 * Math.sin(t * 53 + 4.2)) / 1.95;
    const n3 = (Math.sin(t * 71 + 3.1) + 0.6 * Math.sin(t * 127 + 0.4) + 0.35 * Math.sin(t * 43 + 5.0)) / 1.95;
    const jy = this.jolt * dg;
    cam.position.set(
      this.pos.x + Math.sin(t * 0.71) * 0.012 + Math.sin(t * 1.9) * 0.004 + n2 * sk * 0.03,
      this.pos.y + Math.sin(t * 0.93 + 1.0) * 0.01 + jy + n1 * sk * 0.028 + n2 * vib * 0.011,
      this.pos.z + Math.sin(t * 0.53 + 2.0) * 0.012 + n3 * sk * 0.03
    );
    this.tmpL.set(this.look.x + Math.sin(t * 0.61) * 0.01, this.look.y + Math.sin(t * 0.83) * 0.008, this.look.z);
    cam.lookAt(this.tmpL);
    // gentle bank into the drift for a more organic feel
    cam.rotateZ(clamp(-this.yawS * 0.012, -0.02, 0.02) + n3 * sk * 0.013 + n1 * vib * 0.0016);
    cam.rotateX(n1 * sk * 0.016 + jy * 0.06 + n3 * vib * 0.0026);
    cam.rotateY(n2 * sk * 0.009);
    const cockpit = this.shot === "cockpit" && !!this.eye;
    if (cockpit && this.eye) {
      // driver's eye: stabilized in the cabin with smooth horizon tracking and gentle suspension seat feel
      this.eye.updateWorldMatrix(true, false);
      this.eye.getWorldPosition(this.tmpL);
      this.eye.getWorldQuaternion(this.tmpQ);
      this.headYaw = damp(this.headYaw, clamp(-car.driftAngle * 0.34, -0.34, 0.34), 5.2, dt);
      cam.position.set(
        this.tmpL.x + n2 * sk * 0.0025,
        this.tmpL.y + jy * 0.16 + n1 * sk * 0.004 + n2 * vib * 0.0011,
        this.tmpL.z + n3 * sk * 0.0025
      );
      cam.quaternion.copy(this.tmpQ);
      cam.rotateY(this.headYaw + n2 * sk * 0.0025);
      cam.rotateX(-0.045 + n1 * sk * 0.0045 + jy * 0.055 + n3 * vib * 0.0009); // eyes rest steady just below horizon on the road
      cam.rotateZ(n3 * sk * 0.0035);
    }
    const nearT = cockpit ? 0.055 : 0.3;
    const fovOut = this.fov + sk * (cockpit ? 0.35 : 1.3);
    if (Math.abs(cam.fov - fovOut) > 0.005 || cam.near !== nearT) {
      cam.near = nearT;
      cam.fov = fovOut;
      cam.updateProjectionMatrix();
    }

    // ---- panning motion blur: how far the static world streaks across the frame, relative to the
    // car, during one exposure (1/40 s). Big on trackside pans and side tracking, ~0 on the chase.
    cam.updateMatrixWorld();
    this.tmpA.set(car.x, car.rootY + 0.5, car.z);
    let pbx = 0;
    let pby = 0;
    if (!driving && this.havePrev) {
      this.tmpB.copy(this.carPrev).project(cam);
      const ax = this.tmpB.x;
      const ay = this.tmpB.y;
      const az = this.tmpB.z;
      this.tmpB.copy(this.tmpA).project(cam);
      if (az < 1 && this.tmpB.z < 1) {
        const kx = (0.5 * 0.025) / dt;
        const wgt = st ? 1 : this.shot === "B" ? 0.85 : this.shot === "A" ? 0.6 : this.shot === "C" ? 0.45 : 0.3;
        pbx = (ax - this.tmpB.x) * kx * wgt;
        pby = (ay - this.tmpB.y) * kx * wgt;
        const len = Math.hypot(pbx, pby);
        if (len > 0.085) {
          pbx *= 0.085 / len;
          pby *= 0.085 / len;
        }
        this.panCenter.set(this.tmpB.x * 0.5 + 0.5, this.tmpB.y * 0.5 + 0.5);
      }
      const H = Math.max(camDist, 1) * Math.tan(cam.fov * 0.5 * 0.0174533);
      this.panMask.set(clamp(2.9 / (2 * H * cam.aspect) + 0.03, 0.07, 0.5), clamp(1.25 / (2 * H) + 0.03, 0.07, 0.5));
    }
    this.panBlur.x += (pbx - this.panBlur.x) * 0.5;
    this.panBlur.y += (pby - this.panBlur.y) * 0.5;
    this.carPrev.copy(this.tmpA);
    this.havePrev = true;
  }
}
