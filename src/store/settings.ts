import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Accidental } from '../music/notes';
import { getTuning } from '../music/fretboard';
import type { SoundKit } from '../audio/sfx';
import type { MetSound } from '../audio/metronome';
import type { RoomGate } from '../audio/roomFilter';

export type ThemeMode = 'dark' | 'light';

const tpKey = (userId: string, tuningId: string) => `${userId}::${tuningId}`;

export interface LevelProgress {
  best: number; // best pass-rate 0..1
  passed: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  createdAt: number;
}

const DEFAULT_USER: UserProfile = { id: 'default', name: 'Player 1', createdAt: 1700000000000 };

interface SettingsState {
  deviceId: string;
  a4: number;
  accidental: Accidental;
  tuningId: string;
  timed: boolean;
  autoAdvance: boolean;
  /** Drill on one string: index into the tuning (0 = lowest), or -1 for any string. */
  stringFocus: number;
  strictOctave: boolean;
  /** UI scale multiplier on top of the automatic fit-to-window scale (1 = default) */
  uiScale: number;
  /** how tight scoring tolerances are */
  strictness: 'relaxed' | 'normal' | 'strict';
  /** where the student left off in the UI */
  lastTab: string;
  lastGroup: string;
  selectedLevelId: string;
  freeMode: boolean;
  /** expandable SESSION + METRONOME rack drawer on the main drill console */
  rackOpen: boolean;
  metronomeOn: boolean;
  bpm: number;
  metVolume: number;
  limitSec: number;
  /** Maximum fret for practice drills (5, 7, 9, or 12). */
  maxFret: number;
  /** Reaction offset (ms) measured by calibration, subtracted from reaction time. */
  latencyMs: number;
  /** Audio round-trip offset (ms) subtracted before scoring metronome beat alignment. */
  beatOffsetMs: number;
  /** Speak target note cues aloud via Web Speech Synthesis during prep. */
  speakNotes: boolean;
  /** Preferred SpeechSynthesisVoice URI ('' = Auto best natural English voice). */
  voiceURI: string;
  /** Play musical hit/miss/stage feedback sounds. */
  sfxOn: boolean;
  /** Play warm reference string tone on NEW NOTE intro steps. */
  refToneOn: boolean;
  /** Musical feedback sound kit. */
  soundKit: SoundKit;
  /** Metronome click sound timbre. */
  metSound: MetSound;
  /** Room/speech filtering strictness ('quiet' | 'normal' | 'noisy'). */
  roomGate: RoomGate;
  /** Console visual theme ('dark' | 'light'). */
  theme: ThemeMode;
  /** Measured RMS noise floor; onset threshold is derived from it. */
  noiseFloor: number;
  /** Local multi-user profiles (username only, no auth needed) */
  users: UserProfile[];
  activeUserId: string;
  userProgress: Record<string, Record<string, LevelProgress>>;
  /** Progress isolated per `${userId}::${tuningId}` */
  tuningProgress: Record<string, Record<string, LevelProgress>>;
  /** Active user + tuning level progress */
  progress: Record<string, LevelProgress>;
  set: (p: Partial<Omit<SettingsState, 'set' | 'recordLevel' | 'createUser' | 'switchUser' | 'deleteUser' | 'resetActiveProgress'>>) => void;
  recordLevel: (id: string, passRate: number, threshold?: number) => void;
  createUser: (name: string) => UserProfile | null;
  switchUser: (id: string) => void;
  deleteUser: (id: string) => string;
  resetActiveProgress: () => void;
}

export const PASS_RATE_TO_UNLOCK = 0.8;

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      deviceId: '',
      a4: 440,
      accidental: 'sharp',
      tuningId: 'bass4-standard',
      timed: true,
      autoAdvance: true,
      stringFocus: 0,
      strictOctave: true,
      uiScale: 1,
      strictness: 'normal',
      lastTab: 'drill',
      lastGroup: 'lessons',
      selectedLevelId: '',
      freeMode: false,
      rackOpen: false,
      metronomeOn: false,
      bpm: 80,
      metVolume: 0.6,
      limitSec: 5,
      maxFret: 12,
      latencyMs: 0,
      beatOffsetMs: 55,
      speakNotes: true,
      voiceURI: '',
      sfxOn: true,
      refToneOn: true,
      soundKit: 'studio' as SoundKit,
      metSound: 'woodblock' as MetSound,
      roomGate: 'normal' as RoomGate,
      theme: 'dark' as ThemeMode,
      noiseFloor: 0.005,
      users: [DEFAULT_USER],
      activeUserId: 'default',
      userProgress: {},
      tuningProgress: {},
      progress: {},
      set: (p) => {
        const s = get();
        if (p.tuningId !== undefined && p.tuningId !== s.tuningId) {
          const nextTuning = getTuning(p.tuningId);
          const nextMap = { ...s.tuningProgress, [tpKey(s.activeUserId, s.tuningId)]: s.progress };
          const loaded = nextMap[tpKey(s.activeUserId, p.tuningId)] ?? {};
          const focus = p.stringFocus !== undefined ? p.stringFocus : s.stringFocus;
          set({
            ...p,
            tuningProgress: nextMap,
            progress: loaded,
            selectedLevelId: p.selectedLevelId ?? '',
            stringFocus: focus >= nextTuning.strings.length ? -1 : focus,
          });
        } else {
          set(p);
        }
      },
      recordLevel: (id, passRate, threshold = PASS_RATE_TO_UNLOCK) => {
        const s = get();
        const prev = s.progress[id];
        const best = Math.max(prev?.best ?? 0, passRate);
        const passed = !!prev?.passed || passRate >= threshold;
        const nextProg = { ...s.progress, [id]: { best, passed } };
        set({
          progress: nextProg,
          userProgress: { ...s.userProgress, [s.activeUserId]: nextProg },
          tuningProgress: { ...s.tuningProgress, [tpKey(s.activeUserId, s.tuningId)]: nextProg },
        });
      },
      createUser: (rawName: string) => {
        const clean = rawName.trim().slice(0, 24);
        if (!clean) return null;
        const s = get();
        const savedMap = { ...s.userProgress, [s.activeUserId]: s.progress };
        const savedTp = { ...s.tuningProgress, [tpKey(s.activeUserId, s.tuningId)]: s.progress };
        const existing = s.users.find((u) => u.name.toLowerCase() === clean.toLowerCase());
        if (existing) {
          const nextProg = savedTp[tpKey(existing.id, s.tuningId)] ?? savedMap[existing.id] ?? {};
          set({
            userProgress: savedMap,
            tuningProgress: savedTp,
            activeUserId: existing.id,
            progress: nextProg,
            selectedLevelId: '',
          });
          return existing;
        }
        const profile: UserProfile = {
          id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: clean,
          createdAt: Date.now(),
        };
        set({
          users: [...s.users, profile],
          userProgress: { ...savedMap, [profile.id]: {} },
          tuningProgress: { ...savedTp, [tpKey(profile.id, s.tuningId)]: {} },
          activeUserId: profile.id,
          progress: {},
          selectedLevelId: '',
        });
        return profile;
      },
      switchUser: (id: string) => {
        const s = get();
        if (!s.users.some((u) => u.id === id)) return;
        const savedMap = { ...s.userProgress, [s.activeUserId]: s.progress };
        const savedTp = { ...s.tuningProgress, [tpKey(s.activeUserId, s.tuningId)]: s.progress };
        set({
          userProgress: savedMap,
          tuningProgress: savedTp,
          activeUserId: id,
          progress: savedTp[tpKey(id, s.tuningId)] ?? savedMap[id] ?? {},
          selectedLevelId: '',
        });
      },
      deleteUser: (id: string) => {
        const s = get();
        const remaining = s.users.filter((u) => u.id !== id);
        const nextMap = { ...s.userProgress };
        delete nextMap[id];
        const nextTp: Record<string, Record<string, LevelProgress>> = {};
        for (const [k, v] of Object.entries(s.tuningProgress)) {
          if (!k.startsWith(`${id}::`)) nextTp[k] = v;
        }
        if (remaining.length === 0) {
          const fresh: UserProfile = { id: 'default', name: 'Player 1', createdAt: Date.now() };
          set({
            users: [fresh],
            activeUserId: fresh.id,
            userProgress: {},
            tuningProgress: {},
            progress: {},
            selectedLevelId: '',
          });
          return fresh.id;
        }
        const nextActive = s.activeUserId === id ? remaining[0].id : s.activeUserId;
        set({
          users: remaining,
          activeUserId: nextActive,
          userProgress: nextMap,
          tuningProgress: nextTp,
          progress: nextTp[tpKey(nextActive, s.tuningId)] ?? nextMap[nextActive] ?? {},
          selectedLevelId: '',
        });
        return nextActive;
      },
      resetActiveProgress: () => {
        const s = get();
        const nextTp = { ...s.tuningProgress };
        for (const k of Object.keys(nextTp)) {
          if (k.startsWith(`${s.activeUserId}::`)) nextTp[k] = {};
        }
        set({
          progress: {},
          userProgress: { ...s.userProgress, [s.activeUserId]: {} },
          tuningProgress: nextTp,
          selectedLevelId: '',
        });
      },
    }),
    {
      name: 'fretomize-settings',
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SettingsState>;
        const users = Array.isArray(p.users) && p.users.length > 0 ? p.users : [DEFAULT_USER];
        const activeUserId = p.activeUserId && users.some((u) => u.id === p.activeUserId) ? p.activeUserId : users[0].id;
        const tuningId = p.tuningId ?? current.tuningId;
        const userProgress = { ...(p.userProgress ?? {}) };
        if (p.progress && !userProgress[activeUserId]) {
          userProgress[activeUserId] = p.progress;
        }
        const tuningProgress = { ...(p.tuningProgress ?? {}) };
        const key = tpKey(activeUserId, tuningId);
        if (!tuningProgress[key]) {
          const legacy = userProgress[activeUserId] ?? p.progress;
          if (legacy) tuningProgress[key] = legacy;
        }
        const rawGroup = p.lastGroup;
        const normalizedGroup =
          rawGroup === 'learn'
            ? 'lessons'
            : rawGroup === 'theory'
              ? 'trials'
              : rawGroup === 'practice'
                ? 'clinic'
                : rawGroup === 'lessons' || rawGroup === 'trials' || rawGroup === 'clinic'
                  ? rawGroup
                  : 'lessons';
        return {
          ...current,
          ...p,
          lastGroup: normalizedGroup,
          theme: p.theme === 'light' ? 'light' : 'dark',
          speakNotes: p.soundKit === undefined ? true : (p.speakNotes ?? current.speakNotes),
          users,
          activeUserId,
          tuningId,
          userProgress,
          tuningProgress,
          progress: tuningProgress[key] ?? {},
        };
      },
    },
  ),
);

export function onsetMinLevel(noiseFloor: number, mode: 'bass' | 'guitar' = 'bass', roomGate: RoomGate = 'normal'): number {
  const base = mode === 'guitar'
    ? Math.max(0.006, noiseFloor * 3.2)
    : Math.max(0.012, noiseFloor * 4);
  if (roomGate === 'quiet') return base * 0.85;
  if (roomGate === 'noisy') return Math.max(base * 1.85, mode === 'guitar' ? 0.015 : 0.025);
  return base;
}
