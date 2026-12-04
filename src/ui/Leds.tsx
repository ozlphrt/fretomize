import type { CSSProperties } from 'react';

/** Horizontal LED level bar (warm yellowish-amber synth tone), value 0..1. */
export function LedBar({ value, segments = 24 }: { value: number; segments?: number }) {
  const lit = Math.round(Math.max(0, Math.min(1, value)) * segments);
  return (
    <div className="ledbar">
      {Array.from({ length: segments }, (_, i) => (
        <i key={i} className={i < lit ? 'on' : ''} style={{ '--c': 'var(--led-amber)' } as CSSProperties} />
      ))}
    </div>
  );
}

/** Centre-zero cents meter, -50..+50, like a hardware tuner. */
export function CentsMeter({ cents, active }: { cents: number; active: boolean }) {
  const n = 31; // odd so the middle LED is the "in tune" one
  const mid = (n - 1) / 2;
  const pos = Math.round(mid + (Math.max(-50, Math.min(50, cents)) / 50) * mid);
  return (
    <div className="centsmeter">
      <div className="leds">
        {Array.from({ length: n }, (_, i) => {
          const d = Math.abs(i - mid);
          const color = d === 0 ? 'var(--led-green)' : d <= 3 ? 'var(--led-amber)' : 'var(--led-red)';
          const on = active && (i === pos || (d === 0 && Math.abs(pos - mid) <= 1));
          return <i key={i} className={`${on ? 'on' : ''} ${d === 0 ? 'center' : ''}`} style={{ '--c': color } as CSSProperties} />;
        })}
      </div>
      <div className="scale"><span>♭ −50</span><span>0</span><span>+50 ♯</span></div>
    </div>
  );
}

/** Vertical LED level columns (bottom green, then amber, top red), like a hardware meter bridge. */
export function LedColumns({ items, segments = 10 }: { items: { label: string; value: number }[]; segments?: number }) {
  return (
    <div className="ledcols">
      {items.map((it) => {
        const lit = Math.round(Math.max(0, Math.min(1, it.value)) * segments);
        return (
          <div className="ledcol" key={it.label}>
            <div className="ledcol-label">{it.label}</div>
            <div className="ledcol-bar">
              {Array.from({ length: segments }, (_, k) => {
                const i = segments - 1 - k; // k=0 is the top segment
                const p = i / segments;
                const color = p < 0.55 ? 'var(--led-green)' : p < 0.8 ? 'var(--led-amber)' : 'var(--led-red)';
                return <i key={k} className={i < lit ? 'on' : ''} style={{ '--c': color } as CSSProperties} />;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Transposed horizontal LED meter rows (left-to-right green → amber → red), stacked under the note CRT. */
export function LedRows({ items, segments = 14 }: { items: { label: string; value: number }[]; segments?: number }) {
  return (
    <div className="ledrows">
      {items.map((it) => {
        const lit = Math.round(Math.max(0, Math.min(1, it.value)) * segments);
        return (
          <div className="ledrow" key={it.label}>
            <span className="ledrow-label">{it.label}</span>
            <div className="ledrow-bar">
              {Array.from({ length: segments }, (_, i) => {
                const p = i / segments;
                const color = p < 0.55 ? 'var(--led-green)' : p < 0.8 ? 'var(--led-amber)' : 'var(--led-red)';
                return <i key={i} className={i < lit ? 'on' : ''} style={{ '--c': color } as CSSProperties} />;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
