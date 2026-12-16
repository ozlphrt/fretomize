import { useEffect, useRef, useState } from 'react';
import { engine } from '../audio/engine';
import { nearestNote, noteName } from '../music/notes';
import { getTuning, positionsForMidi, TUNINGS, type Position } from '../music/fretboard';
import { onsetMinLevel, useSettings } from '../store/settings';
import { SevenSeg } from './SevenSeg';
import { KnobNumber, KnobSelect, Toggle } from './Knob';
import { Fretboard } from './Fretboard';
import { stepVuSpring, type VuSpringState } from './vuSpring';
import { formatFrettedPositions, matchOpenString } from './tunerMatch';

export interface TunerReadingInfo {
  reading: { midi: number; cents: number; freq: number } | null;
  inTune: boolean;
  positions: Position[];
}

/** Authentic backlit studio analog VU meter (-50 .. +50 cents), dynamically scaled to fill its window. */
function AnalogVuMeter({
  cents,
  active,
  inTune,
  a4,
}: {
  cents: number;
  active: boolean;
  inTune: boolean;
  a4: number;
}) {
  const glassRef = useRef<HTMLDivElement>(null);
  const [H, setH] = useState(300);
  const W = 500;
  const isLight = useSettings((s) => s.theme === 'light');

  useEffect(() => {
    const el = glassRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const nextH = Math.max(180, Math.min(540, Math.round(W * (r.height / r.width))));
        setH(nextH);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cx = 250;
  const topApexY = Math.round(Math.max(48, H * 0.19));
  const cy = Math.round(Math.max(H + 42, topApexY + 296));
  const rArc = cy - topApexY;
  const maxDeg = Math.min(39, (Math.asin(Math.min(0.82, 206 / rArc)) * 180) / Math.PI);
  const clamped = active ? Math.max(-50, Math.min(50, cents)) : -52.5;
  const angle = (clamped / 50) * maxDeg;
  const scaleK = 1 + Math.max(0, H - 220) * 0.0012;

  const shadowRef = useRef<SVGGElement>(null);
  const needleRef = useRef<SVGGElement>(null);
  const springRef = useRef<VuSpringState>({ angle: (-52.5 / 50) * maxDeg, velocity: 0 });
  const targetRef = useRef({ angle, cx, cy });
  const rafRef = useRef<number | null>(null);
  targetRef.current = { angle, cx, cy };

  useEffect(() => {
    const applyTransform = (a: number, x: number, y: number) => {
      const aStr = a.toFixed(2);
      shadowRef.current?.setAttribute('transform', `translate(3 5) rotate(${aStr} ${x} ${y})`);
      needleRef.current?.setAttribute('transform', `rotate(${aStr} ${x} ${y})`);
    };

    const s = springRef.current;
    if (s.angle === angle && s.velocity === 0) {
      applyTransform(angle, cx, cy);
      return;
    }

    if (rafRef.current !== null) return;
    let lastT = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastT) / 1000;
      lastT = now;
      const cur = targetRef.current;
      const next = stepVuSpring(springRef.current, cur.angle, dt);
      springRef.current = next;
      applyTransform(next.angle, cur.cx, cur.cy);
      if (next.angle !== cur.angle || next.velocity !== 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [angle, cx, cy]);

  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
  }, []);

  const pt = (deg: number, r: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)] as const;
  };
  const arcPath = (a1: number, a2: number, r: number) => {
    const [x1, y1] = pt(a1, r);
    const [x2, y2] = pt(a2, r);
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };
  const majorTicks = [-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50];
  const minorTicks = Array.from({ length: 51 }, (_, i) => -50 + i * 2);
  const greenDeg = (3 / 50) * maxDeg;
  const [zeroTopX, zeroTopY] = pt(0, rArc + 9 * scaleK);
  const vuY = Math.round(topApexY + (H - 36 - topApexY) * 0.58);
  const subY = vuY + Math.round(18 * scaleK);
  const innerApexY = topApexY + 22 * scaleK;
  const vuTopY = vuY - 18 * scaleK;
  const tuneCy = Math.round(innerApexY + (vuTopY - innerApexY) * 0.36);
  const shroudTop = H - Math.round(Math.min(46, H * 0.15));

  return (
    <div className={`vu-bezel ${active ? 'active' : ''} ${inTune ? 'intune' : ''}`}>
      <div className="vu-glass" ref={glassRef}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="vu-svg"
          aria-label="Analog cents VU meter"
        >
          <defs>
            <clipPath id="vuDynamicClip">
              <rect x="0" y="0" width={W} height={H} />
            </clipPath>
            {/* Matte dark movement shroud */}
            <linearGradient id="vuShroud" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={isLight ? '#d8d5ce' : '#383838'} />
              <stop offset="42%" stopColor={isLight ? '#a8a39a' : '#1c1c1c'} />
              <stop offset="100%" stopColor={isLight ? '#7a766e' : '#080808'} />
            </linearGradient>
            <filter id="vuShadowBlur" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="1.6" />
            </filter>
            <filter id="vuLedGlow" x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="2.5" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <g clipPath="url(#vuDynamicClip)">
            {/* Subtle secondary inner calibration arc */}
            <path
              d={arcPath(-(maxDeg + 1), maxDeg + 1, rArc - 22 * scaleK)}
              fill="none"
              stroke={isLight ? 'rgba(60, 38, 16, 0.22)' : 'rgba(255, 184, 92, 0.22)'}
              strokeWidth="1.1"
            />

            {/* Main VU scale arc: warm champagne-amber (-50..0), emerald (-3..+3), crimson (+3..+50) */}
            <path d={arcPath(-maxDeg, -greenDeg, rArc)} fill="none" stroke={isLight ? '#2b1e12' : '#f0be78'} strokeWidth={2.4 * scaleK} strokeLinecap="round" />
            <path
              d={arcPath(-greenDeg, greenDeg, rArc)}
              fill="none"
              stroke={isLight ? (inTune ? '#16a34a' : '#15803d') : (inTune ? '#5eff9a' : '#28c766')}
              strokeWidth={6.5 * scaleK}
              strokeLinecap="butt"
              filter={inTune ? 'url(#vuLedGlow)' : undefined}
            />
            <path d={arcPath(greenDeg, maxDeg, rArc)} fill="none" stroke={isLight ? '#cc291b' : '#ee3b28'} strokeWidth={6 * scaleK} strokeLinecap="round" />

            {/* Graduated ticks & tangentially rotated outer numbers */}
            {minorTicks.map((v) => {
              const a = (v / 50) * maxDeg;
              const isMaj = majorTicks.includes(v);
              const isMid = !isMaj && v % 10 !== 0 && v % 5 === 0;
              const lenIn = (isMaj ? 15 : isMid ? 9.5 : 5.5) * scaleK;
              const lenOut = (isMaj ? 4.5 : 1.5) * scaleK;
              const [x1, y1] = pt(a, rArc - lenIn);
              const [x2, y2] = pt(a, rArc + lenOut);
              const [lx, ly] = pt(a, rArc + 20 * scaleK);
              const isRed = v > 3;
              const isZero = v === 0;
              const strokeCol = isLight
                ? (isZero ? (inTune ? '#16a34a' : '#15803d') : isRed ? '#c82316' : '#2b1e12')
                : (isZero ? (inTune ? '#5eff9a' : '#35d975') : isRed ? '#f24835' : '#f0be78');
              const lblCol = isLight
                ? (isZero ? (inTune ? '#16a34a' : '#15803d') : isRed ? '#c82316' : '#2b1e12')
                : (isZero ? (inTune ? '#5eff9a' : '#3ee07d') : isRed ? '#ff5c47' : '#ffca80');
              return (
                <g key={v}>
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke={strokeCol}
                    strokeWidth={(isMaj ? 2.2 : isMid ? 1.35 : 0.85) * scaleK}
                    opacity={isMaj ? 0.96 : isMid ? 0.72 : 0.46}
                  />
                  {isMaj && (
                    <text
                      x={lx}
                      y={ly + 3.5}
                      textAnchor="middle"
                      fontSize={(isZero ? 14 : 12) * scaleK}
                      fontWeight="800"
                      fontFamily="var(--mono)"
                      fill={lblCol}
                      transform={`rotate(${a.toFixed(2)} ${lx.toFixed(1)} ${ly.toFixed(1)})`}
                    >
                      {isZero ? '0' : v > 0 ? `+${v}` : v}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Downward emerald calibration triangle above 0 */}
            <polygon
              points={`${zeroTopX - 4.5 * scaleK},${zeroTopY - 4 * scaleK} ${zeroTopX + 4.5 * scaleK},${zeroTopY - 4 * scaleK} ${zeroTopX},${zeroTopY + 3 * scaleK}`}
              fill={isLight ? (inTune ? '#16a34a' : '#15803d') : (inTune ? '#5eff9a' : '#35d975')}
            />

            {/* Corner legends & centered dial TUNE jewel LED */}
            <text x="24" y="34" fontSize={12 * scaleK} fontWeight="800" fontFamily="var(--rounded)" fill={isLight ? '#3b2814' : '#ffbe66'} letterSpacing="1.8">
              ♭ FLAT
            </text>
            <circle
              cx={cx}
              cy={tuneCy}
              r={5.5 * scaleK}
              fill={isLight ? (inTune ? '#22c55e' : '#dfd2b5') : (inTune ? '#4dff91' : '#24160c')}
              stroke={isLight ? (inTune ? '#15803d' : '#8c7a5c') : (inTune ? '#1a5c32' : '#4a3520')}
              strokeWidth="1.5"
              filter={inTune ? 'url(#vuLedGlow)' : undefined}
            />
            <text
              x={cx}
              y={tuneCy + 15 * scaleK}
              textAnchor="middle"
              fontSize={9 * scaleK}
              fontWeight="800"
              fontFamily="var(--rounded)"
              fill={isLight ? (inTune ? '#15803d' : '#5e462c') : (inTune ? '#5eff9a' : 'rgba(255, 184, 92, 0.68)')}
              letterSpacing="1.2"
            >
              TUNE
            </text>
            <text x="476" y="34" textAnchor="end" fontSize={12 * scaleK} fontWeight="800" fontFamily="var(--rounded)" fill={isLight ? '#c82316' : '#ff5c47'} letterSpacing="1.8">
              SHARP ♯
            </text>

            {/* Iconic studio VU dial branding */}
            <text
              x={cx}
              y={vuY}
              textAnchor="middle"
              fontSize={Math.round(22 * scaleK)}
              fontWeight="900"
              fontFamily="var(--rounded)"
              fill={isLight ? '#3b2814' : '#ffd394'}
              letterSpacing="6"
            >
              VU
            </text>
            <text
              x={cx}
              y={subY}
              textAnchor="middle"
              fontSize={10 * scaleK}
              fontWeight="700"
              fontFamily="var(--mono)"
              fill={isLight ? '#5e462c' : 'rgba(255, 184, 92, 0.72)'}
              letterSpacing="1.4"
            >
              CENTS · A4 = {a4} Hz
            </text>

            {/* Cast needle shadow on dark backlit dial face */}
            <g
              ref={shadowRef}
              transform={`translate(3 5) rotate(${springRef.current.angle.toFixed(2)} ${cx} ${cy})`}
              filter="url(#vuShadowBlur)"
            >
              <polygon
                points={`${cx - 2.6},${cy - 48} ${cx + 2.6},${cy - 48} ${cx + 0.6},${cy - rArc - 12} ${cx - 0.6},${cy - rArc - 12}`}
                fill={isLight ? 'rgba(40, 24, 8, 0.28)' : 'rgba(0, 0, 0, 0.62)'}
              />
            </g>

            {/* Knife-edge studio pointer needle (warm ivory shaft + crimson/emerald tip) */}
            <g
              ref={needleRef}
              transform={`rotate(${springRef.current.angle.toFixed(2)} ${cx} ${cy})`}
            >
              <polygon
                points={`${cx - 2.8},${cy - 48} ${cx + 2.8},${cy - 48} ${cx + 1.15},${cy - rArc + 28} ${cx - 1.15},${cy - rArc + 28}`}
                fill={isLight ? '#1b1714' : '#f5e6cc'}
              />
              <polygon
                points={`${cx - 1.15},${cy - rArc + 28} ${cx + 1.15},${cy - rArc + 28} ${cx + 0.55},${cy - rArc - 12} ${cx - 0.55},${cy - rArc - 12}`}
                fill={isLight ? (inTune ? '#16a34a' : '#d92616') : (inTune ? '#4dff91' : '#ff4832')}
              />
            </g>

            {/* Matte-black lower movement shroud flush with bottom frame edge */}
            <path d={`M 164 ${H + 2} Q 250 ${shroudTop} 336 ${H + 2} Z`} fill="url(#vuShroud)" stroke={isLight ? '#635f58' : '#4a4036'} strokeWidth="1.4" />
            <circle cx="198" cy={H - 10} r="3.2" fill={isLight ? '#e8e5de' : '#8c8c8c'} stroke={isLight ? '#57534b' : '#111'} strokeWidth="1" />
            <line x1="196" y1={H - 12} x2="200" y2={H - 8} stroke={isLight ? '#4f4b44' : '#222'} strokeWidth="1" />
            <circle cx="302" cy={H - 10} r="3.2" fill={isLight ? '#e8e5de' : '#8c8c8c'} stroke={isLight ? '#57534b' : '#111'} strokeWidth="1" />
            <line x1="300" y1={H - 8} x2="304" y2={H - 12} stroke={isLight ? '#4f4b44' : '#222'} strokeWidth="1" />
          </g>
        </svg>
      </div>
    </div>
  );
}

export function Tuner({
  embedded = false,
  paused = false,
  onReadingChange,
}: {
  embedded?: boolean;
  paused?: boolean;
  onReadingChange?: (info: TunerReadingInfo) => void;
} = {}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const a4 = useSettings((s) => s.a4);
  const accidental = useSettings((s) => s.accidental);
  const deviceId = useSettings((s) => s.deviceId);
  const setA4 = (v: number) => useSettings.getState().set({ a4: v });
  const tuningId = useSettings((s) => s.tuningId);
  const setTuningId = (v: string) => useSettings.getState().set({ tuningId: v });
  const [reading, setReading] = useState<{ midi: number; cents: number; freq: number } | null>(null);
  const lastSeen = useRef(0);
  const freqWin = useRef<number[]>([]);
  const smoothFreq = useRef<number | null>(null);
  const ownedGenRef = useRef(0);
  const userOffRef = useRef(false);
  const tuning = getTuning(tuningId);

  useEffect(() => {
    return engine.onStateChange((isOn, gen) => {
      if (!isOn && ownedGenRef.current > 0 && (gen === ownedGenRef.current || gen === 0)) {
        ownedGenRef.current = 0;
        setRunning(false);
        setReading(null);
      }
    });
  }, []);

  useEffect(() => {
    if (!running) {
      freqWin.current = [];
      smoothFreq.current = null;
      return;
    }
    return engine.subscribe((f) => {
      if (f.freq) {
        const { roomGate, noiseFloor } = useSettings.getState();
        if (roomGate === 'noisy' && (f.clarity < 0.72 || f.rms < onsetMinLevel(noiseFloor, tuning.category, 'noisy') * 0.55)) {
          return;
        }
        if (smoothFreq.current !== null && f.clarity < 0.62) return;
        const stale = f.t - lastSeen.current > 200;
        const jumped = smoothFreq.current !== null
          && Math.abs(1200 * Math.log2(f.freq / smoothFreq.current)) > 80;
        if (stale || jumped) {
          freqWin.current = [f.freq];
          smoothFreq.current = f.freq;
        } else {
          freqWin.current.push(f.freq);
          if (freqWin.current.length > 5) freqWin.current.shift();
          const sorted = [...freqWin.current].sort((a, b) => a - b);
          const med = sorted[sorted.length >> 1];
          const centsDelta = smoothFreq.current !== null
            ? Math.abs(1200 * Math.log2(med / smoothFreq.current))
            : 0;
          smoothFreq.current = smoothFreq.current !== null && centsDelta <= 45
            ? smoothFreq.current + 0.55 * (med - smoothFreq.current)
            : med;
        }
        lastSeen.current = f.t;
        const n = nearestNote(smoothFreq.current, a4);
        setReading({ ...n, freq: smoothFreq.current });
      } else if (f.t - lastSeen.current > 600) {
        freqWin.current = [];
        smoothFreq.current = null;
        setReading(null);
      }
    });
  }, [running, a4]);

  useEffect(() => {
    if (paused) {
      const g = ownedGenRef.current;
      ownedGenRef.current = 0;
      setRunning(false);
      setReading(null);
      if (g > 0) void engine.stop(g);
      return;
    }
    if (userOffRef.current) return;

    let cancelled = false;
    let localGen = 0;
    const startAuto = async () => {
      try {
        const { tuningId: tid } = useSettings.getState();
        const gen = await engine.start(deviceId || undefined, getTuning(tid).category);
        if (cancelled) {
          if (gen > 0) await engine.stop(gen);
          return;
        }
        if (gen > 0) {
          localGen = gen;
          ownedGenRef.current = gen;
          setRunning(true);
          setError('');
        } else {
          setRunning(false);
        }
      } catch (e) {
        if (!cancelled) {
          setRunning(false);
          setError((e as Error).message);
        }
      }
    };
    void startAuto();
    return () => {
      cancelled = true;
      const g = localGen;
      if (g > 0) {
        if (ownedGenRef.current === g) ownedGenRef.current = 0;
        void engine.stop(g);
      }
    };
  }, [paused, deviceId]);

  useEffect(() => {
    if (running) engine.setMode(tuning.category);
  }, [running, tuning.category]);

  async function toggle() {
    try {
      if (running) {
        userOffRef.current = true;
        const g = ownedGenRef.current;
        ownedGenRef.current = 0;
        setRunning(false);
        setReading(null);
        if (g > 0) await engine.stop(g);
        else await engine.stop();
      } else {
        userOffRef.current = false;
        const gen = await engine.start(deviceId || undefined, tuning.category);
        if (gen > 0) {
          ownedGenRef.current = gen;
          setRunning(true);
        }
      }
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // Open-string pegs light up only when tuning an actual open string (plus 1-oct-up allowance
  // on sub-50 Hz lowest bass strings). Fretted notes display exact octave + fretboard spots.
  const openMatch = reading ? matchOpenString(reading.freq, tuning, a4) : null;
  const inTune = !!(reading && Math.abs(reading.cents) <= 5);

  const tunerPos = reading ? positionsForMidi(reading.midi, tuning) : [];

  useEffect(() => {
    onReadingChange?.({ reading, inTune, positions: tunerPos });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reading, inTune, tuningId]);

  useEffect(() => {
    return () => {
      onReadingChange?.({ reading: null, inTune: false, positions: [] });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tunerPanel = (
    <section className="module p-tuner-single">
        <header className="live-head">
          <div className="live-head-l">
            <span className="live-title">CHROMATIC TUNER</span>
            {reading && (
              <span className="step-pill">
                {reading.freq.toFixed(1)} Hz · {reading.cents > 0 ? '+' : ''}{reading.cents.toFixed(0)} ct
              </span>
            )}
          </div>
          <div className="live-head-r">
            <span className="status">
              <i className={`dot ${running ? (inTune ? 'result' : 'listen') : ''}`} />
              {running ? (reading ? (inTune ? 'IN TUNE' : 'TRACKING') : 'LISTENING') : 'STANDBY'}
            </span>
          </div>
        </header>

        <div className="tuner-body">
          <div className="tuner-twin-monitors">
            <div className={`crt hero with-meters tuner-note-box ${inTune ? 'pass' : ''}`}>
              <div className="crt-glass">
                <div className="crt-top-bar">
                  <span className="crt-cap">
                    {reading ? `OCTAVE ${Math.floor(reading.midi / 12) - 1} · A4=${a4}` : `REF A4=${a4} HZ`}
                  </span>
                  <span className="crt-cap">
                    {reading ? `${reading.freq.toFixed(1)} HZ · ${reading.cents > 0 ? '+' : ''}${reading.cents.toFixed(0)} CT` : 'CHROMATIC'}
                  </span>
                </div>
                <div className="crt-note-slot">
                  <SevenSeg text={reading ? noteName(reading.midi, accidental) : '--'} color={inTune ? '#5eff9a' : '#ffa63a'} />
                </div>
                <div className="tuner-crt-footer">
                  <div className="pegs tuner-pegs" data-strings={tuning.strings.length}>
                    {tuning.strings.map((m, i) => (
                      <span key={i} className={`peg ${openMatch?.stringIdx === i ? 'on' : ''}`}>{tuning.stringNames[i] ?? noteName(m)}</span>
                    ))}
                  </div>
                  <div className="tuner-msg">
                    {error ? (
                      <span className="chip bad">{error}</span>
                    ) : openMatch ? (
                      <span className={`chip ${Math.abs(openMatch.cents) <= 5 ? 'good' : 'neutral'}`}>
                        Open {tuning.stringNames[openMatch.stringIdx] ?? noteName(openMatch.openMidi)} · {openMatch.cents > 0 ? '+' : ''}{openMatch.cents.toFixed(0)} ct
                        {openMatch.octShift !== 0 ? ' (1 oct up)' : ''}
                      </span>
                    ) : reading ? (
                      <span className={`chip ${inTune ? 'good' : 'neutral'}`}>
                        {formatFrettedPositions(reading.midi, tunerPos, tuning, accidental)}
                      </span>
                    ) : (
                      <span className="chip neutral">
                        {running ? 'Pluck any open string to tune…' : 'Switch INPUT ON to resume tuner'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <AnalogVuMeter cents={reading?.cents ?? 0} active={!!reading} inTune={inTune} a4={a4} />
          </div>

          <div className="tuner-bottom-bar">
            <Toggle label="INPUT" on={running} onLabel="ON" offLabel="OFF" led onChange={() => void toggle()} />
            <KnobNumber label="REF A4" value={a4} min={432} max={448} step={1} onChange={setA4} format={(v) => `${v} Hz`} />
            <KnobSelect
              label="TUNING"
              value={tuningId}
              onChange={setTuningId}
              menu
              menuPlacement="up"
              options={TUNINGS.map((t) => ({
                value: t.id,
                label: t.name,
                group: t.category === 'bass' ? 'Bass Guitars' : 'Electric / Acoustic Guitars',
              }))}
            />
          </div>
        </div>
    </section>
  );

  if (embedded) return tunerPanel;

  return (
    <div className="rack tuner-single">
      {tunerPanel}

      <div className="strip">
        <Fretboard tuning={tuning} highlight={tunerPos} colorAt={() => (inTune ? '#3dff8a' : '#ffa63a')} labels={!!reading} wide />
      </div>
    </div>
  );
}
