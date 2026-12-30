import { sequenceCanvasContent } from '../advanced/source-style';
import { hasSourceImageFilters } from '../../../image-filters/contract';
import { projectSpeech } from './material-time';
import type { QuickEditAdvancedContent } from '../advanced/types';

import { VISUAL_EDGE_TOLERANCE, visualPhaseAt, type ReviewVisualPlacement } from '../visual-anchor';
import { bindingKey, indexSequenceOwners, projectBinding } from './anchors';
import { spanSegments } from './clock';
import {
  followsLayerAcrossGaps,
  linkSequenceContent,
  unchangedClock,
  type VisualItem,
  type VisualKind,
} from './links';
import type {
  AppearanceOverride,
  ReviewSequence,
  SequenceBinding,
  SequenceRange,
  SequenceClip,
} from './model';

type Spans = NonNullable<ReviewVisualPlacement['visualAnchor']>;

/** A derived view for existing Review lanes. Keep the saved authoring clock intact. */
function projectedSpans(
  tracks: ReviewSequence['tracks'],
  find: ReturnType<typeof indexSequenceOwners>,
  unplaced: ReviewSequence['unplaced'] = [],
  curved?: Set<string>
) {
  const clocks = new Map<string, Spans>();
  for (const target of unplaced) clocks.set(bindingKey(target.kind, target.itemId), []);
  for (const track of tracks) {
    for (const link of track.bindings ?? []) {
      if (link.anchor) clocks.set(bindingKey(link.kind, link.itemId), [...link.anchor]);
    }
    for (const clip of track.clips) {
      if (!clip.bindings) continue;
      const segments = spanSegments(clip);
      for (const link of clip.bindings) {
        if (link.time !== 'material') continue;
        const key = bindingKey(link.kind, link.itemId);
        const spans = clocks.get(key) ?? [];
        clocks.set(key, spans);
        const owner = find(link);
        if (clip.cut || !owner) continue;
        const projected = projectBinding(link, owner, clip, segments);
        if (projected.phase && projected.slices.length) curved?.add(key);
        for (const slice of projected.slices) {
          // Lanes use endpoints only. The layer renderer samples the actual curve via projectBinding.
          const phase = projected.phase ? visualPhaseAt(slice, slice.end) - slice.offset : 0;
          spans.push({
            start: slice.start,
            end: slice.end,
            rate: phase > 0 ? (slice.end - slice.start) / phase : 1 / slice.rate,
            offset: slice.offset,
          });
        }
      }
    }
  }
  for (const spans of clocks.values()) spans.sort((a, b) => a.start - b.start);
  return clocks;
}

// A background cut removes pixels but leaves project time intact. Only switch
// clocks when every surviving phase already agrees with the authored interval.
export function matchesProjectClock(spans: Spans, item: ReviewVisualPlacement) {
  let edge = item.start;
  for (const span of spans) {
    if (
      Math.abs(span.start - edge) > VISUAL_EDGE_TOLERANCE ||
      Math.abs(span.start - item.start - span.offset) > VISUAL_EDGE_TOLERANCE ||
      span.rate !== 1
    )
      return false;
    edge = span.end;
  }
  return Math.abs(edge - item.end) <= VISUAL_EDGE_TOLERANCE;
}

/** A layer crossing empty time has no single clip owner. Capture its phase before a ripple. */
export function captureGapClocks(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  trackId: string,
  start: number
): ReviewSequence {
  const track = sequence.tracks.find((entry) => entry.id === trackId);
  if (!track?.bindings?.length) return sequence;
  const find = indexSequenceOwners(content);
  const bindings = track.bindings.map((link) => {
    if (link.anchor) return link;
    const item = find(link);
    if (
      !followsLayerAcrossGaps(link.kind) &&
      !(link.kind === 'cursor' && item?.binding === 'recording')
    )
      return link;
    if (!item || item.binding === 'timeline' || item.end <= start) return link;
    return { ...link, anchor: [{ start: item.start, end: item.end, offset: 0, rate: 1 }] };
  });
  return {
    ...sequence,
    tracks: sequence.tracks.map((entry) => (entry === track ? { ...track, bindings } : entry)),
  };
}

/** Preserve intact layer gestures across a new gap without reviving previously trimmed material. */
export function preserveGapVisuals(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  trackId: string,
  ranges: readonly SequenceRange[]
): ReviewSequence {
  const track = sequence.tracks.find((entry) => entry.id === trackId);
  if (!track?.clips.some((clip) => clip.bindings?.length)) return sequence;
  const find = indexSequenceOwners(content);
  const curved = new Set<string>();
  const clocks = projectedSpans([track], find, [], curved);
  const shared = new Map<string, SequenceBinding>();
  for (const clip of track.clips) {
    for (const link of clip.bindings ?? []) {
      if (
        link.position !== 'layer' ||
        link.positionTrackId ||
        !link.anchor ||
        !followsLayerAcrossGaps(link.kind)
      )
        continue;
      const key = bindingKey(link.kind, link.itemId);
      const item = find(link);
      if (!item || item.binding === 'recording' || shared.has(key)) continue;
      if (!ranges.some((range) => item.start < range.end && item.end > range.start)) continue;
      const spans = clocks.get(key);
      if (curved.has(key) || !spans?.length || !matchesProjectClock(spans, item)) continue;
      const { id, kind, itemId } = link;
      shared.set(key, { id, kind, itemId, time: 'project', position: 'layer' });
    }
  }
  // A split occurrence can have a second owner after moving one half to another track.
  for (const other of sequence.tracks) {
    if (other === track || !shared.size) continue;
    for (const clip of other.clips)
      for (const link of clip.bindings ?? []) shared.delete(bindingKey(link.kind, link.itemId));
  }
  if (!shared.size) return sequence;
  const clips = track.clips.map((clip) => {
    if (!clip.bindings) return clip;
    const bindings = clip.bindings.filter(
      (link) => !shared.has(bindingKey(link.kind, link.itemId))
    );
    if (bindings.length === clip.bindings.length) return clip;
    const next = { ...clip };
    if (bindings.length) next.bindings = bindings;
    else delete next.bindings;
    return next;
  });
  const updated = { ...track, clips, bindings: [...(track.bindings ?? []), ...shared.values()] };
  return {
    ...sequence,
    tracks: sequence.tracks.map((entry) => (entry === track ? updated : entry)),
  };
}

type Mutation = (content: QuickEditAdvancedContent) => QuickEditAdvancedContent;

export function mapVisuals(
  content: QuickEditAdvancedContent,
  change: <T extends VisualItem>(kind: VisualKind, list: T[]) => T[]
) {
  const annotations = content.annotationEffects;
  const regions = change('focus', content.zoom.regions);
  const instances = annotations && change('effect', annotations.instances);
  const textClips = annotations?.textClips && change('label', annotations.textClips);
  const shapeClips = annotations?.shapeClips && change('shape', annotations.shapeClips);
  const cursorMotions = content.cursorMotions && change('cursor', content.cursorMotions);
  const timeline = content.interactionTimeline;
  const presses = timeline && change('press', timeline.presses);
  let next = content;
  if (cursorMotions && cursorMotions !== content.cursorMotions) next = { ...next, cursorMotions };
  if (presses && timeline && presses !== timeline.presses)
    next = { ...next, interactionTimeline: { ...timeline, presses } };
  if (regions !== content.zoom.regions) next = { ...next, zoom: { ...content.zoom, regions } };
  if (
    annotations &&
    instances &&
    (instances !== annotations.instances ||
      textClips !== annotations.textClips ||
      shapeClips !== annotations.shapeClips)
  ) {
    next = {
      ...next,
      annotationEffects: {
        ...annotations,
        instances,
        ...(textClips ? { textClips } : {}),
        ...(shapeClips ? { shapeClips } : {}),
      },
    };
  }
  return next;
}

/** Only moved items retain an existing binding. Additions and deletions need history admission. */
function movedItems<T extends VisualItem>(saved: T[], pending: T[] | undefined) {
  if (!pending || saved === pending) return saved;
  const byId = new Map(pending.map((item) => [item.id, item]));
  let changed = false;
  const items = saved.map((item) => {
    const next = byId.get(item.id);
    if (!next || unchangedClock(item, next)) return item;
    changed = true;
    return next;
  });
  return changed ? items : saved;
}

export function pendingVisualContent(
  saved: QuickEditAdvancedContent,
  pending: Pick<QuickEditAdvancedContent, 'zoom' | 'annotationEffects'>
) {
  let content = saved;
  const regions = movedItems(saved.zoom.regions, pending.zoom.regions);
  if (regions !== saved.zoom.regions) content = { ...saved, zoom: { ...saved.zoom, regions } };
  const lane = saved.annotationEffects;
  const next = pending.annotationEffects;
  if (!lane || !next || lane === next) return content;
  const instances = movedItems(lane.instances, next.instances);
  const textClips = lane.textClips && movedItems(lane.textClips, next.textClips);
  const shapeClips = lane.shapeClips && movedItems(lane.shapeClips, next.shapeClips);
  if (
    instances === lane.instances &&
    textClips === lane.textClips &&
    shapeClips === lane.shapeClips
  )
    return content;
  return {
    ...content,
    annotationEffects: {
      ...lane,
      instances,
      ...(textClips ? { textClips } : {}),
      ...(shapeClips ? { shapeClips } : {}),
    },
  };
}

/** Project the new clock before autosave replaces the old material anchors. */
export function pendingVisualSequence(
  sequence: ReviewSequence | undefined,
  saved: QuickEditAdvancedContent,
  pending: QuickEditAdvancedContent
) {
  if (!sequence || saved === pending) return sequence;
  const content = pendingVisualContent(saved, pending);
  return content === saved ? sequence : linkSequenceContent(sequence, saved, content);
}

export function projectSequenceVisuals(
  sequence: ReviewSequence | undefined,
  content: QuickEditAdvancedContent,
  editing = false
) {
  if (!sequence) return content;
  if (!editing) content = sequenceCanvasContent(content);
  if (
    !editing &&
    content.text?.fragments.some(
      (fragment) => fragment.timeDomain === 'source' && fragment.origin?.occurrenceId
    )
  ) {
    content = {
      ...content,
      text: { ...content.text, fragments: content.text.fragments.map(projectSpeech(sequence)) },
    };
  }
  const clocks = projectedSpans(sequence.tracks, indexSequenceOwners(content), sequence.unplaced);
  if (!clocks.size) return content;
  return mapVisuals(content, (kind, list) => {
    let dirty = false;
    const projected = list.flatMap((item) => {
      const spans = clocks.get(bindingKey(kind, item.id));
      if (!spans || (!spans.length && editing)) return [item];
      dirty = true;
      if (!spans.length) return [];
      return [{ ...item, visualAnchor: spans }];
    });
    return dirty ? projected : list;
  });
}

/** Inspector mutations use displayed times. An unrelated property edit must not capture a trimmed view. */
export function editSequenceVisuals(
  sequence: ReviewSequence | undefined,
  content: QuickEditAdvancedContent,
  mutate: Mutation
) {
  const projected = projectSequenceVisuals(sequence, content, true);
  const next = mutate(projected);
  if (content === projected) return next;
  if (next === projected) return content;
  const original = indexSequenceOwners(content);
  const view = indexSequenceOwners(projected);
  return mapVisuals(next, (kind, list) =>
    list.map((item) => {
      const target = { kind, itemId: item.id };
      const shown = view(target);
      const raw = original(target);
      if (!raw || !shown || shown === raw || !unchangedClock(item, shown)) return item;

      return restoreAnchor(raw, item);
    })
  );
}

function restoreAnchor<T extends VisualItem>(raw: ReviewVisualPlacement, item: T): T {
  const saved = { ...item };
  if (raw.visualAnchor) saved.visualAnchor = raw.visualAnchor;
  else delete saved.visualAnchor;
  return saved;
}

/** Flattening both onto the canvas would detach local graphics from their camera. */
function hasCameraAndGraphics(track: ReviewSequence['tracks'][number]) {
  let camera = false;
  let graphics = false;
  for (const owner of [track, ...track.clips]) {
    for (const link of owner.bindings ?? []) {
      if (link.position !== 'layer') continue;
      if (link.kind === 'focus') camera = true;
      if (link.kind === 'shape' || link.kind === 'label' || link.kind === 'effect') graphics = true;
      if (camera && graphics) return true;
    }
  }
  return false;
}

function hasDecoration(
  value: AppearanceOverride | ReviewSequence['tracks'][number]['appearance'] | undefined
) {
  return !!(
    value?.background?.enabled ||
    value?.windowHeader ||
    (value?.sourceFilters && hasSourceImageFilters(value.sourceFilters))
  );
}

// A raw read cannot prove a common safe rectangle across edits, aliases and fragment loops.
export function hasRestrictedClipSource(sequence: ReviewSequence, assetId: string): boolean {
  const sources = new Set(sequence.sources.filter((s) => s.assetId === assetId).map((s) => s.id));
  const restricted = ({ sourceId, framing }: Pick<SequenceClip, 'sourceId' | 'framing'>) =>
    sources.has(sourceId) &&
    !!framing &&
    !!(
      framing.crop ||
      framing.basis ||
      framing.fit === 'cover' ||
      (framing.scale ?? 1) > 1 ||
      framing.offsetX ||
      framing.offsetY ||
      framing.anchor
    );
  if (sequence.tracks.some((track) => track.clips.some(restricted))) return true;
  const composition = sequence.composition;
  return (
    !!composition &&
    [composition.initial, ...composition.points].some((scene) =>
      scene.items.some((item) => item.fragment?.montage?.clips.some(restricted))
    )
  );
}

/** Preserve the usual interactive renderer while the source fills the project without a transform. */
export function requiresLayerComposition(sequence: ReviewSequence) {
  const track = sequence.tracks[0];
  return !!(
    !!sequence.composition ||
    sequence.tracks.length !== 1 ||
    !track ||
    !track.clips.length ||
    sequence.sources.length > 1 ||
    track.webcam?.enabled ||
    track.layerStyle ||
    !track.visible ||
    track.hidden.length ||
    track.hiddenLanes?.length ||
    track.joins.length ||
    (!track.styleHidden &&
      (hasDecoration(track.appearance) ||
        track.styles.some(
          (style) => style.enter || style.exit || hasDecoration(style.appearance)
        ))) ||
    track.positions.length ||
    track.position.layout.kind !== 'full' ||
    track.position.crop ||
    track.decoration ||
    hasCameraAndGraphics(track) ||
    track.clips.some(
      (clip) =>
        clip.framing ||
        clip.bindings?.some(
          (link) =>
            link.time === 'material' && (clip.ramp || link.anchor?.some((span) => span.ramp))
        ) ||
        (!track.styleHidden && hasDecoration(clip.appearance)) ||
        clip.syncOffset ||
        clip.fadeIn ||
        clip.fadeOut ||
        clip.cut?.mode === 'background'
    )
  );
}
