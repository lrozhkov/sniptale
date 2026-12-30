import { readSpeedRamps } from './speed-ramp-storage';
import { editProperties } from './agent-edit-properties';
import { presentationCatalog, patchPresentation } from './agent-presentation';
import { createNeutralPresentationSettings } from './advanced/presentation';
import {
  type CanvasSource,
  MAX_CANVAS_EDGE,
  MAX_CANVAS_PIXELS,
  nativeQuickEditCanvas,
  fitQuickEditSourceCrop,
  parseQuickEditCanvas,
} from './advanced/canvas';
import {
  gradientFields,
  gradientTypes,
  PAINT_INTERPOLATION_SPACES,
  MAX_GRADIENT_STOPS,
  MIN_GRADIENT_STOPS,
  convertPaintType,
  type Gradient,
} from '@sniptale/foundation/paint';
import {
  textFontSize,
  legacyReviewTextAppearance,
  textAppearanceField,
  parseReviewTextAppearance,
} from './annotation-effects/text-appearance';
import {
  reviewFocusTrack,
  quickEditFocusType,
  resolveQuickEditFocusLink,
} from './advanced/focus-layout';
import { projectReviewFocus } from './focus-edits';
import {
  MOTION_BLUR_PHASES,
  blurStrength,
  defaultMotionBlur,
  type MotionBlurPhase,
} from '../project/motion/blur';
import {
  cursorRange,
  cursorModes,
  manualCursorComposition,
  DEFAULT_CURSOR_COMPOSITION,
  parseCameraPerspective,
} from '../project/motion/spatial';
import {
  positionCamera,
  positionForPose,
  defaultVirtualCamera,
  type CameraPosition,
} from '../project/motion/virtual-camera';
import { resolveQuickEditSpatialPose } from './advanced/spatial';
import { audioMixModes } from '../project/types/layout';
import {
  cameraFields,
  cameraPositionFields,
  perspectiveFields,
  depthFields,
  depthModes,
} from '@sniptale/runtime-contracts/video/spatial';
import {
  type BackgroundChannel,
  backgroundFields,
  isBackgroundChannel,
  backgroundTransitions,
} from '@sniptale/runtime-contracts/video/background';
import { backgroundValues, backgroundChannels } from '../project/scene/background-keys';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { EditingRequest } from '@sniptale/runtime-contracts/video/editing';
import {
  graphicKinds,
  isGraphicKind,
  connectorWidth,
  privacyBlurRadius,
  privacyBox,
  liveFields,
  isLiveField,
  rectangleFields as paintFields,
  rectangleTransitions,
  keySpeedLimits,
} from '@sniptale/runtime-contracts/video/rectangle';
import { focusIntervalSpeed } from '../project/motion/focus-keyframes';
import { propertyEasings, keySpeed } from '../project/motion/property-keys';
import { isRectangleProperty } from '../project/motion/rectangle';
import {
  copyReviewGroup,
  editRectangleKeys,
  checkedShape,
  switchReviewShape,
  rectangleBeat,
  changeRectangleKey,
  reviewShapeAt,
  type RectangleEdits,
} from './annotation-effects/shape';
import { MAX_BEAT_MARKERS, MAX_BEAT_SECONDS } from '../audio/rhythm';
import { MAX_AUDIO_GAIN_POINTS } from '../audio/source-envelope';
import { musicGainPoints, reviewBeatGuides } from './advanced/effective';
import { buildReviewAudioTimeMap, buildReviewTimeMap } from './timeline';
import { REVIEW_CLICK_BOUNDS } from '../project/action-feedback/validation';
import { audioFadeField, getAudioFadeLimitSeconds } from '../audio/fades';
import { audioClipFields, reviewMusicRoles, type QuickEditUiState } from './advanced/types';
import { copyReviewFocus, removeReviewFocusRegions } from './advanced/zoom';
import {
  createQuickEditFocusKeyAtPhase,
  resolveQuickEditFocusPhaseAtResultTime,
} from './advanced/focus-keyframes';
import {
  parseZoomRegion,
  MAX_QUICK_EDIT_BACKGROUND_SIZE,
  MAX_QUICK_EDIT_CAMERA_SCALE,
  MAX_QUICK_EDIT_TRANSITION,
  MAX_BACKGROUND_BLUR,
  MIN_QUICK_EDIT_CAMERA_SCALE,
} from './advanced/validation';
import { projectReviewAnnotationTextClip } from './annotation-effects/timing';
import { annotationLimits } from './annotation-effects/validation';
import {
  prepareReviewAnnotationAppend,
  annotationOrderBounds,
  moveAnnotationLayer,
  textLoopFields,
  textTransitionFields,
  textMotionActive,
} from './annotation-effects/types';
import { equalAdvancedContentValue } from './document';
import { REVIEW_SPEED_RATES } from './speed';
import {
  patchTrackContent,
  publicCaptionTracks,
  placePatchedFocus,
  placePatchedGraphic,
  isCueMetadata,
  patchTrackValue,
  normalizeEditScope,
  planExistingEdit,
  publicSpeedEdit,
  trackMemberKey,
  readTrackValue,
} from './track-editing';
import type { ReviewDocument } from './types';
import { parseReviewOperation } from './validation';

type Request = Extract<
  Extract<EditingRequest, { type: 'timeline.edit' }>['edit'],
  { kind: 'object' }
>;
type Item = { path: string[]; value: Record<string, unknown>; member: boolean; stopCount?: number };

export function address(path: string[]) {
  return path.map((key) => key.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
}

// Only persisted identities and named slots are stable through a reorder.
function objects(document: ReviewDocument, source?: CanvasSource) {
  const result = new Map<string, Item>();
  function visit(value: unknown, path: string[], member: boolean, stopCount?: number) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        const key = trackMemberKey(entry);
        if (key)
          visit(
            entry,
            [...path, key],
            true,
            path.at(-1) === 'stops' && path.at(-2) === 'gradient' ? value.length : undefined
          );
      }
      return;
    }
    if (!isPlainRecord(value)) return;
    if (member || path.length === 1 || address(path) === 'audio/original') {
      const id = address(path);
      if (result.has(id)) throw new Error('ambiguous-object');
      result.set(id, { path, value, member, ...(stopCount ? { stopCount } : {}) });
    }
    if (path.length >= 32) return;
    for (const [name, child] of Object.entries(value)) {
      if (['__proto__', 'prototype', 'constructor'].includes(name)) continue;
      visit(child, [...path, name], false);
    }
  }
  for (const [name, value] of Object.entries({
    ...document.advancedContent,
    ...publicCaptionTracks(document.advancedContent),
    edits: document.edits,
    annotations: document.annotations,
  }))
    visit(value, [name], false);
  if (!document.advancedContent.presentation)
    visit(createNeutralPresentationSettings(), ['presentation'], false);
  if (source && !document.advancedContent.canvas)
    visit(nativeQuickEditCanvas(source), ['canvas'], false);
  return result;
}

function isBackgroundKey(path: string[]) {
  return path.at(-5) === 'background' && path.at(-4) === 'motion' && path.at(-3) === 'keys';
}

function titleMotionField(key: string) {
  const [phase, field, ...rest] = key.split('.');
  if (!field || rest.length) return;
  if (phase === 'loop' && Object.hasOwn(textLoopFields, field))
    return textLoopFields[field as keyof typeof textLoopFields];
  if ((phase === 'entrance' || phase === 'exit') && Object.hasOwn(textTransitionFields, field))
    return textTransitionFields[field as keyof typeof textTransitionFields];
}

export function constraints(path: string[], key: string, value: unknown) {
  const range = ([min, max]: readonly [number, number], unit?: string) => ({
    min,
    max,
    ...(unit ? { unit } : {}),
  });
  if (path[0] === 'clickAnimations' && Object.hasOwn(REVIEW_CLICK_BOUNDS, key))
    return range(
      REVIEW_CLICK_BOUNDS[key as keyof typeof REVIEW_CLICK_BOUNDS],
      ['before', 'after', 'offset'].includes(key) ? 'seconds' : undefined
    );
  if (path[0] === 'annotationEffects' && path.length === 3) {
    if (['transform.x', 'transform.y'].includes(key))
      return range(annotationLimits.position, 'fraction');
    if (['transform.width', 'transform.height'].includes(key))
      return range(annotationLimits.extent, 'fraction');
    if (key === 'transform.rotation') return range(annotationLimits.rotation, 'radians');
    if (key === 'fontSize') return textFontSize;
    if (path[1] === 'textClips') {
      const field = titleMotionField(key);
      if (field) return field;
    }
  }
  if (path[0] === 'zoom') {
    const [group, field, ...tail] = key.split('.');
    const [axis] = tail;
    if (
      group === 'perspective' &&
      field === 'camera' &&
      tail.length === 1 &&
      axis &&
      Object.hasOwn(cameraFields, axis)
    )
      return cameraFields[axis as keyof typeof cameraFields];
    if (field && !tail.length) {
      if (group === 'perspective' && Object.hasOwn(perspectiveFields, field))
        return perspectiveFields[field as keyof typeof perspectiveFields];
      if (group === 'depthOfField') {
        if (field === 'mode') return { values: depthModes };
        if (Object.hasOwn(depthFields, field))
          return depthFields[field as keyof typeof depthFields];
      }
    }
  }
  if (path[0] === 'zoom' && ['enter.duration', 'exit.duration'].includes(key))
    return { min: 0, max: MAX_QUICK_EDIT_TRANSITION, unit: 'seconds' };
  if ((isGraphic(path) || isFocus(path)) && key === 'binding')
    return { values: ['timeline', 'recording'], initial: 'recording' };
  if (path[0] === 'zoom' && key.startsWith('transform.')) {
    if (key === 'transform.scale')
      return { min: MIN_QUICK_EDIT_CAMERA_SCALE, max: MAX_QUICK_EDIT_CAMERA_SCALE };
    if (key === 'transform.centerX' || key === 'transform.centerY')
      return { min: 0, max: 1, unit: 'fraction' };
  }
  if (path[0] === 'audio' && /^roleModes\.(voiceover|music|sfx|ambience)$/.test(key))
    return { values: audioMixModes, initial: 'mix' };
  if (path[0] === 'audio' && /^laneVolumes\.(voiceover|music|sfx|ambience)$/.test(key))
    return audioClipFields.volume;
  if (path[0] === 'audio' && path[1] === 'music' && key === 'role')
    return { values: reviewMusicRoles, initial: 'music' };
  if (path[0] === 'audio') {
    if (['volume', 'original.volume', 'musicVolume', 'voiceoverVolume'].includes(key))
      return audioClipFields.volume;
    if (path[1] === 'music' || path[1] === 'voiceover') {
      if (key === 'binding') return { values: ['timeline', 'recording'], initial: 'recording' };
      if (key === 'fadeIn' || key === 'fadeOut') return audioFadeField;
      if (
        key === 'duration' ||
        key === 'sourceOffset' ||
        key === 'timelineStart' ||
        (key === 'tempo' && path[1] === 'voiceover')
      )
        return audioClipFields[key];
      if (key === 'muted') return { initial: false, values: [false, true] };
    }
  }
  if (path[0] === 'background' && ['layout.padding', 'layout.cornerRadius'].includes(key))
    return { min: 0, max: MAX_QUICK_EDIT_BACKGROUND_SIZE, unit: 'px' };
  if (path[0] === 'background' && key === 'layout.shadow.intensity') return { min: 0, max: 100 };
  if (path[0] === 'background' && key === 'layout.blur')
    return { min: 0, max: MAX_BACKGROUND_BLUR, unit: 'px' };
  if (path[0] === 'edits' && key === 'rate') return { values: REVIEW_SPEED_RATES };
  if (isBackgroundKey(path)) {
    if (key === 'at') return { min: 0, max: 86400, unit: 'seconds' };
    if (key === 'transition') return { values: backgroundTransitions };
    const channel = path.at(-2);
    if (key === 'value' && channel && isBackgroundChannel(channel))
      return backgroundFields[channel];
  }
  if (key === 'at' && path.includes('keys')) return { min: 0, max: 1, unit: 'phase' };
  if (['start', 'end', 'duration', 'timelineStart'].includes(key)) return { unit: 'seconds' };
  return typeof value === 'number' ? { range: 'validate-with-dry-run' } : {};
}

function canDuplicate(item: Item) {
  return (
    item.member &&
    !item.path.at(-1)?.startsWith('#') &&
    !['clickAnimations', 'keyAnimations'].includes(item.path[0]!)
  );
}

const protectedFields = new Set([
  'easeWeights',
  'ramp',
  'id',
  'ref',
  'clipId',
  'assetId',
  'snapshotId',
  'frameTime',
  'frameDuration',
  'schemaVersion',
  'kind',
]);

// A set or merge on a parent must not bypass the identity rules on the child.
function assertProtectedFields(before: unknown, after: unknown) {
  if (before === after) return;
  if (Array.isArray(before) || Array.isArray(after)) {
    const left: unknown[] = Array.isArray(before) ? before : [];
    const right: unknown[] = Array.isArray(after) ? after : [];
    for (let i = 0; i < Math.max(left.length, right.length); i++)
      assertProtectedFields(left[i], right[i]);
    if (!isPlainRecord(before) && !isPlainRecord(after)) return;
  }
  const left = isPlainRecord(before) ? before : {};
  const right = isPlainRecord(after) ? after : {};
  for (const name of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (protectedFields.has(name)) {
      if (!equalAdvancedContentValue(left[name], right[name])) throw new Error('protected-field');
    } else assertProtectedFields(left[name], right[name]);
  }
}

const rectangleFields = { ...paintFields, ...liveFields };
function gradientProperty(gradient: Gradient, key: string, stopId: string | undefined) {
  if (stopId) {
    if (key === 'position') return gradientFields.position;
    if (key === 'color') return { format: '#RRGGBBAA' };
    if (key === 'midpoint') {
      const last = '@' + gradient.stops.at(-1)?.id === stopId;
      return {
        ...gradientFields.midpoint,
        active: !last,
        ...(last ? { reason: 'last-stop' } : {}),
      };
    }
    return;
  }
  switch (key) {
    case 'gradient.type':
      return { values: gradientTypes };
    case 'gradient.stops':
      return { minItems: MIN_GRADIENT_STOPS, maxItems: MAX_GRADIENT_STOPS };
    case 'gradient.interpolation':
      return { values: PAINT_INTERPOLATION_SPACES, initial: 'srgb' };
    case 'gradient.repeat.enabled':
      return { values: [false, true], initial: false };
    case 'gradient.repeat.span':
      return {
        ...gradientFields.span,
        active: gradient.repeat.enabled,
        ...(gradient.repeat.enabled ? {} : { reason: 'repeat-disabled' }),
      };
    case 'gradient.center.x':
    case 'gradient.center.y':
      return gradientFields.center;
    case 'gradient.radius.x':
    case 'gradient.radius.y':
      return gradientFields.radius;
  }
}

/** Match persisted paint fields to the curve owner. Stop IDs survive sorting. */
function paintProperties(document: ReviewDocument, path: string[], at?: number) {
  const local = path[0] === 'sourceStyles';
  const root = local ? 2 : 1;
  const prefix = local ? ['background'] : [];
  const child = path.slice(root);
  const stop =
    child.length === prefix.length + 3 &&
    (!local || child[0] === 'background') &&
    child.at(-3) === 'gradient' &&
    child.at(-2) === 'stops';
  if (path.length !== root && !stop) return;
  const paint = local
    ? document.advancedContent.sourceStyles?.find((style) => '@' + style.id === path[1])?.background
    : path[0] === 'background'
      ? document.advancedContent.background
      : undefined;
  if (!paint?.enabled) return;
  const channels = backgroundChannels(paint);
  const computed = at === undefined ? undefined : backgroundValues(paint, at);
  const fields = new Map<string, BackgroundChannel>();
  if (stop && paint.type === 'gradient') {
    const stops = paint.gradient.stops;
    if ('@' + stops[0]?.id === path.at(-1)) fields.set('color', 'firstColor');
    else if ('@' + stops.at(-1)?.id === path.at(-1)) fields.set('color', 'lastColor');
  } else if (!stop) {
    fields.set('layout.padding', 'padding');
    fields.set('layout.cornerRadius', 'cornerRadius');
    fields.set('layout.shadow.intensity', 'shadowIntensity');
    fields.set('layout.shadow.color', 'shadowColor');
    if (paint.type === 'solid') fields.set('color', 'solidColor');
    if (paint.type === 'gradient')
      fields.set(
        paint.gradient.type === 'conic' ? 'gradient.startAngle' : 'gradient.angle',
        'angle'
      );
  }
  return {
    paint: stop ? undefined : paint,
    channels,
    computed,
    describe(parts: string[]) {
      if (local && !stop && parts[0] !== 'background') return;
      const key = parts.slice(local && !stop ? 1 : 0).join('.');
      const name = fields.get(key);
      if (!name || !channels.includes(name)) {
        if (paint.type !== 'gradient') return;
        const field = gradientProperty(paint.gradient, key, stop ? path.at(-1) : undefined);
        return field ? { ...field, animation: 'none' } : undefined;
      }
      return {
        ...backgroundFields[name],
        animation: 'keys',
        clock: 'result',
        keyPath: [...prefix, 'motion', 'keys', name],
        ...(stop ? { keyOwner: address(path.slice(0, root)) } : {}),
        interpolation: backgroundTransitions,
        ...(computed ? { computed: computed[name] } : {}),
      };
    },
  };
}

function phaseBlurReason(document: ReviewDocument, id: string, phase: MotionBlurPhase) {
  const regions = document.advancedContent.zoom.regions;
  const region = regions.find((r) => r.id === id);
  if (!region || quickEditFocusType(region) !== 'zoom') return 'requires-zoom';
  const linked =
    phase === 'enter'
      ? regions.some(
          (r) =>
            r.linkTo === id &&
            resolveQuickEditFocusLink(regions, r.id, { sourceTime: true })?.target.id === id
        )
      : Boolean(resolveQuickEditFocusLink(regions, id, { sourceTime: true }));
  if (phase === 'link') return linked ? undefined : 'no-link';
  if (linked) return 'linked';
  const transition = region[phase];
  return transition.type === 'none' || transition.duration <= 0 ? 'no-transition' : undefined;
}

function focusSettings(item: Item, document: ReviewDocument, changes?: Request['changes']) {
  const { path, value } = item;
  const region = isFocus(path);
  const key =
    path.length === 5 && path[0] === 'zoom' && path[1] === 'regions' && path[3] === 'keys';
  if (!region && !key) return value;
  const owner = document.advancedContent.zoom.regions.find((r) => '@' + r.id === path[2]);
  if (!owner) return value;
  const family = quickEditFocusType(owner);
  const needs = (name: string, phase?: string) =>
    !changes ||
    changes.some(
      (c) =>
        c.path[0] === name &&
        (phase === undefined || c.path[1] === phase) &&
        ((c.action === 'set' && c.path.length > (phase ? 2 : 1)) || c.action === 'merge')
    );
  if (key) {
    if (
      family !== 'zoom' ||
      !owner.keys ||
      owner.keys.at(-1)?.id === value['id'] ||
      value['motionBlur'] !== undefined ||
      !needs('motionBlur')
    )
      return value;
    return { ...value, motionBlur: defaultMotionBlur };
  }
  if (family !== '3d' && family !== 'zoom') return value;
  const settings = { ...value };
  if (!owner.cursorComposition && needs('cursorComposition'))
    settings['cursorComposition'] = manualCursorComposition;
  if (family === 'zoom') {
    const phases = { ...owner.motionBlur };
    for (const phase of MOTION_BLUR_PHASES)
      if (!phases[phase] && needs('motionBlur', phase)) phases[phase] = { ...defaultMotionBlur };
    if (Object.keys(phases).length) settings['motionBlur'] = phases;
  }
  return settings;
}

function isExternalAudio(path: readonly string[]) {
  return (
    path[0] === 'audio' && path.length === 3 && (path[1] === 'music' || path[1] === 'voiceover')
  );
}

function properties(item: Item, document: ReviewDocument, at?: number, duration?: number) {
  const { path, value } = item;
  if (path[0] === 'edits' && path.length === 2) {
    const edit = document.edits.find((entry) => entry.id === value['id']);
    if (edit) return editProperties(edit, document, duration);
  }
  if (path[0] === 'presentation' && path.length === 1)
    return presentationCatalog(
      document.advancedContent.presentation,
      duration === undefined
        ? 0
        : (buildReviewTimeMap(duration, document.edits).at(-1)?.resultEnd ?? 0)
    );
  const shape =
    path[1] === 'shapeClips'
      ? document.advancedContent.annotationEffects?.shapeClips?.find((c) => '@' + c.id === path[2])
      : undefined;
  const frame =
    shape && at !== undefined && duration !== undefined
      ? reviewShapeAt(shape, at, buildReviewTimeMap(duration, document.edits))
      : null;
  const camera = path.length === 3 && path[0] === 'zoom' && path[1] === 'regions';
  const region = camera
    ? document.advancedContent.zoom.regions.find((entry) => entry.id === value['id'])
    : undefined;
  const keys = region
    ? [createQuickEditFocusKeyAtPhase(region, 0, 'probe'), ...(region.keys ?? [])]
    : [];
  const focusKey =
    path.length === 5 && path[0] === 'zoom' && path[1] === 'regions' && path[3] === 'keys';
  const siblings = focusKey
    ? document.advancedContent.zoom.regions.find((r) => '@' + r.id === path[2])?.keys
    : undefined;
  function keyContains(fields: string[]) {
    if (['id', 'at', 'family', 'transition', 'speed'].includes(fields[0]!)) return false;
    return keys.some((key) => {
      let target: unknown = key;
      for (const field of fields) {
        if (!isPlainRecord(target) || !Object.hasOwn(target, field)) return false;
        target = target[field];
      }
      return true;
    });
  }
  const result: object[] = [];
  const pose =
    path[0] === 'zoom' && (value['effect'] === '3d' || value['family'] === '3d')
      ? parseCameraPerspective(value['perspective'])
      : undefined;
  const segments =
    region && at !== undefined && duration !== undefined
      ? buildReviewTimeMap(duration, document.edits)
      : undefined;
  const phase =
    region && at !== undefined
      ? resolveQuickEditFocusPhaseAtResultTime(region, at, segments)
      : null;
  const sampledKey =
    region && phase !== null ? createQuickEditFocusKeyAtPhase(region, phase, 'sample') : null;
  // Only cursor composition also needs the visible span. A cut belongs to the later span.
  const slice =
    region?.effect === '3d' && at !== undefined && phase !== null
      ? projectReviewFocus([region], segments).findLast(
          (part) => part.start <= at && at <= part.end
        )
      : undefined;
  const sampled =
    slice && at !== undefined && phase !== null
      ? resolveQuickEditSpatialPose(slice, at, phase).region.perspective
      : undefined;
  function sampleField(fields: string[]) {
    let point: unknown = sampledKey;
    for (const field of fields) {
      if (!isPlainRecord(point) || !Object.hasOwn(point, field)) return;
      point = point[field];
    }
    return point;
  }
  const sampledLens = sampled && (sampled.camera ?? defaultVirtualCamera());
  if (pose) {
    const current = positionForPose(pose);
    const computed = sampled && positionForPose(sampled);
    for (const axis of ['x', 'y', 'z'] as const) {
      result.push({
        path: ['perspective', 'position', axis],
        type: 'number',
        current: current[axis],
        ...(computed ? { computed: computed[axis] } : {}),
        ...cameraPositionFields[axis],
        animation: region ? 'focus-key' : 'none',
        ...(region ? { clock: 'phase', interpolation: propertyEasings } : {}),
        write: 'validate-with-dry-run',
      });
    }
  }
  if (shape && path.length === 6 && path[3] === 'keys' && isRectangleProperty(path[4]!)) {
    const point = shape.keys?.[path[4]!]?.find((k) => k.id === value['id']);
    if (point)
      result.push({
        path: ['speed'],
        current: keySpeed(point),
        type: 'object',
        animation: 'none',
        unit: 'relative-to-average',
        ...keySpeedLimits,
        write: 'object.edit.keys',
        property: path[4],
        at: point.at,
      });
  }
  if (siblings) {
    const index = siblings.findIndex((k) => k.id === value['id']);
    const current = focusIntervalSpeed(siblings, index);
    if (current)
      result.push({
        path: ['speed'],
        current,
        type: 'object',
        unit: 'relative-to-average',
        ...keySpeedLimits,
        animation: 'none',
        write: 'validate-with-dry-run',
      });
  }
  const paint = paintProperties(document, path, at);
  const background = paint?.paint;
  if (background) {
    const base = backgroundValues(background);
    const frame = paint.computed;
    for (const channel of paint.channels) {
      result.push({
        path: [...(path[0] === 'background' ? [] : ['background']), 'motion', 'keys', channel],
        current: structuredClone(background.motion?.keys?.[channel] ?? []),
        base: base[channel],
        type: 'array',
        animation: 'keys',
        interpolation: backgroundTransitions,
        write: path[0] === 'background' ? 'background.style' : 'validate-with-dry-run',
        clock: 'result',
        ...backgroundFields[channel],
        ...(channel === 'angle' ? { unit: 'degrees' } : {}),
        ...(frame ? { computed: frame[channel] } : {}),
      });
    }
  }
  const externalAudio = isExternalAudio(path);
  if (externalAudio)
    result.push({
      path: ['beatMarkers'],
      animation: 'none',
      current: structuredClone(value['beatMarkers'] ?? []),
      type: 'array',
      clock: 'asset',
      unit: 'seconds',
      min: 0,
      max: MAX_BEAT_SECONDS,
      maxItems: MAX_BEAT_MARKERS,
      order: 'strictly-increasing',
      write: 'validate-with-dry-run',
    });
  if (externalAudio)
    result.push({
      path: ['gainPoints'],
      current: structuredClone(value['gainPoints'] ?? []),
      type: 'array',
      animation: 'keys',
      clock: 'asset',
      interpolation: ['linear'],
      maxItems: MAX_AUDIO_GAIN_POINTS,
      fields: { at: { min: 0, max: 86400, unit: 'seconds' }, gain: { min: 0, max: 1 } },
      write: 'validate-with-dry-run',
      ...(path[1] === 'music' && (value['role'] ?? 'music') === 'music'
        ? { generate: { underVoice: 0.25, attack: 0.15, release: 0.35 } }
        : {}),
    });
  const appearance =
    path[1] === 'textClips' && path.length === 3
      ? (parseReviewTextAppearance(value['appearance']) ?? legacyReviewTextAppearance)
      : undefined;
  function walk(data: Record<string, unknown>, parents: string[]) {
    for (const [name, current] of Object.entries(data)) {
      if (focusKey && !parents.length && name === 'speed') continue;
      if (externalAudio && !parents.length && (name === 'gainPoints' || name === 'beatMarkers'))
        continue;
      const fields = [...parents, name];
      if (
        background?.enabled &&
        parents.at(-1) === 'keys' &&
        parents.at(-2) === 'motion' &&
        backgroundChannels(background).some((channel) => channel === name)
      )
        continue;
      if (isPlainRecord(current)) {
        walk(current, fields);
        continue;
      }
      if (
        path[0] === 'annotationEffects' &&
        path.length === 3 &&
        !parents.length &&
        name === 'order' &&
        document.advancedContent.annotationEffects
      ) {
        result.push({
          path: fields,
          current,
          type: 'number',
          animation: 'none',
          write: 'validate-with-dry-run',
          min: 0,
          max: Number.MAX_SAFE_INTEGER,
          step: 1,
          ...annotationOrderBounds(
            document.advancedContent.annotationEffects,
            typeof value['id'] === 'string' ? value['id'] : undefined
          ),
        });
        continue;
      }
      if (shape?.privacy && path.length === 3) {
        if (parents[0] === 'privacy') {
          result.push({
            path: fields,
            current,
            type: typeof current,
            animation: 'none',
            write: 'validate-with-dry-run',
            ...(name === 'mode'
              ? { values: ['cover', 'blur'] }
              : { ...privacyBlurRadius, active: shape.privacy.mode === 'blur' }),
          });
          continue;
        }
        if (!parents.length && ['kind', 'radius', 'opacity', 'fullFrame'].includes(name)) continue;
        if (!parents.length && name === 'fill') {
          result.push({
            path: fields,
            current,
            type: 'string',
            format: '#RRGGBBff',
            initial: rectangleFields.fill.initial,
            active: shape.privacy.mode === 'cover',
            animation: 'none',
            write: 'validate-with-dry-run',
          });
          continue;
        }
      }
      if (shape && path.length === 3 && !parents.length) {
        if (name === 'kind' && shape.sourceX === undefined && !shape.fullFrame) {
          result.push({
            path: fields,
            current,
            type: 'string',
            values: graphicKinds,
            write: 'validate-with-dry-run',
            animation: 'none',
          });
          continue;
        }
        if (name === 'strokeWidth') {
          result.push({
            path: fields,
            current,
            type: 'number',
            ...connectorWidth,
            write: 'validate-with-dry-run',
            animation: 'none',
          });
          continue;
        }
        if (name === 'radius' && shape.kind !== 'rectangle') continue;
      }
      const curve = paint?.describe(fields);
      if (curve) {
        result.push({
          path: fields,
          current,
          type: typeof current,
          write: 'validate-with-dry-run',
          ...curve,
        });
        continue;
      }
      if (path[0] === 'zoom' && parents[0] === 'motionBlur') {
        const phase = MOTION_BLUR_PHASES.find((p) => p === parents[1]);
        const inactive =
          phase && region
            ? phaseBlurReason(document, region.id, phase)
            : value['transition'] === 'hold'
              ? 'hold'
              : undefined;
        const reason =
          inactive ?? (name === 'strength' && !data['enabled'] ? 'blur-disabled' : undefined);
        result.push({
          path: fields,
          current,
          type: typeof current,
          animation: 'none',
          write: 'validate-with-dry-run',
          ...(name === 'strength' ? blurStrength : { initial: false, values: [false, true] }),
          active: !reason,
          ...(reason ? { reason } : {}),
        });
        continue;
      }
      if (path[0] === 'zoom' && parents[0] === 'cursorComposition') {
        const family = region && quickEditFocusType(region);
        const initial = family === 'zoom' ? DEFAULT_CURSOR_COMPOSITION : manualCursorComposition;
        const reason =
          family !== '3d' && family !== 'zoom'
            ? 'requires-camera'
            : name === 'amount' && data['mode'] === 'off'
              ? 'composition-off'
              : undefined;
        result.push({
          path: fields,
          current,
          type: typeof current,
          animation: 'none',
          write: 'validate-with-dry-run',
          ...(name === 'mode'
            ? { values: cursorModes, initial: initial.mode }
            : { ...cursorRange, initial: name === 'amount' ? initial.amount : initial.smoothness }),
          active: !reason,
          ...(reason ? { reason } : {}),
          requires: 'cursor-path',
        });
        continue;
      }
      if (appearance && parents[0] === 'appearance') {
        if (name === 'version') continue;
        result.push({
          path: fields,
          current,
          type: typeof current,
          animation: 'none',
          write: 'validate-with-dry-run',
          initial: readTrackValue(legacyReviewTextAppearance, fields.slice(1)),
          ...textAppearanceField(fields.slice(1).join('.'), appearance),
        });
        continue;
      }
      const derived =
        (path[0] === 'text' &&
          (path.length === 1 ? name === 'version' : isCueMetadata(fields[0]!))) ||
        (externalAudio && fields[0] === 'textSnapshot');
      const locked = derived || fields.some((field) => protectedFields.has(field));
      const lensField =
        parents[0] === 'perspective' &&
        parents[1] === 'camera' &&
        Object.hasOwn(cameraFields, name);
      const animated = keyContains(fields) || Boolean(region && lensField);
      const computed = lensField
        ? sampledLens?.[name as keyof typeof cameraFields]
        : parents.length === 1 &&
            parents[0] === 'perspective' &&
            Object.hasOwn(perspectiveFields, name)
          ? sampled?.[name as keyof typeof perspectiveFields]
          : animated
            ? sampleField(fields)
            : undefined;
      const motion =
        path[1] === 'textClips' && path.length === 3
          ? titleMotionField(fields.join('.'))
          : undefined;
      if (motion && typeof data['preset'] === 'string') {
        const active = name === 'preset' || textMotionActive(motion, data['preset']);
        result.push({
          path: fields,
          current,
          type: typeof current,
          ...motion,
          animation: 'phase',
          write: 'validate-with-dry-run',
          active,
          ...(active ? {} : { reason: 'inactive-preset' }),
        });
        continue;
      }
      if (shape && path.length === 3 && !parents.length && isRectangleProperty(name)) {
        const pinned =
          shape.fullFrame && !isLiveField(name) && name !== 'fill' && name !== 'opacity';
        if (name === 'fill' && shape.sourceX !== undefined) continue;
        result.push({
          path: fields,
          current,
          type: typeof current,
          ...rectangleFields[name],
          ...(shape.privacy && Object.hasOwn(privacyBox, name)
            ? { initial: privacyBox[name as keyof typeof privacyBox] }
            : {}),
          write: 'validate-with-dry-run',
          ...(pinned
            ? { animation: 'none', reason: 'full-frame' }
            : {
                animation: 'keys',
                interpolation: rectangleTransitions,
                speed: keySpeedLimits,
              }),
          ...(at === undefined ? {} : { computed: frame?.[name] ?? null }),
        });
        continue;
      }
      result.push({
        path: fields,
        current,
        type: Array.isArray(current) ? 'array' : typeof current,
        ...(locked ? { write: 'protected' } : { write: 'validate-with-dry-run' }),
        ...(locked ? { reason: 'identity-or-source' } : {}),
        animation: !locked && animated ? 'focus-key' : 'none',
        ...(!locked && animated
          ? {
              clock: 'phase',
              ...(typeof current === 'number'
                ? { interpolation: propertyEasings }
                : { keyTransitions: propertyEasings }),
            }
          : {}),
        ...(focusKey && name === 'transition' && !parents.length
          ? { values: propertyEasings, initial: 'ease-in-out' }
          : {}),
        ...(computed === undefined ? {} : { computed }),
        ...(derived ? {} : constraints(path, fields.join('.'), current)),
        ...(externalAudio && !parents.length && name === 'timelineStart'
          ? { clock: value['sourceAnchor'] ? 'source' : 'result' }
          : {}),
        ...(externalAudio &&
        !parents.length &&
        (name === 'fadeIn' || name === 'fadeOut') &&
        typeof value['duration'] === 'number'
          ? { editorMax: getAudioFadeLimitSeconds(value['duration']) }
          : {}),
        ...(shape && path.length === 6 && isRectangleProperty(path[4]!)
          ? name === 'at'
            ? { min: 0, max: shape.end - shape.start, unit: 'seconds', snap: ['beat'] }
            : name === 'transition'
              ? { values: rectangleTransitions }
              : name === 'value'
                ? rectangleFields[path[4]!]
                : {}
          : {}),
      });
    }
  }
  if ((externalAudio || isFocus(path) || isGraphic(path)) && value['binding'] === undefined)
    walk({ binding: 'recording' }, []);
  if (externalAudio && path[1] === 'voiceover' && value['tempo'] === undefined)
    walk({ tempo: audioClipFields.tempo.initial }, []);
  if (path[0] === 'audio' && path[1] === 'music' && path.length === 3 && !value['role'])
    walk({ role: 'music' }, []);
  if (path.length === 1 && path[0] === 'audio') {
    const gains = document.advancedContent.audio.laneVolumes;
    for (const role of ['voiceover', ...reviewMusicRoles] as const) {
      if (document.advancedContent.audio.roleModes?.[role] === undefined)
        walk({ [role]: 'mix' }, ['roleModes']);
      if (gains?.[role] === undefined) walk({ [role]: 1 }, ['laneVolumes']);
    }
  }
  if (siblings && siblings.at(-1)?.id !== value['id'] && value['transition'] === undefined)
    walk({ transition: 'ease-in-out' }, []);
  if (pose && !pose.camera) walk({ ...defaultVirtualCamera() }, ['perspective', 'camera']);
  walk(appearance ? { ...value, appearance } : focusSettings(item, document), []);
  return result;
}

function isGraphic(path: readonly string[]) {
  return (
    path.length === 3 &&
    path[0] === 'annotationEffects' &&
    (path[1] === 'shapeClips' || path[1] === 'textClips')
  );
}

function isFocus(path: readonly string[]) {
  return path.length === 3 && path[0] === 'zoom' && path[1] === 'regions';
}
function incomingLinks(document: ReviewDocument, item: Item) {
  if (!isFocus(item.path)) return [];
  return document.advancedContent.zoom.regions
    .filter((region) => region.linkTo === item.value['id'] && region.id !== region.linkTo)
    .map((region) => ({ id: address(['zoom', 'regions', '@' + region.id]), relation: 'linkTo' }));
}

function canvasProperties(source: CanvasSource, document: ReviewDocument) {
  const native = nativeQuickEditCanvas(source);
  const canvas = document.advancedContent.canvas ?? native;
  const active = !!canvas.crop;
  const computed = fitQuickEditSourceCrop(source, canvas, canvas.crop);
  const crop = canvas.crop ?? computed;
  const common = { animation: 'none', write: 'validate-with-dry-run' };
  return [
    ...(['width', 'height'] as const).map((key) => ({
      ...common,
      path: [key],
      current: canvas[key],
      initial: native[key],
      type: 'number',
      unit: 'px',
      min: 2,
      max: MAX_CANVAS_EDGE,
      step: 2,
      maxPixels: MAX_CANVAS_PIXELS,
    })),
    {
      ...common,
      path: ['cropMode'],
      current: active ? 'crop' : 'fit',
      initial: 'fit',
      type: 'string',
      values: ['fit', 'crop'],
    },
    ...(['x', 'y', 'width', 'height'] as const).map((key) => ({
      ...common,
      path: ['crop', key],
      type: 'number',
      unit: 'source-fraction',
      active,
      ...(active ? { computed: computed[key] } : { reason: 'fit' }),
      current: crop[key],
      min: 0,
      max: 1,
      ...(key === 'width' || key === 'height' ? { exclusiveMin: true } : {}),
      editorMax: 1 - crop[({ x: 'width', y: 'height', width: 'x', height: 'y' } as const)[key]],
    })),
  ];
}

function canvasChanges(
  source: CanvasSource,
  value: Record<string, unknown>,
  changes: Parameters<typeof patchTrackValue>[1]
) {
  const modes = changes.filter((c) => c.path[0] === 'cropMode');
  const mode = modes[0];
  const crops = changes.filter((c) => c.path[0] === 'crop');
  if (
    mode &&
    (modes.length !== 1 ||
      mode.path.length !== 1 ||
      mode.action !== 'set' ||
      (mode.value !== 'fit' && mode.value !== 'crop') ||
      (mode.value === 'fit' && crops.length))
  )
    throw Error('invalid-request');
  const size = patchTrackValue(
    value,
    changes.filter((c) => c.path[0] !== 'cropMode' && c.path[0] !== 'crop')
  );
  const canvas = parseQuickEditCanvas(size);
  if (!canvas || !isPlainRecord(size)) throw Error('invalid-canvas');
  if (mode?.action === 'set' && mode.value === 'fit') delete size['crop'];
  else if (
    canvas.crop
      ? canvas.width !== value['width'] || canvas.height !== value['height']
      : mode || crops.some((c) => c.path.length > 1)
  )
    size['crop'] = fitQuickEditSourceCrop(source, canvas, canvas.crop);
  const result = patchTrackValue(size, crops);
  if (mode?.action === 'set' && mode.value === 'crop' && !parseQuickEditCanvas(result)?.crop)
    throw Error('invalid-canvas');
  return result;
}

/** Enumerate addresses or read one object and its current constraints. */
export function inspectReviewObjects(
  document: ReviewDocument,
  id?: string,
  at?: number,
  duration?: number,
  source?: CanvasSource
) {
  const items = objects(document, source);
  const focusTracks = new Map(
    document.advancedContent.zoom.regions.map((region) => [
      '@' + region.id,
      reviewFocusTrack(region),
    ])
  );
  const describe = (key: string, item: Item) => ({
    ...(item.path[0] === 'zoom' && item.path[1] === 'regions' && item.path[2]
      ? { track: focusTracks.get(item.path[2]) }
      : item.path[0] === 'annotationEffects'
        ? { track: 'annotationEffects' }
        : {}),
    id: key,
    path: item.path,
    actions: [
      'update',
      ...(canDuplicate(item) && (item.stopCount ?? 0) < MAX_GRADIENT_STOPS ? ['duplicate'] : []),
      ...((key === 'canvas' && document.advancedContent.canvas) ||
      (item.member && (item.stopCount === undefined || item.stopCount > MIN_GRADIENT_STOPS))
        ? ['delete']
        : []),
    ],
  });
  if (!id) return Array.from(items, ([key, item]) => describe(key, item));
  const item = items.get(id);
  if (!item) throw new Error('missing-item');
  const graphic = isGraphic(item.path)
    ? (item.path[1] === 'shapeClips'
        ? document.advancedContent.annotationEffects?.shapeClips
        : document.advancedContent.annotationEffects?.textClips
      )?.find((c) => c.id === item.value['id'])
    : undefined;
  const focus =
    isFocus(item.path) && duration !== undefined
      ? document.advancedContent.zoom.regions.find((r) => r.id === item.value['id'])
      : undefined;
  return {
    ...describe(id, item),
    ...(graphic && duration !== undefined
      ? {
          resultSlices: projectReviewAnnotationTextClip(
            graphic,
            buildReviewTimeMap(duration, document.edits)
          ).slices.map(({ start, end }) => ({ start, end })),
        }
      : {}),
    ...(focus && duration !== undefined
      ? {
          resultSlices: projectReviewFocus(
            [focus],
            buildReviewTimeMap(duration, document.edits)
          ).map(({ start, end }) => ({ start, end })),
        }
      : {}),
    ...(item.path[0] === 'edits' ? { command: 'timeline.edit', edit: { kind: 'object', id } } : {}),
    ...(isFocus(item.path) ? { dependents: incomingLinks(document, item) } : {}),
    ...(item.path[1] === 'shapeClips' && item.path.length === 3
      ? {
          titles:
            document.advancedContent.annotationEffects?.textClips
              ?.filter((c) => c.parent?.id === item.value['id'])
              .map((c) => address(['annotationEffects', 'textClips', '@' + c.id])) ?? [],
        }
      : {}),
    value: structuredClone(
      item.path[0] === 'edits' && item.value['kind'] === 'speed'
        ? publicSpeedEdit(
            document.edits.find((edit) => edit.id === item.value['id'])!,
            document.edits
          )
        : item.value
    ),
    properties:
      id === 'canvas' && source
        ? canvasProperties(source, document)
        : properties(item, document, at, duration),
  };
}

/** Resolve only enumerated addresses. Existing document parsers decide admission. */
export function planObjectEdit(
  document: ReviewDocument,
  duration: number,
  edit: Request,
  keys?: RectangleEdits,
  ui?: QuickEditUiState,
  source?: CanvasSource
) {
  const item = objects(document, source).get(edit.id);
  if (!item) throw new Error('missing-item');
  const { path, value, member } = item;
  const duplicate = edit.action === 'duplicate';
  const remove = edit.action === 'delete';
  if (
    !member &&
    (duplicate || (remove && !(edit.id === 'canvas' && document.advancedContent.canvas)))
  )
    throw new Error('singleton');
  const shape = path[1] === 'shapeClips' && path.length === 3;
  if (
    (keys && !shape) ||
    (remove && (edit.changes || keys)) ||
    (edit.action === 'update' && !edit.changes && !keys)
  )
    throw new Error('invalid-request');
  if (duplicate && !canDuplicate(item)) throw new Error('source-bound');
  if (edit.onDependents && (!remove || (!isFocus(path) && !shape)))
    throw new Error('invalid-request');
  if (edit.group) {
    const before = document.advancedContent;
    const lane = before.annotationEffects;
    if (!shape || !duplicate || keys || edit.changes || !lane || typeof value['id'] !== 'string')
      throw new Error('invalid-request');
    const replacements = new Map<string, string>();
    for (const entry of edit.group.titles ?? []) {
      const title = lane.textClips?.find(
        (c) => address(['annotationEffects', 'textClips', '@' + c.id]) === entry.id
      );
      if (!title || replacements.has(title.id)) throw new Error('invalid-group-title');
      replacements.set(title.id, entry.text);
    }
    const group = copyReviewGroup(
      lane,
      value['id'],
      edit.group.at,
      buildReviewTimeMap(duration, document.edits),
      replacements
    );
    const after = patchTrackContent(before, [
      { action: 'set', path: ['annotationEffects'], value: group.lane },
    ]);
    return {
      id: address(['annotationEffects', 'shapeClips', '@' + group.copyId]),
      operation: {
        id: crypto.randomUUID(),
        at: Date.now(),
        target: 'advancedContent' as const,
        before,
        after,
      },
    };
  }
  if (path[0] === 'edits' && path.length === 2 && value['kind'] === 'speed') {
    const { operation } = planExistingEdit(
      document,
      duration,
      remove
        ? { kind: 'delete', id: edit.id }
        : { kind: duplicate ? 'duplicate' : 'update', id: edit.id, changes: edit.changes ?? [] }
    );
    if (operation.target !== 'edit') throw Error('invalid-item');
    return {
      id: duplicate && operation.after ? address(['edits', '@' + operation.after.id]) : edit.id,
      operation,
    };
  }
  // Compare protected fields against the exact identities allocated by the catalog.
  // Never authorize caller-provided IDs, even in a later patch in the same edit.
  const generated: Parameters<typeof patchTrackValue>[1] = [];
  const position: Partial<CameraPosition> = {};
  const camera = path[0] === 'zoom' && (value['effect'] === '3d' || value['family'] === '3d');
  const requested = (edit.changes ?? []).filter((change) => {
    const [group, field, axis] = change.path;
    if (!camera || group !== 'perspective' || field !== 'position') return true;
    if (
      change.path.length !== 3 ||
      change.action !== 'set' ||
      (axis !== 'x' && axis !== 'y' && axis !== 'z') ||
      typeof change.value !== 'number'
    )
      throw Error('invalid-spatial');
    position[axis] = change.value;
    return false;
  });
  const positioned = Object.keys(position).length > 0;
  if (
    positioned &&
    requested.some(
      ({ path: [group, field, axis] }) =>
        group === 'perspective' &&
        (!field ||
          field === 'rotateX' ||
          field === 'rotateY' ||
          (field === 'camera' && (!axis || axis === 'distance')))
    )
  )
    throw Error('conflicting-camera-position');
  const changes = requested.map((change) => {
    if (
      change.action === 'set' &&
      change.path.length === 1 &&
      change.path[0] === 'at' &&
      isPlainRecord(change.value) &&
      change.value['snap'] === 'beat'
    ) {
      if (
        !ui ||
        edit.action !== 'update' ||
        edit.changes?.length !== 1 ||
        Object.keys(change.value).length !== 1 ||
        path[1] !== 'shapeClips' ||
        path.length !== 6 ||
        path[3] !== 'keys'
      )
        throw Error('invalid-request');
      const owner = document.advancedContent.annotationEffects?.shapeClips?.find(
        (c) => '@' + c.id === path[2]
      );
      const scene = buildReviewTimeMap(duration, document.edits);
      const audioTimeline = buildReviewAudioTimeMap(duration, document.edits, scene) ?? scene;
      const snap =
        owner &&
        rectangleBeat(
          owner,
          path[4]!,
          String(value['id']),
          scene,
          reviewBeatGuides({ ...document.advancedContent, ui, audioTimeline })
        );
      if (!snap) throw Error('no-beat-target');
      return { ...change, value: snap.at };
    }
    if (
      change.action !== 'set' ||
      change.path.length !== 1 ||
      change.path[0] !== 'gainPoints' ||
      !isPlainRecord(change.value)
    )
      return change;
    const { underVoice, attack, release, replace } = change.value;
    if (
      !ui ||
      path[0] !== 'audio' ||
      path[1] !== 'music' ||
      path.length !== 3 ||
      edit.action !== 'update' ||
      edit.changes?.length !== 1 ||
      typeof underVoice !== 'number' ||
      (attack !== undefined && typeof attack !== 'number') ||
      (release !== undefined && typeof release !== 'number') ||
      (replace !== undefined && typeof replace !== 'boolean') ||
      Object.keys(change.value).some(
        (k) => !['underVoice', 'attack', 'release', 'replace'].includes(k)
      )
    )
      throw Error('invalid-ducking');
    if (Array.isArray(value['gainPoints']) && value['gainPoints'].length && !replace)
      throw Error('gain-points-exist');
    const scene = buildReviewTimeMap(duration, document.edits);
    const audioTimeline = buildReviewAudioTimeMap(duration, document.edits, scene) ?? scene;
    const points = musicGainPoints(
      { ...document.advancedContent, ui, audioTimeline },
      String(value['id']),
      {
        underVoice,
        resultEnd: scene.at(-1)?.resultEnd ?? 0,
        ...(typeof attack === 'number' ? { attack } : {}),
        ...(typeof release === 'number' ? { release } : {}),
      }
    );
    if (!points.length) throw Error('no-voice-overlap');
    return { ...change, value: points };
  });
  let base: Record<string, unknown> = focusSettings(item, document, requested);
  if (
    path[1] === 'textClips' &&
    path.length === 3 &&
    value['appearance'] === undefined &&
    changes.some((c) => c.path[0] === 'appearance' && (c.path.length > 1 || c.action === 'merge'))
  )
    base = { ...value, appearance: legacyReviewTextAppearance };
  if (camera && changes.some((c) => c.path[0] === 'perspective' && c.path[1] === 'camera')) {
    const pose = parseCameraPerspective(value['perspective']);
    if (pose && !pose.camera)
      base = { ...base, perspective: { ...pose, camera: defaultVirtualCamera() } };
  }
  if (edit.id === 'background' || (path[0] === 'sourceStyles' && path.length === 2)) {
    const local = path[0] === 'sourceStyles';
    const target = local ? ['background', 'gradient'] : ['gradient'];
    const type = changes.find(
      (c) => c.action === 'set' && equalAdvancedContentValue(c.path, [...target, 'type'])
    )?.value;
    if (type === 'linear' || type === 'radial' || type === 'conic') {
      const paint = local
        ? document.advancedContent.sourceStyles?.find((s) => s.id === value['id'])?.background
        : document.advancedContent.background;
      if (paint?.enabled && paint.type === 'gradient' && type !== paint.gradient.type) {
        const converted = convertPaintType(
          { kind: 'gradient', gradient: paint.gradient },
          type,
          () => crypto.randomUUID()
        );
        if (converted.kind === 'gradient') {
          const updated = { ...paint, gradient: converted.gradient };
          base = local ? { ...value, background: updated } : updated;
        }
      }
    }
  }
  if (shape) {
    const select = changes.find(
      (c) => c.action === 'set' && c.path.length === 1 && c.path[0] === 'kind'
    );
    if (select && isGraphicKind(select.value)) {
      const changed = switchReviewShape(checkedShape(value, readSpeedRamps), select.value);
      base = { ...changed };
    }
  }
  const next =
    edit.id === 'presentation'
      ? patchPresentation(document.advancedContent.presentation, changes)
      : edit.id === 'canvas' && source
        ? canvasChanges(source, base, changes)
        : patchTrackValue(base, changes, edit.id === 'audio', (change) => {
            if (path[0] !== 'audio') return;
            const field = change.path;
            if (
              (edit.id === 'audio' && field.length === 2 && field[0] === 'roleProcessing') ||
              (field.length === 1 && field[0] === 'audioProcessing')
            )
              generated.push(change);
          });
  if (!isPlainRecord(next)) throw new Error('invalid-item');
  const expected = generated.length ? patchTrackValue(value, generated, edit.id === 'audio') : base;
  assertProtectedFields(expected, next);
  if (positioned) {
    const pose = parseCameraPerspective(next['perspective']);
    const changed = pose && positionCamera(pose, position);
    if (!changed) throw Error('invalid-spatial');
    next['perspective'] = changed;
  }
  const metadata = { id: crypto.randomUUID(), at: Date.now() };
  const parent = path.slice(0, -1);
  const copyId = crypto.randomUUID();
  if (duplicate) next['id'] = copyId;
  const id = duplicate ? address([...parent, '@' + copyId]) : edit.id;
  const root = path[0];
  if (root === 'canvasComments') throw new Error('invalid-item');
  if (root === 'edits' || root === 'annotations') {
    if (path.length !== 2) throw new Error('invalid-item');
    const target = root === 'edits' ? 'edit' : 'annotation';
    const after = remove ? null : next;
    if (target === 'edit') normalizeEditScope(after);
    const operation = parseReviewOperation(
      { ...metadata, target, before: duplicate ? null : value, after },
      duration
    );
    if (
      !operation ||
      operation.target !== target ||
      !equalAdvancedContentValue(operation.after, after)
    )
      throw new Error('invalid-item');
    return { id, operation };
  }
  let content = document.advancedContent;
  if (isFocus(path) && remove) {
    if (incomingLinks(document, item).length && edit.onDependents !== 'unlink')
      throw new Error('focus-has-links');
    const regions = removeReviewFocusRegions(content.zoom.regions, new Set([String(value['id'])]));
    const after = patchTrackContent(content, [{ action: 'set', path: parent, value: regions }]);
    return {
      id,
      operation: { ...metadata, target: 'advancedContent' as const, before: content, after },
    };
  }
  if (
    isFocus(path) &&
    changes.some((c) => c.path[0] === 'binding' || c.path[0] === 'start' || c.path[0] === 'end')
  ) {
    const current = content.zoom.regions.find((r) => r.id === value['id']);
    if (!current) throw Error('missing-item');
    placePatchedFocus(
      current,
      next,
      buildReviewTimeMap(duration, document.edits),
      changes.map((c) => String(c.path[0]))
    );
  }
  if (isFocus(path) && duplicate) {
    const parsed = parseZoomRegion(next, readSpeedRamps);
    if (!parsed || !equalAdvancedContentValue(parsed, next)) throw new Error('invalid-track');
    const copy = copyReviewFocus(parsed, copyId, () => crypto.randomUUID());
    // Only IDs created here can inherit a dormant focus setting from the copied pose.
    const copies = new Map<string, string>([[copyId, String(value['id'])]]);
    copy.keys?.forEach((key, index) => copies.set(key.id, parsed.keys![index]!.id));
    const after = patchTrackContent(
      content,
      [{ action: 'insert', path: parent, value: copy }],
      copies
    );
    return {
      id,
      operation: { ...metadata, target: 'advancedContent' as const, before: content, after },
    };
  }
  const moveLayer =
    root === 'annotationEffects' && path.length === 3 && changes.some((c) => c.path[0] === 'order');
  let targetOrder: number | undefined;
  if (moveLayer) {
    if (typeof next['order'] !== 'number') throw Error('invalid-layer-order');
    targetOrder = next['order'];
    next['order'] = value['order'];
  }
  if (duplicate && root === 'annotationEffects' && path.length === 3) {
    const { lane, order } = prepareReviewAnnotationAppend(content.annotationEffects);
    content = { ...content, annotationEffects: lane };
    next['order'] = order;
  }
  if (
    isGraphic(path) &&
    !remove &&
    changes.some((c) => ['binding', 'start', 'end'].includes(String(c.path[0])))
  ) {
    const clip = (
      shape ? content.annotationEffects?.shapeClips : content.annotationEffects?.textClips
    )?.find((c) => c.id === value['id']);
    if (!clip) throw Error('missing-item');
    placePatchedGraphic(
      clip,
      next,
      buildReviewTimeMap(duration, document.edits),
      changes.map((c) => String(c.path[0]))
    );
  }
  if (shape && !remove) {
    if (duplicate || keys)
      Object.assign(
        next,
        editRectangleKeys(checkedShape(next, readSpeedRamps), keys ?? [], duplicate)
      );
  }
  if (path[1] === 'shapeClips' && path.length === 6 && path[3] === 'keys') {
    const owner = content.annotationEffects?.shapeClips?.find((c) => '@' + c.id === path[2]);
    if (!owner) throw new Error('missing-item');
    const clip = changeRectangleKey(
      owner,
      path[4]!,
      String(value['id']),
      remove ? null : next,
      duplicate
    );
    const after = patchTrackContent(content, [
      { action: 'set', path: path.slice(0, 3), value: clip },
    ]);
    return {
      id,
      operation: { ...metadata, target: 'advancedContent' as const, before: content, after },
    };
  }
  if (isBackgroundKey(path)) {
    const curve = readTrackValue(content, parent);
    const channels = readTrackValue(content, parent.slice(0, -1));
    if (!Array.isArray(curve) || !isPlainRecord(channels)) throw new Error('missing-item');
    const changed: Record<string, unknown>[] = curve
      .filter(isPlainRecord)
      .filter((key) => duplicate || key['id'] !== value['id']);
    if (!remove) changed.push(next);
    changed.sort((a, b) => Number(a['at']) - Number(b['at']));
    const after = patchTrackContent(content, [
      changed.length
        ? { action: 'set', path: parent, value: changed }
        : {
            action: 'remove',
            path: Object.keys(channels).length === 1 ? parent.slice(0, -1) : parent,
          },
    ]);
    return {
      id,
      operation: { ...metadata, target: 'advancedContent' as const, before: content, after },
    };
  }
  const linked: Parameters<typeof patchTrackContent>[1] = [];
  if (root === 'audio' && path[1] === 'voiceover' && path.length === 3) {
    const audio = content.audio;
    const mute = audio.original.mutes?.find((m) => m.kind === 'take' && m.clipId === value['id']);
    if (mute && (duplicate || remove)) {
      const list = ['audio', 'original', 'mutes'];
      linked.push(
        remove
          ? { action: 'remove', path: [...list, '@' + mute.id] }
          : {
              action: 'insert',
              path: list,
              value: { id: crypto.randomUUID(), kind: 'take', clipId: copyId },
            }
      );
    }
  }
  const copies =
    duplicate && (shape || camera || root === 'text' || isExternalAudio(path))
      ? new Map([[copyId, String(value['id'])]])
      : undefined;
  const after = patchTrackContent(
    content,
    [
      ...linked,
      remove
        ? { path, action: 'remove' }
        : duplicate
          ? { path: parent, action: 'insert', value: next }
          : { path, action: 'set', value: next },
    ],
    copies,
    root === 'audio'
      ? {
          duration,
          edits: document.edits,
          ...(isExternalAudio(path)
            ? { audioStartExplicit: changes.some((c) => c.path[0] === 'timelineStart') }
            : {}),
        }
      : undefined,
    shape && remove && edit.onDependents === 'unlink' && typeof value['id'] === 'string'
      ? value['id']
      : undefined
  );
  if (targetOrder !== undefined) {
    if (!after.annotationEffects || typeof next['id'] !== 'string') throw Error('missing-item');
    after.annotationEffects = moveAnnotationLayer(after.annotationEffects, next['id'], targetOrder);
  }
  return {
    id,
    ...(copies &&
      root === 'text' &&
      path[1] === 'fragments' &&
      path.length === 3 && { cueCopies: copies }),
    operation: {
      ...metadata,
      target: 'advancedContent' as const,
      before: document.advancedContent,
      after,
    },
  };
}
