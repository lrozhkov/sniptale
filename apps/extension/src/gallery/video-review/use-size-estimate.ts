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
        return await estimateReviewExportSize({
          file: resource.file,
          index,
          edits: effectiveEdits,
          advanced,
          captionTimeMap: fullMap,
          cursorFacts: { facts: resource.telemetry, source: resource.source },
          ...(recordingHistory ? { recordingHistory } : {}),
          ...reviewExportPresentations(
            resource.telemetry,
            advanced,
            index.duration,
            effectiveEdits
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
        recordingHistory?.dispose();
      }
    }
  );
  return { ...sizeEstimate, setVisible };
}
