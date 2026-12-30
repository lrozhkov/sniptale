import { expect, it } from 'vitest';
import { followShape, shapeParent } from '../../project/motion/shape-parent';
import { buildReviewTimeMap } from '../timeline';
import {
  canGroupGraphics,
  copyGraphicGroups,
  expandGraphicGroups,
  graphicCopyMembers,
  graphicFamily,
  graphicGroupFor,
  groupGraphics,
  ungroupGraphics,
} from './graphic-groups';
import {
  copyReviewGroup,
  createReviewRectangle,
  editRectangleKeys,
  prepareGraphicCopies,
  reviewShapeAt,
  splitReviewRectangle,
  switchReviewShape,
} from './shape';
import { createReviewAnnotationTextClip } from './text-animation';
import { removeReviewGraphics, type ReviewAnnotationEffects } from './types';
import { parseReviewAnnotationEffects } from './validation';

const segments = buildReviewTimeMap(16, []);
const viewport = { width: 1280, height: 720 };
const outer = { x: 0.25, y: -0.15, rotation: 30, aspect: 16 / 9, scale: 1.2 };

function fixture() {
  const shape = editRectangleKeys(createReviewRectangle(0, 4, 0), [
    { property: 'x', at: 0, value: 0.1, transition: 'ease-in-out' },
    { property: 'x', at: 4, value: 0.6 },
  ]);
  const title = createReviewAnnotationTextClip('title', 'Caption', 0, 4, 2);
  title.parent = shapeParent(shape.id, reviewShapeAt(shape, 0)!);
  const arrow = switchReviewShape(createReviewRectangle(1, 2, 1), 'arrow');
  const other = createReviewAnnotationTextClip('other', 'Other', 1, 3, 3);
  const lane: ReviewAnnotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [shape, arrow],
    textClips: [title, other],
  };
  const group = {
    id: 'group',
    name: 'Caption and arrow',
    members: [shape.id, title.id, arrow.id],
    x: 0.5,
    y: 0.5,
    width: 0.6,
    height: 0.25,
    rotation: 0,
    scale: 1,
  };
  return { lane, shape, title, arrow, other, group };
}

it('retains the sampled poses and drawing order on reopen and dissolution, including hidden slices', () => {
  const { lane, shape, title, arrow, group, other } = fixture();
  const before = structuredClone(lane);
  const grouped = groupGraphics(lane, group)!;
  expect(grouped.shapeClips).toBe(lane.shapeClips);
  expect(grouped.textClips).toBe(lane.textClips);
  expect(graphicGroupFor(grouped, arrow.id)).toEqual(group);
  expect(graphicGroupFor(grouped, other.id)).toBeUndefined();
  expect(expandGraphicGroups(grouped, [title.id, title.id, other.id])).toEqual([
    title.id,
    other.id,
    shape.id,
    arrow.id,
  ]);
  expect(expandGraphicGroups(undefined, [title.id])).toEqual([title.id]);
  const transformed = {
    ...grouped,
    graphicGroups: [{ ...group, rotation: outer.rotation, scale: outer.scale }],
    shapeClips: [
      { ...shape, outer },
      { ...arrow, headSize: 12 },
    ],
  };
  const opened = parseReviewAnnotationEffects(JSON.parse(JSON.stringify(transformed)), segments)!;
  expect(opened).toEqual(transformed);
  expect(ungroupGraphics(opened, 'missing')).toBeNull();
  const released = ungroupGraphics(opened, group.id)!;
  expect(released).not.toHaveProperty('graphicGroups');
  expect(released.shapeClips?.[0]?.keys).toEqual(shape.keys);
  for (const time of [0, 0.5, 1, 1.75, 2.5, 3.99]) {
    const body = reviewShapeAt(released.shapeClips![0]!, time, segments)!;
    const previous = reviewShapeAt(transformed.shapeClips[0]!, time, segments)!;
    expect(body).toEqual(previous);
    expect(followShape(released.textClips![0]!, title.parent!.pose, body, viewport)).toEqual(
      followShape(title, title.parent!.pose, previous, viewport)
    );
    expect(!!reviewShapeAt(released.shapeClips![1]!, time, segments)).toBe(time >= 1 && time < 2);
  }
  expect(lane).toEqual(before);
});

it('refuses partial families, nested membership, incompatible planes and locked canvas edits', () => {
  const { lane, shape, title, arrow, group, other } = fixture();
  expect(canGroupGraphics(undefined, group.members)).toBe(false);
  expect(canGroupGraphics(lane, [shape.id, arrow.id])).toBe(false);
  expect(canGroupGraphics(lane, [title.id, arrow.id])).toBe(false);
  expect(groupGraphics(lane, { ...group, rotation: 10 })).toBeNull();
  expect(groupGraphics(lane, { ...group, scale: 2 })).toBeNull();
  const grouped = groupGraphics(lane, group)!;
  expect(canGroupGraphics(grouped, [arrow.id, other.id])).toBe(false);
  expect(groupGraphics(grouped, group)).toBeNull();
  expect(canGroupGraphics(lane, ['unknown', arrow.id])).toBe(false);
  expect(canGroupGraphics(lane, [arrow.id, arrow.id])).toBe(false);
  arrow.graphicTrack = 'track';
  expect(canGroupGraphics(lane, group.members)).toBe(false);
  arrow.graphicTrack = null;
  shape.graphicTrack = null;
  title.graphicTrack = null;
  const canvas = groupGraphics(lane, group)!;
  const canvasGraphics = { enabled: true, visible: true, locked: true };
  expect(groupGraphics({ ...lane, canvasGraphics }, group)).toBeNull();
  expect(ungroupGraphics({ ...canvas, canvasGraphics }, group.id)).toBeNull();
});

it('extends membership across a split with its linked title and keeps the original pivot', () => {
  const { lane, shape, title, arrow, group } = fixture();
  shape.outer = outer;
  title.layerStyle = { mask: { sourceId: shape.id, inverted: false, feather: 1 } };
  const grouped = groupGraphics(lane, group)!;
  const { lane: split, rightId } = splitReviewRectangle(grouped, shape.id, 2, segments);
  const rightTitle = split.textClips!.find((item) => item.parent?.id === rightId)!;
  expect(rightTitle.layerStyle?.mask?.sourceId).toBe(rightId);
  expect(title.layerStyle.mask?.sourceId).toBe(shape.id);
  expect(split.graphicGroups).toEqual([
    { ...group, members: [shape.id, rightId, title.id, rightTitle.id, arrow.id] },
  ]);
  expect(parseReviewAnnotationEffects(split, segments)).toEqual(split);
  for (const time of [0.5, 1.75, 2, 2.25, 3.5]) {
    const active = split.shapeClips.find((clip) => clip.id === (time < 2 ? shape.id : rightId))!;
    const frame = reviewShapeAt(active, time, segments)!;
    const expected = reviewShapeAt(shape, time, segments)!;
    expect(frame.x).toBeCloseTo(expected.x, 10);
    expect(frame.y).toBeCloseTo(expected.y, 10);
  }
  expect(grouped.graphicGroups).toEqual([group]);
});

it('deletes members independently and detaches the last caption at the displayed animated pose', () => {
  const { lane, shape, title, arrow, group } = fixture();
  shape.outer = outer;
  shape.visualAnchor = [{ start: 5, end: 9, offset: 0, rate: 1 }];
  title.visualAnchor = shape.visualAnchor;
  title.motionRotation = Math.PI / 6;
  const grouped = groupGraphics(lane, group)!;
  const reduced = removeReviewGraphics(grouped, new Set([arrow.id]));
  expect(reduced.graphicGroups).toEqual([{ ...group, members: [shape.id, title.id] }]);
  const time = 7;
  const remaining = removeReviewGraphics(reduced, new Set([shape.id]), {
    time,
    segments,
    viewport,
  });
  const pose = followShape(
    title,
    title.parent!.pose,
    reviewShapeAt(shape, time, segments)!,
    viewport
  );
  expect(remaining).not.toHaveProperty('graphicGroups');
  expect(remaining.textClips![0]).not.toHaveProperty('parent');
  expect(remaining.textClips![0]).toMatchObject({
    transform: pose.transform,
    fontSize: pose.fontSize,
    clipToBox: true,
    motionRotation: title.motionRotation,
  });
  expect(parseReviewAnnotationEffects(remaining, segments)).not.toBeNull();
  expect(removeReviewGraphics(reduced, new Set([title.id])).shapeClips![0]).toBe(shape);
});

it('prepares stable duplicate keys and internal links before dragging while refusing partial external links', () => {
  const { lane, shape, title, group, arrow, other } = fixture();
  const grouped = groupGraphics(lane, group)!;
  expect(graphicFamily(lane, [shape.id])).toEqual([shape.id, title.id]);
  expect(graphicCopyMembers(grouped, [title.id])).toEqual([title.id, shape.id]);
  expect(graphicCopyMembers(grouped, [arrow.id])).toEqual([arrow.id]);
  expect(prepareGraphicCopies(grouped, new Map())).toBeNull();
  expect(prepareGraphicCopies(grouped, new Map([['missing', 'copy']]))).toBeNull();
  const standalone = prepareGraphicCopies(lane, new Map([[title.id, 'copy']]))!;
  expect(standalone.textClips!.at(-1)?.parent).toEqual(title.parent);
  expect(standalone.shapeClips).toEqual(lane.shapeClips);
  const orphan = { ...lane, shapeClips: [arrow] };
  expect(prepareGraphicCopies(orphan, new Map([[title.id, 'copy']]))).toBeNull();
  const copies = new Map([[shape.id, 'copy']]);
  const prepared = prepareGraphicCopies(grouped, copies, () => 'copy-title')!;
  expect(prepared.graphicGroups).toEqual([group]);
  expect(copies).toEqual(new Map([[shape.id, 'copy']]));
  const body = prepared.shapeClips!.at(-1)!;
  expect(body.id).toBe('copy');
  expect(body.keys!.x![0]!.id).not.toBe(shape.keys!.x![0]!.id);
  expect(prepared.textClips!.at(-1)).toMatchObject({ id: 'copy-title', parent: { id: body.id } });
  expect(parseReviewAnnotationEffects(prepared)).toEqual(prepared);
  other.layerStyle = { mask: { sourceId: shape.id, inverted: false, feather: 1 } };
  expect(prepareGraphicCopies(grouped, new Map([[other.id, 'copy']]))).toBeNull();
});

it('duplicates an entered title with its private animated parent without rebuilding the pair', () => {
  const { lane, shape, title, group } = fixture();
  shape.outer = outer;
  title.layerStyle = { mask: { sourceId: shape.id, inverted: false, feather: 1 } };
  const pair = { ...group, members: [shape.id, title.id] };
  const grouped = groupGraphics(lane, pair)!;
  const selection = new Map([[title.id, 'new-title']]);
  const result = prepareGraphicCopies(grouped, selection, () => 'new-parent')!;
  expect(result.graphicGroups).toEqual([pair]);
  expect(selection.size).toBe(1);
  const parent = result.shapeClips!.at(-1)!;
  const caption = result.textClips!.at(-1)!;
  expect(parent.id).toBe('new-parent');
  expect(caption.id).toBe('new-title');
  expect(caption.parent!.id).toBe(parent.id);
  expect(caption.layerStyle!.mask!.sourceId).toBe(parent.id);
  expect(parent.keys!.x![0]!.id).not.toBe(shape.keys!.x![0]!.id);
  for (const time of [0, 0.125, 1, 2.5, 3.99]) {
    const source = reviewShapeAt(shape, time, segments)!;
    const copy = reviewShapeAt(parent, time, segments)!;
    expect(shapeParent(parent.id, copy).pose).toEqual(shapeParent(shape.id, source).pose);
    expect(followShape(caption, caption.parent!.pose, copy, viewport).transform).toEqual(
      followShape(title, title.parent!.pose, source, viewport).transform
    );
  }
  expect(parseReviewAnnotationEffects(result)).toEqual(result);
});

it('copies complete parent families with new links and keeps a partial copy outside the group', () => {
  const { lane, shape, title, group, arrow, other } = fixture();
  title.layerStyle = { mask: { sourceId: shape.id, inverted: false, feather: 1 } };
  const family = { ...group, members: [shape.id, title.id] };
  const grouped = groupGraphics(lane, family)!;
  const twice = groupGraphics(grouped, {
    ...group,
    id: 'other-group',
    members: [arrow.id, other.id],
  })!;
  expect(ungroupGraphics(twice, 'other-group')).toEqual(grouped);
  const result = copyReviewGroup(twice, shape.id, 6, segments);
  const copied = graphicGroupFor(result.lane, result.copyId)!;
  const child = result.lane.textClips.at(-1)!;
  expect(copied.id).not.toBe(family.id);
  expect(copied.members).toEqual([result.copyId, child.id]);
  expect(child.parent?.id).toBe(result.copyId);
  expect(child.layerStyle?.mask?.sourceId).toBe(result.copyId);
  expect(parseReviewAnnotationEffects(result.lane, segments)).toEqual(result.lane);
  const partial = new Map([[shape.id, result.copyId]]);
  expect(copyGraphicGroups(grouped, grouped.graphicGroups, partial, () => 'unused')).toBe(grouped);
  expect(title.layerStyle.mask?.sourceId).toBe(shape.id);
});

it('refuses full-frame members before grouping and when reopening an edited group', () => {
  const { lane, shape, arrow, group } = fixture();
  const invalid = { ...lane, shapeClips: [{ ...shape, fullFrame: true }, arrow] };
  expect(canGroupGraphics(invalid, group.members)).toBe(false);
  expect(groupGraphics(invalid, group)).toBeNull();
  expect(parseReviewAnnotationEffects({ ...invalid, graphicGroups: [group] })).toBeNull();
});
