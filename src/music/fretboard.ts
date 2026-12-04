import { pitchClass } from './notes';

export type InstrumentCategory = 'bass' | 'guitar';

export interface Tuning {
  id: string;
  name: string;
  category: InstrumentCategory;
  /** MIDI numbers, lowest string first. */
  strings: number[];
  stringNames: string[];
}

export const TUNINGS: Tuning[] = [
  { id: 'bass4-standard', name: '4-String Bass · Standard (EADG)', category: 'bass', strings: [28, 33, 38, 43], stringNames: ['E', 'A', 'D', 'G'] },
  { id: 'bass4-dropd', name: '4-String Bass · Drop D (DADG)', category: 'bass', strings: [26, 33, 38, 43], stringNames: ['D', 'A', 'D', 'G'] },
  { id: 'bass4-halfdown', name: '4-String Bass · Half-Step Down (Eb)', category: 'bass', strings: [27, 32, 37, 42], stringNames: ['Eb', 'Ab', 'Db', 'Gb'] },
  { id: 'bass5-standard', name: '5-String Bass · Standard (BEADG)', category: 'bass', strings: [23, 28, 33, 38, 43], stringNames: ['B', 'E', 'A', 'D', 'G'] },
  { id: 'bass6-standard', name: '6-String Bass · Standard (BEADGC)', category: 'bass', strings: [23, 28, 33, 38, 43, 48], stringNames: ['B', 'E', 'A', 'D', 'G', 'C'] },
  { id: 'guitar-standard', name: '6-String Guitar · Standard (EADGBe)', category: 'guitar', strings: [40, 45, 50, 55, 59, 64], stringNames: ['E', 'A', 'D', 'G', 'B', 'e'] },
  { id: 'guitar-dropd', name: '6-String Guitar · Drop D (DADGBe)', category: 'guitar', strings: [38, 45, 50, 55, 59, 64], stringNames: ['D', 'A', 'D', 'G', 'B', 'e'] },
  { id: 'guitar-halfdown', name: '6-String Guitar · Half-Step Down (Eb)', category: 'guitar', strings: [39, 44, 49, 54, 58, 63], stringNames: ['Eb', 'Ab', 'Db', 'Gb', 'Bb', 'eb'] },
];

export function stringDisplayName(tuning: Tuning, s: number): string {
  const raw = tuning.stringNames[s] ?? '';
  if (!raw) return '';
  if (raw === raw.toLowerCase()) return `HIGH ${raw}`;
  if (tuning.stringNames.some((n, i) => i !== s && n === raw.toLowerCase())) return `LOW ${raw}`;
  return raw;
}

export function getTuning(id: string): Tuning {
  return TUNINGS.find((t) => t.id === id) ?? TUNINGS[0];
}

/** Playable MIDI range for a tuning (open lowest string .. highest string at fret 12). */
export function midiRangeOf(t: Tuning, maxFret = 12): [number, number] {
  return [Math.min(...t.strings), Math.max(...t.strings) + maxFret];
}

export interface Position {
  string: number; // index, 0 = lowest
  fret: number;
  midi: number;
}

export function positionsForPitchClass(pc: number, tuning: Tuning, maxFret = 12): Position[] {
  const out: Position[] = [];
  tuning.strings.forEach((open, s) => {
    for (let f = 0; f <= maxFret; f++) {
      if (pitchClass(open + f) === pc) out.push({ string: s, fret: f, midi: open + f });
    }
  });
  return out;
}

export function positionsForMidi(midi: number, tuning: Tuning, maxFret = 12): Position[] {
  const out: Position[] = [];
  tuning.strings.forEach((open, s) => {
    const fret = midi - open;
    if (fret >= 0 && fret <= maxFret) out.push({ string: s, fret, midi });
  });
  return out;
}
