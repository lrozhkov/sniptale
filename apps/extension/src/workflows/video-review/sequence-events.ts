import type {
  ReviewSequence,
  SequenceRange,
  SequenceSource,
} from '../../features/video/review/montage/model';
import {
  eventOnTimeline,
  sequenceEventRuns,
  sourceWindow,
  type SequenceEventRun,
} from '../../features/video/review/montage/events';
import {
  attachReviewRecordingWindow,
  projectReviewTelemetry,
  type ReviewTelemetryMarker,
} from '../../features/video/review/telemetry';
import { createReviewRecordingHistorySource } from './recording-review';
import {
  isUnavailableSequenceMedia,
  type ReviewSequenceMaterial,
  type ReviewSequenceMediaView,
} from './sequence-media';

export type SequenceEventContext = {
  media: Pick<ReviewSequenceMediaView, 'read'>;
  sequence: ReviewSequence;
};
type Facts = Awaited<ReturnType<ReviewSequenceMaterial['history']>>;
type Reader = ReturnType<typeof createReviewRecordingHistorySource>;
type Window = {
  range: SequenceRange;
  value: Awaited<ReturnType<Reader['read']>>;
};

const clocks = new WeakMap<ReviewSequence, ReturnType<typeof sequenceEventRuns>>();
export function sequenceEventClock(sequence: ReviewSequence) {
  let clock = clocks.get(sequence);
  if (!clock) {
    clock = sequenceEventRuns(sequence);
    clocks.set(sequence, clock);
  }
  return clock;
}

/** One owner serializes reads of one archive. Transition endpoints keep separate bounded windows. */
function recordingWindows(source: SequenceSource, history: Facts, includeCursor: boolean) {
  const { telemetry, historyProject } = history;
  const reader =
    telemetry && historyProject
      ? createReviewRecordingHistorySource(historyProject, telemetry, undefined, { includeCursor })
      : null;
  let pending = Promise.resolve();
  const windows: Window[] = [];
  return {
    async read(time: number, range: SequenceRange, signal: AbortSignal) {
      if (!reader) return telemetry;
      const previous = pending;
      let release!: () => void;
      pending = new Promise((resolve) => {
        release = resolve;
      });
      try {
        await previous;
        signal.throwIfAborted();
        const cached = windows.find(
          (item) =>
            item.range.start <= range.start &&
            item.range.end >= range.end &&
            reader.covers(item.value.project, time)
        );
        if (cached) return cached.value.telemetry;
        const request = {
          start: Math.max(0, range.start - 1),
          end: Math.min(source.duration, range.end + 1),
        };
        const value = await reader.read(time, request, signal);
        signal.throwIfAborted();
        windows.unshift({ range: request, value });
        if (windows.length > 2) windows.pop();
        return value.telemetry;
      } finally {
        release();
      }
    },
    dispose() {
      windows.length = 0;
      reader?.dispose();
    },
  };
}

/** No archive or trajectory is read until an actual occurrence needs it. */
export function createSequenceEvents(mode: 'strict' | 'live' = 'strict') {
  const lifetime = new AbortController();
  let incomplete = false;
  const readers = new Map<
    string,
    {
      media: SequenceEventContext['media'];
      owner: ReturnType<typeof recordingWindows>;
    }
  >();
  return {
    get incomplete() {
      return incomplete;
    },
    async read(
      context: SequenceEventContext,
      sourceId: string,
      time: number,
      range: SequenceRange,
      includeCursor: boolean,
      signal: AbortSignal
    ) {
      const current = AbortSignal.any([signal, lifetime.signal]);
      current.throwIfAborted();
      const key = JSON.stringify([sourceId, includeCursor]);
      let reader = readers.get(key);
      if (!reader || reader.media !== context.media) {
        const material = await context.media.read(sourceId, current).catch((error: unknown) => {
          current.throwIfAborted();
          if (mode !== 'live' || !isUnavailableSequenceMedia(error)) throw error;
          incomplete = true;
          return null;
        });
        if (!material) return null;
        const facts = await material.history(current);
        current.throwIfAborted();
        reader = readers.get(key);
        if (!reader || reader.media !== context.media) {
          reader?.owner.dispose();
          reader = {
            media: context.media,
            owner: recordingWindows(material.source, facts, includeCursor),
          };
          readers.set(key, reader);
        }
      }
      const telemetry = await reader.owner.read(time, range, current);
      current.throwIfAborted();
      return telemetry;
    },
    dispose() {
      lifetime.abort();
      for (const { owner } of readers.values()) owner.dispose();
      readers.clear();
    },
  };
}

export type SequenceEvents = ReturnType<typeof createSequenceEvents>;

export function capturedEvents(
  telemetry: Facts['telemetry'],
  duration: number,
  includeCursor = false
) {
  return telemetry ? projectReviewTelemetry(telemetry, duration, includeCursor).markers : [];
}

/** Project each physical archive window once per run, merging duplicate index-boundary records. */
export async function scanSequenceEvents(
  context: SequenceEventContext,
  range: SequenceRange,
  events: SequenceEvents,
  signal: AbortSignal,
  visit: (run: SequenceEventRun, markers: ReviewTelemetryMarker[]) => void,
  includeCursor = false,
  includeExcluded = false
) {
  const sources = new Map(context.sequence.sources.map((source) => [source.id, source]));
  let first: Facts['telemetry'] = null;
  const { runs, excluded } = sequenceEventClock(context.sequence);
  for (const run of includeExcluded ? [...runs, ...excluded] : runs) {
    const window = sourceWindow(run, range);
    if (!window) continue;
    const markers = new Map<string, ReviewTelemetryMarker>();
    const duration = sources.get(run.sourceId)!.duration;
    let start = window.start;
    do {
      const end = Math.min(window.end, start + 30);
      const telemetry = await events.read(
        context,
        run.sourceId,
        (start + end) / 2,
        { start, end },
        includeCursor,
        signal
      );
      signal.throwIfAborted();
      if (!telemetry) break;
      if (
        !first ||
        (!first.cursorTrajectory && telemetry.cursorTrajectory) ||
        (!first.cursorTrack && telemetry.cursorTrack?.captureMode === 'separate')
      )
        first = telemetry;
      for (const marker of capturedEvents(telemetry, duration, includeCursor)) {
        if (marker.end >= window.start && marker.start <= window.end)
          markers.set(JSON.stringify(marker.ref), marker);
      }
      if (!(includeCursor && telemetry.cursorTrajectory) && !telemetry.recordingEvents) break;
      start = end;
    } while (start < window.end);
    if (markers.size) visit(run, [...markers.values()]);
  }
  return first;
}

export async function sequenceHistory(
  context: SequenceEventContext,
  range: SequenceRange,
  signal: AbortSignal,
  includeCursor = false,
  live?: { onMissing(): void }
) {
  const events = createSequenceEvents(live ? 'live' : 'strict');
  const markers: ReviewTelemetryMarker[] = [];
  try {
    const first = await scanSequenceEvents(
      context,
      range,
      events,
      signal,
      (run, items) => {
        for (const item of items) {
          const projected = eventOnTimeline(run, item);
          if (projected) markers.push(projected);
        }
      },
      includeCursor,
      true
    );
    signal.throwIfAborted();
    if (events.incomplete) live?.onMissing();
    return (
      first &&
      attachReviewRecordingWindow(
        { ...first, actionEvents: [], signals: [] },
        {
          projectedCursor: true,
          markers: markers.sort((a, b) => a.start - b.start || a.ref.id.localeCompare(b.ref.id)),
        }
      )
    );
  } finally {
    events.dispose();
  }
}
