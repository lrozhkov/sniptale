import { expect, it } from 'vitest';
import { setJoin } from './appearance';
import { divideClip } from './clips';
import { editSequence } from './commands';
import { applySequenceChange, planSequenceEdit } from './history';
import { sequenceFixture } from './test-support';

let serial = 0;
const ids = () => 'made-' + ++serial;
const initial = sequenceFixture(12);
const screen = initial.tracks[0]!;
const pair = divideClip(
  divideClip(screen, 'a1', 2, () => 'a2'),
  'a2',
  6,
  () => 'a3'
);
const track = setJoin(pair, 'a1', 'a2', { type: 'dissolve', before: 0.5, after: 0.5 });
const partner = {
  ...screen,
  id: 'camera',
  clips: [
    {
      ...screen.clips[0]!,
      id: 'b1',
      occurrenceId: 'camera',
      start: 1,
      sourceEnd: 3,
      audio: { muted: true },
    },
    {
      ...screen.clips[0]!,
      id: 'b2',
      occurrenceId: 'camera',
      start: 5,
      sourceStart: 3,
      sourceEnd: 7,
    },
  ],
};
const sequence = { ...initial, tracks: [track, partner] };
const target = { trackId: 'screen', clipId: 'a1', group: ['b1', 'a2', 'a1'] };
const copy = { ...target, kind: 'duplicate', time: 6, toTrackId: 'screen', ripple: true } as const;

it('duplicates a split occurrence and the second layer in track order with one change', () => {
  const plan = planSequenceEdit(sequence, copy, ids)!;
  const [main, camera] = plan.after.tracks;
  expect(main!.clips.map((x) => x.start)).toEqual([0, 2, 6, 8, 12]);
  expect(camera!.clips.map((x) => x.start)).toEqual([1, 5, 7, 10]);
  const first = main!.clips[2]!,
    second = main!.clips[3]!;
  expect(new Set([first.id, second.id, 'a1', 'a2']).size).toBe(4);
  expect(first.occurrenceId).toBe(second.occurrenceId);
  expect(first.occurrenceId).not.toBe('first');
  expect(main!.joins).toEqual([
    track.joins[0],
    { ...track.joins[0], leftId: first.id, rightId: second.id },
  ]);
  expect(camera!.clips[2]!.audio).toEqual({ muted: true });
  expect(camera!.clips[2]!.occurrenceId).not.toBe(first.occurrenceId);
  expect(camera!.clips[2]!.occurrenceId).not.toBe('camera');
  expect(applySequenceChange(plan.after, plan.change, 'undo')).toStrictEqual(sequence);
  expect(applySequenceChange(sequence, plan.change, 'redo')).toStrictEqual(plan.after);
});

it('preserves offsets on a move and removes only selected material with the direct delete action', () => {
  const moved = editSequence(
    sequence,
    { ...target, kind: 'move', toTrackId: 'screen', time: 13, ripple: false },
    ids
  );
  expect(moved.tracks[0]!.clips.map((x) => x.start)).toEqual([6, 13, 15]);
  expect(moved.tracks[1]!.clips.map((x) => x.start)).toEqual([5, 14]);
  expect(moved.tracks[0]!.joins).toEqual(track.joins);
  const removed = editSequence(moved, { ...target, kind: 'remove', ripple: false }, ids);
  expect(removed.tracks[0]!.clips).toEqual([track.clips[2]]);
  expect(removed.tracks[1]!.clips).toEqual([partner.clips[1]]);
  expect(removed.tracks[0]!.joins).toEqual([]);
});

it('rejects duplicate or stale IDs, wrong destinations, collisions and moves before zero', () => {
  for (const group of [['a1', 'a1'], ['a1', 'unknown'], ['a2', 'a3'], []]) {
    expect(() => editSequence(sequence, { ...copy, group }, ids)).toThrow(RangeError);
  }
  expect(() => editSequence(sequence, { ...copy, time: 4, ripple: false }, ids)).toThrow(
    'occupied-clip'
  );
  const inserted = planSequenceEdit(sequence, { ...copy, time: 4 }, ids)!;
  expect(inserted.after.tracks[0]!.clips.map((c) => c.start)).toEqual([0, 2, 4, 6, 10, 12]);
  expect(applySequenceChange(inserted.after, inserted.change, 'undo')).toStrictEqual(sequence);
  expect(() => editSequence(sequence, { ...copy, toTrackId: 'camera' }, ids)).toThrow(
    'invalid-span'
  );
  const move = { ...copy, kind: 'move', clipId: 'a2', ripple: false } as const;
  expect(() => editSequence(sequence, { ...move, time: 4 }, ids)).toThrow('occupied-clip');
  expect(() => editSequence(sequence, { ...move, time: 1 }, ids)).toThrow('invalid-span');
  expect(sequence.tracks).toEqual([track, partner]);
});
