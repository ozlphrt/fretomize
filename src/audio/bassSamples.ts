export interface BassSampleEntry {
  midi: number;
  file: string;
}

export const BASS_SAMPLES: readonly BassSampleEntry[] = [
  { midi: 23, file: 'B0.mp3' },
  { midi: 28, file: 'E1.mp3' },
  { midi: 31, file: 'G1.mp3' },
  { midi: 33, file: 'A1.mp3' },
  { midi: 36, file: 'C2.mp3' },
  { midi: 38, file: 'D2.mp3' },
  { midi: 41, file: 'F2.mp3' },
  { midi: 43, file: 'G2.mp3' },
  { midi: 45, file: 'A2.mp3' },
  { midi: 48, file: 'C3.mp3' },
  { midi: 52, file: 'E3.mp3' },
  { midi: 55, file: 'G3.mp3' },
];

const rawCache = new Map<string, Promise<ArrayBuffer | null>>();
const decodedCache = new WeakMap<AudioContext, Map<string, AudioBuffer>>();
const inflightDecode = new WeakMap<AudioContext, Map<string, Promise<void>>>();

function sampleUrl(file: string): string {
  const base = (import.meta.env?.BASE_URL || '/').replace(/\/?$/, '/');
  return `${base}samples/bass/${file}`;
}

/** Find the closest sampled fingerstyle bass note and pitch-shift offset in semitones. */
export function findNearestBassSample(midi: number): {
  sample: BassSampleEntry;
  semitoneOffset: number;
} {
  let best = BASS_SAMPLES[0];
  let bestDist = Math.abs(best.midi - midi);
  for (let i = 1; i < BASS_SAMPLES.length; i++) {
    const s = BASS_SAMPLES[i];
    const d = Math.abs(s.midi - midi);
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return { sample: best, semitoneOffset: midi - best.midi };
}

function getCtxMap(ctx: AudioContext): Map<string, AudioBuffer> {
  let m = decodedCache.get(ctx);
  if (!m) {
    m = new Map();
    decodedCache.set(ctx, m);
  }
  return m;
}

function fetchRaw(file: string): Promise<ArrayBuffer | null> {
  if (typeof fetch !== 'function') return Promise.resolve(null);
  let p = rawCache.get(file);
  if (!p) {
    p = fetch(sampleUrl(file))
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null);
    rawCache.set(file, p);
  }
  return p;
}

async function ensureSampleDecoded(ctx: AudioContext, file: string): Promise<void> {
  if (typeof ctx.decodeAudioData !== 'function') return;
  const map = getCtxMap(ctx);
  if (map.has(file)) return;

  let inflight = inflightDecode.get(ctx);
  if (!inflight) {
    inflight = new Map();
    inflightDecode.set(ctx, inflight);
  }
  const existing = inflight.get(file);
  if (existing) {
    await existing;
    return;
  }

  const job = (async () => {
    try {
      const raw = await fetchRaw(file);
      if (!raw || raw.byteLength === 0 || ctx.state === 'closed') return;
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      if (decoded) map.set(file, decoded);
    } catch {
      // Fall back to synthesized bass audio if decode/fetch fails
    } finally {
      inflight?.delete(file);
    }
  })();

  inflight.set(file, job);
  await job;
}

/** True when the nearest fingerstyle bass sample for `midi` is decoded on this context. */
export function hasBassSampleReady(ctx: AudioContext, midi: number): boolean {
  const { sample } = findNearestBassSample(midi);
  return !!decodedCache.get(ctx)?.has(sample.file);
}

/** True when all bundled bass samples are decoded on this context. */
export function hasAllBassSamplesReady(ctx: AudioContext): boolean {
  const map = decodedCache.get(ctx);
  return !!map && BASS_SAMPLES.every((s) => map.has(s.file));
}

/** Fetch and decode sampled electric bass notes (optionally filtered to specific target MIDIs). */
export async function preloadBassSamples(
  ctx: AudioContext,
  midis?: readonly number[],
): Promise<void> {
  if (typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') return;
  const files = midis?.length
    ? Array.from(new Set(midis.map((m) => findNearestBassSample(m).sample.file)))
    : BASS_SAMPLES.map((s) => s.file);
  await Promise.all(files.map((file) => ensureSampleDecoded(ctx, file)));
}

/**
 * Play a decoded fingerstyle electric bass sample through PC-speaker-friendly cabinet EQ.
 * Returns false if the nearest sample is not yet decoded on `ctx`.
 */
export function playBassSample(
  ctx: AudioContext,
  bus: AudioNode,
  midi: number,
  when: number,
  opts?: { a4?: number; volume?: number; duration?: number },
): boolean {
  const { sample, semitoneOffset } = findNearestBassSample(midi);
  const buf = decodedCache.get(ctx)?.get(sample.file);
  if (!buf) return false;

  const a4 = opts?.a4 ?? 440;
  const dur = opts?.duration ?? 1.35;
  const peak = (opts?.volume ?? 0.44) * 2.2;

  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 2 ** (semitoneOffset / 12) * (a4 / 440);

  const lowMid = ctx.createBiquadFilter();
  lowMid.type = 'peaking';
  lowMid.frequency.value = 220;
  lowMid.Q.value = 1.0;
  lowMid.gain.value = 4.2;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 850;
  presence.Q.value = 1.1;
  presence.gain.value = 2.8;

  const env = ctx.createGain();
  const fadeStart = Math.max(when + 0.08, when + dur - 0.16);
  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(peak, when + 0.004);
  env.gain.setValueAtTime(peak, fadeStart);
  env.gain.linearRampToValueAtTime(0.0001, when + dur);

  src.connect(lowMid).connect(presence).connect(env).connect(bus);
  src.start(when);
  src.stop(when + dur + 0.02);
  return true;
}
