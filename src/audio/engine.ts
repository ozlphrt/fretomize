import workletUrl from './analyser.worklet.ts?worker&url';

export type EngineMode = 'bass' | 'guitar';

export interface Frame {
  t: number; // performance.now() ms at message arrival
  freq: number | null;
  clarity: number;
  rms: number;
}

type Listener = (f: Frame) => void;

/**
 * Microphone/line-in capture. Analysis (MPM pitch + level) runs in an
 * AudioWorklet and posts a frame every ~21 ms.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private hp: BiquadFilterNode | null = null;
  private lp1: BiquadFilterNode | null = null;
  private lp2: BiquadFilterNode | null = null;
  private listeners = new Set<Listener>();

  static async listInputs(): Promise<MediaDeviceInfo[]> {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audioinput');
  }

  private applyFilters(mode: EngineMode) {
    if (!this.hp || !this.lp1 || !this.lp2) return;
    if (mode === 'guitar') {
      // Trim sub-bass 50/60 Hz pickup hum while passing upper guitar harmonics for clearer MPM tracking
      this.hp.frequency.value = 62;
      this.hp.Q.value = 0.7;
      this.lp1.frequency.value = 2200;
      this.lp2.frequency.value = 2200;
    } else {
      // Bass range: keep fundamentals down to B0 (30.9 Hz) while rejecting metronome clicks
      this.hp.frequency.value = 20;
      this.hp.Q.value = 0.5;
      this.lp1.frequency.value = 1400;
      this.lp2.frequency.value = 1400;
    }
  }

  setMode(mode: EngineMode): void {
    this.applyFilters(mode);
    this.node?.port.postMessage({ mode });
  }

  async start(deviceId?: string, mode: EngineMode = 'bass'): Promise<void> {
    await this.stop();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(workletUrl);
    const src = this.ctx.createMediaStreamSource(this.stream);
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    const lp1 = this.ctx.createBiquadFilter();
    lp1.type = 'lowpass';
    lp1.Q.value = 0.7;
    const lp2 = this.ctx.createBiquadFilter();
    lp2.type = 'lowpass';
    lp2.Q.value = 0.7;
    this.hp = hp;
    this.lp1 = lp1;
    this.lp2 = lp2;
    this.applyFilters(mode);

    this.node = new AudioWorkletNode(this.ctx, 'fretomize-analyser', {
      numberOfOutputs: 0,
      processorOptions: { mode },
    });
    this.node.port.onmessage = (e: MessageEvent<Omit<Frame, 't'>>) => {
      const frame: Frame = { t: performance.now(), ...e.data };
      this.listeners.forEach((l) => l(frame));
    };
    src.connect(hp).connect(lp1).connect(lp2).connect(this.node);
    await this.ctx.resume();
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  async stop(): Promise<void> {
    this.node?.port.close();
    this.node?.disconnect();
    this.node = null;
    this.hp?.disconnect();
    this.lp1?.disconnect();
    this.lp2?.disconnect();
    this.hp = null;
    this.lp1 = null;
    this.lp2 = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    await this.ctx?.close();
    this.ctx = null;
  }
}

export const engine = new AudioEngine();
