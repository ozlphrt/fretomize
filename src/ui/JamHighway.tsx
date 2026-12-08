import {
  PAGE_BARS,
  PAGE_BEATS,
  type HighwayGrade,
  type HighwayNote,
  type HighwayNoteStatus,
} from '../jam/highway';
import { beatToTime, chordAtTime, timeToBeat, type JamTrack } from '../jam/tracks';
import { stringDisplayName, type Tuning } from '../music/fretboard';
import { FLAT_NAMES, SHARP_NAMES, type Accidental } from '../music/notes';

export interface HighwayFeedbackEvent {
  id: number;
  string: number;
  grade: HighwayGrade;
  label: string;
  beatIndex: number;
}

export interface HighwayLaneFlash {
  string: number;
  tone: 'perfect' | 'great' | 'good' | 'bad';
  seq: number;
  beatIndex: number;
}

const PAD_L_PCT = 3.5;
const PAD_R_PCT = 3.5;
const SPAN_PCT = 100 - PAD_L_PCT - PAD_R_PCT;

function xPctInPage(beatInPage: number): number {
  return PAD_L_PCT + (beatInPage / PAGE_BEATS) * SPAN_PCT;
}

export function JamHighway({
  tuning,
  track,
  notes,
  noteStates,
  currentTime,
  playing,
  accidental,
  tabsMode,
  stringFilter,
  activeChordName,
  nextChordName,
  feedbacks,
  activeLaneFlash,
  onSyncBeat1,
}: {
  tuning: Tuning;
  track: JamTrack;
  notes: readonly HighwayNote[];
  noteStates: Readonly<Record<string, HighwayNoteStatus>>;
  currentTime: number;
  speed: number;
  playing: boolean;
  accidental: Accidental;
  tabsMode: boolean;
  stringFilter: number;
  activeChordName: string;
  nextChordName: string;
  feedbacks: readonly HighwayFeedbackEvent[];
  activeLaneFlash: HighwayLaneFlash | null;
  onSyncBeat1?: () => void;
}) {
  const pcNames = accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES;
  const curBeat = timeToBeat(track, currentTime);

  const safeBeat = Math.max(0, curBeat);
  const pageIndex = Math.floor(safeBeat / PAGE_BEATS);
  const pageStartBeat = pageIndex * PAGE_BEATS;
  const pageEndBeat = pageStartBeat + PAGE_BEATS;
  const beatInPage = Math.max(0, Math.min(PAGE_BEATS, curBeat - pageStartBeat));
  const playheadPct = xPctInPage(beatInPage);

  // Top-to-bottom matches Fretboard component (highest-pitched string on top, lowest on bottom)
  const nStrings = tuning.strings.length;
  const laneOrder = Array.from({ length: nStrings }, (_, i) => nStrings - 1 - i);
  const laneIndexForString = (s: number) => nStrings - 1 - s;

  const gridBeats: { beat: number; isBar: boolean; barLabel: string; xPct: number }[] = [];
  for (let b = 0; b <= PAGE_BEATS; b++) {
    const xPct = xPctInPage(b);
    const absBeat = pageStartBeat + b;
    const isBar = b % 4 === 0;
    let barLabel = '';
    if (isBar && b < PAGE_BEATS) {
      const barNum = Math.floor(absBeat / 4) + 1;
      if (absBeat === 0) {
        barLabel = 'B1 · LEAD-IN';
      } else {
        const { chord } = chordAtTime(track, beatToTime(track, absBeat) + 0.01);
        barLabel = `B${barNum} · ${chord.name}`;
      }
    }
    gridBeats.push({ beat: absBeat, isBar, barLabel, xPct });
  }

  const visibleNotes = notes.filter(
    (n) => n.beatIndex >= pageStartBeat && n.beatIndex < pageEndBeat,
  );
  const nextNote = visibleNotes.find(
    (n) => (noteStates[n.id] ?? 'pending') === 'pending' && n.beatIndex >= curBeat - 0.35,
  );

  const downbeatPulse = playing && ((curBeat % 1 + 1) % 1) < 0.24;
  const pageFirstBar = pageIndex * PAGE_BARS + 1;
  const pageLastBar = pageFirstBar + PAGE_BARS - 1;

  const showRing =
    activeLaneFlash &&
    activeLaneFlash.beatIndex >= pageStartBeat - 0.5 &&
    activeLaneFlash.beatIndex < pageEndBeat + 0.5;
  const ringXPct = showRing
    ? Math.max(4, Math.min(96, xPctInPage(activeLaneFlash.beatIndex - pageStartBeat)))
    : 0;
  const ringTopPct = showRing
    ? ((laneIndexForString(Math.max(0, Math.min(nStrings - 1, activeLaneFlash.string))) + 0.5) /
        nStrings) *
      100
    : 50;

  return (
    <div
      className={`jam-highway ${playing ? 'is-playing' : ''}`}
      data-testid="jam-highway"
      data-hw-page={pageIndex}
      data-hw-playhead-beat={curBeat.toFixed(2)}
    >
      <div className="hw-topbar">
        <div className="hw-chord-ticker">
          <span className="hw-page-badge">BARS {pageFirstBar}–{pageLastBar}</span>
          <span className="hw-now-badge">NOW: <b>{activeChordName}</b></span>
          {nextChordName && nextChordName !== activeChordName && (
            <span className="hw-next-badge">NEXT → <b>{nextChordName}</b></span>
          )}
          {onSyncBeat1 && (
            <button
              type="button"
              data-jam-sync
              className="hw-sync-btn"
              title="Tap on Beat 1 while playing to align the grid to the song's downbeat"
              onClick={onSyncBeat1}
            >
              SYNC 1
            </button>
          )}
          {!playing && curBeat < 1 && (
            <span className="hw-leadin-hint">1-bar lead-in · Press PLAY ▶</span>
          )}
        </div>
        <div className="hw-role-legend">
          <span><i className="dot-root" /> Root</span>
          <span><i className="dot-tone" /> Chord Tone</span>
          <span><i className="dot-scale" /> Approach</span>
        </div>
      </div>

      <div className="hw-stage">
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

        <div className="hw-lanes">
          {/* String horizontal lanes */}
          {laneOrder.map((s) => {
            const filteredOut = stringFilter >= 0 && stringFilter !== s;
            const isUpcoming = nextNote?.string === s;
            return (
              <div
                key={s}
                className={`hw-lane ${filteredOut ? 'dimmed' : ''} ${isUpcoming ? 'upcoming' : ''}`}
              >
                <span className="hw-string-wire" />
              </div>
            );
          })}

          {/* Played progress sweep (exact % width synced with playhead) */}
          <div
            className="hw-played-veil"
            style={{ width: `${playheadPct.toFixed(3)}%` }}
            aria-hidden="true"
          />

          {/* Stationary Bar & Beat Gridlines */}
          {gridBeats.map((g) => (
            <div
              key={g.beat}
              className={`hw-beat-line ${g.isBar ? 'bar' : ''}`}
              style={{ left: `${g.xPct}%` }}
            >
              {g.barLabel && <span className="hw-bar-num">{g.barLabel}</span>}
            </div>
          ))}

          {/* Moving Playhead Beam (Left -> Right, exact % sync with grid & notes) */}
          <div
            data-testid="hw-playhead"
            data-hw-playhead-beat={curBeat.toFixed(2)}
            className={`hw-playhead ${downbeatPulse ? 'pulse' : ''}`}
            style={{ left: `${playheadPct.toFixed(3)}%` }}
            aria-hidden="true"
          />

          {/* Sustain tails positioned cleanly inside .hw-lanes */}
          {visibleNotes.map((n) => {
            const xPct = xPctInPage(n.beatIndex - pageStartBeat);
            const laneIdx = laneIndexForString(n.string);
            const topPct = ((laneIdx + 0.5) / nStrings) * 100;
            const maxDurOnPage = Math.max(
              0.14,
              Math.min(n.durationBeats, PAGE_BEATS - (n.beatIndex - pageStartBeat)),
            );
            const tailPct = Math.max(0, ((maxDurOnPage - 0.14) / PAGE_BEATS) * SPAN_PCT);
            if (tailPct <= 0.8) return null;
            return (
              <span
                key={`tail-${n.id}`}
                className={`hw-tail role-${n.role}`}
                style={{ left: `${xPct}%`, width: `${tailPct.toFixed(3)}%`, top: `${topPct}%` }}
              />
            );
          })}

          {/* Hit Shockwave Ring */}
          {showRing && activeLaneFlash && (
            <span
              key={`ring-${activeLaneFlash.seq}`}
              className={`hw-ring tone-${activeLaneFlash.tone}`}
              style={{ left: `${ringXPct}%`, top: `${ringTopPct}%` }}
            />
          )}

          {/* Stationary Note Pills */}
          {visibleNotes.map((n) => {
            const xPct = xPctInPage(n.beatIndex - pageStartBeat);
            const laneIdx = laneIndexForString(n.string);
            const topPct = ((laneIdx + 0.5) / nStrings) * 100;
            const status = noteStates[n.id] ?? 'pending';
            const distBeats = Math.abs(n.beatIndex - curBeat);
            const approaching = status === 'pending' && distBeats <= 0.42;
            const noteLabel = pcNames[n.pc];

            return (
              <div
                key={n.id}
                data-hw-note={n.id}
                data-hw-status={status}
                data-hw-pc={n.pc}
                data-hw-role={n.role}
                data-hw-beat={n.beatIndex}
                data-hw-x={xPct.toFixed(2)}
                className={`hw-note role-${n.role} st-${status} ${approaching ? 'approaching' : ''}`}
                style={{ left: `${xPct}%`, top: `${topPct}%` }}
              >
                <span className="hw-pill">
                  <b>{tabsMode ? n.fret : noteLabel}</b>
                </span>
              </div>
            );
          })}

          {/* Floating Animated Grade Feedback Popups */}
          {feedbacks
            .filter((fb) => fb.beatIndex >= pageStartBeat - 0.8 && fb.beatIndex <= pageEndBeat + 0.8)
            .map((fb) => {
              const laneIdx = laneIndexForString(Math.max(0, Math.min(nStrings - 1, fb.string)));
              const topPct = ((laneIdx + 0.5) / nStrings) * 100;
              const clampedX = Math.max(
                7,
                Math.min(93, xPctInPage(Math.max(0, Math.min(PAGE_BEATS, fb.beatIndex - pageStartBeat)))),
              );
              return (
                <div
                  key={fb.id}
                  data-hw-feedback={fb.grade}
                  className={`hw-float grade-${fb.grade}`}
                  style={{ left: `${clampedX}%`, top: `${topPct}%` }}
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
