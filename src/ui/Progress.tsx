import { useEffect, useState, type FormEvent } from 'react';
import { masteryColor } from '../drill/srs';
import {
  cellKey,
  cellPriority,
  cellStatus,
  cellStrength,
  isDue,
  recentAcc,
  type Cell,
  type CellStatus,
} from '../drill/cells';
import { getLevels } from '../drill/levels';
import { analyzePosition } from '../drill/cellAnalysis';
import { getTuning, stringDisplayName, type Position } from '../music/fretboard';
import { FLAT_NAMES, isNatural, noteName, SHARP_NAMES } from '../music/notes';
import {
  loadAttempts,
  loadCells,
  purgeDeletedUser,
  resetActiveUserStats,
  type AttemptRow,
} from '../store/db';
import { useSettings } from '../store/settings';
import { Fretboard } from './Fretboard';
import { NoteDetailModal } from './NoteDetailModal';

const FRETS = 13; // 0..12
const NATURAL_SET = new Set([0, 2, 4, 5, 7, 9, 11]);

type MapLens = 'mastery' | 'speed' | 'weak';

function speedColor(avgMs: number | null): string {
  if (avgMs === null) return '#2a2e39';
  if (avgMs <= 1250) return '#2be876';
  if (avgMs <= 2100) return '#ffa63a';
  return '#ff4d3a';
}

function weakColor(c: Cell | undefined, now: number): string {
  if (!c || c.attempts === 0) return '#2a2e39';
  const acc = recentAcc(c) ?? 0;
  if (acc < 0.65) return '#ff3b1f';
  if (isDue(c, now) || acc < 0.85) return '#ffa63a';
  return '#22b862';
}

export function Progress({
  onOpenPlayer,
  onOpenPlacement,
}: { onOpenPlayer?: () => void; onOpenPlacement?: () => void } = {}) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const [cells, setCells] = useState<Record<string, Cell>>({});
  const [attempts, setAttempts] = useState<AttemptRow[]>([]);
  const [lens, setLens] = useState<MapLens>('mastery');
  const [hovered, setHovered] = useState<Position | null>(null);
  const [selectedPos, setSelectedPos] = useState<Position | null>(null);

  // User profile creation & stat-reset confirmation states
  const [addingUser, setAddingUser] = useState(false);
  const [newName, setNewName] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setSelectedPos(null);
    void Promise.all([loadCells(tuning.id), loadAttempts(tuning.id)]).then(([c, a]) => {
      if (!alive) return;
      setCells(c);
      setAttempts(a.sort((x, y) => x.ts - y.ts));
    });
    return () => {
      alive = false;
    };
  }, [tuning.id, settings.activeUserId, reloadTick]);

  const activeUser = settings.users.find((u) => u.id === settings.activeUserId) ?? settings.users[0];
  const pcNames = settings.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES;

  function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    const created = settings.createUser(newName);
    if (created) {
      setNewName('');
      setAddingUser(false);
      setConfirmReset(false);
      setConfirmDelete(false);
      setReloadTick((t) => t + 1);
    }
  }

  async function handleConfirmReset() {
    await resetActiveUserStats();
    setConfirmReset(false);
    setReloadTick((t) => t + 1);
  }

  async function handleConfirmDeleteUser() {
    const targetId = settings.activeUserId;
    settings.deleteUser(targetId);
    await purgeDeletedUser(targetId);
    setConfirmDelete(false);
    setReloadTick((t) => t + 1);
  }

  function launchWeakestDrill() {
    setSelectedPos(null);
    settings.set({ lastGroup: 'clinic', selectedLevelId: 'focus' });
    onOpenPlayer?.();
  }

  function launchWholeNeckDrill(midi: number) {
    setSelectedPos(null);
    settings.set({
      lastGroup: 'trials',
      selectedLevelId: isNatural(midi) ? 'every-pos-natural' : 'every-pos-all',
    });
    onOpenPlayer?.();
  }

  const all: Position[] = [];
  tuning.strings.forEach((open, s) => {
    for (let f = 0; f < FRETS; f++) all.push({ string: s, fret: f, midi: open + f });
  });
  const cellOf = (p: Position) => cells[cellKey(tuning.id, p.string, p.fret)];
  const now = Date.now();

  // Cell mastery counts
  const counts: Record<CellStatus, number> = { new: 0, learning: 0, known: 0, mastered: 0 };
  all.forEach((p) => counts[cellStatus(cellOf(p))]++);
  const playedCells = Object.values(cells).filter((c) => c.attempts > 0);
  const due = playedCells.filter((c) => isDue(c, now)).length;
  const focus = [...playedCells].sort((a, b) => cellPriority(b, now) - cellPriority(a, now)).slice(0, 5);
  const total = all.length;
  const learnedPct = Math.round(((counts.known + counts.mastered) / Math.max(1, total)) * 100);

  // Attempt-level telemetry & trends
  const totalAttempts = attempts.length;
  const passCount = attempts.filter((a) => a.pass).length;
  const passRate = totalAttempts ? passCount / totalAttempts : 0;

  const recentWindow = attempts.slice(-20);
  const prevWindow = attempts.slice(-40, -20);
  const recentPass = recentWindow.length ? recentWindow.filter((a) => a.pass).length / recentWindow.length : null;
  const prevPass = prevWindow.length >= 8 ? prevWindow.filter((a) => a.pass).length / prevWindow.length : null;
  const accDelta = recentPass !== null && prevPass !== null ? recentPass - prevPass : null;

  const hitAttempts = attempts.filter((a) => a.detectedMidi !== null && a.reactionMs > 0);
  const avgMs = hitAttempts.length ? hitAttempts.reduce((s, a) => s + a.reactionMs, 0) / hitAttempts.length : 0;
  const recentHits = recentWindow.filter((a) => a.detectedMidi !== null && a.reactionMs > 0);
  const prevHits = prevWindow.filter((a) => a.detectedMidi !== null && a.reactionMs > 0);
  const speedDeltaMs =
    recentHits.length >= 5 && prevHits.length >= 5
      ? recentHits.reduce((s, a) => s + a.reactionMs, 0) / recentHits.length -
        prevHits.reduce((s, a) => s + a.reactionMs, 0) / prevHits.length
      : null;

  const pitched = attempts.filter((a) => a.centsErr !== null && Number.isFinite(a.centsErr));
  const meanCents = pitched.length ? pitched.reduce((s, a) => s + (a.centsErr ?? 0), 0) / pitched.length : 0;
  const absCents = pitched.length ? pitched.reduce((s, a) => s + Math.abs(a.centsErr ?? 0), 0) / pitched.length : 0;

  const avgClean = totalAttempts ? attempts.reduce((s, a) => s + a.cleanliness, 0) / totalAttempts : 0;
  const hintRate = totalAttempts ? Math.round((attempts.filter((a) => a.hinted).length / totalAttempts) * 100) : 0;

  // Practice days & streak
  const dayKeys = [...new Set(attempts.map((a) => new Date(a.ts).toISOString().slice(0, 10)))].sort();
  const activeDays = dayKeys.length;
  const learnLevels = getLevels(tuning.strings.length).filter((l) => l.group === 'lessons');
  const passedLessons = learnLevels.filter((l) => settings.progress[l.id]?.passed).length;

  // Zone breakdown (Frets 0-4, 5-8, 9-12) & Naturals vs Accidentals
  function zoneStats(pred: (a: AttemptRow) => boolean, cellPred: (p: Position) => boolean) {
    const subA = attempts.filter(pred);
    const subP = all.filter(cellPred);
    const knownN = subP.filter((p) => {
      const st = cellStatus(cellOf(p));
      return st === 'known' || st === 'mastered';
    }).length;
    const acc = subA.length ? Math.round((subA.filter((a) => a.pass).length / subA.length) * 100) : null;
    const hits = subA.filter((a) => a.detectedMidi !== null && a.reactionMs > 0);
    const ms = hits.length ? hits.reduce((s, a) => s + a.reactionMs, 0) / hits.length : null;
    return { knownPct: Math.round((knownN / Math.max(1, subP.length)) * 100), acc, ms, n: subA.length };
  }

  const zLow = zoneStats((a) => a.fret !== undefined && a.fret <= 4, (p) => p.fret <= 4);
  const zMid = zoneStats((a) => a.fret !== undefined && a.fret >= 5 && a.fret <= 8, (p) => p.fret >= 5 && p.fret <= 8);
  const zHigh = zoneStats((a) => a.fret !== undefined && a.fret >= 9, (p) => p.fret >= 9);
  const zNat = zoneStats((a) => NATURAL_SET.has(a.targetPc), (p) => NATURAL_SET.has(((p.midi % 12) + 12) % 12));
  const zAcc = zoneStats((a) => !NATURAL_SET.has(a.targetPc), (p) => !NATURAL_SET.has(((p.midi % 12) + 12) % 12));

  // Pitch-class accuracy to spot weakest & strongest note names
  const pcStats = Array.from({ length: 12 }, (_, pc) => {
    const sub = attempts.filter((a) => a.targetPc === pc);
    return {
      pc,
      n: sub.length,
      acc: sub.length ? sub.filter((a) => a.pass).length / sub.length : null,
    };
  }).filter((x) => x.n >= 3);
  const weakestPc = [...pcStats].sort((a, b) => (a.acc ?? 1) - (b.acc ?? 1))[0];
  const strongestPc = [...pcStats].sort((a, b) => (b.acc ?? 0) - (a.acc ?? 0))[0];

  // Build Coach Insights
  const insights: { tag: string; text: string; tone: 'good' | 'bad' | 'neutral' }[] = [];
  if (totalAttempts === 0) {
    insights.push({
      tag: 'START',
      text: `Fresh profile "${activeUser?.name}" — play any Lesson or Trial to unlock neck diagnostics.`,
      tone: 'neutral',
    });
  } else {
    // 1. Neck zone / note group insight
    const activeZones = [
      { name: 'Low frets (0–4)', s: zLow },
      { name: 'Mid frets (5–8)', s: zMid },
      { name: 'High frets (9–12)', s: zHigh },
    ].filter((z) => z.s.n >= 4 && z.s.acc !== null);
    if (activeZones.length >= 2) {
      activeZones.sort((a, b) => (a.s.acc ?? 0) - (b.s.acc ?? 0));
      const w = activeZones[0];
      const b = activeZones[activeZones.length - 1];
      if ((b.s.acc ?? 0) - (w.s.acc ?? 0) >= 12) {
        insights.push({
          tag: 'ZONE',
          text: `${w.name} trail ${b.name} (${w.s.acc}% vs ${b.s.acc}% pass)`,
          tone: 'bad',
        });
      } else {
        insights.push({
          tag: 'ZONE',
          text: `Balanced across practiced zones (${w.s.acc}%–${b.s.acc}% pass)`,
          tone: 'good',
        });
      }
    } else if (zNat.n >= 4 && zAcc.n >= 4 && (zNat.acc ?? 0) - (zAcc.acc ?? 0) >= 15) {
      insights.push({
        tag: 'NOTES',
        text: `Naturals solid (${zNat.acc}%), sharps/flats lag (${zAcc.acc}%)`,
        tone: 'bad',
      });
    }

    // 2. Weakest / strongest note or momentum insight
    if (weakestPc && (weakestPc.acc ?? 1) < 0.75) {
      insights.push({
        tag: 'NOTE',
        text: `Trouble note: ${pcNames[weakestPc.pc]} (${Math.round((weakestPc.acc ?? 0) * 100)}% over ${weakestPc.n} tries)${
          strongestPc && strongestPc.pc !== weakestPc.pc ? ` · Best: ${pcNames[strongestPc.pc]} (${Math.round((strongestPc.acc ?? 0) * 100)}%)` : ''
        }`,
        tone: 'bad',
      });
    } else if (speedDeltaMs !== null && Math.abs(speedDeltaMs) >= 120) {
      insights.push({
        tag: 'SPEED',
        text:
          speedDeltaMs < 0
            ? `Reaction faster by ${(Math.abs(speedDeltaMs) / 1000).toFixed(2)}s in last 20 notes`
            : `Reaction slowed +${(speedDeltaMs / 1000).toFixed(2)}s recently — take a breath`,
        tone: speedDeltaMs < 0 ? 'good' : 'neutral',
      });
    }

    // 3. Intonation / cleanliness / SRS due insight
    if (pitched.length >= 5 && Math.abs(meanCents) >= 6) {
      insights.push({
        tag: 'PITCH',
        text:
          meanCents > 0
            ? `Intonation pulls sharp (+${meanCents.toFixed(0)} ct avg) — lighten fretting grip`
            : `Intonation sits flat (${meanCents.toFixed(0)} ct avg) — check tuning & fret closer to wire`,
        tone: 'neutral',
      });
    } else if (totalAttempts >= 5 && avgClean < 78) {
      insights.push({
        tag: 'CLEAN',
        text: `Cleanliness ${Math.round(avgClean)}% — mute adjacent strings cleanly on attack`,
        tone: 'bad',
      });
    } else if (due > 0) {
      insights.push({
        tag: 'DUE',
        text: `${due} fretboard position${due > 1 ? 's' : ''} due for spaced-repetition review`,
        tone: 'neutral',
      });
    } else if (insights.length < 2) {
      insights.push({
        tag: 'TONE',
        text: `Solid intonation (±${absCents.toFixed(0)} ct) & ${Math.round(avgClean)}% cleanliness`,
        tone: 'good',
      });
    }
  }

  const hoveredCell = hovered ? cellOf(hovered) : undefined;
  const hoveredAcc = recentAcc(hoveredCell);

  const colorForCell = (p: Position) => {
    const c = cellOf(p);
    if (lens === 'speed') return speedColor(c && c.attempts > 0 ? c.avgMs : null);
    if (lens === 'weak') return weakColor(c, now);
    return masteryColor(cellStrength(c));
  };

  const recentSpark = attempts.slice(-28);

  return (
    <div className="rack map-console">
      <section className="module p-map-top">
        <header className="map-head">
          <div className="map-head-l">
            <span className="map-title">FRETBOARD ANALYTICS</span>
            <div className="top-seg map-lens-seg" role="tablist" aria-label="Heatmap mode">
              <button className={lens === 'mastery' ? 'active' : ''} onClick={() => setLens('mastery')}>MASTERY</button>
              <button className={lens === 'speed' ? 'active' : ''} onClick={() => setLens('speed')}>SPEED</button>
              <button className={lens === 'weak' ? 'active' : ''} onClick={() => setLens('weak')}>WEAK / DUE</button>
            </div>
          </div>

          <div className="map-user-bar">
            <label className="user-picker-lbl">
              <span>USER</span>
              <select
                value={settings.activeUserId}
                onChange={(e) => {
                  settings.switchUser(e.target.value);
                  setConfirmReset(false);
                  setConfirmDelete(false);
                }}
              >
                {settings.users.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </label>

            {addingUser ? (
              <form className="user-add-form" onSubmit={handleCreateUser}>
                <input
                  type="text"
                  className="user-input"
                  placeholder="Username…"
                  maxLength={24}
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <button type="submit" className="head-key amber" disabled={!newName.trim()}>ADD</button>
                <button type="button" className="head-key neutral" onClick={() => { setAddingUser(false); setNewName(''); }}>✕</button>
              </form>
            ) : confirmReset ? (
              <div className="confirm-strip">
                <span className="confirm-lbl">WIPE {activeUser?.name.toUpperCase()}?</span>
                <button type="button" className="quit-key" onClick={() => void handleConfirmReset()}>YES, RESET</button>
                <button type="button" className="head-key neutral" onClick={() => setConfirmReset(false)}>CANCEL</button>
              </div>
            ) : confirmDelete ? (
              <div className="confirm-strip">
                <span className="confirm-lbl">DELETE {activeUser?.name.toUpperCase()}?</span>
                <button type="button" className="quit-key" onClick={() => void handleConfirmDeleteUser()}>DELETE</button>
                <button type="button" className="head-key neutral" onClick={() => setConfirmDelete(false)}>CANCEL</button>
              </div>
            ) : (
              <div className="user-actions">
                <button type="button" className="head-key neutral" onClick={() => setAddingUser(true)}>+ NEW USER</button>
                {settings.users.length > 1 && (
                  <button type="button" className="head-key neutral" title="Remove this user profile" onClick={() => setConfirmDelete(true)}>
                    REMOVE
                  </button>
                )}
                <button type="button" className="quit-key" onClick={() => setConfirmReset(true)}>
                  RESET STATS
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="map-kpi-row">
          <div className="tele-screen map-kpi">
            <span className="tele-cap">NECK KNOWN</span>
            <div className="tele-val">{learnedPct}%</div>
            <span className="kpi-sub">{counts.known + counts.mastered}/{total} cells · {due} due</span>
          </div>
          <div className="tele-screen map-kpi">
            <span className="tele-cap">PASS RATE</span>
            <div className={`tele-val ${totalAttempts ? (passRate >= 0.8 ? 'ok' : passRate < 0.55 ? 'bad' : '') : ''}`}>
              {totalAttempts ? `${Math.round(passRate * 100)}%` : '--'}
            </div>
            <span className="kpi-sub">
              {totalAttempts} tries{accDelta !== null ? ` · ${accDelta >= 0 ? '+' : ''}${Math.round(accDelta * 100)}% recent` : ''}
            </span>
          </div>
          <div className="tele-screen map-kpi">
            <span className="tele-cap">AVG SPEED</span>
            <div className="tele-val">{hitAttempts.length ? `${(avgMs / 1000).toFixed(2)}s` : '--.--s'}</div>
            <span className="kpi-sub">
              {speedDeltaMs !== null
                ? `${speedDeltaMs <= 0 ? '' : '+'}${(speedDeltaMs / 1000).toFixed(2)}s vs prev 20`
                : `${counts.mastered} mastered`}
            </span>
          </div>
          <div className="tele-screen map-kpi">
            <span className="tele-cap">INTONATION</span>
            <div className={`tele-val ${pitched.length ? (Math.abs(meanCents) <= 5 ? 'ok' : Math.abs(meanCents) > 12 ? 'bad' : '') : ''}`}>
              {pitched.length ? `${meanCents >= 0 ? '+' : ''}${meanCents.toFixed(0)} ct` : '-- ct'}
            </div>
            <span className="kpi-sub">
              {pitched.length ? `±${absCents.toFixed(0)}c · ${Math.abs(meanCents) <= 4 ? 'Centered' : meanCents > 0 ? 'Sharp' : 'Flat'}` : 'No pitch data'}
            </span>
          </div>
          <div className="tele-screen map-kpi">
            <span className="tele-cap">CLEANLINESS</span>
            <div className={`tele-val ${totalAttempts ? (avgClean >= 85 ? 'ok' : avgClean < 70 ? 'bad' : '') : ''}`}>
              {totalAttempts ? `${Math.round(avgClean)}%` : '--'}
            </div>
            <span className="kpi-sub">{totalAttempts ? `${hintRate}% hinted` : 'Attack clarity'}</span>
          </div>
          <div className="tele-screen map-kpi">
            <span className="tele-cap">PROGRESS</span>
            <div className="tele-val">{passedLessons}/{learnLevels.length}</div>
            <span className="kpi-sub">{activeDays} active day{activeDays === 1 ? '' : 's'}</span>
          </div>
        </div>

        <div className="map-neck-wrap">
          <Fretboard
            tuning={tuning}
            highlight={all}
            labels
            wide
            accidental={settings.accidental}
            colorAt={colorForCell}
            onHover={setHovered}
            onSelect={setSelectedPos}
            selected={selectedPos}
          />
          <div className="map-neck-footer">
            <span className="map-hover-readout">
              {hovered
                ? `${tuning.stringNames[hovered.string]} STR · FRET ${hovered.fret} (${noteName(hovered.midi, settings.accidental)}) — ${
                    hoveredCell && hoveredCell.attempts > 0
                      ? `${hoveredAcc !== null ? Math.round(hoveredAcc * 100) + '% acc' : ''} · ${(hoveredCell.avgMs / 1000).toFixed(2)}s · ${cellStatus(hoveredCell).toUpperCase()}`
                      : 'NOT PLAYED YET'
                  }`
                : 'Hover to preview · Tap any note for detailed analysis'}
            </span>
            <div className="map-legend">
              {lens === 'mastery' ? (
                <>
                  <span><i style={{ background: masteryColor(null) }} /> New ({counts.new})</span>
                  <span><i style={{ background: masteryColor(0.2) }} /> Weak</span>
                  <span><i style={{ background: masteryColor(0.6) }} /> Learning ({counts.learning})</span>
                  <span><i style={{ background: masteryColor(1) }} /> Known / Mastered ({counts.known + counts.mastered})</span>
                </>
              ) : lens === 'speed' ? (
                <>
                  <span><i style={{ background: '#2a2e39' }} /> Unplayed</span>
                  <span><i style={{ background: '#2be876' }} /> Fast (≤1.25s)</span>
                  <span><i style={{ background: '#ffa63a' }} /> Moderate (1.25–2.1s)</span>
                  <span><i style={{ background: '#ff4d3a' }} /> Slow (&gt;2.1s)</span>
                </>
              ) : (
                <>
                  <span><i style={{ background: '#2a2e39' }} /> Unplayed</span>
                  <span><i style={{ background: '#22b862' }} /> Solid</span>
                  <span><i style={{ background: '#ffa63a' }} /> Due / Building ({due} due)</span>
                  <span><i style={{ background: '#ff3b1f' }} /> Weak (&lt;65% recent)</span>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="map-bottom-grid">
        <section className="module p-map-card p-map-coach">
          <header>
            <span>COACH INSIGHTS</span>
            <button className="head-key amber" onClick={launchWeakestDrill}>TRAIN WEAKEST ▶</button>
          </header>
          {(() => {
            const pl = settings.placement;
            const allLevels = getLevels(tuning.strings.length);
            const titleOf = (id: string) => allLevels.find((l) => l.id === id)?.title ?? id;
            const jumpPlan = (grp: 'lessons' | 'trials' | 'clinic', id: string) => {
              setSelectedPos(null);
              settings.set({ lastGroup: grp, selectedLevelId: id });
              onOpenPlayer?.();
            };
            return pl ? (
              <div className="map-plan-strip" data-testid="map-plan-strip">
                <div className="map-plan-head">
                  <span className="mp-stage">MY PLAN · STAGE {pl.placedStage}</span>
                  <span className="mp-sub">{pl.weakSummary}</span>
                  {onOpenPlacement && (
                    <button type="button" className="head-key neutral mp-retake" onClick={onOpenPlacement}>
                      RETAKE
                    </button>
                  )}
                </div>
                <div className="map-plan-btns">
                  <button type="button" className="mp-btn" onClick={() => jumpPlan('lessons', pl.recommendedLessonId)}>
                    <span>LESSON</span>
                    <b>{titleOf(pl.recommendedLessonId)}</b>
                  </button>
                  <button type="button" className="mp-btn" onClick={() => jumpPlan('clinic', pl.recommendedClinicId)}>
                    <span>CLINIC</span>
                    <b>{titleOf(pl.recommendedClinicId)}</b>
                  </button>
                  <button type="button" className="mp-btn" onClick={() => jumpPlan('trials', pl.nextGateId)}>
                    <span>NEXT GATE</span>
                    <b>{titleOf(pl.nextGateId)}</b>
                  </button>
                </div>
              </div>
            ) : onOpenPlacement ? (
              <div className="map-plan-cta" data-testid="map-plan-cta">
                <span>New or rusty? Run a 2-minute Skill Check to unlock your stage &amp; roadmap.</span>
                <button type="button" className="head-key amber" onClick={onOpenPlacement}>
                  SKILL CHECK ▶
                </button>
              </div>
            ) : null;
          })()}
          <div className="map-insights-list">
            {insights.slice(0, settings.placement ? 2 : 3).map((ins, i) => (
              <div key={i} className={`map-insight-row ${ins.tone}`}>
                <span className="ins-tag">{ins.tag}</span>
                <span className="ins-text">{ins.text}</span>
              </div>
            ))}
          </div>
          {focus.length > 0 && (
            <div className="map-focus-strip">
              <span className="kunit-label">PRIORITY QUEUE</span>
              <div className="map-focus-grid">
                {focus.map((c) => {
                  const acc = recentAcc(c);
                  const pct = acc !== null ? Math.round(acc * 100) : null;
                  const tone = pct === null ? 'mid' : pct < 60 ? 'bad' : pct < 85 ? 'mid' : 'good';
                  const focusPos: Position = { string: c.string, fret: c.fret, midi: c.midi };
                  return (
                    <div
                      key={c.key}
                      className={`focus-card clickable ${tone}`}
                      role="button"
                      tabIndex={0}
                      title="Inspect detailed note analysis"
                      onClick={() => setSelectedPos(focusPos)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedPos(focusPos);
                        }
                      }}
                    >
                      <div className="fc-top">
                        <span className="fc-pos">{tuning.stringNames[c.string]}·f{c.fret}</span>
                        <span className="fc-note">{noteName(c.midi, settings.accidental)}</span>
                      </div>
                      <div className="fc-stats">
                        <b className="fc-acc">{pct !== null ? `${pct}%` : '–'}</b>
                        <span className="fc-ms">{(c.avgMs / 1000).toFixed(1)}s</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <section className="module p-map-card p-map-zones">
          <header>
            <span>NECK ZONES</span>
          </header>
          <div className="zone-bars">
            {[
              { label: 'LOW (0–4)', z: zLow, sep: false },
              { label: 'MID (5–8)', z: zMid, sep: false },
              { label: 'HIGH (9–12)', z: zHigh, sep: false },
              { label: 'NATURALS', z: zNat, sep: true },
              { label: 'ACCIDENTALS', z: zAcc, sep: false },
            ].map(({ label, z, sep }) => {
              const hasData = z.n > 0 || z.knownPct > 0;
              const pct = z.acc ?? z.knownPct;
              const tier = !hasData ? 'empty' : pct >= 80 ? 'good' : pct >= 55 ? 'mid' : 'low';
              return (
                <div key={label} className="zone-item-wrap">
                  {sep && <div className="zone-sep" />}
                  <div className="zone-row">
                    <span className="zone-lbl">{label}</span>
                    <div className="zone-track">
                      <div className="zone-target-line" title="80% mastery target" />
                      {hasData && (
                        <div
                          className={`zone-fill ${tier}`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      )}
                    </div>
                    <span className={`zone-val ${tier}`}>
                      <b>{z.acc !== null ? `${z.acc}%` : hasData ? `${z.knownPct}%` : '—'}</b>
                      <small className="zone-sub">{z.ms !== null ? `${(z.ms / 1000).toFixed(1)}s` : 'no tries'}</small>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

        </section>

        <section className="module p-map-card p-map-recent">
          <header>
            <span>LAST {recentSpark.length || 0} ATTEMPTS</span>
            {recentSpark.length > 0 && (() => {
              const passN = recentSpark.filter((a) => a.pass).length;
              const rate = passN / recentSpark.length;
              return (
                <span className={`spark-sum ${rate >= 0.8 ? 'good' : rate >= 0.55 ? 'mid' : 'bad'}`}>
                  {passN}/{recentSpark.length} PASS
                </span>
              );
            })()}
          </header>
          <div className="spark-bars">
            {recentSpark.length === 0 ? (
              <span className="dim">No attempts recorded yet</span>
            ) : (
              recentSpark.map((a, i) => (
                <i
                  key={a.id ?? i}
                  className={a.pass ? 'pass' : 'fail'}
                  style={{ height: `${Math.max(18, a.score)}%` }}
                  title={`${pcNames[a.targetPc]} — Score ${Math.round(a.score)} (${(a.reactionMs / 1000).toFixed(2)}s)`}
                />
              ))
            )}
          </div>
        </section>

        <section className="module p-map-card p-map-strings" data-strings={tuning.strings.length}>
          <header>
            <span>BY STRING BREAKDOWN</span>
          </header>
          <div className="str-head-grid">
            {(tuning.strings.length > 1 ? [0, 1] : [0]).map((col) => (
              <div key={col} className="str-head">
                <span>STR</span>
                <span>KNOWN</span>
                <span className="c">PASS</span>
                <span className="r">SPEED</span>
                <span className="c">BIAS</span>
                <span className="c">DUE</span>
              </div>
            ))}
          </div>
          <div className="str-list">
            {tuning.strings.map((_, s) => {
              const sCells = all.filter((p) => p.string === s).map(cellOf);
              const knownN = sCells.filter((c) => {
                const st = cellStatus(c);
                return st === 'known' || st === 'mastered';
              }).length;
              const knownPct = Math.round((knownN / FRETS) * 100);
              const dueN = sCells.filter((c) => c && isDue(c, now)).length;
              const sAtt = attempts.filter((a) => a.string === s);
              const sPassNum = sAtt.length ? Math.round((sAtt.filter((a) => a.pass).length / sAtt.length) * 100) : null;
              const sHits = sAtt.filter((a) => a.detectedMidi !== null && a.reactionMs > 0);
              const sMsNum = sHits.length
                ? sHits.reduce((acc, a) => acc + a.reactionMs, 0) / sHits.length
                : null;
              const sPitch = sAtt.filter((a) => a.centsErr !== null && Number.isFinite(a.centsErr));
              const sBiasNum = sPitch.length
                ? sPitch.reduce((acc, a) => acc + (a.centsErr ?? 0), 0) / sPitch.length
                : null;
              const passTone = sPassNum === null ? 'dim' : sPassNum >= 80 ? 'good' : sPassNum >= 60 ? 'mid' : 'bad';
              const speedTone = sMsNum === null ? 'dim' : sMsNum <= 1250 ? 'good' : sMsNum <= 2100 ? 'mid' : 'bad';
              const biasTone = sBiasNum === null ? 'dim' : Math.abs(sBiasNum) <= 6 ? 'good' : Math.abs(sBiasNum) <= 15 ? 'mid' : 'bad';
              const dueTone = dueN > 0 ? 'mid' : 'dim';
              return (
                <div key={s} className="str-row">
                  <span className={`str-peg ${passTone}`}>{stringDisplayName(tuning, s)}</span>
                  <div className="str-known">
                    <span className="str-known-txt">{knownN}/{FRETS}</span>
                    <div className="str-known-bar">
                      <div className="str-known-fill" style={{ width: `${knownPct}%` }} />
                    </div>
                  </div>
                  <span className={`str-pill ${passTone}`}>{sPassNum !== null ? `${sPassNum}%` : '–'}</span>
                  <span className={`str-metric ${speedTone}`}>{sMsNum !== null ? `${(sMsNum / 1000).toFixed(2)}s` : '–'}</span>
                  <span className={`str-pill ${biasTone}`}>
                    {sBiasNum !== null ? `${sBiasNum >= 0 ? '+' : ''}${sBiasNum.toFixed(0)}c` : '–'}
                  </span>
                  <span className={`str-due ${dueTone}`}>{dueN}</span>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {selectedPos && (
        <NoteDetailModal
          analysis={analyzePosition({
            position: selectedPos,
            tuning,
            cells,
            attempts,
            accidental: settings.accidental,
            a4: settings.a4,
            now,
          })}
          tuning={tuning}
          accidental={settings.accidental}
          a4={settings.a4}
          onClose={() => setSelectedPos(null)}
          onSelectPosition={setSelectedPos}
          onPracticeWeakest={launchWeakestDrill}
          onPracticeWholeNeck={() => launchWholeNeckDrill(selectedPos.midi)}
        />
      )}
    </div>
  );
}
