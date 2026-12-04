import type { Position, Tuning } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, isNatural, pitchClass, type Accidental } from '../music/notes';
import { cellKey, cellPriority, isDue, type Cell } from './cells';
import type { Level } from './levels';

export interface PlanCtx {
  tuning: Tuning;
  cells: Record<string, Cell>;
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
}

type Pos = [string: number, fret: number];

const LANDMARKS = [0, 12, 5, 7, 3, 9];
const FIRST_LESSON_PASS = 0.75;
const LESSON_PASS = 0.85;
const BLOCK_REPS = 6;

const nm = (pc: number, acc: Accidental) => (acc === 'sharp' ? SHARP_NAMES : FLAT_NAMES)[pc];
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function fretsWhere(t: Tuning, s: number, pred: (pc: number) => boolean, lo = 0, hi = 12): number[] {
  return range(hi - lo + 1).map((i) => lo + i).filter((f) => pred(pitchClass(t.strings[s] + f)));
}

/** landmark frets (open, 12th, 5th, 7th, 3rd, 9th) first, then the rest ascending */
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
  const w = pool.map(([s, f]) => (avoid && avoid[0] === s && avoid[1] === f && pool.length > 1 ? 0 : cellPriority(ctx.cells[cellKey(ctx.tuning.id, s, f)], ctx.now)));
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    r -= w[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/** Interleaved segment: weak/overdue cells come up more often; `must` is forced in twice. */
function mixSeg(ctx: PlanCtx, pool: Pos[], seg: string, n: number, kind: StepKind = 'mix', must?: Pos): PlanStep[] {
  const picks: Pos[] = [];
  if (must) picks.push(must, must);
  while (picks.length < n) picks.push(pickWeighted(ctx, pool, picks[picks.length - 1]));
  // shuffle lightly but never put the same cell twice in a row when avoidable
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

/** Short warm-up of earlier cells that are due for review. */
function reviewSteps(ctx: PlanCtx, exclude: Pos[], max = 5): PlanStep[] {
  const ex = new Set(exclude.map(([s, f]) => `${s}:${f}`));
  const due = Object.values(ctx.cells)
    .filter((c) => isDue(c, ctx.now) && !ex.has(`${c.string}:${c.fret}`))
    .sort((a, b) => cellPriority(b, ctx.now) - cellPriority(a, ctx.now))
    .slice(0, max);
  return due.map((c) => mk(ctx, c.string, c.fret, 'review', 'review'));
}

const allPos = (ctx: PlanCtx, pred: (pc: number) => boolean, strings: number[], lo = 0, hi = 12): Pos[] =>
  strings.flatMap((s) => fretsWhere(ctx.tuning, s, pred, lo, hi).map((f): Pos => [s, f]));

const stringsUpTo = (ctx: PlanCtx, n: number) => range(Math.min(n, ctx.tuning.strings.length));

/** Lesson: learn the natural notes of one string, one cell at a time. */
function naturalsPlan(s: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    if (s >= ctx.tuning.strings.length) return [];
    const frets = orderFrets(fretsWhere(ctx.tuning, s, isNatural));
    const pos: Pos[] = frets.map((f) => [s, f]);
    const steps: PlanStep[] = [...reviewSteps(ctx, pos)];
    frets.forEach((f, i) => {
      steps.push(mk(ctx, s, f, `i${i}`, 'intro'));
      for (let r = 0; r < BLOCK_REPS; r++) steps.push(mk(ctx, s, f, `b${i}`, 'block', BLOCK_REPS));
      if (i >= 1) steps.push(...mixSeg(ctx, pos.slice(0, i + 1), `m${i}`, Math.min(8, 2 * i + 4), 'mix', [s, f]));
    });
    steps.push(...mixSeg(ctx, pos, 'final', 10, 'final'));
    return steps;
  };
}

/** Lesson: add the sharps/flats of one string, then mix with its naturals. */
function accidentalsPlan(s: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    if (s >= ctx.tuning.strings.length) return [];
    const nat: Pos[] = fretsWhere(ctx.tuning, s, isNatural).map((f) => [s, f]);
    const acc = fretsWhere(ctx.tuning, s, (pc) => !isNatural(pc));
    const steps: PlanStep[] = [...reviewSteps(ctx, [...nat, ...acc.map((f): Pos => [s, f])])];
    steps.push(...mixSeg(ctx, nat, 'warm', 4));
    const known: Pos[] = [...nat];
    acc.forEach((f, i) => {
      known.push([s, f]);
      steps.push(mk(ctx, s, f, `i${i}`, 'intro'));
      for (let r = 0; r < 3; r++) steps.push(mk(ctx, s, f, `b${i}`, 'block', 3));
      steps.push(...mixSeg(ctx, known, `m${i}`, 4, 'mix', [s, f]));
    });
    steps.push(...mixSeg(ctx, known, 'final', 12, 'final'));
    return steps;
  };
}

function mixPlan(nStrings: number, n: number, pred: (pc: number) => boolean = isNatural) {
  return (ctx: PlanCtx): PlanStep[] => {
    const pool = allPos(ctx, pred, stringsUpTo(ctx, nStrings));
    return [...reviewSteps(ctx, [], 3), ...mixSeg(ctx, pool, 'final', n, 'final')];
  };
}

function regionPlan(lo: number, hi: number) {
  return (ctx: PlanCtx): PlanStep[] => {
    const pool = allPos(ctx, isNatural, stringsUpTo(ctx, ctx.tuning.strings.length), lo, hi);
    return mixSeg(ctx, pool, 'final', 14, 'final');
  };
}

/** Octave shapes: play a note, then the same note 2 strings up (+2 frets in 4ths, +3 across guitar G->B). */
function octavePlan(ctx: PlanCtx): PlanStep[] {
  const t = ctx.tuning;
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
  if (!pairs.length) return [];
  const steps: PlanStep[] = [];
  for (let i = 0; i < 8; i++) {
    const [a, b, df] = pairs[Math.floor(Math.random() * pairs.length)];
    steps.push(mk(ctx, a[0], a[1], 'final', 'final'));
    steps.push(mk(ctx, b[0], b[1], 'final', 'final', undefined, `${nm(pitchClass(t.strings[b[0]] + b[1]), ctx.acc)} again: 2 strings up, ${df} frets up`));
  }
  return steps;
}

/** Smart review: the weakest and most overdue cells across the whole neck. */
export function focusPlan(ctx: PlanCtx): PlanStep[] {
  const played = Object.values(ctx.cells).filter((c) => c.attempts > 0);
  let pool: Pos[] = played.map((c) => [c.string, c.fret]);
  if (pool.length < 6) pool = allPos(ctx, isNatural, [0]);
  return mixSeg(ctx, pool, 'final', 12, 'final');
}

export function makeLearnLevels(numStrings = 4): Level[] {
  const n = Math.max(4, Math.min(6, numStrings));
  const L = (l: Omit<Level, 'group' | 'items'>): Level => ({
    group: 'learn',
    items: 0,
    ...(l.kind === 'lesson' ? { relaxedTiming: true } : {}),
    ...l,
  });
  return [
    L({ id: 'primer', kind: 'primer', title: 'Rules primer', desc: 'Alphabet, half-steps, landmarks (2 min)' }),
    L({ id: 'learn-s0', kind: 'lesson', stringIdx: 0, title: 'Lowest string: natural notes', desc: 'One note at a time, landmarks first', plan: naturalsPlan(0), passRate: FIRST_LESSON_PASS }),
    L({ id: 'learn-s1', kind: 'lesson', stringIdx: 1, title: '2nd string: natural notes', desc: 'Open string = fret 5 of the string below', plan: naturalsPlan(1), passRate: LESSON_PASS }),
    L({ id: 'learn-mix2', kind: 'lesson', title: 'Mix: strings 1 + 2', desc: 'Interleaved review', plan: mixPlan(2, 14), passRate: LESSON_PASS }),
    L({ id: 'learn-s2', kind: 'lesson', stringIdx: 2, title: '3rd string: natural notes', desc: 'One note at a time', plan: naturalsPlan(2), passRate: LESSON_PASS }),
    L({ id: 'learn-mix3', kind: 'lesson', title: 'Mix: strings 1\u20133', desc: 'Interleaved review', plan: mixPlan(3, 16), passRate: LESSON_PASS }),
    L({ id: 'learn-s3', kind: 'lesson', stringIdx: 3, title: '4th string: natural notes', desc: 'One note at a time', plan: naturalsPlan(3), passRate: LESSON_PASS }),
    ...(n >= 6 ? [L({ id: 'learn-mix4', kind: 'lesson', title: 'Mix: strings 1\u20134', desc: 'Interleaved review', plan: mixPlan(4, 18), passRate: LESSON_PASS })] : []),
    ...(n >= 5 ? [L({ id: 'learn-s4', kind: 'lesson', stringIdx: 4, title: '5th string: natural notes', desc: 'One note at a time', plan: naturalsPlan(4), passRate: LESSON_PASS })] : []),
    ...(n >= 6 ? [L({ id: 'learn-s5', kind: 'lesson', stringIdx: 5, title: '6th string: natural notes', desc: 'One note at a time', plan: naturalsPlan(5), passRate: LESSON_PASS })] : []),
    L({ id: 'learn-neck', kind: 'lesson', title: 'Whole neck: natural notes', desc: 'All strings, interleaved', plan: mixPlan(n, 20), passRate: LESSON_PASS }),
    L({ id: 'learn-octaves', kind: 'lesson', title: 'Octave shapes', desc: 'Same note, 2 strings up', plan: octavePlan, passRate: LESSON_PASS }),
    L({ id: 'learn-low', kind: 'lesson', title: 'Region: frets 0\u20135', desc: 'Naturals near the nut', plan: regionPlan(0, 5), passRate: LESSON_PASS }),
    L({ id: 'learn-high', kind: 'lesson', title: 'Region: frets 5\u201312', desc: 'Naturals up the neck', plan: regionPlan(5, 12), passRate: LESSON_PASS }),
    L({ id: 'learn-a0', kind: 'lesson', stringIdx: 0, title: 'Lowest string: sharps & flats', desc: 'One fret above or below a natural', plan: accidentalsPlan(0), passRate: LESSON_PASS }),
    L({ id: 'learn-a1', kind: 'lesson', stringIdx: 1, title: '2nd string: sharps & flats', desc: '', plan: accidentalsPlan(1), passRate: LESSON_PASS }),
    L({ id: 'learn-a2', kind: 'lesson', stringIdx: 2, title: '3rd string: sharps & flats', desc: '', plan: accidentalsPlan(2), passRate: LESSON_PASS }),
    L({ id: 'learn-a3', kind: 'lesson', stringIdx: 3, title: '4th string: sharps & flats', desc: '', plan: accidentalsPlan(3), passRate: LESSON_PASS }),
    ...(n >= 5 ? [L({ id: 'learn-a4', kind: 'lesson', stringIdx: 4, title: '5th string: sharps & flats', desc: '', plan: accidentalsPlan(4), passRate: LESSON_PASS })] : []),
    ...(n >= 6 ? [L({ id: 'learn-a5', kind: 'lesson', stringIdx: 5, title: '6th string: sharps & flats', desc: '', plan: accidentalsPlan(5), passRate: LESSON_PASS })] : []),
    L({ id: 'learn-all', kind: 'lesson', title: 'Every note, every string', desc: 'Final mix of the whole neck', plan: mixPlan(n, 24, () => true), passRate: LESSON_PASS }),
  ];
}
