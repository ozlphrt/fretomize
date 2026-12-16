import type { Position, Tuning } from '../music/fretboard';
import { FLAT_NAMES, pitchClass, SHARP_NAMES, type Accidental } from '../music/notes';
import { SCALES } from '../music/theory';

export interface CoachFormulaNode {
  label: string;
  role: 'root' | 'core' | 'flavor' | 'step';
}

export interface CoachPatternDiagram {
  formulaSteps: CoachFormulaNode[];
  shapeSummary: string;
  compare?: {
    leftLabel: string;
    leftNote: string;
    rightLabel: string;
    rightNote: string;
  };
}

export interface CoachSlide {
  tag: string;
  title: string;
  defaultRootPc: number;
  rootChoices?: { label: string; pc: number }[];
  contextSemis?: readonly number[];
  primarySemis: readonly number[];
  flavorSemis?: readonly number[];
  audioSemis: readonly number[];
  audioLabel: string;
  legend: { label: string; color: 'root' | 'primary' | 'flavor' | 'context' }[];
  diagram: CoachPatternDiagram;
  points: { label: string; text: string; tone?: 'normal' | 'focus' | 'avoid' }[];
  spoken: (rootName: string, rootStrName: string, rootFret: number) => string;
}

export interface LessonCoachingDeck {
  levelId: string;
  stageTag: string;
  title: string;
  subtitle: string;
  slides: CoachSlide[];
}

export const DEFAULT_ROOT_CHOICES: { label: string; pc: number }[] = [
  { label: 'G', pc: 7 },
  { label: 'A', pc: 9 },
  { label: 'C', pc: 0 },
  { label: 'D', pc: 2 },
  { label: 'E', pc: 4 },
];

export const COACH_COLORS = {
  root: '#ff9c2a',
  primary: '#3de07a',
  flavor: '#5ec8ff',
  context: '#69758d',
} as const;

function posKey(p: Position): string {
  return `${p.string}:${p.fret}`;
}

function findBestAnchor(tuning: Tuning, rootPc: number, targetSemis: readonly number[]): Position {
  const maxStr = Math.max(0, tuning.strings.length - 3);
  let best: { pos: Position; score: number } | null = null;

  for (let s = 0; s <= maxStr; s++) {
    const open = tuning.strings[s];
    for (let f = 1; f <= 8; f++) {
      if (pitchClass(open + f) !== rootPc) continue;
      const rootMidi = open + f;
      let missing = 0;
      let spreadPenalty = 0;
      for (const semi of targetSemis) {
        const tm = rootMidi + semi;
        let found = false;
        let minDist = Infinity;
        for (let ts = s; ts < tuning.strings.length; ts++) {
          const tf = tm - tuning.strings[ts];
          if (tf >= 0 && tf <= 12) {
            found = true;
            const d = tf > 0 && (tf < f - 2 || tf > f + 4) ? Math.abs(tf - f) + 6 : Math.abs(tf - f);
            if (d < minDist) minDist = d;
          }
        }
        if (!found) missing += 1;
        else spreadPenalty += minDist * 0.4;
      }
      const comfort = f >= 2 && f <= 6 ? 0 : 8 + Math.abs(f - 4);
      const score = missing * 40 + comfort + s * 3 + spreadPenalty;
      if (!best || score < best.score) {
        best = { pos: { string: s, fret: f, midi: rootMidi }, score };
      }
    }
  }
  if (best) return best.pos;

  for (let s = 0; s < tuning.strings.length; s++) {
    const f = (rootPc - pitchClass(tuning.strings[s]) + 12) % 12;
    return { string: s, fret: f, midi: tuning.strings[s] + f };
  }
  return { string: 0, fret: 0, midi: tuning.strings[0] };
}

function resolveTonePosition(
  tuning: Tuning,
  anchor: Position,
  semitones: number,
  preferSameStr = false,
): Position {
  const targetMidi = anchor.midi + semitones;
  let best: { pos: Position; cost: number } | null = null;
  for (let s = 0; s < tuning.strings.length; s++) {
    const f = targetMidi - tuning.strings[s];
    if (f < 0 || f > 12) continue;
    const strDelta = s - anchor.string;
    const outBox = f > 0 && (f < anchor.fret - 2 || f > anchor.fret + 4) ? 14 : 0;
    const strCost = preferSameStr ? Math.abs(strDelta) * 5 : strDelta < 0 ? 12 : strDelta * 1.4;
    const cost = outBox + Math.abs(f - anchor.fret) * 1.2 + strCost + (f === 0 ? 1.5 : 0);
    if (!best || cost < best.cost) {
      best = { pos: { string: s, fret: f, midi: targetMidi }, cost };
    }
  }
  if (best) return best.pos;

  // Pitch-class fallback in frets 0..12
  const targetPc = pitchClass(targetMidi);
  for (let s = anchor.string; s < tuning.strings.length; s++) {
    const f = (targetPc - pitchClass(tuning.strings[s]) + 12) % 12;
    if (f <= 12) return { string: s, fret: f, midi: tuning.strings[s] + f };
  }
  return anchor;
}

export interface CoachBoardData {
  anchor: Position;
  highlight: Position[];
  colorAt: (p: Position) => string;
  audioPositions: Position[];
  audioMidis: number[];
}

export function buildCoachBoardPositions(
  tuning: Tuning,
  rootPc: number,
  slide: CoachSlide,
): CoachBoardData {
  const uniqueTargets = Array.from(new Set([...slide.primarySemis, ...(slide.flavorSemis ?? [])]));
  const anchor = findBestAnchor(tuning, rootPc, uniqueTargets);

  const primaryMap = new Map<string, Position>();
  const flavorMap = new Map<string, Position>();
  const contextMap = new Map<string, Position>();

  for (const semi of slide.contextSemis ?? []) {
    const p = resolveTonePosition(tuning, anchor, semi);
    contextMap.set(posKey(p), p);
  }
  for (const semi of slide.flavorSemis ?? []) {
    const p = resolveTonePosition(tuning, anchor, semi);
    flavorMap.set(posKey(p), p);
  }
  for (const semi of slide.primarySemis) {
    const p = resolveTonePosition(tuning, anchor, semi, semi === 3);
    primaryMap.set(posKey(p), p);
  }

  const merged = new Map<string, Position>();
  for (const p of contextMap.values()) merged.set(posKey(p), p);
  for (const p of flavorMap.values()) merged.set(posKey(p), p);
  for (const p of primaryMap.values()) merged.set(posKey(p), p);
  merged.set(posKey(anchor), anchor);

  const colorAt = (p: Position): string => {
    const k = posKey(p);
    if (k === posKey(anchor)) return COACH_COLORS.root;
    if (primaryMap.has(k)) return COACH_COLORS.primary;
    if (flavorMap.has(k)) return COACH_COLORS.flavor;
    return COACH_COLORS.context;
  };

  const audioPositions = slide.audioSemis.map((semi) =>
    semi === 0 ? anchor : resolveTonePosition(tuning, anchor, semi, semi === 3),
  );
  const audioMidis = slide.audioSemis.map((semi) => anchor.midi + semi);

  return {
    anchor,
    highlight: Array.from(merged.values()),
    colorAt,
    audioPositions,
    audioMidis,
  };
}

export function noteLabelForSpeech(pc: number, acc: Accidental): string {
  const raw = (acc === 'flat' ? FLAT_NAMES : SHARP_NAMES)[((pc % 12) + 12) % 12];
  return raw === 'A' ? 'note A' : raw;
}

const F_ROOT = (label = 'R'): CoachFormulaNode => ({ label, role: 'root' });
const F_CORE = (label: string): CoachFormulaNode => ({ label, role: 'core' });
const F_FLAV = (label: string): CoachFormulaNode => ({ label, role: 'flavor' });
const F_STEP = (label: string): CoachFormulaNode => ({ label, role: 'step' });

const LEGEND_MAJOR_CORE: CoachSlide['legend'] = [
  { label: 'Root', color: 'root' },
  { label: 'Chord tones', color: 'primary' },
  { label: 'Scale context', color: 'context' },
];

const DECKS: LessonCoachingDeck[] = [
  // =========================================================================
  // STAGE 4 · ESSENTIAL INTERVALS & ARPEGGIOS
  // =========================================================================
  {
    levelId: 'learn-maj-pattern',
    stageTag: 'Stage 4 · Essential Intervals',
    title: 'Major Arpeggio Pattern',
    subtitle: 'Visual 1–3–5–8 box shape · Play any string once you hear the sound',
    slides: [
      {
        tag: 'THE BIG IDEA',
        title: 'A Major chord is a 4-note moveable box',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }, { label: 'A', pc: 9 }, { label: 'D', pc: 2 }],
        contextSemis: SCALES['major scale'],
        primarySemis: [4, 7, 12],
        audioSemis: [0, 4, 7, 12],
        audioLabel: 'MAJOR BOX',
        legend: LEGEND_MAJOR_CORE,
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_CORE('Maj 3rd (+4)'), F_CORE('5th (+7)'), F_CORE('Octave (+12)')],
          shapeSummary: 'Same physical box in every Major key',
        },
        points: [
          { label: 'WHAT IT IS', text: 'Major chords pull the 1st (Root), 3rd, 5th, and Octave out of the Major scale.' },
          { label: 'WHY LEARN SHAPES', text: 'Memorize the geometric box once and you can shift it cleanly to G, C, or any key.', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `Every major arpeggio uses four notes from the major scale: root, major third, fifth, and octave. On ${r} at ${s} string fret ${f}, watch how those four green and gold dots sit in one compact box.`,
      },
      {
        tag: 'GRAPHICAL MAP',
        title: 'See how Major 3rd and 5th hug the Root',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }],
        primarySemis: [4, 7, 12],
        audioSemis: [0, 4, 7, 12, 7, 4, 0],
        audioLabel: 'UP & DOWN',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd, 5th & Octave', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_STEP('+1 str, -1 fret'), F_CORE('3rd'), F_STEP('+1 str, +2 frets'), F_CORE('5th')],
          shapeSummary: '1-position box across 3 adjacent strings',
        },
        points: [
          { label: 'HAND MOVE', text: 'Next string up: 1 fret back is your Major 3rd; 2 frets up is your 5th.', tone: 'focus' },
          { label: 'OCTAVE TOP', text: 'Two strings up and two frets up lands right on the Octave.' },
        ],
        spoken: (r, s, f) =>
          `Starting from ${r} on ${s} string fret ${f}, step one string higher and one fret back for the third, then two frets up on that same next string for the fifth. Two strings higher puts you on the octave.`,
      },
      {
        tag: 'EAR TRAINING',
        title: 'Why the Major arpeggio sounds bright and settled',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }, { label: 'F', pc: 5 }],
        primarySemis: [4, 7, 12],
        flavorSemis: [3],
        audioSemis: [0, 4, 7, 12],
        audioLabel: 'BRIGHT SOUND',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major tones', color: 'primary' },
          { label: 'Minor 3rd contrast', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('1'), F_CORE('Maj 3rd (Bright)'), F_CORE('5th (Strong)'), F_CORE('8')],
          shapeSummary: 'Open, confident harmony',
          compare: { leftLabel: 'Major 3rd', leftNote: 'Bright & happy', rightLabel: '5th', rightNote: 'Warm power' },
        },
        points: [
          { label: 'PAY ATTENTION', text: 'Listen to the 2nd note (Major 3rd) — it gives the chord its sunny lift.', tone: 'focus' },
          { label: 'AVOID', text: 'Do not rush between notes; let each tone ring briefly so your ear absorbs the chord.', tone: 'avoid' },
        ],
        spoken: () =>
          'Hit hear bright sound to lock the four-note chime in your head. That second note, the major third, is what gives major chords their open, lifted feel.',
      },
      {
        tag: 'PRACTICE PLAN',
        title: 'Stay on G Major then C Major — play any string',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }],
        primarySemis: [4, 7, 12],
        audioSemis: [0, 4, 7, 12],
        audioLabel: 'G MAJOR 1–3–5–8',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd, 5th & Octave', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G Major ×3 runs'), F_STEP('→'), F_CORE('C Major ×3 runs'), F_STEP('Any String')],
          shapeSummary: 'Guide → Box Hint → Clean',
        },
        points: [
          { label: 'FREEDOM', text: 'Any matching G, B, D, or high G string works — green dots show the easy box.', tone: 'focus' },
          { label: 'OCTAVE RULE', text: 'On step 4 (Octave), play higher than your Root rather than repeating the same low note.', tone: 'avoid' },
        ],
        spoken: () =>
          'In this drill you stay on G major for three smooth runs in order: root, third, fifth, octave, then do the same on C major. Any string works — just make sure your octave step climbs higher than the root.',
      },
    ],
  },
  {
    levelId: 'learn-int-maj3',
    stageTag: 'Stage 4 · Essential Intervals',
    title: 'Major 3rd Interval',
    subtitle: '4 half steps above Root · The note that makes chords Major',
    slides: [
      {
        tag: 'THE CONCEPT',
        title: 'Why the 3rd is the emotional steering wheel',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }, { label: 'D', pc: 2 }],
        contextSemis: SCALES['major scale'],
        primarySemis: [4],
        audioSemis: [0, 4, 0, 4],
        audioLabel: 'ROOT → MAJ 3RD',
        legend: LEGEND_MAJOR_CORE,
        diagram: {
          formulaSteps: [F_ROOT('Root (0)'), F_STEP('+4 half steps'), F_CORE('Major 3rd')],
          shapeSummary: '4 frets up same string OR +1 str, -1 fret',
        },
        points: [
          { label: 'WHAT IT IS', text: 'Count 4 frets up from the Root and you hit the Major 3rd.' },
          { label: 'WHY IT MATTERS', text: 'Over a band chord, hitting the Major 3rd instantly defines the harmony cleanly.', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `The major third sits four half steps above the root. Starting on ${r} at ${s} string fret ${f}, it is the single note that makes a chord feel bright and major.`,
      },
      {
        tag: 'TWO NECK SHAPES',
        title: 'Across strings (-1 fret) vs same string (+4 frets)',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }, { label: 'A', pc: 9 }],
        primarySemis: [4],
        audioSemis: [0, 4, 7],
        audioLabel: 'SHAPE SOUND',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major 3rd', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_STEP('1 str up, 1 fret back'), F_CORE('Maj 3rd (Box)')],
          shapeSummary: 'Diagonal back-step',
          compare: { leftLabel: 'Cross-string', leftNote: '+1 str, -1 fret', rightLabel: 'Same string', rightNote: '+4 frets up' },
        },
        points: [
          { label: 'PRIMARY SHAPE', text: 'Place middle finger on Root; index drops naturally 1 string up, 1 fret back.', tone: 'focus' },
          { label: 'OPEN ROOT CATCH', text: 'If Root is open (fret 0), you cannot go 1 fret back — use fret 4 on the next or same string.', tone: 'avoid' },
        ],
        spoken: () =>
          'Your best hand shortcut is one string up and one fret back toward the nut. If you start on a fret-zero open string, shift up to a fretted root or count four frets higher instead.',
      },
      {
        tag: 'HEAR THE LIFT',
        title: 'Major 3rd vs Perfect 5th side by side',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }],
        primarySemis: [4],
        flavorSemis: [7],
        audioSemis: [0, 4, 0, 7, 0, 4],
        audioLabel: '3RD vs 5TH',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major 3rd', color: 'primary' },
          { label: '5th comparison', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_CORE('Major 3rd (Sweet)'), F_FLAV('5th (Open Power)')],
          shapeSummary: 'Color vs Stability',
        },
        points: [
          { label: 'LISTEN CLOSELY', text: 'The 5th sounds hollow and steady; the Major 3rd adds warmth and color.', tone: 'focus' },
          { label: 'REAL PLAYING', text: 'Bassists & guitarists outline whole chord changes using only Roots and 3rds.' },
        ],
        spoken: () =>
          'Compare the sound of the third and fifth right here. While the fifth feels wide and steady, the major third gives you the sweet vocal melody inside the chord.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'G Major 3rd & C Major 3rd on any string',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }],
        primarySemis: [4],
        audioSemis: [0, 4],
        audioLabel: 'G → B (MAJ 3RD)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major 3rd', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G → B'), F_STEP('then'), F_CORE('C → E')],
          shapeSummary: 'Any string · Box hint optional',
        },
        points: [
          { label: 'LOOK FOR', text: 'G + Maj 3rd = B. C + Maj 3rd = E.', tone: 'focus' },
          { label: 'NO PRESSURE', text: 'Start with guided green dots on G and C before testing your ear cleanly.' },
        ],
        spoken: () =>
          'Let us play it. For G major the third is B, and for C major the third is E. Play any string that rings clean and clear.',
      },
    ],
  },
  {
    levelId: 'learn-int-5th',
    stageTag: 'Stage 4 · Essential Intervals',
    title: 'Perfect 5th Interval',
    subtitle: '7 half steps above Root · The universal power-chord anchor',
    slides: [
      {
        tag: 'THE CONCEPT',
        title: 'The strongest groove interval in music',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }, { label: 'A', pc: 9 }],
        contextSemis: SCALES['major scale'],
        primarySemis: [7],
        audioSemis: [0, 7, 0, 7],
        audioLabel: 'ROOT → 5TH',
        legend: LEGEND_MAJOR_CORE,
        diagram: {
          formulaSteps: [F_ROOT('Root (0)'), F_STEP('+7 half steps'), F_CORE('Perfect 5th')],
          shapeSummary: 'Rock solid over Major OR Minor chords',
        },
        points: [
          { label: 'WHAT IT IS', text: 'A Perfect 5th sits 7 half steps above the Root.' },
          { label: 'WHY IT MATTERS', text: 'It fits equally well over Major and Minor chords — the backbone of bass grooves and rock riffs.', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `The perfect fifth sits seven half steps above the root. From ${r} on ${s} string fret ${f}, it blends smoothly whether the band plays major or minor.`,
      },
      {
        tag: 'POWER SHAPE',
        title: 'The classic diagonal: 1 string up, 2 frets up',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }, { label: 'D', pc: 2 }],
        primarySemis: [7],
        flavorSemis: [-5],
        audioSemis: [0, 7, 12, 7, 0],
        audioLabel: 'POWER TRIAD',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '5th (+1 str, +2 fr)', color: 'primary' },
          { label: 'Low 5th (same fret)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_STEP('+1 str, +2 frets'), F_CORE('5th (+7)')],
          shapeSummary: 'Index on Root → Ring/Pinky on 5th',
          compare: { leftLabel: 'Up to 5th', leftNote: '+1 str, +2 frets', rightLabel: 'Same fret below', rightNote: '5th sits right under Root' },
        },
        points: [
          { label: 'FRETBOARD SECRET', text: 'Look one string LOWER at the exact same fret — that is also the 5th (a fifth down)!', tone: 'focus' },
          { label: 'AVOID', text: 'Watch out for 1 string up, 1 fret up (+6 half steps) — that is a clashy tritone, not the 5th.', tone: 'avoid' },
        ],
        spoken: () =>
          'Picture the classic power chord: one string higher and two frets up. Bonus trick: on standard fourths tuning, the exact same fret one string lower is also your fifth.',
      },
      {
        tag: 'GROOVE CONTEXT',
        title: 'Alternating Root–5th creates instant bass motion',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }],
        primarySemis: [7, 12],
        audioSemis: [0, 7, 0, 7, 12],
        audioLabel: 'GROOVE PATTERN',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '5th & Octave', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('R (Beat 1)'), F_CORE('5th (Beat 2)'), F_ROOT('R (Beat 3)'), F_CORE('5th (Beat 4)')],
          shapeSummary: 'Country, Rock, Disco & Funk staple',
        },
        points: [
          { label: 'WHY IT GROOVES', text: 'Jumping cleanly between Root and 5th adds energy without ever changing the chord flavor.' },
          { label: 'RECALL NAMES', text: 'G → D and C → G are two fifth pairs you will play constantly.', tone: 'focus' },
        ],
        spoken: () =>
          'Alternating between root and fifth drives country, rock, and funk grooves. In this drill, remember G to D and C to G.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'G 5th (D) & C 5th (G) on any string',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'C', pc: 0 }],
        primarySemis: [7],
        audioSemis: [0, 7],
        audioLabel: 'G → D (5TH)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '5th', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G → D'), F_STEP('then'), F_CORE('C → G')],
          shapeSummary: 'Any string accepted',
        },
        points: [
          { label: 'BOX TIP', text: 'Even though any string passes, try the 1-string-up, 2-frets-up shape first!', tone: 'focus' },
          { label: 'BUILD SPEED', text: 'Spot the geometry with your eyes before your finger lands.' },
        ],
        spoken: () =>
          'Start with the guided green box on G then C, and try locking in that one-string-up, two-frets-up power shape.',
      },
    ],
  },
  {
    levelId: 'learn-min-pattern',
    stageTag: 'Stage 4 · Essential Intervals',
    title: 'Minor Arpeggio Pattern',
    subtitle: 'Just 1 fret lower on the 3rd · Visual 1–♭3–5–8 shape',
    slides: [
      {
        tag: 'THE BIG TRICK',
        title: 'One single fret separates Major from Minor',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }, { label: 'E', pc: 4 }, { label: 'G', pc: 7 }],
        contextSemis: SCALES['natural minor scale'],
        primarySemis: [3, 7, 12],
        flavorSemis: [4],
        audioSemis: [0, 4, 7, 0, 3, 7],
        audioLabel: 'MAJ vs MIN',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor 3, 5 & Octave', color: 'primary' },
          { label: 'Major 3rd (1 fr up)', color: 'flavor' },
          { label: 'Natural Minor scale', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_FLAV('♭3rd (-1 fr)'), F_CORE('5th'), F_CORE('Octave')],
          shapeSummary: 'Root, 5th & Octave stay identical to Major!',
        },
        points: [
          { label: 'SIMPLE RULE', text: 'Minor keeps the exact same Root, 5th, and Octave — only the 3rd drops down 1 fret.', tone: 'focus' },
          { label: 'WHY IT HELPS', text: 'You do not learn Minor from scratch; just tweak your Major box by one half step.' },
        ],
        spoken: (r, s, f) =>
          `You already know the major shape, so minor is easy. Keep the root, fifth, and octave in the exact same places on ${r} at ${s} string fret ${f}, and simply lower the third by one fret.`,
      },
      {
        tag: 'GRAPHICAL BOX',
        title: 'Two easy ways to grab the Minor 3rd in the box',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }],
        primarySemis: [3, 7, 12],
        audioSemis: [0, 3, 7, 12],
        audioLabel: 'MINOR BOX',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor 3, 5 & Octave', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Index on R'), F_FLAV('Pinky +3 fr (same str)'), F_CORE('Ring 5th'), F_CORE('Octave')],
          shapeSummary: 'Zero hand shifting required',
          compare: { leftLabel: 'Same string (Fast)', leftNote: '+3 frets up with pinky', rightLabel: 'Next string', rightNote: '+1 str, 2 frets back' },
        },
        points: [
          { label: 'FINGER SAVER', text: 'Reaching 3 frets up on the same string with your pinky keeps your whole Minor shape stacked cleanly.', tone: 'focus' },
          { label: 'AVOID', text: 'Do not collapse back to the Major 3rd when climbing quickly up to the 5th.', tone: 'avoid' },
        ],
        spoken: () =>
          'With your index finger anchored on the root, your pinky grabs the minor third three frets up on the same string, leaving your middle and ring fingers free for the fifth and octave.',
      },
      {
        tag: 'MOOD & EAR',
        title: 'Hearing the soulful, darker Minor color',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }],
        primarySemis: [3, 7, 12],
        audioSemis: [0, 3, 7, 12, 7, 3, 0],
        audioLabel: 'MINOR UP & DOWN',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor arpeggio tones', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A Minor'), F_FLAV('A · C · E · A'), F_STEP('|'), F_CORE('D Minor: D · F · A · D')],
          shapeSummary: 'Moody, bluesy & expressive',
        },
        points: [
          { label: 'KEY PAIRS', text: 'A Minor = A–C–E–A. D Minor = D–F–A–D.', tone: 'focus' },
          { label: 'EAR CHECK', text: 'Hear how that flat 3rd immediately turns bright into moody.' },
        ],
        spoken: () =>
          'Listen to how dark and soulful A minor and D minor sound compared to major. That flat third creates an instant blues and rock mood.',
      },
      {
        tag: 'PRACTICE PLAN',
        title: 'A Minor ×3 runs then D Minor ×3 runs (any string)',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }],
        primarySemis: [3, 7, 12],
        audioSemis: [0, 3, 7, 12],
        audioLabel: 'A MINOR 1–♭3–5–8',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '♭3rd, 5th & Octave', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A Minor ×3'), F_STEP('→'), F_FLAV('D Minor ×3'), F_STEP('Any String')],
          shapeSummary: 'Root → ♭3rd → 5th → Octave in order',
        },
        points: [
          { label: 'FLOW SMOOTHLY', text: 'Walk straight up Root → ♭3rd → 5th → Octave without rushing.', tone: 'focus' },
          { label: 'ANY STRING', text: 'Play on any string — green dots mark the comfortable 1-position box.' },
        ],
        spoken: () =>
          'Just like the major lesson, stay on A minor for three ascending runs in order, then shift to D minor for three runs. Any string is accepted.',
      },
    ],
  },
  {
    levelId: 'learn-int-min3',
    stageTag: 'Stage 4 · Essential Intervals',
    title: 'Minor 3rd Interval',
    subtitle: '3 half steps above Root · The dark partner to the Major 3rd',
    slides: [
      {
        tag: 'THE CONCEPT',
        title: '3 half steps above Root = instant Minor',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }, { label: 'E', pc: 4 }],
        contextSemis: SCALES['natural minor scale'],
        primarySemis: [3],
        flavorSemis: [4],
        audioSemis: [0, 3, 0, 3],
        audioLabel: 'ROOT → ♭3RD',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor 3rd (+3)', color: 'primary' },
          { label: 'Major 3rd (+4)', color: 'flavor' },
          { label: 'Minor scale context', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root (0)'), F_STEP('+3 half steps'), F_FLAV('Minor 3rd (♭3)')],
          shapeSummary: '1 fret tighter than Major 3rd',
        },
        points: [
          { label: 'WHAT IT IS', text: 'The Minor 3rd (♭3) sits just 3 frets above the Root.' },
          { label: 'WHY IT MATTERS', text: 'It is the first jump in the Minor Pentatonic, Blues, and Natural Minor scales.', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `The minor third is three half steps above the root — one fret lower than the major third. From ${r} on ${s} string fret ${f}, it kicks off both minor chords and minor pentatonic lines.`,
      },
      {
        tag: 'GRAPHICAL SHAPES',
        title: '+3 frets (same string) or +1 str, -2 frets',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }],
        primarySemis: [3],
        audioSemis: [0, 3, 7],
        audioLabel: 'MINOR SHAPE',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor 3rd (+3)', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Index (R)'), F_FLAV('+3 fr same str'), F_STEP('OR'), F_FLAV('+1 str, -2 fr')],
          shapeSummary: 'Same-string pinky stretch is easiest',
        },
        points: [
          { label: 'EASIEST GRIP', text: 'Put index finger on Root and pinky 3 frets up on the same string.', tone: 'focus' },
          { label: 'NUT LIMIT', text: 'On fret-1 roots (like F or B♭), -2 frets runs out of neck — use +3 on the same string!', tone: 'avoid' },
        ],
        spoken: () =>
          'Your cleanest minor-third grip is index on the root and pinky three frets higher on the same string. Or step one string up and two frets back whenever you have room.',
      },
      {
        tag: 'EAR CONTRAST',
        title: 'Spot Major vs Minor in one half step',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }, { label: 'G', pc: 7 }],
        primarySemis: [3],
        flavorSemis: [4],
        audioSemis: [0, 3, 0, 4, 0, 3],
        audioLabel: '♭3 vs MAJ 3',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor 3rd', color: 'primary' },
          { label: 'Major 3rd contrast', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A → C (♭3rd)'), F_STEP('vs'), F_FLAV('A → C♯ (Maj 3rd)')],
          shapeSummary: 'D Minor: D → F (♭3rd)',
        },
        points: [
          { label: 'NOTE PAIRS', text: 'A → C and D → F are classic natural minor 3rd pairs with zero sharps/flats.', tone: 'focus' },
          { label: 'AVOID', text: 'Do not confuse Minor 3rd (+3) with 2nd (+2, one whole step).' , tone: 'avoid' },
        ],
        spoken: () =>
          'Hear A to C against A to C sharp. Both pairs in your drill, A to C and D to F, use clean natural notes with no sharps or flats.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'A ♭3rd (C) & D ♭3rd (F) on any string',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }],
        primarySemis: [3],
        audioSemis: [0, 3],
        audioLabel: 'A → C (♭3RD)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor 3rd', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A → C'), F_STEP('then'), F_FLAV('D → F')],
          shapeSummary: 'Any string accepted',
        },
        points: [
          { label: 'MENTAL CUE', text: 'Picture the Minor box first, then drop straight onto the ♭3rd.', tone: 'focus' },
          { label: 'RELAX', text: 'Any string works — guided green dots kick things off.' },
        ],
        spoken: () =>
          'Jump in when ready: find C above A, then F above D, anywhere on the fretboard.',
      },
    ],
  },
  {
    levelId: 'learn-int-7th',
    stageTag: 'Stage 4 · Essential Intervals',
    title: 'Flat 7th & Major 7th',
    subtitle: 'Anchor on the Octave · Step back 1 or 2 frets',
    slides: [
      {
        tag: 'THE SHORTCUT',
        title: 'Never count up 10 or 11 frets — look back from the Octave',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'A', pc: 9 }, { label: 'C', pc: 0 }],
        primarySemis: [10, 12],
        flavorSemis: [11],
        audioSemis: [0, 12, 11, 10],
        audioLabel: 'OCT → MAJ7 → ♭7',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Octave & ♭7 (-2 fr)', color: 'primary' },
          { label: 'Major 7th (-1 fr)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Root'), F_STEP('→'), F_CORE('Octave'), F_FLAV('-1 fr = Maj 7'), F_CORE('-2 fr = ♭7')],
          shapeSummary: '2 frets back from Octave = directly above Root!',
        },
        points: [
          { label: 'GENIUS TRICK', text: 'Find your Octave (+2 str, +2 fr): step 1 fret left for Maj 7th, or 2 frets left for ♭7th.', tone: 'focus' },
          { label: 'VISUAL BONUS', text: 'Because the Octave is +2 frets up, stepping 2 frets back puts ♭7th at the EXACT same fret as Root, 2 strings higher!' },
        ],
        spoken: (r, s, f) =>
          `Never count up ten or eleven frets for a seventh. Picture your octave two strings and two frets above ${r} at ${s} string fret ${f}, then simply walk back one fret for major seven, or two frets for flat seven.`,
      },
      {
        tag: 'FLAT 7TH (♭7)',
        title: 'Flat 7th: Blues, Funk & Dominant tension',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'A', pc: 9 }],
        primarySemis: [10],
        audioSemis: [0, 7, 10, 12],
        audioLabel: 'G → F (♭7)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Flat 7th (+10)', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G'), F_STEP('2 frets below G octave'), F_CORE('F (♭7th)')],
          shapeSummary: '+2 strings, SAME fret as Root',
        },
        points: [
          { label: 'SOUND', text: 'Raw, groovy, slightly gritty pull — essential for Blues, Funk, and Dominant 7 chords.', tone: 'focus' },
          { label: 'NOTE CHECK', text: 'G Major 7 is F♯; flatten it 1 fret to F natural for G ♭7th.' },
        ],
        spoken: () =>
          'Flat seven sits two frets below the octave — at the exact same fret as your root, two strings higher. For G, the flat seventh is F natural, giving that punchy funk and blues tension.',
      },
      {
        tag: 'MAJOR 7TH (MAJ 7)',
        title: 'Major 7th: Dreamy Jazz & Neo-Soul sparkle',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'G', pc: 7 }],
        primarySemis: [11],
        audioSemis: [0, 4, 7, 11, 12],
        audioLabel: 'A → G♯ (MAJ 7)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major 7th (+11)', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A'), F_STEP('1 fret below A octave'), F_FLAV('G♯ (Maj 7th)')],
          shapeSummary: 'Right next door to the Octave',
        },
        points: [
          { label: 'SOUND', text: 'Lush, romantic, glassy tone that wants to float right into the Octave.', tone: 'focus' },
          { label: 'AVOID CONFUSION', text: 'Maj 7th (G♯ above A) is 11 half steps up; ♭7th (G above A) is 10.', tone: 'avoid' },
        ],
        spoken: () =>
          'Major seven hugs just one fret underneath the octave, creating that dreamy jazz and soul sparkle. Above note A, it is G sharp.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Hear both: G ♭7th (F) & A Maj 7th (G♯)',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'A', pc: 9 }],
        primarySemis: [10],
        flavorSemis: [11],
        audioSemis: [0, 10, 12, 0, 11, 12],
        audioLabel: 'COMPARE 7THS',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '♭7th (-2 from Oct)', color: 'primary' },
          { label: 'Maj 7th (-1 from Oct)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G → F (♭7th)'), F_STEP('then'), F_FLAV('A → G♯ (Maj 7)')],
          shapeSummary: 'Any string accepted',
        },
        points: [
          { label: 'EASY CHECK', text: 'Ask yourself: 1 fret below Octave (Maj 7) or 2 frets below Octave (♭7)?', tone: 'focus' },
          { label: 'ANY STRING', text: 'Play on any string — green dots guide your eye first.' },
        ],
        spoken: () =>
          'In this lesson you alternate G flat seven, which is F, and A major seven, which is G sharp. Always anchor on the octave first.',
      },
    ],
  },

  // =========================================================================
  // STAGE 5 · CORE SCALES
  // =========================================================================
  {
    levelId: 'learn-a-min-pent',
    stageTag: 'Stage 5 · Core Scales',
    title: 'A Minor Pentatonic Box',
    subtitle: '5 safe notes ("Penta" = 5) · The #1 soloing & groove box on neck',
    slides: [
      {
        tag: 'WHY IT WORKS',
        title: '5 notes that almost never sound wrong',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'E', pc: 4 }, { label: 'G', pc: 7 }, { label: 'D', pc: 2 }],
        contextSemis: SCALES['natural minor scale'],
        primarySemis: [3, 5, 7, 10, 12],
        audioSemis: [0, 3, 5, 7, 10, 12],
        audioLabel: 'MIN PENT SCALE',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Pentatonic box', color: 'primary' },
          { label: 'Skipped tension notes', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('1 (A)'), F_CORE('♭3 (C)'), F_CORE('4 (D)'), F_CORE('5 (E)'), F_CORE('♭7 (G)'), F_ROOT('8 (A)')],
          shapeSummary: 'Removes the 2nd & ♭6th clashes',
        },
        points: [
          { label: 'THE SECRET', text: 'By cutting 2 clashing notes out of the 7-note minor scale, every remaining note harmonizes effortlessly.', tone: 'focus' },
          { label: 'REAL USE', text: 'Rock, Blues, Pop, Funk, and R&B solos live inside this exact 5-note box.' },
        ],
        spoken: (r, s, f) =>
          `Penta means five. Starting on ${r} at ${s} string fret ${f}, the minor pentatonic strips away the two tensest scale notes, leaving five rock-solid notes that sound great in almost any order.`,
      },
      {
        tag: 'THE BOX SHAPE',
        title: 'Clean 2-notes-per-string physical grid',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'G', pc: 7 }],
        primarySemis: [3, 5, 7, 10, 12],
        audioSemis: [0, 3, 5, 7, 10, 12, 10, 7, 5, 3, 0],
        audioLabel: 'UP & DOWN BOX',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Box pattern', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Str 1: R + ♭3 (+3)'), F_STEP('→'), F_CORE('Str 2: 4 + 5 (+2)'), F_STEP('→'), F_CORE('Str 3: ♭7 + R (+2)')],
          shapeSummary: 'Wide stretch (+3) on root string, compact (+2) on top two',
        },
        points: [
          { label: 'FINGER GRID', text: 'Index locks onto the left wall (fret 5 for A). Pinky hits +3 on bottom string; ring hits +2 on top strings!', tone: 'focus' },
          { label: 'NO SHIFTING', text: 'One hand position plays all 6 notes from Root up to Octave.' },
        ],
        spoken: () =>
          'Look at the box geometry: two notes per string. Keep your index finger glued to the left wall at fret five. Use pinky three frets up on the bottom string, then ring finger two frets up on the next two strings.',
      },
      {
        tag: 'INSIDE THE BOX',
        title: 'Notice your Minor Arpeggio sitting inside the scale',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }],
        contextSemis: [5, 10],
        primarySemis: [3, 7, 12],
        audioSemis: [0, 3, 7, 12, 10, 5, 0],
        audioLabel: 'ARP + SCALE',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Chord tones (1–♭3–5–8)', color: 'primary' },
          { label: 'Color notes (4, ♭7)', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A'), F_CORE('C'), F_STEP('D'), F_CORE('E'), F_STEP('G'), F_ROOT('A')],
          shapeSummary: '1, ♭3 & 5 are your resting notes; 4 & ♭7 connect them',
        },
        points: [
          { label: 'MUSICAL TIP', text: 'Land phrases on Root, ♭3rd, or 5th — use 4th and ♭7th as bridges between them.', tone: 'focus' },
          { label: 'AVOID', text: 'Do not use wrong fingers on fret 8 — keep index on 5 and pinky on 8.', tone: 'avoid' },
        ],
        spoken: () =>
          'Notice how the A minor arpeggio from Stage 4 sits right inside this box: A, C, E, and high A are your home bases, while D and G smooth the motion between them.',
      },
      {
        tag: 'MOVEABLE POWER',
        title: 'Shift the whole grid to play any Minor key',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'G', pc: 7 }, { label: 'E', pc: 4 }, { label: 'D', pc: 2 }],
        primarySemis: [3, 5, 7, 10, 12],
        audioSemis: [0, 3, 5, 7, 10, 12],
        audioLabel: 'BOX SOUND',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor Pentatonic', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Fret 5 = A Min'), F_STEP('|'), F_CORE('Fret 3 = G Min'), F_STEP('|'), F_CORE('Fret 7 = B Min')],
          shapeSummary: 'One shape → all 12 Minor keys',
        },
        points: [
          { label: 'TRY ROOT BUTTONS', text: 'Tap G, A, D, or E above to watch this exact same box slide intact along the neck.', tone: 'focus' },
          { label: 'DRILL NEXT', text: 'Walk the A Minor Pentatonic box with green dots first, then clean unguided ascent.' },
        ],
        spoken: () =>
          'Tap the root buttons above to watch the exact same pattern slide up and down the neck intact. Now walk the A minor pentatonic box smoothly.',
      },
    ],
  },
  {
    levelId: 'learn-c-maj-pent',
    stageTag: 'Stage 5 · Core Scales',
    title: 'C Major Pentatonic Box',
    subtitle: 'Bright, singing 5-note scale · Relative twin of A Minor Pentatonic',
    slides: [
      {
        tag: 'THE CONCEPT',
        title: 'Open, uplifting, soulful sound (zero tension notes)',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }, { label: 'D', pc: 2 }],
        contextSemis: SCALES['major scale'],
        primarySemis: [2, 4, 7, 9, 12],
        audioSemis: [0, 2, 4, 7, 9, 12],
        audioLabel: 'MAJ PENT',
        legend: LEGEND_MAJOR_CORE,
        diagram: {
          formulaSteps: [F_ROOT('1 (C)'), F_CORE('2 (D)'), F_CORE('3 (E)'), F_CORE('5 (G)'), F_CORE('6 (A)'), F_ROOT('8 (C)')],
          shapeSummary: 'Major Triad (1–3–5) + warm 2nd & 6th',
        },
        points: [
          { label: 'WHAT IT IS', text: 'Takes the Major scale and removes the half-step tension notes (4th and 7th).' },
          { label: 'WHERE IT SHINES', text: 'Gospel, Country, Pop, Motown, and melodic bass fills.', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `The major pentatonic starts on ${r} at ${s} string fret ${f}. It keeps your major triad notes — root, third, fifth — and adds the warm second and sixth for a bright, singing sound.`,
      },
      {
        tag: 'THE BOX SHAPE',
        title: 'Clean 3-string frame starting on the Root',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }],
        primarySemis: [2, 4, 7, 9, 12],
        audioSemis: [0, 2, 4, 7, 9, 12, 9, 7, 4, 2, 0],
        audioLabel: 'C MAJ PENT BOX',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'C Major Pentatonic', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C · D'), F_STEP('→'), F_CORE('E · G · A'), F_STEP('→'), F_ROOT('C (Oct)')],
          shapeSummary: 'Fret-3 C root frame (+2 on A str, -1..+4 on top)',
        },
        points: [
          { label: 'STARTING ANCHOR', text: 'Index starts at fret 3 (A string = C); let your middle and pinky cover fret 3 → 5 smoothly.', tone: 'focus' },
          { label: 'INSIDE C MAJOR', text: 'Notice C (Root), E (3rd), and G (5th) anchoring every line.' },
        ],
        spoken: () =>
          'On the C major pentatonic box, anchor your hand cleanly over frets two through five. Play C and D, drop across E, G, and A, and finish on the C octave.',
      },
      {
        tag: 'RELATIVE TWIN SECRET',
        title: 'C Major Pentatonic = A Minor Pentatonic (same 5 notes!)',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'A', pc: 9 }],
        primarySemis: [2, 4, 7, 9, 12],
        flavorSemis: [9],
        audioSemis: [0, 2, 4, 7, 9, 12],
        audioLabel: 'HEAR RELATIVE',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'Shared 5 notes', color: 'primary' },
          { label: 'Relative Minor (A)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C Major: C D E G A'), F_STEP('==='), F_FLAV('A Minor: A C D E G')],
          shapeSummary: 'Same notes — different home base!',
          compare: { leftLabel: 'Anchor on C', leftNote: 'Sounds sunny (Major)', rightLabel: 'Anchor on A', rightNote: 'Sounds moody (Minor)' },
        },
        points: [
          { label: 'HUGE SHORTCUT', text: 'Once you know A Minor Pentatonic, you already know every note of C Major Pentatonic!', tone: 'focus' },
          { label: 'AVOID', text: 'Make sure your phrases start and resolve on C (not A) so it sounds truly Major.', tone: 'avoid' },
        ],
        spoken: () =>
          'Here is the secret weapon of fretboard theory: C major pentatonic has the exact same five notes as A minor pentatonic — C, D, E, G, and A. Starting and ending on C makes the exact same notes sound bright and happy.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Walk C Major Pentatonic cleanly',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }],
        primarySemis: [2, 4, 7, 9, 12],
        audioSemis: [0, 2, 4, 7, 9, 12],
        audioLabel: 'C D E G A C',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'Scale notes', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C'), F_CORE('D'), F_CORE('E'), F_CORE('G'), F_CORE('A'), F_ROOT('C')],
          shapeSummary: 'Guided walk first, then clean ascent',
        },
        points: [
          { label: 'SMOOTH TONE', text: 'Keep fingers curled close behind each fret wire for singing sustain.', tone: 'focus' },
          { label: 'EAR GOAL', text: 'Hear that clean, joyful contrast against A Minor Pentatonic.' },
        ],
        spoken: () =>
          'Listen once more to C, D, E, G, A, C. Follow the green box guide first, then ascend smoothly on your own.',
      },
    ],
  },
  {
    levelId: 'learn-a-blues',
    stageTag: 'Stage 5 · Core Scales',
    title: 'A Blues Scale Box',
    subtitle: 'Minor Pentatonic + 1 blue note (♭5) · Classic blues attitude',
    slides: [
      {
        tag: 'THE BLUE NOTE',
        title: 'Take Minor Pentatonic and add ONE spice note: ♭5 (D♯ / E♭)',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'E', pc: 4 }, { label: 'G', pc: 7 }],
        primarySemis: [3, 5, 7, 10, 12],
        flavorSemis: [6],
        audioSemis: [0, 3, 5, 6, 7, 10, 12],
        audioLabel: 'BLUES SCALE',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Minor Pentatonic', color: 'primary' },
          { label: 'Blue note (♭5 · D♯)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('1'), F_CORE('♭3'), F_CORE('4'), F_FLAV('♭5 (D♯)'), F_CORE('5'), F_CORE('♭7'), F_ROOT('8')],
          shapeSummary: 'Chromatic bridge between 4th (D) and 5th (E)',
        },
        points: [
          { label: 'THE MAGIC INGREDIENT', text: 'Only ONE extra note transforms Minor Pentatonic into the Blues scale: the ♭5 between the 4th and 5th.', tone: 'focus' },
          { label: 'NO RE-LEARNING', text: '90% of the shape is the exact Minor Pentatonic box you just mastered.' },
        ],
        spoken: (r, s, f) =>
          `You do not need a whole new scale for blues. Take your minor pentatonic box on ${r} at ${s} string fret ${f} and drop in just one extra passing note right between the fourth and fifth: the blue note, flat five.`,
      },
      {
        tag: 'GRAPHICAL WALK',
        title: 'Spot the 3-in-a-row chromatic crawl: D → D♯ → E',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'G', pc: 7 }],
        primarySemis: [3, 5, 7, 10, 12],
        flavorSemis: [6],
        audioSemis: [0, 3, 5, 6, 7, 6, 5, 3, 0],
        audioLabel: 'CHROMATIC PASS',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Pentatonic frame', color: 'primary' },
          { label: 'Blue note (♭5)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_CORE('4th (Fret 5)'), F_STEP('→'), F_FLAV('♭5 (Fret 6)'), F_STEP('→'), F_CORE('5th (Fret 7)')],
          shapeSummary: '3 adjacent frets on the middle string!',
        },
        points: [
          { label: 'VISUAL LINEUP', text: 'Frets 5, 6, 7 sit right next to each other (Index → Middle → Ring) on the middle string.', tone: 'focus' },
          { label: 'HOW TO USE ♭5', text: 'Pass *through* D♯ on your way up to E or back down to D — it resolves like magic.' },
        ],
        spoken: () =>
          'Notice how frets five, six, and seven line up right next to each other on the middle string: fourth, blue note, fifth. Play index, middle, ring straight across those three frets.',
      },
      {
        tag: 'PRO RULE',
        title: 'Slide through the blue note — never park on it',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }],
        primarySemis: [3, 5, 7, 10, 12],
        flavorSemis: [6],
        audioSemis: [5, 6, 7, 10, 12, 10, 7, 6, 5, 3, 0],
        audioLabel: 'BLUES LICKS',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Stable target notes', color: 'primary' },
          { label: 'Passing tension (♭5)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_FLAV('D♯ (Tension)'), F_STEP('resolves immediately →'), F_CORE('D or E (Release)')],
          shapeSummary: 'Tension + Release = Blues phrasing',
        },
        points: [
          { label: 'GOLDEN RULE', text: 'Treat D♯ as a quick springboard into E or D.', tone: 'focus' },
          { label: 'AVOID', text: 'Hanging for a whole bar on ♭5 clashes hard unless sliding right into the 4th or 5th.', tone: 'avoid' },
        ],
        spoken: () =>
          'Here is the golden rule of the blues scale: use the flat five as a quick passing note, never a resting note. Step straight through D sharp into D or E for instant blues phrasing.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'A Blues box (A – C – D – D♯ – E – G – A)',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }],
        primarySemis: [3, 5, 7, 10, 12],
        flavorSemis: [6],
        audioSemis: [0, 3, 5, 6, 7, 10, 12],
        audioLabel: 'FULL A BLUES',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Pentatonic', color: 'primary' },
          { label: 'Blue note (D♯)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A'), F_CORE('C'), F_CORE('D'), F_FLAV('D♯'), F_CORE('E'), F_CORE('G'), F_ROOT('A')],
          shapeSummary: '7-note blues run',
        },
        points: [
          { label: 'LISTEN', text: 'Catch that slick chromatic color on step 4 (D♯)!', tone: 'focus' },
          { label: 'TECHNIQUE', text: 'Stay inside the 4-fret box around fret 5.' },
        ],
        spoken: () =>
          'Here is the full A blues scale: A, C, D, D sharp, E, G, A. Follow the green box and nail that chromatic middle-string roll.',
      },
    ],
  },
  {
    levelId: 'learn-c-major',
    stageTag: 'Stage 5 · Core Scales',
    title: 'C Major Scale (Ionian)',
    subtitle: 'The master 7-note ruler · Whole/Half step pattern for all music theory',
    slides: [
      {
        tag: 'THE FORMULA',
        title: 'Whole–Whole–Half–Whole–Whole–Whole–Half (W–W–H–W–W–W–H)',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }],
        primarySemis: [2, 4, 7, 9, 12],
        flavorSemis: [5, 11],
        audioSemis: [0, 2, 4, 5, 7, 9, 11, 12],
        audioLabel: 'MAJOR SCALE',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'Whole-step neighbors', color: 'primary' },
          { label: 'Half-step sparks (4th & 7th)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C'), F_STEP('W'), F_CORE('D'), F_STEP('W'), F_CORE('E'), F_FLAV('H → F'), F_STEP('W'), F_CORE('G'), F_STEP('W'), F_CORE('A'), F_STEP('W'), F_CORE('B'), F_FLAV('H → C')],
          shapeSummary: '2 half-step sparks: E–F (3→4) and B–C (7→8)',
        },
        points: [
          { label: 'ONE FORMULA', text: 'Every Major scale in music follows W–W–H–W–W–W–H — on C Major, that gives zero sharps or flats!' },
          { label: 'HALF-STEP PAIRS', text: 'Remember from Stage 1: E–F and B–C are 1 fret apart — they create the forward pull in Major!', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `Every chord name and interval is measured against the major scale: whole, whole, half, whole, whole, whole, half. Starting on ${r} at ${s} string fret ${f}, those two half steps between E and F, and B and C, give major its smooth pull.`,
      },
      {
        tag: 'GRAPHICAL BOX',
        title: '1-octave 3-string finger pattern',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }, { label: 'D', pc: 2 }],
        primarySemis: [2, 4, 5, 7, 9, 11, 12],
        audioSemis: [0, 2, 4, 5, 7, 9, 11, 12],
        audioLabel: 'ASCENDING BOX',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Scale degrees 2–8', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Str 1: 1 (2) 2'), F_STEP('→'), F_CORE('Str 2: 3 4 5'), F_STEP('→'), F_CORE('Str 3: 6 7 8')],
          shapeSummary: 'Middle-finger start on Root keeps all 8 notes in 1 position!',
        },
        points: [
          { label: 'MIDDLE FINGER START', text: 'Start Root (fret 3) with your MIDDLE finger so your index naturally catches fret 2 (E & B)!', tone: 'focus' },
          { label: 'SYMMETRY', text: 'Notice Str 2 (E–F–G) and Str 3 (A–B–C) share a clean 3-note grip.' },
        ],
        spoken: () =>
          'Pro fingering trick: start C on fret three with your middle finger, not your index. That lets your index reach fret two cleanly without shifting your hand.',
      },
      {
        tag: 'CONNECT TO STAGE 4',
        title: 'Your Major Triad (1–3–5–8) lives inside this scale',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }],
        contextSemis: [2, 5, 9, 11],
        primarySemis: [4, 7, 12],
        audioSemis: [0, 4, 7, 12, 11, 9, 7, 5, 4, 2, 0],
        audioLabel: 'CHORD + SCALE',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'Chord tones (C–E–G–C)', color: 'primary' },
          { label: 'Scale passing notes', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C'), F_STEP('D'), F_CORE('E (3rd)'), F_STEP('F'), F_CORE('G (5th)'), F_STEP('A B'), F_CORE('C (8)')],
          shapeSummary: 'Scale = Chord Tones + Passing Tones',
        },
        points: [
          { label: 'BIG REALIZATION', text: 'Scales are just arpeggio chord tones connected by passing notes!', tone: 'focus' },
          { label: 'PLAYING MELODIES', text: 'Land long notes on green/gold chord tones and breeze through grey passing notes.' },
        ],
        spoken: () =>
          'See how your C major arpeggio — C, E, G, high C — forms the skeleton inside the full scale. Treat chord tones as targets and the other notes as smooth steps between them.',
      },
      {
        tag: 'HALF-STEP LANDMARKS',
        title: 'Feel the leading tone B pulling into C',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }],
        contextSemis: [2, 4, 7, 9],
        primarySemis: [12],
        flavorSemis: [5, 11],
        audioSemis: [0, 4, 5, 4, 7, 11, 12],
        audioLabel: 'TENSION → HOME',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'Octave Home', color: 'primary' },
          { label: 'Half-step pulls (F, B)', color: 'flavor' },
          { label: 'Other scale tones', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_FLAV('F (4th)'), F_STEP('pulls down → E'), F_STEP('|'), F_FLAV('B (Maj 7th)'), F_STEP('pulls up → C')],
          shapeSummary: 'Why 4th & 7th give Major its forward motion',
        },
        points: [
          { label: 'EAR GUIDE', text: 'F pulls strongly back to E (the 3rd); B pulls 1 fret up right into high C!', tone: 'focus' },
          { label: 'AVOID', text: 'Do not play B♭ here — B natural at fret 4 sits 1 fret under high C.', tone: 'avoid' },
        ],
        spoken: () =>
          'Those two cyan notes — F and B — are what give the seven-note scale tension and resolution. Hear how B wants to climb one fret straight home into C.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Ascend C – D – E – F – G – A – B – C smoothly',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }],
        primarySemis: [2, 4, 5, 7, 9, 11, 12],
        audioSemis: [0, 2, 4, 5, 7, 9, 11, 12],
        audioLabel: 'C MAJOR SCALE',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: 'Major scale', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C'), F_CORE('D E F G A B'), F_ROOT('C')],
          shapeSummary: 'Keep one hand position over frets 2–5',
        },
        points: [
          { label: 'HAND FRAME', text: 'Index covers fret 2, Middle covers fret 3, Pinky covers fret 5.', tone: 'focus' },
          { label: 'RELAX', text: 'Follow the guided dots first, then repeat cleanly.' },
        ],
        spoken: () =>
          'Keep your index over fret two, middle on three, and pinky on five, and walk the C major scale cleanly from bottom to top.',
      },
    ],
  },
  {
    levelId: 'learn-a-minor',
    stageTag: 'Stage 5 · Core Scales',
    title: 'A Natural Minor Scale',
    subtitle: 'Aeolian mode · Same 7 notes as C Major, rooted on A',
    slides: [
      {
        tag: 'THE FORMULA',
        title: '3 lowered notes make the Minor sound: ♭3, ♭6, ♭7',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'D', pc: 2 }, { label: 'E', pc: 4 }],
        primarySemis: [2, 5, 7, 12],
        flavorSemis: [3, 8, 10],
        audioSemis: [0, 2, 3, 5, 7, 8, 10, 12],
        audioLabel: 'NATURAL MINOR',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Shared (2, 4, 5, 8)', color: 'primary' },
          { label: 'Dark colors (♭3, ♭6, ♭7)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A'), F_CORE('B'), F_FLAV('C (♭3)'), F_CORE('D'), F_CORE('E'), F_FLAV('F (♭6)'), F_FLAV('G (♭7)'), F_ROOT('A')],
          shapeSummary: 'W–H–W–W–H–W–W step pattern',
        },
        points: [
          { label: 'WHAT MAKES IT MINOR', text: 'Compared to Major, Natural Minor lowers the 3rd, 6th, and 7th by 1 fret (highlighted in cyan).', tone: 'focus' },
          { label: 'CLEAN KEY', text: 'On A Natural Minor, all 7 notes are natural letters: A B C D E F G A.' },
        ],
        spoken: (r, s, f) =>
          `Natural minor lowers three notes compared to major: the flat third, flat sixth, and flat seventh. Starting on ${r} at ${s} string fret ${f}, those three cyan dots create the full dramatic minor sound.`,
      },
      {
        tag: 'GRAPHICAL BOX',
        title: '3 notes on the first two strings, finishing on Octave',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'G', pc: 7 }],
        primarySemis: [2, 3, 5, 7, 8, 10, 12],
        audioSemis: [0, 2, 3, 5, 7, 8, 10, 12],
        audioLabel: 'A MINOR BOX',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Natural Minor scale', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Str 1: 5 · 7 · 8'), F_STEP('→'), F_CORE('Str 2: 5 · 7 · 8'), F_STEP('→'), F_CORE('Str 3: 5 · 7')],
          shapeSummary: 'Identical stretch (I–R–P) on Str 1 and Str 2!',
        },
        points: [
          { label: 'EASY SYMMETRY', text: 'Frets 5, 7, 8 repeat identically on the bottom two strings, then frets 5, 7 finish the octave!', tone: 'focus' },
          { label: 'ZERO SHIFTING', text: 'Once your index sits at fret 5, every single note is in reach.' },
        ],
        spoken: () =>
          'Look how symmetrical A minor is: frets five, seven, eight on the first string, the exact same five, seven, eight on the second string, and five, seven on the third string.',
      },
      {
        tag: 'RELATIVE CONNECTION',
        title: 'A Natural Minor shares every note with C Major',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'C', pc: 0 }],
        primarySemis: [2, 3, 5, 7, 8, 10, 12],
        flavorSemis: [3],
        audioSemis: [0, 3, 7, 12, 10, 8, 7, 5, 3, 2, 0],
        audioLabel: 'MINOR RESOLUTION',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Natural Minor tones', color: 'primary' },
          { label: 'Relative Major center (C)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A B C D E F G A'), F_STEP('==='), F_FLAV('C D E F G A B C')],
          shapeSummary: 'Every Major key has a twin Minor 3 frets lower',
        },
        points: [
          { label: 'PRO RULE', text: 'Find any Major key’s relative Minor simply by stepping 3 frets DOWN from its Root (C → A)!', tone: 'focus' },
          { label: 'HEAR THE DIFFERENCE', text: 'Emphasizing A, C, and E tells the listener this is dark A Minor, not C Major.' },
        ],
        spoken: () =>
          'Just like the pentatonics, A natural minor and C major share the exact same seven notes. Stepping three frets below any major root always reveals its relative minor.',
      },
      {
        tag: 'DRAMATIC FLAVOR',
        title: 'The ♭6 (F) sighing into the 5th (E)',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }],
        contextSemis: [2, 3, 5, 10, 12],
        primarySemis: [7],
        flavorSemis: [8],
        audioSemis: [0, 3, 7, 8, 7, 8, 10, 12],
        audioLabel: '♭6 → 5 PULL',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: '5th target (E)', color: 'primary' },
          { label: 'Dramatic ♭6th (F)', color: 'flavor' },
          { label: 'Scale tones', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_FLAV('♭6th (Fret 8)'), F_STEP('1 fret half-step sigh →'), F_CORE('5th (Fret 7)')],
          shapeSummary: 'Signature film-score & metal/rock pull',
        },
        points: [
          { label: 'SECRET SOUND', text: 'What separates Natural Minor from Dorian or Pentatonic is that F (♭6) pulling down to E!', tone: 'focus' },
          { label: 'AVOID', text: 'Watch your ring finger at fret 7 vs pinky at fret 8 — keep the ♭6 half-step tight.', tone: 'avoid' },
        ],
        spoken: () =>
          'Notice how F, the flat sixth at fret eight, sits just one fret above the fifth at fret seven. That half-step pull creates the signature cinematic minor sound.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Ascend A – B – C – D – E – F – G – A cleanly',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }],
        primarySemis: [2, 3, 5, 7, 8, 10, 12],
        audioSemis: [0, 2, 3, 5, 7, 8, 10, 12],
        audioLabel: 'A MINOR SCALE',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'Natural minor', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A'), F_CORE('B C D E F G'), F_ROOT('A')],
          shapeSummary: 'Frets 5 · 7 · 8 pattern on lower two strings',
        },
        points: [
          { label: 'FINGER DISCIPLINE', text: '5 = Index, 7 = Ring, 8 = Pinky across the bottom two strings.', tone: 'focus' },
          { label: 'START CLEAN', text: 'Walk the guided green dots first, then run it unassisted.' },
        ],
        spoken: () =>
          'Anchor your index at fret five and play five, seven, eight on the first two strings, then five, seven on the third string. Jump in whenever you are ready.',
      },
    ],
  },

  // =========================================================================
  // STAGE 6 · CHORDS, PROGRESSIONS & MODES
  // =========================================================================
  {
    levelId: 'learn-triads-cfga',
    stageTag: 'Stage 6 · Chords & Modes',
    title: 'Major Triads: C & F',
    subtitle: 'Stacking 3rds (1–3–5) · Move one shape cleanly across chord anchors',
    slides: [
      {
        tag: 'HOW CHORDS ARE BUILT',
        title: 'Skip every other scale note → instant Major Triad',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'F', pc: 5 }, { label: 'G', pc: 7 }],
        contextSemis: SCALES['major scale'],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7, 4, 0],
        audioLabel: 'C TRIAD (C–E–G)',
        legend: LEGEND_MAJOR_CORE,
        diagram: {
          formulaSteps: [F_ROOT('1 (Root)'), F_STEP('skip 2'), F_CORE('3 (Maj 3rd)'), F_STEP('skip 4'), F_CORE('5 (5th)')],
          shapeSummary: 'The 3 notes that define any Major chord',
        },
        points: [
          { label: 'CHORD MATH MADE SIMPLE', text: 'Take scale notes 1, 3, and 5: for C that is C–E–G; for F that is F–A–C.' },
          { label: 'WHY TRIADS MATTER', text: 'Outlining triads locks you straight into the harmony of every song.', tone: 'focus' },
        ],
        spoken: (r, s, f) =>
          `Every major triad is built by taking notes one, three, and five from the major scale. On ${r} at ${s} string fret ${f}, those three dots form the exact harmonic backbone of the chord.`,
      },
      {
        tag: 'TWO ANCHORS',
        title: 'Same physical triangle on C (Fret 3) and F (Fret 1)',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'F', pc: 5 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7],
        audioLabel: 'TRIAD TRIANGLE',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Middle on R'), F_CORE('Index: +1 str, -1 fr (3rd)'), F_CORE('Pinky: +1 str, +2 fr (5th)')],
          shapeSummary: 'Identical triangle at Fret 3 (C) & Fret 1 (F)',
          compare: { leftLabel: 'C Major', leftNote: 'C · E · G', rightLabel: 'F Major', rightNote: 'F · A · C' },
        },
        points: [
          { label: 'HAND SHAPE', text: 'Notice C is shared by both chords! High C is the Root of C and the 5th of F.', tone: 'focus' },
          { label: 'NO STRETCH SHOCK', text: 'Keep your middle finger on Root so your index reaches back effortlessly.' },
        ],
        spoken: () =>
          'Both C major and F major use the exact same triangle under your fingers. Put your middle finger on C at fret three, then shift down to F at fret one — your hand stays relaxed.',
      },
      {
        tag: 'CONNECTING CHORDS',
        title: 'How C Major and F Major connect seamlessly',
        defaultRootPc: 5,
        rootChoices: [{ label: 'F', pc: 5 }, { label: 'C', pc: 0 }],
        primarySemis: [4, 7],
        flavorSemis: [0],
        audioSemis: [0, 4, 7, 12],
        audioLabel: 'F MAJOR (F–A–C)',
        legend: [
          { label: 'F Root', color: 'root' },
          { label: 'A (3rd) & C (5th)', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C Major: C E G'), F_STEP('shared C! →'), F_CORE('F Major: F A C')],
          shapeSummary: 'Common tones link chord changes',
        },
        points: [
          { label: 'PRO GROOVE TIP', text: 'Listen for note C — it is the home note of C Major and the top 5th of F Major!', tone: 'focus' },
          { label: 'AVOID', text: 'Watch F at fret 1 so you do not accidentally pluck open F♯ or fret 0.', tone: 'avoid' },
        ],
        spoken: () =>
          'Listen closely as you move from C major to F major. Note C ties both chords together, making the transition sound smooth and musical.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Guided C Major & F Major triads in flow',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'F', pc: 5 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7],
        audioLabel: 'HEAR TRIAD',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C · E · G'), F_STEP('then'), F_CORE('F · A · C')],
          shapeSummary: 'Guided intro first, then clean chord tones',
        },
        points: [
          { label: 'AIM FOR', text: 'Clean intonation on the 1-fret-back Major 3rds (E and A)!', tone: 'focus' },
          { label: 'EAR CHECK', text: 'Hear both triads ring like clear acoustic arpeggios.' },
        ],
        spoken: () =>
          'You will preview C major and F major with guided dots, then outline both triads cleanly. Press start playing whenever you are ready.',
      },
    ],
  },
  {
    levelId: 'learn-triads-gam',
    stageTag: 'Stage 6 · Chords & Modes',
    title: 'Triads: G Major & A Minor',
    subtitle: 'Major 3rd vs ♭3rd in real chord changes · One-fret quality switch',
    slides: [
      {
        tag: 'KEY CONTRAST',
        title: 'Compare Major (B) vs Minor (C) inside adjacent chords',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        flavorSemis: [3],
        audioSemis: [0, 4, 7, 0, 3, 7],
        audioLabel: 'MAJ vs MIN TRIAD',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major triad (1–3–5)', color: 'primary' },
          { label: 'Minor ♭3rd (-1 fr)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G Major: G · B · D'), F_STEP('vs'), F_FLAV('A Minor: A · C · E')],
          shapeSummary: 'Whole-step root shift up + 1-fret 3rd drop',
        },
        points: [
          { label: 'REAL MUSIC MOVE', text: 'Switching between G Major (V) and A Minor (vi) happens in thousands of songs!', tone: 'focus' },
          { label: 'COMPARE 3RDS', text: 'G uses bright Major 3rd (+4); A uses moody ♭3rd (+3).' },
        ],
        spoken: (r, s, f) =>
          `Moving between major and minor triads cleanly is an essential skill. Here around ${r} on ${s} string fret ${f}, watch how shifting up two frets from G major to A minor also switches from a major third to a flat third.`,
      },
      {
        tag: 'SMOOTH TRANSITION',
        title: 'From Fret 3 (G Major) straight up to Fret 5 (A Minor)',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'G', pc: 7 }],
        primarySemis: [3, 7],
        audioSemis: [0, 3, 7],
        audioLabel: 'A MINOR (A–C–E)',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: 'C (♭3) & E (5th)', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('A (Fret 5)'), F_FLAV('C (Fret 8 same str / D2)'), F_CORE('E (Fret 7 next str)')],
          shapeSummary: 'Fret 3 box slides cleanly up 2 frets to Fret 5',
        },
        points: [
          { label: 'FINGER PLAN', text: 'On G Major: Middle on fret 3, Index on fret 2 (B), Pinky on fret 5 (D).', tone: 'focus' },
          { label: 'ON A MINOR', text: 'Slide Index up to fret 5 (A): Pinky hits fret 8 (C), Ring hits fret 7 (E).' },
        ],
        spoken: () =>
          'Both shapes live between frets two and eight on your lowest two strings. Use middle finger on fret three for G major, then slide your index finger up to fret five for A minor.',
      },
      {
        tag: 'EAR RECOGNITION',
        title: 'Feel Major confidence vs Minor emotion',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7],
        audioLabel: 'G MAJOR (G–B–D)',
        legend: [
          { label: 'Root (G)', color: 'root' },
          { label: 'B (3rd) & D (5th)', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_CORE('G Major: Bright & Grounded'), F_STEP('→'), F_FLAV('A Minor: Reflective & Warm')],
          shapeSummary: 'Train your ear to expect Major vs Minor immediately',
        },
        points: [
          { label: 'SING THE 3RD', text: 'Before you pluck B or C, try hearing whether the chord feels bright or dark.', tone: 'focus' },
          { label: 'AVOID', text: 'Do not play C♯ on A Minor — keep C natural!', tone: 'avoid' },
        ],
        spoken: () =>
          'Hear G major ring first, then feel the instant emotional turn into A minor. Remember: G has B natural; A minor has C natural.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Outline G Major then A Minor back-to-back',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7],
        audioLabel: 'HEAR TRIAD',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G · B · D'), F_STEP('→'), F_FLAV('A · C · E')],
          shapeSummary: 'Guided intro then clean chord switch',
        },
        points: [
          { label: 'CHECKLIST', text: 'Check the 3rd finger angle on both chords so notes sustain evenly.', tone: 'focus' },
          { label: 'START', text: 'Preview dots first, then connect the two triads smoothly.' },
        ],
        spoken: () =>
          'Let us connect G major and A minor back-to-back. Follow the guided notes first, then make the chord switch clean on your own.',
      },
    ],
  },
  {
    levelId: 'learn-arp-dom7',
    stageTag: 'Stage 6 · Chords & Modes',
    title: 'Dominant 7th Arpeggios (E7 & A7)',
    subtitle: 'Major Triad + ♭7 (1–3–5–♭7) · Funk, Blues & Jazz engine',
    slides: [
      {
        tag: 'THE RECIPE',
        title: 'Dominant 7 = Bright Major Triad + Gritty Flat 7th',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'E', pc: 4 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10],
        audioLabel: 'DOM 7 ARPEGGIO',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major 3rd & 5th', color: 'primary' },
          { label: 'Flat 7th (Blues Spice)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('1'), F_CORE('3 (Maj 3rd)'), F_CORE('5'), F_FLAV('♭7 (Tension)')],
          shapeSummary: 'Bright 3rd + Bluesy ♭7th creates instant groove tension',
        },
        points: [
          { label: 'THE CLASH THAT WORKS', text: 'Pairing a bright Major 3rd with a bluesy ♭7th creates a strong pull that drives Blues & Funk forward.', tone: 'focus' },
          { label: 'NO NEW BASE', text: 'It is just your Major Triad plus the Flat 7th from Stage 4!' },
        ],
        spoken: (r, s, f) =>
          `A dominant seven chord combines two sounds you already learned: a bright major triad plus that gritty flat seventh. On ${r} at ${s} string fret ${f}, those four dots are the pure sound of funk and blues.`,
      },
      {
        tag: 'GRAPHICAL BOX',
        title: 'Add ♭7 right above the Root (2 strs up, same fret)',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'E', pc: 4 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10, 7, 4, 0],
        audioLabel: 'UP & DOWN E7/A7',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: 'Flat 7th', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('R'), F_CORE('3 (-1 fr)'), F_CORE('5 (+2 fr)'), F_FLAV('♭7 (same fret as R, +2 str)')],
          shapeSummary: 'Easy stack on 3 strings (works open on E7 & fretted on A7)',
        },
        points: [
          { label: 'E7 NOTES', text: 'E – G♯ – B – D (uses open E and open D nicely!)', tone: 'focus' },
          { label: 'A7 NOTES', text: 'A – C♯ – E – G (the C♯ Major 3rd + G ♭7th gives that classic funk bite).' },
        ],
        spoken: () =>
          'Look where the flat seventh lands: two strings higher at the exact same fret as your root. On E seven that is E, G sharp, B, D; on A seven that is A, C sharp, E, G.',
      },
      {
        tag: 'FUNK & BLUES USE',
        title: 'Why ♭7 pulls strongly into the next chord',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'E', pc: 4 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10, 10, 7, 4, 0],
        audioLabel: 'DOM 7 GROOVE',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: '♭7 tension tone', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_CORE('3rd (G♯ / C♯)'), F_STEP('tritone tension with'), F_FLAV('♭7th (D / G)')],
          shapeSummary: '3rd + ♭7th = Dominant 7 signature',
        },
        points: [
          { label: 'GUIDE TONES', text: 'If you ever have to outline a Dom7 chord in 2 notes, hit the 3rd and ♭7th!', tone: 'focus' },
          { label: 'AVOID', text: 'Do not accidentally play Maj 7 (D♯/G♯) here — keep the ♭7 two frets under the octave.', tone: 'avoid' },
        ],
        spoken: () =>
          'Between the major third and flat seven sits the special tension that makes dominant chords want to move forward. Keep that seventh flat — two frets below the octave.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Outline E7 & A7 cleanly across the neck',
        defaultRootPc: 4,
        rootChoices: [{ label: 'E', pc: 4 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10],
        audioLabel: 'E7 (E–G♯–B–D)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: '♭7th', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('E7: E G♯ B D'), F_STEP('→'), F_FLAV('A7: A C♯ E G')],
          shapeSummary: 'Guided walk first, then groove recall',
        },
        points: [
          { label: 'WATCH FOR', text: 'E7 uses open E & D strings cleanly if started low!', tone: 'focus' },
          { label: 'GROOVE', text: 'Keep all 4 chord tones ringing clearly.' },
        ],
        spoken: () =>
          'Start with E seven — E, G sharp, B, D — then outline A seven — A, C sharp, E, G. Follow the green dots to lock both shapes in.',
      },
    ],
  },
  {
    levelId: 'learn-arp-majmin7',
    stageTag: 'Stage 6 · Chords & Modes',
    title: 'Maj7 & Min7 Shapes (Cmaj7 & Am7)',
    subtitle: 'Lush jazz & neo-soul 7th arpeggios · Relative twins one tweak apart',
    slides: [
      {
        tag: 'TWO LUSH COLORS',
        title: 'Cmaj7 (dreamy Major) vs Am7 (smooth, mellow Minor)',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        flavorSemis: [11],
        audioSemis: [0, 4, 7, 11, 12],
        audioLabel: 'CMAJ7 SOUND',
        legend: [
          { label: 'Root (C)', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: 'Major 7th (B)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Cmaj7: 1'), F_CORE('3'), F_CORE('5'), F_FLAV('Maj 7 (B)')],
          shapeSummary: 'Warm, cinematic neo-soul & jazz warmth',
        },
        points: [
          { label: 'CMAJ7 RECIPE', text: 'Major triad (C–E–G) + Major 7th (B) — zero blues grit, pure shimmer.', tone: 'focus' },
          { label: 'EASY NOTE FACT', text: 'All 4 notes of Cmaj7 (C–E–G–B) are natural notes!' },
        ],
        spoken: (r, s, f) =>
          `Major seven and minor seven are the signature sounds of jazz, soul, and modern R and B. Around ${r} on ${s} string fret ${f}, adding the natural seventh B over C major gives that floating, sunlit sparkle.`,
      },
      {
        tag: 'MINOR 7 SHAPE',
        title: 'Am7: Lower BOTH the 3rd and the 7th',
        defaultRootPc: 9,
        rootChoices: [{ label: 'A', pc: 9 }, { label: 'C', pc: 0 }],
        primarySemis: [3, 7],
        flavorSemis: [10],
        audioSemis: [0, 3, 7, 10, 12],
        audioLabel: 'AM7 SOUND',
        legend: [
          { label: 'Root (A)', color: 'root' },
          { label: '♭3 (C) & 5th (E)', color: 'primary' },
          { label: '♭7 (G)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('Am7: 1 (A)'), F_CORE('♭3 (C)'), F_CORE('5 (E)'), F_FLAV('♭7 (G)')],
          shapeSummary: 'Soft, silky Minor 7th — notice A C E G!',
          compare: { leftLabel: 'Cmaj7', leftNote: 'C – E – G – B', rightLabel: 'Am7', rightNote: 'A – C – E – G' },
        },
        points: [
          { label: 'MIND-BLOWING OVERLAP', text: 'C–E–G sits inside BOTH chords! Cmaj7 = (C–E–G)+B; Am7 = A+(C–E–G).', tone: 'focus' },
          { label: 'HAND SHAPE', text: 'Every note of Am7 (A–C–E–G) sits cleanly inside your A Minor Pentatonic box!' },
        ],
        spoken: () =>
          'Look closely at Am7: A, C, E, G. Three of its four notes — C, E, and G — are literally the C major triad you play right before it! Smooth voice leading happens automatically.',
      },
      {
        tag: 'CHORD COLOR MAP',
        title: 'How the 3 seventh-chord families compare',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        flavorSemis: [10, 11],
        audioSemis: [0, 4, 7, 11, 0, 4, 7, 10],
        audioLabel: 'MAJ7 vs DOM7',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: 'Maj7 vs ♭7 contrast', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_FLAV('Maj7: 1–3–5–7'), F_STEP('|'), F_CORE('Dom7: 1–3–5–♭7'), F_STEP('|'), F_ROOT('Min7: 1–♭3–5–♭7')],
          shapeSummary: '3 chord types control 95% of jazz/soul/pop harmony',
        },
        points: [
          { label: 'HEAR THE DIFFERENCE', text: 'Only the 7th & 3rd change between all three families — Roots and 5ths stay rock steady.', tone: 'focus' },
          { label: 'AVOID', text: 'On Cmaj7, hit B natural (1 fret below C) — NOT B♭!', tone: 'avoid' },
        ],
        spoken: () =>
          'Remember the three seventh families: major seven uses a natural seven, dominant seven uses a flat seven, and minor seven flattens both the third and the seventh.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Outline Cmaj7 then Am7 smoothly',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'A', pc: 9 }],
        primarySemis: [4, 7],
        flavorSemis: [11],
        audioSemis: [0, 4, 7, 11],
        audioLabel: 'CMAJ7 ARPEGGIO',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Chord core', color: 'primary' },
          { label: '7th color tone', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C · E · G · B'), F_STEP('→'), F_FLAV('A · C · E · G')],
          shapeSummary: 'Guided intro first, then clean neo-soul sweep',
        },
        points: [
          { label: 'LISTEN', text: 'Let that B natural shimmer on Cmaj7 before resolving softly into Am7.', tone: 'focus' },
          { label: 'ZERO SHARPS', text: 'Both chords use 100% natural notes — no accidentals required.' },
        ],
        spoken: () =>
          'Both chords are pure natural notes: C, E, G, B for C major seven, then A, C, E, G for A minor seven. Follow the guided notes first.',
      },
    ],
  },
  {
    levelId: 'learn-prog-pop',
    stageTag: 'Stage 6 · Chords & Modes',
    title: 'Pop Progression: I–V–vi–IV',
    subtitle: 'C – G – Am – F · Turning chords into a real song progression',
    slides: [
      {
        tag: 'ROMAN NUMERALS',
        title: 'What I – V – vi – IV actually means',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }],
        contextSemis: SCALES['major scale'],
        primarySemis: [4, 7],
        flavorSemis: [5, 9],
        audioSemis: [0, 7, 9, 5],
        audioLabel: '4 CHORD ROOTS',
        legend: [
          { label: 'I (C Major)', color: 'root' },
          { label: 'Major chord roots (3, 5)', color: 'primary' },
          { label: 'IV (F) & vi (Am) roots', color: 'flavor' },
          { label: 'C Major scale', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('I = C Maj'), F_CORE('V = G Maj'), F_FLAV('vi = A Min'), F_FLAV('IV = F Maj')],
          shapeSummary: 'BIG letters = Major chord · lowercase = Minor chord',
        },
        points: [
          { label: 'DECODE THE NUMBERS', text: 'Count up the C Major scale (1=C, 2=D, 3=E, 4=F, 5=G, 6=A): I, IV, V are Major; vi is Minor!', tone: 'focus' },
          { label: 'WHY IT MATTERS', text: 'Once you see numbers instead of fixed letters, you can play this hit progression in any key.' },
        ],
        spoken: (_r, s, f) =>
          `Roman numerals simply number the chords inside a major scale. Capital I, four, and five are major chords; lowercase six is minor. In C major starting at ${s} string fret ${f}, that gives C major, G major, A minor, and F major.`,
      },
      {
        tag: 'NECK MAP',
        title: 'Four roots sitting in one compact neighborhood (Frets 1–5)',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }],
        primarySemis: [7],
        flavorSemis: [-7, -3],
        audioSemis: [0, -5, -3, -7],
        audioLabel: 'ROOT MOVEMENT',
        legend: [
          { label: 'I · C (A3)', color: 'root' },
          { label: 'V · G (E3 / D5)', color: 'primary' },
          { label: 'IV · F (E1) & vi · Am (E5)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C (Fret 3, A str)'), F_STEP('→'), F_CORE('G (Fret 3, E str)'), F_STEP('→'), F_FLAV('Am (Fret 5) → F (Fret 1)')],
          shapeSummary: 'C → G sits straight across strings at Fret 3!',
        },
        points: [
          { label: 'MINIMAL MOTION', text: 'C and G share fret 3! Sliding up 2 frets hits A Minor, and sliding down hits F Major.', tone: 'focus' },
          { label: 'STAY LOCKED', text: 'You never have to jump past fret 7 for the whole 4-chord loop.' },
        ],
        spoken: () =>
          'Look how tightly these four chord roots pack together: C and G sit right across from each other at fret three, A minor sits two frets higher at fret five, and F sits down at fret one.',
      },
      {
        tag: 'OUTLINING EACH BAR',
        title: 'Play Root–3rd–5th over every bar of the progression',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }, { label: 'G', pc: 7 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7, 0],
        audioLabel: 'I → V OUTLINE',
        legend: [
          { label: 'Chord Root', color: 'root' },
          { label: '3rd & 5th tones', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('C E G'), F_STEP('→'), F_CORE('G B D'), F_STEP('→'), F_FLAV('A C E'), F_STEP('→'), F_CORE('F A C')],
          shapeSummary: 'Only 1 lowercase chord (Am = ♭3rd); the other 3 use Major triangles!',
        },
        points: [
          { label: 'RECOGNIZE THE SHIFT', text: 'C, G, and F all use your bright Major triad shape; only bar 3 (A Minor) drops to the Minor ♭3rd.', tone: 'focus' },
          { label: 'SMOOTH HAND', text: 'Anticipate the next root right on the 3rd or 5th of the current chord.' },
        ],
        spoken: () =>
          'You will walk through C major, G major, A minor, and F major in flow. Three of the chords share the bright major shape; only bar three switches to A minor.',
      },
      {
        tag: 'HEAR THE LOOP',
        title: 'Hear how smoothly I–V–vi–IV resolves back to C',
        defaultRootPc: 5,
        rootChoices: [{ label: 'F', pc: 5 }, { label: 'C', pc: 0 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7, 12],
        audioLabel: 'IV → I LIFT',
        legend: [
          { label: 'IV Root (F)', color: 'root' },
          { label: 'F Major chord tones', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_FLAV('Bar 4: F A C'), F_STEP('top C note rings straight into →'), F_ROOT('Bar 1: C E G')],
          shapeSummary: 'Loop cycles endlessly with zero awkward leaps',
        },
        points: [
          { label: 'AVOID', text: 'Do not play B♭ on G Major or C♯ on A Minor — all 4 chords stay purely in C Major (natural notes)!', tone: 'avoid' },
          { label: 'PRO HINT', text: 'Play evenly and hear the song melody take shape under your fingers.', tone: 'focus' },
        ],
        spoken: () =>
          'Best check to avoid mistakes: every single note in all four chords — C, G, A minor, and F — is a clean natural note with no sharps or flats.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Play all 4 triads in sequence: C → G → Am → F',
        defaultRootPc: 0,
        rootChoices: [{ label: 'C', pc: 0 }],
        primarySemis: [4, 7],
        audioSemis: [0, 4, 7],
        audioLabel: 'START ON C',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Triad tones', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('1 · C'), F_CORE('2 · G'), F_FLAV('3 · Am'), F_CORE('4 · F')],
          shapeSummary: 'Guided 12-note preview → 12-note song flow',
        },
        points: [
          { label: 'LOOK AHEAD', text: 'Keep your eyes on the upcoming chord chip while finishing each triad.', tone: 'focus' },
          { label: 'LET IT FLOW', text: 'Guided dots show every anchor first so you lock in the neck path.' },
        ],
        spoken: () =>
          'Let us play the pop progression: C, G, A minor, and F. Follow the guided neck path first, then flow through all four chords on your own.',
      },
    ],
  },
  {
    levelId: 'learn-prog-blues',
    stageTag: 'Stage 6 · Chords & Modes',
    title: '12-Bar Blues (E7–A7–B7)',
    subtitle: 'I7–IV7–V7 · The blueprint of Blues, Rock & Roll, and Funk',
    slides: [
      {
        tag: 'THE 12-BAR BLUEPRINT',
        title: 'Only 3 chords drive an entire 12-bar blues: I7 – IV7 – V7',
        defaultRootPc: 4,
        rootChoices: [{ label: 'E', pc: 4 }, { label: 'A', pc: 9 }, { label: 'B', pc: 11 }],
        primarySemis: [5, 7],
        flavorSemis: [10],
        audioSemis: [0, 5, 7, 0],
        audioLabel: 'I7–IV7–V7 ROOTS',
        legend: [
          { label: 'I7 (E7)', color: 'root' },
          { label: 'IV7 (A7) & V7 (B7)', color: 'primary' },
          { label: 'Flat 7th spice', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('I7 = E7'), F_STEP('→'), F_CORE('IV7 = A7'), F_STEP('→'), F_CORE('V7 = B7'), F_STEP('→'), F_ROOT('E7')],
          shapeSummary: 'In Blues, ALL THREE chords are Dominant 7ths!',
        },
        points: [
          { label: 'BLUES TWIST', text: 'Unlike standard Major keys, a 12-Bar Blues turns I, IV, AND V into gritty Dominant 7th chords!', tone: 'focus' },
          { label: '3 ANCHORS', text: 'E7 (open/fret 0), A7 (open/fret 0 or 5), and B7 (fret 2) — all right in open position.' },
        ],
        spoken: (_r, s, f) =>
          `An entire twelve-bar blues uses only three chords: one-seven, four-seven, and five-seven. In the key of E starting at ${s} string fret ${f}, all three chords — E seven, A seven, and B seven — get that gritty flat seven.`,
      },
      {
        tag: 'GRAPHICAL WALKING',
        title: 'See E7, A7 & B7 use the exact same 4-note walking pattern',
        defaultRootPc: 4,
        rootChoices: [{ label: 'E', pc: 4 }, { label: 'A', pc: 9 }, { label: 'B', pc: 11 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10],
        audioLabel: 'DOM7 WALK',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major 3rd & 5th', color: 'primary' },
          { label: 'Flat 7th', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('1 (Beat 1)'), F_CORE('3 (Beat 2)'), F_CORE('5 (Beat 3)'), F_FLAV('♭7 (Beat 4)')],
          shapeSummary: 'The classic 4-beat boogie-woogie walking pattern!',
        },
        points: [
          { label: 'WALKING BASS SECRET', text: 'Playing Root → 3rd → 5th → ♭7th in steady quarter notes is literally the classic blues walk!', tone: 'focus' },
          { label: 'SHAPES SHIFT UP', text: 'B7 is just the A7 box moved cleanly up 2 frets to fret 2!' },
        ],
        spoken: () =>
          'Playing root, third, fifth, flat seven over each chord creates the classic walking blues line automatically. Best part: B seven is just the A seven shape shifted up two frets.',
      },
      {
        tag: 'KNOW YOUR ACCIDENTALS',
        title: 'Each blues chord brings its own Major 3rd & ♭7th',
        defaultRootPc: 11,
        rootChoices: [{ label: 'B', pc: 11 }, { label: 'A', pc: 9 }, { label: 'E', pc: 4 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10],
        audioLabel: 'B7 (V CHORD)',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: '♭7th turnaround', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('E7: E G♯ B D'), F_STEP('|'), F_CORE('A7: A C♯ E G'), F_STEP('|'), F_FLAV('B7: B D♯ F♯ A')],
          shapeSummary: 'Follow the shape on B7 so D♯ & F♯ fall under your fingers automatically',
        },
        points: [
          { label: 'WHY SHAPES WIN', text: 'You do not have to calculate B–D♯–F♯–A in your head mid-solo — trust the box shape!', tone: 'focus' },
          { label: 'AVOID', text: 'On B7 at fret 2, use fret 1 on D string for D♯, fret 4 on D string for F♯, and fret 2 on G string for A.', tone: 'avoid' },
        ],
        spoken: () =>
          'Do not panic when B seven brings D sharp and F sharp — trust your fingers to follow the exact same box shape starting on B at fret two.',
      },
      {
        tag: 'THE TURNAROUND',
        title: 'How V7 → I7 swings the 12 bars right back to bar 1',
        defaultRootPc: 4,
        rootChoices: [{ label: 'E', pc: 4 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10, 7, 4, 0],
        audioLabel: 'TURNAROUND',
        legend: [
          { label: 'Root (E)', color: 'root' },
          { label: 'Major 3 & 5', color: 'primary' },
          { label: '♭7th (D)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_FLAV('B7 (Turnaround)'), F_STEP('builds peak tension →'), F_ROOT('E7 (Home drop)')],
          shapeSummary: 'I7 → IV7 → V7 → I7',
        },
        points: [
          { label: 'OPEN POSITION EASE', text: 'E7 and A7 both use crisp open strings when anchored near the nut.', tone: 'focus' },
          { label: 'GROOVE FEEL', text: 'Hear that unmistakable swing as each chord cycles.' },
        ],
        spoken: () =>
          'Hear how walking E seven, A seven, B seven, and dropping back to E seven captures an entire blues chorus in four bars.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Walk E7 → A7 → B7 → E7 cleanly',
        defaultRootPc: 4,
        rootChoices: [{ label: 'E', pc: 4 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10],
        audioLabel: 'START ON E7',
        legend: [
          { label: 'Root', color: 'root' },
          { label: '3rd & 5th', color: 'primary' },
          { label: '♭7th', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('E7'), F_STEP('→'), F_CORE('A7'), F_STEP('→'), F_FLAV('B7'), F_STEP('→'), F_ROOT('E7')],
          shapeSummary: 'Guided 16-note walk → 16-note blues run',
        },
        points: [
          { label: 'SHAPE CONFIDENCE', text: 'Watch the green dots closely on B7 during the preview pass.', tone: 'focus' },
          { label: 'START CLEAN', text: 'Keep quarter notes steady and confident.' },
        ],
        spoken: () =>
          'Follow the guided notes through E seven, A seven, B seven, and back to E seven, then play the whole blues turnaround on your own.',
      },
    ],
  },
  {
    levelId: 'learn-modes',
    stageTag: 'Stage 6 · Chords & Modes',
    title: 'Modes: D Dorian & G Mixolydian',
    subtitle: 'Demystifying modes · Just 1 color note away from Natural Minor & Major',
    slides: [
      {
        tag: 'MODES DEMYSTIFIED',
        title: 'Forget complex theory — a mode is just Major or Minor + 1 note tweak',
        defaultRootPc: 2,
        rootChoices: [{ label: 'D', pc: 2 }, { label: 'G', pc: 7 }],
        primarySemis: [2, 3, 5, 7, 10, 12],
        flavorSemis: [9],
        audioSemis: [0, 2, 3, 5, 7, 9, 10, 12],
        audioLabel: 'D DORIAN',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Minor scale frame', color: 'primary' },
          { label: 'Natural 6th (B · Dorian flavor)', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_CORE('Dorian'), F_STEP('='), F_ROOT('Minor + Raised 6th'), F_STEP('|'), F_FLAV('Mixolydian'), F_STEP('='), F_ROOT('Major + ♭7th')],
          shapeSummary: 'Master two of the most famous modes with 2 one-note tricks',
        },
        points: [
          { label: 'ZERO SCARY MATH', text: 'Dorian is simply Natural Minor with ONE brighter note (the Natural 6th); Mixolydian is Major with a ♭7th.', tone: 'focus' },
          { label: 'SAME KEY SECRET', text: 'D Dorian AND G Mixolydian both use ONLY natural notes (C Major key center)!' },
        ],
        spoken: (r, s, f) =>
          `Modes sound mysterious, but in real playing each mode is just major or minor with one single flavor note changed. Around ${r} on ${s} string fret ${f}, raising the sixth turns natural minor into funky Dorian.`,
      },
      {
        tag: 'D DORIAN (FUNK & FUSION)',
        title: 'D Dorian: Natural Minor with a raised Natural 6th (B)',
        defaultRootPc: 2,
        rootChoices: [{ label: 'D', pc: 2 }],
        contextSemis: [2, 3, 5, 7, 10, 12],
        primarySemis: [3, 7],
        flavorSemis: [9],
        audioSemis: [0, 3, 7, 9, 10, 12],
        audioLabel: 'DORIAN 6TH',
        legend: [
          { label: 'Root (D)', color: 'root' },
          { label: 'Minor core (F, A)', color: 'primary' },
          { label: 'Dorian Nat 6th (B)', color: 'flavor' },
          { label: 'Scale tones', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('D'), F_STEP('E'), F_CORE('F (♭3)'), F_STEP('G'), F_CORE('A'), F_FLAV('B (Nat 6!)'), F_STEP('C'), F_ROOT('D')],
          shapeSummary: 'Less sad than Natural Minor — cool, jazzy & funky',
        },
        points: [
          { label: 'WHY IT GROOVES', text: 'Raising B♭ up 1 fret to B natural removes the sad sigh, giving Santana/So What/funk groove vibes!', tone: 'focus' },
          { label: 'AVOID', text: 'Do not play B♭ in D Dorian — reach up 1 fret to bright B natural!', tone: 'avoid' },
        ],
        spoken: () =>
          'D Dorian plays D, E, F, G, A, B natural, C, D. That single raised B natural note lifts the dark minor sound into a slick funk and jazz groove.',
      },
      {
        tag: 'G MIXOLYDIAN (CLASSIC ROCK)',
        title: 'G Mixolydian: Major Scale with a lowered Flat 7th (F)',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }],
        contextSemis: [2, 4, 5, 7, 9, 12],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 4, 7, 10, 12, 10, 9, 7],
        audioLabel: 'G MIXOLYDIAN',
        legend: [
          { label: 'Root (G)', color: 'root' },
          { label: 'Major core (B, D)', color: 'primary' },
          { label: 'Mixolydian ♭7 (F)', color: 'flavor' },
          { label: 'Scale tones', color: 'context' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('G'), F_STEP('A'), F_CORE('B (Maj 3)'), F_STEP('C'), F_CORE('D'), F_STEP('E'), F_FLAV('F (♭7!)'), F_ROOT('G')],
          shapeSummary: 'Pairs naturally with G7 Dominant groove vamps',
        },
        points: [
          { label: '1-FRET CHANGE', text: 'Take G Major and simply lower F♯ down 1 fret to F natural — instant AC/DC & Grateful Dead rock sound!', tone: 'focus' },
          { label: 'AVOID', text: 'Do not play F♯ here — F natural at fret 3 on D string is the Mixolydian hook.', tone: 'avoid' },
        ],
        spoken: () =>
          'G Mixolydian plays G, A, B, C, D, E, F natural, G. Dropping F sharp down one fret to F natural gives classic rock and funk vamps their swagger.',
      },
      {
        tag: 'SIDE BY SIDE',
        title: 'Hear bright Mixolydian vs cool Dorian back-to-back',
        defaultRootPc: 7,
        rootChoices: [{ label: 'G', pc: 7 }, { label: 'D', pc: 2 }],
        primarySemis: [4, 7],
        flavorSemis: [10],
        audioSemis: [0, 2, 4, 5, 7, 9, 10, 12],
        audioLabel: 'MIXOLYDIAN SCALE',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Major core', color: 'primary' },
          { label: '♭7th note', color: 'flavor' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('D Dorian (Minor + Nat 6)'), F_STEP('vs'), F_FLAV('G Mixolydian (Major + ♭7)')],
          shapeSummary: 'Zero sharps or flats in either mode!',
          compare: { leftLabel: 'D Dorian', leftNote: 'Minor vibe + B (Nat 6)', rightLabel: 'G Mixolydian', rightNote: 'Major vibe + F (♭7)' },
        },
        points: [
          { label: 'SPOT THE FLAVOR', text: 'Listen specifically for the cyan B natural in D Dorian and F natural in G Mixolydian.', tone: 'focus' },
          { label: 'REAL USE', text: 'You now understand how modes actually feel under your fingers — not just on paper.' },
        ],
        spoken: () =>
          'Listen closely as you compare both modes: D Dorian has that cool natural sixth B over a minor core, while G Mixolydian drops flat seven F onto a major scale.',
      },
      {
        tag: 'READY TO PLAY',
        title: 'Walk D Dorian (Fret 5) then G Mixolydian (Fret 3)',
        defaultRootPc: 2,
        rootChoices: [{ label: 'D', pc: 2 }, { label: 'G', pc: 7 }],
        primarySemis: [2, 3, 5, 7, 9, 10, 12],
        audioSemis: [0, 2, 3, 5, 7, 9, 10, 12],
        audioLabel: 'PLAY BOTH MODES',
        legend: [
          { label: 'Root', color: 'root' },
          { label: 'Mode scale', color: 'primary' },
        ],
        diagram: {
          formulaSteps: [F_ROOT('D Dorian (Fret 5)'), F_STEP('→'), F_FLAV('G Mixolydian (Fret 3)')],
          shapeSummary: 'Guided 16-note preview → 16-note comparison',
        },
        points: [
          { label: 'HAND ANCHORS', text: 'D Dorian starts at fret 5 (A str); G Mixolydian starts at fret 3 (E str).', tone: 'focus' },
          { label: 'START PLAYING', text: 'Walk the green dots first, then compare both modes cleanly.' },
        ],
        spoken: () =>
          'Start with D Dorian at fret five, then drop to G Mixolydian at fret three. Follow the guided notes first, and enjoy hearing the modal contrast.',
      },
    ],
  },
];

const DECK_MAP = new Map<string, LessonCoachingDeck>(DECKS.map((d) => [d.levelId, d]));

export function getLessonCoaching(levelId: string): LessonCoachingDeck | null {
  return DECK_MAP.get(levelId) ?? null;
}

export function getAllLessonCoachings(): readonly LessonCoachingDeck[] {
  return DECKS;
}
