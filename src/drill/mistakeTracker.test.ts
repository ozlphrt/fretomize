import { describe, expect, it } from 'vitest';
import {
  createMistakeTracker,
  MISTAKE_MODAL_THRESHOLD,
  mistakeKeyForAttempt,
  mistakeKeyForStep,
  recordMistakeOutcome,
  resetMistakeKey,
} from './mistakeTracker';

describe('mistakeTracker', () => {
  it('opens the mistake modal only after strictly more than 5 misses (6th miss)', () => {
    const tracker = createMistakeTracker();
    const key = mistakeKeyForStep({ pc: 8, position: { string: 0, fret: 4 } });
    expect(key).toBe('pos:0:4');

    for (let i = 1; i <= 5; i++) {
      const r = recordMistakeOutcome(tracker, key, false);
      expect(r.count).toBe(i);
      expect(r.shouldOpenModal).toBe(false);
    }

    const sixth = recordMistakeOutcome(tracker, key, false);
    expect(sixth.count).toBe(MISTAKE_MODAL_THRESHOLD);
    expect(sixth.shouldOpenModal).toBe(true);
  });

  it('clears accumulated misses after 2 consecutive clean passes', () => {
    const tracker = createMistakeTracker();
    const key = mistakeKeyForStep({ pc: 5, position: { string: 3, fret: 10 }, anyString: true });
    expect(key).toBe('pc:5');

    for (let i = 0; i < 4; i++) {
      recordMistakeOutcome(tracker, key, false);
    }
    expect(recordMistakeOutcome(tracker, key, true, false).count).toBe(4);
    expect(recordMistakeOutcome(tracker, key, true, false).count).toBe(0);

    const nextMiss = recordMistakeOutcome(tracker, key, false);
    expect(nextMiss.count).toBe(1);
    expect(nextMiss.shouldOpenModal).toBe(false);
  });

  it('seeds up to 5 historical unresolved misses so 1 live miss triggers modal, and resets cleanly', () => {
    const history = Array.from({ length: 8 }, (_, i) => ({
      targetPc: 2,
      string: 3,
      fret: 7,
      pass: false,
      ts: 1000 + i,
    }));
    const tracker = createMistakeTracker(history);
    const key = mistakeKeyForAttempt({ targetPc: 2, string: 3, fret: 7 });
    expect(tracker.misses.get(key)).toBe(5);
    expect(tracker.misses.get('pc:2')).toBe(5);

    const liveMiss = recordMistakeOutcome(tracker, key, false);
    expect(liveMiss.count).toBe(6);
    expect(liveMiss.shouldOpenModal).toBe(true);

    resetMistakeKey(tracker, key);
    const afterReset = recordMistakeOutcome(tracker, key, false);
    expect(afterReset.count).toBe(1);
    expect(afterReset.shouldOpenModal).toBe(false);
  });
});
