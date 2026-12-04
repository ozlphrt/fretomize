import type { CSSProperties } from 'react';

interface Props {
  /** characters to show; note names like "C#" or "Bb" render crisp ♯ / ♭ superscripts */
  text: string;
  /** colour of the phosphor readout */
  color?: string;
  ghost?: boolean;
  className?: string;
}

/**
 * Clean, high-legibility phosphor CRT / OLED readout so every note (G, D, B, F♯, B♭)
 * and numeric score reads immediately as crisp typography rather than segmented bars.
 */
export function SevenSeg({ text, color = '#ffa63a', className }: Props) {
  const trimmed = text.trim();
  const noteMatch = /^([A-Ga-g])(#|b)?$/.exec(trimmed);

  if (noteMatch) {
    const letter = noteMatch[1].toUpperCase();
    const acc = noteMatch[2] === '#' ? '\u266f' : noteMatch[2] === 'b' ? '\u266d' : '';
    return (
      <span
        className={`vfd-glyph note-glyph ${className ?? ''}`}
        style={{ '--seg': color } as CSSProperties}
        aria-label={trimmed}
      >
        {letter}
        {acc && <sup className="vfd-acc">{acc}</sup>}
      </span>
    );
  }

  return (
    <span
      className={`vfd-glyph num-glyph ${className ?? ''}`}
      style={{ '--seg': color } as CSSProperties}
      aria-label={trimmed}
    >
      {trimmed}
    </span>
  );
}
