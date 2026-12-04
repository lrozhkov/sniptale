import { isEditorVectorDocumentData } from './vector-document';
import { inspectEditorRasterCanvas } from './raster-state';
import {
  DEFAULT_WINDOW_HEADER,
  parseWindowHeader,
} from '@sniptale/runtime-contracts/window-header';
import { parseEditorFrameGradient } from './frame-gradient';
import type { EditorCompositionBase, EditorDocument } from './types';
import { isImageDataUrl } from '@sniptale/runtime-contracts/validation/data-url';
import {
  isNullable,
  isNumber,
  isRecord,
  isString,
} from '@sniptale/runtime-contracts/validation/primitives';
import { isEditorRichShapeDocumentObjectArray } from './rich-shape';
import { MAX_EDITOR_BACKGROUND_BLUR_AMOUNT } from './constants';

const isNullableString = isNullable(isString);
const BACKGROUND_IMAGE_FITS = new Set([
  'cover',
  'contain',
  'stretch',
  'tile',
  'fit-width',
  'fit-height',
]);
function isOptionalBackgroundBlurAmount(value: unknown): boolean {
  return (
    value === undefined ||
    (isNumber(value) && value >= 0 && value <= MAX_EDITOR_BACKGROUND_BLUR_AMOUNT)
  );
}

function isOptionalStringArray(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every(isString));
}

function isOptionalGradientColorStopArray(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.every(
        (stop) =>
          isRecord(stop) &&
          isString(stop['color']) &&
          isNumber(stop['offset']) &&
          (stop['opacity'] === undefined || isNumber(stop['opacity']))
      ))
  );
}

function isOptionalEditorImageSettings(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) &&
      (value['borderPresetId'] === null || isString(value['borderPresetId'])) &&
      isNumber(value['opacity']) &&
      isNumber(value['radius']) &&
      isNumber(value['shadow']) &&
      isString(value['strokeColor']) &&
      isNumber(value['strokeOpacity']) &&
      (value['strokeStyle'] === 'solid' ||
        value['strokeStyle'] === 'dashed' ||
        value['strokeStyle'] === 'dotted' ||
        value['strokeStyle'] === 'dash' ||
        value['strokeStyle'] === 'dot' ||
        value['strokeStyle'] === 'dash-dot' ||
        value['strokeStyle'] === 'long-dash') &&
      isNumber(value['strokeWidth']) &&
      (value['shadowAngle'] === undefined || isNumber(value['shadowAngle'])) &&
      (value['shadowBlur'] === undefined || isNumber(value['shadowBlur'])) &&
      (value['shadowColor'] === undefined || isString(value['shadowColor'])) &&
      (value['shadowDistance'] === undefined || isNumber(value['shadowDistance'])))
  );
}

function isEditorFrameSettings(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value['browserMode'] === 'boolean' &&
    isNumber(value['paddingTop']) &&
    isNumber(value['paddingRight']) &&
    isNumber(value['paddingBottom']) &&
    isNumber(value['paddingLeft']) &&
    (value['backgroundMode'] === 'color' ||
      value['backgroundMode'] === 'gradient' ||
      value['backgroundMode'] === 'image') &&
    isOptionalBackgroundBlurAmount(value['backgroundBlurAmount']) &&
    isString(value['backgroundColor']) &&
    isString(value['backgroundGradientFrom']) &&
    isString(value['backgroundGradientTo']) &&
    isOptionalStringArray(value['backgroundGradientStops']) &&
    isOptionalGradientColorStopArray(value['backgroundGradientColorStops']) &&
    isNumber(value['backgroundGradientAngle']) &&
    parseEditorFrameGradient(value['backgroundGradient']) !== null &&
    isNullableString(value['backgroundImageData']) &&
    isString(value['backgroundImageFit']) &&
    BACKGROUND_IMAGE_FITS.has(value['backgroundImageFit']) &&
    isOptionalEditorImageSettings(value['sourceImage']) &&
    (value['layoutMode'] === 'expand-canvas' || value['layoutMode'] === 'fit-image') &&
    isString(value['browserTitle']) &&
    isString(value['browserUrl'])
  );
}

/** Validate the source and canvas baseline before it can control composition allocation. */
export function isEditorCompositionBase(value: unknown): value is EditorCompositionBase {
  if (!isRecord(value)) return false;
  const { sourceWidth, sourceHeight, canvasWidth, canvasHeight } = value;
  if (
    typeof sourceWidth !== 'number' ||
    typeof sourceHeight !== 'number' ||
    typeof canvasWidth !== 'number' ||
    typeof canvasHeight !== 'number'
  )
    return false;
  return (
    [sourceWidth, sourceHeight].every(
      (size) => Number.isFinite(size) && size >= 1 && size <= 32768
    ) &&
    [canvasWidth, canvasHeight].every(
      (extent) => Number.isFinite(extent) && Math.abs(extent) <= 32768
    ) &&
    sourceWidth * sourceHeight <= 100000000 &&
    Math.abs(canvasWidth * canvasHeight) <= 100000000
  );
}

function isOptionalHeaderCompositionBase(value: unknown): boolean {
  return (
    value === undefined ||
    (isEditorCompositionBase(value) && value.canvasWidth >= 1 && value.canvasHeight >= 1)
  );
}

function isBrowserFrameState(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value['enabled'] === undefined || typeof value['enabled'] === 'boolean') &&
    (value['appearance'] === undefined ||
      value['appearance'] === 'header' ||
      value['appearance'] === 'window') &&
    isString(value['title']) &&
    isString(value['url']) &&
    // Image title/address retain capture provenance; the shared display projection bounds text.
    parseWindowHeader({
      ...DEFAULT_WINDOW_HEADER,
      ...value,
      title: '',
      url: '',
      faviconDataUrl: value['faviconDataUrl'] ?? undefined,
      faviconSource: value['faviconSource'] ?? undefined,
    }) !== null &&
    isOptionalHeaderCompositionBase(value['compositionBase']) &&
    (value['scaleMode'] === undefined ||
      value['scaleMode'] === 'auto' ||
      value['scaleMode'] === 'original') &&
    (value['canvasMode'] === 'resize' || value['canvasMode'] === 'keep-size') &&
    (value['contentMode'] === 'push-down' || value['contentMode'] === 'fit-content')
  );
}

function hasValidRasterCanvas(canvasJson: string, version: unknown): boolean {
  try {
    const result = inspectEditorRasterCanvas(
      JSON.parse(canvasJson) as unknown,
      (resource, kind): resource is string =>
        isImageDataUrl(resource) && (kind === 'image' || resource.startsWith('data:image/png;'))
    );
    return result.valid && (version === 3 || version === 4 || !result.hasRaster);
  } catch {
    return false;
  }
}

export function isEditorDocument(value: unknown): value is EditorDocument {
  return (
    isRecord(value) &&
    (value['version'] === 2 || value['version'] === 3 || value['version'] === 4) &&
    isImageDataUrl(value['sourceImageData']) &&
    isNullableString(value['sourceName']) &&
    (value['displayName'] === undefined || isString(value['displayName'])) &&
    isNumber(value['sourceWidth']) &&
    isNumber(value['sourceHeight']) &&
    isNumber(value['canvasWidth']) &&
    isNumber(value['canvasHeight']) &&
    isNumber(value['sourceLeft']) &&
    isNumber(value['sourceTop']) &&
    isNumber(value['sourceDisplayWidth']) &&
    isNumber(value['sourceDisplayHeight']) &&
    (value['compositionBase'] === undefined || isEditorCompositionBase(value['compositionBase'])) &&
    isEditorFrameSettings(value['frame']) &&
    (value['browserFrame'] === undefined || isBrowserFrameState(value['browserFrame'])) &&
    isString(value['canvasJson']) &&
    hasValidRasterCanvas(value['canvasJson'], value['version']) &&
    isEditorVectorDocumentData(value['canvasJson'], value['version'], value['vectorDefinitions']) &&
    (value['richShapes'] === undefined || isEditorRichShapeDocumentObjectArray(value['richShapes']))
  );
}
