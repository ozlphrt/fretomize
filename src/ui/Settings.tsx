import { useEffect, useRef, useState } from 'react';
import { AudioEngine, engine } from '../audio/engine';
import { runBeatSyncCalibration } from '../audio/beatSync';
import { MET_SOUNDS, metronome, type MetSound } from '../audio/metronome';
import { OnsetDetector } from '../audio/onset';
import { ROOM_GATES, type RoomGate } from '../audio/roomFilter';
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
import { onsetMinLevel, useSettings } from '../store/settings';
import { getTuning, TUNINGS } from '../music/fretboard';
import { LedBar } from './Leds';
import { exportBackup, importBackup } from '../store/backup';
import { KnobNumber, KnobSelect, Toggle } from './Knob';

type Cal = 'idle' | 'noise' | 'latency-wait' | 'latency-go' | 'sync' | 'done';

const VOICE_SAMPLES = [
  'F sharp, A string',
  'B flat, D string',
  'Note A, open',
  'C sharp, G string, fret 6',
  'E, low E, fret 12',
];

export function Settings({ onOpenPlacement }: { onOpenPlacement?: () => void } = {}) {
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
    try {
      // labels are only available after permission is granted
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
      tmp.getTracks().forEach((t) => t.stop());
    } catch (e) {
      setMsg((e as Error).message);
    }
    setDevices(await AudioEngine.listInputs());
  }

  useEffect(() => {
    void AudioEngine.listInputs().then(setDevices);
    return () => {
      cancel.current = true;
      syncAbortRef.current?.abort();
      stopSpeech();
      void engine.stop();
    };
  }, []);

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function calibrate() {
    cancel.current = false;
    const mode = getTuning(s.tuningId).category;
    try {
      await engine.start(s.deviceId || undefined, mode);
    } catch (e) {
      setMsg((e as Error).message);
      return;
    }
    // 1) noise floor: stay silent for 2 s (mute strings)
    setCal('noise');
    setMsg('Stay silent and mute your strings for 2 seconds…');
    const levels: number[] = [];
    const unsub = engine.subscribe((f) => { levels.push(f.rms); setLevel(f.rms); });
    await sleep(2000);
    unsub();
    levels.sort((a, b) => a - b);
    const floor = levels[Math.floor(levels.length * 0.95)] ?? 0.005;
    s.set({ noiseFloor: floor });

    // 2) reaction latency: play any note as soon as you see the cue (3 times)
    const det = new OnsetDetector(onsetMinLevel(floor, mode));
    const samples: number[] = [];
    for (let i = 0; i < 3 && !cancel.current; i++) {
      setCal('latency-wait');
      setMsg(`Get ready… (${i + 1}/3)`);
      await sleep(1200 + Math.random() * 1200);
      det.reset();
      const cue = performance.now();
      setCal('latency-go');
      setMsg('PLAY NOW!');
      const t = await new Promise<number | null>((resolve) => {
        const off = engine.subscribe((f) => {
          if (det.push(f)) { off(); resolve(f.t - cue); }
          else if (f.t - cue > 3000) { off(); resolve(null); }
        });
      });
      if (t !== null) samples.push(t);
      await sleep(600);
    }
    await engine.stop();
    if (samples.length) {
      samples.sort((a, b) => a - b);
      s.set({ latencyMs: Math.round(samples[samples.length >> 1]) });
      setMsg(`Done. Noise floor ${floor.toFixed(4)}, reaction offset ${samples[samples.length >> 1].toFixed(0)} ms.`);
    } else {
      setMsg('No notes detected during the latency test. Noise floor was saved; try again.');
    }
    setCal('done');
  }

  async function syncBeat() {
    if (syncAbortRef.current) {
      syncAbortRef.current.abort();
      syncAbortRef.current = null;
      setCal('idle');
      setMsg('Beat sync cancelled.');
      return;
    }
    const ctrl = new AbortController();
    syncAbortRef.current = ctrl;
    setCal('sync');
    setMsg(`Count-in starting (${Math.min(100, Math.max(70, s.bpm))} BPM)… pluck any string 4 times cleanly on each click.`);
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
          if (label === 'COUNT IN…') setMsg(`Count-in… pluck on the next ${total} clicks`);
          else if (count < total) setMsg(`Listening (${count}/${total} captured) — keep plucking on each click`);
        },
      });
      if (ctrl.signal.aborted) return;
      if (res) {
        s.set({ beatOffsetMs: res.offsetMs });
        setMsg(`Beat sync saved: ${res.offsetMs >= 0 ? '+' : ''}${res.offsetMs} ms (from ${res.samples.length} plucks).`);
      } else {
        setMsg('Could not detect enough plucks on the beat. Check mic input level and try again.');
      }
      setCal('done');
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setMsg((e as Error).message);
        setCal('done');
      }
    } finally {
      if (syncAbortRef.current === ctrl) syncAbortRef.current = null;
    }
  }

  return (
    <div className="rack settings-synth">
      <section className="module p-setup-card">
        <header>
          <span>AUDIO &amp; INSTRUMENT</span>
          <div className="top-seg theme-seg" role="group" aria-label="Theme">
            <button type="button" className={s.theme === 'dark' ? 'active' : ''} onClick={() => s.set({ theme: 'dark' })}>
              DARK
            </button>
            <button type="button" className={s.theme === 'light' ? 'active' : ''} onClick={() => s.set({ theme: 'light' })}>
              LIGHT
            </button>
          </div>
        </header>

        <div className="setup-field">
          <span className="kunit-label">INPUT DEVICE</span>
          <div className="setup-device-row">
            <select value={s.deviceId} onChange={(e) => s.set({ deviceId: e.target.value })}>
              <option value="">Default Audio Input</option>
              {devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Input ' + d.deviceId.slice(0, 6)}</option>)}
            </select>
            <button type="button" className="head-key neutral" onClick={refreshDevices}>SCAN</button>
          </div>
        </div>

        <div className="setup-field">
          <span className="kunit-label">INSTRUMENT / TUNING</span>
          <select value={s.tuningId} onChange={(e) => s.set({ tuningId: e.target.value })}>
            <optgroup label="Bass Guitars">
              {TUNINGS.filter((t) => t.category === 'bass').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </optgroup>
            <optgroup label="Electric / Acoustic Guitars">
              {TUNINGS.filter((t) => t.category === 'guitar').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </optgroup>
          </select>
        </div>

        <div className="kgrid setup-knobs">
          <KnobNumber label="REF A4" value={s.a4} min={432} max={448} step={1} onChange={(v) => s.set({ a4: v })} format={(v) => `${v} Hz`} />
          <KnobSelect
            label="UI SCALE"
            value={s.uiScale}
            onChange={(v) => s.set({ uiScale: v })}
            options={[
              { value: 0.85, label: '85%' },
              { value: 1, label: 'Auto Fit' },
              { value: 1.15, label: '115%' },
              { value: 1.3, label: '130%' },
            ]}
          />
          <KnobSelect
            label="NOTE NAMES"
            value={s.accidental}
            onChange={(v) => s.set({ accidental: v })}
            options={[{ value: 'sharp' as const, label: 'Sharps' }, { value: 'flat' as const, label: 'Flats' }]}
          />
        </div>

        <div className="setup-audio-deck">
          <div className="setup-voice-row">
            <Toggle
              inline
              label="SPEAK NOTES"
              on={s.speakNotes}
              onLabel="SPEAK ON"
              offLabel="SPEAK OFF"
              led
              onChange={(v) => {
                s.set({ speakNotes: v });
                if (v) void previewVoice('Note A, open');
                else {
                  previewTokenRef.current += 1;
                  setSpeaking(false);
                  stopSpeech();
                }
              }}
            />
            <select
              className="setup-voice-select"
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
              className="head-key neutral setup-voice-test"
              disabled={!speechSupported()}
              onClick={() => {
                const phrase = VOICE_SAMPLES[sampleIdx % VOICE_SAMPLES.length];
                setSampleIdx((i) => (i + 1) % VOICE_SAMPLES.length);
                void previewVoice(phrase);
              }}
            >
              TEST VOICE
            </button>
          </div>

          <div className={`setup-subtitle-box ${speaking ? 'speaking' : ''}`} role="status" aria-live="polite">
            <div className="setup-subtitle-head">
              <span>VOICE SUBTITLES</span>
              <span className="setup-subtitle-voice">
                {speaking ? `SPEAKING · ${spokenVoice}` : spokenVoice}
              </span>
            </div>
            <div className="setup-subtitle-text">
              {subtitle ? `“${subtitle}”` : 'Press TEST VOICE to hear a note cue and verify subtitles'}
            </div>
          </div>

          <div className="setup-sfx-row">
            <Toggle
              inline
              label="SOUND FX"
              on={s.sfxOn}
              onLabel="SFX ON"
              offLabel="SFX OFF"
              led
              onChange={(v) => {
                s.set({ sfxOn: v });
                if (v) playHit(true, s.soundKit);
              }}
            />
            <Toggle
              inline
              label="REF TONE"
              on={s.refToneOn}
              onLabel="TONE ON"
              offLabel="TONE OFF"
              led
              onChange={(v) => {
                s.set({ refToneOn: v });
                if (v) {
                  const t = getTuning(s.tuningId);
                  playReferenceNote(t.strings[0], { isGuitar: t.category === 'guitar', a4: s.a4 });
                }
              }}
            />
            <select
              className="setup-mini-select"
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
                  Kit: {k.label}
                </option>
              ))}
            </select>
            <select
              className="setup-mini-select"
              aria-label="Metronome click sound"
              value={s.metSound}
              onChange={(e) => {
                const m = e.target.value as MetSound;
                s.set({ metSound: m });
                metronome.setSound(m);
                metronome.preview(m, s.metVolume);
              }}
            >
              {MET_SOUNDS.map((m) => (
                <option key={m.id} value={m.id}>
                  Click: {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="setup-room-row">
            <span className="kunit-label setup-room-lbl">ROOM GATE</span>
            <select
              className="setup-mini-select setup-room-select"
              aria-label="Room noise gate"
              value={s.roomGate}
              onChange={(e) => s.set({ roomGate: e.target.value as RoomGate })}
            >
              {ROOM_GATES.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
            <span className="setup-room-desc">
              {ROOM_GATES.find((g) => g.id === s.roomGate)?.desc}
            </span>
          </div>
        </div>
      </section>

      <section className="module p-setup-card">
        <header>
          <span>CALIBRATION &amp; MEMORY</span>
        </header>

        <div className="setup-tele-row">
          <div className="tele-screen setup-tele">
            <span className="tele-cap">NOISE FLOOR</span>
            <div className="tele-val">{s.noiseFloor.toFixed(4)}</div>
          </div>
          <div className="tele-screen setup-tele">
            <span className="tele-cap">LATENCY OFFSET</span>
            <div className="tele-val">{s.latencyMs} ms</div>
          </div>
          <div className="tele-screen setup-tele setup-tele-beat">
            <span className="tele-cap">BEAT SYNC</span>
            <div className="setup-beat-ctrl">
              <button
                type="button"
                className="sq-step mini beat-nudge"
                aria-label="Decrease beat sync offset by 5 ms"
                onClick={() => s.set({ beatOffsetMs: Math.max(-50, s.beatOffsetMs - 5) })}
              >
                −
              </button>
              <div className="tele-val">{s.beatOffsetMs >= 0 ? '+' : ''}{s.beatOffsetMs} ms</div>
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

        <div className="notes-bay hero-notes setup-status-bay">
          <span className="tele-cap">CALIBRATION STATUS</span>
          <div className="notes-bay-items">
            <span className={`chip ${cal === 'latency-go' || cal === 'sync' ? 'good' : 'neutral'}`}>
              {msg || 'Ready — calibrate room noise/latency or run 4-beat metronome sync.'}
            </span>
          </div>
          {cal === 'noise' && <LedBar value={Math.min(1, level * 20)} />}
        </div>

        <div className="setup-actions">
          <button
            type="button"
            className="hw-action amber"
            disabled={cal !== 'idle' && cal !== 'done'}
            onClick={() => void calibrate()}
          >
            {cal !== 'idle' && cal !== 'done' && cal !== 'sync' ? 'CALIBRATING…' : 'CALIBRATE ▶'}
          </button>
          <button
            type="button"
            className="hw-action amber"
            disabled={cal !== 'idle' && cal !== 'done' && cal !== 'sync'}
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
                void engine.stop();
                onOpenPlacement();
              }}
            >
              {s.placement ? 'RETAKE SKILL CHECK ▶' : 'SKILL CHECK ▶'}
            </button>
          )}
          <button type="button" className="hw-action cream" onClick={() => void exportBackup()}>
            EXPORT BACKUP
          </button>
          <label className="hw-action cream setup-import-btn">
            <span>IMPORT BACKUP</span>
            <input
              type="file"
              accept="application/json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setMsg(await importBackup(f).then(() => 'Backup imported. Reload to apply.').catch((err: Error) => err.message));
              }}
            />
          </label>
        </div>
      </section>
    </div>
  );
}
