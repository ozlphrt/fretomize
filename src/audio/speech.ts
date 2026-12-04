export interface SpokenCueOptions {
  answer: string;
  prompt?: string;
  stringLabel?: string;
  fret?: number;
  isIntro?: boolean;
  isLesson?: boolean;
  focusStringLabel?: string;
}

export interface VoiceOption {
  uri: string;
  name: string;
  label: string;
  lang: string;
  quality: number;
}

/** Expand sharps and flats into spoken words (e.g. "F#" -> "F sharp", "Bb" -> "B flat"). */
export function spellNote(note: string): string {
  const m = /^([A-Ga-g])(#|b|♭)?$/.exec(note.trim());
  if (!m) return note.trim();
  const letter = m[1].toUpperCase();
  const acc = m[2];
  if (acc === '#') return `${letter} sharp`;
  if (acc === 'b' || acc === '♭') return `${letter} flat`;
  return letter;
}

/**
 * Spell a note name clearly for English TTS engines, prefixing A/A#/Ab with "Note"
 * so "A" is never spoken as the indefinite article "uh".
 */
export function spellNoteForSpeech(note: string): string {
  const spelled = spellNote(note);
  return /^A(?:\b|$)/.test(spelled) ? `Note ${spelled}` : spelled;
}

/** Normalize a tuning string label (e.g. "LOW E", "HIGH e", "Eb") for natural speech. */
export function spellString(label: string): string {
  const trimmed = label.trim();
  const lowHigh = /^(LOW|HIGH)\s+(.+)$/i.exec(trimmed);
  if (lowHigh) {
    const pos = lowHigh[1].toLowerCase();
    return `${pos} ${spellNote(lowHigh[2])}`;
  }
  return spellNote(trimmed);
}

function expandPromptForSpeech(prompt: string): string {
  let out = prompt.trim();
  out = out.replace(/:\s*note\s+(\d+)\/\d+/gi, ', note $1');
  out = out.replace(/\s*\(root\)/gi, ', root');
  out = out.replace(/\b([A-Ga-g])(#|b|♭)(?![a-z])/g, (_m, letter: string, acc: string) =>
    `${letter.toUpperCase()} ${acc === '#' ? 'sharp' : 'flat'}`,
  );
  out = out.replace(/\bof A\b/g, 'of note A');
  out = out.replace(/^A(?=,|\s+(?:major|minor|dim|aug|flat|sharp|suspended|dominant))/i, 'Note A');
  return out;
}

/** Format the short spoken cue for a drill step without spoiling hidden frets or theory answers. */
export function formatSpokenCue(opts: SpokenCueOptions): string {
  const { answer, prompt, stringLabel, fret, isIntro, isLesson, focusStringLabel } = opts;

  if (!isLesson && prompt && prompt.trim() !== answer.trim()) {
    const base = expandPromptForSpeech(prompt);
    const str = stringLabel ?? focusStringLabel;
    return str ? `${base}, ${spellString(str)} string` : base;
  }

  const note = spellNoteForSpeech(answer);
  if (fret !== undefined && stringLabel) {
    const str = spellString(stringLabel);
    const isLowHigh = /^(LOW|HIGH)\s+/i.test(stringLabel);
    if (fret === 0) return isLowHigh ? `${note}, ${str}, open` : `${note}, open`;
    if (fret === 12) return isLowHigh ? `${note}, ${str}, fret 12` : `${note}, fret 12`;
    if (isIntro) return `${note}, ${str} string, fret ${fret}`;
    return `${note}, ${str} string`;
  }

  if (focusStringLabel) {
    return `${note}, ${spellString(focusStringLabel)} string`;
  }
  return note.startsWith('Note ') ? note : `Note ${note}`;
}

export function speechSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

/** Score English voices so neural/natural voices win over legacy robotic SAPI voices. */
export function rankVoice(v: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>): number {
  if (!/^en\b/i.test(v.lang)) return -1;
  let score = 50;
  if (/^google\s+uk\s+english/i.test(v.name)) {
    score += 260;
    if (/female/i.test(v.name)) score += 5;
  }
  if (/\b(natural|neural|online|wavenet)\b/i.test(v.name)) score += 120;
  if (/^google\s+us\s+english/i.test(v.name)) score += 95;
  if (/\b(enhanced|premium|siri)\b/i.test(v.name)) score += 85;
  if (/\b(aria|ava|jenny|andrew|emma|brian|guy|sonia|ryan|samantha|daniel|karen|moira|tessa|serena|alex|allison)\b/i.test(v.name)) {
    score += 55;
  }
  if (!v.localService) score += 15;
  if (/^en-(US|GB)\b/i.test(v.lang)) score += 10;
  if (/\b(david|zira|mark|hazel|george|susan|richard|heera|ravi)\b/i.test(v.name) && !/\b(natural|neural|online)\b/i.test(v.name)) {
    score -= 35;
  }
  if (/\b(espeak|compact|albert|fred|bells|boing|bubbles|whisper)\b/i.test(v.name)) score -= 120;
  return score;
}

/** Strip verbose OS suffixes from voice display names. */
export function formatVoiceLabel(name: string): string {
  return name
    .replace(/\s*-\s*English\s*\([^)]*\)/gi, '')
    .replace(/\s+Desktop\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function listEnglishVoices(): VoiceOption[] {
  if (!speechSupported()) return [];
  let raw: SpeechSynthesisVoice[] = [];
  try {
    raw = window.speechSynthesis.getVoices?.() ?? [];
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const out: VoiceOption[] = [];
  for (const v of raw) {
    const quality = rankVoice(v);
    if (quality < 0 || seen.has(v.voiceURI)) continue;
    seen.add(v.voiceURI);
    out.push({
      uri: v.voiceURI,
      name: v.name,
      label: formatVoiceLabel(v.name),
      lang: v.lang,
      quality,
    });
  }
  out.sort((a, b) => b.quality - a.quality || a.label.localeCompare(b.label));
  return out;
}

export function pickBestVoice(voices: readonly SpeechSynthesisVoice[], preferredURI?: string): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  if (preferredURI) {
    const exact = voices.find((v) => v.voiceURI === preferredURI);
    if (exact) return exact;
  }
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -Infinity;
  for (const v of voices) {
    const score = rankVoice(v);
    if (score >= 0 && score > bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

export function resolveVoiceLabel(preferredURI?: string): string {
  if (!speechSupported()) return 'System Default';
  try {
    const best = pickBestVoice(window.speechSynthesis.getVoices?.() ?? [], preferredURI);
    return best ? formatVoiceLabel(best.name) : 'System Default';
  } catch {
    return 'System Default';
  }
}

/** Warm up browser voice list and subscribe to async voiceschanged events. */
export function subscribeVoices(cb: () => void): () => void {
  if (!speechSupported()) return () => {};
  const synth = window.speechSynthesis;
  try {
    synth.getVoices?.();
  } catch {
    // ignore warmup error
  }
  if (typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', cb);
    return () => synth.removeEventListener('voiceschanged', cb);
  }
  const prev = synth.onvoiceschanged;
  synth.onvoiceschanged = (ev) => {
    prev?.call(synth, ev);
    cb();
  };
  return () => {
    if (synth.onvoiceschanged) synth.onvoiceschanged = prev ?? null;
  };
}

export interface CoachFeedbackContext {
  stageChange?: 'groove' | 'focus' | null;
  streak: number;
  missStreak: number;
  levelDone?: { passed: boolean } | null;
}

/** Occasional encouraging voice coaching (returns null on ordinary steps). */
export function pickCoachFeedback(ctx: CoachFeedbackContext): string | null {
  if (ctx.levelDone) {
    return ctx.levelDone.passed
      ? 'Brilliant work! Level complete — ready for the next stage.'
      : 'Good session! Give it one more run to lock those notes in.';
  }
  if (ctx.stageChange === 'groove') {
    return 'Nice work — you have got the notes locked in. Bringing in the click now, let us groove.';
  }
  if (ctx.stageChange === 'focus') {
    return 'Pausing the click for a moment. Take your time and focus on finding the notes.';
  }
  if (ctx.streak === 5) return 'Nice groove! Five clean hits in a row.';
  if (ctx.streak === 10) return 'You are flying now — ten in a row!';
  if (ctx.streak === 15) return 'Locked in! Fifteen clean hits straight.';
  if (ctx.missStreak === 3) return 'Take a breath — check the string and let the note ring cleanly.';
  return null;
}

let activeUtterance: SpeechSynthesisUtterance | null = null;

export function stopSpeech(): void {
  activeUtterance = null;
  if (!speechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore speech engine cancellation errors
  }
}

/** Speak text via Web Speech Synthesis and resolve once finished or timed out. */
export function speakCue(text: string, opts?: { rate?: number; maxMs?: number; voiceURI?: string }): Promise<void> {
  if (!speechSupported() || !text.trim()) return Promise.resolve();
  stopSpeech();

  return new Promise<void>((resolve) => {
    let settled = false;
    const maxMs = opts?.maxMs ?? 1850;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (activeUtterance === utt) activeUtterance = null;
      resolve();
    };
    const timer = window.setTimeout(finish, maxMs);

    const utt = new SpeechSynthesisUtterance(text);
    activeUtterance = utt;
    utt.lang = 'en-GB';
    utt.rate = opts?.rate ?? 0.96;
    utt.pitch = 1;
    utt.volume = 1;
    try {
      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const chosen = pickBestVoice(voices, opts?.voiceURI);
      if (chosen) {
        utt.voice = chosen;
        utt.lang = chosen.lang || 'en-GB';
      }
    } catch {
      // use default voice if getVoices fails
    }
    utt.onend = finish;
    utt.onerror = finish;
    try {
      window.speechSynthesis.speak(utt);
    } catch {
      finish();
    }
  });
}
