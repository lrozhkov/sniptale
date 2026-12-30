import { projectQuickEditPoint } from '../../features/video/composition/motion/spatial-geometry';
import type { CameraScreenPanel } from '../../features/video/project/camera/split';
import { graphicGroupFor } from '../../features/video/review/annotation-effects/graphic-groups';
import { prepareGraphicCopies } from '../../features/video/review/annotation-effects/shape';
import {
  graphicAttachment,
  reorderGraphicLayers,
  sharesStack,
  type ReviewAnnotationEffects,
} from '../../features/video/review/annotation-effects/types';
import {
  reviewAnnotationPlanePoint,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import type { ReviewAnnotationControls } from './annotation-effects-editor';
import {
  graphicBounds,
  graphicFrame,
  graphicProjection,
  moveGraphicFrame,
  type GraphicFrame,
  type GraphicOutline,
} from './graphic-frame';
import type { Box, Delta } from './graphic-layout';
import { applyGraphicPoses, frameTransform, type GraphicChange } from './graphic-pose';

type Plane = {
  geometry: ReviewAnnotationGeometry;
  splitScreen?: CameraScreenPanel | null | undefined;
};
export const graphicPlanes = new WeakMap<SVGSVGElement, Plane>();
export const graphicSelector = '[data-shape-id],[data-annotation-id],[data-graphic-text]';
export function graphicId(node: Element) {
  return (
    node.getAttribute('data-shape-id') ??
    node.getAttribute('data-annotation-id') ??
    node.getAttribute('data-graphic-text')
  );
}

export const graphicContours = new WeakMap<Element, (Delta & { radius?: number })[]>();

export type Body = GraphicOutline & {
  local: (delta: Delta) => Delta | null;
  viewport: ReviewAnnotationGeometry['viewport'];
  keyIds?: Map<string, string>;
};

type Binding = Pick<ReviewAnnotationControls, 'time' | 'segments'>;

function graphics(lane: ReviewAnnotationEffects) {
  return [...lane.instances, ...(lane.shapeClips ?? []), ...(lane.textClips ?? [])];
}

function localOffset(body: GraphicOutline, origin: Delta) {
  const projection = body.projection;
  const toPlane = (point: Delta) =>
    projection ? projectQuickEditPoint(projection.inverse, point) : point;
  const start = toPlane(origin);
  return ({ x, y }: Delta) => {
    const end = toPlane({ x: origin.x + x, y: origin.y + y });
    return (
      start &&
      end && {
        x: (end.x - start.x) / body.plane.width,
        y: (end.y - start.y) / body.plane.height,
      }
    );
  };
}

/** Measure the stage and each SVG once. Pointer samples only use the captured inverse. */
export function measureBodies(stage: HTMLElement, lane: ReviewAnnotationEffects) {
  const bodies = new Map<string, Body>();
  const frame = stage.getBoundingClientRect();
  const surfaces = new Map<
    SVGSVGElement,
    { box: Box; projections: Map<string, ReturnType<typeof graphicProjection>> }
  >();
  const clips = new Map(graphics(lane).map((c) => [c.id, c]));
  for (const node of stage.querySelectorAll(graphicSelector)) {
    const id = graphicId(node);
    const clip = id && clips.get(id);
    const svg = node.closest<SVGSVGElement>('[data-ui="gallery.videoReview.annotationOverlay"]');
    const plane = svg && graphicPlanes.get(svg);
    const contour = graphicContours.get(node);
    if (
      !id ||
      !clip ||
      !svg ||
      !plane ||
      !contour?.length ||
      !clip.enabled ||
      node.getAttribute('aria-disabled') === 'true'
    )
      continue;
    const { geometry, splitScreen } = plane;
    const attachment = graphicAttachment(clip);
    let surface = surfaces.get(svg);
    if (!surface) {
      const rect = geometry.layer ? frame : svg.getBoundingClientRect();
      surface = {
        box: {
          x: rect.left - frame.left,
          y: rect.top - frame.top,
          width: rect.width,
          height: rect.height,
        },
        projections: new Map(),
      };
      surfaces.set(svg, surface);
    }
    let projection = surface.projections.get(attachment);
    if (projection === undefined) {
      projection = graphicProjection(geometry, splitScreen, attachment, surface.box);
      surface.projections.set(attachment, projection);
    }
    if (!projection) continue;
    const points: NonNullable<GraphicOutline['points']> =
      attachment === 'viewport'
        ? contour
        : contour.flatMap((p) => reviewAnnotationPlanePoint(geometry, attachment, p) ?? []);
    if (points.length !== contour.length) continue;
    const projected: Delta[] = [];
    for (const { x, y, radius } of points) {
      const sample = radius
        ? [
            { x: x - radius, y },
            { x: x + radius, y },
            { x, y: y - radius },
            { x, y: y + radius },
          ]
        : [{ x, y }];
      for (const point of sample) {
        const p = projectQuickEditPoint(projection.matrix, point);
        if (p) projected.push(p);
      }
    }
    const box = graphicBounds(projected);
    if (
      !projected.length ||
      box.x + box.width < 0 ||
      box.x > frame.width ||
      box.y + box.height < 0 ||
      box.y > frame.height
    )
      continue;
    const outline = { id, box, projection, points, plane: geometry[attachment] };
    bodies.set(id, {
      ...outline,
      viewport: geometry.viewport,
      keyIds: new Map(),
      local: localOffset(outline, { x: box.x + box.width / 2, y: box.y + box.height / 2 }),
    });
  }
  return bodies;
}

/** Collapse a complete group into one snap and layout target, even on a partial time slice. */
export function graphicTargets(
  lane: ReviewAnnotationEffects,
  all: ReadonlyMap<string, Body>,
  ids: readonly string[]
): Body[] {
  const selected = new Set(ids);
  const seen = new Set<string>();
  const result: Body[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const group = graphicGroupFor(lane, id);
    if (!group || !group.members.every((member) => selected.has(member))) {
      const body = all.get(id);
      if (body) result.push(body);
      seen.add(id);
      continue;
    }
    const members = [id, ...group.members.filter((member) => member !== id)];
    for (const member of members) seen.add(member);
    const visible = members.flatMap((member) => all.get(member) ?? []);
    const first = visible[0];
    if (!first || visible.some((body) => body.projection !== first.projection)) continue;
    const body = { ...first, id, members };
    const frame = graphicFrame(lane, [body]);
    if (frame) {
      body.box = graphicBounds(frame.corners);
      body.points = frame.planeCorners;
      body.local = (delta) => {
        const moved = moveGraphicFrame(frame, delta);
        return moved && { x: moved.pose.x - frame.pose.x, y: moved.pose.y - frame.pose.y };
      };
    }
    result.push(body);
  }
  return result;
}

export function graphicTargetIds(bodies: readonly Body[]) {
  return bodies.flatMap((body) => body.members ?? [body.id]);
}

export function graphicStack(lane: ReviewAnnotationEffects, ids: readonly string[]) {
  const all = graphics(lane);
  const primary = all.find((c) => c.id === ids[0]);
  if (!primary) return [];
  const attachment = graphicAttachment(primary);
  const stack = all
    .filter(
      (clip) =>
        clip.graphicTrack === primary.graphicTrack &&
        sharesStack(clip, primary) &&
        graphicAttachment(clip) === attachment
    )
    .sort((a, b) => b.order - a.order)
    .map((c) => c.id);
  return ids.every((id) => stack.includes(id)) ? stack : [];
}

export function orderGraphics(
  lane: ReviewAnnotationEffects,
  ids: readonly string[],
  front: boolean
) {
  const stack = graphicStack(lane, ids);
  const selected = new Set(ids);
  return reorderGraphicLayers(
    lane,
    stack,
    [...stack].sort(
      (a, b) => (Number(selected.has(b)) - Number(selected.has(a))) * (front ? 1 : -1)
    )
  );
}

function addChange(
  changes: Map<string, GraphicChange>,
  body: Body,
  outer: GraphicChange['outer'],
  copies?: ReadonlyMap<string, string>
) {
  const change = {
    outer,
    plane: body.plane,
    persistent: !!body.members,
    ...(body.keyIds ? { keyIds: body.keyIds } : {}),
  };
  for (const id of body.members ?? [body.id]) {
    const target = copies ? copies.get(id) : id;
    if (!target || changes.has(target)) return false;
    changes.set(target, change);
  }
  return true;
}

/** All offsets refer to the same original picture, never to the preceding pointer sample. */
export function translateGraphics(
  before: ReviewAnnotationEffects,
  bodies: readonly Body[],
  offsets: readonly Delta[],
  binding: Binding,
  copies?: ReadonlyMap<string, string>,
  prepared?: ReviewAnnotationEffects | null,
  frame?: GraphicFrame | null
) {
  const lane = copies
    ? prepared === undefined
      ? prepareGraphicCopies(before, copies)
      : prepared
    : before;
  if (!lane || !bodies.length || bodies.length !== offsets.length) return null;
  const changes = new Map<string, GraphicChange>();
  const first = offsets[0]!;
  const common = frame && offsets.every(({ x, y }) => x === first.x && y === first.y);
  const moved = common && moveGraphicFrame(frame, first);
  if (common && !moved) return null;
  for (const [index, body] of bodies.entries()) {
    const delta =
      frame && moved
        ? { x: moved.pose.x - frame.pose.x, y: moved.pose.y - frame.pose.y }
        : body.local(offsets[index]!);
    if (!delta || !Number.isFinite(delta.x) || !Number.isFinite(delta.y)) return null;
    const aspect = body.plane.width / body.plane.height;
    if (!addChange(changes, body, { ...delta, aspect, scale: 1, rotation: 0 }, copies)) return null;
  }
  return applyGraphicPoses(lane, changes, binding);
}

/** Rotate or uniformly resize the original selection. Reject every member on any refusal. */
export function transformGraphics(
  before: ReviewAnnotationEffects,
  members: readonly Body[],
  frame: GraphicFrame,
  nextFrame: GraphicFrame,
  binding: Binding
) {
  if (
    !members.length ||
    frame.projection !== nextFrame.projection ||
    frame.plane.width !== nextFrame.plane.width ||
    frame.plane.height !== nextFrame.plane.height
  )
    return null;
  const outer = frameTransform(frame, nextFrame);
  const changes = new Map<string, GraphicChange>();
  for (const member of members) {
    if (member.projection !== frame.projection || !addChange(changes, member, outer)) return null;
  }
  return applyGraphicPoses(before, changes, binding);
}
