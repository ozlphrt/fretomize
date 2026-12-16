import { describe, expect, it } from 'vitest';
import { TUNINGS } from '../music/fretboard';
import { getLevels } from './levels';
import { buildCoachBoardPositions, getLessonCoaching } from './lessonCoaching';

describe('lessonCoaching decks (Stages 4, 5 & 6)', () => {
  const levels = getLevels(4);
  const targetStages = new Set([
    'Stage 4 · Essential Intervals',
    'Stage 5 · Core Scales',
    'Stage 6 · Chords & Modes',
  ]);
  const stage456Lessons = levels.filter(
    (l) => l.group === 'lessons' && l.kind === 'lesson' && l.stage && targetStages.has(l.stage),
  );

  it('provides a coaching deck with 4+ slides for every Stage 4, 5 & 6 lesson', () => {
    expect(stage456Lessons).toHaveLength(18);
    for (const lv of stage456Lessons) {
      const deck = getLessonCoaching(lv.id);
      expect(deck, `Missing coaching deck for ${lv.id}`).not.toBeNull();
      expect(deck!.slides.length).toBeGreaterThanOrEqual(4);
      for (const slide of deck!.slides) {
        expect(slide.title.trim().length).toBeGreaterThan(0);
        expect(slide.diagram.formulaSteps.length).toBeGreaterThanOrEqual(2);
        expect(slide.primarySemis.length).toBeGreaterThan(0);
        expect(slide.audioSemis.length).toBeGreaterThan(0);
        expect(slide.points.length).toBeGreaterThanOrEqual(2);
        const script = slide.spoken('G', 'E', 3);
        expect(script.trim().length).toBeGreaterThan(20);
        expect(script).not.toMatch(/(?<!the\s)\bA string\b/);
      }
    }
  });

  it('builds valid 0..12 fretboard positions for all coaching slides across all 8 tunings', () => {
    for (const t of TUNINGS) {
      for (const lv of stage456Lessons) {
        const deck = getLessonCoaching(lv.id)!;
        for (const slide of deck.slides) {
          const data = buildCoachBoardPositions(t, slide.defaultRootPc, slide);
          expect(data.highlight.length).toBeGreaterThan(0);
          expect(data.audioPositions).toHaveLength(slide.audioSemis.length);
          expect(data.audioMidis).toHaveLength(slide.audioSemis.length);
          for (const p of data.highlight) {
            expect(p.string).toBeGreaterThanOrEqual(0);
            expect(p.string).toBeLessThan(t.strings.length);
            expect(p.fret).toBeGreaterThanOrEqual(0);
            expect(p.fret).toBeLessThanOrEqual(12);
            expect(data.colorAt(p)).toBeTruthy();
          }
        }
      }
    }
  });
});
