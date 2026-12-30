import { rotationAt } from './preview-transform';
import {
  mapAnimationObjectPoint,
  mapAnimationScenePoint,
  type AnimationTemplate,
} from '@sniptale/runtime-contracts/animation-template';
import {
  computeQuickEditSceneLayout,
  computeCompositionLayout,
  computeQuickEditSceneCamera,
  computeQuickEditSpatialRasterLayout,
  computeQuickEditSpatialWindow,
  quickEditVisibleVideoTransform,
} from '../../features/video/review/advanced/scene';
import {
  invertQuickEditProjection,
  projectQuickEditPoint,
  quickEditPlaneProjection,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import {
  graphicAttachment,
  type ReviewAnnotationEffect,
  type ReviewShapeClip,
  type ReviewAnnotationTextClip,
} from '../../features/video/review/annotation-effects/types';
import {
  resolveReviewAnnotationEffectBox,
  resolveReviewAnnotationEffectControls,
  transformReviewAnnotationEffectAttachment,
} from '../../features/video/review/annotation-effects/layout';

import { cameraSplitScreenInverse } from '../../features/video/composition/camera-split';
import {
  hasCameraSplitScreenTransform,
  type CameraScreenPanel,
} from '../../features/video/project/camera/split';
import { arrowHeadSize } from '../../features/video/composition/draw/shape';
import {
  editablePropertyKey,
  MAX_PROPERTY_KEYS,
} from '../../features/video/project/motion/property-keys';
import {
  localRectanglePose,
  rectangleProperties,
  rectangleTransform,
  sampleLocalRectangle,
  sampleRectangle,
  setRectanglePoint,
  transformRectanglePose,
  validRectangleOuterTransform,
  type RectangleValues,
} from '../../features/video/project/motion/rectangle';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { reparentTitle } from '../../features/video/project/text/animated-title';
import { reviewShapeAt } from '../../features/video/review/annotation-effects/shape';
import {
  reviewTextMotionCenter,
  type sampleReviewAnnotationText,
} from '../../features/video/review/annotation-effects/text-animation';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';

type Size = { width: number; height: number };
type Point = { x: number; y: number };
type BodyBounds = { x: number; y: number; width: number; height: number };
const measuredBodies = new WeakMap<AnimationTemplate, Map<string, BodyBounds>>();
/** The editor measurement cache follows content and source identity, independently of parsed object references. */
export function reviewAnnotationBodyMeasurementKey(
  instance: Pick<ReviewAnnotationEffect, 'snapshotId'>,
  controls: Readonly<Record<string, unknown>>
) {
  return JSON.stringify([
    instance.snapshotId,
    Object.entries(controls).map(([key, value]) => [
      key,
      typeof value === 'number' ? Math.round(value * 1e7) / 1e7 : value,
    ]),
  ]);
}

/** Advisory reference bounds share the same source coordinate system as rendering and handles. */
export function setReviewAnnotationBodyBounds(
  document: AnimationTemplate,
  id: string,
  bounds: BodyBounds
) {
  let bodies = measuredBodies.get(document);
  if (!bodies) {
    bodies = new Map();
    measuredBodies.set(document, bodies);
  }
  bodies.set(id, bounds);
}
const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Canonical source/output mapping; CSS fitting never changes these attachment planes. */
export interface ReviewAnnotationGeometry {
  content: Size;
  sourceCrop?: { x: number; y: number; width: number; height: number };
  viewport: Size;
  /** Map the represented local viewport into the full CSS stage and back. */
  layer?: {
    outer?: ReviewAnnotationGeometry;
    stage: Size;
    matrix: QuickEditHomography;
    inverse: QuickEditHomography;
  };
  contentToViewport: QuickEditHomography;
  viewportToContent: QuickEditHomography;
  clip: {
    rect: { x: number; y: number; width: number; height: number };
    crop?: { x: number; y: number; width: number; height: number };
    radius: number;
    projection: QuickEditHomography;
  };
}

/** Same raster-local source affine and projected window as the prepared overlay painter. */
export function createReviewAnnotationGeometry(
  input: Parameters<typeof computeQuickEditSceneLayout>[0],
  framing?: Parameters<typeof computeCompositionLayout>[1]
): ReviewAnnotationGeometry | null {
  if (
    ![input.source.width, input.source.height, input.output.width, input.output.height].every(
      (value) => Number.isFinite(value) && value > 0
    )
  )
    return null;
  const layout = framing
    ? computeCompositionLayout(input, framing)
    : computeQuickEditSceneLayout(input);
  if (layout.windowRect.width <= 0 || layout.windowRect.height <= 0) return null;
  const raster = layout.spatial
    ? computeQuickEditSpatialRasterLayout(layout, input.background)
    : layout;
  const projection = layout.spatial
    ? quickEditPlaneProjection(
        layout.windowRect,
        computeQuickEditSpatialWindow(layout, input.background),
        layout.spatial
      )
    : identity;
  const video = raster.videoTransform;
  const sx = video.width / input.source.width,
    sy = video.height / input.source.height;
  const [a, b, c, d, e, f, g, h, i] = projection;
  const matrix: QuickEditHomography = [
    a * sx,
    b * sy,
    a * video.x + b * video.y + c,
    d * sx,
    e * sy,
    d * video.x + e * video.y + f,
    g * sx,
    h * sy,
    g * video.x + h * video.y + i,
  ];
  if (!matrix.every(Number.isFinite)) return null;
  const inverse = invertQuickEditProjection(matrix);
  if (!inverse) return null;
  const motion = computeQuickEditSceneCamera(
    raster,
    layout.spatial ? { ...input.background, zoomBehavior: 'fixed' } : input.background
  );
  const authoredWidth = input.canvas?.width ?? input.source.width;
  return {
    content: { width: input.source.width, height: input.source.height },
    viewport: { width: input.output.width, height: input.output.height },
    ...(layout.sourceCrop ? { sourceCrop: layout.sourceCrop } : {}),
    contentToViewport: matrix,
    viewportToContent: inverse,
    clip: {
      rect: motion.windowClip,
      ...(raster.sourceCrop ? { crop: quickEditVisibleVideoTransform(raster) } : {}),
      radius: input.background.enabled
        ? ((input.background.layout.cornerRadius * input.output.width) / authoredWidth) *
          motion.scale
        : 0,
      projection,
    },
  };
}

/** Rounded window shared by the projected selection and the visible cursor path. */
export function projectedRoundedWindow(
  rect: BodyBounds,
  radius: number,
  projection: QuickEditHomography
) {
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  const points: Point[] = [];
  for (const [x, y, start] of [
    [rect.x + rect.width - r, rect.y + r, -Math.PI / 2],
    [rect.x + rect.width - r, rect.y + rect.height - r, 0],
    [rect.x + r, rect.y + rect.height - r, Math.PI / 2],
    [rect.x + r, rect.y + r, Math.PI],
  ]) {
    if (x === undefined || y === undefined || start === undefined) continue;
    for (let index = 0; index <= (r ? 12 : 0); index++) {
      const angle = start + (index * Math.PI) / 24;
      const point = projectQuickEditPoint(projection, {
        x: x + r * Math.cos(angle),
        y: y + r * Math.sin(angle),
      });
      if (point) points.push(point);
    }
  }
  return points;
}

export function reviewAnnotationClipContours({ clip }: ReviewAnnotationGeometry) {
  const { rect, radius, projection } = clip;
  const points = projectedRoundedWindow(rect, radius, projection);
  const crop = clip.crop;
  const cropClip = crop
    ? [
        { x: crop.x, y: crop.y },
        { x: crop.x + crop.width, y: crop.y },
        { x: crop.x + crop.width, y: crop.y + crop.height },
        { x: crop.x, y: crop.y + crop.height },
      ]
        .map((point) => projectQuickEditPoint(projection, point))
        .filter((point) => point !== null)
    : null;
  return { window: points, crop: cropClip };
}

/** SVG clip paths share their projected outlines with cursor hit testing. */
export function reviewAnnotationClipPolygons(geometry: ReviewAnnotationGeometry) {
  const { window, crop } = reviewAnnotationClipContours(geometry);
  const points = (list: Point[]) => list.map(({ x, y }) => `${x},${y}`).join(' ');
  return { window: points(window), crop: crop && points(crop) };
}

/** Convert a canonical output pointer through the exact inverse of the painted content. */
export function reviewAnnotationPlanePoint(
  geometry: ReviewAnnotationGeometry,
  attachment: ReviewAnnotationEffect['attachment'],
  point: Point
) {
  return projectQuickEditPoint(
    attachment === 'content' ? geometry.viewportToContent : identity,
    point
  );
}

export function reviewAnnotationCanonicalPointer(
  svg: SVGSVGElement,
  geometry: ReviewAnnotationGeometry,
  event: Pick<PointerEvent, 'clientX' | 'clientY'>
): Point | null {
  const layer = geometry.layer;
  const surface = layer ? svg.closest('[data-ui="gallery.videoReview.stage"]') : svg;
  if (!surface) return null;
  const bounds = surface.getBoundingClientRect();
  if (!(bounds.width > 0 && bounds.height > 0)) return null;
  const size = layer?.stage ?? geometry.viewport;
  const point = {
    x: ((event.clientX - bounds.left) * size.width) / bounds.width,
    y: ((event.clientY - bounds.top) * size.height) / bounds.height,
  };
  return layer ? projectQuickEditPoint(layer.inverse, point) : point;
}

/** Apply screen-space keyboard movement before undoing a layer's mirror or perspective. */
export function reviewAnnotationLayerStep(
  layer: NonNullable<ReviewAnnotationGeometry['layer']>,
  start: Point,
  delta: Point
) {
  const point = projectQuickEditPoint(layer.matrix, start);
  return (
    point && projectQuickEditPoint(layer.inverse, { x: point.x + delta.x, y: point.y + delta.y })
  );
}

function mapBodyCorners<T>(bounds: BodyBounds, corner: (x: number, y: number) => T): T[] {
  return [
    corner(bounds.x, bounds.y),
    corner(bounds.x + bounds.width, bounds.y),
    corner(bounds.x + bounds.width, bounds.y + bounds.height),
    corner(bounds.x, bounds.y + bounds.height),
  ];
}

/** Shared visible body corners and fixed scene handles for canvas hit/contour interaction. */
export function reviewAnnotationBodyGeometry(
  instance: ReviewAnnotationEffect,
  document: AnimationTemplate,
  geometry: ReviewAnnotationGeometry
) {
  const plane = geometry[instance.attachment];
  const matrix = instance.attachment === 'content' ? geometry.contentToViewport : identity;
  const box = resolveReviewAnnotationEffectBox(instance.transform, plane);
  const bounds = measuredBodies.get(document)?.get(instance.id) ?? {
    x: 0,
    y: 0,
    width: document.animation.w,
    height: document.animation.h,
  };
  const corner = (x: number, y: number) =>
    projectQuickEditPoint(matrix, mapAnimationObjectPoint(document, box, { x, y }));
  const corners = mapBodyCorners(bounds, corner);
  if (corners.some((point) => !point)) return null;
  const effectiveControls = document.objectLayout?.handles?.every(
    (handle) => instance.anchors?.[handle.id]
  )
    ? resolveReviewAnnotationEffectControls(document, instance, plane)
    : null;
  const handles = (document.objectLayout?.handles ?? []).map((handle) => {
    const anchor = instance.anchors?.[handle.id];
    let point = anchor ? { x: anchor.x * plane.width, y: anchor.y * plane.height } : null;
    const x = effectiveControls?.[handle.xControl],
      y = effectiveControls?.[handle.yControl];
    if (point && typeof x === 'number' && typeof y === 'number') {
      const local = mapAnimationScenePoint(document, box, point);
      // Keep the original scene point exact when only the runtime's 1e-10 rounding differs.
      if (Math.abs(local.x - x) > 1e-7 || Math.abs(local.y - y) > 1e-7)
        point = mapAnimationObjectPoint(document, box, { x, y });
    }
    return {
      id: handle.id,
      label: handle.label,
      point: point ? projectQuickEditPoint(matrix, point) : null,
    };
  });
  return {
    corners: corners.filter((point): point is Point => point !== null),
    handles,
    box,
    origin: mapAnimationObjectPoint(document, box, { x: bounds.x, y: bounds.y }),
    size: {
      width: (bounds.width * box.width) / document.animation.w,
      height: (bounds.height * box.height) / document.animation.h,
    },
    center: mapAnimationObjectPoint(document, box, {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2,
    }),
    plane,
  };
}

/** Inspector and canvas gestures use the visible body, not the transparent source artboard. */
export function changeReviewAnnotationBodyTransform(
  instance: ReviewAnnotationEffect,
  document: AnimationTemplate,
  geometry: ReviewAnnotationGeometry,
  change: { x?: number; y?: number; width?: number; height?: number; rotation?: number },
  pivotOverride?: Point
): ReviewAnnotationEffect['transform'] {
  const body = reviewAnnotationBodyGeometry(instance, document, geometry);
  const before = instance.transform;
  if (!body) return before;
  const plane = geometry[instance.attachment];
  if (change.width !== undefined || change.height !== undefined) {
    const aspect = (document.animation.w * plane.height) / (document.animation.h * plane.width);
    const requestedWidth =
      change.width !== undefined
        ? (before.width * change.width * plane.width) / body.size.width
        : ((before.height * change.height! * plane.height) / body.size.height) * aspect;
    const width = Math.max(
      Math.max(1e-6, 1e-6 * aspect),
      Math.min(Math.min(16, 16 * aspect), requestedWidth)
    );
    const height = width / aspect;
    const sx = width / before.width,
      sy = height / before.height;
    const pivot = pivotOverride ?? body.origin;
    const cx = (before.x + before.width / 2) * plane.width,
      cy = (before.y + before.height / 2) * plane.height;
    // Scale the center offset in the body's local axes, including imported stretched placements.
    const cos = Math.cos(before.rotation),
      sin = Math.sin(before.rotation);
    const dx = cx - pivot.x,
      dy = cy - pivot.y;
    const localX = (dx * cos + dy * sin) * sx,
      localY = (-dx * sin + dy * cos) * sy;
    return {
      ...before,
      width,
      height,
      x: (pivot.x + localX * cos - localY * sin) / plane.width - width / 2,
      y: (pivot.y + localX * sin + localY * cos) / plane.height - height / 2,
    };
  }

  if (change.rotation !== undefined) {
    const delta = change.rotation - before.rotation;
    const dx = (before.x + before.width / 2) * plane.width - body.center.x;
    const dy = (before.y + before.height / 2) * plane.height - body.center.y;
    if (Math.hypot(dx, dy) <= Number.EPSILON * Math.max(plane.width, plane.height) * 8)
      return { ...before, rotation: change.rotation };
    return {
      ...before,
      rotation: change.rotation,
      x:
        (body.center.x + dx * Math.cos(delta) - dy * Math.sin(delta)) / plane.width -
        before.width / 2,
      y:
        (body.center.y + dx * Math.sin(delta) + dy * Math.cos(delta)) / plane.height -
        before.height / 2,
    };
  }
  return {
    ...before,
    x: before.x + (change.x === undefined ? 0 : change.x - body.origin.x / plane.width),
    y: before.y + (change.y === undefined ? 0 : change.y - body.origin.y / plane.height),
  };
}

/** Preserve exact bodies or locally flatten perspective, keeping every independent anchor exact. */
export function convertReviewAnnotationAttachment(
  instance: ReviewAnnotationEffect,
  attachment: ReviewAnnotationEffect['attachment'],
  geometry: ReviewAnnotationGeometry
): ReviewAnnotationEffect | null {
  if (attachment === instance.attachment) return instance;
  const matrix =
    instance.attachment === 'content' ? geometry.contentToViewport : geometry.viewportToContent;
  const from = geometry[instance.attachment],
    to = geometry[attachment];
  const transform = transformReviewAnnotationEffectAttachment(instance.transform, from, to, matrix);
  if (!transform) return null;
  const anchors: Record<string, Point> = {};
  for (const [id, anchor] of Object.entries(instance.anchors ?? {})) {
    const point = projectQuickEditPoint(matrix, {
      x: anchor.x * from.width,
      y: anchor.y * from.height,
    });
    if (!point) return null;
    const normalized = { x: point.x / to.width, y: point.y / to.height };
    if (
      ![normalized.x, normalized.y].every(
        (value) => Number.isFinite(value) && value >= -16 && value <= 16
      )
    )
      return null;
    anchors[id] = normalized;
  }
  return { ...instance, attachment, transform, ...(instance.anchors ? { anchors } : {}) };
}

/** Legacy text clips omit attachment and live on the canonical viewport plane. */
export function reviewTitlePlacement(
  clip: ReviewAnnotationTextClip,
  shapes: readonly ReviewShapeClip[] | undefined,
  time: number,
  segments: readonly ReviewTimeSegment[] | undefined,
  viewport: Size | undefined
) {
  if (!clip.parent) return clip;
  const item = shapes?.find((c) => c.id === clip.parent?.id);
  const frame = item && reviewShapeAt(item, time, segments);
  return frame && viewport
    ? reparentTitle(clip, shapeParent(clip.parent.id, frame), frame, viewport)
    : null;
}

export function reviewAnnotationTextAttachment(
  clip: Pick<ReviewAnnotationTextClip, 'attachment'>
): ReviewAnnotationEffect['attachment'] {
  return clip.attachment ?? 'viewport';
}

/** Preserve center, apparent size and font scale when switching a text clip between planes. */
export function convertReviewAnnotationTextAttachment(
  clip: ReviewAnnotationTextClip,
  attachment: ReviewAnnotationEffect['attachment'],
  geometry: ReviewAnnotationGeometry
): ReviewAnnotationTextClip | null {
  const current = reviewAnnotationTextAttachment(clip);
  if (attachment === current) return clip;
  const matrix = current === 'content' ? geometry.contentToViewport : geometry.viewportToContent;
  const from = geometry[current],
    to = geometry[attachment];
  const transform = transformReviewAnnotationEffectAttachment(clip.transform, from, to, matrix);
  if (!transform || !Number.isFinite(clip.transform.height) || clip.transform.height <= 0)
    return null;
  const fontSize = clip.fontSize * (transform.height / clip.transform.height);
  if (!Number.isFinite(fontSize) || fontSize < 0.005 || fontSize > 0.5) return null;
  return { ...clip, attachment, transform, fontSize };
}

/** Projected corners of a measured text selection box on the canonical viewport plane. */
export function reviewAnnotationTextSelectionCorners(
  transform: ReviewAnnotationTextClip['transform'],
  bounds: BodyBounds,
  attachment: ReviewAnnotationEffect['attachment'],
  geometry: ReviewAnnotationGeometry
): Point[] | null {
  const plane = geometry[attachment];
  const matrix = attachment === 'content' ? geometry.contentToViewport : identity;
  const centerX = (transform.x + transform.width / 2) * plane.width;
  const centerY = (transform.y + transform.height / 2) * plane.height;
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  const corner = (x: number, y: number) =>
    projectQuickEditPoint(matrix, {
      x: centerX + x * cos - y * sin,
      y: centerY + x * sin + y * cos,
    });
  const corners = mapBodyCorners(bounds, corner);
  return corners.every((point): point is Point => point !== null) ? corners : null;
}

type TextMotion = NonNullable<ReturnType<typeof sampleReviewAnnotationText>>['motion'];

/** Match the local text paint order. Shadow ink contributes to groups, outside the body handles. */
export function reviewTextBodyBounds(
  clip: ReviewAnnotationTextClip,
  bounds: BodyBounds,
  motion: Pick<TextMotion, 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY'>,
  geometry: ReviewAnnotationGeometry
) {
  const { transform } = clip;
  const attachment = reviewAnnotationTextAttachment(clip);
  const plane = geometry[attachment];
  const center = reviewTextMotionCenter(clip, motion, plane);
  const offset = {
    x: center.x - (transform.x + transform.width / 2) * plane.width,
    y: center.y - (transform.y + transform.height / 2) * plane.height,
  };
  const pose = {
    ...transform,
    x: transform.x + offset.x / plane.width,
    y: transform.y + offset.y / plane.height,
    rotation: transform.rotation + motion.rotation,
  };
  const area = {
    x: bounds.x * motion.scaleX,
    y: bounds.y * motion.scaleY,
    width: bounds.width * motion.scaleX,
    height: bounds.height * motion.scaleY,
  };
  const corners = reviewAnnotationTextSelectionCorners(pose, area, attachment, geometry);
  if (!corners) return null;
  const shadow = clip.appearance?.shadow;
  let ink = corners;
  if (shadow?.enabled && shadow.opacity > 0) {
    const font = clip.fontSize * plane.height;
    // Use the same four blur radii as local GPU material padding.
    const padding = 4 * shadow.blur * font * Math.max(motion.scaleX, motion.scaleY);
    const shade = {
      x: area.x + shadow.x * font * motion.scaleX - padding,
      y: area.y + shadow.y * font * motion.scaleY - padding,
      width: area.width + 2 * padding,
      height: area.height + 2 * padding,
    };
    const points = reviewAnnotationTextSelectionCorners(pose, shade, attachment, geometry);
    if (points) ink = [...corners, ...points];
  }
  return { center, offset, rotation: pose.rotation, area, corners, ink };
}

/** Keep the persisted scene handle and the sandbox's declared local controls equivalent. */
function constrainReviewAnnotationAnchor(
  instance: ReviewAnnotationEffect,
  document: AnimationTemplate,
  geometry: ReviewAnnotationGeometry,
  id: string,
  point: Point
) {
  const handle = document.objectLayout?.handles?.find((handle) => handle.id === id);
  if (!handle || !instance.anchors || ![point.x, point.y].every(Number.isFinite)) return null;
  const plane = geometry[instance.attachment],
    box = resolveReviewAnnotationEffectBox(instance.transform, plane);
  const local = mapAnimationScenePoint(document, box, point);
  const clamp = (controlId: string, value: number) => {
    const control = document.controls.find((control) => control.id === controlId);
    if (control?.kind !== 'number') return null;
    return Math.max(control.min ?? -Infinity, Math.min(control.max ?? Infinity, value));
  };
  const x = clamp(handle.xControl, local.x),
    y = clamp(handle.yControl, local.y);
  if (x === null || y === null) return null;
  const admitted = mapAnimationObjectPoint(document, box, { x, y });
  return {
    ...instance.anchors,
    [id]: { x: admitted.x / plane.width, y: admitted.y / plane.height },
  };
}

/** A bound numeric handle field changes its fixed scene anchor, not an instance control override. */
export function changeReviewAnnotationBoundControl(
  instance: ReviewAnnotationEffect,
  document: AnimationTemplate,
  geometry: ReviewAnnotationGeometry,
  controlId: string,
  value: number
): ReviewAnnotationEffect['anchors'] | null {
  const layout = document.objectLayout;
  const handle = layout?.handles?.find(
    (item) => item.xControl === controlId || item.yControl === controlId
  );
  if (!layout || !handle || !instance.anchors || !Number.isFinite(value)) return null;
  const plane = geometry[instance.attachment];
  const controls = resolveReviewAnnotationEffectControls(document, instance, plane);
  const x = controlId === handle.xControl ? value : controls[handle.xControl];
  const y = controlId === handle.yControl ? value : controls[handle.yControl];
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  const point = mapAnimationObjectPoint(
    document,
    resolveReviewAnnotationEffectBox(instance.transform, plane),
    { x, y }
  );
  return constrainReviewAnnotationAnchor(instance, document, geometry, handle.id, point);
}

/** Computes an admitted drag on its canonical plane; the overlay owns capture and transaction lifetime. */
export function previewReviewAnnotationDrag(args: {
  modifiers?: { ctrlKey: boolean; shiftKey: boolean };
  instance: ReviewAnnotationEffect;
  document: AnimationTemplate;
  geometry: ReviewAnnotationGeometry;
  start: Point;
  point: Point;
  kind: 'move' | 'resize' | 'rotate' | { anchor: string } | { resize: 0 | 1 | 2 | 3 };
}): Partial<Pick<ReviewAnnotationEffect, 'transform' | 'anchors'>> | undefined {
  const { instance, start, point, geometry, kind, document } = args;
  if (point.x === start.x && point.y === start.y) return;
  const plane = geometry[instance.attachment];
  const before = instance.transform;
  if (typeof kind === 'object' && 'anchor' in kind) {
    const projected = reviewAnnotationBodyGeometry(instance, document, geometry)?.handles.find(
      (handle) => handle.id === kind.anchor
    )?.point;
    const anchor =
      projected && reviewAnnotationPlanePoint(geometry, instance.attachment, projected);
    if (!anchor) return;
    const anchors = constrainReviewAnnotationAnchor(instance, document, geometry, kind.anchor, {
      x: anchor.x + point.x - start.x,
      y: anchor.y + point.y - start.y,
    });
    return anchors ? { anchors } : undefined;
  }
  if (kind === 'move') {
    return {
      transform: {
        ...before,
        x: before.x + (point.x - start.x) / plane.width,
        y: before.y + (point.y - start.y) / plane.height,
      },
    };
  }
  if (kind === 'rotate') {
    const center = reviewAnnotationBodyGeometry(instance, document, geometry)?.center;
    if (!center) return;
    const rotation = rotationAt(before.rotation, center, start, point, args.modifiers);
    return {
      transform: changeReviewAnnotationBodyTransform(instance, document, geometry, {
        rotation: Math.atan2(Math.sin(rotation), Math.cos(rotation)),
      }),
    };
  }
  {
    const shape = reviewAnnotationBodyGeometry(instance, document, geometry);
    const index = typeof kind === 'object' ? kind.resize : 2;
    const corner = shape?.corners[index],
      opposite = shape?.corners[(index + 2) % 4];
    const pivot = opposite && reviewAnnotationPlanePoint(geometry, instance.attachment, opposite);
    const handle = corner && reviewAnnotationPlanePoint(geometry, instance.attachment, corner);
    if (!shape || !pivot || !handle) return;
    const cos = Math.cos(before.rotation),
      sin = Math.sin(before.rotation);
    const dx = handle.x - pivot.x,
      dy = handle.y - pivot.y;
    const localX = dx * cos + dy * sin,
      localY = -dx * sin + dy * cos;
    const moveX = (point.x - start.x) * cos + (point.y - start.y) * sin;
    const moveY = -(point.x - start.x) * sin + (point.y - start.y) * cos;
    const sx = 1 + moveX / localX,
      sy = 1 + moveY / localY;
    const scale = Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy;
    return {
      transform: changeReviewAnnotationBodyTransform(
        instance,
        document,
        geometry,
        { width: (shape.size.width * Math.max(0.001, scale)) / plane.width },
        pivot
      ),
    };
  }
}

function magnetAnchors(corners: Point[]) {
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    x: [minX, (minX + maxX) / 2, maxX],
    y: [minY, (minY + maxY) / 2, maxY],
  };
}

export function reviewAnnotationMagnetAnchors(
  instance: ReviewAnnotationEffect,
  document: AnimationTemplate,
  geometry: ReviewAnnotationGeometry
) {
  const shape = reviewAnnotationBodyGeometry(instance, document, geometry);
  if (!shape) return null;
  const points = shape.corners.map((point) =>
    reviewAnnotationPlanePoint(geometry, instance.attachment, point)
  );
  return points.every((point): point is Point => !!point) ? magnetAnchors(points) : null;
}

/** Body geometry and rotated axis bounds in the shape's own plane. */
export function reviewShapeBodyBounds(
  clip: Pick<ReviewShapeClip, 'kind' | 'strokeWidth' | 'headSize'>,
  frame: RectangleValues,
  viewport: Size
) {
  const box = rectangleTransform(frame, viewport);
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const strokeWidth = Math.max(1, clip.strokeWidth ?? 4);
  const arrowSize = clip.kind === 'arrow' ? (clip.headSize ?? arrowHeadSize(strokeWidth)) : 0;
  const halfWidth = box.width / 2;
  const halfHeight =
    clip.kind === 'line' ? strokeWidth / 2 : clip.kind === 'arrow' ? arrowSize / 2 : box.height / 2;
  const rad = (box.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const point = (lx: number, ly: number) => ({
    x: center.x + lx * cos - ly * sin,
    y: center.y + lx * sin + ly * cos,
  });
  const corners = [
    point(-halfWidth, -halfHeight),
    point(halfWidth, -halfHeight),
    point(halfWidth, halfHeight),
    point(-halfWidth, halfHeight),
  ];
  // Handles stay on the endpoints. Group bounds include round caps and the actual head triangle.
  const ink =
    clip.kind === 'line' || clip.kind === 'arrow'
      ? [
          { ...point(-halfWidth, 0), radius: strokeWidth / 2 },
          {
            ...point(Math.max(-halfWidth, halfWidth - arrowSize * 0.65), 0),
            radius: strokeWidth / 2,
          },
          ...(arrowSize
            ? [
                point(halfWidth, 0),
                point(halfWidth - arrowSize, arrowSize / 2),
                point(halfWidth - arrowSize, -arrowSize / 2),
              ]
            : []),
        ]
      : corners;
  const radius =
    clip.kind === 'rectangle'
      ? Math.max(0, Math.min(frame.radius, box.width / 2, box.height / 2))
      : 0;
  return {
    box,
    center,
    strokeWidth,
    arrowSize,
    halfHeight,
    corners,
    ink,
    radius,
    anchors: magnetAnchors(corners),
  };
}

/** Keep rotation in source pixels before the camera projects the region into a quadrilateral. */
export function reviewShapeSelectionBounds(
  clip: ReviewShapeClip,
  frame: RectangleValues,
  geometry: ReviewAnnotationGeometry
) {
  const attachment = graphicAttachment(clip);
  const bounds = reviewShapeBodyBounds(clip, frame, geometry[attachment]);
  if (attachment === 'viewport') return bounds;
  const project = (point: Point) => projectQuickEditPoint(geometry.contentToViewport, point);
  const center = project(bounds.center);
  const corners = bounds.corners.map(project);
  if (!center || !corners.every((point): point is Point => !!point)) return null;
  return { ...bounds, center, corners, ink: corners };
}

/** Apply a normalized translation to a shape clip at clip-local time, preserving keyframes. */
export function applyReviewShapeMove(
  clip: ReviewShapeClip,
  at: number,
  dx: number,
  dy: number
): ReviewShapeClip {
  if (clip.fullFrame || !Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0))
    return clip;
  const frame = sampleRectangle(clip, clip, at);
  return applyShapePose(clip, at, { x: frame.x + dx, y: frame.y + dy });
}

export function applyShapePose(
  clip: ReviewShapeClip,
  at: number,
  pose: Partial<Pick<RectangleValues, 'x' | 'y' | 'width' | 'height' | 'rotation'>>
) {
  return tryShapePose(clip, at, pose, false) ?? clip;
}

/** A batch either admits every changed channel at this local time or refuses the whole edit. */
export function tryShapePose(
  clip: ReviewShapeClip,
  at: number,
  pose: Partial<Pick<RectangleValues, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'radius'>>,
  exact: boolean,
  keyIds?: Map<string, string>
) {
  if (clip.fullFrame || !Number.isFinite(at) || at < 0 || at > clip.end - clip.start) return null;
  const frame = sampleLocalRectangle(clip, clip, at);
  const local = clip.outer
    ? localRectanglePose({ ...transformRectanglePose(frame, clip.outer), ...pose }, clip.outer)
    : pose;
  let next = clip;
  for (const axis of ['x', 'y', 'width', 'height', 'rotation', 'radius'] as const) {
    const raw = local[axis];
    if (raw === undefined || (axis === 'rotation' && pose.rotation === undefined)) continue;
    // A round trip through a rotated group can return 350° as -10°. Preserve the curve.
    if (axis === 'rotation' && clip.outer && Math.abs((raw - frame.rotation) % 360) < 1e-12)
      continue;
    const rule = rectangleProperties[axis];
    if (!Number.isFinite(raw)) return null;
    if (Math.abs(raw - frame[axis]) < 1e-12) continue;
    if (exact && !rule.accepts(raw)) return null;
    const value = Math.max(rule.min, Math.min(rule.max, raw));
    if (Math.abs(value - frame[axis]) < 1e-12) continue;
    const curve = clip.keys?.[axis];
    if (!curve) {
      next = { ...next, [axis]: value };
      continue;
    }
    const key = editablePropertyKey(curve, at);
    if (!key && curve.length >= MAX_PROPERTY_KEYS) return null;
    const changed = [...curve];
    setRectanglePoint(changed, key?.at ?? at, value, undefined, undefined, () => {
      const id = keyIds?.get(axis) ?? crypto.randomUUID();
      keyIds?.set(axis, id);
      return id;
    });
    if (!key) changed.sort((a, b) => a.at - b.at);
    next = { ...next, keys: { ...next.keys, [axis]: changed } };
  }
  return next.outer && !validRectangleOuterTransform(next.outer, next) ? null : next;
}

/** Freeze alignment targets once per drag from active peers on the same plane. */
export function reviewShapeMagnetTargets(
  selected: ReviewShapeClip,
  shapes: readonly { clip: ReviewShapeClip; frame: RectangleValues }[],
  instances: readonly { instance: ReviewAnnotationEffect; document: AnimationTemplate }[],
  geometry: ReviewAnnotationGeometry
): { x: number[]; y: number[] } {
  const attachment = graphicAttachment(selected);
  const plane = geometry[attachment];
  const targets = {
    x: [0, plane.width / 2, plane.width],
    y: [0, plane.height / 2, plane.height],
  };
  for (const { clip, frame } of shapes) {
    if (
      clip.id === selected.id ||
      !clip.enabled ||
      clip.fullFrame ||
      frame.opacity <= 0 ||
      graphicAttachment(clip) !== attachment
    )
      continue;
    const { anchors } = reviewShapeBodyBounds(clip, frame, plane);
    targets.x.push(...anchors.x);
    targets.y.push(...anchors.y);
  }
  for (const { instance, document } of instances) {
    if (instance.id === selected.id || !instance.enabled || instance.attachment !== attachment)
      continue;
    const anchors = reviewAnnotationMagnetAnchors(instance, document, geometry);
    if (!anchors) continue;
    targets.x.push(...anchors.x);
    targets.y.push(...anchors.y);
  }
  return targets;
}

export type ReviewMagnetAxisLock = { target: number; anchor: number };

const MAGNET_CAPTURE_CSS_PX = 6;
const MAGNET_HOLD_CSS_PX = 10;

/** Resolve one-axis magnet lock with strict <6 CSS px capture and <=10 CSS px hold hysteresis. */
export function resolveReviewMagnetAxisLock(args: {
  anchors: readonly number[];
  targets: readonly number[];
  previous?: ReviewMagnetAxisLock | undefined;
  distance: (anchor: number, target: number) => number;
}): ReviewMagnetAxisLock | undefined {
  const { anchors, targets, previous, distance } = args;
  if (
    previous &&
    anchors[previous.anchor] !== undefined &&
    distance(anchors[previous.anchor]!, previous.target) <= MAGNET_HOLD_CSS_PX
  ) {
    return previous;
  }
  let best: ReviewMagnetAxisLock | undefined;
  let nearest = MAGNET_CAPTURE_CSS_PX;
  for (const target of targets) {
    for (const [anchor, value] of anchors.entries()) {
      const delta = distance(value, target);
      if (delta < nearest) {
        nearest = delta;
        best = { target, anchor };
      }
    }
  }
  return best;
}

type MagnetAxis = 'x' | 'y';

/** Test distances on screen and return a correction in the graphic's attachment plane. */
export function reviewMagnetAlignment(
  args: {
    geometry: ReviewAnnotationGeometry;
    size: Size;
    targets: Record<MagnetAxis, number[]>;
    locks: Partial<Record<MagnetAxis, ReviewMagnetAxisLock>>;
  },
  attachment: ReviewAnnotationEffect['attachment'],
  box: Record<MagnetAxis, number[]>,
  axis: MagnetAxis
) {
  const { geometry, size, targets, locks } = args;
  const plane = geometry[attachment];
  const center = box[axis === 'x' ? 'y' : 'x'][1];
  if (center === undefined) return null;
  const project = (value: number, other: number) => {
    const point = axis === 'x' ? { x: value, y: other } : { x: other, y: value };
    return attachment === 'content'
      ? projectQuickEditPoint(geometry.contentToViewport, point)
      : point;
  };
  const distance = (anchor: number, target: number) => {
    const start = project(anchor, center);
    const end = project(target, center);
    if (!start || !end) return Infinity;
    if (geometry.layer && attachment === 'content') {
      const first = projectQuickEditPoint(geometry.layer.matrix, start);
      const last = projectQuickEditPoint(geometry.layer.matrix, end);
      return first && last ? Math.hypot(last.x - first.x, last.y - first.y) : Infinity;
    }
    return Math.hypot(
      ((end.x - start.x) * size.width) / geometry.viewport.width,
      ((end.y - start.y) * size.height) / geometry.viewport.height
    );
  };
  const lock = resolveReviewMagnetAxisLock({
    anchors: box[axis],
    targets: targets[axis],
    previous: locks[axis],
    distance,
  });
  if (!lock) return null;
  const start = project(lock.target, 0);
  const end = project(lock.target, axis === 'x' ? plane.height : plane.width);
  if (!start || !end) return null;
  const length = axis === 'x' ? plane.width : plane.height;
  const shift = (lock.target - box[axis][lock.anchor]!) / length;
  return { lock, shift, guide: { start, end } };
}

/** Snap a shape move in CSS pixels using the same 6px capture / 10px hold hysteresis as overlays. */
export function snapReviewShapeMove(args: {
  clip: ReviewShapeClip;
  at: number;
  dx: number;
  dy: number;
  geometry: ReviewAnnotationGeometry;
  size: Size;
  targets: { x: number[]; y: number[] };
  locks: Partial<Record<'x' | 'y', ReviewMagnetAxisLock>>;
  active: boolean;
}) {
  const moved = applyReviewShapeMove(args.clip, args.at, args.dx, args.dy);
  const locks: Partial<Record<'x' | 'y', ReviewMagnetAxisLock>> = {};
  const guides: { start: Point; end: Point }[] = [];
  if (!args.active || args.clip.fullFrame || !(args.size.width > 0 && args.size.height > 0))
    return { clip: moved, locks, guides };
  const attachment = graphicAttachment(moved);
  const plane = args.geometry[attachment];
  const movedFrame = sampleRectangle(moved, moved, args.at);
  const box = reviewShapeBodyBounds(moved, movedFrame, plane).anchors;
  const delta = { x: args.dx, y: args.dy };
  for (const axis of ['x', 'y'] as const) {
    const snap = reviewMagnetAlignment(args, attachment, box, axis);
    if (!snap || !rectangleProperties[axis].accepts(movedFrame[axis] + snap.shift)) continue;
    delta[axis] += snap.shift;
    locks[axis] = snap.lock;
    guides.push(snap.guide);
  }
  const snapped =
    delta.x === args.dx && delta.y === args.dy
      ? moved
      : applyReviewShapeMove(args.clip, args.at, delta.x, delta.y);
  return { clip: snapped, locks, guides };
}

export interface ReviewAnnotationSplitScreenTransform {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  matrix: QuickEditHomography;
  inverse: QuickEditHomography;
  clipRect: { x: number; y: number; width: number; height: number };
  svgTransform: string;
}

/** Project canonical foreground coordinates into an active split screen pane without duplicating split layout math. */
export function reviewAnnotationSplitScreenTransform(
  viewport: Size,
  splitScreen?: CameraScreenPanel | null
): ReviewAnnotationSplitScreenTransform | null {
  if (
    !hasCameraSplitScreenTransform(splitScreen) ||
    !(viewport.width > 0 && viewport.height > 0) ||
    !(splitScreen.width > 0 && splitScreen.height > 0) ||
    ![splitScreen.x, splitScreen.y, splitScreen.width, splitScreen.height].every(Number.isFinite)
  )
    return null;
  const tx = splitScreen.x * viewport.width;
  const ty = splitScreen.y * viewport.height;
  const sx = splitScreen.width;
  const sy = splitScreen.height;
  const matrix: QuickEditHomography = [sx, 0, tx, 0, sy, ty, 0, 0, 1];
  const inverse = cameraSplitScreenInverse(splitScreen, viewport);
  const clipLeft = splitScreen.clip ? splitScreen.clip.x * viewport.width : 0;
  const clipTop = splitScreen.clip ? splitScreen.clip.y * viewport.height : 0;
  const clipRight = splitScreen.clip
    ? (splitScreen.clip.x + splitScreen.clip.width) * viewport.width
    : viewport.width;
  const clipBottom = splitScreen.clip
    ? (splitScreen.clip.y + splitScreen.clip.height) * viewport.height
    : viewport.height;
  const left = Math.max(0, tx, clipLeft);
  const top = Math.max(0, ty, clipTop);
  const right = Math.min(viewport.width, tx + sx * viewport.width, clipRight);
  const bottom = Math.min(viewport.height, ty + sy * viewport.height, clipBottom);
  return {
    tx,
    ty,
    sx,
    sy,
    matrix,
    inverse,
    clipRect: {
      x: left,
      y: top,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
    },
    svgTransform: `translate(${tx} ${ty}) scale(${sx} ${sy})`,
  };
}

/** Map a canonical viewport point into its displayed split-screen stage coordinates. */
export function projectReviewAnnotationSplitPoint(
  viewport: Size,
  splitScreen: CameraScreenPanel | null | undefined,
  point: Point
): Point {
  const split = reviewAnnotationSplitScreenTransform(viewport, splitScreen);
  return split ? (projectQuickEditPoint(split.matrix, point) ?? point) : point;
}

/** Map a stage output pointer back into canonical viewport coordinates through the split inverse. */
export function unprojectReviewAnnotationSplitPoint(
  viewport: Size,
  splitScreen: CameraScreenPanel | null | undefined,
  point: Point
): Point | null {
  const split = reviewAnnotationSplitScreenTransform(viewport, splitScreen);
  return split ? projectQuickEditPoint(split.inverse, point) : point;
}

/** Reject stage pointers outside the visible split-screen clip so webcam panes stay unobstructed. */
export function isPointInReviewAnnotationSplitClip(
  viewport: Size,
  splitScreen: CameraScreenPanel | null | undefined,
  point: Point
): boolean {
  const split = reviewAnnotationSplitScreenTransform(viewport, splitScreen);
  if (!split) return true;
  const { x, y, width, height } = split.clipRect;
  return (
    width > 0 &&
    height > 0 &&
    point.x >= x &&
    point.x <= x + width &&
    point.y >= y &&
    point.y <= y + height
  );
}
