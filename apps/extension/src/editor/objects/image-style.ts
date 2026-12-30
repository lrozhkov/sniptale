import { Group, type FabricObject } from 'fabric';
import { DEFAULT_EDITOR_IMAGE_SETTINGS } from '../../features/editor/document/constants';
import {
  resolveEditorSourceImageGlowBlur,
  type EditorImageSettings,
} from '../../features/editor/document/image-types';
import { attachImageStyleRenderer, copyBrowserHeader } from './image-frame';
import { createFabricShadow } from './shadow';

export function isImageLayerStyleObject(object: FabricObject): boolean {
  return (
    object.sniptaleType === 'image' ||
    object.sniptaleType === 'source-image' ||
    (object.sniptaleType === 'background' && object.sniptaleBackgroundMode === 'image') ||
    (object.sniptaleType === undefined &&
      (object.sniptaleImageOpacity !== undefined ||
        object.sniptaleImageRadius !== undefined ||
        object.sniptaleImageStrokeWidth !== undefined))
  );
}

export function readImageSettingsFromObject(
  object: FabricObject,
  fallback: EditorImageSettings = DEFAULT_EDITOR_IMAGE_SETTINGS
): EditorImageSettings {
  const strokeColor =
    typeof object.sniptaleImageStrokeColor === 'string'
      ? object.sniptaleImageStrokeColor
      : fallback.strokeColor;
  const shadowColor =
    typeof object.sniptaleImageShadowColor === 'string'
      ? object.sniptaleImageShadowColor
      : (fallback.shadowColor ?? strokeColor);

  return {
    borderPresetId: object.sniptaleBorderPresetId ?? fallback.borderPresetId,
    opacity:
      typeof object.sniptaleImageOpacity === 'number'
        ? object.sniptaleImageOpacity
        : fallback.opacity,
    radius:
      typeof object.sniptaleImageRadius === 'number' ? object.sniptaleImageRadius : fallback.radius,
    shadow:
      typeof object.sniptaleImageShadow === 'number' ? object.sniptaleImageShadow : fallback.shadow,
    shadowAngle:
      typeof object.sniptaleImageShadowAngle === 'number'
        ? object.sniptaleImageShadowAngle
        : (fallback.shadowAngle ?? 90),
    shadowBlur:
      typeof object.sniptaleImageShadowBlur === 'number'
        ? object.sniptaleImageShadowBlur
        : (fallback.shadowBlur ?? 12),
    shadowColor,
    shadowDistance:
      typeof object.sniptaleImageShadowDistance === 'number'
        ? object.sniptaleImageShadowDistance
        : (fallback.shadowDistance ?? 4),
    strokeColor,
    strokeOpacity:
      typeof object.sniptaleImageStrokeOpacity === 'number'
        ? object.sniptaleImageStrokeOpacity
        : fallback.strokeOpacity,
    strokeStyle: object.sniptaleImageStrokeStyle ?? fallback.strokeStyle,
    strokeWidth:
      typeof object.sniptaleImageStrokeWidth === 'number'
        ? object.sniptaleImageStrokeWidth
        : fallback.strokeWidth,
  };
}

/** Fabric serializes frame settings but cannot serialize the image's drawing function. */
export function restoreImagePresentation(object: FabricObject): void {
  if (object instanceof Group && object.sniptaleType === 'group') {
    object.getObjects().forEach(restoreImagePresentation);
  } else if (
    (object.sniptaleType === 'image' || object.sniptaleType === 'source-image') &&
    object.sniptaleRole !== 'background' &&
    (object.sniptaleLayerMask ||
      object.sniptaleImageStrokeWidth ||
      object.sniptaleImageRadius ||
      object.sniptaleImageShadow)
  ) {
    attachImageStyleRenderer(object, readImageSettingsFromObject);
  }
}

/** Detached crop, brush and correction images must retain the accepted layer's appearance. */
export function copyImagePresentation(source: FabricObject, target: FabricObject) {
  target.globalCompositeOperation = source.globalCompositeOperation;
  target.opacity = source.opacity;
  if (source.sniptaleType !== 'image' && source.sniptaleType !== 'source-image') return;
  target.sniptaleType = source.sniptaleType;
  if (source.sniptaleLayerMask) target.sniptaleLayerMask = source.sniptaleLayerMask;
  else delete target.sniptaleLayerMask;
  const settings = readImageSettingsFromObject(source);
  applyImageSettings(target, { ...settings, opacity: source.opacity });
  copyBrowserHeader(source, target);
}

export function applyImageSettings(object: FabricObject, settings: EditorImageSettings): void {
  const shadowColor =
    settings.shadowColor ?? DEFAULT_EDITOR_IMAGE_SETTINGS.shadowColor ?? settings.strokeColor;
  const sourceImage = object.sniptaleType === 'source-image';

  object.sniptaleBorderPresetId = settings.borderPresetId;
  object.sniptaleImageOpacity = settings.opacity;
  object.sniptaleImageRadius = settings.radius;
  object.sniptaleImageShadow = settings.shadow;
  object.sniptaleImageShadowAngle = settings.shadowAngle ?? 90;
  object.sniptaleImageShadowBlur = settings.shadowBlur ?? 12;
  object.sniptaleImageShadowColor = shadowColor;
  object.sniptaleImageShadowDistance = settings.shadowDistance ?? 4;
  object.sniptaleImageStrokeColor = settings.strokeColor;
  object.sniptaleImageStrokeOpacity = settings.strokeOpacity;
  object.sniptaleImageStrokeStyle = settings.strokeStyle;
  object.sniptaleImageStrokeWidth = settings.strokeWidth;

  object.set({
    clipPath: undefined,
    dirty: true,
    opacity: settings.opacity,
    shadow: createFabricShadow(settings.shadow, shadowColor, {
      angle: settings.shadowAngle ?? 90,
      blur: sourceImage
        ? resolveEditorSourceImageGlowBlur(
            settings,
            Math.min(object.width ?? 0, object.height ?? 0)
          )
        : (settings.shadowBlur ?? 12),
      distance: sourceImage ? 0 : (settings.shadowDistance ?? 4),
    }),
    objectCaching: false,
    stroke: null,
    strokeDashArray: undefined,
    strokeUniform: true,
    strokeWidth: 0,
  });
  attachImageStyleRenderer(object, readImageSettingsFromObject);
  object.setCoords();
}
