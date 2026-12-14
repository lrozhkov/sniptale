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
