import { estimateMixedPulse } from './pulse';

/** Times use the original file clock. Keep marks outside a trim for later edits. */
export const MAX_BEAT_MARKERS = 2048;
export const MAX_BEAT_SECONDS = 86400;

export function parseBeatMarkers(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_BEAT_MARKERS) return null;
  const markers: number[] = [];
  let previous = -1;
  for (const time of value) {
    if (
      typeof time !== 'number' ||
      !Number.isFinite(time) ||
      time < 0 ||
      time > MAX_BEAT_SECONDS ||
      time <= previous
    )
      return null;
    markers.push(time);
    previous = time;
  }
  return markers;
}

/** Project a half-open asset interval onto its visible portion of the timeline. */
export function visibleBeats(
  markers: readonly number[] | undefined,
  start: number,
  duration: number
) {
  if (!markers?.length || !(duration > 0)) return [];
  const positions: number[] = [];
  let low = 0;
  let high = markers.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (markers[mid]! < start) low = mid + 1;
    else high = mid;
  }
  for (let index = low; index < markers.length; index++) {
    const time = markers[index]!;
    if (time >= start + duration) break;
    positions.push((time - start) / duration);
  }
  return positions;
}

type MarkedSlice = {
  sourceOffset: number;
  timelineStart: number;
  duration: number;
  playbackRate?: number;
  beatMarkers?: readonly number[];
};

/** Markers are editing guides even when a track is muted. Search two neighbours per slice. */
export function nearestBeat(slices: readonly MarkedSlice[], target: number) {
  let nearest: number | undefined;
  let distance = Infinity;
  for (const { sourceOffset, timelineStart, duration, playbackRate = 1, beatMarkers } of slices) {
    if (!beatMarkers?.length || duration <= 0 || playbackRate <= 0) continue;
    const end = sourceOffset + duration * playbackRate;
    const file = Math.min(
      end,
      Math.max(sourceOffset, sourceOffset + (target - timelineStart) * playbackRate)
    );
    let low = 0,
      high = beatMarkers.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (beatMarkers[mid]! < file) low = mid + 1;
      else high = mid;
    }
    for (const marker of [beatMarkers[low - 1], beatMarkers[low]]) {
      if (marker === undefined || marker < sourceOffset || marker >= end) continue;
      const result = timelineStart + (marker - sourceOffset) / playbackRate;
      const delta = Math.abs(result - target);
      if (
        nearest === undefined ||
        delta < distance - 1e-9 ||
        (Math.abs(delta - distance) <= 1e-9 && result < nearest)
      ) {
        nearest = result;
        distance = delta;
      }
    }
  }
  return nearest;
}

export function canSnapKey(
  keys: readonly { at: number }[],
  index: number,
  duration: number,
  at: number
) {
  const prior = keys[index]?.at;
  return (
    prior !== undefined &&
    prior > 0 &&
    prior < duration &&
    Math.abs(at - prior) >= 1e-6 &&
    at - (keys[index - 1]?.at ?? 0) >= 1e-6 &&
    (keys[index + 1]?.at ?? duration) - at >= 1e-6
  );
}

export function beatTimeAt(
  slices: readonly {
    sourceOffset: number;
    timelineStart: number;
    duration: number;
    playbackRate?: number;
  }[],
  time: number | undefined
) {
  if (time === undefined) return undefined;
  const slice = slices.find((s) => time >= s.timelineStart && time < s.timelineStart + s.duration);
  return slice
    ? slice.sourceOffset + (time - slice.timelineStart) * (slice.playbackRate ?? 1)
    : undefined;
}

export const BEAT_WINDOW_SECONDS = 16;
export const BEAT_SAMPLE_HZ = 200;

export interface BeatEstimate {
  bpm: number;
  first: number;
  confidence: number;
}

/** Replace only the selected half-open file window and preserve other manual marks. */
export function applyBeatGrid(
  markers: readonly number[],
  start: number,
  end: number,
  first: number,
  bpm: number
) {
  if (
    ![start, end, first, bpm].every(Number.isFinite) ||
    start < 0 ||
    end > MAX_BEAT_SECONDS ||
    end <= start ||
    end - start > BEAT_WINDOW_SECONDS + 1e-8 ||
    first < start ||
    first >= end ||
    bpm < 30 ||
    bpm > 300
  )
    return null;
  const result = markers.filter((time) => time < start);
  const retained = result.length;
  for (let i = 0; ; i++) {
    const time = Math.round((first + (60 * i) / bpm) * 1000) / 1000;
    if (time >= end) break;
    result.push(Math.max(start, time));
  }
  if (result.length === retained) return null;
  return parseBeatMarkers(result.concat(markers.filter((time) => time >= end)));
}

interface Attack {
  time: number;
  strength: number;
}

/** Positive transients relative to the preceding 100 ms. Keep one attack per 90 ms. */
function attacks(peaks: readonly number[], step: number) {
  const result: Attack[] = [];
  const history = Math.max(1, Math.round(0.1 / step));
  const separation = Math.ceil(0.09 / step);
  let sum = 0;
  let maximum = 0;
  const novelty: number[] = [];
  for (let i = 0; i < peaks.length; i++) {
    const level = peaks[i]!;
    const rise = level - Math.max(peaks[i - 1] ?? 0, sum / history);
    maximum = Math.max(maximum, rise);
    novelty.push(rise);
    sum += level - (peaks[i - history] ?? 0);
  }
  for (let i = 0; i < novelty.length; i++) {
    const rise = novelty[i]!;
    if (rise < Math.max(0.003, maximum * 0.12)) continue;
    const previous = result.at(-1);
    const time = (i + 0.5) * step;
    if (previous && time - previous.time < separation * step) {
      if (rise <= previous.strength) continue;
      result.pop();
    }
    result.push({ time, strength: rise });
  }
  return result;
}

/** Fit one pulse train to transient times. Confidence measures agreement and beat coverage. */
export function estimateBeats(
  peaks: readonly number[],
  start: number,
  end: number
): BeatEstimate | null {
  const duration = end - start;
  if (
    !Number.isFinite(duration) ||
    duration < 2 ||
    duration > BEAT_WINDOW_SECONDS + 1e-8 ||
    peaks.length < 2 ||
    peaks.length > 8192
  )
    return null;
  const events = attacks(peaks, duration / peaks.length);
  if (events.length < 4) return null;
  const total = events.reduce((sum, e) => sum + e.strength, 0);
  let best: BeatEstimate | null = null;
  for (let bpm = 60; bpm <= 200; bpm += 0.25) {
    const period = 60 / bpm;
    const frequency = (2 * Math.PI) / period;
    let x = 0,
      y = 0;
    for (const { time, strength } of events) {
      x += strength * Math.cos(time * frequency);
      y += strength * Math.sin(time * frequency);
    }
    const coherence = Math.hypot(x, y) / total;
    if (coherence < 0.45) continue;
    let phase = Math.atan2(y, x) / frequency;
    if (Math.abs(phase) < 0.005) phase = 0;
    if (phase < 0) phase += period;
    let hits = 0,
      weight = 0;
    for (const { time, strength } of events) {
      const error = Math.abs(time - phase - Math.round((time - phase) / period) * period);
      if (error <= 0.04) {
        hits++;
        weight += strength;
      }
    }
    const coverage = Math.min(1, (hits * period) / duration);
    if (hits < 4 || coverage < 0.55) continue;
    const score = coherence * Math.sqrt((coverage * weight) / total);
    if (score >= 0.5 && score > (best?.confidence ?? 0))
      best = { bpm, first: start + phase, confidence: score };
  }
  if (!best) return estimateMixedPulse(peaks, start, duration);
  return {
    ...best,
    first: Math.max(start, Math.round(best.first * 1000) / 1000),
    confidence: Math.round(best.confidence * 100) / 100,
  };
}
