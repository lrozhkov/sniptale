import type { QuickEditBorder } from '../project/scene/focus-appearance';
import { cameraTransitionProgress, type CameraTransition } from '../project/motion/transitions';

type SceneRect = QuickEditBorder['area'];

/** Evaluated retained animation time and phase policy, independent of timeline representation. */
export interface SceneBorderClock {
  time: number;
  duration: number;
  enter: CameraTransition;
  exit: CameraTransition;
}

export interface SceneBorderFrame {
  id: string;
  path: string;
  perimeter: number;
  /** Bounds of the complete path, before stroke expansion; absent custom paths stay isolated. */
  bounds?: SceneRect;
  /** Outward tangents at partial dash caps; absent corner samples retain raster isolation. */
  revealCaps?: readonly { x: number; y: number; dx: number; dy: number }[];
  width: number;
  color: string;
  style: QuickEditBorder['style'];
  start: number;
  end: number;
  opacity: number;
  /** Canvas dash offset in scene pixels; absent legacy frames are stationary. */
  dashOffset?: number;
}

export type SceneBorderShape = Omit<SceneBorderFrame, 'path' | 'revealCaps' | 'bounds'> & {
  bounds: SceneRect;
  radius: number;
};

const quarterArcSteps = (radius: number) =>
  Math.max(4, Math.ceil((Math.PI / 2) * Math.sqrt(radius / 0.2)));

function quarterArcLength(radius: number, patterned: boolean) {
  if (!patterned) return (Math.PI * radius) / 2;
  const steps = quarterArcSteps(radius);
  return steps * 2 * radius * Math.sin(Math.PI / (4 * steps));
}

function borderContour(rect: SceneRect, radius: number, patterned: boolean) {
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  const arc = quarterArcLength(r, patterned);
  return { radius: r, perimeter: 2 * (rect.width + rect.height - 4 * r) + 4 * arc };
}

function patternedBorderPoints(rect: SceneRect, radius: number) {
  const { x, y, width, height } = rect;
  const points = [{ x: x + width / 2, y }];
  // Canvas measures curve lengths coarsely when dashing. Explicit chords keep
  // closure phase exact, with less than 0.025 output pixels of radial deviation.
  const steps = quarterArcSteps(radius);
  const centers = [
    { x: x + width - radius, y: y + radius },
    { x: x + width - radius, y: y + height - radius },
    { x: x + radius, y: y + height - radius },
    { x: x + radius, y: y + radius },
  ];
  for (const [corner, center] of centers.entries()) {
    for (let step = 0; step <= steps; step++) {
      const angle = ((corner - 1 + step / steps) * Math.PI) / 2;
      points.push({
        x: center.x + radius * Math.cos(angle),
        y: center.y + radius * Math.sin(angle),
      });
    }
  }
  points.push(points[0]!);
  return points;
}

/** Straight cap neighborhoods can use native clip coverage, including the original double AA. */
function borderRevealCaps(
  rect: SceneRect,
  radius: number,
  perimeter: number,
  start: number,
  end: number,
  strokeWidth: number
) {
  if (end - start >= 1 - 1e-9 || (end - start) * perimeter < 8 || (1 - end + start) * perimeter < 8)
    return undefined;
  const points = patternedBorderPoints(rect, radius);
  const caps = [];
  const endpoints = [
    [start, -1],
    [end, 1],
  ] as const;
  for (const [phase, direction] of endpoints) {
    let remaining = (((phase % 1) + 1) % 1) * perimeter;
    let cap;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (remaining > length || length === 0) {
        remaining -= length;
        continue;
      }
      if (remaining < strokeWidth + 4 || length - remaining < strokeWidth + 4) return undefined;
      const dx = (b.x - a.x) / length,
        dy = (b.y - a.y) / length;
      cap = {
        x: a.x + dx * remaining,
        y: a.y + dy * remaining,
        dx: dx * direction,
        dy: dy * direction,
      };
      break;
    }
    if (!cap) return undefined;
    caps.push(cap);
  }
  return caps;
}

/** Clockwise rounded path from top-center; patterned chords keep Canvas dash measurement exact. */
export function sceneBorderPath(rect: SceneRect, radius: number, patterned = false) {
  const { x, y, width: w, height: h } = rect;
  const { radius: r, perimeter } = borderContour(rect, radius, patterned);
  // Chromium resets stroke dashes at degenerate arcs, so square corners use lines.
  if (r === 0)
    return {
      path: `M${x + w / 2} ${y}H${x + w}V${y + h}H${x}V${y}H${x + w / 2}Z`,
      perimeter: 2 * (w + h),
    };
  if (patterned) {
    const points = patternedBorderPoints(rect, r);
    // Keep Canvas dash lengths bit-for-bit equal to the vertices passed to Path2D.
    let chordLength = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!;
      chordLength += Math.hypot(b.x - a.x, b.y - a.y);
    }
    return {
      path: points.map((point, i) => `${i ? 'L' : 'M'}${point.x} ${point.y}`).join('') + 'Z',
      perimeter: chordLength,
    };
  }
  return {
    path:
      `M${x + w / 2} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}` +
      `V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}` +
      `H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
      `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}H${x + w / 2}Z`,
    perimeter,
  };
}

/** Contour distance to a corner midpoint uses the same arc/chord length as the painted path. */
function borderOrigin(
  rect: SceneRect,
  radius: number,
  patterned: boolean,
  origin: QuickEditBorder['origin'],
  perimeter: number
): number {
  if (!origin || origin === 'top-center' || perimeter <= 0) return 0;
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  const arc = quarterArcLength(r, patterned);
  const first = rect.width / 2 - r;
  const vertical = rect.height - 2 * r,
    horizontal = rect.width - 2 * r;
  const distance =
    origin === 'top-right'
      ? first + arc / 2
      : origin === 'bottom-right'
        ? first + arc * 1.5 + vertical
        : origin === 'bottom-left'
          ? first + arc * 2.5 + vertical + horizontal
          : first + arc * 3.5 + 2 * vertical + horizontal;
  return distance / perimeter;
}

function borderPhase(
  clock: SceneBorderClock,
  border: QuickEditBorder,
  geometry: { width: number; perimeter: number; origin: number }
) {
  const { duration, enter, exit } = clock;
  const t = clock.time;
  const enterDuration = enter.type === 'none' ? 0 : enter.duration;
  const exitDuration = exit.type === 'none' ? 0 : exit.duration;
  const hold = Math.max(0, duration - enterDuration - exitDuration);
  const elapsed = Math.max(0, Math.min(t, duration - exitDuration) - enterDuration);
  const active = border.loop && hold > 0;
  const rotation =
    active &&
    (border.motion === 'clockwise' || border.motion === 'counterclockwise') &&
    border.style !== 'solid';
  const direction = border.motion === 'counterclockwise' ? -1 : 1;
  const pitch = geometry.width * (border.style === 'dashed' ? 5 : 2);
  const movement = rotation ? direction * elapsed * (2 / border.period) * pitch : 0;
  const holdInterval = () => {
    if (!rotation) return { start: geometry.origin, end: geometry.origin + 1 };
    const shrink = Math.min(1, elapsed / Math.min(0.2, hold));
    const start = geometry.origin + (geometry.perimeter > 0 ? movement / geometry.perimeter : 0);
    return { start, end: start + 1 - (1 - border.segmentPercent / 100) * shrink };
  };
  let start = geometry.origin,
    end = geometry.origin + 1,
    opacity = 1;
  if (t < enterDuration) {
    const p = cameraTransitionProgress(t / enterDuration, enter.type);
    if (border.reveal === 'draw') end = geometry.origin + p;
    else if (border.reveal === 'draw-ccw') {
      start = geometry.origin - p;
      end = geometry.origin;
    } else if (border.reveal === 'draw-both') {
      start = geometry.origin - p / 2;
      end = geometry.origin + p / 2;
    } else opacity = p;
  } else {
    ({ start, end } = holdInterval());
    if (active && border.motion === 'pulse')
      opacity = 0.675 + 0.325 * Math.cos((2 * Math.PI * elapsed) / border.period);
    if (exitDuration > 0 && t > duration - exitDuration) {
      const p = cameraTransitionProgress((t - duration + exitDuration) / exitDuration, exit.type);
      if (border.exitReveal === 'erase') start += (end - start) * p;
      else if (border.exitReveal === 'erase-ccw') end -= (end - start) * p;
      else if (border.exitReveal === 'erase-both') {
        const trim = ((end - start) * p) / 2;
        start += trim;
        end -= trim;
      } else opacity *= 1 - p;
    }
  }
  const ripple = (elapsed / border.period) % 1;
  const edgeDuration = Math.min(0.2, hold / 2);
  const rippleEnvelope =
    active && border.motion === 'ripple' && edgeDuration > 0
      ? Math.max(0, Math.min(1, elapsed / edgeDuration, (hold - elapsed) / edgeDuration))
      : 0;
  const offset = Math.floor(start);
  return {
    start: start - offset,
    end: end - offset,
    opacity,
    movement,
    ripple,
    rippleOpacity: Math.sin(Math.PI * ripple) * 0.6 * rippleEnvelope,
  };
}

/** Samples one admitted border in local scene pixels, including its independent ripple. */
export function sampleSceneBorderShapes(args: {
  id: string;
  border: QuickEditBorder;
  clock: SceneBorderClock;
  window: SceneRect;
  scale: number;
}): SceneBorderShape[] {
  const border = args.border;
  const area = {
    x: args.window.x + border.area.x * args.window.width,
    y: args.window.y + border.area.y * args.window.height,
    width: border.area.width * args.window.width,
    height: border.area.height * args.window.height,
  };
  const width = Math.min(border.width * args.scale, area.width / 2, area.height / 2);
  const inset = width / 2;
  const rect = {
    x: area.x + inset,
    y: area.y + inset,
    width: Math.max(0, area.width - width),
    height: Math.max(0, area.height - width),
  };
  const radius = Math.max(0, Math.min(area.width, area.height) * border.roundness - inset);
  const contour = borderContour(rect, radius, border.style !== 'solid');
  const phase = borderPhase(args.clock, border, {
    width,
    perimeter: contour.perimeter,
    origin: borderOrigin(rect, radius, border.style !== 'solid', border.origin, contour.perimeter),
  });
  const primary: SceneBorderShape = {
    id: args.id,
    ...contour,
    bounds: rect,
    width,
    color: border.color,
    style: border.style,
    start: phase.start,
    end: phase.end,
    opacity: phase.opacity,
    dashOffset: 0 - phase.movement,
  };
  if (phase.rippleOpacity <= 0) return [primary];
  const spread = phase.ripple * Math.max(12 * args.scale, width * 4);
  const bounds = {
    x: rect.x - spread,
    y: rect.y - spread,
    width: rect.width + 2 * spread,
    height: rect.height + 2 * spread,
  };
  const outline = borderContour(bounds, radius + spread, border.style !== 'solid');
  return [
    primary,
    {
      ...primary,
      ...outline,
      bounds,
      id: `${args.id}:ripple`,
      start: 0,
      end: 1,
      opacity: phase.rippleOpacity,
    },
  ];
}

/** Canvas consumers use the same timeline sample and materialize their native stroke path. */
export function sceneBorderRasterFrame(shape: SceneBorderShape): SceneBorderFrame {
  const { radius, ...frame } = shape;
  const { path, perimeter } = sceneBorderPath(shape.bounds, radius, shape.style !== 'solid');
  const caps =
    shape.style === 'dashed'
      ? borderRevealCaps(shape.bounds, radius, perimeter, shape.start, shape.end, shape.width)
      : undefined;
  return { ...frame, path, perimeter, ...(caps ? { revealCaps: caps } : {}) };
}

export function sampleSceneBorder(args: Parameters<typeof sampleSceneBorderShapes>[0]) {
  return sampleSceneBorderShapes(args).map(sceneBorderRasterFrame);
}
