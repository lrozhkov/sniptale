import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { sequenceFixture } from './test-support';
import { captureClips, pasteClips } from './clipboard';
import { applySequenceChange } from './history';
import { editSequence } from './commands';
import { divideClip } from './clips';
import { setJoin } from './appearance';

const ids = () => crypto.randomUUID();
const source = sequenceFixture(5);
const content = createQuickEditAdvancedContent();
const track = source.tracks[0]!;
const target = { time: 5, toTrackId: track.id, ripple: false };
const selection = { trackId: track.id, clipId: 'a1' };
it('pastes the frozen version twice and undoes only the last copy', () => {
  const snapshot = captureClips(source, content, selection);
  const edited = editSequence(
    source,
    { kind: 'clip-audio', ...selection, patch: { muted: true } },
    ids
  );
  const first = applySequenceChange(
    edited,
    pasteClips(edited, content, snapshot, target, ids).change,
    'redo'
  );
  const change = pasteClips(first, content, snapshot, { ...target, time: 10 }, ids).change;
  const second = applySequenceChange(first, change, 'redo');
  const clips = second.tracks[0]!.clips;
  expect(clips.map((c) => c.audio?.muted)).toEqual([true, undefined, undefined]);
  expect(new Set(clips.map((c) => c.id)).size).toBe(3);
  expect(applySequenceChange(second, change, 'undo')).toEqual(first);
});
it('keeps internal joins and refuses overwrites and locked destinations', () => {
  const pair = setJoin(
    divideClip(track, 'a1', 2, () => 'a2'),
    'a1',
    'a2',
    { type: 'dissolve', before: 0.5, after: 0.5 }
  );
  const snapshot = captureClips({ ...source, tracks: [pair] }, content, {
    ...selection,
    group: ['a1', 'a2'],
  });
  expect(() => pasteClips(source, content, snapshot, { ...target, time: 1 }, ids)).toThrow(
    'occupied-clip'
  );
  expect(() =>
    pasteClips({ ...source, tracks: [{ ...track, locked: true }] }, content, snapshot, target, ids)
  ).toThrow('track-locked');
  const pasted = applySequenceChange(
    source,
    pasteClips(source, content, snapshot, { ...target, time: 0, ripple: true }, ids).change,
    'redo'
  ).tracks[0]!;
  expect(pasted.clips.map((c) => c.start)).toEqual([0, 2, 5]);
  expect(pasted.joins[0]).toMatchObject({
    leftId: pasted.clips[0]!.id,
    rightId: pasted.clips[1]!.id,
  });
});
