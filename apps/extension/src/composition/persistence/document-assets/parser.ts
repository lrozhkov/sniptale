import { inspectEditorVectorCanvas } from '../../../features/editor/document/vector-document';
import { acceptsCanvasVersion } from '../../../features/editor/document/canvas-content';
import {
  EDITOR_CANVAS_RASTER_RESOURCES,
  inspectEditorRasterCanvas,
} from '../../../features/editor/document/raster-state';
import { isEditorCompositionBase } from '../../../features/editor/document/guards';
import { parseEditorFrameGradient } from '../../../features/editor/document/frame-gradient';
// policyStateIds: [] - canvas binary field names are an immutable persisted-data validation
// allowlist; per-document sets are operation-local indexes and grant no authority.
import {
  isBoolean,
  isNumber,
  isRecord,
  isString,
} from '@sniptale/runtime-contracts/validation/primitives';
import type {
  PersistedEditorAssetPointer,
  PersistedEditorDocumentAsset,
  PersistedEditorDocument,
} from './contracts';
import {
  isEditorRichShapeDocumentObjectArray,
  normalizeEditorDocumentRichShapes,
} from '../../../features/editor/document/rich-shape';
import { DEFAULT_EDITOR_FRAME_SETTINGS } from '../../../features/editor/document/constants';
import { MAX_EDITOR_BACKGROUND_BLUR_AMOUNT } from '../../../features/editor/document/constants';

const CANVAS_BINARY_FIELDS = new Set([
  'src',
  'sniptaleBackgroundImageData',
  'sniptaleSimplifySourceData',
  'sniptaleBlurSourceData',
  ...EDITOR_CANVAS_RASTER_RESOURCES,
]);
const ASSET_URL_PREFIX = 'sniptale-asset:';

function parsePointer(value: unknown): PersistedEditorAssetPointer | null {
  return isRecord(value) && isString(value['assetId']) && value['assetId'].length > 0
    ? { assetId: value['assetId'] }
    : null;
}

function parseOptionalStringArray(value: unknown): string[] | null | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) && value.every(isString) ? [...value] : null;
}

function parseGradientColorStops(
  value: unknown
): PersistedEditorDocument['frame']['backgroundGradientColorStops'] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return null;
  const stops = [];
  for (const stop of value) {
    if (
      !isRecord(stop) ||
      !isString(stop['color']) ||
      !isNumber(stop['offset']) ||
      (stop['opacity'] !== undefined && !isNumber(stop['opacity']))
    ) {
      return null;
    }
    stops.push({
      color: stop['color'],
      offset: stop['offset'],
      ...(stop['opacity'] === undefined ? {} : { opacity: stop['opacity'] }),
    });
  }
  return stops;
}

function parseEditorImageSettings(
  value: unknown
): NonNullable<PersistedEditorDocument['frame']['sourceImage']> | null | undefined {
  if (value === undefined) return undefined;
  if (
    !isRecord(value) ||
    !(value['borderPresetId'] === null || isString(value['borderPresetId'])) ||
    !isNumber(value['opacity']) ||
    !isNumber(value['radius']) ||
    !isNumber(value['shadow']) ||
    !isString(value['strokeColor']) ||
    !isNumber(value['strokeOpacity']) ||
    !(
      value['strokeStyle'] === 'solid' ||
      value['strokeStyle'] === 'dashed' ||
      value['strokeStyle'] === 'dotted' ||
      value['strokeStyle'] === 'dash' ||
      value['strokeStyle'] === 'dot' ||
      value['strokeStyle'] === 'dash-dot' ||
      value['strokeStyle'] === 'long-dash'
    ) ||
    !isNumber(value['strokeWidth']) ||
    (value['shadowAngle'] !== undefined && !isNumber(value['shadowAngle'])) ||
    (value['shadowBlur'] !== undefined && !isNumber(value['shadowBlur'])) ||
    (value['shadowColor'] !== undefined && !isString(value['shadowColor'])) ||
    (value['shadowDistance'] !== undefined && !isNumber(value['shadowDistance']))
  ) {
    return null;
  }
  return {
    borderPresetId: value['borderPresetId'],
    opacity: value['opacity'],
    radius: value['radius'],
    shadow: value['shadow'],
    ...(value['shadowAngle'] === undefined ? {} : { shadowAngle: value['shadowAngle'] }),
    ...(value['shadowBlur'] === undefined ? {} : { shadowBlur: value['shadowBlur'] }),
    ...(value['shadowColor'] === undefined ? {} : { shadowColor: value['shadowColor'] }),
    ...(value['shadowDistance'] === undefined ? {} : { shadowDistance: value['shadowDistance'] }),
    strokeColor: value['strokeColor'],
    strokeOpacity: value['strokeOpacity'],
    strokeStyle: value['strokeStyle'],
    strokeWidth: value['strokeWidth'],
  };
}

function parseFrame(value: unknown): PersistedEditorDocument['frame'] | null {
  if (!isRecord(value)) return null;
  const backgroundImage =
    value['backgroundImage'] === null ? null : parsePointer(value['backgroundImage']);
  const backgroundGradient = parseEditorFrameGradient(value['backgroundGradient']);
  const gradientStops = parseOptionalStringArray(value['backgroundGradientStops']);
  const gradientColorStops = parseGradientColorStops(value['backgroundGradientColorStops']);
  const sourceImage = parseEditorImageSettings(value['sourceImage']);
  const backgroundBlurAmount =
    value['backgroundBlurAmount'] === undefined
      ? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundBlurAmount
      : isNumber(value['backgroundBlurAmount']) &&
          value['backgroundBlurAmount'] >= 0 &&
          value['backgroundBlurAmount'] <= MAX_EDITOR_BACKGROUND_BLUR_AMOUNT
        ? value['backgroundBlurAmount']
        : null;
  if (
    (backgroundImage === null && value['backgroundImage'] !== null) ||
    backgroundGradient === null ||
    gradientStops === null ||
    gradientColorStops === null ||
    sourceImage === null ||
    !isBoolean(value['browserMode']) ||
    !isNumber(value['paddingTop']) ||
    !isNumber(value['paddingRight']) ||
    !isNumber(value['paddingBottom']) ||
    !isNumber(value['paddingLeft']) ||
    !(
      value['backgroundMode'] === 'color' ||
      value['backgroundMode'] === 'gradient' ||
      value['backgroundMode'] === 'image'
    ) ||
    backgroundBlurAmount === null ||
    !isString(value['backgroundColor']) ||
    !isString(value['backgroundGradientFrom']) ||
    !isString(value['backgroundGradientTo']) ||
    !isNumber(value['backgroundGradientAngle']) ||
    !(
      value['backgroundImageFit'] === 'cover' ||
      value['backgroundImageFit'] === 'contain' ||
      value['backgroundImageFit'] === 'stretch' ||
      value['backgroundImageFit'] === 'tile' ||
      value['backgroundImageFit'] === 'fit-width' ||
      value['backgroundImageFit'] === 'fit-height'
    ) ||
    !(value['layoutMode'] === 'expand-canvas' || value['layoutMode'] === 'fit-image') ||
    !isString(value['browserTitle']) ||
    !isString(value['browserUrl'])
  ) {
    return null;
  }
  return {
    browserMode: value['browserMode'],
    paddingTop: value['paddingTop'],
    paddingRight: value['paddingRight'],
    paddingBottom: value['paddingBottom'],
    paddingLeft: value['paddingLeft'],
    backgroundMode: value['backgroundMode'],
    backgroundBlurAmount,
    backgroundColor: value['backgroundColor'],
    backgroundGradientFrom: value['backgroundGradientFrom'],
    backgroundGradientTo: value['backgroundGradientTo'],
    ...(gradientStops === undefined ? {} : { backgroundGradientStops: gradientStops }),
    ...(gradientColorStops === undefined
      ? {}
      : { backgroundGradientColorStops: gradientColorStops }),
    backgroundGradientAngle: value['backgroundGradientAngle'],
    ...(backgroundGradient ? { backgroundGradient } : {}),
    backgroundImage,
    backgroundImageFit: value['backgroundImageFit'],
    ...(sourceImage === undefined ? {} : { sourceImage }),
    layoutMode: value['layoutMode'],
    browserTitle: value['browserTitle'],
    browserUrl: value['browserUrl'],
  };
}

function parseBrowserFrame(
  value: unknown
): PersistedEditorDocument['browserFrame'] | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const favicon = value['favicon'] === null ? null : parsePointer(value['favicon']);
  const scaleMode = value['scaleMode'];
  if (
    (favicon === null && value['favicon'] !== null) ||
    (scaleMode !== undefined && scaleMode !== 'auto' && scaleMode !== 'original') ||
    !isString(value['title']) ||
    !isString(value['url']) ||
    !(value['canvasMode'] === 'resize' || value['canvasMode'] === 'keep-size') ||
    !(value['contentMode'] === 'push-down' || value['contentMode'] === 'fit-content') ||
    (value['enabled'] !== undefined && !isBoolean(value['enabled'])) ||
    (value['appearance'] !== undefined &&
      value['appearance'] !== 'header' &&
      value['appearance'] !== 'window') ||
    (value['kind'] !== undefined &&
      value['kind'] !== 'browser' &&
      value['kind'] !== 'application') ||
    (value['style'] !== undefined &&
      value['style'] !== 'windows' &&
      value['style'] !== 'macos' &&
      value['style'] !== 'linux') ||
    (value['theme'] !== undefined && value['theme'] !== 'light' && value['theme'] !== 'dark') ||
    (value['faviconEnabled'] !== undefined && !isBoolean(value['faviconEnabled'])) ||
    (value['faviconSource'] !== undefined &&
      value['faviconSource'] !== null &&
      value['faviconSource'] !== 'site' &&
      value['faviconSource'] !== 'file')
  ) {
    return null;
  }
  return {
    ...(value['enabled'] === undefined ? {} : { enabled: value['enabled'] }),
    ...(value['appearance'] === undefined ? {} : { appearance: value['appearance'] }),
    ...(value['kind'] === undefined ? {} : { kind: value['kind'] }),
    ...(scaleMode === undefined ? {} : { scaleMode }),
    ...(value['style'] === undefined ? {} : { style: value['style'] }),
    ...(value['theme'] === undefined ? {} : { theme: value['theme'] }),
    ...(value['faviconEnabled'] === undefined ? {} : { faviconEnabled: value['faviconEnabled'] }),
    ...(value['faviconSource'] === undefined ? {} : { faviconSource: value['faviconSource'] }),
    title: value['title'],
    url: value['url'],
    favicon,
    canvasMode: value['canvasMode'],
    contentMode: value['contentMode'],
  };
}

function parseAssets(value: unknown): PersistedEditorDocumentAsset[] | null {
  if (!Array.isArray(value)) return null;
  const assets: PersistedEditorDocumentAsset[] = [];
  const seenRoles = new Set<string>();
  for (const raw of value) {
    const pointer = parsePointer(raw);
    if (
      !pointer ||
      !isRecord(raw) ||
      !isString(raw['role']) ||
      raw['role'].length === 0 ||
      seenRoles.has(raw['role'])
    ) {
      return null;
    }
    seenRoles.add(raw['role']);
    assets.push({ assetId: pointer.assetId, role: raw['role'] });
  }
  return assets;
}

function containsEmbeddedBinary(value: unknown): boolean {
  if (typeof value === 'string') return value.startsWith('data:') || value.startsWith('blob:');
  if (Array.isArray(value)) return value.some(containsEmbeddedBinary);
  return isRecord(value) && Object.values(value).some(containsEmbeddedBinary);
}

function hasValidCanvasAssetUrls(value: unknown, declaredIds: ReadonlySet<string>): boolean {
  if (Array.isArray(value))
    return value.every((child) => hasValidCanvasAssetUrls(child, declaredIds));
  if (!isRecord(value)) return true;
  for (const [key, child] of Object.entries(value)) {
    if (CANVAS_BINARY_FIELDS.has(key) && typeof child === 'string') {
      if (
        !child.startsWith(ASSET_URL_PREFIX) ||
        !declaredIds.has(child.slice(ASSET_URL_PREFIX.length))
      ) {
        return false;
      }
    }
    if (!hasValidCanvasAssetUrls(child, declaredIds)) return false;
  }
  return true;
}

export function parsePersistedEditorDocument(value: unknown): PersistedEditorDocument | null {
  if (
    !isRecord(value) ||
    (value['version'] !== 3 &&
      value['version'] !== 4 &&
      value['version'] !== 5 &&
      value['version'] !== 6 &&
      value['version'] !== 7 &&
      value['version'] !== 8 &&
      value['version'] !== 9)
  )
    return null;
  const sourceImage = parsePointer(value['sourceImage']);
  const frame = parseFrame(value['frame']);
  const browserFrame = parseBrowserFrame(value['browserFrame']);
  const assets = parseAssets(value['assets']);
  const vectorDefinitions: Record<string, PersistedEditorAssetPointer> = {};
  if (
    value['version'] === 5 ||
    value['version'] === 6 ||
    value['version'] === 7 ||
    value['version'] === 8 ||
    value['version'] === 9
  ) {
    if (
      !isRecord(value['vectorDefinitions']) ||
      Object.keys(value['vectorDefinitions']).length > 1000
    )
      return null;
    for (const [id, raw] of Object.entries(value['vectorDefinitions'])) {
      const pointer = parsePointer(raw);
      if (
        !/^[a-f0-9]{64}$/u.test(id) ||
        !pointer ||
        !isRecord(raw) ||
        Object.keys(raw).length !== 1
      )
        return null;
      vectorDefinitions[id] = pointer;
    }
  } else if (value['vectorDefinitions'] !== undefined) return null;
  const base = value['compositionBase'];
  if (base !== undefined && !isEditorCompositionBase(base)) return null;
  if (!sourceImage || !frame || browserFrame === null || !assets) return null;
  const declaredIds = new Set(assets.map((asset) => asset.assetId));
  for (const [id, pointer] of Object.entries(vectorDefinitions)) {
    if (!assets.some((asset) => asset.role === `vector:${id}` && asset.assetId === pointer.assetId))
      return null;
  }
  if (
    assets.some(
      (asset) =>
        asset.role.startsWith('vector:') &&
        vectorDefinitions[asset.role.slice(7)]?.assetId !== asset.assetId
    )
  )
    return null;
  if (!declaredIds.has(sourceImage.assetId)) return null;
  if (frame.backgroundImage && !declaredIds.has(frame.backgroundImage.assetId)) return null;
  if (browserFrame?.favicon && !declaredIds.has(browserFrame.favicon.assetId)) return null;
  if (!isString(value['canvasJson'])) return null;
  let canvas: unknown;
  try {
    canvas = JSON.parse(value['canvasJson']);
    if (!acceptsCanvasVersion(canvas, value['version'] - 1)) return null;
    const raster = inspectEditorRasterCanvas(
      canvas,
      (resource): resource is string =>
        typeof resource === 'string' &&
        resource.startsWith(ASSET_URL_PREFIX) &&
        declaredIds.has(resource.slice(ASSET_URL_PREFIX.length))
    );
    if (!raster.valid || (value['version'] === 3 && raster.hasRaster)) return null;
    if (!hasValidCanvasAssetUrls(canvas, declaredIds)) return null;
    if (!inspectEditorVectorCanvas(canvas, new Set(Object.keys(vectorDefinitions))).valid)
      return null;
  } catch {
    return null;
  }
  const { displayName: _displayName, ...assetMetadata } = value;
  if (containsEmbeddedBinary(assetMetadata)) return null;
  if (
    !(value['sourceName'] === null || isString(value['sourceName'])) ||
    (value['displayName'] !== undefined && !isString(value['displayName'])) ||
    !isNumber(value['sourceWidth']) ||
    !isNumber(value['sourceHeight']) ||
    !isNumber(value['canvasWidth']) ||
    !isNumber(value['canvasHeight']) ||
    !isNumber(value['sourceLeft']) ||
    !isNumber(value['sourceTop']) ||
    !isNumber(value['sourceDisplayWidth']) ||
    !isNumber(value['sourceDisplayHeight'])
  ) {
    return null;
  }
  const richShapes =
    value['richShapes'] === undefined
      ? undefined
      : isEditorRichShapeDocumentObjectArray(value['richShapes'])
        ? normalizeEditorDocumentRichShapes(value['richShapes'])
        : null;
  if (richShapes === null) return null;

  return {
    ...(value['version'] === 5 ||
    value['version'] === 6 ||
    value['version'] === 7 ||
    value['version'] === 8 ||
    value['version'] === 9
      ? { version: value['version'], vectorDefinitions }
      : { version: value['version'] }),
    sourceImage: { assetId: sourceImage.assetId },
    ...(base === undefined
      ? {}
      : {
          compositionBase: {
            sourceWidth: base.sourceWidth,
            sourceHeight: base.sourceHeight,
            canvasWidth: base.canvasWidth,
            canvasHeight: base.canvasHeight,
          },
        }),
    sourceName: value['sourceName'],
    ...(value['displayName'] === undefined ? {} : { displayName: value['displayName'] }),
    sourceWidth: value['sourceWidth'],
    sourceHeight: value['sourceHeight'],
    canvasWidth: value['canvasWidth'],
    canvasHeight: value['canvasHeight'],
    sourceLeft: value['sourceLeft'],
    sourceTop: value['sourceTop'],
    sourceDisplayWidth: value['sourceDisplayWidth'],
    sourceDisplayHeight: value['sourceDisplayHeight'],
    frame,
    ...(browserFrame === undefined ? {} : { browserFrame }),
    canvasJson: value['canvasJson'],
    ...(richShapes === undefined ? {} : { richShapes }),
    assets,
  };
}
