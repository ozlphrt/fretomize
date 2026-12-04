import type { Frame } from './engine';

/**
 * Energy-envelope onset detector working on engine frames.
 * Fires when the level jumps well above a slow-moving baseline.
 */
export class OnsetDetector {
  private baseline = 0.002;
  private lastOnset = -Infinity;

  private minLevel: number;
  private ratio: number;
  private refractoryMs: number;

  constructor(minLevel = 0.02, ratio = 2.2, refractoryMs = 180) {
    this.minLevel = minLevel;
    this.ratio = ratio;
    this.refractoryMs = refractoryMs;
  }

  /** Returns true if this frame starts a new note. */
  push(f: Frame): boolean {
    const fired =
      f.rms > this.minLevel && f.rms > this.baseline * this.ratio && f.t - this.lastOnset > this.refractoryMs;
    if (fired) this.lastOnset = f.t;
    // baseline follows level slowly upwards, quickly downwards
    const k = f.rms > this.baseline ? 0.02 : 0.2;
    this.baseline += (f.rms - this.baseline) * k;
    return fired;
  }

  /** Follow ambient/decaying level without firing an onset (used while mic gate is closed). */
  track(f: Frame) {
    const k = f.rms > this.baseline ? 0.15 : 0.25;
    this.baseline += (f.rms - this.baseline) * k;
  }

  reset() {
    this.baseline = 0.002;
    this.lastOnset = -Infinity;
  }
}
