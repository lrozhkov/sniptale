import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { normalizePaintColor } from '@sniptale/foundation/paint';
import { isBoundedNumber } from '../validation/primitives';

/** An opening normalized over the decorated window; outside effects cover the composed scene. */
export interface QuickEditSpotlight {
  area: { x: number; y: number; width: number; height: number };
  effect: 'dim' | 'blur' | 'magnify';
  /** Lens strength and sampling; absent values keep authored spotlight history unchanged. */
  magnification?: number;
  lensOptics?: 'flat' | 'optical';
  /** Circle diameter is the larger authored area axis as a fraction of the window's shorter side. */
  lensShape?: 'circle' | 'rounded';
  /** Glass shoulder width as a percentage of the opening's shorter half-axis. */
  lensEdgeWidth?: number;
  strength: number;
  blur: number;
  roundness: number;
  reveal: 'fade' | 'contract';
  exitReveal: 'fade' | 'contract';
}

/** Window-normalized annotation, including decoration; transitions own immediate entrance/exit. */
export interface QuickEditBorder {
  area: { x: number; y: number; width: number; height: number };
  color: string;
  width: number;
  roundness: number;
  style: 'solid' | 'dashed' | 'dotted';
  origin?: 'top-center' | 'top-left' | 'top-right' | 'bottom-right' | 'bottom-left';
  reveal: 'fade' | 'draw' | 'draw-ccw' | 'draw-both';
  exitReveal: 'fade' | 'erase' | 'erase-ccw' | 'erase-both';
  loop: boolean;
  motion: 'clockwise' | 'counterclockwise' | 'pulse' | 'ripple';
  period: number;
  segmentPercent: number;
}

/** Validates persisted window coordinates and bounded scene effects without coercion. */
export function parseQuickEditSpotlight(value: unknown): QuickEditSpotlight | null {
  if (!isRecord(value) || !isRecord(value['area'])) return null;
  const area = value['area'];
  if (
    !isBoundedNumber(area['x'], 0, 1) ||
    !isBoundedNumber(area['y'], 0, 1) ||
    !isBoundedNumber(area['width'], 0.01, 1) ||
    !isBoundedNumber(area['height'], 0.01, 1) ||
    area['x'] + area['width'] > 1.0000001 ||
    area['y'] + area['height'] > 1.0000001 ||
    (value['effect'] !== 'dim' && value['effect'] !== 'blur' && value['effect'] !== 'magnify') ||
    (value['magnification'] !== undefined && !isBoundedNumber(value['magnification'], 1, 4)) ||
    (value['lensOptics'] !== undefined &&
      value['lensOptics'] !== 'flat' &&
      value['lensOptics'] !== 'optical') ||
    (value['lensEdgeWidth'] !== undefined && !isBoundedNumber(value['lensEdgeWidth'], 1, 30)) ||
    (value['lensShape'] !== undefined &&
      value['lensShape'] !== 'circle' &&
      value['lensShape'] !== 'rounded') ||
    !isBoundedNumber(value['strength'], 0, 1) ||
    !isBoundedNumber(value['blur'], 0, 40) ||
    !isBoundedNumber(value['roundness'], 0, 0.5) ||
    (value['reveal'] !== 'fade' && value['reveal'] !== 'contract') ||
    (value['exitReveal'] !== undefined &&
      value['exitReveal'] !== 'fade' &&
      value['exitReveal'] !== 'contract')
  )
    return null;
  return {
    area: { x: area['x'], y: area['y'], width: area['width'], height: area['height'] },
    effect: value['effect'],
    ...(value['magnification'] === undefined ? {} : { magnification: value['magnification'] }),
    ...(value['lensOptics'] === undefined ? {} : { lensOptics: value['lensOptics'] }),
    ...(value['lensShape'] === undefined ? {} : { lensShape: value['lensShape'] }),
    ...(value['lensEdgeWidth'] === undefined ? {} : { lensEdgeWidth: value['lensEdgeWidth'] }),
    strength: value['strength'],
    blur: value['blur'],
    roundness: value['roundness'],
    reveal: value['reveal'],
    exitReveal: value['exitReveal'] ?? value['reveal'],
  };
}

/** Stable, centered starting point for a new spotlight. */
export function createQuickEditSpotlight(
  type: 'spotlight' | 'lens' = 'spotlight'
): QuickEditSpotlight {
  return {
    area: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
    effect: type === 'lens' ? 'magnify' : 'dim',
    ...(type === 'lens'
      ? { magnification: 2, lensOptics: 'flat' as const, lensShape: 'circle' as const }
      : {}),
    strength: 0.65,
    blur: 12,
    roundness: 0.04,
    reveal: 'fade',
    exitReveal: 'fade',
  };
}

/** Resizes a normalized opening at its opposite corner with the caller's minimum width. */
export function resizeQuickEditAspectLockedArea(
  area: QuickEditSpotlight['area'],
  corner: 'nw' | 'ne' | 'sw' | 'se',
  dx: number,
  dy: number,
  ratio: number,
  minimumWidth: number
): QuickEditSpotlight['area'] {
  const west = corner.endsWith('w'),
    north = corner.startsWith('n');
  const right = area.x + area.width,
    bottom = area.y + area.height;
  const horizontal = area.width + (west ? -dx : dx);
  const vertical = (area.height + (north ? -dy : dy)) * ratio;
  const preferred = Math.abs(dx) >= Math.abs(dy * ratio) ? horizontal : vertical;
  const maximum = Math.min(west ? right : 1 - area.x, (north ? bottom : 1 - area.y) * ratio);
  const width = Math.min(maximum, Math.max(minimumWidth, preferred));
  const height = width / ratio;
  return { x: west ? right - width : area.x, y: north ? bottom - height : area.y, width, height };
}

/** Clamp a dragged or numerically edited opening within the decorated window. */
export function clampQuickEditSpotlightArea(
  area: QuickEditSpotlight['area']
): QuickEditSpotlight['area'] {
  const width = Math.max(0.01, Math.min(1, area.width));
  const height = Math.max(0.01, Math.min(1, area.height));
  return {
    width,
    height,
    x: Math.max(0, Math.min(1 - width, area.x)),
    y: Math.max(0, Math.min(1 - height, area.y)),
  };
}

/** Move a lens around a normalized cursor point while retaining its authored dock and size. */
export function placeQuickEditLens(
  value: QuickEditSpotlight,
  point: { x: number; y: number } | null
): QuickEditSpotlight {
  if (value.effect !== 'magnify' || !point) return value;
  return {
    ...value,
    area: {
      ...value.area,
      x: point.x - value.area.width / 2,
      y: point.y - value.area.height / 2,
    },
  };
}

/** Resolve a circle's normalized pixel-square bounds without changing the authored center. */
export function resolveQuickEditLensArea(
  value: QuickEditSpotlight,
  window: { width: number; height: number }
): QuickEditSpotlight['area'] {
  const area = value.area;
  if (
    value.effect !== 'magnify' ||
    value.lensShape !== 'circle' ||
    window.width <= 0 ||
    window.height <= 0
  )
    return area;
  const diameter = Math.max(area.width, area.height) * Math.min(window.width, window.height);
  const width = diameter / window.width,
    height = diameter / window.height;
  return {
    x: area.x + (area.width - width) / 2,
    y: area.y + (area.height - height) / 2,
    width,
    height,
  };
}

/** Keep the circle diameter and center; narrow its stored extent near a window edge. */
export function authorQuickEditLensArea(
  value: QuickEditSpotlight,
  area: QuickEditSpotlight['area']
): QuickEditSpotlight['area'] {
  if (value.effect !== 'magnify' || value.lensShape !== 'circle')
    return clampQuickEditSpotlightArea(area);
  // Numeric diameter edits supply a square; retain their size when clamping the center.
  if (area.width === area.height) return clampQuickEditSpotlightArea(area);
  const diameter = Math.max(area.width, area.height);
  const centerX = area.x + area.width / 2;
  const centerY = area.y + area.height / 2;
  const width = Math.max(0.01, Math.min(diameter, 2 * centerX, 2 * (1 - centerX)));
  const height = Math.max(0.01, Math.min(diameter, 2 * centerY, 2 * (1 - centerY)));
  return clampQuickEditSpotlightArea({
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  });
}

/** Stable annotation defaults in authored scene pixels. */
export function createQuickEditBorder(): QuickEditBorder {
  return {
    area: createQuickEditSpotlight().area,
    color: '#ff8800ff',
    width: 3,
    roundness: 0.04,
    style: 'solid',
    reveal: 'fade',
    exitReveal: 'fade',
    loop: false,
    motion: 'clockwise',
    period: 2,
    segmentPercent: 100,
  };
}

/** Strict persisted annotation admission; no derived clock is accepted here. */
export function parseQuickEditBorder(value: unknown): QuickEditBorder | null {
  if (!isRecord(value)) return null;
  const area = parseQuickEditSpotlight({
    ...createQuickEditSpotlight(),
    area: value['area'],
  })?.area;
  const color = typeof value['color'] === 'string' ? normalizePaintColor(value['color']) : null;
  if (
    !area ||
    !color ||
    color !== value['color'] ||
    !isBoundedNumber(value['width'], 1, 24) ||
    !isBoundedNumber(value['roundness'], 0, 0.5) ||
    !isBoundedNumber(value['period'], 0.5, 20) ||
    ('segmentPercent' in value && !isBoundedNumber(value['segmentPercent'], 1, 100)) ||
    ('motion' in value &&
      value['motion'] !== 'clockwise' &&
      value['motion'] !== 'counterclockwise' &&
      value['motion'] !== 'pulse' &&
      value['motion'] !== 'ripple') ||
    typeof value['loop'] !== 'boolean' ||
    (value['style'] !== 'solid' && value['style'] !== 'dashed' && value['style'] !== 'dotted') ||
    (value['origin'] !== undefined &&
      value['origin'] !== 'top-center' &&
      value['origin'] !== 'top-left' &&
      value['origin'] !== 'top-right' &&
      value['origin'] !== 'bottom-right' &&
      value['origin'] !== 'bottom-left') ||
    (value['reveal'] !== 'fade' &&
      value['reveal'] !== 'draw' &&
      value['reveal'] !== 'draw-ccw' &&
      value['reveal'] !== 'draw-both') ||
    (value['exitReveal'] !== 'fade' &&
      value['exitReveal'] !== 'erase' &&
      value['exitReveal'] !== 'erase-ccw' &&
      value['exitReveal'] !== 'erase-both')
  )
    return null;
  return {
    area,
    color,
    width: value['width'],
    ...(value['origin'] === undefined ? {} : { origin: value['origin'] }),
    roundness: value['roundness'],
    period: value['period'],
    segmentPercent: typeof value['segmentPercent'] === 'number' ? value['segmentPercent'] : 25,
    // Retain authored history: normalizing this flag can collapse a stored toggle into a no-op.
    loop: value['loop'],
    motion:
      value['motion'] === 'pulse' ||
      value['motion'] === 'ripple' ||
      value['motion'] === 'counterclockwise'
        ? value['motion']
        : 'clockwise',
    style: value['style'],
    reveal: value['reveal'],
    exitReveal: value['exitReveal'],
  };
}

/** Ignore floating-point round-trip noise below 1e-10 in normalized geometry. */
export function areQuickEditSpotlightAreasEqual(
  a: QuickEditSpotlight['area'],
  b: QuickEditSpotlight['area']
): boolean {
  return (['x', 'y', 'width', 'height'] as const).every(
    (key) => Math.abs(a[key] - b[key]) <= 1e-10
  );
}

/** Constrain derived lens edits while preserving an unchanged admitted source geometry. */
export function constrainQuickEditLensArea(
  value: QuickEditSpotlight,
  area: QuickEditSpotlight['area'],
  window: { width: number; height: number }
): QuickEditSpotlight['area'] {
  const origin = resolveQuickEditLensArea(value, window);
  if (areQuickEditSpotlightAreasEqual(area, origin)) return origin;
  const bounded = {
    ...area,
    x: Math.max(0, Math.min(1 - area.width, area.x)),
    y: Math.max(0, Math.min(1 - area.height, area.y)),
  };
  return resolveQuickEditLensArea(
    { ...value, area: authorQuickEditLensArea(value, bounded) },
    window
  );
}

/** Detect declared-schema requirements before admitting the complete border payload. */
export function requiresExtendedBorderSchema(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value['origin'] !== undefined ||
      value['reveal'] === 'draw-both' ||
      value['exitReveal'] === 'erase-both')
  );
}
