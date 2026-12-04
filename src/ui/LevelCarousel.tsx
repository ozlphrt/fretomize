import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Level } from '../drill/levels';

interface Props {
  levels: Level[];
  progress: Record<string, { best: number; passed: boolean }>;
  isOpen: (l: Level) => boolean;
  stringName: (l: Level) => string | undefined;
  /** change this to re-centre on the first unfinished level */
  resetKey: string;
  /** called whenever the front card changes */
  onActiveChange?: (l: Level) => void;
  onStart: (l: Level) => void;
}

const CARD_REM = 17; // card width in rem so the ring scales with the window

/** Revolving 3D drum: cards sit on a ring behind glass; swipe, keys, arrows or click to spin. */
export function LevelCarousel({ levels, progress, isOpen, stringName, resetKey, onActiveChange, onStart }: Props) {
  const n = levels.length;
  const firstTodo = Math.max(0, levels.findIndex((l) => isOpen(l) && !progress[l.id]?.passed));
  const [rot, setRot] = useState(firstTodo);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);

  useEffect(() => {
    const i = levels.findIndex((l) => isOpen(l) && !progress[l.id]?.passed);
    setRot(Math.max(0, i));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  const active = ((rot % n) + n) % n;
  const theta = 360 / n;
  const radius = n > 2 ? CARD_REM / 2 / Math.tan(Math.PI / n) + 1.5 : 9; // rem

  useEffect(() => {
    if (levels[active]) onActiveChange?.(levels[active]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, resetKey, levels]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') setRot((r) => r + 1);
      else if (e.key === 'ArrowLeft') setRot((r) => r - 1);
      else if (e.key === 'Enter') {
        const lv = levels[active];
        if (lv && isOpen(lv)) onStart(lv);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function go(target: number) {
    // spin the shortest way round the ring
    const diff = ((target - active + n + n / 2) % n) - n / 2;
    setRot(rot + Math.round(diff));
  }

  const keys = [-3, -2, -1, 1, 2, 3];

  return (
    <div className="carousel">
      <div className="drum">
        <div className="drum-cap left" />
        <div
          className="stage"
          onPointerDown={(e) => { drag.current = { x: e.clientX, moved: false }; }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const dx = e.clientX - drag.current.x;
            if (Math.abs(dx) > 40) {
              setRot((r) => r + (dx < 0 ? 1 : -1));
              drag.current = { x: e.clientX, moved: true };
            }
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerLeave={() => { drag.current = null; }}
        >
          <div className="ring" style={{ width: `${CARD_REM}rem`, height: '8.6rem', transform: `translateZ(${-radius}rem) rotateY(${-rot * theta}deg)` } as CSSProperties}>
            {levels.map((lv, i) => {
              const off = ((i - active + n + n / 2) % n) - n / 2;
              const ok = isOpen(lv);
              const lp = progress[lv.id];
              const sName = stringName(lv);
              const dist = Math.abs(off);
              return (
                <div
                  key={lv.id}
                  className={`card3d ${dist === 0 ? 'front' : ''} ${ok ? '' : 'locked'} ${lp?.passed ? 'done' : ''}`}
                  style={{
                    transform: `rotateY(${i * theta}deg) translateZ(${radius}rem)`,
                    opacity: dist > 2 ? 0 : dist === 2 ? 0.4 : dist === 1 ? 0.8 : 1,
                    pointerEvents: dist > 2 ? 'none' : 'auto',
                  } as CSSProperties}
                  onClick={() => { if (!drag.current?.moved) go(i); }}
                >
                  {!ok && <span className="lock" aria-label="locked">{'\u{1F512}'}</span>}
                  <em className="idx">{String(i + 1).padStart(2, '0')}</em>
                  <b>{lv.title}{sName ? ` (${sName})` : ''}</b>
                  {lp ? <i className="best">best {(lp.best * 100).toFixed(0)}%</i> : <i className="best">&nbsp;</i>}
                </div>
              );
            })}
          </div>
        </div>
        <div className="drum-cap right" />
      </div>

      <div className="drum-keys">
        {keys.slice(0, 3).map((k) => (
          <button key={k} className="sq-key" aria-label={`Back ${-k}`} onClick={() => setRot(rot + k)} />
        ))}
        <div className="led-progress" role="presentation">
          {levels.map((lv, i) => (
            <i key={lv.id} className={`${i === active ? 'on' : ''} ${progress[lv.id]?.passed ? 'done' : ''}`} onClick={() => go(i)} />
          ))}
        </div>
        {keys.slice(3).map((k) => (
          <button key={k} className="sq-key" aria-label={`Forward ${k}`} onClick={() => setRot(rot + k)} />
        ))}
      </div>
    </div>
  );
}
