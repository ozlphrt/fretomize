import {
  stringDisplayName,
  type Position,
  type Tuning,
} from '../music/fretboard';
import {
  centsOff,
  midiToFreq,
  noteWithOctave,
  type Accidental,
} from '../music/notes';

export interface OpenStringMatch {
  stringIdx: number;
  openMidi: number;
  cents: number;
  octShift: 0 | 1;
}

export function matchOpenString(
  freq: number,
  tuning: Tuning,
  a4 = 440,
  toleranceCents = 130,
): OpenStringMatch | null {
  if (!freq || !Number.isFinite(freq) || freq <= 0) return null;

  let best: OpenStringMatch | null = null;
  for (let i = 0; i < tuning.strings.length; i++) {
    const openMidi = tuning.strings[i];
    const c = centsOff(freq, midiToFreq(openMidi, a4));
    if (Math.abs(c) <= toleranceCents && (!best || Math.abs(c) < Math.abs(best.cents))) {
      best = { stringIdx: i, openMidi, cents: c, octShift: 0 };
    }
  }
  if (best) return best;

  // Low sub-50 Hz bass open strings (B0..G1) often arrive at 2x fundamental on laptop mics
  const lowest = tuning.strings[0];
  if (lowest !== undefined && lowest <= 31) {
    const c2 = centsOff(freq, midiToFreq(lowest + 12, a4));
    if (Math.abs(c2) <= toleranceCents) {
      return { stringIdx: 0, openMidi: lowest, cents: c2, octShift: 1 };
    }
  }

  return null;
}

export function formatFrettedPositions(
  midi: number,
  positions: Position[],
  tuning: Tuning,
  acc: Accidental = 'sharp',
): string {
  const header = noteWithOctave(midi, acc);
  if (!positions.length) return header;

  const hasDuplicateLetter = tuning.stringNames.some((n, i) =>
    tuning.stringNames.some((other, j) => i !== j && n.toLowerCase() === other.toLowerCase()),
  );
  const labelFor = (s: number) =>
    hasDuplicateLetter ? stringDisplayName(tuning, s) : (tuning.stringNames[s] ?? stringDisplayName(tuning, s));

  const sorted = [...positions].sort((a, b) => a.fret - b.fret || b.string - a.string).slice(0, 3);
  const spots = sorted.map((p) => `${labelFor(p.string)} f${p.fret}`).join(' / ');
  return `${header} · ${spots}`;
}
