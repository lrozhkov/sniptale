import { it, expect } from 'vitest';
import { sequenceFixture } from './test-support';
import { syncSequence } from './sequence-sync';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { divideClip } from './clips';
let serial = 0;
const ids = () => 'made-' + ++serial;
const init = sequenceFixture();
const screen = init.tracks[0]!;
const other = {
  ...screen,
  id: 'other',
  clips: [{ ...screen.clips[0]!, occurrenceId: 'extra', id: 'second' }],
};
const sequence = { ...init, tracks: [divideClip(screen, 'a1', 4, ids), other] };
const sync = ['video:other', 'text'];
const base = { trackId: 'screen', sync, ripple: true };
const insert = {
  ...base,
  kind: 'insert' as const,
  newTrack: false,
  source: init.sources[0]!,
  time: 1,
  insertRange: { start: 0, end: 3 },
};
const content = createQuickEditAdvancedContent();
content.text = {
  version: 1,
  fragments: [
    {
      id: 'speech',
      start: 2,
      end: 5,
      timeDomain: 'result',
      alignment: 'manual',
      revision: 0,
      timingRevision: 0,
      showInVideo: true,
      text: 'Hi',
      originalText: 'Hi',
    },
  ],
};
it('applies each ripple once to independent lanes and protects locked material', () => {
  const result = syncSequence(sequence, insert, ids, content)!;
  expect(result.basis.tracks[1]?.clips.map((x) => x.start)).toEqual([0, 4]);
  expect([...result.independent.values()]).toEqual([{ id: 'speech', delta: 3 }]);
  expect(() => syncSequence(sequence, insert, ids, content, { text: true })).toThrow(
    'sync-blocked'
  );
  expect(syncSequence(sequence, { ...insert, ripple: false }, ids)).toBeUndefined();
  expect(syncSequence(sequence, { ...insert, sync: [] }, ids)).toBeUndefined();
  expect(syncSequence(sequence, { ...insert, time: 12 }, ids)).toBeUndefined();
  expect(syncSequence(sequence, { ...insert, trackId: 'missing' }, ids)).toBeUndefined();
  const duplicate = {
    ...base,
    kind: 'duplicate' as const,
    toTrackId: 'screen',
    clipId: 'a1',
    time: 4,
  };
  expect(syncSequence(sequence, duplicate, ids)?.basis.tracks[1]?.clips[1]?.start).toBe(8);
  const group = sequence.tracks[0]!.clips.map((x) => x.id);
  expect(
    syncSequence(sequence, { ...duplicate, time: 0, group }, ids)?.basis.tracks[1]?.clips[0]?.start
  ).toBe(12);
});
it('closes only empty time on secondary lanes and rejects collisions', () => {
  const cut = {
    ...base,
    kind: 'cut' as const,
    discard: true,
    range: { start: 0, end: 4 },
    mode: 'ripple' as const,
  };
  const remove = { ...base, kind: 'remove' as const, clipId: 'a1' };
  const gap = {
    ...sequence,
    tracks: [sequence.tracks[0]!, { ...other, clips: [{ ...other.clips[0]!, start: 5 }] }],
  };
  for (const command of [cut, remove]) {
    expect(() => syncSequence(sequence, command, ids)).toThrow('sync-blocked');
    expect(syncSequence(gap, command, ids)?.basis.tracks[1]?.clips[0]?.start).toBe(1);
  }
  expect(syncSequence(gap, { ...cut, discard: false }, ids)).toBeUndefined();
});
