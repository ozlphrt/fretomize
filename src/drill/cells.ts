import { newCard, reviewCard, type Card } from './srs';

/**
 * A "cell" is one fretboard position (string + fret) on a given tuning. Every cell the
 * student plays gets its own record: attempts, accuracy, speed and a review schedule.
 */
export interface Cell extends Card {
  key: string;
  tuningId: string;
  string: number;
  fret: number;
  midi: number;
  attempts: number;
  passes: number;
  /** last 10 results, 1 = clean pass, 0 = miss (hinted answers count as misses) */
  recent: number[];
}

export type CellStatus = 'new' | 'learning' | 'known' | 'mastered';

export const cellKey = (tuningId: string, string: number, fret: number) => `${tuningId}:${string}:${fret}`;

export function newCell(tuningId: string, string: number, fret: number, midi: number): Cell {
  return {
    ...newCard(((midi % 12) + 12) % 12),
    key: cellKey(tuningId, string, fret),
    tuningId, string, fret, midi,
    attempts: 0, passes: 0, recent: [],
  };
}

export function reviewCell(c: Cell, score: number, pass: boolean, reactionMs: number, now = Date.now()): Cell {
  const base = reviewCard(c, score, pass, reactionMs, now);
  return {
    ...c, ...base,
    attempts: c.attempts + 1,
    passes: c.passes + (pass ? 1 : 0),
    recent: [...c.recent, pass ? 1 : 0].slice(-10),
  };
}

export function recentAcc(c: Cell | undefined): number | null {
  if (!c || c.recent.length === 0) return null;
  return c.recent.reduce((a, b) => a + b, 0) / c.recent.length;
}

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

/** 0..1 strength blending recent accuracy and score, scaled by how much evidence there is. null = never played. */
export function cellStrength(c: Cell | undefined): number | null {
  const acc = recentAcc(c);
  if (!c || acc === null) return null;
  const evidence = clamp(0.5 + (0.5 * c.recent.length) / 6);
  return clamp((0.6 * acc + 0.4 * (c.avgScore / 100)) * evidence);
}

export function cellStatus(c: Cell | undefined): CellStatus {
  const acc = recentAcc(c);
  if (!c || acc === null) return 'new';
  if (c.recent.length >= 8 && acc >= 0.9 && c.intervalDays >= 7) return 'mastered';
  if (c.recent.length >= 6 && acc >= 0.85) return 'known';
  return 'learning';
}

/** Higher = needs more practice. Never-played = 3. Weak and overdue cells score highest. */
export function cellPriority(c: Cell | undefined, now = Date.now()): number {
  const s = cellStrength(c);
  if (s === null) return 3;
  const due = c!.due <= now;
  return Math.max(0.2, 1 + 3 * (1 - s) + (due ? 2 : -0.8));
}

export function isDue(c: Cell, now = Date.now()): boolean {
  return c.attempts > 0 && c.due <= now;
}
