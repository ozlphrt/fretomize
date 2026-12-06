import { describe, expect, it } from 'vitest';
import { getLevels, isUnlocked, LEVELS } from './levels';
import { cellStatus, cellStrength, newCell, reviewCell, cellPriority, type Cell } from './cells';
import { getTuning, TUNINGS } from '../music/fretboard';
import { isNatural, pitchClass } from '../music/notes';
import type { PlanCtx } from './lessons';

const tuning = getTuning('bass4-standard');
const ctx = (cells: Record<string, Cell> = {}): PlanCtx => ({ tuning, cells, acc: 'sharp', now: Date.now() });
const level = (id: string) => LEVELS.find((l) => l.id === id)!;

describe('lesson plans', () => {
  it('teaches the lowest string landmarks first, one new note at a time', () => {
    const steps = level('learn-s0').plan!(ctx());
    const intros = steps.filter((s) => s.kind === 'intro').map((s) => s.position.fret);
    expect(intros).toEqual([0, 12, 5, 7, 3, 1, 8, 10]);
  });
  it('repeats each new note 6 times before adding the next', () => {
    const steps = level('learn-s0').plan!(ctx());
    const blocks = steps.filter((s) => s.seg === 'b0');
    expect(blocks).toHaveLength(6);
    expect(blocks.every((s) => s.position.fret === 0 && s.kind === 'block')).toBe(true);
  });
  it('ends with an interleaved final check made of learned notes only', () => {
    const steps = level('learn-s0').plan!(ctx());
    const finals = steps.filter((s) => s.kind === 'final');
    expect(finals).toHaveLength(10);
    expect(finals.every((s) => s.position.string === 0 && isNatural(s.pc))).toBe(true);
    expect(new Set(finals.map((s) => s.position.fret)).size).toBeGreaterThan(2);
  });
  it('every step carries the exact pitch of its position', () => {
    for (const id of ['learn-s1', 'learn-neck', 'learn-octaves', 'learn-low', 'learn-high', 'learn-a2', 'learn-all']) {
      for (const s of level(id).plan!(ctx())) {
        expect(s.midi).toBe(tuning.strings[s.position.string] + s.position.fret);
        expect(s.position.fret).toBeGreaterThanOrEqual(0);
        expect(s.position.fret).toBeLessThanOrEqual(12);
      }
    }
  });
  it('octave lesson pairs a note with its octave 2 strings and 2 frets up', () => {
    const steps = level('learn-octaves').plan!(ctx());
    for (let i = 0; i < steps.length; i += 2) {
      expect(steps[i + 1].midi - steps[i].midi).toBe(12);
      expect(steps[i + 1].position.string).toBe(steps[i].position.string + 2);
    }
  });
  it('region lessons stay inside their fret range', () => {
    expect(level('learn-low').plan!(ctx()).every((s) => s.position.fret <= 5)).toBe(true);
    expect(level('learn-high').plan!(ctx()).every((s) => s.position.fret >= 5)).toBe(true);
  });
  it('focus plan targets the weakest recorded notes', () => {
    const weak = reviewCell(newCell(tuning.id, 1, 3, tuning.strings[1] + 3), 20, false, 4000);
    const strong = (() => {
      let c = newCell(tuning.id, 0, 0, tuning.strings[0]);
      for (let i = 0; i < 8; i++) c = reviewCell(c, 98, true, 600);
      return c;
    })();
    const cells = { [weak.key]: weak, [strong.key]: strong };
    // with fewer than 6 played cells it falls back to a basic pool; give it enough cells
    for (let f = 1; f <= 6; f++) {
      let c = newCell(tuning.id, 2, f, tuning.strings[2] + f);
      for (let i = 0; i < 8; i++) c = reviewCell(c, 98, true, 600);
      cells[c.key] = c;
    }
    const steps = level('focus').plan!(ctx(cells));
    const weakCount = steps.filter((s) => s.position.string === 1 && s.position.fret === 3).length;
    expect(weakCount).toBeGreaterThanOrEqual(3);
  });
  it('unlocks the learn path sequentially', () => {
    const learn = LEVELS.filter((l) => l.group === 'learn');
    expect(learn[0].id).toBe('primer');
    expect(learn.length).toBeGreaterThan(10);
  });

  it('expands curriculum cleanly for 5-string bass and 6-string bass/guitar', () => {
    const l5 = getLevels(5);
    const l6 = getLevels(6);
    expect(l5.some((l) => l.id === 'learn-s4')).toBe(true);
    expect(l5.some((l) => l.id === 'learn-a4')).toBe(true);
    expect(l5.some((l) => l.id === 'learn-s5')).toBe(false);
    expect(l6.some((l) => l.id === 'learn-s5')).toBe(true);
    expect(l6.some((l) => l.id === 'learn-a5')).toBe(true);
    expect(l6.some((l) => l.id === 'learn-mix4')).toBe(true);

    const gtr = getTuning('guitar-standard');
    const gtrCtx: PlanCtx = { tuning: gtr, cells: {}, acc: 'sharp', now: Date.now() };
    const neckSteps = l6.find((l) => l.id === 'learn-neck')!.plan!(gtrCtx);
    const allStringsUsed = new Set(neckSteps.map((s) => s.position.string));
    expect(allStringsUsed.size).toBeGreaterThanOrEqual(4);
    expect(neckSteps.every((s) => s.midi === gtr.strings[s.position.string] + s.position.fret)).toBe(true);

    const octSteps = l6.find((l) => l.id === 'learn-octaves')!.plan!(gtrCtx);
    expect(octSteps.length).toBe(16);
    for (let i = 0; i < octSteps.length; i += 2) {
      expect(octSteps[i + 1].midi - octSteps[i].midi).toBe(12);
      expect(octSteps[i + 1].position.string).toBe(octSteps[i].position.string + 2);
    }

    for (const lv of l6.filter((l) => l.group === 'learn' && l.kind === 'lesson')) {
      expect(lv.relaxedTiming).toBe(true);
    }
    for (const lv of l6.filter((l) => l.group !== 'learn' || l.kind === 'primer')) {
      expect(lv.relaxedTiming).toBeFalsy();
    }
  });

  it('orders THEORY drills strictly from easiest to hardest', () => {
    const theoryIds = LEVELS.filter((l) => l.group === 'theory').map((l) => l.id);
    expect(theoryIds).toEqual([
      'fifth',
      'major-triad',
      'minor-triad',
      'minor-pent',
      'major-scale',
      'minor-scale',
      'arp7',
      'modes',
    ]);
  });

  it('builds playable 0..12 fret musical LEARN lessons across all 8 instrument tunings', () => {
    const newIds = [
      'learn-c-major',
      'learn-a-minor',
      'learn-a-min-pent',
      'learn-c-maj-pent',
      'learn-triads-cfga',
      'learn-prog-pop',
      'learn-prog-blues',
      'learn-modes',
    ];
    for (const t of TUNINGS) {
      const levels = getLevels(t.strings.length);
      const tCtx: PlanCtx = { tuning: t, cells: {}, acc: 'sharp', now: Date.now() };
      for (const id of newIds) {
        const lv = levels.find((l) => l.id === id);
        expect(lv, `${id} missing for ${t.id}`).toBeDefined();
        expect(lv!.group).toBe('learn');
        expect(lv!.relaxedTiming).toBe(true);
        const steps = lv!.plan!(tCtx);
        expect(steps.length).toBeGreaterThan(0);
        expect(steps.some((s) => s.kind === 'intro')).toBe(true);
        expect(steps.some((s) => s.kind === 'final')).toBe(true);
        for (const s of steps) {
          expect(s.position.string).toBeGreaterThanOrEqual(0);
          expect(s.position.string).toBeLessThan(t.strings.length);
          expect(s.position.fret).toBeGreaterThanOrEqual(0);
          expect(s.position.fret).toBeLessThanOrEqual(12);
          expect(s.midi).toBe(t.strings[s.position.string] + s.position.fret);
          expect(pitchClass(s.midi)).toBe(s.pc);
        }
      }
      const cMajIntro = levels.find((l) => l.id === 'learn-c-major')!.plan!(tCtx)
        .filter((s) => s.kind === 'intro')
        .map((s) => s.pc);
      expect(cMajIntro).toEqual([0, 2, 4, 5, 7, 9, 11, 0]);
      const aPentIntro = levels.find((l) => l.id === 'learn-a-min-pent')!.plan!(tCtx)
        .filter((s) => s.kind === 'intro')
        .map((s) => s.pc);
      expect(aPentIntro).toEqual([9, 0, 2, 4, 7, 9]);
    }
  });

  it('builds whole-neck same-note practice drills covering every position on every tuning', () => {
    for (const t of TUNINGS) {
      const levels = getLevels(t.strings.length);
      const tCtx: PlanCtx = { tuning: t, cells: {}, acc: 'sharp', now: Date.now() };
      for (const id of ['every-pos-natural', 'every-pos-all'] as const) {
        const lv = levels.find((l) => l.id === id);
        expect(lv, `${id} missing for ${t.id}`).toBeDefined();
        expect(lv!.group).toBe('practice');
        expect(isUnlocked(lv!, {}, levels)).toBe(true);
        const steps = lv!.plan!(tCtx);
        expect(steps.length).toBeGreaterThan(t.strings.length);

        const bySeg = new Map<string, typeof steps>();
        for (const s of steps) {
          expect(s.position.string).toBeGreaterThanOrEqual(0);
          expect(s.position.string).toBeLessThan(t.strings.length);
          expect(s.position.fret).toBeGreaterThanOrEqual(0);
          expect(s.position.fret).toBeLessThanOrEqual(12);
          expect(s.midi).toBe(t.strings[s.position.string] + s.position.fret);
          expect(pitchClass(s.midi)).toBe(s.pc);
          if (id === 'every-pos-natural') expect(isNatural(s.pc)).toBe(true);
          const arr = bySeg.get(s.seg) ?? [];
          arr.push(s);
          bySeg.set(s.seg, arr);
        }

        for (const group of bySeg.values()) {
          const targetPc = group[0].pc;
          expect(group.every((s) => s.pc === targetPc)).toBe(true);
          const expectedKeys: string[] = [];
          for (let s = 0; s < t.strings.length; s++) {
            for (let f = 0; f <= 12; f++) {
              if (pitchClass(t.strings[s] + f) === targetPc) expectedKeys.push(`${s}:${f}`);
            }
          }
          const actualKeys = group.map((s) => `${s.position.string}:${s.position.fret}`);
          expect([...actualKeys].sort()).toEqual([...expectedKeys].sort());
        }
      }
    }
  });
});

describe('cells', () => {
  it('starts new and becomes known after consistent clean answers', () => {
    let c = newCell(tuning.id, 0, 5, 33);
    expect(cellStatus(c)).toBe('new');
    expect(cellStrength(c)).toBeNull();
    for (let i = 0; i < 6; i++) c = reviewCell(c, 95, true, 900);
    expect(cellStatus(c)).toBe('known');
  });
  it('keeps only the last 10 results and counts misses', () => {
    let c = newCell(tuning.id, 0, 5, 33);
    for (let i = 0; i < 12; i++) c = reviewCell(c, 50, i % 2 === 0, 2000);
    expect(c.recent).toHaveLength(10);
    expect(c.attempts).toBe(12);
    expect(c.passes).toBe(6);
  });
  it('prioritises weak and never-played cells over strong ones', () => {
    let strong = newCell(tuning.id, 0, 0, 28);
    for (let i = 0; i < 8; i++) strong = reviewCell(strong, 98, true, 600);
    const weak = reviewCell(newCell(tuning.id, 0, 1, 29), 10, false, 5000);
    expect(cellPriority(weak)).toBeGreaterThan(cellPriority(strong));
    expect(cellPriority(undefined)).toBeGreaterThan(cellPriority(strong));
  });
});
