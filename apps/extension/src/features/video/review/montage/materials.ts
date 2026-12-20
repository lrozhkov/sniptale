import { projectSpeech } from './material-time';
import type { QuickEditAdvancedContent } from '../advanced/types';

import type { ReviewVisualPlacement } from '../visual-anchor';
import { bindingKey, indexSequenceOwners, projectBinding } from './anchors';
import { spanSegments } from './clock';
import { unchangedClock, type VisualItem, type VisualKind } from './links';
import type { ReviewSequence } from './model';

type Spans = NonNullable<ReviewVisualPlacement['visualAnchor']>;

/** A derived view for existing Review lanes. Keep the saved authoring clock intact. */
function projectedSpans(sequence: ReviewSequence, content: QuickEditAdvancedContent) {
  const clocks = new Map<string, Spans>();
  const find = indexSequenceOwners(content);
  for (const target of sequence.unplaced ?? [])
    clocks.set(bindingKey(target.kind, target.itemId), []);
  for (const track of sequence.tracks) {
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
        for (const slice of projected.slices)
          spans.push({
            start: slice.start,
            end: slice.end,
            rate: 1 / slice.rate,
            offset: slice.offset,
          });
      }
    }
  }
  for (const spans of clocks.values()) spans.sort((a, b) => a.start - b.start);
  return clocks;
}

type Mutation = (content: QuickEditAdvancedContent) => QuickEditAdvancedContent;

function mapVisuals(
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

export function projectSequenceVisuals(
  sequence: ReviewSequence | undefined,
  content: QuickEditAdvancedContent,
  editing = false
) {
  if (!sequence) return content;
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
  const clocks = projectedSpans(sequence, content);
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

/** Preserve the usual interactive renderer while the source fills the project without a transform. */
export function requiresLayerComposition(sequence: ReviewSequence) {
  const track = sequence.tracks[0];
  return !!(
    sequence.tracks.length !== 1 ||
    !track ||
    !track.clips.length ||
    sequence.sources.length > 1 ||
    !track.visible ||
    track.hidden.length ||
    track.joins.length ||
    track.styles.length ||
    track.positions.length ||
    track.position.layout.kind !== 'full' ||
    track.position.crop ||
    track.decoration ||
    track.appearance.background.enabled ||
    track.appearance.windowHeader ||
    track.appearance.sourceFilters ||
    track.clips.some(
      (clip) => clip.appearance || clip.syncOffset || clip.cut?.mode === 'background'
    )
  );
}
