import { attachedAnimationBounds } from './attached-bounds.js';
import {
  ANIMATION_TEMPLATE_LIMITS,
  type AnimationArrowConnectorSide,
  type AnimationTemplate,
} from './types.js';
/** Font measurement uses the accepted resource in the sandbox, never a browser fallback font. */
export type AnimationTextMeasure = (text: string, fontSize: number) => number;
export type AnimationTextLayout = {
  text: string;
  fontSize: number;
  width: number;
  height: number;
  lines: readonly string[];
};

/** Fixed caption/callout reflow changes text and its box; it never changes scene anchors or pointer tips. */
export function layoutAnimationText(input: {
  text: string;
  width: number;
  fontSize: number;
  minFontSize: number;
  padding: number;
  lineHeight: number;
  maxLines: number;
  measure: AnimationTextMeasure;
}): AnimationTextLayout {
  const { width, padding, lineHeight, maxLines, measure } = input;
  if (
    ![width, input.fontSize, input.minFontSize, padding, lineHeight, maxLines].every(
      Number.isFinite
    ) ||
    width <= padding * 2 ||
    input.minFontSize <= 0 ||
    input.fontSize < input.minFontSize ||
    padding < 0 ||
    lineHeight <= 0 ||
    !Number.isSafeInteger(maxLines) ||
    maxLines < 1
  )
    throw new Error('Invalid animation text layout.');
  const available = width - padding * 2;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const wrap = (size: number) => {
    const lines: string[] = [];
    for (const paragraph of input.text.replace(/\r\n?/gu, '\n').split('\n')) {
      let line = '';
      for (const token of paragraph.match(/\S+|[^\S\n]+/gu) ?? []) {
        if (measure(line + token, size) <= available) {
          line += token;
          continue;
        }
        if (line.trim()) {
          lines.push(line.trimEnd());
          line = '';
        }
        if (!token.trim()) continue;
        for (const { segment } of segmenter.segment(token)) {
          if (line && measure(line + segment, size) > available) {
            lines.push(line);
            line = '';
          }
          line += segment;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  };
  const fits = (lines: readonly string[], size: number) =>
    lines.length <= maxLines && lines.every((line) => measure(line, size) <= available);
  let size = input.fontSize;
  let lines = wrap(size);
  if (!fits(lines, size)) {
    let low = input.minFontSize,
      high = size;
    const minimum = wrap(low);
    if (!fits(minimum, low))
      throw new Error('Animation text does not fit at the minimum font size.');
    lines = minimum;
    for (let step = 0; step < 16; step++) {
      const middle = (low + high) / 2;
      const candidate = wrap(middle);
      if (fits(candidate, middle)) {
        low = middle;
        lines = candidate;
      } else high = middle;
    }
    size = low;
  }
  return {
    text: lines.join('\n'),
    lines,
    fontSize: size,
    width: Math.max(
      1,
      Math.min(width, Math.max(...lines.map((line) => measure(line, size))) + padding * 2)
    ),
    height: lines.length * size * lineHeight + padding * 2,
  };
}

type AnimationPlacement = { x: number; y: number; width: number; height: number; rotation: number };

const MAX_RENDER_BOUND_DIMENSION = 1_000_000;
const SCENE_PX_AA_MARGIN = 2;

function clampAxisExpansion(
  baseMin: number,
  baseMax: number,
  targetMin: number,
  targetMax: number
): [number, number] {
  const nextMin = Math.min(baseMin, targetMin);
  const nextMax = Math.max(baseMax, targetMax);
  if (nextMax - nextMin <= MAX_RENDER_BOUND_DIMENSION) return [nextMin, nextMax];
  const baseSpan = baseMax - baseMin;
  if (baseSpan >= MAX_RENDER_BOUND_DIMENSION) return [baseMin, baseMax];
  const budget = MAX_RENDER_BOUND_DIMENSION - baseSpan;
  const needMin = baseMin - nextMin;
  const needMax = nextMax - baseMax;
  const totalNeed = needMin + needMax;
  if (totalNeed <= 0) return [baseMin, baseMax];
  const addMin = Math.floor((budget * needMin) / totalNeed);
  const addMax = Math.floor(Math.min(needMax, budget - addMin));
  const clampedMin = baseMin - addMin;
  const clampedMax = baseMax + addMax;
  if (clampedMax - clampedMin > MAX_RENDER_BOUND_DIMENSION) {
    const excess = clampedMax - clampedMin - MAX_RENDER_BOUND_DIMENSION;
    return addMax >= excess ? [clampedMin, clampedMax - excess] : [clampedMin + excess, clampedMax];
  }
  return [clampedMin, clampedMax];
}

/** Only raster bounds grow. The source object box and scene anchors retain their authored coordinates. */
export function resolveAnimationObjectRenderBounds(
  template: AnimationTemplate,
  controls: Readonly<Record<string, unknown>>,
  sceneScale?: { x: number; y: number } | undefined
) {
  const admittedSceneScale =
    sceneScale === undefined
      ? undefined
      : resolveSceneScale(sceneScale, 'Animation render bounds scene scale is invalid.');
  let x = 0,
    y = 0,
    right = template.animation.w,
    bottom = template.animation.h;
  for (const handle of template.objectLayout?.handles ?? []) {
    const px = controls[handle.xControl],
      py = controls[handle.yControl],
      padding = handle.padding ?? 16;
    if (
      typeof px !== 'number' ||
      typeof py !== 'number' ||
      !Number.isFinite(px) ||
      !Number.isFinite(py) ||
      Math.abs(px) > 1_000_000 ||
      Math.abs(py) > 1_000_000 ||
      !Number.isFinite(padding) ||
      padding < 0 ||
      padding > 256
    )
      throw new Error('Animation handle geometry is invalid.');
    x = Math.min(x, px - padding);
    y = Math.min(y, py - padding);
    right = Math.max(right, px + padding);
    bottom = Math.max(bottom, py + padding);
  }
  const attached = attachedAnimationBounds(template, controls);
  if (attached) {
    x = Math.min(x, Math.floor(attached.x) - 2);
    y = Math.min(y, Math.floor(attached.y) - 2);
    right = Math.max(right, Math.ceil(attached.right) + 2);
    bottom = Math.max(bottom, Math.ceil(attached.bottom) + 2);
  }
  const arrow = template.objectLayout?.arrow;
  let connectorPoints: Array<{ x: number; y: number }> | null = null;
  if (arrow?.connector) {
    const sx = controls[arrow.start.xControl],
      sy = controls[arrow.start.yControl],
      ex = controls[arrow.end.xControl],
      ey = controls[arrow.end.yControl],
      width = controls[arrow.widthControl],
      side = controls[arrow.connector.sideControl],
      bend = controls[arrow.connector.bendControl];
    if (
      typeof sx === 'number' &&
      typeof sy === 'number' &&
      typeof ex === 'number' &&
      typeof ey === 'number' &&
      typeof width === 'number' &&
      typeof bend === 'number' &&
      (side === 'left' || side === 'right' || side === 'top' || side === 'bottom') &&
      Number.isFinite(sx) &&
      Number.isFinite(sy) &&
      Number.isFinite(ex) &&
      Number.isFinite(ey) &&
      Number.isFinite(width) &&
      Number.isFinite(bend) &&
      width > 0 &&
      width <= 128 &&
      bend >= 0 &&
      bend <= 100
    ) {
      const connector = layoutAnimationConnector({
        tip: { x: sx, y: sy },
        boxCenter: { x: ex, y: ey },
        box: { width: arrow.connector.boxWidth, height: arrow.connector.boxHeight },
        width,
        side,
        bend,
      });
      connectorPoints = connector.points;
      const margin = Math.ceil(width) + 2;
      for (const point of connectorPoints) {
        x = Math.min(x, Math.floor(point.x) - margin);
        y = Math.min(y, Math.floor(point.y) - margin);
        right = Math.max(right, Math.ceil(point.x) + margin);
        bottom = Math.max(bottom, Math.ceil(point.y) + margin);
      }
    }
  }
  if (admittedSceneScale && arrow?.widthSpace === 'scene-px') {
    const sx = controls[arrow.start.xControl],
      sy = controls[arrow.start.yControl],
      ex = controls[arrow.end.xControl],
      ey = controls[arrow.end.yControl],
      width = controls[arrow.widthControl];
    if (
      typeof sx === 'number' &&
      typeof sy === 'number' &&
      typeof ex === 'number' &&
      typeof ey === 'number' &&
      typeof width === 'number' &&
      Number.isFinite(sx) &&
      Number.isFinite(sy) &&
      Number.isFinite(ex) &&
      Number.isFinite(ey) &&
      Number.isFinite(width) &&
      width > 0 &&
      width <= 128
    ) {
      let scaledX = x,
        scaledY = y,
        scaledRight = right,
        scaledBottom = bottom;
      const expandPoint = (px: number, py: number, mx: number, my: number) => {
        scaledX = Math.min(scaledX, Math.floor(px) - mx);
        scaledY = Math.min(scaledY, Math.floor(py) - my);
        scaledRight = Math.max(scaledRight, Math.ceil(px) + mx);
        scaledBottom = Math.max(scaledBottom, Math.ceil(py) + my);
      };
      const aaX = SCENE_PX_AA_MARGIN / admittedSceneScale.x;
      const aaY = SCENE_PX_AA_MARGIN / admittedSceneScale.y;
      if (arrow.connector) {
        if (connectorPoints && connectorPoints.length > 0) {
          const joinMarginX = Math.ceil(width / 2 / admittedSceneScale.x + aaX);
          const joinMarginY = Math.ceil(width / 2 / admittedSceneScale.y + aaY);
          for (const point of connectorPoints) {
            expandPoint(point.x, point.y, joinMarginX, joinMarginY);
          }
          for (let i = 0; i < connectorPoints.length - 1; i++) {
            const a = connectorPoints[i]!;
            const b = connectorPoints[i + 1]!;
            const vx = b.x - a.x;
            const vy = b.y - a.y;
            const len = Math.hypot(vx, vy);
            if (len < CONNECTOR_EPSILON) continue;
            const localWidth = compensateSegmentWidth(width, vx, vy, len, admittedSceneScale);
            const segMarginX = Math.ceil((localWidth / 2) * (Math.abs(vy) / len) + aaX);
            const segMarginY = Math.ceil((localWidth / 2) * (Math.abs(vx) / len) + aaY);
            expandPoint(a.x, a.y, segMarginX, segMarginY);
            expandPoint(b.x, b.y, segMarginX, segMarginY);
          }
        }
      } else {
        const dx = ex - sx;
        const dy = ey - sy;
        const length = Math.hypot(dx, dy);
        if (length >= CONNECTOR_EPSILON) {
          const localWidth = compensateSegmentWidth(width, dx, dy, length, admittedSceneScale);
          const absUx = Math.abs(dx) / length;
          const absUy = Math.abs(dy) / length;
          const headLength = Math.min(length, width * 4);
          const shaftLength = Math.max(0, length - headLength);
          const headBaseX = sx + (dx / length) * shaftLength;
          const headBaseY = sy + (dy / length) * shaftLength;
          const shaftMarginX = Math.ceil((localWidth / 2) * absUy + aaX);
          const shaftMarginY = Math.ceil((localWidth / 2) * absUx + aaY);
          const headMarginX = Math.ceil(localWidth * 1.5 * absUy + aaX);
          const headMarginY = Math.ceil(localWidth * 1.5 * absUx + aaY);
          expandPoint(sx, sy, shaftMarginX, shaftMarginY);
          expandPoint(headBaseX, headBaseY, headMarginX, headMarginY);
          expandPoint(ex, ey, Math.ceil(aaX), Math.ceil(aaY));
        }
      }
      if (arrow.marker) {
        const rawMarkerSize = controls[arrow.marker.sizeControl];
        if (
          typeof rawMarkerSize === 'number' &&
          Number.isFinite(rawMarkerSize) &&
          rawMarkerSize > 0 &&
          rawMarkerSize <= 128
        ) {
          const markerMarginX = Math.ceil(rawMarkerSize / 2 / admittedSceneScale.x + aaX);
          const markerMarginY = Math.ceil(rawMarkerSize / 2 / admittedSceneScale.y + aaY);
          expandPoint(sx, sy, markerMarginX, markerMarginY);
        }
      }
      [x, right] = clampAxisExpansion(x, right, scaledX, scaledRight);
      [y, bottom] = clampAxisExpansion(y, bottom, scaledY, scaledBottom);
    }
  }
  return { x, y, width: right - x, height: bottom - y };
}
/** Express raster bounds in the authored animation plane without clipping external handles. */
export function resolveAnimationObjectBitmapBounds(
  template: AnimationTemplate,
  bounds: ReturnType<typeof resolveAnimationObjectRenderBounds>
) {
  return {
    x: bounds.x / template.animation.w,
    y: bounds.y / template.animation.h,
    width: bounds.width / template.animation.w,
    height: bounds.height / template.animation.h,
  };
}

function checkPlacement(placement: AnimationPlacement, point: { x: number; y: number }) {
  if (
    !Object.values(placement).every(Number.isFinite) ||
    placement.width <= 0 ||
    placement.height <= 0 ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y)
  )
    throw new Error('Animation placement is invalid.');
}
/** Inverse of the same object placement used to draw the bitmap and its editor handles. */
export function mapAnimationScenePoint(
  template: AnimationTemplate,
  placement: AnimationPlacement,
  point: { x: number; y: number }
) {
  checkPlacement(placement, point);
  const dx = point.x - placement.x - placement.width / 2,
    dy = point.y - placement.y - placement.height / 2;
  const cos = Math.cos(placement.rotation),
    sin = Math.sin(placement.rotation);
  return {
    x: ((dx * cos + dy * sin + placement.width / 2) * template.animation.w) / placement.width,
    y: ((-dx * sin + dy * cos + placement.height / 2) * template.animation.h) / placement.height,
  };
}
/** Map an authored local point to the scene before its shared camera/3D projection. */
export function mapAnimationObjectPoint(
  template: AnimationTemplate,
  placement: AnimationPlacement,
  point: { x: number; y: number }
) {
  checkPlacement(placement, point);
  const dx = (point.x * placement.width) / template.animation.w - placement.width / 2,
    dy = (point.y * placement.height) / template.animation.h - placement.height / 2;
  const cos = Math.cos(placement.rotation),
    sin = Math.sin(placement.rotation);
  return {
    x: placement.x + placement.width / 2 + dx * cos - dy * sin,
    y: placement.y + placement.height / 2 + dx * sin + dy * cos,
  };
}

/** A fixed triangle follows the box edge while its scene-bound tip remains unchanged. */
export function layoutAnimationPointer(
  box: { width: number; height: number },
  tip: { x: number; y: number },
  width: number
) {
  if (
    ![box.width, box.height, tip.x, tip.y, width].every(Number.isFinite) ||
    box.width <= 0 ||
    box.height <= 0 ||
    width <= 0
  )
    throw new Error('Animation pointer geometry is invalid.');
  const cx = box.width / 2,
    cy = box.height / 2,
    dx = tip.x - cx,
    dy = tip.y - cy;
  if (tip.x >= 0 && tip.x <= box.width && tip.y >= 0 && tip.y <= box.height)
    return { position: { x: cx, y: cy }, scale: { x: 0, y: 0 }, rotation: 0 };
  const tx = dx === 0 ? Infinity : cx / Math.abs(dx),
    ty = dy === 0 ? Infinity : cy / Math.abs(dy),
    amount = Math.min(tx, ty);
  let x = cx + dx * amount,
    y = cy + dy * amount;
  const thickness = Math.min(width, tx < ty ? box.height : box.width);
  if (tx < ty) y = Math.max(thickness / 2, Math.min(box.height - thickness / 2, y));
  else x = Math.max(thickness / 2, Math.min(box.width - thickness / 2, x));
  return {
    position: { x, y },
    scale: { x: thickness * 100, y: Math.hypot(tip.x - x, tip.y - y) * 100 },
    rotation: (Math.atan2(tip.y - y, tip.x - x) * 180) / Math.PI - 90,
  };
}

const SCENE_SCALE_MAX = ANIMATION_TEMPLATE_LIMITS.dimension;
const SCENE_SCALE_MIN = 1 / SCENE_SCALE_MAX;

function resolveSceneScale(
  sceneScale: { x: number; y: number } | undefined,
  errorMessage: string
): { x: number; y: number } {
  if (sceneScale === undefined) return { x: 1, y: 1 };
  if (
    !Number.isFinite(sceneScale.x) ||
    !Number.isFinite(sceneScale.y) ||
    sceneScale.x < SCENE_SCALE_MIN ||
    sceneScale.x > SCENE_SCALE_MAX ||
    sceneScale.y < SCENE_SCALE_MIN ||
    sceneScale.y > SCENE_SCALE_MAX
  )
    throw new Error(errorMessage);
  return { x: sceneScale.x, y: sceneScale.y };
}

function compensateSegmentWidth(
  width: number,
  vx: number,
  vy: number,
  len: number,
  scale: { x: number; y: number }
): number {
  if (scale.x === 1 && scale.y === 1) return width;
  const ux = vx / len;
  const uy = vy / len;
  const normalStretch = (scale.x * scale.y) / Math.hypot(scale.x * ux, scale.y * uy);
  return width / normalStretch;
}

/** A unit shaft and triangle are authored in Lottie. The host only binds their fixed endpoint geometry. */
export function layoutAnimationArrow(
  start: { x: number; y: number },
  end: { x: number; y: number },
  width: number,
  sceneScale?: { x: number; y: number } | undefined
) {
  if (![start.x, start.y, end.x, end.y, width].every(Number.isFinite) || width <= 0 || width > 128)
    throw new Error('Animation arrow geometry is invalid.');
  const scale = resolveSceneScale(sceneScale, 'Animation arrow geometry is invalid.');
  const dx = end.x - start.x,
    dy = end.y - start.y,
    length = Math.hypot(dx, dy);
  const headLength = Math.min(length, width * 4),
    shaftLength = Math.max(0, length - headLength);
  const localWidth = length === 0 ? 0 : compensateSegmentWidth(width, dx, dy, length, scale);
  return {
    position: { ...start },
    rotation: length === 0 ? 0 : (Math.atan2(dy, dx) * 180) / Math.PI - 90,
    shaftScale: { x: length === 0 ? 0 : localWidth * 100, y: shaftLength * 100 },
    headPosition: { x: 0, y: shaftLength },
    headScale: { x: length === 0 ? 0 : localWidth * 300, y: headLength * 100 },
  };
}

const CONNECTOR_SIDES: ReadonlySet<string> = new Set(['left', 'right', 'top', 'bottom']);
const CONNECTOR_EPSILON = 1e-6;

/** Deterministic unit-shaft connector leaving the selected panel edge outside the plate to the fixed tip. */
export function layoutAnimationConnector(input: {
  tip: { x: number; y: number };
  boxCenter: { x: number; y: number };
  box: { width: number; height: number };
  width: number;
  side: AnimationArrowConnectorSide;
  bend: number;
  sceneScale?: { x: number; y: number } | undefined;
  markerRadius?: number | undefined;
}) {
  const { tip, boxCenter, box, width, side, bend, sceneScale } = input;
  const markerRadius = input.markerRadius ?? 0;
  if (
    ![
      tip.x,
      tip.y,
      boxCenter.x,
      boxCenter.y,
      box.width,
      box.height,
      width,
      bend,
      markerRadius,
    ].every(Number.isFinite) ||
    box.width <= 0 ||
    box.height <= 0 ||
    width <= 0 ||
    width > 128 ||
    !CONNECTOR_SIDES.has(side) ||
    bend < 0 ||
    bend > 100 ||
    markerRadius < 0 ||
    markerRadius > 128
  )
    throw new Error('Animation connector geometry is invalid.');
  const scale = resolveSceneScale(sceneScale, 'Animation connector geometry is invalid.');
  const trimPolylineLengths = (
    legs: ReadonlyArray<{
      from: { x: number; y: number };
      to: { x: number; y: number };
      len: number;
    }>
  ): number[] => {
    const drawn = legs.map((leg) => leg.len);
    if (markerRadius <= 0) return drawn;
    for (let i = legs.length - 1; i >= 0; i--) {
      const { from, to, len } = legs[i]!;
      if (len < CONNECTOR_EPSILON) {
        drawn[i] = 0;
        continue;
      }
      const ax = scale.x * (from.x - tip.x);
      const ay = scale.y * (from.y - tip.y);
      const distA = Math.hypot(ax, ay);
      if (distA <= markerRadius) {
        drawn[i] = 0;
        if (distA === markerRadius) break;
        continue;
      }
      const dx = scale.x * (to.x - from.x);
      const dy = scale.y * (to.y - from.y);
      const sceneLen = Math.hypot(dx, dy);
      if (sceneLen < CONNECTOR_EPSILON) {
        drawn[i] = 0;
        break;
      }
      const ux = dx / sceneLen;
      const uy = dy / sceneLen;
      const bx = scale.x * (to.x - tip.x);
      const by = scale.y * (to.y - tip.y);
      const bProj = bx * ux + by * uy;
      const pPerp = bx * uy - by * ux;
      const chord = Math.sqrt(Math.max(0, (markerRadius - pPerp) * (markerRadius + pPerp)));
      const t = Math.max(0, Math.min(1, 1 - (bProj + chord) / sceneLen));
      drawn[i] = len * t;
      break;
    }
    return drawn;
  };
  const horizontalFirst = side === 'left' || side === 'right';
  const headJoinScale = horizontalFirst
    ? { x: (width / scale.y) * 100, y: (width / scale.x) * 100 }
    : { x: (width / scale.x) * 100, y: (width / scale.y) * 100 };
  const worldJoinScale = { x: (width / scale.x) * 100, y: (width / scale.y) * 100 };
  const halfWidth = box.width / 2;
  const halfHeight = box.height / 2;
  const anchor =
    side === 'left'
      ? { x: boxCenter.x - halfWidth, y: boxCenter.y }
      : side === 'right'
        ? { x: boxCenter.x + halfWidth, y: boxCenter.y }
        : side === 'top'
          ? { x: boxCenter.x, y: boxCenter.y - halfHeight }
          : { x: boxCenter.x, y: boxCenter.y + halfHeight };
  const normal =
    side === 'left'
      ? { x: -1, y: 0 }
      : side === 'right'
        ? { x: 1, y: 0 }
        : side === 'top'
          ? { x: 0, y: -1 }
          : { x: 0, y: 1 };
  const tangent = { x: -normal.y, y: normal.x };
  const dx = tip.x - anchor.x;
  const dy = tip.y - anchor.y;
  const distance = Math.hypot(dx, dy);
  const insidePanel =
    tip.x >= boxCenter.x - halfWidth &&
    tip.x <= boxCenter.x + halfWidth &&
    tip.y >= boxCenter.y - halfHeight &&
    tip.y <= boxCenter.y + halfHeight;
  const emptyExtra = () => ({
    position: { ...tip },
    rotation: 0,
    scale: { x: 0, y: 0 },
    joinPosition: { ...tip },
    joinScale: { x: 0, y: 0 },
  });
  if (insidePanel || distance < CONNECTOR_EPSILON) {
    return {
      position: anchor,
      rotation: 0,
      shaftScale: { x: 0, y: 0 },
      headPosition: { x: 0, y: 0 },
      headScale: { x: 0, y: 0 },
      segment2Position: { ...tip },
      segment2Rotation: 0,
      segment2Scale: { x: 0, y: 0 },
      extraSegments: [emptyExtra(), emptyExtra()],
      points: [] as Array<{ x: number; y: number }>,
    };
  }
  const toWorld = (u: number, v: number) => ({
    x: anchor.x + normal.x * u + tangent.x * v,
    y: anchor.y + normal.y * u + tangent.y * v,
  });
  const tu = dx * normal.x + dy * normal.y;
  const tv = dx * tangent.x + dy * tangent.y;
  const ratio = bend / 100;
  const angle = (vx: number, vy: number) => (Math.atan2(vy, vx) * 180) / Math.PI - 90;

  if (tu > CONNECTOR_EPSILON) {
    const elbow = ratio > 0 ? toWorld(tu * ratio, 0) : anchor;
    const s1x = elbow.x - anchor.x;
    const s1y = elbow.y - anchor.y;
    const len1 = Math.hypot(s1x, s1y);
    const s2x = tip.x - elbow.x;
    const s2y = tip.y - elbow.y;
    const len2 = Math.hypot(s2x, s2y);
    const hasSeg1 = len1 >= CONNECTOR_EPSILON;
    const [drawnLen1, drawnLen2] = trimPolylineLengths([
      { from: anchor, to: elbow, len: len1 },
      { from: elbow, to: tip, len: len2 },
    ]) as [number, number];
    const activeSeg1 = drawnLen1 >= CONNECTOR_EPSILON;
    const activeSeg2 = drawnLen2 >= CONNECTOR_EPSILON;
    return {
      position: anchor,
      rotation: activeSeg1 ? angle(s1x, s1y) : 0,
      shaftScale: {
        x: activeSeg1 ? compensateSegmentWidth(width, s1x, s1y, len1, scale) * 100 : 0,
        y: activeSeg1 ? drawnLen1 * 100 : 0,
      },
      headPosition: { x: 0, y: activeSeg1 ? drawnLen1 : 0 },
      headScale: activeSeg1 && activeSeg2 ? { ...headJoinScale } : { x: 0, y: 0 },
      segment2Position: hasSeg1 ? elbow : anchor,
      segment2Rotation: activeSeg2 ? angle(s2x, s2y) : 0,
      segment2Scale: {
        x: activeSeg2 ? compensateSegmentWidth(width, s2x, s2y, len2, scale) * 100 : 0,
        y: activeSeg2 ? drawnLen2 * 100 : 0,
      },
      extraSegments: [emptyExtra(), emptyExtra()],
      points: hasSeg1 ? [anchor, elbow, { ...tip }] : [anchor, { ...tip }],
    };
  }

  // Adjacent-side or opposite-side tip: route strictly outside the plate around the nearer corner(s).
  const depth = side === 'left' || side === 'right' ? box.width : box.height;
  const halfSpan = side === 'left' || side === 'right' ? halfHeight : halfWidth;
  const minClearance = Math.max(12, width * 3);
  const extraClearance = Math.min(48, Math.max(24, Math.min(box.width, box.height) * 0.5));
  const clearance = minClearance + extraClearance * ratio;
  const sign = tv < -CONNECTOR_EPSILON ? -1 : 1;
  const vClear = sign * (halfSpan + clearance);

  const p0 = anchor;
  const p1 = toWorld(clearance, 0);
  const p2 = toWorld(clearance, vClear);
  const points: Array<{ x: number; y: number }> = [p0, p1, p2];
  if (sign * tv < halfSpan + clearance - CONNECTOR_EPSILON) {
    const u3 = tu < -depth ? Math.max(tu, -depth - clearance) : tu;
    points.push(toWorld(u3, vClear));
  }
  points.push({ ...tip });

  const legs = points.slice(0, -1).map((from, index) => {
    const to = points[index + 1]!;
    return { from, to, len: Math.hypot(to.x - from.x, to.y - from.y) };
  });
  const drawnLengths = trimPolylineLengths(legs);

  const segmentOf = (index: number) => {
    const { from, to, len } = legs[index]!;
    const vx = to.x - from.x;
    const vy = to.y - from.y;
    const drawnLen = drawnLengths[index]!;
    const active = drawnLen >= CONNECTOR_EPSILON;
    return {
      position: from,
      rotation: active ? angle(vx, vy) : 0,
      scale: {
        x: active ? compensateSegmentWidth(width, vx, vy, len, scale) * 100 : 0,
        y: active ? drawnLen * 100 : 0,
      },
      length: drawnLen,
      active,
    };
  };

  const seg1 = segmentOf(0);
  const seg2 = segmentOf(1);
  let prevActive = seg2.active;
  const extraSegments = [0, 1].map((index) => {
    const legIdx = index + 2;
    if (legIdx >= legs.length) return emptyExtra();
    const seg = segmentOf(legIdx);
    const joinActive = prevActive && seg.active;
    prevActive = seg.active;
    return {
      position: seg.position,
      rotation: seg.rotation,
      scale: seg.scale,
      joinPosition: seg.position,
      joinScale: joinActive ? { ...worldJoinScale } : { x: 0, y: 0 },
    };
  });

  return {
    position: seg1.position,
    rotation: seg1.rotation,
    shaftScale: seg1.scale,
    headPosition: { x: 0, y: seg1.active ? seg1.length : 0 },
    headScale: seg1.active && seg2.active ? { ...headJoinScale } : { x: 0, y: 0 },
    segment2Position: seg2.position,
    segment2Rotation: seg2.rotation,
    segment2Scale: seg2.scale,
    extraSegments,
    points,
  };
}

export type AnimationConnectorSegmentInterval = {
  active: boolean;
  start: number;
  end: number;
};

/** Smooth deterministic [0, 1] path progress: cubic ease-out entrance, stationary hold, smoothstep exit. */
export function resolveAnimationPathProgress(
  frame: number,
  timing: { enterStart: number; enterEnd: number; exitStart: number; exitEnd: number }
): number {
  const { enterStart, enterEnd, exitStart, exitEnd } = timing;
  if (
    ![frame, enterStart, enterEnd, exitStart, exitEnd].every(Number.isFinite) ||
    enterEnd <= enterStart ||
    exitStart < enterEnd ||
    exitEnd <= exitStart
  )
    throw new Error('Animation path timing is invalid.');
  if (frame <= enterStart || frame >= exitEnd) return 0;
  if (frame < enterEnd) {
    const p = (frame - enterStart) / (enterEnd - enterStart);
    return 1 - (1 - p) ** 3;
  }
  if (frame <= exitStart) return 1;
  const p = (frame - exitStart) / (exitEnd - exitStart);
  return 1 - p * p * (3 - 2 * p);
}

/** Partition [0, 1] across nonzero connector segments in proportion to each segment's arc length. */
export function resolveAnimationConnectorProgress(segmentLengths: readonly number[]): {
  totalLength: number;
  segments: AnimationConnectorSegmentInterval[];
  sample(globalProgress: number): { segments: number[]; joins: boolean[] };
} {
  if (segmentLengths.some((length) => !Number.isFinite(length) || length < 0))
    throw new Error('Animation connector segment lengths are invalid.');
  const totalLength = segmentLengths.reduce(
    (sum, length) => (length >= CONNECTOR_EPSILON ? sum + length : sum),
    0
  );
  let cursor = 0;
  const segments: AnimationConnectorSegmentInterval[] = segmentLengths.map((length) => {
    if (totalLength < CONNECTOR_EPSILON || length < CONNECTOR_EPSILON)
      return { active: false, start: 0, end: 0 };
    const start = cursor / totalLength;
    cursor += length;
    const end = cursor / totalLength;
    return { active: true, start, end };
  });
  return {
    totalLength,
    segments,
    sample(globalProgress: number) {
      const g = Math.max(0, Math.min(1, Number.isFinite(globalProgress) ? globalProgress : 0));
      const sampledSegments = segments.map((interval) => {
        if (!interval.active) return 0;
        const span = interval.end - interval.start;
        if (span <= CONNECTOR_EPSILON) return g >= interval.end ? 1 : 0;
        return Math.max(0, Math.min(1, (g - interval.start) / span));
      });
      const joins: boolean[] = [];
      for (let i = 0; i < segments.length - 1; i++) {
        const current = segments[i]!;
        const hasLaterActive = segments.slice(i + 1).some((next) => next.active);
        joins.push(current.active && hasLaterActive && g >= current.end - CONNECTOR_EPSILON);
      }
      return { segments: sampledSegments, joins };
    },
  };
}
