import { positionsForPitchClass, type Position, type Tuning } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, type Accidental } from '../music/notes';

export interface FretMarker {
  string: number;
  fret: number;
  midi: number;
  kind: 'target' | 'hit' | 'wrong';
}

interface Props {
  tuning: Tuning;
  frets?: number;
  highlight?: Position[];
  /** explicit target vs played note markers with crisp colored glows */
  markers?: FretMarker[];
  accidental?: Accidental;
  /** optional fill colour per pitch class (heatmap) */
  colorFor?: (pc: number) => string;
  /** optional fill colour per position (progress map) */
  colorAt?: (p: Position) => string;
  labels?: boolean;
  /** emphasise positions (pulse ring) */
  ring?: boolean;
  /** long, thin strip (full-width hardware-style neck) */
  wide?: boolean;
  /** index of string currently targeted (tinted warm amber in string label + wire) */
  activeString?: number;
  /** non-empty during play sessions; restarts CSS/SVG marker & wire animations per step/result */
  animKey?: string;
  /** optional hover callback for interactive inspection on the Progress Map */
  onHover?: (p: Position | null) => void;
  /** optional click/tap callback for opening detailed analysis of a position */
  onSelect?: (p: Position) => void;
  /** currently inspected position to highlight with an outer focus ring */
  selected?: Position | null;
}

/** Rosewood-style horizontal fretboard; highest string on top. */
export function Fretboard({
  tuning,
  frets = 12,
  highlight = [],
  markers,
  accidental = 'sharp',
  colorFor,
  colorAt,
  labels,
  ring,
  wide,
  activeString,
  animKey,
  onHover,
  onSelect,
  selected,
}: Props) {
  const names = accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES;
  const n = tuning.strings.length;
  const W = wide ? 1300 : 420;
  const left = wide ? 60 : 34;
  const sp = wide ? (n >= 6 ? 20 : n === 5 ? 24 : 30) : (n >= 6 ? 26 : 36);
  const top = wide ? (n >= 6 ? 14 : n === 5 ? 16 : 19) : 24;
  const dotR = wide ? (n >= 6 ? 10 : n === 5 ? 11.8 : 14) : (n >= 6 ? 12 : 15);
  const markerR = wide ? (n >= 6 ? 11 : n === 5 ? 13 : 15.5) : (n >= 6 ? 13 : 16);
  const woodH = top * 2 + (n - 1) * sp - 4;
  const H = woodH + 4 + (wide ? 12 : 0);
  const fw = (W - left - 6) / frets;
  const y = (s: number) => top + (n - 1 - s) * sp;
  const cx = (fret: number) => (fret === 0 ? left - 22 : left + (fret - 0.5) * fw);
  const inlays = [3, 5, 7, 9];
  const midY = top + ((n - 1) * sp) / 2;
  const doubleInlayOff = sp * (n >= 6 ? 1.5 : n === 5 ? 1.1 : 0.85);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="fretboard"
      onMouseLeave={onHover ? () => onHover(null) : undefined}
    >
      <defs>
        <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2b1a12" />
          <stop offset="0.5" stopColor="#3a2418" />
          <stop offset="1" stopColor="#24150e" />
        </linearGradient>
        <linearGradient id="wire" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8a8f9a" />
          <stop offset="0.5" stopColor="#e6e9ef" />
          <stop offset="1" stopColor="#8a8f9a" />
        </linearGradient>
        <linearGradient id="str" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d8dbe2" />
          <stop offset="1" stopColor="#7d828d" />
        </linearGradient>
        <filter id="glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="2.4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="glow-green" x="-80%" y="-80%" width="260%" height="260%">
          <feDropShadow dx="0" dy="0" stdDeviation={wide ? '6.5' : '7.5'} floodColor="#3dff8a" floodOpacity="0.95" />
        </filter>
        <filter id="glow-red" x="-80%" y="-80%" width="260%" height="260%">
          <feDropShadow dx="0" dy="0" stdDeviation={wide ? '6.5' : '7.5'} floodColor="#ff3b1f" floodOpacity="0.95" />
        </filter>
      </defs>

      <rect x={left} y={2} width={W - left - 2} height={woodH} rx={3} fill="url(#wood)" stroke="#120a06" />
      <rect x={left - 5} y={2} width={5} height={woodH} fill="#d9d2bf" />

      {inlays.filter((m) => m <= frets).map((m) => (
        <circle key={m} cx={left + (m - 0.5) * fw} cy={midY} r={4.2} fill="#e9e2d0" opacity={0.82} />
      ))}
      {frets >= 12 && (
        <>
          <circle cx={left + 11.5 * fw} cy={midY - doubleInlayOff} r={4.2} fill="#e9e2d0" opacity={0.82} />
          <circle cx={left + 11.5 * fw} cy={midY + doubleInlayOff} r={4.2} fill="#e9e2d0" opacity={0.82} />
        </>
      )}

      {Array.from({ length: frets }, (_, i) => i + 1).map((f) => (
        <rect key={f} x={left + f * fw - 1} y={2} width={2.2} height={woodH} fill="url(#wire)" />
      ))}

      {wide && Array.from({ length: frets }, (_, i) => i + 1).map((f) => {
        const landmark = f === 3 || f === 5 || f === 7 || f === 9 || f === 12;
        return (
          <text
            key={`fn-${f}`}
            className={landmark ? 'fb-fret-num landmark' : 'fb-fret-num'}
            x={left + (f - 0.5) * fw}
            y={H - 3}
            textAnchor="middle"
            fontFamily="var(--mono)"
            fontSize={10}
            fontWeight={landmark ? 800 : 600}
            fill={landmark ? '#d9b584' : '#6e6256'}
          >
            {f}
          </text>
        );
      })}

      {(() => {
        const hitStrings = animKey
          ? new Set(markers?.filter((m) => m.kind === 'hit').map((m) => m.string))
          : null;
        const wrongStrings = animKey
          ? new Set(markers?.filter((m) => m.kind === 'wrong').map((m) => m.string))
          : null;
        return tuning.strings.map((_, s) => {
          const isActive = activeString === s;
          const gaugeFrac = n > 1 ? (n - 1 - s) / (n - 1) : 0.5;
          const baseH = 0.8 + gaugeFrac * 0.9;
          const h = isActive ? baseH + 0.6 : baseH;
          const flashHit = hitStrings?.has(s);
          const flashWrong = wrongStrings?.has(s);
          return (
            <g key={s}>
              <rect
                x={left - 5}
                y={y(s) - h / 2}
                width={W - left + 3}
                height={h}
                fill={isActive ? '#ffba5a' : 'url(#str)'}
                opacity={isActive ? 0.95 : 1}
              />
              {(flashHit || flashWrong) && (
                <rect
                  key={`sw-${animKey}-${s}`}
                  x={left - 5}
                  y={y(s) - (h + 3.2) / 2}
                  width={W - left + 3}
                  height={h + 3.2}
                  className={flashHit ? 'fb-wire-hit' : 'fb-wire-wrong'}
                />
              )}
              <text
                className={isActive ? 'fb-str-lbl active' : 'fb-str-lbl'}
                x={wide ? 14 : 10}
                y={y(s)}
                dominantBaseline="central"
                textAnchor="middle"
                fontFamily="var(--mono)"
                fontWeight={800}
                fontSize={wide ? (n >= 6 ? 11 : n === 5 ? 12 : 13) : 11}
                fill={isActive ? '#ffb858' : '#8f8172'}
                filter={isActive ? 'url(#glow)' : undefined}
              >
                {tuning.stringNames[s]}
              </text>
            </g>
          );
        });
      })()}

      {highlight.map((p) => {
        const fill = colorAt ? colorAt(p) : colorFor ? colorFor(((p.midi % 12) + 12) % 12) : '#3ddc84';
        const label = names[((p.midi % 12) + 12) % 12];
        const fs = +(dotR * (label.length > 1 ? 1.04 : 1.2)).toFixed(1);
        const isSelected = Boolean(selected && selected.string === p.string && selected.fret === p.fret);
        const interactive = Boolean(onHover || onSelect);
        return (
          <g
            key={`${p.string}-${p.fret}`}
            data-pos={`${p.string}-${p.fret}`}
            filter="url(#glow)"
            style={interactive ? { cursor: 'pointer' } : undefined}
            role={onSelect ? 'button' : undefined}
            tabIndex={onSelect ? 0 : undefined}
            aria-label={onSelect ? `${tuning.stringNames[p.string]} string fret ${p.fret}, ${label}` : undefined}
            onMouseEnter={onHover ? () => onHover(p) : undefined}
            onClick={onSelect ? () => onSelect(p) : undefined}
            onKeyDown={
              onSelect
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect(p);
                    }
                  }
                : undefined
            }
          >
            {isSelected && (
              <circle
                cx={cx(p.fret)}
                cy={y(p.string)}
                r={dotR + 4.2}
                fill="none"
                stroke="#ffbe4d"
                strokeWidth={2.4}
                opacity={0.95}
              />
            )}
            <circle
              cx={cx(p.fret)}
              cy={y(p.string)}
              r={dotR}
              fill={fill}
              stroke={ring || isSelected ? '#fff' : 'rgba(255,255,255,.6)'}
              strokeWidth={ring || isSelected ? 2.2 : 1.2}
            />
            {labels && (
              <text
                x={cx(p.fret)}
                y={y(p.string)}
                dominantBaseline="central"
                fontSize={fs}
                fontWeight={800}
                fontFamily="var(--rounded)"
                textAnchor="middle"
                fill="#ffffff"
                stroke="#07080b"
                strokeWidth={2.2}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {label}
              </text>
            )}
          </g>
        );
      })}

      {(() => {
        if (!animKey || !markers?.length) return null;
        const wrongs = markers.filter((m) => m.kind === 'wrong');
        const targets = markers.filter((m) => m.kind === 'target');
        if (!wrongs.length || !targets.length) return null;
        const w = wrongs[0];
        const wx = cx(w.fret);
        const wy = y(w.string);
        let best = targets[0];
        let bestD = Infinity;
        for (const t of targets) {
          const d = Math.hypot(cx(t.fret) - wx, y(t.string) - wy);
          if (d < bestD) { bestD = d; best = t; }
        }
        const tx = cx(best.fret);
        const ty = y(best.string);
        const mx = (wx + tx) / 2;
        const cyOff = w.string === best.string ? (wy > midY ? -22 : 22) : ((midY - (wy + ty) / 2) * 0.45);
        const ctrlY = (wy + ty) / 2 + cyOff;
        return (
          <path
            key={`arc-${animKey}`}
            className="fb-guide-arc"
            filter="url(#glow)"
            d={`M ${wx.toFixed(1)} ${wy.toFixed(1)} Q ${mx.toFixed(1)} ${ctrlY.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`}
          />
        );
      })()}

      {markers?.map((m) => {
        const isWrong = m.kind === 'wrong';
        const isHit = m.kind === 'hit';
        const fill = isWrong ? '#e82e15' : isHit ? '#20cf68' : '#189649';
        const stroke = isWrong ? '#ffd8d0' : isHit ? '#ffffff' : '#c8ffe0';
        const r = markerR;
        const label = names[((m.midi % 12) + 12) % 12];
        const fs = +(r * (label.length > 1 ? 1.0 : 1.18)).toFixed(1);
        return (
          <g
            key={`m-${animKey ?? 'idle'}-${m.kind}-${m.string}-${m.fret}`}
            transform={`translate(${cx(m.fret)}, ${y(m.string)})`}
          >
            {animKey && isHit && (
              <>
                <circle cx={0} cy={0} r={r} className="fb-ripple fb-ripple-hit" filter="url(#glow-green)" />
                <circle cx={0} cy={0} r={r} className="fb-ripple fb-ripple-hit-2" filter="url(#glow-green)" />
              </>
            )}
            {animKey && isWrong && (
              <>
                <circle cx={0} cy={0} r={r} className="fb-ripple fb-ripple-wrong" filter="url(#glow-red)" />
                <circle cx={0} cy={0} r={r} className="fb-ripple fb-ripple-wrong-2" filter="url(#glow-red)" />
              </>
            )}
            {animKey && !isHit && !isWrong && (
              <circle cx={0} cy={0} r={r} className="fb-ripple fb-ripple-target" filter="url(#glow-green)" />
            )}
            <g className={animKey ? `fb-dot fb-dot-${m.kind}` : undefined} filter={isWrong ? 'url(#glow-red)' : 'url(#glow-green)'}>
              <circle cx={0} cy={0} r={r} fill={fill} stroke={stroke} strokeWidth={isHit || isWrong ? 2.4 : 1.8} />
              <text
                x={0}
                y={0}
                dominantBaseline="central"
                fontSize={fs}
                fontWeight={900}
                fontFamily="var(--rounded)"
                textAnchor="middle"
                fill="#ffffff"
                stroke="#050709"
                strokeWidth={2.4}
                strokeLinejoin="round"
                paintOrder="stroke"
              >
                {label}
              </text>
            </g>
          </g>
        );
      })}
    </svg>
  );
}

export { positionsForPitchClass };
