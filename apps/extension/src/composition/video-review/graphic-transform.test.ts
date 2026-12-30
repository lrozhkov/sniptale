import { expect, it } from 'vitest';
import { graphicKinds } from '@sniptale/runtime-contracts/video/rectangle';
import { MAX_PROPERTY_KEYS } from '../../features/video/project/motion/property-keys';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import {
  groupGraphics,
  ungroupGraphics,
} from '../../features/video/review/annotation-effects/graphic-groups';
import {
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
  prepareGraphicCopies,
  reviewShapeAt,
  switchReviewShape,
} from '../../features/video/review/annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { parseReviewAnnotationEffects } from '../../features/video/review/annotation-effects/validation';
import { editGraphicFrame, graphicFrame } from './graphic-frame';
import {
  graphicStack,
  graphicTargets,
  graphicTargetIds,
  orderGraphics,
  transformGraphics,
  translateGraphics,
  type Body,
} from './graphic-transform';
import { reviewTitlePlacement } from './annotation-effects-geometry';

const viewport = { width: 1000, height: 500 };
const clock = { time: 2, segments: [] };
function body(id: string, scale = 1): Body {
  return {
    id,
    viewport,
    plane: viewport,
    box: { x: 0, y: 0, ...viewport },
    local: ({ x, y }) => ({ x: x / viewport.width / scale, y: y / viewport.height / scale }),
  };
}
const effect: ReviewAnnotationEffect = {
  id: 'effect',
  snapshotId: 's',
  enabled: true,
  start: 1,
  end: 5,
  order: 1,
  attachment: 'content',
  controls: {},
  transform: { x: 0.1, y: 0.2, width: 0.5, height: 0.4, rotation: 0 },
};
const title = createReviewAnnotationTextClip('title', 'Caption', 1, 5, 2);
it.each(graphicKinds)(
  'moves %s, text and an effect in their own planes without retiming',
  (kind) => {
    const shape = switchReviewShape(createReviewRectangle(1, 5, 0), kind);
    const lane = { enabled: true, instances: [effect], textClips: [title], shapeClips: [shape] };
    const members = [body(shape.id), body(title.id), body(effect.id, 2)];
    const after = translateGraphics(
      lane,
      members,
      members.map(() => ({ x: 10, y: 5 })),
      clock
    )!;
    expect(after.shapeClips![0]!.x).toBeCloseTo(shape.x + 0.01, 10);
    expect(after.textClips![0]!.transform.y).toBeCloseTo(title.transform.y + 0.01, 10);
    expect(after.instances[0]!.transform.x).toBeCloseTo(effect.transform.x + 0.005, 10);
    expect(after.instances[0]).toMatchObject({ start: 1, end: 5, snapshotId: 's' });
    expect(
      translateGraphics(
        lane,
        [members[0]!, { ...members[1]!, local: () => null }],
        [
          { x: 1, y: 0 },
          { x: 1, y: 0 },
        ],
        clock
      )
    ).toBeNull();
  }
);
it('duplicates links and keys and only translates the attached title once', () => {
  const shape = editRectangleKeys(createReviewRectangle(1, 5, 0), [
    { property: 'x', at: 1, value: 0.25 },
  ]);
  const text = { ...title, parent: shapeParent(shape.id, { ...shape, x: 0.25 }) };
  const lane = {
    enabled: true,
    shapeClips: [shape],
    textClips: [text],
    instances: [
      { ...effect, layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 0 } } },
    ],
  };
  const members = [body(title.id), body(shape.id), body(effect.id)];
  const copies = new Map(members.map((m) => [m.id, m.id + 'copy']));
  const after = translateGraphics(
    lane,
    members,
    members.map(() => ({ x: 20, y: 10 })),
    clock,
    copies
  )!;
  const copy = after.shapeClips![1]!;
  expect(copy.keys!.x![0]!.id).not.toBe(shape.keys!.x![0]!.id);
  expect(copy.keys!.x![0]!.value).toBeCloseTo(0.27, 10);
  expect(after.instances[1]!.layerStyle!.mask!.sourceId).toBe(copy.id);
  expect(after.textClips![1]!.parent!.id).toBe(copy.id);
  const placed = reviewTitlePlacement(after.textClips![1]!, after.shapeClips, 2, [], viewport)!;
  expect(placed.transform.x).toBeCloseTo(title.transform.x + 0.02, 10);
  expect(after.textClips![0]).toBe(text);
  expect(copy.order).toBeLessThan(after.textClips![1]!.order);
});
it('orders privacy regions separately and only groups compatible planes', () => {
  const cover = createReviewPrivacy(1, 5, 0, 'cover');
  const blur = createReviewPrivacy(1, 5, 3, 'blur');
  const other = { ...createReviewPrivacy(1, 5, 4, 'cover'), graphicTrack: 'other' };
  const shape = createReviewRectangle(1, 5, 2);
  const lane = {
    enabled: true,
    shapeClips: [cover, shape, blur, other],
    instances: [effect],
  };
  expect(graphicStack(lane, [cover.id])).toEqual([blur.id, cover.id]);
  expect(orderGraphics(lane, [cover.id, effect.id], true)).toBe(lane);
  const next = orderGraphics(lane, [cover.id], true);
  expect(next.shapeClips!.find((item) => item.id === cover.id)?.order).toBe(3);
  expect(next.shapeClips!.find((item) => item.id === other.id)).toBe(other);
  expect(graphicFrame(lane, [body(cover.id), body(shape.id)])).toBeNull();
  const members = [body(cover.id), body(blur.id)];
  const frame = graphicFrame(lane, members)!;
  const rotated = editGraphicFrame(frame, { rotation: 90 })!;
  const after = transformGraphics(lane, members, frame, rotated, clock)!;
  expect(after.shapeClips![0]).toMatchObject({ rotation: 90, privacy: cover.privacy });
  expect(after.shapeClips![2]).toMatchObject({ rotation: 90, privacy: blur.privacy });
  const copies = translateGraphics(
    lane,
    members,
    members.map(() => ({ x: 10, y: -5 })),
    clock,
    new Map([
      [cover.id, 'cover-copy'],
      [blur.id, 'blur-copy'],
    ])
  )!;
  expect(copies.shapeClips!.find((clip) => clip.id === 'cover-copy')).toMatchObject({
    privacy: cover.privacy,
    x: cover.x + 0.01,
  });
  expect(copies.shapeClips!.find((clip) => clip.id === 'blur-copy')?.privacy).toEqual(blur.privacy);
});

it('reorders a compatible stack as a block and refuses different attachment planes', () => {
  const shape = createReviewRectangle(1, 5, 0);
  const last = createReviewRectangle(1, 5, 3);
  const lane = {
    enabled: true,
    shapeClips: [shape, last],
    textClips: [title],
    instances: [effect],
  };
  expect(orderGraphics(lane, [shape.id, effect.id], true)).toBe(lane);
  const next = orderGraphics(lane, [shape.id, title.id], true);
  expect(next.shapeClips!.map((c) => c.id)).toEqual([last.id, shape.id]);
  expect(next.textClips![0]!.order).toBe(3);
});

it.each([false, true])(
  'carries scene anchors through a projected translation (copy=%s)',
  (copy) => {
    const anchored = { ...effect, anchors: { tip: { x: 0.25, y: 0.35 } } };
    const lane = { enabled: true, instances: [anchored] };
    const next = translateGraphics(
      lane,
      [body(effect.id, 2)],
      [{ x: 20, y: -10 }],
      clock,
      copy ? new Map([[effect.id, 'copy']]) : undefined
    )!;
    const moved = next.instances.at(-1)!;
    expect(moved.anchors!['tip']!.x).toBeCloseTo(0.26, 10);
    expect(moved.anchors!['tip']!.y).toBeCloseTo(0.34, 10);
    expect(anchored.anchors.tip).toEqual({ x: 0.25, y: 0.35 });
    if (copy) expect(next.instances[0]).toBe(anchored);
  }
);

const groupPose = {
  id: 'group',
  name: 'Group',
  x: 0.5,
  y: 0.5,
  width: 0.8,
  height: 0.6,
  rotation: 0,
  scale: 1,
};

type Box = { x: number; y: number; width: number; height: number };
// In a 2:1 frame a clockwise quarter turn maps (u,v) to (-v/2,2u) in normalized units.
function expectQuarterTurn(before: Box, after: Box, dx = 0, dy = 0) {
  expect(after.width).toBeCloseTo(before.width * 1.5, 10);
  expect(after.height).toBeCloseTo(before.height * 1.5, 10);
  expect(after.x + after.width / 2).toBeCloseTo(
    0.5 - (before.y + before.height / 2 - 0.5) * 0.75 + dx,
    10
  );
  expect(after.y + after.height / 2).toBeCloseTo(
    0.5 + (before.x + before.width / 2 - 0.5) * 3 + dy,
    10
  );
}

it('scales and turns mixed graphics, anchors, masks and thin arrowheads in physical pixels', () => {
  const shape = { ...createReviewRectangle(1, 5, 0), x: 0.14, radius: 8, rotation: 18 };
  const arrow = {
    ...switchReviewShape(createReviewRectangle(1, 5, 3), 'arrow'),
    strokeWidth: 2,
    y: 0.14,
  };
  const anchored = {
    ...effect,
    attachment: 'viewport' as const,
    anchors: { tip: { x: 0.25, y: 0.35 } },
    layerStyle: { mask: { sourceId: shape.id, inverted: true, feather: 4 } },
  };
  const lane = {
    enabled: true,
    shapeClips: [shape, arrow],
    textClips: [title],
    instances: [anchored],
  };
  const members = [body(shape.id), body(arrow.id), body(title.id), body(effect.id)];
  const frame = graphicFrame(lane, members)!;
  const next = editGraphicFrame(frame, { scale: 1.5, rotation: 90 })!;
  const after = transformGraphics(lane, members, frame, next, clock)!;
  expect(parseReviewAnnotationEffects(after)).toEqual(after);
  expectQuarterTurn(shape, after.shapeClips![0]!);
  expectQuarterTurn(arrow, after.shapeClips![1]!);
  expectQuarterTurn(title.transform, after.textClips![0]!.transform);
  expectQuarterTurn(effect.transform, after.instances[0]!.transform);
  expect(after.shapeClips![0]).toMatchObject({ rotation: 108, radius: 12, start: 1, end: 5 });
  expect(after.shapeClips![1]).toMatchObject({ rotation: 90, strokeWidth: 3, headSize: 15 });
  expect(after.textClips![0]).toMatchObject({
    fontSize: title.fontSize * 1.5,
    motionRotation: Math.PI / 2,
    transform: { rotation: Math.PI / 2 },
    text: title.text,
    entrance: title.entrance,
  });
  const moved = after.instances[0]!;
  expect(moved.transform.rotation).toBeCloseTo(Math.PI / 2, 10);
  expect(moved.anchors!['tip']!.x).toBeCloseTo(0.6125, 10);
  expect(moved.anchors!['tip']!.y).toBeCloseTo(-0.25, 10);
  expect(moved.layerStyle!.mask).toEqual({ sourceId: shape.id, inverted: true, feather: 6 });
  expect(anchored.layerStyle.mask.feather).toBe(4);
});

function animatedShape() {
  return editRectangleKeys(createReviewRectangle(1, 5, 0), [
    { property: 'x', at: 0, value: 0.12, speed: { start: 1, end: 0 } },
    { property: 'x', at: 3, value: 0.4 },
    { property: 'y', at: 0.5, value: 0.32, transition: 'hold' },
    { property: 'y', at: 1.4, value: 0.41 },
    { property: 'width', at: 0, value: 0.25 },
    { property: 'width', at: 2.5, value: 0.5 },
    { property: 'radius', at: 0, value: 5 },
    { property: 'radius', at: 2, value: 15 },
  ]);
}

it('updates the displayed time on each keyed channel and reuses new IDs across drag samples', () => {
  const shape = animatedShape();
  const lane = { enabled: true, instances: [], textClips: [title], shapeClips: [shape] };
  const members = [{ ...body(shape.id), keyIds: new Map<string, string>() }, body(title.id)];
  const frame = graphicFrame(lane, members)!;
  const sample = (scale: number) =>
    transformGraphics(
      lane,
      members,
      frame,
      editGraphicFrame(frame, { scale, rotation: 90 })!,
      clock
    )!.shapeClips![0]!;
  const first = sample(1.25);
  const last = sample(1.5);
  expectQuarterTurn(reviewShapeAt(shape, 2)!, reviewShapeAt(last, 2)!);
  for (const axis of ['x', 'y', 'width', 'radius'] as const) {
    expect(last.keys![axis]!.filter((point) => point.at !== 1)).toEqual(shape.keys![axis]);
    const id = first.keys![axis]!.find((point) => point.at === 1)!.id;
    expect(last.keys![axis]!.find((point) => point.at === 1)!.id).toBe(id);
  }
  expect(last.keys!.radius![1]!.value).toBeCloseTo(15, 10);
  expect(last.rotation).toBe(90);
  expect(last.outer).toBeUndefined();
  expect(shape.keys!.x).toHaveLength(2);
});

function savedFamily() {
  const shape = animatedShape();
  const hidden = {
    ...switchReviewShape(createReviewRectangle(3, 5, 1), 'arrow'),
    strokeWidth: 2,
    x: 0.1,
  };
  const child = {
    ...title,
    parent: shapeParent(shape.id, reviewShapeAt(shape, 1)!),
    layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 2 } },
  };
  const members = [hidden.id, shape.id, child.id];
  const lane = groupGraphics(
    { enabled: true, instances: [], shapeClips: [shape, hidden], textClips: [child] },
    { ...groupPose, members }
  )!;
  const visible = new Map([
    [shape.id, body(shape.id)],
    [child.id, body(child.id)],
  ]);
  const targets = graphicTargets(lane, visible, members);
  const frame = graphicFrame(lane, targets)!;
  return { shape, hidden, child, lane, targets, frame, members };
}

it('keeps hidden members, independent curves and attached labels through save and ungroup', () => {
  const { shape, hidden, child, lane, targets, frame, members } = savedFamily();
  expect(targets).toHaveLength(1);
  expect(targets[0]!.id).toBe(hidden.id);
  expect(graphicTargetIds(targets)).toEqual(members);
  expect(frame.pose.width).toBe(0.8);
  const turn = editGraphicFrame(frame, { scale: 1.5, rotation: 90 })!;
  const rotated = transformGraphics(lane, targets, frame, turn, clock)!;
  const moved = translateGraphics(
    rotated,
    targets,
    [{ x: 30, y: -25 }],
    clock,
    undefined,
    undefined,
    turn
  )!;
  expect(moved.shapeClips![0]!.keys).toBe(shape.keys);
  expect(moved.graphicGroups![0]).toMatchObject({
    x: 0.53,
    y: 0.45,
    rotation: 90,
    scale: 1.5,
    members,
  });
  const saved = parseReviewAnnotationEffects(JSON.parse(JSON.stringify(moved)))!;
  const detached = ungroupGraphics(saved, groupPose.id)!;
  expect(detached.graphicGroups).toBeUndefined();
  expect(detached.shapeClips![0]!.keys).toEqual(shape.keys);
  expect(detached.shapeClips![1]).toMatchObject({ start: 3, end: 5, headSize: 15 });
  expectQuarterTurn(hidden, detached.shapeClips![1]!, 0.03, -0.05);
  expect(detached.textClips![0]).toMatchObject({
    parent: child.parent,
    motionRotation: Math.PI / 2,
    layerStyle: { mask: { sourceId: shape.id, feather: 3 } },
  });
  for (const time of [1, 1.25, 1.5, 2, 2.399, 2.4, 3.75, 4.99]) {
    const before = reviewShapeAt(shape, time)!;
    const after = reviewShapeAt(detached.shapeClips![0]!, time)!;
    expectQuarterTurn(before, after, 0.03, -0.05);
    expect(after.radius).toBeCloseTo(before.radius * 1.5, 10);
    const original = reviewTitlePlacement(child, lane.shapeClips, time, [], viewport)!;
    const label = reviewTitlePlacement(
      detached.textClips![0]!,
      detached.shapeClips,
      time,
      [],
      viewport
    )!;
    expectQuarterTurn(original.transform, label.transform, 0.03, -0.05);
    expect(label.fontSize).toBeCloseTo(original.fontSize * 1.5, 10);
    expect(label.transform.rotation).toBeCloseTo(Math.PI / 2, 10);
  }
});

it('prepares one independent group and its links for the entire Alt drag', () => {
  const { shape, lane, targets, members, frame } = savedFamily();
  const copies = new Map(members.map((id) => [id, id + '-copy']));
  const prepared = prepareGraphicCopies(lane, copies, () => 'copy-group')!;
  const sample = (x: number) =>
    translateGraphics(lane, targets, [{ x, y: 0 }], clock, copies, prepared, frame)!;
  const first = sample(10);
  const last = sample(40);
  const clone = last.shapeClips!.find((item) => item.id === copies.get(shape.id))!;
  expect(last.graphicGroups).toHaveLength(2);
  expect(last.graphicGroups![0]).toBe(lane.graphicGroups[0]);
  expect(last.graphicGroups![1]).toMatchObject({
    id: 'copy-group',
    members: [...copies.values()],
    x: 0.54,
  });
  expect(clone.keys).toBe(first.shapeClips!.find((item) => item.id === clone.id)!.keys);
  expect(clone.keys!.x![0]!.id).not.toBe(shape.keys!.x![0]!.id);
  expect(last.textClips![1]).toMatchObject({
    parent: { id: clone.id },
    layerStyle: { mask: { sourceId: clone.id } },
  });
  expect(last.shapeClips![0]).toBe(shape);
  expect(parseReviewAnnotationEffects(last)).not.toBeNull();
});

it('rejects a mixed plane, full curve, oversized label or mask as one operation', () => {
  const shape = createReviewRectangle(1, 5, 0);
  const lane = { enabled: true, shapeClips: [shape], instances: [], textClips: [title] };
  const members = [body(shape.id), body(title.id)];
  expect(graphicFrame({ ...lane, instances: [effect] }, [...members, body(effect.id)])).toBeNull();
  const frame = graphicFrame(lane, members)!;
  const next = editGraphicFrame(frame, { scale: 2, rotation: 20 })!;
  const full = editRectangleKeys(
    shape,
    Array.from({ length: MAX_PROPERTY_KEYS }, (_, index) => ({
      property: 'x' as const,
      at: index / 512,
      value: 0.1,
    }))
  );
  const masked = {
    ...title,
    layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 40 } },
  };
  for (const input of [
    { ...lane, shapeClips: [full] },
    { ...lane, textClips: [{ ...title, fontSize: 0.45 }] },
    { ...lane, textClips: [masked] },
  ]) {
    const before = structuredClone(input);
    expect(transformGraphics(input, members, frame, next, clock)).toBeNull();
    expect(input).toEqual(before);
  }
});

it('duplicates an ungrouped label in place or by Alt drag without moving its existing parent', () => {
  const shape = createReviewRectangle(1, 5, 0);
  const clip = {
    ...title,
    parent: shapeParent(shape.id, shape),
    layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 1 } },
  };
  const lane = { enabled: true, shapeClips: [shape], textClips: [clip], instances: [] };
  const ids = new Map([[clip.id, 'copy']]);
  const prepared = prepareGraphicCopies(lane, ids)!;
  for (const draft of [undefined, prepared]) {
    const after = translateGraphics(lane, [body(clip.id)], [{ x: 20, y: 10 }], clock, ids, draft)!;
    const copied = after.textClips![1]!;
    expect(after.shapeClips).toEqual([shape]);
    expect(after.textClips![0]).toBe(clip);
    expect(copied.id).toBe('copy');
    expect(copied.parent?.id).toBe(shape.id);
    expect(copied.layerStyle?.mask?.sourceId).toBe(shape.id);
    const placed = reviewTitlePlacement(copied, after.shapeClips, 2, [], viewport)!;
    expect(placed.transform.x).toBeCloseTo(clip.transform.x + 0.02, 10);
    expect(placed.transform.y).toBeCloseTo(clip.transform.y + 0.02, 10);
    expect(parseReviewAnnotationEffects(after)).not.toBeNull();
  }
});
