import type { QuickEditAdvancedContent } from '../advanced/types';
import { sameReviewValue } from '../history-value';
import { phaseAt, type ReviewVisualPlacement } from '../visual-anchor';
import { SpeedRamp } from '../speed-ramp';
import { anchorSequenceVisual, bindingKey, validateBindingOwners } from './anchors';
import { clipEnd, endsAt } from './clock';
import type { ReviewSequence, SequenceBinding, SequenceClip, SequenceTrack } from './model';

type Family = SequenceBinding['kind'];
const indices = new WeakMap<ReviewSequence, Map<Family, Map<string, string | null>>>();
function owners(sequence: ReviewSequence) {
  const prior = indices.get(sequence);
  if (prior) return prior;
  const result = new Map<Family, Map<string, string | null>>();
  for (const track of sequence.tracks) {
    for (const parent of [track, ...track.clips]) {
      for (const binding of parent.bindings ?? []) {
        let items = result.get(binding.kind);
        if (!items) {
          items = new Map();
          result.set(binding.kind, items);
        }
        if (!items.has(binding.itemId))
          items.set(
            binding.itemId,
            binding.position === 'layer' ? (binding.positionTrackId ?? track.id) : null
          );
      }
    }
  }
  indices.set(sequence, result);
  return result;
}

export function videoItemOwner(sequence: ReviewSequence, kind: Family, id: string) {
  const found = owners(sequence).get(kind)?.get(id);
  return found ?? sequence.tracks[0]?.id;
}

export type VisualKind = 'label' | 'shape' | 'effect' | 'focus' | 'cursor' | 'press';
/** Recorded cursor and speech events retain their material clock. */
export function followsLayerAcrossGaps(kind: Family) {
  return kind === 'focus' || kind === 'effect' || kind === 'shape' || kind === 'label';
}

export interface VisualItem extends ReviewVisualPlacement {
  graphicTrack?: string | null;
  id: string;
  binding?: 'timeline' | 'recording';
  timeDomain?: 'source' | 'result';
  sourceAnchor?: unknown;
}

function visuals(content: QuickEditAdvancedContent) {
  const items = new Map<string, { kind: VisualKind; item: VisualItem }>();
  function add(kind: VisualKind, list?: readonly VisualItem[]) {
    for (const item of list ?? []) items.set(bindingKey(kind, item.id), { kind, item });
  }
  add('focus', content.zoom.regions);
  add('effect', content.annotationEffects?.instances);
  add('label', content.annotationEffects?.textClips);
  add('shape', content.annotationEffects?.shapeClips);
  add('cursor', content.cursorMotions);
  add('press', content.interactionTimeline?.presses);
  return items;
}

export function unchangedClock(a: VisualItem, b: VisualItem) {
  return (
    a.graphicTrack === b.graphicTrack &&
    a.start === b.start &&
    a.end === b.end &&
    a.binding === b.binding &&
    a.timeDomain === b.timeDomain &&
    sameReviewValue(a.visualAnchor, b.visualAnchor) &&
    sameReviewValue(a.sourceAnchor, b.sourceAnchor)
  );
}

function captureVisualClock(clip: SequenceClip, item: VisualItem) {
  const intervals: NonNullable<ReviewVisualPlacement['visualAnchor']> = item.visualAnchor ?? [
    { start: item.start, end: item.end, rate: 1, offset: 0 },
  ];
  return intervals.flatMap((part) => {
    if (part.end <= clip.start || part.start >= clipEnd(clip)) return [];
    const placement: ReviewVisualPlacement = { start: part.start, end: part.end };
    const local = anchorSequenceVisual(clip, placement);
    return local.visualAnchor!.map((span) => {
      // Only a translation can carry an existing non-linear clock without changing its phase.
      if (part.ramp) {
        if (span.ramp || span.rate !== 1 || span.freezeId) throw new RangeError('invalid-anchor');
        const origin = part.start + span.offset;
        const parent = SpeedRamp.restore(part.ramp, part.rate, part.start, part.end);
        const ramp = parent.translate(span.start - origin).store(span.start, span.end);
        return { ...span, rate: part.rate, offset: phaseAt(part, origin), ramp };
      }
      if (span.ramp && part.rate !== 1) throw new RangeError('invalid-anchor');
      return {
        ...span,
        offset: part.offset + span.offset / part.rate,
        rate: span.rate * part.rate,
      };
    });
  });
}

function occupied(sequence: ReviewSequence) {
  const values = new Map<string, SequenceBinding>();
  for (const track of sequence.tracks)
    for (const owner of [track, ...track.clips]) {
      for (const link of owner.bindings ?? []) values.set(bindingKey(link.kind, link.itemId), link);
    }
  return values;
}

/** A deleted clip cannot redirect its mask to the material that closes the gap. */
export function parkRemovedTargets(previous: ReviewSequence, next: ReviewSequence) {
  const active = occupied(next);
  const unplaced = [...(next.unplaced ?? [])];
  for (const [key, { kind, itemId }] of occupied(previous)) {
    if (!active.has(key)) unplaced.push({ kind, itemId });
  }
  return unplaced.length ? { ...next, unplaced } : next;
}

// A material anchor cannot represent empty time. Keep a layer gesture spanning
// a gap on this track's project clock so its edges and key phases stay intact.
function crossesGap(track: SequenceTrack, item: VisualItem) {
  let covered = item.start;
  for (const clip of track.clips) {
    if (clip.cut || clipEnd(clip) <= covered) continue;
    if (clip.start > covered) return true;
    covered = clipEnd(clip);
    if (covered >= item.end || endsAt(clip, item.end)) return false;
  }
  return true;
}

function trackFor(sequence: ReviewSequence, at: number) {
  return sequence.tracks.find(
    (track) =>
      track.visible &&
      track.clips.some((clip) => !clip.cut && clip.start <= at && at < clipEnd(clip))
  );
}

// Content-only operations have no stored binding delta. Their original placement
// rules must remain stable because later history entries refer to those exact anchors.
export function replaySequenceContent(
  sequence: ReviewSequence,
  previous: QuickEditAdvancedContent,
  content: QuickEditAdvancedContent,
  gaps: 'none' | 'empty' | 'focus' = 'none'
) {
  return bindContent(sequence, previous, content, gaps);
}

export function linkSequenceContent(
  sequence: ReviewSequence,
  previous: QuickEditAdvancedContent,
  content: QuickEditAdvancedContent,
  videoTrackId?: string
) {
  return bindContent(sequence, previous, content, 'visuals', videoTrackId);
}

function bindContent(
  sequence: ReviewSequence,
  previous: QuickEditAdvancedContent,
  content: QuickEditAdvancedContent,
  gaps: 'none' | 'empty' | 'focus' | 'visuals',
  videoTrackId?: string
) {
  if (
    previous.zoom === content.zoom &&
    previous.annotationEffects === content.annotationEffects &&
    previous.cursorMotions === content.cursorMotions &&
    previous.interactionTimeline?.presses === content.interactionTimeline?.presses
  )
    return sequence;
  const before = visuals(previous);
  const after = visuals(content);
  const changed = new Set<string>();
  const attach = new Map<string, SequenceBinding[]>();
  const shared = new Map<string, SequenceBinding[]>();
  const previousLinks = occupied(sequence);
  const ids = new Set<string>();
  const owners = new Map<string, SequenceTrack>();
  for (const track of sequence.tracks)
    for (const owner of [track, ...track.clips]) {
      for (const link of owner.bindings ?? []) {
        ids.add(link.id);
        owners.set(bindingKey(link.kind, link.itemId), track);
      }
    }
  let serial = 0;
  function allocate() {
    let id: string;
    do {
      id = 'visual-' + ++serial;
    } while (ids.has(id));
    ids.add(id);
    return id;
  }
  for (const key of before.keys()) if (!after.has(key)) changed.add(key);
  for (const [key, { kind, item }] of after) {
    const old = before.get(key)?.item;
    // Mixed gestures (such as a clip duplicate) already carry the accepted native anchor.
    if (!old && previousLinks.has(key)) continue;
    if (old && unchangedClock(old, item)) continue;
    changed.add(key);
    if (item.graphicTrack === null) continue;
    const moved = !!old && item.graphicTrack !== old.graphicTrack;
    const prior = moved ? undefined : previousLinks.get(key);
    const requested = moved
      ? item.graphicTrack
      : !old
        ? (videoTrackId ?? item.graphicTrack)
        : undefined;
    const preferred =
      requested !== undefined ? sequence.tracks.find((track) => track.id === requested) : undefined;
    if (requested !== undefined && (!preferred || preferred.locked))
      throw new RangeError('track-unavailable');
    const owner = moved ? preferred : (owners.get(key) ?? preferred);
    const targetId = prior?.positionTrackId ?? owner?.id;
    const preserveInterval =
      gaps === 'visuals' ? followsLayerAcrossGaps(kind) : gaps === 'focus' && kind === 'focus';
    if (
      item.binding === 'timeline' ||
      (preserveInterval &&
        owner &&
        !prior?.positionTrackId &&
        (preferred || prior?.position === 'layer') &&
        crossesGap(owner, item)) ||
      ((kind === 'press' || kind === 'cursor') &&
        item.timeDomain === 'result' &&
        item.binding !== 'recording')
    ) {
      if ((preferred || prior?.position === 'layer') && targetId) {
        const links = shared.get(targetId) ?? [];
        links.push({ id: allocate(), kind, itemId: item.id, time: 'project', position: 'layer' });
        shared.set(targetId, links);
      }
      continue;
    }
    const at = item.visualAnchor?.[0]?.start ?? item.start;
    const track = owner ?? trackFor(sequence, at);
    if (!track) continue;
    let placed = false;
    for (const clip of track.clips) {
      if (clip.cut) continue;
      const anchor = captureVisualClock(clip, item);
      if (!anchor.length) continue;
      const links = attach.get(clip.id) ?? [];
      links.push({
        id: allocate(),
        kind,
        itemId: item.id,
        time: 'material',
        position: prior?.position ?? 'layer',
        anchor,
        ...(prior?.positionTrackId ? { positionTrackId: prior.positionTrackId } : {}),
      });
      attach.set(clip.id, links);
      placed = true;
    }
    // A project-time item over an empty stretch still belongs to the chosen layer.
    if (gaps !== 'none' && !placed && targetId && (preferred || prior?.position === 'layer')) {
      const links = shared.get(targetId) ?? [];
      links.push({ id: allocate(), kind, itemId: item.id, time: 'project', position: 'layer' });
      shared.set(targetId, links);
    }
  }
  if (!changed.size) return sequence;
  let dirty = false;
  const tracks = sequence.tracks.map((track) => {
    let touched = false;
    const clips = track.clips.map((clip) => {
      const added = attach.get(clip.id);
      const original = clip.bindings ?? [];
      const retained = original.filter((link) => {
        const key = bindingKey(link.kind, link.itemId);
        if (!changed.has(key)) return true;
        return (
          !link.anchor && before.get(key)?.item.graphicTrack === after.get(key)?.item.graphicTrack
        );
      });
      if (!added && retained.length === original.length) return clip;
      dirty = touched = true;
      const next = { ...clip };
      const bindings = [...retained, ...(added ?? [])];
      if (bindings.length) next.bindings = bindings;
      else delete next.bindings;
      return next;
    });
    const original = track.bindings ?? [];
    const retained = original.filter((link) => !changed.has(bindingKey(link.kind, link.itemId)));
    const added = shared.get(track.id);
    if (retained.length === original.length && !added) return touched ? { ...track, clips } : track;
    dirty = true;
    return withLinks({ ...track, clips }, [...retained, ...(added ?? [])]);
  });
  const unplaced = sequence.unplaced?.filter(
    (link) => !changed.has(bindingKey(link.kind, link.itemId))
  );
  if (!dirty && unplaced?.length === sequence.unplaced?.length) return sequence;
  const result = { ...sequence, tracks };
  if (unplaced?.length) result.unplaced = unplaced;
  else delete result.unplaced;
  validateBindingOwners(result);
  return result;
}

function withLinks<T extends { bindings?: readonly SequenceBinding[] }>(
  owner: T,
  links: readonly SequenceBinding[]
): T {
  const result = { ...owner };
  if (links.length) result.bindings = links;
  else delete result.bindings;
  return result;
}

export type TargetCommand = {
  kind: 'target';
  family: 'focus' | 'shape' | 'label' | 'effect';
  itemId: string;
  toTrackId: string | null;
};

/** Switch space independently of timing, across all surviving halves of a single authored object. */
export function retargetVisual(
  sequence: ReviewSequence,
  command: TargetCommand,
  ids: () => string
) {
  const { family, itemId, toTrackId } = command;
  const matches = (link: SequenceBinding) => link.kind === family && link.itemId === itemId;
  const destination = sequence.tracks.find((track) => track.id === toTrackId);
  if (toTrackId && !destination) throw new RangeError('missing-track');
  if (destination?.locked) throw new RangeError('track-locked');
  const material = sequence.tracks.some((track) =>
    track.clips.some((clip) => clip.bindings?.some(matches))
  );
  const tracks = sequence.tracks.map((track) => {
    const linked = track.bindings?.find(matches);
    const affected = !!linked || track.clips.some((clip) => clip.bindings?.some(matches));
    if (affected && track.locked) throw new RangeError('track-locked');
    const add = !material && destination === track;
    if (!affected && !add) return track;
    if (linked && add) return track;
    const clips = track.clips.map((clip) => {
      if (!clip.bindings?.some(matches)) return clip;
      const bindings = clip.bindings.map((link) => {
        if (!matches(link)) return link;
        const next = { ...link };
        delete next.positionTrackId;
        next.position = toTrackId ? 'layer' : 'canvas';
        if (toTrackId && toTrackId !== track.id) next.positionTrackId = toTrackId;
        return next;
      });
      return { ...clip, bindings };
    });
    const shared = (track.bindings ?? []).filter((link) => !matches(link));
    if (add) shared.push({ id: ids(), kind: family, itemId, time: 'project', position: 'layer' });
    return withLinks({ ...track, clips }, shared);
  });
  return { ...sequence, tracks };
}
