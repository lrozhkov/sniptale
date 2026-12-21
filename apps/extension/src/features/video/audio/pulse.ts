/** Compare recurring attack patterns without requiring every transient to land on a beat. */
function periodicity(rises: Float64Array, hz: number) {
  const smooth = rises.map(
    (value, i) =>
      3 * value +
      2 * ((rises[i - 1] ?? 0) + (rises[i + 1] ?? 0)) +
      (rises[i - 2] ?? 0) +
      (rises[i + 2] ?? 0)
  );
  // Center locally so quiet gaps and fades cannot look like long beats.
  const radius = Math.round(hz * 0.25);
  const integral = new Float64Array(smooth.length + 1);
  for (let i = 0; i < smooth.length; i++) integral[i + 1] = integral[i]! + smooth[i]!;
  for (let i = 0; i < smooth.length; i++) {
    const first = Math.max(0, i - radius),
      end = Math.min(smooth.length, i + radius + 1);
    smooth[i] = smooth[i]! - (integral[end]! - integral[first]!) / (end - first);
  }
  const power = smooth.reduce((sum, v) => sum + v * v, 0);
  const correlation = new Map<number, number>();
  return (period: number) => {
    const lag = Math.round(period * hz);
    const cached = correlation.get(lag);
    if (cached !== undefined) return cached;
    let sum = 0;
    for (let i = lag; i < smooth.length; i++) sum += smooth[i]! * smooth[i - lag]!;
    const score = power > 0 ? sum / power : 0;
    correlation.set(lag, score);
    return score;
  };
}

function pulseTempo(rises: Float64Array, hz: number) {
  const at = periodicity(rises, hz);
  let strength = 0,
    bpm = 0;
  for (let i = 600; i <= 2000; i++) {
    const period = 600 / i;
    const score = 0.5 * at(period) + 0.3 * at(2 * period) + 0.2 * at(4 * period);
    if (score > strength) {
      strength = score;
      bpm = i / 10;
    }
  }
  // Roughly half of dense mix samples rise. Require stronger evidence for shorter or sparse windows.
  const seconds = (rises.reduce((n, v) => n + Number(v > 0), 0) * 2) / hz;
  if (strength < 0.32 / Math.sqrt(seconds)) return null;
  // A repeated bar can win over its subdivisions. Require intervening attacks before speeding up.
  const base = at(60 / bpm);
  const half = at(30 / bpm);
  const third = (at(20 / bpm) + at(40 / bpm)) / 2;
  if (bpm * 3 <= 200 && third > half && third > 0.35 * base) bpm *= 3;
  else if (bpm <= 90 && half > 0.25 * base) bpm *= 2;
  else if (bpm <= 90 && at(40 / bpm) > 0.5 * base && at(80 / bpm) > 0.5 * base) bpm *= 1.5;
  return { strength, bpm };
}

/** Fold onset energy into one cycle. The peak locates the beat even with loud offbeats. */
function alignPulse(rises: Float64Array, hz: number, bpm: number) {
  const period = 60 / bpm;
  const bins = Math.round(period / 0.005);
  const folded = new Float64Array(bins);
  for (let i = 0; i < rises.length; i++) {
    const index = Math.round((i * bins) / (period * hz)) % bins;
    folded[index] = folded[index]! + rises[i]!;
  }
  let phase = 0,
    score = 0;
  for (let i = 0; i < bins; i++) {
    let sum = 0;
    for (let j = -6; j <= 6; j++) sum += (7 - Math.abs(j)) * folded[(i + j + bins) % bins]!;
    if (sum > score) {
      score = sum;
      phase = (period * i) / bins;
    }
  }
  return { score, phase, bpm };
}

/** Refine the correlation peak within 1.5 BPM using the original attack times. */
export function estimateMixedPulse(peaks: readonly number[], start: number, duration: number) {
  const hz = peaks.length / duration;
  if (duration < 4 || hz < 80) return null;
  const rises = Float64Array.from(peaks, (v, i) => Math.max(0, v - (peaks[i - 1] ?? v)));
  const tempo = pulseTempo(rises, hz);
  if (!tempo) return null;
  let best = alignPulse(rises, hz, tempo.bpm);
  for (let i = -15; i <= 15; i++) {
    const bpm = Math.round(tempo.bpm * 10 + i) / 10;
    if (bpm < 60 || bpm > 200) continue;
    const fit = alignPulse(rises, hz, bpm);
    if (fit.score > best.score) best = fit;
  }
  return {
    bpm: best.bpm,
    first: Math.max(start, Math.round((start + best.phase) * 1000) / 1000),
    confidence: Math.round(Math.sqrt(tempo.strength) * 100) / 100,
  };
}
