export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

export type Accidental = 'sharp' | 'flat';

export function midiToFreq(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number, a4 = 440): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

const NATURAL_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);
export const isNatural = (pc: number) => NATURAL_PCS.has(((pc % 12) + 12) % 12);

export function noteName(midi: number, acc: Accidental = 'sharp'): string {
  const names = acc === 'sharp' ? SHARP_NAMES : FLAT_NAMES;
  return names[pitchClass(midi)];
}

export function noteWithOctave(midi: number, acc: Accidental = 'sharp'): string {
  return `${noteName(midi, acc)}${Math.floor(Math.round(midi) / 12) - 1}`;
}

/** Cents difference of freq relative to the target frequency. */
export function centsOff(freq: number, target: number): number {
  return 1200 * Math.log2(freq / target);
}

export interface NearestNote {
  midi: number;
  cents: number;
}

export function nearestNote(freq: number, a4 = 440): NearestNote {
  const exact = freqToMidi(freq, a4);
  const midi = Math.round(exact);
  return { midi, cents: (exact - midi) * 100 };
}
