import { detectPitchDecimated, rms } from './mpm';

export type EngineMode = 'bass' | 'guitar';

interface ModeConfig {
  winLen: number;
  decimate: number;
  minFreq: number;
  maxFreq: number;
  clarity: number;
  rmsGate: number;
}

const MODES: Record<EngineMode, ModeConfig> = {
  bass: { winLen: 6144, decimate: 4, minFreq: 28, maxFreq: 1000, clarity: 0.66, rmsGate: 0.0025 },
  guitar: { winLen: 3072, decimate: 2, minFreq: 65, maxFreq: 1400, clarity: 0.64, rmsGate: 0.0014 },
};

// Minimal AudioWorklet typings (not part of the DOM lib).
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: Record<string, unknown> });
}
declare function registerProcessor(name: string, ctor: new (options?: { processorOptions?: Record<string, unknown> }) => AudioWorkletProcessor): void;
declare const sampleRate: number;

const MAX_WINDOW = 6144; // ~128 ms @ 48 kHz: >5 full cycles of E1 (41.2 Hz) & F1 (43.7 Hz)
const HOP = 1024; // ~21 ms @ 48 kHz
const RMS_LEN = 1024;

class Analyser extends AudioWorkletProcessor {
  private ring = new Float32Array(MAX_WINDOW);
  private pos = 0;
  private filled = 0;
  private sinceLast = 0;
  private mode: EngineMode = 'bass';

  constructor(options?: { processorOptions?: { mode?: EngineMode } }) {
    super(options);
    if (options?.processorOptions?.mode === 'guitar') this.mode = 'guitar';
    this.port.onmessage = (e: MessageEvent<{ mode?: EngineMode }>) => {
      if (e.data?.mode === 'bass' || e.data?.mode === 'guitar') {
        this.mode = e.data.mode;
      }
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.ring[this.pos] = ch[i];
      this.pos = (this.pos + 1) % MAX_WINDOW;
    }
    this.filled = Math.min(MAX_WINDOW, this.filled + ch.length);
    this.sinceLast += ch.length;

    const cfg = MODES[this.mode];
    if (this.sinceLast >= HOP && this.filled >= cfg.winLen) {
      this.sinceLast = 0;
      // linearise the most recent cfg.winLen samples from the circular ring buffer
      const slice = new Float32Array(cfg.winLen);
      const start = (this.pos - cfg.winLen + MAX_WINDOW) % MAX_WINDOW;
      const firstLen = Math.min(cfg.winLen, MAX_WINDOW - start);
      slice.set(this.ring.subarray(start, start + firstLen), 0);
      if (firstLen < cfg.winLen) {
        slice.set(this.ring.subarray(0, cfg.winLen - firstLen), firstLen);
      }
      const level = rms(slice.subarray(cfg.winLen - RMS_LEN));
      const p =
        level > cfg.rmsGate
          ? detectPitchDecimated(slice, sampleRate, cfg.decimate, cfg.minFreq, cfg.maxFreq, cfg.clarity)
          : null;
      this.port.postMessage({ freq: p?.freq ?? null, clarity: p?.clarity ?? 0, rms: level });
    }
    return true;
  }
}

registerProcessor('fretomize-analyser', Analyser);
