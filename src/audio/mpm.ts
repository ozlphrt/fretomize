export interface PitchResult {
  freq: number;
  clarity: number;
}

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
  // Slightly looser first-peak threshold (0.88 vs 0.93) helps select the true fundamental
  // lag 2*tau over the 2nd-harmonic lag tau when a small mic rolls off 41–44 Hz.
  const cutoff = 0.88 * maxPeak;
  let chosen = peaks.find((p) => nsdf[p] >= cutoff)!;

  // Sub-harmonic / missing-fundamental check:
  // If a bass string's fundamental (e.g. E1=41.2Hz, F1=43.7Hz) is attenuated by the mic,
  // odd+even overtones (2f0, 3f0, 4f0) still repeat only at period 1/f0 (lag 2*chosen),
  // whereas lag chosen has an alternating sign or weaker valley unless it's pure 2f0.
  const doubleLag = chosen * 2;
  if (doubleLag < maxLag - 2) {
    let bestSub = -1;
    const lo = Math.max(minLag, Math.floor(doubleLag * 0.94));
    const hi = Math.min(maxLag - 1, Math.ceil(doubleLag * 1.06));
    for (let t = lo; t <= hi; t++) {
      if (nsdf[t] > nsdf[t - 1] && nsdf[t] >= nsdf[t + 1]) {
        if (bestSub < 0 || nsdf[t] > nsdf[bestSub]) bestSub = t;
      }
    }
    // Only true missing-fundamental signals have nsdf[bestSub] HIGHER than nsdf[chosen]
    // (for a real note at f0, nsdf[chosen] ~ 0.99 while 2*chosen is strictly lower due to finite window taper;
    // whereas when f0/2 is the real note with missing fundamental, odd+even harmonics constructively align ONLY
    // at 2*chosen so nsdf[bestSub] > nsdf[chosen]).
    if (bestSub > 0 && nsdf[bestSub] > nsdf[chosen] + 0.02) {
      chosen = bestSub;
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
