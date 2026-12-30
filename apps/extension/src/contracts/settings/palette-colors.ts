export const PALETTE_FAMILIES = ['sniptale', 'neutral', 'nature', 'warm'] as const;
export type PaletteFamily = (typeof PALETTE_FAMILIES)[number];
export type PaletteMode = 'light' | 'dark';

export const PALETTE_FIELDS = [
  'accent',
  'canvas',
  'panel',
  'text',
  'secondary',
  'field',
  'border',
  'hover',
  'selected',
  'focus',
] as const;
export type PaletteField = (typeof PALETTE_FIELDS)[number];
/** Only an edited Nature or Warm scale from version 1 can retain its original base. */
export type PaletteOverrides = Partial<Record<PaletteField, string>> & { legacy?: true };
type DerivedRole =
  | 'fieldHover'
  | 'strong'
  | 'muted'
  | 'dim'
  | 'emphasis'
  | 'onAccent'
  | 'danger'
  | 'warning';
export type PaletteColors = Readonly<Record<PaletteField | DerivedRole, string>>;

const original: Record<PaletteFamily, Record<PaletteMode, PaletteColors>> = {
  sniptale: {
    light: {
      accent: '#4D49C5',
      canvas: '#EDF0F5',
      panel: '#FFFFFF',
      text: '#1D2336',
      secondary: '#525D75',
      field: '#F2F4F8',
      border: '#DCE1EB',
      hover: '#F3F5FA',
      selected: '#E1E5F4',
      focus: '#737D98',
      fieldHover: '#E9EDF6',
      strong: '#111625',
      muted: '#616C84',
      dim: '#666A76',
      emphasis: '#3935AB',
      onAccent: '#FFFFFF',
      danger: '#B11537',
      warning: '#874200',
    },
    dark: {
      accent: '#B4B2FF',
      canvas: '#151720',
      panel: '#20222C',
      text: '#EBEEF7',
      secondary: '#B5BED1',
      field: '#2B2E3C',
      border: '#424557',
      hover: '#313546',
      selected: '#414559',
      focus: '#989FB8',
      fieldHover: '#363A4C',
      strong: '#FFFFFF',
      muted: '#A4ADC4',
      dim: '#A0A6B8',
      emphasis: '#CFCDFF',
      onAccent: '#20222C',
      danger: '#FF9D9A',
      warning: '#F4C56F',
    },
  },
  neutral: {
    light: {
      accent: '#30343B',
      canvas: '#F1F2F3',
      panel: '#FFFFFF',
      text: '#1D2024',
      secondary: '#50545C',
      field: '#F5F6F7',
      border: '#D6D8DD',
      hover: '#F2F3F5',
      selected: '#E3E6E9',
      focus: '#72777F',
      fieldHover: '#EBEDF0',
      strong: '#101215',
      muted: '#61656C',
      dim: '#686A70',
      emphasis: '#14181D',
      onAccent: '#FFFFFF',
      danger: '#AF203B',
      warning: '#834400',
    },
    dark: {
      accent: '#E0E4EA',
      canvas: '#141517',
      panel: '#202123',
      text: '#F1F2F4',
      secondary: '#BFC2C8',
      field: '#2A2C2F',
      border: '#43464A',
      hover: '#323438',
      selected: '#404348',
      focus: '#9FA4AC',
      fieldHover: '#393C40',
      strong: '#FFFFFF',
      muted: '#AAB0B9',
      dim: '#A3A8B1',
      emphasis: '#FFFFFF',
      onAccent: '#202123',
      danger: '#FFA49B',
      warning: '#EFCA87',
    },
  },
  nature: {
    light: {
      accent: '#17654C',
      canvas: '#E6EEE8',
      panel: '#F8FCF8',
      text: '#192E25',
      secondary: '#456153',
      field: '#EFF6F0',
      border: '#C9DED2',
      hover: '#EAF3ED',
      selected: '#D3E9DE',
      focus: '#547F6C',
      fieldHover: '#E1EFE6',
      strong: '#11281D',
      muted: '#526F5E',
      dim: '#586E62',
      emphasis: '#0D4C37',
      onAccent: '#FFFFFF',
      danger: '#AF203B',
      warning: '#804500',
    },
    dark: {
      accent: '#74E2C1',
      canvas: '#11191B',
      panel: '#1C2526',
      text: '#E6F0EE',
      secondary: '#ADC7C0',
      field: '#263334',
      border: '#3E5350',
      hover: '#2B3B39',
      selected: '#334B46',
      focus: '#8CB3A6',
      fieldHover: '#30413E',
      strong: '#F5FFFC',
      muted: '#A5BDB5',
      dim: '#9EB3AC',
      emphasis: '#A6F3DD',
      onAccent: '#132621',
      danger: '#FF9C97',
      warning: '#F6CA84',
    },
  },
  warm: {
    light: {
      accent: '#934019',
      canvas: '#F3EFE7',
      panel: '#FFFCF8',
      text: '#30271F',
      secondary: '#695340',
      field: '#F7F2EB',
      border: '#E5D8C8',
      hover: '#F9F1E8',
      selected: '#F4E2D2',
      focus: '#926D54',
      fieldHover: '#F2E9DF',
      strong: '#221911',
      muted: '#78614F',
      dim: '#756452',
      emphasis: '#773415',
      onAccent: '#FFFFFF',
      danger: '#AF1937',
      warning: '#814606',
    },
    dark: {
      accent: '#FFB387',
      canvas: '#1E1A18',
      panel: '#2A2522',
      text: '#F6ECE4',
      secondary: '#D0BCAE',
      field: '#372F2A',
      border: '#58473C',
      hover: '#40362F',
      selected: '#514036',
      focus: '#B29B89',
      fieldHover: '#463932',
      strong: '#FFF9F3',
      muted: '#C5AE9F',
      dim: '#B9A597',
      emphasis: '#FFCAA9',
      onAccent: '#2A211D',
      danger: '#FFA69D',
      warning: '#F5CF84',
    },
  },
};

export function normalizePaletteHex(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value) ? value.toUpperCase() : null;
}

function channel(hex: string, offset: number): number {
  return Number.parseInt(hex.slice(offset, offset + 2), 16);
}

function luminance(hex: string): number {
  const linear = (offset: number) => {
    const fraction = channel(hex, offset) / 255;
    return fraction <= 0.04045 ? fraction / 12.92 : ((fraction + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

export function paletteContrast(left: string, right: string): number {
  const a = luminance(left);
  const b = luminance(right);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function blend(base: string, tint: string, fraction: number): string {
  const part = (offset: number) => {
    const value = channel(base, offset) * (1 - fraction) + channel(tint, offset) * fraction;
    return Math.round(value).toString(16).padStart(2, '0').toUpperCase();
  };
  return '#' + part(1) + part(3) + part(5);
}

function accentLabel(panel: string, accent: string): string {
  if (paletteContrast(panel, accent) >= 4.5) return panel;
  return paletteContrast('#FFFFFF', accent) >= 4.5 ? '#FFFFFF' : '#000000';
}

function neutralSurfaces(family: 'nature' | 'warm') {
  const scale = original[family];
  return {
    light: derive('light', scale.light, { canvas: '#EBEDEF', panel: '#FFFFFF' }),
    dark: derive('dark', scale.dark, { canvas: '#121315', panel: '#242527' }),
  };
}

// Recalculate once. User edits must derive from the complete new scale, including its inputs.
const presets = {
  ...original,
  nature: neutralSurfaces('nature'),
  warm: neutralSurfaces('warm'),
};

/** Unedited presets follow the current scale. A saved version 1 edit keeps its original base. */
export function resolvePalette(
  mode: PaletteMode,
  family: PaletteFamily,
  overrides: PaletteOverrides = {}
): PaletteColors {
  const base = (overrides.legacy ? original : presets)[family][mode];
  return derive(mode, base, overrides);
}

/** Keep the authored scale until one of a role's inputs changes. Explicit fields always win. */
function derive(
  mode: PaletteMode,
  base: PaletteColors,
  overrides: PaletteOverrides
): PaletteColors {
  const { accent, panel, text, canvas } = { ...base, ...overrides };
  const dark = mode === 'dark';
  const surfaceChanged = panel !== base.panel || text !== base.text;
  const accentChanged = accent !== base.accent;
  const shade = (
    role: PaletteField,
    changed: boolean,
    start: string,
    end: string,
    amount: number
  ) => overrides[role] ?? (changed ? blend(start, end, amount) : base[role]);
  const secondary = shade('secondary', surfaceChanged, panel, text, dark ? 0.8 : 0.78);
  const field = shade('field', surfaceChanged, panel, text, dark ? 0.06 : 0.045);
  const fieldChanged = field !== base.field || text !== base.text;
  const labelChanged = secondary !== base.secondary || panel !== base.panel;
  const tintChanged = accentChanged || panel !== base.panel;
  return {
    ...base,
    accent,
    panel,
    text,
    canvas,
    secondary,
    field,
    border: shade('border', fieldChanged, field, text, 0.12),
    hover: shade('hover', surfaceChanged, panel, text, dark ? 0.09 : 0.05),
    selected: shade('selected', tintChanged, panel, accent, dark ? 0.16 : 0.12),
    focus: shade('focus', tintChanged, panel, accent, 0.86),
    fieldHover: fieldChanged ? blend(field, text, 0.045) : base.fieldHover,
    strong: text !== base.text ? blend(text, dark ? '#FFFFFF' : '#000000', 0.32) : base.strong,
    muted: labelChanged ? blend(secondary, panel, 0.08) : base.muted,
    dim: labelChanged ? blend(secondary, panel, 0.11) : base.dim,
    emphasis: accentChanged || text !== base.text ? blend(accent, text, 0.28) : base.emphasis,
    onAccent: tintChanged ? accentLabel(panel, accent) : base.onAccent,
  };
}

export interface PaletteIssue {
  foreground: keyof PaletteColors | 'success';
  background:
    | keyof PaletteColors
    | 'accentSoft'
    | 'dangerSoft'
    | 'warningSoft'
    | 'successSoft'
    | 'successBadge';
  ratio: number;
  minimum: number;
  reversed: boolean;
}

/** Compare unrounded ratios. A focus indicator never qualifies for the text warning. */
export function contrastDecision({
  ratio,
  minimum,
  reversed,
}: Pick<PaletteIssue, 'ratio' | 'minimum' | 'reversed'>) {
  if (reversed || !(ratio >= 3)) return 'blocked';
  return ratio >= minimum ? 'pass' : 'warning';
}

/** Storage and explicit user choices use the worst pair. Presets and suggestions stay strict. */
export function paletteDecision(mode: PaletteMode, colors: PaletteColors) {
  const first = paletteIssues(mode, colors)[0];
  return first ? contrastDecision(first) : 'pass';
}

/** All blends below are on the actual panel, matching the sRGB overlays in design-tokens.css. */
export function paletteIssues(mode: PaletteMode, colors: PaletteColors): PaletteIssue[] {
  const issues: PaletteIssue[] = [];
  const success = mode === 'dark' ? '#69E9B3' : '#00563E';
  const expanded = blend(colors.panel, colors.field, 0.82);
  const surfaces = {
    ...colors,
    successSoft: blend(
      colors.panel,
      mode === 'dark' ? '#10B981' : '#059669',
      mode === 'dark' ? 0.15 : 0.1
    ),
    successBadge: blend(expanded, success, 0.12),
    accentSoft: blend(colors.panel, colors.accent, 0.12),
    dangerSoft: blend(
      colors.panel,
      mode === 'dark' ? '#EF4444' : '#E11D48',
      mode === 'dark' ? 0.15 : 0.1
    ),
    warningSoft: blend(
      colors.panel,
      mode === 'dark' ? '#F59E0B' : '#D97706',
      mode === 'dark' ? 0.15 : 0.12
    ),
  };
  const check = (
    foreground: PaletteIssue['foreground'],
    background: PaletteIssue['background'],
    minimum = 4.5
  ) => {
    const ink = foreground === 'success' ? success : colors[foreground];
    const surface = surfaces[background];
    const ratio = paletteContrast(ink, surface);
    const reversed =
      foreground === 'text' && luminance(ink) > luminance(surface) !== (mode === 'dark');
    if (reversed || !(ratio >= minimum))
      issues.push({ foreground, background, ratio, minimum, reversed });
  };
  for (const surface of [
    'canvas',
    'panel',
    'field',
    'hover',
    'fieldHover',
    'selected',
    'accentSoft',
  ] as const) {
    for (const ink of [
      'text',
      'strong',
      'secondary',
      'accent',
      'emphasis',
      'success',
      'danger',
      'warning',
    ] as const) {
      check(ink, surface);
    }
    check('focus', surface, 3);
    if (surface !== 'selected' && surface !== 'accentSoft') {
      check('dim', surface);
      if (surface !== 'fieldHover') check('muted', surface);
    }
  }
  check('onAccent', 'accent');
  check('danger', 'dangerSoft');
  check('warning', 'warningSoft');
  check('success', 'successSoft');
  check('success', 'successBadge');
  return issues.sort((a, b) => {
    const left = contrastDecision(a) === 'blocked';
    const right = contrastDecision(b) === 'blocked';
    if (left !== right) return left ? -1 : 1;
    return a.ratio - b.ratio;
  });
}

/** Search the two constant-hue rays in sRGB, nearest lightness first. No implicit application. */
export function suggestPaletteColor(
  mode: PaletteMode,
  family: PaletteFamily,
  overrides: PaletteOverrides,
  field: PaletteField
): string | null {
  const original = resolvePalette(mode, family, overrides);
  if (!paletteIssues(mode, original).length) return original[field];
  const source = original[field];
  const rgb = [channel(source, 1), channel(source, 3), channel(source, 5)];
  const lightness = (Math.min(...rgb) + Math.max(...rgb)) / 2;
  for (let distance = 0.5; distance <= 255; distance += 0.5) {
    for (const target of [0, 255]) {
      const span = Math.abs(target - lightness);
      if (distance > span) continue;
      const color = blend(source, target ? '#FFFFFF' : '#000000', distance / span);
      const candidate = resolvePalette(mode, family, { ...overrides, [field]: color });
      if (!paletteIssues(mode, candidate).length) return color;
    }
  }
  return null;
}
