import workletUrl from './analyser.worklet.ts?worker&url';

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
  private listeners = new Set<Listener>();

  static async listInputs(): Promise<MediaDeviceInfo[]> {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audioinput');
  }

  async start(deviceId?: string): Promise<void> {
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
    // Band-limit to the bass range: removes DC/rumble and rejects metronome clicks and
    // other high-frequency content before analysis.
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 20; hp.Q.value = 0.5;
    const lp1 = this.ctx.createBiquadFilter();
    lp1.type = 'lowpass'; lp1.frequency.value = 1400; lp1.Q.value = 0.7;
    const lp2 = this.ctx.createBiquadFilter();
    lp2.type = 'lowpass'; lp2.frequency.value = 1400; lp2.Q.value = 0.7;
    this.node = new AudioWorkletNode(this.ctx, 'fretomize-analyser', { numberOfOutputs: 0 });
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
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    await this.ctx?.close();
    this.ctx = null;
  }
}

export const engine = new AudioEngine();
