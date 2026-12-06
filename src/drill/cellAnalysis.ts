import {
  cellKey,
  cellStatus,
  cellStrength,
  recentAcc,
  type Cell,
  type CellStatus,
} from './cells';
import {
  positionsForPitchClass,
  stringDisplayName,
  type Position,
  type Tuning,
} from '../music/fretboard';
import {
  midiToFreq,
  noteName,
  noteWithOctave,
  pitchClass,
  type Accidental,
} from '../music/notes';
import type { AttemptRow } from '../store/db';

export interface MistakeCluster {
  kind: 'wrong-note' | 'timeout';
  label: string;
  count: number;
  semitoneDiff: number | null;
}

export interface SiblingPositionStat {
  position: Position;
  stringLabel: string;
  attempts: number;
  recentAccPct: number | null;
  avgMs: number | null;
  status: CellStatus;
  strength: number | null;
  isCurrent: boolean;
}

export type DueStatus = 'new' | 'overdue' | 'due' | 'scheduled';
export type DiagnosisTone = 'good' | 'mid' | 'bad' | 'neutral';
export type NoteGrade = 'S' | 'A' | 'B+' | 'B' | 'C' | 'D' | 'NEW';

export interface ScoreBreakdown {
  accuracy: number | null;
  speed: number | null;
  pitch: number | null;
  clean: number | null;
}

export interface PositionAnalysis {
  position: Position;
  noteLabel: string;
  noteOctave: string;
  freqHz: number;
  stringLabel: string;
  zoneLabel: string;
  landmarkHint: string;

  status: CellStatus;
  strength: number | null;
  strengthPct: number | null;

  totalAttempts: number;
  totalPasses: number;
  allTimeAccPct: number | null;
  recentAccPct: number | null;
  recentWindow: number[];

  avgScore: number | null;
  bestScore: number | null;
  avgMs: number | null;
  fastestMs: number | null;
  speedDeltaMs: number | null;

  meanCents: number | null;
  absCents: number | null;
  avgCleanliness: number | null;
  hintRatePct: number | null;

  streak: number;
  intervalDays: number;
  ease: number;
  dueStatus: DueStatus;
  dueLabel: string;
  lastPlayedTs: number | null;

  recentAttempts: AttemptRow[];
  mistakes: MistakeCluster[];
  siblings: SiblingPositionStat[];
  pitchClassAccPct: number | null;
  pitchClassTries: number;

  tone: DiagnosisTone;
  verdictHeadline: string;
  coachTip: string;

  overallScore: number | null;
  grade: NoteGrade;
  gradeLabel: string;
  scoreBreakdown: ScoreBreakdown;
  scoreSummary: string;
}

const DAY_MS = 86_400_000;
const avg = (nums: number[]) => nums.reduce((s, x) => s + x, 0) / nums.length;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function buildLandmarkHint(
  pos: Position,
  tuning: Tuning,
  siblings: Position[],
): string {
  const f = pos.fret;
  let anchor: string;
  if (f === 0) {
    anchor = `Open ${stringDisplayName(tuning, pos.string)} string — open-neck reference anchor.`;
  } else if (f === 12) {
    anchor = 'Double-dot 12th fret — exact 1-octave twin of the open string.';
  } else if (f === 3 || f === 5 || f === 7 || f === 9) {
    anchor = `Direct inlay dot on fret ${f} — anchor it visually without counting up.`;
  } else {
    const inlays = [0, 3, 5, 7, 9, 12];
    const nearest = inlays.reduce((best, cur) =>
      Math.abs(cur - f) < Math.abs(best - f) ? cur : best,
    );
    const diff = f - nearest;
    const stepText = `${Math.abs(diff)} fret${Math.abs(diff) === 1 ? '' : 's'} ${diff > 0 ? 'above' : 'below'}`;
    anchor =
      nearest === 0
        ? `${stepText} the open nut.`
        : nearest === 12
          ? `${stepText} the 12th double-dot.`
          : `${stepText} the fret-${nearest} inlay dot.`;
  }

  const refSib = siblings.find(
    (s) =>
      (s.string !== pos.string || s.fret !== pos.fret) &&
      (s.fret === 0 || s.fret === 5 || s.fret === 7),
  );
  if (refSib && pos.fret !== 0) {
    const refStr = stringDisplayName(tuning, refSib.string);
    const refFret = refSib.fret === 0 ? 'open' : `fret ${refSib.fret}`;
    const oct = refSib.midi === pos.midi ? 'Same pitch as' : 'Octave cousin on';
    return `${anchor} ${oct} ${refStr} (${refFret}).`;
  }
  return anchor;
}

function buildDueSchedule(
  cell: Cell | undefined,
  totalAttempts: number,
  now: number,
): { dueStatus: DueStatus; dueLabel: string } {
  if (!cell || totalAttempts === 0) {
    return { dueStatus: 'new', dueLabel: 'Not started' };
  }
  const delta = cell.due - now;
  if (delta <= 0) {
    const overdueDays = Math.floor(Math.abs(delta) / DAY_MS);
    return {
      dueStatus: 'overdue',
      dueLabel: overdueDays >= 1 ? `Overdue by ${overdueDays}d` : 'Due now',
    };
  }
  const daysLeft = Math.ceil(delta / DAY_MS);
  if (delta < DAY_MS) {
    return { dueStatus: 'due', dueLabel: 'Due today' };
  }
  return { dueStatus: 'scheduled', dueLabel: `Due in ${daysLeft}d` };
}

function buildMistakes(
  misses: AttemptRow[],
  targetMidi: number,
  accidental: Accidental,
): MistakeCluster[] {
  const groups = new Map<string, MistakeCluster>();

  for (const m of misses) {
    let key: string;
    let entry: Omit<MistakeCluster, 'count'>;
    if (m.detectedMidi === null) {
      key = 'timeout';
      entry = { kind: 'timeout', label: 'Timed out / no note detected', semitoneDiff: null };
    } else {
      const detInt = Math.round(m.detectedMidi);
      if (detInt === targetMidi) {
        key = 'right-pitch-fail';
        entry = {
          kind: 'wrong-note',
          label: 'Right note (slow / unclean / hinted)',
          semitoneDiff: 0,
        };
      } else {
        const diff = detInt - targetMidi;
        const playedName = noteName(detInt, accidental);
        const fretUnit = Math.abs(diff) === 1 ? 'fret' : 'frets';
        key = `midi:${detInt}`;
        entry = {
          kind: 'wrong-note',
          label: `${playedName} (${diff > 0 ? '+' : ''}${diff} ${fretUnit})`,
          semitoneDiff: diff,
        };
      }
    }
    const cur = groups.get(key);
    if (cur) cur.count++;
    else groups.set(key, { ...entry, count: 1 });
  }

  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 3);
}

function buildDiagnosis(params: {
  totalAttempts: number;
  recentAccPct: number | null;
  avgMs: number | null;
  meanCents: number | null;
  avgCleanliness: number | null;
  hintRatePct: number | null;
  mistakes: MistakeCluster[];
  status: CellStatus;
  dueStatus: DueStatus;
  noteLabel: string;
  stringLabel: string;
  fret: number;
}): { tone: DiagnosisTone; verdictHeadline: string; coachTip: string } {
  const {
    totalAttempts,
    recentAccPct,
    avgMs,
    meanCents,
    avgCleanliness,
    hintRatePct,
    mistakes,
    status,
    dueStatus,
    noteLabel,
    stringLabel,
    fret,
  } = params;

  if (totalAttempts === 0) {
    return {
      tone: 'neutral',
      verdictHeadline: 'Uncharted position',
      coachTip: `No recorded reps on ${stringLabel} fret ${fret} (${noteLabel}) yet. Audition it above, feel the nearest dot, and lock it in with Whole-Neck drill.`,
    };
  }

  const topWrongFret = mistakes.find(
    (m) => m.kind === 'wrong-note' && m.semitoneDiff !== null && m.semitoneDiff !== 0,
  );
  if (topWrongFret && topWrongFret.count >= 2) {
    const dir =
      topWrongFret.semitoneDiff! > 0 ? 'reaching too high' : 'landing slightly low';
    return {
      tone: 'bad',
      verdictHeadline: `Recurring slip: ${topWrongFret.label}`,
      coachTip: `You played ${topWrongFret.label} ${topWrongFret.count}× while aiming for ${noteLabel} — watch out for ${dir} around fret ${fret}.`,
    };
  }

  const topRightNoteMiss = mistakes.find((m) => m.semitoneDiff === 0);
  if (topRightNoteMiss && topRightNoteMiss.count >= 2) {
    return {
      tone: 'bad',
      verdictHeadline: 'Right pitch, losing points on execution',
      coachTip:
        avgCleanliness !== null && avgCleanliness < 78
          ? `You know where ${noteLabel} lives, cleanly mute neighbors on release (${avgCleanliness}% cleanliness).`
          : hintRatePct !== null && hintRatePct >= 30
            ? `Trust your neck map without waiting for visual hints (${hintRatePct}% hinted).`
            : `Note placement is right — commit earlier to tighten response time.`,
    };
  }

  if (meanCents !== null && Math.abs(meanCents) >= 10) {
    const sharp = meanCents > 0;
    return {
      tone: 'mid',
      verdictHeadline: sharp
        ? `Intonation pulls sharp (+${meanCents.toFixed(0)} ct)`
        : `Intonation sits flat (${meanCents.toFixed(0)} ct)`,
      coachTip: sharp
        ? 'Ease finger pressure and avoid pulling the string sideways on attack.'
        : 'Seat your fingertip right behind the fret wire to bring pitch up to center.',
    };
  }

  if (recentAccPct !== null && recentAccPct < 65) {
    return {
      tone: 'bad',
      verdictHeadline: `Weak spot (${recentAccPct}% recent)`,
      coachTip: `${noteLabel} on ${stringLabel} fret ${fret} needs slow, unhurried reps — pair it with adjacent string octaves.`,
    };
  }

  if (avgMs !== null && avgMs > 2000) {
    return {
      tone: 'mid',
      verdictHeadline: `Accurate, slow recall (${(avgMs / 1000).toFixed(2)}s)`,
      coachTip: `Pitch choice is reliable, but retrieval takes ${(avgMs / 1000).toFixed(2)}s. Drill whole-neck ${noteLabel} jumps to push under 1.25s.`,
    };
  }

  if (dueStatus === 'overdue') {
    return {
      tone: 'mid',
      verdictHeadline: 'Due for spaced-repetition refresh',
      coachTip: `Solid history (${recentAccPct ?? 100}% recent), now ready for a quick retention check before memory fades.`,
    };
  }

  if (status === 'mastered') {
    return {
      tone: 'good',
      verdictHeadline: 'Mastered & locked under the fingers',
      coachTip: `Fast (${avgMs ? `${(avgMs / 1000).toFixed(2)}s` : 'steady'}) and clean across ${totalAttempts} reps — use it as a mental landmark for nearby frets.`,
    };
  }

  if (status === 'known') {
    return {
      tone: 'good',
      verdictHeadline: 'Solid reliability — push speed for mastery',
      coachTip: `Consistent ${recentAccPct ?? 100}% accuracy. Keep streaks alive across spaced reviews to promote to Mastered.`,
    };
  }

  return {
    tone: 'mid',
    verdictHeadline: 'Building familiarity',
    coachTip: `Early reps look promising (${recentAccPct ?? 0}% recent). A few more clean passes will lock in this fret.`,
  };
}

function computeSpeedScore(avgMs: number): number {
  if (avgMs <= 900) return 100;
  if (avgMs <= 1500) return Math.round(100 - ((avgMs - 900) / 600) * 20);
  if (avgMs <= 2500) return Math.round(80 - ((avgMs - 1500) / 1000) * 35);
  if (avgMs <= 4000) return Math.round(45 - ((avgMs - 2500) / 1500) * 30);
  return 15;
}

function gradeForScore(score: number): { grade: NoteGrade; gradeLabel: string } {
  if (score >= 93) return { grade: 'S', gradeLabel: 'Master Class' };
  if (score >= 86) return { grade: 'A', gradeLabel: 'Locked In' };
  if (score >= 78) return { grade: 'B+', gradeLabel: 'Strong' };
  if (score >= 68) return { grade: 'B', gradeLabel: 'Solid' };
  if (score >= 55) return { grade: 'C', gradeLabel: 'Developing' };
  return { grade: 'D', gradeLabel: 'Needs Focus' };
}

function computeScorecard(params: {
  totalAttempts: number;
  recentAccPct: number | null;
  allTimeAccPct: number | null;
  avgMs: number | null;
  absCents: number | null;
  meanCents: number | null;
  avgCleanliness: number | null;
  hintRatePct: number | null;
}): {
  overallScore: number | null;
  grade: NoteGrade;
  gradeLabel: string;
  scoreBreakdown: ScoreBreakdown;
  scoreSummary: string;
} {
  const {
    totalAttempts,
    recentAccPct,
    allTimeAccPct,
    avgMs,
    absCents,
    meanCents,
    avgCleanliness,
    hintRatePct,
  } = params;

  if (totalAttempts === 0) {
    return {
      overallScore: null,
      grade: 'NEW',
      gradeLabel: 'Unplayed',
      scoreBreakdown: { accuracy: null, speed: null, pitch: null, clean: null },
      scoreSummary: 'Play this spot in Learn or Practice to generate a note scorecard.',
    };
  }

  const accuracy =
    recentAccPct !== null && allTimeAccPct !== null
      ? Math.round(recentAccPct * 0.75 + allTimeAccPct * 0.25)
      : (recentAccPct ?? allTimeAccPct ?? 0);
  const speed = avgMs !== null ? computeSpeedScore(avgMs) : null;
  const pitch =
    absCents !== null ? Math.round(clamp(100 - Math.max(0, absCents - 4) * 2.2, 15, 100)) : null;
  const clean =
    avgCleanliness !== null
      ? Math.round(clamp(avgCleanliness - (hintRatePct ?? 0) * 0.25, 0, 100))
      : null;

  const parts: { val: number; w: number }[] = [{ val: accuracy, w: 0.45 }];
  if (speed !== null) parts.push({ val: speed, w: 0.25 });
  if (pitch !== null) parts.push({ val: pitch, w: 0.15 });
  if (clean !== null) parts.push({ val: clean, w: 0.15 });

  const totalW = parts.reduce((s, p) => s + p.w, 0);
  let raw = Math.round(parts.reduce((s, p) => s + p.val * p.w, 0) / totalW);
  if (totalAttempts === 1) raw = Math.min(raw, 88);
  else if (totalAttempts === 2) raw = Math.min(raw, 94);

  const { grade, gradeLabel } = gradeForScore(raw);

  const bits: string[] = [];
  if (recentAccPct !== null) bits.push(`${recentAccPct}% recent acc`);
  if (pitch !== null && meanCents !== null) {
    bits.push(
      Math.abs(meanCents) <= 5
        ? 'Centered pitch'
        : `${meanCents > 0 ? 'Sharp' : 'Flat'} (${meanCents >= 0 ? '+' : ''}${meanCents.toFixed(0)}c)`,
    );
  }
  if (avgMs !== null) {
    if (avgMs <= 1250) bits.push(`Fast ${(avgMs / 1000).toFixed(2)}s recall`);
    else if (avgMs > 1500) bits.push('Push speed under 1.25s');
    else bits.push(`Tight ${(avgMs / 1000).toFixed(2)}s speed`);
  }
  if (clean !== null && clean < 75) {
    bits.push('Clean up string damping');
  }

  return {
    overallScore: raw,
    grade,
    gradeLabel,
    scoreBreakdown: { accuracy, speed, pitch, clean },
    scoreSummary: bits.join(' · '),
  };
}

/** Build a comprehensive diagnostic snapshot for a single fretboard cell/position. */
export function analyzePosition(params: {
  position: Position;
  tuning: Tuning;
  cells: Record<string, Cell>;
  attempts: AttemptRow[];
  accidental: Accidental;
  a4?: number;
  now?: number;
}): PositionAnalysis {
  const { position, tuning, cells, attempts, accidental, a4 = 440, now = Date.now() } = params;
  const pc = pitchClass(position.midi);
  const noteLabel = noteName(position.midi, accidental);
  const noteOctave = noteWithOctave(position.midi, accidental);
  const freqHz = midiToFreq(position.midi, a4);
  const stringLabel = stringDisplayName(tuning, position.string);
  const zoneLabel =
    position.fret === 0
      ? 'Open String'
      : position.fret <= 4
        ? 'Low Neck (1–4)'
        : position.fret <= 8
          ? 'Mid Neck (5–8)'
          : 'High Neck (9–12)';

  const cell = cells[cellKey(tuning.id, position.string, position.fret)];
  const posAttempts = attempts
    .filter((a) => a.string === position.string && a.fret === position.fret)
    .sort((a, b) => a.ts - b.ts);

  const status = cellStatus(cell);
  const strength = cellStrength(cell);
  const strengthPct = strength !== null ? Math.round(strength * 100) : null;

  const totalAttempts = Math.max(cell?.attempts ?? 0, posAttempts.length);
  const totalPasses = Math.max(cell?.passes ?? 0, posAttempts.filter((a) => a.pass).length);
  const allTimeAccPct =
    totalAttempts > 0 ? Math.round((totalPasses / totalAttempts) * 100) : null;

  const recentWindow =
    cell?.recent && cell.recent.length > 0
      ? cell.recent
      : posAttempts.slice(-10).map((a) => (a.pass ? 1 : 0));
  const recentAccVal =
    recentAcc(cell) ?? (recentWindow.length > 0 ? avg(recentWindow) : null);
  const recentAccPct = recentAccVal !== null ? Math.round(recentAccVal * 100) : null;

  const avgScore = posAttempts.length
    ? Math.round(avg(posAttempts.map((a) => a.score)))
    : cell && cell.attempts > 0
      ? Math.round(cell.avgScore)
      : null;
  const bestScore = posAttempts.length
    ? Math.round(Math.max(...posAttempts.map((a) => a.score)))
    : null;

  const realisticHits = posAttempts.filter(
    (a) => a.detectedMidi !== null && a.reactionMs >= 120,
  );
  const hits =
    realisticHits.length > 0
      ? realisticHits
      : posAttempts.filter((a) => a.detectedMidi !== null && a.reactionMs > 0);
  const avgMs = hits.length
    ? avg(hits.map((a) => a.reactionMs))
    : cell && cell.attempts > 0
      ? cell.avgMs
      : null;
  const fastestMs = hits.length ? Math.min(...hits.map((a) => a.reactionMs)) : null;

  let speedDeltaMs: number | null = null;
  if (hits.length >= 6) {
    const half = Math.floor(hits.length / 2);
    const early = hits.slice(0, hits.length - half).map((a) => a.reactionMs);
    const late = hits.slice(-half).map((a) => a.reactionMs);
    speedDeltaMs = avg(late) - avg(early);
  }

  const pitched = posAttempts.filter(
    (a) =>
      a.centsErr !== null &&
      Number.isFinite(a.centsErr) &&
      Math.abs(a.centsErr) <= 50 &&
      a.detectedMidi !== null &&
      pitchClass(Math.round(a.detectedMidi)) === pc,
  );
  const meanCents = pitched.length ? avg(pitched.map((a) => a.centsErr!)) : null;
  const absCents = pitched.length
    ? avg(pitched.map((a) => Math.abs(a.centsErr!)))
    : null;

  const avgCleanliness = posAttempts.length
    ? Math.round(avg(posAttempts.map((a) => a.cleanliness)))
    : null;
  const hintRatePct = posAttempts.length
    ? Math.round((posAttempts.filter((a) => a.hinted).length / posAttempts.length) * 100)
    : null;

  let streak = 0;
  for (let i = recentWindow.length - 1; i >= 0 && recentWindow[i] === 1; i--) {
    streak++;
  }
  const intervalDays = cell?.intervalDays ?? 0;
  const ease = cell?.ease ?? 2.2;
  const { dueStatus, dueLabel } = buildDueSchedule(cell, totalAttempts, now);
  const lastPlayedTs = posAttempts.length
    ? posAttempts[posAttempts.length - 1].ts
    : cell && cell.lastSeen > 0
      ? cell.lastSeen
      : null;

  const mistakes = buildMistakes(
    posAttempts.filter((a) => !a.pass),
    position.midi,
    accidental,
  );

  const rawSiblings = positionsForPitchClass(pc, tuning, 12);
  const siblings: SiblingPositionStat[] = rawSiblings.map((sibPos) => {
    const sibCell = cells[cellKey(tuning.id, sibPos.string, sibPos.fret)];
    const sibAcc = recentAcc(sibCell);
    return {
      position: sibPos,
      stringLabel: stringDisplayName(tuning, sibPos.string),
      attempts: sibCell?.attempts ?? 0,
      recentAccPct: sibAcc !== null ? Math.round(sibAcc * 100) : null,
      avgMs: sibCell && sibCell.attempts > 0 ? sibCell.avgMs : null,
      status: cellStatus(sibCell),
      strength: cellStrength(sibCell),
      isCurrent: sibPos.string === position.string && sibPos.fret === position.fret,
    };
  });

  const pcAttempts = attempts.filter((a) => a.targetPc === pc);
  const pitchClassTries = pcAttempts.length;
  const pitchClassAccPct =
    pitchClassTries > 0
      ? Math.round((pcAttempts.filter((a) => a.pass).length / pitchClassTries) * 100)
      : null;

  const landmarkHint = buildLandmarkHint(position, tuning, rawSiblings);
  const { tone, verdictHeadline, coachTip } = buildDiagnosis({
    totalAttempts,
    recentAccPct,
    avgMs,
    meanCents,
    avgCleanliness,
    hintRatePct,
    mistakes,
    status,
    dueStatus,
    noteLabel,
    stringLabel,
    fret: position.fret,
  });

  const scorecard = computeScorecard({
    totalAttempts,
    recentAccPct,
    allTimeAccPct,
    avgMs,
    absCents,
    meanCents,
    avgCleanliness,
    hintRatePct,
  });

  return {
    position,
    noteLabel,
    noteOctave,
    freqHz,
    stringLabel,
    zoneLabel,
    landmarkHint,
    status,
    strength,
    strengthPct,
    totalAttempts,
    totalPasses,
    allTimeAccPct,
    recentAccPct,
    recentWindow,
    avgScore,
    bestScore,
    avgMs,
    fastestMs,
    speedDeltaMs,
    meanCents,
    absCents,
    avgCleanliness,
    hintRatePct,
    streak,
    intervalDays,
    ease,
    dueStatus,
    dueLabel,
    lastPlayedTs,
    recentAttempts: posAttempts.slice(-12),
    mistakes,
    siblings,
    pitchClassAccPct,
    pitchClassTries,
    tone,
    verdictHeadline,
    coachTip,
    ...scorecard,
  };
}
