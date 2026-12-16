import { describe, expect, it } from 'vitest';
import { getLevels, isUnlocked, LEVELS } from './levels';
import { resolveNextLevel } from './nextLevel';
import { cellStatus, cellStrength, newCell, reviewCell, cellPriority, type Cell } from './cells';
import { getTuning, TUNINGS } from '../music/fretboard';
import { isNatural, pitchClass } from '../music/notes';
import type { PlanCtx } from './lessons';

const tuning = getTuning('bass4-standard');
const ctx = (cells: Record<string, Cell> = {}): PlanCtx => ({ tuning, cells, acc: 'sharp', now: Date.now() });
const level = (id: string) => LEVELS.find((l) => l.id === id)!;

describe('lesson & trial plans', () => {
  it('teaches landmark frets first in Stage 1 Landmarks, then fills remaining naturals', () => {
    const lmSteps = level('learn-s0-lm').plan!(ctx());
    const lmIntros = lmSteps.filter((s) => s.kind === 'intro').map((s) => s.position.fret);
    expect(lmIntros).toEqual([0, 12, 5, 7, 3]);
    expect(lmSteps.some((s) => s.kind === 'final')).toBe(true);

    const restSteps = level('learn-s0').plan!(ctx());
    const restIntros = restSteps.filter((s) => s.kind === 'intro').map((s) => s.position.fret);
    expect(restIntros).toEqual([1, 8, 10]);
    const blocks = restSteps.filter((s) => s.seg === 'b0');
    expect(blocks).toHaveLength(2);
    expect(blocks.every((s) => s.kind === 'block')).toBe(true);
  });

  it('keeps guided lessons focused and bite-sized (~10-20 steps)', () => {
    for (const id of ['learn-s0-lm', 'learn-s0', 'learn-low', 'learn-high', 'learn-a0', 'learn-enharmonic']) {
      const steps = level(id).plan!(ctx());
      expect(steps.length).toBeGreaterThanOrEqual(8);
      expect(steps.length).toBeLessThanOrEqual(20);
    }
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

  it('clinic plans target weak, overdue, slow, zone, string, polish, and trouble-note stats', () => {
    const weak = reviewCell(newCell(tuning.id, 1, 3, tuning.strings[1] + 3), 20, false, 4000);
    const cells: Record<string, Cell> = { [weak.key]: weak };
    for (let f = 1; f <= 6; f++) {
      let c = newCell(tuning.id, 2, f, tuning.strings[2] + f);
      for (let i = 0; i < 8; i++) c = reviewCell(c, 98, true, 600);
      cells[c.key] = c;
    }

    const focusSteps = level('focus').plan!(ctx(cells));
    expect(focusSteps.some((s) => s.position.string === 1 && s.position.fret === 3)).toBe(true);

    for (const cid of [
      'clinic-overdue',
      'clinic-speed',
      'clinic-zone',
      'clinic-string',
      'clinic-polish',
      'clinic-trouble-note',
    ]) {
      const lv = level(cid);
      expect(lv.group).toBe('clinic');
      expect(isUnlocked(lv, {}, LEVELS)).toBe(true);
      const steps = lv.plan!(ctx(cells));
      expect(steps.length).toBeGreaterThanOrEqual(6);
    }
  });

  it('organizes all 3 groups (LESSONS, TRIALS, CLINIC) with stage headers & Gate Trial unlocks', () => {
    const lessons = LEVELS.filter((l) => l.group === 'lessons');
    const trials = LEVELS.filter((l) => l.group === 'trials');
    const clinics = LEVELS.filter((l) => l.group === 'clinic');

    expect(lessons[0].id).toBe('primer');
    expect(lessons.some((l) => l.stage?.startsWith('Stage 1'))).toBe(true);
    expect(lessons.some((l) => l.stage?.startsWith('Stage 6'))).toBe(true);
    expect(trials.some((l) => l.id === 'major-triad')).toBe(true);
    expect(clinics).toHaveLength(7);

    // Stage 1 is unlocked immediately; Stage 2 unlocks when Whole-Neck Naturals Trial passes
    expect(isUnlocked(level('learn-s0-lm'), {}, LEVELS)).toBe(true);
    expect(isUnlocked(level('learn-octaves'), {}, LEVELS)).toBe(false);
    expect(isUnlocked(level('learn-octaves'), { 'learn-neck': { passed: true } }, LEVELS)).toBe(true);
  });

  it('provides musical degree metadata & prompts for triad and arpeggio trials', () => {
    const item = level('major-triad').make!('sharp');
    expect(item.steps).toHaveLength(3);
    expect(item.steps.map((s) => s.degree)).toEqual(['Root', 'Major 3rd', '5th']);
    expect(item.steps.map((s) => s.patternIdx)).toEqual([0, 1, 2]);
    expect(item.steps.every((s) => s.patternLen === 3)).toBe(true);
  });

  it('expands curriculum cleanly for 5-string bass and 6-string bass/guitar', () => {
    const l5 = getLevels(5);
    const l6 = getLevels(6);
    expect(l5.some((l) => l.id === 'learn-s4')).toBe(true);
    expect(l5.some((l) => l.id === 'learn-a4')).toBe(true);
    expect(l5.some((l) => l.id === 'learn-s5')).toBe(false);
    expect(l6.some((l) => l.id === 'learn-s5')).toBe(true);
    expect(l6.some((l) => l.id === 'learn-a5')).toBe(true);

    const gtr = getTuning('guitar-standard');
    const gtrCtx: PlanCtx = { tuning: gtr, cells: {}, acc: 'sharp', now: Date.now() };
    const neckSteps = l6.find((l) => l.id === 'learn-neck')!.plan!(gtrCtx);
    const allStringsUsed = new Set(neckSteps.map((s) => s.position.string));
    expect(allStringsUsed.size).toBeGreaterThanOrEqual(4);

    for (const lv of l6.filter((l) => l.group === 'lessons' && l.kind === 'lesson')) {
      expect(lv.relaxedTiming).toBe(true);
    }
  });

  it('builds playable 0..12 fret LESSONS across all 8 instrument tunings', () => {
    const newIds = [
      'learn-c-major',
      'learn-a-minor',
      'learn-a-min-pent',
      'learn-c-maj-pent',
      'learn-a-blues',
      'learn-triads-cfga',
      'learn-triads-gam',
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
        expect(lv!.group).toBe('lessons');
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
    }
  });

  it('builds whole-neck same-note TRIALS covering every position on every tuning', () => {
    for (const t of TUNINGS) {
      const levels = getLevels(t.strings.length);
      const tCtx: PlanCtx = { tuning: t, cells: {}, acc: 'sharp', now: Date.now() };
      for (const id of ['every-pos-natural', 'every-pos-all'] as const) {
        const lv = levels.find((l) => l.id === id);
        expect(lv, `${id} missing for ${t.id}`).toBeDefined();
        expect(lv!.group).toBe('trials');
        const steps = lv!.plan!(tCtx);
        expect(steps.length).toBeGreaterThan(t.strings.length);

        const bySeg = new Map<string, typeof steps>();
        for (const s of steps) {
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

  it('requires true 2-step Root -> Octave pairs with strictOctave across all tunings', () => {
    for (const t of TUNINGS) {
      const levels = getLevels(t.strings.length);
      const tCtx: PlanCtx = { tuning: t, cells: {}, acc: 'sharp', now: Date.now() };
      const octTrial = levels.find((l) => l.id === 'octave');
      expect(octTrial).toBeDefined();
      const steps = octTrial!.plan!(tCtx);
      expect(steps).toHaveLength(12);
      for (let i = 0; i < steps.length; i += 2) {
        expect(steps[i].patternIdx).toBe(0);
        expect(steps[i + 1].patternIdx).toBe(1);
        expect(steps[i].patternLen).toBe(2);
        expect(steps[i + 1].patternLen).toBe(2);
        expect(steps[i].degree).toBe('Root');
        expect(steps[i + 1].degree).toBe('Octave');
        expect(steps[i].strictOctave).toBe(true);
        expect(steps[i + 1].strictOctave).toBe(true);
        expect(steps[i + 1].midi - steps[i].midi).toBe(12);
      }
    }
  });

  it('requires 2-step Root -> Interval jump pairs in Fifths, 3rds, and 7ths trials', () => {
    for (const id of ['fifth', 'trial-thirds', 'trial-sevenths'] as const) {
      const lv = level(id);
      const item = lv.make!('sharp');
      expect(item.steps).toHaveLength(2);
      expect(item.steps[0].degree).toBe('Root');
      expect(item.steps[0].patternIdx).toBe(0);
      expect(item.steps[1].patternIdx).toBe(1);
      expect(item.steps[0].patternLen).toBe(2);
      expect(item.steps[1].patternLen).toBe(2);
    }
  });

  it('orders Stage 4 as full Major pattern -> Major intervals -> full Minor pattern -> Minor/7th intervals', () => {
    const stage4Lessons = LEVELS.filter(
      (l) => l.group === 'lessons' && l.stage === 'Stage 4 · Essential Intervals',
    );
    expect(stage4Lessons.map((l) => l.id)).toEqual([
      'primer-intervals',
      'learn-maj-pattern',
      'learn-int-maj3',
      'learn-int-5th',
      'learn-min-pattern',
      'learn-int-min3',
      'learn-int-7th',
    ]);
    expect(stage4Lessons[0]?.kind).toBe('primer');
    expect(stage4Lessons[0]?.requires).toBe('learn-all');

    const gateTrial = level('learn-all');
    const prog = { 'learn-all': { passed: true } };
    expect(isUnlocked(stage4Lessons[0], prog, LEVELS)).toBe(true);
    const unlockedRec = resolveNextLevel(gateTrial, LEVELS, prog, false);
    expect(unlockedRec?.level.id).toBe('primer-intervals');

    const afterPrimerRec = resolveNextLevel(stage4Lessons[0], LEVELS, prog, false);
    expect(afterPrimerRec?.level.id).toBe('learn-maj-pattern');
  });

  it('builds 24-step any-string ascending 4-note chord arpeggio lessons (2 chords x 3 runs) across all 8 tunings', () => {
    const chordSpecs = [
      { id: 'learn-maj-pattern', expectedOffsets: [0, 4, 7, 12] },
      { id: 'learn-min-pattern', expectedOffsets: [0, 3, 7, 12] },
    ] as const;

    for (const t of TUNINGS) {
      const levels = getLevels(t.strings.length);
      const tCtx: PlanCtx = { tuning: t, cells: {}, acc: 'sharp', now: Date.now() };
      for (const { id, expectedOffsets } of chordSpecs) {
        const lv = levels.find((l) => l.id === id)!;
        expect(lv, `${id} missing for ${t.id}`).toBeDefined();
        const steps = lv.plan!(tCtx);
        expect(steps).toHaveLength(24);

        const expectedKinds: ('intro' | 'mix' | 'final')[] = [
          'intro',
          'mix',
          'final',
          'intro',
          'mix',
          'final',
        ];
        for (let run = 0; run < 6; run++) {
          const expectedKind = expectedKinds[run];
          const rootStep = steps[run * 4];
          for (let deg = 0; deg < 4; deg++) {
            const st = steps[run * 4 + deg];
            expect(st.kind).toBe(expectedKind);
            expect(st.patternIdx).toBe(deg);
            expect(st.patternLen).toBe(4);
            expect(st.strictOctave).toBe(false);
            expect(st.anyString).toBe(true);
            expect(st.flowInPattern).toBe(true);
            expect(st.octaveAboveRoot).toBe(deg === 3);
            expect(st.itemTitle).toBe(rootStep.itemTitle);
            expect(st.position.fret).toBeGreaterThanOrEqual(0);
            expect(st.position.fret).toBeLessThanOrEqual(12);
            expect(st.midi - rootStep.midi).toBe(expectedOffsets[deg]);
            if (deg > 0 && expectedKind !== 'final') {
              expect(st.shapeHint?.trim().length).toBeGreaterThan(0);
            }
          }
        }
        // First 3 runs stay on Chord 1, next 3 runs switch to Chord 2
        expect(steps[0].itemTitle).toBe(steps[4].itemTitle);
        expect(steps[4].itemTitle).toBe(steps[8].itemTitle);
        expect(steps[12].itemTitle).toBe(steps[16].itemTitle);
        expect(steps[16].itemTitle).toBe(steps[20].itemTitle);
        expect(steps[0].itemTitle).not.toBe(steps[12].itemTitle);
      }
    }
  });

  it('builds 12-step any-string Root -> Interval lessons staying on each root across intro -> mix before final', () => {
    const specs = [
      { id: 'learn-int-5th', expectedDeltas: [7] },
      { id: 'learn-int-maj3', expectedDeltas: [4] },
      { id: 'learn-int-min3', expectedDeltas: [3] },
      { id: 'learn-int-7th', expectedDeltas: [10, 11] },
    ] as const;

    for (const t of TUNINGS) {
      const levels = getLevels(t.strings.length);
      const tCtx: PlanCtx = { tuning: t, cells: {}, acc: 'sharp', now: Date.now() };
      for (const { id, expectedDeltas } of specs) {
        const lv = levels.find((l) => l.id === id)!;
        expect(lv, `${id} missing for ${t.id}`).toBeDefined();
        const steps = lv.plan!(tCtx);
        expect(steps).toHaveLength(12);

        const expectedKinds: ('intro' | 'mix' | 'final')[] = [
          'intro',
          'mix',
          'intro',
          'mix',
          'final',
          'final',
        ];
        const seenDeltas = new Set<number>();
        for (let pair = 0; pair < 6; pair++) {
          const r = steps[pair * 2];
          const target = steps[pair * 2 + 1];
          const expectedKind = expectedKinds[pair];

          expect(r.kind).toBe(expectedKind);
          expect(target.kind).toBe(expectedKind);
          expect(r.patternIdx).toBe(0);
          expect(target.patternIdx).toBe(1);
          expect(r.patternLen).toBe(2);
          expect(target.patternLen).toBe(2);
          expect(r.strictOctave).toBe(false);
          expect(target.strictOctave).toBe(false);
          expect(r.anyString).toBe(true);
          expect(target.anyString).toBe(true);
          expect(r.position.fret).toBeGreaterThanOrEqual(0);
          expect(r.position.fret).toBeLessThanOrEqual(12);
          expect(target.position.fret).toBeGreaterThanOrEqual(0);
          expect(target.position.fret).toBeLessThanOrEqual(12);

          if (expectedKind !== 'final') {
            expect(target.shapeHint?.trim().length).toBeGreaterThan(0);
          }

          const delta = target.midi - r.midi;
          expect(expectedDeltas).toContain(delta);
          seenDeltas.add(delta);
        }

        for (const d of expectedDeltas) {
          expect(seenDeltas.has(d), `${id} on ${t.id} missing delta ${d}`).toBe(true);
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
