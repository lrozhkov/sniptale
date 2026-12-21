import { expect, it } from 'vitest';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { visualTarget } from './sequence-target';

it('identifies the selected occurrence even when the picture is fixed to the canvas', () => {
  const seq = sequenceFixture();
  const track = seq.tracks[0]!;
  const clip = track.clips[0]!;
  const bindings = [
    {
      id: 'one',
      itemId: 'eye',
      kind: 'focus' as const,
      position: 'canvas' as const,
      time: 'material' as const,
    },
  ];
  const linked = { ...seq, tracks: [{ ...track, clips: [{ ...clip, bindings }] }] };
  const split = editSequence(
    linked,
    { kind: 'split', trackId: track.id, clipId: clip.id, time: 4 },
    () => 'next'
  );
  expect(visualTarget(split, 'focus', 'eye', 3)).toMatchObject({ id: null, clip: { id: 'a1' } });
  expect(visualTarget(split, 'focus', 'eye', 4)).toMatchObject({ id: null, clip: { id: 'next' } });
});
