import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newCell, reviewCell, type Cell } from '../drill/cells';
import { newCard, reviewCard, type Card } from '../drill/srs';
import type { AttemptRow } from './db';
import {
  applyUserProgressBackup,
  buildUserProgressBackup,
  parseBackupJson,
  type BackupSettingsSnapshot,
  type UserDbPayload,
} from './backup';
import { useSettings, type UserProfile } from './settings';

function sampleAttempt(pc = 4): AttemptRow {
  return {
    id: 99,
    ts: 1700000100000,
    targetPc: pc,
    tuningId: 'bass4-standard',
    string: 0,
    fret: 0,
    levelId: 'learn-s0-lm',
    detectedMidi: 28,
    centsErr: -2,
    reactionMs: 540,
    cleanliness: 95,
    score: 96,
    pass: true,
  };
}

function sampleCard(pc = 4): Card {
  return reviewCard(newCard(pc), 96, true, 540, 1700000100000);
}

function sampleCell(): Cell {
  return reviewCell(newCell('bass4-standard', 0, 0, 28), 95, true, 520, 1700000100000);
}

describe('per-user progress export & import', () => {
  const userA: UserProfile = { id: 'default', name: 'Player 1', createdAt: 1700000000000 };
  const userB: UserProfile = { id: 'u-alice', name: 'Alice', createdAt: 1700000005000 };

  beforeEach(() => {
    useSettings.setState({
      deviceId: 'local-usb-interface',
      voiceURI: 'local-en-gb',
      noiseFloor: 0.0042,
      latencyMs: 65,
      beatOffsetMs: 40,
      a4: 440,
      accidental: 'sharp',
      tuningId: 'bass4-standard',
      users: [userA],
      activeUserId: userA.id,
      userProgress: { [userA.id]: { primer: { best: 1, passed: true } } },
      tuningProgress: { 'default::bass4-standard': { primer: { best: 1, passed: true } } },
      progress: { primer: { best: 1, passed: true } },
      tuningPlacement: {},
      placement: null,
      placementDismissed: {},
      statsVersion: 0,
    });
  });

  it('buildUserProgressBackup isolates only the active user and omits hardware settings', () => {
    const snapshot: BackupSettingsSnapshot = {
      users: [userA, userB],
      activeUserId: userB.id,
      tuningId: 'guitar-standard',
      progress: { 'learn-s0-lm': { best: 0.9, passed: true } },
      tuningProgress: {
        'default::bass4-standard': { primer: { best: 1, passed: true } },
        'u-alice::guitar-standard': { 'learn-s0-lm': { best: 0.9, passed: true } },
        'u-alice::bass4-standard': { 'learn-s0': { best: 0.85, passed: true } },
      },
      placement: null,
      tuningPlacement: {
        'default::bass4-standard': null,
        'u-alice::bass4-standard': null,
      },
      placementDismissed: {
        'default::bass4-standard': true,
        'u-alice::guitar-standard': true,
      },
      a4: 442,
      accidental: 'flat',
      bpm: 95,
    };
    const backup = buildUserProgressBackup(snapshot, {
      attempts: [sampleAttempt()],
      cards: [sampleCard()],
      cells: [sampleCell()],
    });

    expect(backup.version).toBe(2);
    expect(backup.scope).toBe('user-progress');
    expect(backup.user.name).toBe('Alice');
    expect(Object.keys(backup.tuningProgress).sort()).toEqual([
      'bass4-standard',
      'guitar-standard',
    ]);
    expect(backup.placementDismissed).toEqual({ 'guitar-standard': true });
    expect(backup.attempts[0]).not.toHaveProperty('id');
    expect(backup.preferences?.a4).toBe(442);
    expect(backup.preferences?.accidental).toBe('flat');
    expect(backup as unknown as Record<string, unknown>).not.toHaveProperty('deviceId');
    expect(backup.preferences as Record<string, unknown>).not.toHaveProperty('deviceId');
    expect(backup.preferences as Record<string, unknown>).not.toHaveProperty('noiseFloor');
  });

  it('parseBackupJson accepts v2, migrates legacy v1, and rejects invalid inputs', () => {
    const v1 = JSON.stringify({
      app: 'fretomize',
      version: 1,
      exportedAt: 1700000200000,
      settings: {
        users: [userA, userB],
        activeUserId: userB.id,
        tuningId: 'bass4-standard',
        progress: { 'learn-s1': { best: 0.92, passed: true } },
        tuningProgress: {
          'u-alice::bass4-standard': { 'learn-s1': { best: 0.92, passed: true } },
        },
        tuningPlacement: {},
        placementDismissed: { 'u-alice::bass4-standard': true },
        a4: 438,
      },
      attempts: [sampleAttempt()],
      cards: [sampleCard()],
      cells: [sampleCell()],
    });

    const migrated = parseBackupJson(v1);
    expect(migrated.version).toBe(2);
    expect(migrated.user.name).toBe('Alice');
    expect(migrated.tuningProgress['bass4-standard']?.['learn-s1']?.passed).toBe(true);
    expect(migrated.preferences?.a4).toBe(438);
    expect(migrated.attempts[0]).not.toHaveProperty('id');

    const roundTrip = parseBackupJson(JSON.stringify(migrated));
    expect(roundTrip.user.name).toBe('Alice');
    expect(roundTrip.cells).toHaveLength(1);

    expect(() => parseBackupJson('{bad json')).toThrow('Invalid JSON backup file');
    expect(() => parseBackupJson('{"app":"other","version":1}')).toThrow(
      'Not a Fretomize backup file',
    );
  });

  it('applyUserProgressBackup creates a new user cleanly without wiping existing users or local audio hardware', async () => {
    const written: { userId: string; payload: UserDbPayload }[] = [];
    const writer = vi.fn(async (userId: string, payload: UserDbPayload) => {
      written.push({ userId, payload });
    });

    const backup = buildUserProgressBackup(
      {
        users: [userB],
        activeUserId: userB.id,
        tuningId: 'bass4-dropd',
        progress: { 'learn-s0-lm': { best: 0.95, passed: true }, 'learn-s0': { best: 0.88, passed: true } },
        tuningProgress: {
          'u-alice::bass4-dropd': {
            'learn-s0-lm': { best: 0.95, passed: true },
            'learn-s0': { best: 0.88, passed: true },
          },
        },
        placement: null,
        tuningPlacement: {},
        placementDismissed: { 'u-alice::bass4-dropd': true },
        a4: 441,
      },
      { attempts: [sampleAttempt()], cards: [sampleCard()], cells: [sampleCell()] },
    );

    const summary = await applyUserProgressBackup(backup, writer);

    expect(summary).toEqual({
      userName: 'Alice',
      passedLevels: 2,
      attempts: 1,
      cells: 1,
      createdUser: true,
    });
    expect(writer).toHaveBeenCalledTimes(1);
    expect(written[0].userId).toBe('u-alice');

    const next = useSettings.getState();
    expect(next.users.map((u) => u.name)).toEqual(['Player 1', 'Alice']);
    expect(next.activeUserId).toBe('u-alice');
    expect(next.tuningId).toBe('bass4-dropd');
    expect(next.progress['learn-s0']?.passed).toBe(true);
    // Existing Player 1 progress stays isolated & intact
    expect(next.tuningProgress['default::bass4-standard']?.primer?.passed).toBe(true);
    // Local hardware config untouched
    expect(next.deviceId).toBe('local-usb-interface');
    expect(next.noiseFloor).toBe(0.0042);
    expect(next.voiceURI).toBe('local-en-gb');
    // Live UI bump
    expect(next.statsVersion).toBe(1);
  });

  it('applyUserProgressBackup updates a matching user in place without creating duplicates', async () => {
    const writer = vi.fn(async () => {});
    const alicePayload = buildUserProgressBackup(
      {
        users: [{ id: 'u-remote', name: 'Player 1', createdAt: 1700000009000 }],
        activeUserId: 'u-remote',
        tuningId: 'bass4-standard',
        progress: { primer: { best: 1, passed: true }, 'learn-s0-lm': { best: 0.91, passed: true } },
        tuningProgress: {
          'u-remote::bass4-standard': {
            primer: { best: 1, passed: true },
            'learn-s0-lm': { best: 0.91, passed: true },
          },
        },
        placement: null,
        tuningPlacement: {},
        placementDismissed: {},
      },
      { attempts: [sampleAttempt()], cards: [sampleCard()], cells: [sampleCell()] },
    );

    const summary = await applyUserProgressBackup(alicePayload, writer);

    expect(summary.createdUser).toBe(false);
    expect(summary.userName).toBe('Player 1');
    const next = useSettings.getState();
    expect(next.users).toHaveLength(1);
    expect(next.activeUserId).toBe('default');
    expect(next.progress['learn-s0-lm']?.passed).toBe(true);
    expect(writer).toHaveBeenCalledWith('default', expect.anything());
  });
});
