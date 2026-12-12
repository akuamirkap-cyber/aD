import { clamp, lerp, smoothstep, wrapAngle } from "./math";
import { Track, TrackPoint, TrackQuery, makeQuery } from "./track";
import type { Vehicle } from "./vehicle";

export type Phase = "approach" | "initiation" | "sustained" | "transition" | "exit";

export interface DriverConfig {
  /** Base cornering lateral acceleration envelope (m/s^2) */
  aLat: number;
  /** Preferred baseline offset from road center (+ left, m) */
  lineOffset: number;
  /** Smoothing / pace rate factor (1 / pace) */
  sawRate: number;
}

export const DEFAULT_DRIVER: DriverConfig = {
  aLat: 9.2,
  lineOffset: 0,
  sawRate: 1.0,
};

/**
 * Autonomous pro rally & power-drift driver.
 *
 * Designed around three core behaviors:
 *  1. Road centering & rally apex flow: regulates lateral offset `e` and velocity-vector heading
 *     `psiV = yaw - driftAngle` with curvature lookahead, lateral damping, and subtle inside-apex
 *     positioning in solo mode so long power-slides arc cleanly around every bend.
 *  2. Smooth pro braking & zero-stutter corner flow:
 *     - Slight/sweeping bends stay flat-out or lift-off modulated (never tapping brakes nervously).
 *     - Real braking uses a progressive trail-braking ramp from 0.0 -> target pressure (no harsh
 *       step-snapping) with smooth hysteresis and minimum commit hold so speed bleeds steadily.
 *  3. Proactive power-on drifting: commits into bold, smoky, sideways drifts through sweepers and
 *     hairpins alike, initiating cleanly with active steer/throttle and modulating throttle cleanly.
 */
export class DriftDriver {
  cfg: DriverConfig;
  phase: Phase = "approach";
  sustainedTime = 0;
  s = 0;
  e = 0;
  laneOffset = 0;
  vCap = Infinity;
  vTarget = 35;
  forcedDrift = 0;
  forcedDriftT = 0;
  dRef = 0;

  private q: TrackQuery = makeQuery();
  private tp: TrackPoint = { x: 0, z: 0, y: 0, hdg: 0, kappa: 0 };
  private steerSmooth = 0;
  private vTargetSmooth = -1;
  private throttleSmooth = 0;
  private brakeSmooth = 0;
  private brakingActive = false;
  private brakeCommitT = 0;
  private initPulseT = 0;
  private lastCornerSign = 0;
  private transitionT = 0;

  constructor(cfg: Partial<DriverConfig> = {}) {
    this.cfg = { ...DEFAULT_DRIVER, ...cfg };
    this.laneOffset = this.cfg.lineOffset;
  }

  reset() {
    this.phase = "approach";
    this.sustainedTime = 0;
    this.dRef = 0;
    this.steerSmooth = 0;
    this.vTargetSmooth = -1;
    this.throttleSmooth = 0;
    this.brakeSmooth = 0;
    this.brakingActive = false;
    this.brakeCommitT = 0;
    this.initPulseT = 0;
    this.lastCornerSign = 0;
    this.transitionT = 0;
    this.forcedDrift = 0;
    this.forcedDriftT = 0;
    this.vTarget = 35;
  }

  update(dt: number, car: Vehicle, track: Track) {
    const safeDt = clamp(dt, 1 / 480, 0.05);
    const q = track.query(car.x, car.z, this.q);
    this.s = q.s;
    this.e = q.e;

    const V = car.speed;
    const u = car.u;
    const hw = Math.max(track.halfWidth, 1.3);
    const edgeMargin = clamp(hw * 0.24, 0.45, 1.35);
    const maxSafeLane = Math.max(0.22, hw - edgeMargin);

    // 1. Physical tire grip & confident pro rally envelope
    const muLat = Math.min(car.cfg.muFrontY, car.cfg.muRearY);
    const muLong = Math.min(car.cfg.muFrontX, car.cfg.muRearX);
    const widthFactor = clamp(0.82 + 0.18 * clamp((hw - 1.8) / 3.4, 0, 1), 0.82, 1.0);
    const lowGripTrim = muLat < 0.76 ? 0.78 : 0.97;
    const aLatGrip = Math.min(this.cfg.aLat * 1.12, 9.81 * muLat * lowGripTrim) * widthFactor;
    const aBrake = Math.max(4.4, 9.81 * muLong * (muLat < 0.76 ? 0.48 : 0.64) * widthFactor);

    // 2. Smooth multi-horizon curvature & crest scan (gentle sweepers never cause speed spikes)
    let vPlan = 82;
    let maxAheadK = 0;
    let dominantTurn = 0;
    const maxScan = clamp(55 + V * 4.2, 85, 225);

    for (let d = 2; d <= maxScan; d += d < 55 ? 2.5 : d < 125 ? 4.5 : 7.5) {
      const k0 = track.curvatureAt(q.s + d - 2.5);
      const k1 = track.curvatureAt(q.s + d);
      const k2 = track.curvatureAt(q.s + d + 2.5);
      const kAvg = (k0 + 2 * k1 + k2) * 0.25;
      const ak = Math.max(Math.abs(k1) * 0.88, Math.abs(kAvg));
      if (d <= 65 && ak > maxAheadK) {
        maxAheadK = ak;
        dominantTurn = Math.abs(k1) > Math.abs(kAvg) ? k1 : kAvg;
      }
      // Smoothly ramp corner speed demand up only past slight-bend curvature (earlier on low-grip snow)
      const curveCommit = smoothstep(muLat < 0.76 ? 0.0019 : 0.0030, muLat < 0.76 ? 0.0045 : 0.0062, ak);
      if (curveCommit > 0.01) {
        const tightScale = muLat < 0.76
          ? lerp(1.08, 0.88, smoothstep(0.005, 0.016, ak))
          : lerp(1.12, 0.94, smoothstep(0.006, 0.016, ak));
        const cornerA = aLatGrip * tightScale;
        const vCorner = Math.sqrt(cornerA / ak);
        const leadDist = Math.max(0, d - 5.5);
        const vAllowedRaw = Math.sqrt(vCorner * vCorner + 2 * aBrake * 0.90 * leadDist);
        const vAllowed = lerp(82, vAllowedRaw, curveCommit);
        if (vAllowed < vPlan) vPlan = vAllowed;
      }
    }

    // Check upcoming jumps / crests: avoid arriving too fast into a blind bend after a crest
    if (track.jumps.length > 0 && !car.air) {
      const L = track.length;
      for (let i = 0; i < track.jumps.length; i++) {
        const j = track.jumps[i];
        let dj = j.s - q.s;
        if (dj < 0) dj += L;
        if (dj > 3 && dj < 95) {
          const kAfter = Math.max(
            Math.abs(track.curvatureAt(j.s + 16)),
            Math.abs(track.curvatureAt(j.s + 28)),
            Math.abs(track.curvatureAt(j.s + 42))
          );
          if (kAfter > 0.009) {
            const vLandCorner = Math.sqrt((aLatGrip * 0.86) / kAfter);
            const vCrestCap = Math.sqrt(vLandCorner * vLandCorner + 2 * aBrake * Math.max(0, dj + 10));
            if (vCrestCap < vPlan) vPlan = vCrestCap;
          } else if (j.h >= 1.4 && hw < 3.6) {
            const vNarrowJump = Math.sqrt(28 * 28 + 2 * aBrake * dj);
            if (vNarrowJump < vPlan) vPlan = vNarrowJump;
          }
        }
      }
    }

    // 3. Path & apex-flowing tracking (velocity-vector Stanley + lookahead curvature)
    const lookNear = clamp(4.2 + V * 0.22, 4.8, 13.5);
    const lookMid = clamp(9.8 + V * 0.50, 11.0, 28.0);
    const kNow = q.kappa;
    const kNear = track.curvatureAt(q.s + lookNear);
    const kMid = track.curvatureAt(q.s + lookMid);
    const kBlend = kNow * 0.38 + kNear * 0.42 + kMid * 0.20;

    track.pointAt(q.s + lookNear * 0.72, this.tp);
    const hdgTarget = wrapAngle(q.hdg + wrapAngle(this.tp.hdg - q.hdg) * 0.70);

    const psiV = wrapAngle(car.yaw - car.driftAngle);
    const ePsi = wrapAngle(psiV - q.hdg);
    const deDt = V * Math.sin(ePsi);

    // Subtle solo apex hugging in corners (preserves explicit race lanes when laneOffset is set)
    const apexBias =
      Math.abs(this.laneOffset) < 0.05
        ? Math.sign(kBlend) * hw * 0.11 * smoothstep(0.0040, 0.014, Math.abs(kBlend))
        : 0;
    const eRef = clamp(this.laneOffset + apexBias, -maxSafeLane, maxSafeLane);
    const eErr = q.e - eRef;
    const absNormE = Math.abs(eErr) / hw;

    // Progressive centering gain & lateral-velocity damping, scaled for narrow roads
    const kPos = (1.15 + 2.25 * smoothstep(0.15, 0.60, absNormE)) / clamp(hw / 4.8, 0.45, 1.15);
    const kVel = 0.72;
    const ePsiCorrect = clamp(
      -Math.atan2(kPos * eErr + kVel * deDt, Math.max(V, 6.5)),
      -0.78,
      0.78
    );

    const psiVDes = wrapAngle(hdgTarget + ePsiCorrect);
    const psiVErr = wrapAngle(psiVDes - psiV);

    // Safety cap ONLY when genuinely running wide toward outer road edge / barrier (never during normal apex drift)
    const outward = Math.sign(q.e) * Math.sin(ePsi);
    const edgeUrgency = smoothstep(muLat < 0.76 ? 0.50 : 0.56, muLat < 0.76 ? 0.84 : 0.88, Math.abs(q.e) / hw);
    let safetyVCap = Infinity;
    if (edgeUrgency > 0.14 && outward > 0.02) {
      safetyVCap = lerp(36, 12.0, edgeUrgency * clamp(0.45 + outward * 1.5, 0.30, 1.0));
    }

    const rawVTarget = clamp(Math.min(this.vCap, vPlan, safetyVCap), 9.0, 78);
    if (this.vTargetSmooth < 0) {
      this.vTargetSmooth = rawVTarget;
    } else {
      const vtRate = rawVTarget < this.vTargetSmooth ? 5.6 : 4.2;
      this.vTargetSmooth += (rawVTarget - this.vTargetSmooth) * (1 - Math.exp(-vtRate * safeDt));
    }
    this.vTarget = this.vTargetSmooth;

    // 4. Airborne handling: keep front wheels aligned to landing road heading
    if (car.air) {
      track.pointAt(q.s + 14, this.tp);
      const landErr = wrapAngle(this.tp.hdg - car.yaw);
      car.steerCmd = clamp(landErr * 0.55, -0.35, 0.35);
      car.throttleCmd = 0.22;
      car.brakeCmd = 0;
      car.handbrakeCmd = 0;
      return;
    }

    // 5. Decide grip vs pro show-off drift angle (`dRef`) & corner phase
    const speedErr = V - this.vTarget;
    const cornerDemand = (V * V * Math.abs(kBlend)) / Math.max(aLatGrip, 4.0);
    const enterDemand = (V * V * Math.max(Math.abs(kNow), Math.abs(kNear))) / Math.max(aLatGrip, 4.0);
    const inCorner = Math.abs(kNow) > 0.0017 || Math.abs(kNear) > 0.0026;
    const driftCurve = Math.abs(kBlend) > 0.0022 || Math.abs(kNear) > 0.0028 || Math.abs(dominantTurn) > 0.0040;
    const heavyBraking = speedErr > 3.2;
    const needSlip = inCorner && driftCurve && !heavyBraking && V > 8.5 && Math.max(cornerDemand, enterDemand) > 0.22;

    let rawDRef = 0;
    if (this.forcedDriftT > 0) {
      this.forcedDriftT = Math.max(0, this.forcedDriftT - safeDt);
      rawDRef = this.forcedDrift;
    } else if (needSlip) {
      const turnDir = Math.abs(kBlend) > 0.0022 ? Math.sign(kBlend) : Math.abs(kNear) > 0.0026 ? Math.sign(kNear) : Math.sign(dominantTurn);
      const latRatio = clamp((Math.max(cornerDemand, enterDemand) - 0.21) / 0.64, 0, 1);
      const curvMag = clamp((Math.max(Math.abs(kBlend), Math.abs(kNear)) - 0.0024) / 0.017, 0, 1);

      // Photogenic, planted pro power-slide envelope (13–24 deg) scaled safely for snow & narrow roads
      const maxSlipWidth = clamp(0.22 + 0.21 * clamp((hw - 1.5) / 3.6, 0.10, 1.0), 0.22, 0.43);
      const gripSlipScale = muLat < 0.76 ? 0.50 : muLat < 0.86 ? 0.80 : muLat < 0.98 ? 0.92 : 1.0;
      const brakeSlipScale = clamp(1 - Math.max(0, speedErr - 1.4) * 0.22, 0.42, 1.0);
      const edgeTrim = 1 - smoothstep(muLat < 0.76 ? 0.44 : 0.48, 0.82, Math.abs(q.e) / hw);

      const targetMag = clamp(
        (0.18 + 0.19 * latRatio + 0.12 * curvMag) * gripSlipScale * brakeSlipScale * edgeTrim,
        0,
        maxSlipWidth * gripSlipScale
      );
      rawDRef = turnDir * targetMag;

      if (this.lastCornerSign !== 0 && turnDir !== this.lastCornerSign) {
        this.transitionT = 0.45;
      }
      this.lastCornerSign = turnDir;
    } else {
      this.lastCornerSign = 0;
    }

    if (this.transitionT > 0) this.transitionT = Math.max(0, this.transitionT - safeDt);

    const dRate = Math.abs(rawDRef) > Math.abs(this.dRef) ? 6.4 : 6.0;
    this.dRef += (rawDRef - this.dRef) * (1 - Math.exp(-dRate * safeDt));

    const beta = car.driftAngle;
    const absBeta = Math.abs(beta);
    const absDRef = Math.abs(this.dRef);

    // Phase classification for cameras & HUD
    if (this.transitionT > 0.05 && (absDRef > 0.12 || absBeta > 0.14)) {
      this.phase = "transition";
      this.sustainedTime = 0;
    } else if (absDRef > 0.13 && absBeta < absDRef * 0.68) {
      this.phase = "initiation";
      this.sustainedTime = 0;
    } else if (absBeta > 0.14 && (absDRef > 0.11 || Math.abs(kNow) > 0.0040)) {
      this.phase = "sustained";
      this.sustainedTime += safeDt;
    } else if (absBeta > 0.08 && absDRef < 0.09) {
      this.phase = "exit";
      this.sustainedTime = 0;
    } else {
      this.phase = "approach";
      this.sustainedTime = 0;
    }

    // 6. Path-priority steering & active countersteer law
    const psiVDotCmd = kBlend * V * 0.90 + clamp(psiVErr * 3.8, -2.8, 2.8);
    const betaErr = this.dRef - beta;
    const pathUrgency = clamp(
      Math.max(
        smoothstep(0.08, 0.30, Math.abs(psiVErr)),
        smoothstep(0.45, 0.80, Math.abs(q.e) / hw)
      ),
      0,
      1
    );
    const betaGain = lerp(2.2, 0.38, pathUrgency);
    let rBetaTerm = clamp(betaGain * betaErr, -0.92, 0.92);
    if (Math.abs(psiVErr) > 0.11 && rBetaTerm * psiVDotCmd < 0) {
      rBetaTerm *= 1 - pathUrgency;
    }
    const rDes = clamp(psiVDotCmd + rBetaTerm, -1.95, 1.95);

    const vf = car.v + car.cfg.a * car.r;
    const align = u > 1.2 ? Math.atan2(vf, Math.max(u, 2.2)) : 0;

    // Front slip angle alphaF tracks yaw rate rDes and velocity heading psiVErr
    const rGain = lerp(0.46, 0.35, clamp(V / 42, 0, 1));
    const alphaF = clamp(rGain * (rDes - car.r) + 0.46 * psiVErr, -0.36, 0.36);

    // Progressive anti-spin catch stabilizes big power-slides on snow & loose gravel cleanly
    const excessBeta = Math.max(0, absBeta - Math.max(absDRef + 0.04, 0.22));
    const spinCatch =
      beta * car.r > 0.01 && (excessBeta > 0 || absBeta > 0.26)
        ? clamp(-car.r * (0.42 + excessBeta * 2.2), -0.45, 0.45)
        : 0;

    const rawSteer = clamp(align + alphaF + spinCatch, -car.cfg.maxSteer, car.cfg.maxSteer);
    const steerLambda =
      (20 + 12 * clamp(Math.abs(rawSteer - this.steerSmooth), 0, 1)) *
      clamp(this.cfg.sawRate, 0.33, 1.5);
    this.steerSmooth += (rawSteer - this.steerSmooth) * (1 - Math.exp(-steerLambda * safeDt));
    car.steerCmd = clamp(this.steerSmooth, -car.cfg.maxSteer, car.cfg.maxSteer);

    // 7. Smooth pro trail-braking & zero-stutter speed regulation
    let brakeCmd = 0;
    let throttleCmd = 0;
    let handbrakeCmd = 0;

    // Brief pro flick/handbrake initiation ONLY on sharp high-grip hairpins (never on slight bends or snow)
    const canPulseHb =
      muLat >= 0.76 &&
      this.forcedDriftT <= 0 &&
      Math.abs(kNear) > 0.0115 &&
      absDRef > 0.18 &&
      absBeta < 0.09 &&
      Math.sign(betaErr) === Math.sign(this.dRef) &&
      V > 11 &&
      speedErr < 1.2 &&
      Math.abs(q.e) < hw * 0.44;

    if (canPulseHb && this.initPulseT <= 0) {
      this.initPulseT = 0.09;
    }
    if (this.initPulseT > 0) {
      this.initPulseT = Math.max(0, this.initPulseT - safeDt);
      if (muLat >= 0.76 && absBeta < absDRef * 0.65 && Math.abs(q.e) < hw * 0.50 && speedErr < 1.3) {
        handbrakeCmd = 0.40;
      } else {
        this.initPulseT = 0;
      }
    }

    const inActiveDrift = absDRef > 0.10 || absBeta > 0.11;
    // Slight bends get generous lift/coast margin so the car NEVER taps brakes nervously;
    // true tight corners ahead tighten the margin smoothly so braking begins decisively in one clean sweep.
    const sharpUpcoming = smoothstep(0.0065, 0.016, maxAheadK);
    const coastMargin = lerp(
      muLat < 0.76 ? 3.2 : inActiveDrift ? 3.8 : 3.0,
      muLat < 0.76 ? 1.55 : 1.75,
      sharpUpcoming
    );
    const brakeOffThresh = muLat < 0.76 ? 0.55 : 0.65;
    const edgeBrakeUrgency = edgeUrgency > 0.56 && outward > 0.08 && speedErr > 0.90;

    if (this.brakeCommitT > 0) this.brakeCommitT = Math.max(0, this.brakeCommitT - safeDt);

    if (!this.brakingActive) {
      if (speedErr > coastMargin || edgeBrakeUrgency) {
        this.brakingActive = true;
        this.brakeCommitT = 0.24;
      }
    } else if (this.brakeCommitT <= 0 && speedErr < brakeOffThresh && !edgeBrakeUrgency) {
      this.brakingActive = false;
    }

    if (this.brakingActive) {
      // Smooth continuous ramp starting cleanly at 0 (never snapping to 0.14..0.67!)
      const rampStart = brakeOffThresh * 0.85;
      const effectiveOver = Math.max(speedErr, edgeBrakeUrgency ? 1.8 : 0);
      const rawBrake = smoothstep(rampStart, coastMargin + 6.0, effectiveOver) * 0.92;
      brakeCmd = clamp(rawBrake + (edgeBrakeUrgency ? edgeUrgency * 0.25 : 0), 0, 0.95);
      if (brakeCmd > 0.42) {
        this.dRef *= 1 - 0.30 * brakeCmd * clamp(safeDt * 10, 0, 1);
      }
      // Trail-brake fade: as brake drops toward zero near apex, gently ease off throttle cut
      throttleCmd = brakeCmd < 0.08 ? clamp((0.08 - brakeCmd) * 2.5, 0, 0.20) : 0;
    } else {
      let thr: number;
      if (speedErr > 0) {
        // Gentle lift / feathering across coastMargin: ZERO brake stutter on slight bends
        const coastK = clamp(speedErr / Math.max(coastMargin, 0.5), 0, 1);
        thr = lerp(inActiveDrift ? 0.52 : 0.40, 0.04, smoothstep(0.0, 1.0, coastK));
      } else {
        const deficit = -speedErr;
        thr = clamp(0.56 + deficit * 0.34, 0.38, 1.0);
      }

      // Power-on drift sustain: keep revs screaming & rear sliding cleanly through corners
      const overRot = absBeta - Math.max(absDRef + 0.035, 0.25);
      if (overRot > 0) {
        thr *= clamp(1 - overRot * 5.6, 0.04, 1.0);
      } else if (
        absDRef > 0.10 &&
        speedErr <= 1.2 &&
        Math.abs(psiVErr) < 0.25 &&
        absNormE < 0.62 &&
        edgeUrgency < 0.36
      ) {
        const slideFill = clamp((absDRef - absBeta * 0.70) / 0.19, 0, 1);
        const speedTrim = clamp(1 - Math.max(0, speedErr - 0.25) * 0.36, 0.65, 1.0);
        const minDriftThr = muLat < 0.76
          ? lerp(0.38, 0.56, slideFill) * speedTrim
          : lerp(0.68, 0.95, slideFill) * speedTrim;
        thr = Math.max(thr, minDriftThr);
      }

      if (muLat < 0.76 && absBeta > 0.23) {
        thr = Math.min(thr, 0.26);
      }
      if (beta * car.r > 0.06 && absBeta > (muLat < 0.76 ? 0.22 : 0.30)) {
        thr = Math.min(thr, 0.12);
      }

      if (edgeUrgency > 0.22 && outward > 0.02) {
        thr *= clamp(1 - edgeUrgency * 0.72, 0.12, 1.0);
      }

      throttleCmd = clamp(thr, 0, 1);
    }

    if (handbrakeCmd > 0.1) throttleCmd = Math.min(throttleCmd, 0.16);

    // Smooth progressive pedal actuation prevents choppy brake taps and keeps exhaust/drift sound silky smooth
    const thrRate = throttleCmd < this.throttleSmooth ? 12 : 11;
    const brkRate = brakeCmd > this.brakeSmooth ? 7.5 : 9.5;
    this.throttleSmooth += (throttleCmd - this.throttleSmooth) * (1 - Math.exp(-thrRate * safeDt));
    this.brakeSmooth += (brakeCmd - this.brakeSmooth) * (1 - Math.exp(-brkRate * safeDt));

    car.brakeCmd = this.brakeSmooth < 0.012 ? 0 : clamp(this.brakeSmooth, 0, 1);
    car.throttleCmd = clamp(this.throttleSmooth, 0, 1);
    car.handbrakeCmd = handbrakeCmd;
  }
}
