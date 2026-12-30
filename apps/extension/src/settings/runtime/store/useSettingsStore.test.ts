import type { VoiceInputPreferences } from '@sniptale/runtime-contracts/voice-input';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../catalog-fixture.test-support';

const settingsFixture = {
  interaction: { hand: true, details: false, keys: true },
  captureAction: 'download_default' as const,
  localStoragePolicy: {
    cleanupEnabled: true,
    defaultDestination: 'temporary' as const,
    draftRetentionDays: 30,
    videoDraftRetentionDays: 7,
  },
  contextMenu: {
    enabled: true,
    showScreenshots: true,
    showVideo: true,
    showExport: true,
    showImageEditor: true,
    showVideoEditor: true,
    showGallery: true,
    showPageLinkCopy: true,
    showWindowResize: true,
    showSettings: true,
  },
  saveCapturesToGallery: false,
  viewportPresets: [],
  defaultViewportPresetId: null,
  presets: [],
  defaultImagePresetId: null,
  defaultVideoPresetId: null,
  defaultExportPresetId: null,
  imageFormat: 'png' as const,
  imageQuality: 100,
  fullPageQuality: {
    maxFileSizeMiB: 64,
    maxMegapixels: 64,
    minScalePercent: 50,
    profile: 'safe' as const,
  },
  authenticatedSnapshotAssetsEnabled: true,
  anonymousCrossOriginSnapshotAssetsEnabled: false,
  externalSnapshotAssetRedirectsEnabled: true,
  externalSnapshotLinksEnabled: false,
  exportResourceLimits: { maxFileCount: 30, maxFileSizeMiB: 30, maxTotalSizeMiB: 150 },
  pagePackageCaptureTiming: { loadTimeoutMs: 30_000, settleDelayMs: 2_000 },
};

const {
  loadSettingsRuntimeStateMock,
  resetSettingsRuntimeStateMock,
  updateSettingsRuntimeStateMock,
} = vi.hoisted(() => ({
  loadSettingsRuntimeStateMock: vi.fn(),
  resetSettingsRuntimeStateMock: vi.fn(),
  updateSettingsRuntimeStateMock: vi.fn(),
}));

vi.mock('./runtime', () => ({
  DEFAULT_SETTINGS: settingsFixture,
  loadSettingsRuntimeState: loadSettingsRuntimeStateMock,
  resetSettingsRuntimeState: resetSettingsRuntimeStateMock,
  updateSettingsRuntimeState: updateSettingsRuntimeStateMock,
}));

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((innerResolve, innerReject) => {
    resolve = innerResolve;
    reject = innerReject;
  });

  return { promise, resolve, reject };
}

async function loadStore() {
  vi.resetModules();
  await prepareSettingsTranslations('en');
  const module = await import('./useSettingsStore');
  module.useSettingsStore.setState({
    settings: settingsFixture,
    isLoading: false,
    hasLoaded: false,
    error: null,
  });
  return module.useSettingsStore;
}

async function createIsolatedSettingsStore() {
  vi.resetModules();
  await prepareSettingsTranslations('en');
  const module = await import('./useSettingsStore');
  return module.createSettingsStore();
}

beforeEach(() => {
  vi.clearAllMocks();
  loadSettingsRuntimeStateMock.mockResolvedValue(settingsFixture);
  resetSettingsRuntimeStateMock.mockResolvedValue(settingsFixture);
});

function runUseSettingsStoreLoadSuite() {
  it('loads settings into the store and clears the loading flag', async () => {
    const store = await loadStore();

    await store.getState().loadSettings();

    expect(loadSettingsRuntimeStateMock).toHaveBeenCalledTimes(1);
    expect(store.getState().settings).toMatchObject(settingsFixture);
    expect(store.getState().isLoading).toBe(false);
    expect(store.getState().hasLoaded).toBe(true);
    expect(store.getState().error).toBeNull();
  });

  it('surfaces load failures through the store error state', async () => {
    const store = await loadStore();
    loadSettingsRuntimeStateMock.mockRejectedValueOnce(new Error('load failed'));

    await store.getState().loadSettings();

    expect(store.getState().error).toContain('Sniptale');
    expect(store.getState().error).not.toContain('load failed');
    expect(store.getState().isLoading).toBe(false);
    expect(store.getState().hasLoaded).toBe(false);
  });
}

async function verifiesQueuedSettingsUpdatesUseTheLatestSavedState() {
  const store = await loadStore();
  const firstWrite = createDeferred<typeof settingsFixture>();

  updateSettingsRuntimeStateMock
    .mockImplementationOnce(async (patch) => {
      expect(patch).toEqual({ imageQuality: 80 });
      return firstWrite.promise;
    })
    .mockImplementationOnce(async (patch) => {
      expect(patch).toEqual({ imageFormat: 'jpeg' });
      return {
        ...settingsFixture,
        imageFormat: 'jpeg',
        imageQuality: 80,
      };
    });

  const firstUpdate = store.getState().updateSettings({ imageQuality: 80 });
  const secondUpdate = store.getState().updateSettings({ imageFormat: 'jpeg' });

  firstWrite.resolve({
    ...settingsFixture,
    imageQuality: 80,
  });

  await Promise.all([firstUpdate, secondUpdate]);

  expect(updateSettingsRuntimeStateMock).toHaveBeenCalledTimes(2);
  expect(store.getState().settings).toMatchObject({
    imageFormat: 'jpeg',
    imageQuality: 80,
  });
  expect(store.getState().isLoading).toBe(false);
  expect(store.getState().error).toBeNull();
}

async function verifiesStaleLoadsDoNotResetQueuedWrites() {
  const store = await loadStore();
  const loadRequest = createDeferred<typeof settingsFixture>();
  const firstWrite = createDeferred<typeof settingsFixture>();

  loadSettingsRuntimeStateMock.mockReturnValueOnce(loadRequest.promise);
  updateSettingsRuntimeStateMock
    .mockImplementationOnce(async (patch) => {
      expect(patch).toEqual({ imageQuality: 80 });
      return firstWrite.promise;
    })
    .mockImplementationOnce(async (patch) => {
      expect(patch).toEqual({ imageFormat: 'jpeg' });
      return {
        ...settingsFixture,
        imageFormat: 'jpeg',
        imageQuality: 80,
      };
    });

  const loadPromise = store.getState().loadSettings();
  const firstUpdate = store.getState().updateSettings({ imageQuality: 80 });

  loadRequest.resolve({
    ...settingsFixture,
    imageQuality: 65,
  });
  await loadPromise;

  const secondUpdate = store.getState().updateSettings({ imageFormat: 'jpeg' });

  firstWrite.resolve({
    ...settingsFixture,
    imageQuality: 80,
  });

  await Promise.all([firstUpdate, secondUpdate]);

  expect(updateSettingsRuntimeStateMock).toHaveBeenCalledTimes(2);
  expect(store.getState().settings).toMatchObject({
    imageFormat: 'jpeg',
    imageQuality: 80,
  });
  expect(store.getState().isLoading).toBe(false);
  expect(store.getState().error).toBeNull();
}

async function verifiesStoreInstancesDoNotShareWriteQueueState() {
  const firstStore = await createIsolatedSettingsStore();
  const secondStore = await createIsolatedSettingsStore();
  const firstWrite = createDeferred<typeof settingsFixture>();

  updateSettingsRuntimeStateMock
    .mockImplementationOnce(async (patch) => {
      expect(patch).toEqual({ imageQuality: 80 });
      return firstWrite.promise;
    })
    .mockImplementationOnce(async (patch) => {
      expect(patch).toEqual({ imageFormat: 'jpeg' });
      return {
        ...settingsFixture,
        imageFormat: 'jpeg',
      };
    });

  const firstUpdate = firstStore.getState().updateSettings({ imageQuality: 80 });
  const secondUpdate = secondStore.getState().updateSettings({ imageFormat: 'jpeg' });

  await secondUpdate;

  expect(updateSettingsRuntimeStateMock).toHaveBeenCalledTimes(2);
  expect(secondStore.getState().settings).toMatchObject({ imageFormat: 'jpeg' });
  expect(secondStore.getState().isLoading).toBe(false);
  expect(firstStore.getState().isLoading).toBe(false);

  firstWrite.resolve({
    ...settingsFixture,
    imageQuality: 80,
  });

  await firstUpdate;
  expect(firstStore.getState().settings).toMatchObject({ imageQuality: 80 });
}

function runUseSettingsStoreUpdateSuite() {
  it('does not expose background writes as initial settings loading', async () => {
    const store = await loadStore();
    const write = createDeferred<typeof settingsFixture>();
    updateSettingsRuntimeStateMock.mockReturnValueOnce(write.promise);

    const update = store.getState().updateSettings({ imageQuality: 80 });
    expect(store.getState().isLoading).toBe(false);

    write.resolve({ ...settingsFixture, imageQuality: 80 });
    await update;
    expect(store.getState().isLoading).toBe(false);
  });

  it(
    'serializes concurrent settings updates against the latest saved state',
    verifiesQueuedSettingsUpdatesUseTheLatestSavedState
  );

  it(
    'ignores stale load results while queued writes are still in flight',
    verifiesStaleLoadsDoNotResetQueuedWrites
  );

  it(
    'keeps write coordination local to each store instance',
    verifiesStoreInstancesDoNotShareWriteQueueState
  );

  it('surfaces update failures and clears the loading flag', async () => {
    const store = await loadStore();
    updateSettingsRuntimeStateMock.mockRejectedValueOnce(new Error('save failed'));

    await expect(store.getState().updateSettings({ imageQuality: 80 })).rejects.toThrow('Sniptale');

    expect(store.getState().error).toContain('Sniptale');
    expect(store.getState().error).not.toContain('save failed');
    expect(store.getState().isLoading).toBe(false);
  });

  it('uses the fallback update error message for non-Error failures', async () => {
    const store = await loadStore();
    updateSettingsRuntimeStateMock.mockRejectedValueOnce('save failed');

    await expect(store.getState().updateSettings({ imageQuality: 80 })).rejects.toThrow('Sniptale');

    expect(store.getState().error).toContain('Sniptale');
    expect(store.getState().error).not.toContain('save failed');
    expect(store.getState().isLoading).toBe(false);
  });
}

function runUseSettingsStoreClearSuite() {
  it('resets settings through the runtime reset seam', async () => {
    const store = await loadStore();
    resetSettingsRuntimeStateMock.mockResolvedValueOnce({
      ...settingsFixture,
      imageFormat: 'jpeg',
    });

    await store.getState().clearSettings();

    expect(resetSettingsRuntimeStateMock).toHaveBeenCalledTimes(1);
    expect(store.getState().settings).toMatchObject({ imageFormat: 'jpeg' });
    expect(store.getState().isLoading).toBe(false);
    expect(store.getState().error).toBeNull();
  });

  it('surfaces reset failures through the store error state', async () => {
    const store = await loadStore();
    resetSettingsRuntimeStateMock.mockRejectedValueOnce(new Error('reset failed'));

    await expect(store.getState().clearSettings()).rejects.toThrow('Sniptale');

    expect(store.getState().error).toContain('Sniptale');
    expect(store.getState().error).not.toContain('reset failed');
    expect(store.getState().isLoading).toBe(false);
  });
}

describe('useSettingsStore load paths', runUseSettingsStoreLoadSuite);
describe('useSettingsStore update paths', runUseSettingsStoreUpdateSuite);
describe('useSettingsStore clear paths', runUseSettingsStoreClearSuite);

const enabledVoice: VoiceInputPreferences = {
  language: 'en-US',
  microphoneDeviceId: null,
  mode: 'browser-managed',
  backend: 'model',
  enabled: true,
};

it('preserves a canonical Off event over a delayed initial Settings load', async () => {
  const store = await loadStore();
  const initialLoad = createDeferred<
    typeof settingsFixture & { voiceInput: VoiceInputPreferences }
  >();
  loadSettingsRuntimeStateMock.mockReturnValueOnce(initialLoad.promise);
  const loading = store.getState().loadSettings();
  store.getState().reconcileVoiceInputPreferences({ ...enabledVoice, enabled: false });
  initialLoad.resolve({ ...settingsFixture, imageQuality: 73, voiceInput: enabledVoice });
  await loading;
  expect(store.getState().settings.voiceInput).toEqual({ ...enabledVoice, enabled: false });
  expect(store.getState().settings.imageQuality).toBe(73);
  expect(store.getState().hasLoaded).toBe(true);
});

it('preserves canonical Off over a delayed saved response without dropping other saved fields', async () => {
  const store = await loadStore();
  const saved = createDeferred<typeof settingsFixture & { voiceInput: VoiceInputPreferences }>();
  updateSettingsRuntimeStateMock.mockReturnValueOnce(saved.promise);
  const update = store.getState().updateSettings({ imageQuality: 81 });
  await Promise.resolve();
  store.getState().reconcileVoiceInputPreferences({ ...enabledVoice, enabled: false });
  saved.resolve({ ...settingsFixture, imageQuality: 81, voiceInput: enabledVoice });
  await update;
  expect(store.getState().settings.voiceInput).toEqual({ ...enabledVoice, enabled: false });
  expect(store.getState().settings.imageQuality).toBe(81);
  expect(updateSettingsRuntimeStateMock).toHaveBeenCalledOnce();
});

it('keeps a newer canonical voice choice when a Settings reset response arrives late', async () => {
  const store = await loadStore();
  const reset = createDeferred<typeof settingsFixture>();
  resetSettingsRuntimeStateMock.mockReturnValueOnce(reset.promise);
  const resetting = store.getState().clearSettings();
  await Promise.resolve();
  store.getState().reconcileVoiceInputPreferences({ ...enabledVoice, enabled: false });
  reset.resolve(settingsFixture);
  await resetting;
  expect(store.getState().settings.voiceInput?.enabled).toBe(false);
});

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));
