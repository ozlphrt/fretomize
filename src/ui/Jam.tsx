import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { engine } from '../audio/engine';
import { JamPlayer, type JamPlayerState } from '../audio/jamPlayer';
import { OnsetDetector } from '../audio/onset';
import { onsetRatioForGate } from '../audio/roomFilter';
import { speakCue, speechSupported, stopSpeech } from '../audio/speech';
import {
  HIGHWAY_PATTERNS,
  HIGHWAY_WINDOW_MS,
  comboMultiplier,
  generateHighwayChart,
  gradeHighwayPlay,
  type HighwayDensity,
  type HighwayGrade,
  type HighwayNote,
  type HighwayNoteStatus,
  type HighwayPattern,
} from '../jam/highway';
import { analyzeAudioBeatMap } from '../jam/beatTracker';
import {
  JAM_TRACKS,
  beatToTime,
  chordAtTime,
  evaluateJamNote,
  getTrackUrl,
  pickNextCallout,
  timeToBeat,
  type JamEvalKind,
  type JamMode,
  type JamTrack,
} from '../jam/tracks';
import { getTuning, positionsForMidi, stringDisplayName, type Position } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, nearestNote, noteWithOctave, pitchClass } from '../music/notes';
import { onsetMinLevel, useSettings } from '../store/settings';
import { Fretboard, type FretMarker } from './Fretboard';
import { JamHighway, type HighwayFeedbackEvent, type HighwayLaneFlash } from './JamHighway';
import { SevenSeg } from './SevenSeg';

const SPEEDS = [0.75, 0.85, 1, 1.1] as const;

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_PENTA = [0, 3, 5, 7, 10];
const BLUES_SCALE = [0, 3, 5, 6, 7, 10];

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildCustomTrack(file: File, rootPc = 9, bpm = 90): JamTrack {
  const url = URL.createObjectURL(file);
  const cleanTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 34) || 'Custom MP3';
  const scalePcs = MINOR_PENTA.map((iv) => (rootPc + iv) % 12);
  const rootName = SHARP_NAMES[rootPc];
  return {
    id: `custom-${Date.now().toString(36)}`,
    title: cleanTitle,
    style: 'CUSTOM MP3',
    file: url,
    bpm,
    keyLabel: `${rootName} Minor`,
    rootPc,
    scaleName: `${rootName} Minor Pentatonic`,
    scalePcs,
    chords: [{ name: `${rootName}m7`, rootPc, tones: [rootPc, (rootPc + 3) % 12, (rootPc + 7) % 12, (rootPc + 10) % 12], bars: 4 }],
    totalBars: 4,
    firstBeatSec: 0,
    notes: 'Local custom MP3 backing track',
  };
}

const EVAL_COPY: Record<JamEvalKind, { text: string; tone: 'good' | 'mid' | 'bad' }> = {
  hit: { text: 'LOCKED IN ✓', tone: 'good' },
  root: { text: 'ROOT NAILED ✓', tone: 'good' },
  'chord-tone': { text: 'CHORD TONE ✓', tone: 'good' },
  'in-key': { text: 'IN KEY', tone: 'mid' },
  outside: { text: 'OUTSIDE KEY', tone: 'bad' },
  wrong: { text: 'OFF TARGET', tone: 'bad' },
};

interface HighwayStats {
  score: number;
  hits: number;
  perfects: number;
  misses: number;
  streak: number;
  bestStreak: number;
  offsetSumMs: number;
  offsetCount: number;
}

const EMPTY_HW_STATS: HighwayStats = {
  score: 0,
  hits: 0,
  perfects: 0,
  misses: 0,
  streak: 0,
  bestStreak: 0,
  offsetSumMs: 0,
  offsetCount: 0,
};

export function Jam() {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const pcNames = settings.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES;

  const [customTracks, setCustomTracks] = useState<JamTrack[]>([]);
  const customUrlsRef = useRef<string[]>([]);
  const allTracks = useMemo(() => [...JAM_TRACKS, ...customTracks], [customTracks]);

  const [trackId, setTrackId] = useState<string>(JAM_TRACKS[0].id);
  const [mode, setMode] = useState<JamMode>('highway');
  const [density, setDensity] = useState<HighwayDensity>('pocket');
  const [pattern, setPattern] = useState<HighwayPattern>('groove');
  const [strictOctave, setStrictOctave] = useState<boolean>(false);
  const [tabsMode, setTabsMode] = useState<boolean>(false);
  const [stringFilter, setStringFilter] = useState<number>(-1);
  const [guideOn, setGuideOn] = useState<boolean>(true);
  const [bassCut, setBassCut] = useState<boolean>(tuning.category === 'bass');
  const [loopOn, setLoopOn] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(1);
  const [volume, setVolume] = useState<number>(0.72);
  const [voiceOn, setVoiceOn] = useState<boolean>(false);

  const track = useMemo(
    () => allTracks.find((t) => t.id === trackId) ?? JAM_TRACKS[0],
    [allTracks, trackId],
  );
  const [beatShiftMap, setBeatShiftMap] = useState<Record<string, number>>({});
  const effectiveTrack = useMemo(
    () => ({
      ...track,
      beatShiftSec: beatShiftMap[track.id] ?? 0,
    }),
    [track, beatShiftMap],
  );
  const isCustom = track.id.startsWith('custom-');

  const [micRunning, setMicRunning] = useState(false);
  const [micError, setMicError] = useState('');
  const playerRef = useRef<JamPlayer | null>(null);
  if (!playerRef.current) playerRef.current = new JamPlayer();
  const [playerState, setPlayerState] = useState<JamPlayerState>(() =>
    playerRef.current!.getSnapshot(),
  );

  const [callout, setCallout] = useState(() =>
    pickNextCallout(JAM_TRACKS[0], tuning, null, -1, 12),
  );
  const [stats, setStats] = useState({ hits: 0, streak: 0, tries: 0, inKey: 0 });
  const [verdict, setVerdict] = useState<'pass' | 'fail' | null>(null);
  const [detected, setDetected] = useState<{
    midi: number;
    cents: number;
    name: string;
    kind: JamEvalKind;
    seq: number;
  } | null>(null);

  const highwayNotes: HighwayNote[] = useMemo(
    () => generateHighwayChart(effectiveTrack, tuning, density, stringFilter, playerState.duration || 120, 12, pattern),
    [effectiveTrack, tuning, density, stringFilter, playerState.duration, pattern],
  );
  const [noteStates, setNoteStates] = useState<Record<string, HighwayNoteStatus>>({});
  const noteStatesRef = useRef<Record<string, HighwayNoteStatus>>({});
  const [hwStats, setHwStats] = useState<HighwayStats>(EMPTY_HW_STATS);
  const hwStatsRef = useRef<HighwayStats>(EMPTY_HW_STATS);
  const [hwBanner, setHwBanner] = useState<{ text: string; tone: 'good' | 'mid' | 'bad'; grade: HighwayGrade } | null>(null);
  const [feedbacks, setFeedbacks] = useState<HighwayFeedbackEvent[]>([]);
  const [activeLaneFlash, setActiveLaneFlash] = useState<HighwayLaneFlash | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tapTimesRef = useRef<number[]>([]);
  const lastPluckRef = useRef<{ midi: number; ts: number }>({ midi: -1, ts: 0 });
  const lastHwHitRef = useRef<{ pc: number; noteId: string; ts: number; minRms: number } | null>(null);
  const lastWrongAtRef = useRef<number>(0);
  const fbSeqRef = useRef<number>(1);
  const prevTimeRef = useRef<number>(0);
  const highwayOnsetRef = useRef(new OnsetDetector());
  const advanceTimerRef = useRef<number | null>(null);
  const verdictTimerRef = useRef<number | null>(null);

  function pushFeedback(
    stringIdx: number,
    grade: HighwayGrade,
    label: string,
    flashTone: HighwayLaneFlash['tone'],
    beatIndex: number,
  ) {
    const id = fbSeqRef.current++;
    setFeedbacks((prev) => [
      ...prev.filter((f) => f.string !== stringIdx).slice(-5),
      { id, string: stringIdx, grade, label, beatIndex },
    ]);
    setActiveLaneFlash({ string: stringIdx, tone: flashTone, seq: id, beatIndex });
    window.setTimeout(() => {
      setFeedbacks((prev) => prev.filter((f) => f.id !== id));
    }, 860);
  }

  function resetHighwayRun() {
    noteStatesRef.current = {};
    hwStatsRef.current = EMPTY_HW_STATS;
    setNoteStates({});
    setHwStats(EMPTY_HW_STATS);
    setHwBanner(null);
    setFeedbacks([]);
    setActiveLaneFlash(null);
    setVerdict(null);
    lastWrongAtRef.current = 0;
    lastHwHitRef.current = null;
    lastPluckRef.current = { midi: -1, ts: 0 };
    highwayOnsetRef.current.reset();
  }

  // Latest mutable refs for audio engine callback
  const stateRef = useRef({
    track: effectiveTrack,
    mode,
    calloutPc: callout.pc,
    stringFilter,
    a4: settings.a4,
    tuning,
    accidental: settings.accidental,
    currentTime: playerState.currentTime,
    playing: playerState.playing,
    speed,
    beatOffsetMs: settings.beatOffsetMs,
    strictOctave,
    highwayNotes,
    voiceOn,
    voiceURI: settings.voiceURI,
  });
  stateRef.current = {
    track: effectiveTrack,
    mode,
    calloutPc: callout.pc,
    stringFilter,
    a4: settings.a4,
    tuning,
    accidental: settings.accidental,
    currentTime: playerState.currentTime,
    playing: playerState.playing,
    speed,
    beatOffsetMs: settings.beatOffsetMs,
    strictOctave,
    highwayNotes,
    voiceOn,
    voiceURI: settings.voiceURI,
  };

  // Subscribe to backing audio player & dispose on unmount
  useEffect(() => {
    const player = playerRef.current!;
    const unsub = player.subscribe(setPlayerState);
    return () => {
      unsub();
      player.dispose();
      stopSpeech();
      if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
      if (verdictTimerRef.current !== null) window.clearTimeout(verdictTimerRef.current);
      customUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  // Load track URL when selected track changes
  useEffect(() => {
    playerRef.current?.load(getTrackUrl(track.file));
  }, [track.file]);

  // Sync mixer knobs to player
  useEffect(() => { playerRef.current?.setBassCut(bassCut); }, [bassCut]);
  useEffect(() => { playerRef.current?.setVolume(volume); }, [volume]);
  useEffect(() => { playerRef.current?.setSpeed(speed); }, [speed]);
  useEffect(() => { playerRef.current?.setLoop(loopOn); }, [loopOn]);

  // Reset Bass-Cut default only when instrument category changes; clamp string filter on tuning change
  useEffect(() => {
    setBassCut(tuning.category === 'bass');
  }, [tuning.category]);

  useEffect(() => {
    setStringFilter((cur) => (cur >= tuning.strings.length ? -1 : cur));
  }, [tuning.id, tuning.strings.length]);

  // Refresh callout target when track or string filter changes, and reset Highway chart progress
  useEffect(() => {
    setCallout(pickNextCallout(effectiveTrack, tuning, null, stringFilter, 12));
    setVerdict(null);
    setDetected(null);
    resetHighwayRun();
  }, [effectiveTrack.id, effectiveTrack.beatShiftSec, effectiveTrack.beatTimes, effectiveTrack.bpm, tuning, stringFilter, density, pattern]);

  // Mark highway notes as missed once past the hit window & reset on loop wrap / backward scrub
  useEffect(() => {
    const curT = playerState.currentTime;
    const prevT = prevTimeRef.current;
    if (prevT - curT > 1.2) {
      noteStatesRef.current = {};
      setNoteStates({});
      setFeedbacks([]);
      lastWrongAtRef.current = 0;
      lastHwHitRef.current = null;
      lastPluckRef.current = { midi: -1, ts: 0 };
    }
    prevTimeRef.current = curT;

    if (mode !== 'highway' || !playerState.playing) return;
    const spd = Math.max(0.25, speed || 1);
    const newlyMissed: HighwayNote[] = [];
    for (const n of highwayNotes) {
      if ((noteStatesRef.current[n.id] ?? 'pending') !== 'pending') continue;
      const offsetMs = ((curT - n.timeSec) / spd) * 1000 - settings.beatOffsetMs;
      if (offsetMs > HIGHWAY_WINDOW_MS) {
        newlyMissed.push(n);
      }
    }
    if (!newlyMissed.length) return;

    const nextStates = { ...noteStatesRef.current };
    for (const n of newlyMissed) nextStates[n.id] = 'miss';
    noteStatesRef.current = nextStates;
    setNoteStates(nextStates);

    const updatedStats: HighwayStats = {
      ...hwStatsRef.current,
      misses: hwStatsRef.current.misses + newlyMissed.length,
      streak: 0,
    };
    hwStatsRef.current = updatedStats;
    setHwStats(updatedStats);

    const lastMiss = newlyMissed[newlyMissed.length - 1];
    pushFeedback(lastMiss.string, 'miss', 'MISS', 'bad', lastMiss.beatIndex);
    setHwBanner({ text: `MISSED ${pcNames[lastMiss.pc]} · Streak reset`, tone: 'bad', grade: 'miss' });
    setVerdict('fail');
    if (verdictTimerRef.current !== null) window.clearTimeout(verdictTimerRef.current);
    verdictTimerRef.current = window.setTimeout(() => setVerdict(null), 550);
  }, [playerState.currentTime, playerState.playing, mode, speed, settings.beatOffsetMs, highwayNotes, pcNames]);

  // Speak new callout note when voiceOn & active
  useEffect(() => {
    if (!voiceOn || mode !== 'callout' || !speechSupported()) return;
    const label = pcNames[callout.pc];
    const strLabel =
      stringFilter >= 0 ? ` on ${stringDisplayName(tuning, stringFilter)} string` : '';
    speakCue(`Play ${label}${strLabel}`, { voiceURI: settings.voiceURI, rate: 1.02 });
  }, [callout.pc, mode, voiceOn, stringFilter, pcNames, tuning, settings.voiceURI]);

  // Auto-start mic/instrument detection on mount (matches Tuner behavior)
  useEffect(() => {
    let cancelled = false;
    let ownedGen = 0;
    const startAuto = async () => {
      try {
        const { deviceId: devId, tuningId: tid } = useSettings.getState();
        const gen = await engine.start(devId || undefined, getTuning(tid).category);
        if (cancelled) {
          if (gen > 0) await engine.stop(gen);
          return;
        }
        if (gen > 0) {
          ownedGen = gen;
          setMicRunning(true);
          setMicError('');
        }
      } catch (e) {
        if (!cancelled) {
          setMicRunning(false);
          setMicError((e as Error).message);
        }
      }
    };
    void startAuto();
    return () => {
      cancelled = true;
      if (ownedGen > 0) void engine.stop(ownedGen);
    };
  }, []);

  useEffect(() => {
    if (micRunning) engine.setMode(tuning.category);
  }, [micRunning, tuning.category]);

  // Subscribe to pitch frames & evaluate against Highway / Chords / Free Jam
  useEffect(() => {
    if (!micRunning) return;
    return engine.subscribe((f) => {
      const cur = stateRef.current;
      const { roomGate, noiseFloor } = useSettings.getState();
      const minRms = onsetMinLevel(noiseFloor, cur.tuning.category, roomGate);
      highwayOnsetRef.current.configure(minRms, onsetRatioForGate(roomGate));
      if (lastHwHitRef.current) {
        lastHwHitRef.current.minRms = Math.min(lastHwHitRef.current.minRms, f.rms);
      }

      if (cur.mode === 'highway') {
        const hwMinRms = minRms * 0.75;
        const hwMinClarity = cur.tuning.category === 'guitar' ? 0.64 : 0.72;
        if (!f.freq || f.rms < hwMinRms || f.clarity < hwMinClarity) {
          highwayOnsetRef.current.track(f);
          return;
        }

        const onsetFired = highwayOnsetRef.current.push(f);
        const { midi, cents } = nearestNote(f.freq, cur.a4);
        const now = performance.now();
        const chordCtx = chordAtTime(cur.track, cur.currentTime);
        const name = noteWithOctave(midi, cur.accidental);
        const chordKind = evaluateJamNote(midi, cur.track, 'chords', cur.calloutPc, chordCtx.chord);
        setDetected((prev) => ({ midi, cents, name, kind: chordKind, seq: (prev?.seq ?? 0) + 1 }));
        if (!cur.playing) return;

        const hitRes = gradeHighwayPlay({
          notes: cur.highwayNotes,
          states: noteStatesRef.current,
          trackTimeSec: cur.currentTime,
          speed: cur.speed,
          beatOffsetMs: cur.beatOffsetMs,
          detectedMidi: midi,
          cents,
          strictOctave: cur.strictOctave,
          streak: hwStatsRef.current.streak,
        });
        if (!hitRes) return;

        if (hitRes.grade === 'wrong') {
          if (now - lastWrongAtRef.current < 320) return;
          lastWrongAtRef.current = now;
          const nextStats = { ...hwStatsRef.current, streak: 0 };
          hwStatsRef.current = nextStats;
          setHwStats(nextStats);
          const laneStr = hitRes.targetNote?.string ?? 0;
          const approxBeat =
            hitRes.targetNote?.beatIndex ?? timeToBeat(cur.track, cur.currentTime);
          pushFeedback(laneStr, 'wrong', `OFF: ${name.replace(/-?\d+$/, '')}`, 'bad', approxBeat);
          setHwBanner({
            text: `OFF PITCH: ${name} (need ${pcNames[hitRes.targetNote?.pc ?? 0]})`,
            tone: 'bad',
            grade: 'wrong',
          });
          setVerdict('fail');
          if (verdictTimerRef.current !== null) window.clearTimeout(verdictTimerRef.current);
          verdictTimerRef.current = window.setTimeout(() => setVerdict(null), 550);
          return;
        }

        if (hitRes.matchedNoteId && hitRes.targetNote) {
          const prevHit = lastHwHitRef.current;
          const prematureTail =
            prevHit !== null &&
            prevHit.pc === hitRes.targetNote.pc &&
            now - prevHit.ts < 900 &&
            hitRes.offsetMs < -60 &&
            !onsetFired &&
            f.rms <= prevHit.minRms * 1.12 &&
            prevHit.minRms >= hwMinRms;
          if (prematureTail) return;

          lastHwHitRef.current = {
            pc: hitRes.targetNote.pc,
            noteId: hitRes.matchedNoteId,
            ts: now,
            minRms: f.rms,
          };

          const nextStates: Record<string, HighwayNoteStatus> = {
            ...noteStatesRef.current,
            [hitRes.matchedNoteId]: hitRes.grade as HighwayNoteStatus,
          };
          noteStatesRef.current = nextStates;
          setNoteStates(nextStates);

          const nextStreak = hwStatsRef.current.streak + 1;
          const nextStats: HighwayStats = {
            score: hwStatsRef.current.score + hitRes.points,
            hits: hwStatsRef.current.hits + 1,
            perfects: hwStatsRef.current.perfects + (hitRes.grade === 'perfect' ? 1 : 0),
            misses: hwStatsRef.current.misses,
            streak: nextStreak,
            bestStreak: Math.max(hwStatsRef.current.bestStreak, nextStreak),
            offsetSumMs: hwStatsRef.current.offsetSumMs + hitRes.offsetMs,
            offsetCount: hwStatsRef.current.offsetCount + 1,
          };
          hwStatsRef.current = nextStats;
          setHwStats(nextStats);

          const gradeTitle =
            hitRes.grade === 'perfect'
              ? `PERFECT! +${hitRes.points}`
              : hitRes.grade === 'great'
                ? `GREAT${hitRes.timingTag && hitRes.timingTag !== 'ON TIME' ? ` · ${hitRes.timingTag}` : ''} +${hitRes.points}`
                : `GOOD · ${hitRes.timingTag ?? ''} +${hitRes.points}`;
          const flashTone: HighwayLaneFlash['tone'] =
            hitRes.grade === 'perfect' ? 'perfect' : hitRes.grade === 'great' ? 'great' : 'good';
          pushFeedback(hitRes.targetNote.string, hitRes.grade, gradeTitle, flashTone, hitRes.targetNote.beatIndex);
          setHwBanner({
            text: `${name} (${cents >= 0 ? '+' : ''}${Math.round(cents)}c) · ${gradeTitle}`,
            tone: hitRes.grade === 'perfect' ? 'good' : 'mid',
            grade: hitRes.grade,
          });
          setVerdict('pass');
          if (verdictTimerRef.current !== null) window.clearTimeout(verdictTimerRef.current);
          verdictTimerRef.current = window.setTimeout(() => setVerdict(null), 580);
        }
        return;
      }

      if (!f.freq || f.rms < minRms || f.clarity < 0.78) {
        highwayOnsetRef.current.track(f);
        return;
      }

      const onsetFired = highwayOnsetRef.current.push(f);
      const { midi, cents } = nearestNote(f.freq, cur.a4);
      const now = performance.now();
      const sameRecent = lastPluckRef.current.midi === midi && now - lastPluckRef.current.ts < 420;
      if (sameRecent && !onsetFired) return;
      lastPluckRef.current = { midi, ts: now };

      const chordCtx = chordAtTime(cur.track, cur.currentTime);
      const name = noteWithOctave(midi, cur.accidental);
      const kind = evaluateJamNote(midi, cur.track, cur.mode, cur.calloutPc, chordCtx.chord);
      setDetected((prev) => ({
        midi,
        cents,
        name,
        kind,
        seq: (prev?.seq ?? 0) + 1,
      }));

      const isGood = kind === 'hit' || kind === 'root' || kind === 'chord-tone';
      const isPassish = isGood || kind === 'in-key';

      setStats((s) => ({
        hits: s.hits + (isGood ? 1 : 0),
        streak: isPassish ? s.streak + 1 : 0,
        tries: s.tries + 1,
        inKey: s.inKey + (isPassish ? 1 : 0),
      }));

      if (verdictTimerRef.current !== null) window.clearTimeout(verdictTimerRef.current);
      setVerdict(kind === 'outside' || kind === 'wrong' ? 'fail' : isGood ? 'pass' : null);
      verdictTimerRef.current = window.setTimeout(() => setVerdict(null), 700);

      if (cur.mode === 'callout' && kind === 'hit') {
        if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = window.setTimeout(() => {
          setCallout((prev) =>
            pickNextCallout(cur.track, cur.tuning, prev.pc, cur.stringFilter, 12),
          );
          setVerdict(null);
        }, 420);
      }
    });
  }, [micRunning, pcNames]);

  async function toggleMic() {
    try {
      if (micRunning) {
        await engine.stop();
        setMicRunning(false);
        setDetected(null);
      } else {
        const gen = await engine.start(settings.deviceId || undefined, tuning.category);
        if (gen > 0) setMicRunning(true);
      }
      setMicError('');
    } catch (e) {
      setMicError((e as Error).message);
    }
  }

  function handleCustomFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const custom = buildCustomTrack(file, 9, 90);
    customUrlsRef.current.push(custom.file);
    setCustomTracks((prev) => [...prev, custom]);
    setTrackId(custom.id);
    e.target.value = '';

    void (async () => {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const tmpCtx = new AC();
      try {
        const ab = await file.arrayBuffer();
        const buf = await tmpCtx.decodeAudioData(ab);
        const analysis = analyzeAudioBeatMap(buf);
        setCustomTracks((prev) =>
          prev.map((t) =>
            t.id === custom.id
              ? {
                  ...t,
                  bpm: analysis.bpm,
                  firstBeatSec: analysis.firstBeatSec,
                  beatTimes: analysis.beatTimes,
                }
              : t,
          ),
        );
      } catch {
        // Keep manual default BPM if custom file analysis fails
      } finally {
        await tmpCtx.close().catch(() => {});
      }
    })();
  }

  function patchCustomTrack(patch: Partial<JamTrack>) {
    if (!isCustom) return;
    setCustomTracks((prev) =>
      prev.map((t) => {
        if (t.id !== track.id) return t;
        const nextRoot = patch.rootPc ?? t.rootPc;
        const rootName = pcNames[nextRoot];
        const nextScale =
          patch.scalePcs ??
          (t.scaleName.includes('Major')
            ? MAJOR_SCALE.map((iv) => (nextRoot + iv) % 12)
            : t.scaleName.includes('Blues')
              ? BLUES_SCALE.map((iv) => (nextRoot + iv) % 12)
              : MINOR_PENTA.map((iv) => (nextRoot + iv) % 12));
        return {
          ...t,
          ...patch,
          ...(patch.bpm !== undefined && patch.beatTimes === undefined ? { beatTimes: undefined } : {}),
          keyLabel: `${rootName} ${t.scaleName.includes('Major') ? 'Major' : 'Minor'}`,
          scalePcs: nextScale,
          chords: [{ name: rootName, rootPc: nextRoot, tones: nextScale.slice(0, 4), bars: 4 }],
        };
      }),
    );
  }

  function handleSyncBeat1() {
    const curBeat = timeToBeat(track, playerState.currentTime);
    const nearestBarBeat = Math.max(0, Math.round(curBeat / 4) * 4);
    const nextShift = playerState.currentTime - beatToTime(track, nearestBarBeat);
    setBeatShiftMap((prev) => ({ ...prev, [track.id]: nextShift }));
    resetHighwayRun();
  }

  function handleTapBpm() {
    const now = performance.now();
    const recent = [...tapTimesRef.current.filter((t) => now - t < 2000), now].slice(-5);
    tapTimesRef.current = recent;
    if (recent.length >= 2) {
      const avgMs = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
      const tapBpm = Math.round(Math.max(50, Math.min(180, 60000 / avgMs)) * 2) / 2;
      patchCustomTrack({ bpm: tapBpm });
    }
  }

  const chordInfo = chordAtTime(effectiveTrack, playerState.currentTime);
  const nextChordInfo = chordAtTime(
    effectiveTrack,
    beatToTime(
      effectiveTrack,
      Math.floor(Math.max(0, timeToBeat(effectiveTrack, playerState.currentTime)) / 4) * 4 + 4,
    ) + 0.01,
  );
  const activeChord = chordInfo.chord;
  const activeRootPc = mode === 'callout' ? callout.pc : activeChord.rootPc;
  const nextPendingNote = useMemo(
    () =>
      highwayNotes.find(
        (n) => (noteStates[n.id] ?? 'pending') === 'pending' && n.timeSec >= playerState.currentTime - 0.25,
      ) ?? highwayNotes[0] ?? null,
    [highwayNotes, noteStates, playerState.currentTime],
  );

  // Build fretboard highlight positions (guide dots) & live hit/wrong markers
  const highlightPositions = useMemo(() => {
    if (!guideOn) return [] as Position[];
    const list: Position[] = [];
    if (mode === 'callout') {
      return callout.positions;
    }
    const pcs = new Set(track.scalePcs.map((p) => ((p % 12) + 12) % 12));
    activeChord.tones.forEach((t) => pcs.add(((t % 12) + 12) % 12));
    tuning.strings.forEach((open, s) => {
      if (stringFilter >= 0 && s !== stringFilter) return;
      for (let f = 0; f <= 12; f++) {
        const pc = pitchClass(open + f);
        if (pcs.has(pc)) list.push({ string: s, fret: f, midi: open + f });
      }
    });
    return list;
  }, [guideOn, mode, callout.positions, track.scalePcs, activeChord.tones, tuning.strings, stringFilter]);

  const colorAt = (p: Position) => {
    const pc = pitchClass(p.midi);
    if (mode === 'callout') return '#ffb648';
    if (pc === ((activeRootPc % 12) + 12) % 12) return '#ffb648';
    if (activeChord.tones.some((t) => ((t % 12) + 12) % 12 === pc)) return '#22b862';
    return '#364154';
  };

  const markers: FretMarker[] = useMemo(() => {
    if (!detected) return [];
    const kind: FretMarker['kind'] =
      detected.kind === 'outside' || detected.kind === 'wrong' ? 'wrong' : 'hit';
    const pos = positionsForMidi(detected.midi, tuning, 12);
    if (pos.length > 0) {
      return pos.slice(0, 2).map((p) => ({ ...p, kind }));
    }
    return [];
  }, [detected, tuning]);

  const pctProgress =
    playerState.duration > 0
      ? Math.min(100, Math.max(0, (playerState.currentTime / playerState.duration) * 100))
      : 0;
  const effectiveBpm = Math.round(track.bpm * speed);
  const inKeyPct = stats.tries > 0 ? Math.round((stats.inKey / stats.tries) * 100) : null;
  const hwTotalJudged = hwStats.hits + hwStats.misses;
  const hwAccuracyPct = hwTotalJudged > 0 ? Math.round((hwStats.hits / hwTotalJudged) * 100) : null;
  const hwMult = comboMultiplier(hwStats.streak);
  const hwAvgOffsetMs = hwStats.offsetCount > 0 ? Math.round(hwStats.offsetSumMs / hwStats.offsetCount) : null;

  const heroPrimary =
    mode === 'highway'
      ? (nextPendingNote ? pcNames[nextPendingNote.pc] : activeChord.name)
      : mode === 'callout'
        ? pcNames[callout.pc]
        : mode === 'chords'
          ? activeChord.name
          : detected
            ? detected.name
            : pcNames[track.rootPc];

  const evalBadge = detected ? EVAL_COPY[detected.kind] : null;
  const statusText = playerState.playing
    ? micRunning
      ? 'PLAYING · LISTENING'
      : 'PLAYING'
    : micRunning
      ? 'LISTENING'
      : 'STANDBY';

  return (
    <div className="rack jam-console">
      <section className="module p-jam-stage">
        <header className="jam-head">
          <div className="jam-head-l">
            <span className="jam-title">PLAY-ALONG JAM</span>
            <select
              className="jam-track-select"
              aria-label="Backing Track"
              value={track.id}
              onChange={(e) => setTrackId(e.target.value)}
            >
              {allTracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.style} · {t.title} ({t.keyLabel} · {t.bpm} BPM)
                </option>
              ))}
            </select>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              hidden
              onChange={handleCustomFile}
            />
            <button
              type="button"
              className="head-key neutral jam-load-btn"
              onClick={() => fileInputRef.current?.click()}
              title="Load your own MP3 backing track"
            >
              + LOAD MP3
            </button>
          </div>

          <div className="jam-head-r">
            <span className="status">
              <i className={playerState.playing || micRunning ? 'dot active' : 'dot'} />
              {statusText}
            </span>
            <button
              type="button"
              className={`master-key jam-play-btn ${playerState.playing ? 'pause' : 'start'}`}
              onClick={() => {
                if (playerState.playing) {
                  playerRef.current?.pause();
                } else {
                  void playerRef.current?.play();
                  if (!micRunning) void toggleMic();
                }
              }}
            >
              {playerState.playing ? 'PAUSE ❚❚' : 'PLAY TRACK ▶'}
            </button>
          </div>
        </header>

        {isCustom && (
          <div className="jam-custom-bar">
            <span>CUSTOM KEY</span>
            <select
              value={track.rootPc}
              onChange={(e) => patchCustomTrack({ rootPc: Number(e.target.value) })}
            >
              {pcNames.map((n, i) => (
                <option key={n} value={i}>
                  {n}
                </option>
              ))}
            </select>
            <span>SCALE</span>
            <select
              value={
                track.scaleName.includes('Major')
                  ? 'major'
                  : track.scaleName.includes('Blues')
                    ? 'blues'
                    : 'penta'
              }
              onChange={(e) => {
                const kind = e.target.value;
                const iv =
                  kind === 'major' ? MAJOR_SCALE : kind === 'blues' ? BLUES_SCALE : MINOR_PENTA;
                const label =
                  kind === 'major' ? 'Major' : kind === 'blues' ? 'Blues Scale' : 'Minor Pentatonic';
                patchCustomTrack({
                  scaleName: `${pcNames[track.rootPc]} ${label}`,
                  scalePcs: iv.map((x) => (track.rootPc + x) % 12),
                });
              }}
            >
              <option value="penta">Minor Pentatonic</option>
              <option value="blues">Blues Scale</option>
              <option value="major">Major Scale</option>
            </select>
            <span>BPM</span>
            <input
              type="number"
              min={50}
              max={180}
              step={0.5}
              value={track.bpm}
              onChange={(e) =>
                patchCustomTrack({ bpm: Math.max(50, Math.min(180, Number(e.target.value) || 90)) })
              }
            />
            <button
              type="button"
              className="head-key neutral"
              data-jam-tap-bpm
              onClick={handleTapBpm}
              title="Tap repeatedly along with the beat to measure tempo"
            >
              TAP BPM
            </button>
          </div>
        )}

        <div className="jam-stage-grid">
          <div
            className={`crt hero jam-crt ${verdict ?? ''} ${micRunning ? 'mic-live' : ''}`}
          >
            <div className="crt-glass">
              <div className="crt-head-row">
                <span className="crt-cap">
                  {mode === 'highway'
                    ? `GROOVE HIGHWAY · BAR ${chordInfo.barInCycle + 1}/${track.totalBars}`
                    : mode === 'callout'
                      ? stringFilter >= 0
                        ? `${stringDisplayName(tuning, stringFilter)} STR · CALLOUT`
                        : `${track.keyLabel.toUpperCase()} · CALLOUT`
                      : mode === 'chords'
                        ? `CHORD TRACKER · BAR ${chordInfo.barInCycle + 1}/${track.totalBars}`
                        : `${track.scaleName.toUpperCase()}`}
                </span>
                <span className="jam-beat-dots" aria-hidden="true">
                  {[0, 1, 2, 3].map((b) => (
                    <i
                      key={b}
                      className={
                        playerState.playing && chordInfo.beatInBar === b
                          ? b === 0
                            ? 'on downbeat'
                            : 'on'
                          : ''
                      }
                    />
                  ))}
                </span>
              </div>

              <div className="crt-center">
                {heroPrimary.length <= 3 ? (
                  <SevenSeg
                    text={heroPrimary}
                    color={verdict === 'pass' ? '#4cff94' : verdict === 'fail' ? '#ff644e' : '#ffa63a'}
                  />
                ) : (
                  <div className="vfd-glyph jam-chord-glyph">{heroPrimary}</div>
                )}
              </div>

              <div className="jam-crt-foot">
                {mode === 'highway' ? (
                  hwBanner ? (
                    <span className={`jam-eval ${hwBanner.tone}`}>{hwBanner.text}</span>
                  ) : (
                    <span className="jam-eval idle">
                      {nextPendingNote
                        ? `Next: ${tabsMode ? `Fret ${nextPendingNote.fret}` : pcNames[nextPendingNote.pc]} (${stringDisplayName(tuning, nextPendingNote.string)} str)`
                        : `Track ready · ${effectiveBpm} BPM`}
                    </span>
                  )
                ) : evalBadge ? (
                  <span className={`jam-eval ${evalBadge.tone}`}>
                    {detected!.name} ({detected!.cents >= 0 ? '+' : ''}
                    {Math.round(detected!.cents)}c) · {evalBadge.text}
                  </span>
                ) : (
                  <span className="jam-eval idle">
                    {mode === 'callout'
                      ? `Play ${pcNames[callout.pc]} in the pocket`
                      : mode === 'chords'
                        ? `Target root: ${pcNames[activeChord.rootPc]} · Tones: ${activeChord.tones.map((t) => pcNames[t]).join(' ')}`
                        : `Jam freely in ${track.scaleName}`}
                  </span>
                )}
                {mode === 'callout' && (
                  <button
                    type="button"
                    className="head-key neutral jam-skip-btn"
                    onClick={() =>
                      setCallout((prev) =>
                        pickNextCallout(track, tuning, prev.pc, stringFilter, 12),
                      )
                    }
                  >
                    NEXT ⏭
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="jam-right-col">
            <div className="jam-tele-row">
              {mode === 'highway' ? (
                <>
                  <div className={`tele-screen jam-tele ${verdict === 'pass' ? 'pass' : ''}`}>
                    <span className="tele-cap">SCORE</span>
                    <div className={`tele-val ${hwStats.streak >= 4 ? 'ok' : ''}`} data-testid="hw-score">
                      {hwStats.score}
                    </div>
                    <span className="kpi-sub">
                      ×{hwMult} · Streak {hwStats.streak} (Best {hwStats.bestStreak})
                    </span>
                  </div>

                  <div className={`tele-screen jam-tele ${verdict === 'fail' ? 'fail' : ''}`}>
                    <span className="tele-cap">POCKET</span>
                    <div className={`tele-val ${hwAvgOffsetMs !== null && Math.abs(hwAvgOffsetMs) <= 45 ? 'ok' : ''}`}>
                      {detected ? detected.name : '--'}
                    </div>
                    <span className="kpi-sub">
                      {hwAvgOffsetMs !== null
                        ? Math.abs(hwAvgOffsetMs) <= 22
                          ? 'DEAD ON'
                          : `${Math.abs(hwAvgOffsetMs)}ms ${hwAvgOffsetMs < 0 ? 'EARLY' : 'LATE'}`
                        : micRunning
                          ? `${effectiveBpm} BPM · Listening…`
                          : 'Mic muted'}
                    </span>
                  </div>

                  <div className="tele-screen jam-tele">
                    <span className="tele-cap">ACCURACY</span>
                    <div className={`tele-val ${hwAccuracyPct !== null ? (hwAccuracyPct >= 80 ? 'ok' : hwAccuracyPct < 50 ? 'bad' : '') : ''}`}>
                      {hwAccuracyPct !== null ? `${hwAccuracyPct}%` : '--'}
                    </div>
                    <span className="kpi-sub">
                      {hwTotalJudged > 0 ? `${hwStats.perfects} perf · ${hwStats.misses} miss` : `${bassCut ? '165Hz Cut' : 'Full Mix'} · ${speed}×`}
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div className={`tele-screen jam-tele ${verdict === 'pass' ? 'pass' : ''}`}>
                    <span className="tele-cap">{mode === 'callout' ? 'HITS · STREAK' : 'IN-KEY · STREAK'}</span>
                    <div className={`tele-val ${inKeyPct !== null && inKeyPct >= 75 ? 'ok' : ''}`}>
                      {mode === 'callout'
                        ? `${stats.hits} · ${stats.streak}🔥`
                        : inKeyPct !== null
                          ? `${inKeyPct}% · ${stats.streak}`
                          : '--'}
                    </div>
                    <span className="kpi-sub">
                      {stats.tries > 0 ? `${stats.inKey}/${stats.tries} in scale` : 'Play in the groove'}
                    </span>
                  </div>

                  <div className={`tele-screen jam-tele ${verdict === 'fail' ? 'fail' : ''}`}>
                    <span className="tele-cap">DETECTED</span>
                    <div className={`tele-val ${evalBadge?.tone === 'good' ? 'ok' : evalBadge?.tone === 'bad' ? 'bad' : ''}`}>
                      {detected ? detected.name : '--'}
                    </div>
                    <span className="kpi-sub">
                      {detected
                        ? `${detected.cents >= 0 ? '+' : ''}${Math.round(detected.cents)} ct`
                        : micRunning
                          ? 'Listening…'
                          : 'Mic muted'}
                    </span>
                  </div>

                  <div className="tele-screen jam-tele">
                    <span className="tele-cap">GROOVE</span>
                    <div className="tele-val">{effectiveBpm} BPM</div>
                    <span className="kpi-sub">
                      {bassCut ? 'Bass-Cut 165Hz' : 'Full Range'} · {speed}×
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="notes-bay hero-notes jam-prog-box">
              <div className="jam-mode-row">
                <div className="top-seg jam-mode-seg" role="tablist" aria-label="Jam mode">
                  <button
                    type="button"
                    className={mode === 'highway' ? 'active' : ''}
                    onClick={() => setMode('highway')}
                  >
                    HIGHWAY
                  </button>
                  <button
                    type="button"
                    className={mode === 'chords' ? 'active' : ''}
                    onClick={() => setMode('chords')}
                  >
                    CHORD ROOTS
                  </button>
                  <button
                    type="button"
                    className={mode === 'free' ? 'active' : ''}
                    onClick={() => setMode('free')}
                  >
                    FREE JAM
                  </button>
                </div>

                <div className="jam-mode-filters">
                  {mode === 'highway' && (
                    <>
                      <div className="jam-density-seg" role="group" aria-label="Note density">
                        {(['chill', 'pocket', 'pro'] as const).map((d) => (
                          <button
                            key={d}
                            type="button"
                            className={density === d ? 'active' : ''}
                            onClick={() => setDensity(d)}
                          >
                            {d.toUpperCase()}
                          </button>
                        ))}
                      </div>
                      <select
                        className="jam-mini-select"
                        data-jam-pattern
                        aria-label="Highway pattern"
                        value={pattern}
                        onChange={(e) => setPattern(e.target.value as HighwayPattern)}
                      >
                        {HIGHWAY_PATTERNS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <select
                    className="jam-mini-select"
                    aria-label="String filter"
                    value={stringFilter}
                    onChange={(e) => setStringFilter(Number(e.target.value))}
                  >
                    <option value={-1}>ALL STRINGS</option>
                    {tuning.strings.map((_, i) => (
                      <option key={i} value={i}>
                        {stringDisplayName(tuning, i)} STR
                      </option>
                    ))}
                  </select>
                  {mode === 'highway' ? (
                    <>
                      <button
                        type="button"
                        data-jam-octave
                        className={`head-toggle ${strictOctave ? 'on' : ''}`}
                        title="Toggle between any octave match and exact written octave"
                        onClick={() => setStrictOctave((v) => !v)}
                      >
                        {strictOctave ? 'OCT: EXACT' : 'OCT: ANY'}
                      </button>
                      <button
                        type="button"
                        data-jam-tabs
                        className={`head-toggle ${tabsMode ? 'on' : ''}`}
                        title="TABS ON shows fret numbers only; TABS OFF shows note names only"
                        onClick={() => setTabsMode((v) => !v)}
                      >
                        {tabsMode ? 'TABS: ON' : 'TABS: OFF'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={`head-toggle ${guideOn ? 'on' : ''}`}
                      onClick={() => setGuideOn((g) => !g)}
                    >
                      GUIDE {guideOn ? 'ON' : 'OFF'}
                    </button>
                  )}
                </div>
              </div>

              <div className="jam-chords-strip" aria-label="Chord progression">
                {track.chords.map((c, idx) => (
                  <div
                    key={`${c.name}-${idx}`}
                    className={`jam-chord-chip ${idx === chordInfo.chordIndex ? 'active' : ''}`}
                  >
                    <span className="jc-name">{c.name}</span>
                    <span className="jc-bars">{c.bars}b</span>
                  </div>
                ))}
              </div>

              <div className="jam-guide-info">
                <span className="jam-scale-txt">
                  <b>{track.scaleName}:</b> {track.scalePcs.map((p) => pcNames[p]).join(' · ')}
                </span>
                <span className="jam-legend">
                  <span><i className="dot-root" /> Root</span>
                  <span><i className="dot-tone" /> Chord Tone</span>
                  <span><i className="dot-scale" /> Scale</span>
                </span>
              </div>

              <div className="jam-transport-bar">
                <button
                  type="button"
                  className="head-key neutral jam-restart-btn"
                  title="Restart track from beginning"
                  onClick={() => {
                    playerRef.current?.seek(0);
                    resetHighwayRun();
                  }}
                >
                  ⟲
                </button>
                <div
                  className="jam-scrub-track"
                  role="slider"
                  aria-label="Track position"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(playerState.duration)}
                  aria-valuenow={Math.round(playerState.currentTime)}
                  onClick={(e) => {
                    if (!playerState.duration) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    playerRef.current?.seek(frac * playerState.duration);
                  }}
                >
                  <div className="jam-scrub-fill" style={{ width: `${pctProgress}%` }} />
                </div>
                <span className="jam-time-readout">
                  {formatClock(playerState.currentTime)} / {formatClock(playerState.duration)}
                </span>
                <button
                  type="button"
                  className={`head-toggle jam-loop-btn ${loopOn ? 'on' : ''}`}
                  onClick={() => setLoopOn((l) => !l)}
                >
                  LOOP
                </button>
                <div className="jam-speed-seg">
                  {SPEEDS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      className={speed === sp ? 'active' : ''}
                      onClick={() => setSpeed(sp)}
                    >
                      {sp === 1 ? '1×' : `${sp}×`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="jam-mixer-bar">
          <div className="jam-mix-ctrl">
            <span className="klabel">INPUT</span>
            <button
              type="button"
              className={`slide-sw ${micRunning ? 'on' : ''}`}
              aria-label="Toggle instrument input"
              onClick={() => void toggleMic()}
            >
              <span className="slide-led" />
              <span className="slide-thumb"><i /><i /><i /></span>
            </button>
            <span className="jam-mix-val">{micRunning ? 'ON' : 'OFF'}</span>
          </div>

          <div className="jam-mix-ctrl">
            <span className="klabel">BASS CUT</span>
            <button
              type="button"
              className={`slide-sw ${bassCut ? 'on' : ''}`}
              aria-label="Toggle 165Hz bass-cut filter"
              title="Carves frequencies below 165 Hz out of the backing track for clean bass practice"
              onClick={() => setBassCut((b) => !b)}
            >
              <span className="slide-led" />
              <span className="slide-thumb"><i /><i /><i /></span>
            </button>
            <span className="jam-mix-val">{bassCut ? '165Hz CUT' : 'FULL MIX'}</span>
          </div>

          <div className="jam-mix-ctrl jam-vol-ctrl">
            <span className="klabel">TRACK VOL</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={volume}
              aria-label="Backing track volume"
              onChange={(e) => setVolume(Number(e.target.value))}
            />
            <span className="jam-mix-val">{Math.round(volume * 100)}%</span>
          </div>

          <div className="jam-mix-ctrl">
            <span className="klabel">VOICE</span>
            <button
              type="button"
              className={`head-toggle ${voiceOn ? 'on' : ''}`}
              onClick={() => {
                if (voiceOn) stopSpeech();
                setVoiceOn((v) => !v);
              }}
            >
              {voiceOn ? 'SPEAK ON' : 'MUTED'}
            </button>
          </div>

          {(micError || playerState.error) && (
            <span className="jam-err">{micError || playerState.error}</span>
          )}
        </div>
      </section>

      {mode === 'highway' ? (
        <section className="module strip jam-highway-strip">
          <JamHighway
            tuning={tuning}
            track={effectiveTrack}
            notes={highwayNotes}
            noteStates={noteStates}
            currentTime={playerState.currentTime}
            speed={speed}
            playing={playerState.playing}
            accidental={settings.accidental}
            tabsMode={tabsMode}
            stringFilter={stringFilter}
            activeChordName={activeChord.name}
            nextChordName={nextChordInfo.chord.name}
            feedbacks={feedbacks}
            activeLaneFlash={activeLaneFlash}
            onSyncBeat1={handleSyncBeat1}
          />
        </section>
      ) : (
        <section className="module strip">
          <Fretboard
            tuning={tuning}
            highlight={highlightPositions}
            markers={markers}
            labels
            wide
            accidental={settings.accidental}
            colorAt={colorAt}
            activeString={stringFilter >= 0 ? stringFilter : undefined}
            animKey={detected ? `jam-${detected.seq}` : undefined}
          />
        </section>
      )}
    </div>
  );
}
