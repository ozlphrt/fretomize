import { useEffect, useRef, useState } from 'react';
import type { PracticeRecommendation } from '../drill/coachAdvisor';
import { getLevels, isUnlocked, type Level } from '../drill/levels';
import { getTuning, stringDisplayName } from '../music/fretboard';
import { useSettings } from '../store/settings';

const GROUPS: { id: NonNullable<Level['group']>; short: string }[] = [
  { id: 'lessons', short: 'LESSONS' },
  { id: 'trials', short: 'TRIALS' },
  { id: 'clinic', short: 'CLINIC' },
];

interface Props {
  recommendation?: PracticeRecommendation;
}

export function TopLevelBar({ recommendation }: Props) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const levels = getLevels(tuning.strings.length);
  const group = ((settings.lastGroup as NonNullable<Level['group']>) || 'lessons');
  const free = settings.freeMode;
  const list = levels.filter((l) => l.group === group);
  const [openMenu, setOpenMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const ddListRef = useRef<HTMLDivElement>(null);

  const isOpen = (l: Level) => free || isUnlocked(l, settings.progress, levels);

  let activeIdx = list.findIndex((l) => l.id === settings.selectedLevelId);
  if (activeIdx < 0) {
    activeIdx = Math.max(0, list.findIndex((l) => isOpen(l) && !settings.progress[l.id]?.passed));
  }
  const cur = list[activeIdx] ?? list[0];
  const open = cur ? isOpen(cur) : false;
  const lp = cur ? settings.progress[cur.id] : undefined;
  const sName = cur?.stringIdx !== undefined && cur.stringIdx < tuning.strings.length ? stringDisplayName(tuning, cur.stringIdx) : undefined;

  useEffect(() => {
    if (!openMenu) return;
    const onDocDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpenMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(false);
    };
    window.addEventListener('pointerdown', onDocDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDocDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!openMenu) return;
    let raf = requestAnimationFrame(() => {
      const listEl = ddListRef.current;
      if (!listEl) return;
      let lastCompletedIdx = -1;
      for (let i = list.length - 1; i >= 0; i--) {
        if (settings.progress[list[i].id]?.passed) {
          lastCompletedIdx = i;
          break;
        }
      }
      const scrollIdx = lastCompletedIdx >= 0 ? lastCompletedIdx : activeIdx;
      const itemEl = listEl.querySelector<HTMLElement>(`[data-lvl-idx="${scrollIdx}"]`);
      if (!itemEl) return;
      const listRect = listEl.getBoundingClientRect();
      const itemRect = itemEl.getBoundingClientRect();
      listEl.scrollTop = Math.max(
        0,
        listEl.scrollTop + (itemRect.top - listRect.top) - Math.round(listRect.height * 0.25),
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [openMenu, group, list.length, activeIdx, list, settings.progress]);

  function setGroup(g: NonNullable<Level['group']>) {
    const nextList = levels.filter((l) => l.group === g);
    const first = Math.max(0, nextList.findIndex((l) => (free || isUnlocked(l, settings.progress, levels)) && !settings.progress[l.id]?.passed));
    settings.set({ lastGroup: g, selectedLevelId: nextList[first]?.id ?? '' });
  }

  function step(delta: number) {
    if (!list.length) return;
    const next = ((activeIdx + delta) % list.length + list.length) % list.length;
    settings.set({ selectedLevelId: list[next].id });
  }

  function choose(l: Level) {
    settings.set({ selectedLevelId: l.id });
    setOpenMenu(false);
  }

  return (
    <div className="top-levels" ref={wrapRef}>
      <div className="top-seg">
        {GROUPS.map((g) => {
          const isRec = recommendation?.recommendedGroup === g.id;
          return (
            <button
              key={g.id}
              type="button"
              className={`${group === g.id ? 'active' : ''} ${isRec ? 'rec' : ''}`}
              title={isRec ? `Recommended now: ${recommendation.headline}` : undefined}
              onClick={() => setGroup(g.id)}
            >
              {g.short}
              {isRec && <span className="seg-rec-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <div className="top-lvl-picker">
        <button type="button" className="sq-step mini" aria-label="Previous level" onClick={() => step(-1)}>
          <svg className="step-chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" fill="none" />
          </svg>
        </button>
        <button
          type="button"
          className={`kunit-screen top-lvl-screen ${open ? '' : 'locked'} ${openMenu ? 'menu-open' : ''}`}
          onClick={() => setOpenMenu((v) => !v)}
          aria-expanded={openMenu}
          aria-haspopup="listbox"
          title={cur ? `${cur.title} — click to browse all levels` : 'Browse levels'}
        >
          <span className="lvl-num">{String(activeIdx + 1).padStart(2, '0')}</span>
          <span className="lvl-name">
            {open ? '' : '🔒 '}
            {cur?.title}
            {sName ? ` (${sName})` : ''}
          </span>
          {lp && <span className={`lvl-stat ${lp.passed ? 'ok' : ''}`}>{lp.passed ? '✓' : `${Math.round(lp.best * 100)}%`}</span>}
          <span className="lvl-caret" aria-hidden="true">{openMenu ? '▴' : '▾'}</span>
        </button>
        <button type="button" className="sq-step mini" aria-label="Next level" onClick={() => step(1)}>
          <svg className="step-chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" fill="none" />
          </svg>
        </button>

        {openMenu && (
          <div className="lvl-dropdown" role="listbox">
            <div className="lvl-dd-head">
              <span>{group.toUpperCase()} PROGRAMS ({list.length})</span>
              <span className="dim">{free ? 'FREE MODE' : 'GUIDED'}</span>
            </div>
            {recommendation && (
              <div className="lvl-dd-coach">
                <span className="lvl-dd-coach-txt">
                  COACH · {recommendation.recommendedGroup.toUpperCase()}: {recommendation.headline}
                </span>
                {recommendation.targetLevel.id !== cur?.id && (
                  <button
                    type="button"
                    className="lvl-dd-coach-go"
                    onClick={() => {
                      settings.set({
                        lastGroup: recommendation.recommendedGroup,
                        selectedLevelId: recommendation.targetLevel.id,
                      });
                      setOpenMenu(false);
                    }}
                  >
                    GO ▶
                  </button>
                )}
              </div>
            )}
            <div className="lvl-dd-list" ref={ddListRef}>
              {list.map((lv, i) => {
                const lvOpen = isOpen(lv);
                const p = settings.progress[lv.id];
                const sn = lv.stringIdx !== undefined && lv.stringIdx < tuning.strings.length ? stringDisplayName(tuning, lv.stringIdx) : undefined;
                const isSel = lv.id === cur?.id;
                const showStage = lv.stage && (i === 0 || list[i - 1]?.stage !== lv.stage);
                return (
                  <div key={lv.id}>
                    {showStage && <div className="lvl-dd-stage">{lv.stage}</div>}
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSel}
                      data-lvl-idx={i}
                      className={`lvl-dd-item ${isSel ? 'sel' : ''} ${lvOpen ? '' : 'locked'}`}
                      onClick={() => choose(lv)}
                    >
                      <span className="dd-num">{String(i + 1).padStart(2, '0')}</span>
                      <span className="dd-body">
                        <b>{lvOpen ? '' : '🔒 '}{lv.title}{sn ? ` (${sn})` : ''}</b>
                        {lv.desc && <small>{lv.desc}</small>}
                      </span>
                      <span className={`dd-stat ${p?.passed ? 'ok' : ''}`}>
                        {p ? `${Math.round(p.best * 100)}%${p.passed ? ' ✓' : ''}` : (lvOpen ? 'NEW' : 'LOCKED')}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
