import { buildPcs, CHORDS, SCALES } from '../music/theory';
import { FLAT_NAMES, SHARP_NAMES, type Accidental } from '../music/notes';
import { everyPositionPlan, focusPlan, makeLearnLevels, type PlanCtx, type PlanStep } from './lessons';

export interface Step {
  pc: number;
  /** What to show as the prompt for this step */
  prompt: string;
  /** Revealed after answering */
  answer: string;
}

export interface Item {
  title: string; // e.g. "C minor triad"
  steps: Step[];
}

export interface Level {
  id: string;
  title: string;
  desc: string;
  items: number; // items per session (legacy drills)
  /** legacy drill: pitch-class items (any position, or the chosen string) */
  make?: (acc: Accidental, chooser?: Chooser) => Item;
  /** lesson: a planned sequence of exact fretboard positions */
  plan?: (ctx: PlanCtx) => PlanStep[];
  kind?: 'drill' | 'lesson' | 'primer';
  group?: 'learn' | 'practice' | 'theory';
  /** share of correct answers in the final mix needed to pass a lesson */
  passRate?: number;
  /** lesson focused on this string index (for display) */
  stringIdx?: number;
  /** focus on finding notes without metronome click or countdown timeout (speed still recorded) */
  relaxedTiming?: boolean;
}

export type Chooser = (pool: number[]) => number;

const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const nm = (pc: number, acc: Accidental) => (acc === 'sharp' ? SHARP_NAMES : FLAT_NAMES)[pc];

function noteItem(pool: number[]) {
  return (acc: Accidental, chooser?: Chooser): Item => {
    const pc = chooser ? chooser(pool) : pick(pool);
    return { title: 'Play the note', steps: [{ pc, prompt: nm(pc, acc), answer: nm(pc, acc) }] };
  };
}

function offsetItem(label: string, semis: number) {
  return (acc: Accidental, chooser?: Chooser): Item => {
    const root = chooser ? chooser(ALL) : Math.floor(Math.random() * 12);
    const pc = (root + semis) % 12;
    return { title: `${label} of ${nm(root, acc)}`, steps: [{ pc, prompt: `${label} of ${nm(root, acc)}`, answer: nm(pc, acc) }] };
  };
}

function patternItem(name: string, intervals: number[]) {
  return (acc: Accidental): Item => {
    const root = Math.floor(Math.random() * 12);
    const pcs = buildPcs(root, intervals);
    return {
      title: `${nm(root, acc)} ${name}`,
      steps: pcs.map((pc, i) => ({
        pc,
        prompt: i === 0 ? `${nm(root, acc)} (root)` : `${nm(root, acc)} ${name}: note ${i + 1}/${pcs.length}`,
        answer: nm(pc, acc),
      })),
    };
  };
}

const PRACTICE_IDS = new Set(['natural', 'all', 'octave']);

const DRILLS: Level[] = [
  { id: 'natural', title: 'Natural notes', desc: 'C D E F G A B', items: 10, make: noteItem(NATURAL) },
  { id: 'all', title: 'All notes', desc: 'Sharps and flats included', items: 12, make: noteItem([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) },
  { id: 'octave', title: 'Octaves', desc: 'Same note, other octave: play the root again', items: 8, make: offsetItem('Octave', 0) },
  { id: 'fifth', title: 'Fifths', desc: 'Find the fifth above a root', items: 10, make: offsetItem('Fifth', 7) },
  { id: 'major-triad', title: 'Major triads', desc: 'Root, 3rd, 5th', items: 4, make: patternItem('major triad', CHORDS['major triad']) },
  { id: 'minor-triad', title: 'Minor triads', desc: 'Root, ♭3rd, 5th', items: 4, make: patternItem('minor triad', CHORDS['minor triad']) },
  { id: 'minor-pent', title: 'Minor pentatonic', desc: '5 notes', items: 3, make: patternItem('minor pentatonic', SCALES['minor pentatonic']) },
  { id: 'major-scale', title: 'Major scale', desc: '7 notes', items: 2, make: patternItem('major scale', SCALES['major scale']) },
  { id: 'minor-scale', title: 'Natural minor scale', desc: '7 notes', items: 2, make: patternItem('natural minor scale', SCALES['natural minor scale']) },
  { id: 'arp7', title: '7th arpeggios', desc: 'Dominant, major and minor 7ths', items: 4, make: (acc) => pick([
    patternItem('dominant 7th arpeggio', CHORDS['dominant 7th arpeggio']),
    patternItem('major 7th arpeggio', CHORDS['major 7th arpeggio']),
    patternItem('minor 7th arpeggio', CHORDS['minor 7th arpeggio']),
  ])(acc) },
  { id: 'modes', title: 'Modes & blues', desc: 'Dorian, Mixolydian, blues', items: 2, make: (acc) => pick(['dorian', 'mixolydian', 'blues scale']
    .map((n) => patternItem(n, SCALES[n])))(acc) },
];

const SHARED_DRILLS: Level[] = [
  { id: 'focus', kind: 'lesson', group: 'practice', title: 'Focus: my weakest notes', desc: 'Smart review of the notes you need most', items: 0, plan: focusPlan, passRate: 0.85 },
  ...DRILLS.map((l): Level => ({ ...l, kind: 'drill', group: PRACTICE_IDS.has(l.id) ? 'practice' : 'theory' })),
  { id: 'every-pos-natural', kind: 'lesson', group: 'practice', title: 'Same note: whole neck (naturals)', desc: 'Play every position of one note across all strings (0–12)', items: 0, plan: everyPositionPlan(true), passRate: 0.85 },
  { id: 'every-pos-all', kind: 'lesson', group: 'practice', title: 'Same note: whole neck (all 12)', desc: 'Find every position of any note (incl. ♯/♭) across all strings', items: 0, plan: everyPositionPlan(false), passRate: 0.85 },
];

const LEVEL_CACHE = new Map<number, Level[]>();

export function getLevels(numStrings = 4): Level[] {
  const n = Math.max(4, Math.min(6, numStrings));
  let cached = LEVEL_CACHE.get(n);
  if (!cached) {
    cached = [...makeLearnLevels(n), ...SHARED_DRILLS];
    LEVEL_CACHE.set(n, cached);
  }
  return cached;
}

export const LEVELS: Level[] = getLevels(4);

/** Learn path is sequential; practice drills are always open; theory unlocks after the whole-neck lesson. */
export function isUnlocked(
  level: Level,
  progress: Record<string, { passed: boolean }>,
  levels: Level[] = LEVELS,
): boolean {
  if (level.group === 'practice') return true;
  if (level.group === 'theory') return !!progress['learn-neck']?.passed;
  const learn = levels.filter((l) => l.group === 'learn');
  const i = learn.findIndex((l) => l.id === level.id);
  return i <= 0 || !!progress[learn[i - 1].id]?.passed;
}
