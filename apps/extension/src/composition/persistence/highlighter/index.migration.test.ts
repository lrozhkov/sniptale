import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BorderPreset, HighlighterSettings } from '../../../features/highlighter/contracts';
import { SYSTEM_BORDER_PRESET_CATALOG_REVISION } from '../../../features/highlighter/presets/catalog';
import { createDefaultHighlighterSettings } from '../../../features/highlighter/style/defaults';
import { createPreset } from './test-helpers';

type StorageChangeListener = (
  changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
  areaName: string
) => void;

const storageState = vi.hoisted(() => ({
  canObserveChanges: true,
  changeListener: null as StorageChangeListener | null,
  value: undefined as unknown,
}));
const {
  canObserveChangesMock,
  loggerMocks,
  subscribeToChangesMock,
  syncGetMock,
  syncSetMock,
  unsubscribeMock,
} = vi.hoisted(() => {
  const unsubscribe = vi.fn();
  return {
    canObserveChangesMock: vi.fn(() => storageState.canObserveChanges),
    loggerMocks: {
      debug: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    },
    subscribeToChangesMock: vi.fn((listener: StorageChangeListener) => {
      storageState.changeListener = listener;
      return unsubscribe;
    }),
    syncGetMock: vi.fn(async (keys?: readonly string[]) =>
      (!keys || keys.includes('sniptale_highlighter_settings')) && storageState.value !== undefined
        ? { sniptale_highlighter_settings: storageState.value }
        : {}
    ),
    syncSetMock: vi.fn(async (payload: Record<string, unknown>) => {
      storageState.value = payload['sniptale_highlighter_settings'];
    }),
    unsubscribeMock: unsubscribe,
  };
});

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => loggerMocks,
}));

vi.mock('../infrastructure/browser-storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/browser-storage')>()),
  browserStorage: {
    canObserveChanges: canObserveChangesMock,
    subscribeToChanges: subscribeToChangesMock,
    sync: { get: syncGetMock, set: syncSetMock },
  },
}));

function createUserBorderPreset(id: string, tagIds: string[] = []): BorderPreset {
  const {
    basedOnRevision: _basedOnRevision,
    customized: _customized,
    systemPresetKey: _systemPresetKey,
    ...base
  } = createDefaultHighlighterSettings().borderPresets[0]!;
  return {
    ...base,
    id,
    name: `Preset ${id}`,
    origin: 'user',
    tagIds,
  };
}

async function loadHighlighterStorage() {
  return import('./index');
}

describe('highlighter system catalog persistence migration', () => {
  beforeEach(() => {
    storageState.canObserveChanges = true;
    storageState.changeListener = null;
    storageState.value = undefined;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('persists an older catalog revision once and then becomes a no-op', async () => {
    const previousCatalog = createDefaultHighlighterSettings().borderPresets.map((preset) => ({
      ...preset,
      basedOnRevision: 0,
    }));
    storageState.value = {
      ...createDefaultHighlighterSettings(),
      borderPresets: previousCatalog,
      systemPresetCatalogRevision: 0,
    };
    const module = await loadHighlighterStorage();

    await expect(module.migrateHighlighterSystemPresetCatalog()).resolves.toBe(true);
    await expect(module.migrateHighlighterSystemPresetCatalog()).resolves.toBe(false);

    expect(syncSetMock).toHaveBeenCalledOnce();
    if (typeof storageState.value !== 'object' || storageState.value === null) {
      throw new Error('Expected migrated highlighter settings object');
    }
    expect(Reflect.get(storageState.value, 'borderPresets')).toHaveLength(15);
  });

  it.each([
    {
      expectedWarning: 'Ignoring invalid highlighter settings payload root from storage',
      label: 'invalid root',
      rawValue: 'malformed-highlighter-settings',
    },
    {
      expectedWarning: 'Ignoring invalid highlighter settings payload root from storage',
      label: 'array root',
      rawValue: [],
    },
    {
      expectedWarning: 'Dropped invalid highlighter settings fields from storage',
      label: 'array blur settings',
      rawValue: {
        ...createDefaultHighlighterSettings(),
        defaultBlurSettings: [],
      },
    },
    {
      expectedWarning: 'Dropped invalid highlighter settings fields from storage',
      label: 'array focus settings',
      rawValue: {
        ...createDefaultHighlighterSettings(),
        defaultFocusSettings: [],
      },
    },
    {
      expectedWarning: 'Dropped invalid highlighter settings fields from storage',
      label: 'invalid preset entry',
      rawValue: (() => {
        const { padding: _padding, ...malformedUserPreset } = createPreset('malformed-user');
        return {
          ...createDefaultHighlighterSettings(),
          borderPresets: [createPreset('valid-user'), malformedUserPreset],
        };
      })(),
    },
  ])('does not rewrite stored data with an $label', async ({ expectedWarning, rawValue }) => {
    storageState.value = rawValue;
    const module = await loadHighlighterStorage();

    await expect(module.migrateHighlighterSystemPresetCatalog()).resolves.toBe(false);

    expect(syncSetMock).not.toHaveBeenCalled();
    expect(storageState.value).toBe(rawValue);
    expect(loggerMocks.warn.mock.calls.some(([message]) => message === expectedWarning)).toBe(true);
  });

  it('does not downgrade or rewrite a catalog created by a newer extension version', async () => {
    const rawValue = {
      ...createDefaultHighlighterSettings(),
      futureOnlyCatalogMetadata: { introducedBy: 'future-version' },
      systemPresetCatalogRevision: SYSTEM_BORDER_PRESET_CATALOG_REVISION + 1,
    };
    storageState.value = rawValue;
    const module = await loadHighlighterStorage();

    await expect(module.migrateHighlighterSystemPresetCatalog()).resolves.toBe(false);

    expect(syncSetMock).not.toHaveBeenCalled();
    expect(storageState.value).toBe(rawValue);
    expect(loggerMocks.warn).toHaveBeenCalledWith(
      'Skipping highlighter settings write from a newer catalog revision',
      { storedRevision: SYSTEM_BORDER_PRESET_CATALOG_REVISION + 1 }
    );
  });

  it.each([
    {
      label: 'future catalog revision',
      rawValue: {
        ...createDefaultHighlighterSettings(),
        futureOnlyCatalogMetadata: { introducedBy: 'future-version' },
        systemPresetCatalogRevision: SYSTEM_BORDER_PRESET_CATALOG_REVISION + 1,
      },
    },
    {
      label: 'array root',
      rawValue: [],
    },
    {
      label: 'array blur settings',
      rawValue: {
        ...createDefaultHighlighterSettings(),
        defaultBlurSettings: [],
      },
    },
    {
      label: 'array focus settings',
      rawValue: {
        ...createDefaultHighlighterSettings(),
        defaultFocusSettings: [],
      },
    },
    {
      label: 'malformed preset entry',
      rawValue: (() => {
        const { padding: _padding, ...malformedUserPreset } = createPreset('malformed-user');
        return {
          ...createDefaultHighlighterSettings(),
          borderPresets: [...createDefaultHighlighterSettings().borderPresets, malformedUserPreset],
        };
      })(),
    },
  ])('rejects an applying command without rewriting a $label', async ({ rawValue }) => {
    storageState.value = rawValue;
    const module = await loadHighlighterStorage();

    await expect(module.setDefaultBorderPresetWithOutcome('system-soft-highlight')).resolves.toBe(
      'rejected'
    );

    expect(syncSetMock).not.toHaveBeenCalled();
    expect(storageState.value).toBe(rawValue);
  });
});

describe('highlighter defaults, snapshots, subscriptions, and command edges', () => {
  beforeEach(() => {
    storageState.canObserveChanges = true;
    storageState.changeListener = null;
    storageState.value = undefined;
    vi.clearAllMocks();
    vi.resetModules();
  });

  it('migrates empty storage with defaults, linked templates, and snapshots', async () => {
    const module = await loadHighlighterStorage();

    expect(module.getLoadedHighlighterSettingsSnapshot()).toBeNull();
    await expect(module.migrateHighlighterSystemPresetCatalog()).resolves.toBe(true);
    await expect(module.migrateHighlighterSystemPresetCatalog()).resolves.toBe(false);
    expect(syncSetMock).toHaveBeenCalledOnce();

    const snapshot = module.getLoadedHighlighterSettingsSnapshot();
    expect(snapshot).toEqual(module.DEFAULT_HIGHLIGHTER_SETTINGS);
    expect(snapshot?.borderPresets[0]?.effects?.linkedTemplates).toEqual({
      calloutPresetId: 'system-callout-bubble',
      stepBadgePresetId: 'system-classic',
    });

    const coordinated: HighlighterSettings = {
      ...createDefaultHighlighterSettings(),
      defaultEffectMode: 'focus',
    };
    module.cacheCoordinatedHighlighterSettings(coordinated);
    coordinated.defaultEffectMode = 'blur';
    expect(module.getLoadedHighlighterSettingsSnapshot()?.defaultEffectMode).toBe('focus');
  });

  it('handles unavailable observation and filters sync storage change updates', async () => {
    storageState.canObserveChanges = false;
    const module = await loadHighlighterStorage();
    const disabledListener = vi.fn();

    const noopUnsubscribe = module.subscribeToHighlighterSettings(disabledListener);
    expect(noopUnsubscribe()).toBeUndefined();
    expect(subscribeToChangesMock).not.toHaveBeenCalled();

    storageState.canObserveChanges = true;
    const listener = vi.fn<(settings: HighlighterSettings) => void>();
    const unsubscribe = module.subscribeToHighlighterSettings(listener);

    storageState.changeListener?.({ [module.HIGHLIGHTER_SETTINGS_KEY]: { newValue: {} } }, 'local');
    storageState.changeListener?.({ other_key: { newValue: {} } }, 'sync');
    expect(listener).not.toHaveBeenCalled();

    storageState.changeListener?.(
      {
        [module.HIGHLIGHTER_SETTINGS_KEY]: {
          newValue: {
            defaultBlurSettings: { amount: 16, blurType: 'pixelate', showBorder: false },
            defaultEffectMode: 'blur',
          },
        },
      },
      'sync'
    );

    expect(listener).toHaveBeenCalledOnce();
    const notified = listener.mock.calls[0]?.[0];
    expect(notified?.defaultEffectMode).toBe('blur');
    expect(notified?.defaultBlurSettings).toMatchObject({
      amount: 16,
      blurType: 'pixelate',
      showBorder: false,
    });
    expect(notified?.borderPresets[0]?.effects?.linkedTemplates).toEqual({
      calloutPresetId: 'system-callout-bubble',
      stepBadgePresetId: 'system-classic',
    });
    expect(module.getLoadedHighlighterSettingsSnapshot()).toEqual(notified);

    unsubscribe();
    expect(unsubscribeMock).toHaveBeenCalledOnce();
  });

  it('rejects unknown tags/defaults and marks no-op updates unchanged', async () => {
    const settings = createDefaultHighlighterSettings();
    const existingUser = createUserBorderPreset('user-existing', []);
    settings.borderPresets.push(existingUser);
    storageState.value = settings;
    const module = await loadHighlighterStorage();
    const loadedUser = (await module.loadHighlighterSettings()).borderPresets.find(
      (preset) => preset.id === existingUser.id
    );
    if (!loadedUser) {
      throw new Error('Expected loaded user border preset');
    }

    await expect(
      module.addBorderPresetWithOutcome(createUserBorderPreset('user-bad-tag', ['unknown-tag']))
    ).resolves.toBe('rejected');
    await expect(module.setDefaultBorderPresetWithOutcome('missing-preset')).resolves.toBe(
      'rejected'
    );
    await expect(module.updateBorderPresetWithOutcome(loadedUser)).resolves.toBe('unchanged');
    expect(syncSetMock).not.toHaveBeenCalled();
  });
});
