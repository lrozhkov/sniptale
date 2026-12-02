import type { PixelBounds, RasterSize } from './contracts';
import { assertRasterPixelData, type RasterPixelData } from './pixels';

const TILE_SIZE = 32;
const PLANES = ['color', 'visibility', 'key'] as const;
type Plane = (typeof PLANES)[number];
type PlaneBytes = Uint8ClampedArray | Uint8Array;
type OptionalPlane = Exclude<Plane, 'color'>;

type RasterTileChange = {
  bounds: PixelBounds;
  bytes: Partial<Record<Plane, Uint8Array>>;
};

/** XOR is its own inverse. Plane presence restores the exact implicit-mask representation. */
type RasterPixelChange = RasterSize & {
  tiles: readonly RasterTileChange[];
  byteLength: number;
  before: Readonly<Record<OptionalPlane, boolean>>;
  after: Readonly<Record<OptionalPlane, boolean>>;
};

function channels(plane: Plane): number {
  return plane === 'visibility' ? 1 : 4;
}

function implicitByte(plane: Plane): number {
  return plane === 'visibility' ? 255 : 0;
}

function planePresence(pixels: RasterPixelData): Record<OptionalPlane, boolean> {
  return { visibility: pixels.visibility !== null, key: pixels.key !== null };
}

/** Skip no-op strokes without allocating a history step on the publication path. */
export function hasRasterPixelChange(
  before: RasterPixelData,
  after: RasterPixelData,
  bounds: PixelBounds
): boolean {
  for (const plane of PLANES) {
    const previous = before[plane];
    const next = after[plane];
    if (previous === next) continue;
    const stride = channels(plane);
    const defaultValue = implicitByte(plane);
    const rowLength = bounds.width * stride;
    for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
      const start = (y * before.width + bounds.x) * stride;
      for (let i = start; i < start + rowLength; i++) {
        if ((previous?.[i] ?? defaultValue) !== (next?.[i] ?? defaultValue)) return true;
      }
    }
  }
  return false;
}

function xorTile(
  before: RasterPixelData,
  after: RasterPixelData,
  plane: Plane,
  tile: PixelBounds
): Uint8Array | undefined {
  const previous = before[plane];
  const next = after[plane];
  if (previous === next) return undefined;
  const stride = channels(plane);
  const rowLength = tile.width * stride;
  const offset = (tile.y * before.width + tile.x) * stride;
  const defaultValue = implicitByte(plane);
  let bytes: Uint8Array | undefined;
  for (let y = 0; y < tile.height; y++) {
    const row = offset + y * before.width * stride;
    for (let x = 0; x < rowLength; x++) {
      const xor = (previous?.[row + x] ?? defaultValue) ^ (next?.[row + x] ?? defaultValue);
      if (!xor) continue;
      bytes ??= new Uint8Array(rowLength * tile.height);
      bytes[y * rowLength + x] = xor;
    }
  }
  return bytes;
}

/** Captures the changed tiles inside the operation's source-pixel bounds. */
export function captureRasterPixelChange(
  before: RasterPixelData,
  after: RasterPixelData,
  bounds: PixelBounds
): RasterPixelChange | null {
  assertRasterPixelData(before);
  assertRasterPixelData(after);
  const { width, height } = before;
  if (width !== after.width || height !== after.height)
    throw new RangeError('Raster pixel history cannot change the image dimensions');
  const tiles: RasterTileChange[] = [];
  let byteLength = 0;
  const right = Math.min(width, bounds.x + bounds.width);
  const bottom = Math.min(height, bounds.y + bounds.height);
  for (
    let y = Math.max(0, Math.floor(bounds.y / TILE_SIZE) * TILE_SIZE);
    y < bottom;
    y += TILE_SIZE
  ) {
    for (
      let x = Math.max(0, Math.floor(bounds.x / TILE_SIZE) * TILE_SIZE);
      x < right;
      x += TILE_SIZE
    ) {
      const tile = {
        x,
        y,
        width: Math.min(width - x, TILE_SIZE),
        height: Math.min(height - y, TILE_SIZE),
      };
      const bytes: RasterTileChange['bytes'] = {};
      for (const plane of PLANES) {
        const changed = xorTile(before, after, plane, tile);
        if (changed) {
          bytes[plane] = changed;
          byteLength += changed.byteLength;
        }
      }
      if (Object.keys(bytes).length) tiles.push({ bounds: tile, bytes });
    }
  }
  return tiles.length
    ? {
        width,
        height,
        tiles,
        byteLength,
        before: planePresence(before),
        after: planePresence(after),
      }
    : null;
}

function replayPlane<T extends PlaneBytes>(
  pixels: RasterPixelData,
  change: RasterPixelChange,
  plane: Plane,
  source: T | null,
  newPlane: () => T
): T {
  if (source && !change.tiles.some(({ bytes }) => bytes[plane])) return source;
  const result = newPlane();
  if (source) result.set(source);
  const stride = channels(plane);
  for (const { bounds, bytes } of change.tiles) {
    const tile = bytes[plane];
    if (!tile) continue;
    const rowLength = bounds.width * stride;
    const start = (bounds.y * pixels.width + bounds.x) * stride;
    for (let y = 0; y < bounds.height; y++) {
      const row = start + y * pixels.width * stride;
      for (let x = 0; x < rowLength; x++)
        result[row + x] = result[row + x]! ^ tile[y * rowLength + x]!;
    }
  }
  return result;
}

/** Replays an admitted in-memory step without modifying the current raster's planes. */
export function replayRasterPixelChange(
  pixels: RasterPixelData,
  change: RasterPixelChange,
  direction: 'undo' | 'redo'
): RasterPixelData {
  assertRasterPixelData(pixels);
  if (pixels.width !== change.width || pixels.height !== change.height)
    throw new RangeError('Raster pixel history belongs to a different image size');
  const presence = direction === 'undo' ? change.before : change.after;
  const count = pixels.width * pixels.height;
  return {
    width: pixels.width,
    height: pixels.height,
    color: replayPlane(
      pixels,
      change,
      'color',
      pixels.color,
      () => new Uint8ClampedArray(count * 4)
    ),
    visibility: presence.visibility
      ? replayPlane(pixels, change, 'visibility', pixels.visibility, () =>
          new Uint8Array(count).fill(255)
        )
      : null,
    key: presence.key
      ? replayPlane(pixels, change, 'key', pixels.key, () => new Uint8ClampedArray(count * 4))
      : null,
  };
}

/** A bounded timeline for one source raster. The root advances when old steps are evicted. */
export function createRasterPixelHistory(
  initial: RasterPixelData,
  limits: { maxBytes: number; maxActions: number }
) {
  const steps: RasterPixelChange[] = [];
  let baseline = initial;
  let current = initial;
  let index = 0;
  let retainedBytes = 0;
  return {
    current: () => current,
    getState: () => ({ index, size: steps.length + 1, retainedBytes }),
    capture: () => ({ baseline, steps: [...steps], index, current }),
    push(next: RasterPixelData, bounds: PixelBounds) {
      const change = captureRasterPixelChange(current, next, bounds);
      if (!change) return false;
      for (const step of steps.splice(index)) retainedBytes -= step.byteLength;
      steps.push(change);
      retainedBytes += change.byteLength;
      current = next;
      index++;
      while (retainedBytes > limits.maxBytes || steps.length > limits.maxActions) {
        const oldest = steps.shift()!;
        baseline = steps.length ? replayRasterPixelChange(baseline, oldest, 'redo') : current;
        retainedBytes -= oldest.byteLength;
        index--;
      }
      return true;
    },
    seek(nextIndex: number) {
      if (!Number.isInteger(nextIndex) || nextIndex < 0 || nextIndex > steps.length) return false;
      if (nextIndex === index) return true;
      const direction = nextIndex < index ? 'undo' : 'redo';
      const offset = direction === 'undo' ? -1 : 0;
      const increment = direction === 'undo' ? -1 : 1;
      let next = current;
      for (let cursor = index; cursor !== nextIndex; cursor += increment) {
        next = replayRasterPixelChange(next, steps[cursor + offset]!, direction);
      }
      current = next;
      index = nextIndex;
      return true;
    },
  };
}
