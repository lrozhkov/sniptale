import type { AppTheme, AppThemePreference } from '@sniptale/ui/theme/types';
import type { InterfacePalette } from '../../contracts/settings/interface-palette';
import {
  PALETTE_FIELDS,
  paletteIssues,
  resolvePalette,
  type PaletteColors,
} from '../../contracts/settings/palette-colors';

export const PALETTE_PAINT_KEY = 'sniptale-palette-paint-hint';
export { THEME_STORAGE_KEY } from '../../contracts/settings/interface-palette';

function isThemePreference(value: unknown): value is AppThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function normalizeStoredThemePreference(value: unknown): AppThemePreference | null {
  return isThemePreference(value) ? value : null;
}

export function resolveAppTheme(preference: AppThemePreference = 'system'): AppTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

// Keep the order and version in sync with public/popup-theme-paint.js.
const paintRoles = [
  ...PALETTE_FIELDS,
  'fieldHover',
  'strong',
  'muted',
  'dim',
  'emphasis',
  'onAccent',
  'danger',
  'warning',
] as const;

export type ThemeColors = Record<AppTheme, PaletteColors>;

export function resolveThemeColors(palettes: InterfacePalette): ThemeColors {
  const resolve = (mode: AppTheme) => {
    const { selected, overrides } = palettes[mode];
    return resolvePalette(mode, selected, overrides[selected]);
  };
  return { light: resolve('light'), dark: resolve('dark') };
}

/** Only the fixed role list can supply CSS property names, including for a local preview. */
export function paletteStyle(mode: AppTheme, colors: PaletteColors): Record<string, string> {
  const style: Record<string, string> = {};
  for (const role of paintRoles) {
    const suffix = role.replace(/[A-Z]/gu, (letter) => '-' + letter.toLowerCase());
    style['--sniptale-palette-' + mode + '-' + suffix] = colors[role];
  }
  return style;
}

/** Fixed-width opaque colors only. The hint cannot carry overrides, identities or property names. */
export function encodePalettePaintHint(colors: ThemeColors): string {
  const encode = (mode: AppTheme) => paintRoles.map((role) => colors[mode][role]).join('');
  return 'v2' + encode('light') + encode('dark');
}

/** A hint covers both selected scales and never carries an accepted contrast warning. */
export function canCacheThemeColors(colors: ThemeColors): boolean {
  return !paletteIssues('light', colors.light).length && !paletteIssues('dark', colors.dark).length;
}

export function decodePalettePaintHint(value: string | null): ThemeColors | null {
  if (!value || value.length !== 254 || !value.startsWith('v2')) return null;
  let offset = 2;
  const decode = (mode: AppTheme) => {
    const colors = { ...resolvePalette(mode, 'sniptale') };
    for (const role of paintRoles) {
      const hex = value.slice(offset, offset + 7);
      if (!/^#[0-9A-F]{6}$/u.test(hex)) return null;
      colors[role] = hex;
      offset += 7;
    }
    return colors;
  };
  const light = decode('light');
  const dark = decode('dark');
  if (!light || !dark) return null;
  const colors = { light, dark };
  return canCacheThemeColors(colors) ? colors : null;
}
