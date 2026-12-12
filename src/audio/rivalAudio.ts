import { sound, type AcousticEnv, type BmwEngine } from "./bmw/sound";

/**
 * Engine sound for the rival cars. Every rival owns an instance of the same acoustic core as the
 * player's car (so it has its own revs, gears, turbo, pops and tyre squeal, following its own
 * speed and pedals), placed in space relative to the camera:
 *
 *   distance   level falls off with 1 / distance plus close-pass punch when blasting past
 *   air        crisp air absorption preserving exhaust bark & crackle
 *   direction  stereo pan across left/right flybys + front-intake vs rear-exhaust tone
 *   speed      razor-sharp Doppler pitch swoop + close-pass whoosh & gravel/spray burst
 */
export interface RivalSample {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
  skid: number;
  /** road speed, m/s */
  speed: number;
  /** driven wheel speed, m/s */
  wheelSpeed?: number;
  /** live engine RPM */
  rpm?: number;
  /** live gear (1..6) */
  gear?: number;
  /** airborne flag */
  air?: boolean;
  /** simulation pace multiplier */
  pace?: number;
  /** held on the starting grid */
  onGrid?: boolean;
  /** camera to car, m */
  dist: number;
  /** -1 (left of the view) .. 1 (right) */
  pan: number;
  /** exhaust directivity: -1 (approaching hood) .. +1 (behind tailpipe) */
  rearDot?: number;
  /** outdoor surface/environment acoustic character */
  env?: AcousticEnv;
}

/**
 * Layer gains of the core: tuned for crisp ("renyah") rally rasp, exhaust overrun crackle/pops,
 * turbo spool/BOV flutter, sequential gear whine, and drift tyre bite.
 */
export const LAYER_GAINS: number[] = (() => {
  const g = new Array(15).fill(1);
  g[1] = 1.06; // punchy idle/low-end body
  g[2] = 1.24; // mid-range throttle growl
  g[3] = 1.36; // high-RPM metallic rally exhaust scream
  g[4] = 0.82; // crisp controlled overrun burble (no drowning)
  g[5] = 0.90; // throttle-resume exhaust pop
  g[6] = 0.92; // subtle turbo spool whistle
  g[7] = 1.14; // blow-off valve flutter
  g[8] = 1.24; // carbon airbox intake bite
  g[9] = 0.94; // crisp DCT shift bark
  g[11] = 1.16; // sequential transmission whine
  g[12] = 0.66; // halo-36 expressive drift tyre squeal & bite
  return g;
})();

const RANGE = 180; // m: beyond this a rival is not rendered at all
const REF = 6.6; // m: distance reference for fast close-pass crescendo
const DOPPLER = 0.98;
const LEVEL = 1.02;
const ENGINES: BmwEngine[] = ["s63", "s54", "s55", "s63", "s55", "s54", "s63"];
const KEYS = ["throttle", "brake", "steer", "handbrake", "kerb", "skid"] as const;

interface Voice {
  port: MessagePort;
  delay: DelayNode;
  lp: BiquadFilterNode;
  exhaustEq: BiquadFilterNode;
  barkEq: BiquadFilterNode;
  biteShelf: BiquadFilterNode;
  gain: GainNode;
  revSend: GainNode;
  pan: StereoPannerNode;
  asleep: boolean;
  /** time at which a faded-out voice stops rendering */
  sleepAt: number;
  muteUntil: number;
  sent: Record<string, number>;
  lastV: number;
  lastVw: number;
  lastRpm: number;
  lastGear: number;
  lastAir: number;
  lastPace: number;
  lastGrid: number;
  prevDist: number;
  upAt: number;
  gear: number;
  es: number;
}

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

function makeRivalNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = sr * 2;
  const buf = ctx.createBuffer(2, len, sr);
  let s = 91827364 >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const w = rnd() * 2 - 1;
      const grit = rnd() > 0.985 ? (rnd() * 2 - 1) * 1.65 : 0;
      d[i] = clamp(w * 0.72 + grit * 0.45, -1, 1);
    }
  }
  return buf;
}

class RivalAudio {
  /** rivals that may sound at once (adapts to the measured audio load: 1..7) */
  maxVoices = 3;
  /** audio-thread load per running engine, 0..1 (0 = not measured) */
  perCore = 0;
  private voices: Voice[] = [];
  private want: (RivalSample | null)[] = [];
  private bus: GainNode | null = null;
  private ctx: AudioContext | null = null;
  private whooshBp: BiquadFilterNode | null = null;
  private whooshGain: GainNode | null = null;
  private whooshPan: StereoPannerNode | null = null;
  private scrubBp: BiquadFilterNode | null = null;
  private scrubHigh: BiquadFilterNode | null = null;
  private scrubGain: GainNode | null = null;
  private scrubPan: StereoPannerNode | null = null;
  private active = false;
  private enabled = true;
  private passTailPct = 20;
  private lastT = 0;
  private order: number[] = [];

  get awake() {
    let n = 0;
    for (const v of this.voices) if (!v.asleep) n++;
    return n;
  }

  get count() {
    return this.voices.length;
  }

  /** levels for inspection: [gain, pan, cutoff Hz, delay s] per voice */
  debug() {
    return this.voices.map((v) => (v.asleep ? null : [+v.gain.gain.value.toFixed(3), +v.pan.pan.value.toFixed(2), Math.round(v.lp.frequency.value), +v.delay.delayTime.value.toFixed(3), v.gear]));
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) this.silence();
  }

  setPassTail(pct: number) {
    this.passTailPct = clamp(pct, 0, 60);
  }

  setActive(on: boolean) {
    this.active = on;
  }

  private build(n: number) {
    const ctx = sound.ctx;
    if (!ctx || !sound.ready || sound.backend !== "worklet") return false;
    if (this.ctx !== ctx) {
      this.ctx = ctx;
      this.voices = [];
      this.bus = ctx.createGain();
      this.bus.gain.value = 1;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -1.8;
      comp.knee.value = 9;
      comp.ratio.value = 2.2;
      comp.attack.value = 0.003;
      comp.release.value = 0.12;
      this.bus.connect(comp);
      comp.connect(ctx.destination);

      // Shared close-pass aerodynamic whoosh + gravel/spray scrub for tight wheel-to-wheel rival passes
      const noiseBuf = makeRivalNoiseBuffer(ctx);
      const whooshSrc = ctx.createBufferSource();
      whooshSrc.buffer = noiseBuf;
      whooshSrc.loop = true;
      const whooshBp = ctx.createBiquadFilter();
      whooshBp.type = "bandpass";
      whooshBp.frequency.value = 460;
      whooshBp.Q.value = 0.78;
      const whooshGain = ctx.createGain();
      whooshGain.gain.value = 0;
      const whooshPan = ctx.createStereoPanner();
      whooshSrc.connect(whooshBp);
      whooshBp.connect(whooshGain);
      whooshGain.connect(whooshPan);
      whooshPan.connect(comp);
      whooshSrc.start();

      const scrubSrc = ctx.createBufferSource();
      scrubSrc.buffer = noiseBuf;
      scrubSrc.loop = true;
      const scrubBp = ctx.createBiquadFilter();
      scrubBp.type = "bandpass";
      scrubBp.frequency.value = 2100;
      scrubBp.Q.value = 0.65;
      const scrubHigh = ctx.createBiquadFilter();
      scrubHigh.type = "highshelf";
      scrubHigh.frequency.value = 3200;
      scrubHigh.gain.value = 4.0;
      const scrubGain = ctx.createGain();
      scrubGain.gain.value = 0;
      const scrubPan = ctx.createStereoPanner();
      scrubSrc.connect(scrubBp);
      scrubBp.connect(scrubHigh);
      scrubHigh.connect(scrubGain);
      scrubGain.connect(scrubPan);
      scrubPan.connect(comp);
      scrubSrc.start();

      this.whooshBp = whooshBp;
      this.whooshGain = whooshGain;
      this.whooshPan = whooshPan;
      this.scrubBp = scrubBp;
      this.scrubHigh = scrubHigh;
      this.scrubGain = scrubGain;
      this.scrubPan = scrubPan;

      // live audio-thread load (Chromium): how many engines can this machine run?
      const rc = (ctx as unknown as { renderCapacity?: { start(o: { updateInterval: number }): void; addEventListener(t: string, f: (e: { averageLoad: number; underrunRatio: number }) => void): void } }).renderCapacity;
      if (rc && typeof rc.start === "function") {
        rc.addEventListener("update", (e) => {
          const per = e.averageLoad / (1 + this.awake);
          this.perCore = this.perCore ? this.perCore * 0.7 + per * 0.3 : per;
          let fit = Math.floor(0.55 / Math.max(this.perCore, 0.01)) - 1;
          if (e.underrunRatio > 0.02) fit = Math.min(fit, this.maxVoices - 1);
          this.maxVoices = clamp(fit, 1, 7);
        });
        try {
          rc.start({ updateInterval: 1 });
        } catch {
          /* keep the default */
        }
      }
    }
    while (this.voices.length < n) {
      const i = this.voices.length;
      const node = new AudioWorkletNode(ctx, "bmw-core", { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      const delay = ctx.createDelay(1);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 0.55;
      lp.frequency.value = 8000;
      const exhaustEq = ctx.createBiquadFilter();
      exhaustEq.type = "peaking";
      exhaustEq.frequency.value = 190;
      exhaustEq.Q.value = 0.85;
      exhaustEq.gain.value = 0;
      const barkEq = ctx.createBiquadFilter();
      barkEq.type = "peaking";
      barkEq.frequency.value = 2220;
      barkEq.Q.value = 0.88;
      barkEq.gain.value = 0;
      const biteShelf = ctx.createBiquadFilter();
      biteShelf.type = "highshelf";
      biteShelf.frequency.value = 3900;
      biteShelf.gain.value = 0;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const revSend = ctx.createGain();
      revSend.gain.value = 0;
      const pan = ctx.createStereoPanner();
      node.connect(delay);
      delay.connect(lp);
      lp.connect(exhaustEq);
      exhaustEq.connect(barkEq);
      barkEq.connect(biteShelf);
      biteShelf.connect(gain);
      lp.connect(revSend);
      if (sound.farReverbIn) revSend.connect(sound.farReverbIn);
      gain.connect(pan);
      pan.connect(this.bus!);
      const v: Voice = {
        port: node.port,
        delay,
        lp,
        exhaustEq,
        barkEq,
        biteShelf,
        gain,
        revSend,
        pan,
        asleep: true,
        sleepAt: 0,
        muteUntil: 0,
        sent: {},
        lastV: -1,
        lastVw: -1,
        lastRpm: -1,
        lastGear: -1,
        lastAir: -1,
        lastPace: -1,
        lastGrid: -1,
        prevDist: 0,
        upAt: 0,
        gear: 0,
        es: 3,
      };
      node.port.onmessage = (e) => {
        v.gear = e.data.gear;
        v.es = e.data.es;
      };
      node.port.postMessage({ t: "master", v: 1.15 });
      node.port.postMessage({ t: "cfg", v: { engine: ENGINES[i % ENGINES.length], trans: "dct", auto: 1, mode: 2, dsc: 1, bumpy: 0, view: 0 } });
      node.port.postMessage({ t: "lg", v: LAYER_GAINS });
      node.port.postMessage({ t: "run" });
      node.port.postMessage({ t: "sleep", v: 1 });
      this.voices.push(v);
    }
    return true;
  }

  /** what rival i is doing this frame (call for every rival, then commit) */
  sample(i: number, s: RivalSample) {
    this.want[i] = s;
  }

  /** all rivals quiet at once (stage change, mute, hidden tab) */
  silence() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const v of this.voices) {
      v.gain.gain.cancelScheduledValues(now);
      v.gain.gain.setTargetAtTime(0, now, 0.03);
      v.revSend.gain.cancelScheduledValues(now);
      v.revSend.gain.setTargetAtTime(0, now, 0.04);
      if (!v.asleep) {
        v.asleep = true;
        v.sleepAt = 0;
        v.port.postMessage({ t: "sleep", v: 1 });
      }
    }
    this.whooshGain?.gain.setTargetAtTime(0, now, 0.03);
    this.scrubGain?.gain.setTargetAtTime(0, now, 0.03);
    this.want.length = 0;
  }

  /** back on the grid */
  grid() {
    for (const v of this.voices) {
      v.port.postMessage({ t: "cmd", c: "grid" });
      v.lastV = -1;
      v.lastVw = -1;
      v.lastRpm = -1;
      v.lastGear = -1;
      v.lastAir = -1;
      v.lastPace = -1;
      v.lastGrid = -1;
      v.gear = 0;
    }
  }

  /** apply this frame's samples: who is audible, how loud, from where */
  commit() {
    const n = this.want.length;
    if (!this.active || !this.enabled || n === 0) {
      if (this.awake) this.silence();
      else if (this.ctx) {
        const now = this.ctx.currentTime;
        this.whooshGain?.gain.setTargetAtTime(0, now, 0.04);
        this.scrubGain?.gain.setTargetAtTime(0, now, 0.04);
      }
      this.want.length = 0;
      return;
    }
    if (this.voices.length < n && !this.build(n)) {
      this.want.length = 0;
      return;
    }
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const dt = clamp(now - this.lastT, 0.004, 0.2);
    this.lastT = now;
    // nearest first; a voice that is already sounding keeps its place against a slightly nearer one
    const order = this.order;
    order.length = 0;
    for (let i = 0; i < n; i++) order.push(i);
    const key = (i: number) => (this.want[i] ? this.want[i]!.dist * (this.voices[i].asleep ? 1 : 0.8) : 1e9);
    order.sort((a, b) => key(a) - key(b));
    let used = 0;
    let bestWhoosh = 0;
    let bestWhooshFreq = 460;
    let bestWhooshPan = 0;
    let bestScrub = 0;
    let bestScrubFreq = 2100;
    let bestScrubShelf = 4.0;
    let bestScrubPan = 0;
    const tailK = clamp(this.passTailPct, 0, 60) / 100;
    const effRange = RANGE * (1 + tailK * 0.75);
    for (const i of order) {
      const s = this.want[i];
      const v = this.voices[i];
      const audible = !!s && s.dist < effRange && used < this.maxVoices;
      if (!audible || !s) {
        if (!v.asleep) {
          v.asleep = true;
          v.sleepAt = now + 0.3;
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setTargetAtTime(0, now, 0.05);
          v.revSend.gain.cancelScheduledValues(now);
          v.revSend.gain.setTargetAtTime(0, now, 0.06);
        } else if (v.sleepAt > 0 && now > v.sleepAt) {
          v.sleepAt = 0;
          v.port.postMessage({ t: "sleep", v: 1 });
        }
        continue;
      }
      used++;
      const dd = clamp((s.dist / 343) * clamp(DOPPLER / Math.pow(Math.max(1, s.pace ?? 1), 0.30), 0.70, 0.98), 0, 0.95);
      if (v.asleep) {
        // wake up: full state, delay line set for the current distance
        v.asleep = false;
        v.sleepAt = 0;
        v.port.postMessage({ t: "sleep", v: 0 });
        v.sent = {};
        v.lastV = -1;
        v.lastVw = -1;
        v.lastRpm = -1;
        v.lastGear = -1;
        v.lastAir = -1;
        v.lastPace = -1;
        v.lastGrid = -1;
        v.prevDist = s.dist;
        v.delay.delayTime.cancelScheduledValues(now);
        v.delay.delayTime.setValueAtTime(dd, now);
      }
      // ---- the car's controls (same quantisation as the player's car)
      const next: Record<string, number> = {
        throttle: Math.round(clamp(s.throttle, 0, 1) * 100) / 100,
        brake: Math.round(clamp(s.brake, 0, 1) * 100) / 100,
        steer: Math.round(clamp(s.steer, -1, 1) * 100) / 100,
        handbrake: s.handbrake ? 1 : 0,
        kerb: 0,
        skid: Math.round(clamp(s.skid, 0, 1) * 100) / 100,
      };
      let diff: Record<string, number> | null = null;
      for (const k of KEYS) {
        if (v.sent[k] !== next[k]) {
          v.sent[k] = next[k];
          (diff ??= {})[k] = next[k];
        }
      }
      if (diff) v.port.postMessage({ t: "in", v: diff });
      const sv = Math.round(Math.max(0, s.speed) * 50) / 50;
      const sw = Math.round(Math.max(0, s.wheelSpeed ?? s.speed) * 50) / 50;
      const sr = s.rpm !== undefined ? Math.round(Math.max(0, s.rpm) / 10) * 10 : -1;
      const sg = s.gear !== undefined ? s.gear : -1;
      const sair = s.air ? 1 : 0;
      const space = s.pace ?? 1;
      const sgrid = s.onGrid ? 1 : 0;
      if (
        sv !== v.lastV ||
        sw !== v.lastVw ||
        sr !== v.lastRpm ||
        sg !== v.lastGear ||
        sair !== v.lastAir ||
        space !== v.lastPace ||
        sgrid !== v.lastGrid
      ) {
        v.lastV = sv;
        v.lastVw = sw;
        v.lastRpm = sr;
        v.lastGear = sg;
        v.lastAir = sair;
        v.lastPace = space;
        v.lastGrid = sgrid;
        const msg: Record<string, unknown> = { t: "sync", v: sv, air: sair, pace: space, grid: sgrid, on: 1 };
        if (sr >= 0 && sg >= 0) {
          msg.vw = sw;
          msg.rpm = sr;
          msg.gear = sg;
        }
        v.port.postMessage(msg);
      }
      if (s.rpm === undefined && v.gear === 0 && v.es === 3 && (next.throttle > 0.25 || s.speed > 2) && now > v.upAt) {
        v.upAt = now + 0.3;
        v.port.postMessage({ t: "cmd", c: "up" });
      }
      // ---- spatial placement, directivity, close-pass punch & crispy air roll-off
      const dist = Math.max(0.5, s.dist);
      const firstFrame = v.prevDist <= 0;
      const jump = !firstFrame && Math.abs(dist - v.prevDist) / dt > 380; // camera cut / car put back on the road
      const velToward = !firstFrame && !jump ? clamp((v.prevDist - dist) / dt, -95, 95) : 0;
      const approachK = clamp(velToward / 38, 0, 1);
      const departK = clamp(-velToward / 38, 0, 1);
      v.prevDist = dist;

      const closeProx = 1 - clamp((dist - 1.8) / 12.0, 0, 1);
      const speedK = clamp(s.speed / 24, 0, 1.25);
      const rear = clamp(s.rearDot ?? 0.2, -1, 1);
      const recedeW = clamp(0.32 + 0.68 * (rear * 0.5 + 0.5) + departK * 0.40, 0.30, 1.35);
      const tailScale = 1 + tailK * recedeW * 1.15;
      const beyond = Math.max(0, dist - 5.2);
      const refEff = REF * (1 + (tailScale - 1) * 0.90);
      const beyondPow = 0.95 - clamp(tailK * recedeW * 0.10, 0, 0.09);
      const beyondRate = 0.86 / (1 + (tailScale - 1) * 0.85);
      const inv = refEff / (refEff + Math.pow(beyond, beyondPow) * beyondRate);
      const flybyPunch = Math.pow(closeProx, 1.45) * speedK * 0.42;
      const farFade = clamp((effRange - dist) / (effRange * 0.25), 0, 1);
      const directivityLevel = 0.90 + 0.20 * (rear * 0.5 + 0.5);
      const g = clamp((LEVEL * inv + flybyPunch) * farFade * directivityLevel, 0, 1.36);
      const closeDuck = 0.55 + 0.50 * clamp((dist - 6) / 18, 0, 1);
      const revLevel = 0.08 * closeDuck * g * (1 + tailK * 0.5);
      const panVal = clamp(s.pan, -0.94, 0.94);

      if (jump) {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setTargetAtTime(0, now, 0.004);
        v.revSend.gain.cancelScheduledValues(now);
        v.revSend.gain.setTargetAtTime(0, now, 0.004);
        v.delay.delayTime.cancelScheduledValues(now);
        v.delay.delayTime.setValueAtTime(dd, now + 0.018);
        v.muteUntil = now + 0.045;
      } else if (now >= v.muteUntil) {
        v.gain.gain.setTargetAtTime(g, now, 0.018);
        v.revSend.gain.setTargetAtTime(revLevel, now, 0.06);
        v.delay.delayTime.setTargetAtTime(dd, now, 0.020);
      }

      v.exhaustEq.gain.setTargetAtTime(clamp(rear * 3.0 + closeProx * speedK * 2.1, -2.0, 3.8), now, 0.045);
      v.barkEq.gain.setTargetAtTime(clamp(approachK * 2.2 + closeProx * 4.2 + departK * 1.8, 0, 5.2), now, 0.045);
      v.biteShelf.gain.setTargetAtTime(clamp(closeProx * 2.8 + (rear > 0 ? 1.0 : 0.6), -0.6, 3.6), now, 0.05);
      const lpTau = (rear > 0 ? 90 : 104) * (1 + (tailScale - 1) * 0.85);
      v.lp.frequency.setTargetAtTime(clamp(20000 * Math.exp(-Math.max(0, dist - 10) / lpTau), 2400, 20000), now, 0.05);
      v.pan.pan.setTargetAtTime(panVal, now, 0.03);

      // Subtle aerodynamic accent + crisp gravel/tyre drift bite for close rival passes
      const wAmt = !s.onGrid ? clamp(Math.pow(closeProx, 2.2) * clamp((s.speed - 14) / 28, 0, 1.1) * 0.085, 0, 0.085) : 0;
      if (wAmt > bestWhoosh) {
        bestWhoosh = wAmt;
        bestWhooshFreq = 460 + closeProx * 590 + clamp(s.speed * 5, 0, 220);
        bestWhooshPan = panVal;
      }
      const env = s.env ?? "forest";
      const envBase = env === "wet" ? 0.19 : env === "canyon" ? 0.14 : env === "snow" ? 0.13 : 0.20;
      const distFall = 1 / (1 + Math.pow(Math.max(0, dist - 3.5) / 15, 1.35));
      const scAmt = !s.air && !s.onGrid
        ? clamp(Math.pow(clamp(s.skid, 0, 1), 0.78) * clamp(s.speed / 12, 0.15, 1.15) * envBase * distFall * (0.95 + closeProx * 0.95), 0, 0.24)
        : 0;
      if (scAmt > bestScrub) {
        bestScrub = scAmt;
        const baseFreq = env === "wet" ? 2800 : env === "canyon" ? 2200 : env === "snow" ? 1500 : 2150;
        bestScrubFreq = clamp(baseFreq * Math.exp(-Math.max(0, dist - 6) / 65), 850, 4200);
        bestScrubShelf = env === "wet" ? 5.0 : env === "snow" ? -2.0 : env === "canyon" ? 3.5 : 4.5;
        bestScrubPan = panVal;
      }
    }
    this.whooshBp?.frequency.setTargetAtTime(bestWhooshFreq, now, 0.035);
    this.whooshGain?.gain.setTargetAtTime(bestWhoosh, now, 0.028);
    this.whooshPan?.pan.setTargetAtTime(bestWhooshPan, now, 0.028);
    this.scrubBp?.frequency.setTargetAtTime(bestScrubFreq, now, 0.05);
    this.scrubHigh?.gain.setTargetAtTime(bestScrubShelf, now, 0.1);
    this.scrubGain?.gain.setTargetAtTime(bestScrub, now, 0.035);
    this.scrubPan?.pan.setTargetAtTime(bestScrubPan, now, 0.035);
    this.want.length = 0;
  }
}

export const rivalAudio = new RivalAudio();
if (typeof window !== "undefined") (window as unknown as { __rivalAudio?: RivalAudio }).__rivalAudio = rivalAudio;
