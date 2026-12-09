import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from './engine';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function setupMockAudio(options: {
  getUserMediaImpl?: () => Promise<MediaStream>;
  closeImpl?: () => Promise<void>;
} = {}) {
  const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
  const contexts: { state: string; close: ReturnType<typeof vi.fn>; resume: ReturnType<typeof vi.fn> }[] = [];

  const createStream = () => {
    const t = { stop: vi.fn() };
    tracks.push(t);
    return { getTracks: () => [t] } as unknown as MediaStream;
  };

  class MockAudioContext {
    state = 'suspended';
    audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
    createMediaStreamSource = vi.fn(() => ({ connect: vi.fn().mockReturnValue({ connect: vi.fn().mockReturnValue({ connect: vi.fn().mockReturnValue({ connect: vi.fn() }) }) }) }));
    createBiquadFilter = vi.fn(() => ({ type: 'lowpass', frequency: { value: 0 }, Q: { value: 0 }, connect: vi.fn().mockReturnThis(), disconnect: vi.fn() }));
    resume = vi.fn(async () => {
      this.state = 'running';
    });
    close = vi.fn(async () => {
      if (options.closeImpl) await options.closeImpl();
      this.state = 'closed';
    });
    constructor() {
      contexts.push(this);
    }
  }

  class MockAudioWorkletNode {
    port = { onmessage: null as unknown, postMessage: vi.fn(), close: vi.fn() };
    disconnect = vi.fn();
  }

  vi.stubGlobal('AudioContext', MockAudioContext);
  vi.stubGlobal('AudioWorkletNode', MockAudioWorkletNode);
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn(() => options.getUserMediaImpl ? options.getUserMediaImpl() : Promise.resolve(createStream())),
      enumerateDevices: vi.fn().mockResolvedValue([]),
    },
  });

  return { tracks, contexts, createStream };
}

describe('AudioEngine session generation lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('StrictMode double-mount race: start #2 wins cleanly and stop(0)/stop(stale) never kills it', async () => {
    const d1 = deferred<MediaStream>();
    const d2 = deferred<MediaStream>();
    let call = 0;
    const mock = setupMockAudio({
      getUserMediaImpl: () => {
        call += 1;
        return call === 1 ? d1.promise : d2.promise;
      },
    });

    const eng = new AudioEngine();
    const p1 = eng.start();
    const p2 = eng.start();

    const s2 = mock.createStream();
    d2.resolve(s2);
    const gen2 = await p2;
    expect(gen2).toBeGreaterThan(0);

    const s1 = mock.createStream();
    d1.resolve(s1);
    const gen1 = await p1;
    expect(gen1).toBe(0);
    // Stale stream 1 must be stopped immediately, while stream 2 stays active
    expect(mock.tracks[1].stop).toHaveBeenCalledTimes(1);
    expect(mock.tracks[0].stop).not.toHaveBeenCalled();

    // Calling stop(0) or stop(gen1) must NOT touch active session #2
    await eng.stop(0);
    await eng.stop(gen1);
    expect(mock.tracks[0].stop).not.toHaveBeenCalled();
    expect(mock.contexts[0].state).toBe('running');

    await eng.stop(gen2);
    expect(mock.tracks[0].stop).toHaveBeenCalledTimes(1);
  });

  it('slow previous ctx.close() cannot allow an older start() to supersede a newer start()', async () => {
    const closeGate = deferred<void>();
    let blockClose = true;
    setupMockAudio({
      closeImpl: async () => {
        if (blockClose) await closeGate.promise;
      },
    });

    const eng = new AudioEngine();
    const g0 = await eng.start();
    expect(g0).toBe(1);

    // Start #1 blocks inside previous ctx.close()
    const p1 = eng.start();
    // Start #2 fires before #1 finishes closing
    blockClose = false;
    const g2 = await eng.start();
    expect(g2).toBe(3);

    closeGate.resolve();
    const g1 = await p1;
    expect(g1).toBe(0);

    await eng.stop(g2);
  });

  it('emits onStateChange(true, gen) on start and (false, gen) on external stop', async () => {
    setupMockAudio();
    const eng = new AudioEngine();
    const events: [boolean, number][] = [];
    const unsub = eng.onStateChange((running, gen) => events.push([running, gen]));

    const g1 = await eng.start();
    await eng.stop();
    unsub();

    expect(events).toEqual([
      [true, g1],
      [false, g1],
    ]);
  });
});
