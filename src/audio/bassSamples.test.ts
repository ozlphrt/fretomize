import { describe, expect, it, vi } from 'vitest';
import {
  findNearestBassSample,
  hasAllBassSamplesReady,
  hasBassSampleReady,
  playBassSample,
  preloadBassSamples,
} from './bassSamples';

describe('bassSamples', () => {
  it('picks the nearest bundled bass sample across 4, 5, and 6-string ranges', () => {
    expect(findNearestBassSample(23)).toEqual({ sample: { midi: 23, file: 'B0.mp3' }, semitoneOffset: 0 });
    expect(findNearestBassSample(28)).toEqual({ sample: { midi: 28, file: 'E1.mp3' }, semitoneOffset: 0 });
    expect(findNearestBassSample(30)).toEqual({ sample: { midi: 31, file: 'G1.mp3' }, semitoneOffset: -1 });
    expect(findNearestBassSample(33)).toEqual({ sample: { midi: 33, file: 'A1.mp3' }, semitoneOffset: 0 });
    expect(findNearestBassSample(38)).toEqual({ sample: { midi: 38, file: 'D2.mp3' }, semitoneOffset: 0 });
    expect(findNearestBassSample(40)).toEqual({ sample: { midi: 41, file: 'F2.mp3' }, semitoneOffset: -1 });
    expect(findNearestBassSample(43)).toEqual({ sample: { midi: 43, file: 'G2.mp3' }, semitoneOffset: 0 });
    expect(findNearestBassSample(55)).toEqual({ sample: { midi: 55, file: 'G3.mp3' }, semitoneOffset: 0 });
  });

  it('preloads and plays decoded samples with pitch-shift & A4 playbackRate', async () => {
    const mkParam = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const mkNode = () => ({ connect() { return this; } });
    const started: { rate: number }[] = [];

    const ctx = {
      state: 'running',
      decodeAudioData: vi.fn(async () => ({ duration: 2.5 })),
      createBufferSource: () => {
        const node = {
          ...mkNode(),
          buffer: null,
          playbackRate: { value: 1 },
          start: () => { started.push({ rate: node.playbackRate.value }); },
          stop: vi.fn(),
        };
        return node;
      },
      createBiquadFilter: () => ({ ...mkNode(), type: 'peaking', frequency: mkParam(), Q: mkParam(), gain: mkParam() }),
      createGain: () => ({ ...mkNode(), gain: mkParam() }),
    } as unknown as AudioContext;

    expect(hasBassSampleReady(ctx, 40)).toBe(false);
    expect(playBassSample(ctx, {} as AudioNode, 40, 0)).toBe(false);

    const prevFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    try {
      await preloadBassSamples(ctx, [40, 43]);
      expect(hasBassSampleReady(ctx, 40)).toBe(true);
      expect(hasBassSampleReady(ctx, 43)).toBe(true);
      expect(hasAllBassSamplesReady(ctx)).toBe(false);

      expect(playBassSample(ctx, {} as AudioNode, 40, 0.1, { a4: 440, duration: 1.2 })).toBe(true);
      expect(started[0].rate).toBeCloseTo(2 ** (-1 / 12), 5);

      expect(playBassSample(ctx, {} as AudioNode, 43, 0.2, { a4: 432, duration: 1.2 })).toBe(true);
      expect(started[1].rate).toBeCloseTo(432 / 440, 5);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
