import { describe, expect, it } from 'vitest';
import { OnsetDetector } from './onset';

describe('OnsetDetector', () => {
  it('detects a normal bass pluck right after loud prep speaker audio via onGateOpen()', () => {
    const det = new OnsetDetector(0.02, 2.2, 180);
    // Simulate loud speaker reference tone / TTS during prep phase
    for (let i = 0; i < 8; i++) {
      det.track({ t: i * 25, freq: 110, clarity: 0.9, rms: 0.08 });
    }
    // Open listen gate: must cap the elevated baseline so normal pluck isn't missed
    det.onGateOpen();
    expect(det.push({ t: 250, freq: 58.27, clarity: 0.78, rms: 0.035 })).toBe(true);
  });

  it('ignores sustained decay tail after a single pluck', () => {
    const det = new OnsetDetector(0.02, 2.2, 180);
    expect(det.push({ t: 100, freq: 51.91, clarity: 0.78, rms: 0.08 })).toBe(true);
    expect(det.push({ t: 310, freq: 51.91, clarity: 0.78, rms: 0.06 })).toBe(false);
  });
});
