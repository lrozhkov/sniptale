import {
  invertQuickEditProjection,
  multiplyQuickEditProjections as multiply,
  projectQuickEditPoint,
  type QuickEditHomography,
} from '../../features/video/composition/motion/spatial-geometry';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import { graphicGroupFor } from '../../features/video/review/annotation-effects/graphic-groups';
import {
  graphicAttachment,
  type ReviewAnnotationEffects,
  type ReviewGraphicGroup,
} from '../../features/video/review/annotation-effects/types';
import {
  reviewAnnotationSplitScreenTransform,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import {
  clipCursorWindow,
  cursorRect,
  cursorWindow,
  projectCursorContour,
} from './cursor-visibility';
import type { Box, Delta } from './graphic-layout';
import { rotationAt, uniformScaleAt } from './preview-transform';

type Size = ReviewAnnotationGeometry['viewport'];
type Pose = Omit<ReviewGraphicGroup, 'id' | 'name' | 'members'>;
export type GraphicOrientation = Pick<Pose, 'rotation' | 'scale'>;
type Projection = { matrix: QuickEditHomography; inverse: QuickEditHomography };
type Point = Delta & { radius?: number };

/** Ink points are in plane pixels. Each round connector cap contributes its radius. */
export type GraphicOutline = {
  id: string;
  members?: string[];
  plane: Size;
  box: Box;
  points?: Point[];
  projection?: Projection;
};

export type GraphicFrame = {
  pose: Pose;
  plane: Size;
  projection?: Projection | undefined;
  planeCorners: Delta[];
  corners: Delta[];
};

/** Freeze the exact painting projection and CSS fit at the start of a gesture. */
export function graphicProjection(
  geometry: ReviewAnnotationGeometry,
  split: CameraScreenPanel | null | undefined,
  attachment: 'viewport' | 'content',
  surface: Box
): Projection | null {
  const size = geometry.layer?.stage ?? geometry.viewport;
  const pane = reviewAnnotationSplitScreenTransform(geometry.viewport, split);
  let matrix: QuickEditHomography = [
    surface.width / size.width,
    0,
    surface.x,
    0,
    surface.height / size.height,
    surface.y,
    0,
    0,
    1,
  ];
  if (geometry.layer) matrix = multiply(matrix, geometry.layer.matrix);
  if (pane) matrix = multiply(matrix, pane.matrix);
  if (attachment === 'content') matrix = multiply(matrix, geometry.contentToViewport);
  if (!matrix.every(Number.isFinite)) return null;
  const inverse = invertQuickEditProjection(matrix);
  return inverse ? { matrix, inverse } : null;
}

function rotate({ x, y }: Delta, angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return { x: x * c - y * s, y: y * c + x * s };
}

function boxCorners({ x, y, width, height }: Box) {
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
}

/** Compute bounds on the selected axes before applying the camera or fitting the stage. */
export function graphicBounds(points: Point[], rotation = 0): Box {
  const angle = (-rotation * Math.PI) / 180;
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (const point of points) {
    const { x, y } = angle ? rotate(point, angle) : point;
    const r = point.radius ?? 0;
    left = Math.min(left, x - r);
    right = Math.max(right, x + r);
    top = Math.min(top, y - r);
    bottom = Math.max(bottom, y + r);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Intersect the painted video with its panel and stage before placing a new region. */
export function visibleContentBounds(geometry: ReviewAnnotationGeometry): Box | null {
  const { layer, content, viewportToContent } = geometry;
  const window = layer
    ? projectCursorContour(
        clipCursorWindow(
          cursorWindow(geometry, layer.matrix),
          cursorRect({ x: 0, y: 0, ...layer.stage })
        ),
        multiply(viewportToContent, layer.inverse)
      )
    : cursorWindow(geometry, viewportToContent);
  const visible = clipCursorWindow(window, cursorRect({ x: 0, y: 0, ...content }));
  if (visible.length < 3) return null;
  const box = graphicBounds(
    visible.map(({ x, y }) => ({ x: x / content.width, y: y / content.height }))
  );
  return box.width > 0 && box.height > 0 ? box : null;
}

function projectFrame(
  { plane, projection }: Pick<GraphicFrame, 'plane' | 'projection'>,
  pose: Pose
): GraphicFrame | null {
  const { x, y, scale, rotation, width, height } = pose;
  if (
    ![x, y, scale, rotation, width, height].every(Number.isFinite) ||
    Math.abs(x) > 64 ||
    Math.abs(y) > 64 ||
    width < 1e-6 ||
    width > 64 ||
    height < 1e-6 ||
    height > 64 ||
    scale < 1e-6 ||
    scale > 1e6 ||
    Math.abs(rotation) > 360
  )
    return null;
  const w = width * plane.width,
    h = height * plane.height;
  const planeCorners = boxCorners({ x: -w / 2, y: -h / 2, width: w, height: h }).map((corner) => {
    const point = rotate(corner, (rotation * Math.PI) / 180);
    return { x: point.x + x * plane.width, y: point.y + y * plane.height };
  });
  const corners = projection
    ? planeCorners.map((point) => projectQuickEditPoint(projection.matrix, point))
    : planeCorners;
  return corners.every((point): point is Delta => point !== null)
    ? { pose, plane, projection, planeCorners, corners }
    : null;
}

function savedPose(group: ReviewGraphicGroup) {
  const { x, y, width, height, rotation, scale } = group;
  return { x, y, width, height, rotation, scale };
}

/** A saved group keeps its pivot when members leave the frame. Temporary selections keep axes. */
export function graphicFrame(
  lane: ReviewAnnotationEffects,
  members: readonly GraphicOutline[],
  orientation?: GraphicOrientation
): GraphicFrame | null {
  const first = members[0];
  if (!first) return null;
  const { plane, projection } = first;
  if (
    members.some(
      (body) =>
        body.projection !== projection ||
        body.plane.width !== plane.width ||
        body.plane.height !== plane.height
    )
  )
    return null;
  const clips = new Map(
    [...lane.instances, ...(lane.textClips ?? []), ...(lane.shapeClips ?? [])].map((clip) => [
      clip.id,
      clip,
    ])
  );
  const primary = clips.get(first.id);
  if (!primary || (primary.graphicTrack === null && lane.canvasGraphics?.locked)) return null;
  const attachment = graphicAttachment(primary);
  for (const body of members) {
    for (const id of body.members ?? [body.id]) {
      const clip = clips.get(id);
      if (
        !clip ||
        clip.graphicTrack !== primary.graphicTrack ||
        graphicAttachment(clip) !== attachment ||
        ('kind' in clip && clip.fullFrame)
      )
        return null;
    }
  }
  if (members.length === 1 && first.members) {
    const group = graphicGroupFor(lane, first.id);
    return group ? projectFrame(first, savedPose(group)) : null;
  }
  const { rotation, scale } = orientation ?? { rotation: 0, scale: 1 };
  const points = members.flatMap((body) => body.points ?? boxCorners(body.box));
  const box = graphicBounds(points, rotation);
  const center = rotate(
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    (rotation * Math.PI) / 180
  );
  return projectFrame(first, {
    x: center.x / plane.width,
    y: center.y / plane.height,
    width: box.width / plane.width,
    height: box.height / plane.height,
    rotation,
    scale,
  });
}

/** Inspector and keyboard changes specify an absolute scale and angle around the centre. */
export function editGraphicFrame(
  frame: GraphicFrame,
  change: Partial<GraphicOrientation>
): GraphicFrame | null {
  const { pose } = frame;
  const ratio = (change.scale ?? pose.scale) / pose.scale;
  return projectFrame(frame, {
    ...pose,
    ...change,
    width: pose.width * ratio,
    height: pose.height * ratio,
  });
}

function planePoint(frame: GraphicFrame, point: Delta) {
  return frame.projection ? projectQuickEditPoint(frame.projection.inverse, point) : point;
}

export function moveGraphicFrame(frame: GraphicFrame, delta: Delta): GraphicFrame | null {
  const { pose, plane, projection } = frame;
  const origin = { x: pose.x * plane.width, y: pose.y * plane.height };
  const start = projection ? projectQuickEditPoint(projection.matrix, origin) : origin;
  const end = start && planePoint(frame, { x: start.x + delta.x, y: start.y + delta.y });
  return end && projectFrame(frame, { ...pose, x: end.x / plane.width, y: end.y / plane.height });
}

/** Both pointer samples are in stage CSS pixels, with the original grab offset retained. */
export function handleGraphicFrame(
  frame: GraphicFrame,
  grip: 0 | 1 | 2 | 3 | 'rotate',
  start: Delta,
  point: Delta,
  keys: { ctrlKey: boolean; shiftKey: boolean }
): GraphicFrame | null {
  const from = planePoint(frame, start);
  const to = planePoint(frame, point);
  if (!from || !to) return null;
  const { pose, plane, planeCorners } = frame;
  if (grip === 'rotate') {
    const center = { x: pose.x * plane.width, y: pose.y * plane.height };
    const angle = rotationAt((pose.rotation * Math.PI) / 180, center, from, to, keys);
    return editGraphicFrame(frame, { rotation: (angle * 180) / Math.PI });
  }
  const pivot = planeCorners[(grip + 2) % 4]!;
  const ratio = uniformScaleAt(pivot, planeCorners[grip]!, from, to);
  return projectFrame(frame, {
    x: pose.x * ratio + ((1 - ratio) * pivot.x) / plane.width,
    y: pose.y * ratio + ((1 - ratio) * pivot.y) / plane.height,
    width: pose.width * ratio,
    height: pose.height * ratio,
    rotation: pose.rotation,
    scale: pose.scale * ratio,
  });
}
