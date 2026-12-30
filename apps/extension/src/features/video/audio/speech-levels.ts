/** Source seconds, independent of placement gain, fades, resampling and rate. */
export interface SpeechLevel {
  start: number;
  end: number;
  gain: number;
  clarity: boolean;
}

/** Skip phrases that end before the requested file time, including on repeated seeks. */
export function firstSpeechLevel(phrases: readonly SpeechLevel[], start: number) {
  let first = 0;
  let limit = phrases.length;
  while (first < limit) {
    const middle = (first + limit) >>> 1;
    if (phrases[middle]!.end <= start) first = middle + 1;
    else limit = middle;
  }
  return first;
}

const fadeSeconds = 0.04;

/** Replacing part of a phrase also moves the fades of the remaining pieces. */
export function speechChangeWindow(
  phrases: readonly SpeechLevel[],
  { start, end }: { start: number; end: number }
) {
  // At analysis time the source rate is unknown. Allow two samples at the lowest rate
  // for rounding the cut and fade. A short remainder changes both slopes.
  const fade = fadeSeconds + 2 / 8000;
  const left = phrases[firstSpeechLevel(phrases, start)];
  const right = phrases[firstSpeechLevel(phrases, end)];
  if (left && left.start < start) start = start - left.start < 2 * fade ? left.start : start - fade;
  if (right && right.start < end) end = right.end - end < 2 * fade ? right.end : end + fade;
  return { start, end };
}

export interface SpeechPhrase {
  start: number;
  end: number;
  db: number;
  peak: number;
}

interface Observation {
  db: number;
  peak: number;
  crossings: number;
}

function percentile(sorted: number[], fraction: number) {
  return sorted[Math.floor((sorted.length - 1) * fraction)]!;
}

/**
 * Locate sustained, varying speech-like energy without sending samples off device.
 * Keep only 20 ms statistics. Analyse pauses across decoder block boundaries.
 */
export function createSpeechProbe(rate: number, start: number) {
  const size = Math.round(rate * 0.02);
  const frames: Observation[] = [];
  let count = 0,
    power = 0,
    peak = 0,
    crossings = 0,
    previous = 0;
  function push(planes: readonly Float32Array[]) {
    const first = planes[0];
    if (!first || !planes.every((plane) => plane.length === first.length))
      throw new Error('Invalid speech input.');
    for (let i = 0; i < first.length; i++) {
      let sample = 0;
      for (const plane of planes) {
        const value = plane[i]!;
        if (!Number.isFinite(value)) throw new Error('Invalid speech sample.');
        if (Math.abs(value) > Math.abs(sample)) sample = value;
      }
      power += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
      if (previous < 0 !== sample < 0) crossings++;
      previous = sample;
      if (++count === size) {
        frames.push({
          db: 10 * Math.log10(Math.max(1e-12, power / size)),
          peak,
          crossings: crossings / size,
        });
        count = power = peak = crossings = 0;
      }
    }
  }
  function finish() {
    const phrases: SpeechPhrase[] = [];
    if (!frames.length) return { phrases, background: false };
    const sorted = frames.map((frame) => frame.db).sort((a, b) => a - b);
    const floor = percentile(sorted, 0.12);
    const typical = percentile(sorted, 0.9);
    const gate = Math.max(-53, typical - 27, Math.min(typical - 10, floor + 9));
    const background =
      floor > -53 &&
      floor < -28 &&
      typical - floor > 11 &&
      percentile(sorted, 0.22) - percentile(sorted, 0.05) < 5;
    const duration = size / rate;
    let first = -1;
    let last = -1;
    function close() {
      if (first < 0) return;
      const section = frames.slice(first, last + 1);
      const active = section.filter((frame) => frame.db >= gate);
      const levels = active.map((frame) => frame.db).sort((a, b) => a - b);
      const voiced = active.filter((frame) => frame.crossings > 0 && frame.crossings * rate < 5200);
      // Reject short events, stationary tones and broadband noise. Keep unvoiced consonants
      // inside an accepted phrase, without giving a breath its own positive gain.
      if (
        active.length >= 10 &&
        voiced.length >= active.length * 0.45 &&
        percentile(levels, 0.9) - percentile(levels, 0.1) > 3
      ) {
        const signal = percentile(levels, 0.65);
        phrases.push({
          start: start + first * duration,
          end: start + (last + 1) * duration,
          db: signal,
          peak: section.reduce((maximum, frame) => Math.max(maximum, frame.peak), 0),
        });
      }
      first = last = -1;
    }
    for (let i = 0; i < frames.length; i++) {
      if (frames[i]!.db >= gate) {
        if (first < 0) first = i;
        last = i;
      } else if (last >= 0 && i - last >= 9) close();
    }
    close();
    return { phrases, background };
  }
  return { push, finish };
}

/** Limit correction to six dB per phrase, three for mixed recordings, with peak headroom. */
export function proposeSpeechLevel(db: number, reference: number, peak: number, mixed: boolean) {
  const maximum = mixed ? 3 : 6;
  const difference = reference - db;
  const margin = 20 * Math.log10(0.85 / peak);
  const dbChange =
    difference > 0 ? Math.min(maximum, difference, margin) : Math.max(-maximum, difference);
  if (Math.abs(dbChange) < 1 || Math.sign(dbChange) !== Math.sign(difference)) return 1;
  return 10 ** (dbChange / 20);
}

/**
 * Apply a short linear attack and release to each region. A bounded symmetric
 * presence boost uses neighbouring samples without phase delay or filter state.
 * The caller supplies one radius of context at each available edge.
 */
export function enhanceSpeechPlane(
  plane: Float32Array,
  first: number,
  rate: number,
  levels: readonly SpeechLevel[],
  radius: number
) {
  const output = plane.slice();
  const endTime = (first + plane.length) / rate;
  for (let index = firstSpeechLevel(levels, first / rate); index < levels.length; index++) {
    const level = levels[index]!;
    if (level.start >= endTime) break;
    const begin = Math.ceil(level.start * rate);
    const end = Math.ceil(level.end * rate);
    const fade = Math.max(1, Math.min(Math.round(rate * fadeSeconds), (end - begin) / 2));
    const from = Math.max(0, begin - first);
    const to = Math.min(plane.length, end - first);
    for (let i = from; i < to; i++) {
      const current = plane[i]!;
      const t = first + i;
      const wet = Math.min(1, (t - begin) / fade, (end - t) / fade);
      let presence = 0;
      if (level.clarity) {
        const a = Math.max(0, i - radius);
        const b = Math.min(plane.length - 1, i + radius);
        let sum = 0;
        for (let j = a; j <= b; j++) sum += plane[j]!;
        presence = 0.14 * (current - sum / (b - a + 1));
      }
      const corrected = level.gain * (current + presence);
      output[i] = current + wet * (corrected - current);
    }
  }
  return output;
}
