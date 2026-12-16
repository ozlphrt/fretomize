import type { Cell } from '../drill/cells';
import type { PlacementPlan } from '../drill/placement';
import type { Card } from '../drill/srs';
import { TUNINGS } from '../music/fretboard';
import type { Accidental } from '../music/notes';
import { getUserDb, type AttemptRow } from './db';
import { clearSession } from './session';
import { useSettings, type LevelProgress, type UserProfile } from './settings';

export interface PortablePreferences {
  a4?: number;
  accidental?: Accidental;
  timed?: boolean;
  autoAdvance?: boolean;
  strictOctave?: boolean;
  strictness?: 'relaxed' | 'normal' | 'strict';
  freeMode?: boolean;
  bpm?: number;
  limitSec?: number;
  maxFret?: number;
}

export interface UserProgressBackupV2 {
  app: 'fretomize';
  version: 2;
  scope: 'user-progress';
  exportedAt: number;
  user: UserProfile;
  tuningId: string;
  progress: Record<string, LevelProgress>;
  tuningProgress: Record<string, Record<string, LevelProgress>>;
  tuningPlacement: Record<string, PlacementPlan | null>;
  placementDismissed: Record<string, boolean>;
  preferences?: PortablePreferences;
  attempts: AttemptRow[];
  cards: Card[];
  cells: Cell[];
}

export interface BackupTransferSummary {
  userName: string;
  passedLevels: number;
  attempts: number;
  cells: number;
  createdUser: boolean;
}

export interface UserDbPayload {
  attempts: AttemptRow[];
  cards: Card[];
  cells: Cell[];
}

export type BackupDbWriter = (userId: string, payload: UserDbPayload) => Promise<void>;

export interface BackupSettingsSnapshot {
  users: UserProfile[];
  activeUserId: string;
  tuningId: string;
  progress: Record<string, LevelProgress>;
  tuningProgress: Record<string, Record<string, LevelProgress>>;
  placement: PlacementPlan | null;
  tuningPlacement: Record<string, PlacementPlan | null>;
  placementDismissed: Record<string, boolean>;
  a4?: number;
  accidental?: Accidental;
  timed?: boolean;
  autoAdvance?: boolean;
  strictOctave?: boolean;
  strictness?: 'relaxed' | 'normal' | 'strict';
  freeMode?: boolean;
  bpm?: number;
  limitSec?: number;
  maxFret?: number;
}

const VALID_TUNING_IDS = new Set(TUNINGS.map((t) => t.id));

function stripAttemptId(row: AttemptRow): AttemptRow {
  const { id: _id, ...rest } = row;
  void _id;
  return rest;
}

function extractPortablePreferences(
  src: Record<string, unknown>,
): PortablePreferences {
  const prefs: PortablePreferences = {};
  if (typeof src.a4 === 'number') prefs.a4 = src.a4;
  if (src.accidental === 'sharp' || src.accidental === 'flat') prefs.accidental = src.accidental;
  if (typeof src.timed === 'boolean') prefs.timed = src.timed;
  if (typeof src.autoAdvance === 'boolean') prefs.autoAdvance = src.autoAdvance;
  if (typeof src.strictOctave === 'boolean') prefs.strictOctave = src.strictOctave;
  if (src.strictness === 'relaxed' || src.strictness === 'normal' || src.strictness === 'strict') {
    prefs.strictness = src.strictness;
  }
  if (typeof src.freeMode === 'boolean') prefs.freeMode = src.freeMode;
  if (typeof src.bpm === 'number') prefs.bpm = src.bpm;
  if (typeof src.limitSec === 'number') prefs.limitSec = src.limitSec;
  if (typeof src.maxFret === 'number') prefs.maxFret = src.maxFret;
  return prefs;
}

function countPassedLevels(
  tuningProgress: Record<string, Record<string, LevelProgress>>,
  fallbackProgress: Record<string, LevelProgress>,
): number {
  const passedIds = new Set<string>();
  const sources = Object.keys(tuningProgress).length
    ? Object.values(tuningProgress)
    : [fallbackProgress];
  for (const map of sources) {
    for (const [id, p] of Object.entries(map ?? {})) {
      if (p?.passed) passedIds.add(id);
    }
  }
  return passedIds.size;
}

async function writeToIndexedDb(userId: string, payload: UserDbPayload): Promise<void> {
  const d = getUserDb(userId);
  await d.transaction('rw', d.attempts, d.cards, d.cells, async () => {
    await d.attempts.clear();
    await d.cards.clear();
    await d.cells.clear();
    if (payload.attempts.length) {
      await d.attempts.bulkAdd(payload.attempts.map(stripAttemptId));
    }
    if (payload.cards.length) await d.cards.bulkAdd(payload.cards);
    if (payload.cells.length) await d.cells.bulkAdd(payload.cells);
  });
}

export function buildUserProgressBackup(
  state: BackupSettingsSnapshot,
  dbPayload: UserDbPayload,
): UserProgressBackupV2 {
  const uid = state.activeUserId || 'default';
  const activeUser =
    state.users.find((u) => u.id === uid) ?? {
      id: uid,
      name: 'Player 1',
      createdAt: Date.now(),
    };
  const prefix = `${uid}::`;

  const tuningProgress: Record<string, Record<string, LevelProgress>> = {};
  for (const [k, v] of Object.entries(state.tuningProgress ?? {})) {
    if (k.startsWith(prefix)) {
      tuningProgress[k.slice(prefix.length)] = { ...v };
    }
  }
  tuningProgress[state.tuningId] = { ...(state.progress ?? {}) };

  const tuningPlacement: Record<string, PlacementPlan | null> = {};
  for (const [k, v] of Object.entries(state.tuningPlacement ?? {})) {
    if (k.startsWith(prefix)) {
      tuningPlacement[k.slice(prefix.length)] = v;
    }
  }
  tuningPlacement[state.tuningId] = state.placement ?? null;

  const placementDismissed: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(state.placementDismissed ?? {})) {
    if (k.startsWith(prefix)) {
      placementDismissed[k.slice(prefix.length)] = Boolean(v);
    }
  }

  return {
    app: 'fretomize',
    version: 2,
    scope: 'user-progress',
    exportedAt: Date.now(),
    user: { ...activeUser },
    tuningId: state.tuningId,
    progress: { ...(state.progress ?? {}) },
    tuningProgress,
    tuningPlacement,
    placementDismissed,
    preferences: extractPortablePreferences(state as unknown as Record<string, unknown>),
    attempts: (dbPayload.attempts ?? []).map(stripAttemptId),
    cards: dbPayload.cards ?? [],
    cells: dbPayload.cells ?? [],
  };
}

export function parseBackupJson(rawText: string): UserProgressBackupV2 {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid JSON backup file');
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error('Not a Fretomize backup file');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'fretomize') {
    throw new Error('Not a Fretomize backup file');
  }

  if (obj.version === 2 && obj.scope === 'user-progress') {
    const u = obj.user as Partial<UserProfile> | undefined;
    if (!u || typeof u.name !== 'string' || !u.name.trim()) {
      throw new Error('Invalid backup: missing user profile');
    }
    if (!Array.isArray(obj.attempts) || !Array.isArray(obj.cards) || !Array.isArray(obj.cells)) {
      throw new Error('Invalid backup: corrupted history tables');
    }
    const tuningId =
      typeof obj.tuningId === 'string' && VALID_TUNING_IDS.has(obj.tuningId)
        ? obj.tuningId
        : 'bass4-standard';
    const progress =
      obj.progress && typeof obj.progress === 'object'
        ? (obj.progress as Record<string, LevelProgress>)
        : {};
    const tuningProgress =
      obj.tuningProgress && typeof obj.tuningProgress === 'object'
        ? (obj.tuningProgress as Record<string, Record<string, LevelProgress>>)
        : { [tuningId]: progress };
    const tuningPlacement =
      obj.tuningPlacement && typeof obj.tuningPlacement === 'object'
        ? (obj.tuningPlacement as Record<string, PlacementPlan | null>)
        : {};
    const placementDismissed =
      obj.placementDismissed && typeof obj.placementDismissed === 'object'
        ? (obj.placementDismissed as Record<string, boolean>)
        : {};

    return {
      app: 'fretomize',
      version: 2,
      scope: 'user-progress',
      exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
      user: {
        id: typeof u.id === 'string' && u.id.trim() ? u.id.trim() : 'default',
        name: u.name.trim().slice(0, 24),
        createdAt: typeof u.createdAt === 'number' ? u.createdAt : Date.now(),
      },
      tuningId,
      progress,
      tuningProgress,
      tuningPlacement,
      placementDismissed,
      preferences:
        obj.preferences && typeof obj.preferences === 'object'
          ? extractPortablePreferences(obj.preferences as Record<string, unknown>)
          : undefined,
      attempts: (obj.attempts as AttemptRow[]).map(stripAttemptId),
      cards: obj.cards as Card[],
      cells: obj.cells as Cell[],
    };
  }

  // Legacy v1 compatibility
  if (obj.version === 1 && obj.settings && typeof obj.settings === 'object') {
    const s = obj.settings as Record<string, unknown>;
    const users = Array.isArray(s.users) ? (s.users as UserProfile[]) : [];
    const uid = typeof s.activeUserId === 'string' && s.activeUserId ? s.activeUserId : 'default';
    const matchedUser =
      users.find((u) => u && u.id === uid) ?? {
        id: uid,
        name: 'Player 1',
        createdAt: Date.now(),
      };
    const tuningId =
      typeof s.tuningId === 'string' && VALID_TUNING_IDS.has(s.tuningId)
        ? s.tuningId
        : 'bass4-standard';
    const prefix = `${matchedUser.id}::`;

    const legacyProgress =
      s.progress && typeof s.progress === 'object'
        ? (s.progress as Record<string, LevelProgress>)
        : {};
    const tuningProgress: Record<string, Record<string, LevelProgress>> = {};
    if (s.tuningProgress && typeof s.tuningProgress === 'object') {
      for (const [k, v] of Object.entries(s.tuningProgress as Record<string, Record<string, LevelProgress>>)) {
        if (k.startsWith(prefix)) tuningProgress[k.slice(prefix.length)] = v;
      }
    }
    if (!tuningProgress[tuningId]) tuningProgress[tuningId] = legacyProgress;

    const tuningPlacement: Record<string, PlacementPlan | null> = {};
    if (s.tuningPlacement && typeof s.tuningPlacement === 'object') {
      for (const [k, v] of Object.entries(s.tuningPlacement as Record<string, PlacementPlan | null>)) {
        if (k.startsWith(prefix)) tuningPlacement[k.slice(prefix.length)] = v;
      }
    }
    if (tuningPlacement[tuningId] === undefined && s.placement && typeof s.placement === 'object') {
      tuningPlacement[tuningId] = s.placement as PlacementPlan;
    }

    const placementDismissed: Record<string, boolean> = {};
    if (s.placementDismissed && typeof s.placementDismissed === 'object') {
      for (const [k, v] of Object.entries(s.placementDismissed as Record<string, boolean>)) {
        if (k.startsWith(prefix)) placementDismissed[k.slice(prefix.length)] = Boolean(v);
      }
    }

    return {
      app: 'fretomize',
      version: 2,
      scope: 'user-progress',
      exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
      user: {
        id: matchedUser.id,
        name: matchedUser.name.trim().slice(0, 24) || 'Player 1',
        createdAt: typeof matchedUser.createdAt === 'number' ? matchedUser.createdAt : Date.now(),
      },
      tuningId,
      progress: legacyProgress,
      tuningProgress,
      tuningPlacement,
      placementDismissed,
      preferences: extractPortablePreferences(s),
      attempts: Array.isArray(obj.attempts) ? (obj.attempts as AttemptRow[]).map(stripAttemptId) : [],
      cards: Array.isArray(obj.cards) ? (obj.cards as Card[]) : [],
      cells: Array.isArray(obj.cells) ? (obj.cells as Cell[]) : [],
    };
  }

  throw new Error('Not a Fretomize backup file');
}

export async function applyUserProgressBackup(
  backup: UserProgressBackupV2,
  writeUserDb: BackupDbWriter = writeToIndexedDb,
): Promise<BackupTransferSummary> {
  const s = useSettings.getState();

  // Preserve current active user's maps before switching/updating
  const prevKey = `${s.activeUserId}::${s.tuningId}`;
  const savedUserProgress = { ...s.userProgress, [s.activeUserId]: s.progress };
  const savedTuningProgress = { ...s.tuningProgress, [prevKey]: s.progress };
  const savedTuningPlacement = { ...s.tuningPlacement, [prevKey]: s.placement };

  const backupNameClean = backup.user.name.trim().slice(0, 24) || 'Player 1';
  const matched = s.users.find(
    (u) =>
      u.id === backup.user.id ||
      u.name.toLowerCase() === backupNameClean.toLowerCase(),
  );

  let targetUser: UserProfile;
  let createdUser = false;
  let nextUsers = s.users;

  if (matched) {
    targetUser = matched;
  } else {
    createdUser = true;
    const desiredId = backup.user.id?.trim();
    const idAvailable = desiredId && !s.users.some((u) => u.id === desiredId);
    const newId = idAvailable
      ? desiredId
      : `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    targetUser = {
      id: newId,
      name: backupNameClean,
      createdAt: backup.user.createdAt || Date.now(),
    };
    nextUsers = [...s.users, targetUser];
  }

  const targetId = targetUser.id;
  const targetPrefix = `${targetId}::`;
  const nextTuningId = VALID_TUNING_IDS.has(backup.tuningId) ? backup.tuningId : s.tuningId;

  // Replace target user's tuningProgress / tuningPlacement / placementDismissed while leaving other users untouched
  const nextTp: Record<string, Record<string, LevelProgress>> = {};
  for (const [k, v] of Object.entries(savedTuningProgress)) {
    if (!k.startsWith(targetPrefix)) nextTp[k] = v;
  }
  for (const [tid, prog] of Object.entries(backup.tuningProgress)) {
    nextTp[`${targetPrefix}${tid}`] = { ...prog };
  }
  const activeProg = {
    ...(backup.tuningProgress[nextTuningId] ?? backup.progress ?? {}),
  };
  nextTp[`${targetPrefix}${nextTuningId}`] = activeProg;

  const nextPl: Record<string, PlacementPlan | null> = {};
  for (const [k, v] of Object.entries(savedTuningPlacement)) {
    if (!k.startsWith(targetPrefix)) nextPl[k] = v;
  }
  for (const [tid, plan] of Object.entries(backup.tuningPlacement)) {
    nextPl[`${targetPrefix}${tid}`] = plan;
  }
  const activePlan = nextPl[`${targetPrefix}${nextTuningId}`] ?? null;

  const nextDismissed: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(s.placementDismissed)) {
    if (!k.startsWith(targetPrefix)) nextDismissed[k] = v;
  }
  for (const [tid, dismissed] of Object.entries(backup.placementDismissed)) {
    nextDismissed[`${targetPrefix}${tid}`] = Boolean(dismissed);
  }

  await writeUserDb(targetId, {
    attempts: backup.attempts.map(stripAttemptId),
    cards: backup.cards,
    cells: backup.cells,
  });
  clearSession(targetId);

  const portablePrefs = backup.preferences ?? {};
  useSettings.setState({
    ...portablePrefs,
    users: nextUsers,
    activeUserId: targetId,
    tuningId: nextTuningId,
    userProgress: { ...savedUserProgress, [targetId]: activeProg },
    tuningProgress: nextTp,
    progress: activeProg,
    tuningPlacement: nextPl,
    placement: activePlan,
    placementDismissed: nextDismissed,
    selectedLevelId: '',
  });
  useSettings.getState().bumpStatsVersion();

  return {
    userName: targetUser.name,
    passedLevels: countPassedLevels(backup.tuningProgress, activeProg),
    attempts: backup.attempts.length,
    cells: backup.cells.length,
    createdUser,
  };
}

export async function exportUserProgress(): Promise<BackupTransferSummary> {
  const s = useSettings.getState();
  const uid = s.activeUserId || 'default';
  const d = getUserDb(uid);
  const [attempts, cards, cells] = await Promise.all([
    d.attempts.toArray(),
    d.cards.toArray(),
    d.cells.toArray(),
  ]);
  const backup = buildUserProgressBackup(s, { attempts, cards, cells });

  const slug =
    backup.user.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'player';
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = `fretomize-progress-${slug}-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);

  return {
    userName: backup.user.name,
    passedLevels: countPassedLevels(backup.tuningProgress, backup.progress),
    attempts: backup.attempts.length,
    cells: backup.cells.length,
    createdUser: false,
  };
}

export async function importUserProgress(file: File): Promise<BackupTransferSummary> {
  const rawText = await file.text();
  const backup = parseBackupJson(rawText);
  return applyUserProgressBackup(backup);
}

export const exportBackup = exportUserProgress;
export const importBackup = importUserProgress;
