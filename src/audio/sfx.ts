export type SoundKit = 'studio' | 'guitar' | 'wood' | 'bass' | 'synth';

export const SOUND_KITS: { id: SoundKit; label: string }[] = [
  { id: 'studio', label: 'Warm Rhodes' },
  { id: 'guitar', label: 'Acoustic Strum' },
  { id: 'wood', label: 'Jazz Vibes' },
  { id: 'bass', label: 'Jazz Bass' },
  { id: 'synth', label: 'Warm Analog' },
];

let sharedCtx: AudioContext | null = null;
let busCtx: AudioContext | null = null;
let dryBus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function getAudio(): { ctx: AudioContext; bus: GainNode } | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new AC({ latencyHint: 'interactive' });
      busCtx = null;
      dryBus = null;
      noiseBuf = null;
    }
    if (sharedCtx.state === 'suspended') void sharedCtx.resume().catch(() => {});
    if (busCtx !== sharedCtx || !dryBus) {
      const ctx = sharedCtx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 12;
      comp.ratio.value = 3;
      comp.attack.value = 0.004;
      comp.release.value = 0.16;
      comp.connect(ctx.destination);

      const dry = ctx.createGain();
      dry.gain.value = 0.9;
      dry.connect(comp);

      // Soft stereo studio room impulse (~0.58s warm tail)
      const len = Math.max(1024, Math.floor(ctx.sampleRate * 0.58));
      const ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const decay = Math.pow(1 - i / len, 2.8);
          lp = lp * 0.72 + (Math.random() * 2 - 1) * 0.28;
          d[i] = lp * decay * 0.45;
        }
      }
      const conv = ctx.createConvolver();
      conv.buffer = ir;
      const wet = ctx.createGain();
      wet.gain.value = 0.25;
      dry.connect(conv).connect(wet).connect(comp);

      busCtx = ctx;
      dryBus = dry;
    }
    return { ctx: sharedCtx, bus: dryBus };
  } catch {
    return null;
  }
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const len = Math.max(256, Math.floor(ctx.sampleRate * 0.04));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

function addTransient(ctx: AudioContext, dest: AudioNode, when: number, freqHz: number, dur: number, level: number) {
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(freqHz, when);
  bp.Q.value = 1.6;
  const g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, level), when);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  src.connect(bp).connect(g).connect(dest);
  src.start(when);
  src.stop(when + dur + 0.01);
}

/** Synthesize one warm musical note in the chosen acoustic/instrument kit. */
function playVoice(
  ctx: AudioContext,
  bus: AudioNode,
  freq: number,
  when: number,
  dur: number,
  peak: number,
  kit: SoundKit,
) {
  if (kit === 'guitar') {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const lpf = ctx.createBiquadFilter();
    const body = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, when);
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq * 2, when);
    g1.gain.value = 0.78;
    g2.gain.value = 0.2;

    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(Math.min(5400, freq * 5.5), when);
    lpf.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 1.4), when + Math.min(0.22, dur * 0.75));
    lpf.Q.value = 1.1;

    body.type = 'peaking';
    body.frequency.value = 220;
    body.gain.value = 3.5;

    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    addTransient(ctx, body, when, 2400, 0.005, peak * 0.14);
    osc1.connect(g1).connect(lpf);
    osc2.connect(g2).connect(lpf);
    lpf.connect(body).connect(env).connect(bus);
    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + dur + 0.03);
    osc2.stop(when + dur + 0.03);
    return;
  }

  if (kit === 'bass') {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    const lpf = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, when);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, when);
    g1.gain.value = 0.85;
    g2.gain.value = 0.24;

    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(Math.min(3600, freq * 4.2), when);
    lpf.frequency.exponentialRampToValueAtTime(Math.max(140, freq * 1.3), when + Math.min(0.24, dur * 0.8));

    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    addTransient(ctx, lpf, when, 950, 0.008, peak * 0.12);
    osc1.connect(g1).connect(lpf);
    osc2.connect(g2).connect(lpf);
    lpf.connect(env).connect(bus);
    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + dur + 0.03);
    osc2.stop(when + dur + 0.03);
    return;
  }

  if (kit === 'wood') {
    // Jazz Vibes: warm sine + short metallic bar harmonic (3.98x) + gentle 5.2Hz tremolo
    const fund = ctx.createOscillator();
    const bar = ctx.createOscillator();
    const gBar = ctx.createGain();
    const trem = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const env = ctx.createGain();

    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, when);
    bar.type = 'sine';
    bar.frequency.setValueAtTime(freq * 3.98, when);

    gBar.gain.setValueAtTime(peak * 0.28, when);
    gBar.gain.exponentialRampToValueAtTime(0.0001, when + 0.075);

    trem.gain.value = 0.86;
    lfo.type = 'sine';
    lfo.frequency.value = 5.2;
    lfoGain.gain.value = 0.14;
    lfo.connect(lfoGain).connect(trem.gain);

    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    addTransient(ctx, env, when, 1800, 0.006, peak * 0.16);
    fund.connect(trem).connect(env).connect(bus);
    bar.connect(gBar).connect(bus);
    fund.start(when);
    bar.start(when);
    lfo.start(when);
    fund.stop(when + dur + 0.03);
    bar.stop(when + 0.1);
    lfo.stop(when + dur + 0.03);
    return;
  }

  if (kit === 'synth') {
    // Warm Analog (Juno-style): detuned dual oscillators through a silky swept lowpass
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const env = ctx.createGain();

    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(freq, when);
    oscA.detune.value = -5.5;
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(freq, when);
    oscB.detune.value = 5.5;

    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(2600, when);
    lpf.frequency.exponentialRampToValueAtTime(680, when + dur * 0.85);
    lpf.Q.value = 1.4;

    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak * 0.72, when + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    oscA.connect(lpf);
    oscB.connect(lpf);
    lpf.connect(env).connect(bus);
    oscA.start(when);
    oscB.start(when);
    oscA.stop(when + dur + 0.03);
    oscB.stop(when + dur + 0.03);
    return;
  }

  // 'studio' — Warm Rhodes electric piano: chorused warm fundamental + subtle 2x body + short 4x tine bell
  const fundA = ctx.createOscillator();
  const fundB = ctx.createOscillator();
  const body = ctx.createOscillator();
  const tine = ctx.createOscillator();
  const gBody = ctx.createGain();
  const gTine = ctx.createGain();
  const env = ctx.createGain();

  fundA.type = 'sine';
  fundA.frequency.setValueAtTime(freq, when);
  fundA.detune.value = -2.5;
  fundB.type = 'sine';
  fundB.frequency.setValueAtTime(freq, when);
  fundB.detune.value = 2.5;

  body.type = 'triangle';
  body.frequency.setValueAtTime(freq * 2, when);
  gBody.gain.setValueAtTime(0.16, when);
  gBody.gain.exponentialRampToValueAtTime(0.02, when + Math.min(0.18, dur));

  tine.type = 'sine';
  tine.frequency.setValueAtTime(freq * 4, when);
  gTine.gain.setValueAtTime(peak * 0.22, when);
  gTine.gain.exponentialRampToValueAtTime(0.0001, when + 0.055);

  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak * 0.78, when + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

  fundA.connect(env);
  fundB.connect(env);
  body.connect(gBody).connect(env);
  env.connect(bus);
  tine.connect(gTine).connect(bus);

  fundA.start(when);
  fundB.start(when);
  body.start(when);
  tine.start(when);
  fundA.stop(when + dur + 0.03);
  fundB.stop(when + dur + 0.03);
  body.stop(when + dur + 0.03);
  tine.stop(when + 0.07);
}

/** Invoke Web Audio playback safely, resuming a suspended AudioContext before scheduling. */
function withAudio(fn: (ctx: AudioContext, bus: GainNode) => void): void {
  const au = getAudio();
  if (!au) return;
  if (au.ctx.state === 'suspended') {
    void au.ctx.resume().then(() => {
      if (au.ctx.state === 'running') fn(au.ctx, au.bus);
    }).catch(() => {});
    return;
  }
  fn(au.ctx, au.bus);
}

/** Play a warm plucked reference bass/guitar string during mic-muted intro prep. */
export function playReferenceNote(
  midi: number,
  opts?: { isGuitar?: boolean; a4?: number; volume?: number },
): void {
  withAudio((ctx, bus) => {
    const a4 = opts?.a4 ?? 440;
    const vol = opts?.volume ?? 0.28;
    const freq = a4 * 2 ** ((midi - 69) / 12);
    playVoice(ctx, bus, freq, ctx.currentTime + 0.01, opts?.isGuitar ? 0.42 : 0.48, vol, opts?.isGuitar ? 'guitar' : 'bass');
  });
}

/** Musical chord/groove confirmation on passing a note step. */
export function playHit(perfect: boolean, kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.008;

    if (kit === 'bass') {
      const notes = perfect ? [82.41, 123.47, 164.81, 207.65] : [82.41, 123.47, 164.81]; // E2-B2-E3-(G#3)
      notes.forEach((f, i) => playVoice(ctx, bus, f, t + i * 0.048, 0.26, 0.23, kit));
      return;
    }
    if (kit === 'guitar') {
      const notes = perfect ? [196.0, 246.94, 293.66, 369.99, 440.0] : [196.0, 246.94, 293.66, 369.99]; // Gmaj9 / Gmaj7
      notes.forEach((f, i) => playVoice(ctx, bus, f, t + i * 0.026, 0.38, 0.16, kit));
      return;
    }
    // Cmaj7 / Cmaj9 lush rolled voicing
    const notes = perfect ? [261.63, 329.63, 392.0, 493.88, 587.33] : [261.63, 329.63, 392.0, 493.88];
    notes.forEach((f, i) => playVoice(ctx, bus, f, t + i * 0.032, 0.36, 0.15, kit));
  });
}

/** Distinct descending two-tone damped thud on an off-target or missed step. */
export function playMiss(kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.008;
    const f1 = kit === 'bass' ? 110.0 : 220.0;
    const f2 = kit === 'bass' ? 82.41 : 164.81;
    playVoice(ctx, bus, f1, t, 0.16, 0.16, kit);
    playVoice(ctx, bus, f2, t + 0.078, 0.21, 0.16, kit);
  });
}

/** Musical chime signaling adaptive metronome promotion ('groove') or calm step-back ('focus'). */
export function playStageChange(stage: 'groove' | 'focus', kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.01;
    const scale = kit === 'bass' ? 0.5 : 1;
    if (stage === 'groove') {
      [261.63, 329.63, 392.0, 523.25].forEach((f, i) => {
        playVoice(ctx, bus, f * scale, t + i * 0.055, i === 3 ? 0.42 : 0.24, 0.14, kit);
      });
    } else {
      [392.0, 261.63].forEach((f, i) => {
        playVoice(ctx, bus, f * scale, t + i * 0.095, 0.34, 0.13, kit);
      });
    }
  });
}

/** End-of-lesson resolution arpeggio or gentle resolving cadence. */
export function playLevelComplete(passed: boolean, kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.01;
    const scale = kit === 'bass' ? 0.5 : 1;
    if (passed) {
      [261.63, 329.63, 392.0, 493.88, 587.33, 783.99].forEach((f, i) => {
        playVoice(ctx, bus, f * scale, t + i * 0.068, i >= 4 ? 0.52 : 0.32, 0.13, kit);
      });
    } else {
      // Gentle IV -> I cadence
      [174.61, 220.0, 261.63].forEach((f) => playVoice(ctx, bus, f * scale, t, 0.28, 0.1, kit));
      [130.81, 196.0, 261.63].forEach((f) => playVoice(ctx, bus, f * scale, t + 0.18, 0.42, 0.11, kit));
    }
  });
}
