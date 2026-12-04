import { describe, expect, it } from 'vitest';
import { initialRhythmStage, nextAdaptiveStage } from './adaptive';
import type { AttemptResult } from './scoring';

const mkAttempt = (pass: boolean, reactionMs = 900): AttemptResult => ({
  pass,
  score: pass ? 92 : 35,
  pitch: pass ? 95 : 0,
  timing: 95,
  cleanliness: 90,
  detectedMidi: 28,
  centsErr: 0,
  reactionMs,
  pitchClassOk: pass,
  octaveOk: pass,
  feedback: [],
});

describe('adaptive rhythm progression', () => {
  it('starts unmastered Learn lessons in focus even when metronomeOn is true', () => {
    expect(initialRhythmStage({ relaxedTiming: true, levelPassed: false, metronomeOn: true })).toBe('focus');
  });

  it('starts mastered Learn lessons and Practice/Theory drills directly in groove when metronomeOn', () => {
    expect(initialRhythmStage({ relaxedTiming: true, levelPassed: true, metronomeOn: true })).toBe('groove');
    expect(initialRhythmStage({ relaxedTiming: false, levelPassed: false, metronomeOn: true })).toBe('groove');
    expect(initialRhythmStage({ relaxedTiming: true, levelPassed: true, metronomeOn: false })).toBe('focus');
  });

  it('promotes from focus to groove after 6 consecutive clean fast hits', () => {
    const slow = Array.from({ length: 6 }, () => mkAttempt(true, 2200));
    expect(
      nextAdaptiveStage({ stage: 'focus', relaxedTiming: true, levelPassed: false, metronomeOn: true, history: slow }).stage,
    ).toBe('focus');

    const fast = Array.from({ length: 6 }, () => mkAttempt(true, 1100));
    const promo = nextAdaptiveStage({
      stage: 'focus',
      relaxedTiming: true,
      levelPassed: false,
      metronomeOn: true,
      history: fast,
    });
    expect(promo.stage).toBe('groove');
    expect(promo.banner).toContain('Metronome ON');
  });

  it('steps gently back from groove to focus after two consecutive misses', () => {
    const hist = [mkAttempt(true), mkAttempt(false), mkAttempt(false)];
    const drop = nextAdaptiveStage({
      stage: 'groove',
      relaxedTiming: true,
      levelPassed: false,
      metronomeOn: true,
      history: hist,
    });
    expect(drop.stage).toBe('focus');
    expect(drop.banner).toContain('Metronome paused');
  });
});
