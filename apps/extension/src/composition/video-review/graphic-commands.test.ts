import { expect, it } from 'vitest';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createGraphicGroup, graphicCommand, graphicPeers } from './graphic-commands';
import type { Body } from './graphic-transform';

const plane = { width: 800, height: 400 };
const body = (id: string, x: number): Body => ({
  id,
  viewport: plane,
  plane,
  box: { x, y: 80, width: 70, height: 100 },
  local: (offset) => ({ x: offset.x / 800, y: offset.y / 400 }),
});
const first = createReviewRectangle(0, 4, 0);
const second = createReviewRectangle(1, 3, 1);
const third = createReviewRectangle(0, 4, 2);
const lane = { instances: [], enabled: true, shapeClips: [first, second, third] };
const ids = [first.id, second.id];
const all = new Map(
  [body(first.id, 100), body(second.id, 330), body(third.id, 510)].map((item) => [item.id, item])
);

it('starts a group at identity and keeps its pivot, guide bounds and members over a time cut', () => {
  const command = graphicCommand(lane, all, ids, { scale: 1.5, rotation: 15 });
  const grouped = createGraphicGroup(lane, command)!;
  const partial = new Map(all);
  partial.delete(first.id);
  const one = graphicCommand(grouped, partial, ids);
  expect(one.complete).toBe(true);
  expect(one.frame?.pose).toMatchObject({ rotation: 0, scale: 1, x: 250 / 800, y: 130 / 400 });
  expect(one.members).toHaveLength(1);
  expect(one.members[0]?.members).toEqual(ids);
  expect(one.canGroup).toBe(false);
  expect(graphicPeers(grouped, partial, [third.id], false)).toEqual([
    { x: 100, y: 80, width: 300, height: 100 },
  ]);
  expect(graphicPeers(grouped, all, ids, false)).toEqual([all.get(third.id)!.box]);
});

it('does not silently regroup different tracks or a selection with a missing target', () => {
  const other = { ...lane, shapeClips: [first, { ...second, graphicTrack: 'other' }] };
  const mixed = graphicCommand(other, all, ids);
  expect(mixed.members).toHaveLength(2);
  expect(mixed.frame).toBeNull();
  expect(createGraphicGroup(other, mixed)).toBeNull();
  const missing = graphicCommand(lane, all, [...ids, 'missing']);
  expect(missing.complete).toBe(false);
  expect(createGraphicGroup(lane, missing)).toBeNull();
});
