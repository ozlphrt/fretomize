import Dexie, { type EntityTable } from 'dexie';
import type { Card } from '../drill/srs';
import type { Cell } from '../drill/cells';
import { useSettings } from './settings';
import { clearSession } from './session';

export interface AttemptRow {
  id?: number;
  ts: number;
  targetPc: number;
  tuningId: string;
  string?: number;
  fret?: number;
  levelId?: string;
  detectedMidi: number | null;
  centsErr: number | null;
  reactionMs: number;
  cleanliness: number;
  score: number;
  pass: boolean;
  hinted?: boolean;
}

export class FretomizeDB extends Dexie {
  attempts!: EntityTable<AttemptRow, 'id'>;
  cards!: EntityTable<Card, 'pc'>;
  cells!: EntityTable<Cell, 'key'>;
  constructor(name = 'fretomize') {
    super(name);
    this.version(1).stores({ attempts: '++id, ts, targetPc' });
    this.version(2).stores({ attempts: '++id, ts, targetPc', cards: 'pc' });
    this.version(3).stores({ attempts: '++id, ts, targetPc, tuningId', cards: 'pc', cells: 'key, tuningId' });
  }
}

const dbCache = new Map<string, FretomizeDB>();

export function dbNameForUser(userId: string): string {
  return !userId || userId === 'default' ? 'fretomize' : `fretomize-user-${userId}`;
}

export function getUserDb(userId?: string): FretomizeDB {
  const uid = userId || useSettings.getState().activeUserId || 'default';
  const name = dbNameForUser(uid);
  let inst = dbCache.get(name);
  if (!inst) {
    inst = new FretomizeDB(name);
    dbCache.set(name, inst);
  }
  return inst;
}

/** Active user's IndexedDB view — automatically routes to whichever username profile is active. */
export const db = {
  get attempts() {
    return getUserDb().attempts;
  },
  get cards() {
    return getUserDb().cards;
  },
  get cells() {
    return getUserDb().cells;
  },
  get transaction(): FretomizeDB['transaction'] {
    const inst = getUserDb();
    return inst.transaction.bind(inst);
  },
};

export async function loadCards(): Promise<Record<number, Card>> {
  const rows = await db.cards.toArray();
  return Object.fromEntries(rows.map((c) => [c.pc, c]));
}

export async function loadCells(tuningId: string): Promise<Record<string, Cell>> {
  const rows = await db.cells.where('tuningId').equals(tuningId).toArray();
  return Object.fromEntries(rows.map((c) => [c.key, c]));
}

export async function loadAttempts(tuningId?: string): Promise<AttemptRow[]> {
  const d = getUserDb();
  if (tuningId) {
    return d.attempts.where('tuningId').equals(tuningId).toArray();
  }
  return d.attempts.toArray();
}

/** Clear all attempts, SRS cards, fretboard cells, level progress, and paused session for the active user. */
export async function resetActiveUserStats(): Promise<void> {
  const uid = useSettings.getState().activeUserId || 'default';
  const d = getUserDb(uid);
  await d.transaction('rw', d.attempts, d.cards, d.cells, async () => {
    await d.attempts.clear();
    await d.cards.clear();
    await d.cells.clear();
  });
  clearSession(uid);
  useSettings.getState().resetActiveProgress();
}

/** Permanently remove a deleted user's IndexedDB database and session snapshot. */
export async function purgeDeletedUser(userId: string): Promise<void> {
  const name = dbNameForUser(userId);
  const inst = dbCache.get(name);
  if (inst) {
    inst.close();
    dbCache.delete(name);
  }
  await Dexie.delete(name);
  clearSession(userId);
}
