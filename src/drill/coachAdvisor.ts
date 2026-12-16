import { isDue, recentAcc, type Cell } from './cells';
import { isUnlocked, type Level, type LevelGroup } from './levels';
import type { LevelProgress } from '../store/settings';

export interface ModeBrief {
  group: LevelGroup;
  title: string;
  role: string;
  whenToUse: string;
  status: string;
  recommended: boolean;
  targetLevel: Level | null;
}

export interface PracticeRecommendation {
  recommendedGroup: LevelGroup;
  targetLevel: Level;
  badge: string;
  headline: string;
  reason: string;
  modes: ModeBrief[];
  telemetry: {
    passedLessons: number;
    totalLessons: number;
    passedTrials: number;
    totalTrials: number;
    weakCount: number;
    overdueCount: number;
    slowCount: number;
  };
}

export interface AdvisorInput {
  levels: Level[];
  progress: Record<string, LevelProgress>;
  cells: Record<string, Cell>;
  freeMode?: boolean;
  now?: number;
}

export function recommendPracticeMode({
  levels,
  progress,
  cells,
  freeMode = false,
  now = Date.now(),
}: AdvisorInput): PracticeRecommendation {
  const lessons = levels.filter((l) => l.group === 'lessons');
  const trials = levels.filter((l) => l.group === 'trials');
  const clinics = levels.filter((l) => l.group === 'clinic');

  const passedLessons = lessons.filter((l) => progress[l.id]?.passed).length;
  const passedTrials = trials.filter((l) => progress[l.id]?.passed).length;

  const cellsArr = Object.values(cells);
  const attempted = cellsArr.filter((c) => c.attempts > 0);
  const weak = attempted.filter((c) => c.attempts >= 2 && (recentAcc(c) ?? 1) < 0.7);
  const overdue = attempted.filter((c) => isDue(c, now));
  const slow = attempted.filter(
    (c) => c.attempts >= 3 && (recentAcc(c) ?? 0) >= 0.8 && c.avgMs > 1250,
  );

  const pickClinic = (): Level => {
    let targetId = 'focus';
    if (weak.length > 0) {
      const byString = new Map<number, number>();
      let maxCount = 0;
      for (const c of weak) {
        const count = (byString.get(c.string) ?? 0) + 1;
        byString.set(c.string, count);
        if (count > maxCount) maxCount = count;
      }
      targetId = maxCount >= 3 && maxCount / weak.length >= 0.6 ? 'clinic-string' : 'focus';
    } else if (overdue.length > 0) {
      targetId = 'clinic-overdue';
    } else if (slow.length > 0) {
      targetId = 'clinic-speed';
    }
    return clinics.find((c) => c.id === targetId) ?? clinics[0];
  };

  const clinicTarget = pickClinic();
  const overdueClinic = clinics.find((c) => c.id === 'clinic-overdue') ?? clinicTarget;

  const nextLesson = lessons.find((l) => !progress[l.id]?.passed) ?? null;
  const gateTrial =
    nextLesson?.requires && !progress[nextLesson.requires]?.passed
      ? trials.find((t) => t.id === nextLesson.requires) ?? null
      : null;
  const nextTrial =
    gateTrial ??
    trials.find((t) => !progress[t.id]?.passed && (freeMode || isUnlocked(t, progress, levels))) ??
    null;
  const failedTrial =
    trials.find(
      (t) =>
        (freeMode || isUnlocked(t, progress, levels)) &&
        !progress[t.id]?.passed &&
        (progress[t.id]?.best ?? 0) > 0,
    ) ?? null;

  let recommendedGroup: LevelGroup;
  let targetLevel: Level;
  let badge: string;
  let headline: string;
  let reason: string;

  if (failedTrial && weak.length >= 2) {
    recommendedGroup = 'clinic';
    targetLevel = clinicTarget;
    badge = 'REPAIR FIRST';
    headline = `Fix ${weak.length} weak spots first`;
    reason = `Clean up ${weak.length} low-accuracy frets in Clinic before retrying ${failedTrial.title}.`;
  } else if (attempted.length >= 8 && weak.length >= 5) {
    recommendedGroup = 'clinic';
    targetLevel = clinicTarget;
    badge = 'CLINIC PRIORITY';
    headline = `Repair ${weak.length} weak frets`;
    reason = `${weak.length} positions are below 70% accuracy — run a focused Clinic before adding new material.`;
  } else if (attempted.length >= 8 && overdue.length >= 8) {
    recommendedGroup = 'clinic';
    targetLevel = overdueClinic;
    badge = 'MEMORY REFRESH';
    headline = `Refresh ${overdue.length} overdue notes`;
    reason = `${overdue.length} learned notes are due for spaced-repetition review — lock them in now.`;
  } else if (gateTrial) {
    recommendedGroup = 'trials';
    targetLevel = gateTrial;
    badge = 'GATE READY';
    headline = 'Pass Gate Trial to unlock next stage';
    reason = `Current stage lessons are done — pass ${gateTrial.title} (≥${Math.round((gateTrial.passRate ?? 0.8) * 100)}%) to unlock ${nextLesson?.stage ?? 'the next stage'}.`;
  } else if (nextLesson) {
    recommendedGroup = 'lessons';
    targetLevel = nextLesson;
    badge = 'LEARN NEXT';
    headline = `Continue ${nextLesson.stage ?? 'Lessons'}`;
    reason = `Build new patterns step by step with ${nextLesson.title}${weak.length >= 2 ? ` (or jump to Clinic anytime for ${weak.length} weak frets)` : ''}.`;
  } else if (nextTrial) {
    recommendedGroup = 'trials';
    targetLevel = nextTrial;
    badge = 'PROVE MASTERY';
    headline = 'Test unguided recall in Trials';
    reason = `All lessons complete — prove full unguided mastery in ${nextTrial.title}.`;
  } else {
    recommendedGroup = 'clinic';
    targetLevel = clinicTarget;
    badge = 'SHARPEN RECALL';
    headline = 'Keep speed & memory sharp';
    reason = 'Curriculum complete — use Clinics to tighten recall speed and keep SRS notes fresh.';
  }

  const lessonStatus =
    nextLesson && gateTrial
      ? `${passedLessons}/${lessons.length} done · Locked behind ${gateTrial.title}`
      : nextLesson
        ? `${passedLessons}/${lessons.length} done · Next: ${nextLesson.title}`
        : `All ${lessons.length} lessons passed`;

  const trialStatus = gateTrial
    ? `${passedTrials}/${trials.length} done · Gate ready: ${gateTrial.title}`
    : failedTrial
      ? `${passedTrials}/${trials.length} done · Retry: ${failedTrial.title}`
      : nextTrial
        ? `${passedTrials}/${trials.length} done · Next: ${nextTrial.title}`
        : `All ${trials.length} trials passed`;

  const clinicParts: string[] = [];
  if (weak.length > 0) clinicParts.push(`${weak.length} weak`);
  if (overdue.length > 0) clinicParts.push(`${overdue.length} due`);
  if (slow.length > 0) clinicParts.push(`${slow.length} slow`);
  const clinicStatus =
    clinicParts.length > 0
      ? `${clinicParts.join(' · ')} · Suggested: ${clinicTarget.title}`
      : attempted.length > 0
        ? 'No weak spots detected · Use for speed or warmup'
        : 'Open anytime · Adapts automatically once you log notes';

  const modes: ModeBrief[] = [
    {
      group: 'lessons',
      title: 'LESSONS',
      role: 'Step-by-step guided patterns',
      whenToUse:
        'Start here when learning a new string, accidental set, or interval/scale pattern with visual cues and progressive drills.',
      status: lessonStatus,
      recommended: recommendedGroup === 'lessons',
      targetLevel: nextLesson ?? lessons[lessons.length - 1] ?? null,
    },
    {
      group: 'trials',
      title: 'TRIALS',
      role: 'Unguided timed checks & stage gates',
      whenToUse:
        'Run after finishing stage lessons to prove cold, unassisted recall under realistic timing and unlock the next stage.',
      status: trialStatus,
      recommended: recommendedGroup === 'trials',
      targetLevel: nextTrial ?? trials[trials.length - 1] ?? null,
    },
    {
      group: 'clinic',
      title: 'CLINIC',
      role: 'Adaptive telemetry repair & SRS',
      whenToUse:
        'Switch here whenever you fail a Trial, accuracy drops below 70% on specific frets, SRS reviews pile up, or recall feels slow.',
      status: clinicStatus,
      recommended: recommendedGroup === 'clinic',
      targetLevel: recommendedGroup === 'clinic' ? targetLevel : clinicTarget ?? null,
    },
  ];

  return {
    recommendedGroup,
    targetLevel,
    badge,
    headline,
    reason,
    modes,
    telemetry: {
      passedLessons,
      totalLessons: lessons.length,
      passedTrials,
      totalTrials: trials.length,
      weakCount: weak.length,
      overdueCount: overdue.length,
      slowCount: slow.length,
    },
  };
}
