import { parseSourceAudioAttenuationRanges } from '../../audio/source-envelope';
import { composeSourceAudioRanges } from '../../audio/source-attenuation';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { firstSegmentEndingAfterResult, projectReviewVoiceover } from '../voiceover-edits';
import type { ReviewTimeSegment } from '../time-segment';
import type {
  QuickEditAudioState,
  QuickEditOriginalAudioMute,
  QuickEditOriginalAudio,
  QuickEditOriginalAudioRange,
} from './types';

/** Disposable source-lane identity, independent from the normalized playback envelope. */
type ReviewOriginalAudioRangeView = QuickEditOriginalAudioRange & {
  origin: 'manual' | 'take' | 'mute';
  bindingId?: string;
  occurrenceId?: string;
};

const identity = (value: unknown, limit = 256): value is string =>
  typeof value === 'string' && !!value && value.trim() === value && value.length <= limit;
/** Parses only bounded attenuation metadata; take identities are admitted by the audio owner. */
export function parseOriginalAudioMutes(value: unknown): QuickEditOriginalAudioMute[] | null {
  if (!Array.isArray(value) || value.length > 512) return null;
  const entries: QuickEditOriginalAudioMute[] = [];
  const ids = new Set<string>();
  const clips = new Set<string>();
  for (const item of value) {
    if (!isRecord(item) || !identity(item['id']) || ids.has(item['id'])) return null;
    const id = item['id'];
    ids.add(id);
    if (item['kind'] === 'take') {
      if (!identity(id, 128) || !identity(item['clipId']) || clips.has(item['clipId'])) return null;
      clips.add(item['clipId']);
      entries.push({ id, kind: 'take', clipId: item['clipId'] });
    } else if (item['kind'] === 'range') {
      const range = parseSourceAudioAttenuationRanges([item])?.[0];
      const occurrenceId = item['occurrenceId'];
      if (!range || (occurrenceId !== undefined && !identity(occurrenceId))) return null;
      entries.push({ ...range, kind: 'range', ...(occurrenceId ? { occurrenceId } : {}) });
    } else return null;
  }
  return entries;
}

/** Rejects orphan bindings and aliases before they reach selectable source-lane identities. */
export function validOriginalAudioMuteBindings(audio: QuickEditAudioState): boolean {
  const manual = audio.original.ranges ?? [];
  const mutes = audio.original.mutes ?? [];
  const ranges = [...manual, ...mutes.filter((item) => item.kind === 'range')];
  const ids = new Set(ranges.map((item) => item.id));
  if (ids.size !== ranges.length) return false;
  return mutes.every(
    (item) =>
      item.kind === 'range' ||
      (!ids.has(item.id) &&
        !!audio.voiceoverSegments &&
        audio.voiceover.some((clip) => clip.id === item.clipId) &&
        !ranges.some((range) => {
          const prefix = `mute:${item.id}:`;
          return range.id.startsWith(prefix) && /^\d+$/.test(range.id.slice(prefix.length));
        }))
  );
}

function takeSourceRanges(
  audio: QuickEditAudioState,
  clipId: string,
  map: readonly ReviewTimeSegment[] | undefined
) {
  const clip = audio.voiceover.find((item) => item.id === clipId);
  if (!clip || clip.dormant || !map) return [];
  const ranges: Array<{ start: number; end: number }> = [];
  for (const slice of projectReviewVoiceover([clip], map)) {
    const sliceEnd = slice.timelineStart + slice.duration;
    for (
      let index = firstSegmentEndingAfterResult(map, slice.timelineStart);
      index < map.length;
      index++
    ) {
      const segment = map[index]!;
      if (segment.resultStart >= sliceEnd) break;
      if (segment.kind === 'cut') continue;
      const start = Math.max(slice.timelineStart, segment.resultStart);
      const end = Math.min(sliceEnd, segment.resultEnd);
      if (end <= start) continue;
      const from =
        start === segment.resultStart
          ? segment.sourceStart
          : Math.min(
              segment.sourceEnd,
              segment.sourceStart + (start - segment.resultStart) * segment.rate
            );
      const to =
        end === segment.resultEnd
          ? segment.sourceEnd
          : Math.min(
              segment.sourceEnd,
              segment.sourceStart + (end - segment.resultStart) * segment.rate
            );
      const previous = ranges.at(-1);
      if (previous?.end === from) previous.end = to;
      else if (to > from) ranges.push({ start: from, end: to });
    }
  }
  return ranges;
}

function muteOccurrence(audio: QuickEditAudioState, mute: QuickEditOriginalAudioMute) {
  return mute.kind === 'range'
    ? mute.occurrenceId
    : audio.voiceover.find((clip) => clip.id === mute.clipId)?.textSnapshot?.occurrenceId;
}

/** Project only to the inspected row. The stored source still owns all take associations. */
export function originalAudioMutesForTrack(
  audio: QuickEditAudioState,
  clips: readonly { occurrenceId: string }[]
) {
  if (!audio.original.mutes?.length) return audio.original.mutes;
  const occurrences = new Set(clips.map((clip) => clip.occurrenceId));
  return audio.original.mutes.filter((mute) => {
    const owner = muteOccurrence(audio, mute);
    return !owner || occurrences.has(owner);
  });
}

/** Projects linked geometry once per authored snapshot; this function never writes or adopts bytes. */
export function originalAudioRangeViews(
  audio: QuickEditAudioState,
  includeTakes = true,
  segments: readonly ReviewTimeSegment[] | undefined = audio.voiceoverSegments
): ReviewOriginalAudioRangeView[] {
  const ranges: ReviewOriginalAudioRangeView[] = (audio.original.ranges ?? []).map((range) => ({
    ...range,
    origin: 'manual',
  }));
  for (const item of audio.original.mutes ?? []) {
    if (item.kind === 'range') ranges.push({ ...item, origin: 'mute', bindingId: item.id });
    else if (includeTakes) {
      const occurrenceId = muteOccurrence(audio, item);
      takeSourceRanges(audio, item.clipId, segments).forEach((range, index) =>
        ranges.push({
          ...range,
          ...(occurrenceId ? { occurrenceId } : {}),
          id: `mute:${item.id}:${index}`,
          volume: 0,
          origin: 'take',
          bindingId: item.id,
        })
      );
    }
  }
  return ranges;
}

/** Playback identities remain private to the Gallery projection. */
function originalAudioPlaybackRanges(
  views: readonly ReviewOriginalAudioRangeView[]
): QuickEditOriginalAudioRange[] {
  return composeSourceAudioRanges(
    views.filter((range) => range.origin === 'manual'),
    views.filter((range) => range.origin !== 'manual')
  ).map((range, index) => ({ ...range, id: `source-envelope:${index}` }));
}

/** Playback-only envelope; the authored ranges and bindings remain the document authority. */
export function resolveOriginalSourceAudio(
  audio: QuickEditAudioState,
  includeTakes = true,
  segments: readonly ReviewTimeSegment[] | undefined = audio.voiceoverSegments
): QuickEditOriginalAudio {
  if (!audio.original.mutes?.length) return audio.original;
  const { mutes: _mutes, ...original } = audio.original;
  return {
    ...original,
    ranges: originalAudioPlaybackRanges(originalAudioRangeViews(audio, includeTakes, segments)),
  };
}

/** In a sequence the original envelope is in result time. Free takes apply to every occurrence. */
export function resolveSequenceOriginalAudio(
  audio: QuickEditAudioState,
  includeTakes: boolean,
  segments?: readonly ReviewTimeSegment[]
) {
  if (!audio.original.mutes?.length) return { original: audio.original };
  const shared: ReviewOriginalAudioRangeView[] = [];
  const byOccurrence = new Map<string, ReviewOriginalAudioRangeView[]>();
  for (const range of originalAudioRangeViews(audio, includeTakes, segments)) {
    const { occurrenceId } = range;
    if (!occurrenceId) shared.push(range);
    else {
      const list = byOccurrence.get(occurrenceId) ?? [];
      list.push(range);
      byOccurrence.set(occurrenceId, list);
    }
  }
  const { mutes: _mutes, ...original } = audio.original;
  return {
    original: { ...original, ranges: originalAudioPlaybackRanges(shared) },
    occurrences: Array.from(byOccurrence, ([occurrenceId, local]) => ({
      occurrenceId,
      ranges: originalAudioPlaybackRanges([...shared, ...local]),
    })),
  };
}

/** A manual overlay edit freezes all currently retained slices of that binding in one operation. */
export function changeOriginalAudioMute(args: {
  audio: QuickEditAudioState;
  id: string;
  patch: Partial<Pick<QuickEditOriginalAudioRange, 'start' | 'end' | 'volume'>> | null;
  duration: number;
  segments?: readonly ReviewTimeSegment[] | undefined;
}): QuickEditAudioState | null {
  const views = originalAudioRangeViews(args.audio, true, args.segments);
  const selected = views.find((item) => item.id === args.id && item.origin !== 'manual');
  if (!selected?.bindingId) return null;
  if (
    args.patch &&
    Object.entries(args.patch).every(
      ([key, value]) => selected[key as 'start' | 'end' | 'volume'] === value
    )
  )
    return args.audio;
  const replacement: QuickEditOriginalAudioMute[] = views
    .filter((item) => item.bindingId === selected.bindingId)
    .flatMap((item) => {
      if (item.id === args.id && args.patch === null) return [];
      return [
        {
          id: item.id,
          kind: 'range' as const,
          start: item.start,
          end: item.end,
          volume: item.volume,
          ...(item.occurrenceId ? { occurrenceId: item.occurrenceId } : {}),
          ...(item.id === args.id ? args.patch : {}),
        },
      ];
    });
  const mutes = [
    ...(args.audio.original.mutes ?? []).filter((item) => item.id !== selected.bindingId),
    ...replacement,
  ];
  const parsed = parseOriginalAudioMutes(mutes);
  if (!parsed || parsed.some((item) => item.kind === 'range' && item.end > args.duration))
    return null;
  const next = { ...args.audio, original: { ...args.audio.original, mutes: parsed } };
  return validOriginalAudioMuteBindings(next) ? next : null;
}
