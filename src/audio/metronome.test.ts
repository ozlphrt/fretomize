import { describe, expect, it } from 'vitest';
import { computeBeatOffset } from './metronome';

describe('computeBeatOffset', () => {
  it('returns null when beats are empty or bpm is invalid', () => {
    expect(computeBeatOffset(1000, [], 80)).toBeNull();
    expect(computeBeatOffset(1000, [1000], 0)).toBeNull();
  });

  it('prevents the -461ms negative-modulo wrap bug when future beats are scheduled', () => {
    // At 80 BPM (750 ms per beat), if past beat is 1000 and future scheduled beat is 1750,
    // an onset at 1289 is +289 ms past beat 1000 (not 1289 - 1750 = -461 ms).
    const off = computeBeatOffset(1289, [1000, 1750], 80, 0);
    expect(off).toBeCloseTo(289, 5);
  });

  it('reports symmetric early and late offsets bounded within [-interval/2, +interval/2]', () => {
    const beats = [1000, 1750, 2500];
    expect(computeBeatOffset(1710, beats, 80, 0)).toBeCloseTo(-40, 5);
    expect(computeBeatOffset(1790, beats, 80, 0)).toBeCloseTo(40, 5);
    const edge = computeBeatOffset(1375, beats, 80, 0)!;
    expect(Math.abs(edge)).toBeCloseTo(375, 5);
  });

  it('subtracts audio round-trip compensationMs before comparing to beat', () => {
    const off = computeBeatOffset(1805, [1000, 1750, 2500], 80, 55);
    expect(off).toBeCloseTo(0, 5);
  });

  it('wraps extrapolated onsets cleanly outside the recorded beat array', () => {
    // 100 BPM -> 600 ms interval. Beats recorded at 1000, 1600. Onset near projected beat 2200 (+25 ms).
    expect(computeBeatOffset(2225, [1000, 1600], 100, 0)).toBeCloseTo(25, 5);
    expect(computeBeatOffset(2175, [1000, 1600], 100, 0)).toBeCloseTo(-25, 5);
  });
});
