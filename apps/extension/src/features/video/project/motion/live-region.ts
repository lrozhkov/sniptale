import { liveFields, isLiveField } from '@sniptale/runtime-contracts/video/rectangle';
import { isRecord, isBoundedNumber } from '../validation/primitives';
import { parseMediaSourceCrop, type MediaSourceCrop } from '../media-crop';

export type LiveValues = Record<keyof typeof liveFields, number>;
export type NativeLiveRegion = LiveValues & { assetId: string; sourceInstanceId: string };

export function liveValues(value: unknown): LiveValues | null | undefined {
  if (!isRecord(value)) return null;
  const { sourceX, sourceY, sourceWidth, sourceHeight, shadow } = value;
  if (!Object.keys(value).some(isLiveField)) return undefined;
  if (
    !isBoundedNumber(sourceX, 0, 1) ||
    !isBoundedNumber(sourceY, 0, 1) ||
    !isBoundedNumber(sourceWidth, liveFields.sourceWidth.min, 1) ||
    !isBoundedNumber(sourceHeight, liveFields.sourceHeight.min, 1) ||
    !isBoundedNumber(shadow, 0, 1) ||
    sourceX + sourceWidth > 1 ||
    sourceY + sourceHeight > 1
  )
    return null;
  return { sourceX, sourceY, sourceWidth, sourceHeight, shadow };
}

export function validNativeLive(value: unknown): value is NativeLiveRegion {
  if (!isRecord(value) || !liveValues(value)) return false;
  const identity = (id: unknown) =>
    typeof id === 'string' && id.trim() === id && id.length > 0 && id.length <= 512;
  return (
    identity(value['assetId']) &&
    identity(value['sourceInstanceId']) &&
    Object.keys(value).every((k) => isLiveField(k) || k === 'assetId' || k === 'sourceInstanceId')
  );
}

export function acceptsLiveMotion(live: boolean, keys: unknown) {
  return !isRecord(keys) || !Object.keys(keys).some((k) => (live ? k === 'fill' : isLiveField(k)));
}

/** Fail closed for a moving sample crossing a crop. Reserve the filter footprint at cut edges. */
export function liveSourceRect(
  frame: Partial<LiveValues>,
  source: { width: number; height: number },
  crop?: MediaSourceCrop
) {
  const area = parseMediaSourceCrop({
    x: frame.sourceX,
    y: frame.sourceY,
    width: frame.sourceWidth,
    height: frame.sourceHeight,
  });
  if (!area || !(source.width > 0 && source.height > 0)) return null;
  if (!crop) return area;
  const limits = liveSourceLimits(source, crop);
  return area.x >= limits.left &&
    area.x + area.width <= limits.right &&
    area.y >= limits.top &&
    area.y + area.height <= limits.bottom
    ? area
    : null;
}

/** Keep the sampling kernel inside the visible source in both the picker and the renderer. */
export function liveSourceLimits(source: { width: number; height: number }, crop: MediaSourceCrop) {
  const min = (low: number, pixels: number) =>
    low > 0 ? (Math.ceil(low * pixels) + 1) / pixels : 0;
  const max = (high: number, pixels: number) =>
    high < 1 ? (Math.floor(high * pixels) - 1) / pixels : 1;
  return {
    left: min(crop.x, source.width),
    right: max(crop.x + crop.width, source.width),
    top: min(crop.y, source.height),
    bottom: max(crop.y + crop.height, source.height),
  };
}

type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
type LabelBox = Rect & { rotation: number };

/** A parented title paints inside this viewport aperture, including shadows and animated ink. */
export function labelAperture(box: LabelBox, plane: Size): Rect {
  const cos = Math.abs(Math.cos(box.rotation));
  const sin = Math.abs(Math.sin(box.rotation));
  const w = box.width * plane.width;
  const h = box.height * plane.height;
  const width = w * cos + h * sin;
  const height = w * sin + h * cos;
  return {
    x: box.x * plane.width + (w - width) / 2,
    y: box.y * plane.height + (h - height) / 2,
    width,
    height,
  };
}

export interface FlatSource {
  plane: Size;
  source: Size;
  video: Rect;
}

/** Admit only a known flat source mapping with clear space for edge filtering on both planes. */
export function clearOfLabel(frame: Partial<LiveValues>, label: LabelBox, mapping: FlatSource) {
  const { plane, source, video } = mapping;
  const sample = liveSourceRect(frame, source);
  if (!sample || !(video.width > 0 && video.height > 0 && plane.width > 0 && plane.height > 0))
    return false;
  const box = labelAperture(label, plane);
  const x = video.x + sample.x * video.width;
  const y = video.y + sample.y * video.height;
  const w = sample.width * video.width;
  const h = sample.height * video.height;
  const marginX = Math.max(8, plane.width * 0.02, (4 * video.width) / source.width);
  const marginY = Math.max(8, plane.height * 0.02, (4 * video.height) / source.height);
  return (
    x + w + marginX < box.x ||
    box.x + box.width + marginX < x ||
    y + h + marginY < box.y ||
    box.y + box.height + marginY < y
  );
}
