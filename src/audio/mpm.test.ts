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

function realisticPluck(
  freq: number,
  sr: number,
  n: number,
  harmonics: number[],
  humHz = 0,
  humAmp = 0,
  decay = 2.2,
  inharm = 0.00025,
): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const env = Math.exp(-decay * t);
    let v = 0;
    for (let h = 0; h < harmonics.length; h++) {
      const k = h + 1;
      const fk = freq * k * Math.sqrt(1 + inharm * k * k);
      v += harmonics[h] * Math.sin(2 * Math.PI * fk * t + h * 0.7);
    }
    out[i] = v * env * 0.3 + (humHz > 0 ? humAmp * 0.3 * Math.sin(2 * Math.PI * humHz * t) : 0);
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
  it('recovers low-E bass notes even when the 3rd harmonic dominates (e.g. G#1 vs D#3)', () => {
    for (const f of [41.2, 43.65, 46.25, 49.0, 51.91, 55.0, 58.27, 61.74]) {
      const sig = realisticPluck(f, sr, 6144, [0.02, 0.15, 1.0, 0.1, 0.08, 0.2], 50, 0.05);
      const r = detectPitchDecimated(sig, sr, 4, 28, 1000, 0.66);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(10);
    }
  });
  it('recovers midpoint-plucked odd-harmonic G#1 (51.91 Hz) with 50 Hz hum', () => {
    const sig = realisticPluck(51.91, sr, 6144, [0.08, 0.05, 1.0, 0.04, 0.25], 50, 0.05);
    const r = detectPitchDecimated(sig, sr, 4, 28, 1000, 0.66);
    expect(r).not.toBeNull();
    expect(Math.abs(centsOff(r!.freq, 51.91))).toBeLessThan(10);
  });
  it('does not falsely drop real upper notes in the presence of 50/60 Hz mains hum', () => {
    const cases: [number, number, number][] = [
      [73.42, 50, 0.15],
      [77.78, 50, 0.15],
      [103.83, 50, 0.15],
      [155.56, 50, 0.2],
      [174.61, 60, 0.2],
    ];
    for (const [f, humHz, humAmp] of cases) {
      const sig = realisticPluck(f, sr, 6144, [0.8, 1.0, 0.6, 0.3], humHz, humAmp);
      const r = detectPitchDecimated(sig, sr, 4, 28, 1000, 0.66);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(10);
    }
  });
  it('ignores faint sympathetic open-string resonance when playing D3 (146.8 Hz), A2, or E2', () => {
    const withSymp = (freq: number, sympFreq: number, sympAmp: number) => {
      const sig = realisticPluck(freq, sr, 6144, [1.0, 0.5, 0.25], 0, 0, 2.0, 0);
      for (let i = 0; i < sig.length; i++) {
        sig[i] += sympAmp * 0.3 * Math.exp((-2.0 * i) / sr) * Math.sin((2 * Math.PI * sympFreq * i) / sr + 0.4);
      }
      return sig;
    };
    for (const amp of [0.12, 0.2, 0.32, 0.4]) {
      const r = detectPitchDecimated(withSymp(146.83, 73.42, amp), sr, 4, 28, 1000, 0.66);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, 146.83))).toBeLessThan(10);
    }
    for (const [f, symp] of [[110, 55], [82.41, 41.2]] as const) {
      const r = detectPitchDecimated(withSymp(f, symp, 0.28), sr, 4, 28, 1000, 0.66);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, f))).toBeLessThan(10);
    }
    // Real plucked open D2 (normal and weak fundamental) still locks on D2
    for (const harms of [[0.7, 1.0, 0.5, 0.25], [0.2, 1.0, 0.4, 0.2]]) {
      const r = detectPitchDecimated(realisticPluck(73.42, sr, 6144, harms, 0, 0, 2.0, 0), sr, 4, 28, 1000, 0.66);
      expect(r).not.toBeNull();
      expect(Math.abs(centsOff(r!.freq, 73.42))).toBeLessThan(10);
    }
  });
  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(4096), sr)).toBeNull();
  });
});
