import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { AudioGainRange } from './source-attenuation';

/** Authored gain in source seconds, independent of editor placement. */
export interface SourceAudioGainRange extends AudioGainRange {
  id: string;
}

/** Source-time gain intervals never move when cuts or speed edits change output time. */
export function parseSourceAudioGainRanges(value: unknown): SourceAudioGainRange[] | null {
  if (!Array.isArray(value) || value.length > 512) return null;
  const ranges: SourceAudioGainRange[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { id, start, end, volume } = item;
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id.trim() !== id ||
      id.length > 256 ||
      ids.has(id) ||
      typeof start !== 'number' ||
      !Number.isFinite(start) ||
      start < 0 ||
      typeof end !== 'number' ||
      !Number.isFinite(end) ||
      end > 86_400 ||
      end - start < 0.001 ||
      typeof volume !== 'number' ||
      !Number.isFinite(volume) ||
      volume < 0 ||
      volume > 2
    )
      return null;
    ids.add(id);
    ranges.push({ id, start, end, volume });
  }
  ranges.sort((a, b) => a.start - b.start);
  return ranges.some((range, i) => i > 0 && range.start < ranges[i - 1]!.end) ? null : ranges;
}

/** Admits static attenuation without sorting or merging overlapping intent. */
export function parseSourceAudioAttenuationRanges(value: unknown): SourceAudioGainRange[] | null {
  if (!Array.isArray(value) || value.length > 512) return null;
  const ranges: SourceAudioGainRange[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { id, start, end, volume } = item;
    if (
      typeof id !== 'string' ||
      !id ||
      id.trim() !== id ||
      id.length > 256 ||
      ids.has(id) ||
      typeof start !== 'number' ||
      !Number.isFinite(start) ||
      start < 0 ||
      typeof end !== 'number' ||
      !Number.isFinite(end) ||
      end > 86_400 ||
      end <= start ||
      typeof volume !== 'number' ||
      !Number.isFinite(volume) ||
      volume < 0 ||
      volume > 1
    )
      return null;
    ids.add(id);
    ranges.push({ id, start, end, volume });
  }
  return ranges;
}

/** Points follow the audio file through trims, cuts and changes to placement speed. */
export interface AudioGainPoint {
  at: number;
  gain: number;
}
export const MAX_AUDIO_GAIN_POINTS = 2048;

export function parseAudioGainPoints(value: unknown): AudioGainPoint[] | null {
  if (!Array.isArray(value) || value.length > MAX_AUDIO_GAIN_POINTS) return null;
  const points: AudioGainPoint[] = [];
  let previous = -1;
  for (const point of value) {
    if (!isRecord(point) || Object.keys(point).length !== 2) return null;
    const { at, gain } = point;
    if (
      typeof at !== 'number' ||
      !Number.isFinite(at) ||
      at < 0 ||
      at > 86400 ||
      at <= previous ||
      typeof gain !== 'number' ||
      !Number.isFinite(gain) ||
      gain < 0 ||
      gain > 1
    )
      return null;
    points.push({ at, gain });
    previous = at;
  }
  return points;
}

export function firstGainPointAfter(points: readonly AudioGainPoint[], time: number) {
  let lo = 0,
    hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid]!.at <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function audioGainAt(points: readonly AudioGainPoint[], time: number): number {
  const index = firstGainPointAfter(points, time);
  const a = points[index - 1],
    b = points[index];
  if (!a) return b?.gain ?? 1;
  if (!b) return a.gain;
  return a.gain + (b.gain - a.gain) * ((time - a.at) / (b.at - a.at));
}

/** Sample the visible interval only. Preserve both ends of a flat span. */
export function sampleGainContour(resolution: number, gainAt: (fraction: number) => number) {
  const count = Math.max(1, Math.min(4096, Math.ceil(resolution)));
  const samples: [number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const fraction = i / count;
    const gain = gainAt(fraction);
    const length = samples.length;
    if (length >= 2 && samples[length - 1]![1] === gain && samples[length - 2]![1] === gain)
      samples[length - 1]![0] = fraction;
    else samples.push([fraction, gain]);
  }
  return samples;
}
