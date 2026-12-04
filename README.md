# Fretomize

Analog-console Web Audio fretboard trainer and chromatic tuner for bass and guitar.

**Live App:** https://ozlphrt.github.io/fretomize/

> Uses browser microphone input via Web Audio (`AudioWorklet`), so HTTPS (`github.io`) or `localhost` is required.

## Features

- **Real-time Pitch & Onset Detection:** Custom `AudioWorklet` + MPM pitch detection with octave-error resistance and sustain-stability tracking.
- **Windowed Drill Console:** Distinct mic-muted prep (`GET READY`), timed gate (`LISTENING`), hold stabilization, and color-coded `PASS` / `MISS` feedback with concise live coaching (`✓ GOOD` / `! FIX`) and 2-row `NOTE` / `STRING` / `POSITION` cues.
- **Interactive Fretboard:** Animated target ripples, wrong-note indicators, string vibration flashes, and tuning/octave visual feedback.
- **Chromatic Tuner:** Twin-monitor CRT note readout paired with a damped analog Studio VU meter, device selector, and `A4` reference calibration.
- **Fretboard Analytics (`MAP`):** Local IndexedDB (`Dexie`) progress tracking with mastery/speed/due heatmaps, Coach Insights, Priority Queue, Neck Zones, Last 28 Attempts sparkline, and By-String Breakdown.

## Local Development

```bash
npm install
npm run dev
```

### Verification & Build

```bash
npx vitest run
npm run build
```
