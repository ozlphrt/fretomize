export interface PitchResult {
  freq: number;
  clarity: number;
}

const hannCache = new Map<number, Float32Array>();

function getHannWindow(n: number): Float32Array {
  let win = hannCache.get(n);
  if (!win) {
    win = new Float32Array(n);
    const denom = n > 1 ? n - 1 : 1;
    for (let i = 0; i < n; i++) {
      win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
    }
    hannCache.set(n, win);
  }
  return win;
}

function goertzelMag(buf: Float32Array, sampleRate: number, freq: number): number {
  const n = buf.length;
  const win = getHannWindow(n);
  const w = (2 * Math.PI * freq) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    s0 = buf[i] * win[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const real = s1 - s2 * Math.cos(w);
  const imag = s2 * Math.sin(w);
  return Math.sqrt(real * real + imag * imag) / (n * 0.25);
}

const SUBHARMONIC_RATIOS: readonly [number, number][] = [
  [2, 1],
  [3, 2],
  [3, 1],
  [4, 3],
  [4, 1],
];

const isMainsHum = (f: number): boolean =>
  Math.abs(f - 50) <= 3.5 || Math.abs(f - 60) <= 3.5;

/**
 * McLeod Pitch Method. Returns null if no clear pitch is found.
 * Uses a direct O(n * maxLag) NSDF, restricted to the lag range of interest.
 */
export function detectPitch(
  buf: Float32Array,
  sampleRate: number,
  minFreq = 30,
  maxFreq = 1000,
  clarityThreshold = 0.8,
): PitchResult | null {
  const n = buf.length;
  const maxLag = Math.min(Math.floor(sampleRate / minFreq), n - 1);
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const nsdf = new Float32Array(maxLag + 1);

  // Running m'(tau) = sum of squares of both windows
  let sq = 0;
  for (let i = 0; i < n; i++) sq += buf[i] * buf[i];
  let m = 2 * sq;
  nsdf[0] = 1;
  for (let tau = 1; tau <= maxLag; tau++) {
    let acf = 0;
    for (let i = 0; i < n - tau; i++) acf += buf[i] * buf[i + tau];
    m -= buf[tau - 1] * buf[tau - 1] + buf[n - tau] * buf[n - tau];
    nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
  }

  // Peak picking: highest peak in each positive region
  const peaks: number[] = [];
  let tau = minLag;
  // skip initial positive region
  while (tau < maxLag && nsdf[tau] > 0) tau++;
  while (tau < maxLag) {
    while (tau < maxLag && nsdf[tau] <= 0) tau++;
    let best = -1;
    while (tau < maxLag && nsdf[tau] > 0) {
      if (nsdf[tau] > nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1]) {
        if (best < 0 || nsdf[tau] > nsdf[best]) best = tau;
      }
      tau++;
    }
    if (best > 0) peaks.push(best);
  }
  if (peaks.length === 0) return null;

  let maxPeak = 0;
  for (const p of peaks) maxPeak = Math.max(maxPeak, nsdf[p]);
  if (maxPeak < clarityThreshold) return null;
  // Standard McLeod cutoff (0.93): stricter threshold prevents shorter-lag 2nd/3rd
  // harmonic peaks from beating the stronger true fundamental peak.
  const cutoff = 0.93 * maxPeak;
  let chosen = peaks.find((p) => nsdf[p] >= cutoff)!;

  // Sub-harmonic / missing-fundamental recovery across 2x, 3/2x, 3x, 4/3x, 4x lags:
  // When a bass fundamental (e.g. G#1=51.9 Hz) is attenuated, a strong 2nd or 3rd
  // harmonic (e.g. D#3=155.7 Hz) can cross the cutoff first, yet only the true period
  // aligns all overtones cleanly. Verify non-hum non-multiple harmonic energy via Goertzel
  // so real upper notes with 50/60 Hz mains hum never falsely drop a fifth or octave.
  let bestLag = chosen;
  let bestScore = nsdf[chosen];
  let chosenMag = -1;

  for (const [k, mul] of SUBHARMONIC_RATIOS) {
    const targetLag = (chosen * k) / mul;
    if (targetLag >= maxLag - 2) continue;

    let sub = -1;
    const lo = Math.max(minLag, Math.min(Math.floor(targetLag) - 2, Math.floor(targetLag * 0.95)));
    const hi = Math.min(maxLag - 1, Math.max(Math.ceil(targetLag) + 2, Math.ceil(targetLag * 1.05)));
    for (let t = lo; t <= hi; t++) {
      if (nsdf[t] > nsdf[t - 1] && nsdf[t] >= nsdf[t + 1]) {
        if (sub < 0 || nsdf[t] > nsdf[sub]) sub = t;
      }
    }

    if (sub > 0 && nsdf[sub] > bestScore + 0.015) {
      const fSub = sampleRate / sub;
      if (chosenMag < 0) chosenMag = goertzelMag(buf, sampleRate, sampleRate / chosen);
      const domMag = mul === 1 ? chosenMag : goertzelMag(buf, sampleRate, k * fSub);
      // For rational alias lags (mul > 1, e.g. 2*T0/3), chosen isn't the dominant overtone
      if (mul > 1 && chosenMag > domMag * 0.5) continue;

      let h1Energy = 0;
      let upperEnergy = 0;
      const maxH = Math.min(k * 2 + 1, Math.floor((sampleRate * 0.45) / fSub));
      for (let h = 1; h <= maxH; h++) {
        // For k=4, only odd harmonics distinguish fSub from 2*fSub
        if (k === 4 ? h % 2 === 0 : h % k === 0) continue;
        const fh = h * fSub;
        if (isMainsHum(fh)) continue;
        const mag = goertzelMag(buf, sampleRate, fh);
        if (h === 1) h1Energy += mag * mag;
        else upperEnergy += mag * mag;
      }
      const refMag = Math.max(chosenMag, domMag);
      const h1Ratio = refMag > 0 ? Math.sqrt(h1Energy) / refMag : 0;
      const upperRatio = refMag > 0 ? Math.sqrt(upperEnergy) / refMag : 0;
      const totalRatio = refMag > 0 ? Math.sqrt(h1Energy + upperEnergy) / refMag : 0;
      const confirmed =
        k === 2 || k === 4
          ? upperRatio >= 0.12 || h1Ratio >= 0.35
          : totalRatio >= 0.08 && (upperRatio >= 0.06 || h1Ratio >= 0.25);
      if (confirmed) {
        bestLag = sub;
        bestScore = nsdf[sub];
      }
    }
  }
  chosen = bestLag;

  // Sympathetic sub-octave guard: if a weak unmuted open lower string (e.g. open D2=73.4 Hz
  // ringing faintly under fretted D3=146.8 Hz on G string) pulls NSDF down an octave, promote
  // back to the half-lag peak unless genuine lower-octave fundamental or odd overtones exist.
  const halfTarget = chosen / 2;
  if (halfTarget >= minLag + 1) {
    let halfPeak = -1;
    const lo = Math.max(minLag, Math.min(Math.floor(halfTarget) - 2, Math.floor(halfTarget * 0.95)));
    const hi = Math.min(maxLag - 1, Math.max(Math.ceil(halfTarget) + 2, Math.ceil(halfTarget * 1.05)));
    for (let t = lo; t <= hi; t++) {
      if (nsdf[t] > nsdf[t - 1] && nsdf[t] >= nsdf[t + 1]) {
        if (halfPeak < 0 || nsdf[t] > nsdf[halfPeak]) halfPeak = t;
      }
    }
    if (halfPeak > 0 && nsdf[halfPeak] >= 0.68 * nsdf[chosen]) {
      const fLow = sampleRate / chosen;
      const fHigh = sampleRate / halfPeak;
      const mag1 = goertzelMag(buf, sampleRate, fLow);
      const mag2 = goertzelMag(buf, sampleRate, fHigh);
      const mag3 = 3 * fLow < sampleRate * 0.45 ? goertzelMag(buf, sampleRate, 3 * fLow) : 0;
      const mag5 = 5 * fLow < sampleRate * 0.45 ? goertzelMag(buf, sampleRate, 5 * fLow) : 0;
      const oddUpper = Math.hypot(mag3, mag5);
      if (mag2 > 0 && mag1 < 0.45 * mag2 && oddUpper < 0.1 * mag2) {
        chosen = halfPeak;
      }
    }
  }

  // Parabolic interpolation
  const a = nsdf[chosen - 1];
  const b = nsdf[chosen];
  const c = nsdf[chosen + 1];
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  const lag = chosen + shift;
  return { freq: sampleRate / lag, clarity: b };
}

/**
 * Pitch detection on a decimated copy of the signal (box-filter average).
 * Bass fundamentals are < 1 kHz so factor 4 at 48 kHz is safe and ~16x cheaper.
 */
export function detectPitchDecimated(
  buf: Float32Array,
  sampleRate: number,
  factor: number,
  minFreq = 30,
  maxFreq = 1000,
  clarityThreshold = 0.8,
): PitchResult | null {
  const n = Math.floor(buf.length / factor);
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += buf[i * factor + k];
    d[i] = s / factor;
  }
  return detectPitch(d, sampleRate / factor, minFreq, maxFreq, clarityThreshold);
}

export function rms(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}
