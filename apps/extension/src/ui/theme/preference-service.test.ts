// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  decodePalettePaintHint,
  PALETTE_PAINT_KEY,
  resolveThemeColors,
  THEME_STORAGE_KEY,
} from './paint-hint';
import { defaultInterfacePalette } from '../../contracts/settings/interface-palette';
import {
  createPaletteRecord,
  INTERFACE_PALETTE_KEY,
} from '../../composition/persistence/interface-palette';
import { browserStorage } from '../../composition/persistence/infrastructure/browser-storage';
import * as standalone from '../../composition/persistence/infrastructure/browser-storage/standalone';
import {
  installPersistenceLockManagerForTests,
  isActivePersistenceMutationPermit,
  runWithPersistentDataErasureBarrier,
} from '../../composition/persistence/infrastructure/mutation-barrier';
import {
  createThemePreferenceService,
  readThemePaintHint,
  reconcileThemePaintHint,
} from './preference-service';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  installPersistenceLockManagerForTests(null);
  localStorage.clear();
});

it('keeps the local theme hint independent from a connected Gallery', async () => {
  localStorage.setItem(THEME_STORAGE_KEY, 'light');
  expect(readThemePaintHint()).toBe('light');
  vi.stubGlobal('sniptaleConnectedGallery', {});
  expect(readThemePaintHint()).toBeNull();
  await expect(createThemePreferenceService().setPreference('dark')).rejects.toThrow();
  await reconcileThemePaintHint();
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  vi.unstubAllGlobals();
  await createThemePreferenceService().setPreference('dark');
  expect(readThemePaintHint()).toBe('dark');
});

it('uses accepted connected appearance without local admission or cache access', async () => {
  vi.stubGlobal('sniptaleConnectedGallery', {});
  const lock = vi.fn(() => {
    throw new Error('local lock');
  });
  installPersistenceLockManagerForTests({ request: lock });
  const get = vi.spyOn(Storage.prototype, 'getItem');
  const set = vi.spyOn(Storage.prototype, 'setItem');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  const configure = vi.spyOn(standalone, 'configureConnectedTheme').mockResolvedValue(undefined);
  const remote = defaultInterfacePalette();
  remote.dark.selected = 'warm';
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({
    [THEME_STORAGE_KEY]: 'dark',
    [INTERFACE_PALETTE_KEY]: remote,
  });
  const service = createThemePreferenceService();
  await service.setPreference('dark');
  expect(configure).toHaveBeenCalledWith('dark');
  expect(service.getSnapshot().colors.dark.accent).toBe('#FFB387');
  const accepted = service.getSnapshot();
  configure.mockRejectedValueOnce(new Error('revoked'));
  await expect(service.setPreference('light')).rejects.toThrow('revoked');
  expect(service.getSnapshot()).toBe(accepted);
  expect(lock).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalledWith(THEME_STORAGE_KEY);
  expect(get).not.toHaveBeenCalledWith(PALETTE_PAINT_KEY);
  expect(set).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it('keeps browser appearance readable when cache coordination is unavailable', async () => {
  const lock = vi.fn(() => {
    throw new Error('no locks');
  });
  installPersistenceLockManagerForTests({ request: lock });
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  vi.spyOn(browserStorage.local, 'get').mockResolvedValue({ [THEME_STORAGE_KEY]: 'dark' });
  await expect(reconcileThemePaintHint()).resolves.toMatchObject({ preference: 'dark' });
  expect(lock).toHaveBeenCalledOnce();
  expect(localStorage.length).toBe(0);
});

function browserPreferences() {
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('chrome', undefined);
  const values: Record<string, unknown> = {};
  vi.spyOn(browserStorage.local, 'isAvailable').mockReturnValue(true);
  vi.spyOn(browserStorage.local, 'get').mockImplementation(async () => ({ ...values }));
  const set = vi.spyOn(browserStorage.local, 'set').mockImplementation(async (items, permit) => {
    expect(isActivePersistenceMutationPermit(permit)).toBe(true);
    Object.assign(values, items);
  });
  return { values, set };
}

it.each([
  ['light', '#737373'],
  ['dark', '#909090'],
] as const)(
  'retains accepted overrides across clients but removes the hint for %s',
  async (mode, secondary) => {
    const { values, set } = browserPreferences();
    const palettes = defaultInterfacePalette();
    palettes[mode].overrides.nature = { secondary };
    values[THEME_STORAGE_KEY] = mode === 'dark' ? 'light' : 'dark';
    values[INTERFACE_PALETTE_KEY] = createPaletteRecord(palettes);
    const readHint = () => localStorage.getItem(PALETTE_PAINT_KEY);
    await reconcileThemePaintHint();
    const strict = readHint();
    expect(decodePalettePaintHint(strict)).toEqual(resolveThemeColors(palettes));

    palettes[mode].selected = 'nature';
    values[INTERFACE_PALETTE_KEY] = createPaletteRecord(palettes);
    await reconcileThemePaintHint(() => false);
    expect(readHint()).toBe(strict);
    installPersistenceLockManagerForTests({
      request: () => {
        throw new Error('not admitted');
      },
    });
    expect((await reconcileThemePaintHint()).colors[mode].secondary).toBe(secondary);
    expect(readHint()).toBe(strict);
    installPersistenceLockManagerForTests(null);
    const current = await reconcileThemePaintHint();
    expect(current.palettes).toEqual(palettes);
    expect(current.paletteFallback).toBeNull();
    expect(readHint()).toBeNull();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe(values[THEME_STORAGE_KEY]);

    palettes[mode].overrides = {};
    values[INTERFACE_PALETTE_KEY] = createPaletteRecord(palettes);
    await reconcileThemePaintHint();
    expect(decodePalettePaintHint(readHint())).toEqual(resolveThemeColors(palettes));
    expect(set).not.toHaveBeenCalled();
  }
);

it('serializes browser theme writes under live permits before erasure and refuses late updates', async () => {
  const { values, set } = browserPreferences();
  const entered = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  set.mockImplementationOnce(async (items, permit) => {
    entered.resolve();
    await resume.promise;
    expect(isActivePersistenceMutationPermit(permit)).toBe(true);
    Object.assign(values, items);
  });
  const first = createThemePreferenceService().setPreference('dark');
  await entered.promise;
  const second = createThemePreferenceService().setPreference('light');
  const erased = runWithPersistentDataErasureBarrier(async () => {
    expect(values).toEqual({ [THEME_STORAGE_KEY]: 'light' });
    delete values[THEME_STORAGE_KEY];
    localStorage.removeItem(THEME_STORAGE_KEY);
  });
  try {
    await expect(createThemePreferenceService().setPreference('system')).rejects.toThrow(
      'Theme preferences are busy.'
    );
    expect(set).toHaveBeenCalledOnce();
  } finally {
    resume.resolve();
  }
  await Promise.all([first, second, erased]);
  expect(values).toEqual({});
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  expect(set).toHaveBeenCalledTimes(2);
  for (const [, permit] of set.mock.calls)
    expect(isActivePersistenceMutationPermit(permit)).toBe(false);
});

it('keeps the accepted theme after a failed browser write and retries after restoration', async () => {
  const { values, set } = browserPreferences();
  const service = createThemePreferenceService();
  await service.setPreference('light');
  const accepted = service.getSnapshot();
  set.mockRejectedValueOnce(new Error('unavailable'));
  await expect(service.setPreference('dark')).rejects.toThrow('unavailable');
  expect(service.getSnapshot()).toBe(accepted);
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  values[THEME_STORAGE_KEY] = 'system';
  await service.refresh();
  expect(service.getSnapshot().preference).toBe('system');
  await service.setPreference('dark');
  expect(values[THEME_STORAGE_KEY]).toBe('dark');
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
});
