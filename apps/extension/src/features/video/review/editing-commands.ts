import { perspectiveFields } from '@sniptale/runtime-contracts/video/spatial';
import {
  cameraPresetKeys,
  defaultVirtualCamera,
  positionCamera,
} from '../project/motion/virtual-camera';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import {
  reviewShapeAt,
  checkedShape,
  createReviewPrivacy,
  createReviewRectangle,
  editRectangleKeys,
  splitReviewRectangle,
} from './annotation-effects/shape';
import { shapeParent } from '../project/motion/shape-parent';
import { reparentTitle } from '../project/text/animated-title';
import { resolveReviewAnnotationTextTime } from './annotation-effects/timing';
import { address, constraints, planObjectEdit } from './agent-objects';
import type { EditingBatchIssue } from '@sniptale/runtime-contracts/video/editing';
import { patchTrackContent, TrackChangeError } from './track-editing';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
  parseQuickEditBorder,
  parseQuickEditSpotlight,
} from '../project/scene/focus-appearance';
import { isConnector, connectorWidth } from '@sniptale/runtime-contracts/video/rectangle';
import { editBackgroundKeys } from '../project/scene/background-keys';
import { updateQuickEditBackground } from './advanced/background';
import {
  parseQuickEditWatermark,
  setQuickEditWatermarkMode,
  setQuickEditWatermarkAnchor,
} from '../project/scene/watermark';
import { parseQuickEditFocusKeys } from './advanced/focus-keyframes';
import { parseReviewCaptionSettings } from './text-validation';
import { createReviewAnnotationTextClip } from './annotation-effects/text-animation';
import {
  applyReviewTextTemplate,
  reviewBuiltinTextTemplates,
} from './annotation-effects/text-templates';
import {
  prepareReviewAnnotationAppend,
  type ReviewAnnotationTextClip,
} from './annotation-effects/types';
import { parseReviewAnnotationEffects } from './annotation-effects/validation';
import type { EditingOperation } from '@sniptale/runtime-contracts/video/editing';
import {
  reviewFocusTrack,
  quickEditFocusConflicts,
  resolveQuickEditFocusLink,
  resolveQuickEditActiveFocusRegions,
} from './advanced/focus-layout';
import type { QuickEditZoomRegion, QuickEditAdvancedContent } from './advanced/types';
import {
  DEFAULT_CAMERA_DEPTH,
  parseCameraPerspective,
  parseCameraDepth,
} from '../project/motion/spatial';
import {
  createQuickEditZoomRegion,
  spatialFocus,
  fitQuickEditZoomTransitions,
} from './advanced/zoom';
import { projectReviewFocus, projectReviewFocusGroups } from './focus-edits';
import {
  addReviewTextFragment,
  createReviewTextDocument,
  deleteReviewTextFragments,
  editReviewTextFragment,
} from './text-document';
import { buildReviewTimeMap, mapReviewAnchor } from './timeline';
import type { ReviewDocument } from './types';

type Interval = Pick<ReviewInsertion, 'start' | 'end' | 'timeDomain'>;
type ReviewInsertion = Extract<EditingOperation, { type: 'text.create' | 'focus.create' }>;

/** A focus placed on the edited timeline has the same defaults in the inspector and in scripts. */
export function createResultFocus(id: string, start: number, end: number): QuickEditZoomRegion {
  return {
    ...createQuickEditZoomRegion({ id, at: start, duration: end - start, endMax: end }),
    timeDomain: 'result',
  };
}

/** Source ranges address the surviving picture, including speed changes and inserted holds. */
function reviewInsertionInterval(
  input: Interval,
  duration: number,
  segments: ReturnType<typeof buildReviewTimeMap>
) {
  const { start, end, timeDomain } = input;
  const limit = timeDomain === 'source' ? duration : (segments.at(-1)?.resultEnd ?? 0);
  if (!(start >= 0 && start < end && end <= limit)) throw new Error('invalid-range');
  if (timeDomain === 'result') return { start, end };
  const { ranges } = mapReviewAnchor({ kind: 'range', start, end }, segments);
  const first = ranges[0],
    last = ranges.at(-1);
  if (!first || !last) throw new Error('removed-range');
  return { start: first.start, end: last.end };
}

/** Construct a candidate without mutating the session, selecting a lane or moving playback. */
export function planReviewInsertion(
  document: ReviewDocument,
  duration: number,
  input: ReviewInsertion,
  id: string
) {
  const content = document.advancedContent;
  const segments = buildReviewTimeMap(duration, document.edits);
  const interval = reviewInsertionInterval(input, duration, segments);
  let after: QuickEditAdvancedContent;
  if (input.type === 'text.create') {
    const result = addReviewTextFragment(content.text ?? createReviewTextDocument(), {
      id,
      ...interval,
      text: input.text,
    });
    if (!result.ok) throw new Error(result.reason);
    after = { ...content, text: result.document };
  } else {
    if (interval.end - interval.start < 0.001) throw new Error('invalid-range');
    const region = createResultFocus(id, interval.start, interval.end);
    applyCamera(region, input);
    if (region.cursorComposition)
      region.cursorComposition = { ...region.cursorComposition, mode: 'off' };
    const zoom = content.zoom;
    if (quickEditFocusConflicts(projectReviewFocus(zoom.regions, segments), region))
      throw new Error('focus-overlap');
    after = {
      ...content,
      zoom: {
        ...zoom,
        enabled: true,
        regions: [...zoom.regions, region].sort((a, b) => a.start - b.start),
      },
    };
  }
  return { after, interval };
}

function applyCamera(
  region: QuickEditZoomRegion,
  input: Extract<EditingOperation, { type: 'focus.create' | 'focus.update' }>
) {
  region.transform = { centerX: input.centerX, centerY: input.centerY, scale: input.scale };
  if (input.keyframes === null) delete region.keys;
  else if (input.keyframes) {
    const previous = new Map(region.keys?.map((key) => [key.at, key]));
    const keys = parseQuickEditFocusKeys(
      input.keyframes.map(({ at, ...transform }, index, all) => {
        const prior = previous.get(at);
        const outgoing = index < all.length - 1 && prior?.family === 'zoom' ? prior : undefined;
        return {
          at,
          transform,
          id: prior?.id ?? crypto.randomUUID(),
          family: 'zoom',
          ...(outgoing?.transition ? { transition: outgoing.transition } : {}),
          ...(outgoing?.speed ? { speed: outgoing.speed } : {}),
          ...(outgoing?.motionBlur ? { motionBlur: outgoing.motionBlur } : {}),
        };
      }),
      'zoom'
    );
    if (!keys) throw new Error('invalid-keys');
    region.keys = keys;
  }
}

function styleTitle(
  clip: ReviewAnnotationTextClip,
  input: Extract<EditingOperation, { type: 'title.create' | 'chapter.create' | 'titles.style' }>
) {
  const template =
    input.template ??
    (input.type === 'chapter.create' ? 'poster' : input.type === 'title.create' ? 'clean' : null);
  const styled = template
    ? applyReviewTextTemplate(clip, reviewBuiltinTextTemplates[template])
    : { ...clip };
  if (input.box) {
    if (input.box.x + input.box.width > 1 || input.box.y + input.box.height > 1)
      throw new Error('invalid-box');
    styled.transform = { ...styled.transform, ...input.box };
  }
  if (input.type === 'title.create' && input.clipToBox) {
    if (!input.box || input.parent) throw new Error('invalid-box');
    styled.clipToBox = true;
  }
  if (input.color) styled.color = input.color;
  if (input.fontSize) styled.fontSize = input.fontSize;
  return styled;
}

function planBackground(
  current: QuickEditAdvancedContent['background'],
  input: Extract<EditingOperation, { type: 'background.style' }>
) {
  if (input.mode === 'current') {
    if (!current.enabled || input.color || input.endColor || input.angle !== undefined)
      throw new Error('expected-active-background');
    const next = updateQuickEditBackground(current, {
      ...(input.zoomBehavior ? { zoomBehavior: input.zoomBehavior } : {}),
      layout: {
        ...current.layout,
        padding: input.padding ?? current.layout.padding,
        cornerRadius: input.cornerRadius ?? current.layout.cornerRadius,
        ...(input.blur !== undefined ? { blur: input.blur } : {}),
      },
    });
    return input.keys ? { ...next, motion: editBackgroundKeys(next, input.keys) } : next;
  }
  if (input.mode === 'none' && input.keys) throw new Error('expected-active-background');
  if (input.mode === 'none') return updateQuickEditBackground(current, { enabled: false });
  const fill = normalizePaintColor(input.color ?? '#000000ff')!;
  if (input.mode === 'gradient' && (!input.color || !input.endColor))
    throw new Error('gradient-colors-required');
  if (input.mode === 'solid' && (!input.color || input.endColor || input.angle !== undefined))
    throw new Error('invalid-fill');
  const layout = current.enabled ? current.layout : current.rememberedLayout;
  const next = updateQuickEditBackground(current, {
    enabled: true,
    type: input.mode,
    color: fill,
    ...(input.zoomBehavior ? { zoomBehavior: input.zoomBehavior } : {}),
    ...(input.mode === 'gradient'
      ? {
          gradient: {
            type: 'linear',
            angle: input.angle ?? 135,
            interpolation: 'srgb',
            repeat: { enabled: false, span: 1 },
            stops: [fill, normalizePaintColor(input.endColor!)!].map((color, position) => ({
              id: crypto.randomUUID(),
              color,
              position,
              midpoint: 0.5,
            })),
          },
        }
      : {}),
    layout: {
      ...layout,
      padding: input.padding ?? layout?.padding ?? 40,
      cornerRadius: input.cornerRadius ?? layout?.cornerRadius ?? 12,
      ...(input.blur !== undefined ? { blur: input.blur } : {}),
    },
  });
  return input.keys ? { ...next, motion: editBackgroundKeys(next, input.keys) } : next;
}
function planWatermark(
  current: QuickEditAdvancedContent['watermark'],
  input: Extract<EditingOperation, { type: 'watermark.style' }>
) {
  if (input.mode === 'image' && !current?.image) throw new Error('image-required');
  if (input.mode === 'text' && !input.text && !current?.text.value.trim())
    throw new Error('text-required');
  let next = setQuickEditWatermarkMode(current, input.mode, '');
  if (input.anchor) next = setQuickEditWatermarkAnchor(next, input.anchor);
  const result = parseQuickEditWatermark({
    ...next,
    layout: input.layout ?? next.layout,
    placement: { ...next.placement, margin: input.margin ?? next.placement.margin },
    text: {
      ...next.text,
      value: input.text ?? next.text.value,
      color: input.color ?? next.text.color,
      size: input.size ?? next.text.size,
    },
  });
  if (!result) throw new Error('invalid-watermark');
  return result;
}
// UI targets can reserve source time even when their visible result has moved.
function insertSpatialTarget(
  regions: QuickEditZoomRegion[],
  region: QuickEditZoomRegion,
  segments: ReturnType<typeof buildReviewTimeMap>
) {
  const active = projectReviewFocus(regions, segments);
  for (const other of active) {
    if (other.effect !== '3d') continue;
    const end = resolveQuickEditFocusLink(active, other.id)?.target.start ?? other.end;
    if (other.start < region.end && region.start < end) throw new Error('spatial-overlap');
  }
  const next = [...regions, region].sort((a, b) => a.start - b.start);
  const before = resolveQuickEditActiveFocusRegions(regions);
  const after = resolveQuickEditActiveFocusRegions(next);
  const accepted = new Set(after);
  if (!accepted.has(region)) throw new Error('spatial-overlap');
  for (const other of before) {
    if (other.effect !== '3d') continue;
    if (
      !accepted.has(other) ||
      (other.linkTo &&
        resolveQuickEditFocusLink(before, other.id, { sourceTime: true }) &&
        !resolveQuickEditFocusLink(after, other.id, { sourceTime: true }))
    )
      throw new Error('spatial-overlap');
  }
  return next;
}

type SceneSizeAt = (document: ReviewDocument, at: number) => { width: number; height: number };

function privacyTrack(
  { sequence }: ReviewDocument,
  { graphicTrack, privacy }: Extract<EditingOperation, { type: 'shape.create' }>
) {
  if (!privacy || !sequence) {
    if (graphicTrack !== undefined) throw Error('track-unavailable');
    return;
  }
  if (graphicTrack === undefined && sequence.tracks.length > 1) throw Error('choose-track');
  const track =
    graphicTrack === undefined
      ? sequence.tracks[0]
      : sequence.tracks.find(({ id }) => id === graphicTrack);
  if (!track || !track.visible || track.hiddenLanes?.includes('annotationEffects'))
    throw Error('track-unavailable');
  if (track.locked) throw Error('track-locked');
  return track.id;
}

function planStep(
  document: ReviewDocument,
  duration: number,
  input: EditingOperation,
  ui?: import('./advanced/types').QuickEditUiState,
  sceneSizeAt?: SceneSizeAt,
  source?: ReturnType<SceneSizeAt>
) {
  const content = document.advancedContent;
  const segments = buildReviewTimeMap(duration, document.edits);
  const id = 'id' in input ? input.id : crypto.randomUUID();
  let size: ReturnType<SceneSizeAt> | undefined;
  function place(clip: ReviewAnnotationTextClip, op: Parameters<typeof styleTitle>[1]) {
    const link = op.parent;
    if (!link) return styleTitle(clip, op);
    const { at } = link;
    const shapes = content.annotationEffects?.shapeClips;
    if (!resolveReviewAnnotationTextTime(clip, at, segments)) throw new Error('inactive-title');
    const target = shapes?.find(
      (c) => address(['annotationEffects', 'shapeClips', '@' + c.id]) === link.id
    );
    const frame = target && reviewShapeAt(target, at, segments);
    if (link.id !== null && (!target || !frame)) throw new Error('missing-active-shape');
    const previous = clip.parent && shapes?.find((c) => c.id === clip.parent?.id);
    if (previous) size ??= sceneSizeAt?.(document, at);
    const next = reparentTitle(
      clip,
      target && frame ? shapeParent(target.id, frame) : null,
      (previous && reviewShapeAt(previous, at, segments)) || undefined,
      size
    );
    if (!next) throw new Error('invalid-title-parent');
    return styleTitle(next, op);
  }
  switch (input.type) {
    case 'shape.create': {
      const range = reviewInsertionInterval(input, duration, segments);
      const { lane, order } = prepareReviewAnnotationAppend(content.annotationEffects);
      if (
        (!input.source && input.shadow !== undefined) ||
        (input.source && input.values?.fill !== undefined)
      )
        throw Error('invalid-live-region');
      const area = input.source;
      const kind = input.kind ?? 'rectangle';
      if (!isConnector(kind) && input.strokeWidth !== undefined) throw Error('invalid-shape');
      const graphicTrack = privacyTrack(document, input);
      const shape = input.privacy
        ? createReviewPrivacy(range.start, range.end, order, input.privacy.mode)
        : createReviewRectangle(range.start, range.end, order);
      if (shape.privacy && input.privacy?.blurRadius !== undefined)
        shape.privacy.blurRadius = input.privacy.blurRadius;
      const clip = editRectangleKeys(
        checkedShape({
          ...shape,
          ...(graphicTrack ? { graphicTrack } : {}),
          kind,
          ...(isConnector(kind)
            ? { strokeWidth: input.strokeWidth ?? connectorWidth.initial }
            : {}),
          ...(area
            ? {
                ...area,
                sourceX: area.x,
                sourceY: area.y,
                sourceWidth: area.width,
                sourceHeight: area.height,
                shadow: input.shadow ?? 0.3,
              }
            : {}),
          ...input.values,
          fullFrame: input.fullFrame ?? false,
        }),
        input.keys ?? []
      );
      const annotationEffects = parseReviewAnnotationEffects(
        {
          ...lane,
          enabled: true,
          shapeClips: [...(lane.shapeClips ?? []), clip],
        },
        segments
      );
      if (!annotationEffects) throw new Error('invalid-shape');
      return {
        after: {
          ...content,
          annotationEffects,
        },
        result: { id: 'annotationEffects/shapeClips/@' + clip.id, ...range },
      };
    }
    case 'object.split': {
      const lane = content.annotationEffects;
      const shape = lane?.shapeClips?.find(
        (c) => address(['annotationEffects', 'shapeClips', '@' + c.id]) === input.id
      );
      if (!shape) throw new Error('missing-item');
      const split = splitReviewRectangle(lane, shape.id, input.at, segments);
      const annotationEffects = parseReviewAnnotationEffects(split.lane, segments);
      if (!annotationEffects) throw new Error('invalid-shape');
      return {
        after: { ...content, annotationEffects },
        result: { id: address(['annotationEffects', 'shapeClips', '@' + split.rightId]) },
      };
    }
    case 'object.edit': {
      const planned = planObjectEdit(
        document,
        duration,
        {
          kind: 'object',
          id: input.id,
          action: input.action,
          ...(input.group ? { group: input.group } : {}),
          ...(input.onDependents ? { onDependents: input.onDependents } : {}),
          ...(input.changes ? { changes: input.changes } : {}),
        },
        input.keys,
        ui,
        source
      );
      if (planned.operation.target !== 'advancedContent') throw new Error('use-timeline-edit');
      return {
        after: planned.operation.after,
        result: { id: planned.id },
        cueCopies: 'cueCopies' in planned ? planned.cueCopies : undefined,
      };
    }
    case 'track.patch': {
      const after = patchTrackContent(content, input.changes, undefined, {
        duration,
        edits: document.edits,
      });
      if (input.changes.some((change) => change.path[0] === 'zoom')) {
        const beforeIds = new Set(content.zoom.regions.map((region) => region.id));
        const retained = new Set(after.zoom.regions.map((region) => region.id));
        // A whole-track replacement must not silently unlink a surviving camera.
        if (
          content.zoom.regions.some(
            (region) =>
              region.linkTo &&
              beforeIds.has(region.linkTo) &&
              retained.has(region.id) &&
              !retained.has(region.linkTo)
          )
        )
          throw new Error('focus-has-links');
        if (
          after.zoom.regions.some(
            (region) =>
              region.linkTo && beforeIds.has(region.linkTo) && !retained.has(region.linkTo)
          )
        )
          throw new Error('focus-has-links');
      }
      return { after, result: { count: input.changes.length } };
    }
    case 'spatial.create': {
      const range = reviewInsertionInterval(input, duration, segments);
      if (range.end - range.start < 0.001) throw new Error('invalid-range');
      const base = spatialFocus(createResultFocus(id, range.start, range.end));
      const { x, y, z, ...lens } = input.camera ?? {};
      const positioned = x !== undefined || y !== undefined || z !== undefined;
      if (
        positioned &&
        (input.perspective?.rotateX !== undefined ||
          input.perspective?.rotateY !== undefined ||
          lens.distance !== undefined)
      )
        throw new Error('conflicting-camera-position');
      if (input.depthOfField && lens.blur) throw new Error('conflicting-camera-focus');
      const pose = parseCameraPerspective({
        ...base.perspective,
        ...(input.camera || input.preset
          ? { rotateX: 0, rotateY: 0, strength: perspectiveFields.strength.max }
          : {}),
        ...input.perspective,
        camera: { ...defaultVirtualCamera(), ...lens },
      });
      const perspective =
        positioned && pose
          ? positionCamera(pose, {
              ...(x === undefined ? {} : { x }),
              ...(y === undefined ? {} : { y }),
              ...(z === undefined ? {} : { z }),
            })
          : pose;
      const depthOfField = parseCameraDepth(
        input.depthOfField
          ? { ...DEFAULT_CAMERA_DEPTH, ...input.depthOfField, enabled: true }
          : undefined
      );
      if (!perspective || depthOfField === null) throw new Error('invalid-spatial');
      const region = fitQuickEditZoomTransitions({
        ...base,
        perspective,
        ...(input.preset
          ? { keys: cameraPresetKeys(perspective, input.preset, depthOfField ?? undefined) }
          : {}),
        ...(depthOfField ? { depthOfField } : {}),
      });
      const regions = insertSpatialTarget(content.zoom.regions, region, segments);
      return {
        after: { ...content, zoom: { ...content.zoom, enabled: true, regions } },
        result: { id, ...range },
      };
    }
    case 'highlight.create': {
      const range = reviewInsertionInterval(input, duration, segments);
      const region = createResultFocus(id, range.start, range.end);
      if (input.kind === 'border') {
        const border = parseQuickEditBorder({
          ...createQuickEditBorder(),
          ...input.properties,
          area: input.area,
        });
        if (!border) throw new Error('invalid-border');
        region.border = border;
      } else {
        const spotlight = parseQuickEditSpotlight({
          ...createQuickEditSpotlight(),
          ...input.properties,
          area: input.area,
          effect: input.kind,
        });
        if (!spotlight) throw new Error('invalid-spotlight');
        region.spotlight = spotlight;
      }
      const regions = [...content.zoom.regions, region].sort((a, b) => a.start - b.start);
      return {
        after: {
          ...content,
          zoom: {
            ...content.zoom,
            enabled: reviewFocusTrack(region) === 'zoom' || content.zoom.enabled,
            regions,
          },
        },
        result: { id, ...range },
      };
    }
    case 'background.style':
      return {
        after: { ...content, background: planBackground(content.background, input) },
        result: { count: 1 },
      };
    case 'watermark.style':
      return {
        after: { ...content, watermark: planWatermark(content.watermark, input) },
        result: { count: 1 },
      };
    case 'text.create':
    case 'focus.create': {
      const plan = planReviewInsertion(document, duration, input, id);
      return { after: plan.after, result: { id, ...plan.interval } };
    }
    case 'focus.update': {
      const region = content.zoom.regions.find((item) => item.id === id);
      if (!region || region.effect || region.spotlight || region.border)
        throw new Error('zoom-required');
      const updated = { ...region };
      applyCamera(updated, input);
      const zoom = {
        ...content.zoom,
        regions: content.zoom.regions.map((item) => (item === region ? updated : item)),
      };
      return { after: { ...content, zoom }, result: { id } };
    }
    case 'text.update':
    case 'text.delete': {
      const current = content.text;
      if (!current?.fragments.some((cue) => cue.id === id)) throw new Error('missing-text');
      if (input.type === 'text.delete')
        return {
          after: { ...content, text: deleteReviewTextFragments(current, [id]) },
          result: { id },
        };
      if (!input.text && !input.range) throw new Error('empty-patch');
      const range = input.range
        ? reviewInsertionInterval(input.range, duration, segments)
        : undefined;
      const edit = editReviewTextFragment(current, id, {
        ...(input.text ? { text: input.text } : {}),
        ...(range ? { ...range, timeDomain: 'result' } : {}),
      });
      if (!edit.ok) throw new Error(edit.reason);
      return { after: { ...content, text: edit.document }, result: { id, ...range } };
    }
    case 'captions.style': {
      const captions = parseReviewCaptionSettings(input);
      if (!captions) throw new Error('invalid-style');
      if (!captions.style.font && content.captions?.style.font) {
        captions.style.font = content.captions.style.font;
      }
      return {
        after: { ...content, captions },
        result: { count: content.text?.fragments.length ?? 0 },
      };
    }
    case 'title.create':
    case 'chapter.create': {
      const range = reviewInsertionInterval(input, duration, segments);
      const { lane, order } = prepareReviewAnnotationAppend(content.annotationEffects);
      const clip = place(
        createReviewAnnotationTextClip(id, input.text, range.start, range.end, order),
        input
      );
      const annotationEffects = parseReviewAnnotationEffects(
        { ...lane, enabled: true, textClips: [...(lane.textClips ?? []), clip] },
        segments
      );
      if (!annotationEffects) throw new Error('invalid-title');
      return { after: { ...content, annotationEffects }, result: { id, ...range } };
    }
    case 'titles.style': {
      const lane = content.annotationEffects;
      const ids = new Set(input.ids ?? lane?.textClips?.map((item) => item.id));
      if (
        !ids.size ||
        !lane?.textClips ||
        (!input.color && !input.fontSize && !input.template && !input.box && !input.parent)
      )
        throw new Error('empty-patch');
      let count = 0;
      const textClips = lane.textClips.map((item) => {
        if (!ids.has(item.id)) return item;
        count++;
        return place(item, input);
      });
      if (count !== ids.size) throw new Error('missing-title');
      const annotationEffects = parseReviewAnnotationEffects({ ...lane, textClips }, segments);
      if (!annotationEffects) throw new Error('invalid-style');
      return { after: { ...content, annotationEffects }, result: { count } };
    }
  }
}

function patchIssues(
  input: Extract<EditingOperation, { type: 'track.patch' }>,
  index: number,
  code: string,
  failed?: number
) {
  const hints: EditingBatchIssue[] = [];
  for (const [change, patch] of input.changes.entries()) {
    if (change === failed) {
      hints.push({ section: 'operations', index, change, path: patch.path, code });
      continue;
    }
    function inspect(path: (string | number)[], value: unknown) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [name, child] of Object.entries(value)) inspect([...path, name], child);
        return;
      }
      const root = path[0];
      const n =
        root === 'annotationEffects' || root === 'zoom'
          ? 3
          : root === 'audio'
            ? path[1] === 'music' || path[1] === 'voiceover'
              ? 3
              : 2
            : 1;
      const limits = constraints(path.slice(0, n).map(String), path.slice(n).join('.'), value);
      let expected;
      if (
        'min' in limits &&
        limits.min !== undefined &&
        limits.max !== undefined &&
        (typeof value !== 'number' || value < limits.min || value > limits.max)
      )
        expected = limits.min + '..' + limits.max;
      if ('values' in limits && limits.values && !limits.values.some((item) => item === value))
        expected = limits.values.join(' | ');
      if (expected)
        hints.push({
          section: 'operations',
          index,
          change,
          path,
          code: failed === undefined ? code : 'invalid-track',
          expected,
        });
    }
    if (patch.action !== 'remove') inspect(patch.path, patch.value);
  }
  if (hints.length) return hints;
  const single = input.changes.length === 1 ? input.changes[0] : undefined;
  hints.push({
    section: 'operations',
    index,
    code,
    ...(single ? { change: 0, path: single.path } : {}),
    expected: 'Check the current object and field type with tracks.read or fields.',
  });
  return hints;
}

function connectCamera(
  content: QuickEditAdvancedContent,
  target: string,
  from: string,
  easing: 'linear' | 'ease-in-out',
  segments: ReturnType<typeof buildReviewTimeMap>
) {
  const zoom = content.zoom;
  const source = zoom.regions.find(
    (region) => address(['zoom', 'regions', '@' + region.id]) === from
  );
  if (!source) throw new Error('missing-focus');
  if (source.linkTo) throw new Error('focus-already-linked');
  const regions = zoom.regions.map((r) =>
    r === source ? { ...r, linkTo: target, linkEasing: easing } : r
  );
  const groups = projectReviewFocusGroups(regions, segments);
  const last = groups.find((g) => g.region.id === source.id)?.slices.at(-1);
  if (
    !last ||
    (!regions.some((r) => r.binding === 'timeline') &&
      !resolveQuickEditFocusLink(regions, source.id, { sourceTime: true })) ||
    resolveQuickEditFocusLink(
      groups.flatMap((g) => g.slices),
      last.id
    )?.target.id !== target
  )
    throw new Error('invalid-focus-gap');
  return { ...content, zoom: { ...zoom, regions } };
}

// A cue can start inheriting mid-batch, or pass its first override on to a copy.
// Track only surviving overrides. This is local to the rebase, never part of a receipt.
function inheritedFontsAfterStep(
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent,
  inherited: Set<string>,
  copies?: ReadonlyMap<string, string>
) {
  if (before.text === after.text) return inherited;
  const previous = new Map(before.text?.fragments.map((cue) => [cue.id, cue]));
  const next = new Set<string>();
  for (const cue of after.text?.fragments ?? []) {
    if (!cue.style) continue;
    const source = previous.get(copies?.get(cue.id) ?? cue.id);
    if (!source || (source.style && !inherited.has(source.id))) continue;
    if (cue.style.font === (source.style ?? before.captions?.style)?.font) next.add(cue.id);
  }
  return next;
}

export function planReviewBatch(
  document: ReviewDocument,
  duration: number,
  operations: EditingOperation[],
  issues?: EditingBatchIssue[],
  ui?: import('./advanced/types').QuickEditUiState,
  sceneSizeAt?: SceneSizeAt,
  source?: ReturnType<SceneSizeAt>
) {
  let after = document.advancedContent;
  let inheritedFontCues = new Set<string>();
  const refs = new Map<string, string>();
  const results = operations.map((input, index) => {
    try {
      const ref = 'ref' in input ? input.ref : undefined;
      if (ref && (refs.has(ref) || (input.type === 'object.edit' && input.action === 'delete')))
        throw new Error('invalid-ref');
      if (
        (input.type === 'object.edit' || input.type === 'object.split') &&
        input.id.startsWith('$')
      ) {
        const target = refs.get(input.id.slice(1));
        if (!target) throw new Error('missing-ref');
        input = { ...input, id: target };
      }
      const resolve = (id: string) => {
        if (!id.startsWith('$')) return id;
        const target = refs.get(id.slice(1));
        if (!target) throw new Error('missing-ref');
        return target;
      };
      if (input.type === 'object.edit' && input.group?.titles) {
        input = {
          ...input,
          group: {
            ...input.group,
            titles: input.group.titles.map((title) => ({ ...title, id: resolve(title.id) })),
          },
        };
      }
      if ('parent' in input && input.parent?.id) {
        input = { ...input, parent: { ...input.parent, id: resolve(input.parent.id) } };
      }
      if (input.type === 'titles.style' && input.ids) {
        const titles = after.annotationEffects?.textClips;
        input = {
          ...input,
          ids: input.ids.map((id) => {
            const key = resolve(id);
            return (
              titles?.find((c) => address(['annotationEffects', 'textClips', '@' + c.id]) === key)
                ?.id ?? key
            );
          }),
        };
      }
      const step = planStep(
        { ...document, advancedContent: after },
        duration,
        input,
        ui,
        sceneSizeAt,
        source
      );
      inheritedFontCues = inheritedFontsAfterStep(
        after,
        step.after,
        inheritedFontCues,
        'cueCopies' in step ? step.cueCopies : undefined
      );
      if ('connect' in input && input.connect && 'id' in step.result && step.result.id) {
        const { from, easing } = input.connect;
        const previous = from.startsWith('$') ? refs.get(from.slice(1)) : from;
        if (!previous) throw new Error('missing-ref');
        after = connectCamera(
          step.after,
          step.result.id,
          previous,
          easing ?? 'ease-in-out',
          buildReviewTimeMap(duration, document.edits)
        );
      } else after = step.after;
      if (!('id' in step.result) || !step.result.id) return step.result;
      const objectId = batchObjectAddress(input.type, step.result.id);
      if (ref) refs.set(ref, objectId);
      return { ...step.result, objectId, ...(ref ? { ref } : {}) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'invalid';
      if (!issues) throw new Error('operation:' + index + ':' + reason, { cause: error });
      const code = /^[a-z0-9:-]{1,100}$/.test(reason) ? reason : 'invalid';
      if (code === 'focus-has-links' || code === 'shape-has-titles') {
        issues.push({
          section: 'operations',
          index,
          code,
          path:
            code === 'focus-has-links' ? ['zoom', 'regions'] : ['annotationEffects', 'shapeClips'],
          expected:
            'Inspect titles or dependents with tracks.read. Use object.edit with onDependents set to unlink.',
        });
      } else if (code === 'conflicting-camera-position' || code === 'conflicting-camera-focus') {
        issues.push({
          section: 'operations',
          index,
          code,
          path: input.type === 'spatial.create' ? ['camera'] : ['changes'],
          expected:
            code === 'conflicting-camera-position'
              ? 'Use XYZ or tilt and distance for each pose. Roll and aim work with both.'
              : 'Use lens blur or depthOfField for a single pose.',
        });
      } else if (code === 'choose-track' && input.type === 'shape.create') {
        issues.push({
          section: 'operations',
          index,
          code,
          path: ['graphicTrack'],
          expected: 'Select a video track ID from tracks.read sequence.tracks.',
        });
      } else if (input.type === 'track.patch')
        issues.push(
          ...patchIssues(
            input,
            index,
            code,
            error instanceof TrackChangeError ? error.change : undefined
          )
        );
      else if (
        'connect' in input &&
        input.connect &&
        ['missing-ref', 'missing-focus', 'focus-already-linked', 'invalid-focus-gap'].includes(code)
      )
        issues.push({
          section: 'operations',
          index,
          code,
          path: ['connect', 'from'],
          expected:
            'Use an unlinked address or $ref of the same kind. Leave a gap between adjacent targets.',
        });
      else if (code === 'invalid-range' && 'start' in input && 'end' in input) {
        const limit =
          input.timeDomain === 'source'
            ? duration
            : (buildReviewTimeMap(duration, document.edits).at(-1)?.resultEnd ?? 0);
        issues.push({
          section: 'operations',
          index,
          code,
          path: [input.start >= limit ? 'start' : 'end'],
          expected: '0 <= start < end <= ' + limit,
        });
      } else issues.push({ section: 'operations', index, code });
      return {};
    }
  });
  return { after, results, inheritedFontCues };
}

export function createReviewFreeze(
  sourceTime: number,
  duration: number,
  frame: { frameTime: number; frameDuration: number }
): ReviewDocument['edits'][number] {
  return {
    id: crypto.randomUUID(),
    kind: 'freeze',
    start: sourceTime,
    end: sourceTime,
    requestedStart: sourceTime,
    requestedEnd: sourceTime,
    duration,
    ...frame,
  };
}

function batchObjectAddress(type: EditingOperation['type'], id: string) {
  switch (type) {
    case 'focus.create':
    case 'highlight.create':
    case 'spatial.create':
    case 'focus.update':
      return address(['zoom', 'regions', '@' + id]);
    case 'title.create':
    case 'chapter.create':
      return address(['annotationEffects', 'textClips', '@' + id]);
    case 'text.create':
    case 'text.update':
    case 'text.delete':
      return address(['text', 'fragments', '@' + id]);
    case 'object.edit':
    case 'object.split':
    case 'shape.create':
    case 'background.style':
    case 'captions.style':
    case 'titles.style':
    case 'track.patch':
    case 'watermark.style':
      return id;
  }
}
