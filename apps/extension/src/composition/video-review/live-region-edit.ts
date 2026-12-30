import { useSyncExternalStore } from 'react';
import { fitQuickEditSourceCrop } from '../../features/video/review/advanced/canvas';
import type {
  QuickEditCanvasSize,
  QuickEditRect,
} from '../../features/video/review/advanced/types';
import { liveValues, liveSourceLimits } from '../../features/video/project/motion/live-region';
import {
  editRectangleKeys,
  type RectangleEdits,
} from '../../features/video/review/annotation-effects/shape';
import {
  editablePropertyKey,
  MAX_PROPERTY_KEYS,
} from '../../features/video/project/motion/property-keys';
import type { ReviewShapeClip } from '../../features/video/review/annotation-effects/types';
import {
  rectangleProperties,
  localRectanglePose,
  sampleLocalRectangle,
  validRectangleOuterTransform,
  type RectangleValues,
} from '../../features/video/project/motion/rectangle';

const initial = { id: '', place: false, free: false };
export function createLiveTool() {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    update(id: string, patch: Partial<Omit<typeof initial, 'id'>>) {
      const next = { ...(state.id === id ? state : initial), id, ...patch };
      if (state.id === id && next.free === state.free && next.place === state.place) return;
      state = next;
      for (const fn of listeners) fn();
    },
  };
}
const idle = () => () => {};
const empty = () => initial;
export function useLiveTool(
  tool: ReturnType<typeof createLiveTool> | undefined,
  id: string | undefined
) {
  const state = useSyncExternalStore(tool?.subscribe ?? idle, tool?.read ?? empty);
  return state.id === id ? state : initial;
}
const whole = { left: 0, top: 0, right: 1, bottom: 1 };
export type LiveLayout = { limits: typeof whole; aspect: number };
export function liveLayout(
  source: { width?: number | undefined; height?: number | undefined },
  canvas?: QuickEditCanvasSize,
  sourceCrop?: QuickEditRect
) {
  if (!source.width || !source.height || !canvas) return { limits: whole, aspect: 1 };
  const size = { width: source.width, height: source.height };
  const aspect = (size.width * canvas.height) / (size.height * canvas.width);
  const limits = sourceCrop
    ? liveSourceLimits(size, sourceCrop)
    : canvas.crop
      ? liveSourceLimits(size, fitQuickEditSourceCrop(size, canvas, canvas.crop))
      : whole;
  return { limits, aspect };
}
export function liveSample(frame: RectangleValues): QuickEditRect {
  return {
    x: frame.sourceX!,
    y: frame.sourceY!,
    width: frame.sourceWidth!,
    height: frame.sourceHeight!,
  };
}
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export function constrainSample(area: QuickEditRect, { limits: b }: LiveLayout) {
  const min = rectangleProperties.sourceWidth.min;
  const w = b.right - b.left,
    h = b.bottom - b.top;
  if (w < min || h < min) return null;
  const width = clamp(area.width, min, w),
    height = clamp(area.height, min, h);
  // A translation must preserve the exact extent, even when high - origin rounds down.
  function origin(value: number, low: number, high: number, extent: number) {
    const position = clamp(value, low, high - extent);
    return position + extent <= high ? position : Math.max(low, position - Number.EPSILON);
  }
  const x = origin(area.x, b.left, b.right, width),
    y = origin(area.y, b.top, b.bottom, height);
  if (x + width > b.right || y + height > b.bottom) return null;
  return { x, y, width, height };
}
export function fitLiveBox(box: QuickEditRect, ratio: number, width = box.width) {
  const rule = rectangleProperties.width;
  if (ratio < rule.min / rule.max || ratio > rule.max / rule.min)
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  const w = clamp(
    width,
    Math.max(rule.min, rule.min * ratio),
    Math.min(rule.max, rule.max * ratio)
  );
  const h = clamp(w / ratio, rule.min, rule.max);
  const axis = rectangleProperties.x;
  return {
    width: w,
    height: h,
    x: clamp(box.x + (box.width - w) / 2, axis.min, axis.max),
    y: clamp(box.y + (box.height - h) / 2, axis.min, axis.max),
  };
}

export function startLiveArea(clip: ReviewShapeClip, layout: LiveLayout) {
  const b = layout.limits;
  const sample = constrainSample(
    {
      x: b.left + (b.right - b.left) * clip.sourceX!,
      y: b.top + (b.bottom - b.top) * clip.sourceY!,
      width: (b.right - b.left) * clip.sourceWidth!,
      height: (b.bottom - b.top) * clip.sourceHeight!,
    },
    layout
  );
  if (!sample) return null;
  const ratio = (layout.aspect * sample.width) / sample.height;
  const box = fitLiveBox({ ...clip, y: (1 - clip.height) / 2 }, ratio, Math.min(0.8, 0.8 * ratio));
  return {
    ...clip,
    ...box,
    y: Math.min(0.1, (1 - box.height) / 2),
    sourceX: sample.x,
    sourceY: sample.y,
    sourceWidth: sample.width,
    sourceHeight: sample.height,
  };
}

const fields = {
  x: 'sourceX',
  y: 'sourceY',
  width: 'sourceWidth',
  height: 'sourceHeight',
} as const;
type LiveAxis = keyof typeof fields;
export const liveAxes = Object.keys(fields) as LiveAxis[];
export function liveAxis(name: string) {
  return liveAxes.find((axis) => axis === name || fields[axis] === name);
}

/** Apply coupled changes through the authored curves. Never rewrite a neighbour to move the box. */
export function applyLiveArea(
  clip: ReviewShapeClip,
  at: number,
  area: QuickEditRect,
  source: boolean,
  layout: LiveLayout,
  locked: boolean,
  space: 'displayed' | 'local' = 'displayed'
) {
  const frame = sampleLocalRectangle(clip, clip, at);
  const sample = source ? constrainSample(area, layout) : liveSample(frame);
  if (!sample) return clip;
  const resized = sample.width !== frame.sourceWidth || sample.height !== frame.sourceHeight;
  const box = source
    ? locked && resized && !clip.fullFrame
      ? fitLiveBox(frame, (layout.aspect * sample.width) / sample.height)
      : null
    : space === 'displayed' && clip.outer
      ? localRectanglePose({ ...frame, ...area }, clip.outer)
      : area;
  const edits: RectangleEdits = [];
  let next = clip;
  for (const axis of liveAxes) {
    for (const name of [axis, fields[axis]] as const) {
      const value = name === axis ? box?.[axis] : source ? sample[axis] : undefined;
      if (value === undefined || Math.abs(value - frame[name]!) < 1e-12) continue;
      if (!rectangleProperties[name].accepts(value)) return clip;
      const curve = clip.keys?.[name];
      if (!curve) {
        next = { ...next, [name]: value };
        continue;
      }
      const key = editablePropertyKey(curve, at);
      if (!key && curve.length >= MAX_PROPERTY_KEYS) return clip;
      edits.push({ property: name, at: key?.at ?? at, value });
    }
  }
  if (!liveValues(next)) return clip;
  if (!edits.length)
    return next.outer && !validRectangleOuterTransform(next.outer, next) ? clip : next;
  try {
    return editRectangleKeys(next, edits);
  } catch (error) {
    if (error instanceof Error && error.message === 'invalid-shape') return clip;
    throw error;
  }
}
