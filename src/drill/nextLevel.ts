import { isUnlocked, type Level } from './levels';
import type { AttemptResult } from './scoring';

export interface LevelStatsSummary {
  total: number;
  correct: number;
  accuracyPct: number;
  finalCheckPct: number;
  thresholdPct: number;
  avgScore: number;
  avgPitch: number;
  avgClean: number;
  avgReactionMs: number | null;
  avgAbsCents: number | null;
}

export type NextLevelKind =
  | 'stage-unlocked'
  | 'gate-trial'
  | 'new-stage'
  | 'next-level'
  | 'stage-trial';

export interface NextLevelRecommendation {
  level: Level;
  kind: NextLevelKind;
  badge: string;
  headline: string;
  note: string;
  unlockedStageName?: string;
}

export function summarizeLevelStats(
  scored: AttemptResult[],
  passInfo: { rate: number; passed: boolean; threshold: number },
): LevelStatsSummary {
  const total = scored.length;
  const correct = scored.filter((r) => r.pass).length;
  const accuracyPct = total ? Math.round((correct / total) * 100) : Math.round(passInfo.rate * 100);
  const finalCheckPct = Math.round(passInfo.rate * 100);
  const thresholdPct = Math.round(passInfo.threshold * 100);

  const avgScore = total ? Math.round(scored.reduce((s, r) => s + r.score, 0) / total) : 100;
  const avgPitch = total ? Math.round(scored.reduce((s, r) => s + r.pitch, 0) / total) : 100;
  const avgClean = total ? Math.round(scored.reduce((s, r) => s + r.cleanliness, 0) / total) : 100;

  const reacts = scored.filter((r) => r.detectedMidi !== null && r.reactionMs > 0);
  const avgReactionMs = reacts.length
    ? Math.round(reacts.reduce((s, r) => s + r.reactionMs, 0) / reacts.length)
    : null;

  const pitchHits = scored.filter(
    (r) => r.pitchClassOk && r.centsErr !== null && Number.isFinite(r.centsErr),
  );
  const avgAbsCents = pitchHits.length
    ? Math.round(pitchHits.reduce((s, r) => s + Math.abs(r.centsErr!), 0) / pitchHits.length)
    : null;

  return {
    total,
    correct,
    accuracyPct,
    finalCheckPct,
    thresholdPct,
    avgScore,
    avgPitch,
    avgClean,
    avgReactionMs,
    avgAbsCents,
  };
}

export function resolveNextLevel(
  completed: Level,
  allLevels: Level[],
  progress: Record<string, { passed: boolean }>,
  freeMode: boolean,
): NextLevelRecommendation | null {
  // 1. Passing a Gate Trial unlocks a new Lessons stage -> guide straight into its first unpassed lesson.
  if (completed.group === 'trials' && progress[completed.id]?.passed) {
    const unlockedLessons = allLevels.filter(
      (l) => l.group === 'lessons' && l.requires === completed.id,
    );
    const firstLesson = unlockedLessons.find((l) => !progress[l.id]?.passed) ?? unlockedLessons[0];
    if (firstLesson && !progress[firstLesson.id]?.passed) {
      return {
        level: firstLesson,
        kind: 'stage-unlocked',
        badge: 'STAGE UNLOCKED',
        headline: firstLesson.stage ?? 'Next Stage Unlocked',
        note: `${firstLesson.stage ?? 'Next stage'} unlocked — start with ${firstLesson.title}.`,
        unlockedStageName: firstLesson.stage,
      };
    }
  }

  // 2. Sequential progression inside the same program group.
  const groupList = allLevels.filter((l) => l.group === completed.group);
  const idx = groupList.findIndex((l) => l.id === completed.id);
  if (idx >= 0 && idx + 1 < groupList.length) {
    const candidate = groupList[idx + 1];
    if (freeMode || isUnlocked(candidate, progress, allLevels)) {
      const isNewStage = Boolean(
        candidate.stage && completed.stage && candidate.stage !== completed.stage,
      );
      if (isNewStage) {
        return {
          level: candidate,
          kind: 'new-stage',
          badge: 'NEXT STAGE',
          headline: candidate.stage!,
          note: candidate.desc,
        };
      }
      return {
        level: candidate,
        kind: 'next-level',
        badge:
          candidate.group === 'trials'
            ? 'NEXT TRIAL'
            : candidate.group === 'clinic'
              ? 'NEXT CLINIC'
              : 'NEXT LESSON',
        headline: candidate.stage ?? 'Next Up',
        note: candidate.desc,
      };
    }

    // Guided mode hit a Stage Gate -> direct to the Gate Trial that unlocks it.
    const gate = candidate.requires
      ? allLevels.find((l) => l.id === candidate.requires)
      : undefined;
    if (gate && isUnlocked(gate, progress, allLevels)) {
      const reqPct = Math.round((gate.passRate ?? 0.8) * 100);
      return {
        level: gate,
        kind: 'gate-trial',
        badge: 'GATE TRIAL',
        headline: candidate.stage ? `Unlock ${candidate.stage}` : 'Stage Gate Trial',
        note: `Pass (${reqPct}%+) to unlock ${candidate.stage ?? candidate.title}.`,
        unlockedStageName: candidate.stage,
      };
    }
  }

  // 3. End-of-group fallbacks.
  if (completed.group === 'lessons') {
    const trials = allLevels.filter(
      (l) =>
        l.group === 'trials' &&
        (freeMode || isUnlocked(l, progress, allLevels)) &&
        !progress[l.id]?.passed,
    );
    const matchingTrial =
      trials.find((l) => completed.stage && l.stage === completed.stage) ?? trials[0];
    if (matchingTrial) {
      return {
        level: matchingTrial,
        kind: 'stage-trial',
        badge: 'STAGE TRIAL',
        headline: matchingTrial.stage ?? 'Mastery Trial',
        note: matchingTrial.desc,
      };
    }
  }

  if (completed.group === 'clinic' && groupList.length > 1) {
    const first = groupList[0];
    if (first.id !== completed.id) {
      return {
        level: first,
        kind: 'next-level',
        badge: 'NEXT CLINIC',
        headline: first.stage ?? 'Adaptive Clinics',
        note: first.desc,
      };
    }
  }

  return null;
}
