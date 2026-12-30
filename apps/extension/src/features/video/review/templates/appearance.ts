import {
  instantiatePaint,
  MAX_GRADIENT_STOPS,
  type Gradient,
  type GradientStop,
} from '@sniptale/foundation/paint';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  DEFAULT_WINDOW_HEADER,
  parseWindowHeaderPresentation,
} from '@sniptale/runtime-contracts/window-header';
import {
  parseSourceImageFilterStack,
  type SourceImageFilter,
  type SourceImageFilterStack,
} from '../../../image-filters/contract';
import { updateQuickEditBackground } from '../advanced/background';
import { admitQuickEditSourceStyle } from '../advanced/source-style';
import { parseQuickEditSourceStyleTransition } from '../advanced/source-style-transitions';
import type {
  QuickEditAdvancedContent,
  QuickEditBackgroundSettings,
  QuickEditSourceStyle,
  QuickEditSourceStyleFamily,
  QuickEditSourceStyleInherit,
  QuickEditSourceStyleTransition,
  QuickEditWindowHeader,
} from '../advanced/types';
import { parseBackgroundSettings } from '../advanced/validation';
import { sameReviewValue } from '../history-equality';
import {
  templateSettings,
  type TemplateAdapter,
  type TemplateFields,
  type TemplateSnapshot,
  type TemplateTarget,
} from './contract';

const families = {
  background: 'background',
  windowHeader: 'windowHeader',
  sourceFilters: 'sourceFilters',
} satisfies TemplateFields<QuickEditSourceStyleInherit, QuickEditSourceStyleFamily>;
const styleFields = {
  ...families,
  inherit: 'inherit',
  enter: 'enter',
  exit: 'exit',
  id: 'identity',
  visualAnchor: 'placement',
  start: 'placement',
  end: 'placement',
} satisfies TemplateFields<
  QuickEditSourceStyle,
  QuickEditSourceStyleFamily | 'inherit' | 'enter' | 'exit' | 'identity' | 'placement'
>;

const privateContent = 'content';
const headerFields = {
  kind: 'header',
  style: 'header',
  theme: 'header',
  scaleMode: 'header',
  title: privateContent,
  url: privateContent,
  faviconEnabled: privateContent,
  faviconSource: privateContent,
  faviconDataUrl: privateContent,
} satisfies TemplateFields<QuickEditWindowHeader, 'header' | 'content'>;

const gradientBase = {
  type: 'paint',
  stops: 'stops',
  repeat: 'paint',
  interpolation: 'paint',
} as const;
const gradientFields = {
  linear: { ...gradientBase, angle: 'paint' },
  radial: { ...gradientBase, center: 'paint', radius: 'paint' },
  conic: { ...gradientBase, center: 'paint', startAngle: 'paint' },
} satisfies {
  [K in Gradient['type']]: TemplateFields<Extract<Gradient, { type: K }>, 'paint' | 'stops'>;
};

const identityFields = {
  stack: { version: 'format', filters: 'filters' },
  stop: { id: 'id', color: 'paint', position: 'paint', midpoint: 'paint' },
  filter: {
    id: 'id',
    kind: 'stack',
    parameters: 'stack',
    enabled: 'stack',
    intensity: 'stack',
  },
} satisfies {
  stack: TemplateFields<SourceImageFilterStack, 'format' | 'filters'>;
  stop: TemplateFields<GradientStop, 'id' | 'paint'>;
  filter: TemplateFields<SourceImageFilter, 'id' | 'stack'>;
};

type BackgroundRule = 'paint' | 'retained' | 'motion' | 'media';
const commonFields = {
  enabled: 'paint',
  motion: 'motion',
  zoomBehavior: 'motion',
  rememberedImage: 'media',
  rememberedPaint: 'retained',
  rememberedLayout: 'retained',
} satisfies TemplateFields<
  Extract<QuickEditBackgroundSettings, { enabled: false }>,
  BackgroundRule
>;
const backgroundFields = {
  solid: { ...commonFields, type: 'paint', color: 'paint', layout: 'paint' },
  gradient: { ...commonFields, type: 'paint', gradient: 'paint', layout: 'paint' },
  image: { ...commonFields, type: 'paint', assetId: 'media', imageFit: 'paint', layout: 'paint' },
} satisfies {
  [K in Extract<QuickEditBackgroundSettings, { enabled: true }>['type']]: TemplateFields<
    Extract<QuickEditBackgroundSettings, { type: K }>,
    BackgroundRule
  >;
};
const motionFields = {
  mode: 'motion',
  speed: 'motion',
  intensity: 'motion',
  keys: 'timeline',
} satisfies TemplateFields<
  NonNullable<QuickEditBackgroundSettings['motion']>,
  'motion' | 'timeline'
>;

function headerValues(header: QuickEditWindowHeader) {
  return templateSettings(header, headerFields, 'header');
}

function backgroundValues(background: QuickEditBackgroundSettings) {
  const { motion, zoomBehavior } = background;
  const settings = {
    ...(zoomBehavior ? { zoomBehavior } : {}),
    ...(motion ? { motion: templateSettings(motion, motionFields, 'motion') } : {}),
  };
  if (!background.enabled) return { enabled: false, ...settings };
  const base = {
    ...templateSettings(background, backgroundFields[background.type], 'paint'),
    ...settings,
  };
  if (background.type !== 'gradient') return base;
  const { gradient } = background;
  return {
    ...base,
    gradient: {
      ...templateSettings(gradient, gradientFields[gradient.type], 'paint'),
      stops: gradient.stops.map((stop) => templateSettings(stop, identityFields.stop, 'paint')),
    },
  };
}

function filterValues(stack: SourceImageFilterStack) {
  return stack[identityFields.stack.filters].map((filter) =>
    templateSettings(filter, identityFields.filter, 'stack')
  );
}

function snapshot(
  content: QuickEditAdvancedContent,
  style?: QuickEditSourceStyle
): TemplateSnapshot {
  const { background, sourceFilters, windowHeader } = style ?? content;
  const flags = style?.inherit;
  const paint = flags?.background ? 'inherit' : background && backgroundValues(background);
  const header = windowHeader ? headerValues(windowHeader) : null;
  const filters = sourceFilters ? filterValues(sourceFilters) : null;
  return {
    version: 1,
    tool: style ? 'source-style' : 'background',
    groups: structuredClone({
      ...(paint ? { [styleFields.background]: paint } : {}),
      [styleFields.windowHeader]: flags?.windowHeader ? 'inherit' : header,
      [styleFields.sourceFilters]: flags?.sourceFilters ? 'inherit' : filters,
      ...(style
        ? { [styleFields.enter]: style.enter ?? null, [styleFields.exit]: style.exit ?? null }
        : {}),
    }),
  };
}

/** Temporary indices let the project owner validate values without accepting source identities. */
function identified(values: unknown[], limit: number) {
  if (values.length > limit) return null;
  return values.map((value, index) =>
    isPlainRecord(value) && !Object.hasOwn(value, 'id') ? { ...value, id: String(index) } : null
  );
}

function parseBackground(raw: unknown) {
  if (!isPlainRecord(raw)) return null;
  const gradient = raw['gradient'];
  const values =
    isPlainRecord(gradient) && Array.isArray(gradient['stops'])
      ? {
          ...raw,
          gradient: { ...gradient, stops: identified(gradient['stops'], MAX_GRADIENT_STOPS) },
        }
      : raw;
  const parsed = parseBackgroundSettings(
    raw['type'] === 'image' ? { ...values, assetId: 'project-asset:template' } : values
  );
  return parsed && sameReviewValue(raw, backgroundValues(parsed)) ? parsed : null;
}

type AppearancePatch = {
  background?: QuickEditBackgroundSettings | 'inherit';
  windowHeader?: QuickEditWindowHeader | 'inherit' | null;
  sourceFilters?: SourceImageFilterStack | 'inherit' | null;
  enter?: QuickEditSourceStyleTransition | null;
  exit?: QuickEditSourceStyleTransition | null;
};

function parseAppearance(
  input: TemplateSnapshot,
  priorHeader?: QuickEditWindowHeader
): AppearancePatch | null {
  const style = input.tool === 'source-style';
  if (input.version !== 1 || (!style && input.tool !== 'background')) return null;
  const result: AppearancePatch = {};
  for (const [key, value] of Object.entries(input.groups)) {
    if (key === 'enter' || key === 'exit') {
      if (!style) return null;
      const parsed = parseQuickEditSourceStyleTransition(value);
      if (value !== null && (!parsed || !sameReviewValue(value, parsed))) return null;
      result[key] = parsed;
    } else if (key !== 'background' && key !== 'windowHeader' && key !== 'sourceFilters') {
      return null;
    } else if (value === 'inherit' && style) {
      result[key] = 'inherit';
    } else if (key === 'background') {
      const parsed = parseBackground(value);
      if (!parsed) return null;
      result.background = parsed;
    } else if (value === null) {
      result[key] = null;
    } else if (key === 'windowHeader') {
      if (!isPlainRecord(value) || !Object.keys(value).length) return null;
      const parsed = parseWindowHeaderPresentation({
        ...(priorHeader ?? DEFAULT_WINDOW_HEADER),
        ...value,
      });
      if (!parsed) return null;
      const fields = headerValues(parsed);
      if (
        Object.entries(value).some(
          ([field, entry]) =>
            !Object.hasOwn(fields, field) || !sameReviewValue(entry, fields[field])
        )
      )
        return null;
      result.windowHeader = parsed;
    } else {
      if (!Array.isArray(value)) return null;
      const filters = parseSourceImageFilterStack({ version: 1, filters: identified(value, 16) });
      if (!filters) return null;
      result.sourceFilters = filters;
    }
  }
  return Object.keys(result).length ? result : null;
}

function mergeBackground(
  current: QuickEditBackgroundSettings,
  incoming: QuickEditBackgroundSettings
): QuickEditBackgroundSettings {
  const patch = { ...incoming };
  const keys = current.motion?.keys;
  if (keys && patch.motion) patch.motion = { ...patch.motion, keys };
  const layout = current.enabled ? current.layout : current.rememberedLayout;
  if (layout && patch.enabled) patch.layout = { ...layout, ...patch.layout };
  const next = updateQuickEditBackground(current, patch);
  if (sameReviewValue(backgroundValues(current), backgroundValues(next))) return current;
  if (next.enabled && next.type === 'gradient') {
    const paint = instantiatePaint({ kind: 'gradient', gradient: next.gradient }, () =>
      crypto.randomUUID()
    );
    if (paint.kind === 'gradient') next.gradient = paint.gradient;
  }
  return next;
}

type Appearance = Pick<QuickEditSourceStyle, QuickEditSourceStyleFamily | 'inherit'>;

/** Refuse a mode switch if that switch would discard recipient content or timeline keys. */
function installAppearance(next: Appearance, patch: AppearancePatch): boolean {
  const flags = { ...next.inherit };
  const { background, windowHeader, sourceFilters } = patch;
  if (background === 'inherit') {
    const prior = next.background;
    if (prior?.motion?.keys || prior?.rememberedImage || (prior?.enabled && prior.type === 'image'))
      return false;
  } else if (background?.enabled && background.type === 'image') {
    if (!next.background?.enabled || next.background.type !== 'image') return false;
    next.background = mergeBackground(next.background, {
      ...background,
      assetId: next.background.assetId,
    });
  } else if (background) {
    next.background = mergeBackground(next.background ?? { enabled: false }, background);
  }
  if (windowHeader === null || windowHeader === 'inherit') {
    const prior = next.windowHeader;
    if (prior?.title || prior?.url || prior?.faviconEnabled) return false;
    delete next.windowHeader;
  } else if (windowHeader) next.windowHeader = windowHeader;
  if (sourceFilters === null) delete next.sourceFilters;
  else if (sourceFilters && sourceFilters !== 'inherit') {
    if (
      !next.sourceFilters ||
      !sameReviewValue(filterValues(next.sourceFilters), filterValues(sourceFilters))
    )
      next.sourceFilters = {
        version: 1,
        filters: sourceFilters.filters.map((filter) => ({ ...filter, id: crypto.randomUUID() })),
      };
  }
  for (const family of Object.values(families)) {
    if (patch[family] === 'inherit') {
      delete next[family];
      flags[family] = true;
    } else if (patch[family] !== undefined) delete flags[family];
  }
  if (Object.keys(flags).length) next.inherit = flags;
  else delete next.inherit;
  return true;
}

function apply(
  content: QuickEditAdvancedContent,
  id: string | undefined,
  input: TemplateSnapshot
): QuickEditAdvancedContent | null {
  if (input.tool !== (id ? 'source-style' : 'background')) return null;
  if (!id) {
    const patch = parseAppearance(input, content.windowHeader);
    const next = { ...content };
    if (!patch || !installAppearance(next, patch)) return null;
    return sameReviewValue(next, content) ? content : next;
  }
  const current = content.sourceStyles?.find((style) => style.id === id);
  if (!current) return null;
  const previous = current.inherit?.windowHeader ? content.windowHeader : current.windowHeader;
  const patch = parseAppearance(input, previous);
  const next = { ...current };
  if (!patch || !installAppearance(next, patch)) return null;
  for (const edge of ['enter', 'exit'] as const) {
    const value = patch[edge];
    if (value === null) delete next[edge];
    else if (value) next[edge] = value;
  }
  if (sameReviewValue(next, current)) return content;
  const sourceStyles = admitQuickEditSourceStyle(content.sourceStyles, next);
  return sourceStyles ? { ...content, sourceStyles } : null;
}

/** Inheritance is a live relationship, distinct from an explicitly disabled family. */
export const appearanceAdapter: TemplateAdapter = {
  tools: ['source-style', 'background'],
  targets(content) {
    const styles = (content.sourceStyles ?? []).map((style): TemplateTarget => ({
      tool: 'source-style',
      selection: { kind: 'source-style', id: style.id },
      lane: 'style',
      snapshot: snapshot(content, style),
      apply: (next, input) => apply(next, style.id, input),
    }));
    return [
      ...styles,
      {
        tool: 'background',
        selection: { kind: 'none' },
        lane: 'source',
        snapshot: snapshot(content),
        apply: (next, input) => apply(next, undefined, input),
      },
    ];
  },
  parse(input) {
    return parseAppearance(input) ? structuredClone(input) : null;
  },
};
