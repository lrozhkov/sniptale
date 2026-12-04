import {
  EDITOR_RASTER_TILE_SIDE,
  MAX_EDITOR_RASTER_TILE_CHARACTERS,
  parseEditorRasterTile,
  type EditorRasterTile,
  type EditorRasterTiles,
} from '../../features/editor/document/raster-tiles';
import type { PixelBounds, RasterSize } from './contracts';
import { assertRasterPixelData, type RasterPixelData } from './pixels';

const TILE_SIZE = EDITOR_RASTER_TILE_SIDE;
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

function decodeTileBytes(value: string, length: number): Uint8Array {
  if (!value.startsWith('~')) return Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));
  const pattern = atob(value.slice(1));
  return Uint8Array.from({ length }, (_, index) => pattern.charCodeAt(index % pattern.length));
}

function encodeTileBytes(bytes: Uint8Array, stride: number): string {
  if (bytes.length > stride && bytes.every((value, i) => value === bytes[i % stride]))
    return '~' + btoa(String.fromCharCode(...bytes.subarray(0, stride)));
  return btoa(String.fromCharCode(...bytes));
}

export class RasterTileBudgetError extends RangeError {}

function indexRasterTiles(tiles: EditorRasterTiles | undefined, size: RasterSize) {
  const indexed = new Map<number, { tile: EditorRasterTile; raw: string }>();
  for (const raw of tiles?.tiles ?? []) {
    const tile = parseEditorRasterTile(raw, size);
    if (!tile) throw new RangeError('Invalid retained raster tile');
    indexed.set(tile.y * size.width + tile.x, { tile, raw });
  }
  return indexed;
}

/** Merge a single edit into a self-contained snapshot relative to the retained image. */
export function updateRasterTiles(
  previous: EditorRasterTiles | undefined,
  change: RasterPixelChange
): EditorRasterTiles | undefined {
  const indexed = indexRasterTiles(previous, change);
  let characters = (previous?.tiles ?? []).reduce((total, raw) => total + raw.length, 0);
  for (const {
    bounds: { x, y },
    bytes,
  } of change.tiles) {
    const index = y * change.width + x;
    const priorTile = indexed.get(index);
    characters -= priorTile?.raw.length ?? 0;
    const tile = { ...(priorTile?.tile ?? { x, y }) };
    for (const plane of PLANES) {
      const next = bytes[plane];
      if (!next) continue;
      const prior = tile[plane];
      const merged = prior === undefined ? next : decodeTileBytes(prior, next.length);
      if (prior !== undefined) {
        for (let i = 0; i < next.length; i++) merged[i] = merged[i]! ^ next[i]!;
      }
      if (merged.some(Boolean)) tile[plane] = encodeTileBytes(merged, channels(plane));
      else delete tile[plane];
    }
    if (PLANES.some((plane) => tile[plane] !== undefined)) {
      const raw = JSON.stringify(tile);
      characters += raw.length;
      if (characters > MAX_EDITOR_RASTER_TILE_CHARACTERS)
        throw new RasterTileBudgetError('Raster edit exceeds the retained history budget');
      indexed.set(index, { tile, raw });
    } else indexed.delete(index);
  }
  return indexed.size || previous?.derivedBackground
    ? {
        version: 1,
        tiles: [...indexed.values()].map(({ raw }) => raw),
        ...(previous?.derivedBackground ? { derivedBackground: true } : {}),
      }
    : undefined;
}

/** Move between two retained states using only tile differences against their common source. */
export function replayRasterTiles(
  source: RasterPixelData,
  previous: EditorRasterTiles | undefined,
  retained: EditorRasterTiles | undefined
): RasterPixelData {
  const { width, height } = source;
  const before = indexRasterTiles(previous, source);
  const after = indexRasterTiles(retained, source);
  const positions = new Set([...before.keys(), ...after.keys()]);
  const tiles: RasterTileChange[] = [];
  for (const position of positions) {
    const old = before.get(position);
    const next = after.get(position);
    if (old?.raw === next?.raw) continue;
    const x = position % width;
    const y = Math.floor(position / width);
    const bounds = {
      x,
      y,
      width: Math.min(width - x, TILE_SIZE),
      height: Math.min(height - y, TILE_SIZE),
    };
    const bytes: RasterTileChange['bytes'] = {};
    for (const plane of PLANES) {
      const left = old?.tile[plane];
      const right = next?.tile[plane];
      if (left === right) continue;
      const length = bounds.width * bounds.height * channels(plane);
      if (left !== undefined && right !== undefined) {
        const data = decodeTileBytes(left, length);
        const incoming = decodeTileBytes(right, length);
        for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ incoming[i]!;
        bytes[plane] = data;
      } else {
        const data = left ?? right;
        if (data !== undefined) bytes[plane] = decodeTileBytes(data, length);
      }
    }
    tiles.push({ bounds, bytes });
  }
  const change = {
    width,
    height,
    tiles,
    byteLength: 0,
    before: planePresence(source),
    after: {
      visibility:
        source.visibility !== null || tiles.some(({ bytes }) => bytes.visibility !== undefined),
      key: source.key !== null || tiles.some(({ bytes }) => bytes.key !== undefined),
    },
  };
  return replayRasterPixelChange(source, change, 'redo');
}

/** Restore a retained state without encoding or replaying a brush gesture. */
export function applyRasterTiles(
  source: RasterPixelData,
  retained: EditorRasterTiles
): RasterPixelData {
  return replayRasterTiles(source, undefined, retained);
}
