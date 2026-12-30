import { reviewSegmentResultTime } from '../../features/video/review/time-segment';
import { cameraWindowFrame } from '../../features/video/project/camera/appearance';
import { compositionPadding } from '../../features/video/review/montage/composition';
import {
  computeCompositionLayout,
  type QuickEditRect,
} from '../../features/video/review/advanced/scene';
import { clipEnd, spanSegments } from '../../features/video/review/montage/clock';
import type {
  ClipFraming,
  SequenceClip,
  SequenceTrack,
} from '../../features/video/review/montage/model';
import type {
  ReviewSequenceExecution,
  SequenceFrame,
} from '../../workflows/video-review/sequence-frames';
import type { FocusCorner } from './focus-area-frame';

export type FramingMode = 'move' | 'crop';
export type FramingHandle = FocusCorner | 'n' | 's' | 'w' | 'e' | null;
const whole = { x: 0, y: 0, width: 1, height: 1 };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The preview, its controls and scene inspection share one visible window. */
export function windowGeometry(
  canvas: ReviewSequenceExecution['canvas'],
  layer: SequenceFrame['layers'][number]
) {
  const box = layer.placement;
  const panel = cameraWindowFrame(
    {
      x: box.x * canvas.width,
      y: box.y * canvas.height,
      width: box.width * canvas.width,
      height: box.height * canvas.height,
    },
    layer.decoration?.appearance.shape ?? 'rounded'
  );
  const autoFit = layer.element?.fit ?? (layer.decoration ? 'cover' : 'contain');
  const layout = computeCompositionLayout(
    {
      source: layer.source,
      canvas: panel,
      output: panel,
      background: layer.appearance.background,
      windowHeader: layer.appearance.windowHeader,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    },
    {
      ...layer.crop,
      clip: layer.clip.framing,
      fit: autoFit,
    }
  );
  const outer =
    layer.decoration?.mirrored && layer.clip.framing
      ? { ...layout.windowRect, x: panel.width - layout.windowRect.x - layout.windowRect.width }
      : layout.windowRect;
  const clip = box.clip;
  const left = Math.max(panel.x + outer.x, (clip?.x ?? 0) * canvas.width);
  const top = Math.max(panel.y + outer.y, (clip?.y ?? 0) * canvas.height);
  const right = Math.min(
    panel.x + outer.x + outer.width,
    (clip ? clip.x + clip.width : 1) * canvas.width
  );
  const bottom = Math.min(
    panel.y + outer.y + outer.height,
    (clip ? clip.y + clip.height : 1) * canvas.height
  );
  return {
    rect: {
      x: left / canvas.width,
      y: top / canvas.height,
      width: Math.max(0, right - left) / canvas.width,
      height: Math.max(0, bottom - top) / canvas.height,
    },
    panel,
    layout,
    autoFit,
    video: layout.visibleVideoRect ?? layout.videoRect,
  };
}

/** Keep the full image and the clipped handle rectangle on the same logical canvas. */
export function framingGeometry(
  execution: ReviewSequenceExecution,
  trackId: string,
  clipId: string,
  time: number
) {
  const { canvas, projection } = execution;
  const layer = projection
    .frameAt(time)
    .layers.find((item) => item.trackId === trackId && item.clip.id === clipId);
  if (!layer) return;
  const { layout, panel, video, autoFit } = windowGeometry(canvas, layer);
  const mirrored = !!layer.decoration?.mirrored;
  const mirror = 2 * panel.x + panel.width;
  const clip = layer.placement.clip ?? whole;
  const clipLeft = clip.x * canvas.width;
  const clipRight = (clip.x + clip.width) * canvas.width;
  const limits = {
    left: Math.max(panel.x, mirrored ? mirror - clipRight : clipLeft),
    right: Math.min(panel.x + panel.width, mirrored ? mirror - clipLeft : clipRight),
    top: Math.max(panel.y, clip.y * canvas.height),
    bottom: Math.min(panel.y + panel.height, (clip.y + clip.height) * canvas.height),
  };
  const x = Math.max(panel.x + video.x, limits.left);
  const y = Math.max(panel.y + video.y, limits.top);
  const right = Math.min(panel.x + video.x + video.width, limits.right);
  const bottom = Math.min(panel.y + video.y + video.height, limits.bottom);
  const area = { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
  const full = {
    ...layout.videoRect,
    x: panel.x + layout.videoRect.x,
    y: panel.y + layout.videoRect.y,
  };
  const displayed = mirrored ? { ...area, x: mirror - area.x - area.width } : area;
  const composition = execution.sequence.composition;
  const scene = composition?.points.findLast((point) => point.time <= time);
  const padding = compositionPadding(composition, scene);
  const inset =
    typeof padding === 'number' ? padding > 0 : Object.values(padding).some((n) => n > 0);
  const header = video.y - layout.windowRect.y;
  const bounds = !layer.presenter && inset ? { ...limits, top: limits.top + header } : undefined;
  return { canvas, layer, panel, area, displayed, full, mirrored, bounds, autoFit };
}

export type FramingGeometry = NonNullable<ReturnType<typeof framingGeometry>>;

/** A displaced playhead enters on the first available picture, including a held frame. */
export function framingStart(
  execution: ReviewSequenceExecution,
  track: SequenceTrack,
  clip: SequenceClip,
  time: number
) {
  const end = clipEnd(clip);
  const available = (at: number) => framingGeometry(execution, track.id, clip.id, at);
  if (time >= clip.start && time < end) return available(time) ? time : undefined;
  if (available(clip.start)) return clip.start;
  const candidates = [
    ...track.hidden.map((range) => range.end),
    ...(execution.sequence.composition?.points.map((point) => point.time) ?? []),
    ...spanSegments(clip).map((part) =>
      part.kind === 'freeze'
        ? part.resultStart
        : reviewSegmentResultTime(
            part,
            Math.min(part.sourceEnd, Math.max(clip.syncOffset ?? 0, part.sourceStart))
          )
    ),
  ];
  return candidates
    .filter((at) => at > clip.start && at < end)
    .sort((a, b) => a - b)
    .find(available);
}

function move(framing: ClipFraming, panel: QuickEditRect, dx: number, dy: number): ClipFraming {
  return {
    ...framing,
    offsetX: clamp((framing.offsetX ?? 0) + dx / panel.width, -20, 20),
    offsetY: clamp((framing.offsetY ?? 0) + dy / panel.height, -20, 20),
  };
}

// Small images can move inside the cell. Large images can pan until the opposite edge meets it.
// Include zero so an existing numeric offset outside that range never jumps on pointer-down.
function boundedDelta(delta: number, before: number, after: number) {
  return clamp(delta, Math.min(0, before, after), Math.max(0, before, after));
}

function scaleAtCorner(
  geometry: FramingGeometry,
  framing: ClipFraming,
  handle: NonNullable<FramingHandle>,
  dx: number,
  dy: number
) {
  const { area, panel, full, layer, canvas } = geometry;
  const west = handle.includes('w');
  const north = handle.includes('n');
  const x = west ? -area.width : area.width;
  const y = north ? -area.height : area.height;
  const ratio = 1 + (dx * x + dy * y) / (x * x + y * y);
  const scale = clamp((framing.scale ?? 1) * ratio, 0.01, 20);
  if (scale === (framing.scale ?? 1)) return framing;
  // Resolve the new origin through the painter. An inherited pan or anchor may be off-centre.
  const next = { ...framing, scale };
  const { videoRect } = windowGeometry(canvas, {
    ...layer,
    clip: { ...layer.clip, framing: next },
  }).layout;
  const oppositeX = area.x + (west ? area.width : 0);
  const oppositeY = area.y + (north ? area.height : 0);
  return move(
    next,
    panel,
    oppositeX - panel.x - videoRect.x - ((oppositeX - full.x) / full.width) * videoRect.width,
    oppositeY - panel.y - videoRect.y - ((oppositeY - full.y) / full.height) * videoRect.height
  );
}

function trim(
  { full, area, layer }: FramingGeometry,
  framing: ClipFraming,
  handle: FramingHandle,
  dx: number,
  dy: number
): ClipFraming {
  const crop = framing.crop ?? whole;
  if (!handle) {
    const x = clamp(crop.x + dx / full.width, 0, 1 - crop.width);
    const y = clamp(crop.y + dy / full.height, 0, 1 - crop.height);
    if (x === crop.x && y === crop.y) return framing;
    return { ...framing, crop: { ...crop, x, y } };
  }
  const { width, height } = layer.source;
  let { x, y } = crop;
  let right = x + crop.width;
  let bottom = y + crop.height;
  // A cover fit can hide the actual source edge. Start at the grip the user sees.
  const leftEdge = (area.x + dx - full.x) / full.width;
  const topEdge = (area.y + dy - full.y) / full.height;
  if (dx && handle.includes('w')) x = clamp(leftEdge, 0, Math.max(0, right - 1 / width));
  if (dy && handle.includes('n')) y = clamp(topEdge, 0, Math.max(0, bottom - 1 / height));
  if (dx && handle.includes('e'))
    right = clamp(leftEdge + area.width / full.width, x + 1 / width, 1);
  if (dy && handle.includes('s'))
    bottom = clamp(topEdge + area.height / full.height, y + 1 / height, 1);
  if (
    x === crop.x &&
    y === crop.y &&
    right === crop.x + crop.width &&
    bottom === crop.y + crop.height
  )
    return framing;
  return { ...framing, crop: { x, y, width: right - x, height: bottom - y } };
}

/** Deltas use the frozen pointer-down geometry, so a moving image cannot feed back into its drag. */
export function dragFraming(
  geometry: FramingGeometry,
  framing: ClipFraming,
  mode: FramingMode,
  handle: FramingHandle,
  dx: number,
  dy: number
) {
  if (!dx && !dy) return framing;
  if (geometry.mirrored) {
    dx = -dx;
    if (handle) {
      const opposite = {
        e: 'w',
        w: 'e',
        ne: 'nw',
        nw: 'ne',
        sw: 'se',
        se: 'sw',
        n: 'n',
        s: 's',
      } as const;
      handle = opposite[handle];
    }
  }
  if (mode === 'crop') return trim(geometry, framing, handle, dx, dy);
  if (handle) return scaleAtCorner(geometry, framing, handle, dx, dy);
  const { bounds, full, panel } = geometry;
  if (bounds) {
    const crop = framing.crop ?? whole;
    const left = full.x + crop.x * full.width;
    const top = full.y + crop.y * full.height;
    dx = boundedDelta(dx, bounds.left - left, bounds.right - left - crop.width * full.width);
    dy = boundedDelta(dy, bounds.top - top, bounds.bottom - top - crop.height * full.height);
  }
  return dx || dy ? move(framing, panel, dx, dy) : framing;
}
