import { clipEnd } from './clock';
import { duplicateClip, reserveClipSpace } from './clips';
import type { ReviewSequence, SequenceClip, SequenceIds, SequenceTrack } from './model';

export type RemoveClip = {
  kind: 'remove';
  clipId: string;
  ripple: boolean;
  group?: readonly string[];
};
export type MoveClip = {
  kind: 'move' | 'duplicate';
  clipId: string;
  group?: readonly string[];
  toTrackId: string;
  time: number;
  ripple: boolean;
  closeGap?: boolean;
};
type Command = (RemoveClip | MoveClip) & { trackId: string };

/** The anchor is authoritative. The client cannot supply placements or occurrence IDs. */
export function editClipGroup(
  sequence: ReviewSequence,
  command: Command,
  group: readonly string[],
  ids: SequenceIds
): ReviewSequence {
  const selected = new Set(group);
  if (selected.size !== group.length || group.length < 2 || !selected.has(command.clipId))
    throw new RangeError('invalid-clip-group');
  let first = Infinity;
  let end = 0;
  let anchor: SequenceClip | undefined;
  const targets = new Map<SequenceTrack, SequenceClip[]>();
  let count = 0;
  for (const track of sequence.tracks) {
    const members = track.clips.filter((item) => selected.has(item.id));
    if (!members.length) continue;
    if (track.locked) throw new RangeError('track-locked');
    for (const clip of members) {
      if (clip.cut) throw new RangeError('missing-clip');
      if (clip.id === command.clipId && track.id === command.trackId) anchor = clip;
      first = Math.min(first, clip.start);
      end = Math.max(end, clipEnd(clip));
      count++;
    }
    targets.set(track, members);
  }
  if (!anchor || count !== selected.size) throw new RangeError('missing-clip');
  if (
    command.ripple !== (command.kind === 'duplicate') ||
    (command.kind !== 'remove' && (command.closeGap || command.toTrackId !== command.trackId)) ||
    (command.kind === 'duplicate' && command.time !== end)
  )
    throw new RangeError('invalid-clip-group');
  const duration = end - first;
  const shift = command.kind === 'move' ? command.time - anchor.start : duration;
  if (command.kind === 'move' && (shift < -first || !Number.isFinite(shift)))
    throw new RangeError('invalid-span');
  const occurrences = new Map<string, string>();
  const tracks = sequence.tracks.map((track) => {
    const members = targets.get(track);
    if (!members) return track;
    if (command.kind === 'remove')
      return { ...track, clips: track.clips.filter((item) => !selected.has(item.id)) };
    const copy = command.kind === 'duplicate';
    const prepared = copy ? reserveClipSpace(track, end, duration, true, ids) : track;
    const copies = new Map<string, string>();
    const clips = copy ? [...prepared.clips] : track.clips.filter((item) => !selected.has(item.id));
    for (const item of members) {
      const start = copy ? end + (item.start - first) : item.start + shift;
      if (!copy) {
        clips.push({ ...item, start });
        continue;
      }
      const next = duplicateClip(item, start, ids, occurrences.get(item.occurrenceId));
      occurrences.set(item.occurrenceId, next.occurrenceId);
      copies.set(item.id, next.id);
      clips.push(next);
    }
    clips.sort((a, b) => a.start - b.start || clipEnd(a) - clipEnd(b));
    if (!copy) return { ...track, clips };
    const joins = prepared.joins.flatMap((join) => {
      const leftId = copies.get(join.leftId);
      const rightId = copies.get(join.rightId);
      return leftId && rightId ? [{ ...join, leftId, rightId }] : [];
    });
    return { ...prepared, clips, joins: [...prepared.joins, ...joins] };
  });
  return { ...sequence, tracks };
}
