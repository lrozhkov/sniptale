import { createContextMenuLayout } from '../../../contracts/settings/context-menu-layout';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { browserStorageSyncGetMock, browserStorageSyncSetMock, loggerDebugMock, loggerWarnMock } =
  vi.hoisted(() => ({
    browserStorageSyncGetMock: vi.fn(),
    browserStorageSyncSetMock: vi.fn(),
    loggerDebugMock: vi.fn(),
    loggerWarnMock: vi.fn(),
  }));

vi.mock('../infrastructure/browser-storage', async (importOriginal) => ({
  ...(await importOriginal()),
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

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal()),
  createLogger: vi.fn(() => ({
    debug: loggerDebugMock,
    warn: loggerWarnMock,
  })),
}));

import {
  DEFAULT_SETTINGS,
  createDefaultSettings,
  patchSettings,
  resetSettingsToDefaults,
} from './index';

function createDeferredSet() {
  let resolve: (() => void) | null = null;

  return {
    promise: new Promise<void>((innerResolve) => {
      resolve = innerResolve;
    }),
    resolve: () => resolve?.(),
  };
}

async function flushMicrotasks(turns = 5) {
  for (let turn = 0; turn < turns; turn += 1) {
    await Promise.resolve();
  }
}

describe('settings patch persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    browserStorageSyncGetMock.mockResolvedValue({});
    browserStorageSyncSetMock.mockResolvedValue(undefined);
  });

  it('retries a rejected interaction patch against fresh settings', async () => {
    const change = { interaction: { video: { keys: false } } };
    const previous = createDefaultSettings();
    browserStorageSyncGetMock.mockResolvedValue({ sniptale_settings: previous });
    browserStorageSyncSetMock.mockRejectedValueOnce(new Error('write refused'));
    await expect(patchSettings(change)).rejects.toThrow('write refused');
    expect(browserStorageSyncSetMock).toHaveBeenLastCalledWith(
      { sniptale_settings: previous },
      expect.anything()
    );
    const fresh = { hand: false, details: true, keys: true, video: { details: false } };
    browserStorageSyncGetMock.mockResolvedValue({
      sniptale_settings: { ...previous, interaction: fresh, imageQuality: 73 },
    });
    const retry = await patchSettings(change);
    expect(retry.interaction).toEqual({ ...fresh, video: { details: false, keys: false } });
    expect(retry.imageQuality).toBe(73);
    expect(browserStorageSyncSetMock).toHaveBeenLastCalledWith(
      { sniptale_settings: retry },
      expect.anything()
    );
  });

  it('rejects empty editor overrides before saving', async () => {
    await expect(patchSettings({ interaction: { video: {} } })).rejects.toThrow(
      'Interaction preferences patch is invalid'
    );
    await expect(
      patchSettings({ interaction: { hand: true, image: {}, scenario: null } })
    ).rejects.toThrow();
    expect(browserStorageSyncSetMock).not.toHaveBeenCalled();
  });

  it('serializes patch writes and returns each committed settings payload', async () => {
    const initialSettings = { ...DEFAULT_SETTINGS, imageFormat: 'jpeg' as const, imageQuality: 70 };
    const firstCommittedSettings = { ...initialSettings, imageFormat: 'webp' as const };
    const secondCommittedSettings = { ...firstCommittedSettings, imageQuality: 92 };
    const deferredSet = createDeferredSet();

    browserStorageSyncGetMock
      .mockResolvedValueOnce({ sniptale_settings: initialSettings })
      .mockResolvedValueOnce({ sniptale_settings: initialSettings })
      .mockResolvedValueOnce({ sniptale_settings: firstCommittedSettings });
    browserStorageSyncSetMock
      .mockImplementationOnce(() => deferredSet.promise)
      .mockResolvedValueOnce(undefined);

    const firstPatch = patchSettings({ imageFormat: 'webp' });
    const secondPatch = patchSettings({ imageQuality: 92 });

    await flushMicrotasks();

    expect(browserStorageSyncGetMock).toHaveBeenCalledTimes(2);

    deferredSet.resolve();

    await expect(firstPatch).resolves.toEqual(firstCommittedSettings);
    await expect(secondPatch).resolves.toEqual(secondCommittedSettings);
    expect(browserStorageSyncSetMock).toHaveBeenNthCalledWith(
      1,
      {
        sniptale_settings: firstCommittedSettings,
      },
      expect.anything()
    );
    expect(browserStorageSyncSetMock).toHaveBeenNthCalledWith(
      2,
      {
        sniptale_settings: secondCommittedSettings,
      },
      expect.anything()
    );
  });
});

describe('settings reset persistence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    browserStorageSyncGetMock.mockResolvedValue({});
    browserStorageSyncSetMock.mockResolvedValue(undefined);
  });

  it('rejects failed patches and can still reset settings back to defaults', async () => {
    browserStorageSyncGetMock.mockResolvedValueOnce({ sniptale_settings: DEFAULT_SETTINGS });
    browserStorageSyncSetMock
      .mockRejectedValueOnce(new Error('persist failed'))
      .mockResolvedValueOnce(undefined);

    await expect(patchSettings({ imageQuality: 55 })).rejects.toThrow('persist failed');
    await expect(resetSettingsToDefaults()).resolves.toEqual(createDefaultSettings());

    expect(browserStorageSyncSetMock).toHaveBeenLastCalledWith(
      {
        sniptale_settings: createDefaultSettings(),
      },
      expect.anything()
    );
  });
});

it('persists menu layout, retains it in unrelated patches and rejects malformed writes', async () => {
  const layout = createContextMenuLayout();
  browserStorageSyncGetMock.mockResolvedValue({
    sniptale_settings: {
      ...createDefaultSettings(),
      contextMenu: { ...DEFAULT_SETTINGS.contextMenu, layout },
    },
  });
  const patched = await patchSettings({ contextMenu: { showVideo: false } });
  expect(patched.contextMenu).toMatchObject({ layout, showVideo: false });
  const invalid = createContextMenuLayout();
  invalid.sections = [];
  browserStorageSyncSetMock.mockClear();
  await expect(patchSettings({ contextMenu: { layout: invalid } })).rejects.toThrow(
    'Context menu layout is invalid'
  );
  expect(browserStorageSyncSetMock).not.toHaveBeenCalled();
  await expect(patchSettings({ contextMenu: { layout } })).resolves.toMatchObject({
    contextMenu: { layout },
  });
});
