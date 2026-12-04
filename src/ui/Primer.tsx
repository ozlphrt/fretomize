import { useState } from 'react';
import { getTuning, type Position } from '../music/fretboard';
import { isNatural, pitchClass } from '../music/notes';
import { useSettings } from '../store/settings';
import { Fretboard } from './Fretboard';

interface Props {
  onDone: () => void;
}

export function Primer({ onDone }: Props) {
  const settings = useSettings();
  const tuning = getTuning(settings.tuningId);
  const [page, setPage] = useState(0);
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

  const pages = [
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

  function done() {
    settings.recordLevel('primer', 1, 0.5);
    onDone();
  }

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

