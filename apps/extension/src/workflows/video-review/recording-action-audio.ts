import type { ReviewTelemetryMarker } from '../../features/video/review/telemetry-types';
import { readReviewInteractionArchiveMarkers } from './recording-review';
import {
  resolveReviewInteractions,
  reviewInteractionWorkFitsSegments,
} from '../../features/video/review/interaction-timeline';
import type { ReviewInteractionTimeline } from '../../features/video/review/interaction-types';
import { buildReviewTimeMap, type ReviewTimeSegment } from '../../features/video/review/timeline';
import { planReviewProjectConversion } from '../../features/video/review/project-conversion';
import {
  createQuickEditAdvancedState,
  createQuickEditAdvancedContent,
} from '../../features/video/review/advanced/defaults';
import type { ReviewSource, ReviewEdit } from '../../features/video/review/types';
import type { ReviewActionAudioSetting } from '../../features/video/review/advanced/action-audio';
import { ACTION_SOUND_CATALOG } from '../../features/video/review/action-audio-catalog';
import {
  buildReviewActionAudioPlan,
  createReviewActionAudioAdmission,
  iterateReviewActionAudioCues,
  type ReviewActionAudioPlan,
} from '../../features/video/review/action-audio';
import {
  buildProjectActionAudioPlan,
  projectActionFeedbackMarkers,
} from '../../features/video/review/project-action-audio';
import { getVideoProjectActionPresentation } from '../../features/video/project/action-presentation';
import { recordingEventProjectSources } from '../../features/video/project/recording-events/project-facts';
import type { VideoProject } from '../../features/video/project/types';
import { createRecordingEventsRenderer } from './recording-events';

type Admission = ReturnType<ReturnType<typeof createReviewActionAudioAdmission>['finish']> & {
  firstCueTime: number | null;
};
const SCAN_WINDOW_SECONDS = 30;
export const SAMPLE_TAIL_SECONDS = Math.max(
  ...Object.values(ACTION_SOUND_CATALOG).map((sample) => sample.durationFrames / 44100)
);

/** A job owns stable global admission and bounded event readers for later cue windows. */
export function createRecordingProjectActionAudioSource(
  project: VideoProject,
  dependencies = { createRenderer: createRecordingEventsRenderer },
  reviewProjection?: {
    sourceProject: VideoProject;
    segments: readonly ReviewTimeSegment[];
    interactionTimeline?: ReviewInteractionTimeline | undefined;
    interactionEnabled?: { keyboard?: boolean; mouse?: boolean; actions?: boolean } | undefined;
  }
) {
  project = structuredClone(project);
  reviewProjection = reviewProjection ? structuredClone(reviewProjection) : undefined;
  if (
    reviewProjection &&
    !reviewInteractionWorkFitsSegments(
      reviewProjection.interactionTimeline,
      reviewProjection.segments
    )
  )
    throw new Error('Recording action audio interaction projection exceeds budget.');
  const generations = new Map<string, string>();
  const plan = async (
    owner: ReturnType<typeof createRecordingEventsRenderer>,
    range: { start: number; end: number },
    signal: AbortSignal
  ): Promise<ReviewActionAudioPlan> => {
    signal.throwIfAborted();
    const prepared = await owner.prepare(
      project,
      { start: Math.max(0, range.start - SAMPLE_TAIL_SECONDS), end: range.end },
      signal
    );
    signal.throwIfAborted();
    const relocated: {
      markers: ReviewTelemetryMarker[];
      sources: ReturnType<typeof recordingEventProjectSources>;
    } = { markers: [], sources: [...recordingEventProjectSources(prepared)] };
    if (reviewProjection) {
      for (const segment of reviewProjection.segments) {
        if (
          segment.kind === 'cut' ||
          segment.resultEnd < range.start ||
          segment.resultStart > range.end
        )
          continue;
        const sourceTime = (value: number) =>
          segment.sourceStart + (value - segment.resultStart) * segment.rate;
        const extra = await readReviewInteractionArchiveMarkers(
          reviewProjection.sourceProject,
          owner,
          reviewProjection.interactionTimeline,
          {
            start: sourceTime(Math.max(segment.resultStart, range.start - SAMPLE_TAIL_SECONDS)),
            end: sourceTime(Math.min(segment.resultEnd, range.end)),
          },
          signal
        );
        relocated.markers.push(...extra.markers);
        relocated.sources.push(...extra.sources);
      }
    }
    for (const source of relocated.sources) {
      const key = JSON.stringify([source.recordingId, source.eventStreamId]);
      const previous = generations.get(key);
      if (previous !== undefined && previous !== source.writerGeneration)
        throw new Error('Recording action audio source changed.');
      generations.set(key, source.writerGeneration);
    }
    const projection = reviewProjection;
    if (!projection) return buildProjectActionAudioPlan(prepared);
    if (!getVideoProjectActionPresentation(prepared).enabled)
      return { duration: prepared.duration, descriptors: [] };
    const descriptors: ReviewActionAudioPlan['descriptors'][number][] = [];
    for (const group of prepared.actionFeedback ?? []) {
      const facts = projectActionFeedbackMarkers(prepared, group, false);
      const markers = new Map(
        [...facts, ...relocated.markers].map((marker) => [JSON.stringify(marker.ref), marker])
      );
      const resolved = resolveReviewInteractions(
        [...markers.values()],
        projection.interactionTimeline,
        projection.interactionEnabled
      );
      const groupPlan = buildReviewActionAudioPlan({
        markers: resolved,
        settings: group.settings,
        segments: projection.segments,
        applied: true,
      });
      for (const descriptor of groupPlan.descriptors)
        descriptors.push({
          ...descriptor,
          id: JSON.stringify([group.recordingId, group.sourceInstanceId, descriptor.id]),
        });
    }
    return { duration: prepared.duration, descriptors };
  };
  return createWindowedActionAudioSource(project.duration, dependencies.createRenderer, plan, () =>
    generations.clear()
  );
}

/** Separate playback from admission. Both use the same event windows and tail policy. */
export function createWindowedActionAudioSource<Reader extends { clear(): void }>(
  duration: number,
  createReader: () => Reader,
  plan: (
    reader: Reader,
    range: { start: number; end: number },
    signal: AbortSignal
  ) => Promise<ReviewActionAudioPlan>,
  release?: () => void
) {
  const lifetime = new AbortController();
  const renderer = createReader();
  let admission: Promise<Admission> | null = null;
  let scan: Reader | null = null;
  let reading = false;
  const scopedSignal = (signal?: AbortSignal) =>
    signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  return {
    duration,
    admit(signal?: AbortSignal): Promise<Admission> {
      const active = scopedSignal(signal);
      active.throwIfAborted();
      if (admission) return admission;
      const owner = createReader();
      scan = owner;
      const pending = (async () => {
        const state = createReviewActionAudioAdmission();
        let firstCueTime: number | null = null;
        try {
          for (let start = 0; start < duration; start += SCAN_WINDOW_SECONDS) {
            const range = { start, end: Math.min(duration, start + SCAN_WINDOW_SECONDS) };
            const prepared = await plan(owner, range, active);
            for (const batch of iterateReviewActionAudioCues(prepared, range)) {
              active.throwIfAborted();
              // A tail can overlap the next scan window. Its original onset enters admission once.
              const onsets = batch.filter(
                (cue) => cue.start >= range.start && cue.start < range.end
              );
              for (const cue of onsets)
                firstCueTime = Math.min(firstCueTime ?? cue.start, cue.start);
              state.append(onsets);
            }
            active.throwIfAborted();
          }
          return { ...state.finish(), firstCueTime };
        } finally {
          owner.clear();
          if (scan === owner) scan = null;
        }
      })();
      admission = pending;
      void pending.catch(() => {
        if (admission === pending) admission = null;
      });
      return pending;
    },
    async readWindow(
      range: { start: number; end: number },
      signal?: AbortSignal
    ): Promise<ReviewActionAudioPlan> {
      if (reading) throw new Error('Recording action audio window read is already active.');
      reading = true;
      try {
        return await plan(renderer, range, scopedSignal(signal));
      } finally {
        reading = false;
      }
    },
    dispose() {
      lifetime.abort();
      renderer.clear();
      scan?.clear();
      scan = null;
      release?.();
    },
  };
}

export type RecordingProjectActionAudioSource = ReturnType<
  typeof createRecordingProjectActionAudioSource
>;

/** Cuts, speed and sound settings use the same pure conversion as project promotion. */
export function createReviewRecordingActionAudioSource(
  args: {
    project: VideoProject;
    source: ReviewSource;
    edits: readonly ReviewEdit[];
    settings: readonly ReviewActionAudioSetting[];
    applied: boolean;
    interactionTimeline?: ReviewInteractionTimeline | undefined;
    interactionEnabled?: { keyboard?: boolean; mouse?: boolean; actions?: boolean } | undefined;
  },
  dependencies = { createRenderer: createRecordingEventsRenderer }
) {
  if (
    !args.applied ||
    !args.settings.some(
      (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
    ) ||
    !args.project.actionFeedback?.some((group) => group.events && group.events.totalBlocks > 0)
  )
    return null;
  const segments = buildReviewTimeMap(args.source.duration, args.edits);
  if (!reviewInteractionWorkFitsSegments(args.interactionTimeline, segments))
    throw new Error('Recording action audio interaction projection exceeds budget.');
  const result = planReviewProjectConversion({
    seed: args.project,
    source: args.source,
    name: args.project.name,
    document: {
      annotations: [],
      canvasComments: [],
      edits: structuredClone(
        args.edits.flatMap((edit): ReviewEdit[] => {
          if (edit.kind === 'transition') return [];
          if (edit.kind !== 'cut' || edit.transition?.scope !== 'video') return [edit];
          const { transition: _visual, ...cut } = edit;
          return [cut];
        })
      ),
      advancedContent: {
        ...createQuickEditAdvancedContent(),
        actionsEnabled: true,
        actionAudio: structuredClone([...args.settings]),
      },
    },
    ui: { ...createQuickEditAdvancedState().ui, mode: 'advanced' },
  });
  if (result.status !== 'prepared')
    throw new Error('Recording action audio conversion failed.', { cause: result.issues });
  return createRecordingProjectActionAudioSource(result.project, dependencies, {
    sourceProject: args.project,
    segments,
    interactionTimeline: args.interactionTimeline,
    interactionEnabled: args.interactionEnabled,
  });
}
