import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Accidental } from '../music/notes';
import { getTuning } from '../music/fretboard';
import type { SoundKit } from '../audio/sfx';
import type { MetSound } from '../audio/metronome';
import type { RoomGate } from '../audio/roomFilter';
import type { PlacementPlan } from '../drill/placement';

export type ThemeMode = 'dark' | 'light';

const tpKey = (userId: string, tuningId: string) => `${userId}::${tuningId}`;

export interface LevelProgress {
  best: number; // best pass-rate 0..1
  passed: boolean;
  placed?: boolean;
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
  /** Skill check placement plans isolated per `${userId}::${tuningId}` */
  tuningPlacement: Record<string, PlacementPlan | null>;
  /** Active user + tuning placement plan */
  placement: PlacementPlan | null;
  /** First-launch placement prompt dismissed per `${userId}::${tuningId}` */
  placementDismissed: Record<string, boolean>;
  /** Tracks which lessons have completed their visual+verbal coaching intro per `${userId}::${levelId}` */
  coachedLevels: Record<string, boolean>;
  /** Incremented after topbar/profile mutations so active STATS listeners reload cleanly. */
  statsVersion: number;
  set: (p: Partial<Omit<SettingsState, 'set' | 'recordLevel' | 'createUser' | 'switchUser' | 'deleteUser' | 'resetActiveProgress' | 'applyPlacement' | 'dismissPlacement' | 'markLessonCoached' | 'statsVersion' | 'bumpStatsVersion'>>) => void;
  bumpStatsVersion: () => void;
  recordLevel: (id: string, passRate: number, threshold?: number) => void;
  applyPlacement: (plan: PlacementPlan) => void;
  dismissPlacement: () => void;
  markLessonCoached: (levelId: string) => void;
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
      tuningPlacement: {},
      placement: null,
      placementDismissed: {},
      coachedLevels: {},
      statsVersion: 0,
      bumpStatsVersion: () => set((s) => ({ statsVersion: s.statsVersion + 1 })),
      set: (p) => {
        const s = get();
        if (p.tuningId !== undefined && p.tuningId !== s.tuningId) {
          const nextTuning = getTuning(p.tuningId);
          const curKey = tpKey(s.activeUserId, s.tuningId);
          const nextKey = tpKey(s.activeUserId, p.tuningId);
          const nextMap = { ...s.tuningProgress, [curKey]: s.progress };
          const nextPlacements = { ...s.tuningPlacement, [curKey]: s.placement };
          const loaded = nextMap[nextKey] ?? {};
          const loadedPlacement = nextPlacements[nextKey] ?? null;
          const focus = p.stringFocus !== undefined ? p.stringFocus : s.stringFocus;
          set({
            ...p,
            tuningProgress: nextMap,
            progress: loaded,
            tuningPlacement: nextPlacements,
            placement: loadedPlacement,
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
        const nextProg = {
          ...s.progress,
          [id]: { best, passed, ...(passed && prev?.placed && passRate >= threshold ? {} : prev?.placed ? { placed: true } : {}) },
        };
        set({
          progress: nextProg,
          userProgress: { ...s.userProgress, [s.activeUserId]: nextProg },
          tuningProgress: { ...s.tuningProgress, [tpKey(s.activeUserId, s.tuningId)]: nextProg },
        });
      },
      applyPlacement: (plan) => {
        const s = get();
        const key = tpKey(s.activeUserId, s.tuningId);
        const nextProg: Record<string, LevelProgress> = { ...s.progress };
        for (const gateId of plan.unlockedGates) {
          const prev = nextProg[gateId];
          nextProg[gateId] = {
            best: Math.max(prev?.best ?? 0, PASS_RATE_TO_UNLOCK),
            passed: true,
            placed: prev?.passed && !prev?.placed ? undefined : true,
          };
        }
        set({
          progress: nextProg,
          userProgress: { ...s.userProgress, [s.activeUserId]: nextProg },
          tuningProgress: { ...s.tuningProgress, [key]: nextProg },
          placement: plan,
          tuningPlacement: { ...s.tuningPlacement, [key]: plan },
          placementDismissed: { ...s.placementDismissed, [key]: true },
          lastGroup: 'lessons',
          selectedLevelId: plan.recommendedLessonId,
        });
      },
      dismissPlacement: () => {
        const s = get();
        const key = tpKey(s.activeUserId, s.tuningId);
        set({
          placementDismissed: { ...s.placementDismissed, [key]: true },
        });
      },
      markLessonCoached: (levelId: string) => {
        const s = get();
        const key = `${s.activeUserId}::${levelId}`;
        set({
          coachedLevels: { ...s.coachedLevels, [key]: true },
        });
      },
      createUser: (rawName: string) => {
        const clean = rawName.trim().slice(0, 24);
        if (!clean) return null;
        const s = get();
        const savedMap = { ...s.userProgress, [s.activeUserId]: s.progress };
        const curKey = tpKey(s.activeUserId, s.tuningId);
        const savedTp = { ...s.tuningProgress, [curKey]: s.progress };
        const savedPl = { ...s.tuningPlacement, [curKey]: s.placement };
        const existing = s.users.find((u) => u.name.toLowerCase() === clean.toLowerCase());
        if (existing) {
          const exKey = tpKey(existing.id, s.tuningId);
          const nextProg = savedTp[exKey] ?? savedMap[existing.id] ?? {};
          set({
            userProgress: savedMap,
            tuningProgress: savedTp,
            tuningPlacement: savedPl,
            activeUserId: existing.id,
            progress: nextProg,
            placement: savedPl[exKey] ?? null,
            selectedLevelId: '',
          });
          return existing;
        }
        const profile: UserProfile = {
          id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: clean,
          createdAt: Date.now(),
        };
        const profKey = tpKey(profile.id, s.tuningId);
        set({
          users: [...s.users, profile],
          userProgress: { ...savedMap, [profile.id]: {} },
          tuningProgress: { ...savedTp, [profKey]: {} },
          tuningPlacement: { ...savedPl, [profKey]: null },
          activeUserId: profile.id,
          progress: {},
          placement: null,
          selectedLevelId: '',
        });
        return profile;
      },
      switchUser: (id: string) => {
        const s = get();
        if (!s.users.some((u) => u.id === id)) return;
        const savedMap = { ...s.userProgress, [s.activeUserId]: s.progress };
        const curKey = tpKey(s.activeUserId, s.tuningId);
        const savedTp = { ...s.tuningProgress, [curKey]: s.progress };
        const savedPl = { ...s.tuningPlacement, [curKey]: s.placement };
        const nextKey = tpKey(id, s.tuningId);
        set({
          userProgress: savedMap,
          tuningProgress: savedTp,
          tuningPlacement: savedPl,
          activeUserId: id,
          progress: savedTp[nextKey] ?? savedMap[id] ?? {},
          placement: savedPl[nextKey] ?? null,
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
        const nextPl: Record<string, PlacementPlan | null> = {};
        for (const [k, v] of Object.entries(s.tuningPlacement)) {
          if (!k.startsWith(`${id}::`)) nextPl[k] = v;
        }
        const nextDismissed: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(s.placementDismissed)) {
          if (!k.startsWith(`${id}::`)) nextDismissed[k] = v;
        }
        if (remaining.length === 0) {
          const fresh: UserProfile = { id: 'default', name: 'Player 1', createdAt: Date.now() };
          set({
            users: [fresh],
            activeUserId: fresh.id,
            userProgress: {},
            tuningProgress: {},
            progress: {},
            tuningPlacement: {},
            placement: null,
            placementDismissed: {},
            selectedLevelId: '',
          });
          return fresh.id;
        }
        const nextActive = s.activeUserId === id ? remaining[0].id : s.activeUserId;
        const nextKey = tpKey(nextActive, s.tuningId);
        set({
          users: remaining,
          activeUserId: nextActive,
          userProgress: nextMap,
          tuningProgress: nextTp,
          progress: nextTp[nextKey] ?? nextMap[nextActive] ?? {},
          tuningPlacement: nextPl,
          placement: nextPl[nextKey] ?? null,
          placementDismissed: nextDismissed,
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
        const nextPl = { ...s.tuningPlacement };
        for (const k of Object.keys(nextPl)) {
          if (k.startsWith(`${s.activeUserId}::`)) delete nextPl[k];
        }
        const nextDismissed = { ...s.placementDismissed };
        for (const k of Object.keys(nextDismissed)) {
          if (k.startsWith(`${s.activeUserId}::`)) delete nextDismissed[k];
        }
        const nextCoached = { ...s.coachedLevels };
        for (const k of Object.keys(nextCoached)) {
          if (k.startsWith(`${s.activeUserId}::`)) delete nextCoached[k];
        }
        set({
          progress: {},
          userProgress: { ...s.userProgress, [s.activeUserId]: {} },
          tuningProgress: nextTp,
          placement: null,
          tuningPlacement: nextPl,
          placementDismissed: nextDismissed,
          coachedLevels: nextCoached,
          selectedLevelId: '',
        });
      },
    }),
    {
      name: 'fretomize-settings',
      partialize: (state) => {
        const { statsVersion: _sv, ...persisted } = state;
        return persisted;
      },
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
        const tuningPlacement = { ...(p.tuningPlacement ?? {}) };
        const placementDismissed = { ...(p.placementDismissed ?? {}) };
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
          tuningPlacement,
          placement: tuningPlacement[key] ?? null,
          placementDismissed,
        };
      },
    },
  ),
);

export function onsetMinLevel(noiseFloor: number, mode: 'bass' | 'guitar' = 'bass', roomGate: RoomGate = 'normal'): number {
  const base = mode === 'guitar'
    ? Math.max(0.005, noiseFloor * 3.0)
    : Math.max(0.007, noiseFloor * 3.6);
  if (roomGate === 'quiet') return base * 0.8;
  if (roomGate === 'noisy') return Math.max(base * 1.5, mode === 'guitar' ? 0.010 : 0.013);
  return base;
}
