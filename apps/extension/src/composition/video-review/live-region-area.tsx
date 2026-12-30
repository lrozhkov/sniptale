import { useRef } from 'react';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import {
  quickEditProjectionCss,
  multiplyQuickEditProjections,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  applyLiveArea,
  constrainSample,
  liveLayout,
  liveSample,
  type LiveLayout,
} from './live-region-edit';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import {
  rectangleProperties,
  sampleRectangle,
} from '../../features/video/project/motion/rectangle';
import { translate } from '../../platform/i18n';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import {
  reviewAnnotationSplitScreenTransform,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import type { FocusCorner } from './focus-area-frame';
import { ReviewFocusArea } from './focus-area';

export type LiveAreaView = {
  layout?: LiveLayout;
  locked?: boolean;
  source: boolean;
};
type Area = { x: number; y: number; width: number; height: number };
type Size = Pick<Area, 'width' | 'height'>;
function scale(a: Size, b: Size): QuickEditHomography {
  return [a.width / b.width, 0, 0, 0, a.height / b.height, 0, 0, 0, 1];
}
function restrict(area: Area) {
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
  return {
    ...area,
    x: clamp(area.x, rectangleProperties.x.min, rectangleProperties.x.max),
    y: clamp(area.y, rectangleProperties.y.min, rectangleProperties.y.max),
  };
}

// Project the pointer delta onto the two local axes. Move the center by half
// the accepted change in screen space to keep the opposite corner stationary.
export function resizeLiveArea(
  area: Area,
  corner: FocusCorner,
  dx: number,
  dy: number,
  size: Size,
  angle: number,
  source: boolean,
  ratio?: number,
  limits = liveLayout({}).limits
): Area {
  const w = size.width,
    h = size.height;
  const sx = corner.endsWith('w') ? -1 : 1,
    sy = corner.startsWith('n') ? -1 : 1;
  const cos = Math.cos((angle * Math.PI) / 180),
    sin = Math.sin((angle * Math.PI) / 180);
  const dw = ((cos * dx * w + sin * dy * h) * sx) / w,
    dh = ((cos * dy * h - sin * dx * w) * sy) / h;
  let width = Math.max(
    rectangleProperties.width.min,
    Math.min(
      source
        ? sx < 0
          ? area.x + area.width - limits.left
          : limits.right - area.x
        : rectangleProperties.width.max,
      area.width + dw
    )
  );
  let height = Math.max(
    rectangleProperties.height.min,
    Math.min(
      source
        ? sy < 0
          ? area.y + area.height - limits.top
          : limits.bottom - area.y
        : rectangleProperties.height.max,
      area.height + dh
    )
  );
  if (ratio && !source) {
    // Project the pointer onto the diagonal in pixels and keep the far corner fixed.
    const slope = h / (ratio * w);
    const proposed =
      ((area.width + dw) * w + (area.height + dh) * h * slope) / (1 + slope * slope) / w;
    const min = rectangleProperties.width.min,
      max = rectangleProperties.width.max;
    width = Math.max(min, min * ratio, Math.min(max, max * ratio, proposed));
    height = width / ratio;
  }
  const ax = (width - area.width) * sx * w,
    ay = (height - area.height) * sy * h;
  return {
    width,
    height,
    x: area.x + (cos * ax - sin * ay) / w / 2 + (area.width - width) / 2,
    y: area.y + (sin * ax + cos * ay) / h / 2 + (area.height - height) / 2,
  };
}

/** Project a source handle through the camera. The lifted layer stays in screen space. */
export function LiveRegionArea({
  binding,
  geometry,
  size,
  splitScreen,
}: {
  binding: {
    editor: Pick<
      ReturnType<typeof useReviewAnnotationEffects>,
      | 'changeShape'
      | 'pending'
      | 'previewLane'
      | 'beginGesture'
      | 'previewGesture'
      | 'cancelGesture'
      | 'commitGesture'
    >;
    liveView?: LiveAreaView;
    selectedId: string | null;
    segments: readonly ReviewTimeSegment[];
    time: number;
    busy: boolean;
  };
  geometry: ReviewAnnotationGeometry;
  size: Size;
  splitScreen?: CameraScreenPanel | null | undefined;
}) {
  const drag = useRef<ReviewShapeClip | null>(null);
  const view = binding.liveView;
  if (!view) return null;
  const { source } = view;
  const lane = binding.editor.previewLane;
  const clip = lane?.shapeClips?.find((c) => c.id === binding.selectedId);
  if (!lane?.enabled || !clip?.enabled || clip.sourceX === undefined) return null;
  const clock = resolveReviewAnnotationTextTime(clip, binding.time, binding.segments);
  if (!clock) return null;
  const at = clock.elapsed,
    frame = sampleRectangle(clip, clip, at);
  const matrix = multiplyQuickEditProjections(
    scale(size, geometry.viewport),
    multiplyQuickEditProjections(geometry.contentToViewport, scale(geometry.content, size))
  );
  const layout = view.layout ?? liveLayout(geometry.content, geometry.viewport);
  const original = liveSample(frame);
  const sample = constrainSample(original, layout);
  if (!sample && source) return null;
  const box = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
  const ratio = (layout.aspect * original.width) / original.height;
  const locked = view.locked !== false;
  const capture = (cancel: () => void) => {
    if (
      !binding.editor.beginGesture(clip.id, 'placement', () => {
        if (drag.current === clip) cancel();
      })
    )
      return false;
    drag.current = clip;
    return true;
  };
  const preview = (area: Area | null) => {
    const current = drag.current;
    if (!current) return;
    if (!area) {
      drag.current = null;
      binding.editor.cancelGesture();
      return;
    }
    binding.editor.previewGesture(applyLiveArea(current, at, area, false, layout, locked));
  };
  function commit(area: Area) {
    if (!clip) return;
    if (drag.current) {
      drag.current = null;
      void binding.editor.commitGesture();
      return;
    }
    void binding.editor.changeShape(clip.id, (current) =>
      current !== clip && JSON.stringify(current) !== JSON.stringify(clip)
        ? current
        : applyLiveArea(current, at, area, source, layout, locked)
    );
  }
  const label = (sample: boolean) =>
    translate(sample ? 'gallery.videoReview.sourceRegion' : 'gallery.videoReview.regionBox');
  const split = !source ? reviewAnnotationSplitScreenTransform(size, splitScreen) : null;
  const activeProjection: QuickEditHomography = source
    ? matrix
    : (split?.matrix ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  // FocusArea normalizes client coordinates relative to the entire stage.
  const pointer = geometry.layer
    ? multiplyQuickEditProjections(
        scale(size, geometry.layer.stage),
        multiplyQuickEditProjections(
          geometry.layer.matrix,
          multiplyQuickEditProjections(scale(geometry.viewport, size), activeProjection)
        )
      )
    : activeProjection;
  const content = (
    <div
      className="pointer-events-none absolute inset-0"
      data-live-source={source}
      style={
        source || split
          ? { transformOrigin: '0 0', transform: quickEditProjectionCss(activeProjection) }
          : undefined
      }
    >
      {(source || !clip.fullFrame) && (
        <ReviewFocusArea
          key={String(source)}
          area={source ? sample! : box}
          rotation={source ? 0 : frame.rotation}
          projection={pointer}
          constrainArea={(value) =>
            source ? (constrainSample(value, layout) ?? sample!) : restrict(value)
          }
          resizeArea={(value, corner, dx, dy) =>
            resizeLiveArea(
              value,
              corner,
              dx,
              dy,
              size,
              source ? 0 : frame.rotation,
              source,
              locked ? ratio : undefined,
              layout.limits
            )
          }
          label={label(source)}
          output={size}
          video={{ x: 0, y: 0, width: size.width, height: size.height }}
          alwaysVisible
          disabled={binding.busy || binding.editor.pending || (!source && clip.fullFrame)}
          onCapture={source ? undefined : capture}
          previewOnPointerMove={!source}
          onPreview={source ? undefined : preview}
          onChange={commit}
        />
      )}
    </div>
  );
  if (!split) return content;
  const clipTop = split.clipRect.y;
  const clipRight = Math.max(0, size.width - (split.clipRect.x + split.clipRect.width));
  const clipBottom = Math.max(0, size.height - (split.clipRect.y + split.clipRect.height));
  const clipLeft = split.clipRect.x;
  return (
    <div
      className="pointer-events-none absolute inset-0"
      data-ui="gallery.videoReview.liveRegionSplitClip"
      style={{ clipPath: `inset(${clipTop}px ${clipRight}px ${clipBottom}px ${clipLeft}px)` }}
    >
      {content}
    </div>
  );
}
