import { describe, expect, it } from 'vitest';
import { getTuning } from '../music/fretboard';
import {
  JAM_TRACKS,
  beatToTime,
  chordAtTime,
  evaluateJamNote,
  getTrackUrl,
  pickNextCallout,
  timeToBeat,
} from './tracks';

const BASS = getTuning('bass4-standard');

describe('jam tracks & harmonic evaluator', () => {
  it('computes active chord across 4-bar and 12-bar loops cleanly', () => {
    const neo = JAM_TRACKS[0]; // 85 bpm, 4 bars: Cmaj7, Am7, Fmaj7, G7
    const barDur = (60 / neo.bpm) * 4;
    expect(chordAtTime(neo, 0.2).chord.name).toBe('Cmaj7');
    expect(chordAtTime(neo, 0.2).barInCycle).toBe(0);
    expect(chordAtTime(neo, barDur * 1.2 + 0.1).chord.name).toBe('Am7');
    expect(chordAtTime(neo, barDur * 2.3 + 0.1).chord.name).toBe('Fmaj7');
    expect(chordAtTime(neo, barDur * 3.1 + 0.1).chord.name).toBe('G7');
    expect(chordAtTime(neo, barDur * 4.1 + 0.1).chord.name).toBe('Cmaj7');

    const blues = JAM_TRACKS[2]; // 90 bpm, 12-bar blues in A
    const bluesBar = (60 / blues.bpm) * 4;
    expect(chordAtTime(blues, 0.2).chord.name).toBe('A7');
    expect(chordAtTime(blues, bluesBar * 4.2 + 0.1).chord.name).toBe('D7');
    expect(chordAtTime(blues, bluesBar * 8.2 + 0.1).chord.name).toBe('E7');
    expect(chordAtTime(blues, bluesBar * 11.1 + 0.1).chord.name).toBe('E7');
  });

  it('picks key callout targets within track scale and respects single-string filter', () => {
    const funk = JAM_TRACKS[1]; // E minor pentatonic [4, 7, 9, 11, 2]
    for (let i = 0; i < 12; i++) {
      const target = pickNextCallout(funk, BASS, 4, 0, 12); // E string only
      expect(funk.scalePcs).toContain(target.pc);
      expect(target.pc).not.toBe(4);
      expect(target.positions.length).toBeGreaterThan(0);
      expect(target.positions.every((p) => p.string === 0)).toBe(true);
    }
  });

  it('evaluates notes accurately in callout, chords, and free modes', () => {
    const neo = JAM_TRACKS[0];
    const am7 = neo.chords[1]; // A (9), C (0), E (4), G (7)

    // Callout mode
    expect(evaluateJamNote(33, neo, 'callout', 9, am7)).toBe('hit'); // A1
    expect(evaluateJamNote(34, neo, 'callout', 9, am7)).toBe('wrong'); // A#

    // Chord roots mode
    expect(evaluateJamNote(33, neo, 'chords', 0, am7)).toBe('root'); // A on Am7
    expect(evaluateJamNote(36, neo, 'chords', 0, am7)).toBe('chord-tone'); // C on Am7
    expect(evaluateJamNote(38, neo, 'chords', 0, am7)).toBe('in-key'); // D in C major
    expect(evaluateJamNote(37, neo, 'chords', 0, am7)).toBe('outside'); // C#

    // Free jam mode
    expect(evaluateJamNote(36, neo, 'free', 0, am7)).toBe('root'); // C tonic of C major
    expect(evaluateJamNote(37, neo, 'free', 0, am7)).toBe('outside'); // C#
  });

  it('builds safe URLs for bundled slugs and passes blob URLs through unchanged', () => {
    expect(getTrackUrl('track1-neosoul-c-85.mp3')).toContain('tracks/track1-neosoul-c-85.mp3');
    expect(getTrackUrl('blob:http://localhost:5174/1234')).toBe('blob:http://localhost:5174/1234');
  });

  it('round-trips beatToTime and timeToBeat accurately across early and late bars', () => {
    const blues = { ...JAM_TRACKS[2], beatShiftSec: 0.12 };
    for (const beat of [0, 3.5, 16, 64.25, 200.5]) {
      const t = beatToTime(blues, beat);
      const back = timeToBeat(blues, t);
      expect(Math.abs(back - beat)).toBeLessThan(0.002);
    }
    // Check Beat 200 matches Bar 51 (index 200) inside the beat map + beatShiftSec
    expect(beatToTime(blues, 200)).toBeCloseTo(
      (JAM_TRACKS[2].beatTimes?.[200] ?? 0) + 0.12,
      3,
    );
  });
});
