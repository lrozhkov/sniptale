import { it, expect } from 'vitest';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { movingGeometry, freeBoundaries, landingRows, nearestOffsets } from './sequence-move';
import { followerItems } from '../../features/video/review/montage/clip-followers';
it('uses only moving edges for snapping, including linked events and excluding dormant owners', () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  clip.bindings = ['click', 'missing'].map((itemId) => ({
    id: itemId,
    itemId,
    kind: 'press',
    time: 'material',
    position: 'layer',
  }));
  const content = createQuickEditAdvancedContent();
  content.interactionTimeline = {
    presses: [
      { id: 'click', start: 1, end: 3, family: 'mouse', label: 'Click', button: 0, x: 0, y: 0 },
    ],
    overrides: [],
  };
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'word',
        timeDomain: 'result',
        start: 2,
        end: 4,
        text: 'X',
        originalText: 'X',
        alignment: 'manual',
        showInVideo: true,
        revision: 0,
        timingRevision: 0,
      },
    ],
  };
  const links = followerItems(sequence, content, new Set([clip.id]), undefined);
  const rows = landingRows(sequence, [{ clip, track }], track, track);
  expect(movingGeometry(rows, links, content, false).edges).toEqual([0, 1, 2, 3, 4, 12]);
  expect(movingGeometry(rows, links, content, true).edges).toEqual([0, 12]);
  expect(freeBoundaries(rows, false)).toEqual([]);
  expect(freeBoundaries(rows, true)).toEqual([-12, 12]);
  expect([...nearestOffsets([-12, 12], 0, 0)]).toEqual([0, 12]);
  expect(
    landingRows(
      { ...sequence, tracks: [track, { ...track, id: 'locked', locked: true }] },
      rows,
      track,
      { ...track, id: 'locked' }
    )
  ).toEqual([]);
});
