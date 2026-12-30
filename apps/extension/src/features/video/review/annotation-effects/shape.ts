import { readSpeedRamps, type RampFormat } from '../speed-ramp-storage';
import { graphicLayerStyleSchema } from './layer-style';
import {
  copyGraphicGroups,
  extendSplitGraphicGroups,
  graphicCopyMembers,
  remapCopiedGraphic,
} from './graphic-groups';
import { MAX_TOTAL_TEXT_ANCHOR_SPANS, prepareReviewAnnotationAppend } from './types';
import {
  isGraphicKind,
  isConnector,
  connectorWidth,
  privacyBlurRadius,
  privacyBox,
} from '@sniptale/runtime-contracts/video/rectangle';
import { nearestBeat, canSnapKey } from '../../audio/rhythm';
import { liveValues, acceptsLiveMotion } from '../../project/motion/live-region';
import type { EditingOperation } from '@sniptale/runtime-contracts/video/editing';
import type { PropertyKey } from '../../project/motion/property-keys';
import type { ReviewAnnotationEffects, ReviewShapeClip, ReviewAnnotationTextClip } from './types';
import { isRecord, isBoundedNumber } from '../../project/validation/primitives';
import { isPropertyKeyId, slicePropertyKeys } from '../../project/motion/property-keys';
import {
  isRectangleProperty,
  parseRectangleKeys,
  rectangleProperties,
  sampleRectangle,
  setRectanglePoint,
  validRectangleOuterTransform,
} from '../../project/motion/rectangle';
import {
  anchorReviewVisualBounded,
  VISUAL_EDGE_TOLERANCE,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  type ReviewVisualPlacement,
  isCanonicalReviewVisualAnchor,
  parseReviewVisualAnchor,
  resultAtVisualPhase,
  splitReviewVisualAnchor,
} from '../visual-anchor';
import type { ReviewTimeSegment } from '../time-segment';
import {
  projectAnchoredAnnotationSlices,
  projectReviewAnnotationTextClip,
  resolveReviewAnnotationTextTime,
} from './timing';

export function createReviewRectangle(
  start: number,
  end: number,
  order: number,
  live = false
): ReviewShapeClip {
  const values = rectangleProperties;
  return {
    id: crypto.randomUUID(),
    enabled: true,
    kind: 'rectangle',
    order,
    start,
    end,
    fullFrame: false,
    x: values.x.initial,
    y: values.y.initial,
    width: values.width.initial,
    height: values.height.initial,
    fill: values.fill.initial,
    opacity: values.opacity.initial,
    radius: values.radius.initial,
    rotation: values.rotation.initial,
    ...(live
      ? {
          sourceX: values.sourceX.initial,
          sourceY: values.sourceY.initial,
          sourceWidth: values.sourceWidth.initial,
          sourceHeight: values.sourceHeight.initial,
          shadow: values.shadow.initial,
          x: 0.1,
          y: 0.1,
          width: 0.8,
          height: (0.8 * 0.2) / 0.7,
          radius: 8,
        }
      : {}),
  };
}

export function createReviewPrivacy(
  start: number,
  end: number,
  order: number,
  mode: 'blur' | 'cover'
): ReviewShapeClip {
  return {
    ...createReviewRectangle(start, end, order),
    privacy: { mode, blurRadius: privacyBlurRadius.initial },
    ...privacyBox,
  };
}

const placement = new Set([
  'privacy',
  'layerStyle',
  'id',
  'enabled',
  'kind',
  'start',
  'end',
  'order',
  'visualAnchor',
  'binding',
  'graphicTrack',
  'fullFrame',
  'strokeWidth',
  'headSize',
  'outer',
  'keys',
]);

export function switchReviewShape(
  clip: ReviewShapeClip,
  kind: ReviewShapeClip['kind']
): ReviewShapeClip {
  if (clip.privacy || clip.kind === kind || clip.fullFrame || clip.sourceX !== undefined)
    return clip;
  const { strokeWidth, headSize: _, ...base } = clip;
  return {
    ...base,
    kind,
    ...(isConnector(kind) ? { strokeWidth: strokeWidth ?? connectorWidth.initial } : {}),
  };
}

export function parseReviewShape(raw: unknown, format?: RampFormat): ReviewShapeClip | null {
  if (
    !isRecord(raw) ||
    Object.keys(raw).some((key) => !placement.has(key) && !isRectangleProperty(key))
  )
    return null;
  const {
    id,
    start,
    end,
    order,
    enabled,
    fullFrame,
    kind,
    strokeWidth,
    headSize,
    outer,
    x,
    y,
    width,
    height,
    rotation,
    radius,
    opacity,
    fill,
  } = raw;
  if (
    !isGraphicKind(kind) ||
    !isPropertyKeyId(id) ||
    ['__proto__', 'prototype', 'constructor'].includes(id) ||
    !isBoundedNumber(start, 0, 86400) ||
    !isBoundedNumber(end, 0, 86400) ||
    end <= start ||
    !isBoundedNumber(order, 0, Number.MAX_SAFE_INTEGER) ||
    !Number.isSafeInteger(order) ||
    typeof enabled !== 'boolean' ||
    typeof fullFrame !== 'boolean'
  )
    return null;
  const live = liveValues(raw);
  if (live === null || !acceptsLiveMotion(!!live, raw['keys'])) return null;
  if (kind !== 'rectangle' && (live || fullFrame)) return null;
  if (
    headSize !== undefined &&
    (kind !== 'arrow' || !isBoundedNumber(headSize, Number.MIN_VALUE, 320))
  )
    return null;
  if (
    isConnector(kind)
      ? !isBoundedNumber(strokeWidth, connectorWidth.min, connectorWidth.max)
      : strokeWidth !== undefined
  )
    return null;
  const rules = rectangleProperties;
  if (
    !rules.x.accepts(x) ||
    !rules.y.accepts(y) ||
    !rules.width.accepts(width) ||
    !rules.height.accepts(height) ||
    !rules.rotation.accepts(rotation) ||
    !rules.opacity.accepts(opacity) ||
    !rules.fill.accepts(fill) ||
    !rules.radius.accepts(radius)
  )
    return null;
  const graphicTrack = raw['graphicTrack'];
  if (
    graphicTrack !== undefined &&
    graphicTrack !== null &&
    (!isPropertyKeyId(graphicTrack) ||
      ['__proto__', 'prototype', 'constructor'].includes(graphicTrack))
  )
    return null;
  const binding = raw['binding'];
  if (binding !== undefined && binding !== 'recording' && binding !== 'timeline') return null;
  if (binding === 'timeline' && raw['visualAnchor'] !== undefined) return null;
  const visualAnchor = parseReviewVisualAnchor(raw['visualAnchor'], end - start, { format });
  if (visualAnchor === null || (visualAnchor && !isCanonicalReviewVisualAnchor(visualAnchor)))
    return null;
  const keys = raw['keys'] === undefined ? undefined : parseRectangleKeys(raw['keys'], end - start);
  if (keys === null) return null;
  const style = graphicLayerStyleSchema.safeParse(raw['layerStyle']);
  if (
    !style.success ||
    style.data?.mask?.sourceId === raw['id'] ||
    style.data?.combine?.sourceId === raw['id'] ||
    (style.data?.combine && (live || (kind !== 'rectangle' && kind !== 'ellipse')))
  )
    return null;
  const privacy = raw['privacy'];
  let region: ReviewShapeClip['privacy'];
  if (privacy !== undefined) {
    if (
      !isRecord(privacy) ||
      Object.keys(privacy).some((key) => key !== 'mode' && key !== 'blurRadius') ||
      (privacy['mode'] !== 'blur' && privacy['mode'] !== 'cover') ||
      !isBoundedNumber(privacy['blurRadius'], privacyBlurRadius.min, privacyBlurRadius.max) ||
      !Number.isInteger(privacy['blurRadius']) ||
      kind !== 'rectangle' ||
      live ||
      fullFrame ||
      graphicTrack === null ||
      raw['layerStyle'] !== undefined ||
      opacity !== 1 ||
      radius !== 0 ||
      !/ff$/i.test(fill) ||
      Object.keys(keys ?? {}).some(
        (key) => !['x', 'y', 'width', 'height', 'rotation'].includes(key)
      )
    )
      return null;
    region = { mode: privacy['mode'], blurRadius: privacy['blurRadius'] };
  }
  const clip: ReviewShapeClip = {
    ...(region ? { privacy: region } : {}),
    ...(style.data ? { layerStyle: style.data } : {}),
    kind,
    ...(typeof strokeWidth === 'number' ? { strokeWidth } : {}),
    ...(headSize !== undefined ? { headSize } : {}),
    id,
    start,
    end,
    order,
    enabled,
    fullFrame,
    x,
    y,
    width,
    height,
    rotation,
    radius,
    opacity,
    fill,
    ...live,
    ...(graphicTrack !== undefined ? { graphicTrack } : {}),
    ...(binding ? { binding } : {}),
    ...(visualAnchor ? { visualAnchor } : {}),
    ...(keys ? { keys } : {}),
  };
  if (outer !== undefined) {
    if (!validRectangleOuterTransform(outer, clip)) return null;
    clip.outer = { ...outer };
  }
  return clip;
}

export function reviewShapeAt(
  clip: ReviewShapeClip,
  time: number,
  segments?: readonly ReviewTimeSegment[]
) {
  if (!clip.enabled) return null;
  const clock = resolveReviewAnnotationTextTime(clip, time, segments);
  return clock ? sampleRectangle(clip, clip, clock.elapsed) : null;
}

export type RectangleEdits = NonNullable<
  Extract<EditingOperation, { type: 'shape.create' }>['keys']
>;

// The same decimal endpoint can round differently after subtracting the clip start.
function localKeyTime(clip: ReviewShapeClip, at: number) {
  const duration = clip.end - clip.start;
  return Math.abs(at - duration) <= Number.EPSILON * Math.max(1, clip.end) * 2 ? duration : at;
}

function trimmedKeys(clip: ReviewShapeClip, start: number, end: number) {
  const keys: NonNullable<ReviewShapeClip['keys']> = {};
  for (const name of Object.keys(clip.keys ?? {})) {
    if (!isRectangleProperty(name)) continue;
    const curve = clip.keys?.[name];
    if (!curve) continue;
    if (name === 'fill')
      keys.fill = slicePropertyKeys(
        clip.keys!.fill!,
        start,
        end,
        rectangleProperties.fill,
        clip.start
      );
    else
      keys[name] = slicePropertyKeys(
        clip.keys![name]!,
        start,
        end,
        rectangleProperties[name],
        clip.start
      );
  }
  return keys;
}

type GraphicRange = Pick<ReviewAnnotationTextClip, 'start' | 'end' | 'binding' | 'visualAnchor'>;

/** Rebind at the displayed start. Preserve authored seconds so a cut cannot discard later keys. */
export function placeReviewGraphic(
  clip: GraphicRange,
  binding: unknown,
  segments: readonly ReviewTimeSegment[],
  edges: { start?: unknown; end?: unknown } = {}
): GraphicRange | null {
  if (binding !== 'timeline' && binding !== 'recording') return null;
  const slices = projectReviewAnnotationTextClip(clip, segments).slices;
  const start = 'start' in edges ? edges.start : slices[0]?.start;
  if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) return null;
  const end =
    'end' in edges
      ? edges.end
      : 'start' in edges
        ? slices.at(-1)?.end
        : start + (clip.end - clip.start);
  if (
    typeof end !== 'number' ||
    !Number.isFinite(end) ||
    end <= start ||
    end > (segments.at(-1)?.resultEnd ?? 0) + VISUAL_EDGE_TOLERANCE
  )
    return null;
  const next: GraphicRange = { start, end, binding };
  return binding === 'timeline'
    ? next
    : (anchorReviewVisualBounded(next, segments, MAX_REVIEW_VISUAL_ANCHOR_SPANS)?.item ?? null);
}

export function bindReviewGraphic<T extends GraphicRange>(
  clip: T,
  binding: 'timeline' | 'recording',
  segments: readonly ReviewTimeSegment[]
): T {
  if (binding === (clip.binding ?? 'recording')) return clip;
  const placed = placeReviewGraphic(clip, binding, segments);
  if (!placed) return clip;
  const next = { ...clip };
  delete next.visualAnchor;
  return movedRectangle(clip, Object.assign(next, placed));
}

// A move preserves authored keys. An inward trim retains the section of each curve.
export function movedRectangle<T>(before: unknown, after: T): T {
  if (!isRecord(before) || !isRecord(after) || !isRecord(after['keys'])) return after;
  const start = after['start'],
    end = after['end'],
    oldStart = before['start'],
    oldEnd = before['end'];
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    typeof oldStart !== 'number' ||
    typeof oldEnd !== 'number'
  )
    return after;
  const duration = end - start,
    original = oldEnd - oldStart;
  if (
    start >= oldStart &&
    end <= oldEnd &&
    duration > 0 &&
    duration < original &&
    !before['visualAnchor'] &&
    !after['visualAnchor'] &&
    JSON.stringify(before['keys']) === JSON.stringify(after['keys'])
  ) {
    const clip = parseReviewShape(before);
    if (clip?.keys) return { ...after, keys: trimmedKeys(clip, start, end) };
  }
  if (
    start === oldStart ||
    duration === original ||
    Math.abs(duration - original) > 2 * Number.EPSILON * Math.max(1, oldEnd, end)
  )
    return after;
  const keys = { ...after['keys'] };
  for (const [name, curve] of Object.entries(keys)) {
    if (!Array.isArray(curve)) continue;
    const last: unknown = curve.at(-1);
    if (isRecord(last) && last['at'] === original)
      keys[name] = [...(curve as unknown[]).slice(0, -1), { ...last, at: duration }];
  }
  return { ...after, keys };
}

export function editRectangleKeys(clip: ReviewShapeClip, edits: RectangleEdits, duplicate = false) {
  const keys: Record<string, PropertyKey<string | number>[]> = {};
  for (const [name, curve] of Object.entries(clip.keys ?? {})) {
    keys[name] = curve.map((key) => (duplicate ? { ...key, id: crypto.randomUUID() } : key));
  }
  const seen = new Set<string>();
  for (const { property, at: input, value, transition, speed } of edits) {
    const at = localKeyTime(clip, input);
    const slot = property + '@' + at;
    if (
      seen.has(slot) ||
      !isRectangleProperty(property) ||
      !rectangleProperties[property].accepts(value)
    )
      throw new Error('invalid-shape-key');
    seen.add(slot);
    const curve = (keys[property] ??= []);
    if (speed && transition) throw new Error('invalid-key-speed');
    setRectanglePoint(curve, at, value, transition, speed);
  }
  for (const curve of Object.values(keys)) curve.sort((a, b) => a.at - b.at);
  return checkedShape({ ...clip, ...(Object.keys(keys).length ? { keys } : {}) }, readSpeedRamps);
}

export function checkedShape(input: unknown, format?: RampFormat) {
  const result = parseReviewShape(input, format);
  if (!result) throw new Error('invalid-shape');
  return result;
}

export function rectangleBeat(
  clip: ReviewShapeClip,
  name: string,
  id: string,
  segments: readonly ReviewTimeSegment[],
  guides: Parameters<typeof nearestBeat>[0]
) {
  if (!isRectangleProperty(name) || !guides.length) return null;
  const keys = clip.keys?.[name];
  const index = keys?.findIndex((k) => k.id === id) ?? -1;
  const key = keys?.[index];
  if (!keys || !key) return null;
  for (const slice of projectReviewAnnotationTextClip(clip, segments).slices) {
    const time = resultAtVisualPhase(slice, key.at);
    if (time < slice.start || time >= slice.end) continue;
    const result = nearestBeat(guides, time);
    if (result === undefined || result >= (segments.at(-1)?.resultEnd ?? Infinity)) return null;
    const at = resolveReviewAnnotationTextTime(clip, result, segments)?.elapsed;
    return at !== undefined && canSnapKey(keys, index, clip.end - clip.start, at)
      ? { result, at }
      : null;
  }
  return null;
}

export function changeRectangleKey(
  clip: ReviewShapeClip,
  name: string,
  id: string,
  change: unknown,
  duplicate = false
) {
  if (!isRectangleProperty(name)) throw new Error('invalid-shape-key');
  const curve = clip.keys?.[name];
  const key = curve?.find((item) => item.id === id);
  if (!curve || !key) throw new Error('missing-item');
  const keys = { ...clip.keys };
  const remaining = curve.filter((item) => duplicate || item.id !== id);
  if (change === null && !remaining.length) {
    delete keys[name];
    const { keys: _, ...base } = clip;
    return checkedShape(
      {
        ...base,
        [name]: key.value,
        ...(Object.keys(keys).length ? { keys } : {}),
      },
      readSpeedRamps
    );
  }
  const next: unknown[] = [...remaining];
  if (change !== null) {
    if (!isRecord(change) || typeof change['at'] !== 'number') throw new Error('invalid-shape-key');
    const { easeWeights, ...fields } = change;
    next.push({
      ...fields,
      ...(easeWeights && change['transition'] === key.transition ? { easeWeights } : {}),
      at: localKeyTime(clip, change['at']),
    });
  }
  next.sort((a, b) => Number(isRecord(a) && a['at']) - Number(isRecord(b) && b['at']));
  return checkedShape({ ...clip, keys: { ...keys, [name]: next } }, readSpeedRamps);
}

function rectanglePiece(clip: ReviewShapeClip, start: number, end: number) {
  const part = { ...clip, start, end };
  if (clip.keys) part.keys = trimmedKeys(clip, start, end);
  return part;
}

function splitLinkedTitle(
  title: ReviewAnnotationTextClip,
  rightId: string,
  time: number,
  segments: readonly ReviewTimeSegment[]
): ReviewAnnotationTextClip[] {
  if (!title.parent) return [title];
  const { slices } = projectReviewAnnotationTextClip(title, segments);
  const next = slices.find((slice) => slice.end > time);
  if (!next) return [title];
  const right = remapCopiedGraphic(structuredClone(title), new Map([[title.parent.id, rightId]]));
  if (slices[0]!.start >= time) return [right];
  // A cut in a gap belongs to the first visible frame on the right.
  const spans =
    title.visualAnchor &&
    splitReviewVisualAnchor(title.visualAnchor, segments, Math.max(time, next.start));
  const cut = spans ? title.start + spans.elapsed : time;
  if (cut <= title.start || cut >= title.end || (spans && !spans.left.length))
    throw new Error('invalid-split');
  return [
    {
      ...title,
      end: cut,
      phaseOut: (title.phaseOut ?? 0) + (title.end - cut),
      ...(spans ? { visualAnchor: spans.left } : {}),
    },
    {
      ...right,
      id: crypto.randomUUID(),
      start: cut,
      phaseIn: (title.phaseIn ?? 0) + (cut - title.start),
      ...(spans ? { visualAnchor: spans.right } : {}),
    },
  ];
}

/** Split on the visible result clock, keeping both pieces between the same neighbouring layers. */
export function splitReviewRectangle(
  lane: ReviewAnnotationEffects | undefined,
  id: string,
  time: number,
  segments: readonly ReviewTimeSegment[]
) {
  const clip = lane?.shapeClips?.find((c) => c.id === id);
  if (!lane || !clip) throw new Error('missing-item');
  const clock = resolveReviewAnnotationTextTime(clip, time, segments);
  const limit = segments.at(-1)?.resultEnd ?? 0;
  if (!clock || time >= limit || clock.elapsed <= 0 || clock.elapsed >= clock.duration)
    throw new Error('invalid-split');
  const spans = clip.visualAnchor && splitReviewVisualAnchor(clip.visualAnchor, segments, time);
  const cut = spans ? clip.start + spans.elapsed : time;
  if (cut <= clip.start || cut >= clip.end) throw new Error('invalid-split');
  const left = rectanglePiece(clip, clip.start, cut);
  const right = rectanglePiece(clip, cut, clip.end);
  if (spans) {
    left.visualAnchor = spans.left;
    right.visualAnchor = spans.right;
    if (
      !spans.left.length ||
      !projectReviewAnnotationTextClip(left, segments).slices.length ||
      resolveReviewAnnotationTextTime(left, time, segments) ||
      !resolveReviewAnnotationTextTime(right, time, segments)
    )
      throw new Error('invalid-split');
  }
  right.id = crypto.randomUUID();
  // A boundary key borrowed from the other piece needs a fresh identity.
  const owner = new Map<string, boolean>();
  for (const curve of Object.values(clip.keys ?? {}))
    for (const key of curve) owner.set(key.id, key.at < clock.elapsed);
  for (const part of [left, right]) {
    for (const curve of Object.values(part.keys ?? {}))
      for (const key of curve)
        if (owner.get(key.id) !== (part === left)) key.id = crypto.randomUUID();
  }
  const pieces = new Map([[id, right.id]]);
  const textClips = lane.textClips?.flatMap((title) => {
    if (title.parent?.id !== id) return [title];
    const parts = splitLinkedTitle(title, right.id, time, segments);
    if (parts[1]) pieces.set(title.id, parts[1].id);
    return parts;
  });
  const shapeClips = lane.shapeClips!.flatMap((item) => (item.id === id ? [left, right] : [item]));
  // Each pair starts in the same slot. Stable order puts its right piece immediately after it.
  const layers = [...lane.instances, ...(textClips ?? []), ...shapeClips].sort(
    (a, b) => a.order - b.order
  );
  const orders = new Map(layers.map((item, index) => [item.id, index]));
  const reorder = <T extends { id: string; order: number }>(c: T): T => ({
    ...c,
    order: orders.get(c.id)!,
  });
  return {
    rightId: right.id,
    lane: {
      ...extendSplitGraphicGroups(lane, pieces),
      instances: lane.instances.map(reorder),
      ...(textClips ? { textClips: textClips.map(reorder) } : {}),
      shapeClips: shapeClips.map(reorder),
    },
  };
}

/** Move the visible slices together and keep each slice's original local animation clock. */
function groupPlacement(
  clip: ReviewVisualPlacement,
  origin: number,
  at: number,
  segments: readonly ReviewTimeSegment[],
  budget: number,
  nextLive: number
) {
  const limit = segments.at(-1)?.resultEnd ?? 0;
  function shift(time: number) {
    const result = at + (time - origin);
    // A translated decimal endpoint can miss a touching edge by a rounding unit.
    if (!Number.isFinite(result)) throw new Error('group-out-of-range');
    if (Math.abs(result - limit) <= VISUAL_EDGE_TOLERANCE) return limit;
    if (Math.abs(result - nextLive) <= VISUAL_EDGE_TOLERANCE) return nextLive;
    if (Math.abs(result) <= VISUAL_EDGE_TOLERANCE) return 0;
    if (result < 0 || result > limit) throw new Error('group-out-of-range');
    return result;
  }
  if (!clip.visualAnchor) return { start: shift(clip.start), end: shift(clip.end) };
  const slices = projectAnchoredAnnotationSlices(clip.visualAnchor, clip.start, segments);
  const first = slices[0];
  if (!first) throw new Error('inactive-group-member');
  const start = shift(first.start);
  const visualAnchor: NonNullable<ReviewVisualPlacement['visualAnchor']> = [];
  for (const slice of slices) {
    const range: ReviewVisualPlacement = { start: shift(slice.start), end: shift(slice.end) };
    const placed = anchorReviewVisualBounded(
      range,
      segments,
      Math.min(budget, MAX_REVIEW_VISUAL_ANCHOR_SPANS) - visualAnchor.length,
      { firstStart: start, nextStart: nextLive }
    );
    if (!placed?.item.visualAnchor) throw new Error('invalid-group-placement');
    for (const span of placed.item.visualAnchor) {
      // A single saved motion cannot approximate a composition of unlike curves.
      if (slice.motion || (span.ramp && slice.rate !== 1))
        throw new Error('invalid-group-placement');
      visualAnchor.push({
        ...span,
        offset: slice.offset + span.offset * slice.rate,
        rate: span.rate / slice.rate,
      });
    }
  }
  return { start, end: start + (clip.end - clip.start), visualAnchor };
}

/** A body drag translates every linked title. Resizing either edge keeps its authored timing. */
export function moveReviewGroup(
  lane: ReviewAnnotationEffects,
  before: ReviewShapeClip,
  after: ReviewShapeClip,
  segments: readonly ReviewTimeSegment[]
): ReviewAnnotationEffects {
  const startDelta = after.start - before.start;
  const endDelta = after.end - before.end;
  if (
    !startDelta ||
    Math.abs(startDelta - endDelta) > VISUAL_EDGE_TOLERANCE ||
    !lane.textClips?.some((title) => title.parent?.id === before.id)
  )
    return lane;
  const origin = projectReviewAnnotationTextClip(before, segments).slices[0]?.start;
  const at = projectReviewAnnotationTextClip(after, segments).slices[0]?.start;
  if (origin === undefined || at === undefined) throw new Error('inactive-group-member');
  let budget = MAX_TOTAL_TEXT_ANCHOR_SPANS;
  for (const clip of [...(lane.shapeClips ?? []), ...lane.textClips]) {
    if (!('parent' in clip && clip.parent?.id === before.id))
      budget -= clip.visualAnchor?.length ?? 0;
  }
  const textClips = lane.textClips.map((title) => {
    if (title.parent?.id !== before.id) return title;
    const placed = groupPlacement(title, origin, at, segments, budget, Infinity);
    budget -= placed.visualAnchor?.length ?? 0;
    return { ...title, ...placed };
  });
  return { ...lane, textClips };
}

/** Reserve child and key identities once before the first Alt-drag sample or duplicate command. */
export function prepareGraphicCopies(
  original: ReviewAnnotationEffects,
  copies: ReadonlyMap<string, string>,
  newId: () => string = () => crypto.randomUUID()
): ReviewAnnotationEffects | null {
  const links = new Map(copies);
  for (const id of graphicCopyMembers(original, [...copies.keys()]))
    if (!links.has(id)) links.set(id, newId());
  const { lane, order } = prepareReviewAnnotationAppend(original, links.size);
  const stack = [...lane.instances, ...(lane.shapeClips ?? []), ...(lane.textClips ?? [])]
    .filter((clip) => links.has(clip.id))
    .sort((a, b) => a.order - b.order);
  if (stack.length !== links.size || !stack.length) return null;
  const next = {
    ...lane,
    instances: [...lane.instances],
    shapeClips: [...(lane.shapeClips ?? [])],
    textClips: [...(lane.textClips ?? [])],
  };
  // A local duplicate can still follow an existing ungrouped parent or matte.
  // Never borrow a private dependency from a group or assume a clipboard destination has it.
  const grouped = new Set(lane.graphicGroups?.flatMap((group) => group.members));
  const available = new Set(lane.shapeClips?.map((shape) => shape.id));
  const resolved = (id: string, source: string | undefined) =>
    !source ||
    links.has(source) ||
    (!grouped.has(id) && !grouped.has(source) && available.has(source));
  for (const [index, clip] of stack.entries()) {
    const source = clip.layerStyle?.combine?.sourceId ?? clip.layerStyle?.mask?.sourceId;
    if (!resolved(clip.id, source)) return null;
    if ('text' in clip && !resolved(clip.id, clip.parent?.id)) return null;
    const copy = remapCopiedGraphic(structuredClone(clip), links);
    copy.id = links.get(clip.id)!;
    copy.order = order + index;
    if ('kind' in copy) next.shapeClips.push(editRectangleKeys(copy, [], true));
    else if ('text' in copy) next.textClips.push(copy);
    else next.instances.push(copy);
  }
  return copyGraphicGroups(next, original.graphicGroups, copies, newId);
}

export function copyReviewGroup(
  lane: ReviewAnnotationEffects,
  id: string,
  at: number,
  segments: readonly ReviewTimeSegment[],
  replacements: ReadonlyMap<string, string> = new Map()
) {
  const shape = lane.shapeClips?.find((c) => c.id === id);
  const titles = lane.textClips?.filter((c) => c.parent?.id === id);
  if (
    !shape ||
    !titles?.length ||
    [...replacements.keys()].some((key) => !titles.some((c) => c.id === key))
  )
    throw new Error('missing-group-member');
  const members = [shape, ...titles].sort((a, b) => a.order - b.order);
  const { lane: base, order } = prepareReviewAnnotationAppend(lane, members.length);
  const copyId = crypto.randomUUID();
  const first = projectReviewAnnotationTextClip(shape, segments).slices[0];
  if (!first) throw new Error('inactive-group-member');
  const origin = first.start;
  let nextLive = Infinity;
  if (shape.enabled && shape.sourceX !== undefined) {
    for (const other of lane.shapeClips ?? []) {
      if (!other.enabled || other.sourceX === undefined) continue;
      for (const part of projectReviewAnnotationTextClip(other, segments).slices) {
        if (part.end > at && part.end - at <= VISUAL_EDGE_TOLERANCE) at = part.end;
        if (part.end > at) nextLive = Math.min(nextLive, part.start);
      }
    }
  }
  let budget = MAX_TOTAL_TEXT_ANCHOR_SPANS;
  for (const item of [...(lane.shapeClips ?? []), ...(lane.textClips ?? [])])
    budget -= item.visualAnchor?.length ?? 0;
  function placement(clip: (typeof members)[number]) {
    const placed = groupPlacement(clip, origin, at, segments, budget, nextLive);
    budget -= placed.visualAnchor?.length ?? 0;
    return { ...placed, order: order + members.indexOf(clip) };
  }
  const root = { ...structuredClone(shape), ...placement(shape), id: copyId };
  const copy = editRectangleKeys(movedRectangle(shape, root), [], true);
  const last = projectReviewAnnotationTextClip(copy, segments).slices.at(-1);
  if (!last) throw new Error('invalid-group-placement');
  if (last.end > nextLive) throw new Error('group-live-overlap');
  const children = titles.map((title) => {
    const child = structuredClone(title);
    if (!child.parent) throw new Error('missing-group-member');
    child.parent.id = copyId;
    return {
      ...child,
      ...placement(title),
      id: crypto.randomUUID(),
      text: replacements.get(title.id) ?? title.text,
    };
  });
  const ids = new Map([[id, copyId]]);
  titles.forEach((title, index) => ids.set(title.id, children[index]!.id));
  return {
    copyId,
    lane: {
      ...copyGraphicGroups(base, lane.graphicGroups, ids, () => crypto.randomUUID()),
      shapeClips: [...(base.shapeClips ?? []), remapCopiedGraphic(copy, ids)],
      textClips: [
        ...(base.textClips ?? []),
        ...children.map((child) => remapCopiedGraphic(child, ids)),
      ],
    },
  };
}
