import { assignFollowers, followerItems, timingKey, type FollowerItem } from './clip-followers';
import {
  QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  type QuickEditAdvancedContent,
  type QuickEditUiState,
  type ReviewTimelineTrack,
} from '../advanced/types';
import { sameReviewValue } from '../history-value';
import { VISUAL_EDGE_TOLERANCE, type ReviewVisualPlacement } from '../visual-anchor';
import { anchorSequenceVisual, indexSequenceOwners, projectBinding } from './anchors';
import { clipEnd, spanSegments } from './clock';
import { validateSequence } from './commands';
import { mapVisuals, matchesProjectClock } from './materials';
import type {
  ReviewSequence,
  SequenceBinding,
  SequenceClip,
  SequenceIds,
  SequenceRange,
  SequenceTrack,
} from './model';
import type { VisualKind } from './links';

export type ClipTimingCommand = {
  kind: 'clip-timing';
  destination?: string;
  clips: string[];
  items: { kind: VisualKind | FollowerItem['kind']; itemId: string }[];
  follow: boolean;
};
type Item = SequenceRange & {
  kind: VisualKind;
  itemId: string;
  trackId: string;
  lane: ReviewTimelineTrack;
  follow: boolean;
  unavailable: 'locked' | 'partial' | 'clock' | undefined;
};

function covering(clips: readonly SequenceClip[], range: SequenceRange) {
  const members: SequenceClip[] = [];
  let edge = range.start;
  for (const clip of clips) {
    if (clip.cut || clipEnd(clip) <= edge || clip.start >= range.end) continue;
    if (clip.start > edge + VISUAL_EDGE_TOLERANCE) return [];
    members.push(clip);
    edge = clipEnd(clip);
    if (edge >= range.end - VISUAL_EDGE_TOLERANCE) return members;
  }
  return [];
}

/** A timing edit owns a whole authored item. Never detach an unselected occurrence. */
export function clipTimingItems(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  clips: readonly string[],
  locks: QuickEditUiState['lockedTracks'],
  includeDetached = false
) {
  const selected = new Set(clips);
  const find = indexSequenceOwners(content);
  const presses = new Map(
    content.interactionTimeline?.presses.map((item) => [item.id, item.family] as const)
  );
  const selectedByTrack = new Map(
    sequence.tracks.map(
      (track) => [track, track.clips.filter((item) => !item.cut && selected.has(item.id))] as const
    )
  );
  const groups = new Map<
    string,
    { track: SequenceTrack; link: SequenceBinding; clip?: SequenceClip }[]
  >();
  for (const track of sequence.tracks) {
    function collect(link: SequenceBinding, clip?: SequenceClip) {
      if (link.kind === 'caption') return;
      const key = timingKey(link.kind, link.itemId);
      const group = groups.get(key) ?? [];
      group.push({ track, link, ...(clip && { clip }) });
      groups.set(key, group);
    }
    for (const link of track.bindings ?? []) collect(link);
    for (const clip of track.clips) for (const link of clip.bindings ?? []) collect(link, clip);
  }
  const items: (Item | FollowerItem)[] = followerItems(
    sequence,
    content,
    selected,
    locks,
    false,
    includeDetached
  );
  for (const group of groups.values()) {
    const entry = group.find(({ track, clip }) =>
      clip ? selected.has(clip.id) : selectedByTrack.get(track)?.length
    );
    if (!entry) continue;
    const { track, link } = entry;
    const { kind, itemId } = link;
    const owner = find(link);
    if (!owner || kind === 'caption' || owner.dormant) continue;
    const lane =
      kind === 'focus'
        ? 'zoom'
        : kind === 'cursor'
          ? 'cursorMotion'
          : kind === 'press'
            ? presses.get(itemId)
            : 'annotationEffects';
    if (!lane) continue;
    const follow = link.time === 'material';
    const local = selectedByTrack.get(track)!;
    let outside = false;
    let curved = false;
    const spans = group
      .flatMap((part) => {
        if (part.clip?.cut) return [];
        const { slices, phase } = projectBinding(
          part.link,
          owner,
          part.clip,
          part.clip && spanSegments(part.clip)
        );
        if (phase && slices.length) curved = true;
        if (part.clip && !selected.has(part.clip.id) && slices.length) outside = true;
        return slices.map((slice) => ({
          start: slice.start,
          end: slice.end,
          rate: 1 / slice.rate,
          offset: slice.offset,
        }));
      })
      .sort((a, b) => a.start - b.start);
    const slipped = group.some((p) => p.link.timingOffset !== undefined);
    const start = spans[0]?.start,
      end = spans.at(-1)?.end;
    if (
      start === undefined ||
      end === undefined ||
      (!includeDetached &&
        !slipped &&
        !spans.some((span) =>
          local.some((item) => item.start < span.end && clipEnd(item) > span.start)
        ))
    )
      continue;
    let unavailable: Item['unavailable'];
    if (locks?.[lane] || track.locked) unavailable = 'locked';
    else if (
      outside ||
      group.some(
        (part) =>
          part.track !== track ||
          part.clip?.cut ||
          part.link.position !== 'layer' ||
          part.link.positionTrackId
      ) ||
      (!slipped && (!includeDetached || follow) && !covering(local, { start, end }).length)
    )
      unavailable = 'partial';
    else if (
      curved ||
      !matchesProjectClock(spans, { start, end: start + (owner.end - owner.start) })
    )
      unavailable = 'clock';
    items.push({ kind, itemId, trackId: track.id, lane, start, end, follow, unavailable });
  }
  return items.sort((a, b) => a.start - b.start || a.itemId.localeCompare(b.itemId));
}

type TimingItem = Item | FollowerItem;
export function timingClips(sequence: ReviewSequence) {
  return sequence.tracks.flatMap((track) => track.clips.filter((c) => !c.cut).map((c) => c.id));
}
export function timingOwners(sequence: ReviewSequence, item: TimingItem) {
  if (!item.follow) return [];
  if ('ownerId' in item) return [item.ownerId];
  return (
    sequence.tracks
      .find((t) => t.id === item.trackId)
      ?.clips.filter(
        (c) =>
          !c.cut &&
          c.bindings?.some(
            (b) => b.kind === item.kind && b.itemId === item.itemId && b.time === 'material'
          )
      )
      .map((c) => c.id) ?? []
  );
}

// Keep the visible interval when it already fits. Otherwise carry the local offset.
export function timingTargets(sequence: ReviewSequence, item: TimingItem) {
  const owners = timingOwners(sequence, item);
  const previous = sequence.tracks
    .find((t) => t.id === item.trackId)
    ?.clips.find((c) => c.id === owners[0]);
  const length = item.end - item.start;
  const follower = 'ownerId' in item;
  return sequence.tracks.flatMap((track) => {
    if (!follower && track.id !== item.trackId) return [];
    return track.clips.flatMap((clip) => {
      if (clip.cut || track.locked || owners.includes(clip.id) || item.unavailable) return [];
      const end = clipEnd(clip);
      if (!follower && end - clip.start + VISUAL_EDGE_TOLERANCE < length) return [];
      const fits = follower
        ? item.start < end && item.end > clip.start
        : item.start >= clip.start && item.end <= end;
      const offset = previous ? Math.max(0, item.start - previous.start) : 0;
      const start = fits
        ? item.start
        : clip.start +
          (follower
            ? offset < end - clip.start
              ? offset
              : 0
            : Math.min(offset, Math.max(0, end - clip.start - length)));
      return [{ track, clip, start }];
    });
  });
}

/** Resolve IDs and time on the authoritative snapshot, never from client coordinates. */
export function changeClipTiming(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  command: ClipTimingCommand,
  locks: QuickEditUiState['lockedTracks'],
  ids: SequenceIds
): {
  sequence: ReviewSequence;
  content: { before: QuickEditAdvancedContent; after: QuickEditAdvancedContent } | undefined;
} {
  const selected = new Set(command.clips);
  const keys = new Set(command.items.map((item) => timingKey(item.kind, item.itemId)));
  let items = clipTimingItems(
    sequence,
    content,
    command.destination !== undefined ? timingClips(sequence) : command.clips,
    locks,
    command.destination !== undefined
  ).filter((item) => keys.has(timingKey(item.kind, item.itemId)));
  if (
    !items.length ||
    items.length !== command.items.length ||
    items.some(
      (item) =>
        item.unavailable || (command.destination === undefined && item.follow === command.follow)
    )
  )
    throw new RangeError('invalid-binding');
  if (command.destination !== undefined) {
    const item = items[0]!;
    const target = timingTargets(sequence, item).find((t) => t.clip.id === command.destination);
    if (
      !command.follow ||
      items.length !== 1 ||
      !target ||
      selected.size !== 1 ||
      !selected.has(target.clip.id)
    )
      throw new RangeError('invalid-binding');
    const delta = target.start - item.start;
    const times = { start: target.start, end: item.end + delta };
    items = [
      'ownerId' in item
        ? { ...item, ...times, ownerId: target.clip.id, trackId: target.track.id, delta }
        : { ...item, ...times },
    ];
  }
  const changes = new Map(items.map((item) => [timingKey(item.kind, item.itemId), item] as const));
  const visuals = mapVisuals(content, (kind, list) =>
    list.map((item) => {
      const edit = changes.get(timingKey(kind, item.id));
      if (!edit) return item;
      const next = { ...item, start: edit.start, end: edit.end, timeDomain: 'result' as const };
      delete next.visualAnchor;
      delete next.sourceAnchor;
      if (kind !== 'press') next.binding = command.follow ? 'recording' : 'timeline';
      return next;
    })
  );
  function update<T extends SequenceTrack | SequenceClip>(
    parent: T,
    additions: SequenceBinding[]
  ): T {
    const retained =
      parent.bindings?.filter(
        (link) => link.kind === 'caption' || !keys.has(timingKey(link.kind, link.itemId))
      ) ?? [];
    if (!additions.length && retained.length === (parent.bindings?.length ?? 0)) return parent;
    const result = { ...parent };
    if (retained.length || additions.length) result.bindings = [...retained, ...additions];
    else delete result.bindings;
    return result;
  }
  const tracks = sequence.tracks.map((track) => {
    const local = items.filter(
      (item): item is Item => !('ownerId' in item) && item.trackId === track.id
    );
    if (!local.length) return track;
    const shared: SequenceBinding[] = [];
    const attached = new Map<SequenceClip, SequenceBinding[]>();
    for (const { kind, itemId, start, end } of local) {
      if (!command.follow) {
        shared.push({ id: ids(), kind, itemId, time: 'project', position: 'layer' });
        continue;
      }
      for (const clip of covering(
        track.clips.filter((item) => selected.has(item.id)),
        { start, end }
      )) {
        const links = attached.get(clip) ?? [];
        const anchor = anchorSequenceVisual<ReviewVisualPlacement>(clip, {
          start,
          end,
        }).visualAnchor!;
        links.push({ id: ids(), kind, itemId, time: 'material', position: 'layer', anchor });
        attached.set(clip, links);
      }
    }
    return {
      ...update(track, shared),
      clips: track.clips.map((clip) => update(clip, attached.get(clip) ?? [])),
    };
  });
  const { sequence: result, content: after } = assignFollowers(
    { ...sequence, tracks },
    visuals,
    items.filter((item): item is FollowerItem => 'ownerId' in item),
    command.follow
  );
  validateSequence(result, sequence);
  return {
    sequence: result,
    content: sameReviewValue(content, after)
      ? undefined
      : { before: content, after: { ...after, schemaVersion: QUICK_EDIT_ADVANCED_SCHEMA_VERSION } },
  };
}
