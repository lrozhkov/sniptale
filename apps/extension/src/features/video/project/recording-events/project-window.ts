import { getVideoClipInteractionTime, getVideoClipInteractionRate } from '../timeline/rate';
import { getVideoProjectActionPresentation } from '../action-presentation';
import { getVideoProjectFeedbackRuns } from '../action-feedback/projection';
import { mapProjectTimeToSourcePoint } from '../timeline/source-time';
import type { VideoProject } from '../types';
import type { RecordingEventsDescriptor } from './types';
import {
  attachRecordingEventGroups,
  recordingEventAuthoredReach,
  projectRecordingEventGroup,
  type RecordingEventWindowRecord,
  type PreparedRecordingEventGroup,
} from './project-facts';

export interface RecordingEventRange {
  recordingId: string;
  eventStreamId: string;
  fromTimeUs: number;
  toTimeUs: number;
}
export interface RecordingEventWindow {
  writerGeneration: string;
  records: readonly RecordingEventWindowRecord[];
}
export type ReadRecordingEventRange = (
  range: RecordingEventRange,
  descriptor: RecordingEventsDescriptor
) => Promise<RecordingEventWindow>;
interface EligibleAnchoredOverride {
  resultClock: boolean;
  start: number;
  end: number;
  sourceRange: { start: number; end: number };
  visualAnchor: readonly { start: number; end: number }[] | undefined;
  anchorIndex?: { canonical: boolean; minStart: number; maxEnd: number };
  included: boolean;
}

function getOverrideAnchorIndex(entry: EligibleAnchoredOverride): {
  canonical: boolean;
  minStart: number;
  maxEnd: number;
} {
  if (entry.anchorIndex) return entry.anchorIndex;
  const spans = entry.visualAnchor!;
  if (!spans.length) {
    entry.anchorIndex = { canonical: true, minStart: Infinity, maxEnd: -Infinity };
    return entry.anchorIndex;
  }
  const first = spans[0]!;
  let prevStart = first.start;
  let prevEnd = first.end;
  let minStart = prevStart;
  let maxEnd = prevEnd;
  let canonical = true;
  for (let i = 1; i < spans.length; i += 1) {
    const span = spans[i]!;
    const start = span.start;
    const end = span.end;
    if (start < prevStart || end < prevEnd) canonical = false;
    if (start < minStart) minStart = start;
    if (end > maxEnd) maxEnd = end;
    prevStart = start;
    prevEnd = end;
  }
  entry.anchorIndex = { canonical, minStart, maxEnd };
  return entry.anchorIndex;
}

function overrideIntersectsWindow(
  entry: EligibleAnchoredOverride,
  windowStart: number,
  windowEnd: number
): boolean {
  const spans = entry.visualAnchor;
  if (!spans) return entry.end >= windowStart && entry.start <= windowEnd;
  if (!spans.length) return false;
  const index = getOverrideAnchorIndex(entry);
  if (index.maxEnd < windowStart || index.minStart > windowEnd) return false;
  if (!index.canonical) {
    for (const span of spans) {
      if (span.end >= windowStart && span.start <= windowEnd) return true;
    }
    return false;
  }
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.end < windowStart) lo = mid + 1;
    else hi = mid;
  }
  return lo < spans.length && spans[lo]!.start <= windowEnd;
}

/** A complete requested time window, with original source records kept outside saved project fields. */
export async function prepareRecordingEventsProject(
  project: VideoProject,
  range: { start: number; end: number },
  read: ReadRecordingEventRange
): Promise<VideoProject> {
  if (
    !Number.isFinite(range.start) ||
    !Number.isFinite(range.end) ||
    range.start < 0 ||
    range.end < range.start
  )
    throw new Error('Recording event render range is invalid.');
  const groups = project.actionFeedback?.filter((group) => group.events);
  if (!groups?.length) return project;
  const defaults = getVideoProjectActionPresentation(project);
  // Captured key/click styles permit at most five seconds after plus a two-second offset.
  // Legacy project defaults and suppression can request a larger, explicitly authored reach.
  const padding = Math.max(
    7,
    defaults.duration + Math.abs(defaults.offset),
    recordingEventAuthoredReach(project),
    defaults.clickSuppressionInterval
  );
  const prepared: PreparedRecordingEventGroup[] = [];
  for (const group of groups) {
    const descriptor = group.events!;
    if (descriptor.totalBlocks === 0) continue;
    const eligibleByAsset = new Map<string, EligibleAnchoredOverride[]>();
    for (const document of project.sourceInteractionDocuments ?? []) {
      if (document.binding.sourceInstanceId !== group.sourceInstanceId) continue;
      let list = eligibleByAsset.get(document.binding.assetId);
      for (const override of document.timeline.overrides) {
        if (!override.enabled || !override.sourceRange) continue;
        if (!list) {
          list = [];
          eligibleByAsset.set(document.binding.assetId, list);
        }
        list.push({
          resultClock: override.timeDomain === 'result' || override.source?.timeDomain === 'result',
          start: override.start,
          end: override.end,
          sourceRange: override.sourceRange,
          visualAnchor: override.visualAnchor,
          included: false,
        });
      }
    }
    const ranges: [number, number][] = [];
    for (const { clips } of getVideoProjectFeedbackRuns(project, group))
      for (const clip of clips) {
        const from = Math.max(range.start, clip.startTime);
        const to = Math.min(range.end, clip.startTime + clip.duration);
        if (to < from) continue;
        const first = mapProjectTimeToSourcePoint([clip], from, clip.id)?.sourceTime;
        const last = mapProjectTimeToSourcePoint([clip], to, clip.id)?.sourceTime;
        if (first === undefined || last === undefined) continue;
        const reach = padding * (clip.playbackRate ?? 1);
        ranges.push([
          Math.max(0, Math.floor((Math.min(first, last) - reach) * 1_000_000)),
          Math.min(Number.MAX_SAFE_INTEGER, Math.ceil((Math.max(first, last) + reach) * 1_000_000)),
        ]);
        // A moved event can be outside the current decoder window; read only its retained source interval.
        const overrides = eligibleByAsset.get(clip.assetId);
        if (!overrides?.length) continue;
        let resultBounds: { lower: number; upper: number; margin: number } | undefined;
        const sourceLower = Math.min(first, last);
        const sourceUpper = Math.max(first, last);
        for (const entry of overrides) {
          if (entry.included) continue;
          let lower: number;
          let upper: number;
          let margin: number;
          if (entry.resultClock) {
            resultBounds ??= {
              lower: getVideoClipInteractionTime(clip, from),
              upper: getVideoClipInteractionTime(clip, to),
              margin: padding * getVideoClipInteractionRate(clip),
            };
            lower = resultBounds.lower;
            upper = resultBounds.upper;
            margin = resultBounds.margin;
          } else {
            lower = sourceLower;
            upper = sourceUpper;
            margin = reach;
          }
          if (!overrideIntersectsWindow(entry, lower - margin, upper + margin)) continue;
          entry.included = true;
          ranges.push([
            Math.max(0, Math.floor(entry.sourceRange.start * 1_000_000)),
            Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(entry.sourceRange.end * 1_000_000)),
          ]);
        }
      }
    ranges.sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    for (const item of ranges) {
      const previous = merged.at(-1);
      if (previous && item[0] <= previous[1]) previous[1] = Math.max(previous[1], item[1]);
      else merged.push([...item]);
    }
    let generation: string | undefined;
    const records = new Map<number, RecordingEventWindowRecord>();
    for (const [fromTimeUs, toTimeUs] of merged) {
      const window = await read(
        {
          recordingId: group.recordingId,
          eventStreamId: descriptor.eventStreamId,
          fromTimeUs,
          toTimeUs,
        },
        descriptor
      );
      if (generation !== undefined && generation !== window.writerGeneration)
        throw new Error('Recording event source changed during render preparation.');
      generation = window.writerGeneration;
      for (const record of window.records) records.set(record.recordSeq, record);
    }
    if (generation !== undefined)
      prepared.push(
        projectRecordingEventGroup(
          group,
          [...records.values()].sort((a, b) => a.recordSeq - b.recordSeq),
          generation
        )
      );
  }
  return attachRecordingEventGroups(project, range, prepared);
}
