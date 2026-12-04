import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';

export const EDITOR_RASTER_TILE_SIDE = 32;
export const MAX_EDITOR_RASTER_TILE_CHARACTERS = 32 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface EditorRasterTile {
  x: number;
  y: number;
  color?: string;
  visibility?: string;
  key?: string;
}

export interface EditorRasterTiles {
  version: 1;
  tiles: readonly string[];
  derivedBackground?: true;
}

function isPackedPlane(value: unknown, bytes: number, channels: number): value is string {
  if (typeof value !== 'string') return false;
  const repeated = value.startsWith('~');
  const data = repeated ? value.slice(1) : value;
  const length = repeated ? channels : bytes;
  if (data.length !== Math.ceil(length / 3) * 4) return false;
  const padding = (3 - (length % 3)) % 3;
  return BASE64.test(data) && (data.match(/=+$/)?.[0].length ?? 0) === padding;
}

/** Each record carries the XOR of its source tile against the retained image planes. */
export function parseEditorRasterTile(
  value: string,
  size: { width: number; height: number }
): EditorRasterTile | null {
  if (value.length > 13 * 1024) return null;
  let input: unknown;
  try {
    input = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isPlainRecord(input)) return null;
  const { x, y, color, visibility, key } = input;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    x < 0 ||
    y < 0 ||
    x >= size.width ||
    y >= size.height ||
    x % EDITOR_RASTER_TILE_SIDE !== 0 ||
    y % EDITOR_RASTER_TILE_SIDE !== 0 ||
    (color === undefined && visibility === undefined && key === undefined)
  )
    return null;
  const count =
    Math.min(EDITOR_RASTER_TILE_SIDE, size.width - x) *
    Math.min(EDITOR_RASTER_TILE_SIDE, size.height - y);
  const result: EditorRasterTile = { x, y };
  if (color !== undefined) {
    if (!isPackedPlane(color, count * 4, 4)) return null;
    result.color = color;
  }
  if (visibility !== undefined) {
    if (!isPackedPlane(visibility, count, 1)) return null;
    result.visibility = visibility;
  }
  if (key !== undefined) {
    if (!isPackedPlane(key, count * 4, 4)) return null;
    result.key = key;
  }
  return result;
}

export function parseEditorRasterTiles(
  value: unknown,
  size: { width: number; height: number }
): EditorRasterTiles | null {
  if (
    !isPlainRecord(value) ||
    value['version'] !== 1 ||
    !Array.isArray(value['tiles']) ||
    (value['derivedBackground'] !== undefined && value['derivedBackground'] !== true)
  )
    return null;
  const tiles: unknown[] = value['tiles'];
  if (
    tiles.length >
    Math.ceil(size.width / EDITOR_RASTER_TILE_SIDE) *
      Math.ceil(size.height / EDITOR_RASTER_TILE_SIDE)
  )
    return null;
  const accepted: string[] = [];
  const seen = new Set<number>();
  let characters = 0;
  for (const raw of tiles) {
    if (typeof raw !== 'string') return null;
    characters += raw.length;
    if (characters > MAX_EDITOR_RASTER_TILE_CHARACTERS) return null;
    const tile = parseEditorRasterTile(raw, size);
    if (!tile) return null;
    const position = tile.y * size.width + tile.x;
    if (seen.has(position)) return null;
    seen.add(position);
    accepted.push(raw);
  }
  return {
    version: 1,
    tiles: accepted,
    ...(value['derivedBackground'] === true ? { derivedBackground: true } : {}),
  };
}
