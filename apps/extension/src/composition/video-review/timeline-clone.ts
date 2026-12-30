import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import {
  editRectangleKeys,
  movedRectangle,
  prepareGraphicCopies,
} from '../../features/video/review/annotation-effects/shape';
import {
  copyGraphicGroups,
  graphicCopyMembers,
  remapCopiedGraphic,
} from '../../features/video/review/annotation-effects/graphic-groups';
import { createReviewTransition } from '../../features/video/review/transition-edit';
import { prepareReviewAnnotationAppend } from '../../features/video/review/annotation-effects/types';
import type { ReviewEdit, ReviewSelection } from '../../features/video/review/types';
import {
  QUICK_EDIT_ADVANCED_SCHEMA_VERSION,
  type QuickEditAdvancedContent,
} from '../../features/video/review/advanced/types';
import {
  admitQuickEditSourceStyle,
  createQuickEditSourceStyle,
} from '../../features/video/review/advanced/source-style';
import {
  buildReviewCameraTimeMap,
  createReviewDisplayMap,
} from '../../features/video/review/timeline';
import { anchorReviewVisualDisplay } from '../../features/video/review/visual-anchor';
import {
  addAnchoredReviewWebcamPosition,
  hasReviewWebcamAnchors,
  reviewWebcamAuthoringDisplay,
  reviewWebcamDisplayHiddenRanges,
  reviewWebcamDisplayPositions,
  setReviewWebcamDisplayHiddenRange,
} from '../../features/video/review/webcam-anchors';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import { originalAudioRangeViews } from '../../features/video/review/advanced/original-audio-mutes';
import { createReviewCut, createReviewSpeed } from '../../features/video/review/cuts';
import { copyReviewFocus } from '../../features/video/review/advanced/zoom';
import { sourceStyleDisplayRange, sourceStyleOccupiedDisplaySpans } from './use-source-styles';

/** Find a complete free interval. Never shorten a copied item or overwrite existing content. */
function vacant(
  start: number,
  length: number,
  occupied: readonly { start: number; end: number }[],
  duration: number
) {
  const starts = [start + length, ...occupied.map((item) => item.end), 0]
    .filter((value) => value >= 0 && value + length <= duration + 1e-9)
    .sort((a, b) => Number(a < start + length) - Number(b < start + length) || a - b);
  const at = starts.find(
    (value) =>
      !occupied.some((item) => item.start < value + length - 1e-9 && item.end > value + 1e-9)
  );
  return at === undefined ? null : { start: at, end: at + length };
}

/** Recorded facts have no copy operation. Only authored overlays and editable source ranges do. */
export function canCloneReviewSelection(
  item: ReviewSelection,
  content: QuickEditAdvancedContent,
  selections: readonly ReviewSelection[],
  edits: readonly ReviewEdit[] = []
) {
  if (item.kind === 'edit' && edits.some((edit) => edit.id === item.id && edit.kind === 'freeze'))
    return false;
  if (item.kind === 'none' || item.kind === 'telemetry' || item.kind === 'webcam') return false;
  if (item.kind === 'cursor-focus')
    return !!content.cursorFocusPath?.segments.some((segment) =>
      segment.keys.some((key) => key.id === item.id && key.anchor === 'manual')
    );
  if (item.kind === 'zoom-link') {
    const region = content.zoom.regions.find((region) => region.id === item.id);
    return (
      !!region?.linkTo &&
      [region.id, region.linkTo].every((id) =>
        selections.some((selected) => selected.kind === 'zoom' && selected.id === id)
      )
    );
  }
  return true;
}

/** Plan the whole group before writing. Source edit owners subsequently reconcile result-time anchors. */
export function cloneReviewTimelineSelection(args: {
  content: QuickEditAdvancedContent;
  edits: readonly ReviewEdit[];
  selections: readonly ReviewSelection[];
  duration: number;
  id?: () => string;
}): { content: QuickEditAdvancedContent; edits: ReviewEdit[] } | null {
  const { selections, duration } = args;
  if (
    !selections.length ||
    !selections.every((item) => canCloneReviewSelection(item, args.content, selections, args.edits))
  )
    return null;
  const next = structuredClone(args.content);
  const edits = [...args.edits];
  const copies: ReviewEdit[] = [];
  const id = args.id ?? (() => crypto.randomUUID());
  const zoomIds = new Map(
    selections.flatMap((item) => (item.kind === 'zoom' ? [[item.id, id()] as const] : []))
  );
  const graphicIds = new Map(
    selections.flatMap((item) =>
      item.kind === 'annotation-effect' ? [[item.id, id()] as const] : []
    )
  );
  if (graphicIds.size) {
    const copied =
      next.annotationEffects && prepareGraphicCopies(next.annotationEffects, graphicIds, id);
    if (!copied) return null;
    next.annotationEffects = copied;
  }
  for (const selection of selections) {
    if (selection.kind === 'zoom-link') continue;
    if (!('id' in selection)) return null;
    switch (selection.kind) {
      case 'edit': {
        const source = edits.find((item) => item.id === selection.id);
        if (!source) return null;
        if (source.kind === 'freeze') return null;
        const range = vacant(
          source.start,
          source.end - source.start,
          edits.filter((item) => item.kind === source.kind),
          duration
        );
        if (!range) return null;
        const base = {
          id: id(),
          selection: { kind: 'range' as const, ...range },
          boundaries: [0, duration],
          snapToKeyframes: false,
          duration,
          edits,
        };
        const copy =
          source.kind === 'cut'
            ? createReviewCut(base)
            : source.kind === 'speed'
              ? createReviewSpeed({ ...base, rate: source.rate, audio: source.audio })
              : createReviewTransition({
                  ...base,
                  split: range.start + (source.split - source.start),
                  effect: structuredClone(source.effect),
                });
        if (!copy) return null;
        if (copy.kind === 'cut' && source.kind === 'cut' && source.transition)
          copy.transition = structuredClone(source.transition);
        copies.push(copy);
        edits.push(copy);
        break;
      }
      case 'source-style': {
        const source = next.sourceStyles?.find((item) => item.id === selection.id);
        if (!source) return null;
        const display = createReviewDisplayMap(duration, edits);
        const sourceRange = sourceStyleDisplayRange(source, display);
        if (!sourceRange) return null;
        const occupied = sourceStyleOccupiedDisplaySpans(next.sourceStyles ?? [], display);
        const range = vacant(
          sourceRange.start,
          sourceRange.end - sourceRange.start,
          occupied,
          display.duration
        );
        if (!range) return null;
        const placement = anchorReviewVisualDisplay(range, display);
        const copy = createQuickEditSourceStyle({
          id: id(),
          placement,
          appearance: source,
        });
        if (!copy) return null;
        const admitted = admitQuickEditSourceStyle(next.sourceStyles, copy);
        if (!admitted) return null;
        next.schemaVersion = QUICK_EDIT_ADVANCED_SCHEMA_VERSION;
        next.sourceStyles = admitted;
        break;
      }
      case 'zoom': {
        const source = args.content.zoom.regions.find((item) => item.id === selection.id);
        if (!source) return null;
        const target = source.linkTo ? zoomIds.get(source.linkTo) : undefined;
        next.zoom.regions.push(copyReviewFocus(source, zoomIds.get(source.id)!, id, target));
        break;
      }
      case 'annotation-effect':
        break;
      case 'text': {
        const source = next.text?.fragments.find((item) => item.id === selection.id);
        if (!source || !next.text) return null;
        next.text.fragments.push({ ...structuredClone(source), id: id() });
        break;
      }
      case 'audio': {
        const source = next.audio[selection.lane].find((item) => item.id === selection.id);
        if (!source) return null;
        const copy = { ...structuredClone(source), id: id() };
        next.audio[selection.lane].push(copy);
        const mute = next.audio.original.mutes?.find(
          (item) => item.kind === 'take' && item.clipId === source.id
        );
        if (mute) next.audio.original.mutes!.push({ id: id(), kind: 'take', clipId: copy.id });
        break;
      }
      case 'original-audio': {
        const views = originalAudioRangeViews(next.audio);
        const source = views.find((item) => item.id === selection.id);
        if (!source) return null;
        const range = vacant(source.start, source.end - source.start, views, duration);
        if (!range) return null;
        next.audio.original.ranges ??= [];
        next.audio.original.ranges.push({ id: id(), ...range, volume: source.volume });
        next.audio.original.ranges.sort((a, b) => a.start - b.start);
        break;
      }
      case 'webcam-position': {
        if (next.webcam && hasReviewWebcamAnchors(next.webcam)) {
          const display = reviewWebcamAuthoringDisplay(
            createReviewDisplayMap(duration, edits),
            buildReviewCameraTimeMap(duration, edits)
          );
          const positions = reviewWebcamDisplayPositions(next.webcam, display);
          const source = positions.find((item) => item.id === selection.id);
          if (!source) return null;
          const range = vacant(
            source.time,
            0.001,
            positions.map((item) => ({ start: item.time, end: item.time + 0.001 })),
            display.duration
          );
          if (!range || range.start < 0.001) return null;
          const camera = addAnchoredReviewWebcamPosition(next.webcam, display, {
            ...source,
            id: id(),
            time: range.start,
          });
          if (camera === next.webcam) return null;
          next.webcam = camera;
          break;
        }
        const source = next.webcam?.positions.find((item) => item.id === selection.id);
        if (!source || !next.webcam) return null;
        const range = vacant(
          source.time,
          0.001,
          next.webcam.positions.map((item) => ({ start: item.time, end: item.time + 0.001 })),
          duration
        );
        if (!range) return null;
        next.webcam.positions.push({ ...structuredClone(source), id: id(), time: range.start });
        next.webcam.positions.sort((a, b) => a.time - b.time);
        break;
      }
      case 'webcam-hidden': {
        if (next.webcam && hasReviewWebcamAnchors(next.webcam)) {
          const display = reviewWebcamAuthoringDisplay(
            createReviewDisplayMap(duration, edits),
            buildReviewCameraTimeMap(duration, edits)
          );
          const ranges = reviewWebcamDisplayHiddenRanges(next.webcam, display);
          const source = ranges.find((item) => item.id === selection.id);
          if (!source || source.end <= source.start) return null;
          const range = vacant(source.start, source.end - source.start, ranges, display.duration);
          if (!range) return null;
          const camera = setReviewWebcamDisplayHiddenRange(next.webcam, display, id(), range);
          if (camera === next.webcam) return null;
          next.webcam = camera;
          break;
        }
        const source = next.webcam?.hiddenRanges.find((item) => item.id === selection.id);
        if (!source || !next.webcam) return null;
        const range = vacant(
          source.start,
          source.end - source.start,
          next.webcam.hiddenRanges,
          duration
        );
        if (!range) return null;
        next.webcam.hiddenRanges.push({ ...structuredClone(source), id: id(), ...range });
        next.webcam.hiddenRanges.sort((a, b) => a.start - b.start);
        break;
      }
      case 'cursor-motion': {
        const source = next.cursorMotions?.find((motion) => motion.id === selection.id);
        if (!source || !next.cursorMotions) return null;
        const range = vacant(source.start, source.end - source.start, next.cursorMotions, duration);
        if (!range) return null;
        next.cursorMotions.push({
          ...structuredClone(source),
          id: id(),
          ...range,
          points: source.points.map((point) => ({ ...point, id: id() })),
        });
        next.cursorMotions.sort((a, b) => a.start - b.start);
        break;
      }
      case 'cursor-focus': {
        const segment = next.cursorFocusPath?.segments.find((segment) =>
          segment.keys.some((key) => key.id === selection.id)
        );
        const source = segment?.keys.find((key) => key.id === selection.id);
        if (!segment || !source) return null;
        const range = vacant(
          source.time - segment.start,
          0.001,
          segment.keys.map((key) => ({
            start: key.time - segment.start,
            end: key.time - segment.start + 0.001,
          })),
          segment.end - segment.start
        );
        if (!range) return null;
        segment.keys.push({
          ...structuredClone(source),
          id: id(),
          time: segment.start + range.start,
          authored: true,
        });
        segment.keys.sort((a, b) => a.time - b.time);
        break;
      }
      case 'annotation':
        return null;
    }
  }
  next.zoom.regions.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const content = loadQuickEditAdvancedContentState(next, readSpeedRamps);
  return content ? { content, edits: copies } : null;
}

import { projectSequenceVisuals } from '../../features/video/review/montage/materials';
import { projectReviewTextFragment } from '../../features/video/review/text-projection';
import {
  bindReviewAudioClip,
  reviewAudioClipResultRange,
} from '../../features/video/review/voiceover-edits';
import {
  anchorReviewVisual,
  projectReviewVisualAnchor,
  type ReviewVisualPlacement,
} from '../../features/video/review/visual-anchor';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { ReviewDocument } from '../../features/video/review/types';

/** Store only editable owners. Links are resolved once, before replacing the previous clipboard. */
export function captureTimelineObjects(
  document: ReviewDocument,
  selections: ReviewSelection[],
  duration: number
) {
  const content = projectSequenceVisuals(document.sequence, document.advancedContent);
  const map = buildReviewTimeMap(duration, document.edits);
  const lane = content.annotationEffects;
  const selected = new Set(
    selections.flatMap((item) => (item.kind === 'annotation-effect' ? [item.id] : []))
  );
  const graphicGroups = lane?.graphicGroups?.filter((group) =>
    group.members.every((id) => selected.has(id))
  );
  if (lane && selected.size) {
    selections = [...selections];
    for (const id of graphicCopyMembers(lane, [...selected])) {
      if (selected.has(id)) continue;
      selected.add(id);
      selections.push({ kind: 'annotation-effect', id });
    }
  }
  function visualStart(item: ReviewVisualPlacement) {
    return item.visualAnchor
      ? projectReviewVisualAnchor(item.visualAnchor, map)[0]?.start
      : item.start;
  }
  const objects = selections
    .map((selection) => {
      if (!canCloneReviewSelection(selection, content, selections, document.edits))
        throw Error('unsupported-selection');
      switch (selection.kind) {
        case 'zoom-link':
          return null;
        case 'zoom': {
          const item = content.zoom.regions.find((item) => item.id === selection.id);
          const start = item && visualStart(item);
          if (item && start !== undefined) return { kind: selection.kind, item, start };
          break;
        }
        case 'annotation-effect': {
          const shape = lane?.shapeClips?.find((item) => item.id === selection.id);
          const label = lane?.textClips?.find((item) => item.id === selection.id);
          const effect = lane?.instances.find((item) => item.id === selection.id);
          const item = shape ?? label ?? effect;
          const start = item && visualStart(item);
          if (!item || start === undefined) break;
          for (const dependency of [
            label?.parent?.id,
            item.layerStyle?.mask?.sourceId,
            item.layerStyle?.combine?.sourceId,
          ])
            if (dependency && !selected.has(dependency)) throw Error('missing-parent');
          if (shape) return { kind: 'shape' as const, item: shape, start };
          if (label) return { kind: 'label' as const, item: label, start };
          if (effect) return { kind: 'effect' as const, item: effect, start };
          break;
        }
        case 'audio': {
          const item = content.audio[selection.lane].find((item) => item.id === selection.id);
          const range = item && reviewAudioClipResultRange(item, map, selection.lane);
          if (item && range)
            return {
              kind: selection.kind,
              item,
              start: range.start,
              lane: selection.lane,
              mute: content.audio.original.mutes?.some(
                (m) => m.kind === 'take' && m.clipId === item.id
              ),
            };
          break;
        }
        case 'text': {
          const item = content.text?.fragments.find((item) => item.id === selection.id);
          if (!item) break;
          const ranges = projectReviewTextFragment(item, map).ranges;
          if (ranges.length === 1)
            return { kind: selection.kind, item, start: ranges[0]!.start, end: ranges[0]!.end };
          break;
        }
        case 'annotation':
        case 'cursor-focus':
        case 'cursor-motion':
        case 'edit':
        case 'none':
        case 'original-audio':
        case 'source-style':
        case 'telemetry':
        case 'webcam':
        case 'webcam-hidden':
        case 'webcam-position':
          break;
      }
      throw Error('unsupported-selection');
    })
    .filter((item) => item !== null);
  if (!objects.length) throw Error('unsupported-selection');
  const first = Math.min(...objects.map((item) => item.start));
  return structuredClone({ objects, first, ...(graphicGroups?.length ? { graphicGroups } : {}) });
}

export function pasteTimelineObjects(
  snapshot: ReturnType<typeof captureTimelineObjects>,
  document: ReviewDocument,
  duration: number,
  at: number
) {
  const next = structuredClone(document.advancedContent);
  const map = buildReviewTimeMap(duration, document.edits);
  const ids = new Map(snapshot.objects.map(({ item }) => [item.id, crypto.randomUUID()]));
  const delta = at - snapshot.first;
  const graphics = snapshot.objects
    .flatMap(({ item }) => ('order' in item ? [item] : []))
    .sort((a, b) => a.order - b.order);
  const { lane, order } = prepareReviewAnnotationAppend(next.annotationEffects, graphics.length);
  const selected: ReviewSelection[] = [];
  const limit = map.at(-1)?.resultEnd ?? 0;
  function place<T extends ReviewVisualPlacement & { id: string }>(item: T, start: number) {
    const copy = structuredClone(item);
    const length = item.end - item.start;
    const time = start + delta;
    if (time < 0 || time + length > limit + 1e-7) throw Error('invalid-placement');
    delete copy.visualAnchor;
    if ('sourceAnchor' in copy) Reflect.deleteProperty(copy, 'sourceAnchor');
    Object.assign(copy, {
      id: ids.get(item.id)!,
      start: time,
      end: time + length,
      ...(!('fullFrame' in item) && { timeDomain: 'result' }),
    });
    return 'binding' in item && item.binding === 'timeline' ? copy : anchorReviewVisual(copy, map);
  }
  function graphic<T extends (typeof graphics)[number]>(item: T, start: number) {
    const copy = place(item, start);
    copy.order = order + graphics.indexOf(item);
    return remapCopiedGraphic(copy, ids);
  }
  for (const object of snapshot.objects) {
    const id = ids.get(object.item.id)!;
    const start = object.start + delta;
    switch (object.kind) {
      case 'audio': {
        const { item, lane: target } = object;
        const end = start + item.duration / (item.tempo ?? 1);
        if (end > limit + 1e-7) throw Error('invalid-placement');
        if (
          target === 'music' &&
          next.audio.music.some((existing) => {
            const range = reviewAudioClipResultRange(existing, map, target);
            return range && range.start < end - 1e-7 && range.end > start + 1e-7;
          })
        )
          throw Error('occupied-clip');
        next.audio[target].push(
          bindReviewAudioClip(
            { ...structuredClone(item), id },
            item.binding ?? 'timeline',
            map,
            target,
            start
          )
        );
        if (object.mute) {
          next.audio.original.mutes ??= [];
          next.audio.original.mutes.push({
            kind: 'take',
            id: crypto.randomUUID(),
            clipId: id,
          });
        }
        selected.push({ kind: 'audio', id, lane: target });
        break;
      }
      case 'text': {
        const {
          materialTime: _material,
          sourceAnchor: _anchor,
          origin: _origin,
          ...copy
        } = structuredClone(object.item);
        const end = object.end + delta;
        if (!next.text || end > limit + 1e-7) throw Error('invalid-placement');
        const shift = (time: number) =>
          start + ((time - copy.start) * (end - start)) / (copy.end - copy.start);
        next.text.fragments.push({
          ...copy,
          id,
          start,
          end,
          timeDomain: 'result',
          ...(copy.words && {
            words: copy.words.map((word) => ({
              ...word,
              start: shift(word.start),
              end: shift(word.end),
            })),
          }),
        });
        selected.push({ kind: 'text', id });
        break;
      }
      case 'zoom': {
        const item = object.item;
        const copy = copyReviewFocus(
          item,
          id,
          () => crypto.randomUUID(),
          item.linkTo ? ids.get(item.linkTo) : undefined
        );
        next.zoom.regions.push(place({ ...copy, id: item.id }, object.start));
        selected.push({ kind: 'zoom', id });
        break;
      }
      case 'shape': {
        const copy = graphic(object.item, object.start);
        lane.shapeClips ??= [];
        lane.shapeClips.push(editRectangleKeys(movedRectangle(object.item, copy), [], true));
        selected.push({ kind: 'annotation-effect', id });
        break;
      }
      case 'effect':
        lane.instances.push(graphic(object.item, object.start));
        selected.push({ kind: 'annotation-effect', id });
        break;
      case 'label': {
        const copy = graphic(object.item, object.start);
        lane.textClips ??= [];
        lane.textClips.push(copy);
        selected.push({ kind: 'annotation-effect', id });
        break;
      }
    }
  }
  if (graphics.length)
    next.annotationEffects = copyGraphicGroups(lane, snapshot.graphicGroups, ids, () =>
      crypto.randomUUID()
    );
  next.zoom.regions.sort((a, b) => a.start - b.start);
  const content = loadQuickEditAdvancedContentState(next, readSpeedRamps);
  if (!content) throw Error('invalid-placement');
  return { content, selected };
}
