import { describe, expect, it } from 'vitest';
import { getTuning } from '../music/fretboard';
import { chordAtTime, JAM_TRACKS } from './tracks';
import {
  HIGHWAY_PATTERNS,
  comboMultiplier,
  generateHighwayChart,
  gradeHighwayPlay,
  type HighwayNoteStatus,
} from './highway';

const BASS4 = getTuning('bass4-standard');
const GUITAR6 = getTuning('guitar-standard');

describe('jam groove highway chart & grading', () => {
  it('generates beat-locked chord charts starting at beat 4 across chill, pocket, and pro', () => {
    const neo = JAM_TRACKS[0]; // 85 BPM, Cmaj7 -> Am7 -> Fmaj7 -> G7
    for (const density of ['chill', 'pocket', 'pro'] as const) {
      const notes = generateHighwayChart(neo, BASS4, density, -1, 30, 12);
      expect(notes.length).toBeGreaterThan(8);
      expect(notes[0].beatIndex).toBe(4);
      expect(notes[0].chordName).toBe('Am7'); // Bar 1 = Am7
      expect(notes[0].role).toBe('root');
      expect(notes[0].pc).toBe(9);
      for (const n of notes) {
        expect(n.fret).toBeGreaterThanOrEqual(0);
        expect(n.fret).toBeLessThanOrEqual(12);
        expect(n.string).toBeGreaterThanOrEqual(0);
        expect(n.string).toBeLessThan(BASS4.strings.length);
        expect(n.midi).toBe(BASS4.strings[n.string] + n.fret);
      }
    }

    const chill = generateHighwayChart(neo, BASS4, 'chill', -1, 30, 12);
    const pocket = generateHighwayChart(neo, BASS4, 'pocket', -1, 30, 12);
    const pro = generateHighwayChart(neo, BASS4, 'pro', -1, 30, 12);
    expect(chill.length).toBeLessThan(pocket.length);
    expect(pocket.length).toBeLessThan(pro.length);
  });

  it('respects single-string filters and expands cleanly to 6-string guitar', () => {
    const blues = JAM_TRACKS[2];
    const gtrNotes = generateHighwayChart(blues, GUITAR6, 'pocket', 1, 24, 12); // A string only
    expect(gtrNotes.length).toBeGreaterThan(8);
    expect(gtrNotes.every((n) => n.string === 1)).toBe(true);
    expect(gtrNotes.every((n) => n.fret >= 0 && n.fret <= 12)).toBe(true);
  });

  it('computes combo multipliers at 4 / 8 / 16 thresholds', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(3)).toBe(1);
    expect(comboMultiplier(4)).toBe(2);
    expect(comboMultiplier(7)).toBe(2);
    expect(comboMultiplier(8)).toBe(3);
    expect(comboMultiplier(16)).toBe(4);
  });

  it('grades timing quality, latency compensation, octave strictness, and wrong notes', () => {
    const neo = JAM_TRACKS[0];
    const notes = generateHighwayChart(neo, BASS4, 'pocket', -1, 24, 12);
    const first = notes[0]; // Am7 root A
    const states: Record<string, HighwayNoteStatus> = {};

    // Dead-on perfect with 55ms audio latency compensation
    const perf = gradeHighwayPlay({
      notes,
      states,
      trackTimeSec: first.timeSec + 0.055,
      speed: 1,
      beatOffsetMs: 55,
      detectedMidi: first.midi + 12, // upper octave A2
      cents: 6,
      strictOctave: false,
      streak: 3, // becomes 4 -> x2 multiplier
    });
    expect(perf?.grade).toBe('perfect');
    expect(perf?.timingTag).toBe('ON TIME');
    expect(perf?.points).toBe(200);
    expect(perf?.matchedNoteId).toBe(first.id);

    // Same upper octave A2 fails when strictOctave is enabled
    const strictWrong = gradeHighwayPlay({
      notes,
      states,
      trackTimeSec: first.timeSec + 0.055,
      speed: 1,
      beatOffsetMs: 55,
      detectedMidi: first.midi + 12,
      cents: 6,
      strictOctave: true,
      streak: 0,
    });
    expect(strictWrong?.grade).toBe('wrong');

    // Early GREAT (-115ms compensated)
    const earlyGreat = gradeHighwayPlay({
      notes,
      states,
      trackTimeSec: first.timeSec + 0.055 - 0.115,
      speed: 1,
      beatOffsetMs: 55,
      detectedMidi: first.midi,
      cents: -12,
      strictOctave: true,
      streak: 0,
    });
    expect(earlyGreat?.grade).toBe('great');
    expect(earlyGreat?.timingTag).toBe('EARLY');
    expect(earlyGreat?.points).toBe(70);

    // Late bass MPM lock-in (+310ms compensated) still scores GOOD / LATE within 360ms window
    const lateBass = gradeHighwayPlay({
      notes,
      states,
      trackTimeSec: first.timeSec + 0.055 + 0.31,
      speed: 1,
      beatOffsetMs: 55,
      detectedMidi: first.midi,
      cents: 5,
      strictOctave: false,
      streak: 0,
    });
    expect(lateBass?.grade).toBe('good');
    expect(lateBass?.timingTag).toBe('LATE');

    // Stray note outside any hit window returns null
    const outside = gradeHighwayPlay({
      notes,
      states,
      trackTimeSec: first.timeSec - 0.5,
      speed: 1,
      beatOffsetMs: 0,
      detectedMidi: first.midi,
      cents: 0,
      strictOctave: false,
      streak: 0,
    });
    expect(outside).toBeNull();
  });

  it('generates targeted vocabulary charts for roots, fifths, octaves, triads, and sevenths', () => {
    const neo = JAM_TRACKS[0]; // Bar 1 = Am7 (A,C,E,G), Bar 2 = Fmaj7 (F,A,C,E)
    const ids = HIGHWAY_PATTERNS.map((p) => p.id);
    expect(ids).toEqual(['groove', 'roots', 'fifths', 'octaves', 'triads', 'sevenths']);

    // Roots Only: every note matches the chord's root pitch class & role='root'
    const roots = generateHighwayChart(neo, BASS4, 'pocket', -1, 28, 12, 'roots');
    expect(roots.length).toBeGreaterThan(12);
    for (const n of roots) {
      const { chord } = chordAtTime(neo, n.timeSec + 0.01);
      expect(n.pc).toBe(chord.rootPc);
      expect(n.role).toBe('root');
    }

    // Root + 5th: every note is either root or 5th, with both present
    const fifths = generateHighwayChart(neo, BASS4, 'pocket', -1, 28, 12, 'fifths');
    expect(fifths.some((n) => n.role === 'root')).toBe(true);
    expect(fifths.some((n) => n.role === 'chord')).toBe(true);
    for (const n of fifths) {
      const { chord } = chordAtTime(neo, n.timeSec + 0.01);
      const fifthPc = (chord.rootPc + 7) % 12;
      expect([chord.rootPc, fifthPc]).toContain(n.pc);
    }

    // Octaves: every note matches chord root pc & alternates +12 jumps on 4-string bass
    const octaves = generateHighwayChart(neo, BASS4, 'pocket', -1, 28, 12, 'octaves');
    expect(octaves[0].pc).toBe(9); // A
    expect(octaves[1].pc).toBe(9);
    expect(octaves[1].midi - octaves[0].midi).toBe(12);
    for (const n of octaves) {
      const { chord } = chordAtTime(neo, n.timeSec + 0.01);
      expect(n.pc).toBe(chord.rootPc);
    }

    // Triads: Am7 bar 1 cycles A (9), C (0), E (4)
    const triads = generateHighwayChart(neo, BASS4, 'pocket', -1, 28, 12, 'triads');
    expect(triads.slice(0, 4).map((n) => n.pc)).toEqual([9, 0, 4, 0]);
    expect(triads.every((n) => n.role !== 'scale')).toBe(true);

    // 7th Arpeggios: Am7 bar 1 cycles A (9), C (0), E (4), G (7)
    const sevenths = generateHighwayChart(neo, BASS4, 'pocket', -1, 28, 12, 'sevenths');
    expect(sevenths.slice(0, 4).map((n) => n.pc)).toEqual([9, 0, 4, 7]);
  });
});
