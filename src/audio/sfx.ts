import {
  hasAllBassSamplesReady,
  hasBassSampleReady,
  playBassSample,
  preloadBassSamples,
} from './bassSamples';
import { hasDrumSamplesReady, playDrumSample, preloadDrumKit, type DrumPiece } from './drumSamples';

export type SoundKit = 'studio' | 'guitar' | 'wood' | 'bass' | 'synth' | 'drums';

const SFX_DRUM_PIECES: readonly DrumPiece[] = ['kick', 'snare', 'tom', 'hat-closed', 'hat-soft', 'crash', 'ride', 'splash'];

export const SOUND_KITS: { id: SoundKit; label: string }[] = [
  { id: 'studio', label: 'Warm Rhodes' },
  { id: 'guitar', label: 'Acoustic Strum' },
  { id: 'wood', label: 'Jazz Vibes' },
  { id: 'bass', label: 'Jazz Bass' },
  { id: 'synth', label: 'Warm Analog' },
  { id: 'drums', label: 'Kick & Cymbal' },
];

let sharedCtx: AudioContext | null = null;
let busCtx: AudioContext | null = null;
let dryBus: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let cymbalNoiseBuf: AudioBuffer | null = null;
let bassDriveCurve: Float32Array<ArrayBuffer> | null = null;

function getBassDriveCurve(): Float32Array<ArrayBuffer> {
  if (bassDriveCurve) return bassDriveCurve;
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * Float32Array.BYTES_PER_ELEMENT));
  const norm = Math.tanh(2.1);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(2.1 * x) / norm;
  }
  bassDriveCurve = curve;
  return curve;
}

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
      cymbalNoiseBuf = null;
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

function getCymbalNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cymbalNoiseBuf && cymbalNoiseBuf.sampleRate === ctx.sampleRate) return cymbalNoiseBuf;
  const len = Math.max(2048, Math.floor(ctx.sampleRate * 0.9));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  cymbalNoiseBuf = buf;
  return buf;
}

function playKick(
  ctx: AudioContext,
  bus: AudioNode,
  when: number,
  peak: number,
  startHz = 140,
  endHz = 46,
  dur = 0.24,
) {
  const osc = ctx.createOscillator();
  const sub = ctx.createOscillator();
  const gSub = ctx.createGain();
  const env = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(startHz, when);
  osc.frequency.exponentialRampToValueAtTime(Math.max(30, endHz), when + Math.min(0.085, dur * 0.4));

  sub.type = 'triangle';
  sub.frequency.setValueAtTime(startHz * 0.92, when);
  sub.frequency.exponentialRampToValueAtTime(Math.max(28, endHz), when + Math.min(0.075, dur * 0.35));
  gSub.gain.value = 0.28;

  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak, when + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

  addTransient(ctx, bus, when, 1800, 0.008, peak * 0.36);
  osc.connect(env);
  sub.connect(gSub).connect(env);
  env.connect(bus);

  osc.start(when);
  sub.start(when);
  osc.stop(when + dur + 0.02);
  sub.stop(when + dur + 0.02);
}

function playCymbal(
  ctx: AudioContext,
  bus: AudioNode,
  when: number,
  peak: number,
  dur = 0.45,
  hpHz = 5400,
) {
  const src = ctx.createBufferSource();
  src.buffer = getCymbalNoiseBuffer(ctx);

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.setValueAtTime(hpHz, when);

  const bp1 = ctx.createBiquadFilter();
  bp1.type = 'bandpass';
  bp1.frequency.setValueAtTime(4200, when);
  bp1.Q.value = 1.2;

  const bp2 = ctx.createBiquadFilter();
  bp2.type = 'bandpass';
  bp2.frequency.setValueAtTime(7800, when);
  bp2.Q.value = 1.4;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak, when + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

  src.connect(hp);
  hp.connect(env);
  hp.connect(bp1).connect(env);
  hp.connect(bp2).connect(env);
  env.connect(bus);
  src.start(when);
  src.stop(when + dur + 0.02);

  // Subtle inharmonic metallic shimmer partials
  const metalHp = ctx.createBiquadFilter();
  metalHp.type = 'highpass';
  metalHp.frequency.setValueAtTime(6000, when);
  const metalEnv = ctx.createGain();
  metalEnv.gain.setValueAtTime(0.0001, when);
  metalEnv.gain.linearRampToValueAtTime(peak * 0.14, when + 0.003);
  metalEnv.gain.exponentialRampToValueAtTime(0.0001, when + Math.min(0.24, dur * 0.65));
  metalHp.connect(metalEnv).connect(bus);

  [317, 481, 619, 829].forEach((freq) => {
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(freq, when);
    o.connect(metalHp);
    o.start(when);
    o.stop(when + Math.min(0.26, dur * 0.7));
  });
}

function playDrumTom(
  ctx: AudioContext,
  bus: AudioNode,
  when: number,
  startHz: number,
  endHz: number,
  peak: number,
  dur = 0.2,
) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(startHz, when);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, endHz), when + Math.min(0.11, dur * 0.6));
  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak, when + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(env).connect(bus);
  osc.start(when);
  osc.stop(when + dur + 0.02);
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
    const sub = ctx.createOscillator();
    const body = ctx.createOscillator();
    const harm2 = ctx.createOscillator();
    const growl = ctx.createOscillator();
    const gSub = ctx.createGain();
    const gBody = ctx.createGain();
    const gHarm2 = ctx.createGain();
    const gGrowl = ctx.createGain();
    const preMix = ctx.createGain();
    const lpf = ctx.createBiquadFilter();
    const lowMid = ctx.createBiquadFilter();
    const presence = ctx.createBiquadFilter();
    const env = ctx.createGain();

    const bloomEnd = when + 0.022;
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq * 1.012, when);
    sub.frequency.exponentialRampToValueAtTime(freq, bloomEnd);

    body.type = 'sawtooth';
    body.frequency.setValueAtTime(freq * 1.012, when);
    body.frequency.exponentialRampToValueAtTime(freq, bloomEnd);

    harm2.type = 'triangle';
    harm2.frequency.setValueAtTime(freq * 2 * 1.012, when);
    harm2.frequency.exponentialRampToValueAtTime(freq * 2, bloomEnd);
    harm2.detune.value = 2;

    growl.type = 'sawtooth';
    growl.frequency.setValueAtTime(freq * 1.012, when);
    growl.frequency.exponentialRampToValueAtTime(freq, bloomEnd);
    growl.detune.value = -2.5;

    gSub.gain.value = 0.48;
    gBody.gain.value = 0.42;
    gHarm2.gain.value = 0.36;
    gGrowl.gain.value = 0.18;
    preMix.gain.value = 1;

    lpf.type = 'lowpass';
    lpf.Q.value = 1.6;
    lpf.frequency.setValueAtTime(Math.max(1500, Math.min(3400, freq * 14)), when);
    lpf.frequency.exponentialRampToValueAtTime(
      Math.max(580, Math.min(1350, freq * 5.8)),
      when + Math.min(0.11, dur * 0.25),
    );
    lpf.frequency.exponentialRampToValueAtTime(
      Math.max(360, Math.min(820, freq * 3.4)),
      when + Math.max(0.14, dur * 0.88),
    );

    lowMid.type = 'peaking';
    lowMid.frequency.value = 210;
    lowMid.Q.value = 1.0;
    lowMid.gain.value = 4.0;

    presence.type = 'peaking';
    presence.frequency.value = 820;
    presence.Q.value = 1.2;
    presence.gain.value = 3.0;

    const decayAt = when + Math.min(0.11, dur * 0.22);
    const sustainAt = Math.max(decayAt + 0.03, when + dur * 0.65);
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + 0.007);
    env.gain.linearRampToValueAtTime(peak * 0.78, decayAt);
    env.gain.linearRampToValueAtTime(peak * 0.52, sustainAt);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur);

    addTransient(ctx, preMix, when, 520, 0.014, peak * 0.22);
    addTransient(ctx, preMix, when, 1950, 0.007, peak * 0.14);

    sub.connect(gSub).connect(preMix);
    body.connect(gBody).connect(preMix);
    harm2.connect(gHarm2).connect(preMix);
    growl.connect(gGrowl).connect(preMix);

    if (typeof ctx.createWaveShaper === 'function') {
      const shaper = ctx.createWaveShaper();
      shaper.curve = getBassDriveCurve();
      shaper.oversample = '2x';
      preMix.connect(shaper).connect(lpf);
    } else {
      preMix.connect(lpf);
    }

    lpf.connect(lowMid).connect(presence).connect(env).connect(bus);

    const stopAt = when + dur + 0.04;
    sub.start(when);
    body.start(when);
    harm2.start(when);
    growl.start(when);
    sub.stop(stopAt);
    body.stop(stopAt);
    harm2.stop(stopAt);
    growl.stop(stopAt);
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
function withAudio(fn: (ctx: AudioContext, bus: GainNode) => void, preloadDrums = false): void {
  const au = getAudio();
  if (!au) return;
  const run = () => {
    if (
      preloadDrums &&
      !hasDrumSamplesReady(au.ctx, SFX_DRUM_PIECES) &&
      typeof fetch === 'function' &&
      typeof au.ctx.decodeAudioData === 'function'
    ) {
      void preloadDrumKit(au.ctx, SFX_DRUM_PIECES).then(() => {
        if (au.ctx.state === 'running') fn(au.ctx, au.bus);
      });
      return;
    }
    fn(au.ctx, au.bus);
  };
  if (au.ctx.state === 'suspended') {
    void au.ctx.resume().then(() => {
      if (au.ctx.state === 'running') run();
    }).catch(() => {});
    return;
  }
  run();
}

/** Preload and decode real fingerstyle electric bass samples in the background. */
export function warmBassSamples(): void {
  if (typeof fetch !== 'function') return;
  const au = getAudio();
  if (!au || typeof au.ctx.decodeAudioData !== 'function') return;
  void preloadBassSamples(au.ctx);
}

/** Play a warm plucked reference bass/guitar string during mic-muted intro prep. */
export function playReferenceNote(
  midi: number,
  opts?: { isGuitar?: boolean; a4?: number; volume?: number; duration?: number },
): void {
  withAudio((ctx, bus) => {
    const a4 = opts?.a4 ?? 440;
    const isGuitar = Boolean(opts?.isGuitar);
    const vol = opts?.volume ?? (isGuitar ? 0.34 : 0.44);
    const dur = opts?.duration ?? (isGuitar ? 1.05 : 1.35);

    if (!isGuitar) {
      if (hasBassSampleReady(ctx, midi)) {
        if (playBassSample(ctx, bus, midi, ctx.currentTime + 0.01, { a4, volume: vol, duration: dur })) {
          return;
        }
      } else if (typeof fetch === 'function' && typeof ctx.decodeAudioData === 'function') {
        void preloadBassSamples(ctx, [midi]).then(() => {
          if (ctx.state === 'closed') return;
          if (!playBassSample(ctx, bus, midi, ctx.currentTime + 0.01, { a4, volume: vol, duration: dur })) {
            const freq = a4 * 2 ** ((midi - 69) / 12);
            playVoice(ctx, bus, freq, ctx.currentTime + 0.01, dur, vol, 'bass');
          }
        });
        void preloadBassSamples(ctx);
        return;
      }
    }

    const freq = a4 * 2 ** ((midi - 69) / 12);
    playVoice(ctx, bus, freq, ctx.currentTime + 0.01, dur, vol, isGuitar ? 'guitar' : 'bass');
  });
}

/** Musical chord/groove confirmation on passing a note step. */
export function playHit(perfect: boolean, kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.008;

    if (kit === 'drums') {
      if (hasDrumSamplesReady(ctx, ['kick', 'crash', 'splash'])) {
        if (perfect) {
          playDrumSample(ctx, bus, 'kick', t, 0.56);
          playDrumSample(ctx, bus, 'kick', t + 0.1, 0.72);
          playDrumSample(ctx, bus, 'crash', t + 0.1, 0.42, { maxDur: 0.72, fadeMs: 140 });
        } else {
          playDrumSample(ctx, bus, 'kick', t, 0.68);
          playDrumSample(ctx, bus, 'splash', t + 0.015, 0.42, { maxDur: 0.48, fadeMs: 110 });
        }
        return;
      }
      if (perfect) {
        playKick(ctx, bus, t, 0.24, 132, 48, 0.16);
        playKick(ctx, bus, t + 0.095, 0.34, 148, 46, 0.26);
        playCymbal(ctx, bus, t + 0.095, 0.22, 0.56, 5000);
      } else {
        playKick(ctx, bus, t, 0.3, 140, 48, 0.22);
        playCymbal(ctx, bus, t + 0.015, 0.17, 0.34, 6200);
      }
      return;
    }
    if (kit === 'bass') {
      if (hasAllBassSamplesReady(ctx)) {
        const bassMidis = perfect ? [40, 47, 52, 56] : [40, 47, 52]; // E2-B2-E3-(G#3)
        bassMidis.forEach((m, i) =>
          playBassSample(ctx, bus, m, t + i * 0.055, { volume: 0.32, duration: 0.42 }),
        );
        return;
      }
      if (typeof fetch === 'function' && typeof ctx.decodeAudioData === 'function') {
        void preloadBassSamples(ctx);
      }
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
  }, kit === 'drums');
}

/** Distinct descending two-tone damped thud on an off-target or missed step. */
export function playMiss(kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.008;
    if (kit === 'drums') {
      if (hasDrumSamplesReady(ctx, ['tom', 'hat-closed'])) {
        playDrumSample(ctx, bus, 'hat-closed', t, 0.26, { maxDur: 0.08, fadeMs: 25 });
        playDrumSample(ctx, bus, 'tom', t, 0.48, { maxDur: 0.19, fadeMs: 45, playbackRate: 1.05 });
        playDrumSample(ctx, bus, 'tom', t + 0.09, 0.54, { maxDur: 0.24, fadeMs: 60, playbackRate: 0.84 });
        return;
      }
      playDrumTom(ctx, bus, t, 130, 78, 0.22, 0.17);
      playDrumTom(ctx, bus, t + 0.085, 102, 62, 0.24, 0.21);
      playCymbal(ctx, bus, t, 0.08, 0.055, 7600);
      return;
    }
    const f1 = kit === 'bass' ? 110.0 : 220.0;
    const f2 = kit === 'bass' ? 82.41 : 164.81;
    playVoice(ctx, bus, f1, t, 0.16, 0.16, kit);
    playVoice(ctx, bus, f2, t + 0.078, 0.21, 0.16, kit);
  }, kit === 'drums');
}

/** Musical chime signaling adaptive metronome promotion ('groove') or calm step-back ('focus'). */
export function playStageChange(stage: 'groove' | 'focus', kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.01;
    if (kit === 'drums') {
      if (hasDrumSamplesReady(ctx, ['kick', 'hat-soft', 'crash', 'ride'])) {
        if (stage === 'groove') {
          playDrumSample(ctx, bus, 'kick', t, 0.62);
          playDrumSample(ctx, bus, 'hat-soft', t + 0.075, 0.34);
          playDrumSample(ctx, bus, 'kick', t + 0.15, 0.72);
          playDrumSample(ctx, bus, 'crash', t + 0.15, 0.44, { maxDur: 0.76, fadeMs: 140 });
        } else {
          playDrumSample(ctx, bus, 'ride', t, 0.38, { maxDur: 0.38, fadeMs: 90 });
          playDrumSample(ctx, bus, 'kick', t + 0.1, 0.56);
        }
        return;
      }
      if (stage === 'groove') {
        playKick(ctx, bus, t, 0.26, 136, 48, 0.18);
        playCymbal(ctx, bus, t + 0.07, 0.11, 0.06, 7400);
        playKick(ctx, bus, t + 0.145, 0.32, 148, 46, 0.25);
        playCymbal(ctx, bus, t + 0.145, 0.24, 0.58, 4800);
      } else {
        playCymbal(ctx, bus, t, 0.14, 0.22, 6400);
        playKick(ctx, bus, t + 0.095, 0.24, 128, 48, 0.22);
      }
      return;
    }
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
  }, kit === 'drums');
}

/** End-of-lesson resolution arpeggio or gentle resolving cadence. */
export function playLevelComplete(passed: boolean, kit: SoundKit = 'studio'): void {
  withAudio((ctx, bus) => {
    const t = ctx.currentTime + 0.01;
    if (kit === 'drums') {
      if (hasDrumSamplesReady(ctx, ['kick', 'snare', 'tom', 'hat-closed', 'crash', 'ride'])) {
        if (passed) {
          playDrumSample(ctx, bus, 'kick', t, 0.62);
          playDrumSample(ctx, bus, 'hat-closed', t + 0.08, 0.36);
          playDrumSample(ctx, bus, 'snare', t + 0.16, 0.52);
          playDrumSample(ctx, bus, 'kick', t + 0.28, 0.76);
          playDrumSample(ctx, bus, 'crash', t + 0.28, 0.48, { maxDur: 0.9, fadeMs: 180 });
          playDrumSample(ctx, bus, 'ride', t + 0.42, 0.3, { maxDur: 0.55, fadeMs: 120 });
        } else {
          playDrumSample(ctx, bus, 'tom', t, 0.48, { maxDur: 0.24, fadeMs: 60 });
          playDrumSample(ctx, bus, 'kick', t + 0.18, 0.58);
          playDrumSample(ctx, bus, 'ride', t + 0.18, 0.32, { maxDur: 0.42, fadeMs: 90 });
        }
        return;
      }
      if (passed) {
        playKick(ctx, bus, t, 0.26, 136, 48, 0.18);
        playCymbal(ctx, bus, t + 0.075, 0.12, 0.07, 7200);
        playKick(ctx, bus, t + 0.15, 0.3, 144, 46, 0.22);
        playKick(ctx, bus, t + 0.28, 0.36, 152, 44, 0.3);
        playCymbal(ctx, bus, t + 0.28, 0.26, 0.72, 4600);
      } else {
        playDrumTom(ctx, bus, t, 124, 76, 0.2, 0.18);
        playKick(ctx, bus, t + 0.16, 0.24, 130, 48, 0.24);
        playCymbal(ctx, bus, t + 0.16, 0.12, 0.28, 6200);
      }
      return;
    }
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
  }, kit === 'drums');
}
