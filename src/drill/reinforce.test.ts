import { describe, expect, it } from 'vitest';
import {
  createReinforceTracker,
  MAX_REINFORCE_PER_NOTE,
  MAX_SESSION_REINFORCE,
  recordReinforcePass,
  scheduleMistakeReinforcement,
  stepReinforceKey,
  type ReinforceableStep,
} from './reinforce';

function mkSteps(count: number, startMidi = 28): ReinforceableStep[] {
  const names = ['E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C', 'C#', 'D', 'D#'];
  return Array.from({ length: count }, (_, i) => ({
    pc: (4 + i) % 12,
    prompt: names[i % names.length],
    answer: names[i % names.length],
    itemTitle: 'Natural notes',
    first: true,
    midi: startMidi + i,
    position: { string: 0, fret: i % 13, midi: startMidi + i },
    kind: 'final',
  }));
}

describe('spaced in-session mistake reinforcement', () => {
  it('inserts 2 spaced recovery copies after a first miss with intervening notes', () => {
    const tracker = createReinforceTracker();
    const initial = mkSteps(8);
    const missedKey = stepReinforceKey(initial[0]);
    const { steps, scheduledCount } = scheduleMistakeReinforcement(initial, 0, tracker);

    expect(scheduledCount).toBe(2);
    expect(steps.length).toBe(10);
    const reinforcedIndices = steps
      .map((s, i) => (s.reinforced && stepReinforceKey(s) === missedKey ? i : -1))
      .filter((i) => i >= 0);
    expect(reinforcedIndices).toHaveLength(2);
    expect(reinforcedIndices[0]).toBeGreaterThanOrEqual(2);
    expect(reinforcedIndices[1]).toBeGreaterThan(reinforcedIndices[0] + 1);
    expect(steps[reinforcedIndices[0]].kind).toBe('review');
  });

  it('caps repeat reinforcement at MAX_REINFORCE_PER_NOTE and MAX_SESSION_REINFORCE', () => {
    const tracker = createReinforceTracker();
    let steps = mkSteps(12);
    // First miss on step 0 -> 2 inserts
    steps = scheduleMistakeReinforcement(steps, 0, tracker).steps;
    // Repeat miss on same key -> +1 insert (reaches MAX_REINFORCE_PER_NOTE = 3)
    const repeat = scheduleMistakeReinforcement(steps, 0, tracker);
    expect(repeat.scheduledCount).toBe(1);
    steps = repeat.steps;
    // Third miss on same key -> 0 additional inserts
    expect(scheduleMistakeReinforcement(steps, 0, tracker).scheduledCount).toBe(0);
    expect(tracker.totalInserts).toBe(MAX_REINFORCE_PER_NOTE);

    // Exhaust session cap across distinct notes
    let cursor = 1;
    while (cursor < steps.length && tracker.totalInserts < MAX_SESSION_REINFORCE) {
      if (!steps[cursor].reinforced) {
        steps = scheduleMistakeReinforcement(steps, cursor, tracker).steps;
      }
      cursor += 1;
    }
    expect(tracker.totalInserts).toBeLessThanOrEqual(MAX_SESSION_REINFORCE);
    expect(scheduleMistakeReinforcement(steps, 2, tracker).scheduledCount).toBe(0);
  });

  it('prunes remaining extra copies once a missed note is passed cleanly twice', () => {
    const tracker = createReinforceTracker();
    let steps = mkSteps(8);
    const missedKey = stepReinforceKey(steps[0]);
    steps = scheduleMistakeReinforcement(steps, 0, tracker).steps;
    const firstRev = steps.findIndex((s) => s.reinforced && stepReinforceKey(s) === missedKey);
    expect(firstRev).toBeGreaterThan(0);

    // First clean recovery
    const p1 = recordReinforcePass(steps, firstRev, tracker);
    expect(p1.recovered).toBe(true);
    steps = p1.steps;
    const secondRev = steps.findIndex((s, i) => i > firstRev && s.reinforced && stepReinforceKey(s) === missedKey);
    expect(secondRev).toBeGreaterThan(firstRev);

    // Second clean recovery (after a repeat queue, prune extras cleanly)
    steps = scheduleMistakeReinforcement(steps, secondRev, tracker).steps;
    expect(steps.filter((s, i) => i > secondRev && s.reinforced && stepReinforceKey(s) === missedKey).length).toBeGreaterThan(0);
    recordReinforcePass(steps, secondRev, tracker); // reset cleanAfterMiss -> 1
    const thirdRev = steps.findIndex((s, i) => i > secondRev && s.reinforced && stepReinforceKey(s) === missedKey);
    // Prune after 2 clean hits
    const p2 = recordReinforcePass(steps, thirdRev, tracker);
    expect(p2.recovered).toBe(true);
    expect(p2.steps.filter((s, i) => i > thirdRev && s.reinforced && stepReinforceKey(s) === missedKey)).toHaveLength(0);
  });

  it('skips intro and block steps', () => {
    const tracker = createReinforceTracker();
    const steps = mkSteps(5);
    steps[0].kind = 'intro';
    steps[1].kind = 'block';
    expect(scheduleMistakeReinforcement(steps, 0, tracker).scheduledCount).toBe(0);
    expect(scheduleMistakeReinforcement(steps, 1, tracker).scheduledCount).toBe(0);
  });

  it('does not split multi-step pattern sequences when scheduling recovery', () => {
    const tracker = createReinforceTracker();
    const pattern: ReinforceableStep[] = [
      { pc: 0, prompt: 'C', answer: 'C', itemTitle: 'C triad', first: true },
      { pc: 4, prompt: 'E', answer: 'E', itemTitle: 'C triad', first: false },
      { pc: 7, prompt: 'G', answer: 'G', itemTitle: 'C triad', first: false },
      { pc: 2, prompt: 'D', answer: 'D', itemTitle: 'D triad', first: true },
      { pc: 6, prompt: 'F#', answer: 'F#', itemTitle: 'D triad', first: false },
      { pc: 9, prompt: 'A', answer: 'A', itemTitle: 'D triad', first: false },
    ];
    const { steps, scheduledCount } = scheduleMistakeReinforcement(pattern, 0, tracker);
    expect(scheduledCount).toBeGreaterThan(0);
    // D triad notes must still stay contiguous
    const dIdx = steps.findIndex((s) => s.itemTitle === 'D triad' && s.first);
    expect(steps[dIdx + 1].prompt).toBe('F#');
    expect(steps[dIdx + 2].prompt).toBe('A');
    const rev = steps.find((s) => s.reinforced);
    expect(rev?.kind).toBeUndefined();
  });
});
