import { parseSimplifySettings } from '../../../../features/simplify/settings';
import {
  DRAWING_PARAMETER_LIMITS,
  DRAWING_MARKER_OPACITIES,
  DRAWING_TEXT_FONT_FAMILIES,
  type DrawingArrowDesign,
  type DrawingFontFamily,
  type DrawingShapeKind,
  type DrawingToolDefaults,
} from '../../../../features/drawing/public';

const OPAQUE_HEX_COLOR = /^#[0-9a-f]{6}$/i;
const ALPHA_HEX_COLOR = /^#[0-9a-f]{8}$/i;
const SHAPE_KINDS: readonly DrawingShapeKind[] = [
  'rectangle',
  'ellipse',
  'triangle',
  'parallelogram',
];
const ARROW_DESIGNS: readonly DrawingArrowDesign[] = ['standard', 'freehand'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isColor = (value: unknown): value is string =>
  typeof value === 'string' && (OPAQUE_HEX_COLOR.test(value) || ALPHA_HEX_COLOR.test(value));
const isNumberOption = (value: unknown, options: readonly number[]): value is number =>
  typeof value === 'number' && options.includes(value);
function isParameter(value: unknown, tool: keyof typeof DRAWING_PARAMETER_LIMITS): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= DRAWING_PARAMETER_LIMITS[tool]
  );
}
function inputMode(settings: Record<string, unknown>) {
  return typeof settings['manual'] === 'boolean' ? { manual: settings['manual'] } : {};
}
const isStringOption = <Value extends string>(
  value: unknown,
  options: readonly Value[]
): value is Value => typeof value === 'string' && options.includes(value as Value);

export function cloneDrawingToolDefaults(defaults: DrawingToolDefaults): DrawingToolDefaults {
  return {
    simplify: { ...defaults.simplify },
    pencil: { ...defaults.pencil },
    marker: { ...defaults.marker },
    shape: { ...defaults.shape },
    arrow: { ...defaults.arrow },
    blur: { ...defaults.blur },
    text: { ...defaults.text },
  };
}

function parseDefaults(value: unknown, fallback: DrawingToolDefaults): DrawingToolDefaults | null {
  if (!isRecord(value)) return null;
  const { pencil, marker, shape, arrow, blur, text } = value;
  const simplify =
    value['simplify'] === undefined
      ? { ...fallback.simplify }
      : parseSimplifySettings(value['simplify']);
  if (!simplify) return null;
  for (const settings of [pencil, marker, shape, arrow, blur, text]) {
    if (
      isRecord(settings) &&
      settings['manual'] !== undefined &&
      typeof settings['manual'] !== 'boolean'
    )
      return null;
  }
  if (
    isRecord(marker) &&
    marker['manualOpacity'] !== undefined &&
    typeof marker['manualOpacity'] !== 'boolean'
  )
    return null;
  let blurSettings = fallback.blur;
  if (blur !== undefined) {
    if (
      !isRecord(blur) ||
      typeof blur['amount'] !== 'number' ||
      !Number.isInteger(blur['amount']) ||
      blur['amount'] < 1 ||
      blur['amount'] > 60 ||
      (blur['clean'] !== undefined && typeof blur['clean'] !== 'boolean')
    )
      return null;
    blurSettings = {
      ...inputMode(blur),
      // The first exact-input toolbar stored values up to 60, beyond the document limit.
      amount: Math.min(blur['amount'], DRAWING_PARAMETER_LIMITS.blur),
      ...(blur['clean'] === undefined ? {} : { clean: blur['clean'] }),
    };
  }
  if (
    !isRecord(pencil) ||
    !isColor(pencil['color']) ||
    !isParameter(pencil['width'], 'pencil') ||
    !isRecord(marker) ||
    !isColor(marker['color']) ||
    !isNumberOption(marker['opacity'], DRAWING_MARKER_OPACITIES) ||
    !isParameter(marker['width'], 'marker') ||
    !isRecord(shape) ||
    !isColor(shape['color']) ||
    !(
      shape['fillColor'] === undefined ||
      shape['fillColor'] === null ||
      isColor(shape['fillColor'])
    ) ||
    !isStringOption(shape['kind'], SHAPE_KINDS) ||
    !isParameter(shape['width'], 'shape') ||
    !isRecord(arrow) ||
    !isColor(arrow['color']) ||
    !isStringOption(arrow['design'], ARROW_DESIGNS) ||
    !(arrow['drawFromTip'] === undefined || typeof arrow['drawFromTip'] === 'boolean') ||
    typeof arrow['dynamicWidth'] !== 'boolean' ||
    !isParameter(arrow['width'], 'arrow') ||
    !isRecord(text) ||
    !isColor(text['color']) ||
    !(text['backgroundColor'] === null || isColor(text['backgroundColor'])) ||
    !isStringOption<DrawingFontFamily>(text['fontFamily'], DRAWING_TEXT_FONT_FAMILIES) ||
    !isParameter(text['fontSize'], 'text')
  ) {
    return null;
  }
  return {
    simplify,
    pencil: { ...inputMode(pencil), color: pencil['color'], width: pencil['width'] },
    marker: {
      ...inputMode(marker),
      ...(typeof marker['manualOpacity'] === 'boolean'
        ? { manualOpacity: marker['manualOpacity'] }
        : {}),
      color: marker['color'],
      opacity: marker['opacity'],
      width: marker['width'],
    },
    shape: {
      ...inputMode(shape),
      color: shape['color'],
      fillColor: shape['fillColor'] ?? null,
      kind: shape['kind'] === 'parallelogram' ? 'rectangle' : shape['kind'],
      width: shape['width'],
    },
    arrow: {
      ...inputMode(arrow),
      color: arrow['color'],
      design: arrow['design'],
      drawFromTip: arrow['drawFromTip'] ?? false,
      dynamicWidth: arrow['dynamicWidth'],
      width: arrow['width'],
    },
    blur: { ...blurSettings },
    text: {
      ...inputMode(text),
      backgroundColor: text['backgroundColor'],
      color: text['color'],
      fontFamily: text['fontFamily'],
      fontSize: text['fontSize'],
    },
  };
}

export function parseDrawingToolPreferences(
  value: unknown,
  fallback: DrawingToolDefaults
): { defaults: DrawingToolDefaults; unsafeForWrite: boolean } {
  if (value === undefined) {
    return { defaults: cloneDrawingToolDefaults(fallback), unsafeForWrite: false };
  }
  if (!isRecord(value) || value['schemaVersion'] !== 1) {
    return { defaults: cloneDrawingToolDefaults(fallback), unsafeForWrite: true };
  }
  const defaults = parseDefaults(value['defaults'], fallback);
  return defaults
    ? { defaults, unsafeForWrite: false }
    : { defaults: cloneDrawingToolDefaults(fallback), unsafeForWrite: true };
}
