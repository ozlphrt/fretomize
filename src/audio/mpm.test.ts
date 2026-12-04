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
  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(4096), sr)).toBeNull();
  });
});
