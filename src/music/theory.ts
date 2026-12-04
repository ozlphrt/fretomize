export const SCALES: Record<string, number[]> = {
  'major scale': [0, 2, 4, 5, 7, 9, 11],
  'natural minor scale': [0, 2, 3, 5, 7, 8, 10],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
  'blues scale': [0, 3, 5, 6, 7, 10],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
};

export const CHORDS: Record<string, number[]> = {
  'major triad': [0, 4, 7],
  'minor triad': [0, 3, 7],
  'diminished triad': [0, 3, 6],
  'augmented triad': [0, 4, 8],
  'dominant 7th arpeggio': [0, 4, 7, 10],
  'major 7th arpeggio': [0, 4, 7, 11],
  'minor 7th arpeggio': [0, 3, 7, 10],
};

export function buildPcs(root: number, intervals: number[]): number[] {
  return intervals.map((i) => (root + i) % 12);
}
