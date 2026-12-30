import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { visibleCursorPoint, type CursorVisibility } from './cursor-visibility';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import { translate } from '../../platform/i18n';
import {
  isPointInReviewAnnotationSplitClip,
  projectReviewAnnotationSplitPoint,
  reviewAnnotationSplitScreenTransform,
  unprojectReviewAnnotationSplitPoint,
} from './annotation-effects-geometry';
import { isReviewAnnotationMagnetActive } from './annotation-effects-magnets';
import type { ReviewBeforeAction } from './note-transitions';

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };
type Axis = 'x' | 'y';
type MagnetLocks = Partial<Record<Axis, number>>;
type MagnetGuide = { start: Point; end: Point };

export interface ReviewClickEditing {
  layerClicks?: readonly (ReviewClickCue & { trackId: string })[] | undefined;
  selectedId: string | null;
  disabled?: boolean | undefined;
  magnetEnabled?: boolean | undefined;
  beforeAction?: ReviewBeforeAction | undefined;
  onSelect(id: string): void;
  onMove(id: string, point: Point): void;
}

export interface ReviewClickStageGeometry {
  visibility?: CursorVisibility | undefined;
  output: Size;
  video: Rect;
  sourceCrop?: Rect | undefined;
  windowClip?: Rect | undefined;
  projection?: QuickEditHomography | undefined;
  splitScreen?: CameraScreenPanel | null | undefined;
}

interface ReviewClickPositionOverlayProps extends ReviewClickStageGeometry {
  cues: readonly ReviewClickCue[];
  time: number;
  editing: ReviewClickEditing;
  onPreviewPosition?: ((id: string, point: Point | null) => void) | undefined;
}

type VisibleClickHandle = {
  id: string;
  point: Point;
};

const SOURCE_VISIBILITY_EPS = 1e-6;
const STAGE_VISIBILITY_EPS = 1e-4;

function clickVisibleSourceBounds(geometry: ReviewClickStageGeometry) {
  if (!(geometry.video.width > 0 && geometry.video.height > 0)) return null;
  const crop = geometry.sourceCrop;
  if (crop && (!(crop.width > 0) || !(crop.height > 0))) return null;
  let minX = crop ? Math.max(0, Math.min(1, crop.x)) : 0;
  let maxX = crop ? Math.max(minX, Math.min(1, crop.x + crop.width)) : 1;
  let minY = crop ? Math.max(0, Math.min(1, crop.y)) : 0;
  let maxY = crop ? Math.max(minY, Math.min(1, crop.y + crop.height)) : 1;

  const clipRect = (rect: Rect) => {
    minX = Math.max(minX, (rect.x - geometry.video.x) / geometry.video.width);
    maxX = Math.min(maxX, (rect.x + rect.width - geometry.video.x) / geometry.video.width);
    minY = Math.max(minY, (rect.y - geometry.video.y) / geometry.video.height);
    maxY = Math.min(maxY, (rect.y + rect.height - geometry.video.y) / geometry.video.height);
  };

  if (geometry.windowClip) {
    if (!(geometry.windowClip.width > 0 && geometry.windowClip.height > 0)) return null;
    clipRect(geometry.windowClip);
  }

  if (!geometry.projection && geometry.output.width > 0 && geometry.output.height > 0) {
    const split = reviewAnnotationSplitScreenTransform(geometry.output, geometry.splitScreen);
    if (split) {
      if (!(split.clipRect.width > 0 && split.clipRect.height > 0)) return null;
      const topLeft = unprojectReviewAnnotationSplitPoint(geometry.output, geometry.splitScreen, {
        x: split.clipRect.x,
        y: split.clipRect.y,
      });
      const bottomRight = unprojectReviewAnnotationSplitPoint(
        geometry.output,
        geometry.splitScreen,
        {
          x: split.clipRect.x + split.clipRect.width,
          y: split.clipRect.y + split.clipRect.height,
        }
      );
      if (!topLeft || !bottomRight) return null;
      clipRect({
        x: topLeft.x,
        y: topLeft.y,
        width: bottomRight.x - topLeft.x,
        height: bottomRight.y - topLeft.y,
      });
    } else {
      clipRect({ x: 0, y: 0, width: geometry.output.width, height: geometry.output.height });
    }
  }

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxY) ||
    minX > maxX + SOURCE_VISIBILITY_EPS ||
    minY > maxY + SOURCE_VISIBILITY_EPS
  )
    return null;

  return {
    minX,
    maxX: Math.max(minX, maxX),
    minY,
    maxY: Math.max(minY, maxY),
  };
}

function isPointInVisibleSourceBounds(
  point: Point,
  bounds: { minX: number; maxX: number; minY: number; maxY: number }
) {
  return (
    point.x >= bounds.minX - SOURCE_VISIBILITY_EPS &&
    point.x <= bounds.maxX + SOURCE_VISIBILITY_EPS &&
    point.y >= bounds.minY - SOURCE_VISIBILITY_EPS &&
    point.y <= bounds.maxY + SOURCE_VISIBILITY_EPS
  );
}

function clickStageClipRect(geometry: ReviewClickStageGeometry): Rect {
  const split = reviewAnnotationSplitScreenTransform(geometry.output, geometry.splitScreen);
  return split
    ? split.clipRect
    : { x: 0, y: 0, width: geometry.output.width, height: geometry.output.height };
}

function isReviewClickPointVisible(point: Point, geometry: ReviewClickStageGeometry): boolean {
  const bounds = clickVisibleSourceBounds(geometry);
  if (!bounds || !isPointInVisibleSourceBounds(point, bounds)) return false;
  const stagePoint = projectReviewClickStagePoint(point, geometry);
  if (!stagePoint) return false;
  if (geometry.visibility) {
    const local = unprojectReviewAnnotationSplitPoint(
      geometry.output,
      geometry.splitScreen,
      stagePoint
    );
    if (!local || !visibleCursorPoint(geometry.visibility, local)) return false;
  }
  const clip = clickStageClipRect(geometry);
  return (
    clip.width > 0 &&
    clip.height > 0 &&
    stagePoint.x >= clip.x - STAGE_VISIBILITY_EPS &&
    stagePoint.x <= clip.x + clip.width + STAGE_VISIBILITY_EPS &&
    stagePoint.y >= clip.y - STAGE_VISIBILITY_EPS &&
    stagePoint.y <= clip.y + clip.height + STAGE_VISIBILITY_EPS
  );
}

function resolveVisibleClickCandidate(
  targetStage: Point,
  geometry: ReviewClickStageGeometry,
  fallbackVisible: Point
): Point | null {
  const unprojected = unprojectReviewClickStagePoint(targetStage, geometry);
  if (unprojected && isReviewClickPointVisible(unprojected, geometry)) {
    return unprojected;
  }
  const clip = clickStageClipRect(geometry);
  let clamped: Point | null = null;
  if (clip.width > 0 && clip.height > 0) {
    const clampedStage: Point = {
      x: Math.max(clip.x, Math.min(clip.x + clip.width, targetStage.x)),
      y: Math.max(clip.y, Math.min(clip.y + clip.height, targetStage.y)),
    };
    clamped = unprojectReviewClickStagePoint(clampedStage, geometry);
    if (clamped && isReviewClickPointVisible(clamped, geometry)) {
      return clamped;
    }
  }
  if (!isReviewClickPointVisible(fallbackVisible, geometry)) return null;
  const target = clamped ?? unprojected;
  if (!target) return fallbackVisible;
  let low = 0;
  let high = 1;
  let best = fallbackVisible;
  for (let i = 0; i < 16; i++) {
    const mid = (low + high) / 2;
    const probe = {
      x: fallbackVisible.x + (target.x - fallbackVisible.x) * mid,
      y: fallbackVisible.y + (target.y - fallbackVisible.y) * mid,
    };
    if (isReviewClickPointVisible(probe, geometry)) {
      best = probe;
      low = mid;
    } else {
      high = mid;
    }
  }
  return best;
}

/** Deduplicate active visible point-click cues at the represented time, excluding path/area gestures. */
export function visibleReviewClickHandles(
  cues: readonly ReviewClickCue[],
  time: number,
  geometry?: ReviewClickStageGeometry
): VisibleClickHandle[] {
  if (!Number.isFinite(time)) return [];
  const seen = new Set<string>();
  const handles: VisibleClickHandle[] = [];
  for (const cue of cues) {
    if (
      !cue.id ||
      cue.gesture ||
      cue.settings.effect === 'off' ||
      time < cue.start ||
      time >= cue.end ||
      !Number.isFinite(cue.point.x) ||
      !Number.isFinite(cue.point.y) ||
      seen.has(cue.id) ||
      (geometry && !isReviewClickPointVisible(cue.point, geometry))
    )
      continue;
    seen.add(cue.id);
    handles.push({ id: cue.id, point: cue.point });
  }
  return handles;
}

/** Project a normalized video-space click point through crop/zoom, 3D homography, and split screen. */
export function projectReviewClickStagePoint(
  point: Point,
  geometry: ReviewClickStageGeometry
): Point | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const videoPoint = {
    x: geometry.video.x + point.x * geometry.video.width,
    y: geometry.video.y + point.y * geometry.video.height,
  };
  const projected = geometry.projection
    ? projectQuickEditPoint(geometry.projection, videoPoint)
    : videoPoint;
  if (!projected) return null;
  return projectReviewAnnotationSplitPoint(geometry.output, geometry.splitScreen, projected);
}

/** Invert a stage-space pointer back into clamped normalized video coordinates. */
export function unprojectReviewClickStagePoint(
  stagePoint: Point,
  geometry: ReviewClickStageGeometry
): Point | null {
  if (
    !Number.isFinite(stagePoint.x) ||
    !Number.isFinite(stagePoint.y) ||
    !(geometry.video.width > 0 && geometry.video.height > 0)
  )
    return null;
  const bounds = clickVisibleSourceBounds(geometry);
  if (!bounds) return null;
  const preSplit = unprojectReviewAnnotationSplitPoint(
    geometry.output,
    geometry.splitScreen,
    stagePoint
  );
  if (!preSplit) return null;
  let videoPoint = preSplit;
  if (geometry.projection) {
    const inverse = invertQuickEditProjection(geometry.projection);
    if (!inverse) return null;
    const unprojected = projectQuickEditPoint(inverse, preSplit);
    if (!unprojected) return null;
    videoPoint = unprojected;
  }
  const rawX = (videoPoint.x - geometry.video.x) / geometry.video.width;
  const rawY = (videoPoint.y - geometry.video.y) / geometry.video.height;
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) return null;
  return {
    x: Math.max(bounds.minX, Math.min(bounds.maxX, rawX)),
    y: Math.max(bounds.minY, Math.min(bounds.maxY, rawY)),
  };
}

/** Snap a dragged video-space click point to visible video edges/center and active peers in CSS px. */
function snapReviewClickPoint(args: {
  point: Point;
  geometry: ReviewClickStageGeometry;
  cssScale: { x: number; y: number };
  peers: readonly Point[];
  locks: MagnetLocks;
  magnetEnabled: boolean;
  altKey: boolean;
}): { point: Point; locks: MagnetLocks; guides: MagnetGuide[] } {
  const active = isReviewAnnotationMagnetActive(args.magnetEnabled, args.altKey);
  if (!active || !(args.cssScale.x > 0 && args.cssScale.y > 0)) {
    return { point: args.point, locks: {}, guides: [] };
  }
  const bounds = clickVisibleSourceBounds(args.geometry);
  if (!bounds) return { point: args.point, locks: {}, guides: [] };
  const { minX, maxX, minY, maxY } = bounds;
  const visiblePeers = args.peers.filter((peer) => isReviewClickPointVisible(peer, args.geometry));
  const targets: Record<Axis, number[]> = {
    x: [minX, (minX + maxX) / 2, maxX, ...visiblePeers.map((peer) => peer.x)],
    y: [minY, (minY + maxY) / 2, maxY, ...visiblePeers.map((peer) => peer.y)],
  };
  const next: Point = { ...args.point };
  const locks: MagnetLocks = {};
  const guides: MagnetGuide[] = [];
  for (const axis of ['x', 'y'] as const) {
    const clampAxis = (value: number) =>
      axis === 'x' ? Math.max(minX, Math.min(maxX, value)) : Math.max(minY, Math.min(maxY, value));
    const isSnappedVisible = (value: number) => {
      const clamped = clampAxis(value);
      const candidate = axis === 'x' ? { x: clamped, y: next.y } : { x: next.x, y: clamped };
      return isReviewClickPointVisible(candidate, args.geometry);
    };
    const distance = (candidateValue: number, targetValue: number) => {
      const start = projectReviewClickStagePoint(
        axis === 'x' ? { x: candidateValue, y: next.y } : { x: next.x, y: candidateValue },
        args.geometry
      );
      const end = projectReviewClickStagePoint(
        axis === 'x' ? { x: targetValue, y: next.y } : { x: next.x, y: targetValue },
        args.geometry
      );
      if (!start || !end) return Infinity;
      return Math.hypot((end.x - start.x) * args.cssScale.x, (end.y - start.y) * args.cssScale.y);
    };
    let best: number | undefined;
    const previous = args.locks[axis];
    if (
      previous !== undefined &&
      isSnappedVisible(previous) &&
      distance(next[axis], previous) <= 10
    ) {
      best = previous;
    }
    if (best === undefined) {
      let nearest = 6;
      for (const target of targets[axis]) {
        if (!isSnappedVisible(target)) continue;
        const dist = distance(next[axis], target);
        if (dist < nearest) {
          nearest = dist;
          best = target;
        }
      }
    }
    if (best === undefined) continue;
    const clampedBest = clampAxis(best);
    const start = projectReviewClickStagePoint(
      axis === 'x' ? { x: clampedBest, y: minY } : { x: minX, y: clampedBest },
      args.geometry
    );
    const end = projectReviewClickStagePoint(
      axis === 'x' ? { x: clampedBest, y: maxY } : { x: maxX, y: clampedBest },
      args.geometry
    );
    next[axis] = clampedBest;
    locks[axis] = clampedBest;
    if (start && end) guides.push({ start, end });
  }
  return { point: next, locks, guides };
}

type DragGesture = {
  pointerId: number;
  id: string;
  startClientX: number;
  startClientY: number;
  grabOffset: Point;
  before: Point;
  after: Point;
  moved: boolean;
  bypass: boolean;
  lastTargetStage: Point | null;
  lastCssScale: { x: number; y: number } | null;
  peers: Point[];
  locks: MagnetLocks;
};

/** Interactive handles for paused point-click repositioning without altering timeline timing. */
export function ReviewClickPositionOverlay(props: ReviewClickPositionOverlayProps) {
  const {
    output,
    video,
    sourceCrop,
    windowClip,
    projection,
    splitScreen,
    editing,
    onPreviewPosition,
  } = props;
  const clipId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<DragGesture | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{
    id: string;
    point: Point;
    guides: MagnetGuide[];
  } | null>(null);
  const latest = useRef({ editing, onPreviewPosition });
  latest.current = { editing, onPreviewPosition };
  const evaluateLatest = useRef<(active: DragGesture) => void>(() => {});
  const geometry: ReviewClickStageGeometry = {
    visibility: props.visibility,
    output,
    video,
    sourceCrop,
    windowClip,
    projection,
    splitScreen,
  };

  const resolveDragPoint = (active: DragGesture) => {
    if (!active.lastTargetStage || !active.lastCssScale) return null;
    const candidate = resolveVisibleClickCandidate(active.lastTargetStage, geometry, active.after);
    if (!candidate) return null;
    const snapped = snapReviewClickPoint({
      point: candidate,
      geometry,
      cssScale: active.lastCssScale,
      peers: active.peers,
      locks: active.locks,
      magnetEnabled: Boolean(latest.current.editing.magnetEnabled),
      altKey: active.bypass,
    });
    if (!isReviewClickPointVisible(snapped.point, geometry)) {
      return { point: candidate, locks: {} as MagnetLocks, guides: [] as MagnetGuide[] };
    }
    return snapped;
  };

  const evaluateDrag = (active: DragGesture) => {
    const resolved = resolveDragPoint(active);
    if (!resolved) return;
    active.locks = resolved.locks;
    active.after = resolved.point;
    setDraft({ id: active.id, point: resolved.point, guides: resolved.guides });
    latest.current.onPreviewPosition?.(active.id, resolved.point);
  };
  evaluateLatest.current = evaluateDrag;

  const releaseCapture = (pointerId: number) => {
    const svg = svgRef.current;
    if (svg && typeof svg.hasPointerCapture === 'function' && svg.hasPointerCapture(pointerId)) {
      svg.releasePointerCapture(pointerId);
    }
  };

  const cancelDrag = () => {
    const active = gesture.current;
    if (!active) return;
    gesture.current = null;
    releaseCapture(active.pointerId);
    setDraggingId(null);
    setDraft(null);
    latest.current.onPreviewPosition?.(active.id, null);
  };

  useEffect(() => {
    if (editing.disabled) cancelDrag();
  }, [editing.disabled]);

  const magnetEnabled = Boolean(editing.magnetEnabled);
  useEffect(() => {
    const active = gesture.current;
    if (!active || !active.moved) return;
    evaluateLatest.current(active);
  }, [magnetEnabled]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const active = gesture.current;
      if (!active) return;
      if (event.key === 'Alt') {
        if (active.bypass) return;
        active.bypass = true;
        if (active.moved) evaluateLatest.current(active);
        return;
      }
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const active = gesture.current;
      if (!active || event.key !== 'Alt') return;
      if (!active.bypass) return;
      active.bypass = false;
      if (active.moved) evaluateLatest.current(active);
    };
    const onBlur = () => cancelDrag();
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      cancelDrag();
    };
  }, []);

  if (!(output.width > 0 && output.height > 0 && video.width > 0 && video.height > 0)) return null;
  const handles = visibleReviewClickHandles(props.cues, props.time, geometry);
  if (!handles.length) return null;
  const splitTransform = reviewAnnotationSplitScreenTransform(output, splitScreen);

  const clientToStage = (
    svg: SVGSVGElement,
    event: Pick<ReactPointerEvent, 'clientX' | 'clientY'>
  ) => {
    const bounds = svg.getBoundingClientRect();
    const width = bounds.width > 0 ? bounds.width : output.width;
    const height = bounds.height > 0 ? bounds.height : output.height;
    return {
      point: {
        x: ((event.clientX - bounds.left) * output.width) / width,
        y: ((event.clientY - bounds.top) * output.height) / height,
      },
      cssScale: {
        x: width / output.width,
        y: height / output.height,
      },
    };
  };

  const ordered = [...handles].sort((left, right) => {
    const leftTop = left.id === draggingId || left.id === editing.selectedId ? 1 : 0;
    const rightTop = right.id === draggingId || right.id === editing.selectedId ? 1 : 0;
    return leftTop - rightTop;
  });
  const clickLabel = translate('gallery.videoReview.eventClick');

  return (
    <svg
      ref={svgRef}
      data-ui="gallery.videoReview.clickPositionOverlay"
      className={[
        'pointer-events-none absolute inset-0 h-full w-full overflow-hidden',
        draggingId ? 'cursor-grabbing' : '',
      ].join(' ')}
      viewBox={`0 0 ${output.width} ${output.height}`}
      onPointerMove={(event) => {
        const active = gesture.current;
        if (!active || active.pointerId !== event.pointerId) return;
        event.stopPropagation();
        if (
          !active.moved &&
          event.clientX === active.startClientX &&
          event.clientY === active.startClientY
        )
          return;
        const { point: pointerStage, cssScale } = clientToStage(event.currentTarget, event);
        active.moved = true;
        active.bypass = event.altKey;
        active.lastTargetStage = {
          x: pointerStage.x + active.grabOffset.x,
          y: pointerStage.y + active.grabOffset.y,
        };
        active.lastCssScale = cssScale;
        evaluateDrag(active);
      }}
      onPointerUp={(event) => {
        const active = gesture.current;
        if (!active || active.pointerId !== event.pointerId) return;
        event.stopPropagation();
        gesture.current = null;
        releaseCapture(event.pointerId);
        setDraggingId(null);
        setDraft(null);
        onPreviewPosition?.(active.id, null);
        if (!active.moved) return;
        active.bypass = event.altKey;
        const finalPoint = resolveDragPoint(active)?.point ?? active.after;
        if (
          isReviewClickPointVisible(finalPoint, geometry) &&
          (finalPoint.x !== active.before.x || finalPoint.y !== active.before.y)
        ) {
          const commit = () => editing.onMove(active.id, finalPoint);
          if (editing.beforeAction) editing.beforeAction(commit);
          else commit();
        }
      }}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
    >
      {splitTransform ? (
        <defs>
          <clipPath id={clipId}>
            <rect
              x={splitTransform.clipRect.x}
              y={splitTransform.clipRect.y}
              width={splitTransform.clipRect.width}
              height={splitTransform.clipRect.height}
            />
          </clipPath>
        </defs>
      ) : null}
      <g clipPath={splitTransform ? `url(#${clipId})` : undefined}>
        {draft?.guides.map((guide, index) => (
          <line
            key={index}
            data-click-magnet-guide="true"
            x1={guide.start.x}
            y1={guide.start.y}
            x2={guide.end.x}
            y2={guide.end.y}
            stroke="var(--sniptale-color-canvas-selection)"
            strokeWidth={1}
            strokeDasharray="4 4"
            className="pointer-events-none"
          />
        ))}
        {ordered.map((handle) => {
          const displayedPoint = draft?.id === handle.id ? draft.point : handle.point;
          const stagePoint = projectReviewClickStagePoint(displayedPoint, geometry);
          if (!stagePoint) return null;
          const selected = handle.id === editing.selectedId;
          const dragging = handle.id === draggingId;
          const cursorClass = editing.disabled
            ? 'cursor-default'
            : dragging
              ? 'cursor-grabbing'
              : 'cursor-grab';
          return (
            <g
              key={handle.id}
              data-click-handle={handle.id}
              data-selected={selected ? 'true' : 'false'}
              data-dragging={dragging ? 'true' : 'false'}
              role="button"
              tabIndex={0}
              aria-label={clickLabel}
              aria-pressed={selected}
              className={`pointer-events-auto touch-none outline-none ${cursorClass}`}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  editing.onSelect(handle.id);
                }
              }}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                const svg = svgRef.current;
                if (!svg) return;
                const { point: pointerStage } = clientToStage(svg, event);
                if (!isPointInReviewAnnotationSplitClip(output, splitScreen, pointerStage)) return;
                event.preventDefault();
                event.stopPropagation();
                editing.onSelect(handle.id);
                if (editing.disabled) return;
                gesture.current = {
                  pointerId: event.pointerId,
                  id: handle.id,
                  startClientX: event.clientX,
                  startClientY: event.clientY,
                  grabOffset: {
                    x: stagePoint.x - pointerStage.x,
                    y: stagePoint.y - pointerStage.y,
                  },
                  before: handle.point,
                  after: handle.point,
                  moved: false,
                  bypass: event.altKey,
                  lastTargetStage: null,
                  lastCssScale: null,
                  peers: handles.filter((peer) => peer.id !== handle.id).map((peer) => peer.point),
                  locks: {},
                };
                setDraggingId(handle.id);
                if (typeof svg.setPointerCapture === 'function') {
                  try {
                    svg.setPointerCapture(event.pointerId);
                  } catch {
                    // Synthetic test events may not register an active pointer id.
                  }
                }
              }}
            >
              <circle cx={stagePoint.x} cy={stagePoint.y} r={14} fill="transparent" />
              {selected ? (
                <circle
                  cx={stagePoint.x}
                  cy={stagePoint.y}
                  r={11}
                  fill="none"
                  stroke="var(--sniptale-color-surface-panel)"
                  strokeWidth={4}
                  opacity={0.75}
                  className="pointer-events-none"
                />
              ) : null}
              <circle
                cx={stagePoint.x}
                cy={stagePoint.y}
                r={selected ? 11 : 9}
                fill="none"
                stroke={
                  selected
                    ? 'var(--sniptale-color-canvas-selection)'
                    : 'var(--sniptale-color-text-primary)'
                }
                strokeWidth={selected ? 2.5 : 1.5}
                strokeDasharray={selected ? undefined : '3 2'}
                opacity={selected ? 1 : 0.85}
                className="pointer-events-none"
              />
              <circle
                cx={stagePoint.x}
                cy={stagePoint.y}
                r={selected ? 3.5 : 2.5}
                fill={
                  selected
                    ? 'var(--sniptale-color-canvas-selection)'
                    : 'var(--sniptale-color-surface-panel)'
                }
                stroke={
                  selected
                    ? 'var(--sniptale-color-surface-panel)'
                    : 'var(--sniptale-color-text-primary)'
                }
                strokeWidth={1.5}
                className="pointer-events-none"
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
