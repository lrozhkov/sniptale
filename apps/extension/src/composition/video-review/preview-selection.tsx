import type { SVGProps } from 'react';
import { DEFAULT_COLOR_CANVAS_SELECTION } from '@sniptale/ui/default-colors/constants';
import {
  CANVAS_ROTATE_DOT_PATH,
  CANVAS_SELECTION_METRICS as metrics,
  getCanvasHandleSize,
} from '../../ui/drawing-tools/selection-chrome';

export const selectionColor = `var(--sniptale-color-canvas-selection, ${DEFAULT_COLOR_CANVAS_SELECTION})`;
export const selectionBorder = metrics.border;
type Point = { x: number; y: number };
type Size = { width: number; height: number };
export type BoxGrip = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 'rotate';
type GripStyle = Parameters<typeof getCanvasHandleSize>[0] | 'rotate';

export function resizeCursor(angle: number) {
  return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][
    ((Math.round(angle / 45) % 4) + 4) % 4
  ]!;
}

export function previewHandles(viewport: Size, display: Size) {
  const sx = viewport.width / Math.max(1, display.width);
  const sy = viewport.height / Math.max(1, display.height);
  const screen = (point: Point) => ({ x: point.x / sx, y: point.y / sy });
  function box(corners: Point[], mode: 'shape' | 'uniform' | 'connector') {
    const points = corners.map(screen);
    const controls: {
      hit?: number;
      grip: BoxGrip;
      point: Point;
      style: GripStyle;
      angle: number;
      cursor: string;
    }[] = [];
    if (
      points.length !== 4 ||
      points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y)) ||
      points.every((p) => p.x < 0) ||
      points.every((p) => p.x > display.width) ||
      points.every((p) => p.y < 0) ||
      points.every((p) => p.y > display.height)
    )
      return controls;
    const half = metrics.rotationHit / 2;
    let rotation: Point | undefined;
    let best = -Infinity;
    for (const index of [1, 0, 2, 3] as const) {
      const a = points[index]!;
      const b = points[(index + 1) % 4]!;
      const c = points[(index + 3) % 4]!;
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      const other = Math.hypot(c.x - a.x, c.y - a.y);
      if (!length || !other) continue;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const horizontal = index % 2 === 0;
      const connector = mode === 'connector';
      if (!connector) {
        controls.push({
          grip: index,
          style: 'corner',
          point: corners[index]!,
          angle,
          hit: Math.max(metrics.corner, Math.min(metrics.hit, length - 4, other - 4)),
          cursor: resizeCursor(angle + 45),
        });
      }
      if (
        (mode === 'shape' && length >= 2 * metrics.hit && other >= metrics.hit) ||
        (connector && !horizontal)
      ) {
        controls.push({
          grip: ([4, 5, 6, 7] as const)[index]!,
          point: { x: ((a.x + b.x) * sx) / 2, y: ((a.y + b.y) * sy) / 2 },
          style: connector ? 'point' : 'horizontal',
          angle,
          hit: connector ? Math.max(metrics.point, Math.min(metrics.hit, other - 4)) : metrics.hit,
          cursor: connector ? 'move' : resizeCursor(angle + 90),
        });
      }
      // Prefer the local top right. Try the other corners before moving the icon inside.
      const x = a.x - metrics.rotationOffset * (dx / length + (c.x - a.x) / other);
      const y = a.y - metrics.rotationOffset * (dy / length + (c.y - a.y) / other);
      const clearance = Math.min(x, y, display.width - x, display.height - y);
      if (best < half && clearance > best) {
        best = clearance;
        rotation = {
          x: Math.max(half, Math.min(display.width - half, x)) * sx,
          y: Math.max(half, Math.min(display.height - half, y)) * sy,
        };
      }
    }
    if (rotation && display.width >= 2 * half && display.height >= 2 * half) {
      // If the object fills the viewport, keep the rotation target clear of its corner grips.
      if (best < half) {
        const margin = Math.min(metrics.hit + half, display.width / 2);
        rotation.x = Math.min(display.width - margin, Math.max(margin, rotation.x / sx)) * sx;
      }
      controls.push({ grip: 'rotate', style: 'rotate', point: rotation, angle: 0, cursor: 'grab' });
    }
    return controls;
  }
  return { sx, sy, box };
}

export function PreviewGrip({
  point,
  plane,
  kind,
  angle = 0,
  active,
  cursor,
  name,
  hit: targetSize,
  ...events
}: {
  point: Point;
  plane: { sx: number; sy: number };
  kind: GripStyle;
  angle?: number | undefined;
  active?: boolean | undefined;
  hit?: number | undefined;
  cursor: string;
  name: string;
} & Omit<SVGProps<SVGRectElement>, 'name' | 'cursor'>) {
  const rotate = kind === 'rotate';
  const hit = rotate ? metrics.rotationHit : (targetSize ?? metrics.hit);
  const { width, height } = getCanvasHandleSize(rotate ? 'point' : kind);
  return (
    <g transform={`translate(${point.x} ${point.y}) scale(${plane.sx} ${plane.sy})`}>
      <rect
        {...events}
        x={-hit / 2}
        y={-hit / 2}
        width={hit}
        height={hit}
        fill="transparent"
        role="button"
        aria-label={name}
        className="pointer-events-auto touch-none focus-visible:outline focus-visible:outline-1
          focus-visible:outline-[var(--sniptale-color-canvas-selection)]"
        style={{ cursor: active && cursor === 'grab' ? 'grabbing' : cursor }}
      >
        <title>{name}</title>
      </rect>
      {rotate ? (
        <path
          pointerEvents="none"
          transform="translate(-12 -12)"
          d={CANVAS_ROTATE_DOT_PATH}
          fill="none"
          stroke={selectionColor}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <rect
          pointerEvents="none"
          transform={`rotate(${angle})`}
          x={-width / 2}
          y={-height / 2}
          width={width}
          height={height}
          rx={kind === 'point' ? width / 2 : kind === 'corner' ? 1.5 : 3}
          fill={active ? selectionColor : 'var(--sniptale-color-marker-ink)'}
          stroke={selectionColor}
          strokeWidth={metrics.border}
        />
      )}
    </g>
  );
}
