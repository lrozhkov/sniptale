import type { QuickEditAdvancedContent } from '../advanced/types';
import { sameReviewValue } from '../history-value';
import { projectReviewTextFragment } from '../text-projection';
import { projectAnchoredReviewText } from '../text-timing';
import type { ReviewTextFragment } from '../text-types';
import { sameSpeedMotion } from '../speed-ramp';
import { readSpeedRamps } from '../speed-ramp-storage';
import { reviewSegmentSourceTime, type ReviewTimeSegment } from '../time-segment';
import {
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  anchorReviewVisualBounded,
  anchorReviewVisualSource,
  findReviewTimeSegmentAtResultTime,
  isCanonicalReviewVisualAnchor,
  parseReviewVisualAnchor,
  projectReviewVisualAnchor,
  resolveReviewVisualAnchorTime,
  reviewVisualAnchorDuration,
  type ReviewVisualPlacement,
} from '../visual-anchor';
import { spanSegments, type prepareTrackClock } from './clock';
import type {
  ReviewSequence,
  SequenceBinding,
  SequenceClip,
  SequenceHold,
  SequenceTrack,
} from './model';

type Anchor = NonNullable<ReviewVisualPlacement['visualAnchor']>;
type Version = { occurrenceId?: string; binding: SequenceBinding };
type TrackClock = ReturnType<typeof prepareTrackClock>;

export function bindingKey(kind: SequenceBinding['kind'], id: string) {
  return kind + ':' + id;
}

/** One occurrence can share a link after a split. Its local versions must remain unambiguous. */
export function validateBindingOwners(sequence: ReviewSequence) {
  const versions = new Map<string, Version>();
  const hidden = new Set(sequence.unplaced?.map(({ kind, itemId }) => bindingKey(kind, itemId)));
  if (hidden.size !== (sequence.unplaced?.length ?? 0)) throw new RangeError('duplicate-binding');
  const holds = new Map<string, Map<string, SequenceHold[]>>();

  function check(links: readonly SequenceBinding[], occurrenceId?: string) {
    const targets = new Set<string>();
    for (const binding of links) {
      if (
        binding.anchor?.some((span) => 'ramp' in span) &&
        (binding.time !== 'material' ||
          binding.kind === 'caption' ||
          !isCanonicalReviewVisualAnchor(binding.anchor) ||
          !parseReviewVisualAnchor(binding.anchor, 172800, { format: readSpeedRamps }))
      )
        throw new RangeError('invalid-binding');
      const current = versions.get(binding.id);
      const target = bindingKey(binding.kind, binding.itemId);
      if (
        (binding.timingOffset !== undefined &&
          (!Number.isFinite(binding.timingOffset) ||
            Math.abs(binding.timingOffset) > 172800 ||
            binding.time !== 'material' ||
            binding.kind === 'caption')) ||
        (binding.positionTrackId !== undefined &&
          (!binding.positionTrackId.trim() ||
            binding.position !== 'layer' ||
            binding.time !== 'material')) ||
        (binding.time === 'project' &&
          binding.anchor &&
          (occurrenceId !== undefined ||
            binding.anchor.length > MAX_REVIEW_VISUAL_ANCHOR_SPANS ||
            !binding.anchor.length ||
            !isCanonicalReviewVisualAnchor(binding.anchor) ||
            binding.anchor.some((span) => span.freezeId !== undefined || span.rate !== 1))) ||
        !binding.id.trim() ||
        !binding.itemId.trim() ||
        targets.has(target) ||
        hidden.has(target) ||
        (binding.time === 'project' && binding.position === 'canvas') ||
        (!occurrenceId && binding.time !== 'project') ||
        (current &&
          (!occurrenceId ||
            current.occurrenceId !== occurrenceId ||
            !sameReviewValue(current.binding, binding)))
      )
        throw new RangeError('invalid-binding');
      targets.add(target);
      versions.set(binding.id, { binding, ...(occurrenceId ? { occurrenceId } : {}) });
    }
    return targets;
  }

  for (const track of sequence.tracks) {
    const shared = check(track.bindings ?? []);
    for (const clip of track.clips) {
      if (clip.bindings) {
        const local = check(clip.bindings, clip.occurrenceId);
        for (const target of local)
          if (shared.has(target)) throw new RangeError('duplicate-binding');
      }
      if (!clip.holds.length) continue;
      const groups = holds.get(clip.occurrenceId) ?? new Map<string, SequenceHold[]>();
      holds.set(clip.occurrenceId, groups);
      for (const hold of clip.holds) {
        const id = hold.origin?.id ?? hold.id;
        const pieces = groups.get(id) ?? [];
        pieces.push(hold);
        groups.set(id, pieces);
      }
    }
  }
  for (const groups of holds.values()) {
    for (const pieces of groups.values()) checkHoldOrigin(pieces);
  }
}

function checkHoldOrigin(pieces: SequenceHold[]) {
  pieces.sort((a, b) => (a.origin?.offset ?? 0) - (b.origin?.offset ?? 0));
  const first = pieces[0]!;
  let end = 0;
  // A cut subtracts absolute result instants before adding the elapsed hold time.
  const rounding = 4 * Number.EPSILON * 172800;
  for (const hold of pieces) {
    const offset = hold.origin?.offset ?? 0;
    if (
      (hold.origin && (!hold.origin.id.trim() || hold.id === hold.origin.id)) ||
      !(offset >= 0 && offset >= end - rounding && offset + hold.duration <= 600 + rounding) ||
      first.at !== hold.at ||
      first.frameTime !== hold.frameTime ||
      first.frameDuration !== hold.frameDuration
    )
      throw new RangeError('invalid-hold-origin');
    end = offset + hold.duration;
  }
}

/** Capture once, before a result-time object starts following material. */
export function anchorSequenceVisual<T extends ReviewVisualPlacement>(
  clip: SequenceClip,
  item: T
): T {
  if (item.visualAnchor) return item;
  if (clip.cut) throw new RangeError('missing-clip');
  const anchored = anchorReviewVisualBounded(
    item,
    spanSegments(clip),
    MAX_REVIEW_VISUAL_ANCHOR_SPANS
  );
  if (!anchored?.item.visualAnchor) throw new RangeError('invalid-anchor');
  const holds = new Map(clip.holds.map((hold) => [hold.id, hold.origin]));
  const visualAnchor = anchored.item.visualAnchor.map((span) => {
    const origin = span.freezeId ? holds.get(span.freezeId) : undefined;
    if (!origin) return span;
    return {
      ...span,
      freezeId: origin.id,
      start: span.start + origin.offset,
      end: span.end + origin.offset,
    };
  });
  return { ...item, visualAnchor };
}

function localAnchor(anchor: Anchor, clip: SequenceClip) {
  if (!clip.holds.some((hold) => hold.origin)) return anchor;
  const byOrigin = new Map(clip.holds.map((hold) => [hold.origin?.id ?? hold.id, hold]));
  return anchor.flatMap((span) => {
    if (!span.freezeId) return [span];
    const hold = byOrigin.get(span.freezeId);
    if (!hold) return [];
    const offset = hold.origin?.offset ?? 0;
    const start = Math.max(offset, span.start);
    const end = Math.min(offset + hold.duration, span.end);
    if (end <= start) return [];
    return [
      {
        ...span,
        start: start - offset,
        end: end - offset,
        offset: span.offset + (start - span.start) / span.rate,
        freezeId: hold.id,
      },
    ];
  });
}

interface Owner extends ReviewVisualPlacement {
  binding?: 'timeline' | 'recording';
  id: string;
  timeDomain?: 'source' | 'result';
  enabled?: boolean;
  dormant?: boolean;
  sourceAnchor?: { start: number; end: number } | ReviewTextFragment['sourceAnchor'];
  showInVideo?: boolean;
}

/** Index only real authoring objects. An ID in another lane cannot satisfy a dangling link. */
export function indexSequenceOwners(content: QuickEditAdvancedContent | undefined) {
  const owners = new Map<string, Owner>();
  function add(kind: SequenceBinding['kind'], items?: readonly Owner[]) {
    for (const item of items ?? []) owners.set(bindingKey(kind, item.id), item);
  }
  add('focus', content?.zoom.regions);
  add('effect', content?.annotationEffects?.instances);
  add('label', content?.annotationEffects?.textClips);
  add('shape', content?.annotationEffects?.shapeClips);
  add('cursor', content?.cursorMotions);
  add('press', content?.interactionTimeline?.presses);
  add('caption', content?.text?.fragments);
  return (binding: Pick<SequenceBinding, 'kind' | 'itemId'>) =>
    owners.get(bindingKey(binding.kind, binding.itemId));
}

function hasMaterialClock(item: Owner) {
  return item.visualAnchor
    ? item.visualAnchor.length > 0 && isCanonicalReviewVisualAnchor(item.visualAnchor)
    : !!item.sourceAnchor || item.timeDomain !== 'result';
}

/** Check cross-references only with both the complete sequence and authoring snapshot present. */
export function sequenceBindingsFit(sequence: ReviewSequence, content: QuickEditAdvancedContent) {
  const find = indexSequenceOwners(content);
  const privacy = new Set(
    content.annotationEffects?.shapeClips?.filter((item) => item.privacy).map((item) => item.id)
  );
  const pending = new Set(privacy);
  for (const entry of sequence.unplaced ?? [])
    if (entry.kind === 'shape') pending.delete(entry.itemId);
  const groups = content.annotationEffects?.graphicGroups;
  const membership =
    groups &&
    new Map(groups.flatMap((group) => group.members.map((id) => [id, group.id] as const)));
  const planes = new Map<string, string | null>();
  let durations: Map<string, number> | undefined;
  function valid(binding: SequenceBinding, trackId: string, clip?: SequenceClip) {
    const item = find(binding);
    if (binding.kind === 'shape' && privacy.has(binding.itemId)) {
      if (
        binding.position !== 'layer' ||
        (binding.positionTrackId &&
          !sequence.tracks.some((track) => track.id === binding.positionTrackId))
      )
        return false;
      pending.delete(binding.itemId);
    }
    // Legacy clips can omit graphicTrack. The sequence still owns their actual projection.
    const group =
      (binding.kind === 'shape' || binding.kind === 'label' || binding.kind === 'effect') &&
      membership?.get(binding.itemId);
    if (group) {
      const plane = binding.position === 'layer' ? (binding.positionTrackId ?? trackId) : null;
      if (planes.has(group) && planes.get(group) !== plane) return false;
      planes.set(group, plane);
    }
    if (binding.anchor)
      return (
        !!item &&
        (binding.time === 'material' ||
          (binding.position === 'layer' && item.binding !== 'timeline')) &&
        reviewVisualAnchorDuration(binding.anchor) <= item.end - item.start + 1e-7
      );
    if (!item || binding.time === 'project') return !!item;
    if (!hasMaterialClock(item)) return false;
    // Without a local anchor the owner's motion is projected on this clip's source.
    return !item.visualAnchor?.some(({ ramp }) => {
      if (!ramp) return false;
      durations ??= new Map(sequence.sources.map(({ id, duration }) => [id, duration]));
      return !clip || ramp.sourceEnd > (durations.get(clip.sourceId) ?? 0);
    });
  }
  return (
    (!sequence.unplaced || sequence.unplaced.every((entry) => !!find(entry))) &&
    sequence.tracks.every(
      (track) =>
        (!track.layerStyle?.mask || !privacy.has(track.layerStyle.mask.sourceId)) &&
        (track.bindings?.every((link) => valid(link, track.id)) ?? true) &&
        track.clips.every(
          (clip) => clip.bindings?.every((link) => valid(link, track.id, clip)) ?? true
        )
    ) &&
    !pending.size
  );
}

function materialAnchor(item: Owner): Anchor {
  if (item.visualAnchor) return item.visualAnchor;
  const source = item.sourceAnchor;
  if (source && 'spans' in source) {
    return source.spans.map(({ start, end, offset, duration }) => ({
      start,
      end,
      offset,
      rate: (end - start) / duration,
    }));
  }
  return anchorReviewVisualSource(source ?? item);
}

type Slice = { start: number; end: number; rate: number; offset: number };

function isCaption(owner: Owner): owner is ReviewTextFragment {
  return 'timingRevision' in owner;
}

/** Source words pause during a held picture. Narration uses Review's continuous speech clock. */
function captionSlices(
  fragment: ReviewTextFragment,
  segments: readonly ReviewTimeSegment[],
  anchor: Anchor
) {
  const ranges = fragment.sourceAnchor
    ? projectAnchoredReviewText(fragment, segments)
    : projectReviewTextFragment(fragment, segments).ranges;
  const voice = fragment.origin?.kind === 'voiceover' && !!fragment.sourceAnchor;
  let index = 0;
  let elapsed = 0;
  return ranges.flatMap(({ start, end }) => {
    const part = findReviewTimeSegmentAtResultTime(segments, start);
    if (!part || end <= start) return [];
    const source = part.kind === 'freeze' ? part.sourceStart : reviewSegmentSourceTime(part, start);
    while (anchor[index + 1] && anchor[index]!.end <= source) index++;
    const span = anchor[index]!;
    const offset =
      voice && elapsed > 0 ? elapsed : span.offset + Math.max(0, source - span.start) / span.rate;
    const rate = voice ? 1 : part.rate / span.rate;
    elapsed = offset + (end - start) * rate;
    return [{ start, end, rate, offset }];
  });
}

export function projectBinding(
  binding: SequenceBinding,
  owner: Owner | undefined,
  clip?: SequenceClip,
  segments?: readonly ReviewTimeSegment[]
) {
  if (!owner) throw new RangeError('missing-binding-target');
  if (binding.time === 'project') {
    const { start, end } = owner;
    const slices = binding.anchor ?? [{ start, end, offset: 0, rate: 1 }];
    return { binding, owner, duration: end - start, slices };
  }
  if (!clip || !segments || (!binding.anchor && !hasMaterialClock(owner)))
    throw new RangeError('invalid-anchor');
  const original = binding.anchor ?? materialAnchor(owner);
  const duration = binding.anchor ? owner.end - owner.start : reviewVisualAnchorDuration(original);
  const anchor = localAnchor(original, clip);
  const slices: Slice[] = isCaption(owner)
    ? captionSlices(owner, segments, anchor)
    : projectReviewVisualAnchor(anchor, segments);
  const offset = binding.timingOffset ?? 0;
  const curved = anchor.some(
    (span) =>
      !span.freezeId &&
      span.start < clip.sourceEnd &&
      span.end > clip.sourceStart &&
      (clip.ramp || span.ramp) &&
      !sameSpeedMotion(clip, span)
  );
  return {
    binding,
    owner,
    duration,
    ...(curved && !(isCaption(owner) && owner.origin?.kind === 'voiceover' && owner.sourceAnchor)
      ? { phase: (time: number) => resolveReviewVisualAnchorTime(anchor, segments, time - offset) }
      : {}),
    slices: offset
      ? slices.map((slice) => ({ ...slice, start: slice.start + offset, end: slice.end + offset }))
      : slices,
  };
}

function at(
  items: readonly ReturnType<typeof projectBinding>[],
  position: SequenceBinding['position'],
  time: number,
  projectTime: number
) {
  return items.flatMap(({ binding, owner, duration, slices, phase }) => {
    if (
      binding.position !== position ||
      owner.dormant ||
      owner.enabled === false ||
      owner.showInVideo === false
    )
      return [];
    const instant = binding.time === 'project' ? projectTime : time;
    let lo = 0;
    let hi = slices.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (slices[mid]!.end <= instant) lo = mid + 1;
      else hi = mid;
    }
    const slice = slices[lo];
    if (!slice || instant < slice.start) return [];
    const elapsed = phase ? phase(instant) : slice.offset + (instant - slice.start) * slice.rate;
    if (elapsed === null) return [];
    return [{ binding, owner, slice, duration, elapsed }];
  });
}

/** Prepare by clip, including hidden source-time captions. No lane scan during frame sampling. */
export function prepareTrackBindings(
  track: SequenceTrack,
  clock: TrackClock,
  find: ReturnType<typeof indexSequenceOwners>
) {
  const common = track.bindings?.map((binding) => projectBinding(binding, find(binding))) ?? [];
  const local = new Map<string, ReturnType<typeof projectBinding>[]>();
  const slipped: ReturnType<typeof projectBinding>[] = [];
  const canvasOffsets: { clip: SequenceClip; items: typeof slipped }[] = [];
  let hasCanvas = false;
  for (const { clip, segments } of clock.entries) {
    if (!clip.bindings) continue;
    const items = clip.bindings.map((binding) =>
      projectBinding(binding, find(binding), clip, segments)
    );
    if (items.some((item) => item.binding.position === 'canvas')) hasCanvas = true;
    const localItems = items.filter((item) => !item.binding.timingOffset);
    const shifted = items.filter((item) => item.binding.timingOffset);
    if (shifted.length) {
      const canvas = shifted.filter((item) => item.binding.position === 'canvas');
      if (canvas.length) canvasOffsets.push({ clip, items: canvas });
      for (const item of shifted) if (item.binding.position === 'layer') slipped.push(item);
    }
    local.set(clip.id, localItems);
  }
  return {
    layer(clip: SequenceClip, sampleTime: number, projectTime: number) {
      return [
        ...at(common, 'layer', sampleTime, projectTime),
        ...at(local.get(clip.id) ?? [], 'layer', sampleTime, projectTime)
          .concat(at(slipped, 'layer', projectTime, projectTime))
          .filter(
            (item) => !item.binding.positionTrackId || item.binding.positionTrackId === track.id
          ),
      ];
    },
    attachedTo(trackId: string, time: number) {
      const clip = clock.entryAt(time)?.clip;
      const own = clip ? at(local.get(clip.id) ?? [], 'layer', time, time) : [];
      return own
        .concat(at(slipped, 'layer', time, time))
        .filter((item) => item.binding.positionTrackId === trackId);
    },
    canvas(time: number) {
      if (!hasCanvas) return [];
      const clip = clock.entryAt(time)?.clip;
      // A solo move can leave the artwork over a gap or over a different clip.
      const collect = (owner: SequenceClip, items: typeof slipped) =>
        at(items, 'canvas', time, time).map((item) => ({
          ...item,
          trackId: track.id,
          clip: owner,
        }));
      const result = clip ? collect(clip, local.get(clip.id) ?? []) : [];
      for (const entry of canvasOffsets) result.push(...collect(entry.clip, entry.items));
      return result;
    },
  };
}
