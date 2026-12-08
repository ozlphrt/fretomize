import { describe, expect, it } from 'vitest';
import { detectPitch, detectPitchDecimated } from './mpm';
import { centsOff } from '../music/notes';

function tone(freq: number, sr: number, n: number, harmonics = [1, 0.5, 0.3]): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    harmonics.forEach((a, h) => (v += a * Math.sin((2 * Math.PI * freq * (h + 1) * i) / sr)));
    out[i] = v * 0.3;
  }
  return out;
}

describe('MPM pitch detection', () => {
  const sr = 48000;
  for (const f of [41.2, 55, 73.42, 98, 196, 392]) {
    it(`detects ${f} Hz within 3 cents`, () => {
      const r = detectPitch(tone(f, sr, 4096), sr);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(3);
    });
  }
  for (const f of [41.2, 98, 196, 392]) {
    it(`decimated detector gets ${f} Hz within 5 cents`, () => {
      const r = detectPitchDecimated(tone(f, sr, 4096), sr, 4);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(5);
    });
  }
  it('recovers E1 (41.2 Hz) & F1 (43.65 Hz) even when laptop mic kills the fundamental', () => {
    for (const f of [41.2, 43.65]) {
      // zero 1st harmonic, strong 2nd + 3rd + 4th harmonics (missing-fundamental bass over laptop mic)
      const r = detectPitchDecimated(tone(f, sr, 6144, [0.02, 1.0, 0.65, 0.35]), sr, 4, 28, 1000, 0.75);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(8);
    }
  });
  it('tracks the full 6-string guitar range cleanly with the guitar DSP preset', () => {
    for (const f of [73.42, 82.41, 110, 146.83, 196, 246.94, 329.63, 493.88, 659.25]) {
      const r = detectPitchDecimated(tone(f, sr, 3072, [0.7, 1.0, 0.75, 0.45, 0.25]), sr, 2, 65, 1400, 0.64);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(5);
    }
  });
  it('keeps low guitar E2 (82.41 Hz) accurate even with 60 Hz single-coil mains hum', () => {
    const sig = tone(82.41, sr, 3072, [0.85, 1.0, 0.65, 0.35]);
    for (let i = 0; i < sig.length; i++) sig[i] += 0.12 * Math.sin((2 * Math.PI * 60 * i) / sr);
    const r = detectPitchDecimated(sig, sr, 2, 65, 1400, 0.64);
    expect(r).not.toBeNull();
    expect(Math.abs(centsOff(r!.freq, 82.41))).toBeLessThan(5);
  });
  it('recovers fretted F#1 (46.25 Hz) and G#1 (51.91 Hz) with harmonics and 50 Hz hum', () => {
    for (const f of [46.25, 51.91]) {
      const sig = tone(f, sr, 6144, [0.35, 1.0, 0.7, 0.4]);
      for (let i = 0; i < sig.length; i++) sig[i] += 0.08 * Math.sin((2 * Math.PI * 50 * i) / sr);
      const r = detectPitchDecimated(sig, sr, 4, 28, 1000, 0.66);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(10);
    }
  });
  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(4096), sr)).toBeNull();
  });
});
