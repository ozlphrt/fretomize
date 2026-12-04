import type { AttemptResult } from './scoring';

export type RhythmStage = 'focus' | 'groove';

export function initialRhythmStage(opts: {
  relaxedTiming?: boolean;
  levelPassed: boolean;
  metronomeOn: boolean;
}): RhythmStage {
  if (!opts.metronomeOn) return 'focus';
  if (!opts.relaxedTiming || opts.levelPassed) return 'groove';
  return 'focus';
}

export function nextAdaptiveStage(opts: {
  stage: RhythmStage;
  relaxedTiming?: boolean;
  levelPassed: boolean;
  metronomeOn: boolean;
  history: readonly AttemptResult[];
}): { stage: RhythmStage; banner: string | null } {
  if (!opts.metronomeOn) return { stage: 'focus', banner: null };
  if (!opts.relaxedTiming || opts.levelPassed) return { stage: 'groove', banner: null };

  if (opts.stage === 'focus') {
    if (opts.history.length >= 6) {
      const tail = opts.history.slice(-6);
      const allPass = tail.every((r) => r.pass);
      const avgMs = tail.reduce((s, r) => s + r.reactionMs, 0) / tail.length;
      if (allPass && avgMs <= 1800) {
        return {
          stage: 'groove',
          banner: 'Notes locked in! Metronome ON — now play to the click',
        };
      }
    }
    return { stage: 'focus', banner: null };
  }

  // In 'groove': step back gently to calm note-finding if two consecutive notes miss
  if (opts.history.length >= 2 && opts.history.slice(-2).every((r) => !r.pass)) {
    return {
      stage: 'focus',
      banner: 'Metronome paused — focus on clean notes first',
    };
  }
  return { stage: 'groove', banner: null };
}
