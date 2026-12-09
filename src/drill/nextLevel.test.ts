import { describe, expect, it } from 'vitest';
import { getLevels } from './levels';
import { resolveNextLevel, summarizeLevelStats } from './nextLevel';
import type { AttemptResult } from './scoring';

function mockAttempt(overrides: Partial<AttemptResult> = {}): AttemptResult {
  return {
    pass: true,
    score: 90,
    pitch: 95,
    timing: 90,
    cleanliness: 85,
    detectedMidi: 36,
    centsErr: 4,
    reactionMs: 800,
    pitchClassOk: true,
    octaveOk: true,
    feedback: [],
    ...overrides,
  };
}

describe('summarizeLevelStats', () => {
  it('computes accuracy, score, pitch/cleanliness, reaction time, and |centsErr|', () => {
    const scored: AttemptResult[] = [
      mockAttempt({ pass: true, score: 92, pitch: 96, cleanliness: 88, reactionMs: 600, centsErr: -6 }),
      mockAttempt({ pass: true, score: 84, pitch: 88, cleanliness: 80, reactionMs: 1000, centsErr: 10 }),
      mockAttempt({
        pass: false,
        score: 20,
        pitch: 0,
        cleanliness: 40,
        detectedMidi: null,
        centsErr: null,
        reactionMs: 5000,
        pitchClassOk: false,
        octaveOk: false,
      }),
    ];
    const summary = summarizeLevelStats(scored, { rate: 0.75, passed: false, threshold: 0.8 });
    expect(summary.total).toBe(3);
    expect(summary.correct).toBe(2);
    expect(summary.accuracyPct).toBe(67);
    expect(summary.finalCheckPct).toBe(75);
    expect(summary.thresholdPct).toBe(80);
    expect(summary.avgScore).toBe(65);
    expect(summary.avgPitch).toBe(61);
    expect(summary.avgClean).toBe(69);
    expect(summary.avgReactionMs).toBe(800);
    expect(summary.avgAbsCents).toBe(8);
  });

  it('handles empty scored lists (e.g. primer)', () => {
    const summary = summarizeLevelStats([], { rate: 1, passed: true, threshold: 0.5 });
    expect(summary.total).toBe(0);
    expect(summary.accuracyPct).toBe(100);
    expect(summary.avgScore).toBe(100);
    expect(summary.avgReactionMs).toBeNull();
    expect(summary.avgAbsCents).toBeNull();
  });
});

describe('resolveNextLevel', () => {
  const levels = getLevels(4);
  const byId = (id: string) => levels.find((l) => l.id === id)!;

  it('advances from primer to the first Stage 1 lesson', () => {
    const rec = resolveNextLevel(byId('primer'), levels, { primer: { passed: true } }, false);
    expect(rec?.level.id).toBe('learn-s0-lm');
    expect(rec?.kind).toBe('next-level');
  });

  it('advances within Stage 1 from landmarks to all-naturals', () => {
    const rec = resolveNextLevel(byId('learn-s0-lm'), levels, { 'learn-s0-lm': { passed: true } }, false);
    expect(rec?.level.id).toBe('learn-s0');
    expect(rec?.kind).toBe('next-level');
  });

  it('guides from last Stage 1 lesson to the Stage 1->2 gate trial in Guided mode', () => {
    const rec = resolveNextLevel(byId('learn-s3'), levels, { 'learn-s3': { passed: true } }, false);
    expect(rec?.level.id).toBe('learn-neck');
    expect(rec?.kind).toBe('gate-trial');
    expect(rec?.unlockedStageName).toContain('Stage 2');
  });

  it('advances directly from last Stage 1 lesson to Stage 2 in Free mode', () => {
    const rec = resolveNextLevel(byId('learn-s3'), levels, { 'learn-s3': { passed: true } }, true);
    expect(rec?.level.id).toBe('learn-octaves');
    expect(rec?.kind).toBe('new-stage');
  });

  it('celebrates Stage 2 unlock when passing Whole-Neck Naturals Trial', () => {
    const rec = resolveNextLevel(byId('learn-neck'), levels, { 'learn-neck': { passed: true } }, false);
    expect(rec?.level.id).toBe('learn-octaves');
    expect(rec?.level.group).toBe('lessons');
    expect(rec?.kind).toBe('stage-unlocked');
  });

  it('advances sequentially on non-gate trials', () => {
    const rec = resolveNextLevel(byId('trial-s1-lower'), levels, { 'trial-s1-lower': { passed: true } }, false);
    expect(rec?.level.id).toBe('trial-s1-upper');
    expect(rec?.level.group).toBe('trials');
    expect(rec?.kind).toBe('next-level');
  });

  it('suggests an unlocked Stage 6 trial after the final lesson', () => {
    const progress: Record<string, { passed: boolean }> = {
      'learn-neck': { passed: true },
      octave: { passed: true },
      'learn-all': { passed: true },
      'trial-thirds': { passed: true },
      'minor-scale': { passed: true },
      'learn-modes': { passed: true },
    };
    const rec = resolveNextLevel(byId('learn-modes'), levels, progress, false);
    expect(rec?.kind).toBe('stage-trial');
    expect(rec?.level.group).toBe('trials');
    expect(rec?.level.stage).toContain('Stage 6');
  });

  it('wraps from the last clinic back to the first clinic', () => {
    const rec = resolveNextLevel(byId('clinic-trouble-note'), levels, {}, false);
    expect(rec?.level.id).toBe('focus');
    expect(rec?.level.group).toBe('clinic');
    expect(rec?.kind).toBe('next-level');
  });

  it('returns null at the end of the trial track', () => {
    const rec = resolveNextLevel(byId('trial-boss'), levels, { 'trial-boss': { passed: true } }, false);
    expect(rec).toBeNull();
  });
});
