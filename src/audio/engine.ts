import workletUrl from './analyser.worklet.ts?worker&url';

export type EngineMode = 'bass' | 'guitar';

export interface Frame {
  t: number; // performance.now() ms at message arrival
  freq: number | null;
  clarity: number;
  rms: number;
}

type Listener = (f: Frame) => void;
type StateListener = (running: boolean, gen: number) => void;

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
  private stateListeners = new Set<StateListener>();
  private sessionGen = 0;
  private runningGen = 0;

  static async listInputs(): Promise<MediaDeviceInfo[]> {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audioinput');
  }

  onStateChange(l: StateListener): () => void {
    this.stateListeners.add(l);
    return () => this.stateListeners.delete(l);
  }

  private emitState(running: boolean, gen: number) {
    this.stateListeners.forEach((l) => l(running, gen));
  }

  private detachResources(): AudioContext | null {
    const prevRunning = this.runningGen;
    this.runningGen = 0;
    if (prevRunning > 0) this.emitState(false, prevRunning);

    const node = this.node;
    const hp = this.hp;
    const lp1 = this.lp1;
    const lp2 = this.lp2;
    const stream = this.stream;
    const ctx = this.ctx;

    this.node = null;
    this.hp = null;
    this.lp1 = null;
    this.lp2 = null;
    this.stream = null;
    this.ctx = null;

    try { node?.port.close(); } catch { /* ignore */ }
    try { node?.disconnect(); } catch { /* ignore */ }
    try { hp?.disconnect(); } catch { /* ignore */ }
    try { lp1?.disconnect(); } catch { /* ignore */ }
    try { lp2?.disconnect(); } catch { /* ignore */ }
    stream?.getTracks().forEach((t) => t.stop());

    return ctx;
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

  async start(deviceId?: string, mode: EngineMode = 'bass'): Promise<number> {
    const gen = ++this.sessionGen;
    const prevCtx = this.detachResources();
    if (prevCtx && prevCtx.state !== 'closed') {
      try {
        await prevCtx.close();
      } catch {
        // Ignore already-closed AudioContext race
      }
    }
    if (gen !== this.sessionGen) return 0;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    if (gen !== this.sessionGen) {
      stream.getTracks().forEach((t) => t.stop());
      return 0;
    }

    const ctx = new AudioContext({ latencyHint: 'interactive' });
    try {
      await ctx.audioWorklet.addModule(workletUrl);
      if (gen !== this.sessionGen) {
        stream.getTracks().forEach((t) => t.stop());
        if (ctx.state !== 'closed') await ctx.close().catch(() => {});
        return 0;
      }

      this.stream = stream;
      this.ctx = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      const lp1 = ctx.createBiquadFilter();
      lp1.type = 'lowpass';
      lp1.Q.value = 0.7;
      const lp2 = ctx.createBiquadFilter();
      lp2.type = 'lowpass';
      lp2.Q.value = 0.7;
      this.hp = hp;
      this.lp1 = lp1;
      this.lp2 = lp2;
      this.applyFilters(mode);

      const node = new AudioWorkletNode(ctx, 'fretomize-analyser', {
        numberOfOutputs: 0,
        processorOptions: { mode },
      });
      node.port.onmessage = (e: MessageEvent<Omit<Frame, 't'>>) => {
        const frame: Frame = { t: performance.now(), ...e.data };
        this.listeners.forEach((l) => l(frame));
      };
      this.node = node;
      src.connect(hp).connect(lp1).connect(lp2).connect(node);
      await ctx.resume();
      if (gen !== this.sessionGen) {
        await this.stop(gen);
        return 0;
      }
      this.runningGen = gen;
      this.emitState(true, gen);
      return gen;
    } catch (e) {
      if (gen === this.sessionGen) {
        await this.stop(gen);
      } else {
        stream.getTracks().forEach((t) => t.stop());
        if (ctx.state !== 'closed') await ctx.close().catch(() => {});
      }
      throw e;
    }
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  async stop(onlyIfGen?: number): Promise<void> {
    if (onlyIfGen !== undefined && (onlyIfGen <= 0 || this.sessionGen !== onlyIfGen)) return;
    this.sessionGen++;
    const ctx = this.detachResources();
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore already-closed AudioContext race
      }
    }
  }
}

export const engine = new AudioEngine();
