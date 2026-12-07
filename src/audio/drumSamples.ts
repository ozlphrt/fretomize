export type DrumPiece =
  | 'kick'
  | 'snare'
  | 'sidestick'
  | 'tom'
  | 'hat-closed'
  | 'hat-soft'
  | 'hat-open'
  | 'crash'
  | 'ride'
  | 'splash';

export const DRUM_FILES: Record<DrumPiece, string> = {
  kick: 'kick.wav',
  snare: 'snare.wav',
  sidestick: 'sidestick.wav',
  tom: 'tom.wav',
  'hat-closed': 'hat-closed.wav',
  'hat-soft': 'hat-soft.wav',
  'hat-open': 'hat-open.wav',
  crash: 'crash.wav',
  ride: 'ride.wav',
  splash: 'splash.wav',
};

const ALL_PIECES = Object.keys(DRUM_FILES) as DrumPiece[];

const rawCache = new Map<DrumPiece, Promise<ArrayBuffer | null>>();
const decodedCache = new WeakMap<AudioContext, Map<DrumPiece, AudioBuffer>>();
const inflightDecode = new WeakMap<AudioContext, Map<DrumPiece, Promise<void>>>();

function sampleUrl(piece: DrumPiece): string {
  const base = (import.meta.env?.BASE_URL || '/').replace(/\/?$/, '/');
  return `${base}samples/drums/${DRUM_FILES[piece]}`;
}

function getCtxMap(ctx: AudioContext): Map<DrumPiece, AudioBuffer> {
  let m = decodedCache.get(ctx);
  if (!m) {
    m = new Map();
    decodedCache.set(ctx, m);
  }
  return m;
}

function fetchRaw(piece: DrumPiece): Promise<ArrayBuffer | null> {
  if (typeof fetch !== 'function') return Promise.resolve(null);
  let p = rawCache.get(piece);
  if (!p) {
    p = fetch(sampleUrl(piece))
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null);
    rawCache.set(piece, p);
  }
  return p;
}

async function ensurePieceDecoded(ctx: AudioContext, piece: DrumPiece): Promise<void> {
  if (typeof ctx.decodeAudioData !== 'function') return;
  const map = getCtxMap(ctx);
  if (map.has(piece)) return;

  let inflight = inflightDecode.get(ctx);
  if (!inflight) {
    inflight = new Map();
    inflightDecode.set(ctx, inflight);
  }
  const existing = inflight.get(piece);
  if (existing) {
    await existing;
    return;
  }

  const job = (async () => {
    try {
      const raw = await fetchRaw(piece);
      if (!raw || raw.byteLength === 0 || ctx.state === 'closed') return;
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      if (decoded) map.set(piece, decoded);
    } catch {
      // Fall back transparently to synthesized audio if decode/fetch fails
    } finally {
      inflight?.delete(piece);
    }
  })();

  inflight.set(piece, job);
  await job;
}

/** Check whether all requested drum samples are already decoded for this AudioContext. */
export function hasDrumSamplesReady(
  ctx: AudioContext,
  pieces: readonly DrumPiece[] = ALL_PIECES,
): boolean {
  const map = decodedCache.get(ctx);
  return !!map && pieces.every((p) => map.has(p));
}

/** Fetch and decode studio drum samples for the given AudioContext (no-op if fetch/decode unavailable). */
export async function preloadDrumKit(
  ctx: AudioContext,
  pieces: readonly DrumPiece[] = ALL_PIECES,
): Promise<void> {
  if (typeof fetch !== 'function' || typeof ctx.decodeAudioData !== 'function') return;
  await Promise.all(pieces.map((p) => ensurePieceDecoded(ctx, p)));
}

/**
 * Play a decoded acoustic drum sample at `when` on `dest`.
 * Returns `true` if played from a loaded buffer; otherwise kicks off background decode and returns `false`.
 */
export function playDrumSample(
  ctx: AudioContext,
  dest: AudioNode,
  piece: DrumPiece,
  when: number,
  gain = 0.7,
  opts?: { maxDur?: number; fadeMs?: number; playbackRate?: number; highpassHz?: number },
): boolean {
  const buf = decodedCache.get(ctx)?.get(piece);
  if (!buf) {
    void ensurePieceDecoded(ctx, piece);
    return false;
  }
  if (typeof ctx.createBufferSource !== 'function' || typeof ctx.createGain !== 'function') {
    return false;
  }

  const src = ctx.createBufferSource();
  src.buffer = buf;
  if (opts?.playbackRate && src.playbackRate) {
    src.playbackRate.setValueAtTime(opts.playbackRate, when);
  }

  const g = ctx.createGain();
  const level = Math.max(0.0002, gain);
  if (opts?.highpassHz && opts.highpassHz > 0 && typeof ctx.createBiquadFilter === 'function') {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(opts.highpassHz, when);
    src.connect(hp).connect(g).connect(dest);
  } else {
    src.connect(g).connect(dest);
  }

  if (opts?.maxDur !== undefined && opts.maxDur > 0.015) {
    const fadeSec = Math.min(opts.maxDur * 0.65, (opts.fadeMs ?? 28) / 1000);
    const fadeStart = Math.max(when + 0.004, when + opts.maxDur - fadeSec);
    g.gain.setValueAtTime(level, when);
    g.gain.setValueAtTime(level, fadeStart);
    g.gain.exponentialRampToValueAtTime(0.0001, when + opts.maxDur);
    src.start(when);
    src.stop(when + opts.maxDur + 0.015);
  } else {
    g.gain.setValueAtTime(level, when);
    src.start(when);
  }
  return true;
}
