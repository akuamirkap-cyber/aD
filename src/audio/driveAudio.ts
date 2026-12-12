import { sound, type AcousticEnv, type BmwEngine } from "./bmw/sound";
import { LAYER_GAINS, rivalAudio } from "./rivalAudio";

/**
 * Feeds the M acoustic core from the car being driven — the game-side half of the original
 * `createBmwDriveAudio()`: same inputs (throttle, brake, steer, handbrake, kerb, skid), same
 * configuration (M-DCT in auto, Sport+, DSC on, bumpy road), plus the vehicle's actual road speed,
 * driven wheel speed, RPM, gear, air state, and pace multiplier so the audio tracks the car 1:1.
 */
export interface DriveSample {
  throttle: number;
  brake: number;
  /** -1..1 */
  steer: number;
  handbrake: boolean;
  /** wheels on the rumble strip at the road edge */
  kerb: boolean;
  /** 0..1 tyre slide (squeal) */
  skid: number;
  /** road speed, m/s (scaled for visual pace when pace > 1) */
  speed: number;
  /** driven wheel surface speed, m/s (captures wheelspin during drifts) */
  wheelSpeed?: number;
  /** live engine RPM from the vehicle physics */
  rpm?: number;
  /** live gear (1..6) from the vehicle physics */
  gear?: number;
  /** car is currently airborne */
  air?: boolean;
  /** simulation pace multiplier (1..3) */
  pace?: number;
  /** car is held on the starting grid waiting for lights */
  onGrid?: boolean;
  /** cockpit camera: the cabin filter */
  interior: boolean;
  /** camera-to-car distance (m) for realistic attenuation, Doppler & valley echo */
  dist?: number;
  /** stereo pan -1 (left) .. +1 (right) relative to camera view */
  pan?: number;
  /** exhaust directivity -1 (approaching hood) .. +1 (behind tailpipe) */
  rearDot?: number;
  /** detached/trackside/cinematic camera flag */
  detached?: boolean;
  /** Doppler strength 0..1 */
  doppler?: number;
  /** extra outdoor echo/reverb multiplier */
  reverbScale?: number;
  /** stage acoustic environment character */
  env?: AcousticEnv;
}

export type EngineId = BmwEngine;
type Msg = Record<string, unknown>;

let enabled = true;
let started = false;
let view = 0;
let engine: EngineId = "s55";
let passTail = 20;
let latestSample: DriveSample | null = null;
const lastSync = { v: -1, vw: -1, rpm: -1, gear: -1, air: -1, pace: -1, grid: -1 };
const sent = { throttle: 0, brake: 0, steer: 0, handbrake: 0, kerb: 0, skid: 0 };

function postInputs(patch: Partial<typeof sent>) {
  Object.assign(sent, patch);
  if (sound.ready) sound.post({ t: "in", v: { ...sent } });
}

function resetSyncCache() {
  lastSync.v = -1;
  lastSync.vw = -1;
  lastSync.rpm = -1;
  lastSync.gear = -1;
  lastSync.air = -1;
  lastSync.pace = -1;
  lastSync.grid = -1;
}

function volume() {
  return enabled && !(typeof document !== "undefined" && document.hidden) ? 1 : 0;
}

export const driveAudio = {
  get enabled() {
    return enabled;
  },
  get started() {
    return started;
  },
  get engine() {
    return engine;
  },
  /** live state reported by the core (rpm, gear, ...) */
  get state() {
    return sound.state;
  },

  /** Must be called from a user gesture (click / key): creates the audio context and starts the engine. */
  unlock(): Promise<void> {
    if (!enabled || typeof AudioContext === "undefined") return Promise.resolve();
    return sound.init().then(() => {
      if (!started) {
        started = true;
        sound.setCfg({ engine, trans: "dct", auto: 1, mode: 2, dsc: 1, bumpy: 1, view });
        sound.setPassTail(passTail);
        rivalAudio.setPassTail(passTail);
        sound.setLayerGains(LAYER_GAINS); // tyre squeal turned down
        const rolling = !!latestSample && !latestSample.onGrid && latestSample.speed > 1.5;
        if (rolling) {
          // Car is already driving at speed on stage: engage immediately at its live RPM and gear
          sound.post({ t: "run" });
          sound.setVolume(volume());
          driveAudio.sample(latestSample!);
          return;
        }
        sound.cmd("start");
      }
      sound.setVolume(volume());
      postInputs({});
    });
  },

  sample(s: DriveSample) {
    latestSample = s;
    if (!sound.ready || !enabled || !started) return;
    const v = s.interior ? 1 : 0;
    if (v !== view) {
      view = v;
      sound.setCfg({ view: v });
    }
    sound.setSpatial({
      dist: s.dist ?? (s.interior ? 0 : 6),
      pan: s.pan ?? 0,
      rearDot: s.rearDot ?? (s.interior ? 0 : 0.8),
      interior: s.interior,
      detached: s.detached ?? false,
      doppler: s.doppler ?? 0,
      reverbScale: s.reverbScale ?? 1,
      speed: s.speed,
      skid: s.skid,
      air: !!s.air,
      env: s.env ?? "forest",
    });
    const next = {
      throttle: Math.round(Math.max(0, Math.min(1, s.throttle)) * 100) / 100,
      brake: Math.round(Math.max(0, Math.min(1, s.brake)) * 100) / 100,
      steer: Math.round(Math.max(-1, Math.min(1, s.steer)) * 100) / 100,
      handbrake: s.handbrake ? 1 : 0,
      kerb: s.kerb ? 1 : 0,
      skid: Math.round(Math.max(0, Math.min(1, s.skid)) * 100) / 100,
    };
    // M-DCT in "D": throttle (or a rolling car) in neutral engages a gear in legacy mode
    if (s.rpm === undefined && sound.state.gear === 0 && sound.state.es === 3 && (next.throttle > 0.25 || s.speed > 2)) sound.cmd("up");
    const diff: Msg = {};
    let any = false;
    (Object.keys(next) as (keyof typeof next)[]).forEach((k) => {
      if (sent[k] !== next[k]) {
        sent[k] = next[k];
        diff[k] = next[k];
        any = true;
      }
    });
    if (any) postInputs(diff);

    const sv = Math.round(Math.max(0, s.speed) * 50) / 50;
    const sw = Math.round(Math.max(0, s.wheelSpeed ?? s.speed) * 50) / 50;
    const sr = s.rpm !== undefined ? Math.round(Math.max(0, s.rpm) / 5) * 5 : -1;
    const sg = s.gear !== undefined ? s.gear : -1;
    const sair = s.air ? 1 : 0;
    const space = s.pace ?? 1;
    const sgrid = s.onGrid ? 1 : 0;

    if (
      sv !== lastSync.v ||
      sw !== lastSync.vw ||
      sr !== lastSync.rpm ||
      sg !== lastSync.gear ||
      sair !== lastSync.air ||
      space !== lastSync.pace ||
      sgrid !== lastSync.grid
    ) {
      lastSync.v = sv;
      lastSync.vw = sw;
      lastSync.rpm = sr;
      lastSync.gear = sg;
      lastSync.air = sair;
      lastSync.pace = space;
      lastSync.grid = sgrid;

      const msg: Msg = { t: "sync", v: sv, air: sair, pace: space, grid: sgrid, on: 1 };
      if (sr >= 0 && sg >= 0) {
        msg.vw = sw;
        msg.rpm = sr;
        msg.gear = sg;
      }
      sound.post(msg);
    }
  },

  /** Back on the grid (restart / new stage): the core's car is put back at rest in neutral. */
  grid() {
    if (sound.ready && started) {
      sound.cmd("grid");
      sound.resetSpatial();
      resetSyncCache();
    }
    rivalAudio.grid();
  },

  /** suspension thud (landing after a jump, contact) */
  bump() {
    if (sound.ready && started && enabled) sound.cmd("bump");
  },

  /** nobody is driving (stage loading): off the pedals, engine idles */
  idle() {
    if (!sound.ready || !started) return;
    postInputs({ throttle: 0, brake: 0, steer: 0, handbrake: 0, kerb: 0, skid: 0 });
    sound.post({ t: "sync", v: 0, vw: 0, rpm: 0, gear: 1, air: 0, pace: 1, grid: 0, on: 1 });
    sound.resetSpatial();
    resetSyncCache();
    rivalAudio.silence();
  },

  get passTail() {
    return passTail;
  },

  setPassTail(pct: number) {
    passTail = Math.max(0, Math.min(60, Math.round(pct)));
    sound.setPassTail(passTail);
    rivalAudio.setPassTail(passTail);
  },

  setEngine(e: EngineId) {
    engine = e;
    if (started) sound.setCfg({ engine: e, trans: "dct", auto: 1 });
  },

  setEnabled(value: boolean) {
    enabled = value;
    rivalAudio.setEnabled(value);
    if (started) {
      sound.setVolume(volume());
      sound.post({ t: "sleep", v: value ? 0 : 1 }); // a muted engine costs nothing
    }
  },
};

if (typeof document !== "undefined") {
  // a hidden tab stops rendering frames: do not leave the engine screaming on its last input
  document.addEventListener("visibilitychange", () => {
    if (started) sound.setVolume(volume());
    if (document.hidden) rivalAudio.silence();
  });
}
