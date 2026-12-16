import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { PracticeRecommendation } from '../drill/coachAdvisor';
import type { LevelGroup } from '../drill/levels';

interface Props {
  recommendation: PracticeRecommendation;
  currentLevelId?: string;
  onSelect: (group: LevelGroup, levelId: string) => void;
  onClose: () => void;
}

export function PracticeGuideModal({
  recommendation,
  currentLevelId,
  onSelect,
  onClose,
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

  const { targetLevel, recommendedGroup } = recommendation;
  const alreadyOnTarget = targetLevel.id === currentLevelId;

  return createPortal(
    <div
      className="placement-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="module placement-modal practice-guide-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pg-modal-title"
      >
        <header className="pm-head">
          <div className="pm-head-l">
            <span className="pm-badge pass">PRACTICE GUIDE</span>
            <h2 id="pg-modal-title" className="pm-title">
              Lessons vs Trials vs Clinic
            </h2>
          </div>
          <button
            type="button"
            className="nm-close"
            aria-label="Close practice guide"
            onClick={onClose}
          >
            ✕
          </button>
        </header>

        <div className="pm-body">
          <div className="pg-rec-banner">
            <div className="pg-rec-copy">
              <div className="pg-rec-top">
                <span className={`dp-badge mode-${recommendedGroup}`}>
                  {recommendation.badge}
                </span>
                <span className="pg-rec-headline">{recommendation.headline}</span>
              </div>
              <p className="pg-rec-reason">{recommendation.reason}</p>
            </div>
            <button
              type="button"
              className="hw-action amber"
              onClick={() => {
                if (alreadyOnTarget) {
                  onClose();
                } else {
                  onSelect(recommendedGroup, targetLevel.id);
                }
              }}
            >
              {alreadyOnTarget ? 'STAY ON CURRENT LEVEL' : `GO TO ${targetLevel.title} ▶`}
            </button>
          </div>

          <div className="pg-modes-grid">
            {recommendation.modes.map((m) => (
              <article
                key={m.group}
                className={`pg-mode-card ${m.recommended ? 'rec' : ''}`}
              >
                <div className="pg-mode-head">
                  <div>
                    <h3>{m.title}</h3>
                    <div className="pg-mode-role">{m.role}</div>
                  </div>
                  {m.recommended && <span className="pg-mode-badge">RECOMMENDED NOW</span>}
                </div>

                <div className="pg-mode-block">
                  <span>WHEN TO USE</span>
                  <p>{m.whenToUse}</p>
                </div>

                <div className="pg-mode-block">
                  <span>YOUR PROGRESS</span>
                  <p>{m.status}</p>
                </div>

                {m.targetLevel && (
                  <button
                    type="button"
                    className={`pg-mode-cta ${m.recommended ? 'amber' : 'neutral'}`}
                    onClick={() => onSelect(m.group, m.targetLevel!.id)}
                  >
                    {m.recommended
                      ? `OPEN ${m.targetLevel.title} ▶`
                      : `GO TO ${m.title} ▶`}
                  </button>
                )}
              </article>
            ))}
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}
