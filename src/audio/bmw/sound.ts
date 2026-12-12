/*
 * Sound engine of the "halo-simple" rally project (bmw/sound.ts), tuned for crisp,
 * raw, punchy open-air WRC trackside acoustics:
 *   - Clean speed-of-sound Doppler flyby pitch swoop (no muddy warble)
 *   - Inverse-distance attenuation + visceral close-pass roar & exhaust bark
 *   - Natural air-absorption low-pass (keeps engine rasp & crackle alive at distance)
 *   - Front-intake vs rear-exhaust directivity tone shaping
 *   - Stereo panning across left/right camera sweeps
 *   - Light, neutral, open-air outdoor reflection (ZERO indoor hall or underwater "whale" wash!)
 *   - Crisp proximity-boosted drift scrub (gravel shower / wet spray / asphalt rubber) + subtle flyby air whoosh
 *   - Clickless camera-cut protection
 */
import coreRaw from './core.worklet.js?raw';
import syncAddon from './sync.addon.js?raw';

const coreSrc = coreRaw + '\n' + syncAddon;

/** Keadaan simulasi mesin/kendaraan yang dilaporkan oleh inti audio (sama dengan repo BMW). */
export interface SimState {
  rpm: number; v: number; gas: number; gear: number; sh: number; cl: number;
  thr: number; brk: number; steer: number; boost: number; spool: number;
  load: number; cold: number; es: number; lim: number; launch: number;
  tc: number; sr: number; sf: number; beta: number; ax: number; ay: number;
  tq: number; fire: number; m: number[]; deny: number; bump: number; vw: number; burble: number; dist: number;
}

export type BmwEngine = 's55' | 's54' | 's63';
export type BmwTrans = 'dct' | 'mt';
export type BmwCfg = { engine: BmwEngine; trans: BmwTrans };
export type AcousticEnv = 'forest' | 'canyon' | 'snow' | 'wet';

export interface SpatialAcousticParams {
  /** Camera-to-car distance in meters */
  dist: number;
  /** Stereo pan: -1 (left of screen) .. +1 (right of screen) */
  pan: number;
  /** Exhaust directivity: -1 (approaching hood/intake) .. +1 (behind tailpipe) */
  rearDot: number;
  /** Interior cockpit camera flag */
  interior: boolean;
  /** Camera is a detached/cinematic/trackside shot */
  detached: boolean;
  /** Doppler effect strength 0..1 */
  doppler: number;
  /** Extra outdoor reflection multiplier */
  reverbScale: number;
  /** Car speed in m/s */
  speed: number;
  /** Tyre drift/slide intensity 0..1 */
  skid: number;
  /** True when car is airborne (silences surface scrub) */
  air: boolean;
  /** Outdoor acoustic environment / surface character */
  env: AcousticEnv;
}

type Msg = Record<string, unknown>;
interface CoreLike { onMessage(m: Msg): void; render(l: Float32Array, r: Float32Array, n: number): void; post: ((m: SimState) => void) | null }

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Clean, neutral short outdoor reflection (trees/bank/pit-wall, ~0.75s, zero muddy drone). */
function makeOutdoorImpulse(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.78);
  const buf = ctx.createBuffer(2, len, sr);
  const rnd = makeRng(42071);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    let hp = 0;
    for (let i = Math.floor(sr * 0.016); i < len; i++) {
      const t = i / sr;
      // Keep natural crisp open-air brightness (no dark underwater sweep)
      lp += (rnd() * 2 - 1 - lp) * (0.42 * Math.exp(-t * 3.8) + 0.14);
      hp += (lp - hp) * 0.032;
      d[i] = (lp - hp) * Math.exp(-t * 6.8) * 0.36;
    }
    const taps =
      ch === 0
        ? [[0.024, 0.42], [0.058, 0.24], [0.118, 0.12]]
        : [[0.031, 0.40], [0.071, 0.22], [0.142, 0.11]];
    for (const [t, a] of taps) {
      const i = Math.floor(t * sr);
      if (i + 1 < len) {
        d[i] += a;
        d[i + 1] -= a * 0.42;
      }
    }
  }
  return buf;
}

/** Looping stereo noise buffer for crisp gravel drift shower, wet spray hiss, and subtle flyby air whoosh. */
function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = sr * 2;
  const buf = ctx.createBuffer(2, len, sr);
  const rnd = makeRng(77319);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const w = rnd() * 2 - 1;
      const grit = rnd() > 0.986 ? (rnd() * 2 - 1) * 1.65 : 0;
      d[i] = clamp(w * 0.72 + grit * 0.45, -1, 1);
    }
  }
  return buf;
}

class SoundEngine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  /** Shared light outdoor reflection bus so rival / tandem cars sit in the same open-air space. */
  farReverbIn: GainNode | null = null;
  state: SimState = { rpm: 0, v: 0, gas: 0, gear: 0, sh: 0, cl: 0, thr: 0, brk: 0, steer: 0, boost: 0, spool: 0, load: 0, cold: 1, es: 0, lim: 0, launch: 0, tc: 0, sr: 0, sf: 0, beta: 0, ax: 0, ay: 0, tq: 0, fire: 0, m: new Array(15).fill(0), deny: 0, bump: 0, vw: 0, burble: 0, dist: 0 };
  fire = 0;
  backend: 'worklet' | 'script' | 'none' = 'none';
  ready = false;
  private port: MessagePort | null = null;
  private core: CoreLike | null = null;
  private initP: Promise<void> | null = null;
  private cfg: Record<string, unknown> = {};
  private lg: number[] | null = null;
  private vol = 1;
  private wet = 0.11;
  private passTailPct = 20;

  // Master & spatial audio nodes
  private outGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private dopplerDelay: DelayNode | null = null;
  private airLp: BiquadFilterNode | null = null;
  private distHp: BiquadFilterNode | null = null;
  private exhaustEq: BiquadFilterNode | null = null;
  private barkEq: BiquadFilterNode | null = null;
  private biteShelf: BiquadFilterNode | null = null;
  private panner: StereoPannerNode | null = null;
  private slapSend: GainNode | null = null;
  private slapLp: BiquadFilterNode | null = null;

  // Surface drift scrub (gravel crunch / wet spray / tyre rasp) + subtle aerodynamic flyby whoosh
  private scrubBp: BiquadFilterNode | null = null;
  private scrubHigh: BiquadFilterNode | null = null;
  private scrubGain: GainNode | null = null;
  private scrubPan: StereoPannerNode | null = null;
  private whooshBp: BiquadFilterNode | null = null;
  private whooshGain: GainNode | null = null;
  private whooshPan: StereoPannerNode | null = null;

  // Spatial smoothing & camera-cut tracking
  private prevDist = -1;
  private prevT = 0;
  private dryMuteUntil = 0;
  private listeners = new Set<() => void>();

  onReady(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  /** Harus dipanggil dari gesture pengguna (klik / tombol). */
  init(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state !== 'running') void this.ctx.resume();
      return this.initP ?? Promise.resolve();
    }
    this.initP = this.build();
    return this.initP;
  }

  private async build() {
    const AC: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    void ctx.resume();

    // Master output with high-headroom transparent limiter so close flybys hit hard without pumping
    const out = ctx.createGain();
    out.gain.value = this.vol;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -1.8;
    comp.knee.value = 9;
    comp.ratio.value = 2.2;
    comp.attack.value = 0.003;
    comp.release.value = 0.12;
    const an = ctx.createAnalyser();
    an.fftSize = 8192;
    an.smoothingTimeConstant = 0.55;
    an.minDecibels = -96;
    an.maxDecibels = -14;
    out.connect(comp);
    comp.connect(an);
    an.connect(ctx.destination);

    // Player spatial chain: worklet -> dopplerDelay -> distHp -> airLp -> exhaustEq -> barkEq -> dryGain -> panner -> out
    const doppler = ctx.createDelay(1.4);
    doppler.delayTime.value = 0;

    const distHp = ctx.createBiquadFilter();
    distHp.type = 'highpass';
    distHp.frequency.value = 22;
    distHp.Q.value = 0.5;

    const airLp = ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = 19500;
    airLp.Q.value = 0.55;

    // Warm low-mid chest punch & exhaust thump when behind tailpipe / passing close
    const exhaustEq = ctx.createBiquadFilter();
    exhaustEq.type = 'peaking';
    exhaustEq.frequency.value = 190;
    exhaustEq.Q.value = 0.85;
    exhaustEq.gain.value = 0;

    // Crisp upper-mid WRC exhaust bark & metallic rasp on approach & flyby
    const barkEq = ctx.createBiquadFilter();
    barkEq.type = 'peaking';
    barkEq.frequency.value = 2220;
    barkEq.Q.value = 0.88;
    barkEq.gain.value = 0;

    // Crispy top-end exhaust crackle / intake edge
    const biteShelf = ctx.createBiquadFilter();
    biteShelf.type = 'highshelf';
    biteShelf.frequency.value = 3900;
    biteShelf.gain.value = 0;

    const dryGain = ctx.createGain();
    dryGain.gain.value = 1;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;

    doppler.connect(distHp);
    distHp.connect(airLp);
    airLp.connect(exhaustEq);
    exhaustEq.connect(barkEq);
    barkEq.connect(biteShelf);
    biteShelf.connect(dryGain);
    dryGain.connect(panner);
    panner.connect(out);

    // Light, crisp, open-air outdoor reflection (zero muddy tail!)
    const reflIn = ctx.createGain();
    reflIn.gain.value = 1.0;
    const wetNear = ctx.createGain();
    wetNear.gain.value = this.wet;
    const convNear = ctx.createConvolver();
    convNear.buffer = makeOutdoorImpulse(ctx);
    const reflHp = ctx.createBiquadFilter();
    reflHp.type = 'highpass';
    reflHp.frequency.value = 320;
    const reflLp = ctx.createBiquadFilter();
    reflLp.type = 'lowpass';
    reflLp.frequency.value = 4200;

    dryGain.connect(reflIn);
    reflIn.connect(convNear);
    convNear.connect(reflHp);
    reflHp.connect(reflLp);
    reflLp.connect(wetNear);
    wetNear.connect(out);

    // Single distant treeline echo tap (zero feedback)
    const slapSend = ctx.createGain();
    slapSend.gain.value = 0.0;
    const slapHp = ctx.createBiquadFilter();
    slapHp.type = 'highpass';
    slapHp.frequency.value = 520;
    const slapLp = ctx.createBiquadFilter();
    slapLp.type = 'lowpass';
    slapLp.frequency.value = 2800;
    const slapL = ctx.createDelay(0.5);
    slapL.delayTime.value = 0.165;
    const slapR = ctx.createDelay(0.5);
    slapR.delayTime.value = 0.225;
    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.52;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.52;
    const slapOut = ctx.createGain();
    slapOut.gain.value = 0.34;

    dryGain.connect(slapSend);
    slapSend.connect(slapHp);
    slapHp.connect(slapLp);
    slapLp.connect(slapL);
    slapLp.connect(slapR);
    slapL.connect(panL);
    slapR.connect(panR);
    panL.connect(slapOut);
    panR.connect(slapOut);
    slapOut.connect(out);

    // Crisp gravel/tyre scrub accent + very light non-muffling air whoosh
    const noiseBuf = makeNoiseBuffer(ctx);
    const scrubSrc = ctx.createBufferSource();
    scrubSrc.buffer = noiseBuf;
    scrubSrc.loop = true;
    const scrubBp = ctx.createBiquadFilter();
    scrubBp.type = 'bandpass';
    scrubBp.frequency.value = 2150;
    scrubBp.Q.value = 0.68;
    const scrubHigh = ctx.createBiquadFilter();
    scrubHigh.type = 'highshelf';
    scrubHigh.frequency.value = 3200;
    scrubHigh.gain.value = 4.0;
    const scrubGain = ctx.createGain();
    scrubGain.gain.value = 0;
    const scrubPan = ctx.createStereoPanner();
    scrubSrc.connect(scrubBp);
    scrubBp.connect(scrubHigh);
    scrubHigh.connect(scrubGain);
    scrubGain.connect(scrubPan);
    scrubPan.connect(out);
    scrubSrc.start();

    const whooshSrc = ctx.createBufferSource();
    whooshSrc.buffer = noiseBuf;
    whooshSrc.loop = true;
    const whooshBp = ctx.createBiquadFilter();
    whooshBp.type = 'bandpass';
    whooshBp.frequency.value = 460;
    whooshBp.Q.value = 0.80;
    const whooshGain = ctx.createGain();
    whooshGain.gain.value = 0;
    const whooshPan = ctx.createStereoPanner();
    whooshSrc.connect(whooshBp);
    whooshBp.connect(whooshGain);
    whooshGain.connect(whooshPan);
    whooshPan.connect(out);
    whooshSrc.start();

    this.outGain = out;
    this.wetGain = wetNear;
    this.dryGain = dryGain;
    this.dopplerDelay = doppler;
    this.airLp = airLp;
    this.distHp = distHp;
    this.exhaustEq = exhaustEq;
    this.barkEq = barkEq;
    this.biteShelf = biteShelf;
    this.panner = panner;
    this.farReverbIn = reflIn;
    this.slapSend = slapSend;
    this.slapLp = slapLp;
    this.scrubBp = scrubBp;
    this.scrubHigh = scrubHigh;
    this.scrubGain = scrubGain;
    this.scrubPan = scrubPan;
    this.whooshBp = whooshBp;
    this.whooshGain = whooshGain;
    this.whooshPan = whooshPan;
    this.analyser = an;

    let node: AudioNode;
    try {
      if (!ctx.audioWorklet) throw new Error('AudioWorklet tidak tersedia');
      const url = URL.createObjectURL(new Blob([coreSrc], { type: 'application/javascript' }));
      try {
        await ctx.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const wn = new AudioWorkletNode(ctx, 'bmw-core', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      wn.port.onmessage = (e) => this.onState(e.data as SimState);
      this.port = wn.port; node = wn; this.backend = 'worklet';
    } catch {
      const Core = new Function(coreSrc + '\nreturn BMWCore;')() as new (sr: number) => CoreLike;
      const core = new Core(ctx.sampleRate);
      core.post = (m) => this.onState(m);
      const sp = ctx.createScriptProcessor(1024, 1, 2);
      sp.onaudioprocess = (e) => { const ob = e.outputBuffer; core.render(ob.getChannelData(0), ob.getChannelData(1), ob.length); };
      this.core = core; node = sp; this.backend = 'script';
    }
    node.connect(doppler);

    this.ready = true;
    this.post({ t: 'master', v: 1.15 });
    if (Object.keys(this.cfg).length) this.post({ t: 'cfg', v: this.cfg });
    if (this.lg) this.post({ t: 'lg', v: this.lg });
    this.listeners.forEach((f) => f());
  }

  /**
   * Combined open-air rally pass-by acoustics:
   * - Crisp WRC bark + halo (36) tyre drift bite
   * - Fast inverse-distance close-pass crescendo ("nguonggggg cepat")
   * - Subtle close air accent (no muffling wash) & glitch-free cut protection
   */
  setSpatial(p: SpatialAcousticParams) {
    const ctx = this.ctx;
    if (!ctx || !this.ready || !this.dopplerDelay || !this.dryGain || !this.airLp || !this.distHp || !this.exhaustEq || !this.barkEq || !this.biteShelf || !this.panner || !this.wetGain || !this.slapSend || !this.slapLp || !this.scrubBp || !this.scrubHigh || !this.scrubGain || !this.scrubPan || !this.whooshBp || !this.whooshGain || !this.whooshPan) {
      return;
    }
    const now = ctx.currentTime;
    const dt = this.prevT > 0 ? clamp(now - this.prevT, 0.004, 0.2) : 0.016;
    this.prevT = now;

    if (p.interior) {
      this.prevDist = -1;
      this.dopplerDelay.delayTime.setTargetAtTime(0, now, 0.04);
      this.dryGain.gain.setTargetAtTime(1.0, now, 0.04);
      this.airLp.frequency.setTargetAtTime(19500, now, 0.06);
      this.distHp.frequency.setTargetAtTime(22, now, 0.06);
      this.exhaustEq.gain.setTargetAtTime(0, now, 0.06);
      this.barkEq.gain.setTargetAtTime(0, now, 0.06);
      this.biteShelf.gain.setTargetAtTime(0.6, now, 0.06);
      this.panner.pan.setTargetAtTime(0, now, 0.04);
      this.wetGain.gain.setTargetAtTime(0.03, now, 0.08);
      this.slapSend.gain.setTargetAtTime(0, now, 0.08);
      // Subtle muted cabin gravel/tyre drift feedback inside cockpit
      const cabScrub = p.air ? 0 : clamp(p.skid * 0.055 * clamp(p.speed / 14, 0, 1), 0, 0.065);
      this.scrubBp.frequency.setTargetAtTime(p.env === 'wet' ? 1400 : 1050, now, 0.08);
      this.scrubHigh.gain.setTargetAtTime(-4, now, 0.08);
      this.scrubGain.gain.setTargetAtTime(cabScrub, now, 0.05);
      this.scrubPan.pan.setTargetAtTime(0, now, 0.05);
      this.whooshGain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const dist = Math.max(0.5, p.dist);
    const dopplerK = clamp(p.doppler, 0, 1);
    const targetDelay = clamp((dist / 343) * dopplerK, 0, 1.25);

    const firstFrame = this.prevDist < 0;
    const dRate = !firstFrame ? Math.abs(dist - this.prevDist) / dt : 0;
    const isCut = !firstFrame && dRate > 230;
    const velToward = !firstFrame && !isCut ? clamp((this.prevDist - dist) / dt, -95, 95) : 0;
    const approachK = clamp(velToward / 38, 0, 1);
    const departK = clamp(-velToward / 38, 0, 1);
    this.prevDist = dist;

    const rear = clamp(p.rearDot, -1, 1);
    const tailK = clamp(this.passTailPct, 0, 60) / 100;
    const recedeW = clamp(0.32 + 0.68 * (rear * 0.5 + 0.5) + departK * 0.40, 0.30, 1.35);
    const tailScale = 1 + tailK * recedeW * 1.15;

    // 1. Steeper inverse-distance flyby swell ("nguonggggg cepat") + adjustable receding fadeout tail
    let dryLevel: number;
    const closeProx = 1 - clamp((dist - 1.8) / 12.0, 0, 1);
    const speedK = clamp(p.speed / 24, 0, 1.25);
    if (p.detached) {
      const ref = 6.6 * (1 + (tailScale - 1) * 0.90);
      const beyond = Math.max(0, dist - 5.2);
      const beyondPow = 0.95 - clamp(tailK * recedeW * 0.10, 0, 0.09);
      const beyondRate = 0.86 / (1 + (tailScale - 1) * 0.85);
      const inv = ref / (ref + Math.pow(beyond, beyondPow) * beyondRate);
      const flybyPunch = Math.pow(closeProx, 1.45) * speedK * 0.42;
      const farMax = 240 * (1 + tailK * 0.95);
      const farWin = 70 * (1 + tailK * 0.80);
      const farFade = clamp((farMax - dist) / farWin, 0, 1);
      const tailFloor = 0.035 * (1 + tailK * 0.65) * farFade;
      dryLevel = clamp((inv + flybyPunch) * farFade, tailFloor, 1.36);
    } else {
      const chaseDelta = Math.max(0, dist - 5.5);
      dryLevel = clamp(1.0 / (1 + chaseDelta * 0.028), 0.65, 1.08);
    }

    // 2. Front-intake approach snarl + halo-36 rear exhaust bark & crackle
    const directivityLevel = p.detached ? 0.90 + 0.20 * (rear * 0.5 + 0.5) : 1.0;
    dryLevel *= directivityLevel;
    const exhaustDb = p.detached
      ? clamp(rear * 3.0 + closeProx * speedK * 2.1, -2.0, 3.8)
      : rear * 1.4;
    const barkDb = p.detached
      ? clamp(approachK * 2.2 + closeProx * 4.2 + departK * 1.8, 0, 5.2)
      : 1.4;
    const biteDb = p.detached
      ? clamp(closeProx * 2.8 + (rear > 0 ? 1.0 : 0.6), -0.6, 3.6)
      : 1.4;
    this.exhaustEq.gain.setTargetAtTime(exhaustDb, now, 0.045);
    this.barkEq.gain.setTargetAtTime(barkDb, now, 0.045);
    this.biteShelf.gain.setTargetAtTime(biteDb, now, 0.05);

    // 3. Natural air absorption (keeps engine crisp, raspy & receding tail alive)
    const lpTau = (rear > 0 ? 92 : 108) * (1 + (tailScale - 1) * 0.85);
    const lpBase = p.detached
      ? 20000 * Math.exp(-Math.max(0, dist - 11) / lpTau)
      : 20000 * Math.exp(-Math.max(0, dist - 8) / 145);
    const lpHz = clamp(lpBase, 2600, 20000);
    const hpHz = p.detached ? clamp(22 + Math.max(0, dist - 18) * (0.48 / (1 + tailK * 0.5)), 22, 90) : 22;
    this.airLp.frequency.setTargetAtTime(lpHz, now, 0.05);
    this.distHp.frequency.setTargetAtTime(hpHz, now, 0.07);

    // 4. Stereo panning across the camera view
    const panVal = clamp(p.pan * (p.detached ? 0.90 : 0.28), -0.92, 0.92);
    this.panner.pan.setTargetAtTime(panVal, now, 0.03);

    // 5. Crisp open-air reflection ducked when very close so pass-by stays crystal clear
    const envRefl = p.env === 'canyon' ? 1.25 : p.env === 'snow' ? 0.55 : 0.95;
    const closeDuck = 0.55 + 0.50 * clamp((dist - 6) / 18, 0, 1);
    const reflTailBoost = 1 + tailK * clamp(0.25 + departK * 0.55, 0.25, 0.85);
    const nearWet = (p.detached ? 0.105 * closeDuck * reflTailBoost : 0.085) * envRefl * p.reverbScale;
    this.wetGain.gain.setTargetAtTime(clamp(nearWet, 0.03, 0.19), now, 0.08);

    const slapTone = p.env === 'canyon' ? 3400 : p.env === 'snow' ? 1900 : 2700;
    this.slapLp.frequency.setTargetAtTime(slapTone, now, 0.15);
    const slapAmt = p.detached
      ? clamp((0.035 + 0.080 * clamp((dist - 7) / 34, 0, 1)) * envRefl * p.reverbScale * reflTailBoost, 0, 0.175)
      : 0.025;

    // 6. Crisp gravel/tyre drift scrub balanced to let worklet drift squeal shine cleanly
    const scrubDistFall = 1 / (1 + Math.pow(Math.max(0, dist - 4) / 18, 1.32));
    const closeDriftBoost = p.detached ? 1.0 + closeProx * 0.95 : 0.72;
    const surfaceFreq =
      p.env === 'wet' ? 2850 :
      p.env === 'canyon' ? 2200 :
      p.env === 'snow' ? 1500 :
      2150;
    const surfaceShelf =
      p.env === 'wet' ? 5.0 :
      p.env === 'snow' ? -2.0 :
      p.env === 'canyon' ? 3.5 :
      4.5;
    const baseScrubGain =
      p.env === 'wet' ? 0.20 :
      p.env === 'canyon' ? 0.14 :
      p.env === 'snow' ? 0.13 :
      0.21;
    const rawScrub = p.air
      ? 0
      : Math.pow(clamp(p.skid, 0, 1), 0.78) * clamp(p.speed / 12, 0.15, 1.15) * baseScrubGain * scrubDistFall * closeDriftBoost;
    this.scrubBp.frequency.setTargetAtTime(clamp(surfaceFreq * Math.exp(-Math.max(0, dist - 6) / 65), 850, 4200), now, 0.06);
    this.scrubHigh.gain.setTargetAtTime(surfaceShelf, now, 0.1);
    this.scrubPan.pan.setTargetAtTime(panVal, now, 0.04);

    // 7. Ultra-light close flyby air accent (never muffles the engine)
    const whooshAmt = p.detached
      ? clamp(Math.pow(closeProx, 2.2) * clamp((p.speed - 14) / 28, 0, 1.1) * 0.09, 0, 0.09)
      : 0;
    this.whooshBp.frequency.setTargetAtTime(460 + closeProx * 590 + clamp(p.speed * 5, 0, 220), now, 0.035);
    this.whooshPan.pan.setTargetAtTime(panVal, now, 0.028);

    if (firstFrame) {
      this.dopplerDelay.delayTime.cancelScheduledValues(now);
      this.dopplerDelay.delayTime.setValueAtTime(targetDelay, now);
    }

    if (isCut) {
      this.dryGain.gain.cancelScheduledValues(now);
      this.dryGain.gain.setTargetAtTime(0, now, 0.005);
      this.slapSend.gain.cancelScheduledValues(now);
      this.slapSend.gain.setTargetAtTime(0, now, 0.005);
      this.scrubGain.gain.setTargetAtTime(0, now, 0.008);
      this.whooshGain.gain.setTargetAtTime(0, now, 0.008);
      this.dopplerDelay.delayTime.cancelScheduledValues(now);
      this.dopplerDelay.delayTime.setValueAtTime(targetDelay, now + 0.018);
      this.dryMuteUntil = now + 0.045;
    } else if (now >= this.dryMuteUntil) {
      this.dryGain.gain.setTargetAtTime(dryLevel, now, 0.018);
      this.slapSend.gain.setTargetAtTime(slapAmt, now, 0.06);
      this.scrubGain.gain.setTargetAtTime(clamp(rawScrub, 0, 0.26), now, 0.035);
      this.whooshGain.gain.setTargetAtTime(whooshAmt, now, 0.028);
      // Fast 20ms Doppler delay slew for sharp pass-by pitch swoop
      this.dopplerDelay.delayTime.setTargetAtTime(targetDelay, now, 0.020);
    }
  }

  /** Reset spatial state (e.g. stage restart / idle) without glitching pitch. */
  resetSpatial() {
    this.prevDist = -1;
    const ctx = this.ctx;
    if (!ctx || !this.ready) return;
    const now = ctx.currentTime;
    this.dryGain?.gain.setTargetAtTime(1, now, 0.06);
    this.dopplerDelay?.delayTime.setTargetAtTime(0, now, 0.06);
    this.airLp?.frequency.setTargetAtTime(19500, now, 0.06);
    this.distHp?.frequency.setTargetAtTime(22, now, 0.06);
    this.exhaustEq?.gain.setTargetAtTime(0, now, 0.06);
    this.barkEq?.gain.setTargetAtTime(0, now, 0.06);
    this.biteShelf?.gain.setTargetAtTime(0, now, 0.06);
    this.panner?.pan.setTargetAtTime(0, now, 0.06);
    this.wetGain?.gain.setTargetAtTime(this.wet, now, 0.08);
    this.slapSend?.gain.setTargetAtTime(0, now, 0.08);
    this.scrubGain?.gain.setTargetAtTime(0, now, 0.05);
    this.whooshGain?.gain.setTargetAtTime(0, now, 0.05);
  }

  private onState(m: SimState) { this.state = m; this.fire |= m.fire; }

  post(msg: Msg) {
    if (this.port) this.port.postMessage(msg);
    else if (this.core) this.core.onMessage(msg);
  }
  cmd(c: string) { void this.init().then(() => this.post({ t: 'cmd', c })); }
  setCfg(c: Record<string, unknown>) { this.cfg = { ...this.cfg, ...c }; this.post({ t: 'cfg', v: c }); }
  setLayerGains(g: number[]) { this.lg = g; this.post({ t: 'lg', v: g }); }
  setVolume(v: number) { this.vol = v; if (this.outGain && this.ctx) this.outGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setWet(v: number) { this.wet = v; if (this.wetGain && this.ctx) this.wetGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setPassTail(pct: number) { this.passTailPct = clamp(pct, 0, 60); }
  getPassTail() { return this.passTailPct; }
  dispose() {
    this.listeners.clear();
    if (this.ctx) void this.ctx.close().catch(() => { });
    this.ctx = null; this.ready = false; this.port = null; this.core = null; this.initP = null;
    this.farReverbIn = null;
  }
}

export const sound = new SoundEngine();
// Pegangan debug untuk panel & otomasi: singleton yang sama dengan yang dipakai game.
if (typeof window !== 'undefined') (window as unknown as { __bmwSound?: SoundEngine }).__bmwSound = sound;
