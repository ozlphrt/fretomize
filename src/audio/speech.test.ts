import { describe, expect, it } from 'vitest';
import {
  estimateSpeechMaxMs,
  formatSpokenCue,
  formatVoiceLabel,
  pickBestVoice,
  pickCoachFeedback,
  rankVoice,
  spellNote,
  spellNoteForSpeech,
  spellString,
} from './speech';

describe('speech note & string spelling', () => {
  it('spells naturals, sharps, and flats cleanly', () => {
    expect(spellNote('E')).toBe('E');
    expect(spellNote('F#')).toBe('F sharp');
    expect(spellNote('Bb')).toBe('B flat');
    expect(spellNote('Eb')).toBe('E flat');
    expect(spellNote('E♭')).toBe('E flat');
  });

  it('prefixes A/A#/Ab with Note so English TTS does not say "uh"', () => {
    expect(spellNoteForSpeech('A')).toBe('Note A');
    expect(spellNoteForSpeech('A#')).toBe('Note A sharp');
    expect(spellNoteForSpeech('Ab')).toBe('Note A flat');
    expect(spellNoteForSpeech('F#')).toBe('F sharp');
  });

  it('normalizes 4/5/6-string bass and guitar string labels', () => {
    expect(spellString('E')).toBe('E');
    expect(spellString('LOW E')).toBe('low E');
    expect(spellString('HIGH e')).toBe('high E');
    expect(spellString('LOW Eb')).toBe('low E flat');
    expect(spellString('HIGH eb')).toBe('high E flat');
    expect(spellString('Db')).toBe('D flat');
  });
});

describe('formatSpokenCue', () => {
  it('speaks string-first cues cleanly on multi-string drills for bass and guitar', () => {
    expect(formatSpokenCue({ answer: 'F', stringLabel: 'G', fret: 10, isLesson: true })).toBe('G string, F');
    expect(formatSpokenCue({ answer: 'A', stringLabel: 'D', fret: 7, isLesson: true })).toBe('D string, Note A');
    expect(formatSpokenCue({ answer: 'E', stringLabel: 'E', fret: 0, isLesson: true })).toBe('E string, open');
    expect(formatSpokenCue({ answer: 'E', stringLabel: 'LOW E', fret: 0, isLesson: true })).toBe('low E string, open');
    expect(formatSpokenCue({ answer: 'E', stringLabel: 'HIGH e', fret: 0, isLesson: true })).toBe('high E string, open');
    expect(formatSpokenCue({ answer: 'G', stringLabel: 'G', fret: 12, isLesson: true })).toBe('G string, fret 12');
    expect(formatSpokenCue({ answer: 'E', stringLabel: 'HIGH e', fret: 12, isLesson: true })).toBe('high E string, fret 12');
    expect(formatSpokenCue({ answer: 'C', stringLabel: 'A', fret: 3, isLesson: true })).toBe('the A string, C');
    expect(formatSpokenCue({ answer: 'A', stringLabel: 'A', fret: 0, isLesson: true })).toBe('the A string, open');
    expect(formatSpokenCue({ answer: 'A', stringLabel: 'A', fret: 12, isLesson: true })).toBe('the A string, fret 12');
    expect(formatSpokenCue({ answer: 'C', stringLabel: 'A', fret: 3, isIntro: true, isLesson: true })).toBe('the A string, C, fret 3');
    expect(formatSpokenCue({ answer: 'C', stringLabel: 'Ab', fret: 4, isLesson: true })).toBe('the A flat string, C');
  });

  it('includes fret number only during intro steps and omits it during recall', () => {
    expect(
      formatSpokenCue({ answer: 'G', stringLabel: 'E', fret: 3, isIntro: true, isLesson: true }),
    ).toBe('E string, G, fret 3');
    expect(
      formatSpokenCue({ answer: 'G', stringLabel: 'E', fret: 3, isIntro: false, isLesson: true }),
    ).toBe('E string, G');
  });

  it('drops repeated string name on single-string lesson recall steps while keeping it on intros and step 0', () => {
    expect(
      formatSpokenCue({ answer: 'F#', stringLabel: 'D', fret: 4, isLesson: true, singleStringLesson: true }),
    ).toBe('F sharp');
    expect(
      formatSpokenCue({ answer: 'A', stringLabel: 'D', fret: 7, isLesson: true, singleStringLesson: true }),
    ).toBe('Note A');
    expect(
      formatSpokenCue({ answer: 'D', stringLabel: 'D', fret: 0, isLesson: true, singleStringLesson: true }),
    ).toBe('D, open');
    expect(
      formatSpokenCue({ answer: 'A', stringLabel: 'A', fret: 12, isLesson: true, singleStringLesson: true }),
    ).toBe('Note A, fret 12');
    expect(
      formatSpokenCue({ answer: 'F#', stringLabel: 'D', fret: 4, isIntro: true, isLesson: true, singleStringLesson: true }),
    ).toBe('D string, F sharp, fret 4');
    expect(
      formatSpokenCue({ answer: 'F#', stringLabel: 'D', fret: 4, isLesson: true, singleStringLesson: true, announceString: true }),
    ).toBe('D string, F sharp');
  });

  it('formats unpositioned practice notes cleanly and keeps manual string focus string-first', () => {
    expect(formatSpokenCue({ answer: 'F#' })).toBe('Note F sharp');
    expect(formatSpokenCue({ answer: 'A' })).toBe('Note A');
    expect(formatSpokenCue({ answer: 'C#', focusStringLabel: 'G' })).toBe('G string, C sharp');
    expect(formatSpokenCue({ answer: 'C#', focusStringLabel: 'A' })).toBe('the A string, C sharp');
  });

  it('speaks theory prompts without spoiling the answer or fret', () => {
    expect(
      formatSpokenCue({
        answer: 'E',
        prompt: 'Fifth of A',
        stringLabel: 'E',
        fret: 0,
        isLesson: false,
      }),
    ).toBe('Fifth of note A, E string');

    expect(
      formatSpokenCue({
        answer: 'D',
        prompt: 'Bb major: note 2/3',
        isLesson: false,
      }),
    ).toBe('B flat major, note 2');

    expect(
      formatSpokenCue({
        answer: 'A',
        prompt: 'A (root)',
        isLesson: false,
      }),
    ).toBe('Note A, root');

    // Pattern step 1 speaks full chord/pattern without spoiling string
    expect(
      formatSpokenCue({
        answer: 'C',
        prompt: 'C major triad: Root (1/3)',
        degree: 'Root',
        patternIdx: 0,
        patternLen: 3,
        focusStringLabel: 'E',
        isLesson: false,
      }),
    ).toBe('C major triad, root');

    // Pattern continuation steps 2/3 & 3/3 speak only concise degree cue
    expect(
      formatSpokenCue({
        answer: 'E',
        prompt: 'C major triad: Major 3rd (2/3)',
        degree: 'Major 3rd',
        patternIdx: 1,
        patternLen: 3,
        focusStringLabel: 'E',
        isLesson: false,
      }),
    ).toBe('Major 3rd');

    expect(
      formatSpokenCue({
        answer: 'Bb',
        prompt: 'C minor 7th: ♭7th (4/4)',
        degree: '♭7th',
        patternIdx: 3,
        patternLen: 4,
        isLesson: false,
      }),
    ).toBe('flat 7th');

    // Pattern cues with itemTitle keep chord + degree context on every step
    expect(
      formatSpokenCue({
        answer: 'G',
        itemTitle: 'G Major',
        degree: 'Root',
        patternIdx: 0,
        patternLen: 4,
        stringLabel: 'E',
        fret: 3,
        isIntro: true,
        isLesson: true,
      }),
    ).toBe('G Major, root, E string, fret 3');
    expect(
      formatSpokenCue({
        answer: 'B',
        itemTitle: 'G Major',
        degree: 'Major 3rd',
        patternIdx: 1,
        patternLen: 4,
        isLesson: true,
      }),
    ).toBe('G Major, 3rd');
    expect(
      formatSpokenCue({
        answer: 'D',
        itemTitle: 'G Major',
        degree: '5th',
        patternIdx: 2,
        patternLen: 4,
        isLesson: true,
      }),
    ).toBe('G Major, 5th');
    expect(
      formatSpokenCue({
        answer: 'G',
        itemTitle: 'G Major',
        degree: 'Octave',
        patternIdx: 3,
        patternLen: 4,
        isLesson: true,
      }),
    ).toBe('G Major, octave');
    expect(
      formatSpokenCue({
        answer: 'C',
        itemTitle: 'A Minor',
        degree: 'Minor 3rd',
        patternIdx: 1,
        patternLen: 4,
        isLesson: true,
      }),
    ).toBe('Note A Minor, 3rd');
    expect(
      formatSpokenCue({
        answer: 'E',
        itemTitle: 'A Fifth',
        degree: 'Fifth',
        patternIdx: 1,
        patternLen: 2,
        isLesson: true,
      }),
    ).toBe('Note A Fifth');

    // Continuous 4-note arpeggio flow speaks chord on step 0 and stays quiet mid-run
    expect(
      formatSpokenCue({
        answer: 'G',
        itemTitle: 'G Major',
        degree: 'Root',
        patternIdx: 0,
        patternLen: 4,
        isIntro: true,
        isLesson: true,
        anyString: true,
        flowInPattern: true,
      }),
    ).toBe('G Major, root, 3rd, 5th, octave');
    expect(
      formatSpokenCue({
        answer: 'D',
        itemTitle: 'A Minor',
        degree: 'Root',
        patternIdx: 0,
        patternLen: 4,
        isIntro: false,
        isLesson: true,
        anyString: true,
        flowInPattern: true,
      }),
    ).toBe('Note A Minor');
    expect(
      formatSpokenCue({
        answer: 'C',
        itemTitle: 'A Minor',
        degree: 'Minor 3rd',
        patternIdx: 1,
        patternLen: 4,
        isIntro: true,
        isLesson: true,
        anyString: true,
        flowInPattern: true,
      }),
    ).toBe('');

    // Any-string 2-note interval cues omit forced string/fret
    expect(
      formatSpokenCue({
        answer: 'B',
        itemTitle: 'G Major 3rd',
        degree: 'Major 3rd',
        patternIdx: 1,
        patternLen: 2,
        stringLabel: 'A',
        fret: 2,
        isIntro: true,
        isLesson: true,
        anyString: true,
      }),
    ).toBe('G Major 3rd, B');
    expect(
      formatSpokenCue({
        answer: 'B',
        itemTitle: 'G Major 3rd',
        degree: 'Major 3rd',
        patternIdx: 1,
        patternLen: 2,
        isIntro: false,
        isLesson: true,
        anyString: true,
      }),
    ).toBe('G Major 3rd');
  });
});

function fakeVoice(name: string, lang = 'en-US', localService = true): SpeechSynthesisVoice {
  return {
    voiceURI: name,
    name,
    lang,
    localService,
    default: false,
  } as SpeechSynthesisVoice;
}

describe('voice ranking & formatting', () => {
  it('prefers Google UK English Female and female natural/local voices ahead of male and eSpeak voices', () => {
    const ukFemale = fakeVoice('Google UK English Female', 'en-GB', false);
    const ukMale = fakeVoice('Google UK English Male', 'en-GB', false);
    const aria = fakeVoice('Microsoft Aria Online (Natural) - English (United States)', 'en-US', false);
    const googleUs = fakeVoice('Google US English', 'en-US', false);
    const samantha = fakeVoice('Samantha', 'en-US', true);
    const zira = fakeVoice('Microsoft Zira Desktop - English (United States)', 'en-US', true);
    const david = fakeVoice('Microsoft David Desktop - English (United States)', 'en-US', true);
    const espeak = fakeVoice('eSpeak English', 'en-US', true);

    expect(rankVoice(ukFemale)).toBeGreaterThan(rankVoice(aria));
    expect(rankVoice(aria)).toBeGreaterThan(rankVoice(googleUs));
    expect(rankVoice(googleUs)).toBeGreaterThan(rankVoice(samantha));
    expect(rankVoice(samantha)).toBeGreaterThan(rankVoice(zira));
    expect(rankVoice(zira)).toBeGreaterThan(rankVoice(ukMale));
    expect(rankVoice(ukMale)).toBeGreaterThan(rankVoice(david));
    expect(rankVoice(david)).toBeGreaterThan(rankVoice(espeak));
    expect(rankVoice(fakeVoice('French', 'fr-FR', true))).toBe(-1);

    expect(pickBestVoice([espeak, david, zira, googleUs, ukMale, aria, ukFemale, samantha])?.name).toBe(ukFemale.name);
    expect(pickBestVoice([espeak, david, zira, googleUs, ukMale, aria, samantha])?.name).toBe(aria.name);
    expect(pickBestVoice([espeak, david, zira])?.name).toBe(zira.name);
  });

  it('honors an explicit preferredURI and cleans noisy voice labels', () => {
    const david = fakeVoice('Microsoft David Desktop - English (United States)', 'en-US', true);
    const ukMale = fakeVoice('Google UK English Male', 'en-GB', false);
    const aria = fakeVoice('Microsoft Aria Online (Natural) - English (United States)', 'en-US', false);

    expect(pickBestVoice([david, ukMale, aria], david.voiceURI)?.voiceURI).toBe(david.voiceURI);
    expect(pickBestVoice([david, ukMale, aria], ukMale.voiceURI)?.voiceURI).toBe(ukMale.voiceURI);
    expect(formatVoiceLabel(aria.name)).toBe('Microsoft Aria Online (Natural)');
    expect(formatVoiceLabel(david.name)).toBe('Microsoft David');
  });
});

describe('pickCoachFeedback', () => {
  it('stays quiet on ordinary steps and speaks at adaptive stage switches, streaks, and completion', () => {
    expect(pickCoachFeedback({ streak: 1, missStreak: 0 })).toBeNull();
    expect(pickCoachFeedback({ streak: 4, missStreak: 0 })).toBeNull();
    expect(pickCoachFeedback({ streak: 0, missStreak: 2 })).toBeNull();

    expect(pickCoachFeedback({ stageChange: 'groove', streak: 6, missStreak: 0 })).toMatch(/Bringing in the click/i);
    expect(pickCoachFeedback({ stageChange: 'focus', streak: 0, missStreak: 2 })).toMatch(/Pausing the click/i);

    expect(pickCoachFeedback({ streak: 5, missStreak: 0 })).toMatch(/Five clean hits/i);
    expect(pickCoachFeedback({ streak: 10, missStreak: 0 })).toMatch(/ten in a row/i);
    expect(pickCoachFeedback({ streak: 15, missStreak: 0 })).toMatch(/Fifteen clean hits/i);
    expect(pickCoachFeedback({ streak: 0, missStreak: 3 })).toMatch(/Take a breath/i);

    expect(pickCoachFeedback({ streak: 0, missStreak: 0, levelDone: { passed: true } })).toMatch(/Level complete/i);
    expect(pickCoachFeedback({ streak: 0, missStreak: 0, levelDone: { passed: false } })).toMatch(/one more run/i);
  });
});

describe('estimateSpeechMaxMs', () => {
  it('allocates proportional safety timeouts for short cues, long coaching lines, and clamps upper bound', () => {
    const shortMs = estimateSpeechMaxMs('E, open');
    expect(shortMs).toBeGreaterThanOrEqual(2600);
    expect(shortMs).toBeLessThanOrEqual(5000);

    const groovePhrase = pickCoachFeedback({ stageChange: 'groove', streak: 4, missStreak: 0 })!;
    expect(estimateSpeechMaxMs(groovePhrase)).toBeGreaterThanOrEqual(9000);

    expect(estimateSpeechMaxMs('a '.repeat(400))).toBeLessThanOrEqual(14000);
    expect(estimateSpeechMaxMs('   ')).toBe(0);
  });
});
