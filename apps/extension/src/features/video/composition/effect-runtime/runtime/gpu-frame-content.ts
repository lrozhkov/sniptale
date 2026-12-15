import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';

type Interval = readonly [start: number, end: number];
type ContentKey = (canonicalFrame: number) => number;
const unchanged: ContentKey = (frame) => frame;
const rootKeys = new Set([
  'w',
  'h',
  'fr',
  'ip',
  'op',
  'layers',
  'v',
  'ddd',
  'nm',
  'assets',
  'fonts',
  'slots',
]);
const layerKeys = new Set([
  'ty',
  'ind',
  'parent',
  'ddd',
  'sr',
  'ip',
  'op',
  'st',
  'bm',
  'ao',
  'ks',
  't',
  'shapes',
  'masksProperties',
  'nm',
  'hd',
]);
const shapeTypes = new Set(['gr', 'rc', 'el', 'sh', 'fl', 'st', 'tr']);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const keysWithin = (value: Record<string, unknown>, allowed: ReadonlySet<string>) =>
  Object.keys(value).every((key) => allowed.has(key));
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const vector = (value: unknown, min: number, max = min): value is number[] =>
  Array.isArray(value) && value.length >= min && value.length <= max && value.every(finite);

type MotionTrack = 'scalar' | 'vector' | 'mask';
const propertyKeys = new Set(['a', 'k', 'ix', 'sid']);
const keyframeKeys = new Set(['t', 's', 'e', 'h', 'i', 'o']);
const tangentKeys = new Set(['x', 'y']);
const pathKeys = new Set(['i', 'o', 'v', 'c']);
const maskKeys = new Set(['inv', 'mode', 'o', 'x', 'pt']);
const animatorKeys = new Set(['a', 's']);
const textStyleKeys = new Set(['o', 'fc']);
const textSelectorKeys = new Set(['t', 'r', 'b', 's', 'e', 'o', 'a', 'sh']);
const maxLayerDecorations = 32;

function maskPathKey(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length !== 1) return;
  const path: unknown = value[0];
  if (!record(path) || !keysWithin(path, pathKeys) || typeof path['c'] !== 'boolean') return;
  const { i, o, v, c } = path;
  if (!Array.isArray(v) || v.length < 1 || v.length > 64) return;
  const points = (list: unknown) =>
    Array.isArray(list) && list.length === v.length && list.every((point) => vector(point, 2));
  if (!points(i) || !points(o) || !points(v)) return;
  return JSON.stringify([i, o, v, c]);
}

function keyValue(value: unknown, track: MotionTrack): string | undefined {
  if (track === 'mask') return maskPathKey(value);
  const supported = track === 'scalar' ? vector(value, 1) : vector(value, 2, 3);
  return supported ? JSON.stringify(value) : undefined;
}

function staticProperty(value: unknown, accepts: (data: unknown) => boolean): boolean {
  return (
    record(value) && keysWithin(value, propertyKeys) && value['a'] === 0 && accepts(value['k'])
  );
}

function staticTextAnimator(value: unknown): boolean {
  if (!record(value) || !keysWithin(value, animatorKeys)) return false;
  const { a, s } = value;
  return (
    record(a) &&
    keysWithin(a, textStyleKeys) &&
    Object.entries(a).every(([key, property]) =>
      staticProperty(property, key === 'o' ? finite : (data) => vector(data, 3))
    ) &&
    record(s) &&
    keysWithin(s, textSelectorKeys) &&
    s['t'] === 0 &&
    s['r'] === 1 &&
    s['b'] === 1 &&
    s['sh'] === 1 &&
    staticProperty(s['s'], (data) => data === 0) &&
    staticProperty(s['e'], (data) => data === 100) &&
    staticProperty(s['o'], (data) => data === 0) &&
    staticProperty(s['a'], (data) => data === 100)
  );
}

function supportsMask(value: unknown): boolean {
  return (
    record(value) &&
    keysWithin(value, maskKeys) &&
    value['inv'] === false &&
    value['mode'] === 'a' &&
    staticProperty(value['o'], finite) &&
    staticProperty(value['x'], finite) &&
    record(value['pt']) &&
    value['pt']['a'] === 1
  );
}

function supportedLayerMasks(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) && value.length <= maxLayerDecorations && value.every(supportsMask))
  );
}

type TimelineKey = { time: number; start: string; end?: string; hold: boolean };

function supportedTimingCurve(tangent: unknown): boolean {
  return (
    tangent === undefined ||
    (record(tangent) &&
      keysWithin(tangent, tangentKeys) &&
      [tangent['x'], tangent['y']].every((axis) => finite(axis) || vector(axis, 1, 3)))
  );
}

function readTimelineKey(key: unknown, track: MotionTrack): TimelineKey | null {
  if (!record(key) || !keysWithin(key, keyframeKeys)) return null;
  const { t, h, i, o, s, e } = key;
  if (!finite(t) || !Number.isInteger(t) || (h !== undefined && h !== 0 && h !== 1)) return null;
  if (!supportedTimingCurve(i) || !supportedTimingCurve(o)) return null;
  const start = keyValue(s, track);
  const end = e === undefined ? undefined : keyValue(e, track);
  if (start === undefined || (e !== undefined && end === undefined)) return null;
  return { time: t, start, ...(end === undefined ? {} : { end }), hold: h === 1 };
}

function constantSpans(value: Record<string, unknown>, track: MotionTrack, end: number) {
  if (!keysWithin(value, propertyKeys) || !Array.isArray(value['k'])) return null;
  if (value['k'].length < 2 || value['k'].length > 256) return null;
  const frames: TimelineKey[] = [];
  for (const raw of value['k']) {
    const key = readTimelineKey(raw, track);
    const previous = frames.at(-1);
    if (!key || (previous && previous.time >= key.time)) return null;
    frames.push(key);
  }
  const spans: Interval[] = [];
  for (let index = 0; index + 1 < frames.length; index++) {
    const current = frames[index]!;
    const next = frames[index + 1]!;
    if (
      (current.end === undefined || current.end === current.start) &&
      (current.hold || current.start === next.start)
    )
      spans.push([current.time, next.time]);
  }
  const terminal = frames.at(-1)!;
  const previous = frames.at(-2)!;
  // A mask's final authored path stays in use through the animation out-point.
  if (
    track === 'mask' &&
    terminal.time < end &&
    (previous.end === undefined || previous.end === terminal.start)
  )
    spans.push([terminal.time, end]);
  return spans;
}

function intersect(left: readonly Interval[], right: readonly Interval[]): Interval[] {
  const result: Interval[] = [];
  let a = 0,
    b = 0;
  while (a < left.length && b < right.length) {
    const l = left[a]!,
      r = right[b]!;
    const start = Math.max(l[0], r[0]),
      end = Math.min(l[1], r[1]);
    if (start < end) result.push([start, end]);
    if (l[1] <= r[1]) a++;
    else b++;
  }
  return result;
}

function staticLayers(animation: AnimationTemplate['animation']): boolean {
  if (animation.layers.length > 128) return false;
  const parents = new Map<number, number | undefined>();
  for (const layer of animation.layers) {
    if (
      !record(layer) ||
      !keysWithin(layer, layerKeys) ||
      typeof layer['ty'] !== 'number' ||
      ![3, 4, 5].includes(layer['ty']) ||
      !Number.isInteger(layer['ind']) ||
      typeof layer['ind'] !== 'number' ||
      parents.has(layer['ind']) ||
      (layer['parent'] !== undefined &&
        (typeof layer['parent'] !== 'number' || !Number.isInteger(layer['parent']))) ||
      (layer['ddd'] !== undefined && layer['ddd'] !== 0) ||
      (layer['sr'] !== undefined && layer['sr'] !== 1) ||
      (layer['st'] !== undefined && layer['st'] !== 0) ||
      (layer['ao'] !== undefined && layer['ao'] !== 0) ||
      layer['ip'] !== 0 ||
      typeof layer['op'] !== 'number' ||
      layer['op'] < animation.op ||
      !supportedLayerMasks(layer['masksProperties'])
    )
      return false;
    parents.set(layer['ind'], layer['parent']);
  }
  for (const id of parents.keys()) {
    const seen = new Set<number>([id]);
    let parent = parents.get(id);
    while (parent !== undefined) {
      if (seen.has(parent) || !parents.has(parent)) return false;
      seen.add(parent);
      parent = parents.get(parent);
    }
  }
  return true;
}

/** Derive cache identity only; unsupported timelines retain their actual canonical frame. */
export function createEffectRuntimeGpuContentKey(document: AnimationTemplate): ContentKey {
  // The renderer generates additional animated keys for arrow motion.
  if (document.objectLayout?.arrow?.motion) return unchanged;
  const animation = document.animation;
  if (
    !keysWithin(animation, rootKeys) ||
    animation.ip !== 0 ||
    !Number.isInteger(animation.op) ||
    (animation['ddd'] !== undefined && animation['ddd'] !== 0) ||
    (animation['assets'] !== undefined &&
      (!Array.isArray(animation['assets']) || animation['assets'].length !== 0)) ||
    document.resources.some((resource) => !resource.mimeType.startsWith('font/')) ||
    !staticLayers(animation)
  )
    return unchanged;
  const pending: { value: unknown; key: string }[] = [{ value: animation, key: '' }];
  let budget = 4096;
  let keyframeBudget = 512;
  let holds: Interval[] | undefined;
  while (pending.length) {
    const { value, key } = pending.pop()!;
    if (--budget < 0) return unchanged;
    if (Array.isArray(value)) {
      if (value.length + pending.length > budget) return unchanged;
      for (const child of value) pending.push({ value: child, key });
      continue;
    }
    if (!record(value)) continue;
    if (typeof value['ty'] === 'string' && !shapeTypes.has(value['ty'])) return unchanged;
    if (
      key === 't' &&
      Array.isArray(value['a']) &&
      (value['a'].length > maxLayerDecorations || !value['a'].every(staticTextAnimator))
    )
      return unchanged;
    if (value['a'] === 1) {
      const track =
        key === 'o'
          ? 'scalar'
          : key === 'p' || key === 's'
            ? 'vector'
            : key === 'pt'
              ? 'mask'
              : null;
      if (!track || !Array.isArray(value['k'])) return unchanged;
      keyframeBudget -= value['k'].length;
      if (keyframeBudget < 0) return unchanged;
      const intervals = constantSpans(value, track, animation.op);
      if (!intervals) return unchanged;
      holds = holds ? intersect(holds, intervals) : intervals;
      if (!holds.length) return unchanged;
      continue;
    }
    // Static text documents use keyframe-shaped data without animated interpolation.
    const keys = value['k'];
    if (Array.isArray(keys) && keys.some((item) => record(item) && 't' in item)) {
      if (
        keys.length !== 1 ||
        !record(keys[0]) ||
        keys[0]['t'] !== 0 ||
        !record(keys[0]['s']) ||
        typeof keys[0]['s']['t'] !== 'string' ||
        !keysWithin(keys[0], new Set(['t', 's'])) ||
        (value['a'] !== undefined && value['a'] !== 0)
      )
        return unchanged;
    }
    const entries = Object.entries(value);
    if (entries.length + pending.length > budget) return unchanged;
    for (const [childKey, child] of entries) pending.push({ value: child, key: childKey });
  }
  if (!holds?.length) return unchanged;
  const intervals = holds;
  return (frame) => {
    for (const [start, end] of intervals) if (frame >= start && frame < end) return start;
    return frame;
  };
}

/** In a plain shape animation, no pixels exist outside the union of layer lifetimes. */
export function shapeFrameCoverage(document: AnimationTemplate) {
  const { animation } = document;
  if (
    document.controls.length ||
    document.bindings.length ||
    document.resources.length ||
    document.objectLayout ||
    !keysWithin(animation, rootKeys) ||
    animation.ip !== 0 ||
    !Number.isInteger(animation.op) ||
    animation.op > 2 ** 24 ||
    (animation['ddd'] !== undefined && animation['ddd'] !== 0) ||
    (animation['assets'] !== undefined &&
      (!Array.isArray(animation['assets']) || animation['assets'].length)) ||
    animation.layers.length === 0 ||
    animation.layers.length > 128
  )
    return;
  const spans: [number, number][] = [];
  for (const layer of animation.layers) {
    if (
      !record(layer) ||
      !keysWithin(layer, layerKeys) ||
      layer['ty'] !== 4 ||
      layer['st'] !== 0 ||
      layer['sr'] !== 1 ||
      (layer['ddd'] !== undefined && layer['ddd'] !== 0)
    )
      return;
    const start = layer['ip'],
      end = layer['op'];
    if (
      !finite(start) ||
      !finite(end) ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end > animation.op ||
      end <= start ||
      (start === 0 && end === animation.op)
    )
      return;
    spans.push([start, end]);
  }
  spans.sort(([a], [b]) => a - b);
  const merged: [number, number][] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && last[1] >= span[0]) last[1] = Math.max(last[1], span[1]);
    else merged.push(span);
  }
  return (frame: number) => merged.some(([start, end]) => frame >= start && frame < end);
}
