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
  private beats: number[] = []; // recent beat times, performance.now() clock
  private listeners = new Set<(beat: number, accent: boolean) => void>();

  get running() { return this.ctx !== null; }

  start(bpm: number, volume: number, beatsPerBar = 4) {
    this.stop();
    this.bpm = bpm;
    this.volume = volume;
    this.beatsPerBar = beatsPerBar;
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    void this.ctx.resume();
    this.beatIndex = 0;
    this.beats = [];
    this.nextBeatAudio = this.ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  setBpm(bpm: number) { this.bpm = bpm; }
  setVolume(v: number) { this.volume = v; }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx) return;
    while (this.nextBeatAudio < ctx.currentTime + 0.12) {
      const accent = this.beatIndex % this.beatsPerBar === 0;
      this.click(this.nextBeatAudio, accent);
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
      this.nextBeatAudio += 60 / this.bpm;
      this.beatIndex++;
    }
  }

  private click(when: number, accent: boolean) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = accent ? 3000 : 2200; // well above bass range (and above the analysis low-pass)
    const peak = this.volume * (accent ? 0.5 : 0.35);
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
