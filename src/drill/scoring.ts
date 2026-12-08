import { foldOctaveJitter } from '../audio/roomFilter';
import { freqToMidi, pitchClass } from '../music/notes';

export interface ScoreFrame {
  t: number;
  freq: number | null;
  clarity: number;
  rms: number;
}

export interface AttemptInput {
  frames: ScoreFrame[]; // frames from onset onwards
  onsetT: number;
  promptT: number;
  timeLimitMs: number | null; // null = untimed
  targetPc: number;
  /** If set, the exact pitch (octave included) must be played, i.e. a specific string+fret. */
  targetMidi?: number;
  /** With targetMidi: false = accept the right note in any octave (flagged). Default true. */
  strictOctave?: boolean;
  /** How tight the pass/score tolerances are (default 'normal'). */
  strictness?: Strictness;
  a4?: number;
  /** MIDI range of playable notes (default 4-string bass: E1..G3+12 frets) */
  midiRange?: [number, number];
  weights?: { pitch: number; timing: number; clean: number };
  extraOnsets?: number;
}

export interface AttemptResult {
  pass: boolean;
  score: number;
  pitch: number;
  timing: number;
  cleanliness: number;
  detectedMidi: number | null;
  centsErr: number | null;
  reactionMs: number;
  pitchClassOk: boolean;
  octaveOk: boolean;
  feedback: string[];
  stability?: number;
  sustain?: number;
  clarity?: number;
  sustainMs?: number;
  extraOnsets?: number;
}

export type Strictness = 'relaxed' | 'normal' | 'strict';
export const ON_BEAT_TOL_MS = 85;

interface Tolerances {
  fullCents: number; // pitch scores 100 within this many cents
  zeroCents: number; // ...and 0 at this many
  passScore: number;
  stabilityFreeCents: number; // natural pluck settle / subtle vibrato still scoring 100
  stabilityCents: number; // pitch wobble that zeroes the stability sub-score
  clarityFloor: number; // clarity below this counts as 0
  clarityCeil: number; // realistic instrument clarity that counts as 100
  sustainMs: number;
  minFrames: number;
}

const TOLERANCES: Record<Strictness, Tolerances> = {
  relaxed: {
    fullCents: 20, zeroCents: 75, passScore: 40,
    stabilityFreeCents: 12, stabilityCents: 65,
    clarityFloor: 0.45, clarityCeil: 0.88,
    sustainMs: 180, minFrames: 2,
  },
  normal: {
    fullCents: 15, zeroCents: 60, passScore: 50,
    stabilityFreeCents: 9, stabilityCents: 52,
    clarityFloor: 0.55, clarityCeil: 0.91,
    sustainMs: 220, minFrames: 2,
  },
  strict: {
    fullCents: 10, zeroCents: 50, passScore: 60,
    stabilityFreeCents: 6, stabilityCents: 38,
    clarityFloor: 0.68, clarityCeil: 0.94,
    sustainMs: 300, minFrames: 3,
  },
};

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function scoreAttempt(inp: AttemptInput): AttemptResult {
  const w = inp.weights ?? { pitch: 0.45, timing: 0.25, clean: 0.3 };
  const tol = TOLERANCES[inp.strictness ?? 'normal'];
  const range = inp.midiRange ?? [28, 55];
  const a4 = inp.a4 ?? 440;
  const reactionMs = inp.onsetT - inp.promptT;
  const feedback: string[] = [];

  // Use pitched frames, skipping the attack transient (first 60 ms).
  const pitched = inp.frames.filter((f) => f.freq && f.t - inp.onsetT >= 60);
  const base: AttemptResult = {
    pass: false, score: 0, pitch: 0, timing: 0, cleanliness: 0,
    detectedMidi: null, centsErr: null, reactionMs,
    pitchClassOk: false, octaveOk: false, feedback,
  };
  if (pitched.length < tol.minFrames) {
    feedback.push('No note heard');
    return base;
  }

  const midis = foldOctaveJitter(pitched.map((f) => freqToMidi(f.freq!, a4)));
  const med = median(midis);

  // nearest midi with target pitch class (or the exact target position)
  const exact = inp.targetMidi !== undefined && inp.strictOctave !== false;
  const base0 = Math.round(med);
  let cand = base0;
  let micOctaveCompensated = false;
  if (exact) {
    cand = inp.targetMidi!;
    // Sub-52 Hz acoustic/laptop mic safeguard:
    // Built-in laptop and phone mics physically roll off below ~65 Hz, so E1 (28),
    // F1 (29), F#1 (30), G1 (31), and G#1 (32) often arrive via their 2nd harmonic
    // (MIDI + 12 = E2..G#2) even when played on the right low fret. Credit the note cleanly!
    if (inp.targetMidi! <= 32 && Math.abs(med - (inp.targetMidi! + 12)) <= 0.6) {
      cand = inp.targetMidi! + 12;
      micOctaveCompensated = true;
    }
  } else {
    for (let d = 0; d <= 6; d++) {
      if (pitchClass(base0 + d) === inp.targetPc) { cand = base0 + d; break; }
      if (pitchClass(base0 - d) === inp.targetPc) { cand = base0 - d; break; }
    }
  }
  const centsErr = (med - cand) * 100;
  const pitchClassOk = exact
    ? Math.abs(centsErr) <= tol.zeroCents
    : Math.abs(centsErr) <= tol.zeroCents && pitchClass(Math.round(med)) === inp.targetPc;
  const octaveOk = inp.targetMidi !== undefined
    ? (Math.round(med) === inp.targetMidi || micOctaveCompensated)
    : cand >= range[0] && cand <= range[1];
  const rightNoteWrongOctave = exact && !pitchClassOk && pitchClass(Math.round(med)) === inp.targetPc;

  // Pitch: full marks within a few cents, fading to 0 at the tolerance limit
  const pitch = pitchClassOk ? 100 * clamp(1 - (Math.abs(centsErr) - tol.fullCents) / (tol.zeroCents - tol.fullCents)) : 0;

  // Timing
  let timing = 100;
  if (inp.timeLimitMs) {
    const fast = 0.5 * inp.timeLimitMs;
    timing = reactionMs <= fast ? 100 : 100 * clamp(1 - (reactionMs - fast) / (inp.timeLimitMs - fast));
  }

  // Cleanliness
  const allDevs = midis.map((m) => (m - med) * 100);
  // Ignore isolated 1-frame harmonic/octave glitches (>150c away from median) when measuring pitch wobble
  const inliers = allDevs.filter((d) => Math.abs(d) <= 150);
  const devs = inliers.length >= 2 ? inliers : allDevs;
  const std = Math.sqrt(devs.reduce((s, d) => s + d * d, 0) / devs.length);
  const stability = clamp(
    1 - Math.max(0, std - tol.stabilityFreeCents) / (tol.stabilityCents - tol.stabilityFreeCents),
  );
  // sustain uses either 10% of the pluck peak OR the final clearly pitched frame, so low-gain/decayed sustain isn't penalized
  const peak = Math.max(...inp.frames.map((f) => f.rms));
  const cutoff = Math.max(0.003, 0.1 * peak);
  const lastLoud = [...inp.frames].reverse().find((f) => f.rms > cutoff) ?? inp.frames[inp.frames.length - 1];
  const lastPitchedT = pitched[pitched.length - 1].t;
  const sustainMs = Math.max(lastLoud.t, lastPitchedT) - inp.onsetT;
  const sustain = clamp(sustainMs / tol.sustainMs);
  const meanClarity = pitched.reduce((s, f) => s + f.clarity, 0) / pitched.length;
  const clarity = clamp((meanClarity - tol.clarityFloor) / (tol.clarityCeil - tol.clarityFloor));
  const extra = inp.extraOnsets ?? 0;
  const noise = clamp(1 - 0.3 * extra);
  const cleanliness = (100 * (stability + sustain + clarity + noise)) / 4;

  const score = w.pitch * pitch + w.timing * timing + w.clean * cleanliness;
  const pass = pitchClassOk && score >= tol.passScore;

  if (rightNoteWrongOctave) feedback.push('Wrong string/octave');
  else if (!pitchClassOk) feedback.push('Wrong note');
  else if (centsErr > tol.fullCents) feedback.push(`Sharp +${centsErr.toFixed(0)}c`);
  else if (centsErr < -tol.fullCents) feedback.push(`Flat ${centsErr.toFixed(0)}c`);
  if (pitchClassOk && !octaveOk) feedback.push('Diff. octave');
  if (inp.timeLimitMs && timing < 50) feedback.push('Too slow');
  if (stability < 0.5) feedback.push('Unsteady pitch');
  if (sustain < 0.5) feedback.push('Note cut short');
  if (extra > 0) feedback.push('Double trigger');
  if (clarity < 0.35) feedback.push('Buzzy tone');

  return {
    ...base,
    pass,
    score,
    pitch,
    timing,
    cleanliness,
    detectedMidi: med,
    centsErr,
    pitchClassOk,
    octaveOk,
    stability: stability * 100,
    sustain: sustain * 100,
    clarity: clarity * 100,
    sustainMs,
    extraOnsets: extra,
  };
}

export interface LiveCoach {
  good: string[];
  fix: string[];
}

export function buildLiveCoach(
  res: AttemptResult,
  opts: {
    targetMidi?: number;
    targetStringName?: string;
    timeLimitMs?: number | null;
    hinted?: boolean;
    beatOffsetMs?: number | null;
  } = {},
): LiveCoach {
  const good: string[] = [];
  const fix: string[] = [];

  if (res.detectedMidi === null) {
    fix.push('Play stronger when lit');
    return { good, fix };
  }

  // ---- What's GOOD (up to 3 ultra-short wins) ----
  if (res.pitchClassOk && res.centsErr !== null) {
    const absC = Math.abs(res.centsErr);
    const signed = `${res.centsErr >= 0 ? '+' : ''}${Math.round(res.centsErr)}c`;
    if (absC <= 6) good.push(`Dead-on (${signed})`);
    else if (res.pitch >= 80) good.push(`In tune (${signed})`);
  } else if (
    opts.targetMidi !== undefined &&
    ((Math.round(res.detectedMidi) - opts.targetMidi) % 12 === 0)
  ) {
    good.push('Right note name');
  }

  if (res.reactionMs > 0 && res.reactionMs <= 950) {
    good.push(`Fast ${(res.reactionMs / 1000).toFixed(2)}s`);
  } else if (opts.timeLimitMs && res.timing >= 85) {
    good.push('Good pace');
  }

  const sust = res.sustain ?? 100;
  const stab = res.stability ?? 100;
  const clar = res.clarity ?? 100;
  if (sust >= 85 && stab >= 85 && clar >= 80) good.push('Clean sustain');
  else if (clar >= 82) good.push('Clean tone');
  else if (sust >= 85) good.push('Solid ring');

  if (opts.beatOffsetMs != null && Math.abs(opts.beatOffsetMs) <= ON_BEAT_TOL_MS) {
    good.push('On beat');
  }

  // ---- What to FIX (up to 2 highest-priority actionable cues) ----
  if (!res.pitchClassOk) {
    if (opts.targetMidi !== undefined) {
      const diff = opts.targetMidi - Math.round(res.detectedMidi);
      if (diff % 12 === 0) {
        fix.push(`Wrong octave — use ${opts.targetStringName ? `${opts.targetStringName} str` : 'target string'}`);
      } else if (Math.abs(diff) <= 6) {
        fix.push(`Move ${Math.abs(diff)} fret${Math.abs(diff) > 1 ? 's' : ''} ${diff > 0 ? 'up' : 'down'}`);
      } else {
        fix.push(`Check ${opts.targetStringName ? `${opts.targetStringName} string` : 'string'} position`);
      }
    } else {
      fix.push('Check target fret');
    }
  } else if (res.centsErr !== null && res.pitch < 85) {
    if (res.centsErr > 0) fix.push(`Sharp +${Math.round(res.centsErr)}c — ease press`);
    else fix.push(`Flat ${Math.round(res.centsErr)}c — press firmer`);
  }

  if (sust < 60) fix.push('Cut short — ring longer');
  if (clar < 55) fix.push('Buzzy — fret closer to wire');
  if (stab < 60) fix.push('Wobbly — steady pressure');
  if ((res.extraOnsets ?? 0) > 0) fix.push('Mute between plucks');

  if (opts.timeLimitMs && res.timing < 60) {
    fix.push(`Slow ${(res.reactionMs / 1000).toFixed(1)}s — aim faster`);
  }
  if (opts.beatOffsetMs != null && Math.abs(opts.beatOffsetMs) > ON_BEAT_TOL_MS) {
    fix.push(`${opts.beatOffsetMs > 0 ? 'Late' : 'Early'} ${Math.round(Math.abs(opts.beatOffsetMs))}ms on beat`);
  }
  if (opts.hinted) fix.push('Try without hint');

  return { good: good.slice(0, opts.beatOffsetMs != null ? 4 : 3), fix: fix.slice(0, 2) };
}

export function buildSessionPulse(
  history: AttemptResult[],
): { text: string; tone: 'good' | 'neutral' | 'bad' } | null {
  if (history.length < 2) return null;
  let streak = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].pass) streak++;
    else break;
  }
  const avg = history.reduce((s, r) => s + r.score, 0) / history.length;
  if (streak >= 3) {
    return { text: `Streak ${streak} · Avg ${Math.round(avg)} · Solid groove`, tone: 'good' };
  }

  const recent = history.slice(-3);
  if (recent.filter((r) => r.detectedMidi !== null && (r.sustain ?? 100) < 60).length >= 2) {
    return { text: 'Coach: Let notes ring longer', tone: 'bad' };
  }
  if (recent.filter((r) => r.detectedMidi !== null && (r.clarity ?? 100) < 55).length >= 2) {
    return { text: 'Coach: Press behind fret wire', tone: 'bad' };
  }
  if (recent.filter((r) => r.pitchClassOk && (r.centsErr ?? 0) > 15).length >= 2) {
    return { text: 'Coach: Running sharp — ease grip', tone: 'bad' };
  }
  if (recent.filter((r) => r.pitchClassOk && (r.centsErr ?? 0) < -15).length >= 2) {
    return { text: 'Coach: Running flat — press firmer', tone: 'bad' };
  }
  if (recent.filter((r) => r.detectedMidi !== null && r.timing < 60).length >= 2) {
    return { text: 'Coach: Lock string on GET READY', tone: 'neutral' };
  }

  const passed = history.filter((r) => r.pass).length;
  return { text: `Session: ${passed}/${history.length} clean · Avg ${Math.round(avg)}`, tone: 'neutral' };
}
