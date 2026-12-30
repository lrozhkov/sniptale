import {
  DEFAULT_INTERACTION_PREFERENCES,
  INTERACTION_EDITORS,
  parseInteractionPatch,
  parseInteractionPreferences,
  type InteractionPatch,
  type InteractionPreferences,
} from '../../../contracts/settings/interaction';
import { normalizePageLaunchPreferences, type PageCorner } from '../../../contracts/page-launch';
import { normalizeConfigurableCaptureAction } from '../../../features/quick-actions-presets/policy';
import {
  createRecommendedContextMenuSettings,
  parseContextMenuLayout,
} from '../../../contracts/settings/context-menu-layout';
import type {
  CaptureActionType,
  ContentToolbarPreferences,
  ContextMenuSettings,
  LocalStoragePolicy,
  Settings,
  NormalizedSettings,
  SettingsPatch,
  ViewportPreset,
} from '../../../contracts/settings';
import type { VoiceInputPreferences } from '@sniptale/runtime-contracts/voice-input';
import {
  PAGE_TOOLBAR_OVERRIDE_MODES,
  type PageToolbarControlOverrides,
} from '../../../contracts/settings';
import {
  DEFAULT_FULL_PAGE_CAPTURE_PREFERENCES,
  DEFAULT_FULL_PAGE_QUALITY_POLICY,
  parseFullPageQualityPolicy,
} from '../../../contracts/full-page-capture';
import { browserStorage } from '../infrastructure/browser-storage';
import { isPlainRecord } from '../infrastructure/guards/primitives';
import { assertVoiceModelSelections } from '../ai-settings/selection-authority';
import {
  runWithPersistenceMutationPermit,
  runWithExclusivePersistenceMutationPermit,
  type PersistenceMutationPermit,
} from '../infrastructure/mutation-barrier';
import { isCaptureActionTypeValue } from '@sniptale/runtime-contracts/capture/action';
import { createLogger } from '@sniptale/platform/observability/logger';
import { parseStoredSettings } from './guards';
import {
  cloneViewportPreset,
  createSystemViewportPresetCatalog,
} from '../../../features/viewport-presets/catalog';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../library-lifecycle/policy';
import {
  DEFAULT_EXPORT_RESOURCE_LIMITS,
  parseExportResourceLimits,
  type ExportResourceLimits,
} from '@sniptale/runtime-contracts/export';
import {
  DEFAULT_PAGE_PACKAGE_CAPTURE_TIMING,
  parsePagePackageCaptureTimingPolicy,
} from '@sniptale/runtime-contracts/page-package';

import { parseFilenameRules } from '../../../features/file-naming/rules';
import {
  contextMenuLayoutChunkKeys,
  decodeContextMenuLayoutChunks,
  parseContextMenuLayoutChunkManifest,
  prepareContextMenuSettingsSyncWrite,
} from './context-menu-layout-chunks';

const STORAGE_KEY = 'sniptale_settings';
const LAYOUT_CHUNKS_FIELD = 'contextMenuLayoutChunks';
const logger = createLogger({ namespace: 'SharedSettingsStorage' });
let settingsMutationQueue = Promise.resolve<NormalizedSettings | null>(null);
const SETTINGS_LOCK = 'sniptale:settings';
let testSettingsQueue: Promise<unknown> = Promise.resolve();

function withSettingsLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(SETTINGS_LOCK, { mode: 'exclusive' }, operation);
  }
  if (typeof chrome !== 'undefined') {
    return Promise.reject(new Error('Settings mutation coordination is unavailable.'));
  }
  const execution = testSettingsQueue.then(operation);
  testSettingsQueue = execution.catch(() => undefined);
  return execution;
}

function withSettingsMutation<T>(
  operation: (permit: PersistenceMutationPermit) => Promise<T>
): Promise<T> {
  // The global shared permit orders settings writes against exclusive transfer and privacy erasure.
  return runWithPersistenceMutationPermit((permit) => withSettingsLock(() => operation(permit)));
}

const DEFAULT_VIEWPORT_PRESETS: ViewportPreset[] = createSystemViewportPresetCatalog();

const DEFAULT_CONTEXT_MENU_SETTINGS = createRecommendedContextMenuSettings();

const DEFAULT_CONTENT_TOOLBAR_SETTINGS: ContentToolbarPreferences = {
  displayMode: 'horizontal',
  compactMenus: false,
  position: null,
};

const DEFAULT_VOICE_INPUT_SETTINGS: VoiceInputPreferences = {
  language: 'ru-RU',
  microphoneDeviceId: null,
  mode: 'local-first',
};

export const DEFAULT_SETTINGS: NormalizedSettings = {
  interaction: DEFAULT_INTERACTION_PREFERENCES,
  captureAction: 'download_default',
  contentToolbar: DEFAULT_CONTENT_TOOLBAR_SETTINGS,
  contextMenu: DEFAULT_CONTEXT_MENU_SETTINGS,
  localStoragePolicy: DEFAULT_LOCAL_STORAGE_POLICY,
  saveCapturesToGallery: false,
  viewportPresets: DEFAULT_VIEWPORT_PRESETS,
  defaultViewportPresetId: null,
  presets: [],
  defaultImagePresetId: null,
  defaultVideoPresetId: null,
  defaultExportPresetId: null,
  imageFormat: 'png',
  imageQuality: 100,
  fullPageImage: { imageFormat: 'png', imageQuality: 100 },
  fullPageQuality: DEFAULT_FULL_PAGE_QUALITY_POLICY,
  authenticatedSnapshotAssetsEnabled: true,
  anonymousCrossOriginSnapshotAssetsEnabled: true,
  externalSnapshotAssetRedirectsEnabled: true,
  externalSnapshotLinksEnabled: false,
  exportResourceLimits: DEFAULT_EXPORT_RESOURCE_LIMITS,
  fullPageCapture: DEFAULT_FULL_PAGE_CAPTURE_PREFERENCES,
  pagePackageCaptureTiming: { ...DEFAULT_PAGE_PACKAGE_CAPTURE_TIMING },
  voiceInput: DEFAULT_VOICE_INPUT_SETTINGS,
};

function cloneViewportPresets(presets: readonly ViewportPreset[]): ViewportPreset[] {
  return presets.map(cloneViewportPreset);
}

function cloneContextMenuSettings(settings: ContextMenuSettings): ContextMenuSettings {
  return { ...settings, ...(settings.layout ? { layout: structuredClone(settings.layout) } : {}) };
}

function cloneContentToolbarSettings(
  settings: ContentToolbarPreferences
): ContentToolbarPreferences {
  return {
    ...settings,
    ...(settings.recordingControls ? { recordingControls: { ...settings.recordingControls } } : {}),
    ...(settings.pageLayouts
      ? {
          pageLayouts: Object.fromEntries(
            Object.entries(settings.pageLayouts).map(([mode, items]) => [
              mode,
              items ? [...items] : null,
            ])
          ),
        }
      : {}),
    ...(settings.pageControls ? { pageControls: { ...settings.pageControls } } : {}),
    ...(settings.pageControlOverrides
      ? {
          pageControlOverrides: Object.fromEntries(
            Object.entries(settings.pageControlOverrides).map(([mode, controls]) => [
              mode,
              { ...controls },
            ])
          ),
        }
      : {}),
    position: settings.position ? { ...settings.position } : null,
  };
}

function cloneFullPageCapturePreferences(
  settings: NonNullable<Settings['fullPageCapture']>
): NonNullable<Settings['fullPageCapture']> {
  return { ...settings };
}

function cloneExportResourceLimits(settings: ExportResourceLimits): ExportResourceLimits {
  return { ...settings };
}

export function createDefaultSettings(): NormalizedSettings {
  return {
    ...DEFAULT_SETTINGS,
    interaction: { ...DEFAULT_INTERACTION_PREFERENCES },
    fullPageImage: { imageFormat: 'png', imageQuality: 100 },
    contentToolbar: cloneContentToolbarSettings(DEFAULT_CONTENT_TOOLBAR_SETTINGS),
    contextMenu: cloneContextMenuSettings(DEFAULT_CONTEXT_MENU_SETTINGS),
    localStoragePolicy: { ...DEFAULT_LOCAL_STORAGE_POLICY },
    fullPageCapture: cloneFullPageCapturePreferences(DEFAULT_FULL_PAGE_CAPTURE_PREFERENCES),
    exportResourceLimits: cloneExportResourceLimits(DEFAULT_EXPORT_RESOURCE_LIMITS),
    fullPageQuality: { ...DEFAULT_FULL_PAGE_QUALITY_POLICY },
    pagePackageCaptureTiming: { ...DEFAULT_PAGE_PACKAGE_CAPTURE_TIMING },
    voiceInput: { ...DEFAULT_VOICE_INPUT_SETTINGS },
    presets: [],
    viewportPresets: cloneViewportPresets(DEFAULT_VIEWPORT_PRESETS),
  };
}

/** Normalize configurable capture actions and the legacy download spelling. */
function resolveCaptureAction(value: unknown): CaptureActionType {
  if (value === 'download') return 'download_default';
  if (isCaptureActionTypeValue(value)) {
    return normalizeConfigurableCaptureAction(value);
  }
  return 'download_default';
}

/**
 * Settings storage authority lives in this owner. Transferable preferences are synchronized,
 * Callers that change one field should use patchSettings so queued read-modify-write merges
 * against the latest persisted payload.
 */
async function writeSettings(settings: Settings, permit: PersistenceMutationPermit): Promise<void> {
  if (settings.interaction !== undefined && !parseInteractionPreferences(settings.interaction)) {
    throw new Error('Interaction preferences are invalid');
  }
  if (
    settings.contextMenu.layout !== undefined &&
    !parseContextMenuLayout(settings.contextMenu.layout)
  ) {
    throw new Error('Context menu layout is invalid');
  }
  if (settings.filenameRules != null && !parseFilenameRules(settings.filenameRules)) {
    throw new Error('Filename rules are invalid');
  }
  if (
    settings.exportResourceLimits !== undefined &&
    !parseExportResourceLimits(settings.exportResourceLimits)
  ) {
    throw new Error('Export resource limits are invalid');
  }
  if (
    settings.fullPageQuality !== undefined &&
    !parseFullPageQualityPolicy(settings.fullPageQuality)
  ) {
    throw new Error('Full-page screenshot quality settings are invalid');
  }
  if (
    settings.pagePackageCaptureTiming !== undefined &&
    !parsePagePackageCaptureTimingPolicy(settings.pagePackageCaptureTiming)
  ) {
    throw new Error('Page capture timing settings are invalid');
  }
  const stored = await browserStorage.sync.get([STORAGE_KEY]);
  const previous = stored[STORAGE_KEY];
  const oldManifest =
    previous && typeof previous === 'object' && !Array.isArray(previous)
      ? parseContextMenuLayoutChunkManifest(
          (previous as Record<string, unknown>)[LAYOUT_CHUNKS_FIELD]
        )
      : null;
  const previousLayout = oldManifest
    ? await decodeContextMenuLayoutChunks(
        oldManifest,
        await browserStorage.sync.get(contextMenuLayoutChunkKeys(oldManifest))
      )
    : null;
  const prepared = await prepareContextMenuSettingsSyncWrite(
    { ...settings, captureAction: resolveCaptureAction(settings.captureAction) },
    oldManifest,
    previousLayout
  );
  let manifestWriteAttempted = false;
  try {
    if (prepared.newChunkKeys.length) await browserStorage.sync.set(prepared.chunkValues, permit);
    manifestWriteAttempted = true;
    await browserStorage.sync.set({ [STORAGE_KEY]: prepared.settingsValue }, permit);
  } catch (error) {
    if (manifestWriteAttempted) {
      try {
        if (Object.hasOwn(stored, STORAGE_KEY))
          await browserStorage.sync.set({ [STORAGE_KEY]: previous }, permit);
        else await browserStorage.sync.remove([STORAGE_KEY], permit);
      } catch {
        // A rejected restore may still have committed; verify the actual stored value below.
      }
      const restored = await browserStorage.sync.get([STORAGE_KEY]).catch(() => null);
      if (restored === null || JSON.stringify(restored[STORAGE_KEY]) !== JSON.stringify(previous)) {
        throw new Error('Settings rollback could not be verified', { cause: error });
      }
    }
    if (prepared.newChunkKeys.length)
      await browserStorage.sync.remove(prepared.newChunkKeys, permit).catch(() => undefined);
    throw error;
  }
  if (prepared.retiredChunkKeys.length) {
    await browserStorage.sync
      .remove(prepared.retiredChunkKeys, permit)
      .catch(() => logger.warn('Could not remove retired context menu layout chunks'));
  }

  logger.debug('Saved settings payload');
}

export function saveSettings(settings: Settings): Promise<void> {
  return withSettingsMutation((permit) => writeSettings(settings, permit));
}

function normalizeLoadedSettings(parsedValue: Partial<Settings>): NormalizedSettings {
  const defaultSettings = createDefaultSettings();
  const captureAction = resolveCaptureAction(
    parsedValue.captureAction ?? defaultSettings.captureAction
  );
  const localStoragePolicy = normalizeLocalStoragePolicy(parsedValue);

  return {
    ...defaultSettings,
    ...parsedValue,
    interaction:
      parseInteractionPreferences(parsedValue.interaction) ?? defaultSettings.interaction,
    captureAction,
    fullPageImage: parsedValue.fullPageImage ?? {
      imageFormat: parsedValue.imageFormat ?? defaultSettings.imageFormat,
      imageQuality:
        parsedValue.imageQuality !== undefined &&
        parsedValue.imageQuality >= 1 &&
        parsedValue.imageQuality <= 100
          ? parsedValue.imageQuality
          : defaultSettings.imageQuality,
    },
    localStoragePolicy,
    saveCapturesToGallery: localStoragePolicy.defaultDestination === 'library',
    contentToolbar: {
      ...DEFAULT_CONTENT_TOOLBAR_SETTINGS,
      ...parsedValue.contentToolbar,
    },
    contextMenu: {
      ...DEFAULT_CONTEXT_MENU_SETTINGS,
      ...parsedValue.contextMenu,
    },
    fullPageCapture: {
      ...DEFAULT_FULL_PAGE_CAPTURE_PREFERENCES,
      ...parsedValue.fullPageCapture,
    },
    exportResourceLimits: {
      ...DEFAULT_EXPORT_RESOURCE_LIMITS,
      ...parsedValue.exportResourceLimits,
    },
    fullPageQuality: { ...(parsedValue.fullPageQuality ?? DEFAULT_FULL_PAGE_QUALITY_POLICY) },
    pagePackageCaptureTiming: {
      ...(parsedValue.pagePackageCaptureTiming ?? DEFAULT_PAGE_PACKAGE_CAPTURE_TIMING),
    },
    voiceInput: {
      ...DEFAULT_VOICE_INPUT_SETTINGS,
      ...parsedValue.voiceInput,
    },
    presets: Array.isArray(parsedValue.presets) ? parsedValue.presets : [],
    viewportPresets: Array.isArray(parsedValue.viewportPresets)
      ? cloneViewportPresets(parsedValue.viewportPresets)
      : cloneViewportPresets(DEFAULT_VIEWPORT_PRESETS),
    defaultViewportPresetId:
      parsedValue.defaultViewportPresetId !== undefined &&
      parsedValue.viewportPresets?.some(
        (preset) => preset.id === parsedValue.defaultViewportPresetId && preset.enabled
      )
        ? parsedValue.defaultViewportPresetId
        : null,
    defaultImagePresetId: parsedValue.defaultImagePresetId ?? null,
    defaultVideoPresetId: parsedValue.defaultVideoPresetId ?? null,
    defaultExportPresetId: parsedValue.defaultExportPresetId ?? null,
  };
}

function normalizeLocalStoragePolicy(parsedValue: Partial<Settings>): LocalStoragePolicy {
  const legacyDestination = parsedValue.saveCapturesToGallery ? 'library' : 'temporary';
  return {
    ...DEFAULT_LOCAL_STORAGE_POLICY,
    defaultDestination: parsedValue.localStoragePolicy?.defaultDestination ?? legacyDestination,
    recordingDestination:
      parsedValue.localStoragePolicy?.recordingDestination ??
      parsedValue.localStoragePolicy?.defaultDestination ??
      legacyDestination,
    webSnapshotDestination:
      parsedValue.localStoragePolicy?.webSnapshotDestination ??
      DEFAULT_LOCAL_STORAGE_POLICY.webSnapshotDestination,
    cleanupEnabled:
      parsedValue.localStoragePolicy?.cleanupEnabled ?? DEFAULT_LOCAL_STORAGE_POLICY.cleanupEnabled,
    draftRetentionDays:
      parsedValue.localStoragePolicy?.draftRetentionDays ??
      DEFAULT_LOCAL_STORAGE_POLICY.draftRetentionDays,
    trashCleanupEnabled:
      parsedValue.localStoragePolicy?.trashCleanupEnabled ??
      DEFAULT_LOCAL_STORAGE_POLICY.trashCleanupEnabled,
    trashRetentionDays:
      parsedValue.localStoragePolicy?.trashRetentionDays ??
      DEFAULT_LOCAL_STORAGE_POLICY.trashRetentionDays,
    videoDraftRetentionDays:
      parsedValue.localStoragePolicy?.videoDraftRetentionDays ??
      DEFAULT_LOCAL_STORAGE_POLICY.videoDraftRetentionDays,
  };
}

/**
 * Read path only: invalid stored fields are dropped from the returned value, but this function
 * never repairs or migrates storage. Explicit mutations and maintenance flows own writes.
 */
function connectedPreferences() {
  return Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | { configure(input: unknown): Promise<Partial<Settings>> }
    | undefined;
}
export async function loadSettings(): Promise<NormalizedSettings> {
  const connection = connectedPreferences();
  if (connection)
    return normalizeLoadedSettings(await connection.configure({ action: 'preferences' }));
  const getSyncStorageValue = browserStorage.sync.get.bind(browserStorage.sync);
  const result = await getSyncStorageValue([STORAGE_KEY]);
  const parsedSettings = parseStoredSettings(result[STORAGE_KEY]);
  const stored = result[STORAGE_KEY];
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    const rawManifest = (stored as Record<string, unknown>)[LAYOUT_CHUNKS_FIELD];
    if (rawManifest !== undefined) {
      const manifest = parseContextMenuLayoutChunkManifest(rawManifest);
      if (!manifest) throw new Error('Stored context menu layout manifest is invalid');
      const chunks = await browserStorage.sync.get(contextMenuLayoutChunkKeys(manifest));
      const layout = await decodeContextMenuLayoutChunks(manifest, chunks);
      if (!layout) throw new Error('Stored context menu layout chunks are incomplete or invalid');
      parsedSettings.value.contextMenu = {
        ...DEFAULT_CONTEXT_MENU_SETTINGS,
        ...parsedSettings.value.contextMenu,
        layout,
      };
    }
  }

  if (parsedSettings.hasInvalidRoot) {
    logger.warn('Ignoring invalid settings payload root from storage');
  }

  if (parsedSettings.invalidFieldCount > 0) {
    logger.warn('Dropped invalid settings fields from storage', {
      invalidFieldCount: parsedSettings.invalidFieldCount,
    });
  }

  return normalizeLoadedSettings(parsedSettings.value);
}

function subscribeToNormalizedSettingsChange(
  listener: (previous: NormalizedSettings, next: NormalizedSettings) => void
): () => void {
  if (typeof chrome === 'undefined') return () => undefined;
  return browserStorage.subscribeToChanges((changes, areaName) => {
    if (areaName !== 'sync' || !Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY)) return;
    const change = changes[STORAGE_KEY];
    const previous = normalizeLoadedSettings(parseStoredSettings(change?.oldValue).value);
    const next = normalizeLoadedSettings(parseStoredSettings(change?.newValue).value);
    listener(previous, next);
  });
}

/** Observe the normalized settings authority, including key removal, across extension pages. */
export function subscribeToSettingsChanges(
  listener: (settings: NormalizedSettings) => void
): () => void {
  return subscribeToNormalizedSettingsChange((previous, next) => {
    if (
      Object.keys(next.localStoragePolicy).every(
        (key) =>
          next.localStoragePolicy[key as keyof LocalStoragePolicy] ===
          previous.localStoragePolicy[key as keyof LocalStoragePolicy]
      )
    )
      return;
    listener(next);
  });
}

/** Connected windows publish the current settings without the previous value. */
export function subscribeToInteractionPreferencesChanges(
  listener: (preferences: InteractionPreferences) => void
): () => void {
  if (!browserStorage.canObserveChanges()) return () => undefined;
  let last: string | undefined;
  const read = (value: unknown) => {
    const field = isPlainRecord(value) ? value['interaction'] : undefined;
    return parseInteractionPreferences(field) ?? { ...DEFAULT_INTERACTION_PREFERENCES };
  };
  return browserStorage.subscribeToChanges((changes, area) => {
    const change = changes[STORAGE_KEY];
    if (area !== 'sync' || !change) return;
    const previous = Object.hasOwn(change, 'oldValue')
      ? JSON.stringify(read(change.oldValue))
      : last;
    const next = read(change.newValue);
    last = JSON.stringify(next);
    if (previous !== last) listener(next);
  });
}

/** Observe canonical voice preferences, including reset and removal of the settings key. */
export function subscribeToVoiceInputPreferencesChanges(
  listener: (preferences: VoiceInputPreferences) => void
): () => void {
  return subscribeToNormalizedSettingsChange((oldSettings, newSettings) => {
    const previous = oldSettings.voiceInput;
    const next = newSettings.voiceInput;
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    listener(next ?? { ...DEFAULT_VOICE_INPUT_SETTINGS });
  });
}

export async function clearSettings(): Promise<void> {
  await withSettingsMutation(async (permit) => {
    const stored = await browserStorage.sync.get([STORAGE_KEY]);
    const value = stored[STORAGE_KEY];
    const manifest =
      value && typeof value === 'object' && !Array.isArray(value)
        ? parseContextMenuLayoutChunkManifest(
            (value as Record<string, unknown>)[LAYOUT_CHUNKS_FIELD]
          )
        : null;
    await browserStorage.sync.remove(
      [STORAGE_KEY, ...(manifest ? contextMenuLayoutChunkKeys(manifest) : [])],
      permit
    );
  });
  logger.debug('Cleared settings payload');
}

function queueSettingsMutation(
  run: () => Promise<NormalizedSettings>
): Promise<NormalizedSettings> {
  const nextMutation = settingsMutationQueue.catch(() => null).then(run);
  settingsMutationQueue = nextMutation;
  return nextMutation;
}

function mergePageControlOverrides(
  current: PageToolbarControlOverrides | undefined,
  patch: PageToolbarControlOverrides | undefined
) {
  if (!current && !patch) return undefined;
  const merged = { ...current };
  for (const mode of PAGE_TOOLBAR_OVERRIDE_MODES) {
    if (patch?.[mode]) merged[mode] = { ...current?.[mode], ...patch[mode] };
  }
  return merged;
}

function mergeInteractionPreferences(
  current: InteractionPreferences,
  change: InteractionPatch | undefined
): InteractionPreferences {
  if (change === undefined) return current;
  const patch = parseInteractionPatch(change);
  if (!patch) throw new Error('Interaction preferences patch is invalid');
  const next = {
    ...current,
    hand: patch.hand ?? current.hand,
    details: patch.details ?? current.details,
    keys: patch.keys ?? current.keys,
  };
  for (const editor of INTERACTION_EDITORS) {
    const hints = patch[editor];
    if (hints === null) delete next[editor];
    else if (hints) next[editor] = { ...current[editor], ...hints };
  }
  return next;
}

function applySettingsPatch(
  currentSettings: NormalizedSettings,
  settingsPatch: SettingsPatch
): NormalizedSettings {
  const { interaction, pageLaunch: pageLaunchPatch, ...otherPatch } = settingsPatch;
  const pageControlOverrides = mergePageControlOverrides(
    currentSettings.contentToolbar?.pageControlOverrides,
    settingsPatch.contentToolbar?.pageControlOverrides
  );
  return normalizeLoadedSettings({
    ...currentSettings,
    ...otherPatch,
    interaction: mergeInteractionPreferences(currentSettings.interaction, interaction),
    ...(currentSettings.pageLaunch || pageLaunchPatch
      ? {
          pageLaunch: normalizePageLaunchPreferences({
            ...currentSettings.pageLaunch,
            ...pageLaunchPatch,
          }),
        }
      : {}),
    contentToolbar: {
      ...DEFAULT_CONTENT_TOOLBAR_SETTINGS,
      ...currentSettings.contentToolbar,
      ...settingsPatch.contentToolbar,
      ...(pageControlOverrides ? { pageControlOverrides } : {}),
      ...(currentSettings.contentToolbar?.pageLayouts || settingsPatch.contentToolbar?.pageLayouts
        ? {
            pageLayouts: {
              ...currentSettings.contentToolbar?.pageLayouts,
              ...settingsPatch.contentToolbar?.pageLayouts,
            },
          }
        : {}),
      ...(currentSettings.contentToolbar?.pageControls || settingsPatch.contentToolbar?.pageControls
        ? {
            pageControls: {
              ...currentSettings.contentToolbar?.pageControls,
              ...settingsPatch.contentToolbar?.pageControls,
            },
          }
        : {}),
      ...(currentSettings.contentToolbar?.recordingControls ||
      settingsPatch.contentToolbar?.recordingControls
        ? {
            recordingControls: {
              ...currentSettings.contentToolbar?.recordingControls,
              ...settingsPatch.contentToolbar?.recordingControls,
            },
          }
        : {}),
    },
    contextMenu: {
      ...currentSettings.contextMenu,
      ...settingsPatch.contextMenu,
    },
    fullPageImage: {
      imageFormat: currentSettings.imageFormat,
      imageQuality: currentSettings.imageQuality,
      ...currentSettings.fullPageImage,
      ...settingsPatch.fullPageImage,
    },
    fullPageCapture: {
      ...DEFAULT_FULL_PAGE_CAPTURE_PREFERENCES,
      ...currentSettings.fullPageCapture,
      ...settingsPatch.fullPageCapture,
    },
    exportResourceLimits: {
      ...DEFAULT_EXPORT_RESOURCE_LIMITS,
      ...currentSettings.exportResourceLimits,
      ...settingsPatch.exportResourceLimits,
    },
    fullPageQuality: settingsPatch.fullPageQuality ?? currentSettings.fullPageQuality,
    pagePackageCaptureTiming:
      settingsPatch.pagePackageCaptureTiming ?? currentSettings.pagePackageCaptureTiming,
    localStoragePolicy: {
      ...currentSettings.localStoragePolicy,
      ...settingsPatch.localStoragePolicy,
    },
    voiceInput: {
      ...DEFAULT_VOICE_INPUT_SETTINGS,
      ...currentSettings.voiceInput,
      ...settingsPatch.voiceInput,
    },
  });
}

/**
 * Serializes settings mutations in-process and reloads storage for each queued patch.
 * Failed writes reject to the caller and the queue remains usable for later mutations.
 */
export async function patchSettings(settingsPatch: SettingsPatch): Promise<NormalizedSettings> {
  const connection = connectedPreferences();
  if (connection)
    return normalizeLoadedSettings(
      await connection.configure({ action: 'patch', patch: settingsPatch })
    );
  const changesModelSelection =
    settingsPatch.voiceInput !== undefined &&
    (Object.hasOwn(settingsPatch.voiceInput, 'transcription') ||
      Object.hasOwn(settingsPatch.voiceInput, 'correction'));
  return queueSettingsMutation(() => {
    const apply = async (permit: PersistenceMutationPermit) => {
      const currentSettings = await loadSettings();
      if (changesModelSelection) await assertVoiceModelSelections(settingsPatch.voiceInput!);
      const nextSettings = applySettingsPatch(currentSettings, settingsPatch);
      await writeSettings(nextSettings, permit);
      return nextSettings;
    };
    return changesModelSelection
      ? runWithExclusivePersistenceMutationPermit((permit) => withSettingsLock(() => apply(permit)))
      : withSettingsMutation(apply);
  });
}

export class StaleLocalStoragePolicyError extends Error {
  constructor() {
    super('Local storage policy changed before the update was committed.');
    this.name = 'StaleLocalStoragePolicyError';
  }
}

/** Reject a policy edit based on an obsolete cross-page value inside the settings lock. */
export function patchLocalStoragePolicy(
  patch: Partial<LocalStoragePolicy>,
  expected: LocalStoragePolicy
): Promise<NormalizedSettings> {
  const connected = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
    | { retention(input: unknown): Promise<Partial<Settings> & { stale?: boolean }> }
    | undefined;
  if (connected)
    return connected.retention({ patch, expected }).then((result) => {
      if (result.stale) throw new StaleLocalStoragePolicyError();
      return normalizeLoadedSettings(result);
    });
  return queueSettingsMutation(() =>
    withSettingsMutation(async (permit) => {
      const current = await loadSettings();
      const currentPolicy = current.localStoragePolicy;
      for (const key of Object.keys(currentPolicy) as (keyof LocalStoragePolicy)[]) {
        if (currentPolicy[key] !== expected[key]) throw new StaleLocalStoragePolicyError();
      }
      const next = applySettingsPatch(current, { localStoragePolicy: patch });
      await writeSettings(next, permit);
      return next;
    })
  );
}

export async function resetSettingsToDefaults(): Promise<NormalizedSettings> {
  return queueSettingsMutation(() =>
    withSettingsMutation(async (permit) => {
      const nextSettings = createDefaultSettings();
      await writeSettings(nextSettings, permit);
      return nextSettings;
    })
  );
}

/** Removes retired synchronized fields while preserving every current stored property. */
export async function removeRetiredSynchronizedSettings(): Promise<void> {
  await queueSettingsMutation(() =>
    withSettingsMutation(async (permit) => {
      const stored = await browserStorage.sync.get([STORAGE_KEY]);
      const raw = stored[STORAGE_KEY];
      const retiredField = ['raw', 'Diagnostics', 'Enabled'].join('');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return loadSettings();
      }

      const nextRaw = { ...(raw as Record<string, unknown>) };
      const removedDiagnostics = retiredField in nextRaw;
      if (!removedDiagnostics) {
        return loadSettings();
      }

      delete nextRaw[retiredField];
      await browserStorage.sync.set({ [STORAGE_KEY]: nextRaw }, permit);
      return loadSettings();
    })
  );
}

/** Commits the shared corner inside the existing settings queue and erasure boundary. */
export function patchPageLaunchCorner(
  corner: PageCorner,
  isCurrent: () => boolean
): Promise<NormalizedSettings> {
  return queueSettingsMutation(() =>
    withSettingsMutation(async (permit) => {
      if (!isCurrent()) throw new Error('Page-launch preference request is no longer current');
      const current = await loadSettings();
      if (!isCurrent()) throw new Error('Page-launch preference request is no longer current');
      const next = applySettingsPatch(current, { pageLaunch: { corner } });
      await writeSettings(next, permit);
      return next;
    })
  );
}

/** Clear obsolete AI references during explicit alpha reset under the caller's exclusive permit. */
export function resetVoiceInputModelReferences(permit: PersistenceMutationPermit): Promise<void> {
  return withSettingsLock(async () => {
    const settings = await loadSettings();
    const voice = settings.voiceInput;
    await writeSettings(
      {
        ...settings,
        voiceInput: {
          ...DEFAULT_VOICE_INPUT_SETTINGS,
          ...voice,
          transcription: null,
          correction: { enabled: false, model: null },
          ...(voice?.backend === 'model' ? { enabled: false } : {}),
        },
      },
      permit
    );
  });
}
