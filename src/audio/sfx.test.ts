import { describe, expect, it, vi } from 'vitest';
import {
  playHit,
  playLevelComplete,
  playMiss,
  playReferenceNote,
  playStageChange,
  SOUND_KITS,
} from './sfx';

describe('sfx sound pack', () => {
  it('exposes all six musical instrument and percussion feedback kits', () => {
    expect(SOUND_KITS.map((k) => k.id)).toEqual(['studio', 'guitar', 'wood', 'bass', 'synth', 'drums']);
  });

  it('acts as a safe no-op in environments without Web Audio', () => {
    expect(() => playReferenceNote(40)).not.toThrow();
    expect(() => playReferenceNote(52, { isGuitar: true, a4: 440, volume: 0.2 })).not.toThrow();
    for (const kit of SOUND_KITS) {
      expect(() => playHit(false, kit.id)).not.toThrow();
      expect(() => playHit(true, kit.id)).not.toThrow();
      expect(() => playMiss(kit.id)).not.toThrow();
      expect(() => playStageChange('groove', kit.id)).not.toThrow();
      expect(() => playStageChange('focus', kit.id)).not.toThrow();
      expect(() => playLevelComplete(true, kit.id)).not.toThrow();
      expect(() => playLevelComplete(false, kit.id)).not.toThrow();
    }
  });

  it('resumes a suspended AudioContext before scheduling hit/miss chimes', async () => {
    let startedOscs = 0;
    const mkParam = () => ({
      value: 0,
      setValueAtTime: () => {},
      linearRampToValueAtTime: () => {},
      exponentialRampToValueAtTime: () => {},
    });
    const mkNode = () => ({ connect() { return this; }, disconnect() {} });
    class FakeAudioContext {
      state: AudioContextState = 'suspended';
      sampleRate = 44100;
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => { this.state = 'running'; });
      createDynamicsCompressor = () => ({ ...mkNode(), threshold: mkParam(), knee: mkParam(), ratio: mkParam(), attack: mkParam(), release: mkParam() });
      createGain = () => ({ ...mkNode(), gain: mkParam() });
      createBuffer = (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
      createConvolver = () => ({ ...mkNode(), buffer: null });
      createBufferSource = () => ({ ...mkNode(), buffer: null, start: () => {}, stop: () => {} });
      createBiquadFilter = () => ({ ...mkNode(), type: 'lowpass', frequency: mkParam(), Q: mkParam(), gain: mkParam() });
      createOscillator = () => ({
        ...mkNode(),
        type: 'sine',
        frequency: mkParam(),
        detune: mkParam(),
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
      playHit(false, 'studio');
      playMiss('studio');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedOscs).toBeGreaterThanOrEqual(4);

      const beforeDrums = startedOscs;
      playHit(true, 'drums');
      playMiss('drums');
      playStageChange('groove', 'drums');
      playLevelComplete(true, 'drums');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedOscs - beforeDrums).toBeGreaterThanOrEqual(8);
      const beforeBass = startedOscs;
      playReferenceNote(43, { duration: 1.3 });
      await new Promise((r) => setTimeout(r, 15));
      expect(startedOscs - beforeBass).toBe(4);
    } finally {
      Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
    }
  });
});
