import type { QuickEditAdvancedContent, QuickEditUiState } from '../advanced/types';
import { projectReviewTextFragment } from '../text-projection';
import { copySpeechPlacements } from '../speech-enhancement';
import { buildReviewTimeMap } from '../timeline';
import { bindReviewAudioClip, reviewAudioClipResultRange } from '../voiceover-edits';
import { clipEnd, sequenceDuration } from './clock';
import { projectSpeech, speechPieces } from './material-time';
import type { ClipFollower, ReviewSequence, SequenceClip, SequenceRange } from './model';

type Locks = QuickEditUiState['lockedTracks'];
type Kind = ClipFollower['kind'];
type Entry = SequenceRange & {
  kind: Kind;
  lane: 'text' | 'voiceover' | 'music';
  itemId: string;
  occurrence?: string;
  complex?: boolean;
  sourceBound?: boolean;
  caption?: string;
};
export type FollowerItem = Entry & {
  trackId: string;
  ownerId: string;
  delta?: number;
  follow: boolean;
  unavailable: 'locked' | 'partial' | 'clock' | undefined;
};

export function timingKey(kind: string, id: string) {
  return kind + ':' + id;
}

export function followerRanges(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  linkedOnly = false
) {
  const result: Entry[] = [];
  const map = buildReviewTimeMap(sequenceDuration(sequence, content.audio), []);
  for (const lane of ['voiceover', 'music'] as const) {
    for (const clip of content.audio[lane]) {
      const range = reviewAudioClipResultRange(clip, map, lane);
      if (!range) continue;
      result.push({
        ...range,
        kind: lane,
        lane,
        itemId: clip.id,
        sourceBound: clip.binding !== 'timeline' || !!clip.sourceAnchor || !!clip.freezePlacement,
        complex: Math.abs(range.end - range.start - clip.duration / (clip.tempo ?? 1)) > 1e-7,
      });
    }
  }
  for (const sound of sequence.sounds)
    result.push({
      kind: 'sound',
      lane: sound.lane,
      itemId: sound.id,
      start: sound.start,
      end: clipEnd(sound),
    });
  const project = projectSpeech(sequence);
  for (const fragment of content.text?.fragments ?? []) {
    if (linkedOnly && fragment.timeDomain === 'source' && fragment.origin?.occurrenceId) {
      const shown = project(fragment);
      for (const range of speechPieces(fragment, shown.materialTime ?? []).ranges)
        result.push({
          ...range,
          kind: 'caption',
          lane: 'text',
          itemId: fragment.id,
          occurrence: fragment.origin.occurrenceId,
        });
      continue;
    }
    if (fragment.timeDomain === 'result' && !fragment.sourceAnchor) {
      result.push({
        kind: 'caption',
        lane: 'text',
        itemId: fragment.id,
        start: fragment.start,
        end: fragment.end,
        caption: fragment.text,
      });
      continue;
    }
    const shown = project(fragment);
    const { ranges, partiallyExcluded } = projectReviewTextFragment(shown, map);
    if (!ranges.length) continue;
    const occurrence = shown.materialTime && fragment.origin?.occurrenceId;
    result.push({
      kind: 'caption',
      lane: 'text',
      itemId: fragment.id,
      caption: fragment.text,
      start: ranges[0]!.start,
      end: ranges.at(-1)!.end,
      ...(occurrence && { occurrence }),
      sourceBound: true,
      complex: ranges.length !== 1 || partiallyExcluded,
    });
  }
  return result;
}

/** One whole take follows one member, even if it spans several tracks or gaps. */
export function followerItems(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  selected: ReadonlySet<string>,
  locks: Locks,
  linkedOnly = false,
  includeDetached = false
) {
  const members = sequence.tracks.flatMap((track) =>
    track.clips
      .filter((clip) => !clip.cut && selected.has(clip.id))
      .map((clip) => ({ track, clip }))
  );
  const byId = new Map(members.map((member) => [member.clip.id, member]));
  const byOccurrence = new Map<string, typeof members>();
  for (const member of members) {
    const occurrence = member.clip.occurrenceId;
    const group = byOccurrence.get(occurrence) ?? [];
    group.push(member);
    byOccurrence.set(occurrence, group);
  }
  const owners = new Map<string, string>();
  for (const track of sequence.tracks)
    for (const clip of track.clips)
      for (const link of clip.followers ?? [])
        owners.set(timingKey(link.kind, link.itemId), clip.id);
  const items: FollowerItem[] = [];
  for (const entry of followerRanges(sequence, content, linkedOnly)) {
    const owner = owners.get(timingKey(entry.kind, entry.itemId));
    if (owner && !selected.has(owner)) continue;
    if (linkedOnly && !owner && !entry.occurrence) continue;
    if (linkedOnly && entry.occurrence) {
      for (const { clip, track } of byOccurrence.get(entry.occurrence) ?? []) {
        const start = Math.max(entry.start, clip.start),
          end = Math.min(entry.end, clipEnd(clip));
        if (end > start)
          items.push({
            ...entry,
            start,
            end,
            ownerId: clip.id,
            trackId: track.id,
            follow: true,
            unavailable: locks?.text || track.locked ? 'locked' : undefined,
          });
      }
      continue;
    }
    let best = owner ? byId.get(owner) : undefined;
    let score = 0;
    if (!owner)
      for (const member of entry.occurrence
        ? (byOccurrence.get(entry.occurrence) ?? [])
        : members) {
        const { clip } = member;
        const overlap = Math.min(clipEnd(clip), entry.end) - Math.max(clip.start, entry.start);
        if (overlap <= 1e-7) continue;
        if (clip.start <= entry.start) {
          best = member;
          break;
        }
        if (overlap > score) {
          best = member;
          score = overlap;
        }
      }
    if (!best && includeDetached && !owner && !entry.occurrence)
      best = members.find((m) => !m.track.locked);
    if (!best) continue;
    const { track, clip } = best;
    const partial =
      entry.occurrence &&
      (byOccurrence.get(entry.occurrence) ?? []).reduce(
        (total, { clip }) =>
          total +
          Math.max(0, Math.min(entry.end, clipEnd(clip)) - Math.max(clip.start, entry.start)),
        0
      ) <
        entry.end - entry.start - 1e-7;
    items.push({
      ...entry,
      trackId: track.id,
      ownerId: clip.id,
      follow: !!owner || !!entry.occurrence,
      unavailable:
        locks?.[entry.lane] || track.locked
          ? 'locked'
          : partial
            ? 'partial'
            : entry.complex && !owner
              ? 'clock'
              : undefined,
    });
  }
  return items;
}

export function assignFollowers(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  items: FollowerItem[],
  follow: boolean
) {
  if (!items.length) return { sequence, content };
  const changes = new Map(items.map((item) => [timingKey(item.kind, item.itemId), item]));
  const tracks = sequence.tracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) => {
      const links = (clip.followers ?? []).filter(
        (link) => !changes.has(timingKey(link.kind, link.itemId))
      );
      if (follow)
        for (const item of items)
          if (item.ownerId === clip.id)
            links.push({
              kind: item.kind,
              itemId: item.itemId,
              at: Math.max(0, item.start - clip.start),
            });
      if (links.length) return { ...clip, followers: links };
      const next = { ...clip };
      delete next.followers;
      return next;
    }),
  }));
  const audio = { ...content.audio };
  for (const lane of ['music', 'voiceover'] as const)
    audio[lane] = audio[lane].map((clip) => {
      const entry = changes.get(timingKey(lane, clip.id));
      return entry && follow ? bindReviewAudioClip(clip, 'timeline', [], lane, entry.start) : clip;
    });
  const result = { ...content, audio };
  const project = projectSpeech(sequence);
  if (content.text)
    result.text = {
      ...content.text,
      fragments: content.text.fragments.map((fragment) => {
        const item = changes.get(timingKey('caption', fragment.id));
        if (!item || (!item.delta && fragment.timeDomain === 'result' && !fragment.sourceAnchor))
          return fragment;
        const { materialTime, sourceAnchor: _anchor, ...rest } = project(fragment);
        const next = {
          ...rest,
          start: item.start,
          end: item.end,
          timeDomain: 'result' as const,
          timingRevision: fragment.timingRevision + 1,
        };
        if (materialTime && fragment.words)
          next.words = fragment.words.map((word) => {
            const ranges = speechPieces(word, materialTime).ranges;
            if (ranges.length !== 1) throw new RangeError('invalid-binding');
            return { ...word, ...ranges[0]! };
          });
        const delta = item.delta ?? 0;
        if (delta && next.words)
          next.words = next.words.map((w) => ({
            ...w,
            start: w.start + delta,
            end: w.end + delta,
          }));
        return next;
      }),
    };
  const sounds = sequence.sounds.map((sound) => {
    const delta = changes.get(timingKey('sound', sound.id))?.delta;
    return delta
      ? {
          ...sound,
          start: sound.start + delta,
          gains: sound.gains.map((g) => ({ ...g, start: g.start + delta, end: g.end + delta })),
        }
      : sound;
  });
  return { sequence: { ...sequence, tracks, sounds }, content: result };
}

type Pair = { source: SequenceClip; copy: SequenceClip };
type Motion = { delta: number; id: string };

/** Compare the same local point across a split, ripple or drag. Deleted owners release their items. */
export function transportFollowers(
  before: ReviewSequence,
  after: ReviewSequence,
  content: QuickEditAdvancedContent,
  locks: Locks,
  duplicate?: {
    pairs: Pair[];
    ids: () => string;
    frozen?: { sequence: ReviewSequence; content: QuickEditAdvancedContent };
  },
  independent?: ReadonlyMap<string, Motion>,
  stationary?: ReadonlySet<string>
) {
  const anchors = new Map<string, number>();
  for (const track of before.tracks)
    for (const clip of track.clips)
      for (const link of clip.followers ?? [])
        anchors.set(timingKey(link.kind, link.itemId), clip.start + link.at);
  if (!anchors.size && !independent?.size && !duplicate?.frozen)
    return { sequence: after, content };
  const moved = new Map<string, Motion>(independent);
  const copied = new Map<string, Motion>();
  const additions = new Map<string, ClipFollower[]>();
  for (const track of after.tracks)
    for (const clip of track.clips)
      for (const link of clip.followers ?? []) {
        const key = timingKey(link.kind, link.itemId);
        const old = anchors.get(key);
        if (old === undefined || clip.cut || stationary?.has(clip.id)) continue;
        const delta = clip.start + link.at - old;
        if (Math.abs(delta) > 1e-7) moved.set(key, { delta, id: link.itemId });
      }
  if (duplicate)
    for (const { source, copy } of duplicate.pairs) {
      if (!source.followers?.length) continue;
      additions.set(
        copy.id,
        source.followers.map((link) => {
          const id = duplicate.ids();
          copied.set(timingKey(link.kind, link.itemId), { delta: copy.start - source.start, id });
          return { ...link, itemId: id };
        })
      );
    }
  if (!moved.size && !copied.size) return { sequence: after, content };
  function transform<T extends { id: string }>(
    list: readonly T[],
    kind: Kind,
    lane: (item: T) => Entry['lane'],
    place: (item: T, motion: Motion) => T,
    frozen?: readonly T[]
  ) {
    const result = list.flatMap((item) => {
      const key = timingKey(kind, item.id);
      const move = moved.get(key),
        copy = frozen ? undefined : copied.get(key);
      if ((move || copy) && locks?.[lane(item)]) throw new RangeError('track-locked');
      const original = move ? place(item, move) : item;
      return copy ? [original, place(item, copy)] : [original];
    });
    for (const item of frozen ?? []) {
      const motion = copied.get(timingKey(kind, item.id));
      if (!motion) continue;
      if (locks?.[lane(item)]) throw new RangeError('track-locked');
      result.push(place(item, motion));
    }
    return result;
  }
  function shift(time: number, delta: number) {
    if (time + delta < -1e-7) throw new RangeError('invalid-placement');
    return Math.max(0, time + delta);
  }
  const sounds = transform(
    after.sounds,
    'sound',
    (sound) => sound.lane,
    (sound, { id, delta }) => {
      const newId = (old: string) => (id !== sound.id && duplicate ? duplicate.ids() : old);
      return {
        ...sound,
        id,
        start: shift(sound.start, delta),
        holds: sound.holds.map((hold) => ({ ...hold, id: newId(hold.id) })),
        gains: sound.gains.map((gain) => ({
          ...gain,
          id: newId(gain.id),
          start: shift(gain.start, delta),
          end: gain.end + delta,
        })),
      };
    },
    duplicate?.frozen?.sequence.sounds
  );
  const result = { ...content, audio: { ...content.audio } };
  for (const lane of ['voiceover', 'music'] as const)
    result.audio[lane] = transform(
      content.audio[lane],
      lane,
      () => lane,
      (clip, { id, delta }) => {
        if (clip.binding !== 'timeline' || clip.sourceAnchor || clip.freezePlacement)
          throw new RangeError('invalid-binding');
        return { ...clip, id, timelineStart: shift(clip.timelineStart, delta) };
      },
      duplicate?.frozen?.content.audio[lane]
    );
  if (copied.size) {
    result.audio = copySpeechPlacements(
      result.audio,
      duplicate?.frozen?.content.audio ?? content.audio,
      (item) => {
        if (item.kind !== 'sound' && item.kind !== 'voiceover') return [];
        const copy = copied.get(timingKey(item.kind, item.id));
        return copy ? [{ kind: item.kind, id: copy.id }] : [];
      }
    );
  }
  const text = content.text ?? duplicate?.frozen?.content.text;
  if (text && (content.text || [...copied.keys()].some((key) => key.startsWith('caption:'))))
    result.text = {
      ...text,
      fragments: transform(
        content.text?.fragments ?? [],
        'caption',
        () => 'text',
        (fragment, { id, delta }) => {
          if (fragment.timeDomain !== 'result' || fragment.sourceAnchor)
            throw new RangeError('invalid-binding');
          return {
            ...fragment,
            id,
            start: shift(fragment.start, delta),
            end: fragment.end + delta,
            timingRevision: fragment.timingRevision + 1,
            ...(fragment.words && {
              words: fragment.words.map((word) => ({
                ...word,
                start: shift(word.start, delta),
                end: word.end + delta,
              })),
            }),
          };
        },
        duplicate?.frozen?.content.text?.fragments ?? (duplicate?.frozen ? [] : undefined)
      ),
    };
  const tracks = additions.size
    ? after.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => {
          const followers = additions.get(clip.id);
          return followers ? { ...clip, followers } : clip;
        }),
      }))
    : after.tracks;
  return { sequence: { ...after, tracks, sounds }, content: result };
}
