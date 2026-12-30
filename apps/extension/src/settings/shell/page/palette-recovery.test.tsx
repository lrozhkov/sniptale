// @vitest-environment jsdom

import { resolveThemeSafePortalTarget } from '@sniptale/ui/theme/safe-portal';
import { act, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { browserStorage } from '../../../composition/persistence/infrastructure/browser-storage';
import {
  createPaletteRecord,
  INTERFACE_PALETTE_KEY,
} from '../../../composition/persistence/interface-palette';
import {
  defaultInterfacePalette,
  THEME_STORAGE_KEY,
} from '../../../contracts/settings/interface-palette';
import { resolvePalette } from '../../../contracts/settings/palette-colors';
import {
  getAppThemeSnapshot,
  initializeExtensionPageTheme,
  paletteStyle,
  refreshAppTheme,
} from '../../../ui/theme';
import { PaletteRecovery } from './palette-recovery';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let container: HTMLDivElement;
let root: Root;
let closePage: (() => void) | undefined;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('chrome', undefined);
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  vi.spyOn(browserStorage, 'canObserveChanges').mockReturnValue(false);
  vi.spyOn(browserStorage.local, 'set').mockResolvedValue(undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  closePage?.();
  closePage = undefined;
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  document.body.removeAttribute('style');
  document.body.removeAttribute('data-theme');
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Surface() {
  const [atAppearance, setAppearance] = useState(false);
  return (
    <>
      <PaletteRecovery
        atAppearance={atAppearance}
        locked={false}
        onOpenAppearance={() => setAppearance(true)}
      />
      {atAppearance ? (
        <details open>
          <summary>Appearance</summary>
          <button type="button" data-ui="settings.palette.open" data-mode="light">
            Light
          </button>
          <button type="button" data-ui="settings.palette.open" data-mode="dark">
            Dark
          </button>
        </details>
      ) : null}
    </>
  );
}

async function renderRecovery() {
  await act(async () => {
    root.render(
      <StrictMode>
        <Surface />
      </StrictMode>
    );
  });
}

function control<T extends HTMLElement = HTMLButtonElement>(name: string) {
  return container.querySelector<T>(`[data-ui="settings.palette.${name}"]`)!;
}

function activate(name: string) {
  act(() => {
    const button = control(name);
    button.focus();
    button.click();
  });
}

it('keeps strict custom focus colors out of the first keyboard action without saving', async () => {
  const palettes = defaultInterfacePalette();
  palettes.light.overrides.sniptale = { focus: '#000000' };
  palettes.dark.overrides.sniptale = { focus: '#FFFFFF' };
  const record = createPaletteRecord(palettes);
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [THEME_STORAGE_KEY]: 'dark',
    [INTERFACE_PALETTE_KEY]: record,
  });
  closePage = initializeExtensionPageTheme();
  await refreshAppTheme();
  await renderRecovery();
  const banner = control<HTMLDivElement>('recovery');
  const focus = '--sniptale-palette-dark-focus';
  const rootStyle = document.documentElement.style;
  expect(banner.classList.contains('sr-only')).toBe(true);
  expect(banner.style.getPropertyValue(focus)).toBe('#989FB8');
  expect(rootStyle.getPropertyValue(focus)).toBe('#FFFFFF');
  const set = vi.spyOn(Storage.prototype, 'setItem');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  activate('open-standard');
  expect(rootStyle.getPropertyValue(focus)).toBe('#989FB8');
  expect(banner.classList.contains('sr-only')).toBe(false);
  activate('open-appearance');
  expect(document.activeElement?.getAttribute('data-mode')).toBe('dark');
  activate('exit-standard');
  expect(document.activeElement).toBe(control('open-standard'));
  expect(banner.classList.contains('sr-only')).toBe(true);
  expect(rootStyle.getPropertyValue(focus)).toBe('#FFFFFF');
  expect(record.palettes).toEqual(palettes);
  expect(set).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(browserStorage.local.set).not.toHaveBeenCalled();
});

it('protects the first action and its portals without inheriting Sniptale edits', async () => {
  const palettes = defaultInterfacePalette();
  palettes.light.overrides.sniptale = { secondary: '#737373' };
  const values = {
    [THEME_STORAGE_KEY]: 'light',
    [INTERFACE_PALETTE_KEY]: createPaletteRecord(palettes),
  };
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => ({ ...values }));
  closePage = initializeExtensionPageTheme();
  await refreshAppTheme();
  await renderRecovery();
  const entry = control('open-standard');
  const banner = control<HTMLDivElement>('recovery');
  expect(banner.classList.contains('sr-only')).toBe(false);
  expect(resolveThemeSafePortalTarget(entry)).toBe(banner);
  expect(banner.dataset['theme']).toBe('light');
  expect(banner.hasAttribute('data-sniptale-standard-palette')).toBe(true);
  expect(banner.style.getPropertyValue('--sniptale-inspector-root-focus-outline')).toBe('');
  expect(banner.style.getPropertyValue('--sniptale-inspector-focus-outline')).toBe('');
  for (const mode of ['light', 'dark'] as const) {
    const standard = paletteStyle(mode, resolvePalette(mode, 'sniptale'));
    for (const [key, color] of Object.entries(standard)) {
      expect(banner.style.getPropertyValue(key)).toBe(color);
    }
  }
  const rootStyle = document.documentElement.style;
  const secondary = () => rootStyle.getPropertyValue('--sniptale-palette-light-secondary');
  expect(secondary()).toBe('#737373');
  const start = getAppThemeSnapshot();
  const cacheWrite = vi.spyOn(Storage.prototype, 'setItem');
  activate('open-standard');
  expect(document.activeElement).toBe(control('exit-standard'));
  expect(secondary()).toBe('#525D75');
  expect(getAppThemeSnapshot()).toBe(start);
  expect(cacheWrite).not.toHaveBeenCalled();
  expect(banner.textContent).toContain('settings.appearance.palette.standardHint');
  activate('open-appearance');
  expect(document.activeElement?.getAttribute('data-mode')).toBe('light');
  container.querySelector('details')!.open = false;
  activate('open-appearance');
  expect(document.activeElement).toBe(container.querySelector('summary'));
  activate('exit-standard');
  expect(document.activeElement).toBe(entry);
  expect(secondary()).toBe('#737373');
  activate('open-standard');
  values[THEME_STORAGE_KEY] = 'dark';
  await act(async () => refreshAppTheme());
  expect(banner.dataset['theme']).toBe('dark');
  expect(secondary()).toBe('#525D75');
  act(() => root.render(null));
  expect(secondary()).toBe('#737373');
  expect(document.documentElement.dataset['theme']).toBe('dark');
  expect(browserStorage.local.set).not.toHaveBeenCalled();
});

it('keeps recovery visible when a connected projection omits the saved record status', async () => {
  vi.stubGlobal('sniptaleConnectedGallery', {});
  const read = vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [THEME_STORAGE_KEY]: 'dark',
    [INTERFACE_PALETTE_KEY]: defaultInterfacePalette(),
  });
  closePage = initializeExtensionPageTheme();
  await refreshAppTheme();
  await renderRecovery();
  const banner = control<HTMLDivElement>('recovery');
  const accepted = getAppThemeSnapshot();
  expect(accepted.paletteFallback).toBe('projected');
  expect(banner.classList.contains('sr-only')).toBe(false);
  activate('open-standard');
  expect(banner.textContent).toContain('settings.appearance.palette.standardHint');
  read.mockRejectedValueOnce(new Error('revoked'));
  await expect(refreshAppTheme()).rejects.toThrow('revoked');
  activate('exit-standard');
  expect(getAppThemeSnapshot()).toBe(accepted);
  expect(document.documentElement.dataset['theme']).toBe('dark');
  expect(banner.classList.contains('sr-only')).toBe(false);
  activate('open-standard');
  read.mockResolvedValue({ [INTERFACE_PALETTE_KEY]: null });
  await act(async () => refreshAppTheme());
  expect(banner.textContent).toContain('settings.appearance.palette.invalid');
  expect(browserStorage.local.set).not.toHaveBeenCalled();
});

it('keeps damaged settings readable and offers no unavailable import or reset', async () => {
  const read = vi.spyOn(browserStorage.local, 'get').mockRejectedValue(new Error('offline'));
  closePage = initializeExtensionPageTheme();
  await expect(refreshAppTheme()).rejects.toThrow('offline');
  await renderRecovery();
  const banner = control<HTMLDivElement>('recovery');
  expect(banner.classList.contains('sr-only')).toBe(false);
  activate('open-standard');
  expect(banner.textContent).toContain('settings.appearance.palette.unavailable');
  read.mockResolvedValue({ [INTERFACE_PALETTE_KEY]: null });
  await act(async () => refreshAppTheme());
  expect(banner.textContent).toContain('settings.appearance.palette.invalid');
  expect(banner.textContent).not.toContain('settings.appearance.palette.standardHint');
  activate('exit-standard');
  expect(banner.classList.contains('sr-only')).toBe(false);
  read.mockResolvedValue({});
  await act(async () => refreshAppTheme());
  expect(banner.classList.contains('sr-only')).toBe(true);
  expect(banner.classList.contains('focus-within:not-sr-only')).toBe(true);
  expect(browserStorage.local.set).not.toHaveBeenCalled();
});
