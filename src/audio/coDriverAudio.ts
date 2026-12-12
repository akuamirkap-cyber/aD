import type { PacenoteEvent, PacenoteLang } from "../sim/pacenotes";

const DB_NAME = "wrc_pacenotes_tts_v2";
const STORE_NAME = "clips";

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

class CoDriverAudioManager {
  private ctx: AudioContext | null = null;
  private hpFilter: BiquadFilterNode | null = null;
  private lpFilter: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;

  private memBuffers = new Map<string, AudioBuffer>();
  private inFlightFetch = new Map<string, Promise<AudioBuffer | null>>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private enabled = true;
  private soundEnabled = true;
  private interior = false;
  private lang: PacenoteLang = "id";
  private volume = 0.92;

  private queue: { text: string; urgency: "normal" | "caution" | "jump"; lang: PacenoteLang }[] = [];
  private activeSource: AudioBufferSourceNode | null = null;
  private playing = false;
  private lastError: string | null = null;
  private geminiCooldownUntil = 0;
  private prewarmToken = 0;

  private listeners = new Set<() => void>();

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  get isSpeaking() {
    return this.playing;
  }

  get error(): string | null {
    return this.lastError;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 260;

      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = this.interior ? 3500 : 4800;

      const presence = ctx.createBiquadFilter();
      presence.type = "peaking";
      presence.frequency.value = 1950;
      presence.Q.value = 1.1;
      presence.gain.value = 3.2;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 4.5;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;

      const gain = ctx.createGain();
      gain.gain.value = this.enabled && this.soundEnabled ? this.volume : 0;

      hp.connect(lp);
      lp.connect(presence);
      presence.connect(comp);
      comp.connect(gain);
      gain.connect(ctx.destination);

      this.ctx = ctx;
      this.hpFilter = hp;
      this.lpFilter = lp;
      this.masterGain = gain;
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlock() {
    this.ensureContext();
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on) {
      this.stop();
      this.lastError = null;
    }
    this.updateGain();
    this.emit();
  }

  setSoundEnabled(on: boolean) {
    this.soundEnabled = on;
    if (!on) this.stop();
    this.updateGain();
    this.emit();
  }

  setLang(lang: PacenoteLang) {
    if (this.lang === lang) return;
    this.lang = lang;
    this.stop();
    this.lastError = null;
    this.emit();
  }

  get currentLang(): PacenoteLang {
    return this.lang;
  }

  setInterior(interior: boolean) {
    if (this.interior === interior) return;
    this.interior = interior;
    if (this.lpFilter && this.ctx) {
      // Slightly tighter helmet intercom roll-off inside the cockpit
      this.lpFilter.frequency.setTargetAtTime(interior ? 3450 : 4900, this.ctx.currentTime, 0.08);
    }
    if (this.hpFilter && this.ctx) {
      this.hpFilter.frequency.setTargetAtTime(interior ? 310 : 240, this.ctx.currentTime, 0.08);
    }
  }

  private updateGain() {
    if (this.masterGain && this.ctx) {
      const target = this.enabled && this.soundEnabled ? this.volume : 0;
      this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }
  }

  stop() {
    this.queue = [];
    this.prewarmToken++;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // ignore if already stopped
      }
      this.activeSource.disconnect();
      this.activeSource = null;
    }
    if (this.playing) {
      this.playing = false;
      this.emit();
    }
  }

  private getDb(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  private async readCachedBase64(key: string): Promise<string | null> {
    const db = await this.getDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  private async writeCachedBase64(key: string, b64: string): Promise<void> {
    const db = await this.getDb();
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(b64, key);
    } catch {
      // ignore quota/private-mode errors
    }
  }

  private async fetchAndDecode(text: string, urgency: "normal" | "caution" | "jump", lang: PacenoteLang): Promise<AudioBuffer | null> {
    const key = `${lang}::${urgency}::${text}`;
    const existing = this.memBuffers.get(key);
    if (existing) return existing;

    let job = this.inFlightFetch.get(key);
    if (!job) {
      job = (async () => {
        const ctx = this.ensureContext();
        if (!ctx) return null;

        let b64 = await this.readCachedBase64(key);
        if (!b64) {
          if (Date.now() < this.geminiCooldownUntil) {
            return null;
          }
          try {
            const res = await fetch("/api/tts/pacenote", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text, urgency, lang }),
            });
            const data = (await res.json().catch(() => ({}))) as { audioBase64?: string; error?: string; code?: string };
            if (!res.ok || !data.audioBase64) {
              if (res.status === 429 || data.code === "QUOTA_EXCEEDED") {
                // Stop hitting Gemini TTS for 10 min once daily free-tier quota is hit
                this.geminiCooldownUntil = Date.now() + 10 * 60 * 1000;
                this.lastError = "Kuota gratis Gemini TTS habis (429) · Suara browser aktif (cek Settings > Secrets)";
              } else if (res.status === 503 || data.code === "NO_API_KEY") {
                this.geminiCooldownUntil = Date.now() + 10 * 60 * 1000;
                this.lastError = "API key Gemini belum aktif · Suara browser aktif";
              } else {
                const raw = data.error || `HTTP ${res.status}`;
                this.lastError = raw.length > 96 ? `${raw.slice(0, 93)}...` : raw;
              }
              this.emit();
              return null;
            }
            b64 = data.audioBase64;
            void this.writeCachedBase64(key, b64);
          } catch {
            this.lastError = "Koneksi TTS terganggu · Suara browser aktif";
            this.emit();
            return null;
          }
        }

        if (this.lastError) {
          this.lastError = null;
          this.emit();
        }
        const buf = await ctx.decodeAudioData(base64ToArrayBuffer(b64));
        this.memBuffers.set(key, buf);
        return buf;
      })().finally(() => {
        this.inFlightFetch.delete(key);
      });
      this.inFlightFetch.set(key, job);
    }

    return job;
  }

  /** Speaks via browser Web Speech API when Gemini TTS quota is exhausted or unavailable. */
  private speakBrowserFallback(text: string, urgency: "normal" | "caution" | "jump", lang: PacenoteLang): Promise<void> {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.lang = lang === "en" ? "en-GB" : lang === "ja" ? "ja-JP" : "id-ID";
        utt.rate = urgency === "caution" ? 1.32 : urgency === "jump" ? 1.26 : 1.18;
        utt.pitch = urgency === "caution" ? 1.06 : 0.96;
        utt.volume = Math.min(1, Math.max(0, this.volume));
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        utt.onend = done;
        utt.onerror = done;
        synth.speak(utt);
        setTimeout(done, 4200);
      } catch {
        resolve();
      }
    });
  }

  /** Pre-loads already cached pacenote clips from IndexedDB into memory (never burns API quota speculatively). */
  prewarm(events: PacenoteEvent[], startIdx = 0) {
    if (!this.enabled || !this.soundEnabled || events.length === 0) return;
    const token = ++this.prewarmToken;
    const lang = this.lang;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const unique: { key: string; lang: PacenoteLang }[] = [];
    const seen = new Set<string>();
    const maxCount = Math.min(events.length, 14);
    for (let k = 0; k < maxCount; k++) {
      const ev = events[(startIdx + k) % events.length];
      const text = ev.speechByLang?.[lang] ?? ev.speechText;
      const key = `${lang}::${ev.urgency}::${text}`;
      if (!seen.has(key) && !this.memBuffers.has(key)) {
        seen.add(key);
        unique.push({ key, lang });
      }
    }
    if (unique.length === 0) return;

    const run = async () => {
      for (const item of unique) {
        if (token !== this.prewarmToken || !this.enabled || !this.soundEnabled || this.lang !== item.lang) return;
        const b64 = await this.readCachedBase64(item.key);
        if (b64 && !this.memBuffers.has(item.key)) {
          try {
            const buf = await ctx.decodeAudioData(base64ToArrayBuffer(b64));
            this.memBuffers.set(item.key, buf);
          } catch {
            // ignore decode glitch on cached clip
          }
        }
      }
    };
    void run();
  }

  speak(ev: PacenoteEvent) {
    if (!this.enabled || !this.soundEnabled) return;
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    const lang = this.lang;
    const text = ev.speechByLang?.[lang] ?? ev.speechText;
    // Keep queue tight (max 1 pending call so pacenotes never lag behind fast cars)
    if (this.queue.length >= 1) this.queue.shift();
    this.queue.push({ text, urgency: ev.urgency, lang });
    if (!this.playing) void this.drain();
  }

  private async drain() {
    if (this.playing) return;
    this.playing = true;
    this.emit();

    try {
      while (this.queue.length > 0 && this.enabled && this.soundEnabled) {
        const next = this.queue.shift()!;
        const buf = await this.fetchAndDecode(next.text, next.urgency, next.lang);
        if (!this.enabled || !this.soundEnabled) break;

        if (!buf) {
          await this.speakBrowserFallback(next.text, next.urgency, next.lang);
          continue;
        }
        if (!this.ctx || !this.hpFilter) continue;

        if (this.ctx.state === "suspended") {
          try {
            await this.ctx.resume();
          } catch {
            continue;
          }
        }

        await new Promise<void>((resolve) => {
          if (!this.ctx || !this.hpFilter) {
            resolve();
            return;
          }
          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          src.connect(this.hpFilter);
          this.activeSource = src;
          src.onended = () => {
            if (this.activeSource === src) this.activeSource = null;
            src.disconnect();
            resolve();
          };
          try {
            src.start(0);
          } catch {
            this.activeSource = null;
            resolve();
          }
        });
      }
    } finally {
      this.playing = false;
      this.emit();
    }
  }
}

export const coDriverAudio = new CoDriverAudioManager();
