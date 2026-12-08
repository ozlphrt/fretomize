import { describe, expect, it } from 'vitest';
import { buildLiveCoach, buildSessionPulse, scoreAttempt, type ScoreFrame } from './scoring';
import { midiToFreq } from '../music/notes';

function frames(midi: number, centsShift = 0, n = 25, rms = 0.1): ScoreFrame[] {
  return Array.from({ length: n }, (_, i) => ({
    t: 1000 + i * 20,
    freq: midiToFreq(midi + centsShift / 100),
    clarity: 0.97,
    rms,
  }));
}

describe('scoreAttempt', () => {
  const common = { onsetT: 1000, promptT: 0, timeLimitMs: 5000 };
  it('passes a clean, correct, fast note', () => {
    const r = scoreAttempt({ ...common, onsetT: 1000, frames: frames(45), targetPc: 9 });
    expect(r.pass).toBe(true);
    expect(r.score).toBeGreaterThan(90);
  });
  it('flags sharp notes', () => {
    const r = scoreAttempt({ ...common, frames: frames(45, 40), targetPc: 9 });
    expect(r.feedback.join()).toContain('Sharp');
    expect(r.pitch).toBeLessThan(60);
  });
  it('strictness changes how a slightly sharp note is judged', () => {
    const f = frames(45, 35);
    const strict = scoreAttempt({ ...common, frames: f, targetPc: 9, strictness: 'strict' });
    const relaxed = scoreAttempt({ ...common, frames: f, targetPc: 9, strictness: 'relaxed' });
    expect(relaxed.score).toBeGreaterThan(strict.score);
    expect(relaxed.pass).toBe(true);
  });
  it('does not punish quiet playing (sustain is relative to the note\'s own level)', () => {
    const r = scoreAttempt({ ...common, frames: frames(45, 0, 25, 0.008), targetPc: 9 });
    expect(r.feedback.join()).not.toContain('cut short');
    expect(r.pass).toBe(true);
  });
  it('fails the wrong note', () => {
    const r = scoreAttempt({ ...common, frames: frames(46), targetPc: 9 });
    expect(r.pass).toBe(false);
    expect(r.pitchClassOk).toBe(false);
  });
  it('accepts any octave of the pitch class, flagging out of range', () => {
    const r = scoreAttempt({ ...common, frames: frames(69), targetPc: 9 });
    expect(r.pitchClassOk).toBe(true);
    expect(r.octaveOk).toBe(false);
  });
  it('penalises slow reaction', () => {
    const r = scoreAttempt({ ...common, onsetT: 4800, frames: frames(45).map((f) => ({ ...f, t: f.t + 3800 })), targetPc: 9 });
    expect(r.timing).toBeLessThan(15);
  });
  it('exact position: same note in another octave fails (strict)', () => {
    // target A1 (33) on the A string; played A2 (45)
    const r = scoreAttempt({ ...common, frames: frames(45), targetPc: 9, targetMidi: 33 });
    expect(r.pass).toBe(false);
    expect(r.feedback.join()).toContain('Wrong string/octave');
  });
  it('exact position: correct octave passes', () => {
    const r = scoreAttempt({ ...common, frames: frames(33), targetPc: 9, targetMidi: 33 });
    expect(r.pass).toBe(true);
  });
  it('exact position: loose octave accepts other octaves', () => {
    const r = scoreAttempt({ ...common, frames: frames(45), targetPc: 9, targetMidi: 33, strictOctave: false });
    expect(r.pass).toBe(true);
    expect(r.octaveOk).toBe(false);
  });
  it('credits open E1, F1, and G#1 when a small mic only captures the 2nd harmonic', () => {
    // Target E1 (28), mic heard pure E2 (40); F1 (29)->F2 (41); G#1 (32)->G#2 (44)
    const eRes = scoreAttempt({ ...common, frames: frames(40), targetPc: 4, targetMidi: 28 });
    const fRes = scoreAttempt({ ...common, frames: frames(41), targetPc: 5, targetMidi: 29 });
    const gsRes = scoreAttempt({ ...common, frames: frames(44), targetPc: 8, targetMidi: 32 });
    expect(eRes.pass).toBe(true);
    expect(fRes.pass).toBe(true);
    expect(gsRes.pass).toBe(true);
    // Conversely, when targeting 12th-fret E2 (40), playing E1 (28) does NOT pass strict octave
    const rev = scoreAttempt({ ...common, frames: frames(28), targetPc: 4, targetMidi: 40 });
    expect(rev.pass).toBe(false);
  });
  it('folds 50/50 fundamental and 2nd-harmonic splits for F#1 cleanly without C2 median drift', () => {
    const splitFrames: ScoreFrame[] = Array.from({ length: 12 }, (_, i) => ({
      t: 1000 + i * 20,
      freq: midiToFreq(i % 2 === 0 ? 30 : 42),
      clarity: 0.74,
      rms: 0.08,
    }));
    const res = scoreAttempt({ ...common, frames: splitFrames, targetPc: 6, targetMidi: 30 });
    expect(res.pass).toBe(true);
    expect(res.pitchClassOk).toBe(true);
    expect(Math.round(res.detectedMidi ?? 0)).toBe(30);
  });
  it('handles no pitched frames', () => {
    const r = scoreAttempt({ ...common, frames: [], targetPc: 9 });
    expect(r.pass).toBe(false);
  });
  it('gives high CLEAN scores for realistic plucked bass notes with moderate clarity and settle wobble', () => {
    const bassFrames: ScoreFrame[] = Array.from({ length: 17 }, (_, i) => {
      const wobble = (i % 2 === 0 ? 7 : -7);
      return {
        t: 1000 + i * 20,
        freq: midiToFreq(33 + wobble / 100),
        clarity: 0.87,
        rms: i === 0 ? 0.15 : Math.max(0.018, 0.15 * Math.exp(-i * 0.14)),
      };
    });
    const r = scoreAttempt({ ...common, frames: bassFrames, targetPc: 9, targetMidi: 33 });
    expect(r.pass).toBe(true);
    expect(r.cleanliness).toBeGreaterThanOrEqual(90);
    expect(r.feedback.join()).not.toContain('Buzzy tone');
    expect(r.feedback.join()).not.toContain('Note cut short');
    expect(r.feedback.join()).not.toContain('Unsteady pitch');
  });
  it('ignores isolated single-frame harmonic glitches when computing pitch stability', () => {
    const glitchFrames = frames(33, 0, 20, 0.08).map((f, i) =>
      i === 5 ? { ...f, freq: midiToFreq(45) } : { ...f, clarity: 0.91 },
    );
    const r = scoreAttempt({ ...common, frames: glitchFrames, targetPc: 9, targetMidi: 33 });
    expect(r.pass).toBe(true);
    expect(r.cleanliness).toBeGreaterThanOrEqual(85);
  });
  it('still penalises genuinely buzzy, unsteady, or cut-short notes', () => {
    const sloppyFrames: ScoreFrame[] = Array.from({ length: 6 }, (_, i) => ({
      t: 1000 + i * 20,
      freq: midiToFreq(33 + (i % 2 === 0 ? 38 : -38) / 100),
      clarity: 0.52,
      rms: 0.05,
    }));
    const r = scoreAttempt({ ...common, frames: sloppyFrames, targetPc: 9, targetMidi: 33 });
    expect(r.cleanliness).toBeLessThan(45);
    expect(r.feedback.join()).toContain('Unsteady pitch');
    expect(r.feedback.join()).toContain('Note cut short');
    expect(r.feedback.join()).toContain('Buzzy tone');
  });
});

describe('buildLiveCoach & buildSessionPulse', () => {
  const baseOpts = { targetMidi: 28, targetStringName: 'E', timeLimitMs: 5000 };
  it('lists concise GOOD wins and leaves FIX empty on a clean fast note', () => {
    const r = scoreAttempt({
      onsetT: 650,
      promptT: 0,
      timeLimitMs: 5000,
      frames: frames(28, 1, 20, 0.08),
      targetPc: 4,
      targetMidi: 28,
    });
    const c = buildLiveCoach(r, baseOpts);
    expect(c.good.some((g) => g.startsWith('Dead-on'))).toBe(true);
    expect(c.good.some((g) => g.startsWith('Fast'))).toBe(true);
    expect(c.good).toContain('Clean sustain');
    expect(c.fix).toEqual([]);
  });

  it('gives an exact fret movement cue when playing 2 frets low or high', () => {
    const low = scoreAttempt({
      onsetT: 1000,
      promptT: 0,
      timeLimitMs: 5000,
      frames: frames(28, 0, 20, 0.08),
      targetPc: 6,
      targetMidi: 30, // F#1 vs played E1 (2 frets low)
    });
    expect(buildLiveCoach(low, { ...baseOpts, targetMidi: 30 }).fix[0]).toBe('Move 2 frets up');

    const high = scoreAttempt({
      onsetT: 1000,
      promptT: 0,
      timeLimitMs: 5000,
      frames: frames(30, 0, 20, 0.08),
      targetPc: 4,
      targetMidi: 28, // E1 vs played F#1 (2 frets high)
    });
    expect(buildLiveCoach(high, { ...baseOpts, targetMidi: 28 }).fix[0]).toBe('Move 2 frets down');
  });

  it('flags buzzy, cut-short, and sharp intonation concisely', () => {
    const sloppy = Array.from({ length: 5 }, (_, i) => ({
      t: 1000 + i * 20,
      freq: midiToFreq(33 + 0.35),
      clarity: 0.52,
      rms: 0.06,
    }));
    const r = scoreAttempt({
      onsetT: 1000,
      promptT: 0,
      timeLimitMs: 5000,
      frames: sloppy,
      targetPc: 9,
      targetMidi: 33,
    });
    const c = buildLiveCoach(r, { targetMidi: 33, targetStringName: 'A', timeLimitMs: 5000 });
    expect(c.fix.length).toBe(2);
    expect(c.fix[0]).toContain('Sharp');
    expect(c.fix[1]).toContain('Cut short');
  });

  it('detects both pass streaks and recurring habits in buildSessionPulse', () => {
    const passAttempt = scoreAttempt({
      onsetT: 600,
      promptT: 0,
      timeLimitMs: 5000,
      frames: frames(33, 0, 20, 0.08),
      targetPc: 9,
      targetMidi: 33,
    });
    const streakPulse = buildSessionPulse([passAttempt, passAttempt, passAttempt]);
    expect(streakPulse?.tone).toBe('good');
    expect(streakPulse?.text).toContain('Streak 3');

    const buzzFrames = Array.from({ length: 18 }, (_, i) => ({
      t: 1000 + i * 20,
      freq: midiToFreq(33),
      clarity: 0.5,
      rms: 0.06,
    }));
    const buzzAttempt = scoreAttempt({
      onsetT: 1000,
      promptT: 0,
      timeLimitMs: 5000,
      frames: buzzFrames,
      targetPc: 9,
      targetMidi: 33,
    });
    const trendPulse = buildSessionPulse([buzzAttempt, buzzAttempt]);
    expect(trendPulse?.tone).toBe('bad');
    expect(trendPulse?.text).toContain('Press behind fret wire');
  });
});
