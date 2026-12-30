import type { ReviewSequence } from './model';
import { createSequence, splitAt } from './clips';

export function sequenceFixture(duration = 12): ReviewSequence {
  return createSequence(
    {
      id: 'A',
      assetId: 'bytes-A',
      mediaId: 'media-A',
      duration,
      width: 1920,
      height: 1080,
      hasAudio: true,
      mimeType: 'video/webm',
      size: 100,
    },
    { trackId: 'screen', clipId: 'a1', occurrenceId: 'first' }
  );
}

/** Adjacent clips borrow the protected side at 2 s. The area stays bound to its own media. */
export function joinedPrivacySequence(
  area: { id: string; start: number; end: number },
  type: 'dissolve' | 'fade-black' = 'dissolve'
): ReviewSequence {
  const sequence = sequenceFixture(4);
  const track = sequence.tracks[0]!;
  const [left, right] = splitAt(track.clips[0]!, 2, () => 'a2');
  const bound = area.start < 2 ? left : right;
  const clips = [left, right].map((clip) =>
    clip !== bound
      ? clip
      : {
          ...clip,
          bindings: [
            {
              id: 'local',
              kind: 'shape' as const,
              itemId: area.id,
              position: 'layer' as const,
              time: 'material' as const,
              anchor: [{ start: area.start, end: area.end, offset: 0, rate: 1 }],
            },
          ],
        }
  );
  const join = { leftId: left.id, rightId: right.id, settings: { type, before: 0.5, after: 0.5 } };
  return { ...sequence, tracks: [{ ...track, clips, joins: [join] }] };
}
