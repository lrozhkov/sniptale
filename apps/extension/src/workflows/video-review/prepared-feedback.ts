import {
  drawKeystroke,
  keystrokePose,
  measureKeystroke,
} from '../../features/video/composition/draw/effects/keystrokes';
import type { GpuPreviewLayer } from '../../features/video/composition/canvas/gpu-preview';
import { REVIEW_KEY_VIEWPORT_WIDTH } from '../../features/video/project/action-feedback/key-animation';
import type { ReviewKeyCue } from '../../features/video/review/key-animation';
import type { ReviewClickFrame } from '../../features/video/review/click-animation';
import { overlayPulsePhase, type CanvasCommentExport } from '../../features/video/review/comments';
import { drawReviewComment, drawReviewCommentPulse, measureReviewComment } from './render-comments';
import type { ReviewGpuRasterPrimitives } from './preview-render-resources';

type Rect = GpuPreviewLayer['rect'];
type Size = Pick<Rect, 'width' | 'height'>;
type Paint = (context: CanvasRenderingContext2D) => void;
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

/** Retain the canonical pixel grid and its transparent edge when cutting out artwork. */
export function preparedArtworkBounds(
  output: Size,
  left: number,
  top: number,
  right: number,
  bottom: number
): Rect | null {
  const x = Math.max(0, Math.floor(left) - 2),
    y = Math.max(0, Math.floor(top) - 2);
  const width = Math.min(output.width, Math.ceil(right) + 2) - x;
  const height = Math.min(output.height, Math.ceil(bottom) + 2) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Paths and gesture areas retain their existing stroke join and cap coverage. */
export function preparedClickBounds(
  frames: readonly ReviewClickFrame[],
  video: Rect,
  sourceWidth: number,
  output: Size
) {
  if (frames.some((frame) => frame.path?.length || frame.area || frame.effect === 'magnify'))
    return { x: 0, y: 0, ...output };
  const scale = video.width / Math.max(1, sourceWidth);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const frame of frames) {
    const x = video.x + frame.point.x * video.width,
      y = video.y + frame.point.y * video.height;
    const r = Math.max(0.01, frame.radius * scale) + (frame.stroke * scale) / 2;
    left = Math.min(left, x - r);
    top = Math.min(top, y - r);
    right = Math.max(right, x + r);
    bottom = Math.max(bottom, y + r);
  }
  return preparedArtworkBounds(output, left, top, right, bottom);
}

function feedbackTexture(
  primitives: ReviewGpuRasterPrimitives,
  role: string,
  rect: Rect,
  draw: Paint,
  inverse: GpuPreviewLayer['inverse'],
  key?: string
): GpuPreviewLayer {
  const paint: Paint = (context) => {
    context.translate(-rect.x, -rect.y);
    draw(context);
  };
  if (key === undefined) return { source: primitives.raster(role, rect, paint), rect, inverse };
  const material = primitives.material(role, key, rect, paint);
  return {
    source: material.source,
    rect,
    inverse,
    ...(material.revision ? { cache: { key: role, revision: material.revision } } : {}),
  };
}

function measure<T>(
  primitives: ReviewGpuRasterPrimitives,
  read: (context: CanvasRenderingContext2D) => T
) {
  const lease = primitives.resources.canvas('preview-gpu-feedback:measure', {
    width: 1,
    height: 1,
  });
  try {
    return read(lease.context);
  } finally {
    lease.release();
  }
}

const keys = new WeakMap<
  ReviewKeyCue,
  { width: number; height: number; layout: ReturnType<typeof measureKeystroke> }
>();

/** Fade affects the stroke and text separately. Their shared opaque hold can reuse its pixels. */
export function preparedReviewKey(
  primitives: ReviewGpuRasterPrimitives,
  cue: ReviewKeyCue,
  time: number,
  output: Size
) {
  const scale = output.width / REVIEW_KEY_VIEWPORT_WIDTH;
  const bounds = { x: 0, y: 0, ...output };
  const action = {
    event: { label: cue.label },
    keyStyle: cue.settings.style,
    progress: (time - cue.start) / (cue.end - cue.start),
  };
  let entry = keys.get(cue);
  if (!entry || entry.width !== output.width || entry.height !== output.height) {
    entry = {
      ...output,
      layout: measure(primitives, (context) => measureKeystroke(context, action, scale, bounds)),
    };
    keys.set(cue, entry);
  }
  const layout = entry.layout;
  if (!layout) return null;
  const pose = keystrokePose(layout, action.progress);
  const rect = preparedArtworkBounds(
    output,
    layout.x,
    pose.y,
    layout.x + layout.width,
    pose.y + layout.height
  );
  if (!rect || pose.opacity === 0) return null;
  const key =
    pose.opacity === 1 && pose.y === layout.y
      ? JSON.stringify([cue.label, cue.settings.style, rect, output])
      : undefined;
  return feedbackTexture(
    primitives,
    'preview-gpu-feedback:key:' + cue.settings.style.position,
    rect,
    (context) => drawKeystroke(context, action, scale, bounds),
    identity,
    key
  );
}

type CommentLayout = ReturnType<typeof measureReviewComment>;
const comments = new WeakMap<CanvasCommentExport, { key: string; layout: CommentLayout }>();

/** Preserve each comment's pulse, marker and bubble order in its authored attachment plane. */
export function preparedReviewComments(args: {
  comments: readonly CanvasCommentExport[];
  primitives: ReviewGpuRasterPrimitives;
  output: Size;
  video: Rect | null;
  time: number;
  inverse: GpuPreviewLayer['inverse'];
  clip?: { key: string; apply: Paint };
}) {
  const layers: GpuPreviewLayer[] = [];
  const { primitives, output, video, inverse, clip } = args;
  const placement = {
    canvas: output,
    videoTransform: video,
    scale: 1,
    sourceTime: args.time,
    resources: primitives.resources,
  };
  const geometryKey = JSON.stringify([output, video]);
  for (const comment of args.comments) {
    if (!comment.renderToVideo) continue;
    let entry = comments.get(comment);
    if (entry?.key !== geometryKey) {
      entry = {
        key: geometryKey,
        layout: measure(primitives, (context) => measureReviewComment(context, comment, placement)),
      };
      comments.set(comment, entry);
    }
    const { point, pointRadius, box } = entry.layout;
    const phase = overlayPulsePhase(args.time, comment.start);
    if (phase > 0 && phase < 1) {
      const radius = pointRadius * 2.4;
      const rect = preparedArtworkBounds(
        output,
        point.x - radius,
        point.y - radius,
        point.x + radius,
        point.y + radius
      );
      if (rect)
        layers.push(
          feedbackTexture(
            primitives,
            'preview-gpu-feedback:pulse',
            rect,
            (context) => {
              clip?.apply(context);
              drawReviewCommentPulse(context, point, pointRadius, phase);
            },
            inverse
          )
        );
    }
    const radius = pointRadius + 1;
    const rect = preparedArtworkBounds(
      output,
      Math.min(point.x - radius, box?.x ?? Infinity),
      Math.min(point.y - radius, box?.y ?? Infinity),
      Math.max(point.x + radius, box ? box.x + box.width : -Infinity),
      Math.max(point.y + radius, box ? box.y + box.height : -Infinity)
    );
    if (rect)
      layers.push(
        feedbackTexture(
          primitives,
          'preview-gpu-feedback:comment:' + comment.id,
          rect,
          (context) => {
            clip?.apply(context);
            drawReviewComment(context, comment, placement, false);
          },
          inverse,
          JSON.stringify([geometryKey, clip?.key, point, box, comment.style, comment.resolvedText])
        )
      );
  }
  return layers;
}
