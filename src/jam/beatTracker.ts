export interface BeatMapAnalysis {
  bpm: number;
  firstBeatSec: number;
  beatTimes: number[];
}

/**
 * Extract per-beat timestamps from a decoded AudioBuffer using multi-band
 * onset strength + Ellis (2007) dynamic programming beat tracking.
 */
export function analyzeAudioBeatMap(buf: AudioBuffer, seedBpm?: number): BeatMapAnalysis {
  const sr = buf.sampleRate || 48000;
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  const hopSec = 0.01;
  const hop = Math.max(1, Math.round(sr * hopSec));
  const nFrames = Math.floor(ch0.length / hop);
  if (nFrames < 8) {
    const fallbackBpm = seedBpm || 90;
    return { bpm: fallbackBpm, firstBeatSec: 0, beatTimes: [0, 60 / fallbackBpm] };
  }

  const fullEnv = new Float32Array(nFrames);
  const lowEnv = new Float32Array(nFrames);
  const rc = 1 / (2 * Math.PI * 180);
  const alpha = (1 / sr) / (rc + 1 / sr);
  let lp = 0;

  for (let i = 0; i < nFrames; i++) {
    let sFull = 0;
    let sLow = 0;
    const base = i * hop;
    for (let j = 0; j < hop; j++) {
      const idx = base + j;
      const x = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
      lp += alpha * (x - lp);
      sFull += x * x;
      sLow += lp * lp;
    }
    fullEnv[i] = Math.sqrt(sFull / hop);
    lowEnv[i] = Math.sqrt(sLow / hop);
  }

  const nov = new Float32Array(nFrames);
  let maxNov = 1e-6;
  for (let i = 1; i < nFrames; i++) {
    const df = Math.max(0, fullEnv[i] - fullEnv[i - 1]);
    const dl = Math.max(0, lowEnv[i] - lowEnv[i - 1]);
    const v = df + 1.6 * dl;
    nov[i] = v;
    if (v > maxNov) maxNov = v;
  }
  for (let i = 0; i < nFrames; i++) nov[i] /= maxNov;

  let estBpm = seedBpm ?? 0;
  if (!estBpm) {
    const corrEnd = Math.min(nFrames, Math.round(50 / hopSec));
    let bestScore = -1;
    let bestBpm = 90;
    for (let bpm = 65; bpm <= 140; bpm += 0.5) {
      const lag1 = Math.round((60 / bpm) / hopSec);
      const lag2 = Math.round((120 / bpm) / hopSec);
      const lag4 = Math.round((240 / bpm) / hopSec);
      let sc = 0;
      for (let i = 0; i + lag4 < corrEnd; i++) {
        sc += nov[i] * (nov[i + lag1] + 0.8 * nov[i + lag2] + 0.6 * nov[i + lag4]);
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestBpm = bpm;
      }
    }
    estBpm = bestBpm;
  }

  const period = Math.max(12, Math.round((60 / estBpm) / hopSec));
  const tightness = 260;
  const cumScore = new Float32Array(nFrames);
  const backlink = new Int32Array(nFrames).fill(-1);
  const minLag = Math.max(8, Math.round(period * 0.78));
  const maxLag = Math.round(period * 1.25);

  for (let t = 0; t < nFrames; t++) {
    const localNov = nov[t] + 0.4 * ((nov[t - 1] || 0) + (nov[t + 1] || 0));
    let bestPrev = -1;
    let bestVal = -1e9;
    const lo = Math.max(0, t - maxLag);
    const hi = t - minLag;
    if (hi >= lo) {
      for (let prev = lo; prev <= hi; prev++) {
        const lag = t - prev;
        const pen = -tightness * Math.pow(Math.log(lag / period), 2);
        const val = cumScore[prev] + pen;
        if (val > bestVal) {
          bestVal = val;
          bestPrev = prev;
        }
      }
      cumScore[t] = localNov + bestVal;
      backlink[t] = bestPrev;
    } else {
      cumScore[t] = localNov;
    }
  }

  let bestEnd = nFrames - 1;
  for (let t = Math.max(0, nFrames - period * 3); t < nFrames; t++) {
    if (cumScore[t] > cumScore[bestEnd]) bestEnd = t;
  }

  const beatTimes: number[] = [];
  for (let t = bestEnd; t >= 0; t = backlink[t]) {
    beatTimes.push(Math.round(t * hopSec * 1000) / 1000);
    if (backlink[t] < 0) break;
  }
  beatTimes.reverse();

  let bpm = Math.round(estBpm * 2) / 2;
  if (beatTimes.length >= 8) {
    const totalSpan = beatTimes[beatTimes.length - 1] - beatTimes[0];
    if (totalSpan > 1) {
      bpm = Math.round(((beatTimes.length - 1) * 60 / totalSpan) * 2) / 2;
    }
  }

  return {
    bpm,
    firstBeatSec: beatTimes[0] ?? 0,
    beatTimes,
  };
}
