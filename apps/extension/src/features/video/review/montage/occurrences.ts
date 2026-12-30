import { transportFollowers } from './clip-followers';
import { copySpeechPlacements } from '../speech-enhancement';
import { sameReviewValue } from '../history-value';
import { validateSequence } from './commands';
import type { QuickEditAdvancedContent, QuickEditUiState } from '../advanced/types';
import { copyReviewFocus } from '../advanced/zoom';
import { editRectangleKeys } from '../annotation-effects/shape';
import {
  copyGraphicGroups,
  extendSplitGraphicGroups,
  remapCopiedGraphic,
} from '../annotation-effects/graphic-groups';
import {
  prepareReviewAnnotationAppend,
  type ReviewAnnotationEffects,
} from '../annotation-effects/types';
import { bindingKey, sequenceBindingsFit } from './anchors';
import { differenceOfSequence } from './change';
import type { ReviewSequence, SequenceBinding, SequenceClip, SequenceIds } from './model';

type Identity = (kind: SequenceBinding['kind'], itemId: string) => string | undefined;

function copiedGraphics(
  source: ReviewAnnotationEffects,
  lookup: Identity,
  destination: ReviewAnnotationEffects | undefined,
  newId: SequenceIds,
  mode: 'copy' | 'split'
) {
  const selected = [...source.instances, ...(source.shapeClips ?? []), ...(source.textClips ?? [])]
    .filter(
      (item) => lookup('shape', item.id) || lookup('label', item.id) || lookup('effect', item.id)
    )
    .sort((a, b) => a.order - b.order);
  if (!selected.length) return destination;
  const { lane, order } = prepareReviewAnnotationAppend(destination, selected.length);
  const rank = new Map(selected.map((item, index) => [item.id, order + index]));
  const ids = new Map(
    selected.map((item) => [
      item.id,
      lookup('kind' in item ? 'shape' : 'text' in item ? 'label' : 'effect', item.id)!,
    ])
  );
  const instances = source.instances.flatMap((item) => {
    const id = lookup('effect', item.id);
    return id
      ? [remapCopiedGraphic({ ...structuredClone(item), id, order: rank.get(item.id)! }, ids)]
      : [];
  });
  const shapes = source.shapeClips?.flatMap((item) => {
    const id = lookup('shape', item.id);
    if (!id) return [];
    const copy = remapCopiedGraphic(
      { ...structuredClone(item), id, order: rank.get(item.id)! },
      ids
    );
    return [editRectangleKeys(copy, [], true)];
  });
  const titles = source.textClips?.flatMap((item) => {
    const id = lookup('label', item.id);
    if (!id) return [];
    const copy = { ...structuredClone(item), id, order: rank.get(item.id)! };
    if (copy.parent && mode === 'copy' && !ids.has(copy.parent.id))
      throw new RangeError('missing-parent');
    return [remapCopiedGraphic(copy, ids)];
  });
  return {
    ...(mode === 'split'
      ? extendSplitGraphicGroups(lane, ids)
      : copyGraphicGroups(lane, source.graphicGroups, ids, newId)),
    instances: [...lane.instances, ...instances],
    ...(shapes?.length ? { shapeClips: [...(lane.shapeClips ?? []), ...shapes] } : {}),
    ...(titles?.length ? { textClips: [...(lane.textClips ?? []), ...titles] } : {}),
  };
}

type Pair = { source: SequenceClip; copy: SequenceClip };

export function copyOwners(
  content: QuickEditAdvancedContent,
  pairs: readonly Pair[],
  ids: SequenceIds,
  extra: readonly Pick<SequenceBinding, 'kind' | 'itemId'>[] = [],
  from = content,
  mode: 'copy' | 'split' = 'copy'
) {
  const replacements = new Map<string, string>();
  function reserve(kind: SequenceBinding['kind'], itemId: string) {
    const key = bindingKey(kind, itemId);
    if (!replacements.has(key)) replacements.set(key, ids());
    return replacements.get(key)!;
  }
  const lookup: Identity = (kind, id) => replacements.get(bindingKey(kind, id));
  for (const entry of extra) reserve(entry.kind, entry.itemId);
  const clips = new Map<string, SequenceClip>();
  const occurrences = new Map<string, Pair[]>();
  for (const pair of pairs) {
    const { copy, source } = pair;
    const group = occurrences.get(source.occurrenceId) ?? [];
    group.push(pair);
    occurrences.set(source.occurrenceId, group);
    if (copy.bindings)
      clips.set(copy.id, {
        ...copy,
        bindings: copy.bindings.map((binding) => ({
          ...binding,
          itemId: reserve(binding.kind, binding.itemId),
        })),
      });
  }
  for (const fragment of from.text?.fragments ?? []) {
    const occurrence = fragment.origin?.occurrenceId;
    if (!occurrence || fragment.timeDomain !== 'source') continue;
    if (
      occurrences.get(occurrence)?.some(({ source }) => {
        const offset = source.audio?.offset ?? 0;
        return (
          fragment.start < source.sourceEnd - offset && fragment.end > source.sourceStart - offset
        );
      })
    )
      reserve('caption', fragment.id);
  }
  const audio = copySpeechPlacements(content.audio, from.audio, (item) => {
    if (item.kind !== 'occurrence') return [];
    const ids = new Set(occurrences.get(item.id)?.map(({ copy }) => copy.occurrenceId));
    return Array.from(ids, (id) => ({ kind: 'occurrence', id }));
  });
  if (!replacements.size && audio === content.audio) return { content, clips, lookup };
  const next = { ...content, audio };
  const regions = from.zoom.regions.flatMap((region) => {
    const id = lookup('focus', region.id);
    if (!id) return [];
    return [
      copyReviewFocus(region, id, ids, region.linkTo ? lookup('focus', region.linkTo) : undefined),
    ];
  });
  if (regions.length)
    next.zoom = { ...content.zoom, regions: [...content.zoom.regions, ...regions] };
  if (from.annotationEffects) {
    const graphics = copiedGraphics(
      from.annotationEffects,
      lookup,
      content.annotationEffects,
      ids,
      mode
    );
    if (graphics) next.annotationEffects = graphics;
  }
  if (from.cursorMotions) {
    const motions = from.cursorMotions.flatMap((item) => {
      const id = lookup('cursor', item.id);
      return id ? [{ ...structuredClone(item), id }] : [];
    });
    if (motions.length) next.cursorMotions = [...(content.cursorMotions ?? []), ...motions];
  }
  const timeline = content.interactionTimeline;
  if (timeline) {
    const presses = (from.interactionTimeline?.presses ?? []).flatMap((item) => {
      const id = lookup('press', item.id);
      return id ? [{ ...structuredClone(item), id }] : [];
    });
    if (presses.length)
      next.interactionTimeline = { ...timeline, presses: [...timeline.presses, ...presses] };
  }
  if (from.text) {
    const phrases = from.text.fragments.flatMap((item) => {
      const id = lookup('caption', item.id);
      if (!id) return [];
      const phrase = { ...structuredClone(item), id };
      const group = phrase.origin?.occurrenceId && occurrences.get(phrase.origin.occurrenceId);
      if (phrase.origin?.kind === 'original' && group)
        phrase.origin = { ...phrase.origin, occurrenceId: group[0]!.copy.occurrenceId };
      return [phrase];
    });
    if (phrases.length)
      next.text = {
        ...(content.text ?? from.text),
        fragments: [...(content.text?.fragments ?? []), ...phrases],
      };
  }
  return { content: next, clips, lookup };
}

/** The saved delta includes every new owner. Undo and redo never re-run the ID generator. */
export function clipDuplicate(
  before: ReviewSequence,
  after: ReviewSequence,
  content: QuickEditAdvancedContent,
  selected: readonly string[],
  ids: SequenceIds,
  locks?: QuickEditUiState['lockedTracks'],
  independent?: Parameters<typeof transportFollowers>[5],
  frozen?: { sequence: ReviewSequence; content: QuickEditAdvancedContent }
) {
  const clips = before.tracks.flatMap((track) => track.clips);
  const existing = new Set(clips.map((item) => item.occurrenceId));
  const originals = new Set(selected);
  const sources = (frozen?.sequence.tracks.flatMap((track) => track.clips) ?? clips).filter(
    (item) => originals.has(item.id)
  );
  const copies = after.tracks
    .flatMap((track) => track.clips)
    .filter((item) => !existing.has(item.occurrenceId));
  if (!sources.length || sources.length !== selected.length || copies.length !== sources.length)
    throw new RangeError('missing-clip');
  const pairs = sources.map((source, index) => {
    const copy = copies[index]!;
    if (
      source.sourceId !== copy.sourceId ||
      source.sourceStart !== copy.sourceStart ||
      source.sourceEnd !== copy.sourceEnd
    )
      throw new RangeError('invalid-duplicate');
    return { source, copy };
  });
  const { content: result, clips: replacements } = copyOwners(
    content,
    pairs,
    ids,
    [],
    frozen?.content
  );

  const sequence = {
    ...after,
    tracks: after.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => replacements.get(clip.id) ?? clip),
    })),
  };
  const moved = transportFollowers(
    before,
    sequence,
    result,
    locks,
    { pairs, ids, ...(frozen && { frozen }) },
    independent
  );
  validateSequence(moved.sequence, before);
  if (!sequenceBindingsFit(moved.sequence, moved.content)) throw new RangeError('invalid-binding');
  return {
    change: differenceOfSequence(before, moved.sequence),
    ...(!sameReviewValue(content, moved.content) && {
      content: { before: content, after: moved.content },
    }),
  };
}
