import { clipEnd } from '../../features/video/review/montage/clock';
import type { TargetCommand } from '../../features/video/review/montage/links';
import type { ReviewSequence, SequenceBinding } from '../../features/video/review/montage/model';

export function visualTarget(
  sequence: ReviewSequence,
  family: TargetCommand['family'],
  itemId: string,
  time: number
) {
  const matches = (link: SequenceBinding) => link.kind === family && link.itemId === itemId;
  const targets = sequence.tracks.flatMap((track) => {
    const linked = track.clips.flatMap((clip) => {
      const link = clip.bindings?.find(matches);
      if (!link) return [];
      return [{ link, track, clip }];
    });
    const shared = track.bindings?.find(matches);
    return shared ? [...linked, { link: shared, track, clip: undefined }] : linked;
  });
  const active =
    targets.find(({ clip }) => clip && !clip.cut && clip.start <= time && time < clipEnd(clip)) ??
    targets.find(({ clip }) => !clip?.cut) ??
    targets[0];
  const id =
    active?.link.position === 'layer' ? (active.link.positionTrackId ?? active.track.id) : null;
  return {
    id,
    owner: active?.track,
    clip: active?.clip,
    locked: targets.some((target) => target.track.locked),
  };
}
