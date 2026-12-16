import { describe, expect, it } from 'vitest';
import { newCell, type Cell } from './cells';
import { recommendPracticeMode } from './coachAdvisor';
import { getLevels } from './levels';
import type { LevelProgress } from '../store/settings';

const NOW = 1_800_000_000_000;

function makeCell(
  str: number,
  fret: number,
  opts: {
    attempts?: number;
    recent?: number[];
    due?: number;
    avgMs?: number;
  } = {},
): Cell {
  const c = newCell('bass4-standard', str, fret, 28 + str * 5 + fret);
  c.attempts = opts.attempts ?? 4;
  c.recent = opts.recent ?? [1, 1, 1, 1];
  c.passes = c.recent.filter(Boolean).length;
  c.due = opts.due ?? NOW + 86_400_000 * 5;
  c.avgMs = opts.avgMs ?? 800;
  return c;
}

describe('recommendPracticeMode', () => {
  const levels = getLevels(4);

  it('recommends Lessons (primer) for a fresh player', () => {
    const rec = recommendPracticeMode({ levels, progress: {}, cells: {}, now: NOW });
    expect(rec.recommendedGroup).toBe('lessons');
    expect(rec.targetLevel.id).toBe('primer');
    expect(rec.modes).toHaveLength(3);
    expect(rec.modes.find((m) => m.group === 'lessons')?.recommended).toBe(true);
  });

  it('recommends Gate Trial (learn-neck) once Stage 1 lessons are passed', () => {
    const progress: Record<string, LevelProgress> = {};
    for (const lv of levels) {
      if (lv.group === 'lessons' && lv.stage === 'Stage 1 · Meet the Neck') {
        progress[lv.id] = { best: 0.95, passed: true };
      }
    }
    const rec = recommendPracticeMode({ levels, progress, cells: {}, now: NOW });
    expect(rec.recommendedGroup).toBe('trials');
    expect(rec.targetLevel.id).toBe('learn-neck');
  });

  it('recommends Full Chromatic Neck Trial (learn-all) to unlock Stage 4 Essential Intervals', () => {
    const progress: Record<string, LevelProgress> = {
      'learn-neck': { best: 0.9, passed: true },
      octave: { best: 0.9, passed: true },
    };
    for (const lv of levels) {
      if (
        lv.group === 'lessons' &&
        (lv.stage === 'Stage 1 · Meet the Neck' ||
          lv.stage === 'Stage 2 · Neck Shapes' ||
          lv.stage === 'Stage 3 · Sharps & Flats')
      ) {
        progress[lv.id] = { best: 0.9, passed: true };
      }
    }
    const rec = recommendPracticeMode({ levels, progress, cells: {}, now: NOW });
    expect(rec.recommendedGroup).toBe('trials');
    expect(rec.targetLevel.id).toBe('learn-all');
    expect(rec.reason).toContain('Stage 4');
  });

  it('recommends Clinic (clinic-string when clustered) when a trial failed and >= 2 weak frets exist', () => {
    const progress: Record<string, LevelProgress> = {
      'learn-neck': { best: 0.65, passed: false },
    };
    const cells: Record<string, Cell> = {
      a: makeCell(2, 2, { recent: [0, 0, 1, 0] }),
      b: makeCell(2, 4, { recent: [0, 0, 0, 1] }),
      c: makeCell(2, 7, { recent: [0, 1, 0, 0] }),
    };
    const rec = recommendPracticeMode({ levels, progress, cells, now: NOW });
    expect(rec.recommendedGroup).toBe('clinic');
    expect(rec.targetLevel.id).toBe('clinic-string');
  });

  it('recommends Clinic (focus) when 5+ weak frets exist across multiple strings', () => {
    const cells: Record<string, Cell> = {};
    for (let i = 0; i < 6; i++) {
      cells[`w${i}`] = makeCell(i % 4, i + 1, { recent: [0, 0, 1, 0] });
    }
    cells.ok1 = makeCell(0, 0, { recent: [1, 1, 1, 1] });
    cells.ok2 = makeCell(1, 0, { recent: [1, 1, 1, 1] });
    const rec = recommendPracticeMode({ levels, progress: {}, cells, now: NOW });
    expect(rec.recommendedGroup).toBe('clinic');
    expect(rec.targetLevel.id).toBe('focus');
  });

  it('recommends Overdue SRS Refresh when 8+ cells are overdue and no weak cluster blocks', () => {
    const cells: Record<string, Cell> = {};
    for (let i = 0; i < 9; i++) {
      cells[`d${i}`] = makeCell(i % 4, i + 1, {
        recent: [1, 1, 1, 1],
        due: NOW - 3_600_000,
      });
    }
    const rec = recommendPracticeMode({ levels, progress: {}, cells, now: NOW });
    expect(rec.recommendedGroup).toBe('clinic');
    expect(rec.targetLevel.id).toBe('clinic-overdue');
  });

  it('recommends Speed Builder Clinic when all lessons & trials are passed and notes are slow', () => {
    const progress: Record<string, LevelProgress> = {};
    for (const lv of levels) {
      if (lv.group === 'lessons' || lv.group === 'trials') {
        progress[lv.id] = { best: 0.95, passed: true };
      }
    }
    const cells: Record<string, Cell> = {
      s1: makeCell(0, 3, { recent: [1, 1, 1, 1], avgMs: 1850 }),
      s2: makeCell(1, 5, { recent: [1, 1, 1, 1], avgMs: 1620 }),
    };
    const rec = recommendPracticeMode({ levels, progress, cells, now: NOW });
    expect(rec.recommendedGroup).toBe('clinic');
    expect(rec.targetLevel.id).toBe('clinic-speed');
  });
});
