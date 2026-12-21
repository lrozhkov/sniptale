// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { divideClip } from '../../features/video/review/montage/clips';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { clipBox, clipSelection, groupMoveConflict, resolveGroup } from './sequence-group';

const source = sequenceFixture();
const screen = divideClip(source.tracks[0]!, 'a1', 5, () => 'a2');
const camera = {
  ...screen,
  id: 'camera',
  locked: true,
  clips: [{ ...screen.clips[0]!, id: 'b1', start: 2 }],
};
const sequence = { ...source, tracks: [screen, camera] };

it('finds only visible intersecting clips with a backwards drag across two tracks', () => {
  const plane = document.createElement('div');
  plane.dataset['ui'] = 'gallery.videoReview.timePlane';
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 30, 800, 400));
  for (const [id, x, y, w] of [
    ['a1', 10, 40, 120],
    ['a2', 130, 40, 400],
    ['b1', 80, 70, 120],
    ['hidden', 80, 70, 0],
  ] as const) {
    const node = document.createElement('button');
    vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(new DOMRect(x, y, w, 24));
    node.dataset['reviewVideoClip'] = id;
    plane.append(node);
  }
  const frame = clipBox(plane, { clientX: 108, clientY: 73 }, { clientX: 28, clientY: 51 })!;
  expect(frame).toMatchObject({ left: 18, top: 21, width: 80, height: 22, ids: ['a1', 'b1'] });
  const focus = clipSelection(sequence, frame.ids, 'a1', 'b1')!;
  expect(focus).toMatchObject({ trackId: 'camera', clipId: 'b1' });
  const selected = resolveGroup(sequence, focus.group!)!;
  expect(selected).toMatchObject({ start: 0, end: 7, locked: true });
  expect(groupMoveConflict(selected, 1)).toBe(true);
  expect(groupMoveConflict(selected, 12)).toBe(false);
  expect(resolveGroup({ ...sequence, tracks: [screen] }, focus.group!)).toBeUndefined();
});
