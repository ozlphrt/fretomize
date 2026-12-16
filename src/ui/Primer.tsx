import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { playReferenceNote } from '../audio/sfx';
import { speakCue, speechSupported, stopSpeech } from '../audio/speech';
import { getTuning, stringDisplayName, type Position, type Tuning } from '../music/fretboard';
import { FLAT_NAMES, isNatural, noteName, pitchClass, SHARP_NAMES } from '../music/notes';
import { SCALES } from '../music/theory';
import { useSettings } from '../store/settings';
import { Fretboard } from './Fretboard';

interface Props {
  levelId?: string;
  onDone: () => void;
}

const ROOT_CHOICES: { label: string; pc: number }[] = [
  { label: 'A', pc: 9 },
  { label: 'C', pc: 0 },
  { label: 'D', pc: 2 },
  { label: 'F', pc: 5 },
  { label: 'G', pc: 7 },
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
    title: 'Major scale: the map behind intervals',
    scaleKind: 'major',
    highlightSemis: [4, 7],
    audioLabel: 'SCALE',
    audioSemis: [0, 2, 4, 5, 7, 9, 11, 12],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Major 3rd & 5th', color: COL_PRIMARY },
      { label: 'Other scale notes', color: COL_SCALE },
    ],
    what: 'A scale is a 7-note ladder above a Root. Every interval name (3rd, 5th, 7th) simply counts steps up from that Root inside the ladder.',
    why: 'Instead of hunting random note names one by one, you learn fixed physical shapes under your fingers that shift to any key.',
    attention: 'Notice the Root anchor in gold and how the green chord tones (3rd and 5th) frame the whole box around it.',
    avoid: 'Do not memorize one frozen fret number — watch the spacing between the Root and each colored dot so you can move it anywhere.',
    spoken: (r, sName, f) =>
      `Think of the ${r} major scale as your map. Start on ${r} on the ${sName} string, fret ${f}. Every interval in Stage 4 measures distance up from that gold root dot.`,
  },
  {
    title: 'Perfect 5th (power shape)',
    scaleKind: 'major',
    highlightSemis: [7],
    audioLabel: 'ROOT → 5TH',
    audioSemis: [0, 7, 0, 7],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Perfect 5th (+7 st)', color: COL_PRIMARY },
      { label: 'Major scale context', color: COL_SCALE },
    ],
    what: 'The 5th sits 7 half steps above the Root: 1 string higher and 2 frets up (the classic power-chord box).',
    why: 'It is the strongest groove anchor in bass and guitar lines — stable over both major and minor chords.',
    attention: 'Lock the diagonal 1-string-up, 2-frets-up spacing visually before your finger moves; also notice the octave sits directly on the next string.',
    avoid: 'Avoid reaching sideways on the same string (+7 frets) unless shifting position, and do not flatten it by 1 fret (that is a tense tritone).',
    spoken: (r, sName, f) =>
      `Here is the Perfect 5th from ${r} on ${sName} string fret ${f}. Go one string higher and two frets up. Same power shape everywhere across standard four-ths strings.`,
  },
  {
    title: 'Major 3rd (bright & resolved)',
    scaleKind: 'major',
    highlightSemis: [4],
    audioLabel: 'ROOT → MAJ 3RD',
    audioSemis: [0, 4, 7, 4],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Major 3rd (+4 st)', color: COL_PRIMARY },
      { label: 'Major scale context', color: COL_SCALE },
    ],
    what: 'The Major 3rd sits 4 half steps above the Root: 1 string higher and 1 fret back toward the nut.',
    why: 'The 3rd decides a chord’s emotional mood. One Major 3rd instantly sounds open, bright, and resolved.',
    attention: 'Anchor your middle or pinky on the Root so your index finger drops naturally 1 string up and 1 fret back onto the Major 3rd.',
    avoid: 'Avoid playing the 1-fret-back shape on a low fret-0 open string by mistake — shift up to a fretted Root or count 4 frets on the same string.',
    spoken: (r, sName, f) =>
      `For the Major 3rd above ${r} at fret ${f} on the ${sName} string, step one string higher and one fret back toward the nut. Listen for that bright, happy lift.`,
  },
  {
    title: 'Minor 3rd vs Major 3rd (dark vs bright)',
    scaleKind: 'minor',
    highlightSemis: [3],
    contrastSemis: [4],
    audioLabel: 'MIN 3RD vs MAJ 3RD',
    audioSemis: [0, 3, 0, 4, 0, 3],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Minor 3rd (+3 st)', color: COL_PRIMARY },
      { label: 'Major 3rd contrast', color: COL_CONTRAST },
      { label: 'Natural minor scale', color: COL_SCALE },
    ],
    what: 'Lowering the Major 3rd by just 1 fret gives the Minor 3rd (♭3): 1 string higher and 2 frets back, or 3 frets up on the same string.',
    why: 'Just 1 half-step separates major from minor harmony — essential for blues, rock, minor progressions, and pentatonic lines.',
    attention: 'Compare the green ♭3rd against the blue Major 3rd right next to it. On a single string, 3 frets up is always the Minor 3rd.',
    avoid: 'Watch for fret-1 roots where moving 2 frets back runs past the nut — switch to the same-string +3 fret shape instead.',
    spoken: (r) =>
      `The Minor 3rd lowers the Major 3rd by just one fret. Look at the Natural Minor scale around ${r}: one string up and two frets back, or three frets higher on the same string.`,
  },
  {
    title: 'Flat 7th & Major 7th (groove vs dreamy)',
    scaleKind: 'minor',
    highlightSemis: [10],
    contrastSemis: [11],
    audioLabel: '♭7TH vs MAJ 7TH',
    audioSemis: [0, 10, 12, 0, 11, 12],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Flat 7th (♭7 · +10 st)', color: COL_PRIMARY },
      { label: 'Major 7th (+11 st)', color: COL_CONTRAST },
      { label: 'Minor scale context', color: COL_SCALE },
    ],
    what: 'Think backward from the Octave (+2 strings, +2 frets): 1 fret below the octave is the Major 7th (+11 st); 2 frets below the octave is the Flat 7th (+10 st).',
    why: 'Flat 7th creates classic blues/funk dominant tension; Major 7th gives lush jazz and R&B color leading smoothly into the octave.',
    attention: 'Find your familiar Octave shape first, then simply step back 1 fret for Major 7th or 2 frets back (directly above the Root) for Flat 7th.',
    avoid: 'Never try to count up 10 or 11 frets from the Root — always navigate back from the Octave anchor.',
    spoken: () =>
      'To find any seventh fast, picture your octave two strings up and two frets up. Step two frets back for a soulful flat seven, or one fret back for a dreamy major seven.',
  },
  {
    title: 'How to lock shapes on your neck',
    scaleKind: 'major',
    highlightSemis: [4, 7, 11],
    contrastSemis: [3, 10],
    audioLabel: 'ARPEGGIO',
    audioSemis: [0, 4, 7, 11, 12],
    legend: [
      { label: 'Root', color: COL_ROOT },
      { label: 'Major 3 / 5 / Maj 7', color: COL_PRIMARY },
      { label: '♭3 / ♭7 minor twists', color: COL_CONTRAST },
    ],
    what: 'All Stage 4 drills work in 3 phases: green-dot shape intro, shape-hinted practice without spoilers, and a clean final ear-and-neck check.',
    why: 'Seeing the geometric move first builds muscle memory; removing the dots at the end ensures you truly own the sound and shape.',
    attention: 'Say the note name and feel the distance from the Root on every step so you link ear, fretboard geometry, and note names together.',
    avoid: 'Do not rush straight into guessing frets blindly — pause when the shape hint appears and visualize the Root before plucking.',
    extraList: [
      '1 · Hear the Root–Interval sound first and trace the box.',
      '2 · Practice using the move hint (+1 str, -1 fret, etc.) with no spoiler note name.',
      '3 · Lock it in during the final unguided check before trying the Stage 4 Trial.',
    ],
    spoken: () =>
      'You are ready to play. Every Stage 4 lesson starts with the visual shape, shifts to move hints, and finishes with clean unguided recall. Hit start drill whenever you are ready.',
  },
];

export function Primer({ levelId = 'primer', onDone }: Props) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const [page, setPage] = useState(0);
  const [rootPc, setRootPc] = useState(9); // A
  const [playingAudio, setPlayingAudio] = useState(false);
  const [speakingVoice, setSpeakingVoice] = useState(false);
  const timersRef = useRef<number[]>([]);

  const clearTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    setPlayingAudio(false);
  };

  useEffect(() => {
    setPage(0);
    clearTimers();
    stopSpeech();
    setSpeakingVoice(false);
  }, [levelId]);

  useEffect(() => {
    clearTimers();
    stopSpeech();
    setSpeakingVoice(false);
  }, [page, rootPc]);

  useEffect(() => () => {
    for (const id of timersRef.current) window.clearTimeout(id);
    stopSpeech();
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
      const preferDelta = st >= 10 ? 2 : st >= 3 ? 1 : 0;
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
    const rootName = (settings.accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES)[rootPc];
    const rootStrName = stringDisplayName(tuning, anchor.string);
    const script = card.spoken(rootName, rootStrName, anchor.fret);

    return {
      card,
      anchor,
      rootName,
      rootStrName,
      highlight,
      ringKeys,
      colorAt,
      audioMidis,
      script,
    };
  }, [tuning, rootPc, page, settings.accidental]);

  function done() {
    clearTimers();
    stopSpeech();
    setSpeakingVoice(false);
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
        playReferenceNote(m, { isGuitar, a4: settings.a4 });
        if (i === midis.length - 1) {
          const endId = window.setTimeout(() => setPlayingAudio(false), 450);
          timersRef.current.push(endId);
        }
      }, i * 460);
      timersRef.current.push(id);
    });
  }

  function toggleVoice(text: string) {
    if (speakingVoice) {
      stopSpeech();
      setSpeakingVoice(false);
      return;
    }
    stopSpeech();
    setSpeakingVoice(true);
    void speakCue(text, { voiceURI: settings.voiceURI || undefined }).finally(() => {
      setSpeakingVoice(false);
    });
  }

  if (isIntervals) {
    const { card, anchor, rootName, rootStrName, highlight, colorAt, audioMidis, script } = boxData;
    const last = page === INTERVAL_CARDS.length - 1;
    const canSpeak = speechSupported();

    return (
      <div className="rack">
        <section className="module primer-card">
          <header>
            <span>INTERVALS PATTERN GUIDE {page + 1}/{INTERVAL_CARDS.length}</span>
            <button type="button" className="link" onClick={done}>skip to drill</button>
          </header>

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

          <h3 className="primer-title">{card.title}</h3>

          <Fretboard
            tuning={tuning}
            highlight={highlight}
            accidental={settings.accidental}
            colorAt={colorAt}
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
                <button
                  type="button"
                  className={`head-key neutral ${speakingVoice ? 'active' : ''}`}
                  onClick={() => toggleVoice(script)}
                >
                  {speakingVoice ? 'STOP VOICE ■' : 'COACH VOICE 🎙'}
                </button>
              )}
            </div>
          </div>

          <div className="primer-coach-grid">
            <div className="primer-coach-card">
              <span className="primer-coach-tag">WHAT IT IS</span>
              <p>{card.what}</p>
            </div>
            <div className="primer-coach-card">
              <span className="primer-coach-tag">WHY IT MATTERS</span>
              <p>{card.why}</p>
            </div>
            <div className="primer-coach-card focus">
              <span className="primer-coach-tag">PAY ATTENTION</span>
              <p>{card.attention}</p>
            </div>
            <div className="primer-coach-card avoid">
              <span className="primer-coach-tag">AVOID</span>
              <p>{card.avoid}</p>
            </div>
          </div>

          {card.extraList && (
            <ul className="primer-steps-list">
              {card.extraList.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}

          <div className="primer-foot">
            <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Back
            </button>
            <span className="primer-foot-step">Card {page + 1} of {INTERVAL_CARDS.length}</span>
            {last ? (
              <button type="button" className="primer-go" onClick={done}>
                Start Fifths Drill ▶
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
