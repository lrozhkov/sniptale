import {
  hasSourceImageFilters,
  parseSourceImageFilterStack,
} from '../../../image-filters/contract';
import { gpuPreviewFilterSupport } from './gpu-preview-filter';
import { getCanvasPointsBounds } from '@sniptale/runtime-contracts/canvas-interactions';
import { rectCorners } from '../motion/math';
import {
  unionQuickEditRects,
  invertQuickEditProjection,
  multiplyQuickEditProjections,
  projectQuickEditPoint,
} from '../motion/spatial-geometry';
import type { GpuPreviewGroup, GpuPreviewLayer } from './gpu-preview-types';

type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
const full = (size: Size): Rect => ({ x: 0, y: 0, ...size });

/** Project an interior sprite directly only when none of its coverage can reach a clip edge. */
export function projectInteriorGpuLayer(
  layer: GpuPreviewLayer,
  outerInverse: GpuPreviewLayer['inverse'],
  clips: readonly NonNullable<GpuPreviewLayer['clip']>[]
): GpuPreviewLayer | null {
  if (layer.inverse[6] !== 0 || layer.inverse[7] !== 0) return null;
  const forward = invertQuickEditProjection(layer.inverse);
  if (!forward) return null;
  let left = -Infinity,
    top = -Infinity,
    right = Infinity,
    bottom = Infinity;
  for (const clip of clips) {
    if (clip.shape === 'ellipse') return null;
    const margin = clip.radius + 1;
    left = Math.max(left, clip.rect.x + margin);
    top = Math.max(top, clip.rect.y + margin);
    right = Math.min(right, clip.rect.x + clip.rect.width - margin);
    bottom = Math.min(bottom, clip.rect.y + clip.rect.height - margin);
  }
  const rect = layer.rect;
  for (const x of [rect.x, rect.x + rect.width]) {
    for (const y of [rect.y, rect.y + rect.height]) {
      const point = projectQuickEditPoint(forward, { x, y });
      if (!point || !(point.x >= left && point.x <= right && point.y >= top && point.y <= bottom))
        return null;
    }
  }
  return { ...layer, inverse: multiplyQuickEditProjections(layer.inverse, outerInverse) };
}

function union(rects: readonly Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, width: 0, height: 0 };
  return unionQuickEditRects(rects);
}

function padded(rect: Rect, logical: Size, output: Size): Rect {
  const dx = (2 * logical.width) / output.width;
  const dy = (2 * logical.height) / output.height;
  const x = Math.max(0, rect.x - dx);
  const y = Math.max(0, rect.y - dy);
  return {
    x,
    y,
    width: Math.max(0, Math.min(logical.width, rect.x + rect.width + dx) - x),
    height: Math.max(0, Math.min(logical.height, rect.y + rect.height + dy) - y),
  };
}

const FLOAT_EPSILON = 2 ** -23;

function filteredSupport(layer: GpuPreviewLayer, output: Size, logical: Size, source: Size) {
  if (
    ![source.width, source.height].every((value) => Number.isSafeInteger(value) && value > 0) ||
    ![
      layer.rect.width,
      layer.rect.height,
      output.width,
      output.height,
      logical.width,
      logical.height,
    ].every((value) => Number.isFinite(value) && value > 0)
  )
    return null;
  const m = layer.inverse.map(Math.fround);
  const width = Math.fround(logical.width),
    height = Math.fround(logical.height);
  const dx = width / output.width,
    dy = height / output.height;
  const scaleX = source.width / Math.fround(layer.rect.width);
  const scaleY = source.height / Math.fround(layer.rect.height);
  let denominator = Infinity;
  const magnitude = [0, 0, 0],
    errors = [0, 0, 0];
  for (const x of [0, width + dx])
    for (const y of [0, height + dy]) {
      for (let row = 0; row < 3; row++) {
        const a = m[row * 3]!,
          b = m[row * 3 + 1]!,
          c = m[row * 3 + 2]!;
        const value = a * x + b * y + c;
        magnitude[row] = Math.max(magnitude[row]!, Math.abs(value));
        // Covers Float32 coordinate scaling, dot products, and division before subtraction.
        errors[row] = Math.max(
          errors[row]!,
          32 * FLOAT_EPSILON * (Math.abs(a * x) + Math.abs(b * y) + Math.abs(c))
        );
        if (row === 2) denominator = Math.min(denominator, value);
      }
    }
  denominator -= errors[2]!;
  if (!(denominator > 1e-6)) return null;
  const coordinateError = (row: number) => {
    const bound = (magnitude[row]! + errors[row]!) / denominator;
    return (errors[row]! + bound * errors[2]!) / denominator + 8 * FLOAT_EPSILON * bound;
  };
  const error = 2 * Math.hypot(coordinateError(0) * scaleX, coordinateError(1) * scaleY);
  let horizontal = 0,
    vertical = 0;
  for (const x of [0, width])
    for (const y of [0, height]) {
      // Finite differences of a homography: the changed-axis terms cancel exactly.
      const hx = (m[0]! * m[8]! - m[2]! * m[6]! + (m[0]! * m[7]! - m[1]! * m[6]!) * y) * dx;
      const hy = (m[3]! * m[8]! - m[5]! * m[6]! + (m[3]! * m[7]! - m[4]! * m[6]!) * y) * dx;
      const vx = (m[1]! * m[8]! - m[2]! * m[7]! + (m[1]! * m[6]! - m[0]! * m[7]!) * x) * dy;
      const vy = (m[4]! * m[8]! - m[5]! * m[7]! + (m[4]! * m[6]! - m[3]! * m[7]!) * x) * dy;
      horizontal = Math.max(horizontal, Math.hypot(hx * scaleX, hy * scaleY));
      vertical = Math.max(vertical, Math.hypot(vx * scaleX, vy * scaleY));
    }
  const footprint = Math.max(horizontal, vertical) / (denominator * denominator) + error;
  // layerValues supplies these weights directly; an enabled flag is not a shader uniform.
  const focus =
    layer.depth?.frame.focus
      .slice(0, 2)
      .reduce(
        (sum, item) => sum + Math.max(0, Math.fround(item.settings.strength * item.weight)),
        0
      ) ?? 0;
  const radius =
    Math.max(Math.fround(layer.blur ?? 0), (focus * 24 * width) / 1920) * Math.max(scaleX, scaleY);
  const maximum = Math.max(footprint, radius) * (1 + 32 * FLOAT_EPSILON);
  if (!Number.isFinite(maximum)) return null;
  return gpuPreviewFilterSupport(source, Math.log2(Math.max(1, maximum)));
}

/** One encode owns conservative draw bounds; masks and unsafe projections retain full coverage. */
export function createGpuPreviewDrawBounds() {
  const groups = new WeakMap<GpuPreviewGroup, Rect>();
  const unknownFilters = new WeakMap<GpuPreviewGroup, boolean>();
  const hasUnknownFilter = (group: GpuPreviewGroup): boolean => {
    let value = unknownFilters.get(group);
    if (value === undefined) {
      value = group.layers.some(
        (child) =>
          !!child.imageFilters ||
          ('kind' in child.source &&
            child.source.kind === 'group' &&
            hasUnknownFilter(child.source))
      );
      unknownFilters.set(group, value);
    }
    return value;
  };
  const bounds = (layer: GpuPreviewLayer, logical: Size, output: Size): Rect => {
    // Destination-in must also clear destination pixels outside the source footprint.
    if (layer.blend === 'mask' || layer.lens || layer.cssFilter) return full(logical);
    const filtered = !!layer.depth || (layer.blur ?? 0) > 0;
    const group = 'kind' in layer.source && layer.source.kind === 'group' ? layer.source : null;
    const support =
      filtered && group && !layer.imageFilters && !hasUnknownFilter(group)
        ? filteredSupport(layer, output, logical, group.output)
        : null;
    if (filtered && !support) return full(logical);
    let rect = layer.rect;
    if (group) {
      if (layer.orientation && (layer.orientation.rotation !== 0 || layer.orientation.flip))
        return full(logical);
      let content = groups.get(group);
      if (!content) {
        // These operations can remove or recolor destination pixels but cannot create alpha.
        content = group.composition
          ? full(group.logical)
          : union(
              group.layers
                .filter(
                  (child) =>
                    child.blend !== 'mask' && child.blend !== 'erase' && child.blend !== 'atop'
                )
                .map((child) => bounds(child, group.logical, group.output))
            );
        groups.set(group, content);
      }
      if (content.width === 0 || content.height === 0) return { x: 0, y: 0, width: 0, height: 0 };
      if (support) {
        const dx = (support.x * group.logical.width) / group.output.width;
        const dy = (support.y * group.logical.height) / group.output.height;
        const x = Math.max(0, content.x - dx),
          y = Math.max(0, content.y - dy);
        content = {
          x,
          y,
          width: Math.max(0, Math.min(group.logical.width, content.x + content.width + dx) - x),
          height: Math.max(0, Math.min(group.logical.height, content.y + content.height + dy) - y),
        };
      }
      rect = {
        x: rect.x + (content.x * rect.width) / group.logical.width,
        y: rect.y + (content.y * rect.height) / group.logical.height,
        width: (content.width * rect.width) / group.logical.width,
        height: (content.height * rect.height) / group.logical.height,
      };
    }
    const forward = invertQuickEditProjection(layer.inverse);
    if (!forward) return full(logical);
    if (
      filtered &&
      rectCorners(rect).some(
        (point) => forward[6] * point.x + forward[7] * point.y + forward[8] <= 1e-6
      )
    )
      return full(logical);
    const corners = rectCorners(rect).map((point) => projectQuickEditPoint(forward, point));
    if (corners.some((point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)))
      return full(logical);
    const points = corners.map((point) => point!);
    return padded(getCanvasPointsBounds(points), logical, output);
  };
  return (
    layer: GpuPreviewLayer,
    output: Size,
    logical: Size,
    destination?: readonly [number, number, number, number]
  ): [number, number, number, number] => {
    // A cleared pass has no destination outside the conservative prior paint bounds.
    if (layer.blend === 'mask' && destination) return [...destination];
    const rect = bounds(layer, logical, output);
    const x = Math.min(
      output.width,
      Math.max(0, Math.floor((rect.x * output.width) / logical.width))
    );
    const y = Math.min(
      output.height,
      Math.max(0, Math.floor((rect.y * output.height) / logical.height))
    );
    const right = Math.min(
      output.width,
      Math.ceil(((rect.x + rect.width) * output.width) / logical.width)
    );
    const bottom = Math.min(
      output.height,
      Math.ceil(((rect.y + rect.height) * output.height) / logical.height)
    );
    return [x, y, Math.max(0, right - x), Math.max(0, bottom - y)];
  };
}

const KNOWN_OPAQUE_VIDEO_FORMATS = new Set(['NV12', 'I420', 'I422', 'I444', 'RGBX', 'BGRX']);

/**
 * Returns a strictly interior integer output-pixel rectangle [x, y, width, height]
 * where a direct VideoFrame layer is provably opaque (alpha === 1.0, source-over blend)
 * under Float32 shader evaluation, or null if any condition is uncertain.
 */
export function conservativeOpaqueLayerRect(
  layer: GpuPreviewLayer,
  output: Size,
  logical: Size
): [number, number, number, number] | null {
  if (typeof VideoFrame === 'undefined' || !(layer.source instanceof VideoFrame)) return null;
  if (!KNOWN_OPAQUE_VIDEO_FORMATS.has(layer.source.format ?? '')) return null;
  const sourceWidth = layer.source.displayWidth;
  const sourceHeight = layer.source.displayHeight;
  if (
    !Number.isSafeInteger(sourceWidth) ||
    sourceWidth <= 0 ||
    !Number.isSafeInteger(sourceHeight) ||
    sourceHeight <= 0 ||
    !Number.isSafeInteger(output.width) ||
    output.width <= 0 ||
    !Number.isSafeInteger(output.height) ||
    output.height <= 0 ||
    !Number.isFinite(logical.width) ||
    logical.width <= 0 ||
    !Number.isFinite(logical.height) ||
    logical.height <= 0
  )
    return null;
  if (
    (layer.blend ?? 'over') !== 'over' ||
    (layer.opacity ?? 1) !== 1 ||
    layer.alphaMask ||
    layer.operationClip ||
    layer.tint ||
    layer.cssFilter ||
    (layer.blur ?? 0) !== 0 ||
    layer.depth ||
    layer.lens ||
    layer.border ||
    layer.backgroundWave ||
    (layer.orientation && (layer.orientation.rotation !== 0 || layer.orientation.flip)) ||
    (layer.imageFilters &&
      (!parseSourceImageFilterStack(layer.imageFilters.stack) ||
        hasSourceImageFilters(layer.imageFilters.stack)))
  )
    return null;
  const rect = layer.rect;
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  )
    return null;
  const m = layer.inverse;
  if (m.length !== 9 || !m.every(Number.isFinite)) return null;
  // Require pure positive axis-aligned scale + translate (no rotation, shear, reflection, or perspective).
  if (m[1] !== 0 || m[3] !== 0 || m[6] !== 0 || m[7] !== 0) return null;
  const m0 = Math.fround(m[0]);
  const m2 = Math.fround(m[2]);
  const m4 = Math.fround(m[4]);
  const m5 = Math.fround(m[5]);
  const m8 = Math.fround(m[8]);
  if (!(m0 > 0 && m4 > 0 && m8 > 0)) return null;
  const logicalW = Math.fround(logical.width);
  const logicalH = Math.fround(logical.height);
  const ax = (m0 / m8) * (logicalW / output.width);
  const ay = (m4 / m8) * (logicalH / output.height);
  const bx = m2 / m8;
  const by = m5 / m8;
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || !(ax > 0 && ay > 0)) return null;
  if (!Number.isFinite(bx) || !Number.isFinite(by)) return null;

  const clip = layer.clip;
  if (clip) {
    if (
      (clip.shape !== undefined && clip.shape !== 'hard-rect') ||
      !Number.isFinite(clip.radius) ||
      clip.radius < 0 ||
      (clip.shape === 'hard-rect' && clip.radius !== 0) ||
      !Number.isFinite(clip.rect.x) ||
      !Number.isFinite(clip.rect.y) ||
      !Number.isFinite(clip.rect.width) ||
      !Number.isFinite(clip.rect.height) ||
      clip.rect.width <= 0 ||
      clip.rect.height <= 0
    )
      return null;
  }

  // Float32 rounding error bound covering sourcePoint(), rect UV, and clip SDF evaluation.
  const magX = (Math.abs(m0 * logicalW) + Math.abs(m2)) / m8;
  const magY = (Math.abs(m4 * logicalH) + Math.abs(m5)) / m8;
  const epsX =
    64 *
    FLOAT_EPSILON *
    (magX +
      Math.abs(rect.x) +
      rect.width +
      (clip ? Math.abs(clip.rect.x) + clip.rect.width : 0) +
      1);
  const epsY =
    64 *
    FLOAT_EPSILON *
    (magY +
      Math.abs(rect.y) +
      rect.height +
      (clip ? Math.abs(clip.rect.y) + clip.rect.height : 0) +
      1);
  if (!Number.isFinite(epsX) || !Number.isFinite(epsY)) return null;

  // Keep sampling strictly inside [0.5/size, 1 - 0.5/size] plus 1 output pixel and Float32 error.
  const rectInsetX = ax + (0.5 * rect.width) / sourceWidth + epsX;
  const rectInsetY = ay + (0.5 * rect.height) / sourceHeight + epsY;
  const rx0 = rect.x + rectInsetX;
  const ry0 = rect.y + rectInsetY;
  const rx1 = rect.x + rect.width - rectInsetX;
  const ry1 = rect.y + rect.height - rectInsetY;
  if (!(rx1 > rx0 && ry1 > ry0)) return null;

  const toPixelRect = (
    lx0: number,
    ly0: number,
    lx1: number,
    ly1: number
  ): [number, number, number, number] | null => {
    if (!(lx1 > lx0 && ly1 > ly0)) return null;
    const x = Math.max(0, Math.ceil((lx0 - bx) / ax - 0.5));
    const y = Math.max(0, Math.ceil((ly0 - by) / ay - 0.5));
    const right = Math.min(output.width, Math.floor((lx1 - bx) / ax + 0.5));
    const bottom = Math.min(output.height, Math.floor((ly1 - by) / ay + 0.5));
    if (right <= x || bottom <= y) return null;
    return [x, y, right - x, bottom - y];
  };

  if (!clip) return toPixelRect(rx0, ry0, rx1, ry1);

  const cr = clip.rect;
  if (clip.shape === 'hard-rect' || clip.radius === 0) {
    const clipInsetX = Math.max(ax, 0.0001) + epsX;
    const clipInsetY = Math.max(ay, 0.0001) + epsY;
    return toPixelRect(
      Math.max(rx0, cr.x + clipInsetX),
      Math.max(ry0, cr.y + clipInsetY),
      Math.min(rx1, cr.x + cr.width - clipInsetX),
      Math.min(ry1, cr.y + cr.height - clipInsetY)
    );
  }

  // Rounded-rect clip: evaluate both inscribed axis-aligned cores (horizontal & vertical)
  // with SDF distance <= -d and orthogonal delta <= -eps, then pick the larger pixel-area core.
  const r = Math.min(clip.radius, Math.min(cr.width, cr.height) * 0.5);
  const eps = Math.max(epsX, epsY);
  const d = Math.max(ax + ay, 0.0001) + eps;
  const cornerInset = Math.max(d, r + eps);

  const horizontal = toPixelRect(
    Math.max(rx0, cr.x + d),
    Math.max(ry0, cr.y + cornerInset),
    Math.min(rx1, cr.x + cr.width - d),
    Math.min(ry1, cr.y + cr.height - cornerInset)
  );
  const vertical = toPixelRect(
    Math.max(rx0, cr.x + cornerInset),
    Math.max(ry0, cr.y + d),
    Math.min(rx1, cr.x + cr.width - cornerInset),
    Math.min(ry1, cr.y + cr.height - d)
  );
  if (!horizontal) return vertical;
  if (!vertical) return horizontal;
  return horizontal[2] * horizontal[3] >= vertical[2] * vertical[3] ? horizontal : vertical;
}

/**
 * Subtracts a provably opaque pixel rectangle from a layer's scissor rectangle,
 * returning 0..4 disjoint non-empty scissor strips whose union plus the occluded
 * intersection equals the original scissor. Falls back to [scissor] when overlap
 * is empty or splitting into multiple strips saves less than 10% of the scissor area.
 */
export function subtractOpaqueRect(
  scissor: readonly [number, number, number, number],
  occluder: readonly [number, number, number, number] | null
): [number, number, number, number][] {
  const [sx, sy, sw, sh] = scissor;
  if (!occluder || sw <= 0 || sh <= 0) return [[sx, sy, sw, sh]];
  const [ox, oy, ow, oh] = occluder;
  if (ow <= 0 || oh <= 0) return [[sx, sy, sw, sh]];
  const ix0 = Math.max(sx, ox);
  const iy0 = Math.max(sy, oy);
  const ix1 = Math.min(sx + sw, ox + ow);
  const iy1 = Math.min(sy + sh, oy + oh);
  if (ix1 <= ix0 || iy1 <= iy0) return [[sx, sy, sw, sh]];
  const culledArea = (ix1 - ix0) * (iy1 - iy0);
  const scissorArea = sw * sh;
  if (culledArea >= scissorArea) return [];
  const strips: [number, number, number, number][] = [];
  if (iy0 > sy) strips.push([sx, sy, sw, iy0 - sy]);
  if (iy1 < sy + sh) strips.push([sx, iy1, sw, sy + sh - iy1]);
  if (ix0 > sx) strips.push([sx, iy0, ix0 - sx, iy1 - iy0]);
  if (ix1 < sx + sw) strips.push([ix1, iy0, sx + sw - ix1, iy1 - iy0]);
  if (strips.length > 1 && culledArea * 10 < scissorArea) return [[sx, sy, sw, sh]];
  return strips;
}

/**
 * Computes, for each expensive backgroundWave layer index in a single render pass,
 * the largest conservative opaque pixel rectangle guaranteed to overwrite it later
 * in the same pass with no unsupported intervening mask/blend/clipping operation.
 * Non-wave layers remain un-culled to avoid adding draw-call overhead to cheap draws.
 */
export function computePassOccluders(
  layers: readonly GpuPreviewLayer[],
  output: Size,
  logical: Size,
  hasCompiledImageFilters?: (layer: GpuPreviewLayer) => boolean
): ([number, number, number, number] | null)[] {
  const result = new Array<[number, number, number, number] | null>(layers.length).fill(null);
  if (layers.length <= 1) return result;
  let active: [number, number, number, number] | null = null;
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]!;
    const blend = layer.blend ?? 'over';
    const isUnsupportedBarrier = blend !== 'over' || !!layer.operationClip || !!layer.alphaMask;
    if (active && !isUnsupportedBarrier && layer.backgroundWave) {
      result[i] = active;
    }
    if (isUnsupportedBarrier) {
      active = null;
      continue;
    }
    const opaque = hasCompiledImageFilters?.(layer)
      ? null
      : conservativeOpaqueLayerRect(layer, output, logical);
    if (opaque && (!active || opaque[2] * opaque[3] > active[2] * active[3])) {
      active = opaque;
    }
  }
  return result;
}
