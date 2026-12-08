import { positionsForPitchClass, type Position, type Tuning } from '../music/fretboard';
import { pitchClass } from '../music/notes';
import { beatToTime, chordAtTime, type ChordSlot, type JamTrack } from './tracks';

export type HighwayDensity = 'chill' | 'pocket' | 'pro';
export type HighwayPattern = 'groove' | 'roots' | 'fifths' | 'octaves' | 'triads' | 'sevenths';
export type HighwayRole = 'root' | 'chord' | 'scale';
export type HighwayGrade = 'perfect' | 'great' | 'good' | 'wrong' | 'miss';
export type HighwayTimingTag = 'ON TIME' | 'EARLY' | 'LATE' | null;
export type HighwayNoteStatus = 'pending' | 'perfect' | 'great' | 'good' | 'miss';

export const HIGHWAY_PATTERNS: { id: HighwayPattern; label: string }[] = [
  { id: 'groove', label: 'GROOVE MIX' },
  { id: 'roots', label: 'ROOTS ONLY' },
  { id: 'fifths', label: 'ROOT + 5TH' },
  { id: 'octaves', label: 'OCTAVES' },
  { id: 'triads', label: 'TRIADS (1-3-5)' },
  { id: 'sevenths', label: '7TH ARPEGGIOS' },
];

export interface HighwayNote {
  id: string;
  beatIndex: number;
  timeSec: number;
  durationBeats: number;
  string: number;
  fret: number;
  midi: number;
  pc: number;
  role: HighwayRole;
  chordName: string;
  barInCycle: number;
}

export interface HighwayHitResult {
  grade: HighwayGrade;
  timingTag: HighwayTimingTag;
  offsetMs: number;
  cents: number;
  points: number;
  matchedNoteId?: string;
  targetNote?: HighwayNote;
}

export const HIGHWAY_WINDOW_MS = 360;
export const PERFECT_MS = 95;
export const GREAT_MS = 200;
export const LOOKAHEAD_BEATS = 12;
export const TRAIL_BEATS = 1.15;
export const PAGE_BARS = 4;
export const PAGE_BEATS = PAGE_BARS * 4;

export function comboMultiplier(streak: number): number {
  if (streak >= 16) return 4;
  if (streak >= 8) return 3;
  if (streak >= 4) return 2;
  return 1;
}

function normalizePc(pc: number): number {
  return ((pc % 12) + 12) % 12;
}

type OctaveHint = 'none' | 'low' | 'high';

/** Pick an ergonomic fretboard position for `pc`, favoring smooth voice-leading from `prev`. */
function pickPosition(
  pc: number,
  tuning: Tuning,
  stringFilter: number,
  maxFret: number,
  prev: Position | null,
  octaveHint: OctaveHint = 'none',
): Position {
  const targetPc = normalizePc(pc);
  let candidates = positionsForPitchClass(targetPc, tuning, maxFret).filter((p) =>
    stringFilter >= 0 && stringFilter < tuning.strings.length ? p.string === stringFilter : true,
  );
  if (!candidates.length) {
    candidates = positionsForPitchClass(targetPc, tuning, 12);
  }
  if (!candidates.length) {
    return { string: 0, fret: 0, midi: tuning.strings[0] };
  }

  let best = candidates[0];
  let bestCost = Infinity;
  for (const c of candidates) {
    let cost = 0;
    if (prev) {
      cost += Math.abs(c.fret - prev.fret) * 1.35 + Math.abs(c.string - prev.string) * 2.2;
      if (octaveHint === 'high') {
        if (c.midi === prev.midi + 12) cost -= 10;
        else if (c.midi <= prev.midi) cost += 14;
      }
    } else {
      // Comfortably anchor opening root in lower-mid neck (frets 0..7)
      cost += Math.abs(c.fret - 3) * 0.9 + (c.string >= tuning.strings.length - 1 ? 2 : 0);
    }
    if (octaveHint === 'low') {
      cost += c.midi * 0.35 + (c.fret > 7 ? (c.fret - 7) * 1.5 : 0);
    }
    if (c.fret === 0 && octaveHint === 'high') cost += 3;
    if (c.fret > 9) cost += (c.fret - 9) * 1.4;
    if (cost < bestCost) {
      bestCost = cost;
      best = c;
    }
  }
  return best;
}

interface BeatTarget {
  pc: number;
  role: HighwayRole;
  octaveHint?: OctaveHint;
}

interface BeatTemplate {
  offsetBeat: number;
  durationBeats: number;
  pickTarget: (
    chord: ChordSlot,
    nextChord: ChordSlot,
    track: JamTrack,
    barIdx: number,
  ) => BeatTarget;
}

const RHYTHM_SLOTS: Record<HighwayDensity, { offsetBeat: number; durationBeats: number }[]> = {
  chill: [
    { offsetBeat: 0, durationBeats: 2 },
    { offsetBeat: 2, durationBeats: 2 },
  ],
  pocket: [
    { offsetBeat: 0, durationBeats: 1 },
    { offsetBeat: 1, durationBeats: 1 },
    { offsetBeat: 2, durationBeats: 1 },
    { offsetBeat: 3, durationBeats: 1 },
  ],
  pro: [
    { offsetBeat: 0, durationBeats: 1 },
    { offsetBeat: 1.5, durationBeats: 0.5 },
    { offsetBeat: 2, durationBeats: 1 },
    { offsetBeat: 3, durationBeats: 0.5 },
    { offsetBeat: 3.5, durationBeats: 0.5 },
  ],
};

function buildGrooveTemplates(density: HighwayDensity): BeatTemplate[] {
  if (density === 'chill') {
    return [
      {
        offsetBeat: 0,
        durationBeats: 2,
        pickTarget: (c) => ({ pc: c.rootPc, role: 'root' }),
      },
      {
        offsetBeat: 2,
        durationBeats: 2,
        pickTarget: (c, _next, _tr, barIdx) => {
          const fifthOrThird = c.tones[2] ?? c.tones[1] ?? c.rootPc;
          return barIdx % 2 === 0
            ? { pc: c.rootPc, role: 'root' }
            : { pc: fifthOrThird, role: 'chord' };
        },
      },
    ];
  }

  if (density === 'pocket') {
    return [
      {
        offsetBeat: 0,
        durationBeats: 1,
        pickTarget: (c) => ({ pc: c.rootPc, role: 'root' }),
      },
      {
        offsetBeat: 1,
        durationBeats: 1,
        pickTarget: (c) => ({ pc: c.tones[2] ?? c.tones[1] ?? c.rootPc, role: 'chord' }),
      },
      {
        offsetBeat: 2,
        durationBeats: 1,
        pickTarget: (c, _next, _tr, barIdx) =>
          barIdx % 2 === 0
            ? { pc: c.rootPc, role: 'root', octaveHint: 'high' }
            : { pc: c.tones[1] ?? c.rootPc, role: 'chord' },
      },
      {
        offsetBeat: 3,
        durationBeats: 1,
        pickTarget: (c, next, tr) => {
          if (normalizePc(next.rootPc) !== normalizePc(c.rootPc)) {
            const leadBelow = normalizePc(next.rootPc - 2);
            if (tr.scalePcs.some((s) => normalizePc(s) === leadBelow)) {
              return { pc: leadBelow, role: 'scale' };
            }
          }
          return { pc: c.tones[3] ?? c.tones[2] ?? c.rootPc, role: 'chord' };
        },
      },
    ];
  }

  // 'pro': syncopated groove + chord arpeggios + chromatic/scale pickups into changes
  return [
    {
      offsetBeat: 0,
      durationBeats: 1,
      pickTarget: (c) => ({ pc: c.rootPc, role: 'root' }),
    },
    {
      offsetBeat: 1.5,
      durationBeats: 0.5,
      pickTarget: (c) => ({ pc: c.tones[2] ?? c.tones[1] ?? c.rootPc, role: 'chord' }),
    },
    {
      offsetBeat: 2,
      durationBeats: 1,
      pickTarget: (c, _next, _tr, barIdx) =>
        barIdx % 2 === 0
          ? { pc: c.tones[1] ?? c.rootPc, role: 'chord' }
          : { pc: c.rootPc, role: 'root', octaveHint: 'high' },
    },
    {
      offsetBeat: 3,
      durationBeats: 0.5,
      pickTarget: (c) => ({ pc: c.tones[3] ?? c.tones[2] ?? c.rootPc, role: 'chord' }),
    },
    {
      offsetBeat: 3.5,
      durationBeats: 0.5,
      pickTarget: (c, next, tr) => {
        if (normalizePc(next.rootPc) !== normalizePc(c.rootPc)) {
          return { pc: normalizePc(next.rootPc - 1), role: 'scale' };
        }
        const scaleWalk = tr.scalePcs.find((s) => normalizePc(s) !== normalizePc(c.rootPc));
        return { pc: scaleWalk ?? c.tones[1] ?? c.rootPc, role: 'scale' };
      },
    },
  ];
}

function buildTemplates(density: HighwayDensity, pattern: HighwayPattern): BeatTemplate[] {
  if (pattern === 'groove') return buildGrooveTemplates(density);

  const slots = RHYTHM_SLOTS[density];
  return slots.map((slot, slotIdx) => ({
    offsetBeat: slot.offsetBeat,
    durationBeats: slot.durationBeats,
    pickTarget: (c, _next, _tr, barIdx): BeatTarget => {
      if (pattern === 'roots') {
        return { pc: c.rootPc, role: 'root' };
      }
      if (pattern === 'fifths') {
        const fifth = c.tones[2] ?? (c.rootPc + 7) % 12;
        return slotIdx % 2 === 0
          ? { pc: c.rootPc, role: 'root' }
          : { pc: fifth, role: 'chord' };
      }
      if (pattern === 'octaves') {
        return slotIdx % 2 === 0
          ? { pc: c.rootPc, role: 'root', octaveHint: 'low' }
          : { pc: c.rootPc, role: 'root', octaveHint: 'high' };
      }
      if (pattern === 'triads') {
        const triad = [
          c.tones[0] ?? c.rootPc,
          c.tones[1] ?? c.rootPc,
          c.tones[2] ?? (c.rootPc + 7) % 12,
        ];
        if (density === 'chill') {
          return slotIdx === 0
            ? { pc: triad[0], role: 'root' }
            : { pc: barIdx % 2 === 0 ? triad[1] : triad[2], role: 'chord' };
        }
        const degreeIdx = [0, 1, 2, 1, 2][slotIdx] ?? 0;
        return { pc: triad[degreeIdx], role: slotIdx === 0 ? 'root' : 'chord' };
      }

      // 'sevenths': 7th chord arpeggios
      const arp = [
        c.tones[0] ?? c.rootPc,
        c.tones[1] ?? c.rootPc,
        c.tones[2] ?? (c.rootPc + 7) % 12,
        c.tones[3] ?? c.tones[2] ?? c.rootPc,
      ];
      if (density === 'chill') {
        return slotIdx === 0
          ? { pc: arp[0], role: 'root' }
          : { pc: barIdx % 2 === 0 ? arp[1] : arp[3], role: 'chord' };
      }
      const arpIdx = [0, 1, 2, 3, 2][slotIdx] ?? 0;
      return { pc: arp[arpIdx], role: slotIdx === 0 ? 'root' : 'chord' };
    },
  }));
}

/**
 * Generate a beat-locked scrolling chart across `durationSec` aligned to `track` chords.
 * Starts at beat 4 (Bar 2) so Beat 1..4 serves as a clean visual look-ahead lead-in.
 */
export function generateHighwayChart(
  track: JamTrack,
  tuning: Tuning,
  density: HighwayDensity,
  stringFilter: number,
  durationSec: number,
  maxFret = 12,
  pattern: HighwayPattern = 'groove',
): HighwayNote[] {
  const bpm = Math.max(30, track.bpm || 90);
  const beatDur = 60 / bpm;
  const firstBeat = track.firstBeatSec ?? 0;
  const fallbackDur = Math.max(90, track.totalBars * 4 * beatDur * 4);
  const totalDur = durationSec > 8 ? durationSec : fallbackDur;

  const templates = buildTemplates(density, pattern);
  const notes: HighwayNote[] = [];
  let prevPos: Position | null = null;

  const maxBarsByMap =
    track.beatTimes && track.beatTimes.length >= 8
      ? Math.max(2, Math.floor(track.beatTimes.length / 4))
      : Infinity;
  const totalBarsAvailable = Math.min(
    maxBarsByMap,
    Math.max(2, Math.floor((totalDur - firstBeat) / (beatDur * 4)) + 2),
  );
  for (let bar = 1; bar < totalBarsAvailable; bar++) {
    const barTimeSec = beatToTime(track, bar * 4);
    const nextBarTimeSec = beatToTime(track, (bar + 1) * 4);
    const { chord, barInCycle } = chordAtTime(track, barTimeSec + 0.01);
    const { chord: nextChord } = chordAtTime(track, nextBarTimeSec + 0.01);

    for (let tIdx = 0; tIdx < templates.length; tIdx++) {
      const tpl = templates[tIdx];
      const beatIndex = bar * 4 + tpl.offsetBeat;
      const timeSec = beatToTime(track, beatIndex);
      if (timeSec + 0.25 >= totalDur) break;

      const { pc, role, octaveHint } = tpl.pickTarget(chord, nextChord, track, bar);
      const pos = pickPosition(pc, tuning, stringFilter, maxFret, prevPos, octaveHint ?? 'none');
      prevPos = pos;

      notes.push({
        id: `hw-${bar}-${tIdx}-${Math.round(beatIndex * 100)}`,
        beatIndex,
        timeSec,
        durationBeats: tpl.durationBeats,
        string: pos.string,
        fret: pos.fret,
        midi: pos.midi,
        pc: normalizePc(pc),
        role,
        chordName: chord.name,
        barInCycle,
      });
    }
  }

  return notes;
}

export interface GradeHighwayInput {
  notes: readonly HighwayNote[];
  states: Readonly<Record<string, HighwayNoteStatus>>;
  trackTimeSec: number;
  speed: number;
  beatOffsetMs: number;
  detectedMidi: number;
  cents: number;
  strictOctave: boolean;
  streak: number;
}

/**
 * Grade a live instrument onset against pending notes near the Pocket Hit Line.
 * Compensates for `beatOffsetMs` audio round-trip latency scaled by playback speed.
 */
export function gradeHighwayPlay(inp: GradeHighwayInput): HighwayHitResult | null {
  const spd = Math.max(0.25, inp.speed || 1);
  const candidates: { note: HighwayNote; offsetMs: number; absMs: number }[] = [];

  for (const note of inp.notes) {
    if ((inp.states[note.id] ?? 'pending') !== 'pending') continue;
    const rawOffsetMs = ((inp.trackTimeSec - note.timeSec) / spd) * 1000 - inp.beatOffsetMs;
    const absMs = Math.abs(rawOffsetMs);
    if (absMs <= HIGHWAY_WINDOW_MS) {
      candidates.push({ note, offsetMs: rawOffsetMs, absMs });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.absMs - b.absMs);

  const detPc = pitchClass(inp.detectedMidi);
  const matchesPitch = (note: HighwayNote) => {
    if (!inp.strictOctave) return detPc === note.pc;
    return (
      Math.abs(inp.detectedMidi - note.midi) <= 0.65 ||
      (note.midi <= 32 && Math.abs(inp.detectedMidi - (note.midi + 12)) <= 0.65)
    );
  };

  const hit = candidates.find((c) => matchesPitch(c.note));
  if (hit) {
    const absCents = Math.abs(inp.cents);
    const mult = comboMultiplier(inp.streak + 1);
    if (hit.absMs <= PERFECT_MS && absCents <= 25) {
      return {
        grade: 'perfect',
        timingTag: 'ON TIME',
        offsetMs: hit.offsetMs,
        cents: inp.cents,
        points: 100 * mult,
        matchedNoteId: hit.note.id,
        targetNote: hit.note,
      };
    }
    if (hit.absMs <= GREAT_MS && absCents <= 38) {
      return {
        grade: 'great',
        timingTag: hit.absMs <= 55 ? 'ON TIME' : hit.offsetMs < 0 ? 'EARLY' : 'LATE',
        offsetMs: hit.offsetMs,
        cents: inp.cents,
        points: 70 * mult,
        matchedNoteId: hit.note.id,
        targetNote: hit.note,
      };
    }
    return {
      grade: 'good',
      timingTag: hit.offsetMs < 0 ? 'EARLY' : 'LATE',
      offsetMs: hit.offsetMs,
      cents: inp.cents,
      points: 40 * mult,
      matchedNoteId: hit.note.id,
      targetNote: hit.note,
    };
  }

  const nearest = candidates[0];
  if (nearest.absMs <= GREAT_MS) {
    return {
      grade: 'wrong',
      timingTag: null,
      offsetMs: nearest.offsetMs,
      cents: inp.cents,
      points: 0,
      targetNote: nearest.note,
    };
  }
  return null;
}
