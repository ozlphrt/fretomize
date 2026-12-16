import { describe, expect, it } from 'vitest';
import type { ScoreFrame } from '../drill/scoring';
import { midiToFreq } from '../music/notes';
import { onsetMinLevel } from '../store/settings';
import { classifyRoomNoise, foldOctaveJitter, onsetRatioForGate, ROOM_GATES } from './roomFilter';

const t0 = 1000;

function makeSteadyFrames(midi: number, count: number, clarity = 0.86, centsJitter: number[] = []): ScoreFrame[] {
  const out: ScoreFrame[] = [
    { t: t0, freq: null, clarity: 0.2, rms: 0.08 },
    { t: t0 + 30, freq: null, clarity: 0.3, rms: 0.1 },
  ];
  for (let i = 0; i < count; i++) {
    const c = centsJitter[i % centsJitter.length] ?? 0;
    const f = midiToFreq(midi) * 2 ** (c / 1200);
    out.push({ t: t0 + 70 + i * 25, freq: f, clarity, rms: 0.07 });
  }
  return out;
}

describe('roomFilter — speech vs plucked-note rejection', () => {
  it('exposes QUIET / NORM / NOISY gates and onset ratios', () => {
    expect(ROOM_GATES.map((g) => g.id)).toEqual(['quiet', 'normal', 'noisy']);
    expect(onsetRatioForGate('quiet')).toBe(2.0);
    expect(onsetRatioForGate('normal')).toBe(2.2);
    expect(onsetRatioForGate('noisy')).toBe(2.8);
  });

  it('accepts steady plucked bass notes with natural slight vibrato', () => {
    const frames = makeSteadyFrames(33, 10, 0.88, [0, 6, -4, 8, -5, 3, -2, 5, 0, -4]); // A1
    for (const gate of ['quiet', 'normal', 'noisy'] as const) {
      const r = classifyRoomNoise({
        frames,
        onsetT: t0,
        a4: 440,
        midiRange: [28, 55],
        mode: 'bass',
        roomGate: gate,
        targetMidi: 33,
      });
      expect(r).toEqual({ reject: false });
    }
  });

  it('accepts steady electric guitar notes across high and low strings', () => {
    for (const midi of [55, 76]) { // G3, E5
      const frames = makeSteadyFrames(midi, 8, 0.78, [0, 5, -4, 3, -2, 4, 1, -3]);
      for (const gate of ['normal', 'noisy'] as const) {
        expect(
          classifyRoomNoise({
            frames,
            onsetT: t0,
            a4: 440,
            midiRange: [40, 76],
            mode: 'guitar',
            roomGate: gate,
          }),
        ).toEqual({ reject: false });
      }
    }
  });

  it('rejects gliding human speech syllables in normal and noisy modes', () => {
    const freqs = [130, 142, 155, 172, 190, 178, 158, 140, 124, 115];
    const frames: ScoreFrame[] = freqs.map((freq, i) => ({
      t: t0 + 70 + i * 25,
      freq,
      clarity: 0.85,
      rms: 0.06,
    }));
    for (const gate of ['normal', 'noisy'] as const) {
      const r = classifyRoomNoise({
        frames,
        onsetT: t0,
        a4: 440,
        midiRange: [40, 76],
        mode: 'guitar',
        roomGate: gate,
      });
      expect(r).toEqual({ reject: true, reason: 'speech' });
    }
  });

  it('rejects choppy multi-word chatter broken by consonant gaps', () => {
    const frames: ScoreFrame[] = [
      { t: t0 + 70, freq: 145, clarity: 0.82, rms: 0.05 },
      { t: t0 + 95, freq: 152, clarity: 0.82, rms: 0.05 },
      { t: t0 + 120, freq: null, clarity: 0.25, rms: 0.03 },
      { t: t0 + 145, freq: null, clarity: 0.2, rms: 0.02 },
      { t: t0 + 170, freq: null, clarity: 0.2, rms: 0.02 },
      { t: t0 + 195, freq: 196, clarity: 0.82, rms: 0.05 },
      { t: t0 + 220, freq: 185, clarity: 0.82, rms: 0.05 },
    ];
    expect(
      classifyRoomNoise({
        frames,
        onsetT: t0,
        a4: 440,
        midiRange: [40, 76],
        mode: 'guitar',
        roomGate: 'normal',
      }),
    ).toEqual({ reject: true, reason: 'speech' });
  });

  it('rejects short coughs/bumps as unpitched and distant muffled chatter as low-clarity', () => {
    expect(
      classifyRoomNoise({
        frames: [{ t: t0, freq: null, clarity: 0.1, rms: 0.08 }, { t: t0 + 80, freq: 110, clarity: 0.7, rms: 0.03 }],
        onsetT: t0,
        a4: 440,
        midiRange: [28, 55],
        mode: 'bass',
        roomGate: 'normal',
      }),
    ).toEqual({ reject: true, reason: 'unpitched' });

    const muffled = makeSteadyFrames(45, 7, 0.62);
    expect(
      classifyRoomNoise({
        frames: muffled,
        onsetT: t0,
        a4: 440,
        midiRange: [28, 55],
        mode: 'bass',
        roomGate: 'normal',
      }),
    ).toEqual({ reject: true, reason: 'low-clarity' });

    const noisyMuffledGuitar = makeSteadyFrames(55, 7, 0.65);
    expect(
      classifyRoomNoise({
        frames: noisyMuffledGuitar,
        onsetT: t0,
        a4: 440,
        midiRange: [40, 76],
        mode: 'guitar',
        roomGate: 'noisy',
      }),
    ).toEqual({ reject: true, reason: 'low-clarity' });
  });

  it('rejects out-of-range high laughter on bass and stays lenient in quiet mode', () => {
    const highLaugh = makeSteadyFrames(83, 6, 0.88); // ~988 Hz
    expect(
      classifyRoomNoise({
        frames: highLaugh,
        onsetT: t0,
        a4: 440,
        midiRange: [28, 55],
        mode: 'bass',
        roomGate: 'normal',
      }),
    ).toEqual({ reject: true, reason: 'out-of-range' });

    expect(
      classifyRoomNoise({
        frames: makeSteadyFrames(50, 3, 0.72),
        onsetT: t0,
        a4: 440,
        midiRange: [40, 76],
        mode: 'guitar',
        roomGate: 'quiet',
      }),
    ).toEqual({ reject: false });
  });

  it('rejects brief percussive drum/speaker bleed under ~120ms as unpitched', () => {
    const shortKickBleed: ScoreFrame[] = [
      { t: t0, freq: null, clarity: 0.2, rms: 0.08 },
      { t: t0 + 70, freq: 82.4, clarity: 0.85, rms: 0.06 },
      { t: t0 + 82, freq: 82.4, clarity: 0.85, rms: 0.055 },
      { t: t0 + 94, freq: 82.4, clarity: 0.84, rms: 0.05 },
      { t: t0 + 106, freq: 82.4, clarity: 0.83, rms: 0.04 },
      { t: t0 + 118, freq: 82.4, clarity: 0.82, rms: 0.03 },
    ];
    for (const gate of ['normal', 'noisy'] as const) {
      expect(
        classifyRoomNoise({
          frames: shortKickBleed,
          onsetT: t0,
          a4: 440,
          midiRange: [28, 55],
          mode: 'bass',
          roomGate: gate,
        }),
      ).toEqual({ reject: true, reason: 'unpitched' });
    }
  });

  it('accepts fretted low-E F#1 and G#1 bouncing between fundamental and 2nd harmonic', () => {
    for (const midi of [30, 32]) {
      const bounceFrames: ScoreFrame[] = [
        { t: t0, freq: null, clarity: 0.2, rms: 0.08 },
        ...Array.from({ length: 8 }, (_, i) => ({
          t: t0 + 70 + i * 25,
          freq: midiToFreq(i % 2 === 0 ? midi : midi + 12),
          clarity: 0.68,
          rms: 0.06,
        })),
      ];
      expect(
        classifyRoomNoise({
          frames: bounceFrames,
          onsetT: t0,
          a4: 440,
          midiRange: [28, 55],
          mode: 'bass',
          roomGate: 'normal',
          targetMidi: midi,
        }),
      ).toEqual({ reject: false });

      const noisyBounce = bounceFrames.map((f, i) => (i === 0 ? f : { ...f, clarity: 0.74 }));
      expect(
        classifyRoomNoise({
          frames: noisyBounce,
          onsetT: t0,
          a4: 440,
          midiRange: [28, 55],
          mode: 'bass',
          roomGate: 'noisy',
          targetMidi: midi,
        }),
      ).toEqual({ reject: false });
    }
  });

  it('accepts quieter faster-decaying G-string fret-7 (D3) notes in normal and noisy modes', () => {
    const fret7Frames = makeSteadyFrames(50, 4, 0.84, [0, 3, -2, 2]).map((f) => ({ ...f, rms: 0.016 }));
    for (const gate of ['normal', 'noisy'] as const) {
      expect(
        classifyRoomNoise({
          frames: fret7Frames,
          onsetT: t0,
          a4: 440,
          midiRange: [28, 55],
          mode: 'bass',
          roomGate: gate,
          targetMidi: 50,
        }),
      ).toEqual({ reject: false });
    }
  });

  it('lets a 2nd-harmonic octave ring on upper frets (D4 for D3) pass room filter for scoring feedback', () => {
    const octUpFrames = makeSteadyFrames(62, 5, 0.86);
    expect(
      classifyRoomNoise({
        frames: octUpFrames,
        onsetT: t0,
        a4: 440,
        midiRange: [28, 55],
        mode: 'bass',
        roomGate: 'noisy',
        targetMidi: 50,
      }),
    ).toEqual({ reject: false });

    const unrelatedHighNoise = makeSteadyFrames(83, 6, 0.88);
    expect(
      classifyRoomNoise({
        frames: unrelatedHighNoise,
        onsetT: t0,
        a4: 440,
        midiRange: [28, 55],
        mode: 'bass',
        roomGate: 'noisy',
        targetMidi: 50,
      }),
    ).toEqual({ reject: true, reason: 'out-of-range' });
  });

  it('scales onsetMinLevel proportionally from calibrated quiet floor while guarding loud rooms', () => {
    expect(onsetMinLevel(0.0012, 'bass', 'noisy')).toBeLessThanOrEqual(0.015);
    expect(onsetMinLevel(0.01, 'bass', 'noisy')).toBeGreaterThanOrEqual(0.05);
  });

  it('foldOctaveJitter keeps the majority octave (D3=50 over stray open D2=38) while folding 50/50 low-E bounce down', () => {
    expect(foldOctaveJitter([50, 50, 50, 50, 50, 50, 50, 38]).every((m) => m === 50)).toBe(true);
    expect(foldOctaveJitter([30, 42, 30, 42, 30, 42]).every((m) => m === 30)).toBe(true);
  });
});
