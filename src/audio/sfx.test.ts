import { describe, expect, it } from 'vitest';
import {
  playHit,
  playLevelComplete,
  playMiss,
  playReferenceNote,
  playStageChange,
  SOUND_KITS,
} from './sfx';

describe('sfx sound pack', () => {
  it('exposes all five musical instrument feedback kits', () => {
    expect(SOUND_KITS.map((k) => k.id)).toEqual(['studio', 'guitar', 'wood', 'bass', 'synth']);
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
});
