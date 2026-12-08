import { useEffect, useRef, useState } from 'react';
import { LOOKAHEAD_BEATS, TRAIL_BEATS, type HighwayGrade, type HighwayNote, type HighwayNoteStatus } from '../jam/highway';
import type { JamTrack } from '../jam/tracks';
import { stringDisplayName, type Tuning } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, type Accidental } from '../music/notes';

export interface HighwayFeedbackEvent {
  id: number;
  string: number;
  grade: HighwayGrade;
  label: string;
}

export interface HighwayLaneFlash {
  string: number;
  tone: 'perfect' | 'great' | 'good' | 'bad';
  seq: number;
}

const HIT_X_PCT = 16;

function xForBeat(beat: number, curBeat: number): number {
  return HIT_X_PCT + ((beat - curBeat) / LOOKAHEAD_BEATS) * (100 - HIT_X_PCT);
}

export function JamHighway({
  tuning,
  track,
  notes,
  noteStates,
  currentTime,
  playing,
  accidental,
  hideFrets,
  stringFilter,
  activeChordName,
  nextChordName,
  feedbacks,
  activeLaneFlash,
}: {
  tuning: Tuning;
  track: JamTrack;
  notes: readonly HighwayNote[];
  noteStates: Readonly<Record<string, HighwayNoteStatus>>;
  currentTime: number;
  speed: number;
  playing: boolean;
  accidental: Accidental;
  hideFrets: boolean;
  stringFilter: number;
  activeChordName: string;
  nextChordName: string;
  feedbacks: readonly HighwayFeedbackEvent[];
  activeLaneFlash: HighwayLaneFlash | null;
}) {
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const [lanesWidth, setLanesWidth] = useState<number>(960);

  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 40) setLanesWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pcNames = accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES;
  const bpm = Math.max(30, track.bpm || 90);
  const beatDur = 60 / bpm;
  const firstBeat = track.firstBeatSec ?? 0;
  const curBeat = (currentTime - firstBeat) / beatDur;
  const xPxForBeat = (beat: number) =>
    Math.round((xForBeat(beat, curBeat) / 100) * lanesWidth * 2) / 2;

  // Top-to-bottom matches Fretboard component (highest-pitched string on top, lowest on bottom)
  const nStrings = tuning.strings.length;
  const laneOrder = Array.from({ length: nStrings }, (_, i) => nStrings - 1 - i);
  const laneIndexForString = (s: number) => nStrings - 1 - s;

  const beatStart = Math.floor(curBeat - TRAIL_BEATS);
  const beatEnd = Math.ceil(curBeat + LOOKAHEAD_BEATS + 0.5);
  const gridBeats: { beat: number; isBar: boolean; barNum: number; xPct: number; xPx: number }[] = [];
  for (let b = Math.max(0, beatStart); b <= beatEnd; b++) {
    const xPct = xForBeat(b, curBeat);
    if (xPct < 4 || xPct > 101) continue;
    const isBar = b % 4 === 0;
    gridBeats.push({ beat: b, isBar, barNum: Math.floor(b / 4) + 1, xPct, xPx: xPxForBeat(b) });
  }

  const visibleNotes = notes.filter(
    (n) => n.beatIndex + n.durationBeats >= curBeat - TRAIL_BEATS && n.beatIndex <= curBeat + LOOKAHEAD_BEATS + 0.6,
  );
  const nextNote = visibleNotes.find(
    (n) => (noteStates[n.id] ?? 'pending') === 'pending' && n.beatIndex >= curBeat - 0.35,
  );

  const downbeatPulse = playing && ((curBeat % 1 + 1) % 1) < 0.24;

  return (
    <div className={`jam-highway ${playing ? 'is-playing' : ''}`} data-testid="jam-highway">
      <div className="hw-topbar">
        <div className="hw-chord-ticker">
          <span className="hw-now-badge">NOW: <b>{activeChordName}</b></span>
          {nextChordName && nextChordName !== activeChordName && (
            <span className="hw-next-badge">NEXT → <b>{nextChordName}</b></span>
          )}
          {!playing && curBeat < 1 && (
            <span className="hw-leadin-hint">1-bar visual lead-in · Press PLAY ▶</span>
          )}
        </div>
        <div className="hw-role-legend">
          <span><i className="dot-root" /> Root</span>
          <span><i className="dot-tone" /> Chord Tone</span>
          <span><i className="dot-scale" /> Approach</span>
        </div>
      </div>

      <div className="hw-stage" style={{ ['--hit-x' as string]: `${HIT_X_PCT}%` }}>
        <div className="hw-rail" aria-hidden="true">
          {laneOrder.map((s) => {
            const label = stringDisplayName(tuning, s);
            const filteredOut = stringFilter >= 0 && stringFilter !== s;
            const hitGlow = activeLaneFlash?.string === s ? activeLaneFlash.tone : '';
            const isUpcoming = nextNote?.string === s;
            return (
              <div
                key={s}
                className={`hw-rail-lbl ${filteredOut ? 'dimmed' : ''} ${isUpcoming ? 'upcoming' : ''} ${hitGlow ? `flash-${hitGlow}` : ''}`}
              >
                {label}
              </div>
            );
          })}
        </div>

        <div className="hw-lanes" ref={lanesRef}>
          {/* String horizontal lanes & target sockets */}
          {laneOrder.map((s) => {
            const filteredOut = stringFilter >= 0 && stringFilter !== s;
            const flashTone = activeLaneFlash?.string === s ? activeLaneFlash.tone : '';
            const isUpcoming = nextNote?.string === s;
            return (
              <div key={s} className={`hw-lane ${filteredOut ? 'dimmed' : ''}`}>
                <span className="hw-string-wire" />
                <span
                  key={flashTone ? `${s}-${activeLaneFlash?.seq}` : `${s}-idle`}
                  className={`hw-socket ${isUpcoming ? 'upcoming' : ''} ${flashTone ? `flash-${flashTone}` : ''}`}
                />
                {flashTone && (
                  <span
                    key={`ring-${activeLaneFlash?.seq}-${s}`}
                    className={`hw-ring tone-${flashTone}`}
                  />
                )}
              </div>
            );
          })}

          {/* Scrolling Bar & Beat Gridlines */}
          {gridBeats.map((g) => (
            <div
              key={g.beat}
              className={`hw-beat-line ${g.isBar ? 'bar' : ''}`}
              style={{ transform: `translate3d(${g.xPx}px, 0, 0)` }}
            >
              {g.isBar && <span className="hw-bar-num">B{g.barNum}</span>}
            </div>
          ))}

          {/* Glowing Pocket Hit Line */}
          <div className={`hw-hit-line ${downbeatPulse ? 'pulse' : ''}`} aria-hidden="true" />

          {/* Incoming Note Pills */}
          {visibleNotes.map((n) => {
            const xPct = xForBeat(n.beatIndex, curBeat);
            const xPx = xPxForBeat(n.beatIndex);
            const laneIdx = laneIndexForString(n.string);
            const topPct = ((laneIdx + 0.5) / nStrings) * 100;
            const status = noteStates[n.id] ?? 'pending';
            const distBeats = Math.abs(n.beatIndex - curBeat);
            const approaching = status === 'pending' && distBeats <= 0.42;
            const tailPx = Math.max(
              0,
              ((n.durationBeats - 0.14) / LOOKAHEAD_BEATS) * (1 - HIT_X_PCT / 100) * lanesWidth,
            );
            const noteLabel = pcNames[n.pc];

            return (
              <div
                key={n.id}
                data-hw-note={n.id}
                data-hw-status={status}
                data-hw-pc={n.pc}
                data-hw-role={n.role}
                data-hw-x={xPct.toFixed(2)}
                className={`hw-note role-${n.role} st-${status} ${approaching ? 'approaching' : ''}`}
                style={{ transform: `translate3d(${xPx}px, -50%, 0)`, top: `${topPct}%` }}
              >
                {tailPx > 6 && (
                  <span className="hw-tail" style={{ width: `${Math.round(tailPx)}px` }} />
                )}
                <span className="hw-pill">
                  <b>{noteLabel}</b>
                  {!hideFrets && <small>{n.fret}</small>}
                </span>
              </div>
            );
          })}

          {/* Floating Animated Grade Feedback Popups */}
          {feedbacks.map((fb) => {
            const laneIdx = laneIndexForString(Math.max(0, Math.min(nStrings - 1, fb.string)));
            const topPct = ((laneIdx + 0.5) / nStrings) * 100;
            return (
              <div
                key={fb.id}
                data-hw-feedback={fb.grade}
                className={`hw-float grade-${fb.grade}`}
                style={{ left: `${HIT_X_PCT}%`, top: `${topPct}%` }}
              >
                {fb.label}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
