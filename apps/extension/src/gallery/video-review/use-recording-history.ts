import type { ReviewInteractionTimeline } from '../../features/video/review/interaction-types';
import { createContext, useEffect, useMemo, useRef, useState } from 'react';
import { createReviewRecordingHistorySource } from '../../workflows/video-review/recording-review';
import {
  attachReviewRecordingWindow,
  projectReviewTelemetry,
  reviewRecordingWindow,
  type ReviewTelemetryMarker,
} from '../../features/video/review/telemetry';
import type { ReviewSelection } from '../../features/video/review/types';
import type { LoadedReview } from './use-session';
import type { ReviewPlaybackPresentationClock } from './playback-presentation-clock';
import {
  cursorTrajectoryProjectCoversTime,
  cursorTrajectoryProjectHasPreparedPosition,
} from '../../features/video/project/cursor-trajectory/project-window';

type Resource = Pick<LoadedReview, 'historyProject' | 'telemetry' | 'source'>;

export interface ReviewPreviewRecordingHistorySource {
  sourceIdentity: string;
  project: NonNullable<LoadedReview['historyProject']>;
  telemetry: NonNullable<LoadedReview['telemetry']>;
  sourceDuration: number;
}

export const ReviewRecordingHistoryContext =
  createContext<ReviewPreviewRecordingHistorySource | null>(null);
type Range = { start: number; end: number };
type Request = { time: number; range?: Range; explicit: boolean; reach: number };
type Prepared = Awaited<ReturnType<ReturnType<typeof createReviewRecordingHistorySource>['read']>>;
type Owner = {
  reader: ReturnType<typeof createReviewRecordingHistorySource>;
  includeCursor: boolean;
  interactionTimeline: ReviewInteractionTimeline | undefined;
  project: Resource['historyProject'];
  telemetry: Resource['telemetry'];
  latest: Request;
  requested: boolean;
  running: boolean;
  failed: boolean;
  disposed: boolean;
};
type View = { owner: Owner | null; prepared?: Prepared; request: Request; failed: boolean };
// Bound both archive IO and the number of decoded records retained by the preview.
const MAX_RETAINED_HISTORY_BLOCKS = 16;
const MAX_RETAINED_HISTORY_BYTES = 512 * 1024;
const MAX_RETAINED_HISTORY_RECORDS = 2048;

function canRetainHistory(telemetry: Resource['telemetry'], includeCursor: boolean) {
  const events = telemetry?.recordingEvents;
  const cursor = includeCursor ? telemetry?.cursorTrajectory : undefined;
  return (
    (events?.finalized === true || cursor?.finalized === true) &&
    (!events || events.finalized) &&
    (!cursor || cursor.finalized) &&
    (events?.totalBlocks ?? 0) + (cursor?.totalBlocks ?? 0) <= MAX_RETAINED_HISTORY_BLOCKS &&
    (events?.totalBytes ?? 0) + (cursor?.totalBytes ?? 0) <= MAX_RETAINED_HISTORY_BYTES &&
    (events?.totalRecords ?? 0) + (cursor?.totalRecords ?? 0) <= MAX_RETAINED_HISTORY_RECORDS
  );
}

function previewHistoryRange(time: number, reach: number, duration: number, retain: boolean) {
  if (retain) return { start: 0, end: duration };
  // Bounded lookahead absorbs archive latency instead of chasing each moving frame.
  const radius = reach + Math.max(2, reach * 2);
  return { start: Math.max(0, time - radius), end: Math.min(duration, time + radius) };
}

function covers(view: View | null, owner: Owner, request: Request): boolean {
  if (
    view?.owner !== owner ||
    !view.prepared ||
    !owner.reader.covers(view.prepared.project, request.time)
  )
    return false;
  if (
    request.explicit &&
    request.range &&
    (!view.request.range ||
      view.request.range.start > request.range.start ||
      view.request.range.end < request.range.end)
  )
    return false;
  const range = view.request.range;
  if (range?.start === 0 && range.end >= owner.project!.duration) return true;
  if (view.request.reach < request.reach) return false;
  if (request.explicit) return true;
  return (
    !!range &&
    range.start <= Math.max(0, request.time - request.reach) &&
    range.end >= Math.min(owner.project!.duration, request.time + request.reach)
  );
}

/** Refresh before the proved window runs out; the current view remains usable during prefetch. */
function needsPrefetch(view: View | null, owner: Owner, request: Request): boolean {
  if (request.explicit || !view?.request.range) return false;
  const reserve = Math.max(1, request.reach);
  return (
    view.request.range.start > Math.max(0, request.time - request.reach - reserve) ||
    view.request.range.end <
      Math.min(owner.project!.duration, request.time + request.reach + reserve)
  );
}
/** Each preview or viewport owns one active read and one latest request. */
export function useReviewRecordingHistory(
  resource: Resource,
  time: number,
  selection: ReviewSelection,
  options: {
    range?: Range;
    includeCursor?: boolean;
    reach?: number;
    interactionTimeline?: ReviewInteractionTimeline | undefined;
    clock?: ReviewPlaybackPresentationClock | undefined;
  } = {}
) {
  const clock = options.range ? undefined : options.clock;
  const sampleTime = clock ? Math.max(0, Math.min(resource.source.duration, clock.read())) : time;
  const includeCursor = options.includeCursor !== false;
  const interactionTimeline = options.interactionTimeline;
  const reach = Math.max(1, options.reach ?? 1);
  const retainHistory = !!clock && canRetainHistory(resource.telemetry, includeCursor);
  const range =
    options.range ??
    previewHistoryRange(sampleTime, reach, resource.source.duration, retainHistory);
  const explicit = options.range !== undefined;
  const rangeStart = range?.start;
  const rangeEnd = range?.end;
  const request = useMemo<Request>(
    () => ({
      time: sampleTime,
      ...(rangeStart !== undefined && rangeEnd !== undefined
        ? { range: { start: rangeStart, end: rangeEnd } }
        : {}),
      explicit,
      reach,
    }),
    [sampleTime, rangeStart, rangeEnd, explicit, reach]
  );
  const [current, setCurrent] = useState<Owner | null>(null);
  const owner =
    current &&
    current.project === resource.historyProject &&
    current.telemetry === resource.telemetry &&
    current.includeCursor === includeCursor &&
    current.interactionTimeline === interactionTimeline
      ? current
      : null;
  useEffect(() => {
    if (!resource.historyProject || !resource.telemetry) {
      setCurrent(null);
      return;
    }
    const next: Owner = {
      includeCursor,
      interactionTimeline,
      reader: createReviewRecordingHistorySource(
        resource.historyProject,
        resource.telemetry,
        undefined,
        { includeCursor, interactionTimeline }
      ),
      project: resource.historyProject,
      telemetry: resource.telemetry,
      latest: { time: 0, explicit: false, reach: 1 },
      requested: false,
      running: false,
      failed: false,
      disposed: false,
    };
    setCurrent(next);
    return () => {
      next.disposed = true;
      next.reader.dispose();
    };
  }, [resource.historyProject, resource.telemetry, includeCursor, interactionTimeline]);
  const [view, setView] = useState<View | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [retryGeneration, setRetryGeneration] = useState(0);
  useEffect(() => {
    if (!owner || owner.disposed || owner.failed) return;
    const publish = (next: View) => {
      viewRef.current = next;
      setView(next);
    };
    const load = async () => {
      try {
        while (owner.requested && !owner.disposed) {
          owner.requested = false;
          const active = owner.latest;
          const prepared = active.range
            ? await owner.reader.read(active.time, active.range)
            : await owner.reader.read(active.time);
          if (owner.disposed) return;
          const candidate: View = { owner, prepared, request: active, failed: false };
          if (covers(candidate, owner, owner.latest)) {
            owner.requested = false;
            publish(candidate);
          } else owner.requested = true;
        }
      } catch {
        if (!owner.disposed) {
          owner.failed = true;
          publish({ owner, request: owner.latest, failed: true });
        }
      } finally {
        owner.running = false;
      }
    };
    const update = () => {
      if (owner.disposed || owner.failed) return;
      const time = clock
        ? Math.max(0, Math.min(resource.source.duration, clock.read()))
        : request.time;
      const next: Request = clock
        ? {
            time,
            explicit: false,
            reach: request.reach,
            range: previewHistoryRange(
              time,
              request.reach,
              resource.source.duration,
              retainHistory
            ),
          }
        : request;
      const previous = viewRef.current;
      const wasCovered = covers(previous, owner, owner.latest);
      owner.latest = next;
      const covered = covers(previous, owner, next);
      // Clock samples stay outside React until the usable archive window changes.
      if (previous && wasCovered !== covered) publish({ ...previous });
      if (covered && !needsPrefetch(previous, owner, next)) return;
      owner.requested = true;
      if (owner.running) return;
      owner.running = true;
      void load();
    };
    update();
    return clock?.subscribe(() => {
      if (clock.read() !== owner.latest.time) update();
    });
  }, [owner, request, retryGeneration, view, clock, resource.source.duration, retainHistory]);
  const prepared = owner && covers(view, owner, request) ? view?.prepared : undefined;
  // Retain known gaps for camera holds; adjacent facts still require a proved native position.
  const retainedCursor =
    owner &&
    !prepared &&
    !owner.failed &&
    includeCursor &&
    resource.telemetry?.cursorTrajectory &&
    view?.owner === owner &&
    view.prepared &&
    (cursorTrajectoryProjectCoversTime(view.prepared.project, request.time) ||
      cursorTrajectoryProjectHasPreparedPosition(view.prepared.project, request.time))
      ? view.prepared.telemetry
      : undefined;
  const pinned = useRef<{ owner: Owner; marker: ReviewTelemetryMarker } | null>(null);
  const telemetry = useMemo(() => {
    const base = resource.telemetry;
    if (!owner || !base) return base;
    const facts = prepared?.telemetry ?? {
      ...base,
      ...(base.recordingEvents
        ? {
            actionEvents: [],
            signals: base.signals.filter((signal) => signal.kind === 'static-frame'),
          }
        : {}),
      ...(retainedCursor
        ? { cursorTrack: retainedCursor.cursorTrack }
        : !includeCursor
          ? { cursorTrack: null }
          : base.cursorTrajectory && base.cursorTrack
            ? { cursorTrack: { ...base.cursorTrack, samples: [] } }
            : {}),
    };
    const selected = selection.kind === 'telemetry' ? selection.ref : null;
    const window = reviewRecordingWindow(facts);
    const cursorEndSeconds = reviewRecordingWindow(retainedCursor ?? null)?.cursorEndSeconds;
    const markers =
      window?.markers ?? projectReviewTelemetry(facts, resource.source.duration).markers;
    const same = (marker: ReviewTelemetryMarker) =>
      selected && marker.ref.kind === selected.kind && marker.ref.id === selected.id;
    const visible = selected && markers.find(same);
    const match =
      visible ||
      (view?.owner === owner &&
        view.prepared &&
        reviewRecordingWindow(view.prepared.telemetry)?.markers.find(same));
    if (match) pinned.current = { owner, marker: match };
    const pin = pinned.current;
    if (
      !selected ||
      pin?.owner !== owner ||
      pin.marker.ref.kind !== selected.kind ||
      pin.marker.ref.id !== selected.id
    )
      pinned.current = null;
    const keep = pinned.current?.marker;
    return attachReviewRecordingWindow(facts, {
      ...window,
      ...(cursorEndSeconds === undefined ? {} : { cursorEndSeconds }),
      markers: keep && !visible ? [...markers, keep] : markers,
    });
  }, [
    resource.telemetry,
    resource.source.duration,
    owner,
    prepared,
    selection,
    view,
    includeCursor,
    retainedCursor,
  ]);
  return {
    telemetry,
    // Keep camera facts on the admitted prepared window while public telemetry drops unproved events.
    cameraTelemetry: prepared?.telemetry ?? retainedCursor ?? telemetry,
    pending: !!owner && !prepared && !owner.failed,
    initialLoading: !!owner && !owner.failed && !(view?.owner === owner && view.prepared),
    failed: !!owner && view?.owner === owner && view.failed,
    incomplete: !!(
      (resource.telemetry?.cursorTrajectory &&
        resource.telemetry.cursorTrajectory.state !== 'complete') ||
      (resource.telemetry?.recordingEvents &&
        resource.telemetry.recordingEvents.state !== 'complete')
    ),
    retry() {
      if (owner) {
        owner.failed = false;
        setRetryGeneration((value) => value + 1);
      }
    },
  };
}
