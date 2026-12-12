import { TAU, clamp } from "./math";

/**
 * Rally car dynamics (pure TypeScript, deterministic, delta-time based).
 *
 * Body frame: x forward, y LEFT, z up. u = forward speed, v = leftward speed, r = yaw rate
 * (positive = nose turning left). World heading `yaw` maps forward -> (sin yaw, cos yaw).
 *
 * Model:
 *  - planar rigid body (3 DOF) integrated with sub-stepping at <= 1/240 s
 *  - four independent wheels with rotational dynamics (semi-implicit, stiff-safe)
 *  - combined-slip tyre model on a friction ellipse (Magic-Formula shaped), load sensitive
 *  - dynamic weight transfer (longitudinal + lateral, from filtered body accelerations)
 *  - RWD drivetrain: torque curve, 6-speed auto box, reflected engine inertia, LSD
 *  - quarter-car spring/damper per corner driven by weight transfer and road height, giving
 *    heave / pitch / roll that stay consistent with the actual wheel loads
 */

export interface VehicleConfig {
  mass: number;
  inertiaZ: number;
  a: number; // CG to front axle
  b: number; // CG to rear axle
  trackF: number;
  trackR: number;
  cgHeight: number;
  wheelRadius: number;
  wheelInertia: number;
  muFrontX: number;
  muFrontY: number;
  muRearX: number;
  muRearY: number;
  peakSlipRatio: number;
  peakSlipAngleF: number;
  peakSlipAngleR: number;
  shapeC: number;
  loadSens: number;
  rollShareFront: number;
  gearRatios: number[];
  finalDrive: number;
  driveEff: number;
  engineInertia: number;
  diffLock: number;
  diffMax: number;
  powerScale: number;
  maxSteer: number;
  steerRate: number;
  brakeF: number;
  brakeR: number;
  handbrakeTorque: number;
  cdA: number;
  cdAy: number;
  clA: number;
  springFreq: number;
  dampBump: number;
  dampRebound: number;
  sprungFrac: number;
  visualGain: number;
  /** rolling resistance coefficient (asphalt ~0.012, loose gravel ~0.025) */
  rollRes: number;
  /** front axle torque share (0 = RWD, ~0.4 = rear-biased 4WD like a Rally1 car) */
  awd: number;
  /** viscous centre coupling (Nm per rad/s of axle speed difference) and its cap */
  centerLock: number;
  centerMax: number;
  /** aerodynamic yaw damping while airborne (Nm per rad/s): big rear wings keep a Rally1 car straight */
  airYawDamp: number;
}

export const DEFAULT_CONFIG: VehicleConfig = {
  mass: 1340,
  inertiaZ: 2380,
  a: 1.26,
  b: 1.29,
  trackF: 1.58,
  trackR: 1.56,
  cgHeight: 0.5,
  wheelRadius: 0.335,
  wheelInertia: 1.8,
  muFrontX: 1.18,
  muFrontY: 1.26,
  muRearX: 1.0,
  muRearY: 1.02,
  peakSlipRatio: 0.13,
  peakSlipAngleF: 0.15,
  peakSlipAngleR: 0.17,
  shapeC: 1.4,
  loadSens: 0.1,
  rollShareFront: 0.5,
  gearRatios: [3.45, 2.34, 1.70, 1.31, 1.07, 0.86],
  finalDrive: 3.85,
  driveEff: 0.88,
  engineInertia: 0.14,
  diffLock: 60,
  diffMax: 700,
  powerScale: 1.35,
  maxSteer: 0.7,
  steerRate: 8.5,
  brakeF: 2700,
  brakeR: 1550,
  handbrakeTorque: 2600,
  cdA: 0.68,
  cdAy: 3.2,
  clA: 0.35,
  springFreq: 2.1,
  dampBump: 0.26,
  dampRebound: 0.42,
  sprungFrac: 0.86,
  visualGain: 1.6,
  rollRes: 0.010,
  awd: 0,
  centerLock: 70,
  centerMax: 900,
  airYawDamp: 0,
};

const TQ_RPM = [0, 1500, 2500, 3500, 4500, 5500, 6500, 7500, 8000, 8600];
const TQ_NM = [225, 305, 435, 535, 595, 625, 615, 565, 460, 0];

function torqueAt(rpm: number) {
  if (rpm <= 0) return TQ_NM[0];
  for (let i = 1; i < TQ_RPM.length; i++) {
    if (rpm < TQ_RPM[i]) {
      const t = (rpm - TQ_RPM[i - 1]) / (TQ_RPM[i] - TQ_RPM[i - 1]);
      return TQ_NM[i - 1] + (TQ_NM[i] - TQ_NM[i - 1]) * t;
    }
  }
  return 0;
}

export interface Wheel {
  px: number; // body-frame offset forward
  py: number; // body-frame offset left
  front: boolean;
  left: boolean;
  omega: number;
  spin: number;
  steer: number;
  fz: number;
  fzStatic: number;
  fl: number;
  fc: number;
  vlong: number;
  vlat: number;
  slipRatio: number;
  slipAngle: number;
  slipSpeed: number;
  power: number;
  heat: number;
  cx: number;
  cz: number;
  roadY: number;
  vwx: number;
  vwz: number;
  zc: number;
  vc: number;
  comp: number;
  hubY: number;
}

export type HeightFn = (x: number, z: number) => number;

export class Vehicle {
  cfg: VehicleConfig;
  x = 0;
  z = 0;
  prevX = 0;
  prevZ = 0;
  yaw = 0;
  u = 0;
  v = 0;
  r = 0;

  steerCmd = 0;
  throttleCmd = 0;
  brakeCmd = 0;
  handbrakeCmd = 0;

  steerAngle = 0;
  throttle = 0;
  brake = 0;
  handbrake = 0;

  gear = 1;
  /** reverse gear engaged (manual driving) */
  reverse = false;
  shiftTimer = 0;
  private downshiftBlipT = 0;
  rpm = 2500;

  axF = 0;
  ayF = 0;

  wheels: Wheel[];
  // chassis pose (visual) relative to world
  rootY = 0;
  // flight (crests / jumps)
  air = false;
  airT = 0;
  lift = 0;
  landCount = 0;
  landImpact = 0;
  private airY = 0;
  private airVy = 0;
  private gPrev = NaN;
  private vG = 0;
  private aG = 0;
  private pitchRate = 0;
  private rollRate = 0;
  private visInit = false;
  pitch = 0; // nose-up positive
  roll = 0; // left-up positive
  roadPitch = 0; // pure road-surface slope pitch (without exaggerated suspension bounce)
  roadRoll = 0; // pure road-surface camber roll
  time = 0;

  private s0 = 0.25;
  private Bc: number;
  private initialised = false;
  private steerAngles = [0, 0, 0, 0];

  constructor(cfg: VehicleConfig = DEFAULT_CONFIG) {
    this.cfg = cfg;
    this.Bc = Math.tan(Math.PI / (2 * cfg.shapeC));
    const mk = (px: number, py: number, front: boolean, left: boolean): Wheel => ({
      px, py, front, left,
      omega: 0, spin: 0, steer: 0,
      fz: 0, fzStatic: 0, fl: 0, fc: 0, vlong: 0, vlat: 0,
      slipRatio: 0, slipAngle: 0, slipSpeed: 0, power: 0, heat: 0,
      cx: 0, cz: 0, roadY: 0, vwx: 0, vwz: 0, zc: 0, vc: 0, comp: 0, hubY: cfg.wheelRadius,
    });
    this.wheels = [
      mk(cfg.a, cfg.trackF / 2, true, true),
      mk(cfg.a, -cfg.trackF / 2, true, false),
      mk(-cfg.b, cfg.trackR / 2, false, true),
      mk(-cfg.b, -cfg.trackR / 2, false, false),
    ];
    const L = cfg.a + cfg.b;
    const g = 9.81;
    this.wheels[0].fzStatic = this.wheels[1].fzStatic = (cfg.mass * g * cfg.b) / L / 2;
    this.wheels[2].fzStatic = this.wheels[3].fzStatic = (cfg.mass * g * cfg.a) / L / 2;
    for (const w of this.wheels) w.fz = w.fzStatic;
  }

  get speed() {
    return Math.hypot(this.u, this.v);
  }

  /** Drift angle: positive when the nose points to the left of the velocity vector. */
  get driftAngle() {
    return -Math.atan2(this.v, Math.max(this.u, 0.5));
  }

  reset(x: number, z: number, yaw: number, speed: number, heightFn: HeightFn) {
    this.x = x;
    this.z = z;
    this.prevX = x;
    this.prevZ = z;
    this.yaw = yaw;
    this.u = speed;
    this.v = 0;
    this.r = 0;
    this.steerAngle = 0;
    this.throttle = this.brake = this.handbrake = 0;
    const nG = this.cfg.gearRatios.length;
    let g0 = 1;
    while (g0 < nG && (Math.abs(speed) / this.cfg.wheelRadius) * this.cfg.gearRatios[g0 - 1] * this.cfg.finalDrive * (60 / TAU) > 6600) {
      g0++;
    }
    this.gear = g0;
    this.rpm = Math.max((Math.abs(speed) / this.cfg.wheelRadius) * this.cfg.gearRatios[g0 - 1] * this.cfg.finalDrive * (60 / TAU), 1800);
    this.reverse = false;
    this.shiftTimer = 0;
    this.axF = this.ayF = 0;
    this.air = false;
    this.lift = 0;
    this.gPrev = NaN;
    this.visInit = false;
    this.pitchRate = this.rollRate = 0;
    const R = this.cfg.wheelRadius;
    for (const w of this.wheels) {
      w.omega = speed / R;
      w.heat = 0;
      w.fz = w.fzStatic;
      w.fl = w.fc = 0;
      w.slipRatio = w.slipAngle = w.slipSpeed = w.power = 0;
      w.comp = 0;
      w.vc = 0;
    }
    this.initialised = false;
    this.updateChassis(1 / 60, heightFn);
  }

  /**
   * Place the car into a live physical drift (and optional airborne crest jump) moving along
   * `roadHdg` at `speed`, pitched sideways by `slipAngle` (+ = nose left of travel) with
   * front wheels counter-steered and tyres pre-warmed so smoke/dust erupts immediately.
   */
  launchDrift(x: number, z: number, roadHdg: number, speed: number, slipAngle: number, airLiftVy: number, heightFn: HeightFn) {
    this.reset(x, z, roadHdg + slipAngle, speed, heightFn);
    this.u = speed * Math.cos(slipAngle);
    this.v = -speed * Math.sin(slipAngle);
    this.r = airLiftVy > 0
      ? Math.sign(slipAngle) * 0.08
      : Math.sign(slipAngle) * Math.min(0.32, Math.abs(slipAngle) * 0.38);
    const counter = clamp(-slipAngle * 0.86, -this.cfg.maxSteer, this.cfg.maxSteer);
    this.steerAngle = counter;
    this.steerCmd = counter;
    this.throttle = airLiftVy > 0 ? 0.45 : 0.82;
    this.throttleCmd = airLiftVy > 0 ? 0.45 : 0.82;
    const R = this.cfg.wheelRadius;
    for (const w of this.wheels) {
      w.heat = 1.3;
      w.omega = (speed * (w.front ? 1.0 : 1.26)) / R;
      if (w.front) w.steer = counter;
    }
    if (airLiftVy > 0) {
      const gC = heightFn(x, z);
      this.air = true;
      this.airT = 0;
      this.airY = gC + 0.42;
      this.airVy = airLiftVy;
      this.lift = 0.42;
      this.rootY = this.airY;
      this.pitch = -0.05;
      this.roll = -Math.sign(slipAngle) * 0.07;
    }
  }

  step(dt: number, heightFn: HeightFn) {
    this.prevX = this.x;
    this.prevZ = this.z;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let k = 0; k < n; k++) this.substep(h);
    this.updateChassis(dt, heightFn);
    this.time += dt;
  }

  /** Step terrain sampling, crest flight and 4-corner suspension pose when driven externally (e.g. Horizon manual). */
  syncExternalChassis(dt: number, heightFn: HeightFn) {
    this.updateChassis(dt, heightFn);
    this.time += dt;
  }

  private substep(h: number) {
    const c = this.cfg;
    const R = c.wheelRadius;
    const L = c.a + c.b;
    const m = c.mass;
    const [FL, FR, RL, RR] = this.wheels;

    // actuators
    const maxD = c.steerRate * h;
    this.steerAngle += clamp(this.steerCmd - this.steerAngle, -maxD, maxD);
    this.throttle += (this.throttleCmd - this.throttle) * (1 - Math.exp(-h / 0.07));
    this.brake += (this.brakeCmd - this.brake) * (1 - Math.exp(-h / 0.05));
    this.handbrake += (this.handbrakeCmd - this.handbrake) * (1 - Math.exp(-h / 0.08));

    // Ackermann-ish front steering
    const tD = Math.tan(this.steerAngle);
    const half = c.trackF / 2;
    this.steerAngles[0] = Math.atan((L * tD) / (L - half * tD));
    this.steerAngles[1] = Math.atan((L * tD) / (L + half * tD));
    this.steerAngles[2] = 0;
    this.steerAngles[3] = 0;

    // gearbox (close-ratio sequential rally shifting, drift-aware + wheelspin-safe upshift so G1 never stalls on rev limiter)
    const nG = c.gearRatios.length;
    const fF = c.awd;
    const wFront = (FL.omega + FR.omega) * 0.5;
    const wRear = (RL.omega + RR.omega) * 0.5;
    const wr = fF > 0 ? wFront * fF + wRear * (1 - fF) : wRear;
    const ratioCur = c.gearRatios[this.gear - 1] * c.finalDrive * (60 / TAU);
    const vShift = Math.max(Math.abs(this.u), Math.hypot(this.u, this.v) * 0.92);
    const rpmSpeed = (vShift / R) * ratioCur;
    const rpmWheel = Math.max(0, wr * ratioCur);
    if (this.downshiftBlipT > 0) this.downshiftBlipT = Math.max(0, this.downshiftBlipT - h);
    const wantUpshift =
      !this.air &&
      this.gear < nG &&
      (this.gear === nG - 1
        ? rpmSpeed > 7360 && this.throttle > 0.7
        : rpmSpeed > 7220 || (rpmWheel > 7850 && rpmSpeed > 6100 && this.throttle > 0.55));
    if (this.shiftTimer > 0) this.shiftTimer -= h;
    else if (this.reverse) this.gear = 1;
    else if (wantUpshift) {
      this.gear++;
      this.shiftTimer = 0.12;
      this.downshiftBlipT = 0;
    } else if (!this.air && this.gear > 1) {
      const dnThresh = this.gear === nG ? 5400 : this.brake > 0.25 ? 4650 : this.throttle > 0.55 ? 3200 : 3800;
      const dnCap = this.brake > 0.25 ? 6550 : 6150;
      if (rpmSpeed < dnThresh && rpmWheel < 5200) {
        const lowerRpm = (vShift / R) * c.gearRatios[this.gear - 2] * c.finalDrive * (60 / TAU);
        if (lowerRpm < dnCap) {
          this.gear--;
          this.shiftTimer = 0.1;
          this.downshiftBlipT = 0.11;
        }
      }
    }
    const gt = (this.reverse ? -c.gearRatios[0] * 1.05 : c.gearRatios[this.gear - 1]) * c.finalDrive;
    // Keep engine RPM coupled cleanly through ABS braking, handbrake clutch-in flywheel coast, & rev-matched downshifts
    const hbCoastOmega =
      !this.air && vShift > 2.2 && this.handbrake >= 0.35
        ? Math.max((vShift * 0.62) / R, ((this.rpm * 0.96) / Math.max(1, Math.abs(gt) * (60 / TAU))))
        : 0;
    const speedFloorOmega = !this.air && this.u > 1.8 && this.handbrake < 0.35 ? (vShift * (this.brake > 0.1 ? 0.92 : 0.86)) / R : hbCoastOmega;
    const effectiveOmega = Math.max(wr, speedFloorOmega);
    const blipRpm = this.downshiftBlipT > 0 ? 620 * (this.downshiftBlipT / 0.14) : 0;
    const idleFloor = this.u > 2.5 ? 2150 : 950;
    const rpm = Math.max(effectiveOmega * Math.abs(gt) * (60 / TAU) + blipRpm, idleFloor);
    const rpmFalling = rpm < this.rpm && this.downshiftBlipT <= 0;
    const rpmTau = this.downshiftBlipT > 0 ? 0.024 : this.shiftTimer > 0 ? 0.032 : rpmFalling ? 0.085 : 0.036;
    this.rpm += (rpm - this.rpm) * (1 - Math.exp(-h / rpmTau));
    let torqueTotal = 0;
    const clutchIn = this.shiftTimer > 0;
    if (!clutchIn) {
      const rpmCut = rpm > 8000 ? clamp(1 - (rpm - 8000) / 600, 0, 1) : 1;
      const thr = this.air ? Math.min(this.throttle, 0.12) : this.throttle;
      const tEng = torqueAt(rpm) * c.powerScale * thr * rpmCut;
      const tBrake = (45 + 55 * (rpm / 8000)) * (1 - thr);
      torqueTotal = (tEng - tBrake) * gt * c.driveEff;
    }
    // torque split: centre coupling feeds the slower axle, limited-slip couples inside each axle
    const cC = fF > 0 ? clamp(c.centerLock * (wFront - wRear), -c.centerMax, c.centerMax) : 0;
    const tF = torqueTotal * fF - cC;
    const tR = torqueTotal * (1 - fF) + cC;
    const coupleR = clamp(c.diffLock * (RL.omega - RR.omega), -c.diffMax, c.diffMax);
    const coupleF = fF > 0 ? clamp(c.diffLock * 0.6 * (FL.omega - FR.omega), -c.diffMax, c.diffMax) : 0;
    const drive = [tF * 0.5 - coupleF, tF * 0.5 + coupleF, tR * 0.5 - coupleR, tR * 0.5 + coupleR];

    // weight transfer from filtered body accelerations
    const g = 9.81;
    const dLong = (m * this.axF * c.cgHeight) / L;
    const tAvg = (c.trackF + c.trackR) * 0.5;
    const dLat = (m * this.ayF * c.cgHeight) / tAvg;
    const V = Math.hypot(this.u, this.v);
    const down = 0.5 * 1.2 * c.clA * V * V;
    const kf = c.rollShareFront;
    const fzT = [
      FL.fzStatic - dLong * 0.5 - kf * dLat + down * 0.11,
      FR.fzStatic - dLong * 0.5 + kf * dLat + down * 0.11,
      RL.fzStatic + dLong * 0.5 - (1 - kf) * dLat + down * 0.14,
      RR.fzStatic + dLong * 0.5 + (1 - kf) * dLat + down * 0.14,
    ];

    let Fx = 0;
    let Fy = 0;
    let Mz = 0;
    const u = this.u;
    const v = this.v;
    const r = this.r;
    const Bc = this.Bc;
    const CB = c.shapeC * Bc;

    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const vx = u - r * w.py;
      const vy = v + r * w.px;
      const dl = this.steerAngles[i];
      const cs = Math.cos(dl);
      const sn = Math.sin(dl);
      const vlong = vx * cs + vy * sn;
      const vlat = -vx * sn + vy * cs;
      w.vlong = vlong;
      w.vlat = vlat;
      w.steer = dl;
      const fz = this.air ? 0 : Math.max(fzT[i], 0.12 * w.fzStatic);
      w.fz = fz;
      const muLoad = clamp(1 - c.loadSens * (fz / w.fzStatic - 1), 0.7, 1.15);
      const denom = Math.max(Math.abs(vlong), 3.0);
      const kappa = (w.omega * R - vlong) / denom;
      const tanA = vlat / denom;
      const sx = kappa / c.peakSlipRatio;
      const sy = tanA / (w.front ? c.peakSlipAngleF : c.peakSlipAngleR);
      const s = Math.hypot(sx, sy) + 1e-6;
      const gC = Math.sin(c.shapeC * Math.atan(Bc * s));
      const muX = (w.front ? c.muFrontX : c.muRearX) * muLoad;
      const muY = (w.front ? c.muFrontY : c.muRearY) * muLoad;
      const fl = muX * fz * gC * (sx / s) - c.rollRes * fz * Math.tanh(vlong * 2);
      const fc = -muY * fz * gC * (sy / s);
      w.fl = fl;
      w.fc = fc;
      w.slipRatio = kappa;
      w.slipAngle = Math.atan(tanA);
      const sSpeed = Math.hypot(w.omega * R - vlong, vlat);
      w.slipSpeed = sSpeed;
      w.power = Math.hypot(fl, fc) * sSpeed;
      const heatIn = Math.min(w.power / 24000, 2.2);
      w.heat = clamp(w.heat + (0.95 * heatIn - 0.42 * w.heat) * h, 0, 1.6);
      const fxw = fl * cs - fc * sn;
      const fyw = fl * sn + fc * cs;
      Fx += fxw;
      Fy += fyw;
      Mz += w.px * fyw - w.py * fxw;

      // wheel rotational dynamics (semi-implicit w.r.t. tyre stiffness + ABS anti-lock during foot braking)
      const rear = !w.front;
      const brakeMax = w.front ? c.brakeF : c.brakeR;
      const Tb = (brakeMax * this.brake + (rear ? c.handbrakeTorque * this.handbrake : 0)) * Math.tanh(w.omega * 0.8);
      const share = rear ? 1 - fF : fF;
      const Ieff = c.wheelInertia + (!clutchIn && share > 0 ? 0.5 * c.engineInertia * gt * gt * share : 0);
      const Tnet = drive[i] - fl * R - Tb;
      const slope = (muX * fz * (CB / c.peakSlipRatio) * R * R) / denom;
      let wNew = w.omega + (h * Tnet) / (Ieff + h * slope);
      if (Tb > 0 && w.omega * wNew < 0) wNew = 0;
      // ABS modulates brake lockup while foot-braking (keeps handbrake lockup free for flicks)
      if (!this.air && this.brake > 0.08 && !(rear && this.handbrake > 0.25) && vlong > 2.5) {
        const absFloor = (vlong * 0.78) / R;
        if (wNew < absFloor) wNew = absFloor + (wNew - absFloor) * 0.2;
      }
      w.omega = wNew;
      w.spin = (w.spin + w.omega * h) % TAU;
    }

    // aero
    Fx -= 0.5 * 1.2 * c.cdA * V * u;
    Fy -= 0.5 * 1.2 * c.cdAy * V * v;
    Mz -= (180 + (this.air ? c.airYawDamp : 0)) * r;

    const ax = Fx / m;
    const ay = Fy / m;
    const kA = 1 - Math.exp(-h / 0.07);
    this.axF += (ax - this.axF) * kA;
    this.ayF += (ay - this.ayF) * kA;

    this.u += (ax + v * r) * h;
    this.v += (ay - u * r) * h;
    this.r += (Mz / c.inertiaZ) * h;

    this.yaw += this.r * h;
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    this.x += (this.u * sy + this.v * cy) * h;
    this.z += (this.u * cy - this.v * sy) * h;
    void g;
  }

  /** Per-frame: sample the road, run the flight state machine, integrate suspension, build chassis pose. */
  private updateChassis(dt: number, heightFn: HeightFn) {
    const c = this.cfg;
    const R = c.wheelRadius;
    const L = c.a + c.b;
    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const mc = (c.mass * c.sprungFrac) / 4;
    const k = mc * Math.pow(TAU * c.springFreq, 2);
    const cBump = 2 * c.dampBump * Math.sqrt(k * mc);
    const cReb = 2 * c.dampRebound * Math.sqrt(k * mc);
    const idt = Math.max(dt, 1e-4);

    const hRate = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      w.cx = this.x + w.px * sy + w.py * cy;
      w.cz = this.z + w.px * cy - w.py * sy;
      const hh = heightFn(w.cx, w.cz);
      if (!this.initialised) {
        w.roadY = hh;
        w.zc = hh + R + this.s0;
        w.vc = 0;
        w.comp = 0;
      }
      hRate[i] = clamp((hh - w.roadY) / idt, -9, 9);
      w.roadY = hh;
      const vbx = this.u - this.r * w.py;
      const vby = this.v + this.r * w.px;
      w.vwx = vbx * sy + vby * cy;
      w.vwz = vbx * cy - vby * sy;
    }
    this.initialised = true;

    // ---- ground kinematics at the CG: vertical rate / acceleration of the road under the car
    let gC = 0;
    for (const w of this.wheels) gC += w.roadY;
    gC *= 0.25;
    if (Number.isNaN(this.gPrev)) {
      this.gPrev = gC;
      this.vG = 0;
      this.aG = 0;
    }
    const vOld = this.vG;
    this.vG += (clamp((gC - this.gPrev) / idt, -12, 12) - this.vG) * (1 - Math.exp(-dt / 0.03));
    this.aG += (clamp((this.vG - vOld) / idt, -60, 60) - this.aG) * (1 - Math.exp(-dt / 0.04));
    this.gPrev = gC;

    // ---- flight: the car leaves the road when the profile falls away faster than gravity
    const g0 = 9.81;
    if (!this.air) {
      if (this.speed > 9 && this.aG < -8.8 && this.time > 0.4) {
        this.air = true;
        this.airT = 0;
        this.airY = gC;
        this.airVy = this.vG;
        this.lift = 0;
      }
    } else {
      this.airT += dt;
      this.airVy -= g0 * dt;
      this.airY += this.airVy * dt;
      this.lift = this.airY - gC;
      if ((this.lift <= 0 && this.airT > 0.05) || this.airT > 2.2) {
        const impact = clamp(this.airVy - this.vG, -9, 0);
        this.air = false;
        this.lift = 0;
        this.landCount++;
        this.landImpact = impact;
        for (let i = 0; i < 4; i++) {
          const w = this.wheels[i];
          w.zc = w.roadY + R + this.s0 - w.comp;
          w.vc = hRate[i] + impact;
        }
      }
    }

    if (this.air) {
      const kd = 1 - Math.exp(-dt / 0.06);
      for (const w of this.wheels) {
        w.comp += (-0.075 - w.comp) * kd; // wheels droop to full extension
        w.zc = w.roadY + R + this.s0 - w.comp;
        w.vc = 0;
      }
    } else {
      const n = 4;
      const hs = dt / n;
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const dF = w.fz - w.fzStatic;
        let zc = w.zc;
        let vc = w.vc;
        for (let j = 0; j < n; j++) {
          const x = this.s0 - (zc - w.roadY - R);
          const xd = -(vc - hRate[i]);
          const cd = xd > 0 ? cBump : cReb;
          let F = k * x + cd * xd - dF;
          if (x > 0.1) F += 90000 * (x - 0.1);
          if (x < -0.09) F += 90000 * (x + 0.09);
          vc += (F / mc) * hs;
          zc += vc * hs;
        }
        w.zc = zc;
        w.vc = vc;
        w.comp = this.s0 - (zc - w.roadY - R);
      }
    }

    // ---- chassis pose (respect wheel-arch bump stops so tires never clip through fenders/hood)
    const g = c.visualGain;
    const maxBump = 0.062; // max upward wheel travel inside fender arch (arch clearance is ~0.08–0.09 m)
    const maxDroop = 0.105; // max downward suspension extension over crests / jumps
    const floor = this.wheels.map((w) => w.roadY - clamp(g * w.comp, -maxDroop, maxBump));
    const fF = (floor[0] + floor[1]) * 0.5;
    const fR = (floor[2] + floor[3]) * 0.5;
    const fLeft = (floor[0] + floor[2]) * 0.5;
    const fRight = (floor[1] + floor[3]) * 0.5;
    const tAvg = (c.trackF + c.trackR) * 0.5;
    const p = (fF - fR) / L;
    const q = (fLeft - fRight) / tAvg;
    const meanFloor = (floor[0] + floor[1] + floor[2] + floor[3]) * 0.25;
    const pT = Math.atan(p);
    const rT = Math.atan(q);
    const rF = (this.wheels[0].roadY + this.wheels[1].roadY) * 0.5;
    const rR = (this.wheels[2].roadY + this.wheels[3].roadY) * 0.5;
    const rLeft = (this.wheels[0].roadY + this.wheels[2].roadY) * 0.5;
    const rRight = (this.wheels[1].roadY + this.wheels[3].roadY) * 0.5;
    const roadPitchTarget = Math.atan((rF - rR) / L);
    const roadRollTarget = Math.atan((rLeft - rRight) / tAvg);
    if (!this.visInit) {
      this.pitch = pT;
      this.roll = rT;
      this.roadPitch = roadPitchTarget;
      this.roadRoll = roadRollTarget;
      this.visInit = true;
    }
    if (this.air) {
      this.pitch += this.pitchRate * dt;
      this.roll += this.rollRate * dt;
      this.pitchRate *= Math.exp(-dt * 0.6);
      this.rollRate *= Math.exp(-dt * 0.6);
      this.roadPitch = this.pitch;
      this.roadRoll += (0 - this.roadRoll) * (1 - Math.exp(-dt * 4));
    } else {
      const kk = 1 - Math.exp(-dt * 16);
      const pn = this.pitch + (pT - this.pitch) * kk;
      const rn = this.roll + (rT - this.roll) * kk;
      this.pitchRate += (clamp((pn - this.pitch) / idt, -1.6, 1.6) - this.pitchRate) * 0.25;
      this.rollRate += (clamp((rn - this.roll) / idt, -1.6, 1.6) - this.rollRate) * 0.25;
      this.pitch = pn;
      this.roll = rn;
      const kr = 1 - Math.exp(-dt * 18);
      this.roadPitch += (roadPitchTarget - this.roadPitch) * kr;
      this.roadRoll += (roadRollTarget - this.roadRoll) * kr;
    }
    const tp = Math.tan(this.pitch);
    const tr = Math.tan(this.roll);
    // On sharp dips or roll lag, raise rootY just enough so no wheel pierces its fender arch while staying grounded
    let bumpLift = 0;
    if (!this.air) {
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const planeY = meanFloor + tp * w.px + tr * w.py;
        const need = w.roadY - planeY - maxBump;
        if (need > bumpLift) bumpLift = need;
      }
      bumpLift = Math.min(bumpLift, 0.14);
    }
    this.rootY = meanFloor + bumpLift + (this.air ? this.lift : 0);
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      if (this.air) {
        w.hubY = clamp(R + g * w.comp, R - maxDroop, R + 0.045);
      } else {
        const planeY = meanFloor + bumpLift + tp * w.px + tr * w.py;
        w.hubY = clamp(w.roadY + R - planeY, R - maxDroop, R + maxBump);
      }
    }
  }
}
