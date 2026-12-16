import {
  positionsForMidi,
  positionsForPitchClass,
  stringDisplayName,
  type Position,
  type Tuning,
} from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, isNatural, noteName, type Accidental } from '../music/notes';

export type PlacementStage = 1 | 2 | 3 | 4 | 5 | 6;
export type ComfortLevel = 'beginner' | 'low-frets' | 'intermediate' | 'advanced';
export type ZoneTag = 'low' | 'mid' | 'high' | 'accidental' | 'interval' | 'scale' | 'chord';

export interface PlacementPrompt {
  id: string;
  stage: PlacementStage;
  stageLabel: string;
  badge: string;
  title: string;
  subtitle: string;
  targetPc: number;
  targetMidi?: number;
  position?: Position;
  answerLabel: string;
  stringIdx?: number;
  zoneTag: ZoneTag;
  timeLimitMs: number;
}

export interface PlacementAnswer {
  prompt: PlacementPrompt;
  pass: boolean;
  skipped: boolean;
  reactionMs: number;
  score: number;
  centsErr: number | null;
  detectedMidi: number | null;
}

export interface PlacementStageScore {
  stage: number;
  label: string;
  status: 'passed' | 'credited' | 'current' | 'locked';
  passCount: number;
  totalCount: number;
  medianMs: number | null;
}

export interface PlacementPlan {
  completedAt: number;
  tuningId: string;
  placedStage: number;
  highestPassedStage: number;
  masteredAll: boolean;
  unlockedGates: string[];
  recommendedLessonId: string;
  recommendedClinicId: string;
  nextGateId: string;
  weakSummary: string;
  headline: string;
  stageScores: PlacementStageScore[];
}

export const PLACEMENT_TIME_LIMIT_MS = 7000;
export const FLUENCY_MEDIAN_MS = 3400;

export const STAGE_LABELS: Record<PlacementStage, string> = {
  1: 'Natural Notes',
  2: 'Neck Shapes',
  3: 'Sharps & Flats',
  4: 'Intervals',
  5: 'Core Scales',
  6: 'Chords & Modes',
};

const GATE_BY_STAGE: Record<PlacementStage, string> = {
  1: 'learn-neck',
  2: 'octave',
  3: 'learn-all',
  4: 'trial-thirds',
  5: 'minor-scale',
  6: 'major-triad',
};

const pcName = (pc: number, acc: Accidental) => (acc === 'sharp' ? SHARP_NAMES : FLAT_NAMES)[((pc % 12) + 12) % 12];

function zoneOfFret(fret: number): 'low' | 'mid' | 'high' {
  if (fret <= 4) return 'low';
  if (fret <= 8) return 'mid';
  return 'high';
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function pickPosOnString(
  pc: number,
  tuning: Tuning,
  preferredStrings: number[],
  minFret: number,
  maxFret: number,
): Position | null {
  const all = positionsForPitchClass(pc, tuning, Math.max(maxFret, 12));
  for (const s of preferredStrings) {
    if (s < 0 || s >= tuning.strings.length) continue;
    const hit = all.find((p) => p.string === s && p.fret >= minFret && p.fret <= maxFret);
    if (hit) return hit;
  }
  return all.find((p) => p.fret >= minFret && p.fret <= maxFret) ?? all[0] ?? null;
}

function pickNaturalPos(
  tuning: Tuning,
  stringIdx: number,
  minFret: number,
  maxFret: number,
  avoidPcs: Set<number>,
): Position {
  const clampedStr = Math.min(Math.max(0, stringIdx), tuning.strings.length - 1);
  const open = tuning.strings[clampedStr];
  for (let f = minFret; f <= maxFret; f++) {
    const midi = open + f;
    const pc = ((midi % 12) + 12) % 12;
    if (isNatural(pc) && !avoidPcs.has(pc)) {
      return { string: clampedStr, fret: f, midi };
    }
  }
  for (let f = minFret; f <= maxFret; f++) {
    const midi = open + f;
    const pc = ((midi % 12) + 12) % 12;
    if (isNatural(pc)) return { string: clampedStr, fret: f, midi };
  }
  return { string: clampedStr, fret: minFret, midi: open + minFret };
}

/** Generate 3 tuning-aware live-audio probes for a given curriculum stage (1..6). */
export function buildStageProbes(
  stage: PlacementStage,
  tuning: Tuning,
  acc: Accidental = 'sharp',
): PlacementPrompt[] {
  const label = STAGE_LABELS[stage];
  const nStr = tuning.strings.length;
  const sMid = Math.min(1, nStr - 1);
  const sHigh = Math.min(2, nStr - 1);
  const sTop = Math.min(3, nStr - 1);

  if (stage === 1) {
    const used = new Set<number>();
    const specs: { str: number; minF: number; maxF: number }[] = [
      { str: 0, minF: 1, maxF: 5 },
      { str: sMid, minF: 2, maxF: 7 },
      { str: sHigh, minF: 2, maxF: 7 },
    ];
    return specs.map((sp, i) => {
      const pos = pickNaturalPos(tuning, sp.str, sp.minF, sp.maxF, used);
      const pc = ((pos.midi % 12) + 12) % 12;
      used.add(pc);
      const name = pcName(pc, acc);
      const sLabel = stringDisplayName(tuning, pos.string);
      return {
        id: `p-s1-${i}`,
        stage,
        stageLabel: label,
        badge: `STAGE 1 · ${label.toUpperCase()}`,
        title: `Play ${name} on ${sLabel} string`,
        subtitle: 'Natural note · Frets 0–7',
        targetPc: pc,
        targetMidi: pos.midi,
        position: pos,
        answerLabel: `${name} (${sLabel} str, f${pos.fret})`,
        stringIdx: pos.string,
        zoneTag: zoneOfFret(pos.fret),
        timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
      };
    });
  }

  if (stage === 2) {
    const used = new Set<number>();
    const midPos = pickNaturalPos(tuning, 0, 5, 8, used);
    used.add(((midPos.midi % 12) + 12) % 12);

    const highPos = pickNaturalPos(tuning, sHigh, 9, 12, used);
    used.add(((highPos.midi % 12) + 12) % 12);

    const rootPos = pickNaturalPos(tuning, 0, 2, 5, new Set());
    const rootName = noteName(rootPos.midi, acc);
    const rootStr = stringDisplayName(tuning, rootPos.string);
    const octMidi = rootPos.midi + 12;
    const octCands = positionsForMidi(octMidi, tuning, 12);
    const octPos = octCands.find((p) => p.string > rootPos.string) ?? octCands[0] ?? {
      string: rootPos.string,
      fret: Math.min(12, rootPos.fret + 12),
      midi: octMidi,
    };
    const octPc = ((octPos.midi % 12) + 12) % 12;
    const octStr = stringDisplayName(tuning, octPos.string);

    const midName = noteName(midPos.midi, acc);
    const midStr = stringDisplayName(tuning, midPos.string);
    const highName = noteName(highPos.midi, acc);
    const highStr = stringDisplayName(tuning, highPos.string);

    return [
      {
        id: 'p-s2-0',
        stage,
        stageLabel: label,
        badge: `STAGE 2 · ${label.toUpperCase()}`,
        title: `Play ${midName} on ${midStr} string`,
        subtitle: 'Mid neck · Frets 5–8',
        targetPc: ((midPos.midi % 12) + 12) % 12,
        targetMidi: midPos.midi,
        position: midPos,
        answerLabel: `${midName} (${midStr} str, f${midPos.fret})`,
        stringIdx: midPos.string,
        zoneTag: 'mid',
        timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
      },
      {
        id: 'p-s2-1',
        stage,
        stageLabel: label,
        badge: `STAGE 2 · ${label.toUpperCase()}`,
        title: `Play ${highName} on ${highStr} string`,
        subtitle: 'Upper neck · Frets 9–12',
        targetPc: ((highPos.midi % 12) + 12) % 12,
        targetMidi: highPos.midi,
        position: highPos,
        answerLabel: `${highName} (${highStr} str, f${highPos.fret})`,
        stringIdx: highPos.string,
        zoneTag: 'high',
        timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
      },
      {
        id: 'p-s2-2',
        stage,
        stageLabel: label,
        badge: `STAGE 2 · ${label.toUpperCase()}`,
        title: `Octave above ${rootName} (${rootStr}·f${rootPos.fret})`,
        subtitle: `Play ${rootName} 1 octave higher (on ${octStr} str)`,
        targetPc: octPc,
        targetMidi: octPos.midi,
        position: octPos,
        answerLabel: `${rootName} octave (${octStr} str, f${octPos.fret})`,
        stringIdx: octPos.string,
        zoneTag: zoneOfFret(octPos.fret),
        timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
      },
    ];
  }

  if (stage === 3) {
    const accTargets = [10, 6, 3]; // Bb/A#, F#/Gb, Eb/D#
    const strChoices = [
      [sMid, 0, sHigh],
      [sHigh, sTop, sMid],
      [sTop, sMid, 0],
    ];
    return accTargets.map((pc, i) => {
      const pos = pickPosOnString(pc, tuning, strChoices[i], 1, 11)!;
      const name = pcName(pc, acc);
      const sLabel = stringDisplayName(tuning, pos.string);
      return {
        id: `p-s3-${i}`,
        stage,
        stageLabel: label,
        badge: `STAGE 3 · ${label.toUpperCase()}`,
        title: `Play ${name} on ${sLabel} string`,
        subtitle: 'Accidental recall · Frets 1–11',
        targetPc: pc,
        targetMidi: pos.midi,
        position: pos,
        answerLabel: `${name} (${sLabel} str, f${pos.fret})`,
        stringIdx: pos.string,
        zoneTag: 'accidental',
        timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
      };
    });
  }

  if (stage === 4) {
    const g = pcName(7, acc);
    const c = pcName(0, acc);
    const a = pcName(9, acc);
    const items = [
      { id: 'p-s4-0', title: `Perfect 5th above ${g}`, pc: 2, sub: 'Interval · Any octave' },
      { id: 'p-s4-1', title: `Major 3rd above ${c}`, pc: 4, sub: 'Interval · Any octave' },
      { id: 'p-s4-2', title: `Minor 7th (♭7) above ${a}`, pc: 7, sub: 'Interval · Any octave' },
    ];
    return items.map((it) => ({
      id: it.id,
      stage,
      stageLabel: label,
      badge: `STAGE 4 · ${label.toUpperCase()}`,
      title: it.title,
      subtitle: it.sub,
      targetPc: it.pc,
      answerLabel: pcName(it.pc, acc),
      zoneTag: 'interval',
      timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
    }));
  }

  if (stage === 5) {
    const items = [
      { id: 'p-s5-0', title: 'A minor pentatonic · ♭3rd', pc: 0, sub: 'Scale degree · Any octave' },
      { id: 'p-s5-1', title: 'G major scale · Major 7th', pc: 6, sub: 'Scale degree · Any octave' },
      { id: 'p-s5-2', title: 'D natural minor · ♭6th', pc: 10, sub: 'Scale degree · Any octave' },
    ];
    return items.map((it) => ({
      id: it.id,
      stage,
      stageLabel: label,
      badge: `STAGE 5 · ${label.toUpperCase()}`,
      title: it.title,
      subtitle: it.sub,
      targetPc: it.pc,
      answerLabel: pcName(it.pc, acc),
      zoneTag: 'scale',
      timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
    }));
  }

  const items = [
    { id: 'p-s6-0', title: 'C major triad · Major 3rd', pc: 4, sub: 'Chord tone · Any octave' },
    { id: 'p-s6-1', title: 'D minor triad · ♭3rd', pc: 5, sub: 'Chord tone · Any octave' },
    { id: 'p-s6-2', title: 'A7 arpeggio · ♭7th', pc: 7, sub: 'Chord tone · Any octave' },
  ];
  return items.map((it) => ({
    id: it.id,
    stage,
    stageLabel: label,
    badge: `STAGE 6 · ${label.toUpperCase()}`,
    title: it.title,
    subtitle: it.sub,
    targetPc: it.pc,
    answerLabel: pcName(it.pc, acc),
    zoneTag: 'chord',
    timeLimitMs: PLACEMENT_TIME_LIMIT_MS,
  }));
}

export function initialStageForComfort(comfort: ComfortLevel): PlacementStage {
  if (comfort === 'intermediate') return 2;
  if (comfort === 'advanced') return 3;
  return 1;
}

export function stagePassed(answers: PlacementAnswer[]): boolean {
  if (answers.length === 0) return false;
  const passing = answers.filter((a) => a.pass && !a.skipped);
  if (passing.length < 2) return false;
  const medMs = median(passing.map((a) => a.reactionMs));
  return medMs <= FLUENCY_MEDIAN_MS;
}

export interface PlacementStepperState {
  currentStage: PlacementStage;
  promptIndex: number;
  testedStages: PlacementStage[];
  stageAnswers: Partial<Record<PlacementStage, PlacementAnswer[]>>;
  allAnswers: PlacementAnswer[];
  done: boolean;
}

export function createPlacementStepper(comfort: ComfortLevel): PlacementStepperState {
  const start = initialStageForComfort(comfort);
  return {
    currentStage: start,
    promptIndex: 0,
    testedStages: [start],
    stageAnswers: {},
    allAnswers: [],
    done: false,
  };
}

/**
 * Pure staircase transition after each prompt:
 * - Stops early inside a stage as soon as 2 prompts fail/skip (cannot pass 2/3).
 * - Advances upward if a stage passes cleanly + fluently; drops down 1 stage once if a
 *   player who jumped in at Stage 2/3 fails their initial probe, otherwise finishes cleanly.
 */
export function nextPlacementStep(
  state: PlacementStepperState,
  answer: PlacementAnswer,
  promptsInStage = 3,
): PlacementStepperState {
  if (state.done) return state;
  const cur = state.currentStage;
  const prevStageAns = state.stageAnswers[cur] ?? [];
  const nextStageAns = [...prevStageAns, answer];
  const allAnswers = [...state.allAnswers, answer];
  const stageAnswers = { ...state.stageAnswers, [cur]: nextStageAns };

  const failCount = nextStageAns.filter((a) => !a.pass || a.skipped).length;
  const stageExhausted = failCount >= 2 || nextStageAns.length >= promptsInStage;

  if (!stageExhausted) {
    return {
      ...state,
      promptIndex: state.promptIndex + 1,
      stageAnswers,
      allAnswers,
    };
  }

  const passed = stagePassed(nextStageAns);
  if (passed) {
    const up = (cur + 1) as PlacementStage;
    if (cur < 6 && !state.testedStages.includes(up)) {
      return {
        currentStage: up,
        promptIndex: 0,
        testedStages: [...state.testedStages, up],
        stageAnswers,
        allAnswers,
        done: false,
      };
    }
    return { ...state, stageAnswers, allAnswers, done: true };
  }

  // Failed this stage: if player started above Stage 1 and has not tested below yet, step down once to confirm floor
  const down = (cur - 1) as PlacementStage;
  if (cur > 1 && state.testedStages.length === 1) {
    return {
      currentStage: down,
      promptIndex: 0,
      testedStages: [...state.testedStages, down],
      stageAnswers,
      allAnswers,
      done: false,
    };
  }

  return { ...state, stageAnswers, allAnswers, done: true };
}

function diagnoseWeakness(
  answers: PlacementAnswer[],
  placedStage: number,
  masteredAll: boolean,
  tuning: Tuning | null,
): { clinicId: string; summary: string } {
  const passes = answers.filter((a) => a.pass && !a.skipped);
  const misses = answers.filter((a) => !a.pass || a.skipped);

  if (misses.length === 0 && passes.length > 0) {
    const med = median(passes.map((a) => a.reactionMs));
    if (med > 2600) {
      return {
        clinicId: 'clinic-speed',
        summary: `Good accuracy, ${`${(med / 1000).toFixed(1)}s`} median response — build snap recall in Speed Builder.`,
      };
    }
    return {
      clinicId: masteredAll ? 'clinic-polish' : 'focus',
      summary: masteredAll
        ? 'Clean sweep across all 6 stages — refine sub-second speed and pitch centering in Tuning & Timing.'
        : `Clean results through Stage ${placedStage - 1} — push fluency up the neck.`,
    };
  }

  // Check zone/category patterns among misses + slow answers
  const slowOrMissed = answers.filter((a) => !a.pass || a.skipped || a.reactionMs > 2800);
  const zoneCounts = new Map<ZoneTag, number>();
  const strCounts = new Map<number, number>();
  for (const a of slowOrMissed) {
    zoneCounts.set(a.prompt.zoneTag, (zoneCounts.get(a.prompt.zoneTag) ?? 0) + 1);
    if (a.prompt.stringIdx !== undefined) {
      strCounts.set(a.prompt.stringIdx, (strCounts.get(a.prompt.stringIdx) ?? 0) + 1);
    }
  }

  const midHighMiss = (zoneCounts.get('mid') ?? 0) + (zoneCounts.get('high') ?? 0);
  const pitchedErrs = passes.filter((a) => a.centsErr !== null).map((a) => Math.abs(a.centsErr!));
  const avgCents = pitchedErrs.length ? pitchedErrs.reduce((a, b) => a + b, 0) / pitchedErrs.length : 0;

  // Specific string struggle?
  let worstStr: number | null = null;
  let worstStrCount = 0;
  for (const [s, n] of strCounts) {
    if (n > worstStrCount) {
      worstStr = s;
      worstStrCount = n;
    }
  }

  if (midHighMiss >= 2) {
    return {
      clinicId: 'clinic-zone',
      summary: 'Frets 5–12 slowed your recall — target Weak-Zone Clinic to lock mid & upper landmarks.',
    };
  }
  if (worstStr !== null && worstStrCount >= 2 && tuning) {
    const sLabel = stringDisplayName(tuning, worstStr);
    return {
      clinicId: 'clinic-string',
      summary: `${sLabel} string needed extra thinking time — sharpen it in String Spotlight.`,
    };
  }
  if (passes.length > 0 && median(passes.map((a) => a.reactionMs)) > FLUENCY_MEDIAN_MS) {
    return {
      clinicId: 'clinic-speed',
      summary: 'Right notes but slow recall (>3.4s) — train automatic sight-to-finger speed.',
    };
  }
  if (avgCents > 15) {
    return {
      clinicId: 'clinic-polish',
      summary: `Intonation drifted ±${Math.round(avgCents)}c — center fret placement in Tuning & Timing.`,
    };
  }

  const stageMiss = misses[0]?.prompt.stage ?? placedStage;
  const stageName = STAGE_LABELS[(Math.min(6, Math.max(1, stageMiss)) as PlacementStage)];
  return {
    clinicId: 'focus',
    summary: `Placed at Stage ${placedStage} after probing ${stageName} — start guided drills & focus clinic below.`,
  };
}

function recommendedLessonForStage(stage: number, masteredAll: boolean, answers: PlacementAnswer[]): string {
  if (masteredAll) return 'learn-modes';
  if (stage <= 1) {
    const s1Passes = answers.filter((a) => a.prompt.stage === 1 && a.pass && !a.skipped).length;
    return s1Passes === 0 ? 'primer' : 'learn-s0-lm';
  }
  if (stage === 2) return 'learn-octaves';
  if (stage === 3) return 'learn-enharmonic';
  if (stage === 4) return 'primer-intervals';
  if (stage === 5) return 'learn-a-min-pent';
  return 'learn-triads-cfga';
}

function nextGateForStage(stage: number, masteredAll: boolean): string {
  if (masteredAll) return 'trial-boss';
  if (stage <= 1) return 'learn-neck';
  if (stage === 2) return 'octave';
  if (stage === 3) return 'learn-all';
  if (stage === 4) return 'trial-thirds';
  if (stage === 5) return 'minor-scale';
  return 'trial-boss';
}

/** Summarize placement probe answers into stage unlocks, placed stage, and personalized plan. */
export function buildPlacementPlan(
  answers: PlacementAnswer[],
  tuningId: string,
  tuning: Tuning | null = null,
  now = Date.now(),
): PlacementPlan {
  const byStage = new Map<PlacementStage, PlacementAnswer[]>();
  for (const a of answers) {
    const list = byStage.get(a.prompt.stage) ?? [];
    list.push(a);
    byStage.set(a.prompt.stage, list);
  }

  const testedPasses = ([1, 2, 3, 4, 5, 6] as PlacementStage[]).filter((s) =>
    stagePassed(byStage.get(s) ?? []),
  );
  const highestTestedPass = testedPasses.length ? Math.max(...testedPasses) : 0;

  // Determine highest contiguous cleared stage (crediting skipped lower stages when a higher jump-in stage passed)
  let highestPassedStage = 0;
  for (const s of [1, 2, 3, 4, 5, 6] as PlacementStage[]) {
    const stAns = byStage.get(s);
    if (stAns) {
      if (stagePassed(stAns)) highestPassedStage = s;
      else break;
    } else if (s < highestTestedPass) {
      highestPassedStage = s;
    } else {
      break;
    }
  }

  const masteredAll = highestPassedStage === 6;
  const placedStage = Math.min(6, highestPassedStage + 1);

  const unlockedGates: string[] = [];
  for (let s = 1; s <= highestPassedStage; s++) {
    unlockedGates.push(GATE_BY_STAGE[s as PlacementStage]);
  }

  const stageScores: PlacementStageScore[] = ([1, 2, 3, 4, 5, 6] as PlacementStage[]).map((s) => {
    const ans = byStage.get(s);
    const passes = ans ? ans.filter((a) => a.pass && !a.skipped) : [];
    const medMs = passes.length ? Math.round(median(passes.map((a) => a.reactionMs))) : null;
    let status: PlacementStageScore['status'] = 'locked';
    if (s <= highestPassedStage) {
      status = ans ? 'passed' : 'credited';
    } else if (s === placedStage && !masteredAll) {
      status = 'current';
    }
    return {
      stage: s,
      label: STAGE_LABELS[s],
      status,
      passCount: passes.length,
      totalCount: ans?.length ?? 0,
      medianMs: medMs,
    };
  });

  const recommendedLessonId = recommendedLessonForStage(placedStage, masteredAll, answers);
  const nextGateId = nextGateForStage(placedStage, masteredAll);
  const { clinicId, summary } = diagnoseWeakness(answers, placedStage, masteredAll, tuning);

  const stageTitle = STAGE_LABELS[placedStage as PlacementStage];
  const headline = masteredAll
    ? 'All 6 Stages Cleared — Mastery Track Unlocked!'
    : highestPassedStage === 0
      ? 'Stage 1 · Natural Notes Foundation'
      : `Placed at Stage ${placedStage} · ${stageTitle} (Stages 1–${highestPassedStage} Unlocked)`;

  return {
    completedAt: now,
    tuningId,
    placedStage,
    highestPassedStage,
    masteredAll,
    unlockedGates,
    recommendedLessonId,
    recommendedClinicId: clinicId,
    nextGateId,
    weakSummary: summary,
    headline,
    stageScores,
  };
}
