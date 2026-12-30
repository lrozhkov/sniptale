// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { projectQuickEditPoint } from '../../features/video/composition/motion/spatial-geometry';
import {
  createReviewPrivacy,
  createReviewRectangle,
} from '../../features/video/review/annotation-effects/shape';
import {
  reviewShapeBodyBounds,
  type ReviewAnnotationGeometry,
} from './annotation-effects-geometry';
import {
  editGraphicFrame,
  graphicBounds,
  graphicFrame,
  graphicProjection,
  handleGraphicFrame,
  moveGraphicFrame,
  visibleContentBounds,
} from './graphic-frame';
import { graphicContours, graphicPlanes, measureBodies } from './graphic-transform';

const plane = { width: 1000, height: 500 };
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const geometry: ReviewAnnotationGeometry = {
  viewport: plane,
  content: plane,
  contentToViewport: [...identity],
  viewportToContent: [...identity],
  clip: { rect: { ...plane, x: 0, y: 0 }, radius: 0, projection: [...identity] },
};
const a = createReviewRectangle(0, 5, 0);
const b = createReviewRectangle(0, 5, 1);
const lane = { enabled: true, instances: [], shapeClips: [a, b] };
const boxes = [
  { id: a.id, plane, box: { x: 100, y: 50, width: 300, height: 200 } },
  { id: b.id, plane, box: { x: 500, y: 150, width: 400, height: 300 } },
];
const keys = { ctrlKey: false, shiftKey: false };

it('places a privacy region inside the cropped, zoomed and clipped video', () => {
  const panel: ReviewAnnotationGeometry = {
    ...geometry,
    contentToViewport: [2, 0, -500, 0, 2, -250, 0, 0, 1],
    viewportToContent: [0.5, 0, 250, 0, 0.5, 125, 0, 0, 1],
    clip: { ...geometry.clip, crop: { x: 100, y: 50, width: 800, height: 400 } },
    layer: {
      stage: plane,
      matrix: [1, 0, 300, 0, 1, -100, 0, 0, 1],
      inverse: [1, 0, -300, 0, 1, 100, 0, 0, 1],
    },
  };
  const visible = visibleContentBounds(panel)!;
  // The visible part of the panel is x = 100..700 and y = 100..450 before undoing zoom.
  expect(visible.x).toBeCloseTo(0.3, 10);
  expect(visible.y).toBeCloseTo(0.35, 10);
  expect(visible.width).toBeCloseTo(0.3, 10);
  expect(visible.height).toBeCloseTo(0.35, 10);
  const hidden = { ...panel.layer!, stage: { width: 200, height: 100 } };
  expect(visibleContentBounds({ ...panel, layer: hidden })).toBeNull();
});

it('measures a region through the source camera and unprojects a CSS drag once', () => {
  const stage = document.createElement('div');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const target = document.createElementNS(svg.namespaceURI, 'polygon');
  svg.setAttribute('data-ui', 'gallery.videoReview.annotationOverlay');
  const region = createReviewPrivacy(0, 5, 2, 'blur');
  target.setAttribute('data-shape-id', region.id);
  svg.append(target);
  stage.append(svg);
  graphicPlanes.set(svg, {
    geometry: {
      ...geometry,
      contentToViewport: [2, 0, -500, 0, 2, -250, 0, 0, 1],
      viewportToContent: [0.5, 0, 250, 0, 0.5, 125, 0, 0, 1],
    },
  });
  const rect = new DOMRect(0, 0, 500, 250);
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(rect);
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(rect);
  graphicContours.set(target, [
    { x: 200, y: 100 },
    { x: 800, y: 400 },
  ]);
  const body = measureBodies(stage, { ...lane, shapeClips: [region] }).get(region.id)!;
  expect(body.box).toEqual({ x: 100, y: 50, width: 300, height: 150 });
  expect(body.points).toEqual([
    { x: 350, y: 175 },
    { x: 650, y: 325 },
  ]);
  expect(body.local({ x: 20, y: -25 })).toEqual({ x: 0.02, y: -0.05 });
});

it('captures one SVG fit and one inverse for all pointer samples, including split screen', () => {
  const stage = document.createElement('div');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('data-ui', 'gallery.videoReview.annotationOverlay');
  stage.append(svg);
  graphicPlanes.set(svg, {
    geometry,
    splitScreen: { x: 0.25, y: 0, width: 0.5, height: 1 },
  });
  const stageRead = vi
    .spyOn(stage, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(10, 20, 600, 300));
  const svgRead = vi
    .spyOn(svg, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(60, 45, 500, 250));
  for (const { id, box } of boxes) {
    const node = document.createElementNS(svg.namespaceURI, 'path');
    node.setAttribute('data-shape-id', id);
    svg.append(node);
    graphicContours.set(node, [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
    ]);
  }
  const members = [...measureBodies(stage, lane).values()];
  expect(members).toHaveLength(2);
  expect(members[0]!.projection).toBe(members[1]!.projection);
  const frame = graphicFrame(lane, members)!;
  expect(frame.pose).toEqual({ x: 0.5, y: 0.5, width: 0.8, height: 0.8, scale: 1, rotation: 0 });
  expect(frame.corners[0]).toEqual({ x: 200, y: 50 });
  expect(frame.corners[2]).toEqual({ x: 400, y: 250 });
  for (const x of [1, 5, 17, -10]) {
    const delta = { x, y: -2 * x };
    expect(members[0]!.local(delta)!.x).toBeCloseTo(x / 250, 12);
    expect(moveGraphicFrame(frame, delta)!.pose.y).toBeCloseTo(0.5 - x / 125, 12);
  }
  const rotated = handleGraphicFrame(frame, 'rotate', { x: 325, y: 150 }, { x: 325, y: 200 }, keys);
  expect(rotated!.pose.rotation).toBeCloseTo(45, 10);
  expect(stageRead).toHaveBeenCalledTimes(1);
  expect(svgRead).toHaveBeenCalledTimes(1);
});

it.each([0, 1, 2, 3] as const)(
  'retains the opposite pivot and pointer offset through a perspective projection at grip %s',
  (grip) => {
    const projection = graphicProjection(
      {
        ...geometry,
        layer: {
          stage: plane,
          matrix: [1, 0, 0, 0, 1, 0, 0.0003, 0, 1],
          inverse: [1, 0, 0, 0, 1, 0, -0.0003, 0, 1],
        },
      },
      undefined,
      'viewport',
      { x: 10, y: 20, width: 500, height: 250 }
    )!;
    const original = graphicFrame(
      lane,
      boxes.map((item) => ({ ...item, projection }))
    )!;
    const frame = editGraphicFrame(original, { rotation: -32 })!;
    const index = (grip + 2) % 4;
    const corner = frame.planeCorners[grip]!;
    const other = frame.planeCorners[index]!;
    const pointer = (factor: number) =>
      projectQuickEditPoint(projection.matrix, {
        x: other.x + (corner.x - other.x) * factor + 2,
        y: other.y + (corner.y - other.y) * factor - 5,
      })!;
    const next = handleGraphicFrame(frame, grip, pointer(1), pointer(1.25), keys)!;
    expect(next.pose.scale).toBeCloseTo(1.25, 10);
    expect(next.pose.width).toBeCloseTo(1, 10);
    expect(next.pose.height).toBeCloseTo(1, 10);
    expect(next.pose.rotation).toBe(-32);
    expect(next.corners[index]!.x).toBeCloseTo(frame.corners[index]!.x, 9);
    expect(next.corners[index]!.y).toBeCloseTo(frame.corners[index]!.y, 9);
    const remeasured = graphicFrame(
      lane,
      boxes.map((item, i) => ({
        ...item,
        projection,
        points: next.planeCorners.slice(i * 2, i * 2 + 2),
      })),
      next.pose
    )!;
    expect(remeasured.pose.width).toBeCloseTo(1, 10);
    expect(remeasured.pose.height).toBeCloseTo(1, 10);
    expect(handleGraphicFrame(frame, grip, pointer(1), pointer(-1), keys)).toBeNull();
  }
);

it('fits round caps and the scaled arrow triangle on the selected axes', () => {
  const pose = { ...a, x: 0.1, y: 0.2, width: 0.1, height: 0.2, rotation: 90 };
  const line = reviewShapeBodyBounds({ kind: 'line', strokeWidth: 6 }, pose, plane);
  const arrow = reviewShapeBodyBounds({ kind: 'arrow', strokeWidth: 2, headSize: 6 }, pose, plane);
  expect(graphicBounds(line.ink).height).toBeCloseTo(106, 10);
  expect(graphicBounds(arrow.ink).width).toBeCloseTo(6, 10);
  expect(graphicBounds(arrow.ink, 90).width).toBeCloseTo(101, 10);
});

it('refuses full-frame members, singular projections and out-of-range poses', () => {
  expect(graphicFrame({ ...lane, shapeClips: [{ ...a, fullFrame: true }, b] }, boxes)).toBeNull();
  expect(
    graphicProjection(geometry, null, 'viewport', { x: 0, y: 0, width: 0, height: 5 })
  ).toBeNull();
  const frame = graphicFrame(lane, boxes)!;
  expect(editGraphicFrame(frame, { scale: Number.NaN })).toBeNull();
  expect(editGraphicFrame(frame, { rotation: 361 })).toBeNull();
  expect(editGraphicFrame(frame, { scale: 0 })).toBeNull();
  expect(moveGraphicFrame(frame, { x: 1e5, y: 0 })).toBeNull();
});
