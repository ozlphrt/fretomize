import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { engine } from '../audio/engine';
import { foldOctaveJitter, type RoomGate } from '../audio/roomFilter';
import { playHit, playReferenceNote, type SoundKit } from '../audio/sfx';
import {
  positionsForPitchClass,
  stringDisplayName,
  type Position,
  type Tuning,
} from '../music/fretboard';
import { freqToMidi, noteName, noteWithOctave, pitchClass, type Accidental } from '../music/notes';
import { onsetMinLevel } from '../store/settings';
import { Fretboard, type FretMarker } from './Fretboard';

export interface MistakeCoachTarget {
  key: string;
  title: string;
  noteName: string;
  pc: number;
  position?: Position;
  anyString?: boolean;
  octaveAboveRoot?: boolean;
  lastRootMidi?: number | null;
  missCount: number;
}

interface Props {
  target: MistakeCoachTarget;
  tuning: Tuning;
  accidental: Accidental;
  a4: number;
  noiseFloor: number;
  roomGate: RoomGate;
  sfxOn: boolean;
  soundKit: SoundKit;
  onClose: () => void;
}

function mapMidiToPosition(
  midi: number,
  tuning: Tuning,
  preferredString?: number,
): Position | null {
  const exact: Position[] = [];
  for (let s = 0; s < tuning.strings.length; s++) {
    const f = midi - tuning.strings[s];
    if (f >= 0 && f <= 12) {
      exact.push({ string: s, fret: f, midi });
    }
  }
  if (exact.length) {
    if (preferredString !== undefined) {
      exact.sort((a, b) => Math.abs(a.string - preferredString) - Math.abs(b.string - preferredString));
    }
    return exact[0];
  }
  const pcPositions = positionsForPitchClass(pitchClass(midi), tuning);
  if (!pcPositions.length) return null;
  pcPositions.sort((a, b) => Math.abs(a.midi - midi) - Math.abs(b.midi - midi));
  return pcPositions[0];
}

function medianNum(vals: readonly number[]): number {
  const sorted = [...vals].sort((a, b) => a - b);
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

export function MistakeCoachModal({
  target,
  tuning,
  accidental,
  a4,
  noiseFloor,
  roomGate,
  sfxOn,
  soundKit,
  onClose,
}: Props) {
  const [livePluck, setLivePluck] = useState<{
    midi: number;
    pos: Position | null;
    matched: boolean;
    seq: number;
  } | null>(null);
  const [hitCount, setHitCount] = useState(0);

  const bufRef = useRef<{ t: number; m: number }[]>([]);
  const lastSoundTsRef = useRef(0);
  const inMatchedStateRef = useRef(false);
  const lastChimeTsRef = useRef(0);
  const seqRef = useRef(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const minLevel = onsetMinLevel(noiseFloor, tuning.category, roomGate) * 0.7;
    return engine.subscribe((f) => {
      const now = f.t;
      if (f.freq !== null && f.clarity >= 0.65 && f.rms >= minLevel) {
        lastSoundTsRef.current = now;
        const m = freqToMidi(f.freq, a4);
        const buf = bufRef.current;
        buf.push({ t: now, m });
        while (buf.length > 4 || (buf.length > 0 && now - buf[0].t > 140)) {
          buf.shift();
        }
        if (buf.length < 2) return;

        const folded = foldOctaveJitter(buf.map((x) => x.m));
        const medMidi = Math.round(medianNum(folded));

        let matched: boolean;
        if (target.anyString || !target.position) {
          const pcMatch = pitchClass(medMidi) === target.pc;
          const octOk =
            !target.octaveAboveRoot ||
            target.lastRootMidi == null ||
            medMidi >= target.lastRootMidi + 9;
          matched = pcMatch && octOk;
        } else {
          matched =
            medMidi === target.position.midi ||
            (target.position.midi <= 32 && medMidi === target.position.midi + 12);
        }

        const pos = mapMidiToPosition(medMidi, tuning, target.position?.string);
        seqRef.current += 1;
        setLivePluck({ midi: medMidi, pos, matched, seq: seqRef.current });

        if (matched && !inMatchedStateRef.current) {
          inMatchedStateRef.current = true;
          setHitCount((c) => c + 1);
          if (sfxOn && performance.now() - lastChimeTsRef.current > 650) {
            lastChimeTsRef.current = performance.now();
            playHit(true, soundKit);
          }
        } else if (!matched) {
          inMatchedStateRef.current = false;
        }
      } else if (now - lastSoundTsRef.current > 180) {
        bufRef.current = [];
        inMatchedStateRef.current = false;
      }
    });
  }, [a4, noiseFloor, roomGate, sfxOn, soundKit, target, tuning]);

  const targetPositions = useMemo(() => {
    const allPc = positionsForPitchClass(target.pc, tuning);
    if (target.anyString || !target.position) {
      return {
        primary: target.position ? [target.position] : allPc,
        extras: target.position
          ? allPc.filter(
              (p) => !(p.string === target.position!.string && p.fret === target.position!.fret),
            )
          : ([] as Position[]),
      };
    }
    return {
      primary: [target.position],
      extras: [] as Position[],
    };
  }, [target, tuning]);

  const markers: FretMarker[] = useMemo(() => {
    const out: FretMarker[] = [];
    for (const p of targetPositions.primary) {
      out.push({ ...p, kind: 'target' });
    }
    if (livePluck?.pos) {
      out.push({
        ...livePluck.pos,
        kind: livePluck.matched ? 'hit' : 'wrong',
      });
    }
    return out;
  }, [livePluck, targetPositions]);

  const heardText = useMemo(() => {
    if (!livePluck) {
      return 'Pluck your instrument — your live note will light up on the neck below.';
    }
    const heardOct = noteWithOctave(livePluck.midi, accidental);
    const heardPcName = noteName(livePluck.midi, accidental);
    const heardStr = livePluck.pos ? stringDisplayName(tuning, livePluck.pos.string) : null;

    if (livePluck.matched) {
      return `✓ Matched ${target.noteName}! (${hitCount} clean hit${hitCount === 1 ? '' : 's'})`;
    }
    if (
      target.octaveAboveRoot &&
      target.lastRootMidi != null &&
      pitchClass(livePluck.midi) === target.pc &&
      livePluck.midi < target.lastRootMidi + 9
    ) {
      return `Heard ${heardOct} — right note, too low. Play a higher octave above your Root.`;
    }
    if (!target.anyString && target.position && livePluck.pos) {
      const targetStr = stringDisplayName(tuning, target.position.string);
      if (
        livePluck.pos.string === target.position.string &&
        livePluck.pos.fret !== target.position.fret
      ) {
        const df = livePluck.pos.fret - target.position.fret;
        return `Heard ${heardPcName} (Fret ${livePluck.pos.fret}) — ${Math.abs(df)} fret${Math.abs(df) === 1 ? '' : 's'} too ${df > 0 ? 'high' : 'low'} · slide ${df > 0 ? 'DOWN' : 'UP'} ${Math.abs(df)}`;
      }
      return `Heard ${heardOct} (${heardStr}, Fret ${livePluck.pos.fret}) — aim for ${target.noteName} (${targetStr}, Fret ${target.position.fret})`;
    }
    return `Heard ${heardPcName}${heardStr ? ` (${heardStr})` : ''} — aim for ${target.noteName}`;
  }, [accidental, hitCount, livePluck, target, tuning]);

  const refMidi = useMemo(() => {
    if (target.position) return target.position.midi;
    const base = tuning.strings[0];
    return base + ((target.pc - pitchClass(base) + 12) % 12);
  }, [target, tuning]);

  const targetSummary =
    target.anyString || !target.position
      ? `${target.noteName} · ANY STRING`
      : `${target.noteName} · ${stringDisplayName(tuning, target.position.string)} STR · FRET ${target.position.fret}`;

  return createPortal(
    <div
      className="placement-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="module placement-modal mistake-coach-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mc-modal-title"
      >
        <header className="pm-head">
          <div className="pm-head-l">
            <span className="pm-badge fail">MISTAKE COACH · {target.missCount} MISSES</span>
            <h2 id="mc-modal-title" className="pm-title">
              Find &amp; Fix: {target.title}
            </h2>
          </div>
          <button
            type="button"
            className="nm-close"
            aria-label="Close mistake coach"
            onClick={onClose}
          >
            ✕
          </button>
        </header>

        <div className="pm-body">
          <div className="mc-status-bar">
            <span className="mc-pill target">TARGET · {targetSummary}</span>
            <span
              className={`mc-pill live ${livePluck ? (livePluck.matched ? 'match' : 'miss') : ''}`}
            >
              {livePluck
                ? `LIVE: ${noteWithOctave(livePluck.midi, accidental)}`
                : 'LISTENING FOR PLUCK…'}
            </span>
          </div>

          <div
            className={`mc-guidance ${livePluck ? (livePluck.matched ? 'match' : 'miss') : ''}`}
            aria-live="polite"
          >
            {heardText}
          </div>

          <div className="mc-board-wrap">
            <Fretboard
              tuning={tuning}
              highlight={targetPositions.extras}
              colorAt={targetPositions.extras.length ? () => 'rgba(255, 184, 77, 0.36)' : undefined}
              markers={markers}
              accidental={accidental}
              activeString={target.anyString ? undefined : target.position?.string}
              animKey={livePluck ? `mc-${livePluck.seq}` : 'mc-init'}
              labels
              ring
              wide
            />
          </div>

          <div className="mc-legend">
            <span><i className="mc-dot target" /> Target position</span>
            {targetPositions.extras.length > 0 && (
              <span><i className="mc-dot alt" /> Other {target.noteName} spots</span>
            )}
            <span><i className="mc-dot wrong" /> Your plucked wrong note</span>
          </div>

          <div className="pm-foot mc-foot">
            <button
              type="button"
              className="head-key neutral"
              onClick={() =>
                playReferenceNote(refMidi, { isGuitar: tuning.category === 'guitar', a4 })
              }
            >
              HEAR TARGET 🔊
            </button>
            <button
              type="button"
              className={`hw-action ${hitCount > 0 ? 'amber' : 'cream'}`}
              onClick={onClose}
            >
              {hitCount > 0 ? 'GOT IT — TRY AGAIN ▶' : 'BACK TO DRILL ▶'}
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body,
  );
}
