import { expect, it } from 'vitest';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { graphicOrientationKey, graphicSelection, pickGraphic } from './graphic-selection';

const label = createReviewRectangle(0, 5, 0);
const plate = createReviewRectangle(2, 4, 1);
const arrow = createReviewRectangle(0, 5, 2);
const group = {
  id: 'group',
  name: 'Group 1',
  members: [label.id, plate.id],
  x: 0.3,
  y: 0.4,
  width: 0.3,
  height: 0.2,
  rotation: 0,
  scale: 1,
};
const lane = {
  enabled: true,
  instances: [],
  shapeClips: [label, plate, arrow],
  graphicGroups: [group],
};

it('keeps the primary id when selecting and toggling a group, including an off-time member', () => {
  const first = graphicSelection(lane, plate.id, [], null);
  expect(first).toMatchObject({ ids: [plate.id, label.id], group });
  const next = pickGraphic(lane, first.ids, arrow.id, true);
  expect(next).toEqual([plate.id, label.id, arrow.id]);
  expect(pickGraphic(lane, next, label.id, true)).toEqual([arrow.id]);
  expect(pickGraphic(lane, [arrow.id], plate.id, true)).toEqual([arrow.id, plate.id, label.id]);
});

it('limits editing to a member until exit or the next unrelated selection', () => {
  expect(graphicSelection(lane, label.id, [label.id], group.id)).toEqual({
    ids: [label.id],
    inside: group,
    group: undefined,
  });
  expect(pickGraphic(lane, [label.id], plate.id, false, group)).toEqual([plate.id]);
  expect(graphicSelection(lane, arrow.id, [label.id], group.id).inside).toBeUndefined();
  expect(graphicSelection(lane, label.id, [label.id], null).group).toBe(group);
});

it('uses the same orientation for moves and changes it on scale or rotation, including history replay', () => {
  const ids = [label.id, arrow.id];
  const key = (patch: Partial<typeof label>) =>
    graphicOrientationKey({ ...lane, shapeClips: [{ ...label, ...patch }, plate, arrow] }, ids);
  expect(key({ x: 0.18, y: 0.12 })).toBe(key({}));
  expect(key({ width: label.width / 2 })).not.toBe(key({}));
  expect(key({ rotation: label.rotation + 15 })).not.toBe(key({}));
  expect(graphicOrientationKey(structuredClone(lane), ids)).toBe(key({}));
});
