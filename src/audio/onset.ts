import type { Frame } from './engine';

/**
 * Energy-envelope onset detector working on engine frames.
 * Fires when the level jumps well above a slow-moving baseline.
 */
export class OnsetDetector {
  private baseline = 0.002;
  private prevRms = 0;
  private lastOnset = -Infinity;

  private minLevel: number;
  private ratio: number;
  private refractoryMs: number;

  constructor(minLevel = 0.02, ratio = 2.2, refractoryMs = 180) {
    this.minLevel = minLevel;
    this.ratio = ratio;
    this.refractoryMs = refractoryMs;
  }

  /** Update gate thresholds without wiping the tracked ambient baseline or prevRms slope state. */
  configure(minLevel: number, ratio?: number) {
    this.minLevel = minLevel;
    if (ratio !== undefined) this.ratio = ratio;
  }

  /** Returns true if this frame starts a new rising note attack. */
  push(f: Frame): boolean {
    const decayingOrSteady = this.prevRms > this.minLevel * 0.8 && f.rms <= this.prevRms * 1.15;
    const fired =
      !decayingOrSteady &&
      f.rms > this.minLevel &&
      f.rms > this.baseline * this.ratio &&
      f.t - this.lastOnset > this.refractoryMs;
    if (fired) this.lastOnset = f.t;
    // baseline follows level slowly upwards, quickly downwards
    const k = f.rms > this.baseline ? 0.02 : 0.2;
    this.baseline += (f.rms - this.baseline) * k;
    this.prevRms = f.rms;
    return fired;
  }

  /** Follow ambient/decaying level without firing an onset (used while mic gate is closed). */
  track(f: Frame) {
    const k = f.rms > this.baseline ? 0.15 : 0.25;
    this.baseline += (f.rms - this.baseline) * k;
    this.prevRms = f.rms;
  }

  /** Cap baseline & prevRms when opening the listen gate so prep speaker audio never blocks the next pluck. */
  onGateOpen() {
    this.baseline = Math.min(this.baseline, this.minLevel * 0.55);
    this.prevRms = Math.min(this.prevRms, this.minLevel * 0.5);
  }

  reset() {
    this.baseline = 0.002;
    this.prevRms = 0;
    this.lastOnset = -Infinity;
  }
}
