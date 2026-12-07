import { hasDrumSamplesReady, playDrumSample, preloadDrumKit, type DrumPiece } from './drumSamples';

/**
 * Compute the signed timing offset (ms) of time `t` (performance.now clock) relative
 * to the nearest beat in `beats`, after subtracting audio round-trip `compensationMs`.
 * Positive = late, negative = early, always normalized into (-interval/2, +interval/2].
 */
export function computeBeatOffset(
  t: number,
  beats: readonly number[],
  bpm: number,
  compensationMs = 0,
): number | null {
  if (!beats.length || bpm <= 0) return null;
  const interval = 60000 / bpm;
  const adj = t - compensationMs;
  let best = adj - beats[0];
  for (let i = 1; i < beats.length; i++) {
    const diff = adj - beats[i];
    if (Math.abs(diff) < Math.abs(best)) best = diff;
  }
  let off = best % interval;
  if (off > interval / 2) off -= interval;
  if (off < -interval / 2) off += interval;
  return off;
}

export type MetSound = 'woodblock' | 'rimshot' | 'hihat' | 'hihat-open' | 'groove' | 'beep';

export const MET_SOUNDS: { id: MetSound; label: string; short: string }[] = [
  { id: 'woodblock', label: 'Woodblock', short: 'WOOD' },
  { id: 'rimshot', label: 'Rimshot', short: 'RIM' },
  { id: 'hihat', label: 'Closed Hat', short: 'HAT' },
  { id: 'hihat-open', label: 'Open/Closed Hat', short: 'OHAT' },
  { id: 'groove', label: 'Kick & Hat Groove', short: 'GROOVE' },
  { id: 'beep', label: 'Digital Beep', short: 'BEEP' },
];

const MET_SAMPLE_PIECES: Record<MetSound, readonly DrumPiece[]> = {
  woodblock: [],
  beep: [],
  rimshot: ['sidestick'],
  hihat: ['hat-closed', 'hat-soft'],
  'hihat-open': ['hat-closed', 'hat-soft', 'hat-open'],
  groove: ['kick', 'snare', 'hat-closed', 'hat-soft', 'hat-open'],
};

const ALL_MET_PIECES: readonly DrumPiece[] = ['kick', 'snare', 'sidestick', 'hat-closed', 'hat-soft', 'hat-open'];

/**
 * Metronome with a look-ahead scheduler (precise clicks regardless of UI jank).
 * Beat times are also exposed on the performance.now() clock so the drill can
 * compare when a note was played against the click.
 */
export class Metronome {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private nextBeatAudio = 0;
  private beatIndex = 0;
  private bpm = 90;
  private volume = 0.5;
  private beatsPerBar = 4;
  private sound: MetSound = 'woodblock';
  private noiseBuf: AudioBuffer | null = null;
  private previewCtx: AudioContext | null = null;
  private beats: number[] = []; // recent beat times, performance.now() clock
  private listeners = new Set<(beat: number, accent: boolean) => void>();

  get running() { return this.ctx !== null; }

  start(bpm: number, volume: number, beatsPerBar = 4, sound?: MetSound) {
    this.stop();
    this.bpm = bpm;
    this.volume = volume;
    this.beatsPerBar = beatsPerBar;
    if (sound) this.sound = sound;
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    void this.ctx.resume();
    void preloadDrumKit(this.ctx, ALL_MET_PIECES);
    this.noiseBuf = null;
    this.beatIndex = 0;
    this.beats = [];
    this.nextBeatAudio = this.ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  setBpm(bpm: number) { this.bpm = bpm; }
  setVolume(v: number) { this.volume = v; }
  setSound(sound: MetSound) { this.sound = sound; }

  /** Audition a single accented click without starting the loop. */
  preview(sound: MetSound, volume = 0.65) {
    if (typeof window === 'undefined') return;
    this.sound = sound;
    const pieces = MET_SAMPLE_PIECES[sound];
    const runPreview = (targetCtx: AudioContext) => {
      if (
        pieces.length > 0 &&
        !hasDrumSamplesReady(targetCtx, pieces) &&
        typeof fetch === 'function' &&
        typeof targetCtx.decodeAudioData === 'function'
      ) {
        void preloadDrumKit(targetCtx, pieces).then(() => {
          if (targetCtx.state !== 'closed') {
            this.synthClick(targetCtx, targetCtx.currentTime + 0.015, true, sound, volume, 0, 60 / Math.max(30, this.bpm), true);
          }
        });
        return;
      }
      this.synthClick(targetCtx, targetCtx.currentTime + 0.01, true, sound, volume, 0, 60 / Math.max(30, this.bpm), true);
    };

    if (this.ctx) {
      runPreview(this.ctx);
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      if (!this.previewCtx || this.previewCtx.state === 'closed') {
        this.previewCtx = new AC({ latencyHint: 'interactive' });
      }
      if (this.previewCtx.state === 'suspended') void this.previewCtx.resume();
      runPreview(this.previewCtx);
    } catch {
      // ignore preview audio errors
    }
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx) return;
    const beatSec = 60 / Math.max(30, this.bpm);
    while (this.nextBeatAudio < ctx.currentTime + 0.12) {
      const beatInBar = this.beatIndex % Math.max(1, this.beatsPerBar);
      const accent = beatInBar === 0;
      this.click(this.nextBeatAudio, accent, beatInBar, beatSec);
      // Map audio-clock time to performance.now() using hardware output timestamp when valid
      const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
      let perf: number;
      if (ts && ts.performanceTime && ts.performanceTime > 0 && ts.contextTime && ts.contextTime > 0) {
        perf = ts.performanceTime + (this.nextBeatAudio - ts.contextTime) * 1000;
      } else {
        const lat = (ctx.outputLatency || ctx.baseLatency || 0);
        perf = performance.now() + (this.nextBeatAudio - ctx.currentTime + lat) * 1000;
      }
      this.beats.push(perf);
      if (this.beats.length > 32) this.beats.shift();
      const idx = this.beatIndex;
      window.setTimeout(() => this.listeners.forEach((l) => l(idx, accent)), Math.max(0, perf - performance.now()));
      this.nextBeatAudio += beatSec;
      this.beatIndex++;
    }
  }

  private click(when: number, accent: boolean, beatInBar: number, beatSec: number) {
    const ctx = this.ctx!;
    this.synthClick(ctx, when, accent, this.sound, this.volume, beatInBar, beatSec, false);
  }

  private synthClick(
    ctx: AudioContext,
    when: number,
    accent: boolean,
    sound: MetSound,
    volume: number,
    beatInBar = 0,
    beatSec = 0.667,
    isPreview = false,
  ) {
    const peak = volume * (accent ? 0.54 : 0.36);

    const ensureNoiseBuf = () => {
      const len = Math.max(1024, Math.floor(ctx.sampleRate * 0.5));
      if (!this.noiseBuf || this.noiseBuf.sampleRate !== ctx.sampleRate || this.noiseBuf.length < len) {
        const b = ctx.createBuffer(1, len, ctx.sampleRate);
        const ch = b.getChannelData(0);
        for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
        this.noiseBuf = b;
      }
      return this.noiseBuf;
    };

    const playNoise = (filterType: BiquadFilterType, freqHz: number, dur: number, level: number, at = when, q?: number) => {
      const src = ctx.createBufferSource();
      src.buffer = ensureNoiseBuf();
      const filt = ctx.createBiquadFilter();
      filt.type = filterType;
      filt.frequency.setValueAtTime(freqHz, at);
      if (q !== undefined) filt.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(Math.max(0.0002, level), at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      src.connect(filt).connect(gain).connect(ctx.destination);
      src.start(at);
      src.stop(at + dur + 0.015);
    };

    const playHat = (at: number, open: boolean, level: number) => {
      if (!open) {
        playNoise('highpass', 7400, 0.026, level, at);
        return;
      }
      const openDur = isPreview ? 0.24 : Math.min(0.26, beatSec * 0.44);
      playNoise('highpass', 6200, openDur, level * 0.85, at);
      playNoise('bandpass', 8600, openDur * 0.9, level * 0.55, at, 1.8);
    };

    const playKick = (at: number, level: number) => {
      playNoise('highpass', 1900, 0.008, level * 0.34, at);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(155, at);
      osc.frequency.exponentialRampToValueAtTime(92, at + 0.045);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.085);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.095);
    };

    const playBackbeat = (at: number, level: number) => {
      playNoise('bandpass', 2600, 0.032, level * 0.85, at, 1.3);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210, at);
      osc.frequency.exponentialRampToValueAtTime(145, at + 0.028);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level * 0.52), at + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.05);
    };

    if (sound === 'hihat') {
      if (playDrumSample(ctx, ctx.destination, accent ? 'hat-closed' : 'hat-soft', when, peak * 1.45)) {
        return;
      }
      // Fallback synth closed hi-hat when offline/tests
      playNoise('highpass', accent ? 6800 : 7600, accent ? 0.032 : 0.02, peak * 1.15);
      return;
    }

    if (sound === 'hihat-open') {
      const ohatPieces = MET_SAMPLE_PIECES['hihat-open'];
      if (hasDrumSamplesReady(ctx, ohatPieces)) {
        if (isPreview) {
          playDrumSample(ctx, ctx.destination, 'hat-closed', when, peak * 1.38);
          playDrumSample(ctx, ctx.destination, 'hat-open', when + 0.18, peak * 1.18, { maxDur: 0.38, fadeMs: 28 });
          return;
        }
        playDrumSample(ctx, ctx.destination, accent ? 'hat-closed' : 'hat-soft', when, peak * (accent ? 1.42 : 1.15));
        const isLastBeat = beatInBar === Math.max(0, this.beatsPerBar - 1);
        if (isLastBeat) {
          playDrumSample(ctx, ctx.destination, 'hat-open', when + beatSec * 0.5, peak * 1.12, {
            maxDur: Math.min(0.42, beatSec * 0.48),
            fadeMs: 28,
          });
        } else {
          playDrumSample(ctx, ctx.destination, 'hat-soft', when + beatSec * 0.5, peak * 0.72);
        }
        return;
      }
      void preloadDrumKit(ctx, ohatPieces);
      if (isPreview) {
        playHat(when, false, peak * 1.12);
        playHat(when + 0.16, true, peak * 0.92);
        return;
      }
      playHat(when, false, peak * (accent ? 1.16 : 0.96));
      const isLastBeat = beatInBar === Math.max(0, this.beatsPerBar - 1);
      playHat(when + beatSec * 0.5, isLastBeat, peak * (isLastBeat ? 0.92 : 0.62));
      return;
    }

    if (sound === 'groove') {
      const groovePieces = MET_SAMPLE_PIECES.groove;
      if (hasDrumSamplesReady(ctx, groovePieces)) {
        const half = beatSec * 0.5;
        const nBeats = Math.max(1, this.beatsPerBar);
        if (isPreview) {
          playDrumSample(ctx, ctx.destination, 'kick', when, volume * 0.85);
          playDrumSample(ctx, ctx.destination, 'hat-closed', when, volume * 0.52);
          playDrumSample(ctx, ctx.destination, 'hat-soft', when + 0.16, volume * 0.36);
          playDrumSample(ctx, ctx.destination, 'snare', when + 0.32, volume * 0.62);
          playDrumSample(ctx, ctx.destination, 'hat-open', when + 0.32, volume * 0.48, { maxDur: 0.34, fadeMs: 28 });
          return;
        }
        if (beatInBar === 0) {
          playDrumSample(ctx, ctx.destination, 'kick', when, volume * 0.72, { maxDur: 0.085, fadeMs: 30, highpassHz: 90 });
          playDrumSample(ctx, ctx.destination, 'hat-closed', when, volume * 0.54);
          playDrumSample(ctx, ctx.destination, 'hat-soft', when + half, volume * 0.34);
        } else if (beatInBar === 1 && nBeats >= 2) {
          playDrumSample(ctx, ctx.destination, 'snare', when, volume * 0.56, { maxDur: 0.095, fadeMs: 32, highpassHz: 280 });
          playDrumSample(ctx, ctx.destination, 'hat-closed', when, volume * 0.44);
          playDrumSample(ctx, ctx.destination, 'hat-soft', when + half, volume * 0.32);
        } else if (beatInBar === 2 && nBeats >= 4) {
          playDrumSample(ctx, ctx.destination, 'kick', when, volume * 0.68, { maxDur: 0.085, fadeMs: 30, highpassHz: 90 });
          playDrumSample(ctx, ctx.destination, 'hat-closed', when, volume * 0.44);
          playDrumSample(ctx, ctx.destination, 'kick', when + half, volume * 0.48, { maxDur: 0.075, fadeMs: 28, highpassHz: 95 });
          playDrumSample(ctx, ctx.destination, 'hat-soft', when + half, volume * 0.34);
        } else {
          playDrumSample(ctx, ctx.destination, 'snare', when, volume * 0.56, { maxDur: 0.095, fadeMs: 32, highpassHz: 280 });
          playDrumSample(ctx, ctx.destination, 'hat-closed', when, volume * 0.44);
          playDrumSample(ctx, ctx.destination, 'hat-open', when + half, volume * 0.46, {
            maxDur: Math.min(0.42, beatSec * 0.48),
            fadeMs: 28,
          });
        }
        return;
      }
      void preloadDrumKit(ctx, groovePieces);
      if (isPreview) {
        playKick(when, volume * 0.62);
        playHat(when, false, volume * 0.48);
        playHat(when + 0.16, false, volume * 0.34);
        playKick(when + 0.32, volume * 0.56);
        playHat(when + 0.32, true, volume * 0.44);
        return;
      }
      const nBeats = Math.max(1, this.beatsPerBar);
      const half = beatSec * 0.5;
      if (beatInBar === 0) {
        playKick(when, volume * 0.64);
        playHat(when, false, volume * 0.52);
        playHat(when + half, false, volume * 0.3);
      } else if (beatInBar === 1 && nBeats >= 2) {
        playBackbeat(when, volume * 0.48);
        playHat(when, false, volume * 0.44);
        playHat(when + half, false, volume * 0.3);
      } else if (beatInBar === 2 && nBeats >= 4) {
        playKick(when, volume * 0.58);
        playHat(when, false, volume * 0.44);
        playKick(when + half, volume * 0.44);
        playHat(when + half, false, volume * 0.32);
      } else {
        playBackbeat(when, volume * 0.48);
        playHat(when, false, volume * 0.44);
        playHat(when + half, true, volume * 0.42);
      }
      return;
    }

    if (sound === 'rimshot') {
      if (playDrumSample(ctx, ctx.destination, 'sidestick', when, peak * 1.45, { playbackRate: accent ? 1.05 : 0.96 })) {
        return;
      }
      // Fallback synth rimshot: snappy high-passed crack + short woody body >1.9kHz
      playNoise('highpass', 2800, 0.018, peak * 0.72);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(accent ? 2450 : 1980, when);
      osc.frequency.exponentialRampToValueAtTime(accent ? 1650 : 1550, when + 0.018);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.8), when + 0.0015);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.022);
      osc.connect(gain).connect(ctx.destination);
      osc.start(when);
      osc.stop(when + 0.03);
      return;
    }

    if (sound === 'woodblock') {
      // Warm resonant woodblock: dual pitched sine partials >1.7kHz + subtle knock
      playNoise('bandpass', 2600, 0.006, peak * 0.3);
      const f1 = accent ? 2350 : 1780;
      [1, 1.48].forEach((mult, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f1 * mult, when);
        const p = idx === 0 ? peak * 0.92 : peak * 0.34;
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, p), when + 0.002);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + (idx === 0 ? 0.026 : 0.016));
        osc.connect(gain).connect(ctx.destination);
        osc.start(when);
        osc.stop(when + 0.032);
      });
      return;
    }

    // 'beep': clean high-frequency digital sine pulse
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = accent ? 3000 : 2200; // well above bass/guitar range
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.03);
    osc.connect(gain).connect(ctx.destination);
    osc.start(when);
    osc.stop(when + 0.04);
  }

  /**
   * True while the click (and its acoustic tail) may be bleeding into the mic.
   * Frames in this window are ignored by the drill.
   */
  isBlanked(t: number, before = 15, after = 100): boolean {
    if (!this.ctx) return false;
    return this.beats.some((b) => t >= b - before && t <= b + after);
  }

  /** Signed offset (ms) of time t (performance.now clock) from the nearest click; + = late. */
  offsetFromBeat(t: number, compensationMs = 0): number | null {
    return computeBeatOffset(t, this.beats, this.bpm, compensationMs);
  }

  subscribe(l: (beat: number, accent: boolean) => void) {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  }

  stop() {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    void this.ctx?.close();
    this.ctx = null;
    this.beats = [];
  }
}

export const metronome = new Metronome();
