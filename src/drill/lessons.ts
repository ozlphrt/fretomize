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
    const count = t.strings.length >= 6 ? 3 : t.strings.length === 5 ? 4 : 5;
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
function findBoxSequence(t: Tuning, rootPc: number, semitones: readonly number[], preferFret = 3): Pos[] {
  const maxRootStr = Math.min(2, t.strings.length - 1);
  const candidates: Pos[] = [];
  for (let s = 0; s <= maxRootStr; s++) {
    for (const f of fretsWhere(t, s, (pc) => pc === rootPc, 0, 9)) {
      candidates.push([s, f]);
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

  // Fallback by pitch-class nearest preferFret if an extreme tuning exceeds fret 12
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
      steps.push(mk(ctx, s, f, 'asc', 'mix', undefined, `${title} · ${degreeLabels[i]}`));
    });
    for (let i = seq.length - 2; i >= 0; i--) {
      const [s, f] = seq[i];
      steps.push(mk(ctx, s, f, 'desc', 'mix', undefined, `${title} · ${degreeLabels[i]} (desc)`));
    }
    steps.push(...mixSeg(ctx, dedupePos(seq), 'final', 10, 'final'));
    return steps;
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
    resolved.forEach((ch, ci) => {
      ch.seq.forEach(([s, f], i) => {
        steps.push(mk(ctx, s, f, `cm${ci}`, 'mix', undefined, `${ch.label} · ${ch.toneLabels[i]}`));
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
    resolved.forEach((m, mi) => {
      m.seq.forEach(([s, f], i) => {
        steps.push(mk(ctx, s, f, `mm${mi}`, 'mix', undefined, `${m.label} · ${m.degreeLabels[i]}`));
      });
    });
    const pool = dedupePos(resolved.flatMap((m) => m.seq));
    steps.push(...mixSeg(ctx, pool, 'final', 10, 'final'));
    return steps;
  };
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
    L({
      id: 'learn-c-major',
      kind: 'lesson',
      title: 'C Major Scale (Ionian)',
      desc: 'C D E F G A B C \u00b7 1-octave box',
      plan: scaleBoxPlan('C Major', 0, [0, 2, 4, 5, 7, 9, 11, 12], ['Root', '2nd', '3rd', '4th', '5th', '6th', '7th', 'Octave'], 3),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-a-minor',
      kind: 'lesson',
      title: 'A Natural Minor Scale (Aeolian)',
      desc: 'A B C D E F G A \u00b7 relative minor',
      plan: scaleBoxPlan('A Minor', 9, [0, 2, 3, 5, 7, 8, 10, 12], ['Root', '2nd', '♭3rd', '4th', '5th', '♭6th', '♭7th', 'Octave'], 5),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-a-min-pent',
      kind: 'lesson',
      title: 'A Minor Pentatonic Box',
      desc: 'A C D E G A \u00b7 classic 5-note box',
      plan: scaleBoxPlan('A Min Pent', 9, [0, 3, 5, 7, 10, 12], ['Root', '♭3rd', '4th', '5th', '♭7th', 'Octave'], 5),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-c-maj-pent',
      kind: 'lesson',
      title: 'C Major Pentatonic',
      desc: 'C D E G A C \u00b7 bright 5-note box',
      plan: scaleBoxPlan('C Maj Pent', 0, [0, 2, 4, 7, 9, 12], ['Root', '2nd', '3rd', '5th', '6th', 'Octave'], 3),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-triads-cfga',
      kind: 'lesson',
      title: 'Major & Minor Triads (C, F, G, Am)',
      desc: 'Root, 3rd & 5th chord tones',
      plan: chordSetPlan([
        { label: 'C Major', rootPc: 0, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'F Major', rootPc: 5, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 1 },
        { label: 'G Major', rootPc: 7, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'A Minor', rootPc: 9, intervals: [0, 3, 7], toneLabels: ['Root', '♭3rd', '5th'], preferFret: 5 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-prog-pop',
      kind: 'lesson',
      title: 'Chord Progression: I\u2013V\u2013vi\u2013IV (C\u2013G\u2013Am\u2013F)',
      desc: 'Pop progression chord tones',
      plan: chordSetPlan([
        { label: 'I \u00b7 C Major', rootPc: 0, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'V \u00b7 G Major', rootPc: 7, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 3 },
        { label: 'vi \u00b7 A Minor', rootPc: 9, intervals: [0, 3, 7], toneLabels: ['Root', '♭3rd', '5th'], preferFret: 5 },
        { label: 'IV \u00b7 F Major', rootPc: 5, intervals: [0, 4, 7], toneLabels: ['Root', '3rd', '5th'], preferFret: 1 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-prog-blues',
      kind: 'lesson',
      title: 'Chord Progression: 12-Bar Blues (E\u2013A\u2013B7)',
      desc: 'I\u2013IV\u2013V blues roots & 7ths',
      plan: chordSetPlan([
        { label: 'I \u00b7 E7', rootPc: 4, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'IV \u00b7 A7', rootPc: 9, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'I \u00b7 E7', rootPc: 4, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'V \u00b7 B7', rootPc: 11, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 2 },
        { label: 'IV \u00b7 A7', rootPc: 9, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
        { label: 'I \u00b7 E7', rootPc: 4, intervals: [0, 4, 7, 10], toneLabels: ['Root', '3rd', '5th', '♭7th'], preferFret: 0 },
      ]),
      passRate: LESSON_PASS,
    }),
    L({
      id: 'learn-modes',
      kind: 'lesson',
      title: 'Modes: Dorian & Mixolydian',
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
