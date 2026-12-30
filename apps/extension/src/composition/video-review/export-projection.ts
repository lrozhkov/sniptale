import type { RenderIntent } from '@sniptale/runtime-contracts/video/render-jobs';
import { sequenceOutput, effectiveSequence } from '../../features/video/review/montage/output';
import { includedDocument } from '../../features/video/review/montage/scene-edit';
import {
  reviewOutputPeakDips,
  reviewPeakDipsInRange,
} from '../../workflows/video-review/mix-peaks';
import { buildReviewActionAudioPlan } from '../../features/video/review/action-audio';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { hasQuickEditActionAudio } from '../../features/video/review/advanced/audio-plan';
import { configuredReviewExportPlan } from '../../workflows/video-review/export-configuration';
import { projectReviewRender } from '../../workflows/video-review/render-planner';
import {
  createReviewFragment,
  type ReviewFragmentSelection,
} from '../../features/video/review/fragment';
import type {
  ReviewMediaIndex,
  ReviewRenderSettings,
} from '../../workflows/video-review/media-index';
import { resolveQuickEditEffectiveFeatures } from '../../features/video/review/advanced/effective';
import { reviewEffectiveActionVisibility } from '../../features/video/review/advanced/track-controls';
import { hasUsableRecordedCursorTrack } from '../../features/video/review/advanced/cursor-appearance';
import { reviewExportTimeline } from '../../workflows/video-review/export-lifecycle';
import type { LoadedReview } from './use-session';

export type ExportIndex = ReviewMediaIndex & {
  physical?: ReviewMediaIndex;
  originalId?: string | undefined;
};
type ExportDocument = ReturnType<LoadedReview['session']['getSnapshot']>['document'];
type ExportUi = ReturnType<
  LoadedReview['session']['getSnapshot']
>['snapshot']['workspace']['advanced']['ui'];

/** Both connected and local choices are projections of the editor document, including the selected interval. */
export function reviewExportFacts(
  original: ExportDocument,
  ui: ExportUi,
  telemetry: LoadedReview['telemetry'],
  sourceDuration: number,
  sourceIndex: ExportIndex | null,
  selection?: ReviewFragmentSelection
) {
  const document = !selection && ui.mode === 'advanced' ? includedDocument(original) : original;
  const sequence = document.sequence && effectiveSequence(document.sequence, ui.mode);
  const index =
    document !== original && sourceIndex && sequence
      ? {
          ...sourceIndex,
          duration: sequenceOutput(
            sequence,
            sourceIndex.physical?.boundaries ?? sourceIndex.boundaries,
            document.advancedContent.audio
          ).duration,
        }
      : sourceIndex;
  const duration = index?.duration ?? sourceDuration;
  // Keep the full projected sequence and focus clock for privacy on both sides of a transition.
  const { effectiveEdits, advanced, fullMap, audioMap } = reviewExportTimeline(
    document,
    ui,
    duration
  );
  const source = sequence?.sources.find((item) => item.id === index?.originalId);
  const fragment =
    selection && index
      ? createReviewFragment({
          selection,
          duration: index.duration,
          boundaries: index.boundaries,
          snapToKeyframes:
            ui.mode !== 'advanced' &&
            (!sequence ||
              sequenceOutput(
                sequence,
                index.physical?.boundaries ?? index.boundaries,
                document.advancedContent.audio
              ).native),
          edits: effectiveEdits,
        })
      : null;
  const peakDips = reviewOutputPeakDips(original, ui, !!selection);
  const actionPlan = buildReviewActionAudioPlan({
    markers: projectReviewTelemetry(
      telemetry ?? { actionEvents: [], signals: [], cursorTrack: null },
      duration,
      false,
      advanced.interactionTimeline,
      reviewEffectiveActionVisibility(advanced)
    ).markers,
    settings: advanced.actionAudio ?? [],
    segments: fullMap,
    applied: resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied,
  });
  const actionAudioPresent =
    !!(
      telemetry?.recordingEvents?.totalBlocks &&
      resolveQuickEditEffectiveFeatures(advanced).actionAudioApplied &&
      advanced.actionAudio?.some(
        (setting) => setting.enabled && setting.presetId !== null && setting.volume > 0
      )
    ) ||
    hasQuickEditActionAudio(
      { plan: actionPlan, offset: 0, busGain: 1 },
      fragment?.result ?? { start: 0, end: actionPlan.duration }
    );
  return {
    includeBookends: !selection,
    outputRange: fragment?.result,
    privacyTimeline: fragment ? { duration, edits: effectiveEdits } : undefined,
    recordedCursorAvailable: hasUsableRecordedCursorTrack(telemetry),
    index,
    fragmentOffset: fragment?.result.start ?? 0,
    originalAudioTimelineIndependent: !!(audioMap && index?.audioCodec),
    document: { ...document, edits: [...(fragment ? fragment.edits : effectiveEdits)] },
    advanced,
    actionAudioPresent,
    peakReductionApplied: !!reviewPeakDipsInRange(peakDips, fragment?.result)?.length,
    sequenceFragment: !!fragment && !effectiveEdits.length,
    sequenceCanvasChanged:
      !!sequence &&
      (document !== original ||
        !source ||
        source.width !== index?.width ||
        source.height !== index.height),
    ...(index ? { videoCopyBoundaries: index.physical?.boundaries ?? index.boundaries } : {}),
  };
}

/** Until source inspection finishes, the normal capability reasons remain authoritative. */
export function projectExportChoice(
  facts: ReturnType<typeof reviewExportFacts>,
  renderSettings: ReviewRenderSettings,
  render?: RenderIntent
): ReturnType<typeof projectReviewRender> {
  const { index } = facts;
  if (render && index) return projectReviewRender({ ...facts, index, renderSettings, render });
  return {
    plan: configuredReviewExportPlan({ ...facts, renderSettings }),
    renderSettings,
    budgetTooSmall: false,
  };
}
