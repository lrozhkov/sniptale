import {
  quickEditProjectionCss,
  multiplyQuickEditProjections,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  editRectangleKeys,
  type RectangleEdits,
} from '../../features/video/review/annotation-effects/shape';
import { resolveReviewAnnotationTextTime } from '../../features/video/review/annotation-effects/timing';
import {
  rectangleProperties,
  sampleRectangle,
} from '../../features/video/project/motion/rectangle';
import {
  editablePropertyKey,
  MAX_PROPERTY_KEYS,
} from '../../features/video/project/motion/property-keys';
import { translate } from '../../platform/i18n';
import type { useReviewAnnotationEffects } from './annotation-effects-editor';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { ReviewAnnotationGeometry } from './annotation-effects-geometry';
import type { FocusCorner } from './focus-area-frame';
import { ReviewFocusArea } from './focus-area';

export type LiveAreaView = { source: boolean; blocked: boolean; select(source: boolean): void };
type Area = { x: number; y: number; width: number; height: number };
type Size = Pick<Area, 'width' | 'height'>;
function scale(a: Size, b: Size): QuickEditHomography {
  return [a.width / b.width, 0, 0, 0, a.height / b.height, 0, 0, 0, 1];
}
const sourceFields = {
  x: 'sourceX',
  y: 'sourceY',
  width: 'sourceWidth',
  height: 'sourceHeight',
} as const;

function restrict(area: Area, source: boolean) {
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
  return {
    ...area,
    x: source
      ? clamp(area.x, 0, 1 - area.width)
      : clamp(area.x, rectangleProperties.x.min, rectangleProperties.x.max),
    y: source
      ? clamp(area.y, 0, 1 - area.height)
      : clamp(area.y, rectangleProperties.y.min, rectangleProperties.y.max),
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
  source: boolean
): Area {
  const w = size.width,
    h = size.height;
  const sx = corner.endsWith('w') ? -1 : 1,
    sy = corner.startsWith('n') ? -1 : 1;
  const cos = Math.cos((angle * Math.PI) / 180),
    sin = Math.sin((angle * Math.PI) / 180);
  const dw = ((cos * dx * w + sin * dy * h) * sx) / w,
    dh = ((cos * dy * h - sin * dx * w) * sy) / h;
  const width = Math.max(
    rectangleProperties.width.min,
    Math.min(
      source ? (sx < 0 ? area.x + area.width : 1 - area.x) : rectangleProperties.width.max,
      area.width + dw
    )
  );
  const height = Math.max(
    rectangleProperties.height.min,
    Math.min(
      source ? (sy < 0 ? area.y + area.height : 1 - area.y) : rectangleProperties.height.max,
      area.height + dh
    )
  );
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
}: {
  binding: {
    editor: Pick<
      ReturnType<typeof useReviewAnnotationEffects>,
      'changeShape' | 'pending' | 'previewLane'
    >;
    liveView?: LiveAreaView;
    selectedId: string | null;
    segments: readonly ReviewTimeSegment[];
    time: number;
    busy: boolean;
  };
  geometry: ReviewAnnotationGeometry;
  size: Size;
}) {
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
  const sample = {
    x: frame.sourceX!,
    y: frame.sourceY!,
    width: frame.sourceWidth!,
    height: frame.sourceHeight!,
  };
  const box = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
  function commit(area: Area) {
    if (!clip) return;
    const original = source ? sample : box;
    binding.editor.changeShape(clip.id, (current) => {
      if (current !== clip && JSON.stringify(current) !== JSON.stringify(clip)) return current;
      let next = current;
      const edits: RectangleEdits = [];
      for (const axis of ['x', 'y', 'width', 'height'] as const) {
        if (Math.abs(area[axis] - original[axis]) < 1e-12) continue;
        const property = source ? sourceFields[axis] : axis;
        const curve = current.keys?.[property];
        if (curve) {
          const key = editablePropertyKey(curve, at);
          if (!key && curve.length >= MAX_PROPERTY_KEYS) return current;
          edits.push({ property, at: key?.at ?? at, value: area[axis] });
        } else next = { ...next, [property]: area[axis] };
      }
      return edits.length ? editRectangleKeys(next, edits) : next;
    });
  }
  const label = (sample: boolean) =>
    translate(sample ? 'gallery.videoReview.sourceRegion' : 'gallery.videoReview.regionBox');
  return (
    <>
      <div className="absolute inset-x-0 top-2 z-20 flex justify-center pointer-events-none">
        <div className="pointer-events-auto flex rounded-lg bg-black/80 p-1 text-xs text-white">
          {[true, false].map((isSource) => (
            <button
              type="button"
              className="rounded-md px-2 py-1 aria-pressed:bg-white/20"
              key={String(isSource)}
              aria-pressed={source === isSource}
              disabled={isSource ? view.blocked : clip.fullFrame}
              onClick={() => view.select(isSource)}
            >
              {label(isSource)}
            </button>
          ))}
        </div>
      </div>
      <div
        className="pointer-events-none absolute inset-0"
        style={
          source ? { transformOrigin: '0 0', transform: quickEditProjectionCss(matrix) } : undefined
        }
      >
        <ReviewFocusArea
          key={String(source)}
          area={source ? sample : box}
          rotation={source ? 0 : frame.rotation}
          projection={source ? matrix : [1, 0, 0, 0, 1, 0, 0, 0, 1]}
          constrainArea={(value) => restrict(value, source)}
          resizeArea={(value, corner, dx, dy) =>
            resizeLiveArea(value, corner, dx, dy, size, source ? 0 : frame.rotation, source)
          }
          label={label(source)}
          output={size}
          video={{ x: 0, y: 0, width: size.width, height: size.height }}
          alwaysVisible
          disabled={binding.busy || binding.editor.pending || (!source && clip.fullFrame)}
          onChange={commit}
        />
      </div>
    </>
  );
}
