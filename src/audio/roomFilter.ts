import type { ScoreFrame } from '../drill/scoring';
import { freqToMidi } from '../music/notes';

export type RoomGate = 'quiet' | 'normal' | 'noisy';

export const ROOM_GATES: { id: RoomGate; label: string; short: string; desc: string }[] = [
  {
    id: 'quiet',
    label: 'Quiet / Direct Cable',
    short: 'QUIET',
    desc: 'Lowest gate, minimal filtering (best for audio interfaces or quiet rooms)',
  },
  {
    id: 'normal',
    label: 'Normal Room',
    short: 'NORM',
    desc: 'Filters casual speech & room bumps while keeping plucked notes responsive',
  },
  {
    id: 'noisy',
    label: 'Noisy Room (Block Chat)',
    short: 'NOISY',
    desc: 'Higher trigger gate + strict pitch-lock filter to ignore nearby conversations',
  },
];

export function onsetRatioForGate(gate: RoomGate): number {
  if (gate === 'quiet') return 2.0;
  if (gate === 'noisy') return 2.8;
  return 2.2;
}

export interface NoiseCheckInput {
  frames: ScoreFrame[];
  onsetT: number;
  a4: number;
  midiRange: [number, number];
  mode: 'bass' | 'guitar';
  roomGate: RoomGate;
  targetMidi?: number;
}

export interface NoiseCheckResult {
  reject: boolean;
  reason?: 'unpitched' | 'speech' | 'out-of-range' | 'low-clarity';
}

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Normalize frames that bounce +-12 semitones between fundamental and 2nd harmonic
 * (common on thick fretted low-E strings like F1/F#1/G1/G#1) to the dominant lower octave
 * while leaving gliding vocal pitch curves unchanged.
 */
export function foldOctaveJitter(midis: number[]): number[] {
  if (midis.length < 2) return midis;
  let bestAnchor = midis[0];
  let bestClusterCount = -1;
  let bestExactCount = -1;

  for (const m of midis) {
    let clusterCnt = 0;
    let exactCnt = 0;
    for (const x of midis) {
      const sameOct = Math.abs(x - m) <= 0.7;
      if (sameOct) exactCnt += 1;
      if (sameOct || Math.abs(x - (m + 12)) <= 0.7 || Math.abs(x - (m - 12)) <= 0.7) {
        clusterCnt += 1;
      }
    }
    if (
      clusterCnt > bestClusterCount ||
      (clusterCnt === bestClusterCount &&
        (exactCnt > bestExactCount || (exactCnt === bestExactCount && m < bestAnchor)))
    ) {
      bestClusterCount = clusterCnt;
      bestExactCount = exactCnt;
      bestAnchor = m;
    }
  }

  if (bestClusterCount < Math.ceil(midis.length * 0.5)) return midis;

  const lower = midis.find((x) => Math.abs(x - (bestAnchor - 12)) <= 0.7);
  if (lower !== undefined) {
    const lowerCnt = midis.filter((x) => Math.abs(x - (bestAnchor - 12)) <= 0.7).length;
    if (lowerCnt >= 2 && lowerCnt >= Math.ceil(bestClusterCount * 0.35)) {
      bestAnchor = lower;
    }
  }

  return midis.map((x) => {
    if (Math.abs(x - (bestAnchor + 12)) <= 0.7) return x - 12;
    if (Math.abs(x - (bestAnchor - 12)) <= 0.7) return x + 12;
    return x;
  });
}

/**
 * Separate steady plucked strings from human speech, laughter, and room bumps.
 * Speech constantly glides across pitch contours and breaks on consonants, while
 * fretted/open notes lock onto a steady fundamental with sustained clarity.
 */
export function classifyRoomNoise(inp: NoiseCheckInput): NoiseCheckResult {
  const postAttack = inp.frames.filter((f) => f.t - inp.onsetT >= 60);
  const pitched = postAttack.filter((f) => f.freq !== null && f.freq > 0);
  if (pitched.length < 2) {
    return { reject: true, reason: 'unpitched' };
  }
  if (inp.roomGate === 'quiet') {
    return { reject: false };
  }

  const rawMidis = pitched.map((f) => freqToMidi(f.freq!, inp.a4));
  const midis = foldOctaveJitter(rawMidis);
  const med = median(midis);
  const [lo, hi] = inp.midiRange;
  const effectiveHi = inp.targetMidi !== undefined && inp.targetMidi <= 32 ? Math.max(hi, inp.targetMidi + 12) : hi;
  const octaveUpTarget = inp.targetMidi !== undefined && Math.abs(med - (inp.targetMidi + 12)) <= 0.7;
  if (!octaveUpTarget && (med < lo - 1.5 || med > effectiveHi + 2.5)) {
    return { reject: true, reason: 'out-of-range' };
  }

  const tolCents = inp.roomGate === 'noisy' ? 50 : 60;
  const inliers = pitched.filter((_, i) => Math.abs((midis[i] - med) * 100) <= tolCents);
  const minInliers = inp.roomGate === 'noisy' ? 4 : 3;
  const minInlierRatio = inp.roomGate === 'noisy' ? 0.68 : 0.55;
  if (inliers.length < minInliers || inliers.length / pitched.length < minInlierRatio) {
    return { reject: true, reason: 'speech' };
  }

  // Reject brief percussive transients (e.g., speaker drum bleed or thumps) that vanish before sustained string sustain
  const spanMs = inliers[inliers.length - 1].t - inliers[0].t;
  const lastInlierMs = inliers[inliers.length - 1].t - inp.onsetT;
  const minSpanMs = inp.roomGate === 'noisy' ? 75 : 70;
  const minTailMs = inp.roomGate === 'noisy' ? 135 : 135;
  if (spanMs < minSpanMs || lastInlierMs < minTailMs) {
    return { reject: true, reason: 'unpitched' };
  }

  // Contiguous steady-pitch run (rejects chopped consonant-vowel speech bursts)
  // and frame-to-frame pitch glide speed.
  let longestRun = 0;
  let curRun = 0;
  let prevSteadyMidi: number | null = null;
  let prevPitchedMidi: number | null = null;
  let pitchedIdx = 0;
  const stepDeltas: number[] = [];

  for (const f of postAttack) {
    if (!f.freq || f.freq <= 0) {
      curRun = 0;
      prevSteadyMidi = null;
      prevPitchedMidi = null;
      continue;
    }
    const m = midis[pitchedIdx++];
    if (prevPitchedMidi !== null) {
      stepDeltas.push(Math.abs(m - prevPitchedMidi) * 100);
    }
    prevPitchedMidi = m;

    const withinMed = Math.abs((m - med) * 100) <= tolCents;
    const steadyStep = prevSteadyMidi === null || Math.abs(m - prevSteadyMidi) * 100 <= 45;
    if (withinMed && steadyStep) {
      curRun += 1;
      if (curRun > longestRun) longestRun = curRun;
      prevSteadyMidi = m;
    } else {
      curRun = withinMed ? 1 : 0;
      prevSteadyMidi = withinMed ? m : null;
    }
  }

  const minRun = inp.roomGate === 'noisy' ? 3 : 3;
  const maxMedianStep = inp.roomGate === 'noisy' ? 18 : 26;
  if (longestRun < minRun || (stepDeltas.length >= 2 && median(stepDeltas) > maxMedianStep)) {
    return { reject: true, reason: 'speech' };
  }

  const maxClarity = Math.max(...inliers.map((f) => f.clarity));
  const minPeakClarity =
    inp.roomGate === 'noisy'
      ? inp.mode === 'guitar' ? 0.74 : 0.72
      : inp.mode === 'guitar' ? 0.67 : 0.66;
  if (maxClarity < minPeakClarity) {
    return { reject: true, reason: 'low-clarity' };
  }

  return { reject: false };
}
