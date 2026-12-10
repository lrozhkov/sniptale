import type { SceneBorderShape } from '../scene-border';
import type { GpuPreviewBorder, GpuPreviewLayer } from './gpu-preview-types';

/** Bind the sampled contour to a retained ink layer in the caller's coordinate space. */
export function setGpuPreviewBorder(
  layer: GpuPreviewLayer,
  shape: SceneBorderShape,
  windowClip: GpuPreviewBorder['windowClip']
) {
  if (shape.style === 'dotted') return false;
  const { bounds, width, radius, style, perimeter, start, end } = shape;
  layer.rect = {
    x: bounds.x - width / 2,
    y: bounds.y - width / 2,
    width: bounds.width + width,
    height: bounds.height + width,
  };
  layer.opacity = shape.opacity;
  layer.border = {
    bounds,
    width,
    radius,
    style,
    perimeter,
    start,
    end,
    dashOffset: shape.dashOffset ?? 0,
    windowClip,
  };
  return true;
}

/** The border pipeline shares the projection prefix of a regular layer uniform. */
export const borderUniformFields = `
  bounds: vec4f,
  stroke: vec4f,
  phase: vec4f,
  windowClip: vec4f,
`;

/** Leave the contour interior out of rasterization, including for mirrored axis-aligned cameras. */
export const gpuPreviewBorderVertex = `
@vertex fn vertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let axis = vec2f(u.inverse[0].x, u.inverse[1].y);
  let homogeneous = u.inverse[2].z;
  var innerMin = vec2f(0);
  var innerMax = vec2f(0);
  if (u.inverse[0].y == 0 && u.inverse[1].x == 0 && all(u.inverse[2].xy == vec2f(0))
      && all(axis != vec2f(0)) && homogeneous > 0) {
    let pixel = abs(axis / homogeneous * u.output.zw / u.output.xy);
    let inset = u.stroke.x + u.stroke.y * .5 + 2 * max(pixel.x, pixel.y);
    if (all(u.bounds.zw > vec2f(2 * inset))) {
      let translation = vec2f(u.inverse[0].z, u.inverse[1].z);
      let first = ((u.bounds.xy + inset) * homogeneous - translation) / axis / u.output.zw;
      let last = ((u.bounds.xy + u.bounds.zw - inset) * homogeneous - translation) / axis / u.output.zw;
      innerMin = clamp(min(first, last), vec2f(0), vec2f(1));
      innerMax = clamp(max(first, last), vec2f(0), vec2f(1));
    }
  }
  // The four rectangles partition the viewport. An empty hole restores full coverage.
  let sections = array<vec4f, 4>(
    vec4f(0, 0, 1, innerMin.y), vec4f(0, innerMax.y, 1, 1),
    vec4f(0, innerMin.y, innerMin.x, innerMax.y), vec4f(innerMax.x, innerMin.y, 1, innerMax.y)
  );
  let corners = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
    vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
  let section = sections[index / 6u];
  let uv = mix(section.xy, section.zw, corners[index % 6u]);
  return vec4f(uv * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
}
`;

export function writeGpuBorderUniforms(values: Float32Array, border: GpuPreviewBorder) {
  const { bounds, windowClip, width, radius, perimeter, style, start, end } = border;
  const clip = windowClip.rect;
  const pitch = perimeter / Math.max(1, Math.round(perimeter / (width * 5)));
  if (
    width <= 0 ||
    radius < 0 ||
    perimeter <= 0 ||
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    clip.width <= 0 ||
    clip.height <= 0 ||
    windowClip.radius < 0 ||
    end < start
  )
    throw new Error('GPU preview border geometry is unavailable.');
  values.set(
    [
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
      radius,
      width,
      perimeter,
      style === 'solid' ? 0 : 1,
      start,
      Math.min(1, end - start),
      border.dashOffset / pitch,
      windowClip.radius,
      clip.x,
      clip.y,
      clip.width,
      clip.height,
    ],
    28
  );
}

/** Clockwise contour distance starts at top center, as in the authored Canvas stroke. */
export const gpuPreviewBorderFragment = `
@group(0) @binding(2) var ink: texture_2d<f32>;
fn roundedDistance(point: vec2f, halfSize: vec2f, radius: f32) -> f32 {
  let r = clamp(radius, 0, min(halfSize.x, halfSize.y));
  let delta = abs(point) - halfSize + r;
  return length(max(delta, vec2f(0))) + min(max(delta.x, delta.y), 0) - r;
}
fn contourDistance(point: vec2f, halfSize: vec2f, r: f32, perimeter: f32) -> f32 {
  let straight = halfSize - r;
  let corner = abs(point) - straight;
  let arc = max(0, perimeter * .25 - straight.x - straight.y);
  var d: f32;
  if (corner.x > 0 && corner.y > 0 && r > 0) {
    d = straight.x + arc * atan2(corner.x, corner.y) / 1.57079632679;
  } else if (corner.y >= corner.x) {
    d = min(abs(point.x), straight.x);
  } else {
    d = straight.x + arc + straight.y - min(abs(point.y), straight.y);
  }
  if (point.y > 0) { return perimeter * .5 + select(d, -d, point.x >= 0); }
  return select(perimeter - d, d, point.x >= 0);
}
// Signed distance along a closed contour to the nearest end of an interval.
fn intervalDistance(distance: f32, start: f32, span: f32, period: f32) -> f32 {
  let halfSpan = span * .5;
  return abs(fract((distance - start - halfSpan) / period + .5) - .5) * period - halfSpan;
}
@fragment fn fragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let projected = sourcePoint(position.xy);
  let point = projected.xy / projected.z;
  let halfSize = u.bounds.zw * .5;
  let local = point - u.bounds.xy - halfSize;
  let radius = u.stroke.x;
  let halfWidth = u.stroke.y * .5;
  let perimeter = u.stroke.z;
  let style = u.stroke.w;
  let normal = roundedDistance(local, halfSize, radius);
  let along = contourDistance(local, halfSize, radius, perimeter);
  let pixel = max(max(length(dpdx(point)), length(dpdy(point))), .0001);
  let outer = roundedDistance(local, halfSize + halfWidth, select(0.0, radius + halfWidth, radius > 0));
  let inner = roundedDistance(local, max(halfSize - halfWidth, vec2f(0)), max(0, radius - halfWidth));
  var stroke = max(outer, -inner);
  if (style != 0) {
    let pitch = perimeter / max(1, round(perimeter / (u.stroke.y * 5)));
    let dash = intervalDistance(along, -u.phase.z * pitch, pitch * .6, pitch);
    stroke = max(stroke, dash);
  }
  if (u.phase.y < 1) {
    let reveal = intervalDistance(along, u.phase.x * perimeter, u.phase.y * perimeter, perimeter);
    if (style == 0) {
      stroke = select(stroke, length(vec2f(normal, reveal)) - halfWidth, reveal > 0);
    } else {
      stroke = max(stroke, reveal);
    }
  }
  let windowHalf = u.windowClip.zw * .5;
  let window = roundedDistance(point - u.windowClip.xy - windowHalf, windowHalf, u.phase.w);
  let clipAlpha = clamp(.5 - window / max(fwidth(window), .0001), 0, 1) * coverage(point);
  let alpha = clipAlpha * clamp(.5 - stroke / pixel, 0, 1) * u.options.y;
  let color = textureSampleLevel(ink, linearSampler, vec2f(.5), 0);
  return select(vec4f(0), color * alpha, projected.z > 0 && u.phase.y > 0);
}`;
