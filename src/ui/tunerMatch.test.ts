import { describe, expect, it } from 'vitest';
import { getTuning, positionsForMidi } from '../music/fretboard';
import { formatFrettedPositions, matchOpenString } from './tunerMatch';

describe('tunerMatch', () => {
  const bass4 = getTuning('bass4-standard');
  const guitar = getTuning('guitar-standard');

  it('matches each 4-string bass open string directly with octShift 0', () => {
    expect(matchOpenString(41.2, bass4)?.stringIdx).toBe(0);
    expect(matchOpenString(41.2, bass4)?.octShift).toBe(0);
    expect(matchOpenString(55.0, bass4)?.stringIdx).toBe(1);
    expect(matchOpenString(73.42, bass4)?.stringIdx).toBe(2);
    expect(matchOpenString(98.0, bass4)?.stringIdx).toBe(3);
  });

  it('keeps 1-octave-up open low E1 allowance cleanly mapped to string 0', () => {
    const m = matchOpenString(82.3, bass4);
    expect(m?.stringIdx).toBe(0);
    expect(m?.octShift).toBe(1);
    expect(Math.round(m!.cents)).toBe(-2);
  });

  it('returns null for fretted notes so wrong open pegs do not light up', () => {
    // D3 (G fret 7) must not light up open D peg
    expect(matchOpenString(146.83, bass4)).toBeNull();
    // F#1 (E fret 2) must not light up open G peg
    expect(matchOpenString(46.25, bass4)).toBeNull();
    // A2 (G fret 2) must not light up open A peg
    expect(matchOpenString(110.0, bass4)).toBeNull();
  });

  it('formats fretted positions cleanly with exact octave', () => {
    expect(formatFrettedPositions(50, positionsForMidi(50, bass4), bass4)).toBe('D3 · G f7 / D f12');
    expect(formatFrettedPositions(30, positionsForMidi(30, bass4), bass4)).toBe('F#1 · E f2');
    expect(formatFrettedPositions(70, [], bass4)).toBe('A#4');
  });

  it('distinguishes 6-string guitar open low E2 from open high E4', () => {
    expect(matchOpenString(82.41, guitar)?.stringIdx).toBe(0);
    expect(matchOpenString(329.63, guitar)?.stringIdx).toBe(5);
  });
});
