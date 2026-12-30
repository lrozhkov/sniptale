import { createLazyDefaultOwner } from '@sniptale/foundation/default-owner';
import { applyAppTheme, type ThemeTargetOptions } from '@sniptale/ui/theme/dom';
import type { AppTheme, AppThemePreference } from '@sniptale/ui/theme/types';
import { resolvePalette } from '../../contracts/settings/palette-colors';
import {
  createThemePreferenceService,
  readPageThemeHint,
  type AppThemeSnapshot,
} from './preference-service';
import { paletteStyle, resolveAppTheme, type ThemeColors } from './paint-hint';

const standardColors: ThemeColors = {
  light: resolvePalette('light', 'sniptale'),
  dark: resolvePalette('dark', 'sniptale'),
};

const defaultThemeRuntime = createLazyDefaultOwner(() => ({
  service: createThemePreferenceService(),
  roots: new WeakMap<HTMLElement, { paintPalette(): void; dispose(): void }>(),
  standardViews: new Set<symbol>(),
}));

/** Protect commands and their portals from edits to either Sniptale preset. */
export function standardPaletteScope(mode: AppTheme) {
  return {
    'data-theme': mode,
    'data-sniptale-portal-scope': '',
    'data-sniptale-standard-palette': '',
    style: {
      ...paletteStyle('light', standardColors.light),
      ...paletteStyle('dark', standardColors.dark),
      colorScheme: mode,
      color: 'var(--sniptale-color-text-primary)',
      backgroundColor: 'var(--sniptale-color-surface-panel)',
    },
  };
}

/** Temporarily mask this page's colors, including body portals. Keep following the saved state. */
export function showStandardPagePalette(): () => void {
  const { roots, standardViews } = defaultThemeRuntime.getOwner();
  const root = document.documentElement;
  const view = Symbol();
  standardViews.add(view);
  roots.get(root)?.paintPalette();
  return () => {
    if (standardViews.delete(view) && !standardViews.size) roots.get(root)?.paintPalette();
  };
}

export function getStoredThemePreference(): AppThemePreference | null {
  return defaultThemeRuntime.getOwner().service.getStoredPreference();
}

/** Stable between changes for useSyncExternalStore. Reading does not start initialization. */
export function getAppThemeSnapshot(): AppThemeSnapshot {
  return defaultThemeRuntime.getOwner().service.getSnapshot();
}

export function subscribeAppTheme(listener: () => void): () => void {
  return defaultThemeRuntime.getOwner().service.subscribe(listener);
}

/** Same-window writes in the standalone editor do not fire a storage event. */
export function refreshAppTheme(): Promise<void> {
  return defaultThemeRuntime.getOwner().service.refresh();
}

export function applyScopedThemePreview(
  theme: AppTheme,
  target: HTMLElement | HTMLElement[] | null,
  options?: ThemeTargetOptions
): void {
  applyAppTheme(theme, target, options);
}

export async function setAppThemePreference(preference: AppThemePreference): Promise<AppTheme> {
  const { service } = defaultThemeRuntime.getOwner();
  await service.setPreference(preference);
  return service.getSnapshot().theme;
}

function applyPaletteInputs(root: HTMLElement, colors: ThemeColors, isolated: boolean) {
  for (const mode of ['light', 'dark'] as const) {
    // Owned pages can inherit token defaults. Explicit roots must mask every host-page input.
    const defaults = isolated ? null : paletteStyle(mode, standardColors[mode]);
    for (const [name, value] of Object.entries(paletteStyle(mode, colors[mode]))) {
      if (value === defaults?.[name]) root.style.removeProperty(name);
      else root.style.setProperty(name, value, isolated ? 'important' : '');
    }
  }
}

function initializeThemeRuntime(
  page: boolean,
  defaultPreference: AppThemePreference,
  target?: HTMLElement | HTMLElement[] | null,
  options?: ThemeTargetOptions
): () => void {
  if (typeof document === 'undefined') return () => {};
  const { service, roots, standardViews } = defaultThemeRuntime.getOwner();
  const hint = page && !service.getSnapshot().hydrated ? readPageThemeHint() : null;
  const elements = target ?? [document.documentElement, document.body];
  const targets = Array.isArray(elements) ? elements : [elements];

  const disposers = targets.filter(Boolean).map((root) => {
    const appearance = () => {
      const current = service.getSnapshot();
      return !current.hydrated && hint ? hint : current;
    };
    const paintPalette = (colors = appearance().colors) => {
      if (target || root === document.documentElement) {
        const standard = page && standardViews.size > 0;
        applyPaletteInputs(root, standard ? standardColors : colors, standard || !!target);
      }
    };
    const apply = () => {
      const current = appearance();
      paintPalette(current.colors);
      applyAppTheme(resolveAppTheme(current.preference ?? defaultPreference), root, options);
    };

    const unsubscribe = service.subscribe(apply, page ? 'page' : 'surface');
    roots.get(root)?.dispose();
    const dispose = () => {
      if (roots.get(root)?.dispose !== dispose) return;
      roots.delete(root);
      unsubscribe();
    };
    roots.set(root, { paintPalette, dispose });
    apply();
    return dispose;
  });

  return () => disposers.forEach((dispose) => dispose());
}

export function initializeAppTheme(
  defaultPreference: AppThemePreference = 'system',
  target?: HTMLElement | HTMLElement[] | null,
  options?: ThemeTargetOptions
): () => void {
  return initializeThemeRuntime(false, defaultPreference, target, options);
}

export function initializeExtensionPageTheme(
  defaultPreference: AppThemePreference = 'system'
): () => void {
  return initializeThemeRuntime(true, defaultPreference);
}
