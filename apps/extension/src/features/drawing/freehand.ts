import type { DrawingPoint, DrawingSample } from './model';
import { memoizeDrawingStrokeOutline } from './freehand-cache';

interface DynamicStrokePoint extends DrawingPoint {
  width: number;
}

const WIDTH_EASING = 0.24;
const MIN_WIDTH_RATIO = 0.34;
const SPEED_TO_THINNESS = 1.35;
const START_AVERAGE_DISTANCE_PX = 32;
const EDGE_WIDTH_DISTANCE_PX = 24;
const CURVE_SAMPLE_STEP_PX = 8;
const SMOOTHING_STEP_PX = 2;
const PREVIEW_SMOOTHING_STEP_PX = 4;
const DEFAULT_SMOOTHING_WEIGHT = 0.25;
const SHARP_CORNER_SMOOTHING_WEIGHT = 0.08;
const DYNAMIC_WIDTH_MIN_SAMPLE_DISTANCE_PX = 2;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const distance = (start: DrawingPoint, end: DrawingPoint) =>
  Math.hypot(end.x - start.x, end.y - start.y);

export function appendDrawingSample(
  samples: readonly DrawingSample[],
  sample: DrawingSample,
  dynamicWidth: boolean
): DrawingSample[] {
  return appendDrawingSamples(samples, [sample], dynamicWidth);
}

export function appendDrawingSamples(
  samples: readonly DrawingSample[],
  additions: readonly DrawingSample[],
  dynamicWidth: boolean
): DrawingSample[] {
  const result = [...samples];
  additions.forEach((sample) => {
    if (dynamicWidth && result.length >= 2) {
      const previous = result[result.length - 2]!;
      const last = result[result.length - 1]!;
      if (
        distance(last, sample) < DYNAMIC_WIDTH_MIN_SAMPLE_DISTANCE_PX &&
        distance(previous, sample) < DYNAMIC_WIDTH_MIN_SAMPLE_DISTANCE_PX
      ) {
        result[result.length - 1] = sample;
        return;
      }
    }
    const last = result[result.length - 1];
    if (!last || last.x !== sample.x || last.y !== sample.y) result.push(sample);
  });
  return result;
}

function resolveSpeedRatios(samples: readonly DrawingSample[]): number[] {
  const ratios = samples.map((sample, index) => {
    const neighbor = samples[index - 1] ?? samples[index + 1];
    if (!neighbor) return 1;
    const elapsed = Math.max(1, Math.abs(sample.t - neighbor.t));
    return clamp(1 - distance(sample, neighbor) / elapsed / SPEED_TO_THINNESS, MIN_WIDTH_RATIO, 1);
  });
  return ratios.map(
    (ratio, index) =>
      (ratios[Math.max(0, index - 1)] ?? ratio) * 0.25 +
      ratio * 0.5 +
      (ratios[Math.min(ratios.length - 1, index + 1)] ?? ratio) * 0.25
  );
}

function resolveWarmStartRatios(samples: readonly DrawingSample[], ratios: readonly number[]) {
  let travelled = 0;
  let weighted = 0;
  let totalWeight = 0;
  const distances = samples.map((sample, index) => {
    const previous = samples[index - 1];
    if (previous) travelled += distance(previous, sample);
    if (travelled <= START_AVERAGE_DISTANCE_PX) {
      const weight = Math.max(1, travelled);
      weighted += (ratios[index] ?? 1) * weight;
      totalWeight += weight;
    }
    return travelled;
  });
  const warm = totalWeight > 0 ? weighted / totalWeight : (ratios[0] ?? 1);
  return ratios.map((ratio, index) => {
    const blend = clamp((distances[index] ?? 0) / START_AVERAGE_DISTANCE_PX, 0, 1);
    return warm * (1 - blend) + ratio * blend;
  });
}

function resolveDynamicPoints(samples: readonly DrawingSample[], width: number, dynamic: boolean) {
  const ratios = dynamic
    ? resolveWarmStartRatios(samples, resolveSpeedRatios(samples))
    : samples.map(() => 1);
  let previousWidth = width * (ratios[0] ?? 1);
  return samples.map((sample, index) => {
    const target = ratios[index] ?? 1;
    const nextWidth = dynamic
      ? previousWidth * (1 - WIDTH_EASING) + width * target * WIDTH_EASING
      : width;
    previousWidth = nextWidth;
    return { x: sample.x, y: sample.y, width: nextWidth };
  });
}

function interpolate(start: DynamicStrokePoint, end: DynamicStrokePoint, value: number) {
  const length = distance(start, end);
  const ratio = length <= 0 ? 0 : clamp(value / length, 0, 1);
  return {
    x: start.x + (end.x - start.x) * ratio,
    y: start.y + (end.y - start.y) * ratio,
    width: start.width + (end.width - start.width) * ratio,
  };
}

function resample(points: readonly DynamicStrokePoint[], step: number) {
  const first = points[0];
  if (!first || points.length < 2) return points.map((point) => ({ ...point }));
  const result: DynamicStrokePoint[] = [{ ...first }];
  let carry = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]!;
    const end = points[index]!;
    const segment = distance(start, end);
    if (segment <= 0) continue;
    let nextDistance = step - carry;
    while (nextDistance < segment) {
      result.push(interpolate(start, end, nextDistance));
      nextDistance += step;
    }
    carry = segment - (nextDistance - step);
  }
  const last = points[points.length - 1]!;
  const previous = result[result.length - 1];
  if (!previous || previous.x !== last.x || previous.y !== last.y) result.push({ ...last });
  return result;
}

function isSharp(previous: DrawingPoint, current: DrawingPoint, next: DrawingPoint) {
  const incomingX = previous.x - current.x;
  const incomingY = previous.y - current.y;
  const outgoingX = next.x - current.x;
  const outgoingY = next.y - current.y;
  if ((incomingX === 0 && incomingY === 0) || (outgoingX === 0 && outgoingY === 0)) return false;
  return incomingX * outgoingX + incomingY * outgoingY >= 0;
}

function curveTangent(
  points: readonly DynamicStrokePoint[],
  index: number,
  segmentLength: number,
  closed: boolean
) {
  const current = points[index]!;
  const previous = points[index - 1] ?? (closed ? points[points.length - 2] : undefined);
  const next = points[index + 1] ?? (closed ? points[1] : undefined);
  if (!previous && next) return { x: next.x - current.x, y: next.y - current.y };
  if (previous && !next) return { x: current.x - previous.x, y: current.y - previous.y };
  if (!previous || !next || isSharp(previous, current, next)) return { x: 0, y: 0 };
  const before = Math.max(distance(previous, current), 0.001);
  const after = Math.max(distance(current, next), 0.001);
  return {
    x: ((current.x - previous.x) / before + (next.x - current.x) / after) * segmentLength * 0.5,
    y: ((current.y - previous.y) / before + (next.y - current.y) / after) * segmentLength * 0.5,
  };
}

function curveSparseSamples(points: readonly DynamicStrokePoint[]) {
  if (points.length < 3) return points;
  const closed = points.length >= 4 && distance(points[0]!, points[points.length - 1]!) < 1;
  const result: DynamicStrokePoint[] = [{ ...points[0]! }];
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index]!;
    const end = points[index + 1]!;
    const length = distance(start, end);
    const steps = Math.ceil(length / CURVE_SAMPLE_STEP_PX);
    if (steps > 1) {
      const startTangent = curveTangent(points, index, length, closed);
      const endTangent = curveTangent(points, index + 1, length, closed);
      for (let step = 1; step < steps; step += 1) {
        const t = step / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        const startWeight = 2 * t3 - 3 * t2 + 1;
        const endWeight = -2 * t3 + 3 * t2;
        const startSlope = t3 - 2 * t2 + t;
        const endSlope = t3 - t2;
        result.push({
          x:
            start.x * startWeight +
            end.x * endWeight +
            startTangent.x * startSlope +
            endTangent.x * endSlope,
          y:
            start.y * startWeight +
            end.y * endWeight +
            startTangent.y * startSlope +
            endTangent.y * endSlope,
          width: start.width + (end.width - start.width) * t,
        });
      }
    }
    result.push({ ...end });
  }
  return result;
}

function smooth(points: readonly DynamicStrokePoint[], level: number, step: number) {
  let result = resample(level > 0 ? curveSparseSamples(points) : points, step);
  const iterations = Math.round(clamp(level, 0, 10) * 3);
  let buffer = result.map((point) => ({ ...point }));
  for (let iteration = 0; iteration < iterations && result.length >= 3; iteration += 1) {
    Object.assign(buffer[0]!, result[0]!);
    for (let index = 1; index < result.length - 1; index += 1) {
      const previous = result[index - 1]!;
      const current = result[index]!;
      const following = result[index + 1]!;
      const weight = isSharp(previous, current, following)
        ? SHARP_CORNER_SMOOTHING_WEIGHT
        : DEFAULT_SMOOTHING_WEIGHT;
      const target = buffer[index]!;
      target.x = previous.x * weight + current.x * (1 - weight * 2) + following.x * weight;
      target.y = previous.y * weight + current.y * (1 - weight * 2) + following.y * weight;
      target.width =
        previous.width * weight + current.width * (1 - weight * 2) + following.width * weight;
    }
    Object.assign(buffer[result.length - 1]!, result[result.length - 1]!);
    [result, buffer] = [buffer, result];
  }
  return result;
}

function stabilizeEndpoints(points: readonly DynamicStrokePoint[]) {
  const result = points.map((point) => ({ ...point }));
  const total = result.reduce((sum, point, index) => {
    const previous = result[index - 1];
    return previous ? sum + distance(previous, point) : sum;
  }, 0);
  const edge = Math.min(EDGE_WIDTH_DISTANCE_PX, total / 3);
  if (edge <= 0) return result;
  const widthAt = (target: number) => {
    let travelled = 0;
    for (let index = 1; index < result.length; index += 1) {
      travelled += distance(result[index - 1]!, result[index]!);
      if (travelled >= target) return result[index]!.width;
    }
    return result[result.length - 1]?.width ?? 1;
  };
  const startWidth = widthAt(edge);
  const endWidth = widthAt(Math.max(0, total - edge));
  let travelled = 0;
  result.forEach((point, index) => {
    if (index > 0) travelled += distance(result[index - 1]!, point);
    const startBlend = clamp(travelled / edge, 0, 1);
    const endBlend = clamp((total - travelled) / edge, 0, 1);
    if (startBlend < 1) point.width = startWidth * (1 - startBlend) + point.width * startBlend;
    if (endBlend < 1) point.width = endWidth * (1 - endBlend) + point.width * endBlend;
  });
  return result;
}

function normal(start: DrawingPoint, end: DrawingPoint) {
  const length = distance(start, end) || 1;
  return { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
}

function resolveNormal(points: readonly DynamicStrokePoint[], index: number) {
  return normal(points[Math.max(0, index - 1)]!, points[Math.min(points.length - 1, index + 1)]!);
}

function tangent(points: readonly DynamicStrokePoint[], index: number) {
  const previous = points[Math.max(0, index - 1)]!;
  const next = points[Math.min(points.length - 1, index + 1)]!;
  const length = distance(previous, next) || 1;
  return { x: (next.x - previous.x) / length, y: (next.y - previous.y) / length };
}

function needsRoundJoin(a: DrawingPoint, b: DrawingPoint, c: DrawingPoint, radius: number) {
  if (isSharp(a, b, c)) return true;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ex = c.x - b.x;
  const ey = c.y - b.y;
  const before = dx * dx + dy * dy;
  const after = ex * ex + ey * ey;
  // Compare radius * |sin(turn)| to the shorter segment without normalizing every sample.
  const offset = radius * (dx * ey - dy * ex);
  return offset * offset > before * after * Math.min(before, after);
}

function roundedJoin(
  center: DynamicStrokePoint,
  startNormal: DrawingPoint,
  endNormal: DrawingPoint,
  radius: number
) {
  const startAngle = Math.atan2(startNormal.y, startNormal.x);
  let delta = Math.atan2(endNormal.y, endNormal.x) - startAngle;
  while (delta < -Math.PI) delta += Math.PI * 2;
  while (delta >= Math.PI) delta -= Math.PI * 2;
  const steps = Math.max(2, Math.ceil(Math.abs(delta) / (Math.PI / 14)));
  return Array.from({ length: steps + 1 }, (_, step) => {
    const angle = startAngle + delta * (step / steps);
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

function cap(center: DynamicStrokePoint, start: number, end: number) {
  const points: DrawingPoint[] = [];
  const radius = Math.max(0.5, center.width / 2);
  for (let step = 1; step < 12; step += 1) {
    const angle = start + (end - start) * (step / 12);
    points.push({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
  }
  return points;
}

function dot(points: readonly DynamicStrokePoint[]) {
  const center = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), {
    x: 0,
    y: 0,
  });
  center.x /= points.length;
  center.y /= points.length;
  const radius = Math.max(0.5, ...points.map((point) => point.width / 2));
  return Array.from({ length: 20 }, (_, index) => {
    const angle = (Math.PI * 2 * index) / 20;
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

export function buildDrawingStrokeOutline(
  samples: readonly DrawingSample[],
  width: number,
  options: {
    readonly dynamicWidth: boolean;
    readonly preview?: boolean;
    readonly smoothingLevel?: number;
  }
): DrawingPoint[] {
  if (samples.length === 0) return [];
  const cacheKey = [
    width,
    options.dynamicWidth ? 1 : 0,
    options.preview ? 1 : 0,
    options.smoothingLevel ?? 10,
  ].join(':');
  return memoizeDrawingStrokeOutline(samples, cacheKey, () =>
    computeDrawingStrokeOutline(samples, width, options)
  );
}

function computeDrawingStrokeOutline(
  samples: readonly DrawingSample[],
  width: number,
  options: {
    readonly dynamicWidth: boolean;
    readonly preview?: boolean;
    readonly smoothingLevel?: number;
  }
): DrawingPoint[] {
  const points = stabilizeEndpoints(
    smooth(
      resolveDynamicPoints(samples, width, options.dynamicWidth),
      options.smoothingLevel ?? 10,
      options.preview ? PREVIEW_SMOOTHING_STEP_PX : SMOOTHING_STEP_PX
    )
  );
  // Until speed is known, start at the fast-stroke width and let motion open the tip.
  const tip = Math.max(8, width * MIN_WIDTH_RATIO);
  const length = points.reduce((sum, point, index) => {
    const previous = points[index - 1];
    const travelled = previous ? sum + distance(previous, point) : sum;
    if (options.dynamicWidth && point.width > tip && travelled < width) {
      const progress = travelled / width;
      point.width = tip + (point.width - tip) * progress * progress * (3 - 2 * progress);
    }
    return travelled;
  }, 0);
  if (
    points.length === 1 ||
    length <= Math.max(1, (options.dynamicWidth ? Math.min(width, tip) : width) * 0.2)
  )
    return dot(points);
  const left: DrawingPoint[] = [];
  const right: DrawingPoint[] = [];
  points.forEach((point, index) => {
    const previous = points[index - 1];
    const next = points[index + 1];
    const radius = Math.max(0.5, point.width / 2);
    if (previous && next && needsRoundJoin(previous, point, next, radius)) {
      const incoming = normal(previous, point);
      const outgoing = normal(point, next);
      const turn = incoming.x * outgoing.y - incoming.y * outgoing.x;
      // When the inner offset folds back, a reverse arc cancels the stroke's winding.
      // Route that edge through the centre and round only the exposed edge.
      const inner = turn > 0 ? left : right;
      const outer = turn > 0 ? right : left;
      const sign = turn > 0 ? -1 : 1;
      inner.push(
        { x: point.x - incoming.x * sign * radius, y: point.y - incoming.y * sign * radius },
        { x: point.x, y: point.y },
        { x: point.x - outgoing.x * sign * radius, y: point.y - outgoing.y * sign * radius }
      );
      outer.push(
        ...roundedJoin(
          point,
          { x: incoming.x * sign, y: incoming.y * sign },
          { x: outgoing.x * sign, y: outgoing.y * sign },
          radius
        )
      );
      return;
    }
    const resolved = resolveNormal(points, index);
    left.push({ x: point.x + resolved.x * radius, y: point.y + resolved.y * radius });
    right.push({ x: point.x - resolved.x * radius, y: point.y - resolved.y * radius });
  });
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const startTangent = tangent(points, 0);
  const endTangent = tangent(points, points.length - 1);
  const startAngle = Math.atan2(startTangent.y, startTangent.x);
  const endAngle = Math.atan2(endTangent.y, endTangent.x);
  return [
    ...left,
    ...cap(last, endAngle + Math.PI / 2, endAngle - Math.PI / 2),
    ...right.reverse(),
    ...cap(first, startAngle - Math.PI / 2, startAngle - (Math.PI * 3) / 2),
  ];
}
