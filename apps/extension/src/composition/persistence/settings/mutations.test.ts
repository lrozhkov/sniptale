import { beforeEach, describe, expect, it, vi } from 'vitest';

const { browserStorageSyncGetMock, browserStorageSyncSetMock } = vi.hoisted(() => ({
  browserStorageSyncGetMock: vi.fn(),
  browserStorageSyncSetMock: vi.fn(),
}));

vi.mock('../infrastructure/browser-storage', () => ({
  browserStorage: {
    local: {
      get: vi.fn().mockResolvedValue({}),
      remove: vi.fn(),
      set: vi.fn(),
    },
    sync: {
      get: browserStorageSyncGetMock,
      remove: vi.fn(),
      set: browserStorageSyncSetMock,
    },
  },
}));

vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: vi.fn(() => ({
    debug: vi.fn(),
    warn: vi.fn(),
  })),
}));

import {
  createDefaultSettings,
  patchSettings,
  saveSettings,
  resetSettingsToDefaults,
} from './index';

describe('settings mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    browserStorageSyncSetMock.mockResolvedValue(undefined);
    browserStorageSyncGetMock.mockResolvedValue({
      sniptale_settings: {
        ...createDefaultSettings(),
        captureAction: 'ask_system',
      },
    });
  });

  it('normalizes and persists patched settings through the mutation queue', async () => {
    await expect(
      patchSettings({
        captureAction: 'copy',
        contextMenu: {
          ...createDefaultSettings().contextMenu,
          showPageLinkCopy: false,
        },
      })
    ).resolves.toMatchObject({
      captureAction: 'copy',
      contextMenu: expect.objectContaining({ showPageLinkCopy: false }),
    });

    expect(browserStorageSyncSetMock).toHaveBeenCalledWith(
      {
        sniptale_settings: expect.objectContaining({
          captureAction: 'copy',
          contextMenu: expect.objectContaining({ showPageLinkCopy: false }),
        }),
      },
      expect.anything()
    );
  });

  it('prevents a delayed interaction write from undoing reset or restore', async () => {
    for (const mode of ['reset', 'restore']) {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const defaults = createDefaultSettings();
      const restored = {
        ...defaults,
        interaction: { ...defaults.interaction, keys: false, scenario: { details: true } },
      };
      let stored: unknown;
      const store = async (items: { sniptale_settings: unknown }) => {
        stored = items.sniptale_settings;
      };
      browserStorageSyncSetMock
        .mockImplementationOnce(async (items: { sniptale_settings: unknown }) => {
          entered.resolve();
          await release.promise;
          await store(items);
        })
        .mockImplementationOnce(store);
      const writing = patchSettings({ interaction: { hand: false, video: { keys: false } } });
      await entered.promise;
      const replacement = mode === 'reset' ? resetSettingsToDefaults() : saveSettings(restored);
      release.resolve();
      await Promise.all([writing, replacement]);
      expect(stored).toEqual(mode === 'reset' ? defaults : restored);
    }
  });

  it('resets settings to fresh defaults', async () => {
    await expect(resetSettingsToDefaults()).resolves.toMatchObject({
      captureAction: 'download_default',
      contextMenu: expect.objectContaining({ showPageLinkCopy: true }),
    });

    expect(browserStorageSyncSetMock).toHaveBeenCalledWith(
      {
        sniptale_settings: expect.objectContaining({
          captureAction: 'download_default',
          contextMenu: expect.objectContaining({ showPageLinkCopy: true }),
        }),
      },
      expect.anything()
    );
  });

  it('normalizes deprecated configurable actions through canonical saves and patches', async () => {
    await saveSettings({ ...createDefaultSettings(), captureAction: 'scenario', imageQuality: 71 });
    expect(browserStorageSyncSetMock).toHaveBeenLastCalledWith(
      {
        sniptale_settings: expect.objectContaining({
          captureAction: 'download_default',
          imageQuality: 71,
        }),
      },
      expect.anything()
    );
    await expect(
      patchSettings({ captureAction: 'scenario', imageQuality: 72 })
    ).resolves.toMatchObject({
      captureAction: 'download_default',
      imageQuality: 72,
    });
  });
});
