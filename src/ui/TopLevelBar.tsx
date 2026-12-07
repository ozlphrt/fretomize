import { useEffect, useRef, useState } from 'react';
import { getLevels, isUnlocked, type Level } from '../drill/levels';
import { getTuning, stringDisplayName } from '../music/fretboard';
import { useSettings } from '../store/settings';

const GROUPS: { id: NonNullable<Level['group']>; short: string }[] = [
  { id: 'lessons', short: 'LESSONS' },
  { id: 'trials', short: 'TRIALS' },
  { id: 'clinic', short: 'CLINIC' },
];

export function TopLevelBar() {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const levels = getLevels(tuning.strings.length);
  const group = ((settings.lastGroup as NonNullable<Level['group']>) || 'lessons');
  const free = settings.freeMode;
  const list = levels.filter((l) => l.group === group);
  const [openMenu, setOpenMenu] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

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
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            className={group === g.id ? 'active' : ''}
            onClick={() => setGroup(g.id)}
          >
            {g.short}
          </button>
        ))}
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
            <div className="lvl-dd-list">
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
