import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { engine } from '../audio/engine';
import { MET_SOUNDS, metronome } from '../audio/metronome';
import { runBeatSyncCalibration } from '../audio/beatSync';
import { OnsetDetector } from '../audio/onset';
import { classifyRoomNoise, foldOctaveJitter, onsetRatioForGate, ROOM_GATES } from '../audio/roomFilter';
import { playHit, playLevelComplete, playMiss, playReferenceNote, playStageChange } from '../audio/sfx';
import { formatSpokenCue, pickCoachFeedback, speakCue, speechSupported, stopSpeech, subscribeVoices } from '../audio/speech';
import { initialRhythmStage, nextAdaptiveStage, type RhythmStage } from '../drill/adaptive';
import {
  createReinforceTracker,
  recordReinforcePass,
  scheduleMistakeReinforcement,
  type ReinforceTracker,
} from '../drill/reinforce';
import { buildLiveCoach, buildSessionPulse, ON_BEAT_TOL_MS, scoreAttempt, type AttemptResult, type LiveCoach, type ScoreFrame } from '../drill/scoring';
import { isUnlocked, getLevels, type Level, type Step } from '../drill/levels';
import { resolveNextLevel } from '../drill/nextLevel';
import type { PlanStep, StepKind } from '../drill/lessons';
import { cellKey, newCell, reviewCell, type Cell } from '../drill/cells';
import { newCard, pickWeighted, reviewCard, type Card } from '../drill/srs';
import { getTuning, midiRangeOf, positionsForPitchClass, stringDisplayName, type Position } from '../music/fretboard';
import { freqToMidi, noteWithOctave, pitchClass } from '../music/notes';
import { db, loadAttempts, loadCards, loadCells } from '../store/db';
import { onsetMinLevel, PASS_RATE_TO_UNLOCK, useSettings } from '../store/settings';
import { Fretboard, type FretMarker } from './Fretboard';
import { LedBar, LedRows } from './Leds';
import { Primer } from './Primer';
import { clearSession, loadSession, saveSession } from '../store/session';
import { KnobNumber, KnobSelect, Toggle } from './Knob';
import { Settings } from './Settings';
import { SevenSeg } from './SevenSeg';
import { TopLevelBar } from './TopLevelBar';
import { Tuner } from './Tuner';
import { recommendPracticeMode } from '../drill/coachAdvisor';
import { getLessonCoaching } from '../drill/lessonCoaching';
import {
  createMistakeTracker,
  mistakeKeyForStep,
  recordMistakeOutcome,
  resetMistakeKey,
  type MistakeTrackerState,
} from '../drill/mistakeTracker';
import { LessonCoach } from './LessonCoach';
import { LevelCompleteModal } from './LevelCompleteModal';
import { MistakeCoachModal, type MistakeCoachTarget } from './MistakeCoachModal';
import { PracticeGuideModal } from './PracticeGuideModal';

type Phase = 'idle' | 'primer' | 'coach' | 'prep' | 'listen' | 'collect' | 'result' | 'done';
const PREP_MS = 900;
const CONT_PREP_MS = 420;
const COLLECT_MS = 700;
const GUITAR_COLLECT_MS = 520;
const LEARN_MAX_LIMIT_MS = 8000;

interface FlatStep extends Step {
  itemTitle: string;
  first: boolean;
  midi?: number;
  position?: Position;
  seg?: string;
  kind?: StepKind;
  reps?: number;
  reinforced?: boolean;
}

interface LogEntry { seg: string; kind: StepKind | undefined; pass: boolean; reinforced?: boolean }

export function Drill({ onOpenPlacement }: { onOpenPlacement?: () => void } = {}) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const free = settings.freeMode;
  const setFree = (v: boolean) => settings.set({ freeMode: v });
  const rackOpen = settings.rackOpen;
  const [traySettled, setTraySettled] = useState(rackOpen);
  useEffect(() => {
    if (!rackOpen) {
      setTraySettled(false);
      return;
    }
    const t = window.setTimeout(() => setTraySettled(true), 360);
    return () => window.clearTimeout(t);
  }, [rackOpen]);
  const levels = getLevels(tuning.strings.length);
  const group = ((settings.lastGroup as NonNullable<Level['group']>) || 'lessons');
  const groupLevels = levels.filter((l) => l.group === group);
  const selected = groupLevels.find((l) => l.id === settings.selectedLevelId)
    ?? groupLevels.find((l) => (free || isUnlocked(l, settings.progress, levels)) && !settings.progress[l.id]?.passed)
    ?? groupLevels[0]
    ?? levels[0]
    ?? null;

  const scoredRef = useRef<AttemptResult[]>([]);
  const prepTimerRef = useRef<number | null>(null);
  const prepTokenRef = useRef(0);
  const startingRef = useRef(false);
  const spaceActionRef = useRef<() => void>(() => {});
  function clearPrepTimer() {
    prepTokenRef.current += 1;
    if (prepTimerRef.current !== null) {
      window.clearTimeout(prepTimerRef.current);
      prepTimerRef.current = null;
    }
    stopSpeech();
  }
  const [phase, setPhase] = useState<Phase>('idle');
  const [level, setLevel] = useState<Level | null>(null);
  const [steps, setSteps] = useState<FlatStep[]>([]);
  const [idx, setIdx] = useState(0);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [remaining, setRemaining] = useState(1);
  const [scored, setScored] = useState<AttemptResult[]>([]);
  const [passInfo, setPassInfo] = useState<{ rate: number; passed: boolean; threshold: number } | null>(null);
  const [hint, setHint] = useState(false);
  const [error, setError] = useState('');
  const [beat, setBeat] = useState<{ n: number; accent: boolean; seq: number } | null>(null);
  const [metRunning, setMetRunning] = useState(false);
  const [liveVerdict, setLiveVerdict] = useState<'pass' | 'fail' | null>(null);
  const [adaptiveBanner, setAdaptiveBanner] = useState<{ text: string; tone: 'good' | 'neutral' } | null>(null);
  const [reinforceNote, setReinforceNote] = useState<{ text: string; tone: 'good' | 'neutral' } | null>(null);
  const [coachSpeaking, setCoachSpeaking] = useState(false);
  const coachFinishedRef = useRef(false);
  const [noiseNote, setNoiseNote] = useState<string | null>(null);
  const noiseTimerRef = useRef<number | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const [patternResults, setPatternResults] = useState<Record<number, boolean>>({});
  const [setupAudioBusy, setSetupAudioBusy] = useState(false);
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [advisorCells, setAdvisorCells] = useState<Record<string, Cell>>({});
  const [guideOpen, setGuideOpen] = useState(false);
  const [mistakeCoach, setMistakeCoach] = useState<MistakeCoachTarget | null>(null);
  const mistakeModalOpenRef = useRef(false);

  useEffect(() => {
    let alive = true;
    void loadCells(tuning.id)
      .then((c) => {
        if (alive) setAdvisorCells(c);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [tuning.id, settings.activeUserId, settings.statsVersion, phase]);

  const practiceRec = useMemo(
    () =>
      recommendPracticeMode({
        levels,
        progress: settings.progress,
        cells: advisorCells,
        freeMode: free,
      }),
    [levels, settings.progress, advisorCells, free],
  );

  const st = useRef({
    phase: 'idle' as Phase, pc: 0, midi: undefined as number | undefined, forceStrictOctave: false, promptT: 0, onsetT: 0,
    frames: [] as ScoreFrame[], peak: 0, valley: 0, extra: 0, onset: new OnsetDetector(),
    steadyBuf: [] as { f: ScoreFrame; m: number }[],
    sawGapInListen: false,
    anyString: false, octaveAboveRoot: false, lastRootMidi: null as number | null,
    beatOff: null as number | null, liveVerdict: null as 'pass' | 'fail' | null,
    cards: {} as Record<number, Card>, cells: {} as Record<string, Cell>,
    limitMs: null as number | null, hinted: false, lesson: false, singleStringLesson: false,
    relaxedTiming: false, levelRelaxed: false, levelPassed: false, rhythmStage: 'focus' as RhythmStage,
    streak: 0, missStreak: 0,
    reinforce: createReinforceTracker() as ReinforceTracker,
    mistakes: createMistakeTracker() as MistakeTrackerState,
    seg: new Map<string, { n: number; pass: number }>(), log: [] as LogEntry[],
  });

  const step = steps[idx];
  const timed = settings.timed;

  function isSingleStringPlan(lv: Level, list: FlatStep[]): boolean {
    if (lv.stringIdx !== undefined) return true;
    if (!list.length || !list.every((x) => Boolean(x.position))) return false;
    return new Set(list.map((x) => x.position!.string)).size === 1;
  }

  function beginStep(s: FlatStep, stepIdx: number) {
    clearPrepTimer();
    coachFinishedRef.current = false;
    setCoachSpeaking(false);
    setReinforceNote(null);
    setNoiseNote(null);
    if (noiseTimerRef.current !== null) {
      window.clearTimeout(noiseTimerRef.current);
      noiseTimerRef.current = null;
    }
    const r = st.current;
    const cfg = useSettings.getState();
    const instMode = getTuning(cfg.tuningId).category;
    r.pc = s.pc;
    r.midi = s.midi;
    r.forceStrictOctave = !!s.strictOctave;
    r.anyString = !!s.anyString;
    r.octaveAboveRoot = !!s.octaveAboveRoot;
    if ((s.patternIdx ?? 0) === 0) r.lastRootMidi = null;
    r.hinted = false;
    r.frames = [];
    r.steadyBuf = [];
    r.sawGapInListen = false;
    r.peak = 0;
    r.valley = 0;
    r.extra = 0;
    r.beatOff = null;
    r.liveVerdict = null;
    r.onset.configure(onsetMinLevel(cfg.noiseFloor, instMode, cfg.roomGate), onsetRatioForGate(cfg.roomGate));
    r.phase = 'prep';
    if (s.kind === 'intro' || !cfg.timed || r.relaxedTiming) r.limitMs = null;
    else if (r.lesson && s.position) {
      const reps = r.cells[cellKey(cfg.tuningId, s.position.string, s.position.fret)]?.reps ?? 0;
      r.limitMs = Math.max(cfg.limitSec * 1000, LEARN_MAX_LIMIT_MS - 500 * reps);
    } else r.limitMs = cfg.limitSec * 1000;
    setResult(null);
    setLiveVerdict(null);
    setRemaining(1);
    setHint(s.kind === 'intro');
    setPhase('prep');
    const token = prepTokenRef.current;
    const openListenGate = () => {
      if (prepTokenRef.current !== token || st.current.phase !== 'prep') return;
      const liveCfg = useSettings.getState();
      const liveMode = getTuning(liveCfg.tuningId).category;
      st.current.onset.configure(
        onsetMinLevel(liveCfg.noiseFloor, liveMode, liveCfg.roomGate),
        onsetRatioForGate(liveCfg.roomGate),
      );
      st.current.onset.onGateOpen();
      st.current.steadyBuf = [];
      st.current.sawGapInListen = false;
      st.current.promptT = performance.now();
      st.current.phase = 'listen';
      setRemaining(1);
      setPhase('listen');
    };
    const isFlowCont = Boolean(s.flowInPattern && (s.patternIdx ?? 0) > 0);
    if (cfg.refToneOn && s.kind === 'intro' && s.midi !== undefined && !isFlowCont) {
      const refTuning = getTuning(cfg.tuningId);
      playReferenceNote(s.midi, { isGuitar: refTuning.category === 'guitar', a4: cfg.a4, duration: 0.72 });
    }
    if (cfg.speakNotes && speechSupported() && !isFlowCont) {
      const activeTuning = getTuning(cfg.tuningId);
      const isPatternCont = !s.first && (s.patternLen ?? 0) > 1;
      const cueText = formatSpokenCue({
        answer: s.answer,
        prompt: s.prompt,
        itemTitle: s.itemTitle,
        anyString: s.anyString,
        flowInPattern: s.flowInPattern,
        stringLabel: s.position ? stringDisplayName(activeTuning, s.position.string) : undefined,
        fret: s.position?.fret,
        isIntro: s.kind === 'intro',
        isLesson: s.kind !== undefined,
        patternIdx: s.patternIdx,
        patternLen: s.patternLen,
        degree: s.degree,
        singleStringLesson: st.current.singleStringLesson,
        announceString: stepIdx === 0,
        focusStringLabel:
          !s.position && cfg.stringFocus >= 0 && cfg.stringFocus < activeTuning.strings.length
            ? stringDisplayName(activeTuning, cfg.stringFocus)
            : undefined,
      });
      if (!cueText.trim()) {
        prepTimerRef.current = window.setTimeout(() => {
          prepTimerRef.current = null;
          openListenGate();
        }, isPatternCont ? 160 : PREP_MS);
      } else {
        const minPrep = new Promise<void>((resolve) => {
          window.setTimeout(resolve, isPatternCont ? 260 : 650);
        });
        void Promise.all([
          minPrep,
          speakCue(cueText, {
            rate: isPatternCont ? 1.04 : 0.96,
            maxMs: isPatternCont ? 1800 : undefined,
            voiceURI: cfg.voiceURI,
          }),
        ]).then(() => {
          if (prepTokenRef.current !== token || st.current.phase !== 'prep') return;
          prepTimerRef.current = window.setTimeout(() => {
            prepTimerRef.current = null;
            openListenGate();
          }, isPatternCont ? 130 : 180);
        });
      }
    } else {
      const isPatternCont = !s.first && (s.patternLen ?? 0) > 1;
      const waitMs =
        cfg.refToneOn && s.kind === 'intro' && !isFlowCont
          ? Math.max(PREP_MS, 860)
          : isFlowCont
            ? 160
            : isPatternCont
              ? CONT_PREP_MS
              : PREP_MS;
      prepTimerRef.current = window.setTimeout(() => {
        prepTimerRef.current = null;
        openListenGate();
      }, waitMs);
    }
  }

  function finish(onsetT: number | null) {
    const r = st.current;
    const cfg = useSettings.getState();
    const s = stepsRef.current[idxRef.current];
    const activeTuning = getTuning(cfg.tuningId);
    const midiRange = midiRangeOf(activeTuning);
    if (onsetT !== null) {
      const noiseCheck = classifyRoomNoise({
        frames: r.frames,
        onsetT,
        a4: cfg.a4,
        midiRange,
        mode: activeTuning.category,
        roomGate: cfg.roomGate,
        targetMidi: r.anyString ? undefined : r.midi,
      });
      const timeLeft = !r.limitMs || performance.now() - r.promptT < r.limitMs - 400;
      if (noiseCheck.reject && timeLeft) {
        r.frames = [];
        r.steadyBuf = [];
        r.sawGapInListen = false;
        r.peak = 0;
        r.valley = 0;
        r.extra = 0;
        r.liveVerdict = null;
        r.phase = 'listen';
        setLiveVerdict(null);
        setPhase('listen');
        const msg =
          noiseCheck.reason === 'speech'
            ? 'Ignored background voice / room noise — still listening'
            : noiseCheck.reason === 'low-clarity'
              ? 'Low pitch clarity — press closer to fret wire'
              : noiseCheck.reason === 'out-of-range'
                ? 'Pitch out of instrument range — check string'
                : 'Note too brief / unclear — let it ring cleanly';
        setNoiseNote(msg);
        if (noiseTimerRef.current !== null) window.clearTimeout(noiseTimerRef.current);
        noiseTimerRef.current = window.setTimeout(() => setNoiseNote(null), 1500);
        return;
      }
    }
    const res = scoreAttempt({
      frames: r.frames,
      onsetT: onsetT ?? r.promptT + (r.limitMs ?? 0),
      promptT: r.promptT + cfg.latencyMs,
      timeLimitMs: r.limitMs,
      targetPc: r.pc,
      targetMidi: r.anyString ? undefined : r.midi,
      strictOctave: r.anyString ? false : (cfg.strictOctave || r.forceStrictOctave),
      strictness: cfg.strictness,
      a4: cfg.a4,
      midiRange,
      extraOnsets: r.extra,
    });
    if (res.detectedMidi !== null) {
      const roundedDet = Math.round(res.detectedMidi);
      if ((s?.patternIdx ?? 0) === 0 && res.pass) {
        r.lastRootMidi = roundedDet;
      }
      if (r.octaveAboveRoot && res.pitchClassOk && r.lastRootMidi !== null && roundedDet < r.lastRootMidi + 9) {
        res.octaveOk = false;
        res.pass = false;
        res.score = Math.min(res.score, 45);
        res.feedback.unshift('Play a higher octave above your Root');
      }
    }
    // If an unpitched mic bump triggered collect while listening time remains, ignore it and keep listening
    if (onsetT !== null && res.detectedMidi === null) {
      const timeLeft = !r.limitMs || performance.now() - r.promptT < r.limitMs - 400;
      if (timeLeft) {
        r.frames = [];
        r.steadyBuf = [];
        r.sawGapInListen = false;
        r.peak = 0;
        r.valley = 0;
        r.extra = 0;
        r.liveVerdict = null;
        r.phase = 'listen';
        setLiveVerdict(null);
        setPhase('listen');
        setNoiseNote('Note too brief / unclear — let it ring cleanly');
        if (noiseTimerRef.current !== null) window.clearTimeout(noiseTimerRef.current);
        noiseTimerRef.current = window.setTimeout(() => setNoiseNote(null), 1500);
        return;
      }
    }
    if (onsetT === null) {
      if (res.detectedMidi === null) res.feedback.splice(0, res.feedback.length, 'Time up — no note');
      else res.feedback.unshift('Time up');
    }
    if (r.hinted) res.feedback.push('Hint used');
    let beatOff: number | null = null;
    if (onsetT !== null && cfg.metronomeOn && metronome.running) {
      const off = metronome.offsetFromBeat(onsetT, cfg.beatOffsetMs);
      if (off !== null) {
        beatOff = off;
        const a = Math.abs(off);
        res.feedback.push(a <= ON_BEAT_TOL_MS ? `On beat (${off > 0 ? '+' : ''}${off.toFixed(0)}ms)` : `${off > 0 ? 'Late' : 'Early'} ${a.toFixed(0)}ms`);
      }
    }
    r.beatOff = beatOff;
    r.liveVerdict = null;
    r.phase = 'result';
    setLiveVerdict(null);
    setResult(res);
    setPhase('result');
    if (cfg.sfxOn) {
      if (res.pass) playHit(res.score >= 95, cfg.soundKit);
      else playMiss(cfg.soundKit);
    }

    if ((s?.patternLen ?? 0) > 1) {
      const curIdx = idxRef.current;
      setPatternResults((prev) => ({ ...prev, [curIdx]: res.pass }));
    }
    if (s?.kind === 'intro') return;
    const clean = res.pass && !r.hinted;
    r.streak = clean ? r.streak + 1 : 0;
    r.missStreak = clean ? 0 : r.missStreak + 1;

    if (!clean) {
      const { steps: nextSteps, scheduledCount } = scheduleMistakeReinforcement(
        stepsRef.current,
        idxRef.current,
        r.reinforce,
      );
      if (scheduledCount > 0) {
        setSteps(nextSteps);
        stepsRef.current = nextSteps;
        setReinforceNote({
          text: 'Reinforcement queued — this note will return in a few steps',
          tone: 'neutral',
        });
      } else {
        setReinforceNote(null);
      }
    } else {
      const { steps: nextSteps, recovered } = recordReinforcePass(
        stepsRef.current,
        idxRef.current,
        r.reinforce,
      );
      if (nextSteps.length !== stepsRef.current.length) {
        setSteps(nextSteps);
        stepsRef.current = nextSteps;
      }
      setReinforceNote(
        recovered ? { text: 'Recovered! Missed note locked back in', tone: 'good' } : null,
      );
    }

    if (s) {
      const mKey = mistakeKeyForStep(s);
      const { count, shouldOpenModal } = recordMistakeOutcome(
        r.mistakes,
        mKey,
        res.pass,
        r.hinted,
      );
      if (shouldOpenModal) {
        const isPat = (s.patternLen ?? 0) > 1;
        const modalTitle =
          isPat && s.degree
            ? `${s.itemTitle} · ${s.degree}`
            : s.answer;
        mistakeModalOpenRef.current = true;
        clearPrepTimer();
        setMistakeCoach({
          key: mKey,
          title: modalTitle,
          noteName: s.answer,
          pc: s.pc,
          position: s.position,
          anyString: s.anyString,
          octaveAboveRoot: s.octaveAboveRoot,
          lastRootMidi: r.lastRootMidi,
          missCount: count,
        });
      }
    }

    scoredRef.current = [...scoredRef.current, res];
    setScored(scoredRef.current);
    const adv = nextAdaptiveStage({
      stage: r.rhythmStage,
      relaxedTiming: r.levelRelaxed,
      levelPassed: r.levelPassed,
      metronomeOn: cfg.metronomeOn,
      history: scoredRef.current,
    });
    const stageChange = adv.stage !== r.rhythmStage ? adv.stage : null;
    const suppressMidFlowCoach = Boolean(
      s?.flowInPattern && clean && (s.patternIdx ?? 0) < (s.patternLen ?? 1) - 1,
    );
    const coachLine = cfg.speakNotes && speechSupported() && !suppressMidFlowCoach
      ? pickCoachFeedback({ stageChange, streak: r.streak, missStreak: r.missStreak })
      : null;

    if (stageChange) {
      r.rhythmStage = stageChange;
      r.relaxedTiming = r.levelRelaxed && !r.levelPassed && stageChange === 'focus';
      if (stageChange === 'groove') {
        setAdaptiveBanner({ text: adv.banner!, tone: 'good' });
        if (coachLine) {
          coachFinishedRef.current = false;
          setCoachSpeaking(true);
          const token = prepTokenRef.current;
          void speakCue(coachLine, { rate: 0.96, voiceURI: cfg.voiceURI }).then(() => {
            if (prepTokenRef.current !== token || st.current.phase !== 'result') return;
            if (st.current.rhythmStage === 'groove') {
              metronome.start(cfg.bpm, cfg.metVolume, 4, cfg.metSound);
              setMetRunning(true);
            }
            coachFinishedRef.current = true;
            setCoachSpeaking(false);
          });
        } else {
          coachFinishedRef.current = false;
          setCoachSpeaking(false);
          metronome.start(cfg.bpm, cfg.metVolume, 4, cfg.metSound);
          setMetRunning(true);
        }
      } else {
        metronome.stop();
        setMetRunning(false);
        setBeat(null);
        setAdaptiveBanner({ text: adv.banner!, tone: 'neutral' });
        if (coachLine) {
          coachFinishedRef.current = false;
          setCoachSpeaking(true);
          const token = prepTokenRef.current;
          void speakCue(coachLine, { rate: 0.96, voiceURI: cfg.voiceURI }).then(() => {
            if (prepTokenRef.current !== token || st.current.phase !== 'result') return;
            coachFinishedRef.current = true;
            setCoachSpeaking(false);
          });
        } else {
          coachFinishedRef.current = false;
          setCoachSpeaking(false);
        }
      }
      if (cfg.sfxOn) playStageChange(stageChange, cfg.soundKit);
    } else {
      setAdaptiveBanner(null);
      if (coachLine) {
        coachFinishedRef.current = false;
        setCoachSpeaking(true);
        const token = prepTokenRef.current;
        void speakCue(coachLine, { rate: 0.96, voiceURI: cfg.voiceURI }).then(() => {
          if (prepTokenRef.current !== token || st.current.phase !== 'result') return;
          coachFinishedRef.current = true;
          setCoachSpeaking(false);
        });
      } else {
        coachFinishedRef.current = false;
        setCoachSpeaking(false);
      }
    }
    r.log.push({ seg: s?.seg ?? '', kind: s?.kind, pass: clean, reinforced: s?.reinforced });
    if (s?.seg) {
      const g = r.seg.get(s.seg) ?? { n: 0, pass: 0 };
      g.n++;
      if (clean) g.pass++;
      r.seg.set(s.seg, g);
    }
    const updated = reviewCard(r.cards[r.pc] ?? newCard(r.pc), res.score, clean, res.reactionMs);
    r.cards[r.pc] = updated;
    void db.cards.put(updated);
    if (s?.position) {
      const key = cellKey(cfg.tuningId, s.position.string, s.position.fret);
      const cell = reviewCell(r.cells[key] ?? newCell(cfg.tuningId, s.position.string, s.position.fret, s.position.midi), res.score, clean, res.reactionMs);
      r.cells[key] = cell;
      void db.cells.put(cell);
    }
    void db.attempts.add({
      ts: Date.now(), targetPc: r.pc, tuningId: cfg.tuningId, string: s?.position?.string, fret: s?.position?.fret,
      levelId: level?.id, detectedMidi: res.detectedMidi, centsErr: res.centsErr, reactionMs: res.reactionMs,
      cleanliness: res.cleanliness, score: res.score, pass: clean, hinted: r.hinted,
    });
  }

  const stepsRef = useRef(steps);
  const idxRef = useRef(idx);
  stepsRef.current = steps;
  idxRef.current = idx;

  useEffect(() => {
    return engine.subscribe((f) => {
      if (mistakeModalOpenRef.current) return;
      const r = st.current;
      const cfg = useSettings.getState();
      if (r.phase === 'prep' || r.phase === 'result') {
        r.onset.track(f);
        return;
      }
      if (r.phase === 'listen') {
        const minLvl = onsetMinLevel(cfg.noiseFloor, getTuning(cfg.tuningId).category, cfg.roomGate);
        if (!f.freq || f.rms < minLvl * 0.65) {
          r.sawGapInListen = true;
        }
        if (r.onset.push(f)) {
          r.onsetT = f.t;
          r.frames = [f];
          r.steadyBuf = [];
          r.peak = f.rms;
          r.valley = f.rms;
          r.phase = 'collect';
          setPhase('collect');
        } else {
          if (f.t - r.promptT >= 220 && (r.sawGapInListen || f.t - r.promptT >= 500)) {
            if (f.freq && f.clarity >= 0.68 && f.rms >= minLvl * 0.6) {
              const curM = freqToMidi(f.freq, cfg.a4);
              r.steadyBuf.push({ f, m: curM });
              while (r.steadyBuf.length > 0 && f.t - r.steadyBuf[0].f.t > 150) {
                r.steadyBuf.shift();
              }
              if (
                r.steadyBuf.length >= 3 &&
                r.steadyBuf[r.steadyBuf.length - 1].f.t - r.steadyBuf[0].f.t >= 40
              ) {
                const folded = foldOctaveJitter(r.steadyBuf.map((x) => x.m));
                const sorted = folded.slice().sort((a, b) => a - b);
                const med = sorted[sorted.length >> 1];
                const steady = folded.every((x) => Math.abs(x - med) <= 0.45);
                if (steady) {
                  r.onsetT = r.steadyBuf[0].f.t;
                  r.frames = r.steadyBuf.map((x) => x.f);
                  r.peak = Math.max(...r.frames.map((x) => x.rms));
                  r.valley = f.rms;
                  r.steadyBuf = [];
                  r.phase = 'collect';
                  setPhase('collect');
                  return;
                }
              }
            } else {
              r.steadyBuf = [];
            }
          } else {
            r.steadyBuf = [];
          }
          if (r.limitMs) {
            const rem = 1 - (f.t - r.promptT) / r.limitMs;
            setRemaining(Math.max(0, rem));
            if (rem <= 0) finish(null);
          }
        }
      } else if (r.phase === 'collect') {
        r.frames.push(f);
        if (f.rms >= r.peak) {
          r.peak = f.rms;
          r.valley = f.rms;
        } else {
          r.valley = Math.min(r.valley, f.rms);
        }
        // Only count an extra onset if the note genuinely decayed into a valley and re-attacked
        if (r.onset.push(f) && f.t - r.onsetT < 450 && r.valley < r.peak * 0.45 && f.rms > r.valley * 1.75) {
          r.extra++;
        }
        const collectMs = getTuning(cfg.tuningId).category === 'guitar' ? GUITAR_COLLECT_MS : COLLECT_MS;
        if (f.t - r.onsetT >= collectMs) {
          finish(r.onsetT);
        } else {
          const pitched = r.frames.filter((fr) => fr.freq && fr.t - r.onsetT >= 60);
          if (pitched.length >= 2) {
            const sorted = foldOctaveJitter(pitched.map((fr) => freqToMidi(fr.freq!, cfg.a4))).sort((a, b) => a - b);
            const med = sorted[sorted.length >> 1];
            const exact = !r.anyString && r.midi !== undefined && (cfg.strictOctave || r.forceStrictOctave);
            const okBase = exact
              ? Math.abs(med - r.midi!) <= 0.6 || (r.midi! <= 32 && Math.abs(med - (r.midi! + 12)) <= 0.6)
              : pitchClass(med) === r.pc && Math.abs(med - Math.round(med)) <= 0.6;
            const ok =
              okBase &&
              (!r.octaveAboveRoot || r.lastRootMidi === null || Math.round(med) >= r.lastRootMidi + 9);
            const v: 'pass' | 'fail' = ok ? 'pass' : 'fail';
            if (r.liveVerdict !== v) {
              r.liveVerdict = v;
              setLiveVerdict(v);
            }
          }
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => {
    syncAbortRef.current?.abort();
    if (noiseTimerRef.current !== null) window.clearTimeout(noiseTimerRef.current);
    clearPrepTimer();
    void engine.stop();
    metronome.stop();
  }, []);
  useEffect(() => subscribeVoices(() => {}), []);
  useEffect(() => metronome.subscribe((n, accent) => {
    setMetRunning(metronome.running);
    setBeat((prev) => ({ n, accent, seq: (prev?.seq ?? 0) + 1 }));
  }), []);

  const isFlowMidHit = Boolean(
    step?.flowInPattern && result?.pass && (step.patternIdx ?? 0) < (step.patternLen ?? 1) - 1,
  );
  const baseResultMs = isFlowMidHit ? 420 : (result?.pass ? 1800 : 2800);
  const resultMs = coachFinishedRef.current ? 550 : baseResultMs;
  useEffect(() => {
    if (phase !== 'result' || !settings.autoAdvance || coachSpeaking || mistakeCoach) return;
    const t = window.setTimeout(next, resultMs);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, idx, settings.autoAdvance, coachSpeaking, resultMs, mistakeCoach]);

  const prevUserRef = useRef(settings.activeUserId);
  const prevTuningRef = useRef(settings.tuningId);
  // If the user switches the selected level, tuning, or active user profile while playing, return cleanly to idle
  useEffect(() => {
    const userChanged = prevUserRef.current !== settings.activeUserId;
    const tuningChanged = prevTuningRef.current !== settings.tuningId;
    prevUserRef.current = settings.activeUserId;
    prevTuningRef.current = settings.tuningId;
    if (phase === 'prep' || phase === 'listen' || phase === 'collect' || phase === 'result' || phase === 'done') {
      if (userChanged || tuningChanged || (level && selected && selected.id !== level.id)) {
        stopToIdle();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, settings.activeUserId, settings.tuningId]);

  function persist(list: FlatStep[], nextIdx: number, lv: Level | null = level) {
    const r = st.current;
    if (!lv) return;
    if (nextIdx >= list.length) { clearSession(); return; }
    saveSession<FlatStep>({
      version: 1, levelId: lv.id, tuningId: settings.tuningId, steps: list, idx: nextIdx,
      scored: scoredRef.current, seg: [...r.seg.entries()], log: r.log, savedAt: Date.now(),
    });
  }

  /** Start (or seamlessly resume if a saved snapshot matches this level & tuning, unless forceFresh is true). */
  async function start(lv: Level, forceFresh = false, skipCoach = false) {
    if (startingRef.current) return;
    startingRef.current = true;
    setShowCompleteModal(false);
    syncAbortRef.current?.abort();
    syncAbortRef.current = null;
    setSyncStatus(null);
    try {
      if (lv.kind === 'primer') {
        setLevel(lv);
        setPhase('primer');
        return;
      }
      const coachDeck = getLessonCoaching(lv.id);
      const liveCfg = useSettings.getState();
      const hasSeenCoach = !!liveCfg.coachedLevels[`${liveCfg.activeUserId}::${lv.id}`];
      const existingSnap = !forceFresh ? loadSession<FlatStep>() : null;
      const hasSnap = Boolean(
        existingSnap &&
          existingSnap.levelId === lv.id &&
          existingSnap.tuningId === tuning.id &&
          existingSnap.idx >= 0 &&
          existingSnap.idx < existingSnap.steps.length,
      );
      if (coachDeck && !skipCoach && !hasSeenCoach && !hasSnap) {
        setLevel(lv);
        st.current.phase = 'coach';
        setPhase('coach');
        return;
      }
      try {
        await engine.start(settings.deviceId || undefined, tuning.category);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
      setError('');
      const passed = !!useSettings.getState().progress[lv.id]?.passed;
      const initStage = initialRhythmStage({
        relaxedTiming: lv.relaxedTiming,
        levelPassed: passed,
        metronomeOn: useSettings.getState().metronomeOn,
      });
      if (initStage === 'groove') {
        metronome.start(settings.bpm, settings.metVolume, 4, useSettings.getState().metSound);
        setMetRunning(true);
      } else {
        metronome.stop();
        setMetRunning(false);
        setBeat(null);
      }
      setAdaptiveBanner(null);

      const r = st.current;
      r.cards = await loadCards();
      r.cells = await loadCells(tuning.id);
      const attempts = await loadAttempts(tuning.id);
      r.lesson = !!lv.plan;
      r.levelRelaxed = !!lv.relaxedTiming;
      r.levelPassed = passed;
      r.rhythmStage = initStage;
      r.relaxedTiming = !!lv.relaxedTiming && !passed && initStage === 'focus';
      r.streak = 0;
      r.missStreak = 0;
      r.reinforce = createReinforceTracker();
      r.mistakes = createMistakeTracker(attempts);
      r.onset.reset();

      // Auto-resume if there's an unfinished snapshot for this exact level
      const snap = !forceFresh ? loadSession<FlatStep>() : null;
      if (snap && snap.levelId === lv.id && snap.tuningId === tuning.id && snap.idx >= 0 && snap.idx < snap.steps.length) {
        r.seg = new Map(snap.seg);
        r.log = snap.log as LogEntry[];
        r.singleStringLesson = isSingleStringPlan(lv, snap.steps);
        setLevel(lv);
        setSteps(snap.steps);
        stepsRef.current = snap.steps;
        scoredRef.current = snap.scored;
        setScored(snap.scored);
        setPassInfo(null);
        setIdx(snap.idx);
        idxRef.current = snap.idx;
        beginStep(snap.steps[snap.idx], snap.idx);
        return;
      }

      r.seg = new Map();
      r.log = [];
      const flat: FlatStep[] = [];

      if (lv.plan) {
        const plan = lv.plan({ tuning, cells: r.cells, attempts, acc: settings.accidental, now: Date.now() });
        plan.forEach((p: PlanStep) =>
          flat.push({
            ...p,
            itemTitle: p.itemTitle ?? lv.title,
            first: p.patternIdx !== undefined && p.patternIdx === 0,
          }),
        );
      } else if (lv.make) {
        const chooser = (pool: number[]) => pickWeighted(pool, r.cards);
        const focus = settings.stringFocus >= 0 && settings.stringFocus < tuning.strings.length ? settings.stringFocus : -1;
        for (let i = 0; i < lv.items; i++) {
          const it = lv.make(settings.accidental, chooser);
          const bindSingleString = focus >= 0 && it.steps.length === 1;
          it.steps.forEach((s, k) => {
            const fs: FlatStep = { ...s, itemTitle: it.title, first: k === 0 };
            if (bindSingleString) {
              const open = tuning.strings[focus];
              const limit = Math.max(5, Math.min(12, settings.maxFret || 12));
              let frets = Array.from({ length: limit + 1 }, (_, f) => f).filter((f) => pitchClass(open + f) === s.pc);
              if (!frets.length) frets = Array.from({ length: 13 }, (_, f) => f).filter((f) => pitchClass(open + f) === s.pc);
              const fret = frets[Math.floor(Math.random() * frets.length)];
              fs.midi = open + fret;
              fs.position = { string: focus, fret, midi: open + fret };
            }
            flat.push(fs);
          });
        }
      }
      if (!flat.length) {
        setError('This lesson is not available for the selected instrument/tuning.');
        void engine.stop();
        metronome.stop();
        return;
      }
      r.singleStringLesson = isSingleStringPlan(lv, flat);
      setLevel(lv);
      setSteps(flat);
      stepsRef.current = flat;
      setPatternResults({});
      setScored([]);
      scoredRef.current = [];
      clearSession();
      setPassInfo(null);
      setIdx(0);
      idxRef.current = 0;
      beginStep(flat[0], 0);
    } finally {
      startingRef.current = false;
    }
  }

  async function toggleBeatSync() {
    if (syncAbortRef.current) {
      syncAbortRef.current.abort();
      syncAbortRef.current = null;
      setSyncStatus(null);
      setMetRunning(false);
      setBeat(null);
      return;
    }
    const ctrl = new AbortController();
    syncAbortRef.current = ctrl;
    setSyncStatus('COUNT IN…');
    try {
      const res = await runBeatSyncCalibration({
        deviceId: settings.deviceId || undefined,
        noiseFloor: settings.noiseFloor,
        mode: tuning.category,
        bpm: settings.bpm,
        volume: settings.metVolume,
        signal: ctrl.signal,
        onProgress: (label) => {
          if (!ctrl.signal.aborted) setSyncStatus(label);
        },
      });
      if (!ctrl.signal.aborted && res) {
        settings.set({ beatOffsetMs: res.offsetMs });
        setSyncStatus(`SAVED ${res.offsetMs >= 0 ? '+' : ''}${res.offsetMs}ms`);
        window.setTimeout(() => {
          setSyncStatus((cur) => (cur?.startsWith('SAVED ') ? null : cur));
        }, 1600);
      } else if (!ctrl.signal.aborted) {
        setSyncStatus('NO PLUCKS');
        window.setTimeout(() => {
          setSyncStatus((cur) => (cur === 'NO PLUCKS' ? null : cur));
        }, 1600);
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setError((e as Error).message);
        setSyncStatus(null);
      }
    } finally {
      if (syncAbortRef.current === ctrl) syncAbortRef.current = null;
      setMetRunning(false);
      setBeat(null);
    }
  }

  function next() {
    clearPrepTimer();
    coachFinishedRef.current = false;
    setCoachSpeaking(false);
    setReinforceNote(null);
    const r = st.current;
    let list = stepsRef.current;
    const cur = list[idx];
    if (cur?.kind === 'block' && cur.seg && list[idx + 1]?.seg !== cur.seg) {
      const g = r.seg.get(cur.seg) ?? { n: 0, pass: 0 };
      const target = cur.reps ?? 6;
      if (g.pass < target && g.n < target * 2) {
        list = [...list.slice(0, idx + 1), { ...cur }, ...list.slice(idx + 1)];
        setSteps(list);
        stepsRef.current = list;
      }
    }
    if (idx + 1 >= list.length) {
      r.phase = 'done';
      const log = r.log;
      const finals = log.filter((l) => l.kind === 'final' || l.reinforced);
      const basis = (finals.length ? finals : log).slice(-8);
      const rate = basis.length ? basis.filter((l) => l.pass).length / basis.length : 0;
      const threshold = level?.passRate ?? PASS_RATE_TO_UNLOCK;
      const passed = rate >= threshold;
      if (level) settings.recordLevel(level.id, rate, threshold);
      setPassInfo({ rate, passed, threshold });
      clearSession();
      metronome.stop();
      setMetRunning(false);
      setBeat(null);
      setPhase('done');
      setShowCompleteModal(true);
      if (useSettings.getState().sfxOn) playLevelComplete(passed, useSettings.getState().soundKit);
      if (useSettings.getState().speakNotes && speechSupported()) {
        const doneLine = pickCoachFeedback({ streak: 0, missStreak: 0, levelDone: { passed } });
        if (doneLine) {
          window.setTimeout(() => {
            if (st.current.phase === 'done') {
              void speakCue(doneLine, { rate: 0.96, voiceURI: useSettings.getState().voiceURI });
            }
          }, 360);
        }
      }
      void engine.stop();
    } else {
      setIdx(idx + 1);
      idxRef.current = idx + 1;
      persist(list, idx + 1);
      beginStep(list[idx + 1], idx + 1);
    }
  }

  function stopToIdle(stopAudio = true) {
    clearPrepTimer();
    coachFinishedRef.current = false;
    setCoachSpeaking(false);
    if (phase === 'result') persist(steps, idx + 1);
    else if (phase === 'prep' || phase === 'listen' || phase === 'collect') persist(steps, idx);
    st.current.phase = 'idle';
    st.current.liveVerdict = null;
    st.current.streak = 0;
    st.current.missStreak = 0;
    setNoiseNote(null);
    if (noiseTimerRef.current !== null) {
      window.clearTimeout(noiseTimerRef.current);
      noiseTimerRef.current = null;
    }
    setLiveVerdict(null);
    setAdaptiveBanner(null);
    setReinforceNote(null);
    setPatternResults({});
    setShowCompleteModal(false);
    if (stopAudio) void engine.stop();
    metronome.stop();
    setMetRunning(false);
    setBeat(null);
    setPhase('idle');
  }

  useEffect(() => {
    if (rackOpen) {
      if (st.current.phase !== 'idle') stopToIdle(false);
    } else {
      setSetupAudioBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rackOpen]);

  const avg = scored.length ? scored.reduce((s, r) => s + r.score, 0) / scored.length : 0;
  const correct = scored.filter((r) => r.pass).length;
  const stringName = (p?: Position) => (p ? stringDisplayName(tuning, p.string) : '');

  spaceActionRef.current = () => {};
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (rackOpen || showCompleteModal || guideOpen || mistakeCoach || phase === 'coach') return;
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) {
        return;
      }
      e.preventDefault();
      spaceActionRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rackOpen, showCompleteModal, guideOpen, mistakeCoach, phase]);

  const activeLevel = (phase === 'idle' ? selected : level) ?? selected;
  const activeCoachDeck = activeLevel ? getLessonCoaching(activeLevel.id) : null;

  if (phase === 'primer') {
    return (
      <Primer
        levelId={activeLevel?.id ?? 'primer'}
        onDone={() => {
          scoredRef.current = [];
          setScored([]);
          setPassInfo({ rate: 1, passed: true, threshold: 0.5 });
          st.current.phase = 'done';
          setPhase('done');
          setShowCompleteModal(true);
        }}
      />
    );
  }

  if (phase === 'coach' && activeCoachDeck) {
    return (
      <LessonCoach
        deck={activeCoachDeck}
        onStartDrill={() => {
          settings.markLessonCoached(activeCoachDeck.levelId);
          st.current.phase = 'idle';
          setPhase('idle');
          if (activeLevel) void start(activeLevel, false, true);
        }}
        onExit={() => {
          st.current.phase = 'idle';
          setPhase('idle');
        }}
      />
    );
  }

  function handleStartNextLevel(nextLv: Level) {
    clearSession();
    setShowCompleteModal(false);
    st.current.phase = 'idle';
    setPhase('idle');
    setLevel(nextLv);
    settings.set({
      lastGroup: nextLv.group ?? 'lessons',
      selectedLevelId: nextLv.id,
    });
    void start(nextLv, true);
  }

  function handleReplayLevel() {
    clearSession();
    setShowCompleteModal(false);
    if (activeLevel) void start(activeLevel, true, true);
  }
  const selOpen = activeLevel ? free || isUnlocked(activeLevel, settings.progress, levels) : false;
  const lp = activeLevel ? settings.progress[activeLevel.id] : undefined;
  const focus = settings.stringFocus >= 0 && settings.stringFocus < tuning.strings.length ? settings.stringFocus : -1;
  const rawPreviewIdx = activeLevel?.stringIdx !== undefined ? activeLevel.stringIdx : focus;
  const previewString = rawPreviewIdx >= 0 && rawPreviewIdx < tuning.strings.length ? rawPreviewIdx : -1;
  const previewNote = previewString >= 0 ? tuning.stringNames[previewString] : '-';

  const isRunning = phase === 'prep' || phase === 'listen' || phase === 'collect' || phase === 'result';
  const isMicLive = phase === 'listen' || phase === 'collect';
  const isRes = phase === 'result' && !!result;
  const isDone = phase === 'done';

  spaceActionRef.current = () => {
    if (isRunning) {
      stopToIdle();
    } else if (phase === 'idle' && activeLevel && selOpen) {
      void start(activeLevel);
    }
  };

  // Check if there is a saved lesson/drill snapshot for the currently selected level & tuning
  const savedSnap = (() => {
    if (isRunning || isDone || !activeLevel) return null;
    const s = loadSession<FlatStep>();
    return s && s.levelId === activeLevel.id && s.tuningId === tuning.id && s.idx >= 0 && s.idx < s.steps.length
      ? s
      : null;
  })();

  const positions: Position[] = isRunning && step
    ? ((step.position && !step.anyString) || (step.position && !isRes)
        ? [step.position]
        : isRes
          ? positionsForPitchClass(step.pc, tuning)
          : [])
    : [];
  const showBoard = (phase === 'prep' || phase === 'listen' || phase === 'collect') && step?.position && (hint || step.kind === 'intro');
  const kindLabel: Record<StepKind, string> = { intro: 'NEW NOTE', block: 'REPEAT', mix: 'MIX', review: 'REVIEW', final: 'CHECK' };

  // Build fretboard markers:
  // - Idle: show active open string target in green
  // - Running: show target (green) + user's played note (green if hit, red if off-target)
  const sessionMarkers: FretMarker[] = [];
  if (!isRunning && !isDone) {
    if (previewString >= 0 && previewString < tuning.strings.length) {
      sessionMarkers.push({ string: previewString, fret: 0, midi: tuning.strings[previewString], kind: 'target' });
    }
  } else if (isRes && result && step) {
    const detMidi = result.detectedMidi !== null ? Math.round(result.detectedMidi) : null;
    if (result.pitchClassOk && result.octaveOk) {
      const exactMatches = detMidi !== null ? positions.filter((p) => p.midi === detMidi) : [];
      const hitList = exactMatches.length ? exactMatches : positions;
      hitList.forEach((p) => sessionMarkers.push({ ...p, kind: 'hit' }));
    } else {
      positions.forEach((p) => sessionMarkers.push({ ...p, kind: 'target' }));
      if (detMidi !== null) {
        let candidates: Position[] = [];
        tuning.strings.forEach((open, s) => {
          const f = detMidi - open;
          if (f >= 0 && f <= 12) candidates.push({ string: s, fret: f, midi: detMidi });
        });
        if (!candidates.length) {
          const detPc = ((detMidi % 12) + 12) % 12;
          candidates = positionsForPitchClass(detPc, tuning);
        }
        const nonSame = candidates.filter((c) => !positions.some((p) => p.string === c.string && p.fret === c.fret));
        const pool = nonSame.length ? nonSame : candidates;
        if (pool.length) {
          const prefStr = step.position?.string ?? (settings.stringFocus >= 0 ? settings.stringFocus : 0);
          pool.sort((a, b) => Math.abs(a.string - prefStr) - Math.abs(b.string - prefStr));
          const played = pool[0];
          if (!positions.some((p) => p.string === played.string && p.fret === played.fret)) {
            sessionMarkers.push({ ...played, kind: 'wrong' });
          }
        }
      }
    }
  } else if (showBoard) {
    positions.forEach((p) => sessionMarkers.push({ ...p, kind: 'target' }));
  }

  // CRT & instruction readout across Idle / Running / Done on the exact same console
  const activeTargetString = isRunning && step?.position
    ? (step.anyString && !showBoard ? undefined : step.position.string)
    : !isRunning && !isDone && previewString >= 0
      ? previewString
      : undefined;

  const isPatternStep = Boolean(step && !step.reinforced && (step.patternLen ?? 0) > 1);
  const patternGhostPositions: Position[] = (() => {
    if (!isRunning || isRes || !step?.position) return [];
    if (step.anyString && showBoard) {
      return positionsForPitchClass(step.pc, tuning).filter(
        (p) => !(p.string === step.position!.string && p.fret === step.position!.fret),
      );
    }
    if (!isPatternStep || step.kind !== 'intro') {
      return [];
    }
    const pLen = step.patternLen ?? 0;
    const pIdx = step.patternIdx ?? 0;
    const groupStart = idx - pIdx;
    if (pLen < 2 || groupStart < 0 || groupStart + pLen > steps.length) return [];
    const seen = new Set<string>();
    const out: Position[] = [];
    for (let i = groupStart; i < groupStart + pLen; i++) {
      const p = steps[i]?.position;
      if (!p) continue;
      if (p.string === step.position.string && p.fret === step.position.fret) continue;
      const key = `${p.string}:${p.fret}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
    return out;
  })();
  const isHiddenTheory = Boolean(step && !step.kind && step.prompt !== step.answer);
  const crtNote = isDone
    ? avg.toFixed(0)
    : isRunning && step
      ? (isRes
        ? step.answer
        : isPatternStep
          ? (step.degree ?? `${(step.patternIdx ?? 0) + 1}/${step.patternLen}`)
          : step.position && step.prompt !== step.answer && step.prompt.startsWith(step.answer)
            ? step.answer
            : step.prompt)
      : previewNote;
  const crtVerdict: '' | 'pass' | 'fail' = isRes
    ? (result!.pass ? 'pass' : 'fail')
    : phase === 'collect' && liveVerdict
      ? liveVerdict
      : '';
  const crtColor = crtVerdict === 'pass'
    ? '#5eff9a'
    : crtVerdict === 'fail'
      ? '#ff5a44'
      : isDone && passInfo?.passed === false
        ? '#ff5a44'
        : '#ffa63a';
  const targetOctNote = step?.position
    ? noteWithOctave(step.position.midi, settings.accidental)
    : step?.midi !== undefined
      ? noteWithOctave(step.midi, settings.accidental)
      : null;

  const crtCap = isDone
    ? 'AVG SCORE'
    : isRunning && step
      ? (isRes
        ? (step.position ? `${stringName(step.position)} STR · ${step.position.fret === 0 ? 'OPEN (0)' : `FRET ${step.position.fret}`}` : `${step.itemTitle.toUpperCase()} · ANSWER`)
        : isPatternStep
          ? `${step.itemTitle.toUpperCase()} · ${(step.patternIdx ?? 0) + 1}/${step.patternLen}`
          : (step.position
            ? (step.position.fret === 0
              ? `${stringName(step.position)} STR · OPEN (${isHiddenTheory ? 'TRY' : targetOctNote})`
              : step.position.fret === 12
                ? `${stringName(step.position)} STR · FRET 12 (${isHiddenTheory ? 'TRY' : targetOctNote})`
                : (step.kind === 'intro' || hint)
                  ? `${stringName(step.position)} STR · FRET ${step.position.fret}`
                  : `${stringName(step.position)} STR · ${isHiddenTheory ? 'RECALL' : targetOctNote}${step.kind ? ` · ${kindLabel[step.kind]}` : ''}`)
            : 'TARGET'))
      : (previewString >= 0 ? `${stringDisplayName(tuning, previewString)} STRING · READY` : 'ALL STRINGS · READY');

  type InstrTone = 'good' | 'bad' | 'neutral';
  type CueItem = { label: string; value: string; tone: 'neutral' | 'good' | 'accent'; long?: boolean };
  type PatternChipItem = { indexLabel: string; text: string; state: 'pass' | 'fail' | 'active' | 'pending' };
  const patternChips: PatternChipItem[] | undefined =
    isRunning && isPatternStep && step?.patternLen
      ? (() => {
          const pLen = step.patternLen;
          const pIdx = step.patternIdx ?? 0;
          const groupStart = idx - pIdx;
          if (groupStart < 0 || groupStart + pLen > steps.length) return undefined;
          return Array.from({ length: pLen }, (_, i) => {
            const sIdx = groupStart + i;
            const pStep = steps[sIdx];
            const outcome = patternResults[sIdx];
            const showAns = outcome !== undefined || (sIdx === idx && isRes);
            return {
              indexLabel: `${i + 1}/${pLen}`,
              text: showAns ? pStep.answer : (pStep.degree ?? `Note ${i + 1}`),
              state:
                outcome === true
                  ? ('pass' as const)
                  : outcome === false
                    ? ('fail' as const)
                    : sIdx === idx
                      ? ('active' as const)
                      : ('pending' as const),
            };
          });
        })()
      : undefined;
  const sessionPulse = isRunning ? (adaptiveBanner ?? reinforceNote ?? buildSessionPulse(scored)) : null;
  const instr: {
    cap: string;
    primary: string;
    tone: InstrTone;
    cues?: CueItem[];
    patternChips?: PatternChipItem[];
    detail?: string;
    coach?: LiveCoach;
    pulse?: { text: string; tone: InstrTone } | null;
    chips?: { text: string; tone: InstrTone }[];
  } = (() => {
    if (error) {
      return { cap: 'AUDIO ERROR', primary: error, tone: 'bad' };
    }
    if (isDone) {
      const doneDetail = `Final check ${Math.round((passInfo?.rate ?? 0) * 100)}% (need ${Math.round((passInfo?.threshold ?? PASS_RATE_TO_UNLOCK) * 100)}%) · ${correct}/${scored.length} passed · Avg ${avg.toFixed(0)}`;
      return {
        cap: 'SESSION SUMMARY',
        primary: passInfo?.passed ? '✓ Level Passed!' : 'Session Complete — Try Again',
        tone: passInfo?.passed ? 'good' : 'bad',
        detail: passInfo?.passed && level?.relaxedTiming && st.current.rhythmStage === 'focus'
          ? `Notes mastered! Replay with METRONOME ON to train click timing · ${doneDetail}`
          : doneDetail,
      };
    }
    if (isRunning && step) {
      if (isRes && result) {
        const posDesc = step.position
          ? `${stringName(step.position)} string, ${step.position.fret === 0 ? 'open (fret 0)' : `fret ${step.position.fret}`}`
          : '';
        if (step.kind === 'intro') {
          return {
            cap: 'COACH · PASS ✓',
            primary: `✓ ${step.answer} — ${posDesc || 'Guided example'}`,
            tone: 'good',
            coach: { good: ['Guided preview completed'], fix: [] },
          };
        }
        const heard = result.detectedMidi !== null
          ? noteWithOctave(Math.round(result.detectedMidi), settings.accidental)
          : null;
        const locLabel = step.position && !step.anyString
          ? `${stringName(step.position)} str, ${step.position.fret === 0 ? 'open (0)' : `fret ${step.position.fret}`}`
          : '';
        const primary = result.pass
          ? `✓ ${step.anyString ? `${step.answer}${step.degree ? ` · ${step.itemTitle} ${step.degree}` : ''}` : (targetOctNote ?? step.answer)}${locLabel ? ` · ${locLabel}` : ''}`
          : heard
            ? `Heard ${heard} → ${locLabel || (step.anyString ? step.answer : (targetOctNote ?? step.answer))}`
            : `Missed → ${locLabel || (step.anyString ? step.answer : (targetOctNote ?? step.answer))}`;
        const coach = buildLiveCoach(result, {
          targetMidi: step.anyString ? undefined : step.midi,
          targetStringName: step.anyString ? undefined : stringName(step.position),
          timeLimitMs: st.current.limitMs,
          hinted: st.current.hinted,
          beatOffsetMs: st.current.beatOff,
        });
        if (!coach.good.length && !coach.fix.length && result.pass) coach.good.push('Solid!');
        return {
          cap: result.pass ? 'COACH · PASS ✓' : 'COACH · FIX',
          primary,
          tone: result.pass ? 'good' : 'bad',
          coach,
          patternChips,
          pulse: reinforceNote,
        };
      }
      const formatChordDegree = (title: string, deg?: string): string => {
        if (!deg) return title;
        if (title.toLowerCase().endsWith(deg.toLowerCase())) return title;
        if (title.toLowerCase().endsWith('major') && deg === 'Major 3rd') return `${title} 3rd`;
        if (title.toLowerCase().endsWith('minor') && deg === 'Minor 3rd') return `${title} ♭3rd`;
        return `${title} ${deg}`;
      };
      const cues: CueItem[] = (() => {
        if (step.position) {
          const isOpen = step.position.fret === 0;
          const isFret12 = step.position.fret === 12;
          if (isPatternStep) {
            const pIdx = step.patternIdx ?? 0;
            const chordRole = formatChordDegree(step.itemTitle, step.degree);
            if (step.anyString) {
              if (step.kind === 'intro') {
                return [
                  { label: 'TARGET', value: chordRole, tone: 'good', long: chordRole.length > 5 },
                  { label: 'NOTE', value: step.answer, tone: 'good' },
                  { label: 'STRING', value: 'ANY STRING', tone: 'good' },
                ];
              }
              if (step.kind === 'mix') {
                return [
                  { label: 'TARGET', value: chordRole, tone: 'accent', long: chordRole.length > 5 },
                  {
                    label: pIdx === 0 ? 'NOTE' : 'BOX HINT',
                    value: pIdx === 0 ? step.answer : (step.shapeHint ?? 'FROM ROOT'),
                    tone: 'good',
                    long: pIdx > 0 && (step.shapeHint ?? '').length > 10,
                  },
                  { label: 'STRING', value: 'ANY STRING', tone: 'neutral' },
                ];
              }
              return [
                { label: 'TARGET', value: chordRole, tone: 'accent', long: chordRole.length > 5 },
                { label: 'STRING', value: 'ANY STRING', tone: 'neutral' },
                {
                  label: 'OCTAVE',
                  value: hint
                    ? `${stringName(step.position)} F${step.position.fret}`
                    : step.octaveAboveRoot
                      ? 'HIGHER OCTAVE'
                      : 'ANY OCTAVE',
                  tone: hint ? 'good' : 'neutral',
                },
              ];
            }
            const noteStrVal = `${targetOctNote ?? step.answer} · ${stringName(step.position)} STR`;
            if (step.kind === 'intro') {
              const secondVal =
                pIdx === 0
                  ? noteStrVal
                  : `${targetOctNote ?? step.answer} · ${step.shapeHint ?? `${stringName(step.position)} STR`}`;
              return [
                { label: 'TARGET', value: chordRole, tone: 'good', long: chordRole.length > 5 },
                { label: pIdx === 0 ? 'NOTE' : 'MOVE', value: secondVal, tone: 'good', long: true },
                {
                  label: 'POSITION',
                  value: isOpen ? 'OPEN (FRET 0)' : isFret12 ? 'FRET 12 (HIGH)' : `FRET ${step.position.fret}`,
                  tone: 'good',
                },
              ];
            }
            if (step.kind === 'mix') {
              if (pIdx === 0) {
                return [
                  { label: 'TARGET', value: chordRole, tone: 'accent', long: chordRole.length > 5 },
                  { label: 'NOTE', value: noteStrVal, tone: 'neutral', long: true },
                  {
                    label: 'POSITION',
                    value: isOpen
                      ? 'OPEN (FRET 0)'
                      : isFret12
                        ? 'FRET 12 (HIGH)'
                        : hint
                          ? `FRET ${step.position.fret}`
                          : 'FRETTED (1–11)',
                    tone: hint ? 'good' : 'neutral',
                  },
                ];
              }
              return [
                { label: 'TARGET', value: chordRole, tone: 'accent', long: chordRole.length > 5 },
                {
                  label: 'SHAPE',
                  value: step.shapeHint ?? `${stringName(step.position)} STRING`,
                  tone: 'good',
                  long: (step.shapeHint ?? '').length > 10,
                },
                {
                  label: 'POSITION',
                  value: hint
                    ? (isOpen ? 'OPEN (FRET 0)' : isFret12 ? 'FRET 12 (HIGH)' : `FRET ${step.position.fret}`)
                    : 'FROM ROOT',
                  tone: hint ? 'good' : 'neutral',
                },
              ];
            }
            if (pIdx === 0) {
              return [
                { label: 'TARGET', value: chordRole, tone: 'accent', long: chordRole.length > 5 },
                { label: 'NOTE', value: noteStrVal, tone: 'neutral', long: true },
                {
                  label: 'POSITION',
                  value: isOpen
                    ? 'OPEN (FRET 0)'
                    : isFret12
                      ? 'FRET 12 (HIGH)'
                      : hint
                        ? `FRET ${step.position.fret}`
                        : 'FRETTED (1–11)',
                  tone: hint ? 'good' : 'neutral',
                },
              ];
            }
            return [
              { label: 'TARGET', value: chordRole, tone: 'accent', long: chordRole.length > 5 },
              { label: 'STRING', value: `${stringName(step.position)} STRING`, tone: 'neutral' },
              {
                label: 'POSITION',
                value: hint
                  ? (isOpen ? 'OPEN (FRET 0)' : isFret12 ? 'FRET 12 (HIGH)' : `FRET ${step.position.fret}`)
                  : 'UNASSISTED RECALL',
                tone: hint ? 'good' : 'neutral',
              },
            ];
          }
          const posVal = isOpen
            ? 'OPEN (FRET 0)'
            : isFret12
              ? 'FRET 12 (HIGH)'
              : (step.kind === 'intro' || hint)
                ? `FRET ${step.position.fret}`
                : 'FRETTED (1–11)';
          const posTone: CueItem['tone'] = (step.kind === 'intro' || hint)
            ? 'good'
            : (isOpen || isFret12)
              ? 'accent'
              : 'neutral';
          return [
            { label: 'NOTE', value: targetOctNote ?? step.answer, tone: step.kind === 'intro' ? 'good' : 'neutral' },
            { label: 'STRING', value: `${stringName(step.position)} STRING`, tone: step.kind === 'intro' ? 'good' : 'neutral' },
            { label: 'POSITION', value: posVal, tone: posTone },
          ];
        }
        return [
          {
            label: isPatternStep ? 'PATTERN' : 'NOTE',
            value: isPatternStep ? step.itemTitle : step.prompt,
            tone: 'neutral',
            long: (isPatternStep ? step.itemTitle : step.prompt).length > 8,
          },
          {
            label: 'STRING',
            value: !isPatternStep && focus >= 0 ? `${stringDisplayName(tuning, focus)} STRING` : 'ANY STRING',
            tone: !isPatternStep && focus >= 0 ? 'accent' : 'neutral',
          },
          {
            label: isPatternStep ? 'STEP' : 'POSITION',
            value: isPatternStep ? `${(step.patternIdx ?? 0) + 1}/${step.patternLen} · ${step.degree ?? ''}` : `FRETS 0–${settings.maxFret || 12}`,
            tone: 'neutral',
          },
        ];
      })();

      if (phase === 'collect') {
        return {
          cap: 'HOLDING NOTE',
          primary: '',
          tone: 'neutral',
          cues,
          patternChips,
          detail: 'Keep the note ringing steadily…',
          pulse: sessionPulse,
        };
      }
      const isPrep = phase === 'prep';
      const hasCustomPrompt = step.prompt !== step.answer;
      const patternCapSuffix = isPatternStep && step.itemTitle ? step.itemTitle.toUpperCase() : null;
      if (step.kind === 'intro' && step.position) {
        const anyStrIntro = step.anyString
          ? `Play ${step.answer} anywhere · Green dot = easy box (${stringName(step.position)} str, fret ${step.position.fret})`
          : null;
        return {
          cap: patternCapSuffix
            ? `${isPrep ? 'GET READY' : 'PLAY THIS'} · ${patternCapSuffix} (GUIDE)`
            : isPrep ? 'GET READY · NEW NOTE' : 'PLAY THIS · NEW NOTE',
          primary: '',
          tone: 'good',
          cues,
          patternChips,
          detail: !isPrep && noiseNote
            ? noiseNote
            : anyStrIntro
              ? anyStrIntro
              : hasCustomPrompt
                ? `${step.prompt} · ${step.shapeHint ? `${step.shapeHint} · ` : ''}Follow green dot below`
                : isPrep
                  ? 'Get ready — follow green dot below'
                  : 'New note · Follow green dot below',
          pulse: sessionPulse,
        };
      }
      if (step.position) {
        const octRule = settings.strictOctave || step.strictOctave ? 'Exact octave' : 'Any octave';
        const modeTag = step.reinforced
          ? 'Missed earlier — nail it now'
          : step.kind === 'block'
            ? 'Repeat'
            : step.kind === 'final'
              ? 'Final check'
              : 'Recall';
        const anyStrDetail = step.anyString
          ? step.kind === 'mix'
            ? `Play ${step.flowInPattern ? 'Root → 3rd → 5th → Octave in order ' : ''}on any string · Optional box hint shown`
            : `Play ${step.flowInPattern ? 'all 4 notes in order ' : ''}on any string · Click SHOW NOTE for box dots`
          : null;
        const baseDetail = step.reinforced
          ? `Reinforcement review · ${hasCustomPrompt ? step.prompt : octRule}`
          : anyStrDetail
            ? anyStrDetail
            : hasCustomPrompt
              ? `${step.prompt} · ${modeTag}`
            : step.position.fret === 0
              ? `Open low octave · ${modeTag}`
              : step.position.fret === 12
                ? `12th-fret high octave · ${modeTag}`
                : hint
                  ? 'Green dot shown below'
                  : level?.relaxedTiming
                    ? 'Focus mode · No timer, speed tracked'
                    : `${octRule} · Click SHOW NOTE if stuck`;
        return {
          cap: isPrep
            ? (step.reinforced ? 'GET READY · REINFORCE' : patternCapSuffix ? `GET READY · ${patternCapSuffix}` : 'GET READY · MIC MUTED')
            : (step.reinforced ? 'REINFORCE · REVIEW' : patternCapSuffix ? `PLAY THIS · ${patternCapSuffix}${step.kind === 'mix' ? ' (SHAPE)' : ''}` : 'PLAY THIS'),
          primary: '',
          tone: 'neutral',
          cues,
          patternChips,
          detail: isPrep ? `Get ready (mic muted) · ${baseDetail}` : (noiseNote ?? baseDetail),
          pulse: sessionPulse,
        };
      }
      return {
        cap: isPrep
          ? (step.reinforced ? 'GET READY · REINFORCE' : patternCapSuffix ? `GET READY · ${patternCapSuffix}` : 'GET READY · MIC MUTED')
          : (step.reinforced ? 'REINFORCE · REVIEW' : patternCapSuffix ? `PLAY THIS · ${patternCapSuffix}` : 'PLAY THIS'),
        primary: '',
        tone: 'neutral',
        cues,
        patternChips,
        detail: !isPrep && noiseNote ? noiseNote : `${isPrep ? 'Get ready (mic muted) · ' : ''}${step.reinforced ? 'Missed earlier — nail it now · ' : ''}${timed ? `${settings.limitSec}s gate` : 'Untimed'} · ${isPatternStep ? 'Any string · Any octave' : settings.strictOctave ? 'Exact octave' : 'Any octave'}`,
        pulse: sessionPulse,
      };
    }
    if (savedSnap) {
      return {
        cap: 'PAUSED SESSION',
        primary: `Paused at Step ${savedSnap.idx + 1} of ${savedSnap.steps.length}`,
        tone: 'good',
        detail: `Press RESUME DRILL ▶ or Space to continue${activeLevel?.desc ? ` · ${activeLevel.desc}` : ''}`,
      };
    }
    if (!activeLevel) {
      return { cap: 'SESSION BRIEF', primary: 'Select a lesson or trial above', tone: 'neutral' };
    }
    if (!selOpen) {
      const reqLv = activeLevel.requires ? levels.find((l) => l.id === activeLevel.requires) : null;
      return {
        cap: 'LOCKED LEVEL',
        primary: reqLv ? `Pass "${reqLv.title}" in TRIALS to unlock` : 'Pass the previous Trial to unlock',
        tone: 'bad',
        detail: 'Or open CONTROLS and switch LEVELS to FREE',
      };
    }
    const briefPrefix = activeLevel.relaxedTiming
      ? (lp?.passed && settings.metronomeOn
        ? 'Notes mastered · Metronome active — play to the click · '
        : settings.metronomeOn
          ? 'Note-first mode · Click joins once notes are locked in (speed tracked) · '
          : 'Note-first mode · Untimed so you can focus, speed tracked · ')
      : (activeLevel.desc ? `${activeLevel.desc} · ` : '');
    const coachSuffix =
      activeCoachDeck && !settings.coachedLevels[`${settings.activeUserId}::${activeLevel.id}`]
        ? 'Includes visual & spoken pattern coaching first · '
        : '';
    return {
      cap: 'SESSION BRIEF',
      primary: activeLevel.kind === 'primer'
        ? (activeLevel.id === 'primer-intervals'
          ? 'Explore the intervals & scale pattern guide'
          : 'Read the 2-minute fretboard primer')
        : previewString >= 0
          ? `Play ${activeLevel.title} (${stringDisplayName(tuning, previewString)} string)`
          : `Play ${activeLevel.title}`,
      tone: 'neutral',
      detail: `${coachSuffix}${briefPrefix}Press ${activeLevel.kind === 'primer' ? 'OPEN PRIMER' : 'START DRILL'} ▶ to begin`,
    };
  })();

  const startBtnLabel = !selOpen
    ? 'LOCKED'
    : activeLevel?.kind === 'primer'
      ? 'OPEN PRIMER'
      : savedSnap
        ? 'RESUME DRILL'
        : 'START DRILL';

  return (
    <div className={`rack main-console ${rackOpen ? 'with-drawer' : ''}`}>
      <div
        className={`console-drawer-tray ${rackOpen ? 'open' : ''} ${traySettled ? 'settled' : ''}`}
        aria-hidden={!rackOpen}
      >
        <section className="module p-session console-drawer">
          <header className="metro-subhead">
            <span>SESSION</span>
            <div className="subhead-actions">
              <button
                type="button"
                className={`head-toggle voice-toggle-btn ${settings.speakNotes ? 'on' : ''}`}
                aria-pressed={settings.speakNotes}
                disabled={!speechSupported()}
                title={
                  speechSupported()
                    ? 'Speak the target note name aloud before each step (mic stays muted while speaking)'
                    : 'Speech synthesis is not supported in this browser'
                }
                onClick={() => {
                  const nextOn = !settings.speakNotes;
                  settings.set({ speakNotes: nextOn });
                  if (!nextOn) stopSpeech();
                  else if (!isRunning) void speakCue('Note A, open', { voiceURI: settings.voiceURI });
                }}
              >
                {settings.speakNotes ? 'VOICE ON' : 'VOICE OFF'}
              </button>
              <button
                type="button"
                className={`head-toggle voice-toggle-btn ${settings.sfxOn ? 'on' : ''}`}
                aria-pressed={settings.sfxOn}
                title="Toggle musical hit, miss, and milestone sound effects"
                onClick={() => {
                  const nextOn = !settings.sfxOn;
                  settings.set({ sfxOn: nextOn });
                  if (nextOn && !isRunning) playHit(false, settings.soundKit);
                }}
              >
                {settings.sfxOn ? 'SFX ON' : 'SFX OFF'}
              </button>
              <button
                type="button"
                className={`head-toggle room-gate-btn ${settings.roomGate === 'noisy' ? 'on' : ''}`}
                title={`${ROOM_GATES.find((g) => g.id === settings.roomGate)?.desc ?? ''} (click to cycle)`}
                onClick={() => {
                  const order: ('normal' | 'noisy' | 'quiet')[] = ['normal', 'noisy', 'quiet'];
                  const nextGate = order[(order.indexOf(settings.roomGate) + 1) % order.length];
                  settings.set({ roomGate: nextGate });
                }}
              >
                GATE {ROOM_GATES.find((g) => g.id === settings.roomGate)?.short ?? 'NORM'}
              </button>
              <button
                type="button"
                className="head-toggle voice-toggle-btn session-theme-btn on"
                aria-pressed={settings.theme === 'light'}
                aria-label={settings.theme === 'dark' ? 'Switch to light studio theme' : 'Switch to dark studio theme'}
                title={settings.theme === 'dark' ? 'Theme: Dark (click for Light)' : 'Theme: Light (click for Dark)'}
                tabIndex={rackOpen ? 0 : -1}
                data-session-theme
                onClick={() => settings.set({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
              >
                {settings.theme === 'dark' ? (
                  <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                    <path d="M20.2 14.4A8.2 8.2 0 0 1 9.6 3.8a8.5 8.5 0 1 0 10.6 10.6Z" fill="none" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                    <circle cx="12" cy="12" r="4.2" fill="none" />
                    <line x1="12" y1="2.2" x2="12" y2="4.8" />
                    <line x1="12" y1="19.2" x2="12" y2="21.8" />
                    <line x1="2.2" y1="12" x2="4.8" y2="12" />
                    <line x1="19.2" y1="12" x2="21.8" y2="12" />
                    <line x1="5.1" y1="5.1" x2="6.9" y2="6.9" />
                    <line x1="17.1" y1="17.1" x2="18.9" y2="18.9" />
                    <line x1="18.9" y1="5.1" x2="17.1" y2="6.9" />
                    <line x1="6.9" y1="17.1" x2="5.1" y2="18.9" />
                  </svg>
                )}
              </button>
            </div>
          </header>
          <div className="kgrid session">
            <KnobSelect label="MODE" value={timed} onChange={(v) => settings.set({ timed: v })}
              options={[{ value: false, label: 'Free' }, { value: true, label: 'Timed' }]} />
            <KnobNumber label="SEC / NOTE" value={settings.limitSec} min={2} max={10} step={1} onChange={(v) => settings.set({ limitSec: v })} format={(v) => `${v}`} />
            <KnobSelect label="STRING" value={settings.stringFocus >= tuning.strings.length ? -1 : settings.stringFocus} onChange={(v) => settings.set({ stringFocus: v })}
              options={[...tuning.stringNames.map((_, i) => ({ value: i, label: `${stringDisplayName(tuning, i)} STR` })), { value: -1, label: 'Any' }]} />
            <KnobSelect label="OCTAVE" value={settings.strictOctave} onChange={(v) => settings.set({ strictOctave: v })}
              options={[{ value: false, label: 'Loose' }, { value: true, label: 'Strict' }]} />
            <KnobSelect label="SCORING" value={settings.strictness} onChange={(v) => settings.set({ strictness: v })}
              options={[{ value: 'relaxed' as const, label: 'Relaxed' }, { value: 'normal' as const, label: 'Normal' }, { value: 'strict' as const, label: 'Strict' }]} />
            <KnobSelect label="AFTER" value={settings.autoAdvance} onChange={(v) => settings.set({ autoAdvance: v })}
              options={[{ value: true, label: 'Auto' }, { value: false, label: 'Manual' }]} />
            <KnobSelect label="LEVELS" value={free} onChange={setFree}
              options={[{ value: false, label: 'Guided' }, { value: true, label: 'Free' }]} />
            <KnobSelect label="FRETS" value={settings.maxFret || 12} onChange={(v) => settings.set({ maxFret: v })}
              options={[{ value: 5, label: '0–5' }, { value: 7, label: '0–7' }, { value: 9, label: '0–9' }, { value: 12, label: '0–12' }]} />
          </div>

          <div className="drawer-metro-bar">
            <header className="metro-subhead">
              <span>METRONOME</span>
              <div className="subhead-actions">
                <button
                  type="button"
                  className="head-toggle metro-sound-btn"
                  title={`Click timbre: ${MET_SOUNDS.find((m) => m.id === settings.metSound)?.label ?? 'Woodblock'} — click to cycle`}
                  onClick={() => {
                    const idxCur = MET_SOUNDS.findIndex((m) => m.id === settings.metSound);
                    const nextSound = MET_SOUNDS[(idxCur + 1) % MET_SOUNDS.length].id;
                    settings.set({ metSound: nextSound });
                    metronome.setSound(nextSound);
                    if (!isRunning) metronome.preview(nextSound, settings.metVolume);
                  }}
                >
                  {MET_SOUNDS.find((m) => m.id === settings.metSound)?.short ?? 'WOOD'}
                </button>
                <button
                  type="button"
                  className={`head-toggle metro-sync-btn ${syncStatus && !syncStatus.startsWith('SAVED') && syncStatus !== 'NO PLUCKS' ? 'syncing' : ''}`}
                  disabled={isRunning}
                  title="Measure and compensate your audio latency against 4 clicks"
                  onClick={() => void toggleBeatSync()}
                >
                  {syncStatus ?? `SYNC ${settings.beatOffsetMs >= 0 ? '+' : ''}${settings.beatOffsetMs}ms`}
                </button>
              </div>
            </header>

            <div className="kgrid session metro-grid-2row">
              <Toggle
                label="POWER"
                on={settings.metronomeOn}
                onLabel="ON"
                offLabel="OFF"
                led
                onChange={(v) => {
                  settings.set({ metronomeOn: v });
                  if (isRunning) {
                    if (v) {
                      metronome.start(settings.bpm, settings.metVolume, 4, settings.metSound);
                      setMetRunning(true);
                    } else {
                      metronome.stop();
                      setMetRunning(false);
                      setBeat(null);
                    }
                  }
                }}
              />

              <div className="kunit test-unit">
                <div className="kunit-left">
                  <span className="kunit-label">AUDITION</span>
                  <div
                    className="kunit-screen"
                    onClick={() => {
                      if (metronome.running) {
                        metronome.stop();
                        setMetRunning(false);
                        setBeat(null);
                      } else {
                        metronome.start(settings.bpm, settings.metVolume, 4, settings.metSound);
                        setMetRunning(true);
                      }
                    }}
                    title="Test click"
                  >
                    {metRunning ? 'ACTIVE' : 'TEST'}
                  </div>
                </div>
                <div className="metro-test-actuator">
                  <button
                    className="round-push"
                    aria-label="Test click"
                    title="Test click"
                    onClick={() => {
                      if (metronome.running) {
                        metronome.stop();
                        setMetRunning(false);
                        setBeat(null);
                      } else {
                        metronome.start(settings.bpm, settings.metVolume, 4, settings.metSound);
                        setMetRunning(true);
                      }
                    }}
                  />
                  <i className={`lamp ${beat && metRunning ? 'flash' : ''}`} key={beat?.seq ?? 0} />
                </div>
              </div>

              <div className="kunit tempo-unit">
                <div className="kunit-left">
                  <span className="kunit-label">TEMPO</span>
                  <div className="metro-bpm-ctrl full">
                    <button className="sq-step" aria-label="Slower" onClick={() => { const b = Math.max(30, settings.bpm - 5); settings.set({ bpm: b }); metronome.setBpm(b); }}>−</button>
                    <div className="kunit-screen bpm-box full">{settings.bpm} <small>BPM</small></div>
                    <button className="sq-step" aria-label="Faster" onClick={() => { const b = Math.min(240, settings.bpm + 5); settings.set({ bpm: b }); metronome.setBpm(b); }}>+</button>
                  </div>
                </div>
              </div>

              <KnobNumber
                label="VOLUME"
                value={settings.metVolume}
                min={0.1}
                max={1}
                step={0.1}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(v) => { settings.set({ metVolume: v }); metronome.setVolume(v); }}
              />
            </div>
          </div>
        </section>
      </div>

      {rackOpen ? (
        <Tuner embedded paused={syncStatus !== null || setupAudioBusy} />
      ) : (
      <section className="module p-live-console">
        <header className="live-head">
          <div className="live-head-l">
            {isRunning ? (
              <>
                <span className="live-title">
                  {activeLevel ? activeLevel.title.toUpperCase() : 'FRETOMIZE STAGE'}
                </span>
                <span className="step-pill">
                  STEP {String(idx + 1).padStart(2, '0')}/{String(steps.length).padStart(2, '0')}
                </span>
              </>
            ) : (
              <>
                <div className="drawer-program-bar stage-program-bar">
                  <TopLevelBar recommendation={practiceRec} />
                </div>
                {savedSnap && (
                  <span className="step-pill">
                    STEP {String(savedSnap.idx + 1).padStart(2, '0')}/{String(savedSnap.steps.length).padStart(2, '0')}
                  </span>
                )}
              </>
            )}
          </div>
          <div className="live-head-r">
            {(isRunning || isDone || !savedSnap) && (
              <span className="status">
                <i className={`dot ${isRunning ? phase : isDone ? 'result' : ''}`} />
                {phase === 'prep' ? 'GET READY' : phase === 'listen' ? 'LISTENING' : phase === 'collect' ? 'HOLDING' : phase === 'result' ? 'MIC OFF' : isDone ? 'COMPLETE' : 'STANDBY'}
              </span>
            )}
            {isRunning ? (
              <div className="head-actions">
                <button
                  className="head-key neutral"
                  disabled={!((phase === 'prep' || phase === 'listen') && step?.position && step.kind !== 'intro' && !hint)}
                  onClick={() => { st.current.hinted = true; setHint(true); }}
                >
                  {hint ? 'SHOWN' : 'SHOW NOTE'}
                </button>
                <button
                  className={`head-key amber ${isRes && settings.autoAdvance && !coachSpeaking ? 'auto' : ''}`}
                  style={isRes && !coachSpeaking ? ({ '--ms': `${resultMs}ms` } as CSSProperties) : undefined}
                  disabled={!isRes}
                  onClick={next}
                >
                  {idx + 1 >= steps.length ? 'FINISH ▶' : 'NEXT ▶'}
                </button>
                <button className="master-key pause" title="Pause session (Space)" onClick={() => stopToIdle()}>PAUSE ❚❚</button>
              </div>
            ) : isDone ? (
              <div className="head-actions">
                <button className="head-key neutral" onClick={() => setShowCompleteModal(true)}>SUMMARY</button>
                <button className="head-key neutral" onClick={() => { clearSession(); setShowCompleteModal(false); setPhase('idle'); }}>STANDBY ■</button>
                <button className="master-key start" onClick={handleReplayLevel}>
                  START DRILL ▶
                </button>
              </div>
            ) : (
              <div className="head-actions">
                {selOpen && activeCoachDeck && (
                  <button
                    type="button"
                    className="head-key neutral"
                    title="Open visual & spoken pattern coaching lesson"
                    onClick={() => {
                      if (activeLevel) {
                        setLevel(activeLevel);
                        st.current.phase = 'coach';
                        setPhase('coach');
                      }
                    }}
                  >
                    COACH 🎙
                  </button>
                )}
                {savedSnap && selOpen && (
                  <button
                    type="button"
                    className="head-key neutral icon-only"
                    aria-label="Restart from step 1"
                    title="Restart from step 1"
                    onClick={() => { clearSession(); if (activeLevel) void start(activeLevel, true, true); }}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                      <polyline points="3 3 3 8 8 8" />
                    </svg>
                  </button>
                )}
                <button
                  className={`master-key ${savedSnap ? 'resume' : 'start'}`}
                  title={savedSnap ? 'Resume session (Space)' : 'Start drill (Space)'}
                  disabled={!activeLevel || !selOpen}
                  onClick={() => activeLevel && void start(activeLevel)}
                >
                  {!selOpen ? 'LOCKED 🔒' : `${startBtnLabel} ▶`}
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="live-deck">
          <div className="live-left">
            <div className={`crt hero with-meters ${isMicLive ? 'mic-live' : 'mic-dim'} ${crtVerdict}`}>
              <div className="crt-glass">
                <div className="crt-top-bar">
                  <div className="crt-cap">{crtCap}</div>
                  <span
                    key={beat?.seq ?? 0}
                    className={`crt-metro-led ${beat && metRunning ? (beat.accent ? 'flash accent' : 'flash') : ''}`}
                    title={`Metronome ${settings.metronomeOn || metRunning ? `${settings.bpm} BPM` : 'OFF'}`}
                    aria-hidden="true"
                  />
                </div>
                <div className="crt-note-slot">
                  {/^[A-G](#|b)?$/.test(crtNote) || /^\d+$/.test(crtNote) || crtNote === '-' ? (
                    <SevenSeg text={crtNote} color={crtColor} />
                  ) : (
                    <span
                      className={`crt-text ${
                        crtNote.length <= 4 ? 'sz-short' : crtNote.length <= 7 ? 'sz-med' : 'sz-long'
                      }`}
                    >
                      {crtNote}
                    </span>
                  )}
                </div>
                <LedRows
                  segments={14}
                  items={[
                    { label: 'PITCH', value: isRes ? result!.pitch / 100 : 0 },
                    { label: 'TIMING', value: isRes ? result!.timing / 100 : 0 },
                    { label: 'CLEAN', value: isRes ? result!.cleanliness / 100 : 0 },
                  ]}
                />
              </div>
            </div>
          </div>

          <div className="live-right">
            <div className="telemetry-row big-tele">
              <div className={`tele-screen ${isRes ? (result!.pass ? 'pass' : 'fail') : ''}`}>
                <span className="tele-cap">SCORE</span>
                <div className="tele-val">
                  <SevenSeg
                    text={isRes ? String(Math.round(result!.score)) : isDone ? `${correct}/${scored.length}` : '--'}
                    color={isRes && !result!.pass ? '#ff5a44' : '#ffa63a'}
                  />
                </div>
              </div>
              <div className="tele-screen">
                <span className="tele-cap">TIME</span>
                <div className="tele-val mono">{isRes ? `${(result!.reactionMs / 1000).toFixed(2)}s` : '--.--s'}</div>
              </div>
              <div className={`tele-screen ${isRes ? (result!.pass ? 'pass' : 'fail') : isDone && passInfo ? (passInfo.passed ? 'pass' : 'fail') : ''}`}>
                <span className="tele-cap">VERDICT</span>
                <div className={`tele-val mono ${isRes ? (result!.pass ? 'ok' : 'bad') : isDone && passInfo ? (passInfo.passed ? 'ok' : 'bad') : ''}`}>
                  {isRes ? (result!.pass ? 'PASS ✓' : 'MISS ✗') : isDone ? (passInfo?.passed ? 'PASSED' : 'RETRY') : phase === 'collect' ? 'HOLD' : phase === 'prep' ? 'WAIT' : isRunning ? 'PLAY' : savedSnap ? 'SAVED' : 'READY'}
                </div>
              </div>
            </div>

            <div className="live-lower-row">
              <div className="notes-bay hero-notes" aria-live="polite">
                <span className="tele-cap">{instr.cap}</span>
                <div className="notes-bay-body">
                  {instr.primary && <div className={`instr-primary ${instr.tone}`}>{instr.primary}</div>}
                  {instr.cues && (
                    <div className="cue-grid">
                      {instr.cues.map((c) => (
                        <div key={c.label} className={`cue-tile ${c.tone} cue-${c.label.toLowerCase()}`}>
                          <span className="cue-lbl">{c.label}</span>
                          <span className={`cue-val ${c.long ? 'long' : ''}`}>{c.value}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {instr.patternChips && (
                    <div className="pattern-pills" aria-label="Pattern step progress">
                      {instr.patternChips.map((chip) => (
                        <span key={chip.indexLabel} className={`pattern-pill st-${chip.state}`}>
                          <small>{chip.indexLabel}</small>
                          <b>{chip.state === 'pass' ? `✓ ${chip.text}` : chip.state === 'fail' ? `✗ ${chip.text}` : chip.text}</b>
                        </span>
                      ))}
                    </div>
                  )}
                  {instr.detail && <div className="instr-detail" title={instr.detail}>{instr.detail}</div>}
                  {instr.pulse && <div className={`coach-pulse ${instr.pulse.tone}`}>{instr.pulse.text}</div>}
                  {instr.coach && (instr.coach.good.length > 0 || instr.coach.fix.length > 0) && (
                    <div className="coach-rows">
                      {instr.coach.good.length > 0 && (
                        <div className="coach-row good">
                          <span className="coach-tag good">✓ GOOD</span>
                          <span className="coach-text good">{instr.coach.good.join(' · ')}</span>
                        </div>
                      )}
                      {instr.coach.fix.length > 0 && (
                        <div className="coach-row fix">
                          <span className="coach-tag fix">! FIX</span>
                          <span className="coach-text fix">{instr.coach.fix.join(' · ')}</span>
                        </div>
                      )}
                    </div>
                  )}
                  {instr.chips && (
                    <div className="instr-chips">
                      {instr.chips.map((c, i) => (
                        <span key={i} className={`chip ${c.tone}`}>{c.text}</span>
                      ))}
                    </div>
                  )}
                </div>
                {!isRunning && !isDone && (() => {
                  const recGroup = practiceRec.recommendedGroup;
                  const recLv = practiceRec.targetLevel;
                  const onTrack = recLv.id === activeLevel?.id;
                  return (
                    <div className="drawer-plan-pill brief-plan-pill" data-testid="drawer-plan-pill">
                      <span className={`dp-badge mode-${recGroup}`}>
                        COACH · {recGroup.toUpperCase()}
                      </span>
                      {onTrack ? (
                        <button
                          type="button"
                          className="dp-jump"
                          title={practiceRec.reason}
                          onClick={() => setGuideOpen(true)}
                        >
                          ✓ ON TRACK · {practiceRec.headline}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="dp-jump"
                          title={practiceRec.reason}
                          onClick={() => settings.set({ lastGroup: recGroup, selectedLevelId: recLv.id })}
                        >
                          {recLv.title} ▶
                        </button>
                      )}
                      <button
                        type="button"
                        className="dp-guide-btn"
                        title="When to use Lessons vs Trials vs Clinic"
                        onClick={() => setGuideOpen(true)}
                      >
                        WHEN TO USE ?
                      </button>
                      {onOpenPlacement && (
                        <button
                          type="button"
                          className="dp-retake"
                          title="Retake 2-minute placement skill check"
                          onClick={() => onOpenPlacement()}
                        >
                          ↻
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>

        <div className="stage-timer">
          <span className="klabel">{timed && step?.kind !== 'intro' ? 'GATE TIME' : 'FREE GATE'}</span>
          <LedBar value={isMicLive ? (timed && step?.kind !== 'intro' ? (phase === 'listen' ? remaining : 0) : (phase === 'listen' ? 1 : 0)) : 0} segments={30} />
        </div>
      </section>
      )}

      {rackOpen ? (
        <div className="strip setup-strip">
          <Settings onOpenPlacement={onOpenPlacement} onAudioBusyChange={setSetupAudioBusy} />
        </div>
      ) : (
        <div className="strip session-strip">
          <Fretboard
            tuning={tuning}
            highlight={patternGhostPositions}
            colorAt={patternGhostPositions.length ? () => 'rgba(255, 184, 77, 0.34)' : undefined}
            labels={patternGhostPositions.length > 0}
            markers={sessionMarkers}
            accidental={settings.accidental}
            activeString={activeTargetString}
            animKey={isRunning ? `${idx}-${phase}` : undefined}
            wide
          />
        </div>
      )}

      {mistakeCoach && (
        <MistakeCoachModal
          target={mistakeCoach}
          tuning={tuning}
          accidental={settings.accidental}
          a4={settings.a4}
          noiseFloor={settings.noiseFloor}
          roomGate={settings.roomGate}
          sfxOn={settings.sfxOn}
          soundKit={settings.soundKit}
          onClose={() => {
            resetMistakeKey(st.current.mistakes, mistakeCoach.key);
            mistakeModalOpenRef.current = false;
            setMistakeCoach(null);
            const curStep = stepsRef.current[idxRef.current];
            if (curStep) {
              beginStep(curStep, idxRef.current);
            }
          }}
        />
      )}

      {guideOpen && (
        <PracticeGuideModal
          recommendation={practiceRec}
          currentLevelId={activeLevel?.id}
          onSelect={(g, id) => {
            setGuideOpen(false);
            settings.set({ lastGroup: g, selectedLevelId: id });
          }}
          onClose={() => setGuideOpen(false)}
        />
      )}

      {isDone && showCompleteModal && activeLevel && passInfo && (
        <LevelCompleteModal
          level={activeLevel}
          tuning={tuning}
          scored={scored}
          passInfo={passInfo}
          nextRec={resolveNextLevel(activeLevel, levels, settings.progress, free)}
          relaxedMetronomeTip={Boolean(
            passInfo.passed && activeLevel.relaxedTiming && st.current.rhythmStage === 'focus',
          )}
          onStartNext={handleStartNextLevel}
          onReplay={handleReplayLevel}
          onClose={() => setShowCompleteModal(false)}
        />
      )}
    </div>
  );
}
