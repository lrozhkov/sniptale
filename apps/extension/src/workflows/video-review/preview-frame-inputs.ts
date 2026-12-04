import type { reviewCutTransitionAt } from '../../features/video/review/cuts';
import {
  quickEditWebcamFrameAt,
  type QuickEditWebcam,
} from '../../features/video/review/advanced/webcam';
import { supportsPreparedReviewCutSide } from './cut-transition-frames';
import type { PreviewScene } from './preview-scene';
import { hasReviewPreviewSourceFilters } from './preview-source-style';

export type ReviewPreviewCameraSample = NonNullable<ReturnType<typeof quickEditWebcamFrameAt>>;

type CameraInput =
  | { readonly kind: 'metadata'; readonly assetId: string }
  | {
      readonly kind: 'sample';
      readonly assetId: string;
      readonly sample: ReviewPreviewCameraSample;
    };

export interface ReviewPreviewFrameInputs {
  readonly sourceTime: number;
  readonly resultTime: number;
  readonly camera: CameraInput | null;
  readonly transition: ReturnType<typeof reviewCutTransitionAt>;
}

/** Declare the exact media inputs to the composition before any decoder can advance. */
export function planReviewPreviewFrameInputs(
  sourceTime: number,
  resultTime: number,
  webcam: { settings: QuickEditWebcam; duration: number | undefined } | undefined,
  transition: ReviewPreviewFrameInputs['transition']
): ReviewPreviewFrameInputs {
  let camera: CameraInput | null = null;
  if (webcam?.settings.enabled) {
    const { settings, duration } = webcam;
    if (duration === undefined) camera = { kind: 'metadata', assetId: settings.assetId };
    else {
      const sample = quickEditWebcamFrameAt(settings, sourceTime, duration, resultTime);
      if (sample)
        camera = {
          kind: 'sample',
          assetId: settings.assetId,
          sample: {
            time: sample.time,
            placement: { ...sample.placement },
            ...(sample.crop ? { crop: { ...sample.crop } } : {}),
          },
        };
    }
  }
  return { sourceTime, resultTime, camera, transition };
}

/** Fixed endpoint preparation can use the accepted samples without another source pass. */
export function canPrepareReviewFrameJoin(inputs: ReviewPreviewFrameInputs, scene: PreviewScene) {
  return (
    inputs.transition !== null &&
    !inputs.camera &&
    !scene.webcam?.enabled &&
    supportsPreparedReviewCutSide(inputs.transition.plan, scene) &&
    !hasReviewPreviewSourceFilters(scene)
  );
}
