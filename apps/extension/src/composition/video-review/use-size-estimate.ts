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
  const recordingHistory =
    resource.historyProject && resource.telemetry
      ? createReviewRecordingRenderSource({
          project: resource.historyProject,
          telemetry: resource.telemetry,
          source: resource.source,
          advanced,
          edits: effectiveEdits,
        })
      : undefined;
  try {
    return await render({
      file: resource.file,
      index,
      edits: effectiveEdits,
      advanced,
      captionTimeMap: fullMap,
      cursorFacts: { facts: resource.telemetry, source: resource.source },
      ...(recordingHistory ? { recordingHistory } : {}),
      ...reviewExportPresentations(resource.telemetry, advanced, index.duration, effectiveEdits),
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
    recordingHistory?.dispose();
  }
}
