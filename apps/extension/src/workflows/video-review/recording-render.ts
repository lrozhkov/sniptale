import type { RecordingTelemetryEntry } from '../../composition/persistence/recordings/contracts';
import type { VideoProject } from '../../features/video/project/types';
import type { ReviewEdit, ReviewSource } from '../../features/video/review/types';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import {
  resolveQuickEditEffectiveState,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
import { resolveReviewCameraConflicts } from '../../features/video/review/advanced/scene';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { scheduleReviewClicks } from '../../features/video/review/click-animation';
import { scheduleReviewKeys } from '../../features/video/review/key-animation';
import {
  canRetainReviewPreviewHistory,
  createReviewRecordingHistorySource,
  reviewPreviewHistoryRange,
} from './recording-review';
import { QuickEditExportUnavailable } from './export-unavailable';

/** One frame job retains two source windows, including independently prepared transition endpoints. */
export function createReviewRecordingRenderSource(
  args: {
    project: VideoProject;
    telemetry: RecordingTelemetryEntry;
    source: ReviewSource;
    advanced: QuickEditAdvancedState;
    edits: readonly ReviewEdit[];
    /** Interactive sampling uses the same bounded archive coverage as mounted playback. */
    previewRetention?: boolean;
  },
  dependencies = { createReader: createReviewRecordingHistorySource }
) {
  const advanced = structuredClone(args.advanced);
  const source = structuredClone(args.source);
  const segments = buildReviewTimeMap(source.duration, args.edits);
  const applied = resolveQuickEditEffectiveFeatures(advanced).actionsApplied;
  const effectiveActions = reviewEffectiveActionVisibility(advanced);
  const settings = [...(advanced.keyAnimations ?? []), ...(advanced.clickAnimations ?? [])];
  const reach =
    Math.max(
      1,
      ...settings.map((style) => Math.max(style.before, style.after) + Math.abs(style.offset))
    ) * Math.max(1, ...segments.map((segment) => segment.rate));
  const reader = dependencies.createReader(args.project, args.telemetry, undefined, {
    interactionTimeline: advanced.interactionTimeline,
  });
  type Prepared = Awaited<ReturnType<typeof reader.read>>;
  const retainHistory =
    args.previewRetention && canRetainReviewPreviewHistory(args.telemetry, true);
  const derive = (prepared: Prepared) => {
    const telemetry = prepared.telemetry;
    const effective = resolveQuickEditEffectiveState(advanced, { facts: telemetry, source });
    const markers = projectReviewTelemetry(
      telemetry,
      source.duration,
      false,
      advanced.interactionTimeline,
      effectiveActions
    ).markers;
    return {
      telemetry,
      effective,
      keyCues: scheduleReviewKeys(markers, applied ? (advanced.keyAnimations ?? []) : [], segments),
      clickCues: scheduleReviewClicks(
        markers,
        applied ? (advanced.clickAnimations ?? []) : [],
        segments
      ),
    };
  };
  const views: {
    center: number;
    range: { start: number; end: number };
    prepared: Prepared;
    derived: ReturnType<typeof derive>;
  }[] = [];
  let reading = false;
  let disposed = false;
  return {
    async read(
      sourceTime: number,
      resultTime: number,
      output: { width: number; height: number; frameDuration: number },
      signal?: AbortSignal
    ) {
      if (disposed) throw new Error('Recording render history source is disposed.');
      if (!Number.isFinite(output.frameDuration) || output.frameDuration <= 0)
        throw new Error('Recording render frame duration is invalid.');
      if (reading) throw new Error('Recording render history read is already active.');
      reading = true;
      try {
        signal?.throwIfAborted();
        const requested = {
          start: Math.max(0, sourceTime - reach),
          end: Math.min(source.duration, sourceTime + reach),
        };
        let view = views.find(
          (view) =>
            (args.previewRetention
              ? view.range.start <= requested.start && view.range.end >= requested.end
              : Math.abs(view.center - sourceTime) <= 0.5) &&
            reader.covers(view.prepared.project, sourceTime)
        );
        if (!view) {
          const range = args.previewRetention
            ? reviewPreviewHistoryRange(sourceTime, reach, source.duration, retainHistory === true)
            : requested;
          const prepared = await reader.read(sourceTime, range, signal);
          signal?.throwIfAborted();
          if (disposed) throw new Error('Recording render history source is disposed.');
          view = { center: sourceTime, range, prepared, derived: derive(prepared) };
          views.unshift(view);
          if (views.length > 2) views.pop();
        }
        const { effective } = view.derived;
        const conflicts = resolveReviewCameraConflicts(
          effective.zoomRegions,
          {
            source,
            background: effective.background,
            canvas: effective.canvas,
            windowHeader: effective.windowHeader,
            output,
          },
          {
            start: resultTime,
            end: Math.min(
              segments.at(-1)?.resultEnd ?? resultTime,
              resultTime + output.frameDuration
            ),
          }
        );
        if (conflicts.length)
          throw new QuickEditExportUnavailable(['camera-follow'], [], conflicts);
        return view.derived;
      } finally {
        reading = false;
      }
    },
    dispose() {
      disposed = true;
      views.length = 0;
      reader.dispose();
    },
  };
}
export type ReviewRecordingRenderSource = ReturnType<typeof createReviewRecordingRenderSource>;

const CURSOR_WINDOW_RADIUS_SECONDS = 2;
const CURSOR_WINDOW_MARGIN_SECONDS = 1;

/** Bounded two-window archive cursor reader for preview transition endpoints. */
export function createReviewRecordedCursorHistoryCache(
  args: {
    project: VideoProject;
    telemetry: RecordingTelemetryEntry;
    sourceDuration: number;
  },
  dependencies = { createReader: createReviewRecordingHistorySource }
) {
  const reader = dependencies.createReader(args.project, args.telemetry);
  type Prepared = Awaited<ReturnType<typeof reader.read>>;
  const views: { validStart: number; validEnd: number; prepared: Prepared }[] = [];
  let queue: Promise<void> = Promise.resolve();
  let disposed = false;
  const findCached = (time: number): Prepared | undefined => {
    const index = views.findIndex(
      (view) =>
        time >= view.validStart &&
        time <= view.validEnd &&
        reader.covers(view.prepared.project, time)
    );
    if (index < 0) return undefined;
    const [hit] = views.splice(index, 1);
    views.unshift(hit!);
    return hit!.prepared;
  };
  return {
    async read(sourceTime: number, signal?: AbortSignal): Promise<RecordingTelemetryEntry | null> {
      if (disposed || !Number.isFinite(sourceTime)) return null;
      signal?.throwIfAborted();
      const time = Math.max(0, Math.min(args.sourceDuration, sourceTime));
      const immediate = findCached(time);
      if (immediate) return immediate.telemetry;
      let releaseQueue!: () => void;
      const predecessor = queue;
      queue = new Promise<void>((resolve) => {
        releaseQueue = resolve;
      });
      try {
        await predecessor;
        signal?.throwIfAborted();
        if (disposed) return null;
        const cached = findCached(time);
        if (cached) return cached.telemetry;
        const range = {
          start: Math.max(0, time - CURSOR_WINDOW_RADIUS_SECONDS),
          end: Math.min(args.sourceDuration, time + CURSOR_WINDOW_RADIUS_SECONDS),
        };
        const prepared = await reader.read(time, range, signal);
        signal?.throwIfAborted();
        if (disposed) return null;
        views.unshift({
          validStart: Math.max(0, time - CURSOR_WINDOW_MARGIN_SECONDS),
          validEnd: Math.min(args.sourceDuration, time + CURSOR_WINDOW_MARGIN_SECONDS),
          prepared,
        });
        if (views.length > 2) views.pop();
        return prepared.telemetry;
      } finally {
        releaseQueue();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      views.length = 0;
      reader.dispose();
    },
  };
}
