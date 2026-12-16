export const MISTAKE_MODAL_THRESHOLD = 6;

export interface MistakeTrackerState {
  misses: Map<string, number>;
  cleanStreak: Map<string, number>;
}

export interface MistakeStepLike {
  pc: number;
  position?: { string: number; fret: number };
  anyString?: boolean;
}

export interface HistoricalAttemptLike {
  targetPc: number;
  string?: number;
  fret?: number;
  pass: boolean;
  hinted?: boolean;
  ts?: number;
}

export function mistakeKeyForStep(step: MistakeStepLike): string {
  if (step.position && !step.anyString) {
    return `pos:${step.position.string}:${step.position.fret}`;
  }
  return `pc:${step.pc}`;
}

export function mistakeKeyForAttempt(a: {
  targetPc: number;
  string?: number;
  fret?: number;
}): string {
  if (a.string !== undefined && a.fret !== undefined) {
    return `pos:${a.string}:${a.fret}`;
  }
  return `pc:${a.targetPc}`;
}

function replayKey(
  state: MistakeTrackerState,
  key: string,
  pass: boolean,
  hinted = false,
): void {
  if (pass && !hinted) {
    const nextClean = (state.cleanStreak.get(key) ?? 0) + 1;
    state.cleanStreak.set(key, nextClean);
    if (nextClean >= 2) {
      state.misses.set(key, 0);
    }
    return;
  }
  if (!pass) {
    state.cleanStreak.set(key, 0);
    state.misses.set(key, (state.misses.get(key) ?? 0) + 1);
  }
}

export function createMistakeTracker(
  historicalAttempts: readonly HistoricalAttemptLike[] = [],
): MistakeTrackerState {
  const state: MistakeTrackerState = {
    misses: new Map(),
    cleanStreak: new Map(),
  };
  if (!historicalAttempts.length) return state;

  const sorted = [...historicalAttempts].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  for (const a of sorted) {
    const pcKey = `pc:${a.targetPc}`;
    replayKey(state, pcKey, a.pass, !!a.hinted);
    if (a.string !== undefined && a.fret !== undefined) {
      replayKey(state, `pos:${a.string}:${a.fret}`, a.pass, !!a.hinted);
    }
  }

  for (const [k, count] of state.misses.entries()) {
    if (count >= MISTAKE_MODAL_THRESHOLD) {
      state.misses.set(k, MISTAKE_MODAL_THRESHOLD - 1);
    }
  }
  return state;
}

export function recordMistakeOutcome(
  tracker: MistakeTrackerState,
  key: string,
  pass: boolean,
  hinted = false,
): { count: number; shouldOpenModal: boolean } {
  if (pass && !hinted) {
    const nextClean = (tracker.cleanStreak.get(key) ?? 0) + 1;
    tracker.cleanStreak.set(key, nextClean);
    if (nextClean >= 2) {
      tracker.misses.set(key, 0);
    }
    return {
      count: tracker.misses.get(key) ?? 0,
      shouldOpenModal: false,
    };
  }
  if (!pass) {
    tracker.cleanStreak.set(key, 0);
    const count = (tracker.misses.get(key) ?? 0) + 1;
    tracker.misses.set(key, count);
    return {
      count,
      shouldOpenModal: count >= MISTAKE_MODAL_THRESHOLD,
    };
  }
  return {
    count: tracker.misses.get(key) ?? 0,
    shouldOpenModal: false,
  };
}

export function resetMistakeKey(tracker: MistakeTrackerState, key: string): void {
  tracker.misses.delete(key);
  tracker.cleanStreak.delete(key);
}
