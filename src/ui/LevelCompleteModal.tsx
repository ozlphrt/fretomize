import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Level } from '../drill/levels';
import { summarizeLevelStats, type NextLevelRecommendation } from '../drill/nextLevel';
import type { AttemptResult } from '../drill/scoring';
import { stringDisplayName, type Tuning } from '../music/fretboard';

interface Props {
  level: Level;
  tuning: Tuning;
  scored: AttemptResult[];
  passInfo: { rate: number; passed: boolean; threshold: number };
  nextRec: NextLevelRecommendation | null;
  relaxedMetronomeTip?: boolean;
  onStartNext: (nextLevel: Level) => void;
  onReplay: () => void;
  onClose: () => void;
}

function nextFormatLabel(lv: Level): string {
  if (lv.kind === 'primer') return '2-min guide';
  if (lv.relaxedTiming) return 'Untimed';
  if (lv.group === 'trials') return 'Trial';
  if (lv.group === 'clinic') return 'Clinic';
  return 'Drill';
}

export function LevelCompleteModal({
  level,
  tuning,
  scored,
  passInfo,
  nextRec,
  relaxedMetronomeTip = false,
  onStartNext,
  onReplay,
  onClose,
}: Props) {
  const stats = summarizeLevelStats(scored, passInfo);
  const isPrimer = level.kind === 'primer';
  const curStr =
    level.stringIdx !== undefined && level.stringIdx < tuning.strings.length
      ? ` (${stringDisplayName(tuning, level.stringIdx)})`
      : '';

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

  const badgeClass =
    passInfo.passed && nextRec?.kind === 'stage-unlocked'
      ? 'unlock'
      : passInfo.passed
        ? 'pass'
        : 'fail';
  const badgeText =
    passInfo.passed && nextRec?.kind === 'stage-unlocked'
      ? 'STAGE UNLOCKED ★'
      : passInfo.passed
        ? 'LEVEL PASSED ✓'
        : 'TRY AGAIN';

  const nextStr =
    nextRec &&
    nextRec.level.stringIdx !== undefined &&
    nextRec.level.stringIdx < tuning.strings.length
      ? ` (${stringDisplayName(tuning, nextRec.level.stringIdx)})`
      : '';

  const nextBtnLabel =
    nextRec?.kind === 'stage-unlocked'
      ? 'START NEXT STAGE ▶'
      : nextRec?.kind === 'gate-trial'
        ? 'START GATE TRIAL ▶'
        : 'NEXT LEVEL ▶';

  const avgSpeed =
    stats.avgReactionMs !== null ? `${(stats.avgReactionMs / 1000).toFixed(2)}s` : '--';
  const avgCents = stats.avgAbsCents !== null ? `±${stats.avgAbsCents} ct` : 'in tune';

  return createPortal(
    <div
      className="placement-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="module placement-modal level-complete-modal"
        data-testid="level-complete-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lc-modal-title"
      >
        <header className="pm-head">
          <div className="pm-head-l">
            <span className={`pm-badge ${badgeClass}`}>{badgeText}</span>
            <h2 id="lc-modal-title" className="pm-title">
              {level.title}
              {curStr}
            </h2>
          </div>
          <button
            type="button"
            className="nm-close"
            aria-label="Close level summary"
            onClick={onClose}
          >
            ✕
          </button>
        </header>

        <div className="pm-body">
          <div className="lc-summary">
            <div className="lc-hero">
              <div className="lc-hero-row">
                <span className="lc-stage-kicker">
                  {level.stage ?? (level.group ?? 'lessons').toUpperCase()}
                </span>
                <span className={`lc-pass-note ${passInfo.passed ? 'pass' : 'fail'}`}>
                  {isPrimer
                    ? 'Primer done — ready to play.'
                    : `${stats.finalCheckPct}% · goal ${stats.thresholdPct}%`}
                </span>
              </div>
              {!isPrimer && (
                <div
                  className="lc-pass-track"
                  aria-label={`Final check ${stats.finalCheckPct} percent vs ${stats.thresholdPct} percent goal`}
                >
                  <div
                    className={`lc-pass-fill ${passInfo.passed ? 'pass' : 'fail'}`}
                    style={{ width: `${Math.max(4, Math.min(100, stats.finalCheckPct))}%` }}
                  />
                  <span
                    className="lc-pass-thresh"
                    style={{ left: `${Math.max(5, Math.min(95, stats.thresholdPct))}%` }}
                    title={`Goal: ${stats.thresholdPct}%`}
                  />
                </div>
              )}
            </div>

            {!isPrimer && stats.total > 0 && (
              <div className="lc-stats-strip">
                <div className="lc-stat-col">
                  <span className="lc-stat-lbl">SCORE</span>
                  <b className="lc-stat-val">{stats.avgScore}</b>
                  <small className="lc-stat-sub">Clean {stats.avgClean}%</small>
                </div>
                <div className="lc-stat-col">
                  <span className="lc-stat-lbl">HITS</span>
                  <b className="lc-stat-val">
                    {stats.correct}/{stats.total}
                  </b>
                  <small className="lc-stat-sub">{stats.accuracyPct}%</small>
                </div>
                <div className="lc-stat-col">
                  <span className="lc-stat-lbl">SPEED</span>
                  <b className="lc-stat-val">{avgSpeed}</b>
                  <small className="lc-stat-sub">avg</small>
                </div>
                <div className="lc-stat-col">
                  <span className="lc-stat-lbl">PITCH</span>
                  <b className="lc-stat-val">{stats.avgPitch}%</b>
                  <small className="lc-stat-sub">{avgCents}</small>
                </div>
              </div>
            )}
          </div>

          {(relaxedMetronomeTip || !passInfo.passed) && (
            <div className={`lc-coach-tip ${passInfo.passed ? 'good' : 'warn'}`}>
              {relaxedMetronomeTip
                ? 'Ready for click timing — try with Metronome ON.'
                : 'Hold notes steady behind the fret wire.'}
            </div>
          )}

          {nextRec ? (
            <div className="lc-next-card" data-testid="lc-next-card">
              <div className="lc-next-top">
                <span className="lc-next-badge">{nextRec.badge}</span>
                <span className="lc-next-stage">
                  {nextRec.level.stage ?? (nextRec.level.group ?? 'lessons').toUpperCase()}
                </span>
                <div className="lc-next-pills">
                  <span className="lc-meta-pill">{nextFormatLabel(nextRec.level)}</span>
                  {nextRec.level.kind !== 'primer' && (
                    <span className="lc-meta-pill">
                      ≥ {Math.round((nextRec.level.passRate ?? 0.8) * 100)}%
                    </span>
                  )}
                  {nextRec.kind !== 'next-level' && (
                    <span className="lc-next-group">
                      {(nextRec.level.group ?? 'lessons').toUpperCase()}
                    </span>
                  )}
                </div>
              </div>
              <div className="lc-next-title">
                {nextRec.level.title}
                {nextStr}
              </div>
              <p className="lc-next-desc">{nextRec.note}</p>
            </div>
          ) : (
            <div className="lc-next-card" data-testid="lc-next-card">
              <div className="lc-next-top">
                <span className="lc-next-badge">TRACK COMPLETE</span>
              </div>
              <div className="lc-next-title">Curriculum Complete</div>
              <p className="lc-next-desc">
                All stages done — replay or try a Clinic / Jam.
              </p>
            </div>
          )}

          <div className="pm-foot lc-foot">
            {passInfo.passed ? (
              <>
                {nextRec && (
                  <button
                    type="button"
                    className="hw-action amber lc-primary-btn"
                    data-lc-next
                    onClick={() => onStartNext(nextRec.level)}
                  >
                    {nextBtnLabel}
                  </button>
                )}
                <button
                  type="button"
                  className={nextRec ? 'hw-action cream' : 'hw-action amber lc-primary-btn'}
                  data-lc-replay
                  onClick={onReplay}
                >
                  REPLAY ↺
                </button>
                <button
                  type="button"
                  className="head-key neutral"
                  data-lc-close
                  onClick={onClose}
                >
                  CLOSE
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="hw-action amber lc-primary-btn"
                  data-lc-replay
                  onClick={onReplay}
                >
                  RETRY LEVEL ↺
                </button>
                {nextRec && (
                  <button
                    type="button"
                    className="hw-action cream"
                    data-lc-next
                    onClick={() => onStartNext(nextRec.level)}
                  >
                    CONTINUE TO NEXT ▶
                  </button>
                )}
                <button
                  type="button"
                  className="head-key neutral"
                  data-lc-close
                  onClick={onClose}
                >
                  CLOSE
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}
