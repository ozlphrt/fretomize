import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { playReferenceNote } from '../audio/sfx';
import type { PositionAnalysis } from '../drill/cellAnalysis';
import { masteryColor } from '../drill/srs';
import type { Position, Tuning } from '../music/fretboard';
import { noteName, pitchClass, type Accidental } from '../music/notes';

interface Props {
  analysis: PositionAnalysis;
  tuning: Tuning;
  accidental: Accidental;
  a4: number;
  onClose: () => void;
  onSelectPosition: (p: Position) => void;
  onPracticeWeakest: () => void;
  onPracticeWholeNeck: () => void;
}

function formatRelativeTime(ts: number | null): string {
  if (!ts) return 'Never played';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return `${days}d ago`;
}

export function NoteDetailModal({
  analysis,
  tuning,
  accidental,
  a4,
  onClose,
  onSelectPosition,
  onPracticeWeakest,
  onPracticeWholeNeck,
}: Props) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const {
    position,
    noteLabel,
    noteOctave,
    freqHz,
    stringLabel,
    zoneLabel,
    landmarkHint,
    status,
    strengthPct,
    totalAttempts,
    totalPasses,
    allTimeAccPct,
    recentAccPct,
    avgScore,
    bestScore,
    avgMs,
    fastestMs,
    speedDeltaMs,
    meanCents,
    absCents,
    avgCleanliness,
    hintRatePct,
    streak,
    intervalDays,
    ease,
    dueStatus,
    dueLabel,
    lastPlayedTs,
    recentAttempts,
    mistakes,
    siblings,
    pitchClassAccPct,
    pitchClassTries,
    tone,
    verdictHeadline,
    coachTip,
    overallScore,
    grade,
    gradeLabel,
    scoreBreakdown,
    scoreSummary,
  } = analysis;

  const isPlayableBias = meanCents !== null;
  const clampedCents = isPlayableBias ? Math.max(-30, Math.min(30, meanCents)) : 0;
  const gaugeLeftPct = ((clampedCents + 30) / 60) * 100;
  const centsTone =
    meanCents === null ? '' : Math.abs(meanCents) <= 5 ? 'ok' : Math.abs(meanCents) > 12 ? 'bad' : 'mid';
  const accTone =
    recentAccPct === null ? '' : recentAccPct >= 85 ? 'ok' : recentAccPct < 65 ? 'bad' : '';
  const speedTone =
    avgMs === null ? '' : avgMs <= 1250 ? 'ok' : avgMs > 2100 ? 'bad' : '';
  const cleanTone =
    avgCleanliness === null ? '' : avgCleanliness >= 85 ? 'ok' : avgCleanliness < 70 ? 'bad' : '';
  const scoreTone =
    overallScore === null ? 'neutral' : overallScore >= 82 ? 'good' : overallScore >= 60 ? 'mid' : 'bad';
  const formattedInterval =
    intervalDays >= 10 ? Math.round(intervalDays) : +intervalDays.toFixed(1);
  const scorecardItems = [
    { label: 'ACC', val: scoreBreakdown.accuracy },
    { label: 'SPEED', val: scoreBreakdown.speed },
    { label: 'PITCH', val: scoreBreakdown.pitch },
    { label: 'CLEAN', val: scoreBreakdown.clean },
  ];

  const recentThree = [...recentAttempts].slice(-3).reverse();

  return createPortal(
    <div
      className="note-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="module note-modal"
        data-testid="note-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-modal-title"
      >
        <header className="nm-head">
          <div className="nm-head-l">
            <div className={`nm-badge ${tone}`}>
              <span className="nm-badge-note">{noteOctave}</span>
              <span className="nm-badge-hz">{freqHz.toFixed(1)} Hz</span>
            </div>
            <div className="nm-title-wrap">
              <h2 id="note-modal-title" className="nm-title">
                {stringLabel} STR · FRET {position.fret}
              </h2>
              <div className="nm-pills">
                <span className={`nm-status-pill st-${status}`}>{status.toUpperCase()}</span>
                <span className="nm-meta-pill">{zoneLabel}</span>
                <span className={`nm-meta-pill due-${dueStatus}`}>{dueLabel}</span>
                {allTimeAccPct !== null && (
                  <span className="nm-meta-pill">
                    {totalPasses}/{totalAttempts} ({allTimeAccPct}% overall)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="nm-head-r">
            <button
              type="button"
              className="head-key amber nm-hear-btn"
              onClick={() =>
                playReferenceNote(position.midi, {
                  isGuitar: tuning.category === 'guitar',
                  a4,
                })
              }
            >
              🔊 HEAR NOTE
            </button>
            <button
              type="button"
              className="head-key neutral nm-close-x"
              aria-label="Close note analysis"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
        </header>

        <div className={`nm-scorecard tone-${scoreTone}`}>
          <div className="nm-sc-hero">
            <span className="nm-sc-cap">NOTE SCORE</span>
            <div className={`nm-sc-score tone-${scoreTone}`}>
              {overallScore !== null ? overallScore : '--'}
              {overallScore !== null && <sup className="nm-sc-outof">/100</sup>}
            </div>
            <div className="nm-sc-grade-row">
              <span className={`nm-sc-grade-pill tone-${scoreTone}`}>{grade}</span>
              <span className="nm-sc-grade-lbl">{gradeLabel}</span>
            </div>
          </div>

          <div className="nm-sc-summary">
            <div className="nm-sc-sum-head">
              <span className="nm-sec-lbl">SCORECARD SUMMARY</span>
              <span className="nm-sc-text">{scoreSummary}</span>
            </div>
            <div className="nm-sc-bars">
              {scorecardItems.map((item) => {
                const tier =
                  item.val === null ? 'empty' : item.val >= 80 ? 'good' : item.val >= 55 ? 'mid' : 'bad';
                return (
                  <div key={item.label} className="nm-sc-bar-item">
                    <div className="nm-sc-bar-top">
                      <span className="nm-sc-bar-lbl">{item.label}</span>
                      <span className={`nm-sc-bar-val ${tier}`}>
                        {item.val !== null ? `${item.val}%` : '—'}
                      </span>
                    </div>
                    <div className="nm-sc-track">
                      {item.val !== null && (
                        <div
                          className={`nm-sc-fill ${tier}`}
                          style={{ width: `${Math.max(4, item.val)}%` }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="nm-kpi-row">
          <div className="tele-screen nm-kpi">
            <span className="tele-cap">RECENT ACC</span>
            <div className={`tele-val ${accTone}`}>
              {recentAccPct !== null ? `${recentAccPct}%` : '--'}
            </div>
            <span className="kpi-sub">
              {totalAttempts > 0 ? `${totalPasses}/${totalAttempts} all-time` : 'Not played yet'}
            </span>
          </div>

          <div className="tele-screen nm-kpi">
            <span className="tele-cap">REACTION</span>
            <div className={`tele-val ${speedTone}`}>
              {avgMs !== null ? `${(avgMs / 1000).toFixed(2)}s` : '--.--s'}
            </div>
            <span className="kpi-sub">
              {fastestMs !== null
                ? `Best ${(fastestMs / 1000).toFixed(2)}s${
                    speedDeltaMs !== null
                      ? ` · ${speedDeltaMs <= 0 ? '' : '+'}${(speedDeltaMs / 1000).toFixed(2)}s`
                      : ''
                  }`
                : 'No speed data'}
            </span>
          </div>

          <div className="tele-screen nm-kpi">
            <span className="tele-cap">INTONATION</span>
            <div className={`tele-val ${centsTone === 'ok' || centsTone === 'bad' ? centsTone : ''}`}>
              {meanCents !== null ? `${meanCents >= 0 ? '+' : ''}${meanCents.toFixed(0)} ct` : '-- ct'}
            </div>
            <span className="kpi-sub">
              {absCents !== null
                ? `±${absCents.toFixed(0)}c · ${Math.abs(meanCents!) <= 5 ? 'Centered' : meanCents! > 0 ? 'Sharp' : 'Flat'}`
                : 'No pitch data'}
            </span>
          </div>

          <div className="tele-screen nm-kpi">
            <span className="tele-cap">CLEANLINESS</span>
            <div className={`tele-val ${cleanTone}`}>
              {avgCleanliness !== null ? `${avgCleanliness}%` : '--'}
            </div>
            <span className="kpi-sub">
              {hintRatePct !== null
                ? `${hintRatePct}% hinted · Streak ${streak}`
                : avgScore !== null
                  ? `Avg ${avgScore} pts`
                  : 'Attack clarity'}
            </span>
          </div>
        </div>

        <div className="nm-body">
          <div className="nm-col-l">
            <div className={`nm-coach-box tone-${tone}`}>
              <div className="nm-coach-head">
                <span className="nm-sec-lbl">COACH DIAGNOSIS</span>
                {bestScore !== null && <span className="nm-score-chip">BEST {bestScore} PTS</span>}
              </div>
              <div className={`nm-verdict tone-${tone}`}>{verdictHeadline}</div>
              <p className="nm-tip">{coachTip}</p>
              <div className="nm-landmark">
                <b>LANDMARK:</b> {landmarkHint}
              </div>
            </div>

            <div className="nm-panel-box">
              <div className="nm-panel-head">
                <span className="nm-sec-lbl">PITCH CENTERING (-30c / 0 / +30c)</span>
                <span className="nm-panel-meta">
                  {meanCents !== null
                    ? `${meanCents >= 0 ? '+' : ''}${meanCents.toFixed(1)}c avg`
                    : 'No pitch bias recorded'}
                </span>
              </div>
              <div className="nm-cents-gauge">
                <span>♭ -30</span>
                <div className="nm-cents-track">
                  <div className="nm-cents-zone" />
                  <div className="nm-cents-zero" />
                  {isPlayableBias && (
                    <div
                      className={`nm-cents-dot ${centsTone || 'mid'}`}
                      style={{ left: `${gaugeLeftPct}%` }}
                      title={`${meanCents! >= 0 ? '+' : ''}${meanCents!.toFixed(1)} cents`}
                    />
                  )}
                </div>
                <span>+30 ♯</span>
              </div>
            </div>

            <div className="nm-panel-box">
              <div className="nm-panel-head">
                <span className="nm-sec-lbl">MISS BREAKDOWN</span>
                <span className="nm-panel-meta">
                  {totalAttempts > 0 ? `${totalAttempts - totalPasses} misses` : 'No attempts'}
                </span>
              </div>
              {mistakes.length > 0 ? (
                <div className="nm-mistakes">
                  {mistakes.map((m) => (
                    <div key={m.label} className={`nm-mistake-row ${m.kind}`}>
                      <span className="nm-m-lbl">{m.label}</span>
                      <span className="nm-m-cnt">{m.count}×</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={`nm-empty-inline ${totalAttempts > 0 ? 'good' : ''}`}>
                  {totalAttempts > 0
                    ? 'Clean record — zero misses logged on this fret.'
                    : 'Play this position in Learn or Practice to log accuracy & slips.'}
                </div>
              )}
            </div>
          </div>

          <div className="nm-col-r">
            <div className="nm-panel-box">
              <div className="nm-panel-head">
                <span className="nm-sec-lbl">RECENT ATTEMPTS ({recentAttempts.length})</span>
                {avgScore !== null && <span className="nm-panel-meta">AVG {avgScore} PTS</span>}
              </div>
              <div className="nm-spark-bars">
                {recentAttempts.length === 0 ? (
                  <span className="nm-empty-inline">No attempt history for this spot yet</span>
                ) : (
                  recentAttempts.map((a, idx) => (
                    <i
                      key={a.id ?? idx}
                      className={a.pass ? 'pass' : 'fail'}
                      style={{ height: `${Math.max(18, Math.min(100, a.score))}%` }}
                      title={`${a.pass ? 'PASS' : 'MISS'} · ${Math.round(a.score)} pts · ${(a.reactionMs / 1000).toFixed(2)}s`}
                    />
                  ))
                )}
              </div>
              {recentThree.length > 0 && (
                <div className="nm-log-list">
                  {recentThree.map((a, idx) => {
                    const targetPc = pitchClass(position.midi);
                    const roundedMidi = a.detectedMidi !== null ? Math.round(a.detectedMidi) : null;
                    const playedText =
                      roundedMidi === null
                        ? 'Timed out'
                        : roundedMidi === position.midi || pitchClass(roundedMidi) === targetPc
                          ? `${noteLabel} (${a.centsErr !== null ? `${a.centsErr >= 0 ? '+' : ''}${Math.round(a.centsErr)}c` : 'ok'})`
                          : `Played ${noteName(roundedMidi, accidental)}`;
                    return (
                      <div key={a.id ?? idx} className={`nm-log-row ${a.pass ? 'pass' : 'fail'}`}>
                        <span className="nm-log-badge">{a.pass ? 'PASS' : 'MISS'}</span>
                        <span className="nm-log-played">{playedText}</span>
                        <span className="nm-log-ms">{(a.reactionMs / 1000).toFixed(2)}s</span>
                        <span className="nm-log-score">{Math.round(a.score)} pts</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="nm-panel-box">
              <div className="nm-panel-head">
                <span className="nm-sec-lbl">ALL {noteLabel} POSITIONS ACROSS NECK</span>
                <span className="nm-panel-meta">
                  {pitchClassAccPct !== null
                    ? `${pitchClassAccPct}% across ${pitchClassTries} tries`
                    : `${siblings.length} spots`}
                </span>
              </div>
              <div className="nm-siblings">
                {siblings.map((sib) => {
                  const st = sib.status;
                  const dotColor = masteryColor(sib.strength);
                  return (
                    <button
                      key={`${sib.position.string}-${sib.position.fret}`}
                      type="button"
                      className={`nm-sib-btn ${sib.isCurrent ? 'current' : ''} st-${st}`}
                      onClick={() => onSelectPosition(sib.position)}
                    >
                      <i className="nm-sib-dot" style={{ background: dotColor }} />
                      <span className="nm-sib-pos">
                        {sib.stringLabel}·f{sib.position.fret}
                      </span>
                      <span className="nm-sib-stat">
                        {sib.recentAccPct !== null ? `${sib.recentAccPct}%` : 'New'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <footer className="nm-foot">
          <div className="nm-foot-meta">
            <span>
              SRS Ease <b>{ease.toFixed(2)}</b> · Interval <b>{formattedInterval}d</b> · Strength{' '}
              <b>{strengthPct ?? 0}%</b> · Last played <b>{formatRelativeTime(lastPlayedTs)}</b>
            </span>
          </div>
          <div className="nm-foot-actions">
            <button type="button" className="head-key neutral" onClick={onPracticeWholeNeck}>
              WHOLE-NECK {noteLabel} ▶
            </button>
            <button type="button" className="head-key amber" onClick={onPracticeWeakest}>
              TRAIN WEAKEST ▶
            </button>
            <button type="button" className="head-key neutral" onClick={onClose}>
              CLOSE
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
