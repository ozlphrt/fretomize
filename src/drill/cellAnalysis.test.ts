import { describe, expect, it } from 'vitest';
import { cellKey, type Cell } from './cells';
import { analyzePosition } from './cellAnalysis';
import { getTuning, type Position } from '../music/fretboard';
import type { AttemptRow } from '../store/db';

const BASS = getTuning('bass4-standard');
const GUITAR = getTuning('guitar-standard');
const NOW = 1_700_000_000_000;

function makeAttempt(overrides: Partial<AttemptRow> = {}): AttemptRow {
  return {
    ts: NOW - 60_000,
    targetPc: 9, // A
    tuningId: BASS.id,
    string: 3,
    fret: 2,
    detectedMidi: 45,
    centsErr: 2,
    reactionMs: 1100,
    cleanliness: 92,
    score: 90,
    pass: true,
    ...overrides,
  };
}

function makeCell(pos: Position, tuningId: string, overrides: Partial<Cell> = {}): Cell {
  return {
    pc: pos.midi % 12,
    key: cellKey(tuningId, pos.string, pos.fret),
    tuningId,
    string: pos.string,
    fret: pos.fret,
    midi: pos.midi,
    attempts: 4,
    passes: 3,
    recent: [1, 0, 1, 1],
    avgScore: 80,
    avgMs: 1200,
    ease: 2.5,
    intervalDays: 2,
    due: NOW + 86_400_000 * 2,
    reps: 4,
    lastSeen: NOW - 60_000,
    ...overrides,
  };
}

describe('analyzePosition', () => {
  it('returns clean uncharted diagnostics for an unplayed position', () => {
    const pos: Position = { string: 3, fret: 1, midi: 44 }; // G string fret 1 (G#/Ab)
    const res = analyzePosition({
      position: pos,
      tuning: BASS,
      cells: {},
      attempts: [],
      accidental: 'flat',
      now: NOW,
    });

    expect(res.noteLabel).toBe('Ab');
    expect(res.noteOctave).toBe('Ab2');
    expect(res.stringLabel).toBe('G');
    expect(res.zoneLabel).toBe('Low Neck (1–4)');
    expect(res.status).toBe('new');
    expect(res.dueStatus).toBe('new');
    expect(res.dueLabel).toBe('Not started');
    expect(res.totalAttempts).toBe(0);
    expect(res.recentAccPct).toBeNull();
    expect(res.avgMs).toBeNull();
    expect(res.meanCents).toBeNull();
    expect(res.mistakes).toHaveLength(0);
    expect(res.tone).toBe('neutral');
    expect(res.verdictHeadline).toContain('Uncharted');
    expect(res.siblings.length).toBeGreaterThanOrEqual(4);
    expect(res.siblings.filter((s) => s.isCurrent)).toHaveLength(1);
  });

  it('clusters repeated wrong-fret slips and diagnoses the trouble direction', () => {
    const pos: Position = { string: 3, fret: 2, midi: 45 }; // A2 on G str
    const cell = makeCell(pos, BASS.id, {
      attempts: 5,
      passes: 2,
      recent: [1, 0, 0, 1, 0],
      avgScore: 58,
      avgMs: 1450,
    });
    const attempts: AttemptRow[] = [
      makeAttempt({ ts: NOW - 5000, pass: true, score: 92, reactionMs: 950, centsErr: 3 }),
      makeAttempt({ ts: NOW - 4000, pass: false, detectedMidi: 46, score: 30, reactionMs: 1600, centsErr: 8 }), // A# +1 fret
      makeAttempt({ ts: NOW - 3000, pass: false, detectedMidi: 46, score: 25, reactionMs: 1500, centsErr: 6 }), // A# +1 fret
      makeAttempt({ ts: NOW - 2000, pass: true, score: 88, reactionMs: 1100, centsErr: 1 }),
      makeAttempt({ ts: NOW - 1000, pass: false, detectedMidi: null, score: 0, reactionMs: 5000, centsErr: null }),
    ];

    const res = analyzePosition({
      position: pos,
      tuning: BASS,
      cells: { [cell.key]: cell },
      attempts,
      accidental: 'sharp',
      now: NOW,
    });

    expect(res.totalAttempts).toBe(5);
    expect(res.totalPasses).toBe(2);
    expect(res.allTimeAccPct).toBe(40);
    expect(res.recentAccPct).toBe(40);
    expect(res.fastestMs).toBe(950);
    expect(res.mistakes[0]).toEqual({
      kind: 'wrong-note',
      label: 'A# (+1 fret)',
      count: 2,
      semitoneDiff: 1,
    });
    expect(res.mistakes[1].kind).toBe('timeout');
    expect(res.tone).toBe('bad');
    expect(res.verdictHeadline).toContain('A# (+1 fret)');
    expect(res.coachTip).toContain('reaching too high');
  });

  it('diagnoses right-pitch execution misses when cleanliness or hinting causes fails', () => {
    const pos: Position = { string: 2, fret: 5, midi: 43 }; // G2 on D str
    const cell = makeCell(pos, BASS.id, {
      attempts: 4,
      passes: 2,
      recent: [1, 0, 0, 1],
    });
    const attempts: AttemptRow[] = [
      makeAttempt({ targetPc: 7, string: 2, fret: 5, detectedMidi: 43, cleanliness: 52, pass: false, score: 62 }),
      makeAttempt({ targetPc: 7, string: 2, fret: 5, detectedMidi: 43, cleanliness: 58, pass: false, score: 64 }),
      makeAttempt({ targetPc: 7, string: 2, fret: 5, detectedMidi: 43, cleanliness: 88, pass: true, score: 86 }),
      makeAttempt({ targetPc: 7, string: 2, fret: 5, detectedMidi: 43, cleanliness: 90, pass: true, score: 90 }),
    ];

    const res = analyzePosition({
      position: pos,
      tuning: BASS,
      cells: { [cell.key]: cell },
      attempts,
      accidental: 'sharp',
      now: NOW,
    });

    expect(res.mistakes[0]).toEqual({
      kind: 'wrong-note',
      label: 'Right note (slow / unclean / hinted)',
      count: 2,
      semitoneDiff: 0,
    });
    expect(res.tone).toBe('bad');
    expect(res.verdictHeadline).toContain('Right pitch');
    expect(res.coachTip).toContain('cleanly mute');
  });

  it('surfaces sharp intonation bias and faster recent speed deltas accurately', () => {
    const pos: Position = { string: 1, fret: 7, midi: 40 }; // E2 on A str
    const cell = makeCell(pos, BASS.id, {
      attempts: 6,
      passes: 6,
      recent: [1, 1, 1, 1, 1, 1],
      avgScore: 86,
      avgMs: 1100,
    });
    const attempts: AttemptRow[] = [
      makeAttempt({ ts: NOW - 6000, targetPc: 4, string: 1, fret: 7, detectedMidi: 40, reactionMs: 1600, centsErr: 14 }),
      makeAttempt({ ts: NOW - 5000, targetPc: 4, string: 1, fret: 7, detectedMidi: 40, reactionMs: 1500, centsErr: 12 }),
      makeAttempt({ ts: NOW - 4000, targetPc: 4, string: 1, fret: 7, detectedMidi: 40, reactionMs: 1400, centsErr: 15 }),
      makeAttempt({ ts: NOW - 3000, targetPc: 4, string: 1, fret: 7, detectedMidi: 40, reactionMs: 1000, centsErr: 11 }),
      makeAttempt({ ts: NOW - 2000, targetPc: 4, string: 1, fret: 7, detectedMidi: 40, reactionMs: 950, centsErr: 13 }),
      makeAttempt({ ts: NOW - 1000, targetPc: 4, string: 1, fret: 7, detectedMidi: 40, reactionMs: 900, centsErr: 13 }),
    ];

    const res = analyzePosition({
      position: pos,
      tuning: BASS,
      cells: { [cell.key]: cell },
      attempts,
      accidental: 'sharp',
      now: NOW,
    });

    expect(res.meanCents).toBeCloseTo(13, 1);
    expect(res.speedDeltaMs).toBeLessThan(-400);
    expect(res.tone).toBe('mid');
    expect(res.verdictHeadline).toContain('pulls sharp');
  });

  it('distinguishes LOW E vs HIGH e labels and sibling stats on 6-string guitar', () => {
    const lowE: Position = { string: 0, fret: 12, midi: 52 };
    const highE: Position = { string: 5, fret: 0, midi: 64 };
    const highCell = makeCell(highE, GUITAR.id, {
      attempts: 10,
      passes: 10,
      recent: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      intervalDays: 14,
      due: NOW + 10 * 86_400_000,
      avgMs: 720,
    });

    const res = analyzePosition({
      position: lowE,
      tuning: GUITAR,
      cells: { [highCell.key]: highCell },
      attempts: [],
      accidental: 'sharp',
      now: NOW,
    });

    expect(res.stringLabel).toBe('LOW E');
    expect(res.zoneLabel).toBe('High Neck (9–12)');
    expect(res.landmarkHint).toContain('12th fret');
    const highSib = res.siblings.find((s) => s.position.string === 5 && s.position.fret === 0);
    expect(highSib).toBeDefined();
    expect(highSib?.stringLabel).toBe('HIGH e');
    expect(highSib?.status).toBe('mastered');
    expect(highSib?.recentAccPct).toBe(100);
  });

  it('rounds float detectedMidi slips, excludes wrong-note cents pollution, and ignores <120ms glitches', () => {
    const pos: Position = { string: 0, fret: 5, midi: 33 }; // A1 on E str
    const cell = makeCell(pos, BASS.id, {
      attempts: 5,
      passes: 3,
      recent: [1, 0, 0, 1, 1],
      avgMs: 1300,
    });
    const attempts: AttemptRow[] = [
      makeAttempt({ ts: NOW - 5000, targetPc: 9, string: 0, fret: 5, detectedMidi: 33.04, centsErr: 4, reactionMs: 1200, cleanliness: 90, pass: true }),
      makeAttempt({ ts: NOW - 4000, targetPc: 9, string: 0, fret: 5, detectedMidi: 31.107, centsErr: -189, reactionMs: 1600, cleanliness: 65, score: 20, pass: false }),
      makeAttempt({ ts: NOW - 3000, targetPc: 9, string: 0, fret: 5, detectedMidi: 30.92, centsErr: -208, reactionMs: 1500, cleanliness: 70, score: 25, pass: false }),
      makeAttempt({ ts: NOW - 2000, targetPc: 9, string: 0, fret: 5, detectedMidi: 33, centsErr: 4, reactionMs: 10, cleanliness: 88, pass: true }), // <120ms glitch
      makeAttempt({ ts: NOW - 1000, targetPc: 9, string: 0, fret: 5, detectedMidi: 33, centsErr: 4, reactionMs: 1100, cleanliness: 92, pass: true }),
    ];

    const res = analyzePosition({
      position: pos,
      tuning: BASS,
      cells: { [cell.key]: cell },
      attempts,
      accidental: 'sharp',
      now: NOW,
    });

    // Both 31.107 and 30.92 round to midi 31 (G, -2 frets)
    expect(res.mistakes[0]).toEqual({
      kind: 'wrong-note',
      label: 'G (-2 frets)',
      count: 2,
      semitoneDiff: -2,
    });
    // Wrong-note -189c/-208c must NOT pollute Intonation
    expect(res.meanCents).toBeCloseTo(4, 1);
    expect(res.absCents).toBeCloseTo(4, 1);
    // 10ms reaction glitch must NOT become fastestMs when realistic >=120ms hits exist
    expect(res.fastestMs).toBe(1100);
  });

  it('computes general note score, letter grade, breakdown, and summary scorecard', () => {
    const unplayed = analyzePosition({
      position: { string: 1, fret: 3, midi: 36 },
      tuning: BASS,
      cells: {},
      attempts: [],
      accidental: 'sharp',
      now: NOW,
    });
    expect(unplayed.overallScore).toBeNull();
    expect(unplayed.grade).toBe('NEW');
    expect(unplayed.gradeLabel).toBe('Unplayed');

    const pos: Position = { string: 1, fret: 5, midi: 38 }; // D2
    const masteredCell = makeCell(pos, BASS.id, {
      attempts: 10,
      passes: 10,
      recent: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
      intervalDays: 14,
      due: NOW + 14 * 86_400_000,
    });
    const attempts = Array.from({ length: 6 }, (_, i) =>
      makeAttempt({
        ts: NOW - (6 - i) * 1000,
        targetPc: 2,
        string: 1,
        fret: 5,
        detectedMidi: 38,
        centsErr: 2,
        reactionMs: 820,
        cleanliness: 95,
        score: 98,
        pass: true,
      }),
    );

    const high = analyzePosition({
      position: pos,
      tuning: BASS,
      cells: { [masteredCell.key]: masteredCell },
      attempts,
      accidental: 'sharp',
      now: NOW,
    });
    expect(high.overallScore).toBeGreaterThanOrEqual(95);
    expect(high.grade).toBe('S');
    expect(high.gradeLabel).toBe('Master Class');
    expect(high.scoreBreakdown).toEqual({ accuracy: 100, speed: 100, pitch: 100, clean: 95 });
    expect(high.scoreSummary).toContain('Centered pitch');
  });
});
