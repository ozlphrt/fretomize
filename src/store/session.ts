import type { AttemptResult } from '../drill/scoring';
import { useSettings } from './settings';

/** Snapshot of an in-progress lesson so each user can resume exactly where they left off. */
export interface SessionSnapshot<S = unknown> {
  version: 1;
  levelId: string;
  tuningId: string;
  steps: S[];
  /** index of the next step to play */
  idx: number;
  scored: AttemptResult[];
  seg: [string, { n: number; pass: number }][];
  log: { seg: string; kind: string | undefined; pass: boolean }[];
  savedAt: number;
}

function keyFor(userId?: string): string {
  const uid = userId ?? useSettings.getState().activeUserId ?? 'default';
  return !uid || uid === 'default' ? 'fretomize-session' : `fretomize-session:${uid}`;
}

export function saveSession<S>(s: SessionSnapshot<S>, userId?: string): void {
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(s));
  } catch {
    /* storage full or unavailable: resuming is a nicety, never block practice */
  }
}

export function loadSession<S = unknown>(userId?: string): SessionSnapshot<S> | null {
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return null;
    const s = JSON.parse(raw) as SessionSnapshot<S>;
    if (s.version !== 1 || !Array.isArray(s.steps) || s.idx >= s.steps.length) return null;
    return s;
  } catch {
    return null;
  }
}

export function clearSession(userId?: string): void {
  try {
    localStorage.removeItem(keyFor(userId));
  } catch {
    /* ignore */
  }
}
