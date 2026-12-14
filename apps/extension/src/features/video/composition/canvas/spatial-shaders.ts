/** Fixed local shaders: no external effect programs or dynamic source input. */
export const REVIEW_SPATIAL_VERTEX = `
attribute vec2 position;
void main() {
  gl_Position = vec4(position.x * 2.0 - 1.0, 1.0 - position.y * 2.0, 0.0, 1.0);
}`;

/** Exact level-zero path selected only when the CPU bound excludes filtering everywhere. */
export const REVIEW_SPATIAL_BASE_FRAGMENT = `
precision highp float;
uniform highp sampler2D surface0;
uniform mat3 inverseProjection;
uniform vec2 outputSize;
uniform vec2 outputPixelScale;
uniform vec4 sourceRect;
uniform vec2 sourceRasterSize;
vec4 transparentSample(highp sampler2D image, vec2 point, vec2 size) {
  vec2 coverage = clamp(point * size + 0.5, 0.0, 1.0)
                 * clamp((1.0 - point) * size + 0.5, 0.0, 1.0);
  return texture2D(image, point) * coverage.x * coverage.y;
}
void main() {
  vec2 point = vec2(gl_FragCoord.x * outputPixelScale.x, outputSize.y - gl_FragCoord.y * outputPixelScale.y);
  vec3 projected = inverseProjection * vec3(point, 1.0);
  if (projected.z <= 0.000001) { gl_FragColor = vec4(0.0); return; }
  vec2 scenePoint = projected.xy / projected.z;
  vec2 uv = (scenePoint - sourceRect.xy) / sourceRect.zw;
  gl_FragColor = transparentSample(surface0, uv, sourceRasterSize);
}`;

export const REVIEW_SPATIAL_FRAGMENT = `
precision highp float;
uniform highp sampler2D surface0;
uniform highp sampler2D surface1;
uniform highp sampler2D surface2;
uniform highp sampler2D surface3;
uniform highp sampler2D surface4;
uniform highp sampler2D surface5;
uniform highp sampler2D surface6;
uniform highp sampler2D surface7;
uniform mat3 inverseProjection;
uniform mat3 inversePlane;
uniform vec2 levelSize[8];
uniform vec2 outputSize;
uniform vec2 outputPixelScale;
uniform vec4 sourceRect;
uniform vec2 sourceRasterSize;
uniform vec4 windowRect;
uniform vec2 depthAxis;
uniform vec4 focusA;
uniform vec4 focusB;
uniform vec4 blurSettings;
uniform vec2 modes;
vec2 uv;
vec2 scenePoint;
float blurAmount(vec4 focus, float softness, float mode) {
  vec3 local = inversePlane * vec3(scenePoint, 1.0);
  vec2 point = (local.xy / local.z - windowRect.xy) / windowRect.zw;
  vec2 delta = (point - focus.xy) * windowRect.zw / length(windowRect.zw);
  float distance = mode < 0.5 ? length(delta) : abs(dot(delta, depthAxis));
  if (mode > 1.5) distance = abs(dot(point * windowRect.zw / length(windowRect.zw), depthAxis) + focus.x);
  return smoothstep(focus.z * 0.5, focus.z * 0.5 + max(0.005, softness), distance) * focus.w;
}
// LINEAR edge texels blend with transparent neighbors instead of extending CLAMP_TO_EDGE.
vec4 transparentSample(highp sampler2D image, vec2 point, vec2 size) {
  vec2 coverage = clamp(point * size + 0.5, 0.0, 1.0)
                 * clamp((1.0 - point) * size + 0.5, 0.0, 1.0);
  return texture2D(image, point) * coverage.x * coverage.y;
}
// Smooth reconstruction avoids moving tent-shaped peaks in magnified blur levels.
vec4 smoothLevel(highp sampler2D image, vec2 size) {
  vec2 pixel = uv * size - 0.5;
  vec2 fraction = fract(pixel);
  vec2 f2 = fraction * fraction;
  vec2 f3 = f2 * fraction;
  vec2 w0 = (1.0 - 3.0 * fraction + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * fraction + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 left = w0 + w1;
  vec2 right = w2 + w3;
  vec2 first = (floor(pixel) - 0.5 + w1 / left) / size;
  vec2 second = (floor(pixel) + 1.5 + w3 / right) / size;
  vec4 color = transparentSample(image, first, size) * left.x * left.y
       + transparentSample(image, vec2(second.x, first.y), size) * right.x * left.y
       + transparentSample(image, vec2(first.x, second.y), size) * left.x * right.y
       + transparentSample(image, second, size) * right.x * right.y;
  return vec4(color.a - color.rgb, color.a);
}
// Interpolated low-pass levels remove sparse-tap ghosts and the retained sharp center.
vec4 filtered(float level) {
  if (level <= 0.0) return transparentSample(surface0, uv, levelSize[0]);
  if (level < 1.0) return mix(transparentSample(surface0, uv, levelSize[0]),
                              smoothLevel(surface1, levelSize[1]), level);
  if (level < 2.0) return mix(smoothLevel(surface1, levelSize[1]), smoothLevel(surface2, levelSize[2]), level - 1.0);
  if (level < 3.0) return mix(smoothLevel(surface2, levelSize[2]), smoothLevel(surface3, levelSize[3]), level - 2.0);
  if (level < 4.0) return mix(smoothLevel(surface3, levelSize[3]), smoothLevel(surface4, levelSize[4]), level - 3.0);
  if (level < 5.0) return mix(smoothLevel(surface4, levelSize[4]), smoothLevel(surface5, levelSize[5]), level - 4.0);
  if (level < 6.0) return mix(smoothLevel(surface5, levelSize[5]), smoothLevel(surface6, levelSize[6]), level - 5.0);
  return mix(smoothLevel(surface6, levelSize[6]), smoothLevel(surface7, levelSize[7]), min(1.0, level - 6.0));
}
vec2 sourcePoint(vec2 point) {
  vec3 p = inverseProjection * vec3(point, 1.0);
  return p.xy / p.z;
}
void main() {
  vec2 point = vec2(gl_FragCoord.x * outputPixelScale.x, outputSize.y - gl_FragCoord.y * outputPixelScale.y);
  vec3 projected = inverseProjection * vec3(point, 1.0);
  if (projected.z <= 0.000001) { gl_FragColor = vec4(0.0); return; }
  scenePoint = projected.xy / projected.z;
  uv = (scenePoint - sourceRect.xy) / sourceRect.zw;
  float blur = blurAmount(focusA, blurSettings.x, modes.x) + blurAmount(focusB, blurSettings.y, modes.y);
  vec2 sourceDensity = sourceRasterSize / sourceRect.zw;
  float radius = blur * 24.0 * outputSize.x / 1920.0 * max(sourceDensity.x, sourceDensity.y);
  vec2 center = scenePoint;
  float footprint = max(length((sourcePoint(point + vec2(outputPixelScale.x, 0.0)) - center) * sourceDensity),
                        length((sourcePoint(point + vec2(0.0, outputPixelScale.y)) - center) * sourceDensity));
  float level = log2(max(1.0, max(footprint, radius)));
  gl_FragColor = filtered(level);
}`;

export const REVIEW_SPATIAL_FILTER_VERTEX = `
attribute vec2 position;
varying vec2 uv;
void main() {
  uv = position;
  gl_Position = vec4(position * 2.0 - 1.0, 0.0, 1.0);
}`;

export const REVIEW_SPATIAL_FILTER_FRAGMENT = `
precision highp float;
uniform highp sampler2D surface;
uniform vec2 texelSize;
uniform bool sourceEncoded;
varying vec2 uv;
// Pair the exact binomial taps after resolving the fractional texel phase.
// Fixed offsets are not equivalent when a reduced pixel falls between source texels.
vec4 transparentTap(vec2 point) {
  vec2 size = 1.0 / texelSize;
  vec2 coverage = clamp(point * size + 0.5, 0.0, 1.0)
                 * clamp((1.0 - point) * size + 0.5, 0.0, 1.0);
  return texture2D(surface, point) * coverage.x * coverage.y;
}
vec4 row(float y, vec3 x, vec3 weight) {
  return transparentTap(vec2(x.x, y)) * weight.x
       + transparentTap(vec2(x.y, y)) * weight.y
       + transparentTap(vec2(x.z, y)) * weight.z;
}
void main() {
  vec2 pixel = uv / texelSize - 0.5;
  vec2 phase = fract(pixel);
  vec2 firstWeight = (5.0 - 4.0 * phase) / 16.0;
  vec2 lastWeight = (1.0 + 4.0 * phase) / 16.0;
  vec2 first = (floor(pixel) - 1.5 + (4.0 - 3.0 * phase) / (5.0 - 4.0 * phase)) * texelSize;
  vec2 middle = (floor(pixel) + 0.5 + (4.0 + 2.0 * phase) / 10.0) * texelSize;
  vec2 last = (floor(pixel) + 2.5 + phase / (1.0 + 4.0 * phase)) * texelSize;
  vec3 x = vec3(first.x, middle.x, last.x);
  vec3 weight = vec3(firstWeight.x, 0.625, lastWeight.x);
  vec4 color = row(first.y, x, weight) * firstWeight.y
             + row(middle.y, x, weight) * 0.625
             + row(last.y, x, weight) * lastWeight.y;
  // Store absorption relative to alpha: faint dark-on-white details stay near
  // zero, where half-float retains their contrast instead of rounding it away.
  gl_FragColor = sourceEncoded ? color : vec4(color.a - color.rgb, color.a);
}`;
