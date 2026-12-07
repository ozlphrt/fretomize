import type { Position } from '../music/fretboard';
import type { StepKind } from './lessons';

export interface ReinforceableStep {
  pc: number;
  prompt: string;
  answer: string;
  itemTitle: string;
  first: boolean;
  midi?: number;
  position?: Position;
  seg?: string;
  kind?: StepKind;
  reps?: number;
  reinforced?: boolean;
}

export interface ReinforceTracker {
  byKey: Map<string, { inserts: number; cleanAfterMiss: number }>;
  totalInserts: number;
}

export const MAX_REINFORCE_PER_NOTE = 3;
export const MAX_SESSION_REINFORCE = 12;

export function createReinforceTracker(): ReinforceTracker {
  return { byKey: new Map(), totalInserts: 0 };
}

/** Unique identity for a note/position target inside the session. */
export function stepReinforceKey(step: ReinforceableStep): string {
  if (step.position) return `${step.position.string}:${step.position.fret}`;
  return `pc:${step.pc}:${step.prompt}`;
}

function findInsertIndex<T extends ReinforceableStep>(
  list: readonly T[],
  startIdx: number,
  desiredGap: number,
  key: string,
): number {
  let pos = Math.min(list.length, startIdx + 1 + desiredGap);
  // Keep multi-step patterns (e.g., triad/scale sequences where first === false) intact
  while (
    pos < list.length &&
    pos > 0 &&
    list[pos].first === false &&
    list[pos].itemTitle === list[pos - 1]?.itemTitle &&
    list[pos].kind === undefined
  ) {
    pos += 1;
  }
  // Avoid placing the same note immediately back-to-back with an identical step
  if (
    pos < list.length &&
    ((pos > 0 && stepReinforceKey(list[pos - 1]) === key) || stepReinforceKey(list[pos]) === key)
  ) {
    pos = Math.min(list.length, pos + 1);
  }
  return Math.min(list.length, pos);
}

/**
 * After an incorrect attempt on `steps[idx]`, insert spaced recovery copies later
 * in the session queue so the player revisits the note after a few intervening notes.
 */
export function scheduleMistakeReinforcement<T extends ReinforceableStep>(
  steps: readonly T[],
  idx: number,
  tracker: ReinforceTracker,
): { steps: T[]; scheduledCount: number } {
  const cur = steps[idx];
  if (!cur || cur.kind === 'intro' || cur.kind === 'block') {
    return { steps: [...steps], scheduledCount: 0 };
  }

  const key = stepReinforceKey(cur);
  const entry = tracker.byKey.get(key) ?? { inserts: 0, cleanAfterMiss: 0 };
  entry.cleanAfterMiss = 0;

  const gaps = entry.inserts === 0 ? [2, 5] : [3];
  const noteCap = MAX_REINFORCE_PER_NOTE - entry.inserts;
  const sessionCap = MAX_SESSION_REINFORCE - tracker.totalInserts;
  const budget = Math.max(0, Math.min(gaps.length, noteCap, sessionCap));
  if (budget <= 0) {
    tracker.byKey.set(key, entry);
    return { steps: [...steps], scheduledCount: 0 };
  }

  const nextSteps = [...steps];
  let scheduledCount = 0;
  for (let i = 0; i < budget; i++) {
    const gap = gaps[i] + i; // account for earlier inserted element
    const insertAt = findInsertIndex(nextSteps, idx, gap, key);
    const clone: T = {
      ...cur,
      kind: cur.kind ? ('review' as StepKind) : undefined,
      reinforced: true,
      first: true,
    };
    nextSteps.splice(insertAt, 0, clone);
    scheduledCount += 1;
  }

  entry.inserts += scheduledCount;
  tracker.totalInserts += scheduledCount;
  tracker.byKey.set(key, entry);

  return { steps: nextSteps, scheduledCount };
}

/**
 * Record a clean hit; once a missed note has been recovered cleanly twice in a row,
 * prune any redundant extra reinforcement copies queued later in the session.
 */
export function recordReinforcePass<T extends ReinforceableStep>(
  steps: readonly T[],
  idx: number,
  tracker: ReinforceTracker,
): { steps: T[]; recovered: boolean } {
  const cur = steps[idx];
  if (!cur) return { steps: [...steps], recovered: false };

  const key = stepReinforceKey(cur);
  const entry = tracker.byKey.get(key);
  if (!entry) return { steps: [...steps], recovered: false };

  entry.cleanAfterMiss += 1;
  const recovered = Boolean(cur.reinforced);
  if (entry.cleanAfterMiss < 2) {
    return { steps: [...steps], recovered };
  }

  const nextSteps = steps.filter(
    (s, i) => !(i > idx && s.reinforced && stepReinforceKey(s) === key),
  );
  return { steps: nextSteps, recovered };
}
