import { useEffect, useMemo, useRef, useState } from 'react';
import { playReferenceNote, warmBassSamples } from '../audio/sfx';
import { speakCue, speechSupported, stopSpeech } from '../audio/speech';
import {
  buildCoachBoardPositions,
  COACH_COLORS,
  DEFAULT_ROOT_CHOICES,
  noteLabelForSpeech,
  type LessonCoachingDeck,
} from '../drill/lessonCoaching';
import { getTuning, stringDisplayName } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES } from '../music/notes';
import { useSettings } from '../store/settings';
import { Fretboard, type FretMarker } from './Fretboard';

interface Props {
  deck: LessonCoachingDeck;
  onStartDrill: () => void;
  onExit: () => void;
}

function stringNameForSpeech(raw: string): string {
  const s = raw.trim();
  if (s === 'A') return 'the A';
  if (s === 'Ab' || s === 'A♭') return 'the A flat';
  if (s === 'A#') return 'the A sharp';
  return s;
}

export function LessonCoach({ deck, onStartDrill, onExit }: Props) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);

  const [slideIdx, setSlideIdx] = useState(0);
  const slide = deck.slides[Math.min(slideIdx, deck.slides.length - 1)];
  const [rootPc, setRootPc] = useState(slide.defaultRootPc);
  const [autoVoice, setAutoVoice] = useState(settings.speakNotes);
  const [speaking, setSpeaking] = useState(false);
  const [playingPattern, setPlayingPattern] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [animSeq, setAnimSeq] = useState(0);

  const timersRef = useRef<number[]>([]);
  const speechTokenRef = useRef(0);

  const clearAudioTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    setPlayingPattern(false);
    setActiveStepIdx(null);
  };

  const stopVoiceNow = () => {
    speechTokenRef.current += 1;
    stopSpeech();
    setSpeaking(false);
  };

  useEffect(() => {
    warmBassSamples();
  }, []);

  useEffect(() => {
    setSlideIdx(0);
    setRootPc(deck.slides[0]?.defaultRootPc ?? 0);
    clearAudioTimers();
    stopVoiceNow();
  }, [deck]);

  const handleSelectSlide = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(deck.slides.length - 1, nextIdx));
    clearAudioTimers();
    stopVoiceNow();
    setSlideIdx(clamped);
    setRootPc(deck.slides[clamped].defaultRootPc);
  };

  const board = useMemo(
    () => buildCoachBoardPositions(tuning, rootPc, slide),
    [tuning, rootPc, slide],
  );

  const rootDisplayName = (settings.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES)[
    ((rootPc % 12) + 12) % 12
  ];
  const rootStrRaw = stringDisplayName(tuning, board.anchor.string);
  const spokenScript = useMemo(
    () =>
      slide.spoken(
        noteLabelForSpeech(rootPc, settings.accidental),
        stringNameForSpeech(rootStrRaw),
        board.anchor.fret,
      ),
    [board.anchor.fret, rootPc, rootStrRaw, settings.accidental, slide],
  );

  const canSpeak = speechSupported();

  // Auto-speak coaching slide when opened / navigated (if autoVoice ON)
  useEffect(() => {
    clearAudioTimers();
    stopVoiceNow();
    if (!autoVoice || !canSpeak) return;

    const myToken = ++speechTokenRef.current;
    const delayId = window.setTimeout(() => {
      if (speechTokenRef.current !== myToken) return;
      setSpeaking(true);
      void speakCue(spokenScript, {
        rate: 0.96,
        voiceURI: settings.voiceURI || undefined,
      }).finally(() => {
        if (speechTokenRef.current === myToken) {
          setSpeaking(false);
        }
      });
    }, 220);
    timersRef.current.push(delayId);

    return () => {
      window.clearTimeout(delayId);
      if (speechTokenRef.current === myToken) {
        speechTokenRef.current += 1;
        stopSpeech();
        setSpeaking(false);
      }
    };
  }, [autoVoice, canSpeak, settings.voiceURI, slideIdx, rootPc, spokenScript]);

  useEffect(() => {
    if (playingPattern || !board.audioPositions.length) return;
    let alive = true;
    let step = 0;
    const len = board.audioPositions.length;
    const startId = window.setTimeout(() => {
      if (!alive) return;
      setActiveStepIdx(0);
    }, 280);
    const intervalId = window.setInterval(() => {
      if (!alive) return;
      step = (step + 1) % len;
      setActiveStepIdx(step);
    }, 720);
    return () => {
      alive = false;
      window.clearTimeout(startId);
      window.clearInterval(intervalId);
    };
  }, [playingPattern, slideIdx, rootPc, board.audioPositions.length]);

  useEffect(
    () => () => {
      clearAudioTimers();
      stopVoiceNow();
    },
    [],
  );

  function playPattern() {
    clearAudioTimers();
    if (!board.audioMidis.length) return;
    const isGuitar = tuning.category === 'guitar';
    setPlayingPattern(true);
    board.audioMidis.forEach((m, i) => {
      const id = window.setTimeout(() => {
        setActiveStepIdx(i);
        setAnimSeq((s) => s + 1);
        playReferenceNote(m, {
          isGuitar,
          a4: settings.a4,
          duration: i === board.audioMidis.length - 1 ? 1.45 : 0.95,
        });
        if (i === board.audioMidis.length - 1) {
          const endId = window.setTimeout(() => {
            setPlayingPattern(false);
            setActiveStepIdx(null);
          }, 750);
          timersRef.current.push(endId);
        }
      }, i * 540);
      timersRef.current.push(id);
    });
  }

  function toggleSpeakNow() {
    if (!canSpeak) return;
    if (speaking) {
      stopVoiceNow();
      return;
    }
    stopVoiceNow();
    const myToken = ++speechTokenRef.current;
    setSpeaking(true);
    void speakCue(spokenScript, {
      rate: 0.96,
      voiceURI: settings.voiceURI || undefined,
    }).finally(() => {
      if (speechTokenRef.current === myToken) {
        setSpeaking(false);
      }
    });
  }

  function finishCoach(goDrill: boolean) {
    clearAudioTimers();
    stopVoiceNow();
    if (goDrill) onStartDrill();
    else onExit();
  }

  const rootChoices = slide.rootChoices ?? DEFAULT_ROOT_CHOICES;
  const activePos =
    activeStepIdx !== null && board.audioPositions.length > 0
      ? (board.audioPositions[activeStepIdx % board.audioPositions.length] ?? null)
      : null;
  const activeMarkers: FretMarker[] = activePos ? [{ ...activePos, kind: 'hit' }] : [];
  const last = slideIdx === deck.slides.length - 1;
  const keyPoint = slide.points.find((p) => p.tone === 'focus') ?? slide.points[0];
  let nonStepCount = 0;
  const formulaDegreeIndices = slide.diagram.formulaSteps.map((node) =>
    node.role === 'step' ? -1 : nonStepCount++,
  );
  const litDegreeIdx =
    activeStepIdx !== null && nonStepCount > 0 ? activeStepIdx % nonStepCount : -1;

  return (
    <div className="rack">
      <section className="module primer-card lesson-coach">
        <header className="lc-top-head">
          <div className="lc-top-left">
            <span className="lc-stage-badge">{deck.stageTag.toUpperCase()}</span>
            <span className="lc-header-title">{deck.title}</span>
          </div>
          <div className="lc-top-actions">
            <div className="lc-slide-bar" role="tablist" aria-label="Coaching slides">
              {deck.slides.map((s, i) => (
                <button
                  key={s.tag}
                  type="button"
                  role="tab"
                  aria-selected={i === slideIdx}
                  title={s.title}
                  className={`lc-slide-dot ${i === slideIdx ? 'active' : i < slideIdx ? 'done' : ''}`}
                  onClick={() => handleSelectSlide(i)}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <button type="button" className="link" onClick={() => finishCoach(false)}>
              back
            </button>
            <button
              type="button"
              className="head-key amber"
              onClick={() => finishCoach(true)}
            >
              SKIP TO DRILL ▶
            </button>
          </div>
        </header>

        <div key={`${deck.levelId}-${slideIdx}`} className="lc-slide-stage">
          <div className="lc-hero-row">
            <h3 className="lc-hero-title">{slide.title}</h3>
            <span className="lc-slide-counter">
              {slideIdx + 1} / {deck.slides.length}
            </span>
          </div>

          <div className="primer-root-bar">
            <span className="primer-root-lbl">ROOT</span>
            <div className="primer-root-btns" role="group" aria-label="Moveable root note">
              {rootChoices.map((r) => (
                <button
                  key={r.label}
                  type="button"
                  className={`primer-root-btn ${rootPc === r.pc ? 'active' : ''}`}
                  onClick={() => setRootPc(r.pc)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <span className="primer-root-pos">
              {rootDisplayName} on {rootStrRaw} · Fret {board.anchor.fret}
            </span>
          </div>

          <div className="lc-formula-strip">
            <div className="lc-formula-track">
              {slide.diagram.formulaSteps.map((node, i) => {
                const degIdx = formulaDegreeIndices[i];
                const isDegree = degIdx >= 0;
                const isLit = isDegree && degIdx === litDegreeIdx;
                return (
                  <span key={`${node.label}-${i}`} className="lc-formula-item">
                    {i > 0 && isDegree && slide.diagram.formulaSteps[i - 1]?.role !== 'step' && (
                      <span className="lc-formula-arrow" aria-hidden="true">→</span>
                    )}
                    <span
                      className={`lc-formula-node role-${node.role}${isLit ? ' lit' : ''}`}
                      style={isDegree ? { animationDelay: `${degIdx * 75}ms` } : undefined}
                    >
                      {node.label}
                    </span>
                  </span>
                );
              })}
            </div>
            <span className="lc-shape-pill">{slide.diagram.shapeSummary}</span>
          </div>

          {slide.diagram.compare && (
            <div className="lc-compare-bar">
              <div>
                <b>{slide.diagram.compare.leftLabel}:</b> {slide.diagram.compare.leftNote}
              </div>
              <div>
                <b>{slide.diagram.compare.rightLabel}:</b> {slide.diagram.compare.rightNote}
              </div>
            </div>
          )}

          <Fretboard
            tuning={tuning}
            highlight={board.highlight}
            markers={activeMarkers}
            accidental={settings.accidental}
            colorAt={board.colorAt}
            animKey={playingPattern ? `lc-play-${slideIdx}-${rootPc}-${animSeq}` : `lc-idle-${slideIdx}-${rootPc}`}
            labels
            ring
            wide
          />

          <div className="primer-subbar">
            <div className="primer-legend">
              {slide.legend.map((item) => (
                <span key={item.label} className="primer-leg-item">
                  <i className="primer-leg-dot" style={{ background: COACH_COLORS[item.color] }} />
                  {item.label}
                </span>
              ))}
            </div>

            <div className="primer-audio-bar">
              <button
                type="button"
                className={`head-key neutral ${playingPattern ? 'active' : ''}`}
                onClick={playPattern}
              >
                HEAR {slide.audioLabel} ({rootDisplayName}) 🔊
              </button>
              {canSpeak && (
                <>
                  <button
                    type="button"
                    className={`head-key neutral lc-voice-btn ${speaking ? 'active' : ''}`}
                    onClick={toggleSpeakNow}
                  >
                    {speaking ? (
                      <>
                        <span className="lc-eq" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                          <i />
                        </span>
                        STOP VOICE
                      </>
                    ) : (
                      '🎙 REPLAY VOICE'
                    )}
                  </button>
                  <button
                    type="button"
                    className={`head-key neutral ${autoVoice ? 'active' : ''}`}
                    title="Automatically speak coaching explanation on each slide"
                    onClick={() => {
                      const next = !autoVoice;
                      setAutoVoice(next);
                      if (!next) stopVoiceNow();
                    }}
                  >
                    {autoVoice ? 'AUTO-VOICE: ON' : 'AUTO-VOICE: OFF'}
                  </button>
                </>
              )}
            </div>
          </div>

          {keyPoint && (
            <div className="lc-takeaway">
              <span className="lc-takeaway-tag">{keyPoint.label}</span>
              <p>{keyPoint.text}</p>
            </div>
          )}
        </div>

        <div className="primer-foot">
          <button
            type="button"
            disabled={slideIdx === 0}
            onClick={() => handleSelectSlide(slideIdx - 1)}
          >
            Back
          </button>
          <span className="primer-foot-step">
            Slide {slideIdx + 1} of {deck.slides.length}
          </span>
          {last ? (
            <button
              type="button"
              className="primer-go"
              onClick={() => finishCoach(true)}
            >
              START PLAYING ▶
            </button>
          ) : (
            <button
              type="button"
              className="primer-go"
              onClick={() => handleSelectSlide(slideIdx + 1)}
            >
              Next Slide ▶
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
