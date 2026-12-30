import {
  assertRasterSize,
  assertSelectionMask,
  assertSourcePoint,
  type PixelBounds,
  type RasterSourceGeometry,
  type SelectionMask,
  type SourcePoint,
} from './contracts';
import {
  assertRasterPixelData,
  composeRasterRegion,
  paintRasterColorPixel,
  type RasterPixelData,
} from './pixels';

/** Disposable stroke projection. Pixels contain the packed dirty source window. */
export interface RasterBrushPreview {
  readonly planes: RasterPixelData;
  readonly coverage: Uint8Array;
  /** Bounds of all changed pixels in this stroke, including earlier updates. */
  readonly strokeBounds: PixelBounds | null;
  /** Bounds of pixels changed since the preceding add or finish call. */
  readonly dirtyBounds: PixelBounds | null;
  readonly pixels: Uint8ClampedArray | null;
}

/** Document-pixel diameter and independent hardness. Accepted input planes remain immutable. */
type RasterBrushOptions = {
  readonly planes: RasterPixelData;
  readonly geometry: RasterSourceGeometry;
  readonly diameter: number;
  readonly hardness: number;
  readonly selection?: SelectionMask;
} & (
  | { readonly mode: 'erase' | 'restore' }
  | {
      readonly mode: 'paint';
      readonly color: readonly [number, number, number, number];
    }
);

/** One synchronous gesture. Finish seals the final segment before its caller can commit. */
export interface RasterBrushStroke {
  add(point: SourcePoint): RasterBrushPreview;
  finish(point?: SourcePoint): RasterBrushPreview;
  cancel(): void;
}

function contains(bounds: PixelBounds, x: number, y: number): boolean {
  return (
    x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height
  );
}

type BrushPath = Pick<RasterBrushOptions, 'geometry' | 'diameter' | 'hardness' | 'selection'>;

function validateBrushPath({ geometry, diameter, hardness, selection }: BrushPath) {
  const count = assertRasterSize(geometry);
  if (!Number.isFinite(diameter) || diameter <= 0 || diameter > 32768)
    throw new RangeError('Brush diameter must be positive and bounded');
  if (!Number.isFinite(hardness) || hardness < 0 || hardness > 1)
    throw new RangeError('Brush hardness must be between zero and one');
  assertSelectionMask(selection ?? null, count);
  return count;
}

function validateBrushOptions(options: RasterBrushOptions): number {
  const { planes, geometry, mode } = options;
  assertRasterPixelData(planes);
  if (geometry.width !== planes.width || geometry.height !== planes.height)
    throw new RangeError('Brush geometry must match the source');
  if (mode !== 'erase' && mode !== 'restore' && mode !== 'paint')
    throw new TypeError('Invalid brush mode');
  const paint = options.mode === 'paint' ? options.color : null;
  if (
    paint &&
    (paint.length !== 4 ||
      paint.some((value) => !Number.isInteger(value) || value < 0 || value > 255))
  )
    throw new RangeError('Brush color must contain integer byte channels');
  return validateBrushPath(options);
}

function prepareBrushGeometry(geometry: RasterSourceGeometry, diameter: number) {
  const [a, b, c, d, e, f] = geometry.sourceToScene;
  const determinant = a * d - b * c;
  if (
    !geometry.sourceToScene.every(Number.isFinite) ||
    !Number.isFinite(determinant) ||
    determinant === 0
  )
    throw new RangeError('Brush transform must be finite and invertible');
  const radius = diameter / 2;
  const pixelEdge = 0.5 * Math.max(Math.hypot(a, b), Math.hypot(c, d));
  const extentX = ((radius + pixelEdge) * Math.hypot(d, c)) / Math.abs(determinant);
  const extentY = ((radius + pixelEdge) * Math.hypot(b, a)) / Math.abs(determinant);
  const toSource = (point: SourcePoint): SourcePoint => ({
    x: (d * point.x - c * point.y) / determinant,
    y: (a * point.y - b * point.x) / determinant,
  });
  let limits =
    geometry.sourceClip ??
    (!geometry.periodic ? { x: 0, y: 0, width: geometry.width, height: geometry.height } : null);
  if (!limits && geometry.sceneClip) {
    const clip = geometry.sceneClip;
    const corners = [
      { x: clip.x - e, y: clip.y - f },
      { x: clip.x + clip.width - e, y: clip.y - f },
      { x: clip.x - e, y: clip.y + clip.height - f },
      { x: clip.x + clip.width - e, y: clip.y + clip.height - f },
    ].map(toSource);
    const x = Math.min(...corners.map((point) => point.x)),
      y = Math.min(...corners.map((point) => point.y));
    limits = {
      x,
      y,
      width: Math.max(...corners.map((point) => point.x)) - x,
      height: Math.max(...corners.map((point) => point.y)) - y,
    };
  }
  return { radius, pixelEdge, extentX, extentY, limits };
}

function prepareBrushDistance(geometry: RasterSourceGeometry, from: SourcePoint, to: SourcePoint) {
  const [a, b, c, d] = geometry.sourceToScene;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const sceneX = a * dx + c * dy;
  const sceneY = b * dx + d * dy;
  const length = Math.hypot(sceneX, sceneY);
  const unitX = length === 0 ? 0 : sceneX / length;
  const unitY = length === 0 ? 0 : sceneY / length;
  const forwardX = a * unitX + b * unitY;
  const forwardY = c * unitX + d * unitY;
  const distanceToStroke = (x: number, y: number) => {
    const rx = x - from.x;
    const ry = y - from.y;
    const px = a * rx + c * ry;
    const py = b * rx + d * ry;
    const along = Math.max(0, Math.min(length, px * unitX + py * unitY));
    return Math.sqrt((px - along * unitX) ** 2 + (py - along * unitY) ** 2);
  };
  return { distanceToStroke, forwardX, forwardY };
}

function brushPixelStrength(
  options: BrushPath,
  metric: ReturnType<typeof prepareBrushGeometry>,
  distance: number,
  x: number,
  y: number
): number {
  const { geometry, hardness } = options;
  const [a, b, c, d, e, f] = geometry.sourceToScene;
  const { radius, pixelEdge } = metric;
  const edge = Math.min(1, Math.max(0, (radius + pixelEdge - distance) / (2 * pixelEdge)));
  if (edge === 0) return 0;
  const softness = radius * (1 - hardness);
  const t = softness > 0 ? Math.min(1, Math.max(0, (radius - distance) / softness)) : 1;
  const strength = Math.round(255 * edge * t * t * (3 - 2 * t));
  if (strength === 0) return 0;
  if (geometry.sourceClip && !contains(geometry.sourceClip, x + 0.5, y + 0.5)) return 0;
  if (
    geometry.sceneClip &&
    !contains(
      geometry.sceneClip,
      a * (x + 0.5) + c * (y + 0.5) + e,
      b * (x + 0.5) + d * (y + 0.5) + f
    )
  )
    return 0;
  return strength;
}

function applyBrushCoverage(
  options: RasterBrushOptions,
  draft: RasterPixelData,
  index: number,
  strength: number
): void {
  const { planes, mode } = options;
  const { color, visibility, key } = draft;
  const paint = options.mode === 'paint' ? options.color : null;
  const fraction = strength / 255;
  if (paint) {
    paintRasterColorPixel(planes, index, color, paint, fraction);
    if (visibility) visibility[index] = 255;
    if (key) key[index * 4 + 3] = 0;
  } else if (visibility) {
    const old = planes.visibility?.[index] ?? 255;
    visibility[index] = Math.round(
      mode === 'restore' ? old + (255 - old) * fraction : old * (1 - fraction)
    );
    if (mode === 'restore' && key !== null && planes.key !== null)
      key[index * 4 + 3] = Math.round(planes.key[index * 4 + 3]! * (1 - fraction));
  }
}

function prepareBrushScanlines(
  metric: ReturnType<typeof prepareBrushGeometry>,
  from: SourcePoint,
  to: SourcePoint,
  forwardX: number,
  forwardY: number
) {
  const { extentX, extentY, limits } = metric;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const firstY = Math.max(
    Math.floor(Math.min(from.y, to.y) - extentY),
    limits ? Math.floor(limits.y) : -Infinity
  );
  const lastY = Math.min(
    Math.ceil(Math.max(from.y, to.y) + extentY),
    limits ? Math.ceil(limits.y + limits.height) - 1 : Infinity
  );

  function columnsAt(y: number) {
    // Restrict each scanline to the part of the swept circle that can reach it.
    // A long diagonal must not scan its entire bounding rectangle.
    const centerY = y + 0.5;
    const rowStart = dy === 0 ? 0 : (centerY - extentY - from.y) / dy;
    const rowEnd = dy === 0 ? 1 : (centerY + extentY - from.y) / dy;
    const start = Math.max(0, Math.min(rowStart, rowEnd));
    const end = Math.min(1, Math.max(rowStart, rowEnd));
    if (start > end) return null;
    const startX = from.x + start * dx;
    const endX = from.x + end * dx;
    let x0 = Math.max(
      Math.floor(Math.min(startX, endX) - extentX),
      limits ? Math.floor(limits.x) : -Infinity
    );
    let x1 = Math.min(
      Math.ceil(Math.max(startX, endX) + extentX),
      limits ? Math.ceil(limits.x + limits.width) - 1 : Infinity
    );
    // Behind the segment start, the nearest point is the cap already drawn by the previous sample.
    const rowForward = (centerY - from.y) * forwardY;
    if (forwardX > 0) x0 = Math.max(x0, Math.floor(from.x - rowForward / forwardX));
    if (forwardX < 0) x1 = Math.min(x1, Math.ceil(from.x - rowForward / forwardX));
    if (forwardX === 0 && rowForward < 0) return null;
    return { firstX: x0, lastX: x1 };
  }

  return { firstY, lastY, columnsAt };
}

function sweepRasterBrush(
  options: BrushPath,
  apply: (index: number, strength: number, px: number, py: number) => boolean,
  coverage: Uint8Array,
  metric: ReturnType<typeof prepareBrushGeometry>,
  from: SourcePoint,
  to: SourcePoint
): PixelBounds | null {
  const { geometry } = options;
  const selection = options.selection ?? null;
  const { distanceToStroke, forwardX, forwardY } = prepareBrushDistance(geometry, from, to);
  const { firstY, lastY, columnsAt } = prepareBrushScanlines(metric, from, to, forwardX, forwardY);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;

  for (let y = firstY; y <= lastY; y++) {
    const columns = columnsAt(y);
    if (!columns) continue;
    const py = geometry.periodic
      ? geometry.crop.y +
        ((((y - geometry.crop.y) % geometry.crop.height) + geometry.crop.height) %
          geometry.crop.height)
      : y;
    if (py < 0 || py >= geometry.height) continue;
    for (let x = columns.firstX; x <= columns.lastX; x++) {
      const px = geometry.periodic
        ? geometry.crop.x +
          ((((x - geometry.crop.x) % geometry.crop.width) + geometry.crop.width) %
            geometry.crop.width)
        : x;
      if (px < 0 || px >= geometry.width) continue;
      const index = py * geometry.width + px;
      if (coverage[index] === 255 || (selection !== null && !selection[index])) continue;
      if (!contains(geometry.crop, px + 0.5, py + 0.5)) continue;
      const strength = brushPixelStrength(
        options,
        metric,
        distanceToStroke(x + 0.5, y + 0.5),
        x,
        y
      );
      if (strength <= coverage[index]!) continue;
      // Each pixel derives from accepted planes and cumulative coverage, never from a prior preview.
      coverage[index] = strength;
      if (!apply(index, strength, px, py)) continue;
      left = Math.min(left, px);
      top = Math.min(top, py);
      right = Math.max(right, px + 1);
      bottom = Math.max(bottom, py + 1);
    }
  }
  return Number.isFinite(left)
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
}

/** Use the same circular footprint and cumulative strength on a single coverage channel. */
export function createMaskBrushPath(
  options: BrushPath,
  apply: (index: number, strength: number, x: number, y: number) => boolean
) {
  const coverage = new Uint8Array(validateBrushPath(options));
  const metric = prepareBrushGeometry(options.geometry, options.diameter);
  let last: SourcePoint | null = null;
  return (point: SourcePoint) => {
    assertSourcePoint(point);
    if (last?.x === point.x && last.y === point.y) return null;
    const dirty = sweepRasterBrush(options, apply, coverage, metric, last ?? point, point);
    last = point;
    return dirty;
  };
}

/** Sweeps a document-space circle between samples and publishes the latest cap immediately. */
export function createRasterBrushStroke(options: RasterBrushOptions): RasterBrushStroke {
  const count = validateBrushOptions(options);
  const { planes, geometry, diameter, mode } = options;
  const coverage = new Uint8Array(count);
  const visibility =
    planes.visibility?.slice() ?? (mode === 'paint' ? null : new Uint8Array(count).fill(255));
  const key = mode === 'restore' || mode === 'paint' ? (planes.key?.slice() ?? null) : planes.key;
  const color = mode === 'paint' ? planes.color.slice() : planes.color;
  const draft = { ...planes, color, visibility, key };
  const metric = prepareBrushGeometry(geometry, diameter);
  let last: SourcePoint | null = null;
  let strokeBounds: PixelBounds | null = null;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  let closed = false;

  function append(point: SourcePoint): void {
    assertSourcePoint(point);
    if (last?.x === point.x && last.y === point.y) return;
    if (options.mode === 'paint' && options.color[3] === 0) return;
    const changed = sweepRasterBrush(
      options,
      (index, strength) => {
        applyBrushCoverage(options, draft, index, strength);
        return true;
      },
      coverage,
      metric,
      last ?? point,
      point
    );
    last = { ...point };
    if (!changed) return;
    left = Math.min(left, changed.x);
    top = Math.min(top, changed.y);
    right = Math.max(right, changed.x + changed.width);
    bottom = Math.max(bottom, changed.y + changed.height);
  }

  function preview(): RasterBrushPreview {
    const changed = Number.isFinite(left)
      ? { x: left, y: top, width: right - left, height: bottom - top }
      : null;
    if (changed) {
      const x = Math.min(strokeBounds?.x ?? left, left),
        y = Math.min(strokeBounds?.y ?? top, top);
      const r = Math.max(strokeBounds ? strokeBounds.x + strokeBounds.width : right, right);
      const b = Math.max(strokeBounds ? strokeBounds.y + strokeBounds.height : bottom, bottom);
      strokeBounds = { x, y, width: r - x, height: b - y };
    }
    left = top = Infinity;
    right = bottom = -Infinity;
    return {
      planes: strokeBounds ? draft : planes,
      coverage,
      strokeBounds: strokeBounds ? { ...strokeBounds } : null,
      dirtyBounds: changed,
      pixels: changed ? composeRasterRegion(draft, changed) : null,
    };
  }

  return {
    add(point) {
      if (closed) throw new Error('Brush stroke is closed');
      append(point);
      return preview();
    },
    finish(point) {
      if (closed) throw new Error('Brush stroke is closed');
      if (point) append(point);
      closed = true;
      return preview();
    },
    cancel() {
      closed = true;
    },
  };
}
