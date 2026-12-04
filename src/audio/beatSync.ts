import { engine, type EngineMode } from './engine';
import { metronome } from './metronome';
import { OnsetDetector } from './onset';
import { onsetMinLevel } from '../store/settings';

export interface BeatSyncOptions {
  deviceId?: string;
  noiseFloor: number;
  mode?: EngineMode;
  bpm?: number;
  volume?: number;
  plucks?: number;
  signal?: AbortSignal;
  onProgress?: (status: string, count: number, total: number) => void;
}

export interface BeatSyncResult {
  offsetMs: number;
  samples: number[];
}

/**
 * Run a short 4-beat metronome calibration: plays 2 count-in clicks then
 * listens for `plucks` (default 4) muted plucks on the click and returns the
 * median measured round-trip offset in ms.
 */
export async function runBeatSyncCalibration(opts: BeatSyncOptions): Promise<BeatSyncResult | null> {
  const bpm = Math.min(100, Math.max(70, opts.bpm ?? 80));
  const plucks = opts.plucks ?? 4;
  const intervalMs = 60000 / bpm;
  const signal = opts.signal;

  if (signal?.aborted) return null;

  const mode = opts.mode ?? 'bass';
  await engine.start(opts.deviceId || undefined, mode);
  let unsubBeat: (() => void) | undefined;
  let unsubAudio: (() => void) | undefined;
  let abortTimer: number | null = null;

  try {
    metronome.start(bpm, opts.volume ?? 0.65);

    // Wait 2 count-in clicks so the player locks onto the groove
    let seenBeats = 0;
    opts.onProgress?.('COUNT IN…', 0, plucks);
    await new Promise<void>((resolve) => {
      let done = false;
      const finishWait = () => {
        if (done) return;
        done = true;
        unsubBeat?.();
        if (abortTimer !== null) {
          window.clearTimeout(abortTimer);
          abortTimer = null;
        }
        resolve();
      };
      if (signal) {
        signal.addEventListener('abort', finishWait, { once: true });
      }
      unsubBeat = metronome.subscribe(() => {
        seenBeats++;
        if (seenBeats >= 2) finishWait();
      });
      abortTimer = window.setTimeout(finishWait, intervalMs * 2.6);
    });

    if (signal?.aborted) return null;

    const det = new OnsetDetector(onsetMinLevel(opts.noiseFloor, mode), 2.5, 320);
    const samples: number[] = [];
    opts.onProgress?.(`PLUCK 1/${plucks}`, 0, plucks);

    await new Promise<void>((resolve) => {
      let done = false;
      const finishCollect = () => {
        if (done) return;
        done = true;
        unsubAudio?.();
        if (abortTimer !== null) {
          window.clearTimeout(abortTimer);
          abortTimer = null;
        }
        resolve();
      };
      if (signal) {
        signal.addEventListener('abort', finishCollect, { once: true });
      }
      unsubAudio = engine.subscribe((f) => {
        if (done) return;
        if (det.push(f)) {
          const off = metronome.offsetFromBeat(f.t, 0);
          if (off !== null) {
            samples.push(off);
            const n = samples.length;
            if (n >= plucks) {
              opts.onProgress?.(`SAVED ${n}/${plucks}`, n, plucks);
              finishCollect();
            } else {
              opts.onProgress?.(`PLUCK ${n + 1}/${plucks}`, n, plucks);
            }
          }
        }
      });
      abortTimer = window.setTimeout(finishCollect, 10000);
    });

    if (signal?.aborted || samples.length < 2) return null;
    const sorted = [...samples].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const offsetMs = Math.max(-50, Math.min(300, Math.round(median)));
    return { offsetMs, samples };
  } finally {
    unsubAudio?.();
    unsubBeat?.();
    if (abortTimer !== null) window.clearTimeout(abortTimer);
    metronome.stop();
    await engine.stop();
  }
}
