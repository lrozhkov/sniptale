import {
  hasCameraSplitScreenTransform,
  isCameraSplitActive,
  type CameraScreenPanel,
} from '../../features/video/project/camera/split';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  quickEditWebcamScreenPlacementAt,
  type QuickEditWebcam,
} from '../../features/video/review/advanced/webcam';
import {
  presentationMainColor,
  presentationMainColorOpacity,
  type PresentationSequencePlan,
} from '../../features/video/review/presentation-sequence';

export function reviewSplitScreenAt(
  webcam: QuickEditWebcam | undefined,
  sourceTime: number,
  hasCamera: boolean,
  resultTime = sourceTime
): CameraScreenPanel | null {
  return webcam && hasCamera
    ? quickEditWebcamScreenPlacementAt(webcam, sourceTime, resultTime)
    : null;
}

export function reviewSplitRasterAt(
  webcam: QuickEditWebcam | undefined,
  sourceTime: number,
  hasCamera: boolean,
  backing: { width: number; height: number },
  resultTime = sourceTime
) {
  const screen = reviewSplitScreenAt(webcam, sourceTime, hasCamera, resultTime);
  return hasCameraSplitScreenTransform(screen) ? backing : null;
}

type CameraStyle = Pick<QuickEditWebcam, 'appearance' | 'mirrored' | 'shadow' | 'shadowDirection'>;

export function reviewSplitCameraStyle(
  webcam: QuickEditWebcam,
  screen: CameraScreenPanel | null
): QuickEditWebcam;
export function reviewSplitCameraStyle(
  webcam: CameraStyle,
  screen: CameraScreenPanel | null
): CameraStyle;
export function reviewSplitCameraStyle(
  webcam: CameraStyle,
  screen: CameraScreenPanel | null
): CameraStyle {
  if (!isCameraSplitActive(screen)) return webcam;
  return {
    ...webcam,
    appearance: { ...webcam.appearance, shape: 'rounded', roundness: 0 },
    shadow: { intensity: 0, color: '#000000' },
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<void> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/** Compose the foreground raster into its screen pane over the stationary background. */
export function paintReviewCameraSplitScreen(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  backing: { width: number; height: number },
  screen: CameraScreenPanel | null,
  resources: RenderResources,
  paintBackground?: (target: CanvasRenderingContext2D) => void
): void;
export function paintReviewCameraSplitScreen(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  backing: { width: number; height: number },
  screen: CameraScreenPanel | null,
  resources: RenderResources,
  paintBackground: (target: CanvasRenderingContext2D) => Promise<void>
): Promise<void>;
export function paintReviewCameraSplitScreen(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  backing: { width: number; height: number },
  screen: CameraScreenPanel | null,
  resources: RenderResources,
  paintBackground?: (target: CanvasRenderingContext2D) => void | Promise<void>
): void | Promise<void>;
export function paintReviewCameraSplitScreen(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  backing: { width: number; height: number },
  screen: CameraScreenPanel | null,
  resources: RenderResources,
  paintBackground?: (target: CanvasRenderingContext2D) => void | Promise<void>
): void | Promise<void> {
  if (!hasCameraSplitScreenTransform(screen)) return;
  const scratch = resources.canvas('camera-split-source', backing);
  const finish = () => {
    try {
      context.save();
      try {
        context.setTransform?.(1, 0, 0, 1, 0, 0);
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1;
        if (screen.clip) {
          context.beginPath();
          context.rect(
            screen.clip.x * canvas.width,
            screen.clip.y * canvas.height,
            screen.clip.width * canvas.width,
            screen.clip.height * canvas.height
          );
          context.clip();
        }
        context.drawImage(
          scratch.canvas,
          screen.x * canvas.width,
          screen.y * canvas.height,
          screen.width * canvas.width,
          screen.height * canvas.height
        );
      } finally {
        context.restore();
      }
    } finally {
      scratch.release();
    }
  };
  let backgroundPending: PromiseLike<void> | null = null;
  try {
    scratch.context.clearRect?.(0, 0, scratch.canvas.width, scratch.canvas.height);
    scratch.context.drawImage(canvas, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (paintBackground) {
      context.save();
      try {
        context.setTransform?.(1, 0, 0, 1, 0, 0);
        context.globalCompositeOperation = 'source-over';
        context.globalAlpha = 1;
        const result: unknown = paintBackground(context);
        if (isPromiseLike(result)) backgroundPending = result;
      } catch (error) {
        context.restore();
        throw error;
      }
      if (!backgroundPending) context.restore();
    }
  } catch (error) {
    scratch.release();
    throw error;
  }
  if (backgroundPending) {
    return Promise.resolve(backgroundPending).then(
      () => {
        context.restore();
        finish();
      },
      (error: unknown) => {
        context.restore();
        scratch.release();
        throw error;
      }
    );
  }
  finish();
}

/** Final backing-space fill, outside camera, watermark and transition transforms. */
export function paintPreviewOuterFade(
  context: CanvasRenderingContext2D,
  backing: { width: number; height: number },
  plan: PresentationSequencePlan | undefined,
  resultTime: number
): void {
  if (!plan) return;
  context.save();
  try {
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = presentationMainColorOpacity(plan, resultTime);
    context.fillStyle = presentationMainColor(plan, resultTime);
    context.fillRect(0, 0, backing.width, backing.height);
  } finally {
    context.restore();
  }
}
