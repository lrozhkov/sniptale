import { windowFields, type WindowChannel } from '@sniptale/runtime-contracts/video/background';
import type { VideoSceneBackgroundMotion } from '../types/layout';
import { sampleProperty, interpolateNumber, lerpHexRgba } from '../motion/property-keys';

type Keys = NonNullable<VideoSceneBackgroundMotion['keys']>;
type Size = { width: number; height: number };
type Rect = Size & { x: number; y: number };
export type WindowLayout = {
  padding: number;
  cornerRadius: number;
  shadow?: { color: string; intensity: number };
};
export type WindowValues = { [K in WindowChannel]: (typeof windowFields)[K]['initial'] };

export function hasWindowKeys(keys: Keys | undefined) {
  return !!(
    keys &&
    (keys.offsetX ||
      keys.offsetY ||
      keys.windowScale ||
      keys.padding ||
      keys.cornerRadius ||
      keys.shadowIntensity ||
      keys.shadowColor)
  );
}

const scalar = {
  accepts: (v: unknown): v is number => typeof v === 'number',
  interpolate: interpolateNumber,
};
const color = {
  accepts: (v: unknown): v is string => typeof v === 'string',
  interpolate: lerpHexRgba,
};

/** The root clock survives cuts, holds and style boundaries. Only authored channels override defaults. */
export function windowValues(layout: WindowLayout, keys?: Keys, time = 0): WindowValues {
  return {
    offsetX: sampleProperty(windowFields.offsetX.initial, keys?.offsetX, time, scalar),
    offsetY: sampleProperty(windowFields.offsetY.initial, keys?.offsetY, time, scalar),
    windowScale: sampleProperty(windowFields.windowScale.initial, keys?.windowScale, time, scalar),
    padding: sampleProperty(layout.padding, keys?.padding, time, scalar),
    cornerRadius: sampleProperty(layout.cornerRadius, keys?.cornerRadius, time, scalar),
    shadowIntensity: sampleProperty(
      layout.shadow?.intensity ?? windowFields.shadowIntensity.initial,
      keys?.shadowIntensity,
      time,
      scalar
    ),
    shadowColor: sampleProperty(
      layout.shadow?.color ?? windowFields.shadowColor.initial,
      keys?.shadowColor,
      time,
      color
    ),
  };
}

/** The authored canvas stays fixed. The inset fits the decorated frame before a uniform scale about its center. */
export function placeSourceWindow(
  window: Rect,
  output: Size,
  values: WindowValues,
  keyedInset: boolean,
  pixelScale = 1
) {
  const inset = values.padding * pixelScale;
  const fit = keyedInset
    ? Math.min(
        Math.max(pixelScale, output.width - 2 * inset) / window.width,
        Math.max(pixelScale, output.height - 2 * inset) / window.height
      )
    : 1;
  const scale = (fit * values.windowScale) / 100;
  const width = window.width * scale,
    height = window.height * scale;
  const x = window.x + (window.width - width) / 2 + (values.offsetX * output.width) / 100;
  const y = window.y + (window.height - height) / 2 + (values.offsetY * output.height) / 100;
  return { x, y, width, height };
}
