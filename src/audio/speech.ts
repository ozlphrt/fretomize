export interface SpokenCueOptions {
  answer: string;
  prompt?: string;
  stringLabel?: string;
  fret?: number;
  isIntro?: boolean;
  isLesson?: boolean;
  focusStringLabel?: string;
  itemTitle?: string;
  anyString?: boolean;
  flowInPattern?: boolean;
  patternIdx?: number;
  patternLen?: number;
  degree?: string;
  singleStringLesson?: boolean;
  announceString?: boolean;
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

/**
 * Format a "<string> string" phrase for clear English TTS:
 * prefixes "the" before A / A# / Ab so TTS pronounces the letter "A" (/eɪ/), never "uh string".
 */
export function spellStringPhrase(label: string): string {
  const str = spellString(label);
  return /^A(?:\b|$)/.test(str) ? `the ${str} string` : `${str} string`;
}

function expandDegreeForSpeech(deg: string): string {
  return deg
    .trim()
    .replace(/♭/g, 'flat ')
    .replace(/\bMaj\b/gi, 'major')
    .replace(/\bMin\b/gi, 'minor')
    .replace(/\bNat\b/gi, 'natural')
    .replace(/\s+/g, ' ')
    .trim();
}

function expandPromptForSpeech(prompt: string): string {
  let out = prompt.trim();
  out = out.replace(/:\s*note\s+(\d+)\/\d+/gi, ', note $1');
  out = out.replace(/:\s*Root\s*\(\d+\/\d+\)/gi, ', root');
  out = out.replace(/:\s*([^()]+?)\s*\(\d+\/\d+\)/gi, (_m, deg: string) => `, ${expandDegreeForSpeech(deg)}`);
  out = out.replace(/\s*\(root\)/gi, ', root');
  out = out.replace(/♭/g, 'flat ');
  out = out.replace(/\b([A-Ga-g])(#|b|♭)(?![a-z])/g, (_m, letter: string, acc: string) =>
    `${letter.toUpperCase()} ${acc === '#' ? 'sharp' : 'flat'}`,
  );
  out = out.replace(/\bof A\b/g, 'of note A');
  out = out.replace(/^A(?=,|\s+(?:major|minor|dim|aug|flat|sharp|suspended|dominant|octave|fifth|3rd|7th|third|seventh))/i, 'Note A');
  return out.replace(/\s+/g, ' ').trim();
}

function formatPatternSpeechTarget(itemTitle: string, degree?: string): string {
  const title = itemTitle.trim();
  const deg = degree?.trim() ?? '';
  let base: string;
  if (!deg || title.toLowerCase().endsWith(deg.toLowerCase())) {
    base = title;
  } else if (title.toLowerCase().endsWith('major') && deg.toLowerCase() === 'major 3rd') {
    base = `${title}, 3rd`;
  } else if (title.toLowerCase().endsWith('minor') && deg.toLowerCase() === 'minor 3rd') {
    base = `${title}, 3rd`;
  } else {
    const expanded = expandDegreeForSpeech(deg);
    const formattedDeg = /^(root|octave)$/i.test(expanded) ? expanded.toLowerCase() : expanded;
    base = `${title}, ${formattedDeg}`;
  }
  return expandPromptForSpeech(base);
}

/** Format the short spoken cue for a drill step without spoiling hidden frets or theory answers. */
export function formatSpokenCue(opts: SpokenCueOptions): string {
  const {
    answer,
    prompt,
    stringLabel,
    fret,
    isIntro,
    isLesson,
    focusStringLabel,
    itemTitle,
    anyString,
    flowInPattern,
    patternIdx,
    patternLen,
    degree,
    singleStringLesson,
    announceString,
  } = opts;

  if (patternLen && patternLen > 1 && itemTitle?.trim()) {
    if (flowInPattern) {
      if ((patternIdx ?? 0) === 0) {
        const cleanTitle = expandPromptForSpeech(itemTitle.trim());
        return isIntro ? `${cleanTitle}, root, 3rd, 5th, octave` : cleanTitle;
      }
      return '';
    }
    const spokenTarget = formatPatternSpeechTarget(itemTitle, degree);
    if (anyString) {
      return isIntro ? `${spokenTarget}, ${spellNoteForSpeech(answer)}` : spokenTarget;
    }
    if (isIntro && fret !== undefined && stringLabel) {
      return `${spokenTarget}, ${spellStringPhrase(stringLabel)}, ${fret === 0 ? 'open' : `fret ${fret}`}`;
    }
    return spokenTarget;
  }

  if (!isIntro && patternLen && patternLen > 1 && (patternIdx ?? 0) > 0) {
    if (degree?.trim()) return expandDegreeForSpeech(degree);
    return `Note ${(patternIdx ?? 0) + 1}`;
  }

  if ((!isLesson || (patternLen ?? 0) > 1) && !isIntro && prompt && prompt.trim() !== answer.trim()) {
    const base = expandPromptForSpeech(prompt);
    const str = patternLen && patternLen > 1 ? undefined : (stringLabel ?? focusStringLabel);
    return str ? `${base}, ${spellStringPhrase(str)}` : base;
  }

  const note = spellNoteForSpeech(answer);
  if (fret !== undefined && stringLabel) {
    const str = spellString(stringLabel);
    const strPhrase = spellStringPhrase(stringLabel);
    const isLowHigh = /^(LOW|HIGH)\s+/i.test(stringLabel);
    if (singleStringLesson && !isIntro && !announceString) {
      if (fret === 0) return isLowHigh ? `${note}, ${str}, open` : `${note}, open`;
      if (fret === 12) return isLowHigh ? `${note}, ${str}, fret 12` : `${note}, fret 12`;
      return note;
    }
    if (fret === 0) return `${strPhrase}, open`;
    if (fret === 12) return `${strPhrase}, fret 12`;
    if (isIntro) return `${strPhrase}, ${note}, fret ${fret}`;
    return `${strPhrase}, ${note}`;
  }

  if (focusStringLabel) {
    return `${spellStringPhrase(focusStringLabel)}, ${note}`;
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

const MALE_VOICE_RE = /\b(male|david|mark|george|richard|brian|guy|andrew|ryan|daniel|alex|ravi)\b/i;
const FEMALE_LOCAL_RE = /\b(zira|hazel|susan|heera|kalpana)\b/i;

/** Score English voices so Google UK English Female and female natural voices win ahead of male/SAPI fallbacks. */
export function rankVoice(v: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>): number {
  if (!/^en\b/i.test(v.lang)) return -1;
  let score = 150;
  if (/^google\s+uk\s+english\s+female/i.test(v.name)) {
    score += 280;
  } else if (/^google\s+uk\s+english/i.test(v.name)) {
    score += /\bmale\b/i.test(v.name) ? 20 : 250;
  }
  if (/\b(natural|neural|online|wavenet)\b/i.test(v.name)) score += 120;
  if (/^google\s+us\s+english/i.test(v.name)) score += 95;
  if (/\b(enhanced|premium|siri)\b/i.test(v.name)) score += 85;
  if (/\b(aria|ava|jenny|emma|sonia|libby|maisie|samantha|karen|moira|tessa|serena|allison)\b/i.test(v.name)) {
    score += 60;
  }
  if (FEMALE_LOCAL_RE.test(v.name)) score += 15;
  if (MALE_VOICE_RE.test(v.name)) score -= 45;
  if (!v.localService) score += 15;
  if (/^en-(US|GB)\b/i.test(v.lang)) score += 10;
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
let activeFinish: (() => void) | null = null;
let speakSeq = 0;
let cachedAutoVoiceURI = '';

if (speechSupported()) {
  try {
    const initialVoices = window.speechSynthesis.getVoices?.() ?? [];
    if (initialVoices.length) {
      const best = pickBestVoice(initialVoices);
      if (best) cachedAutoVoiceURI = best.voiceURI;
    }
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      try {
        const best = pickBestVoice(window.speechSynthesis.getVoices?.() ?? []);
        if (best) cachedAutoVoiceURI = best.voiceURI;
      } catch {
        // ignore voice enumeration errors
      }
    });
  } catch {
    // ignore speech engine warmup errors
  }
}

function waitForVoices(timeoutMs = 250): Promise<SpeechSynthesisVoice[]> {
  if (!speechSupported()) return Promise.resolve([]);
  const synth = window.speechSynthesis;
  let current: SpeechSynthesisVoice[] = [];
  try {
    current = synth.getVoices?.() ?? [];
  } catch {
    return Promise.resolve([]);
  }
  if (current.length > 0) return Promise.resolve(current);

  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      synth.removeEventListener?.('voiceschanged', onVoices);
      try {
        resolve(synth.getVoices?.() ?? []);
      } catch {
        resolve([]);
      }
    };
    const onVoices = () => finish();
    const timer = window.setTimeout(finish, timeoutMs);
    synth.addEventListener?.('voiceschanged', onVoices);
  });
}

export function stopSpeech(): void {
  speakSeq += 1;
  const finish = activeFinish;
  activeFinish = null;
  activeUtterance = null;
  finish?.();
  if (!speechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore speech engine cancellation errors
  }
}

/** Estimate a generous timeout ceiling (ms) proportional to phrase length and speech rate. */
export function estimateSpeechMaxMs(text: string, rate = 0.96): number {
  const len = text.trim().length;
  if (!len) return 0;
  const safeRate = Math.max(0.5, rate);
  return Math.min(14000, Math.max(2600, Math.round((len * 105 + 2200) / safeRate)));
}

/** Speak text via Web Speech Synthesis and resolve once finished or timed out. */
export function speakCue(text: string, opts?: { rate?: number; maxMs?: number; voiceURI?: string }): Promise<void> {
  if (!speechSupported() || !text.trim()) return Promise.resolve();
  let wasBusy = false;
  try {
    wasBusy = Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
  } catch {
    wasBusy = false;
  }
  stopSpeech();
  const seq = speakSeq;

  return new Promise<void>((resolve) => {
    let settled = false;
    const rate = opts?.rate ?? 0.96;
    const spokenText = text.replace(
      /(^|,\s*|\.\s+|\bon\s+)A(\s+(?:sharp|flat)\s+|\s+)string\b/g,
      '$1the A$2string',
    );
    const maxMs = opts?.maxMs ?? estimateSpeechMaxMs(spokenText, rate);
    const utt = new SpeechSynthesisUtterance(spokenText);

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (activeUtterance === utt) activeUtterance = null;
      if (activeFinish === finish) activeFinish = null;
      resolve();
    };
    activeFinish = finish;
    const timer = window.setTimeout(finish, maxMs + (wasBusy ? 40 : 0));

    const startNow = (voices: readonly SpeechSynthesisVoice[]) => {
      if (settled || seq !== speakSeq) {
        finish();
        return;
      }
      activeUtterance = utt;
      utt.lang = 'en-GB';
      utt.rate = rate;
      utt.pitch = 1;
      utt.volume = 1;
      try {
        const preferred = opts?.voiceURI || cachedAutoVoiceURI || undefined;
        let chosen = pickBestVoice(voices, opts?.voiceURI);
        if (!chosen && preferred) chosen = pickBestVoice(voices, preferred);
        if (!opts?.voiceURI && chosen) cachedAutoVoiceURI = chosen.voiceURI;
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
    };

    const launch = () => {
      if (settled || seq !== speakSeq) {
        finish();
        return;
      }
      let voicesNow: SpeechSynthesisVoice[] = [];
      try {
        voicesNow = window.speechSynthesis.getVoices?.() ?? [];
      } catch {
        voicesNow = [];
      }
      if (voicesNow.length > 0) {
        startNow(voicesNow);
      } else {
        void waitForVoices(250).then((loadedVoices) => startNow(loadedVoices));
      }
    };

    if (wasBusy) {
      window.setTimeout(launch, 35);
    } else {
      launch();
    }
  });
}
