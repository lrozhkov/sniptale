import { spanDuration } from './clock';
import {
  duplicateClip,
  planClipPlacement,
  removeSelectedClips,
  placeClip,
  type ClipPlacement,
} from './clips';
import type { ReviewSequence, SequenceClip, SequenceIds, SequenceTrack } from './model';

export type RemoveClip = {
  kind: 'remove';
  sync?: readonly string[];
  clipId: string;
  ripple: boolean;
  group?: readonly string[];
};
export type MoveClip = {
  kind: 'move' | 'duplicate';
  sync?: readonly string[];
  solo?: true;
  clipId: string;
  group?: readonly string[];
  toTrackId: string;
  time: number;
  ripple: boolean;
  closeGap?: boolean;
  overwrite?: true;
};
type Command = (RemoveClip | MoveClip) & { trackId: string };

function selection(
  sequence: ReviewSequence,
  command: Command,
  group: readonly string[],
  frozen = false
) {
  const selected = new Set(group);
  if (
    selected.size !== group.length ||
    group.length < (frozen ? 1 : 2) ||
    !selected.has(command.clipId)
  )
    throw new RangeError('invalid-clip-group');
  let first = Infinity;
  let anchor: SequenceClip | undefined;
  const targets = new Map<SequenceTrack, SequenceClip[]>();
  let count = 0;
  for (const track of sequence.tracks) {
    const members = track.clips.filter((item) => selected.has(item.id));
    if (!members.length) continue;
    if (!frozen && track.locked) throw new RangeError('track-locked');
    for (const clip of members) {
      if (clip.cut) throw new RangeError('missing-clip');
      if (clip.id === command.clipId && track.id === command.trackId) anchor = clip;
      first = Math.min(first, clip.start);
      count++;
    }
    targets.set(track, members);
  }
  if (!anchor || count !== selected.size) throw new RangeError('missing-clip');
  return { selected, targets, first, anchor };
}

type GroupMove = MoveClip & { trackId: string };
type Step = ReturnType<typeof planClipPlacement>;
type PlacementRow = {
  source: SequenceTrack;
  destination: SequenceTrack;
  items: { clip: SequenceClip; start: number; step: Step }[];
  shift: number;
};

/** All step boundaries refer to the original destination clock. Only the occupied
 * spans of the group reserve space. Each insertion consumes the gap before it. */
export function planClipGroup(
  sequence: ReviewSequence,
  command: GroupMove,
  group: readonly string[],
  frozen?: ReviewSequence
) {
  const { selected, targets, first, anchor } = selection(
    frozen ?? sequence,
    command,
    group,
    !!frozen
  );
  const copy = command.kind === 'duplicate';
  const mode: ClipPlacement = command.overwrite ? 'overwrite' : command.ripple ? 'shift' : 'free';
  const distance =
    sequence.tracks.findIndex((t) => t.id === command.toTrackId) -
    (frozen ?? sequence).tracks.findIndex((t) => t.id === command.trackId);
  const origin = copy ? command.time : command.time - (anchor.start - first);
  const rows: PlacementRow[] = [];
  let conflict: 'bounds' | 'locked' | 'protected' | 'occupied' | undefined;
  let blockedStep: ReturnType<typeof planClipPlacement> | undefined;
  let blocker: SequenceClip | undefined;
  let blockedTrack: string | undefined;
  if (
    !Number.isFinite(origin) ||
    origin < 0 ||
    !sequence.tracks.some((t) => t.id === command.toTrackId)
  )
    conflict = 'bounds';
  for (const [source, members] of targets) {
    if (conflict) break;
    const destination = sequence.tracks[(frozen ?? sequence).tracks.indexOf(source) + distance];
    if (!destination) {
      conflict = 'bounds';
      break;
    }
    if (destination.locked) {
      conflict = 'locked';
      blockedTrack = destination.id;
      break;
    }
    const lifted = copy
      ? destination
      : { ...destination, clips: destination.clips.filter((item) => !selected.has(item.id)) };
    const row: PlacementRow = { source, destination, items: [], shift: 0 };
    rows.push(row);
    for (const clip of members) {
      const start = !copy && clip.id === anchor.id ? command.time : origin + (clip.start - first);
      const step = planClipPlacement(lifted, start - row.shift, spanDuration(clip), mode);
      if (step.conflict) {
        conflict = step.protectedCut ? 'protected' : 'occupied';
        blockedTrack = destination.id;
        blockedStep = step;
        blocker = step.occupied[0];
        break;
      }
      row.items.push({ clip, start, step });
      row.shift += step.shift;
    }
  }
  const replaced = new Set(
    mode === 'overwrite'
      ? rows.flatMap((row) => row.items.flatMap(({ step }) => step.occupied.map((item) => item.id)))
      : []
  );
  return {
    rows,
    origin,
    mode,
    copy,
    conflict,
    blockedTrack,
    blocker,
    blockedStep,
    replaced: replaced.size,
  };
}
export type GroupPlacement = ReturnType<typeof planClipGroup>;

export function editClipGroup(
  sequence: ReviewSequence,
  command: Command,
  group: readonly string[],
  ids: SequenceIds,
  frozen?: ReviewSequence
): ReviewSequence {
  if (command.kind === 'remove') {
    const { targets } = selection(sequence, command, group);
    return {
      ...sequence,
      tracks: sequence.tracks.map((track) => {
        const members = targets.get(track);
        return members ? removeSelectedClips(track, members, command.ripple, ids) : track;
      }),
    };
  }
  if (command.closeGap || (command.overwrite && (command.ripple || command.kind === 'duplicate')))
    throw new RangeError('invalid-clip-group');
  if (frozen && command.kind !== 'duplicate') throw new RangeError('invalid-clip-group');
  const plan = planClipGroup(sequence, command, group, frozen);
  if (plan.conflict)
    throw new RangeError(
      plan.conflict === 'locked'
        ? 'track-locked'
        : plan.conflict === 'bounds'
          ? 'invalid-span'
          : 'occupied-clip'
    );
  const selected = new Set(group);
  const occurrences = new Map<string, string>();
  const tracks = sequence.tracks.map((track) => {
    const row = plan.rows.find((entry) => entry.destination === track);
    let next = track;
    if (!plan.copy && track.clips.some((item) => selected.has(item.id))) {
      next = {
        ...track,
        clips: track.clips.filter((item) => !selected.has(item.id)),
        joins: track.joins.filter(
          (join) => !selected.has(join.leftId) && !selected.has(join.rightId)
        ),
      };
    }
    if (!row) return next;
    const mapped = new Map<string, string>();
    for (const { clip, start, step } of row.items) {
      const item = plan.copy
        ? duplicateClip(clip, start, ids, occurrences.get(clip.occurrenceId))
        : clip;
      occurrences.set(clip.occurrenceId, item.occurrenceId);
      mapped.set(clip.id, item.id);
      next = placeClip(
        next,
        item,
        start,
        false,
        step.shift > 0,
        ids,
        plan.mode === 'overwrite' && step.occupied.length > 0
      );
    }
    const joins = row.source.joins.flatMap((join) => {
      const leftId = mapped.get(join.leftId);
      const rightId = mapped.get(join.rightId);
      return leftId && rightId ? [{ ...join, leftId, rightId }] : [];
    });
    return { ...next, joins: [...next.joins, ...joins] };
  });
  return { ...sequence, tracks };
}
