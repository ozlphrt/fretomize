import { describe, expect, it, vi } from 'vitest';
import { computeBeatOffset, MET_SOUNDS, Metronome } from './metronome';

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

describe('MET_SOUNDS & metronome percussion timbres', () => {
  it('exposes woodblock, rimshot, closed hat, open/closed hat, kick & hat groove, and beep', () => {
    expect(MET_SOUNDS.map((m) => m.id)).toEqual([
      'woodblock',
      'rimshot',
      'hihat',
      'hihat-open',
      'groove',
      'beep',
    ]);
  });

  it('previews hihat-open and kick+hat groove safely with or without Web Audio', () => {
    const met = new Metronome();
    for (const s of MET_SOUNDS) {
      expect(() => met.preview(s.id)).not.toThrow();
    }

    let startedSources = 0;
    let startedOscs = 0;
    const mkParam = () => ({
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
    });
    const mkNode = () => ({ connect() { return this; }, disconnect() {} });
    class FakeAudioContext {
      state: AudioContextState = 'running';
      sampleRate = 44100;
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => {});
      createGain = () => ({ ...mkNode(), gain: mkParam() });
      createBuffer = (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
      createBufferSource = () => ({ ...mkNode(), buffer: null, start: () => { startedSources++; }, stop: () => {} });
      createBiquadFilter = () => ({ ...mkNode(), type: 'highpass', frequency: mkParam(), Q: mkParam() });
      createOscillator = () => ({
        ...mkNode(),
        type: 'sine',
        frequency: mkParam(),
        start: () => { startedOscs++; },
        stop: () => {},
      });
    }

    const prevWin = globalThis.window;
    Object.defineProperty(globalThis, 'window', {
      value: { AudioContext: FakeAudioContext },
      configurable: true,
    });
    try {
      const m2 = new Metronome();
      m2.preview('hihat-open', 0.6);
      expect(startedSources).toBeGreaterThanOrEqual(3);
      const beforeGrooveSrc = startedSources;
      m2.preview('groove', 0.6);
      expect(startedSources - beforeGrooveSrc).toBeGreaterThanOrEqual(4);
      expect(startedOscs).toBeGreaterThanOrEqual(2);
    } finally {
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
    }
  });
});
