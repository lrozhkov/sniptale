import { expect, it, vi } from 'vitest';
import { catalogs } from 'sniptale:i18n/content-shim';
import { readCatalogTranslation } from '../../../platform/i18n/catalog-reader';
import type { AppLocale } from '@sniptale/platform/i18n/config';
import { loadCatalogMessages } from '../../../platform/i18n/catalog-transport';

vi.mock('../../../platform/i18n/catalog-transport', async () => {
  const { catalogs } = await import('sniptale:i18n/content-shim');
  return {
    loadCatalogMessages: vi.fn(async (locale: AppLocale) => {
      const messages: Record<string, string> = {};
      const collect = (value: unknown, prefix: string) => {
        if (typeof value === 'string') {
          messages[prefix] = value;
          return;
        }
        if (value && typeof value === 'object')
          for (const [key, child] of Object.entries(value))
            collect(child, prefix ? `${prefix}.${key}` : key);
      };
      collect(catalogs[locale], '');
      return messages;
    }),
  };
});

function translator(locale: AppLocale) {
  return (key: string) => readCatalogTranslation(catalogs, locale, key);
}

import type { ContentRuntimeShimBrowserAdapter } from '@sniptale/platform/browser/content-runtime-shim';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@sniptale/platform/i18n/config';
import {
  createShimPreferencesLoader,
  getShimQuickActionName,
  projectShimColors,
} from './preferences';
function browser(
  sync: Record<string, unknown>,
  local: Record<string, unknown> = {}
): ContentRuntimeShimBrowserAdapter {
  return {
    getSyncStorage: vi.fn(async () => sync),
    getLocalStorage: vi.fn(async () => local),
    canObserveStorageChanges: () => false,
    subscribeToStorageChanges: () => () => undefined,
  };
}
it('projects only the hand setting from the accepted interaction block', async () => {
  const interaction = { hand: false, details: true, keys: false };
  const page = await createShimPreferencesLoader(browser({ sniptale_settings: { interaction } }))();
  expect(page.hand).toBe(false);
  expect(page).not.toHaveProperty('interaction');
});

it('opens with safe defaults without a storage writer or permission request', async () => {
  const adapter = browser({});
  expect(await createShimPreferencesLoader(adapter)()).toMatchObject({
    preferences: {
      enabled: false,
      hoverOnly: false,
      corner: 'bottom-right',
      quickActionsPopup: true,
      quickActionsCorner: false,
      quickActionsToolbar: false,
    },
    locale: DEFAULT_LOCALE,
    theme: 'system',
  });
  expect(adapter.getSyncStorage).toHaveBeenCalledWith(['sniptale_settings']);
});
it('reads the same persisted corner and independent places with locale and theme', async () => {
  const load = createShimPreferencesLoader(
    browser(
      {
        sniptale_settings: {
          pageLaunch: { enabled: true, corner: 'top-left', quickActionsToolbar: true },
        },
      },
      { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'dark' }
    )
  );
  expect(await load()).toMatchObject({
    locale: 'en',
    theme: 'dark',
    preferences: {
      enabled: true,
      corner: 'top-left',
      quickActionsToolbar: true,
      quickActionsCorner: false,
    },
  });
});
it('propagates settings refusal while optional presentation failure uses safe defaults', async () => {
  const adapter = browser({ sniptale_settings: { pageLaunch: { enabled: true } } });
  vi.mocked(adapter.getLocalStorage).mockRejectedValue(new Error('presentation unavailable'));
  await expect(createShimPreferencesLoader(adapter)()).resolves.toMatchObject({
    locale: DEFAULT_LOCALE,
    theme: 'system',
    colors: projectShimColors(undefined),
    preferences: { enabled: true },
  });
  vi.mocked(adapter.getSyncStorage).mockRejectedValue(new Error('settings unavailable'));
  await expect(createShimPreferencesLoader(adapter)()).rejects.toThrow('settings unavailable');
});
it.each(SUPPORTED_LOCALES)('retains the registered language %s', async (locale) => {
  const load = createShimPreferencesLoader(browser({}, { 'sniptale-locale-preference': locale }));
  expect((await load()).locale).toBe(locale);
});

it('uses the default language for an unregistered storage value', async () => {
  const load = createShimPreferencesLoader(
    browser({}, { 'sniptale-locale-preference': 'unregistered' })
  );
  expect((await load()).locale).toBe(DEFAULT_LOCALE);
});
it('localizes bundled labels but preserves explicitly customized names', () => {
  const action = {
    id: 'default-visible-download',
    status: true,
    hotkey: null,
    name: 'Saved old locale',
  };
  expect(getShimQuickActionName(action, translator('en'))).toBe('Download visible area');
  expect(getShimQuickActionName(action, translator('ru'))).toBe('Скачать видимую область');
  expect(getShimQuickActionName({ ...action, customized: true }, translator('en'))).toBe(
    'Saved old locale'
  );
  expect(
    getShimQuickActionName(
      { id: 'custom', name: ' My capture ', status: true, hotkey: null },
      translator('en')
    )
  ).toBe('My capture');
});

it('publishes launcher text only after its selected catalog is prepared', async () => {
  let complete!: (messages: Record<string, string>) => void;
  vi.mocked(loadCatalogMessages).mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const load = createShimPreferencesLoader(
    browser(
      { sniptale_settings: { pageLaunch: { enabled: true } } },
      { 'sniptale-locale-preference': 'en' }
    )
  );
  let ready = false;
  const pending = load().then((presentation) => {
    ready = true;
    return presentation;
  });
  for (let index = 0; index < 8; index++) await Promise.resolve();
  expect(ready).toBe(false);
  complete({ 'content.pageLauncher.open': 'Prepared toolbar' });
  const presentation = await pending;
  expect(presentation.translate('content.pageLauncher.open')).toBe('Prepared toolbar');
});

it('reads mode and both launcher scales together without projecting dormant overrides', async () => {
  const local: Record<string, unknown> = {
    'sniptale-theme-preference': 'dark',
    'sniptale-interface-palettes': {
      generation: '0fe493e3-71a7-4e51-95be-ddf1401106d4',
      revision: 3,
      palettes: {
        schemaVersion: 1,
        light: { selected: 'warm', overrides: {} },
        dark: {
          selected: 'nature',
          overrides: { nature: { accent: '#8deec2' }, warm: { accent: '#FFB387' } },
        },
      },
    },
  };
  const adapter = browser({ sniptale_settings: { pageLaunch: { enabled: true } } }, local);
  const load = createShimPreferencesLoader(adapter);
  const page = await load();
  expect(adapter.getLocalStorage).toHaveBeenCalledExactlyOnceWith([
    'sniptale-locale-preference',
    'sniptale-theme-preference',
    'sniptale-interface-palettes',
  ]);
  expect(page.theme).toBe('dark');
  expect(page.colors.light).toEqual({
    panel: '#FFFFFF',
    text: '#30271F',
    border: '#DEDCDB',
    hover: '#F5F4F4',
    focus: '#A25B39',
    accent: '#934019',
    selected: '#F2E8E3',
    danger: '#AF1937',
  });
  expect(page.colors.dark).toMatchObject({ panel: '#1C2526', accent: '#8DEEC2' });
  expect(Object.keys(page.colors.dark)).toEqual(Object.keys(page.colors.light));
  delete local['sniptale-interface-palettes'];
  expect(await load()).toMatchObject({ theme: 'dark', colors: projectShimColors(undefined) });
  expect(local).toEqual({ 'sniptale-theme-preference': 'dark' });
});

it('retains accepted overrides across clients and projects only the selected launcher colors', () => {
  const palettes = {
    schemaVersion: 2,
    light: {
      selected: 'warm',
      overrides: { warm: { accent: '#737373' }, sniptale: { secondary: '#737373' } },
    },
    dark: { selected: 'nature', overrides: {} },
  };
  const colors = projectShimColors({ palettes });
  expect(colors.light.accent).toBe('#737373');
  expect(colors.dark.accent).toBe('#74E2C1');
  expect(Object.keys(colors.light)).toEqual(Object.keys(projectShimColors(undefined).light));
  const old = projectShimColors({ palettes: { ...palettes, schemaVersion: 1 } });
  expect(old.light).toEqual(projectShimColors(undefined).light);
  expect(old.dark).toEqual(colors.dark);
});

it('falls back per corrupt profile and rejects unknown palette formats', () => {
  const fallback = projectShimColors(undefined);
  for (const accent of ['url(#x)', '#ABCDEF80', '#FFFFFF']) {
    const palettes = {
      schemaVersion: 1,
      light: { selected: 'warm', overrides: { warm: { accent } } },
      dark: { selected: 'nature', overrides: {} },
    };
    const colors = projectShimColors({ palettes });
    expect(colors.light).toEqual(fallback.light);
    expect(colors.dark.accent).toBe('#74E2C1');
    expect(projectShimColors({ palettes: { ...palettes, schemaVersion: 2 } })).toEqual(colors);
    expect(projectShimColors({ palettes: { ...palettes, schemaVersion: 3 } })).toEqual(fallback);
  }
  expect(projectShimColors({ palettes: 'url(#x)' })).toEqual(fallback);
});
