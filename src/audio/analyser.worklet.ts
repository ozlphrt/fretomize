import { detectPitchDecimated, rms } from './mpm';

// Minimal AudioWorklet typings (not part of the DOM lib).
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;
declare const sampleRate: number;

const WINDOW = 6144; // ~128 ms @ 48 kHz: >5 full cycles of E1 (41.2 Hz) & F1 (43.7 Hz)
const HOP = 1024; // ~21 ms @ 48 kHz
const RMS_LEN = 1024;

class Analyser extends AudioWorkletProcessor {
  private ring = new Float32Array(WINDOW);
  private pos = 0;
  private filled = 0;
  private sinceLast = 0;
  private win = new Float32Array(WINDOW);

  process(inputs: Float32Array[][]): boolean {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.ring[this.pos] = ch[i];
      this.pos = (this.pos + 1) % WINDOW;
    }
    this.filled = Math.min(WINDOW, this.filled + ch.length);
    this.sinceLast += ch.length;
    if (this.sinceLast >= HOP && this.filled >= WINDOW) {
      this.sinceLast = 0;
      // linearise ring buffer (oldest sample first)
      const tail = WINDOW - this.pos;
      this.win.set(this.ring.subarray(this.pos), 0);
      this.win.set(this.ring.subarray(0, this.pos), tail);
      const level = rms(this.win.subarray(WINDOW - RMS_LEN));
      const p = level > 0.0025 ? detectPitchDecimated(this.win, sampleRate, 4, 28, 1000, 0.75) : null;
      this.port.postMessage({ freq: p?.freq ?? null, clarity: p?.clarity ?? 0, rms: level });
    }
    return true;
  }
}

registerProcessor('fretomize-analyser', Analyser);
