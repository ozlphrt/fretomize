import { describe, expect, it, vi } from 'vitest';
import { DRUM_FILES, hasDrumSamplesReady, playDrumSample, preloadDrumKit, type DrumPiece } from './drumSamples';

describe('drumSamples loader', () => {
  it('defines WAV assets for all 10 studio kit pieces', () => {
    const pieces = Object.keys(DRUM_FILES) as DrumPiece[];
    expect(pieces).toEqual([
      'kick',
      'snare',
      'sidestick',
      'tom',
      'hat-closed',
      'hat-soft',
      'hat-open',
      'crash',
      'ride',
      'splash',
    ]);
    for (const file of Object.values(DRUM_FILES)) {
      expect(file.endsWith('.wav')).toBe(true);
    }
  });

  it('gracefully returns false and no-ops when fetch or decodeAudioData is unavailable', async () => {
    const fakeCtx = { state: 'running' } as unknown as AudioContext;
    await expect(preloadDrumKit(fakeCtx, ['kick'])).resolves.toBeUndefined();
    expect(hasDrumSamplesReady(fakeCtx, ['kick'])).toBe(false);
    expect(playDrumSample(fakeCtx, {} as AudioNode, 'kick', 0, 0.8)).toBe(false);
  });

  it('fetches, decodes, caches, and plays studio samples on a Web Audio context', async () => {
    const started: number[] = [];
    const stopped: number[] = [];
    const mkParam = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const mkNode = () => ({ connect() { return this; }, disconnect() {} });
    const decodedBuf = { duration: 0.45, length: 19845 } as unknown as AudioBuffer;

    const prevFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(128),
    })) as unknown as typeof fetch;

    const fakeCtx = {
      state: 'running',
      currentTime: 1,
      destination: {},
      decodeAudioData: vi.fn(async () => decodedBuf),
      createGain: () => ({ ...mkNode(), gain: mkParam() }),
      createBufferSource: () => ({
        ...mkNode(),
        buffer: null,
        playbackRate: mkParam(),
        start: (t: number) => started.push(t),
        stop: (t: number) => stopped.push(t),
      }),
    } as unknown as AudioContext;

    try {
      await preloadDrumKit(fakeCtx, ['kick', 'hat-open']);
      expect(hasDrumSamplesReady(fakeCtx, ['kick', 'hat-open'])).toBe(true);

      const playedOpen = playDrumSample(fakeCtx, fakeCtx.destination, 'hat-open', 1.25, 0.65, {
        maxDur: 0.3,
        fadeMs: 25,
      });
      expect(playedOpen).toBe(true);
      expect(started).toEqual([1.25]);
      expect(stopped[0]).toBeCloseTo(1.565, 5);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
