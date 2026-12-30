import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { readPaletteMode } from '../../../contracts/settings/interface-palette';
import { resolvePalette, type PaletteMode } from '../../../contracts/settings/palette-colors';
import { parseInteractionPreferences } from '../../../contracts/settings/interaction';
import type { ContentRuntimeShimBrowserAdapter } from '@sniptale/platform/browser/content-runtime-shim';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type AppLocale } from '@sniptale/platform/i18n/config';
import {
  normalizePageLaunchPreferences,
  type PageLaunchPreferences,
} from '../../../contracts/page-launch';
import {
  createContentShimTranslations,
  type ContentShimTranslate,
} from '../../../platform/i18n/content-shim';
import type { TranslationKey } from '../../../platform/i18n/types';
import type { ShimQuickAction } from './quick-actions';

export const SHIM_APPEARANCE_KEYS = [
  'sniptale-locale-preference',
  'sniptale-theme-preference',
  'sniptale-interface-palettes',
] as const;

function launcherColors(mode: PaletteMode, raw: unknown) {
  const profile = readPaletteMode(raw, mode);
  const family = profile?.selected ?? 'sniptale';
  const { panel, text, border, hover, focus, accent, selected, danger } = resolvePalette(
    mode,
    family,
    profile?.overrides[family]
  );
  return { panel, text, border, hover, focus, accent, selected, danger };
}

/** Recover valid sibling profiles for display without exposing versions or dormant edits. */
export function projectShimColors(record: unknown) {
  const value = isPlainRecord(record) ? record['palettes'] : null;
  return {
    light: launcherColors('light', value),
    dark: launcherColors('dark', value),
  };
}

export interface ShimPagePresentation {
  preferences: PageLaunchPreferences;
  hand?: boolean;
  locale: AppLocale;
  theme: 'light' | 'dark' | 'system';
  colors: ReturnType<typeof projectShimColors>;
  translate: ContentShimTranslate;
}
const bundledNames: Readonly<
  Record<string, Extract<TranslationKey, `shared.defaults.${string}`> | undefined>
> = {
  'default-visible-download': 'shared.defaults.quickActionVisibleDownload',
  'default-full-page-download': 'shared.defaults.quickActionFullPageDownload',
  'default-selection-download': 'shared.defaults.quickActionSelectionDownload',
  'default-visible-copy': 'shared.defaults.quickActionVisibleCopy',
  'default-visible-edit': 'shared.defaults.quickActionVisibleEdit',
  'default-desktop-capture': 'shared.defaults.quickActionDesktopDownload',
  'default-visible-library': 'shared.defaults.quickActionVisibleLibrary',
};
export function getShimQuickActionName(
  action: ShimQuickAction,
  translate: ContentShimTranslate
): string {
  const bundled = bundledNames[action.bundledId ?? ''] ?? bundledNames[action.id];
  return bundled && action.customized !== true
    ? translate(bundled)
    : action.name?.trim() || action.id;
}
export function createShimPreferencesLoader(browser: ContentRuntimeShimBrowserAdapter) {
  const translations = createContentShimTranslations();
  return async (): Promise<ShimPagePresentation> => {
    const [sync, local] = await Promise.all([
      browser.getSyncStorage(['sniptale_settings']),
      browser.getLocalStorage([...SHIM_APPEARANCE_KEYS]).catch((): Record<string, unknown> => ({})),
    ]);
    const settings: unknown = sync['sniptale_settings'];
    const raw: unknown =
      typeof settings === 'object' && settings !== null
        ? Object.getOwnPropertyDescriptor(settings, 'pageLaunch')?.value
        : undefined;
    const locale: unknown = local['sniptale-locale-preference'];
    const theme: unknown = local['sniptale-theme-preference'];
    const selected = SUPPORTED_LOCALES.find((candidate) => candidate === locale) ?? DEFAULT_LOCALE;
    const interaction: unknown =
      settings && typeof settings === 'object'
        ? Object.getOwnPropertyDescriptor(settings, 'interaction')?.value
        : undefined;
    const preferences = normalizePageLaunchPreferences(raw);
    if (preferences.enabled) await translations.prepare(selected);
    return {
      preferences,
      hand: parseInteractionPreferences(interaction)?.hand ?? true,
      locale: selected,
      translate: translations.forLocale(selected),
      colors: projectShimColors(preferences.enabled ? local['sniptale-interface-palettes'] : null),
      theme: theme === 'light' || theme === 'dark' ? theme : 'system',
    };
  };
}
