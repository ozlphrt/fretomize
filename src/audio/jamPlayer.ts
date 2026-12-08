export interface JamPlayerState {
  playing: boolean;
  currentTime: number;
  duration: number;
  loading: boolean;
  error: string;
}

type Listener = (state: JamPlayerState) => void;

/**
 * Web Audio backed MP3 player with 24 dB/oct Bass-Cut high-pass filter (165 Hz)
 * and pitch-preserving playback speed so players can carve a clean pocket for bass or guitar.
 */
export class JamPlayer {
  private audio: HTMLAudioElement | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private hp1: BiquadFilterNode | null = null;
  private hp2: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;
  private raf: number | null = null;
  private listeners = new Set<Listener>();

  private volume = 0.72;
  private bassCut = true;
  private speed = 1;
  private loop = true;
  private currentUrl = '';
  private clockAnchorMedia = 0;
  private clockAnchorPerf = 0;
  private smoothTime = 0;
  private clockAnchored = false;
  private state: JamPlayerState = {
    playing: false,
    currentTime: 0,
    duration: 0,
    loading: false,
    error: '',
  };

  private emit(patch: Partial<JamPlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  private anchorClock(mediaSec: number) {
    this.clockAnchorMedia = mediaSec;
    this.smoothTime = mediaSec;
    this.clockAnchorPerf = typeof performance !== 'undefined' ? performance.now() : 0;
    this.clockAnchored = true;
  }

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (this.audio) return this.audio;

    const a = new Audio();
    a.crossOrigin = 'anonymous';
    a.preload = 'auto';
    a.loop = this.loop;
    a.playbackRate = this.speed;
    applyPreservesPitch(a, true);

    a.addEventListener('loadstart', () => {
      this.emit({ loading: true, error: '' });
    });
    a.addEventListener('loadedmetadata', () => {
      this.emit({
        duration: Number.isFinite(a.duration) ? a.duration : 0,
        loading: false,
      });
    });
    a.addEventListener('canplay', () => {
      this.emit({ loading: false });
    });
    a.addEventListener('play', () => {
      this.anchorClock(a.currentTime || 0);
      this.emit({ playing: true, error: '' });
      this.startTick();
    });
    a.addEventListener('pause', () => {
      this.clockAnchored = false;
      this.emit({ playing: false, currentTime: a.currentTime || 0 });
      this.stopTick();
    });
    a.addEventListener('ended', () => {
      if (!a.loop) {
        this.clockAnchored = false;
        this.emit({ playing: false, currentTime: a.duration || 0 });
        this.stopTick();
      }
    });
    a.addEventListener('error', () => {
      this.stopTick();
      this.emit({
        playing: false,
        loading: false,
        error: 'Unable to load audio file',
      });
    });

    this.audio = a;
    return a;
  }

  private ensureGraph(a: HTMLAudioElement) {
    if (typeof window === 'undefined') return;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.source = this.ctx.createMediaElementSource(a);
      this.hp1 = this.ctx.createBiquadFilter();
      this.hp2 = this.ctx.createBiquadFilter();
      this.gain = this.ctx.createGain();

      this.hp1.type = 'highpass';
      this.hp1.Q.value = 0.78;
      this.hp2.type = 'highpass';
      this.hp2.Q.value = 0.78;

      const cutoff = this.bassCut ? 165 : 20;
      this.hp1.frequency.value = cutoff;
      this.hp2.frequency.value = cutoff;
      this.gain.gain.value = this.volume;

      this.source
        .connect(this.hp1)
        .connect(this.hp2)
        .connect(this.gain)
        .connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private startTick() {
    this.stopTick();
    const tick = () => {
      const a = this.audio;
      if (!a || a.paused) {
        this.raf = null;
        return;
      }
      const raw = a.currentTime || 0;
      const dur = Number.isFinite(a.duration) ? a.duration : this.state.duration;
      const now = performance.now();
      const pred = this.clockAnchorMedia + ((now - this.clockAnchorPerf) / 1000) * this.speed;

      let next: number;
      if (!this.clockAnchored || Math.abs(raw - pred) > 0.08) {
        this.anchorClock(raw);
        next = raw;
      } else {
        next = pred + (raw - pred) * 0.12;
        if (next < 0) next = 0;
        if (dur > 0 && next > dur) next = dur;
        this.clockAnchorMedia = next;
        this.clockAnchorPerf = now;
        this.smoothTime = next;
      }

      this.emit({
        currentTime: next,
        duration: dur,
      });
      this.raf = window.requestAnimationFrame(tick);
    };
    this.raf = window.requestAnimationFrame(tick);
  }

  private stopTick() {
    if (this.raf !== null) {
      window.cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }

  getSnapshot(): JamPlayerState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  load(url: string) {
    const hadAudio = this.audio !== null;
    const a = this.ensureAudio();
    if (!a) return;
    if (hadAudio && this.currentUrl === url) return;
    const wasPlaying = !a.paused;
    a.pause();
    this.stopTick();
    this.clockAnchored = false;
    this.currentUrl = url;
    a.src = url;
    a.load();
    this.emit({ playing: false, currentTime: 0, duration: 0, loading: true, error: '' });
    if (wasPlaying) {
      void this.play();
    }
  }

  async play(): Promise<void> {
    const a = this.ensureAudio();
    if (!a) return;
    this.ensureGraph(a);
    applyPreservesPitch(a, true);
    a.playbackRate = this.speed;
    a.loop = this.loop;
    try {
      await a.play();
    } catch (e) {
      this.emit({
        playing: false,
        loading: false,
        error: (e as Error)?.message || 'Playback blocked',
      });
    }
  }

  pause() {
    this.audio?.pause();
  }

  seek(sec: number) {
    const a = this.audio;
    if (!a) return;
    const maxD = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : sec;
    const clamped = Math.max(0, Math.min(maxD, sec));
    a.currentTime = clamped;
    this.anchorClock(clamped);
    this.emit({ currentTime: clamped });
  }

  setVolume(v: number) {
    const clamped = Math.max(0, Math.min(1, v));
    this.volume = clamped;
    if (this.gain && this.ctx) {
      this.gain.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
    } else if (this.audio) {
      this.audio.volume = clamped;
    }
  }

  setBassCut(on: boolean) {
    this.bassCut = on;
    const cutoff = on ? 165 : 20;
    if (this.hp1 && this.hp2 && this.ctx) {
      const now = this.ctx.currentTime;
      this.hp1.frequency.setTargetAtTime(cutoff, now, 0.025);
      this.hp2.frequency.setTargetAtTime(cutoff, now, 0.025);
    }
  }

  setSpeed(rate: number) {
    const clamped = Math.max(0.5, Math.min(1.5, rate));
    if (this.audio && !this.audio.paused && this.clockAnchored) {
      const now = performance.now();
      const curPred = this.clockAnchorMedia + ((now - this.clockAnchorPerf) / 1000) * this.speed;
      const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : this.state.duration;
      const safePred = Math.max(0, dur > 0 ? Math.min(dur, curPred) : curPred);
      this.anchorClock(safePred);
    } else if (this.clockAnchored) {
      this.anchorClock(this.smoothTime);
    }
    this.speed = clamped;
    if (this.audio) {
      applyPreservesPitch(this.audio, true);
      this.audio.playbackRate = clamped;
    }
  }

  setLoop(on: boolean) {
    this.loop = on;
    if (this.audio) this.audio.loop = on;
  }

  dispose() {
    this.stopTick();
    this.clockAnchored = false;
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    try {
      this.source?.disconnect();
      this.hp1?.disconnect();
      this.hp2?.disconnect();
      this.gain?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.audio = null;
    this.ctx = null;
    this.source = null;
    this.hp1 = null;
    this.hp2 = null;
    this.gain = null;
    this.currentUrl = '';
    this.listeners.clear();
  }
}

function applyPreservesPitch(a: HTMLAudioElement, on: boolean) {
  const anyAudio = a as unknown as {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in anyAudio) anyAudio.preservesPitch = on;
  if ('mozPreservesPitch' in anyAudio) anyAudio.mozPreservesPitch = on;
  if ('webkitPreservesPitch' in anyAudio) anyAudio.webkitPreservesPitch = on;
}
