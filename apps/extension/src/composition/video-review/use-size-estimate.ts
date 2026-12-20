import { layerContent } from '../../features/video/review/montage/layer-content';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { sequenceHistory } from '../../workflows/video-review/sequence-events';
import { useVideoExportSizeEstimate } from '../../ui/video-export/use-size-estimate';
import { estimateReviewExportSize } from '../../workflows/video-review/estimate-size';
import { resolveReviewAssetBytes } from '../../workflows/video-review/asset-bytes';
import { resolveOverlayComments } from '../../features/video/review/comments';
import { resolveQuickEditEffectiveFeatures } from '../../features/video/review/advanced/effective';
import {
  reviewExportTimeline,
  reviewExportPresentations,
} from '../../workflows/video-review/export-lifecycle';
import { createReviewRecordingRenderSource } from '../../workflows/video-review/recording-render';
import { useState } from 'react';
import type { LoadedReview } from './use-session';
import type {
  ReviewMediaIndex,
  ReviewRenderSettings,
} from '../../workflows/video-review/media-index';

/** Gallery input projection and visibility; the shared hook owns the serial probe lifetime. */
export function useReviewSizeEstimate({
  resource,
  index,
  renderSettings,
  context,
  enabled,
}: {
  resource: LoadedReview;
  index: ReviewMediaIndex | null;
  renderSettings: ReviewRenderSettings;
  context: string;
  enabled: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const state = resource.session.getSnapshot();
  const estimateAdvanced = {
    ui: state.snapshot.workspace.advanced.ui,
    ...state.document.advancedContent,
  };
  const sizeEstimate = useVideoExportSizeEstimate(
    visible &&
      (resource.video || !('url' in resource.file)) &&
      index &&
      enabled &&
      estimateAdvanced.ui.mode === 'advanced' &&
      renderSettings.frameRateMode !== 'adaptive'
      ? JSON.stringify([
          context,
          state.document,
          estimateAdvanced.ui,
          state.snapshot.workspace.effectSnapshots,
          resource.telemetry?.updatedAt,
          renderSettings,
        ])
      : null,
    async (signal) => {
      if (!index) throw new Error('No export source');
      if (resource.video)
        return resource.video.call<Awaited<ReturnType<typeof estimateReviewExportSize>>>({
          kind: 'video-query',
          input: { action: 'estimate', settings: renderSettings },
        });
      return withReviewProbe(
        resource,
        index,
        renderSettings,
        signal,
        estimateReviewExportSize,
        state
      );
    }
  );
  return { ...sizeEstimate, setVisible };
}

/** Share the complete scene, source clocks and asset leases across sparse frame consumers. */
export async function withReviewProbe<T>(
  resource: LoadedReview,
  index: ReviewMediaIndex,
  renderSettings: ReviewRenderSettings,
  signal: AbortSignal,
  render: (input: Parameters<typeof estimateReviewExportSize>[0]) => Promise<T>,
  state = resource.session.getSnapshot()
) {
  if ('url' in resource.file) throw new Error('server-export-required');
  const estimateAdvanced = {
    ui: state.snapshot.workspace.advanced.ui,
    ...state.document.advancedContent,
  };
  const { advanced, fullMap, effectiveEdits } = reviewExportTimeline(
    state.document,
    estimateAdvanced.ui,
    index.duration
  );
  const sequence =
    state.document.sequence && effectiveSequence(state.document.sequence, estimateAdvanced.ui.mode);
  const view = sequence && resource.sequenceMedia?.bind(sequence, signal);
  let recordingHistory: ReturnType<typeof createReviewRecordingRenderSource> | undefined;
  try {
    if (sequence && !view) throw new Error('Missing sequence media.');
    const montage =
      view &&
      sequence &&
      prepareSequenceExecution(
        sequence,
        state.snapshot.workspace.source,
        view,
        layerContent(state.document.advancedContent, advanced.ui),
        state.snapshot.workspace.effectSnapshots,
        advanced.ui
      );
    const context = montage?.layerContext;
    recordingHistory =
      !context && resource.historyProject && resource.telemetry
        ? createReviewRecordingRenderSource({
            project: resource.historyProject,
            telemetry: resource.telemetry,
            source: resource.source,
            advanced,
            edits: effectiveEdits,
          })
        : undefined;
    const telemetry = context
      ? advanced.keyAnimations?.some((style) => style.enabled)
        ? await sequenceHistory(context, { start: 0, end: index.duration }, signal)
        : null
      : resource.telemetry;
    return await render({
      ...(montage ? { montage } : {}),
      file: resource.file,
      index,
      edits: effectiveEdits,
      advanced,
      captionTimeMap: fullMap,
      cursorFacts: { facts: context ? null : resource.telemetry, source: resource.source },
      ...(recordingHistory ? { recordingHistory } : {}),
      ...reviewExportPresentations(
        telemetry,
        advanced,
        index.duration,
        effectiveEdits,
        context?.sequence
      ),
      ...(state.snapshot.workspace.effectSnapshots
        ? { effectSnapshots: state.snapshot.workspace.effectSnapshots }
        : {}),
      comments: resolveQuickEditEffectiveFeatures(estimateAdvanced).overlaysVisible
        ? resolveOverlayComments(state.document)
        : [],
      fragmentOffset: 0,
      renderSettings,
      signal,
      readProjectAsset: async (reference) => {
        signal.throwIfAborted();
        const local = await resource.session.readAnnotationResource(reference, signal);
        signal.throwIfAborted();
        const bytes = local ?? (await resolveReviewAssetBytes(reference));
        signal.throwIfAborted();
        return bytes;
      },
    });
  } finally {
    view?.release();
    recordingHistory?.dispose();
  }
}
