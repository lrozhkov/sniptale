// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  decodePalettePaintHint,
  encodePalettePaintHint,
  paletteStyle,
  PALETTE_PAINT_KEY,
  resolveAppTheme,
  resolveThemeColors,
  THEME_STORAGE_KEY,
} from './paint-hint';
import { getAppThemeSnapshot, initializeExtensionPageTheme } from './index';
import { readThemePaintHint, reconcileThemePaintHint } from './preference-service';
import { defaultInterfacePalette } from '../../contracts/settings/interface-palette';
import { PALETTE_FAMILIES, resolvePalette } from '../../contracts/settings/palette-colors';
import {
  createPaletteRecord,
  INTERFACE_PALETTE_KEY,
} from '../../composition/persistence/interface-palette';
import { browserStorage } from '../../composition/persistence/infrastructure/browser-storage';
import {
  runWithAtomicPersistenceMutationPermit,
  runWithPersistentDataErasureBarrier,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import { eraseExtensionPageLocalStorage } from '../../composition/persistence/privacy-erasure/page-local-storage';

const popup = readFileSync('apps/extension/public/popup-theme-paint.js', 'utf8');

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('data-theme');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({ matches: true })),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('resolves an explicit stored paint hint before asynchronous theme hydration', () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'light');

  expect(readThemePaintHint()).toBe('light');
  expect(resolveAppTheme(readThemePaintHint() ?? 'system')).toBe('light');
});

it('falls back to the system palette when no valid hint exists', () => {
  window.localStorage.setItem(THEME_STORAGE_KEY, 'invalid');

  expect(readThemePaintHint()).toBeNull();
  expect(resolveAppTheme(readThemePaintHint() ?? 'system')).toBe('dark');
});

it('paints the same fixed color slots in the early popup script and the page reader', () => {
  localStorage.setItem(THEME_STORAGE_KEY, 'light');
  localStorage.setItem('sniptale-locale-preference', 'ru');
  for (const family of PALETTE_FAMILIES) {
    const colors = {
      light: resolvePalette('light', family),
      dark: resolvePalette('dark', family, family === 'nature' ? { accent: '#8DEEC2' } : {}),
    };
    const hint = encodePalettePaintHint(colors);
    expect(decodePalettePaintHint(hint)).toEqual(colors);
    localStorage.setItem(PALETTE_PAINT_KEY, hint);
    document.documentElement.removeAttribute('style');
    runInNewContext(popup, { document, window });
    const root = document.documentElement;
    expect(root.dataset['theme']).toBe('light');
    expect(root.lang).toBe('ru');
    expect(root.style.colorScheme).toBe('light');
    for (const mode of ['light', 'dark'] as const) {
      for (const [key, value] of Object.entries(paletteStyle(mode, colors[mode]))) {
        expect(root.style.getPropertyValue(key)).toBe(value);
      }
    }
  }
});

it('rejects broken hints without applying a partial palette or changing locale and mode', () => {
  const valid = encodePalettePaintHint(resolveThemeColors(defaultInterfacePalette()));
  localStorage.setItem('sniptale-locale-preference', 'en-US');
  for (const broken of [
    '',
    'v1' + valid.slice(2),
    'v3' + valid.slice(2),
    valid.slice(0, -1),
    valid + ' ',
    valid.slice(0, -7) + 'url(#x)',
    valid.slice(0, -7) + '!ABCDEF',
    valid.slice(0, 2) + '#abc123' + valid.slice(9),
    valid.slice(0, 128) + '#12345Z' + valid.slice(135),
    'v2' + '#FFFFFF'.repeat(36),
  ]) {
    expect(decodePalettePaintHint(broken)).toBeNull();
    localStorage.setItem(PALETTE_PAINT_KEY, broken);
    runInNewContext(popup, { document, window });
    const root = document.documentElement;
    expect(root.style.length).toBe(1);
    expect(root.style.colorScheme).toBe('dark');
    expect(root.lang).toBe('en-US');
  }
});

it('paints a warm page immediately and removes stale inputs on authoritative reset', async () => {
  const profiles = defaultInterfacePalette();
  profiles.dark.selected = 'warm';
  localStorage.setItem(THEME_STORAGE_KEY, 'dark');
  localStorage.setItem(PALETTE_PAINT_KEY, encodePalettePaintHint(resolveThemeColors(profiles)));
  const initial = Promise.withResolvers<Record<string, unknown>>();
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  vi.spyOn(browserStorage.local, 'get').mockReturnValue(initial.promise);
  const close = initializeExtensionPageTheme();
  const root = document.documentElement;
  const accent = () => root.style.getPropertyValue('--sniptale-palette-dark-accent');
  expect(root.dataset['theme']).toBe('dark');
  expect(accent()).toBe('#FFB387');
  expect(getAppThemeSnapshot().hydrated).toBe(false);
  initial.resolve({ [THEME_STORAGE_KEY]: 'light' });
  await vi.waitFor(() => expect(getAppThemeSnapshot().hydrated).toBe(true));
  expect(accent()).toBe('');
  expect(root.dataset['theme']).toBe('light');
  expect(localStorage.getItem(PALETTE_PAINT_KEY)).toBeNull();
  close();
});

it('keeps warning colors out of the first paint until the accepted profile loads', async () => {
  const palettes = defaultInterfacePalette();
  palettes.light.overrides.sniptale = { secondary: '#737373' };
  const colors = resolveThemeColors(palettes);
  const hint = encodePalettePaintHint(colors);
  expect(decodePalettePaintHint(hint)).toBeNull();
  localStorage.setItem(PALETTE_PAINT_KEY, hint);
  localStorage.setItem(THEME_STORAGE_KEY, 'light');
  runInNewContext(popup, { document, window });
  const root = document.documentElement;
  const secondary = () => root.style.getPropertyValue('--sniptale-palette-light-secondary');
  expect(secondary()).toBe('');
  expect(root.dataset['theme']).toBe('light');

  const initial = Promise.withResolvers<Record<string, unknown>>();
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  vi.spyOn(browserStorage.local, 'get').mockReturnValue(initial.promise);
  const close = initializeExtensionPageTheme();
  try {
    expect(secondary()).toBe('');
    initial.resolve({
      [THEME_STORAGE_KEY]: 'light',
      [INTERFACE_PALETTE_KEY]: createPaletteRecord(palettes),
    });
    await vi.waitFor(() => expect(getAppThemeSnapshot().hydrated).toBe(true));
    expect(secondary()).toBe('#737373');
    expect(localStorage.getItem(PALETTE_PAINT_KEY)).toBeNull();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  } finally {
    close();
  }
});

it('stale paint cannot resurrect erased preferences', async () => {
  const old = defaultInterfacePalette();
  old.light.selected = 'nature';
  const restored = defaultInterfacePalette();
  restored.light.selected = 'warm';
  const oldHint = encodePalettePaintHint(resolveThemeColors(old));
  const newHint = encodePalettePaintHint(resolveThemeColors(restored));
  let storage: Record<string, unknown>;
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  const get = vi
    .spyOn(browserStorage.local, 'get')
    .mockImplementation(async () => ({ ...storage }));
  const set = vi.spyOn(browserStorage.local, 'set');

  for (const action of ['erase', 'preserve', 'replace']) {
    const preservePreferences = action === 'preserve';
    storage = { [THEME_STORAGE_KEY]: 'dark', [INTERFACE_PALETTE_KEY]: createPaletteRecord(old) };
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    localStorage.setItem(PALETTE_PAINT_KEY, 'corrupt');
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    get.mockImplementationOnce(async () => {
      const captured = { ...storage };
      paused.resolve();
      await resume.promise;
      return captured;
    });
    const early = reconcileThemePaintHint();
    await paused.promise;
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const erasure = runWithPersistentDataErasureBarrier(async () => {
      entered.resolve();
      await finish.promise;
      eraseExtensionPageLocalStorage(localStorage, { preservePreferences });
      if (!preservePreferences) storage = {};
    });
    resume.resolve();
    await early;
    expect(localStorage.getItem(PALETTE_PAINT_KEY)).toBe(oldHint);
    await entered.promise;
    const replacement =
      action === 'replace'
        ? runWithAtomicPersistenceMutationPermit(() => {
            storage = {
              [THEME_STORAGE_KEY]: 'light',
              [INTERFACE_PALETTE_KEY]: createPaletteRecord(restored),
            };
            localStorage.setItem(THEME_STORAGE_KEY, 'light');
            localStorage.setItem(PALETTE_PAINT_KEY, newHint);
          })
        : undefined;
    const late = reconcileThemePaintHint();
    finish.resolve();
    await Promise.all([erasure, replacement, late]);

    expect(readThemePaintHint()).toBe(
      action === 'replace' ? 'light' : preservePreferences ? 'dark' : null
    );
    expect(localStorage.getItem(PALETTE_PAINT_KEY)).toBe(
      action === 'replace' ? newHint : preservePreferences ? oldHint : null
    );
  }
  expect(set).not.toHaveBeenCalled();
});
