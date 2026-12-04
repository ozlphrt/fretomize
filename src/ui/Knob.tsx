import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, type WheelEvent } from 'react';

interface KnobProps {
  label: string;
  /** value shown inside the VFD readout box to the left of the knob */
  display: string;
  index: number;
  count: number;
  onChange: (index: number) => void;
  wrap?: boolean;
  /** 'dense' = fine radial dial ticks (continuous/multi-step); 'sparse' = discrete tick per option */
  ticks?: 'dense' | 'sparse';
  /** hide the VFD readout box (e.g. standalone volume knob) */
  compact?: boolean;
  hostRef?: RefObject<HTMLDivElement | null>;
  onScreenClick?: () => void;
  hasMenu?: boolean;
  menuOpen?: boolean;
  menuNode?: ReactNode;
}

const MIN_ANGLE = -135;
const MAX_ANGLE = 135;
const DRAG_PX_PER_STEP = 22;

/**
 * Hardware parameter cell: silkscreen label above a recessed VFD readout box on the left
 * paired with a knurled analog rotary knob + radial dial ticks on the right.
 */
export function Knob({
  label,
  display,
  index,
  count,
  onChange,
  wrap = true,
  ticks = 'sparse',
  compact = false,
  hostRef,
  onScreenClick,
  hasMenu = false,
  menuOpen = false,
  menuNode,
}: KnobProps) {
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  const angle = count > 1 ? MIN_ANGLE + ((MAX_ANGLE - MIN_ANGLE) * index) / (count - 1) : 0;

  const step = (d: number) => {
    let i = index + d;
    if (wrap) i = ((i % count) + count) % count;
    else i = Math.max(0, Math.min(count - 1, i));
    if (i !== index) onChange(i);
  };

  const onPointerDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, start: index, moved: false };
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const steps = Math.round((e.clientX - d.x) / DRAG_PX_PER_STEP);
    if (steps !== 0 || d.moved) {
      d.moved = true;
      const i = Math.max(0, Math.min(count - 1, d.start + steps));
      if (i !== index) onChange(i);
    }
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) step(1);
  };
  const onWheel = (e: WheelEvent) => step(e.deltaY < 0 ? 1 : -1);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  };

  const tickCount = ticks === 'dense' ? 21 : Math.min(Math.max(count, 2), 9);
  const tickAngles = Array.from({ length: tickCount }, (_, i) => MIN_ANGLE + ((MAX_ANGLE - MIN_ANGLE) * i) / Math.max(1, tickCount - 1));

  if (compact) {
    return (
      <div className="kunit compact">
        <div className="kunit-label">{label}</div>
        <div
          className="knob-dial"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuetext={display}
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={index}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
          onKeyDown={onKey}
        >
          {tickAngles.map((a, i) => (
            <i key={i} className={`dtick ${ticks === 'dense' ? 'fine' : ''}`} style={{ '--a': `${a}deg` } as CSSProperties} />
          ))}
          <div className="knob" style={{ '--angle': `${angle}deg` } as CSSProperties}>
            <span className="knob-line" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="kunit" ref={hostRef}>
      <div className="kunit-left">
        <div className="kunit-label">{label}</div>
        <div
          className={`kunit-screen ${hasMenu ? `has-menu ${menuOpen ? 'menu-open' : ''}` : ''}`}
          role={hasMenu ? 'button' : undefined}
          aria-haspopup={hasMenu ? 'listbox' : undefined}
          aria-expanded={hasMenu ? menuOpen : undefined}
          onClick={() => (onScreenClick ? onScreenClick() : step(1))}
          title={hasMenu ? 'Click to choose from menu or turn knob' : 'Click or turn knob to change'}
        >
          {hasMenu ? (
            <>
              <span className="kunit-screen-val">{display.toUpperCase()}</span>
              <span className="kunit-caret" aria-hidden="true">{menuOpen ? '▴' : '▾'}</span>
            </>
          ) : (
            display.toUpperCase()
          )}
        </div>
        {menuNode}
      </div>
      <div
        className="knob-dial"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuetext={display}
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={index}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        onKeyDown={onKey}
      >
        {tickAngles.map((a, i) => (
          <i key={i} className={`dtick ${ticks === 'dense' ? 'fine' : ''}`} style={{ '--a': `${a}deg` } as CSSProperties} />
        ))}
        <div className="knob" style={{ '--angle': `${angle}deg` } as CSSProperties}>
          <span className="knob-line" />
        </div>
      </div>
    </div>
  );
}

interface SelectOption<T> {
  value: T;
  label: string;
  group?: string;
}

interface SelectProps<T extends string | number | boolean> {
  label: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (v: T) => void;
  variant?: 'cap' | 'beak';
  legends?: string[];
  subLabel?: string;
  menu?: boolean;
  menuPlacement?: 'down' | 'up';
}

export function KnobSelect<T extends string | number | boolean>({
  label,
  value,
  options,
  onChange,
  menu = false,
  menuPlacement = 'down',
}: SelectProps<T>) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const [open, setOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: globalThis.PointerEvent) => {
      if (hostRef.current && !hostRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDocDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onDocDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const menuNode = menu && open ? (() => {
    const hasGroups = options.some((o) => !!o.group);
    const entries: { kind: 'group' | 'opt'; key: string; group?: string; opt?: SelectOption<T>; idx?: number }[] = [];
    let lastGroup: string | undefined;
    options.forEach((opt, i) => {
      if (hasGroups && opt.group && opt.group !== lastGroup) {
        lastGroup = opt.group;
        entries.push({ kind: 'group', key: `g-${opt.group}`, group: opt.group });
      }
      entries.push({ kind: 'opt', key: `o-${i}`, opt, idx: i });
    });
    return (
      <div className={`kunit-menu ${menuPlacement}`} role="listbox" aria-label={label}>
        {entries.map((entry) =>
          entry.kind === 'group' ? (
            <div key={entry.key} className="kunit-menu-group">{entry.group}</div>
          ) : (
            <button
              key={entry.key}
              type="button"
              role="option"
              aria-selected={entry.idx === index}
              className={`kunit-menu-item ${entry.idx === index ? 'sel' : ''}`}
              onClick={() => {
                onChange(entry.opt!.value);
                setOpen(false);
              }}
            >
              <span className="kunit-menu-lbl">{entry.opt!.label}</span>
              {entry.idx === index && <span className="kunit-menu-chk">✓</span>}
            </button>
          ),
        )}
      </div>
    );
  })() : null;

  return (
    <Knob
      label={label}
      display={options[index]?.label ?? ''}
      index={index}
      count={options.length}
      ticks={options.length > 5 ? 'dense' : 'sparse'}
      onChange={(i) => onChange(options[i].value)}
      hostRef={menu ? hostRef : undefined}
      hasMenu={menu}
      menuOpen={menu && open}
      onScreenClick={menu ? () => setOpen((v) => !v) : undefined}
      menuNode={menuNode}
    />
  );
}

interface NumberProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  ends?: [string, string];
  compact?: boolean;
}

export function KnobNumber({ label, value, min, max, step, onChange, format, compact }: NumberProps) {
  const count = Math.round((max - min) / step) + 1;
  const index = Math.max(0, Math.min(count - 1, Math.round((value - min) / step)));
  return (
    <Knob
      label={label}
      display={format ? format(value) : String(value)}
      index={index}
      count={count}
      wrap={false}
      ticks="dense"
      compact={compact}
      onChange={(i) => onChange(Math.round((min + i * step) * 1000) / 1000)}
    />
  );
}

interface ToggleProps {
  label: string;
  on: boolean;
  onLabel: string;
  offLabel: string;
  onChange: (on: boolean) => void;
  led?: boolean;
  /** inline horizontal slide switch (e.g. Metronome header ON/OFF) */
  inline?: boolean;
}

/** Hardware slide switch with ribbed thumb and glowing amber/red indicator LED. */
export function Toggle({ label, on, onLabel, offLabel, onChange, led = true, inline = false }: ToggleProps) {
  if (inline) {
    return (
      <div className="slide-inline">
        <span className="kunit-label">{on ? onLabel : offLabel}</span>
        <button className={`slide-sw ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
          {led && <i className="slide-led" />}
          <span className="slide-thumb"><i /><i /><i /></span>
        </button>
      </div>
    );
  }
  return (
    <div className="kunit toggle-unit">
      <div className="kunit-left">
        <div className="kunit-label">{label}</div>
        <div className="kunit-screen" onClick={() => onChange(!on)}>{(on ? onLabel : offLabel).toUpperCase()}</div>
      </div>
      <button className={`slide-sw ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
        {led && <i className="slide-led" />}
        <span className="slide-thumb"><i /><i /><i /></span>
      </button>
    </div>
  );
}
