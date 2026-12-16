import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { playReferenceNote, warmBassSamples } from '../audio/sfx';
import { speakCue, speechSupported, stopSpeech } from '../audio/speech';
import { getTuning, stringDisplayName, type Position, type Tuning } from '../music/fretboard';
import { FLAT_NAMES, isNatural, noteName, pitchClass, SHARP_NAMES } from '../music/notes';
import { SCALES } from '../music/theory';
import { useSettings } from '../store/settings';
import { Fretboard, type FretMarker } from './Fretboard';

interface Props {
  levelId?: string;
  onDone: () => void;
}

const ROOT_CHOICES: { label: string; pc: number }[] = [
  { label: 'G', pc: 7 },
  { label: 'A', pc: 9 },
  { label: 'C', pc: 0 },
  { label: 'D', pc: 2 },
  { label: 'F', pc: 5 },
];

const COL_ROOT = '#ff9c2a';
const COL_PRIMARY = '#3de07a';
const COL_CONTRAST = '#5ec8ff';
const COL_SCALE = '#69758d';

interface IntervalCardDef {
  title: string;
  scaleKind: 'major' | 'minor';
  highlightSemis: number[];
  contrastSemis?: number[];
  audioLabel: string;
  audioSemis: number[];
  legend: { label: string; color: string }[];
  what: string;
  why: string;
  attention: string;
  avoid: string;
  spoken: (rootName: string, rootStrName: string, rootFret: number) => string;
  extraList?: string[];
}

function posKey(p: Position): string {
  return `${p.string}:${p.fret}`;
}

function findBestRootAnchor(tuning: Tuning, rootPc: number): Position {
  const maxStr = Math.max(0, tuning.strings.length - 3);
  const candidates: { pos: Position; score: number }[] = [];
  for (let s = 0; s <= maxStr; s++) {
    const open = tuning.strings[s];
    for (let f = 1; f <= 9; f++) {
      if (pitchClass(open + f) !== rootPc) continue;
      // Prefer fret 3..7 where -2..+2 box shifts keep all degrees fretted cleanly.
      const comfort = f >= 3 && f <= 7 ? 0 : 12 + Math.abs(f - 5);
      // Verify 1-string-up major/minor 3rd & 5th fit inside 1..11
      const sNext = Math.min(tuning.strings.length - 1, s + 1);
      const openNext = tuning.strings[sNext];
      const fMaj3 = open + f + 4 - openNext;
      const fMin3 = open + f + 3 - openNext;
      const f5th = open + f + 7 - openNext;
      const fitsBox = fMaj3 >= 1 && fMin3 >= 1 && f5th <= 11;
      candidates.push({
        pos: { string: s, fret: f, midi: open + f },
        score: comfort + s * 4 + (fitsBox ? 0 : 30),
      });
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  if (candidates[0]) return candidates[0].pos;
  const open0 = tuning.strings[0];
  const fFallback = (rootPc - pitchClass(open0) + 12) % 12;
  return { string: 0, fret: fFallback, midi: open0 + fFallback };
}

function findIntervalPos(tuning: Tuning, anchor: Position, semitones: number, preferStrDelta: number): Position | null {
  const targetMidi = anchor.midi + semitones;
  const strMax = tuning.strings.length - 1;
  const desiredStr = Math.min(strMax, anchor.string + preferStrDelta);
  const tryStrs = [desiredStr, ...Array.from({ length: tuning.strings.length }, (_, i) => i)].filter(
    (s, i, arr) => arr.indexOf(s) === i,
  );
  let best: { pos: Position; score: number } | null = null;
  for (const s of tryStrs) {
    const f = targetMidi - tuning.strings[s];
    if (f < 0 || f > 12) continue;
    const fretDist = Math.abs(f - anchor.fret);
    const strPenalty = s === desiredStr ? 0 : Math.abs(s - desiredStr) * 5;
    const score = strPenalty + fretDist + (f === 0 ? 4 : 0);
    if (!best || score < best.score) {
      best = { pos: { string: s, fret: f, midi: targetMidi }, score };
    }
  }
  return best?.pos ?? null;
}

function buildScaleBox(
  tuning: Tuning,
  anchor: Position,
  intervals: readonly number[],
): Position[] {
  const pcs = new Set(intervals.map((i) => (pitchClass(anchor.midi) + i) % 12));
  const minFret = Math.max(0, anchor.fret - 2);
  const maxFret = Math.min(12, anchor.fret + 4);
  const minStr = anchor.string;
  const maxStr = Math.min(tuning.strings.length - 1, anchor.string + 2);
  const out: Position[] = [];
  for (let s = minStr; s <= maxStr; s++) {
    const open = tuning.strings[s];
    for (let f = minFret; f <= maxFret; f++) {
      const midi = open + f;
      if (midi < anchor.midi - 2 || midi > anchor.midi + 14) continue;
      if (pcs.has(pitchClass(midi))) {
        out.push({ string: s, fret: f, midi });
      }
    }
  }
  return out;
}

const INTERVAL_CARDS: IntervalCardDef[] = [
  {
    title: 'Major pattern: learn the whole box first',
    scaleKind: 'major',
    highlightSemis: [4, 7, 12],
    audioLabel: 'MAJOR PATTERN',
    audioSemis: [0, 4, 7, 12],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Major 3rd, 5th & Octave', color: COL_PRIMARY },
      { label: 'Full Major scale', color: COL_SCALE },
    ],
    what: 'Instead of memorizing notes one by one, see the whole Major chord box at once: Root, Major 3rd, 5th, and Octave on top.',
    why: 'Once this 4-note box feels natural under your fingers, you can shift the exact same shape to G, A, C, D, or any key.',
    attention: 'Notice the gold Root, how the whole Major scale sits in the same 4-fret span, and how the Octave locks the top edge.',
    avoid: 'Do not rush to remember note names on every single interval yet — lock the shape visually first.',
    spoken: (r, sName, f) =>
      `Start with the full ${r} major pattern on ${sName} string fret ${f}. See how the root, major third, fifth, and octave form one compact box you can move to any root.`,
  },
  {
    title: 'Major 3rd & 5th inside the box',
    scaleKind: 'major',
    highlightSemis: [4, 7],
    audioLabel: 'ROOT → 3RD / 5TH',
    audioSemis: [0, 4, 0, 7],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Major 3rd (-1 fret) & 5th (+2 frets)', color: COL_PRIMARY },
      { label: 'Major scale context', color: COL_SCALE },
    ],
    what: 'From your gold Root, two simple diagonal moves give the core chord tones: Major 3rd (1 string up, 1 fret back) and 5th (1 string up, 2 frets up).',
    why: 'The 5th anchors your groove; the Major 3rd creates that open, bright major sound.',
    attention: 'Picture both targets sitting on the very next higher string from the Root before you move a finger.',
    avoid: 'Avoid jumping blindly on the same string when the 1-string-up box keeps everything in one hand position.',
    spoken: (r, sName, f) =>
      `Inside the ${r} major box at fret ${f} on ${sName} string, both key intervals sit on the next string up: step one fret back for the bright major third, or two frets up for the solid fifth.`,
  },
  {
    title: 'Minor pattern: same box, lower the 3rd',
    scaleKind: 'minor',
    highlightSemis: [3, 7, 12],
    contrastSemis: [4],
    audioLabel: 'MINOR PATTERN',
    audioSemis: [0, 3, 7, 12],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Minor 3rd (+3 frets), 5th & Octave', color: COL_PRIMARY },
      { label: 'Major 3rd (1 fret higher)', color: COL_CONTRAST },
      { label: 'Natural minor scale', color: COL_SCALE },
    ],
    what: 'Minor keeps the exact same Root, 5th, and Octave — only the 3rd drops by 1 fret (+3 frets up on the same string, or 1 string up & 2 frets back).',
    why: 'Learning Minor as one small tweak to the Major box means you learn minor keys twice as fast without starting from zero.',
    attention: 'Compare the green Minor 3rd with the cyan Major 3rd right next to it — that single 1-fret shift changes the whole mood.',
    avoid: 'Do not treat Minor as a brand-new diagram; anchor on the 5th and Octave you already know and just pull the 3rd down one fret.',
    spoken: () =>
      'The minor pattern uses the exact same root, fifth, and octave. Only the third moves down one fret — just three frets above the root on the same string, giving that darker minor sound.',
  },
  {
    title: 'Your Stage 4 path (play any string, learn in order)',
    scaleKind: 'major',
    highlightSemis: [4, 7, 12],
    contrastSemis: [3, 10],
    audioLabel: 'CHORD COMPARE',
    audioSemis: [0, 4, 7, 12, 0, 3, 7, 12],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Major box tones', color: COL_PRIMARY },
      { label: '♭3rd & ♭7th minor twists', color: COL_CONTRAST },
    ],
    what: 'Stage 4 lets you play every Root, 3rd, 5th, and Octave on any string while staying on one chord (G Major, then C Major; A Minor, then D Minor) until it sticks.',
    why: 'Any right note counts as a hit, so you never get punished for picking another string — while green dots still show the easy moveable box.',
    attention: 'Walk smoothly through Root → 3rd → 5th → Octave in ascending order to hear how the full Major or Minor chord rings together.',
    avoid: 'Do not pluck the exact same low Root note for the Octave step — step up onto any higher Octave position.',
    extraList: [
      '1 · Major arpeggio (G Major then C Major) in order on any string',
      '2 · Isolate Major 3rd & Perfect 5th above G & C on any string',
      '3 · Minor arpeggio (A Minor then D Minor) in order on any string',
      '4 · Isolate Minor 3rd & 7ths (♭7 / Maj 7) on any string',
    ],
    spoken: () =>
      'Here is your Stage 4 roadmap: play the full Major arpeggio in order on G Major and C Major using any string, practice 3rds and 5ths, then follow the exact same flow for A Minor, D Minor, and sevenths.',
  },
];

export function Primer({ levelId = 'primer', onDone }: Props) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const [page, setPage] = useState(0);
  const [rootPc, setRootPc] = useState(7); // G
  const [playingAudio, setPlayingAudio] = useState(false);
  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [animSeq, setAnimSeq] = useState(0);
  const [speakingVoice, setSpeakingVoice] = useState(false);
  const [autoVoice, setAutoVoice] = useState(settings.speakNotes);
  const timersRef = useRef<number[]>([]);
  const speechTokenRef = useRef(0);

  const clearTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    setPlayingAudio(false);
    setActiveStepIdx(null);
  };

  const stopVoiceNow = () => {
    speechTokenRef.current += 1;
    stopSpeech();
    setSpeakingVoice(false);
  };

  useEffect(() => {
    warmBassSamples();
  }, []);

  useEffect(() => {
    setPage(0);
    clearTimers();
    stopVoiceNow();
  }, [levelId]);

  useEffect(() => {
    clearTimers();
    stopVoiceNow();
  }, [page, rootPc]);

  useEffect(() => () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    stopVoiceNow();
  }, []);

  const isIntervals = levelId === 'primer-intervals';

  const boxData = useMemo(() => {
    const anchor = findBestRootAnchor(tuning, rootPc);
    const card = INTERVAL_CARDS[Math.min(page, INTERVAL_CARDS.length - 1)];
    const scaleIntervals =
      card.scaleKind === 'minor' ? SCALES['natural minor scale'] : SCALES['major scale'];
    const scaleNotes = buildScaleBox(tuning, anchor, scaleIntervals);

    const primaryMap = new Map<string, Position>();
    const contrastMap = new Map<string, Position>();
    const rootPos = anchor;

    for (const st of card.highlightSemis) {
      const preferDelta = st === 3 && card.scaleKind === 'minor' ? 0 : st >= 10 ? 2 : st >= 3 ? 1 : 0;
      const p = findIntervalPos(tuning, anchor, st, preferDelta);
      if (p) primaryMap.set(posKey(p), p);
    }
    for (const st of card.contrastSemis ?? []) {
      const preferDelta = st >= 10 ? 2 : st >= 3 ? 1 : 0;
      const p = findIntervalPos(tuning, anchor, st, preferDelta);
      if (p) contrastMap.set(posKey(p), p);
    }

    const merged = new Map<string, Position>();
    for (const p of scaleNotes) merged.set(posKey(p), p);
    for (const p of contrastMap.values()) merged.set(posKey(p), p);
    for (const p of primaryMap.values()) merged.set(posKey(p), p);
    merged.set(posKey(rootPos), rootPos);

    const highlight = Array.from(merged.values());
    const ringPositions = [rootPos, ...primaryMap.values()];
    const ringKeys = new Set(ringPositions.map(posKey));

    const colorAt = (p: Position): string => {
      const k = posKey(p);
      if (k === posKey(rootPos)) return COL_ROOT;
      if (primaryMap.has(k)) return COL_PRIMARY;
      if (contrastMap.has(k)) return COL_CONTRAST;
      return COL_SCALE;
    };

    const audioMidis = card.audioSemis.map((s) => anchor.midi + s);
    const audioPositions: Position[] = card.audioSemis.map((st) => {
      if (st === 0) return anchor;
      const preferDelta = st === 3 && card.scaleKind === 'minor' ? 0 : st >= 10 ? 2 : st >= 3 ? 1 : 0;
      return findIntervalPos(tuning, anchor, st, preferDelta) ?? anchor;
    });
    const rootName = (settings.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES)[rootPc];
    const rootStrName = stringDisplayName(tuning, anchor.string);
    const rootSpeechStr =
      rootStrName === 'A'
        ? 'the A'
        : rootStrName === 'Ab' || rootStrName === 'A♭'
          ? 'the A flat'
          : rootStrName === 'A#'
            ? 'the A sharp'
            : rootStrName;
    const script = card.spoken(rootName, rootSpeechStr, anchor.fret);

    return {
      card,
      anchor,
      rootName,
      rootStrName,
      highlight,
      ringKeys,
      colorAt,
      audioMidis,
      audioPositions,
      script,
    };
  }, [tuning, rootPc, page, settings.accidental]);

  const canSpeak = speechSupported();

  useEffect(() => {
    if (!isIntervals || !autoVoice || !canSpeak) return;
    const myToken = ++speechTokenRef.current;
    const id = window.setTimeout(() => {
      if (speechTokenRef.current !== myToken) return;
      setSpeakingVoice(true);
      void speakCue(boxData.script, {
        rate: 0.96,
        voiceURI: settings.voiceURI || undefined,
      }).finally(() => {
        if (speechTokenRef.current === myToken) setSpeakingVoice(false);
      });
    }, 220);
    return () => {
      window.clearTimeout(id);
      if (speechTokenRef.current === myToken) {
        speechTokenRef.current += 1;
        stopSpeech();
        setSpeakingVoice(false);
      }
    };
  }, [isIntervals, autoVoice, canSpeak, boxData.script, page, rootPc, settings.voiceURI]);

  useEffect(() => {
    if (!isIntervals || playingAudio || !boxData.audioPositions.length) return;
    let alive = true;
    let step = 0;
    const len = boxData.audioPositions.length;
    const startId = window.setTimeout(() => {
      if (!alive) return;
      setActiveStepIdx(0);
    }, 280);
    const intervalId = window.setInterval(() => {
      if (!alive) return;
      step = (step + 1) % len;
      setActiveStepIdx(step);
    }, 720);
    return () => {
      alive = false;
      window.clearTimeout(startId);
      window.clearInterval(intervalId);
    };
  }, [isIntervals, playingAudio, page, rootPc, boxData.audioPositions.length]);

  function done() {
    clearTimers();
    stopVoiceNow();
    settings.recordLevel(levelId, 1, 0.5);
    onDone();
  }

  function playSequence(midis: number[]) {
    clearTimers();
    if (!midis.length) return;
    const isGuitar = tuning.id.startsWith('guitar');
    setPlayingAudio(true);
    midis.forEach((m, i) => {
      const id = window.setTimeout(() => {
        setActiveStepIdx(i);
        setAnimSeq((s) => s + 1);
        playReferenceNote(m, {
          isGuitar,
          a4: settings.a4,
          duration: i === midis.length - 1 ? 1.45 : 0.95,
        });
        if (i === midis.length - 1) {
          const endId = window.setTimeout(() => {
            setPlayingAudio(false);
            setActiveStepIdx(null);
          }, 750);
          timersRef.current.push(endId);
        }
      }, i * 540);
      timersRef.current.push(id);
    });
  }

  function toggleVoice(text: string) {
    if (speakingVoice) {
      stopVoiceNow();
      return;
    }
    stopVoiceNow();
    const myToken = ++speechTokenRef.current;
    setSpeakingVoice(true);
    void speakCue(text, {
      rate: 0.96,
      voiceURI: settings.voiceURI || undefined,
    }).finally(() => {
      if (speechTokenRef.current === myToken) setSpeakingVoice(false);
    });
  }

  if (isIntervals) {
    const { card, anchor, rootName, rootStrName, highlight, colorAt, audioMidis, audioPositions, script } = boxData;
    const last = page === INTERVAL_CARDS.length - 1;
    const activePos =
      activeStepIdx !== null && audioPositions.length > 0
        ? (audioPositions[activeStepIdx % audioPositions.length] ?? null)
        : null;
    const activeMarkers: FretMarker[] = activePos ? [{ ...activePos, kind: 'hit' }] : [];

    return (
      <div className="rack">
        <section className="module primer-card">
          <header>
            <span>INTERVALS PATTERN GUIDE {page + 1}/{INTERVAL_CARDS.length}</span>
            <button type="button" className="link" onClick={done}>skip to drill</button>
          </header>

          <div key={page} className="lc-slide-stage">
            <div className="primer-root-bar">
              <span className="primer-root-lbl">MOVEABLE ROOT</span>
              <div className="primer-root-btns" role="group" aria-label="Select moveable root note">
                {ROOT_CHOICES.map((r) => (
                  <button
                    key={r.label}
                    type="button"
                    className={`primer-root-btn ${rootPc === r.pc ? 'active' : ''}`}
                    onClick={() => setRootPc(r.pc)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              <span className="primer-root-pos">
                {rootName} on {rootStrName} · Fret {anchor.fret}
              </span>
            </div>

            <h3 className="lc-hero-title">{card.title}</h3>

            <Fretboard
              tuning={tuning}
              highlight={highlight}
              markers={activeMarkers}
              accidental={settings.accidental}
              colorAt={colorAt}
              animKey={playingAudio ? `pr-play-${page}-${rootPc}-${animSeq}` : `pr-idle-${page}-${rootPc}`}
              labels
              ring
              wide
            />

            <div className="primer-subbar">
              <div className="primer-legend">
                {card.legend.map((item) => (
                  <span key={item.label} className="primer-leg-item">
                    <i className="primer-leg-dot" style={{ background: item.color }} />
                    {item.label}
                  </span>
                ))}
              </div>

              <div className="primer-audio-bar">
                <button
                  type="button"
                  className={`head-key neutral ${playingAudio ? 'active' : ''}`}
                  onClick={() => playSequence(audioMidis)}
                >
                  HEAR {card.audioLabel} ({noteName(anchor.midi, settings.accidental)}) 🔊
                </button>
                {canSpeak && (
                  <>
                    <button
                      type="button"
                      className={`head-key neutral lc-voice-btn ${speakingVoice ? 'active' : ''}`}
                      onClick={() => toggleVoice(script)}
                    >
                      {speakingVoice ? (
                        <>
                          <span className="lc-eq" aria-hidden="true">
                            <i />
                            <i />
                            <i />
                            <i />
                          </span>
                          STOP VOICE
                        </>
                      ) : (
                        '🎙 REPLAY VOICE'
                      )}
                    </button>
                    <button
                      type="button"
                      className={`head-key neutral ${autoVoice ? 'active' : ''}`}
                      onClick={() => {
                        const next = !autoVoice;
                        setAutoVoice(next);
                        if (!next) stopVoiceNow();
                      }}
                    >
                      {autoVoice ? 'AUTO-VOICE: ON' : 'AUTO-VOICE: OFF'}
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="lc-takeaway">
              <span className="lc-takeaway-tag">KEY FOCUS</span>
              <p>{card.attention}</p>
            </div>

            {card.extraList && (
              <ul className="primer-steps-list">
                {card.extraList.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="primer-foot">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Back
            </button>
            <span className="primer-foot-step">Card {page + 1} of {INTERVAL_CARDS.length}</span>
            {last ? (
              <button type="button" className="primer-go" onClick={done}>
                Start Major Pattern ▶
              </button>
            ) : (
              <button type="button" className="primer-go" onClick={() => setPage(page + 1)}>
                Next
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }

  const open = tuning.strings[0];
  const frets = Array.from({ length: 13 }, (_, f) => f);
  const pos = (pred: (f: number) => boolean): Position[] =>
    frets.filter(pred).map((f) => ({ string: 0, fret: f, midi: open + f }));
  const naturals = pos((f) => isNatural(pitchClass(open + f)));
  const landmarks = pos((f) => [0, 5, 7, 12].includes(f));
  const octave: Position[] = [
    { string: 0, fret: 3, midi: open + 3 },
    ...(tuning.strings.length > 2 ? [{ string: 2, fret: 5, midi: tuning.strings[2] + 5 }] : []),
  ];

  const pages: { title: string; body: ReactNode; board: ReactNode | null }[] = [
    {
      title: 'The musical alphabet',
      body: (
        <>
          <div className="alphabet">A B C D E F G <span>↺ A</span></div>
          <p>Only seven letters, then it starts over. Sharps (♯) and flats (♭) sit between most of them, but <b>not between E–F and B–C</b>.</p>
        </>
      ),
      board: null,
    },
    {
      title: 'One fret = one half step',
      body: (
        <p>Moving up one fret is a half step. Two frets is a whole step. Because E–F and B–C are only one fret apart, the natural notes on a string go: whole, whole, half, whole, whole, whole, half.</p>
      ),
      board: <Fretboard tuning={tuning} highlight={naturals} labels />,
    },
    {
      title: 'Landmarks',
      body: (
        <p>Learn the anchors first: the <b>open string</b>, the <b>5th</b> and <b>7th</b> frets, and the <b>12th fret, which is the same note an octave higher</b>. The dots at 3, 5, 7, 9 and 12 help you find them. You can work out any other note from the nearest anchor.</p>
      ),
      board: <Fretboard tuning={tuning} highlight={landmarks} labels ring />,
    },
    {
      title: 'Octave shape',
      body: (
        <p>Go <b>2 strings up and 2 frets up</b> to find the same note an octave higher. Learn a note once and you also know where its octave is.</p>
      ),
      board: <Fretboard tuning={tuning} highlight={octave} labels ring />,
    },
  ];

  const p = pages[page];
  const last = page === pages.length - 1;

  return (
    <div className="rack">
      <section className="module">
        <header><span>RULES PRIMER {page + 1}/{pages.length}</span><button className="link" onClick={done}>skip, I know this</button></header>
        <h3 className="primer-title">{p.title}</h3>
        <div className="primer-body">{p.body}</div>
        {p.board}
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button disabled={page === 0} onClick={() => setPage(page - 1)}>Back</button>
          {last ? <button className="primer-go" onClick={done}>Done</button> : <button className="primer-go" onClick={() => setPage(page + 1)}>Next</button>}
        </div>
      </section>
    </div>
  );
}
