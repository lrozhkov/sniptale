import { sourceAtMovingTime, speedRamp, SpeedRamp, type RampInput } from './speed-ramp';
import type { ReviewAnchor, ReviewEdit } from './types';
import {
  hasVariableSpeed,
  reviewSegmentResultTime,
  reviewSegmentSourceTime,
  type CoveredReviewFreeze,
  type ReviewTimeSegment,
} from './time-segment';

export { reviewSegmentResultTime, reviewSegmentSourceTime, type ReviewTimeSegment };

type ClockEdit = ReviewEdit & RampInput;

/**
 * One conversion authority for playhead, action markers, snapping, preview, and export.
 * `source` coordinates the original media (persisted ReviewEdit boundaries); `timeline`
 * coordinates the resulting sequence after cuts and speed changes. Removed source points
 * convert to null; timeline times resolve through visible segments only.
 */
interface ReviewTimeMap {
  sourceToTimeline(source: number): number | null;
  timelineToSource(time: number): number | null;
  getDuration(): number;
  getSegments(): readonly ReviewTimeSegment[];
}

/** Copy needs verified boundaries only where authored edits change visible source material. */
export function reviewVisibleEditBoundaries(edits: readonly ReviewEdit[]): number[] {
  const cuts = edits.filter((edit) => edit.kind === 'cut');
  return edits
    .filter((edit) => edit.kind !== 'transition')
    .flatMap((edit) =>
      [edit.start, edit.end].filter(
        (time) => edit.kind === 'cut' || !cuts.some((cut) => cut.start < time && time < cut.end)
      )
    );
}

/** A cut may hide both edges. A hold never changes the motion on either side. */
export function hasVisibleSpeedRamp(edits: readonly ReviewEdit[]) {
  if (!edits.some((edit) => edit.kind === 'speed' && edit.ramp)) return false;
  const motion = edits.filter((edit) => edit.kind === 'speed' || edit.kind === 'cut');
  const end = motion.reduce((end, edit) => Math.max(end, edit.end), 0);
  return buildReviewTimeMap(end, motion).some(hasVariableSpeed);
}

/** Cut and speed own disjoint source ranges. Transition placement can also occupy inserted time. */
function validateReviewEditIntervals(duration: number, edits: readonly ReviewEdit[]): void {
  for (const edit of edits) {
    if (edit.kind !== 'freeze') continue;
    if (
      ![edit.start, edit.end, edit.duration, edit.frameTime, edit.frameDuration].every(
        Number.isFinite
      ) ||
      edit.start < 0 ||
      edit.start > duration ||
      edit.end !== edit.start ||
      edit.duration <= 0 ||
      edit.duration > 600 ||
      edit.frameTime < 0 ||
      edit.frameTime >= duration ||
      edit.frameDuration <= 0 ||
      edit.frameDuration > 172800
    )
      throw new Error('Review freeze interval is invalid.');
  }
  for (const kind of ['cut', 'speed', 'transition'] as const) {
    let previousEnd = 0;
    for (const edit of edits
      .filter((item) => item.kind === kind)
      .sort((a, b) => a.start - b.start)) {
      if (
        !Number.isFinite(edit.start) ||
        !Number.isFinite(edit.end) ||
        (kind !== 'transition' && edit.start < previousEnd) ||
        edit.start < 0 ||
        edit.start >= edit.end ||
        edit.end > duration
      )
        throw new Error('Review edit interval is invalid.');
      previousEnd = edit.end;
    }
  }
}

/** A cut has precedence within one disjoint source interval, without changing its speed edit. */
function effectiveReviewInterval(start: number, end: number, edits: readonly ClockEdit[]) {
  const covering = (kind: ReviewEdit['kind']) =>
    edits.find((edit) => edit.kind === kind && edit.start <= start && edit.end >= end);
  if (covering('cut')) return { kind: 'cut' as const, rate: 1 };
  const speed = covering('speed');
  if (speed?.kind !== 'speed') return { kind: 'keep' as const, rate: 1 };
  const motion = speed.ramp
    ? SpeedRamp.restore(speed.ramp, speed.rate, speed.start, speed.end)
    : speed[speedRamp];
  const ramp = motion?.window(start, end);
  return { kind: 'speed' as const, rate: ramp?.profile.rate ?? speed.rate, ramp };
}

/** Single source-time lane; removed spans retain their source width and have zero result duration. */
export function buildReviewTimeMap(
  duration: number,
  edits: readonly ClockEdit[]
): ReviewTimeSegment[] {
  return buildReviewSegments(duration, edits, false, false);
}

const cameraTimeMaps = new WeakMap<
  readonly ReviewEdit[],
  { duration: number; segments: readonly ReviewTimeSegment[] }
>();
const detachedCameraTimeMaps = new WeakSet<readonly ReviewTimeSegment[]>();

/** The camera needs covered hold identities. Its derived clock never changes stored audio. */
export function buildReviewCameraTimeMap(
  duration: number,
  edits: readonly ClockEdit[]
): readonly ReviewTimeSegment[] {
  const cached = cameraTimeMaps.get(edits);
  if (cached?.duration === duration) return cached.segments;
  const scene = buildReviewSegments(duration, edits, false, true);
  const segments = projectReviewFreezeLaneMap(scene, edits, 'camera');
  if (segments !== scene) detachedCameraTimeMaps.add(segments);
  cameraTimeMaps.set(edits, { duration, segments });
  return segments;
}

/** Whether camera media must be sampled from this Result map instead of the main frame time. */
export function usesIndependentReviewCameraTime(segments: readonly ReviewTimeSegment[]): boolean {
  return detachedCameraTimeMaps.has(segments);
}

type AudioPlacementTimeline = {
  skippedHolds: ReadonlySet<string>;
  authoring(): {
    segments: readonly ReviewTimeSegment[];
    sceneHolds: ReadonlyMap<string, ReviewTimeSegment>;
    audioHolds: ReadonlyMap<string, ReviewTimeSegment>;
  };
};
const audioTimeMaps = new WeakMap<
  readonly ReviewEdit[],
  { duration: number; segments: readonly ReviewTimeSegment[] | undefined }
>();
const independentAudioPlacements = new WeakMap<
  readonly ReviewTimeSegment[],
  AudioPlacementTimeline
>();

/** Returns the separate audio clock only while a visible Freeze is opted out. */
export function buildReviewAudioTimeMap(
  duration: number,
  edits: readonly ClockEdit[],
  sceneMap?: readonly ReviewTimeSegment[]
): readonly ReviewTimeSegment[] | undefined {
  const cached = audioTimeMaps.get(edits);
  if (cached?.duration === duration) return cached.segments;
  const skipped = new Set(
    edits.flatMap((edit) => (edit.kind === 'freeze' && edit.shiftAudio === false ? [edit.id] : []))
  );
  if (!skipped.size) return undefined;
  const scene = sceneMap ?? buildReviewTimeMap(duration, edits);
  const projected = projectReviewFreezeLaneMap(scene, edits, 'audio');
  const segments = projected === scene ? undefined : projected;
  if (segments) {
    const holds = (map: readonly ReviewTimeSegment[]) =>
      new Map(map.flatMap((part) => (part.freezeId ? [[part.freezeId, part] as const] : [])));
    let authoring: ReturnType<AudioPlacementTimeline['authoring']> | undefined;
    independentAudioPlacements.set(segments, {
      skippedHolds: new Set([...holds(scene).keys()].filter((id) => skipped.has(id))),
      authoring: () => {
        if (authoring) return authoring;
        const uncutEdits = edits.filter((edit) => edit.kind !== 'cut');
        const uncutScene =
          uncutEdits.length === edits.length ? scene : buildReviewTimeMap(duration, uncutEdits);
        const uncutAudio =
          uncutScene === scene
            ? segments
            : projectReviewFreezeLaneMap(uncutScene, uncutEdits, 'audio');
        authoring = {
          segments: uncutAudio,
          sceneHolds: holds(uncutScene),
          audioHolds: holds(uncutAudio),
        };
        return authoring;
      },
    });
  }
  audioTimeMaps.set(edits, { duration, segments });
  return segments;
}

/** Uncut authoring data for a disposable independently running audio projection. */
export function getIndependentReviewAudioPlacement(segments: readonly ReviewTimeSegment[]) {
  return independentAudioPlacements.get(segments);
}

/**
 * Projects a lane that opts out of any visible Freeze. Later pauses still start at
 * their scene Result positions, where the lane can already be ahead of the video.
 */
export function projectReviewFreezeLaneMap(
  scene: readonly ReviewTimeSegment[],
  edits: readonly ReviewEdit[],
  lane: 'camera' | 'audio'
): readonly ReviewTimeSegment[] {
  const skipped = new Set<string>();
  for (const edit of edits) {
    if (
      edit.kind === 'freeze' &&
      (lane === 'camera' ? edit.shiftCamera : edit.shiftAudio) === false
    )
      skipped.add(edit.id);
  }
  if (!skipped.size) return scene;

  const first = scene.findIndex(
    (part) => part.freezeId !== undefined && skipped.has(part.freezeId)
  );
  if (first < 0) return scene;
  const changed = scene.slice(first);
  const sourceParts = changed.filter((part) => part.kind !== 'freeze');
  const projected = scene.slice(0, first);
  let index = 0;
  let elapsed = 0;
  let source = scene[first]!.sourceStart;
  let result = scene[first]!.resultStart;

  const advance = (until: number) => {
    while (index < sourceParts.length && result < until) {
      const part = sourceParts[index]!;
      const { ramp } = part;
      const remaining = ramp ? ramp.duration - elapsed : (part.sourceEnd - source) / part.rate;
      const partEnd = part.kind === 'cut' ? result : result + remaining;
      const resultEnd = Math.min(until, partEnd);
      const complete = resultEnd === partEnd;
      const duration = complete ? remaining : resultEnd - result;
      const sourceEnd = complete
        ? part.sourceEnd
        : ramp
          ? sourceAtMovingTime(ramp, elapsed + duration)
          : source + duration * part.rate;
      projected.push({
        ...part,
        sourceStart: source,
        sourceEnd,
        resultStart: result,
        resultEnd,
        ...(ramp && {
          ramp: {
            ...ramp,
            sourceStart: source,
            sourceEnd,
            offset: ramp.offset + elapsed,
            duration,
          },
        }),
      });
      elapsed = complete ? 0 : elapsed + duration;
      index += complete ? 1 : 0;
      source = sourceEnd;
      result = resultEnd;
    }
  };

  for (const hold of changed) {
    if (hold.kind !== 'freeze' || skipped.has(hold.freezeId!)) continue;
    advance(hold.resultStart);
    if (result < hold.resultStart || index === sourceParts.length) break;
    projected.push({
      ...hold,
      sourceStart: source,
      sourceEnd: source,
      frameTime: source,
    });
    result = hold.resultEnd;
  }
  advance(Infinity);
  return projected;
}

function buildReviewSegments(
  duration: number,
  edits: readonly ClockEdit[],
  retainHiddenFreezes: boolean,
  retainCoveredFreezes: boolean
): ReviewTimeSegment[] {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Review duration is invalid.');
  validateReviewEditIntervals(duration, edits);
  const segments: ReviewTimeSegment[] = [];
  let sourceEnd = 0;
  let resultEnd = 0;
  const append = (
    end: number,
    { kind, rate, ramp }: ReturnType<typeof effectiveReviewInterval>,
    coveredFreezes: CoveredReviewFreeze[]
  ) => {
    if (end <= sourceEnd) return;
    const next = resultEnd + (kind === 'cut' ? 0 : (ramp?.duration ?? (end - sourceEnd) / rate));
    segments.push({
      sourceStart: sourceEnd,
      sourceEnd: end,
      resultStart: resultEnd,
      resultEnd: next,
      kind,
      rate,
      ...(ramp && { ramp }),
      ...(coveredFreezes.length ? { coveredFreezes } : {}),
    });
    sourceEnd = end;
    resultEnd = next;
  };
  const boundaries = [
    ...new Set([
      0,
      duration,
      ...edits
        .filter((edit) => edit.kind !== 'transition')
        .flatMap((edit) => [edit.start, edit.end]),
    ]),
  ].sort((a, b) => a - b);
  const holds = (at: number) => {
    const hidden = edits.some((edit) => edit.kind === 'cut' && edit.start < at && at < edit.end);
    const covered: CoveredReviewFreeze[] = [];
    for (const edit of edits
      .filter((edit) => edit.kind === 'freeze' && edit.start === at)
      .sort((a, b) => a.id.localeCompare(b.id))) {
      if (edit.kind !== 'freeze') continue;
      if (hidden && !retainHiddenFreezes) {
        if (retainCoveredFreezes) covered.push({ id: edit.id, duration: edit.duration });
        continue;
      }
      segments.push({
        sourceStart: at,
        sourceEnd: at,
        resultStart: resultEnd,
        resultEnd: resultEnd + (hidden ? 0 : edit.duration),
        kind: 'freeze',
        rate: 0,
        freezeId: edit.id,
        frameTime: edit.frameTime,
        frameDuration: edit.frameDuration,
      });
      if (!hidden) resultEnd += edit.duration;
    }
    return covered;
  };
  for (let index = 1; index < boundaries.length; index += 1) {
    const start = boundaries[index - 1]!;
    const covered = holds(start);
    const end = boundaries[index]!;
    const interval = effectiveReviewInterval(start, end, edits);
    append(end, interval, covered);
  }
  holds(duration);
  return segments;
}

/** Finds the emitted segment on an ordered Result clock, excluding zero-width cuts and the tail. */
export function reviewSegmentAtResult(
  segments: readonly ReviewTimeSegment[],
  time: number
): ReviewTimeSegment | undefined {
  if (!Number.isFinite(time)) return undefined;
  let first = 0;
  let end = segments.length;
  while (first < end) {
    const middle = (first + end) >>> 1;
    if (segments[middle]!.resultEnd <= time) first = middle + 1;
    else end = middle;
  }
  const segment = segments[first];
  return segment && segment.resultStart <= time ? segment : undefined;
}

/** Wraps the segment builder in the shared conversion API for every timeline-time consumer. */
export function createReviewTimeMap(duration: number, edits: readonly ClockEdit[]): ReviewTimeMap {
  const segments = buildReviewTimeMap(duration, edits);
  const duration_ = segments.at(-1)?.resultEnd ?? 0;
  return {
    sourceToTimeline: (source) => sourceToReviewResult(source, segments),
    timelineToSource: (time) => {
      const last = segments.at(-1);
      if (last && time === last.resultEnd) return last.sourceEnd;
      const segment = reviewSegmentAtResult(segments, time);
      if (!segment) return null;
      return reviewSegmentSourceTime(segment, time);
    },
    getDuration: () => duration_,
    getSegments: () => segments,
  };
}

/** A removed source point has no result time; the final source endpoint maps to result duration. */
export function sourceToReviewResult(
  time: number,
  segments: readonly ReviewTimeSegment[]
): number | null {
  const last = segments.at(-1);
  if (last && time === last.sourceEnd) return last.resultEnd;
  const segment = segments.find((part) => time >= part.sourceStart && time < part.sourceEnd);
  return !segment || segment.kind === 'cut' ? null : reviewSegmentResultTime(segment, time);
}

/** Keeps every visible part of a range comment when cuts split its resulting interval. */
export function mapReviewAnchor(anchor: ReviewAnchor, segments: readonly ReviewTimeSegment[]) {
  if (anchor.kind === 'point') {
    const time = sourceToReviewResult(anchor.time, segments);
    return {
      excludedFromResult: time === null,
      partiallyExcluded: false,
      ranges: time === null ? [] : [{ start: time, end: time }],
    };
  }
  const ranges = [];
  let removed = false;
  for (const segment of segments) {
    if (segment.kind === 'freeze') {
      if (anchor.start <= segment.sourceStart && segment.sourceStart < anchor.end)
        ranges.push({ start: segment.resultStart, end: segment.resultEnd });
      continue;
    }
    const start = Math.max(anchor.start, segment.sourceStart);
    const end = Math.min(anchor.end, segment.sourceEnd);
    if (end <= start) continue;
    if (segment.kind === 'cut') {
      removed = true;
      continue;
    }
    ranges.push({
      start: reviewSegmentResultTime(segment, start),
      end: reviewSegmentResultTime(segment, end),
    });
  }
  return {
    excludedFromResult: ranges.length === 0,
    partiallyExcluded: removed && ranges.length > 0,
    ranges,
  };
}

/** Timeline display retains cut widths and source speed widths, while insertions have their own width. */
export function createReviewDisplayMap(duration: number, edits: readonly ClockEdit[]) {
  const freezeWidths = new Map(
    edits.flatMap((edit) => (edit.kind === 'freeze' ? [[edit.id, edit.duration] as const] : []))
  );
  return createReviewSegmentDisplayMap(
    duration,
    buildReviewSegments(duration, edits, true, false),
    freezeWidths
  );
}

/** Creates the display coordinates of a complete source map, including optional covered holds. */
export function createReviewSegmentDisplayMap(
  duration: number,
  segments: readonly ReviewTimeSegment[],
  freezeWidths?: ReadonlyMap<string, number>
) {
  let cursor = 0;
  const parts = segments.map((segment) => {
    const start = cursor;
    cursor +=
      segment.kind === 'freeze'
        ? (freezeWidths?.get(segment.freezeId!) ?? segment.resultEnd - segment.resultStart)
        : segment.sourceEnd - segment.sourceStart;
    return { segment, start, end: cursor };
  });
  const findResult = (time: number, edge: 'start' | 'end') =>
    parts.find(
      ({ segment }) =>
        segment.kind !== 'cut' &&
        (edge === 'end'
          ? time > segment.resultStart && time <= segment.resultEnd
          : time >= segment.resultStart && time < segment.resultEnd)
    );
  const sourceToDisplay = (time: number, edge: 'start' | 'end' = 'start') => {
    const part = parts.find(
      ({ segment }) =>
        segment.kind !== 'freeze' &&
        (edge === 'end'
          ? time > segment.sourceStart && time <= segment.sourceEnd
          : time >= segment.sourceStart && time < segment.sourceEnd)
    );
    if (!part) return time <= 0 ? 0 : cursor;
    // Use the same subtraction order as the accumulated width, including the final cut.
    return part.start + (time - part.segment.sourceStart);
  };
  const partAtDisplay = (time: number) => {
    let first = 0;
    let end = parts.length;
    while (first < end) {
      const middle = (first + end) >>> 1;
      if (parts[middle]!.end <= time) first = middle + 1;
      else end = middle;
    }
    const part = parts[first];
    return part && part.start <= time ? part : undefined;
  };
  const displayToSource = (time: number) => {
    const part = partAtDisplay(time);
    return part
      ? part.segment.sourceStart + (part.segment.kind === 'freeze' ? 0 : time - part.start)
      : time <= 0
        ? 0
        : duration;
  };
  const resultToDisplay = (time: number, edge: 'start' | 'end' = 'start') => {
    const part = findResult(time, edge);
    if (part?.segment.ramp)
      return part.start + (reviewSegmentSourceTime(part.segment, time) - part.segment.sourceStart);
    return part
      ? part.start +
          (time - part.segment.resultStart) *
            (part.segment.kind === 'freeze' ? 1 : part.segment.rate)
      : time <= 0
        ? 0
        : cursor;
  };
  const displayToResult = (time: number) => {
    const part = partAtDisplay(time);
    if (part?.segment.ramp)
      return reviewSegmentResultTime(part.segment, part.segment.sourceStart + (time - part.start));
    return part
      ? part.segment.resultStart +
          (part.segment.resultEnd === part.segment.resultStart
            ? 0
            : (time - part.start) / (part.segment.kind === 'freeze' ? 1 : part.segment.rate))
      : time <= 0
        ? 0
        : (parts.at(-1)?.segment.resultEnd ?? 0);
  };
  return {
    duration: cursor,
    parts,
    sourceToDisplay,
    displayToSource,
    resultToDisplay,
    displayToResult,
  };
}
