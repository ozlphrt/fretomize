import { describe, expect, it } from 'vitest';
import { getTuning } from '../music/fretboard';
import { getLevels } from './levels';
import {
  buildPlacementPlan,
  buildStageProbes,
  createPlacementStepper,
  nextPlacementStep,
  stagePassed,
  type PlacementAnswer,
  type PlacementPrompt,
  type PlacementStage,
} from './placement';

function makeAns(
  prompt: PlacementPrompt,
  { pass = true, skipped = false, reactionMs = 1100, centsErr = 3 }: Partial<PlacementAnswer> = {},
): PlacementAnswer {
  return {
    prompt,
    pass,
    skipped,
    reactionMs,
    score: pass ? 92 : 0,
    centsErr: pass ? centsErr : null,
    detectedMidi: pass ? (prompt.targetMidi ?? 40) : null,
  };
}

describe('placement probes & staircase engine', () => {
  it('builds 3 valid probes per stage across 4/5-string bass and 6-string guitar', () => {
    for (const tid of ['bass4-standard', 'bass5-standard', 'guitar-standard']) {
      const tuning = getTuning(tid);
      for (const s of [1, 2, 3, 4, 5, 6] as PlacementStage[]) {
        const probes = buildStageProbes(s, tuning, 'sharp');
        expect(probes).toHaveLength(3);
        for (const p of probes) {
          expect(p.stage).toBe(s);
          expect(p.targetPc).toBeGreaterThanOrEqual(0);
          expect(p.targetPc).toBeLessThan(12);
          if (p.position) {
            expect(p.position.string).toBeGreaterThanOrEqual(0);
            expect(p.position.string).toBeLessThan(tuning.strings.length);
            expect(p.position.fret).toBeGreaterThanOrEqual(0);
            expect(p.position.fret).toBeLessThanOrEqual(12);
          }
        }
      }
    }
  });

  it('rejects a stage when median reaction exceeds fluency threshold', () => {
    const tuning = getTuning('bass4-standard');
    const probes = buildStageProbes(1, tuning);
    const slowAnswers = probes.map((p) => makeAns(p, { pass: true, reactionMs: 4200 }));
    expect(stagePassed(slowAnswers)).toBe(false);

    const fastAnswers = probes.map((p) => makeAns(p, { pass: true, reactionMs: 1800 }));
    expect(stagePassed(fastAnswers)).toBe(true);
  });

  it('early-stops a stage after 2 misses/skips and ends beginner test cleanly', () => {
    const tuning = getTuning('bass4-standard');
    let st = createPlacementStepper('beginner');
    expect(st.currentStage).toBe(1);

    // Stage 1: 2 skips -> early stop after only 2 prompts!
    const s1 = buildStageProbes(1, tuning);
    st = nextPlacementStep(st, makeAns(s1[0], { pass: false, skipped: true, reactionMs: 2000 }));
    expect(st.done).toBe(false);
    expect(st.promptIndex).toBe(1);
    st = nextPlacementStep(st, makeAns(s1[1], { pass: false, skipped: true, reactionMs: 2500 }));
    expect(st.done).toBe(true);
    expect(st.allAnswers).toHaveLength(2);

    const plan = buildPlacementPlan(st.allAnswers, tuning.id, tuning);
    expect(plan.placedStage).toBe(1);
    expect(plan.highestPassedStage).toBe(0);
    expect(plan.unlockedGates).toEqual([]);
    expect(plan.recommendedLessonId).toBe('primer');
    expect(plan.nextGateId).toBe('learn-neck');
  });

  it('credits skipped lower stages on jump-in and unlocks Stages 1..3 when Stage 3 fails', () => {
    const tuning = getTuning('bass4-standard');
    let st = createPlacementStepper('intermediate'); // starts at Stage 2
    expect(st.currentStage).toBe(2);

    // Pass Stage 2 fluently
    const s2 = buildStageProbes(2, tuning);
    st = nextPlacementStep(st, makeAns(s2[0], { pass: true, reactionMs: 1300 }));
    st = nextPlacementStep(st, makeAns(s2[1], { pass: true, reactionMs: 1500 }));
    st = nextPlacementStep(st, makeAns(s2[2], { pass: true, reactionMs: 1600 }));
    expect(st.done).toBe(false);
    expect(st.currentStage).toBe(3);

    // Fail Stage 3 with 2 misses
    const s3 = buildStageProbes(3, tuning);
    st = nextPlacementStep(st, makeAns(s3[0], { pass: true, reactionMs: 2100 }));
    st = nextPlacementStep(st, makeAns(s3[1], { pass: false, skipped: true, reactionMs: 3000 }));
    st = nextPlacementStep(st, makeAns(s3[2], { pass: false, skipped: true, reactionMs: 3200 }));
    expect(st.done).toBe(true);

    const plan = buildPlacementPlan(st.allAnswers, tuning.id, tuning);
    expect(plan.highestPassedStage).toBe(2);
    expect(plan.placedStage).toBe(3);
    expect(plan.unlockedGates).toEqual(['learn-neck', 'octave']);
    expect(plan.stageScores[0].status).toBe('credited');
    expect(plan.stageScores[1].status).toBe('passed');
    expect(plan.stageScores[2].status).toBe('current');
    expect(plan.recommendedLessonId).toBe('learn-enharmonic');
    expect(plan.nextGateId).toBe('learn-all');

    const ids = new Set(getLevels(tuning.strings.length).map((l) => l.id));
    expect(ids.has(plan.recommendedLessonId)).toBe(true);
    expect(ids.has(plan.recommendedClinicId)).toBe(true);
    expect(ids.has(plan.nextGateId)).toBe(true);
    for (const g of plan.unlockedGates) expect(ids.has(g)).toBe(true);
  });

  it('steps down once if initial intermediate jump-in fails Stage 2', () => {
    const tuning = getTuning('guitar-standard');
    let st = createPlacementStepper('intermediate');
    const s2 = buildStageProbes(2, tuning);
    st = nextPlacementStep(st, makeAns(s2[0], { pass: false, skipped: true, reactionMs: 2500 }));
    st = nextPlacementStep(st, makeAns(s2[1], { pass: false, skipped: true, reactionMs: 2500 }));
    expect(st.done).toBe(false);
    expect(st.currentStage).toBe(1);

    const s1 = buildStageProbes(1, tuning);
    for (const p of s1) {
      st = nextPlacementStep(st, makeAns(p, { pass: true, reactionMs: 1200 }));
    }
    expect(st.done).toBe(true);
    const plan = buildPlacementPlan(st.allAnswers, tuning.id, tuning);
    expect(plan.highestPassedStage).toBe(1);
    expect(plan.placedStage).toBe(2);
    expect(plan.unlockedGates).toEqual(['learn-neck']);
  });
});
