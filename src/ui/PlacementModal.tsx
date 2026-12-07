import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { engine } from '../audio/engine';
import { OnsetDetector } from '../audio/onset';
import { classifyRoomNoise, onsetRatioForGate } from '../audio/roomFilter';
import { playHit, playLevelComplete, playMiss } from '../audio/sfx';
import { stopSpeech } from '../audio/speech';
import { cellKey, newCell, reviewCell, type Cell } from '../drill/cells';
import { getLevels } from '../drill/levels';
import {
  buildPlacementPlan,
  buildStageProbes,
  createPlacementStepper,
  nextPlacementStep,
  STAGE_LABELS,
  type ComfortLevel,
  type PlacementAnswer,
  type PlacementPlan,
  type PlacementPrompt,
  type PlacementStage,
  type PlacementStepperState,
} from '../drill/placement';
import { scoreAttempt, type ScoreFrame } from '../drill/scoring';
import { newCard, reviewCard, type Card } from '../drill/srs';
import { getTuning, midiRangeOf, TUNINGS } from '../music/fretboard';
import { noteName } from '../music/notes';
import { db, loadCards, loadCells } from '../store/db';
import { onsetMinLevel, useSettings } from '../store/settings';
import { LedBar } from './Leds';

interface Props {
  mode: 'welcome' | 'start';
  onClose: () => void;
  onLaunchPlan: (group: 'lessons' | 'trials' | 'clinic', levelId: string) => void;
  onOpenMap: () => void;
}

type Screen = 'welcome' | 'testing' | 'result';

const COMFORT_OPTIONS: { id: ComfortLevel; label: string; sub: string }[] = [
  { id: 'beginner', label: 'New to Neck', sub: 'Start with Stage 1 naturals' },
  { id: 'low-frets', label: 'Know Frets 0–5', sub: 'Check Stage 1, push up neck' },
  { id: 'intermediate', label: 'Mid-Neck Player', sub: 'Jump in at Stage 2 shapes' },
  { id: 'advanced', label: 'Theory & Chords', sub: 'Jump in at Stage 3 accidentals' },
];

const COLLECT_MS = 560;
const GUITAR_COLLECT_MS = 500;

export function PlacementModal({ mode, onClose, onLaunchPlan, onOpenMap }: Props) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const allLevels = getLevels(tuning.strings.length);

  const [screen, setScreen] = useState<Screen>('welcome');
  const [comfort, setComfort] = useState<ComfortLevel>('beginner');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [curPrompt, setCurPrompt] = useState<PlacementPrompt | null>(null);
  const [stepperSnap, setStepperSnap] = useState<PlacementStepperState | null>(null);
  const [testPhase, setTestPhase] = useState<'listen' | 'collect' | 'feedback'>('listen');
  const [feedback, setFeedback] = useState<{ pass: boolean; text: string } | null>(null);
  const [remaining, setRemaining] = useState(1);
  const [rms, setRms] = useState(0);
  const [noiseNote, setNoiseNote] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlacementPlan | null>(null);

  const stRef = useRef<{
    active: boolean;
    phase: 'listen' | 'collect' | 'feedback' | 'done';
    promptT: number;
    onsetT: number;
    frames: ScoreFrame[];
    peak: number;
    valley: number;
    extra: number;
    onset: OnsetDetector;
    prompt: PlacementPrompt | null;
    stepper: PlacementStepperState | null;
    stageQueue: PlacementPrompt[];
    cards: Record<number, Card>;
    cells: Record<string, Cell>;
  }>({
    active: false,
    phase: 'done',
    promptT: 0,
    onsetT: 0,
    frames: [],
    peak: 0,
    valley: 0,
    extra: 0,
    onset: new OnsetDetector(),
    prompt: null,
    stepper: null,
    stageQueue: [],
    cards: {},
    cells: {},
  });
  const timerRef = useRef<number | null>(null);

  function clearTimer() {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function handleDismiss() {
    clearTimer();
    stRef.current.active = false;
    stRef.current.phase = 'done';
    stopSpeech();
    void engine.stop();
    if (mode === 'welcome' && !useSettings.getState().placement) {
      useSettings.getState().dismissPlacement();
    }
    onClose();
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && screen !== 'testing') {
        e.preventDefault();
        handleDismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  useEffect(() => {
    return () => {
      clearTimer();
      stRef.current.active = false;
      stRef.current.phase = 'done';
      void engine.stop();
    };
  }, []);

  function openPrompt(p: PlacementPrompt, nextStepper: PlacementStepperState) {
    const r = stRef.current;
    r.prompt = p;
    r.stepper = nextStepper;
    r.frames = [];
    r.peak = 0;
    r.valley = 0;
    r.extra = 0;
    r.onset.reset();
    r.promptT = performance.now();
    r.phase = 'listen';
    setCurPrompt(p);
    setStepperSnap(nextStepper);
    setFeedback(null);
    setNoiseNote(null);
    setRemaining(1);
    setTestPhase('listen');
  }

  function recordTelemetry(ans: PlacementAnswer) {
    const cfg = useSettings.getState();
    const r = stRef.current;
    const p = ans.prompt;
    const clean = ans.pass && !ans.skipped;
    const pc = p.targetPc;
    const updatedCard = reviewCard(r.cards[pc] ?? newCard(pc), ans.score, clean, ans.reactionMs);
    r.cards[pc] = updatedCard;
    void db.cards.put(updatedCard);
    if (p.position) {
      const key = cellKey(cfg.tuningId, p.position.string, p.position.fret);
      const cell = reviewCell(
        r.cells[key] ?? newCell(cfg.tuningId, p.position.string, p.position.fret, p.position.midi),
        ans.score,
        clean,
        ans.reactionMs,
      );
      r.cells[key] = cell;
      void db.cells.put(cell);
    }
    void db.attempts.add({
      ts: Date.now(),
      targetPc: pc,
      tuningId: cfg.tuningId,
      string: p.position?.string,
      fret: p.position?.fret,
      levelId: 'placement',
      detectedMidi: ans.detectedMidi,
      centsErr: ans.centsErr,
      reactionMs: ans.reactionMs,
      cleanliness: clean ? 100 : 0,
      score: ans.score,
      pass: clean,
      hinted: ans.skipped,
    });
  }

  function completeAnswer(ans: PlacementAnswer) {
    const r = stRef.current;
    if (!r.active || !r.stepper) return;
    const cfg = useSettings.getState();
    const activeTuning = getTuning(cfg.tuningId);
    r.phase = 'feedback';
    setTestPhase('feedback');
    recordTelemetry(ans);

    if (!ans.skipped && cfg.sfxOn) {
      if (ans.pass) playHit(ans.score >= 95, cfg.soundKit);
      else playMiss(cfg.soundKit);
    }

    const heardTxt =
      ans.detectedMidi !== null ? noteName(ans.detectedMidi, cfg.accidental) : null;
    setFeedback({
      pass: ans.pass && !ans.skipped,
      text: ans.skipped
        ? 'Skipped — moving on'
        : ans.pass
          ? `Nice! ${ans.prompt.answerLabel} (${(ans.reactionMs / 1000).toFixed(2)}s)`
          : heardTxt
            ? `Heard ${heardTxt} — needed ${ans.prompt.answerLabel}`
            : `Time up — target was ${ans.prompt.answerLabel}`,
    });

    const prevStage = r.stepper.currentStage;
    const nextSt = nextPlacementStep(r.stepper, ans);
    r.stepper = nextSt;
    setStepperSnap(nextSt);

    clearTimer();
    timerRef.current = window.setTimeout(() => {
      if (!stRef.current.active) return;
      if (nextSt.done) {
        r.phase = 'done';
        r.active = false;
        void engine.stop();
        const built = buildPlacementPlan(nextSt.allAnswers, cfg.tuningId, activeTuning);
        cfg.applyPlacement(built);
        setPlan(built);
        setScreen('result');
        if (cfg.sfxOn) playLevelComplete(built.highestPassedStage > 0, cfg.soundKit);
        return;
      }
      if (nextSt.currentStage !== prevStage) {
        r.stageQueue = buildStageProbes(nextSt.currentStage, activeTuning, cfg.accidental);
      }
      const nextPrompt = r.stageQueue[nextSt.promptIndex];
      if (!nextPrompt) {
        r.phase = 'done';
        r.active = false;
        void engine.stop();
        const built = buildPlacementPlan(nextSt.allAnswers, cfg.tuningId, activeTuning);
        cfg.applyPlacement(built);
        setPlan(built);
        setScreen('result');
        return;
      }
      openPrompt(nextPrompt, nextSt);
    }, 520);
  }

  function finishCollect(onsetT: number | null) {
    const r = stRef.current;
    const p = r.prompt;
    if (!r.active || !p || r.phase === 'feedback' || r.phase === 'done') return;
    const cfg = useSettings.getState();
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
        targetMidi: p.targetMidi,
      });
      const timeLeft = performance.now() - r.promptT < p.timeLimitMs - 400;
      if (noiseCheck.reject && timeLeft) {
        r.frames = [];
        r.peak = 0;
        r.valley = 0;
        r.extra = 0;
        r.phase = 'listen';
        setTestPhase('listen');
        if (noiseCheck.reason === 'speech' || noiseCheck.reason === 'low-clarity') {
          setNoiseNote('Ignored background voice — still listening');
        }
        return;
      }
    }

    const res = scoreAttempt({
      frames: r.frames,
      onsetT: onsetT ?? r.promptT + p.timeLimitMs,
      promptT: r.promptT + cfg.latencyMs,
      timeLimitMs: p.timeLimitMs,
      targetPc: p.targetPc,
      targetMidi: p.targetMidi,
      strictOctave: p.targetMidi !== undefined ? cfg.strictOctave : false,
      strictness: 'normal',
      a4: cfg.a4,
      midiRange,
      extraOnsets: r.extra,
    });

    completeAnswer({
      prompt: p,
      pass: res.pass,
      skipped: false,
      reactionMs: onsetT !== null ? Math.max(0, res.reactionMs) : p.timeLimitMs,
      score: res.score,
      centsErr: res.centsErr,
      detectedMidi: res.detectedMidi,
    });
  }

  useEffect(() => {
    if (screen !== 'testing') return;
    return engine.subscribe((f) => {
      const r = stRef.current;
      if (!r.active) return;
      setRms(f.rms);
      if (r.phase === 'feedback' || r.phase === 'done') {
        r.onset.track(f);
        return;
      }
      if (r.phase === 'listen') {
        if (r.onset.push(f)) {
          r.onsetT = f.t;
          r.frames = [f];
          r.peak = f.rms;
          r.valley = f.rms;
          r.phase = 'collect';
          setTestPhase('collect');
        } else if (r.prompt) {
          const rem = 1 - (f.t - r.promptT) / r.prompt.timeLimitMs;
          setRemaining(Math.max(0, rem));
          if (rem <= 0) finishCollect(null);
        }
      } else if (r.phase === 'collect') {
        r.frames.push(f);
        if (f.rms >= r.peak) {
          r.peak = f.rms;
          r.valley = f.rms;
        } else {
          r.valley = Math.min(r.valley, f.rms);
        }
        if (r.onset.push(f) && f.t - r.onsetT < 450 && r.valley < r.peak * 0.45 && f.rms > r.valley * 1.75) {
          r.extra++;
        }
        const cfg = useSettings.getState();
        const collectMs = getTuning(cfg.tuningId).category === 'guitar' ? GUITAR_COLLECT_MS : COLLECT_MS;
        if (f.t - r.onsetT >= collectMs) {
          finishCollect(r.onsetT);
        }
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  async function startTest(chosenComfort = comfort) {
    if (starting) return;
    setStarting(true);
    setError(null);
    stopSpeech();
    const cfg = useSettings.getState();
    const activeTuning = getTuning(cfg.tuningId);
    try {
      const [cards, cells] = await Promise.all([loadCards(), loadCells(activeTuning.id)]);
      await engine.start(cfg.deviceId || undefined, activeTuning.category);
      const r = stRef.current;
      r.cards = cards;
      r.cells = cells;
      r.onset = new OnsetDetector(
        onsetMinLevel(cfg.noiseFloor, activeTuning.category, cfg.roomGate),
        onsetRatioForGate(cfg.roomGate),
      );
      const st0 = createPlacementStepper(chosenComfort);
      const q0 = buildStageProbes(st0.currentStage, activeTuning, cfg.accidental);
      r.stageQueue = q0;
      r.active = true;
      setScreen('testing');
      openPrompt(q0[0], st0);
    } catch (e) {
      setError((e as Error).message || 'Could not access microphone / audio input.');
      void engine.stop();
    } finally {
      setStarting(false);
    }
  }

  function skipCurrentPrompt() {
    const r = stRef.current;
    if (!r.active || !r.prompt || (r.phase !== 'listen' && r.phase !== 'collect')) return;
    completeAnswer({
      prompt: r.prompt,
      pass: false,
      skipped: true,
      reactionMs: Math.max(0, Math.round(performance.now() - r.promptT)),
      score: 0,
      centsErr: null,
      detectedMidi: null,
    });
  }

  const levelTitle = (id: string) => allLevels.find((l) => l.id === id)?.title ?? id;

  return createPortal(
    <div
      className="placement-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && screen !== 'testing') handleDismiss();
      }}
    >
      <section
        className="module placement-modal"
        data-testid="placement-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="placement-title"
      >
        <header className="pm-head">
          <div className="pm-head-l">
            <span className="pm-badge">SKILL CHECK</span>
            <h2 id="placement-title" className="pm-title">
              {screen === 'welcome'
                ? 'PERSONALIZE YOUR FRETBOARD PLAN'
                : screen === 'testing'
                  ? 'LIVE INSTRUMENT PLACEMENT'
                  : 'YOUR PLACEMENT & CUSTOM PLAN'}
            </h2>
          </div>
          {screen !== 'testing' && (
            <button type="button" className="nm-close" aria-label="Close skill check" onClick={handleDismiss}>
              ✕
            </button>
          )}
        </header>

        {screen === 'welcome' && (
          <div className="pm-body">
            <p className="pm-lead">
              Play along with your bass or guitar for ~2 minutes to pinpoint which fretboard stages you already know,
              seed your neck map, and build a targeted training plan.
            </p>

            <div className="pm-setup-grid">
              <label className="pm-field">
                <span className="kunit-label">INSTRUMENT &amp; TUNING</span>
                <select
                  value={settings.tuningId}
                  onChange={(e) => settings.set({ tuningId: e.target.value })}
                >
                  {TUNINGS.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>

              <div className="pm-field">
                <span className="kunit-label">WHERE ARE YOU STARTING FROM?</span>
                <div className="pm-comfort-grid">
                  {COMFORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`pm-comfort-btn ${comfort === opt.id ? 'active' : ''}`}
                      onClick={() => setComfort(opt.id)}
                    >
                      <b>{opt.label}</b>
                      <small>{opt.sub}</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {error && <div className="pm-error">{error}</div>}

            <div className="pm-foot">
              <button
                type="button"
                className="hw-action amber"
                data-placement-start
                disabled={starting}
                onClick={() => void startTest(comfort)}
              >
                {starting ? 'STARTING MIC…' : 'START 2-MIN SKILL CHECK ▶'}
              </button>
              <button
                type="button"
                className="hw-action cream"
                data-placement-stage1
                onClick={() => {
                  settings.dismissPlacement();
                  onLaunchPlan('lessons', 'primer');
                }}
              >
                START FROM STAGE 1
              </button>
              <button
                type="button"
                className="head-key neutral"
                data-placement-skip
                onClick={handleDismiss}
              >
                SKIP FOR NOW
              </button>
            </div>
          </div>
        )}

        {screen === 'testing' && curPrompt && stepperSnap && (
          <div className="pm-body">
            <div className="placement-ladder">
              {([1, 2, 3, 4, 5, 6] as PlacementStage[]).map((s) => {
                const isCur = stepperSnap.currentStage === s;
                const tested = stepperSnap.stageAnswers[s];
                const isTested = !!tested && !isCur;
                return (
                  <div
                    key={s}
                    className={`placement-stage-pip ${isCur ? 'cur' : isTested ? 'done' : 'idle'}`}
                  >
                    <span className="pip-num">S{s}</span>
                    <span className="pip-lbl">{STAGE_LABELS[s]}</span>
                  </div>
                );
              })}
            </div>

            <div className="placement-crt">
              <div className="pm-crt-top">
                <span className="pm-stage-tag">{curPrompt.badge}</span>
                <span className="pm-step-cnt">
                  PROBE {stepperSnap.promptIndex + 1} / 3
                </span>
              </div>
              <div className="pm-prompt-title">{curPrompt.title}</div>
              <div className="pm-prompt-sub">{curPrompt.subtitle}</div>

              {feedback ? (
                <div className={`pm-feedback ${feedback.pass ? 'good' : 'bad'}`}>
                  {feedback.text}
                </div>
              ) : (
                <div className="pm-live-row">
                  <span className={`pm-status-pill ${testPhase}`}>
                    {testPhase === 'collect' ? 'READING NOTE…' : 'PLAY ON YOUR INSTRUMENT'}
                  </span>
                  {noiseNote && <span className="pm-noise-note">{noiseNote}</span>}
                </div>
              )}

              <div className="pm-meters">
                <LedBar value={Math.min(1, rms * 18)} />
                <div className="pm-timer-track" aria-label="Time remaining">
                  <div className="pm-timer-fill" style={{ width: `${Math.round(remaining * 100)}%` }} />
                </div>
              </div>
            </div>

            <div className="pm-foot">
              <button
                type="button"
                className="hw-action cream"
                data-placement-skip-note
                disabled={testPhase === 'feedback'}
                onClick={skipCurrentPrompt}
              >
                I DON&apos;T KNOW / SKIP ⏭
              </button>
              <button type="button" className="quit-key" onClick={handleDismiss}>
                CANCEL
              </button>
            </div>
          </div>
        )}

        {screen === 'result' && plan && (
          <div className="pm-body">
            <div className="pm-result-hero">
              <div className="pm-placed-pill">STAGE {plan.placedStage}</div>
              <div className="pm-result-copy">
                <div className="pm-result-headline">{plan.headline}</div>
                <div className="pm-result-summary">{plan.weakSummary}</div>
              </div>
            </div>

            <div className="placement-ladder">
              {plan.stageScores.map((sc) => (
                <div key={sc.stage} className={`placement-stage-pip st-${sc.status}`}>
                  <span className="pip-num">
                    S{sc.stage} {sc.status === 'passed' ? '✓' : sc.status === 'credited' ? '✓' : sc.status === 'current' ? '▶' : '🔒'}
                  </span>
                  <span className="pip-lbl">{sc.label}</span>
                  <small className="pip-meta">
                    {sc.status === 'credited'
                      ? 'Credited'
                      : sc.totalCount > 0
                        ? `${sc.passCount}/${sc.totalCount}${sc.medianMs ? ` · ${(sc.medianMs / 1000).toFixed(1)}s` : ''}`
                        : sc.status === 'current'
                          ? 'Start here'
                          : 'Locked'}
                  </small>
                </div>
              ))}
            </div>

            <div className="placement-plan-grid">
              <button
                type="button"
                className="placement-plan-card"
                onClick={() => onLaunchPlan('lessons', plan.recommendedLessonId)}
              >
                <span className="ppc-tag">1 · NEXT LESSON</span>
                <b>{levelTitle(plan.recommendedLessonId)}</b>
                <small>Friendly guided step in LESSONS ▶</small>
              </button>
              <button
                type="button"
                className="placement-plan-card"
                onClick={() => onLaunchPlan('clinic', plan.recommendedClinicId)}
              >
                <span className="ppc-tag">2 · WEAK-SPOT CLINIC</span>
                <b>{levelTitle(plan.recommendedClinicId)}</b>
                <small>Focused drill in CLINIC ▶</small>
              </button>
              <button
                type="button"
                className="placement-plan-card"
                onClick={() => onLaunchPlan('trials', plan.nextGateId)}
              >
                <span className="ppc-tag">3 · NEXT GATE TRIAL</span>
                <b>{levelTitle(plan.nextGateId)}</b>
                <small>Pass to unlock next Stage ▶</small>
              </button>
            </div>

            <div className="pm-foot">
              <button
                type="button"
                className="hw-action amber"
                data-placement-launch
                onClick={() => onLaunchPlan('lessons', plan.recommendedLessonId)}
              >
                START MY PLAN ▶
              </button>
              <button
                type="button"
                className="hw-action cream"
                onClick={() => {
                  onClose();
                  onOpenMap();
                }}
              >
                VIEW IN STATS
              </button>
              <button
                type="button"
                className="head-key neutral"
                onClick={() => {
                  setPlan(null);
                  setScreen('welcome');
                }}
              >
                RETAKE
              </button>
            </div>
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
