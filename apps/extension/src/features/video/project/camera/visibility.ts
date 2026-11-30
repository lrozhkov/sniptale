import {
  isBoundedNumber,
  isRecord,
  MAX_VIDEO_PROJECT_DURATION_SECONDS,
} from '../validation/primitives';

/** Source seconds in the camera's owning editor. IDs are local to that camera. */
export interface CameraHiddenRange {
  id: string;
  start: number;
  end: number;
}

export const MAX_CAMERA_HIDDEN_RANGES = 512;
/** Transfer can add hold coverage. Keep Native admission and its range menu bounded. */
export const MAX_RETAINED_CAMERA_HIDDEN_RANGES = 1024;

/** Admit one bounded source interval without changing authored time. */
export function isCameraHiddenRange(value: unknown): value is CameraHiddenRange {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    value['id'].length > 0 &&
    value['id'].length <= 256 &&
    value['id'].trim() === value['id'] &&
    isBoundedNumber(value['start'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    isBoundedNumber(value['end'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) &&
    value['start'] < value['end']
  );
}

/** Copy valid source intervals. Adjacent intervals remain separate authored entities. */
export function parseCameraHiddenRanges(
  value: unknown,
  maximumRanges = MAX_CAMERA_HIDDEN_RANGES
): CameraHiddenRange[] | null {
  if (!Array.isArray(value) || value.length > maximumRanges) return null;
  const ids = new Set<string>();
  const result: CameraHiddenRange[] = [];
  for (const raw of value) {
    if (!isCameraHiddenRange(raw) || ids.has(raw.id) || (result.at(-1)?.end ?? 0) > raw.start)
      return null;
    ids.add(raw.id);
    result.push({ id: raw.id, start: raw.start, end: raw.end });
  }
  return result;
}

const orderedVisibility = new WeakMap<readonly CameraHiddenRange[], CameraHiddenRange[]>();

/** Build effective coverage from immutable authored ranges without changing their IDs or order. */
export function getOrderedCameraHiddenRanges(ranges: CameraHiddenRange[]): CameraHiddenRange[] {
  const cached = orderedVisibility.get(ranges);
  if (cached) return cached;
  if (ranges.every((range, index) => index === 0 || ranges[index - 1]!.end <= range.start)) {
    orderedVisibility.set(ranges, ranges);
    return ranges;
  }
  const ordered: CameraHiddenRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const previous = ordered.at(-1);
    if (previous && range.start < previous.end)
      ordered[ordered.length - 1] = { ...previous, end: Math.max(previous.end, range.end) };
    else ordered.push(range);
  }
  orderedVisibility.set(ranges, ordered);
  return ordered;
}

/** Admitted intervals are disjoint and ordered. The end is exclusive. */
export function isCameraHiddenAt(
  ranges: readonly CameraHiddenRange[],
  sourceTime: number
): boolean {
  let first = 0;
  let limit = ranges.length;
  while (first < limit) {
    const middle = (first + limit) >>> 1;
    if (ranges[middle]!.end <= sourceTime) first = middle + 1;
    else limit = middle;
  }
  const range = ranges[first];
  return range !== undefined && range.start <= sourceTime;
}
