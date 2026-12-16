import { buildPcs, CHORDS, SCALES } from '../music/theory';
import { FLAT_NAMES, SHARP_NAMES, type Accidental } from '../music/notes';
import {
  accLowTrialPlan,
  everyPositionPlan,
  focusPlan,
  makeLearnLevels,
  mixPlan,
  octaveTrialPlan,
  overdueClinicPlan,
  polishClinicPlan,
  regionsTrialPlan,
  speedClinicPlan,
  stringsMixTrialPlan,
  troubleNoteSweepPlan,
  weakStringClinicPlan,
  weakZoneClinicPlan,
  type PlanCtx,
  type PlanStep,
} from './lessons';

export type LevelGroup = 'lessons' | 'trials' | 'clinic';

export interface Step {
  pc: number;
  /** What to show as the prompt for this step */
  prompt: string;
  /** Revealed after answering */
  answer: string;
  /** Musical role for pattern drills (e.g., "Root", "Major 3rd", "5th") */
  degree?: string;
  patternIdx?: number;
  patternLen?: number;
  /** Enforce exact octave match for this step regardless of user knob */
  strictOctave?: boolean;
  /** Fretboard geometry move hint from preceding root (e.g. "1 str up, 1 fret back") */
  shapeHint?: string;
  /** Accept the target pitch class on any string & octave; position serves as an optional box hint. */
  anyString?: boolean;
  /** On Octave steps in any-string mode, require the played note to sit above the Root note just played. */
  octaveAboveRoot?: boolean;
  /** Keep continuous flow inside multi-note arpeggio runs without mid-run pauses or voice prompts. */
  flowInPattern?: boolean;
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
  group?: LevelGroup;
  stage?: string;
  /** Optional prerequisite level id that must be passed to unlock in Guided mode */
  requires?: string;
  /** Deprecated alias kept only for internal builder convenience */
  stageRequires?: string;
  /** share of correct answers in the final mix needed to pass a lesson/trial */
  passRate?: number;
  /** lesson focused on this string index (for display) */
  stringIdx?: number;
  /** focus on finding notes without metronome click or countdown timeout (speed still recorded) */
  relaxedTiming?: boolean;
}

export type Chooser = (pool: number[]) => number;

const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const nm = (pc: number, acc: Accidental) => (acc === 'sharp' ? SHARP_NAMES : FLAT_NAMES)[pc];

function offsetItem(label: string, semis: number) {
  return (acc: Accidental, chooser?: Chooser): Item => {
    const root = chooser ? chooser(ALL) : Math.floor(Math.random() * 12);
    const pc = (root + semis) % 12;
    const rootName = nm(root, acc);
    const targetName = nm(pc, acc);
    const title = `${rootName} ${label.toLowerCase()}`;
    return {
      title,
      steps: [
        {
          pc: root,
          degree: 'Root',
          patternIdx: 0,
          patternLen: 2,
          prompt: `${title}: Root (1/2)`,
          answer: rootName,
        },
        {
          pc,
          degree: label,
          patternIdx: 1,
          patternLen: 2,
          prompt: `${title}: ${label} (2/2)`,
          answer: targetName,
        },
      ],
    };
  };
}

function patternItem(name: string, intervals: readonly number[], degrees?: readonly string[]) {
  return (acc: Accidental): Item => {
    const root = Math.floor(Math.random() * 12);
    const pcs = buildPcs(root, [...intervals]);
    const rootName = nm(root, acc);
    return {
      title: `${rootName} ${name}`,
      steps: pcs.map((pc, i) => {
        const deg = degrees?.[i] ?? (i === 0 ? 'Root' : `Note ${i + 1}`);
        return {
          pc,
          degree: deg,
          patternIdx: i,
          patternLen: pcs.length,
          prompt:
            i === 0
              ? `${rootName} ${name}: Root (1/${pcs.length})`
              : `${rootName} ${name}: ${deg} (${i + 1}/${pcs.length})`,
          answer: nm(pc, acc),
        };
      }),
    };
  };
}

const majTriadItem = patternItem('major triad', CHORDS['major triad'], ['Root', 'Major 3rd', '5th']);
const minTriadItem = patternItem('minor triad', CHORDS['minor triad'], ['Root', 'Minor 3rd', '5th']);
const dom7Item = patternItem('dominant 7th', CHORDS['dominant 7th arpeggio'], ['Root', '3rd', '5th', '♭7th']);
const maj7Item = patternItem('major 7th', CHORDS['major 7th arpeggio'], ['Root', '3rd', '5th', 'Maj 7th']);
const min7Item = patternItem('minor 7th', CHORDS['minor 7th arpeggio'], ['Root', '♭3rd', '5th', '♭7th']);

function thirdsTrialItem(acc: Accidental): Item {
  const isMaj = Math.random() < 0.5;
  return offsetItem(isMaj ? 'Major 3rd' : 'Minor 3rd', isMaj ? 4 : 3)(acc);
}

function seventhsTrialItem(acc: Accidental): Item {
  const isFlat7 = Math.random() < 0.5;
  return offsetItem(isFlat7 ? 'Flat 7th' : 'Major 7th', isFlat7 ? 10 : 11)(acc);
}

function bossTrialItem(acc: Accidental): Item {
  const roll = Math.random();
  if (roll < 0.34) return majTriadItem(acc);
  if (roll < 0.67) return minTriadItem(acc);
  return offsetItem(Math.random() < 0.5 ? 'Fifth' : 'Flat 7th', Math.random() < 0.5 ? 7 : 10)(acc);
}

const TRIAL_LEVELS: Level[] = [
  // Stage 1 · Natural Notes (unlocked immediately)
  {
    id: 'trial-s1-lower',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 1 · Natural Notes',
    title: 'Strings 1 & 2 Naturals',
    desc: 'Mixed natural notes on your lowest two strings',
    items: 0,
    plan: stringsMixTrialPlan([0, 1], 10),
    passRate: 0.8,
  },
  {
    id: 'trial-s1-upper',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 1 · Natural Notes',
    title: 'Strings 3 & 4 Naturals',
    desc: 'Mixed natural notes on your upper strings',
    items: 0,
    plan: stringsMixTrialPlan([2, 3, 4, 5], 10),
    passRate: 0.8,
  },
  {
    id: 'learn-neck',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 1 · Natural Notes',
    title: 'Whole-Neck Naturals Trial',
    desc: 'Pass to unlock Stage 2 Neck Shapes',
    items: 0,
    plan: mixPlan(6, 14),
    passRate: 0.85,
  },
  {
    id: 'every-pos-natural',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 1 · Natural Notes',
    title: 'Whole Neck: One Note (Naturals)',
    desc: 'Find every position of one natural note across all strings',
    items: 0,
    plan: everyPositionPlan(true),
    passRate: 0.85,
  },

  // Stage 2 · Neck Shapes (unlocked by Whole-Neck Naturals Trial)
  {
    id: 'octave',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 2 · Neck Shapes',
    requires: 'learn-neck',
    title: 'Octaves Jump Trial',
    desc: 'Play Root → Octave up (+2 strings) · Pass to unlock Stage 3',
    items: 0,
    plan: octaveTrialPlan(6),
    passRate: 0.8,
  },
  {
    id: 'trial-regions',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 2 · Neck Shapes',
    requires: 'learn-neck',
    title: 'Low / High Region Jump',
    desc: 'Switch cleanly between frets 0–5 and frets 6–12',
    items: 0,
    plan: regionsTrialPlan(10),
    passRate: 0.8,
  },

  // Stage 3 · Chromatic Neck (unlocked by Octaves Jump Trial)
  {
    id: 'trial-acc-low',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 3 · Chromatic Neck',
    requires: 'octave',
    title: 'Sharps & Flats Check',
    desc: 'Spot chromatics cleanly on lower strings',
    items: 0,
    plan: accLowTrialPlan(10),
    passRate: 0.8,
  },
  {
    id: 'learn-all',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 3 · Chromatic Neck',
    requires: 'octave',
    title: 'Full Chromatic Neck Trial',
    desc: 'All 12 notes · Pass to unlock Stage 4 Intervals',
    items: 0,
    plan: mixPlan(6, 16, () => true),
    passRate: 0.85,
  },
  {
    id: 'every-pos-all',
    kind: 'lesson',
    group: 'trials',
    stage: 'Stage 3 · Chromatic Neck',
    requires: 'octave',
    title: 'Whole Neck: One Note (All 12)',
    desc: 'Find every position of any chromatic note across all strings',
    items: 0,
    plan: everyPositionPlan(false),
    passRate: 0.85,
  },

  // Stage 4 · Intervals (unlocked by Full Chromatic Neck Trial)
  {
    id: 'fifth',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 4 · Intervals',
    requires: 'learn-all',
    title: 'Fifths Trial',
    desc: 'Play Root → 5th above any random root',
    items: 6,
    make: offsetItem('Fifth', 7),
    passRate: 0.8,
  },
  {
    id: 'trial-thirds',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 4 · Intervals',
    requires: 'learn-all',
    title: 'Major & Minor 3rds Trial',
    desc: 'Play Root → 3rd · Pass to unlock Stage 5 Core Scales',
    items: 6,
    make: thirdsTrialItem,
    passRate: 0.8,
  },
  {
    id: 'trial-sevenths',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 4 · Intervals',
    requires: 'learn-all',
    title: '7ths Trial (♭7 & Maj 7)',
    desc: 'Play Root → ♭7th or Maj 7th above any root',
    items: 6,
    make: seventhsTrialItem,
    passRate: 0.8,
  },

  // Stage 5 · Scales (unlocked by Major & Minor 3rds Trial)
  {
    id: 'minor-pent',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 5 · Scales',
    requires: 'trial-thirds',
    title: 'Minor Pentatonic Trial',
    desc: 'Play 5-note minor pentatonic from any root',
    items: 2,
    make: patternItem('minor pentatonic', SCALES['minor pentatonic'], ['Root', '♭3rd', '4th', '5th', '♭7th']),
    passRate: 0.8,
  },
  {
    id: 'major-scale',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 5 · Scales',
    requires: 'trial-thirds',
    title: 'Major Scale Trial',
    desc: 'Play full 7-note major scale from any root',
    items: 2,
    make: patternItem('major scale', SCALES['major scale'], ['Root', '2nd', '3rd', '4th', '5th', '6th', '7th']),
    passRate: 0.8,
  },
  {
    id: 'minor-scale',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 5 · Scales',
    requires: 'trial-thirds',
    title: 'Natural Minor Scale Trial',
    desc: 'Pass to unlock Stage 6 Chords & Modes',
    items: 2,
    make: patternItem('natural minor scale', SCALES['natural minor scale'], ['Root', '2nd', '♭3rd', '4th', '5th', '♭6th', '♭7th']),
    passRate: 0.8,
  },

  // Stage 6 · Chords & Modes (unlocked by Natural Minor Scale Trial)
  {
    id: 'major-triad',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 6 · Chords & Modes',
    requires: 'minor-scale',
    title: 'Major Triads Trial',
    desc: 'Root, Major 3rd & 5th from any root',
    items: 4,
    make: majTriadItem,
    passRate: 0.8,
  },
  {
    id: 'minor-triad',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 6 · Chords & Modes',
    requires: 'minor-scale',
    title: 'Minor Triads Trial',
    desc: 'Root, Minor 3rd & 5th from any root',
    items: 4,
    make: minTriadItem,
    passRate: 0.8,
  },
  {
    id: 'arp7',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 6 · Chords & Modes',
    requires: 'minor-scale',
    title: '7th Arpeggios Trial',
    desc: 'Dom7, Maj7 & Min7 chord tones from any root',
    items: 3,
    make: (acc) => pick([dom7Item, maj7Item, min7Item])(acc),
    passRate: 0.8,
  },
  {
    id: 'modes',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 6 · Chords & Modes',
    requires: 'minor-scale',
    title: 'Modes & Blues Trial',
    desc: 'Dorian, Mixolydian & Blues scales from any root',
    items: 2,
    make: (acc) =>
      pick([
        patternItem('dorian mode', SCALES.dorian, ['Root', '2nd', '♭3rd', '4th', '5th', 'Nat 6th', '♭7th']),
        patternItem('mixolydian mode', SCALES.mixolydian, ['Root', '2nd', '3rd', '4th', '5th', '6th', '♭7th']),
        patternItem('blues scale', SCALES['blues scale'], ['Root', '♭3rd', '4th', '♭5th', '5th', '♭7th']),
      ])(acc),
    passRate: 0.8,
  },
  {
    id: 'trial-boss',
    kind: 'drill',
    group: 'trials',
    stage: 'Stage 6 · Chords & Modes',
    requires: 'major-triad',
    title: 'Fretboard Mastery Boss',
    desc: 'Mixed triads + intervals gauntlet',
    items: 5,
    make: bossTrialItem,
    passRate: 0.85,
  },
];

const CLINIC_LEVELS: Level[] = [
  {
    id: 'focus',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Weakest Notes Recovery',
    desc: 'Guided refresher + check-in on your lowest-accuracy MAP frets',
    items: 0,
    plan: focusPlan,
    relaxedTiming: true,
    passRate: 0.8,
  },
  {
    id: 'clinic-overdue',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Overdue SRS Refresh',
    desc: 'Drills only notes due for spaced-repetition review',
    items: 0,
    plan: overdueClinicPlan,
    passRate: 0.8,
  },
  {
    id: 'clinic-speed',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Speed Builder (Slow Recall)',
    desc: 'Push accurate notes above 1.25s down to instant recall',
    items: 0,
    plan: speedClinicPlan,
    passRate: 0.8,
  },
  {
    id: 'clinic-zone',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Weakest Neck Zone Clinic',
    desc: 'Auto-targets your lowest-pass zone (0–4, 5–8, 9–12, or Accidentals)',
    items: 0,
    plan: weakZoneClinicPlan,
    passRate: 0.8,
  },
  {
    id: 'clinic-string',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Weakest String Clinic',
    desc: 'Focused refresher on your lowest-scoring string',
    items: 0,
    plan: weakStringClinicPlan,
    relaxedTiming: true,
    passRate: 0.8,
  },
  {
    id: 'clinic-polish',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Intonation & Cleanliness Polish',
    desc: 'Untimed precision polish on sharp/flat or noisy spots',
    items: 0,
    plan: polishClinicPlan,
    relaxedTiming: true,
    passRate: 0.8,
  },
  {
    id: 'clinic-trouble-note',
    kind: 'lesson',
    group: 'clinic',
    stage: 'Adaptive Telemetry Clinics',
    title: 'Trouble Note Whole-Neck Sweep',
    desc: 'Auto-picks your weakest pitch class and sweeps every string',
    items: 0,
    plan: troubleNoteSweepPlan,
    passRate: 0.8,
  },
];

const LEVEL_CACHE = new Map<number, Level[]>();

export function getLevels(numStrings = 4): Level[] {
  const n = Math.max(4, Math.min(6, numStrings));
  let cached = LEVEL_CACHE.get(n);
  if (!cached) {
    cached = [...makeLearnLevels(n), ...TRIAL_LEVELS, ...CLINIC_LEVELS];
    LEVEL_CACHE.set(n, cached);
  }
  return cached;
}

export const LEVELS: Level[] = getLevels(4);

/** Stage-based unlocking: Clinics & Stage 1 open from day 1; Gate Trials unlock subsequent stages. */
export function isUnlocked(
  level: Level,
  progress: Record<string, { passed: boolean }>,
  _levels: Level[] = LEVELS,
): boolean {
  if (level.group === 'clinic') return true;
  if (!level.requires) return true;
  return !!progress[level.requires]?.passed;
}
