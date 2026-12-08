import { positionsForPitchClass, type Position, type Tuning } from '../music/fretboard';
import { pitchClass } from '../music/notes';
import { TRACK_BEAT_MAPS } from './beatMaps';

export interface ChordSlot {
  name: string;
  rootPc: number;
  tones: number[];
  bars: number;
}

export interface JamTrack {
  id: string;
  title: string;
  style: string;
  file: string;
  bpm: number;
  keyLabel: string;
  rootPc: number;
  scaleName: string;
  scalePcs: number[];
  chords: ChordSlot[];
  totalBars: number;
  firstBeatSec?: number;
  beatTimes?: readonly number[];
  beatShiftSec?: number;
  notes?: string;
}

export type JamMode = 'highway' | 'callout' | 'chords' | 'free';
export type JamEvalKind = 'hit' | 'root' | 'chord-tone' | 'in-key' | 'outside' | 'wrong';

export interface CalloutTarget {
  pc: number;
  positions: Position[];
}

export const JAM_TRACKS: JamTrack[] = [
  {
    id: 'track1-neosoul-c',
    title: 'Neo-Soul Pocket',
    style: 'NEO-SOUL',
    file: 'track1-neosoul-c-85.mp3',
    bpm: 85,
    keyLabel: 'C Major / A Minor',
    rootPc: 0,
    scaleName: 'C Major (Naturals)',
    scalePcs: [0, 2, 4, 5, 7, 9, 11],
    chords: [
      { name: 'Cmaj7', rootPc: 0, tones: [0, 4, 7, 11], bars: 1 },
      { name: 'Am7', rootPc: 9, tones: [9, 0, 4, 7], bars: 1 },
      { name: 'Fmaj7', rootPc: 5, tones: [5, 9, 0, 4], bars: 1 },
      { name: 'G7', rootPc: 7, tones: [7, 11, 2, 5], bars: 1 },
    ],
    totalBars: 4,
    firstBeatSec: TRACK_BEAT_MAPS['track1-neosoul-c']?.[0] ?? 0.01,
    beatTimes: TRACK_BEAT_MAPS['track1-neosoul-c'],
    notes: 'Warm Rhodes 4-bar cycle across natural notes',
  },
  {
    id: 'track2-funk-em',
    title: 'Tight Funk Vamp',
    style: 'FUNK',
    file: 'track2-funk-em-95.mp3',
    bpm: 94,
    keyLabel: 'E Minor',
    rootPc: 4,
    scaleName: 'E Minor Pentatonic',
    scalePcs: [4, 7, 9, 11, 2],
    chords: [
      { name: 'Em7', rootPc: 4, tones: [4, 7, 11, 2], bars: 2 },
      { name: 'Em9', rootPc: 4, tones: [4, 7, 11, 2, 6], bars: 2 },
    ],
    totalBars: 4,
    firstBeatSec: TRACK_BEAT_MAPS['track2-funk-em']?.[0] ?? 0.04,
    beatTimes: TRACK_BEAT_MAPS['track2-funk-em'],
    notes: 'Locked one-chord E minor modal pocket',
  },
  {
    id: 'track3-blues-a',
    title: '12-Bar Blues Shuffle',
    style: 'BLUES',
    file: 'track3-blues-a-90.mp3',
    bpm: 86,
    keyLabel: 'Key of A',
    rootPc: 9,
    scaleName: 'A Blues Scale',
    scalePcs: [9, 0, 2, 3, 4, 7],
    chords: [
      { name: 'A7', rootPc: 9, tones: [9, 1, 4, 7], bars: 4 },
      { name: 'D7', rootPc: 2, tones: [2, 6, 9, 0], bars: 2 },
      { name: 'A7', rootPc: 9, tones: [9, 1, 4, 7], bars: 2 },
      { name: 'E7', rootPc: 4, tones: [4, 8, 11, 2], bars: 1 },
      { name: 'D7', rootPc: 2, tones: [2, 6, 9, 0], bars: 1 },
      { name: 'A7', rootPc: 9, tones: [9, 1, 4, 7], bars: 1 },
      { name: 'E7', rootPc: 4, tones: [4, 8, 11, 2], bars: 1 },
    ],
    totalBars: 12,
    firstBeatSec: TRACK_BEAT_MAPS['track3-blues-a']?.[0] ?? 0.19,
    beatTimes: TRACK_BEAT_MAPS['track3-blues-a'],
    notes: 'Classic I–IV–V shuffle progression in A',
  },
];

export function getTrackUrl(file: string): string {
  if (/^(blob:|https?:|data:|\/)/i.test(file)) return file;
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}tracks/${encodeURIComponent(file)}`;
}

/** Map a fractional beat index to exact playback seconds, using `beatTimes` if available. */
export function beatToTime(track: JamTrack, beat: number): number {
  const shift = track.beatShiftSec ?? 0;
  const bt = track.beatTimes;
  if (bt && bt.length >= 2) {
    const n = bt.length;
    if (beat <= 0) {
      const slope = bt[1] - bt[0];
      return bt[0] + beat * slope + shift;
    }
    if (beat >= n - 1) {
      const slope = bt[n - 1] - bt[n - 2];
      return bt[n - 1] + (beat - (n - 1)) * slope + shift;
    }
    const lo = Math.floor(beat);
    const frac = beat - lo;
    return bt[lo] + frac * (bt[lo + 1] - bt[lo]) + shift;
  }
  const beatDur = 60 / Math.max(30, track.bpm || 90);
  return (track.firstBeatSec ?? 0) + shift + beat * beatDur;
}

/** Map playback time in seconds to a fractional beat index (exact inverse of `beatToTime`). */
export function timeToBeat(track: JamTrack, timeSec: number): number {
  const shift = track.beatShiftSec ?? 0;
  const target = timeSec - shift;
  const bt = track.beatTimes;
  if (bt && bt.length >= 2) {
    const n = bt.length;
    if (target <= bt[0]) {
      const slope = Math.max(0.05, bt[1] - bt[0]);
      return (target - bt[0]) / slope;
    }
    if (target >= bt[n - 1]) {
      const slope = Math.max(0.05, bt[n - 1] - bt[n - 2]);
      return (n - 1) + (target - bt[n - 1]) / slope;
    }
    let lo = 0;
    let hi = n - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (bt[mid + 1] < target) lo = mid + 1;
      else if (bt[mid] > target) hi = mid - 1;
      else {
        const span = Math.max(1e-4, bt[mid + 1] - bt[mid]);
        return mid + (target - bt[mid]) / span;
      }
    }
    const idx = Math.max(0, Math.min(n - 2, lo));
    const span = Math.max(1e-4, bt[idx + 1] - bt[idx]);
    return idx + (target - bt[idx]) / span;
  }
  const beatDur = 60 / Math.max(30, track.bpm || 90);
  return (target - (track.firstBeatSec ?? 0)) / beatDur;
}

export function chordAtTime(
  track: JamTrack,
  timeSec: number,
): { chord: ChordSlot; chordIndex: number; barInCycle: number; beatInBar: number } {
  const totalBeats = Math.max(0, timeToBeat(track, timeSec));
  const cycleBars = Math.max(1, track.totalBars);
  const absBar = Math.floor(totalBeats / 4);
  const barInCycle = ((absBar % cycleBars) + cycleBars) % cycleBars;
  const beatInBar = ((Math.floor(totalBeats) % 4) + 4) % 4;

  let accBars = 0;
  for (let i = 0; i < track.chords.length; i++) {
    const slot = track.chords[i];
    if (barInCycle < accBars + slot.bars) {
      return { chord: slot, chordIndex: i, barInCycle, beatInBar };
    }
    accBars += slot.bars;
  }
  return {
    chord: track.chords[0] ?? { name: track.keyLabel, rootPc: track.rootPc, tones: [track.rootPc], bars: 1 },
    chordIndex: 0,
    barInCycle,
    beatInBar,
  };
}

export function pickNextCallout(
  track: JamTrack,
  tuning: Tuning,
  prevPc: number | null,
  stringFilter: number,
  maxFret = 12,
): CalloutTarget {
  const uniquePcs = [...new Set(track.scalePcs.map((pc) => ((pc % 12) + 12) % 12))];
  const candidates = uniquePcs.filter((pc) => {
    const pos = positionsForPitchClass(pc, tuning, maxFret).filter((p) =>
      stringFilter >= 0 ? p.string === stringFilter : true,
    );
    return pos.length > 0;
  });
  const pool = candidates.length ? candidates : [((track.rootPc % 12) + 12) % 12];
  const nonRepeat = pool.filter((pc) => pc !== prevPc);
  const pickPool = nonRepeat.length ? nonRepeat : pool;
  const pc = pickPool[Math.floor(Math.random() * pickPool.length)];
  const positions = positionsForPitchClass(pc, tuning, maxFret).filter((p) =>
    stringFilter >= 0 ? p.string === stringFilter : true,
  );
  return { pc, positions };
}

export function evaluateJamNote(
  detectedMidi: number,
  track: JamTrack,
  mode: JamMode,
  targetPc: number,
  activeChord: ChordSlot,
): JamEvalKind {
  const pc = pitchClass(detectedMidi);
  if (mode === 'callout') {
    return pc === ((targetPc % 12) + 12) % 12 ? 'hit' : 'wrong';
  }
  if (mode === 'chords') {
    if (pc === ((activeChord.rootPc % 12) + 12) % 12) return 'root';
    if (activeChord.tones.some((t) => ((t % 12) + 12) % 12 === pc)) return 'chord-tone';
    if (track.scalePcs.some((s) => ((s % 12) + 12) % 12 === pc)) return 'in-key';
    return 'outside';
  }
  if (pc === ((track.rootPc % 12) + 12) % 12) return 'root';
  if (activeChord.tones.some((t) => ((t % 12) + 12) % 12 === pc)) return 'chord-tone';
  if (track.scalePcs.some((s) => ((s % 12) + 12) % 12 === pc)) return 'in-key';
  return 'outside';
}
