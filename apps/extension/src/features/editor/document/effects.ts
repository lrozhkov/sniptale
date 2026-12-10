import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseSourceImageFilterStack, type SourceImageFilter } from '../../image-filters/contract';

export type EditorLayerEffectCategory = 'adjustments' | 'transformations' | 'filters';

export type EditorRasterEffectId =
  | 'brightness'
  | 'contrast'
  | 'gamma'
  | 'hue'
  | 'saturation'
  | 'vibrance'
  | 'invert'
  | 'grayscale'
  | 'sepia'
  | 'colorize'
  | 'blur'
  | 'noise'
  | 'pixelate'
  | 'sharpen'
  | 'emboss'
  | 'edge-detect'
  | 'black-white'
  | 'vintage'
  | 'brownie'
  | 'polaroid'
  | 'kodachrome'
  | 'technicolor'
  | EditorSharedSourceFilterKind;

interface EditorRasterEffectBase {
  enabled: boolean;
  id: EditorRasterEffectId;
}

interface EditorBrightnessEffect extends EditorRasterEffectBase {
  id: 'brightness';
  amount: number;
}

interface EditorContrastEffect extends EditorRasterEffectBase {
  id: 'contrast';
  amount: number;
}

interface EditorGammaEffect extends EditorRasterEffectBase {
  id: 'gamma';
  blue: number;
  green: number;
  red: number;
}

interface EditorHueEffect extends EditorRasterEffectBase {
  id: 'hue';
  rotation: number;
}

interface EditorSaturationEffect extends EditorRasterEffectBase {
  id: 'saturation';
  amount: number;
}

interface EditorVibranceEffect extends EditorRasterEffectBase {
  id: 'vibrance';
  amount: number;
}

interface EditorInvertEffect extends EditorRasterEffectBase {
  id: 'invert';
}

interface EditorGrayscaleEffect extends EditorRasterEffectBase {
  id: 'grayscale';
}

interface EditorSepiaEffect extends EditorRasterEffectBase {
  id: 'sepia';
}

interface EditorColorizeEffect extends EditorRasterEffectBase {
  alpha: number;
  color: string;
  id: 'colorize';
}

interface EditorBlurEffect extends EditorRasterEffectBase {
  blur: number;
  id: 'blur';
}

interface EditorNoiseEffect extends EditorRasterEffectBase {
  id: 'noise';
  noise: number;
}

interface EditorPixelateEffect extends EditorRasterEffectBase {
  blocksize: number;
  id: 'pixelate';
}

interface EditorSharpenEffect extends EditorRasterEffectBase {
  id: 'sharpen';
}

interface EditorEmbossEffect extends EditorRasterEffectBase {
  id: 'emboss';
}

interface EditorEdgeDetectEffect extends EditorRasterEffectBase {
  id: 'edge-detect';
}

interface EditorBlackWhiteEffect extends EditorRasterEffectBase {
  id: 'black-white';
}

interface EditorVintageEffect extends EditorRasterEffectBase {
  id: 'vintage';
}

interface EditorBrownieEffect extends EditorRasterEffectBase {
  id: 'brownie';
}

interface EditorPolaroidEffect extends EditorRasterEffectBase {
  id: 'polaroid';
}

interface EditorKodachromeEffect extends EditorRasterEffectBase {
  id: 'kodachrome';
}

interface EditorTechnicolorEffect extends EditorRasterEffectBase {
  id: 'technicolor';
}

type EditorSharedSourceFilterKind = 'vignette' | 'grain' | 'bloom';
type SharedSourceFilter<K extends EditorSharedSourceFilterKind> = Extract<
  SourceImageFilter,
  { kind: K }
>;

export type EditorSharedSourceFilter = {
  [K in EditorSharedSourceFilterKind]: {
    id: K;
    enabled: boolean;
    intensity: number;
  } & SharedSourceFilter<K>['parameters'];
}[EditorSharedSourceFilterKind];

export type EditorRasterEffect =
  | EditorBlackWhiteEffect
  | EditorBlurEffect
  | EditorBrightnessEffect
  | EditorBrownieEffect
  | EditorColorizeEffect
  | EditorContrastEffect
  | EditorEdgeDetectEffect
  | EditorEmbossEffect
  | EditorGammaEffect
  | EditorGrayscaleEffect
  | EditorHueEffect
  | EditorInvertEffect
  | EditorKodachromeEffect
  | EditorNoiseEffect
  | EditorPixelateEffect
  | EditorPolaroidEffect
  | EditorSaturationEffect
  | EditorSepiaEffect
  | EditorSharpenEffect
  | EditorTechnicolorEffect
  | EditorVibranceEffect
  | EditorVintageEffect
  | EditorSharedSourceFilter;

function isSharedSourceFilterId(id: unknown): id is EditorSharedSourceFilterKind {
  return id === 'vignette' || id === 'grain' || id === 'bloom';
}

export function isSharedSourceFilter(
  effect: EditorRasterEffect
): effect is EditorSharedSourceFilter {
  return isSharedSourceFilterId(effect.id);
}

export function toSourceImageFilter(effect: EditorSharedSourceFilter): SourceImageFilter {
  const { id, enabled, intensity } = effect;
  const common = { id, enabled, intensity };
  switch (id) {
    case 'vignette':
      return {
        ...common,
        kind: id,
        parameters: { amount: effect.amount, radius: effect.radius, softness: effect.softness },
      };
    case 'grain':
      return { ...common, kind: id, parameters: { amount: effect.amount, seed: effect.seed } };
    case 'bloom':
      return {
        ...common,
        kind: id,
        parameters: { threshold: effect.threshold, radius: effect.radius, gain: effect.gain },
      };
  }
}

type ParameterBound = readonly [key: string, min: number, max: number];
const signedAmount = [['amount', -1, 1]] as const;
const fabricEffectBounds: Record<
  Exclude<EditorRasterEffectId, EditorSharedSourceFilterKind>,
  readonly ParameterBound[]
> = {
  brightness: signedAmount,
  contrast: signedAmount,
  gamma: [
    ['red', 0.2, 2],
    ['green', 0.2, 2],
    ['blue', 0.2, 2],
  ],
  hue: [['rotation', -1, 1]],
  saturation: signedAmount,
  vibrance: signedAmount,
  invert: [],
  grayscale: [],
  sepia: [],
  colorize: [['alpha', 0, 1]],
  blur: [['blur', 0, 1]],
  noise: [['noise', 0, 1000]],
  pixelate: [['blocksize', 2, 30]],
  sharpen: [],
  emboss: [],
  'edge-detect': [],
  'black-white': [],
  vintage: [],
  brownie: [],
  polaroid: [],
  kodachrome: [],
  technicolor: [],
};
const maxEditorEffects = Object.keys(fabricEffectBounds).length + 3;

/** Validate a retained stack before it can materialize shared and Fabric filter passes. */
export function isValidEditorRasterEffectStack(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > maxEditorEffects) return false;
  const seen = new Set<string>();
  const shared: SourceImageFilter[] = [];
  for (const effect of value as unknown[]) {
    if (!isRecord(effect)) return false;
    const id = effect['id'];
    if (typeof id !== 'string' || seen.has(id) || typeof effect['enabled'] !== 'boolean')
      return false;
    seen.add(id);
    if (isSharedSourceFilterId(id)) {
      shared.push(toSourceImageFilter(effect as unknown as EditorSharedSourceFilter));
      continue;
    }
    if (!Object.hasOwn(fabricEffectBounds, id)) return false;
    const bounds = fabricEffectBounds[id as keyof typeof fabricEffectBounds];
    if (
      !bounds.every(([key, min, max]) => {
        const parameter = effect[key];
        return (
          typeof parameter === 'number' &&
          Number.isFinite(parameter) &&
          parameter >= min &&
          parameter <= max
        );
      })
    )
      return false;
    if (id === 'pixelate' && !Number.isInteger(effect['blocksize'])) return false;
    if (id === 'colorize') {
      const color = effect['color'];
      if (typeof color !== 'string' || color.length === 0 || color.length > 128) return false;
    }
  }
  return (
    shared.length === 0 || parseSourceImageFilterStack({ version: 1, filters: shared }) !== null
  );
}
