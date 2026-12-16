import type { Position, Tuning } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, isNatural, pitchClass, type Accidental } from '../music/notes';
import type { AttemptRow } from '../store/db';
import { cellKey, cellPriority, isDue, recentAcc, type Cell } from './cells';
import type { Level } from './levels';

export interface PlanCtx {
  tuning: Tuning;
  cells: Record<string, Cell>;
  attempts?: AttemptRow[];
  acc: Accidental;
  now: number;
}

export type StepKind = 'intro' | 'block' | 'mix' | 'review' | 'final';

export interface PlanStep {
  pc: number;
  prompt: string;
  answer: string;
  midi: number;
  position: Position;
  /** segment id; block segments repeat until enough correct answers */
  seg: string;
  kind: StepKind;
  reps?: number;
  /** Optional grouping/degree metadata for multi-step pairs (e.g. Octave jumps) */
  itemTitle?: string;
  degree?: string;
  patternIdx?: number;
  patternLen?: number;
  strictOctave?: boolean;
  shapeHint?: string;
  anyString?: boolean;
  octaveAboveRoot?: boolean;
  flowInPattern?: boolean;
}

type Pos = [string: number, fret: number];

const LANDMARKS = [0, 12, 5, 7, 3, 9];
const FIRST_LESSON_PASS = 0.75;
const LESSON_PASS = 0.8;
const BLOCK_REPS = 2;

const nm = (pc: number, acc: Accidental) => (acc === 'sharp' ? SHARP_NAMES : FLAT_NAMES)[pc];
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function fretsWhere(t: Tuning, s: number, pred: (pc: number) => boolean, lo = 0, hi = 12): number[] {
  return range(hi - lo + 1).map((i) => lo + i).filter((f) => pred(pitchClass(t.strings[s] + f)));
}

/** Landmark frets (open, 12th, 5th, 7th, 3rd, 9th) first, then the rest ascending. */
function orderFrets(frets: number[]): number[] {
  const lm = LANDMARKS.filter((f) => frets.includes(f));
  return [...lm, ...frets.filter((f) => !lm.includes(f))];
}

function mk(ctx: PlanCtx, s: number, f: number, seg: string, kind: StepKind, reps?: number, prompt?: string): PlanStep {
  const midi = ctx.tuning.strings[s] + f;
  const pc = pitchClass(midi);
  const name = nm(pc, ctx.acc);
  return { pc, prompt: prompt ?? name, answer: name, midi, position: { string: s, fret: f, midi }, seg, kind, reps };
}

function pickWeighted(ctx: PlanCtx, pool: Pos[], avoid?: Pos): Pos {
  const w = pool.map(([s, f]) =>
    avoid && avoid[0] === s && avoid[1] === f && pool.length > 1
      ? 0
      : cellPriority(ctx.cells[cellKey(ctx.tuning.id, s, f)], ctx.now),
  );
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= w[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/** Interleaved segment: weak/overdue cells come up more often; `must` is included first. */
function mixSeg(ctx: PlanCtx, pool: Pos[], seg: string, n: number, kind: StepKind = 'mix', must?: Pos): PlanStep[] {
  if (!pool.length) return [];
  const picks: Pos[] = [];
  if (must) picks.push(must);
  while (picks.length < n) picks.push(pickWeighted(ctx, pool, picks[picks.length - 1]));
  for (let i = picks.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [picks[i], picks[j]] = [picks[j], picks[i]];
  }
  for (let i = 1; i < picks.length; i++) {
    if (picks[i][0] === picks[i - 1][0] && picks[i][1] === picks[i - 1][1] && pool.length > 1) {
      const k = picks.findIndex((p, x) => x > i && !(p[0] === picks[i][0] && p[1] === picks[i][1]));
      if (k > 0) [picks[i], picks[k]] = [picks[k], picks[i]];
    }
  }
  return picks.map(([s, f]) => mk(ctx, s, f, seg, kind));
}

const allPos = (ctx: PlanCtx, pred: (pc: number) => boolean, strings: number[], lo = 0, hi = 12): Pos[] =>
  strings.flatMap((s) => fretsWhere(ctx.tuning, s, pred, lo, hi).map((f): Pos => [s, f]));

const stringsUpTo = (ctx: PlanCtx, n: number) => range(Math.min(n, ctx.tuning.strings.length));

/** Baby-step lesson A: Landmark natural notes on one string (Open, 12, 5, 7, 3). */
function landmarksPlan(s: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    if (s >= ctx.tuning.strings.length) return [];
    const lms = LANDMARKS.filter((f) => fretsWhere(ctx.tuning, s, isNatural).includes(f)).slice(0, 5);
    const pos: Pos[] = lms.map((f) => [s, f]);
    const steps: PlanStep[] = [];
    lms.forEach((f, i) => {
      steps.push(mk(ctx, s, f, `i${i}`, 'intro'));
      steps.push(mk(ctx, s, f, `b${i}`, 'block', BLOCK_REPS));
    });
    steps.push(...mixSeg(ctx, pos, 'final', 6, 'final'));
    return steps;
  };
}

/** Baby-step lesson B: Remaining natural notes on one string + quick landmark mix. */
function naturalsPlan(s: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    if (s >= ctx.tuning.strings.length) return [];
    const allNat = orderFrets(fretsWhere(ctx.tuning, s, isNatural));
    const lmSet = new Set(LANDMARKS.slice(0, 5));
    const remaining = allNat.filter((f) => !lmSet.has(f));
    const pos: Pos[] = allNat.map((f) => [s, f]);
    const steps: PlanStep[] = [];
    steps.push(...mixSeg(ctx, allNat.filter((f) => lmSet.has(f)).map((f): Pos => [s, f]), 'warm', 2));
    remaining.forEach((f, i) => {
      steps.push(mk(ctx, s, f, `i${i}`, 'intro'));
      for (let r = 0; r < BLOCK_REPS; r++) steps.push(mk(ctx, s, f, `b${i}`, 'block', BLOCK_REPS));
    });
    steps.push(...mixSeg(ctx, pos, 'final', 8, 'final'));
    return steps;
  };
}

/** Bite-sized lesson: sharps & flats of one string + quick recall check. */
function accidentalsPlan(s: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    if (s >= ctx.tuning.strings.length) return [];
    const nat: Pos[] = fretsWhere(ctx.tuning, s, isNatural).map((f) => [s, f]);
    const acc = fretsWhere(ctx.tuning, s, (pc) => !isNatural(pc));
    const steps: PlanStep[] = [...mixSeg(ctx, nat, 'warm', 2)];
    const known: Pos[] = [...nat];
    acc.forEach((f, i) => {
      known.push([s, f]);
      steps.push(mk(ctx, s, f, `i${i}`, 'intro'));
      steps.push(mk(ctx, s, f, `b${i}`, 'block', BLOCK_REPS));
    });
    steps.push(...mixSeg(ctx, acc.map((f): Pos => [s, f]), 'final', 8, 'final'));
    return steps;
  };
}

/** Guided lesson: Enharmonic sharp/flat pairs on lower strings (C#/Db, F#/Gb, A#/Bb). */
function enharmonicPlan(ctx: PlanCtx): PlanStep[] {
  const t = ctx.tuning;
  const targets: { pc: number; sharp: string; flat: string }[] = [
    { pc: 1, sharp: 'C♯', flat: 'D♭' },
    { pc: 3, sharp: 'D♯', flat: 'E♭' },
    { pc: 6, sharp: 'F♯', flat: 'G♭' },
    { pc: 8, sharp: 'G♯', flat: 'A♭' },
    { pc: 10, sharp: 'A♯', flat: 'B♭' },
  ];
  const steps: PlanStep[] = [];
  targets.forEach((item, i) => {
    let bestPos: Pos = [0, 1];
    let bestFret = 99;
    for (let s = 0; s < Math.min(2, t.strings.length); s++) {
      for (const f of fretsWhere(t, s, (p) => p === item.pc, 1, 9)) {
        if (f < bestFret) {
          bestFret = f;
          bestPos = [s, f];
        }
      }
    }
    const label = `${item.sharp} / ${item.flat}`;
    steps.push(mk(ctx, bestPos[0], bestPos[1], `ei${i}`, 'intro', undefined, `Enharmonic twin: ${label}`));
    steps.push(mk(ctx, bestPos[0], bestPos[1], 'final', 'final', undefined, `Play ${label}`));
  });
  return steps;
}

/** Trial plan: mix notes across specific string indices (no intros). */
export function stringsMixTrialPlan(stringIdxs: number[], n = 10, pred: (pc: number) => boolean = isNatural) {
  return (ctx: PlanCtx): PlanStep[] => {
    const valid = stringIdxs.filter((s) => s < ctx.tuning.strings.length);
    const pool = allPos(ctx, pred, valid.length ? valid : [0]);
    return mixSeg(ctx, pool, 'final', n, 'final');
  };
}

/** Trial plan: whole neck or subset of strings. */
export function mixPlan(nStrings: number, n: number, pred: (pc: number) => boolean = isNatural) {
  return (ctx: PlanCtx): PlanStep[] => {
    const pool = allPos(ctx, pred, stringsUpTo(ctx, nStrings));
    return mixSeg(ctx, pool, 'final', n, 'final');
  };
}

/** Trial plan: alternate between lower (0-5) and higher (5-12) neck zones. */
export function regionsTrialPlan(n = 10) {
  return (ctx: PlanCtx): PlanStep[] => {
    const loPool = allPos(ctx, isNatural, stringsUpTo(ctx, ctx.tuning.strings.length), 0, 5);
    const hiPool = allPos(ctx, isNatural, stringsUpTo(ctx, ctx.tuning.strings.length), 6, 12);
    const steps: PlanStep[] = [];
    for (let i = 0; i < n; i++) {
      const pool = i % 2 === 0 ? loPool : hiPool.length ? hiPool : loPool;
      const [s, f] = pickWeighted(ctx, pool, steps.length ? [steps[steps.length - 1].position.string, steps[steps.length - 1].position.fret] : undefined);
      steps.push(mk(ctx, s, f, 'final', 'final'));
    }
    return steps;
  };
}

/** Trial plan: accidentals + naturals on lower 2 strings. */
export function accLowTrialPlan(n = 10) {
  return (ctx: PlanCtx): PlanStep[] => {
    const strs = stringsUpTo(ctx, Math.min(2, ctx.tuning.strings.length));
    const accPool = allPos(ctx, (pc) => !isNatural(pc), strs);
    const natPool = allPos(ctx, isNatural, strs);
    const steps: PlanStep[] = [];
    for (let i = 0; i < n; i++) {
      const pool = i % 3 === 2 && natPool.length ? natPool : accPool.length ? accPool : natPool;
      const [s, f] = pickWeighted(ctx, pool);
      steps.push(mk(ctx, s, f, 'final', 'final'));
    }
    return steps;
  };
}

function regionPlan(lo: number, hi: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    const pool = allPos(ctx, isNatural, stringsUpTo(ctx, ctx.tuning.strings.length), lo, hi);
    return mixSeg(ctx, pool, 'final', 10, 'final');
  };
}

function buildOctavePairs(t: Tuning): [Pos, Pos, number][] {
  const pairs: [Pos, Pos, number][] = [];
  for (let s = 0; s + 2 < t.strings.length; s++) {
    for (const df of [2, 3]) {
      for (const f of fretsWhere(t, s, isNatural, 0, 12 - df)) {
        if (t.strings[s + 2] + f + df - (t.strings[s] + f) === 12) {
          pairs.push([[s, f], [s + 2, f + df], df]);
        }
      }
    }
  }
  return pairs;
}

/** Octave shapes lesson: play a note, then its octave 2 strings up (+2 frets in 4ths, +3 across guitar G->B). */
function octavePlan(ctx: PlanCtx): PlanStep[] {
  const t = ctx.tuning;
  const pairs = buildOctavePairs(t);
  if (!pairs.length) return [];
  const steps: PlanStep[] = [];
  for (let i = 0; i < 6; i++) {
    const [a, b, df] = pairs[Math.floor(Math.random() * pairs.length)];
    const noteName = nm(pitchClass(t.strings[a[0]] + a[1]), ctx.acc);
    const title = `${noteName} octave shape`;
    steps.push({
      ...mk(ctx, a[0], a[1], 'final', 'final', undefined, `${title}: Root (1/2)`),
      itemTitle: title,
      degree: 'Root',
      patternIdx: 0,
      patternLen: 2,
      strictOctave: true,
    });
    steps.push({
      ...mk(
        ctx,
        b[0],
        b[1],
        'final',
        'final',
        undefined,
        `${noteName} octave up: 2 strings up, ${df} frets up (2/2)`,
      ),
      itemTitle: title,
      degree: 'Octave',
      patternIdx: 1,
      patternLen: 2,
      strictOctave: true,
    });
  }
  return steps;
}

/** Octave jump trial: play Root anchor, then its exact Octave 12 semitones higher (2-step pair). */
export function octaveTrialPlan(pairsCount = 6) {
  return (ctx: PlanCtx): PlanStep[] => {
    const t = ctx.tuning;
    const pool = [...buildOctavePairs(t)];
    if (!pool.length) return [];
    // Shuffle without replacement first so trials spread across strings & frets cleanly
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const steps: PlanStep[] = [];
    for (let i = 0; i < pairsCount; i++) {
      const [a, b] = pool[i % pool.length];
      const noteName = nm(pitchClass(t.strings[a[0]] + a[1]), ctx.acc);
      const title = `${noteName} octave jump`;
      steps.push({
        ...mk(ctx, a[0], a[1], 'final', 'final', undefined, `${title}: Root (1/2)`),
        itemTitle: title,
        degree: 'Root',
        patternIdx: 0,
        patternLen: 2,
        strictOctave: true,
      });
      steps.push({
        ...mk(ctx, b[0], b[1], 'final', 'final', undefined, `${title}: Octave up (2/2)`),
        itemTitle: title,
        degree: 'Octave',
        patternIdx: 1,
        patternLen: 2,
        strictOctave: true,
      });
    }
    return steps;
  };
}

export interface IntervalLessonSpec {
  semitones: number;
  label: string;
}

export function describeIntervalMove(rS: number, rF: number, tS: number, tF: number): string {
  const ds = tS - rS;
  const df = tF - rF;
  if (ds === 0) return `Same string, ${df >= 0 ? `+${df}` : df} fret${Math.abs(df) === 1 ? '' : 's'}`;
  if (ds > 0) {
    const strPart = `${ds} str up`;
    if (df === 0) return `${strPart}, same fret`;
    if (df > 0) return `${strPart}, +${df} fret${df === 1 ? '' : 's'}`;
    return `${strPart}, ${Math.abs(df)} fret${Math.abs(df) === 1 ? '' : 's'} back`;
  }
  const downPart = `${Math.abs(ds)} str down`;
  if (df === 0) return `${downPart}, same fret`;
  if (df > 0) return `${downPart}, +${df} fret${df === 1 ? '' : 's'}`;
  return `${downPart}, ${Math.abs(df)} fret${Math.abs(df) === 1 ? '' : 's'} back`;
}

/**
 * Learn-first continuous 4-note ascending arpeggio lesson (24 steps = 2 chords x 3 runs x 4 notes):
 * - Stays on Chord 1 for 3 straight runs (intro guided -> mix box hint -> final clean), then Chord 2
 * - Accepts any string / any octave (`anyString: true`), with smart higher-octave check on Octave step
 * - Smooth continuous flow (`flowInPattern: true`) without mid-arpeggio voice interruptions
 */
function chordPatternLearnPlan(
  qualityLabel: string,
  intervals: readonly [number, number, number, number],
  degrees: readonly [string, string, string, string],
  roots: readonly [number, number],
  minRootFret = 1,
) {
  return (ctx: PlanCtx): PlanStep[] => {
    const steps: PlanStep[] = [];
    roots.forEach((rootPc, rootIdx) => {
      const seq = findBoxSequence(ctx.tuning, rootPc, intervals, 5, minRootFret);
      if (seq.length < 4) return;
      const [rS, rF] = seq[0];
      const rName = nm(rootPc, ctx.acc);
      const itemTitle = `${rName} ${qualityLabel}`;
      const runs: { kind: StepKind; seg: string }[] = [
        { kind: 'intro', seg: `ci${rootIdx}` },
        { kind: 'mix', seg: `cm${rootIdx}` },
        { kind: 'final', seg: 'final' },
      ];
      for (const run of runs) {
        seq.forEach(([s, f], i) => {
          const deg = degrees[i];
          const noteNm = nm(pitchClass(ctx.tuning.strings[s] + f), ctx.acc);
          const prompt =
            run.kind === 'intro'
              ? `${itemTitle}: ${deg} (${noteNm})`
              : `${itemTitle}: ${deg} (${i + 1}/4)`;
          steps.push({
            ...mk(ctx, s, f, run.seg, run.kind, undefined, prompt),
            itemTitle,
            degree: deg,
            patternIdx: i,
            patternLen: 4,
            strictOctave: false,
            anyString: true,
            flowInPattern: true,
            octaveAboveRoot: i === 3,
            ...(i > 0 && run.kind !== 'final' ? { shapeHint: describeIntervalMove(rS, rF, s, f) } : {}),
          });
        });
      }
    });
    return steps;
  };
}

/**
 * Learn-first any-string interval lesson (12 steps = 6 Root -> Interval pairs):
 * - Stays on Root 1 (intro -> mix), then Root 2 (intro -> mix), then 2 short final pairs
 * - Accepts any string & any octave (`anyString: true`) with optional visual box hint
 */
function intervalLessonPlan(
  specs: readonly IntervalLessonSpec[],
  roots: readonly [number, number] = [7, 0],
) {
  return (ctx: PlanCtx): PlanStep[] => {
    const pairs: { rootPc: number; kind: StepKind; seg: string }[] = [
      { rootPc: roots[0], kind: 'intro', seg: 'ii0' },
      { rootPc: roots[0], kind: 'mix', seg: 'im0' },
      { rootPc: roots[1], kind: 'intro', seg: 'ii1' },
      { rootPc: roots[1], kind: 'mix', seg: 'im1' },
      { rootPc: roots[0], kind: 'final', seg: 'final' },
      { rootPc: roots[1], kind: 'final', seg: 'final' },
    ];
    const steps: PlanStep[] = [];
    pairs.forEach((pair, pairIdx) => {
      const specIdx = pairIdx >= 4 ? pairIdx % specs.length : Math.floor(pairIdx / 2) % specs.length;
      const spec = specs[specIdx];
      const seq = findBoxSequence(ctx.tuning, pair.rootPc, [0, spec.semitones], 5, spec.semitones === 3 ? 2 : 1);
      if (seq.length < 2) return;
      const [rS, rF] = seq[0];
      const [tS, tF] = seq[1];
      const rName = nm(pair.rootPc, ctx.acc);
      const tName = nm((pair.rootPc + spec.semitones) % 12, ctx.acc);
      const itemTitle = `${rName} ${spec.label}`;
      const shapeHint = describeIntervalMove(rS, rF, tS, tF);

      steps.push({
        ...mk(ctx, rS, rF, pair.seg, pair.kind, undefined, `${itemTitle}: Root (${rName})`),
        itemTitle,
        degree: 'Root',
        patternIdx: 0,
        patternLen: 2,
        strictOctave: false,
        anyString: true,
      });
      steps.push({
        ...mk(
          ctx,
          tS,
          tF,
          pair.seg,
          pair.kind,
          undefined,
          pair.kind === 'intro' ? `${spec.label} of ${rName} (${tName})` : `${itemTitle}: ${spec.label} (2/2)`,
        ),
        itemTitle,
        degree: spec.label,
        patternIdx: 1,
        patternLen: 2,
        strictOctave: false,
        anyString: true,
        ...(pair.kind !== 'final' ? { shapeHint } : {}),
      });
    });
    return steps;
  };
}

/** Guided whole-neck note sweep for 2 natural notes (intro on 1st spot, then sweep all strings). */
function wholeGuidePlan(ctx: PlanCtx): PlanStep[] {
  const picks = [0, 7]; // C and G
  const steps: PlanStep[] = [];
  picks.forEach((pc, i) => {
    const pos: Pos[] = [];
    for (let s = 0; s < ctx.tuning.strings.length; s++) {
      for (const f of fretsWhere(ctx.tuning, s, (p) => p === pc, 0, 12)) {
        pos.push([s, f]);
      }
    }
    pos.forEach(([s, f], idx) => {
      const name = nm(pc, ctx.acc);
      steps.push(
        mk(
          ctx,
          s,
          f,
          idx === 0 ? `gi${i}` : 'final',
          idx === 0 ? 'intro' : 'final',
          undefined,
          `${name} · ${idx + 1}/${pos.length} across neck`,
        ),
      );
    });
  });
  return steps;
}

/** Telemetry Clinic 1: Weakest notes recovery (lowest score/acc + intro refresher on top 2). */
export function focusPlan(ctx: PlanCtx): PlanStep[] {
  const played = Object.values(ctx.cells)
    .filter((c) => c.attempts > 0)
    .sort((a, b) => cellPriority(b, ctx.now) - cellPriority(a, ctx.now));
  let pool: Pos[] = played.slice(0, 8).map((c) => [c.string, c.fret]);
  if (pool.length < 4) pool = allPos(ctx, isNatural, [0]);
  const intros = pool.slice(0, 2).map(([s, f], i) => mk(ctx, s, f, `ci${i}`, 'intro'));
  return [...intros, ...mixSeg(ctx, pool, 'final', 10, 'final')];
}

/** Telemetry Clinic 2: Only overdue spaced-repetition positions (`isDue`). */
export function overdueClinicPlan(ctx: PlanCtx): PlanStep[] {
  const dueCells = Object.values(ctx.cells)
    .filter((c) => isDue(c, ctx.now))
    .sort((a, b) => cellPriority(b, ctx.now) - cellPriority(a, ctx.now));
  const fallback = Object.values(ctx.cells)
    .filter((c) => c.attempts > 0)
    .sort((a, b) => a.due - b.due);
  const chosen = (dueCells.length >= 2 ? dueCells : fallback).slice(0, 8);
  const pool: Pos[] = chosen.length
    ? chosen.map((c) => [c.string, c.fret])
    : allPos(ctx, isNatural, [0]);
  return mixSeg(ctx, pool, 'final', 10, 'final');
}

/** Telemetry Clinic 3: Speed builder targeting accurate notes with slow reaction times. */
export function speedClinicPlan(ctx: PlanCtx): PlanStep[] {
  const slow = Object.values(ctx.cells)
    .filter((c) => c.attempts > 0 && (recentAcc(c) ?? 0) >= 0.7 && c.avgMs > 1250)
    .sort((a, b) => b.avgMs - a.avgMs);
  const anySlow = Object.values(ctx.cells)
    .filter((c) => c.attempts > 0)
    .sort((a, b) => b.avgMs - a.avgMs);
  const pool: Pos[] = (slow.length >= 3 ? slow : anySlow)
    .slice(0, 8)
    .map((c) => [c.string, c.fret]);
  const safePool = pool.length >= 3 ? pool : allPos(ctx, isNatural, stringsUpTo(ctx, 2), 0, 7);
  return mixSeg(ctx, safePool, 'final', 10, 'final');
}

/** Telemetry Clinic 4: Automatically target the weakest fretboard zone (0–4, 5–8, 9–12, or Accidentals). */
export function weakZoneClinicPlan(ctx: PlanCtx): PlanStep[] {
  const cells = Object.values(ctx.cells).filter((c) => c.attempts > 0);
  const zones: { label: string; pred: (p: Pos) => boolean; match: (c: Cell) => boolean }[] = [
    { label: 'Low frets 0–4', pred: ([, f]) => f <= 4, match: (c) => c.fret <= 4 },
    { label: 'Mid frets 5–8', pred: ([, f]) => f >= 5 && f <= 8, match: (c) => c.fret >= 5 && c.fret <= 8 },
    { label: 'High frets 9–12', pred: ([, f]) => f >= 9, match: (c) => c.fret >= 9 },
    {
      label: 'Sharps & Flats',
      pred: ([s, f]) => !isNatural(pitchClass(ctx.tuning.strings[s] + f)),
      match: (c) => !isNatural(c.pc),
    },
  ];
  let chosen = zones[0];
  let worstAcc = Infinity;
  for (const z of zones) {
    const sub = cells.filter(z.match);
    if (!sub.length) continue;
    const avgAcc = sub.reduce((sum, c) => sum + (recentAcc(c) ?? 0.5), 0) / sub.length;
    if (avgAcc < worstAcc) {
      worstAcc = avgAcc;
      chosen = z;
    }
  }
  const allStr = stringsUpTo(ctx, ctx.tuning.strings.length);
  const pool = allPos(ctx, () => true, allStr).filter(chosen.pred);
  return mixSeg(ctx, pool.length ? pool : allPos(ctx, isNatural, [0]), 'final', 10, 'final');
}

/** Telemetry Clinic 5: Automatically target the lowest-accuracy string from MAP stats. */
export function weakStringClinicPlan(ctx: PlanCtx): PlanStep[] {
  const cells = Object.values(ctx.cells).filter((c) => c.attempts > 0);
  let targetStr = 0;
  let worstAcc = Infinity;
  for (let s = 0; s < ctx.tuning.strings.length; s++) {
    const sub = cells.filter((c) => c.string === s);
    if (!sub.length) continue;
    const avgAcc = sub.reduce((sum, c) => sum + (recentAcc(c) ?? 0.5), 0) / sub.length;
    if (avgAcc < worstAcc) {
      worstAcc = avgAcc;
      targetStr = s;
    }
  }
  const pool = allPos(ctx, isNatural, [targetStr]);
  const intros = pool.slice(0, 2).map(([s, f], i) => mk(ctx, s, f, `wsi${i}`, 'intro'));
  return [...intros, ...mixSeg(ctx, pool, 'final', 10, 'final')];
}

/** Telemetry Clinic 6: Untimed Intonation & Cleanliness Polish on noisy or sharp/flat spots. */
export function polishClinicPlan(ctx: PlanCtx): PlanStep[] {
  const byCell = new Map<string, { pitchErr: number; clean: number; n: number }>();
  for (const a of ctx.attempts ?? []) {
    if (a.string === undefined || a.fret === undefined) continue;
    const key = `${a.string}:${a.fret}`;
    const cur = byCell.get(key) ?? { pitchErr: 0, clean: 0, n: 0 };
    const absC =
      a.centsErr !== null && Number.isFinite(a.centsErr) && Math.abs(a.centsErr) <= 50
        ? Math.abs(a.centsErr)
        : 0;
    cur.pitchErr += absC;
    cur.clean += a.cleanliness;
    cur.n += 1;
    byCell.set(key, cur);
  }
  const ranked: { pos: Pos; badness: number }[] = [];
  for (const [k, v] of byCell.entries()) {
    const [sStr, fStr] = k.split(':');
    const s = Number(sStr);
    const f = Number(fStr);
    if (s >= 0 && s < ctx.tuning.strings.length && f >= 0 && f <= 12) {
      ranked.push({
        pos: [s, f],
        badness: (v.pitchErr / v.n) * 2 + (100 - v.clean / v.n),
      });
    }
  }
  ranked.sort((a, b) => b.badness - a.badness);
  const pool: Pos[] =
    ranked.length >= 3
      ? ranked.slice(0, 6).map((r) => r.pos)
      : allPos(ctx, isNatural, stringsUpTo(ctx, 2), 1, 7);
  return mixSeg(ctx, pool, 'final', 10, 'final');
}

/** Telemetry Clinic 7: Find weakest note name from telemetry & sweep every position across the neck. */
export function troubleNoteSweepPlan(ctx: PlanCtx): PlanStep[] {
  const cells = Object.values(ctx.cells).filter((c) => c.attempts > 0);
  const byPc = Array.from({ length: 12 }, (_, pc) => {
    const sub = cells.filter((c) => c.pc === pc);
    if (!sub.length) return { pc, acc: 1, n: 0 };
    const acc = sub.reduce((sum, c) => sum + (recentAcc(c) ?? 0.5), 0) / sub.length;
    return { pc, acc, n: sub.length };
  }).filter((x) => x.n > 0);
  byPc.sort((a, b) => a.acc - b.acc);
  const targetPcs = byPc.length ? byPc.slice(0, 2).map((x) => x.pc) : [5, 11]; // fallback F & B
  const steps: PlanStep[] = [];
  targetPcs.forEach((pc, nIdx) => {
    const name = nm(pc, ctx.acc);
    const pos: Pos[] = [];
    for (let s = 0; s < ctx.tuning.strings.length; s++) {
      for (const f of fretsWhere(ctx.tuning, s, (p) => p === pc, 0, 12)) pos.push([s, f]);
    }
    pos.forEach(([s, f], i) => {
      steps.push(
        mk(
          ctx,
          s,
          f,
          i === 0 ? `ti${nIdx}` : 'final',
          i === 0 ? 'intro' : 'final',
          undefined,
          `${name} trouble sweep · ${i + 1}/${pos.length}`,
        ),
      );
    });
  });
  return steps;
}

const NATURAL_PCS = [0, 2, 4, 5, 7, 9, 11] as const;
const ALL_PCS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

/** Play every occurrence of a note across every string (frets 0..12), alternating low-to-high and high-to-low. */
export function everyPositionPlan(naturalsOnly: boolean) {
  return (ctx: PlanCtx): PlanStep[] => {
    const t = ctx.tuning;
    const pool: number[] = [...(naturalsOnly ? NATURAL_PCS : ALL_PCS)];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const count = t.strings.length >= 6 ? 2 : 3;
    const chosen = pool.slice(0, count);
    const steps: PlanStep[] = [];

    chosen.forEach((pc, nIdx) => {
      const positions: Pos[] = [];
      for (let s = 0; s < t.strings.length; s++) {
        for (const f of fretsWhere(t, s, (p) => p === pc, 0, 12)) {
          positions.push([s, f]);
        }
      }
      if (nIdx % 2 === 1) {
        positions.sort((a, b) => (b[0] !== a[0] ? b[0] - a[0] : b[1] - a[1]));
      } else {
        positions.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
      }
      const name = nm(pc, ctx.acc);
      positions.forEach(([s, f], i) => {
        steps.push(mk(ctx, s, f, `n${nIdx}`, 'final', undefined, `${name} · ${i + 1}/${positions.length} across neck`));
      });
    });

    return steps;
  };
}

/** Find a comfortable 1-position box fingering across strings for a semitone offset list. */
function findBoxSequence(
  t: Tuning,
  rootPc: number,
  semitones: readonly number[],
  preferFret = 3,
  minRootFret = 0,
): Pos[] {
  const maxRootStr = Math.min(2, t.strings.length - 1);
  let candidates: Pos[] = [];
  for (let s = 0; s <= maxRootStr; s++) {
    for (const f of fretsWhere(t, s, (pc) => pc === rootPc, minRootFret, 9)) {
      candidates.push([s, f]);
    }
  }
  if (!candidates.length && minRootFret > 0) {
    for (let s = 0; s <= maxRootStr; s++) {
      for (const f of fretsWhere(t, s, (pc) => pc === rootPc, 0, 9)) {
        candidates.push([s, f]);
      }
    }
  }
  candidates.sort((a, b) => (a[0] - b[0]) * 4 + (Math.abs(a[1] - preferFret) - Math.abs(b[1] - preferFret)));

  for (const [s0, f0] of candidates) {
    const rootMidi = t.strings[s0] + f0;
    const anchorFret = Math.max(1, f0);
    const seq: Pos[] = [];
    let prevS = s0;
    let valid = true;

    for (const semi of semitones) {
      const targetMidi = rootMidi + semi;
      let best: Pos | null = null;
      let bestCost = Infinity;
      for (let s = s0; s < t.strings.length; s++) {
        const f = targetMidi - t.strings[s];
        if (f < 0 || f > 12) continue;
        const outOfBox = f > 0 && (f < anchorFret - 1 || f > anchorFret + 4) ? 20 : 0;
        const cost = outOfBox + Math.abs(f - anchorFret) * 1.4 + Math.abs(s - prevS) * 1.2 + (s < prevS ? 6 : 0);
        if (cost < bestCost) {
          bestCost = cost;
          best = [s, f];
        }
      }
      if (!best) {
        valid = false;
        break;
      }
      seq.push(best);
      prevS = best[0];
    }
    if (valid && seq.length === semitones.length) return seq;
  }

  return semitones.map((semi) => {
    const pc = (rootPc + semi) % 12;
    let best: Pos = [0, 0];
    let bestDist = Infinity;
    for (let s = 0; s < t.strings.length; s++) {
      for (const f of fretsWhere(t, s, (p) => p === pc, 0, 12)) {
        const d = Math.abs(f - preferFret);
        if (d < bestDist) {
          bestDist = d;
          best = [s, f];
        }
      }
    }
    return best;
  });
}

function dedupePos(seq: readonly Pos[]): Pos[] {
  const seen = new Set<string>();
  const out: Pos[] = [];
  for (const p of seq) {
    const k = `${p[0]}:${p[1]}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}

function scaleBoxPlan(
  title: string,
  rootPc: number,
  semitones: readonly number[],
  degreeLabels: readonly string[],
  preferFret = 3,
) {
  return (ctx: PlanCtx): PlanStep[] => {
    const seq = findBoxSequence(ctx.tuning, rootPc, semitones, preferFret);
    if (!seq.length) return [];
    const steps: PlanStep[] = [];
    seq.forEach(([s, f], i) => {
      const noteName = nm(pitchClass(ctx.tuning.strings[s] + f), ctx.acc);
      steps.push(mk(ctx, s, f, `i${i}`, 'intro', undefined, `${title} · ${degreeLabels[i]} (${noteName})`));
    });
    seq.forEach(([s, f], i) => {
      steps.push(mk(ctx, s, f, 'asc', 'final', undefined, `${title} · ${degreeLabels[i]}`));
    });
    return dedupePos(steps.map((st) => [st.position.string, st.position.fret])).length ? steps : [];
  };
}

interface ChordSpec {
  label: string;
  rootPc: number;
  intervals: readonly number[];
  toneLabels: readonly string[];
  preferFret?: number;
}

function chordSetPlan(chords: readonly ChordSpec[]) {
  return (ctx: PlanCtx): PlanStep[] => {
    const resolved = chords.map((ch) => ({
      ...ch,
      seq: findBoxSequence(ctx.tuning, ch.rootPc, ch.intervals, ch.preferFret ?? 3),
    }));
    const steps: PlanStep[] = [];
    resolved.forEach((ch, ci) => {
      ch.seq.forEach(([s, f], i) => {
        const noteName = nm(pitchClass(ctx.tuning.strings[s] + f), ctx.acc);
        steps.push(mk(ctx, s, f, `ci${ci}`, 'intro', undefined, `${ch.label} · ${ch.toneLabels[i]} (${noteName})`));
      });
    });
    resolved.forEach((ch) => {
      ch.seq.forEach(([s, f], i) => {
        steps.push(mk(ctx, s, f, 'final', 'final', undefined, `${ch.label} · ${ch.toneLabels[i]}`));
      });
    });
    return steps;
  };
}

function modesComparePlan(
  modes: readonly {
    label: string;
    rootPc: number;
    semitones: readonly number[];
    degreeLabels: readonly string[];
    preferFret?: number;
  }[],
) {
  return (ctx: PlanCtx): PlanStep[] => {
    const resolved = modes.map((m) => ({
      ...m,
      seq: findBoxSequence(ctx.tuning, m.rootPc, m.semitones, m.preferFret ?? 3),
    }));
    const steps: PlanStep[] = [];
    resolved.forEach((m, mi) => {
      m.seq.forEach(([s, f], i) => {
        const noteName = nm(pitchClass(ctx.tuning.strings[s] + f), ctx.acc);
        steps.push(mk(ctx, s, f, `mi${mi}`, 'intro', undefined, `${m.label} · ${m.degreeLabels[i]} (${noteName})`));
      });
    });
    resolved.forEach((m) => {
      m.seq.forEach(([s, f], i) => {
        steps.push(mk(ctx, s, f, 'final', 'final', undefined, `${m.label} · ${m.degreeLabels[i]}`));
      });
    });
    return steps;
  };
}

export function makeLearnLevels(numStrings = 4): Level[] {
  const n = Math.max(4, Math.min(6, numStrings));
  const L = (l: Omit<Level, 'group' | 'items'>): Level => ({
    group: 'lessons',
    items: 0,
    ...(l.kind === 'lesson' ? { relaxedTiming: true } : {}),
    ...l,
  });

  const stage1Strings: Level[] = [];
  for (let s = 0; s < n; s++) {
    stage1Strings.push(
      L({
        id: `learn-s${s}-lm`,
        kind: 'lesson',
        stage: 'Stage 1 · Meet the Neck',
        stringIdx: s,
        title: `String ${s + 1} · Landmarks`,
        desc: 'Open string, 3rd, 5th, 7th & 12th fret anchors',
        plan: landmarksPlan(s),
        passRate: FIRST_LESSON_PASS,
      }),
      L({
        id: `learn-s${s}`,
        kind: 'lesson',
        stage: 'Stage 1 · Meet the Neck',
        stringIdx: s,
        title: `String ${s + 1} · All Naturals`,
        desc: 'Fill in the remaining natural notes on this string',
        plan: naturalsPlan(s),
        passRate: LESSON_PASS,
      }),
    );
  }

  const stage3Acc: Level[] = [];
  for (let s = 0; s < n; s++) {
    stage3Acc.push(
      L({
        id: `learn-a${s}`,
        kind: 'lesson',
        stage: 'Stage 3 · Sharps & Flats',
        stageRequires: 'octave',
        requires: 'octave',
        stringIdx: s,
        title: `String ${s + 1} · Sharps & Flats`,
        desc: 'Half-step neighbours between the naturals',
        plan: accidentalsPlan(s),
        passRate: LESSON_PASS,
      }),
    );
  }

  return [
    L({
      id: 'primer',
      kind: 'primer',
      stage: 'Stage 1 · Meet the Neck',
      title: 'Rules primer',
      desc: 'Alphabet, half-steps, landmarks (2 min)',
    }),
    ...stage1Strings,

    // Stage 2 · Neck Shapes (unlocked once Whole-Neck Naturals trial passes)
    L({
      id: 'learn-octaves',
      kind: 'lesson',
      stage: 'Stage 2 · Neck Shapes',
      requires: 'learn-neck',
      title: 'Octave shapes',
      desc: 'Same note, 2 strings up',
      plan: octavePlan,
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-low',
      kind: 'lesson',
      stage: 'Stage 2 · Neck Shapes',
      requires: 'learn-neck',
      title: 'Region box: frets 0–5',
      desc: 'Natural notes near the nut',
      plan: regionPlan(0, 5),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-high',
      kind: 'lesson',
      stage: 'Stage 2 · Neck Shapes',
      requires: 'learn-neck',
      title: 'Region box: frets 5–12',
      desc: 'Natural notes up the neck',
      plan: regionPlan(5, 12),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-whole-guide',
      kind: 'lesson',
      stage: 'Stage 2 · Neck Shapes',
      requires: 'learn-neck',
      title: 'Whole-neck note walk (guided)',
      desc: 'Walk C & G across every string in order',
      plan: wholeGuidePlan,
      passRate: LESSON_PASS,
    }),

    // Stage 3 · Sharps & Flats (unlocked once Octave Jump trial passes)
    ...stage3Acc,
    L({
      id: 'learn-enharmonic',
      kind: 'lesson',
      stage: 'Stage 3 · Sharps & Flats',
      requires: 'octave',
      title: 'Enharmonic twins (♯ / ♭)',
      desc: 'C♯=D♭, F♯=G♭, A♯=B♭ paired on the neck',
      plan: enharmonicPlan,
      passRate: LESSON_PASS,
    }),

    // Stage 4 · Essential Intervals (unlocked once Chromatic Neck trial passes)
    L({
      id: 'primer-intervals',
      kind: 'primer',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: 'Major & Minor pattern guide',
      desc: 'See the full Major & Minor box shapes before playing',
    }),
    L({
      id: 'learn-maj-pattern',
      kind: 'lesson',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: 'Major arpeggio (G & C · any string)',
      desc: 'Play Root → 3rd → 5th → Octave in order on G Major then C Major — any string',
      plan: chordPatternLearnPlan('Major', [0, 4, 7, 12], ['Root', 'Major 3rd', '5th', 'Octave'], [7, 0], 1),
      passRate: 0.75,
    }),
    L({
      id: 'learn-int-maj3',
      kind: 'lesson',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: 'Major 3rd (any string)',
      desc: 'Find the bright Major 3rd above G & C on any string',
      plan: intervalLessonPlan([{ semitones: 4, label: 'Major 3rd' }], [7, 0]),
      passRate: 0.75,
    }),
    L({
      id: 'learn-int-5th',
      kind: 'lesson',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: 'Perfect 5th (any string)',
      desc: 'Find the solid 5th above G & C on any string',
      plan: intervalLessonPlan([{ semitones: 7, label: 'Fifth' }], [7, 0]),
      passRate: 0.75,
    }),
    L({
      id: 'learn-min-pattern',
      kind: 'lesson',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: 'Minor arpeggio (A & D · any string)',
      desc: 'Play Root → ♭3rd → 5th → Octave in order on A Minor then D Minor — any string',
      plan: chordPatternLearnPlan('Minor', [0, 3, 7, 12], ['Root', 'Minor 3rd', '5th', 'Octave'], [9, 2], 2),
      passRate: 0.75,
    }),
    L({
      id: 'learn-int-min3',
      kind: 'lesson',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: 'Minor 3rd (any string)',
      desc: 'Find the moody ♭3rd above A & D on any string',
      plan: intervalLessonPlan([{ semitones: 3, label: 'Minor 3rd' }], [9, 2]),
      passRate: 0.75,
    }),
    L({
      id: 'learn-int-7th',
      kind: 'lesson',
      stage: 'Stage 4 · Essential Intervals',
      requires: 'learn-all',
      title: '7ths: ♭7 & Maj 7 (any string)',
      desc: 'Find ♭7th & Maj 7th above G & A on any string',
      plan: intervalLessonPlan(
        [{ semitones: 10, label: '♭7th' }, { semitones: 11, label: 'Maj 7th' }],
        [7, 9],
      ),
      passRate: 0.75,
    }),

    // Stage 5 · Core Scales (unlocked once 3rds Trial passes)
    L({
      id: 'learn-a-min-pent',
      kind: 'lesson',
      stage: 'Stage 5 · Core Scales',
      requires: 'trial-thirds',
      title: 'A Minor Pentatonic box',
      desc: 'A C D E G A · classic 5-note box',
      plan: scaleBoxPlan('A Min Pent', 9, [0, 3, 5, 7, 10, 12], ['Root', '♭3rd', '4th', '5th', '♭7th', 'Octave'], 5),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-c-maj-pent',
      kind: 'lesson',
      stage: 'Stage 5 · Core Scales',
      requires: 'trial-thirds',
      title: 'C Major Pentatonic box',
      desc: 'C D E G A C · bright 5-note box',
      plan: scaleBoxPlan('C Maj Pent', 0, [0, 2, 4, 7, 9, 12], ['Root', '2nd', '3rd', '5th', '6th', 'Octave'], 3),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-a-blues',
      kind: 'lesson',
      stage: 'Stage 5 · Core Scales',
      requires: 'trial-thirds',
      title: 'A Blues Scale box',
      desc: 'A C D D♯ E G A · adding the ♭5 blue note',
      plan: scaleBoxPlan('A Blues', 9, [0, 3, 5, 6, 7, 10, 12], ['Root', '♭3rd', '4th', '♭5th', '5th', '♭7th', 'Octave'], 5),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-c-major',
      kind: 'lesson',
      stage: 'Stage 5 · Core Scales',
      requires: 'trial-thirds',
      title: 'C Major Scale (Ionian)',
      desc: 'C D E F G A B C · 1-octave box',
      plan: scaleBoxPlan('C Major', 0, [0, 2, 4, 5, 7, 9, 11, 12], ['Root', '2nd', '3rd', '4th', '5th', '6th', '7th', 'Octave'], 3),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-a-minor',
      kind: 'lesson',
      stage: 'Stage 5 · Core Scales',
      requires: 'trial-thirds',
      title: 'A Natural Minor Scale',
      desc: 'A B C D E F G A · relative minor box',
      plan: scaleBoxPlan('A Minor', 9, [0, 2, 3, 5, 7, 8, 10, 12], ['Root', '2nd', '♭3rd', '4th', '5th', '♭6th', '♭7th', 'Octave'], 5),
      passRate: LESSON_PASS,
    }),

    // Stage 6 · Chords & Modes (unlocked once Natural Minor Scale Trial passes)
    L({
      id: 'learn-triads-cfga',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: 'Major Triads (C & F)',
      desc: 'Root, 3rd & 5th in two anchors',
      plan: chordSetPlan([
        { label: 'C Major', rootPc: 0, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'F Major', rootPc: 5, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 1 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-triads-gam',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: 'Triads: G Major & A Minor',
      desc: 'Major 3rd vs ♭3rd shape contrast',
      plan: chordSetPlan([
        { label: 'G Major', rootPc: 7, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'A Minor', rootPc: 9, intervals: [0, 3, 7], toneLabels: ['Root', '♭3rd', '5th'], preferFret: 5 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-arp-dom7',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: 'Dominant 7th Arpeggios (E7 & A7)',
      desc: 'Root, 3rd, 5th & ♭7th blues/funk shapes',
      plan: chordSetPlan([
        { label: 'E7', rootPc: 4, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'A7', rootPc: 9, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 5 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-arp-majmin7',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: 'Maj7 & Min7 Shapes (Cmaj7 & Am7)',
      desc: 'Smooth neo-soul 7th chord arpeggios',
      plan: chordSetPlan([
        { label: 'Cmaj7', rootPc: 0, intervals: [0, 4, 7, 11], toneLabels: ['Root', '3rd', '5th', 'Maj7'], preferFret: 3 },
        { label: 'Am7', rootPc: 9, intervals: [0, 3, 7, 10], toneLabels: ['Root', '♭3rd', '5th', '♭7th'], preferFret: 5 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-prog-pop',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: 'Pop Progression: I–V–vi–IV',
      desc: 'C – G – Am – F chord tones in flow',
      plan: chordSetPlan([
        { label: 'I · C Major', rootPc: 0, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'V · G Major', rootPc: 7, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'vi · A Minor', rootPc: 9, intervals: [0, 3, 7], toneLabels: ['Root', '♭3rd', '5th'], preferFret: 5 },
        { label: 'IV · F Major', rootPc: 5, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 1 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-prog-blues',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: '12-Bar Blues (E–A–B7)',
      desc: 'I–IV–V blues roots & 7ths',
      plan: chordSetPlan([
        { label: 'I · E7', rootPc: 4, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'IV · A7', rootPc: 9, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'V · B7', rootPc: 11, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 2 },
        { label: 'I · E7', rootPc: 4, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-modes',
      kind: 'lesson',
      stage: 'Stage 6 · Chords & Modes',
      requires: 'minor-scale',
      title: 'Modes: D Dorian & G Mixolydian',
      desc: 'D Dorian (nat 6th) & G Mixolydian (♭7th)',
      plan: modesComparePlan([
        {
          label: 'D Dorian',
          rootPc: 2,
          semitones: [0, 2, 3, 5, 7, 9, 10, 12],
          degreeLabels: ['Root', '2nd', '♭3rd', '4th', '5th', 'Nat 6th', '♭7th', 'Octave'],
          preferFret: 5,
        },
        {
          label: 'G Mixolydian',
          rootPc: 7,
          semitones: [0, 2, 4, 5, 7, 9, 10, 12],
          degreeLabels: ['Root', '2nd', '3rd', '4th', '5th', '6th', '♭7th', 'Octave'],
          preferFret: 3,
        },
      ]),
      passRate: LESSON_PASS,
    }),
  ];
}
