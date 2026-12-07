import { useEffect, useRef, useState } from 'react';
import { AudioEngine, engine } from '../audio/engine';
import { runBeatSyncCalibration } from '../audio/beatSync';
import { OnsetDetector } from '../audio/onset';
import { playHit, playReferenceNote, SOUND_KITS, type SoundKit } from '../audio/sfx';
import {
  listEnglishVoices,
  resolveVoiceLabel,
  speakCue,
  speechSupported,
  stopSpeech,
  subscribeVoices,
  type VoiceOption,
} from '../audio/speech';
import type { Accidental } from '../music/notes';
import { getTuning } from '../music/fretboard';
import { exportBackup, importBackup } from '../store/backup';
import { onsetMinLevel, useSettings } from '../store/settings';
import { LedBar } from './Leds';

type Cal = 'idle' | 'noise' | 'latency-wait' | 'latency-go' | 'sync' | 'done';

const VOICE_SAMPLES = [
  'F sharp, A string',
  'B flat, D string',
  'Note A, open',
  'C sharp, G string, fret 6',
  'E, low E, fret 12',
];

export function Settings({
  onOpenPlacement,
  onAudioBusyChange,
}: {
  onOpenPlacement?: () => void;
  onAudioBusyChange?: (busy: boolean) => void;
} = {}) {
  const s = useSettings();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [voices, setVoices] = useState<VoiceOption[]>(() => listEnglishVoices());
  const [sampleIdx, setSampleIdx] = useState(0);
  const [subtitle, setSubtitle] = useState('');
  const [spokenVoice, setSpokenVoice] = useState(() => resolveVoiceLabel(useSettings.getState().voiceURI));
  const [speaking, setSpeaking] = useState(false);
  const [cal, setCal] = useState<Cal>('idle');
  const [msg, setMsg] = useState('');
  const [level, setLevel] = useState(0);

  const cancel = useRef(false);
  const busyRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const previewTokenRef = useRef(0);

  useEffect(() => {
    const update = () => {
      setVoices(listEnglishVoices());
      setSpokenVoice(resolveVoiceLabel(useSettings.getState().voiceURI));
    };
    update();
    return subscribeVoices(update);
  }, []);

  async function previewVoice(phrase: string, uri = s.voiceURI) {
    const tok = ++previewTokenRef.current;
    setSubtitle(phrase);
    setSpokenVoice(resolveVoiceLabel(uri));
    setSpeaking(true);
    await speakCue(phrase, { voiceURI: uri });
    if (previewTokenRef.current === tok) setSpeaking(false);
  }

  async function refreshDevices() {
    const needRelease = !busyRef.current;
    try {
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmp.getTracks().forEach((t) => t.stop());
    } catch (e) {
      setMsg((e as Error).message);
    }
    setDevices(await AudioEngine.listInputs());
    if (needRelease) {
      // keep tuner undisturbed when scanning devices
    }
  }

  useEffect(() => {
    void AudioEngine.listInputs().then(setDevices);
    return () => {
      cancel.current = true;
      syncAbortRef.current?.abort();
      stopSpeech();
      if (busyRef.current) {
        busyRef.current = false;
        onAudioBusyChange?.(false);
        void engine.stop();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function calibrate() {
    if (busyRef.current) return;
    cancel.current = false;
    busyRef.current = true;
    onAudioBusyChange?.(true);
    const mode = getTuning(s.tuningId).category;
    try {
      await engine.start(s.deviceId || undefined, mode);
      setCal('noise');
      setMsg('Mute strings — measuring room noise (2s)…');
      const levels: number[] = [];
      const unsub = engine.subscribe((f) => {
        levels.push(f.rms);
        setLevel(f.rms);
      });
      await sleep(2000);
      unsub();
      if (cancel.current) return;

      levels.sort((a, b) => a - b);
      const floor = levels[Math.floor(levels.length * 0.95)] ?? 0.005;
      s.set({ noiseFloor: floor });

      const det = new OnsetDetector(onsetMinLevel(floor, mode));
      const samples: number[] = [];
      for (let i = 0; i < 3 && !cancel.current; i++) {
        setCal('latency-wait');
        setMsg(`Wait for cue… (${i + 1}/3)`);
        await sleep(1200 + Math.random() * 1100);
        if (cancel.current) break;
        det.reset();
        const cue = performance.now();
        setCal('latency-go');
        setMsg('PLAY NOW!');
        const t = await new Promise<number | null>((resolve) => {
          const off = engine.subscribe((f) => {
            if (det.push(f)) {
              off();
              resolve(f.t - cue);
            } else if (f.t - cue > 3000) {
              off();
              resolve(null);
            }
          });
        });
        if (t !== null) samples.push(t);
        await sleep(500);
      }
      await engine.stop();
      if (samples.length) {
        samples.sort((a, b) => a - b);
        const lat = Math.round(samples[samples.length >> 1]);
        s.set({ latencyMs: lat });
        setMsg(`Calibrated: floor ${floor.toFixed(4)}, offset ${lat}ms`);
      } else {
        setMsg(`Saved floor ${floor.toFixed(4)} (no pluck detected)`);
      }
      setCal('done');
    } catch (e) {
      setMsg((e as Error).message);
      setCal('done');
      await engine.stop();
    } finally {
      busyRef.current = false;
      onAudioBusyChange?.(false);
    }
  }

  async function syncBeat() {
    if (syncAbortRef.current) {
      syncAbortRef.current.abort();
      syncAbortRef.current = null;
      busyRef.current = false;
      onAudioBusyChange?.(false);
      setCal('idle');
      setMsg('Beat sync cancelled');
      return;
    }
    const ctrl = new AbortController();
    syncAbortRef.current = ctrl;
    busyRef.current = true;
    onAudioBusyChange?.(true);
    setCal('sync');
    setMsg(`Count-in (${Math.min(100, Math.max(70, s.bpm))} BPM)… pluck on 4 clicks`);
    try {
      const res = await runBeatSyncCalibration({
        deviceId: s.deviceId || undefined,
        noiseFloor: s.noiseFloor,
        mode: getTuning(s.tuningId).category,
        bpm: s.bpm,
        volume: s.metVolume,
        signal: ctrl.signal,
        onProgress: (label, count, total) => {
          if (ctrl.signal.aborted) return;
          if (label === 'COUNT IN…') setMsg(`Count-in… pluck on next ${total} clicks`);
          else if (count < total) setMsg(`Listening (${count}/${total}) — keep plucking on click`);
        },
      });
      if (ctrl.signal.aborted) return;
      if (res) {
        s.set({ beatOffsetMs: res.offsetMs });
        setMsg(`Beat sync saved: ${res.offsetMs >= 0 ? '+' : ''}${res.offsetMs}ms`);
      } else {
        setMsg('Could not detect plucks — check mic level');
      }
      setCal('done');
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setMsg((e as Error).message);
        setCal('done');
      }
    } finally {
      if (syncAbortRef.current === ctrl) syncAbortRef.current = null;
      busyRef.current = false;
      onAudioBusyChange?.(false);
    }
  }

  const calBusy = cal !== 'idle' && cal !== 'done';

  return (
    <div className="setup-dock" data-testid="setup-dock">
      <section className="module p-dock-card p-dock-audio">
        <header>
          <span>AUDIO &amp; VOICE</span>
          <div className="top-seg theme-seg" role="group" aria-label="Theme">
            <button type="button" className={s.theme === 'dark' ? 'active' : ''} onClick={() => s.set({ theme: 'dark' })}>
              DARK
            </button>
            <button type="button" className={s.theme === 'light' ? 'active' : ''} onClick={() => s.set({ theme: 'light' })}>
              LIGHT
            </button>
          </div>
        </header>

        <div className="dock-row dock-row-audio">
          <div className="dock-field dock-grow">
            <span className="kunit-label">INPUT DEVICE</span>
            <div className="dock-inline">
              <select aria-label="Audio input device" value={s.deviceId} onChange={(e) => s.set({ deviceId: e.target.value })}>
                <option value="">Default Audio Input</option>
                {devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || 'Input ' + d.deviceId.slice(0, 6)}
                  </option>
                ))}
              </select>
              <button type="button" className="head-key neutral" onClick={() => void refreshDevices()}>
                SCAN
              </button>
            </div>
          </div>

          <div className="dock-field">
            <span className="kunit-label">NOTES</span>
            <select
              aria-label="Note spelling"
              value={s.accidental}
              onChange={(e) => s.set({ accidental: e.target.value as Accidental })}
            >
              <option value="sharp">Sharps (♯)</option>
              <option value="flat">Flats (♭)</option>
            </select>
          </div>

          <div className="dock-field">
            <span className="kunit-label">SCALE</span>
            <select
              aria-label="UI Scale"
              value={s.uiScale}
              onChange={(e) => s.set({ uiScale: Number(e.target.value) })}
            >
              <option value={0.85}>85%</option>
              <option value={1}>Auto Fit</option>
              <option value={1.15}>115%</option>
              <option value={1.3}>130%</option>
            </select>
          </div>
        </div>

        <div className="dock-row dock-row-voice">
          <div className="dock-field dock-grow">
            <span className="kunit-label">
              VOICE {speaking && subtitle ? `· “${subtitle}”` : spokenVoice !== 'System Default' ? `· ${spokenVoice}` : ''}
            </span>
            <div className="dock-inline">
              <select
                aria-label="Voice"
                value={s.voiceURI}
                disabled={!speechSupported()}
                onChange={(e) => {
                  const uri = e.target.value;
                  s.set({ voiceURI: uri });
                  const phrase = VOICE_SAMPLES[sampleIdx % VOICE_SAMPLES.length];
                  void previewVoice(phrase, uri);
                }}
              >
                <option value="">Auto (Best Natural)</option>
                {voices.map((v) => (
                  <option key={v.uri} value={v.uri}>
                    {v.label} ({v.lang})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="head-key neutral"
                disabled={!speechSupported()}
                title={subtitle ? `Last tested: “${subtitle}”` : 'Hear a sample spoken note cue'}
                onClick={() => {
                  const phrase = VOICE_SAMPLES[sampleIdx % VOICE_SAMPLES.length];
                  setSampleIdx((i) => (i + 1) % VOICE_SAMPLES.length);
                  void previewVoice(phrase);
                }}
              >
                {speaking ? 'SPEAKING' : 'TEST'}
              </button>
            </div>
          </div>

          <div className="dock-field">
            <span className="kunit-label">SFX KIT</span>
            <select
              aria-label="Sound kit"
              value={s.soundKit}
              onChange={(e) => {
                const kit = e.target.value as SoundKit;
                s.set({ soundKit: kit });
                playHit(true, kit);
              }}
            >
              {SOUND_KITS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>

          <div className="dock-field">
            <span className="kunit-label">REF TONE</span>
            <button
              type="button"
              className={`head-toggle dock-tone-btn ${s.refToneOn ? 'on' : ''}`}
              aria-pressed={s.refToneOn}
              title="Play warm reference pitch on New Note intro steps"
              onClick={() => {
                const next = !s.refToneOn;
                s.set({ refToneOn: next });
                if (next) {
                  const t = getTuning(s.tuningId);
                  playReferenceNote(t.strings[0], { isGuitar: t.category === 'guitar', a4: s.a4 });
                }
              }}
            >
              {s.refToneOn ? 'TONE ON' : 'TONE OFF'}
            </button>
          </div>
        </div>
      </section>

      <section className="module p-dock-card p-dock-cal">
        <header>
          <span>CALIBRATION &amp; MEMORY</span>
          <div className="dock-head-status">
            {cal === 'noise' && <LedBar value={Math.min(1, level * 20)} segments={10} />}
            <span className={`dock-status-chip ${cal === 'latency-go' || cal === 'sync' ? 'live' : ''}`} title={msg || 'Ready'}>
              {msg || 'READY'}
            </span>
          </div>
        </header>

        <div className="dock-tele-row">
          <div className="dock-tele-pill">
            <span className="tele-cap">NOISE</span>
            <b>{s.noiseFloor.toFixed(4)}</b>
          </div>
          <div className="dock-tele-pill">
            <span className="tele-cap">LATENCY</span>
            <b>{s.latencyMs} ms</b>
          </div>
          <div className="dock-tele-pill dock-tele-sync">
            <span className="tele-cap">BEAT SYNC</span>
            <div className="dock-sync-ctrl">
              <button
                type="button"
                className="sq-step mini beat-nudge"
                aria-label="Decrease beat sync offset by 5 ms"
                onClick={() => s.set({ beatOffsetMs: Math.max(-50, s.beatOffsetMs - 5) })}
              >
                −
              </button>
              <b>{s.beatOffsetMs >= 0 ? '+' : ''}{s.beatOffsetMs} ms</b>
              <button
                type="button"
                className="sq-step mini beat-nudge"
                aria-label="Increase beat sync offset by 5 ms"
                onClick={() => s.set({ beatOffsetMs: Math.min(300, s.beatOffsetMs + 5) })}
              >
                +
              </button>
            </div>
          </div>
        </div>

        <div className="dock-actions">
          <button
            type="button"
            className="hw-action amber"
            disabled={calBusy}
            onClick={() => void calibrate()}
          >
            {calBusy && cal !== 'sync' ? 'CALIBRATING…' : 'CALIBRATE ▶'}
          </button>
          <button
            type="button"
            className="hw-action amber"
            disabled={calBusy && cal !== 'sync'}
            onClick={() => void syncBeat()}
          >
            {cal === 'sync' ? 'STOP SYNC ■' : 'SYNC BEAT ▶'}
          </button>
          {onOpenPlacement && (
            <button
              type="button"
              className="hw-action cream"
              data-setup-placement
              onClick={() => {
                syncAbortRef.current?.abort();
                onOpenPlacement();
              }}
            >
              {s.placement ? 'RETAKE SKILL CHECK ▶' : 'SKILL CHECK ▶'}
            </button>
          )}
          <button type="button" className="hw-action cream" onClick={() => void exportBackup()}>
            EXPORT
          </button>
          <label className="hw-action cream setup-import-btn">
            <span>IMPORT</span>
            <input
              type="file"
              accept="application/json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setMsg(await importBackup(f).then(() => 'Backup imported — reload to apply').catch((err: Error) => err.message));
              }}
            />
          </label>
        </div>
      </section>
    </div>
  );
}
