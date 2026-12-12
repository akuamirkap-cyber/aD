import { clamp } from "./math";
import type { HeightFn, Vehicle } from "./vehicle";
import type { ManualInput } from "./input";

const TAU = Math.PI * 2;

/**
 * Horizon Drive manual vehicle dynamics adapted cleanly for Rally stages.
 * Ported from halo (37).zip (`createStreetCar` / `horizon-map/drive.ts`) for manual driving ONLY:
 * - Separate heading + velocity vector integration with three grip tiers (grip / slide / handbrake)
 * - Soft-saturating tanh lateral tyre model with stability assist & power-over rear breakaway
 * - Responsive speed-sensitive steering + automatic counter-steer yaw assist for catchable drifts
 * - Progressive 7-speed M-DCT gearbox & RPM coupling for sound, dash, and shift lights
 * - Preserves autonomous driving (`DriftDriver` + `Vehicle.step`) completely untouched
 */
const T = {
  BASE_MAX: 72, // m/s (~259 km/h gravel, ~270 km/h tarmac top speed)
  ENGINE: 16.5,
  BRAKE: 21.0,
  REVERSE: 15.0,
  REVERSE_MAX: 15.0,
  HANDBRAKE_DRAG: 6.4,
  AERO: 0.00038,
  ROLL: 0.018,
  OVERCAP_DECAY: 2.6,

  STEER_ON: 20,
  STEER_OFF: 23,

  GRIP_STRAIGHT: 6.4,
  GRIP_SLIDE: 4.55,
  GRIP_HANDBRAKE: 1.45,
  SLIP_SOFTEN: 0.28,
  STABILITY: 2.35,
  POWER_OVER: 0.72,

  TANH_GAIN: 0.27,
  LAT_SCALE: 4.25,
  LAT_DAMP: 0.88,
  LAT_DAMP_HB: 0.32,

  STEER_FACTOR_SPEED: 4.2,
  YAW: 6.6,
  YAW_HB: 9.4,
  COUNTER: 3.15,
  COUNTER_MIN_SPEED: 4.5,
  COUNTER_MIN_SLIP: 0.12,
  HARD_SPIN: 0.85,
  ANG_DAMP: 3.75,
  ANG_DAMP_HB: 2.05,
} as const;

const IDLE_RPM = 900;
const REDLINE_RPM = 7400;
// Progressive 6-speed rally-street km/h gear bands (Gear 6 reserved for full top-speed straights > 226 km/h)
const GEAR_KMH_BANDS = [0, 58, 102, 146, 190, 226, 275];
const GEAR_RPM_LO = [IDLE_RPM, 1650, 3950, 4350, 4700, 5050, 5400];
const GEAR_RPM_HI = [IDLE_RPM, 7100, 7150, 7200, 7240, 7280, 7380];

export class HorizonManualController {
  private vx = 0;
  private vz = 0;
  private yaw = 0;
  private angularVel = 0;
  private steerAngle = 0;
  private engineRpm = IDLE_RPM;
  private gearNum = 1;
  private reversing = false;
  private stopHoldT = 0;
  private downshiftBlipT = 0;
  private upshiftT = 0;
  private axBody = 0;
  private ayBody = 0;
  private throttleSmooth = 0;
  private brakeSmooth = 0;
  private handbrakeSmooth = 0;
  private bodyPitch = 0;
  private bodyRoll = 0;
  private bodyHeave = 0;

  /** Match internal Horizon manual state to the current rally Vehicle (e.g. toggling Auto -> Manual or Respawn). */
  syncFromVehicle(car: Vehicle) {
    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    this.yaw = car.yaw;
    this.vx = car.u * sy + car.v * cy;
    this.vz = car.u * cy - car.v * sy;
    this.angularVel = car.r;
    this.steerAngle = clamp(car.steerAngle, -car.cfg.maxSteer, car.cfg.maxSteer);
    this.engineRpm = clamp(car.rpm, IDLE_RPM, REDLINE_RPM);
    this.gearNum = clamp(car.gear, 1, 6);
    this.reversing = car.reverse;
    this.stopHoldT = 0;
    this.downshiftBlipT = 0;
    this.upshiftT = 0;
    this.axBody = car.axF;
    this.ayBody = car.ayF;
    this.throttleSmooth = car.throttle;
    this.brakeSmooth = car.brake;
    this.handbrakeSmooth = car.handbrake;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.bodyHeave = 0;
  }

  /** Read back positions & impulses after world wall/tree/rival collisions. */
  syncAfterCollide(car: Vehicle) {
    const sy = Math.sin(car.yaw);
    const cy = Math.cos(car.yaw);
    this.yaw = car.yaw;
    this.vx = car.u * sy + car.v * cy;
    this.vz = car.u * cy - car.v * sy;
    this.angularVel = car.r;
  }

  get cockpitPose(): { pitch: number; roll: number; heave: number } {
    return { pitch: this.bodyPitch, roll: this.bodyRoll, heave: this.bodyHeave };
  }

  step(dt: number, input: ManualInput, car: Vehicle, heightFn: HeightFn) {
    car.prevX = car.x;
    car.prevZ = car.z;
    const h = clamp(dt, 1 / 240, 0.04);
    const sub = Math.max(1, Math.ceil(h * 120));
    const subDt = h / sub;
    const c = car.cfg;
    const R = c.wheelRadius;
    const L = c.a + c.b;

    const steerIn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const upIn = input.up_;
    const downIn = input.down_;
    const handbrake = input.handbrake;

    // Horizon surface calibration: preserve tarmac vs gravel vs wet/snow differences
    const muAvg = (c.muFrontY + c.muRearY) * 0.5;
    const surfaceGrip = clamp(muAvg / 1.06, 0.72, 1.06);
    const maxSpeed = T.BASE_MAX * (0.90 + 0.12 * surfaceGrip);

    let lastVLong = car.u;
    let lastVLat = car.v;
    let lastDrive = 0;
    let lastBrk = 0;
    let lastSlip = 0;
    let lastLongAccel = 0;
    let lastLatAccel = 0;

    for (let s = 0; s < sub; s++) {
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const rx = Math.cos(this.yaw);
      const rz = -Math.sin(this.yaw);

      const vLong = this.vx * fx + this.vz * fz;
      const vLat = this.vx * rx + this.vz * rz;
      const speed = Math.hypot(this.vx, this.vz);

      // Reverse gear shift logic (W/Up = forward, S/Down = brake cleanly to a stop before Reverse)
      let driveCmd = 0;
      let brakeCmd = 0;
      if (this.reversing) {
        if (upIn && vLong < -1.0) {
          brakeCmd = 1;
        } else if (upIn) {
          this.reversing = false;
          this.stopHoldT = 0;
          driveCmd = 1;
        } else if (downIn) {
          driveCmd = vLong > -T.REVERSE_MAX ? 1 : 0;
        }
      } else {
        if (downIn && vLong > 0.5) {
          brakeCmd = 1;
          this.stopHoldT = 0;
        } else if (downIn) {
          this.stopHoldT += subDt;
          if (this.stopHoldT >= 0.22) {
            this.reversing = true;
            driveCmd = 1;
          } else {
            brakeCmd = 1;
          }
        } else {
          this.stopHoldT = 0;
          if (upIn) driveCmd = 1;
        }
      }

      const thrActive = !this.reversing && driveCmd > 0.05;
      const revDrive = this.reversing && driveCmd > 0.05;

      // Speed-sensitive Horizon Drive steering lock & quick response
      const lock = clamp(1 - Math.max(0, speed - 18) * 0.011, 0.38, 1.0) * c.maxSteer;
      const steerGoal = steerIn * lock;
      const ramp = steerIn !== 0 ? T.STEER_ON * (1 - 0.30 * Math.min(1, speed / 60)) : T.STEER_OFF;
      this.steerAngle += (steerGoal - this.steerAngle) * Math.min(1, ramp * subDt);

      const slip = speed > 1.6 ? Math.atan2(vLat, Math.max(0.5, Math.abs(vLong))) : 0;
      const absSlip = Math.abs(slip);

      if (car.air) {
        // Airborne flight over crests: momentum carries, air gently damps yaw
        this.angularVel *= Math.exp(-subDt * 0.65);
        this.yaw += this.angularVel * subDt;
        car.x += this.vx * subDt;
        car.z += this.vz * subDt;
        lastLongAccel = 0;
        lastLatAccel = 0;
      } else {
        // ---- longitudinal forces ----
        let longAccel = 0;
        if (thrActive) {
          const ratio = Math.min(1, Math.max(0, vLong) / maxSpeed);
          longAccel += T.ENGINE * (1 - 0.62 * ratio * ratio) * driveCmd * (0.86 + 0.14 * surfaceGrip);
        } else if (revDrive) {
          if (vLong > -T.REVERSE_MAX) {
            longAccel -= T.REVERSE * driveCmd;
          }
        }
        if (brakeCmd > 0) {
          if (vLong > 0.4) longAccel -= T.BRAKE * brakeCmd * surfaceGrip;
          else if (vLong < -0.4) longAccel += T.BRAKE * brakeCmd * surfaceGrip;
        }
        if (handbrake && speed > 0.8) {
          longAccel -= Math.sign(vLong || 1) * T.HANDBRAKE_DRAG * surfaceGrip;
        }
        const drag =
          T.AERO * speed * speed +
          T.ROLL * Math.abs(vLong) +
          (vLong > maxSpeed ? (vLong - maxSpeed) * T.OVERCAP_DECAY : 0);
        longAccel -= Math.sign(vLong) * drag;

        // ---- Horizon three-tier lateral grip + power-over + stability assist ----
        let grip: number = handbrake
          ? T.GRIP_HANDBRAKE
          : absSlip > T.SLIP_SOFTEN
            ? T.GRIP_SLIDE
            : T.GRIP_STRAIGHT;
        const relSteer = Math.abs(this.steerAngle) / Math.max(lock, 0.35);
        const demand = clamp(Math.max(0, (relSteer - 0.42) / 0.42) + Math.max(0, ((thrActive ? 1 : 0) - 0.55) / 0.45), 0, 1);
        const stability = handbrake ? 0 : Math.max(0, 1 - absSlip / 0.30) * (1 - demand);
        grip = (grip + T.STABILITY * stability) * surfaceGrip;

        const slideFactor = clamp((absSlip - 0.14) / 0.45, 0, 1);
        if (thrActive && relSteer > 0.28 && speed > 7 && slideFactor > 0) {
          grip *= 1 - (1 - T.POWER_OVER) * slideFactor;
        }
        const downforce = 1 + Math.min(0.95, speed / 42) * (1 - slideFactor * 0.72);
        const turnIn = 1 + Math.abs(this.steerAngle) * (1 - slideFactor) * 0.28;
        const lateralForce =
          -Math.tanh(vLat * T.TANH_GAIN) * grip * T.LAT_SCALE * downforce * turnIn -
          vLat * (handbrake ? T.LAT_DAMP_HB : T.LAT_DAMP);

        const ax = fx * longAccel + rx * lateralForce;
        const az = fz * longAccel + rz * lateralForce;
        this.vx += ax * subDt;
        this.vz += az * subDt;

        const cappedLong = this.vx * fx + this.vz * fz;
        if (cappedLong > maxSpeed) {
          const excess = cappedLong - maxSpeed;
          this.vx -= fx * excess;
          this.vz -= fz * excess;
        }
        if (driveCmd <= 0 && brakeCmd <= 0 && !handbrake && Math.hypot(this.vx, this.vz) < 0.25) {
          this.vx = 0;
          this.vz = 0;
        }

        // ---- Horizon yaw torque + counter-steer assist + high-speed damping ----
        const steerNorm = clamp(this.steerAngle / Math.max(c.maxSteer, 0.35), -1, 1);
        const steerFactor = Math.min(1, speed / T.STEER_FACTOR_SPEED);
        const dirSign = vLong >= -0.4 ? 1 : -1;
        const yawStrength = handbrake
          ? T.YAW_HB * (1 - 0.32 * Math.min(1, speed / 35))
          : T.YAW * (1 + 0.28 * Math.min(1, speed / 48));
        let yawTorque = steerNorm * yawStrength * steerFactor * dirSign;

        const hardSpin = handbrake && Math.abs(steerNorm) > T.HARD_SPIN;
        if (speed > T.COUNTER_MIN_SPEED && absSlip > T.COUNTER_MIN_SLIP && !hardSpin) {
          yawTorque += Math.sin(slip) * T.COUNTER;
        }
        const angDamp = handbrake
          ? T.ANG_DAMP_HB
          : T.ANG_DAMP + 1.6 * stability + 1.2 * Math.min(1, speed / 45);
        this.angularVel += (yawTorque - this.angularVel * angDamp) * subDt;
        this.yaw += this.angularVel * subDt;

        car.x += this.vx * subDt;
        car.z += this.vz * subDt;

        lastLongAccel = longAccel;
        lastLatAccel = lateralForce;
      }

      lastVLong = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
      lastVLat = this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
      lastDrive = thrActive ? 1 : revDrive ? 1 : 0;
      lastBrk = brakeCmd;
      lastSlip = slip;
    }

    // Wrap yaw cleanly to [-PI, PI]
    if (this.yaw > Math.PI) this.yaw -= TAU * Math.floor((this.yaw + Math.PI) / TAU);
    else if (this.yaw < -Math.PI) this.yaw += TAU * Math.floor((Math.PI - this.yaw) / TAU);

    // Filter accelerations & actuators for smooth weight transfer, brake lights, and audio
    const kAct = 1 - Math.exp(-h / 0.06);
    this.throttleSmooth += (lastDrive - this.throttleSmooth) * kAct;
    this.brakeSmooth += (lastBrk - this.brakeSmooth) * kAct;
    this.handbrakeSmooth += ((handbrake ? 1 : 0) - this.handbrakeSmooth) * (1 - Math.exp(-h / 0.05));
    const kAcc = 1 - Math.exp(-h / 0.08);
    this.axBody += (lastLongAccel - this.axBody) * kAcc;
    this.ayBody += (lastLatAccel - this.ayBody) * kAcc;

    // Horizon body pitch/roll feel for cockpit weight transfer
    const targetPitch = clamp((-this.axBody / 18) * 0.035, -0.045, 0.045);
    const targetRoll = clamp((-this.ayBody / 14) * 0.045, -0.06, 0.06);
    this.bodyPitch += (targetPitch - this.bodyPitch) * (1 - Math.exp(-h * 11));
    this.bodyRoll += (targetRoll - this.bodyRoll) * (1 - Math.exp(-h * 11));

    // Wheel-coupled 6-speed DCT gearbox & RPM calculation with sporty braking downshifts
    const speed = Math.hypot(this.vx, this.vz);
    const absKmh = speed * 3.6;
    if (this.downshiftBlipT > 0) this.downshiftBlipT = Math.max(0, this.downshiftBlipT - h);
    if (this.upshiftT > 0) this.upshiftT = Math.max(0, this.upshiftT - h);

    if (this.reversing && lastVLong < -0.25) {
      this.gearNum = 1;
      const ratioR = clamp(absKmh / (T.REVERSE_MAX * 3.6), 0, 1);
      const rpmGoalR = IDLE_RPM + 450 + ratioR * 3900;
      this.engineRpm += (rpmGoalR - this.engineRpm) * Math.min(1, h * 18);
    } else {
      const kmh = Math.max(0, lastVLong) * 3.6;
      const prevGear = this.gearNum;
      // Under active braking without throttle, hold slightly lower km/h bands so downshifts catch crisp higher RPM
      const brakeShiftBias = lastBrk > 0.2 && !upIn ? 9 : 0;
      let g = prevGear;
      while (g < 6 && kmh >= GEAR_KMH_BANDS[g] + 2) g++;
      while (g > 1 && kmh < Math.max(0, GEAR_KMH_BANDS[g - 1] - 2 + brakeShiftBias)) g--;
      if (g > prevGear) {
        this.upshiftT = 0.14;
      } else if (g < prevGear && kmh > 12) {
        this.downshiftBlipT = 0.12;
      }
      this.gearNum = g;

      const lo = GEAR_KMH_BANDS[g - 1];
      const hi = GEAR_KMH_BANDS[g];
      const ratio = clamp((kmh - lo) / Math.max(1, hi - lo), 0, 1);
      let rpmGoal = IDLE_RPM;
      if (absKmh < 0.6 && lastDrive <= 0) {
        rpmGoal = IDLE_RPM + (upIn ? 1850 : 0);
      } else if (handbrake && absKmh > 3) {
        // Clutch-in flywheel coast / anti-stall during handbrake flicks (never abruptly drop to idle)
        const hbCoast = Math.max(2650, Math.min(4800, this.engineRpm - 950 * h));
        rpmGoal = upIn ? 5950 : hbCoast;
      } else {
        // First gear smoothly tapers clutch engagement below ~12 km/h down to warm GT idle
        const clutchInRatio = clamp((kmh - 2) / 10, 0, 1);
        const g1Lo = IDLE_RPM + (2450 - IDLE_RPM) * clutchInRatio;
        const rpmLo = g === 1 ? g1Lo : GEAR_RPM_LO[g];
        const coupled = rpmLo + (GEAR_RPM_HI[g] - rpmLo) * ratio;
        const slideFlare = Math.abs(lastSlip) > 0.18 && upIn ? Math.min(620, Math.abs(lastSlip) * 850) : 0;
        const blipFlare = this.downshiftBlipT > 0 ? 600 * (this.downshiftBlipT / 0.12) : 0;
        rpmGoal = clamp(coupled + slideFlare + blipFlare, IDLE_RPM, REDLINE_RPM);
      }
      const rpmRate =
        this.downshiftBlipT > 0
          ? 34
          : this.upshiftT > 0
            ? 26
            : rpmGoal < this.engineRpm
              ? handbrake
                ? 4.8
                : lastBrk > 0.2
                  ? 8.0
                  : 10.5
              : 24;
      this.engineRpm += (rpmGoal - this.engineRpm) * Math.min(1, h * rpmRate);
    }

    // ---- Mirror all state onto Rally Vehicle so CarRig, Cockpit, Effects, Marks & Audio stay 1:1 ----
    car.yaw = this.yaw;
    car.u = lastVLong;
    car.v = lastVLat;
    car.r = this.angularVel;
    car.steerAngle = this.steerAngle;
    car.steerCmd = this.steerAngle;
    car.throttle = this.throttleSmooth;
    car.throttleCmd = lastDrive;
    car.brake = this.brakeSmooth;
    car.brakeCmd = lastBrk;
    car.handbrake = this.handbrakeSmooth;
    car.handbrakeCmd = handbrake ? 1 : 0;
    car.gear = this.gearNum;
    car.reverse = this.reversing;
    car.rpm = this.engineRpm;
    car.axF = this.axBody;
    car.ayF = this.ayBody;

    // Ackermann wheel angles + driven wheel spin + tyre scrub/slip telemetry
    const tD = Math.tan(this.steerAngle);
    const halfF = c.trackF * 0.5;
    const ackL = Math.atan((L * tD) / Math.max(0.4, L - halfF * tD));
    const ackR = Math.atan((L * tD) / Math.max(0.4, L + halfF * tD));
    const launchSlip = !this.reversing && this.throttleSmooth > 0.35 ? clamp(1 - speed / 22, 0, 1) * 0.08 * this.throttleSmooth : 0;
    const driftSlip = !this.reversing && this.throttleSmooth > 0.35 && Math.abs(lastSlip) > 0.14
      ? clamp((Math.abs(lastSlip) - 0.14) / 0.35, 0, 1) * 0.24 * this.throttleSmooth
      : 0;
    const rearPowerSpin = 1 + launchSlip + driftSlip;
    const dLong = (c.mass * this.axBody * c.cgHeight) / L;
    const dLat = (c.mass * this.ayBody * c.cgHeight) / ((c.trackF + c.trackR) * 0.5);

    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      w.steer = i === 0 ? ackL : i === 1 ? ackR : 0;
      const cs = Math.cos(w.steer);
      const sn = Math.sin(w.steer);
      const vbx = lastVLong - this.angularVel * w.py;
      const vby = lastVLat + this.angularVel * w.px;
      w.vlong = vbx * cs + vby * sn;
      w.vlat = -vbx * sn + vby * cs;
      if (w.front) {
        w.omega = w.vlong / R;
      } else {
        w.omega = handbrake ? 0 : (w.vlong * rearPowerSpin) / R;
      }
      w.spin = (w.spin + w.omega * h) % TAU;
      w.fz = Math.max(
        0.15 * w.fzStatic,
        w.fzStatic + (w.front ? -dLong * 0.5 : dLong * 0.5) + (w.left ? -dLat * 0.5 : dLat * 0.5),
      );
      w.slipSpeed = Math.hypot(w.omega * R - w.vlong, w.vlat);
      w.slipAngle = Math.atan2(w.vlat, Math.max(Math.abs(w.vlong), 2.0));
      w.slipRatio = (w.omega * R - w.vlong) / Math.max(Math.abs(w.vlong), 3.0);
      w.heat = clamp(w.heat + (Math.min(w.slipSpeed / 10, 1.5) - 0.5 * w.heat) * h, 0, 1.6);
    }

    // Update 4-corner terrain elevation, crest flight & suspension pose
    car.syncExternalChassis(h, heightFn);
  }
}
