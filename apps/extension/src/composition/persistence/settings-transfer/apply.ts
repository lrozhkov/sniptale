import { createPaletteRecord, INTERFACE_PALETTE_KEY } from '../interface-palette';
import {
  paletteWarnings,
  type InterfacePalette,
} from '../../../contracts/settings/interface-palette';
import { SecretProtectionAdmissionPermit } from '../secret-protection/model';
import { parseDrawingPaletteState } from '../drawing-palette/parser';
import { parseStoredSettings } from '../settings/guards';
import { parseInteractionPreferences } from '../../../contracts/settings/interaction';
import { parsePageLaunchPreferences } from '../../../contracts/page-launch';
import { parseFilenameRules } from '../../../features/file-naming/rules';
import { parseStoredHighlighterSettings } from '../highlighter/guards';
import { resolveLoadedHighlighterSettings } from '../highlighter/resolved';
import { serializeHighlighterSettings } from '../highlighter/mutation-write';
import { prepareEffectSettingsMutation } from '../effect-bundles/settings-transfer';
import type {
  SettingsTransferChangeSummary,
  SettingsTransferDomainPayload,
} from '../../../contracts/settings-transfer';
import { parseSettingsTransferModelMetadata } from '../../../contracts/settings-transfer';
import type { AIProvider, NormalizedSettings } from '../../../contracts/settings';
import type { CalloutPresetCatalog } from '@sniptale/runtime-contracts/highlighter/callout';
import type { StepBadgePresetCatalog } from '@sniptale/runtime-contracts/highlighter/step-badge';
import { AIProviderTransferRollbackError, prepareAIProviderTransferMutation } from '../ai-settings';
import { serializeCalloutPresetCatalog } from '../callout-presets/migration';
import { loadVideoSettings } from '../capture-settings';
import { serializeStepBadgePresetCatalog } from '../step-badge-presets/migration';
import { serializeSurfaceStylePresetCatalog } from '../surface-style-presets/parser';
import type { SurfaceStylePresetCatalog } from '../surface-style-presets/contracts';
import { browserStorage, restoreSelectedStorageKeys } from '../infrastructure/browser-storage';
import {
  isActivePersistenceMutationPermit,
  type PersistenceMutationPermit,
} from '../infrastructure/mutation-barrier';
import { loadSettings } from '../settings';
import { parseContextMenuTree } from '../../../contracts/settings/context-menu-layout';
import {
  parseContextMenuLayoutChunkManifest,
  prepareContextMenuSettingsSyncWrite,
} from '../settings/context-menu-layout-chunks';
import { parsePagePackageCaptureTimingPolicy } from '@sniptale/runtime-contracts/page-package';
import { parseExportResourceLimits } from '@sniptale/runtime-contracts/export';

import {
  AUDIO_PRESET_STORAGE_KEY,
  parseAudioPresetCatalog,
  projectAudioPresetTransfer,
  parseAudioPresetTransfer,
  restoreAudioPresetCatalog,
} from '../audio-presets/catalog';

const SYNC_KEYS = [
  'sniptale_settings',
  'sniptale_highlighter_settings',
  'sniptale_callout_presets',
  'sniptale_step_badge_presets',
  'sniptale_annotation_template_tags',
  'sniptale_gradient_presets',
  'sniptale_surface_style_presets',
] as const;
const LOCAL_KEYS = [
  INTERFACE_PALETTE_KEY,
  AUDIO_PRESET_STORAGE_KEY,
  'sniptale-theme-preference',
  'sniptale-locale-preference',
  'sniptale_popup_startup',
  'sniptale_quick_actions',
  'sniptale_video_settings',
  'sniptale_editor_presets',
  'sniptale_drawing_palette',
  'sniptale_prompt_templates',
  'sniptale_template_order',
  'sniptale_ai_models',
  'sniptale_ai_chrome_enabled',
  'sniptale_ai_global_prompt',
  'sniptale_ai_scenario_editor_prompt',
  'sniptale_ai_audio_transcription_prompt',
  'sniptale_ai_voice_input_correction_prompt',
] as const;

export class SettingsTransferQuotaError extends Error {}
export class SettingsTransferRollbackError extends Error {}

interface TransferWrites {
  domains: Record<string, SettingsTransferDomainPayload>;
  summary: SettingsTransferChangeSummary;
  permit?: PersistenceMutationPermit;
  admissionPermit?: SecretProtectionAdmissionPermit;
  /** Canonical pair from the command owner after verification under both permits. */
  acceptedPalettes?: InterfacePalette;
}

function preparePaletteRestore(args: TransferWrites) {
  const value = asRecord(args.domains['interface.preferences']?.data)?.['palettes'];
  const record = value === undefined ? null : createPaletteRecord(value);
  if (record && paletteWarnings(record.palettes).length) {
    if (
      !isActivePersistenceMutationPermit(args.permit) ||
      !SecretProtectionAdmissionPermit.isActive(args.admissionPermit) ||
      JSON.stringify(record.palettes) !== JSON.stringify(args.acceptedPalettes)
    ) {
      throw new Error('Unconfirmed palette replacement');
    }
  } else if (args.acceptedPalettes !== undefined) {
    throw new Error('Unexpected palette acceptance');
  }
  return record;
}

export async function applySettingsTransferDomains(args: TransferWrites): Promise<void> {
  const palette = preparePaletteRestore(args);
  const [beforeSync, beforeLocal, currentSettings, currentVideo] = await Promise.all([
    browserStorage.sync.get([...SYNC_KEYS]),
    browserStorage.local.get([...LOCAL_KEYS]),
    loadSettings(),
    loadVideoSettings(),
  ]);
  const { syncWrites, localWrites } = buildWrites({
    currentSettings,
    currentVideo,
    domains: args.domains,
  });
  if (palette) localWrites[INTERFACE_PALETTE_KEY] = palette;
  const audioData = args.domains['styles.audio-effects'];
  if (audioData) {
    const current = parseAudioPresetCatalog(beforeLocal[AUDIO_PRESET_STORAGE_KEY]);
    const incoming = parseAudioPresetTransfer(audioData.data);
    if (!current || !incoming) throw new TypeError('Audio preset transfer is invalid.');
    const previous = projectAudioPresetTransfer(current);
    const restored = restoreAudioPresetCatalog(current, {
      ...(incoming.presets && JSON.stringify(incoming.presets) !== JSON.stringify(previous.presets)
        ? { presets: incoming.presets }
        : {}),
      ...(incoming.preferences ? { preferences: incoming.preferences } : {}),
    });
    if (!restored) throw new TypeError('Audio preset references are invalid.');
    localWrites[AUDIO_PRESET_STORAGE_KEY] = restored;
  }
  const previousStoredSettings = beforeSync['sniptale_settings'];
  const previousManifest =
    previousStoredSettings &&
    typeof previousStoredSettings === 'object' &&
    !Array.isArray(previousStoredSettings)
      ? parseContextMenuLayoutChunkManifest(
          (previousStoredSettings as Record<string, unknown>)['contextMenuLayoutChunks']
        )
      : null;
  const settingsWrite =
    syncWrites['sniptale_settings'] === undefined
      ? null
      : await prepareContextMenuSettingsSyncWrite(
          syncWrites['sniptale_settings'] as NormalizedSettings,
          previousManifest,
          previousManifest ? parseContextMenuTree(currentSettings.contextMenu.layout) : null
        );
  if (settingsWrite) {
    syncWrites['sniptale_settings'] = settingsWrite.settingsValue;
    Object.assign(syncWrites, settingsWrite.chunkValues);
  }
  const importedProviders = readImportedProviders(args.domains);
  const providerPlan = importedProviders
    ? await prepareAIProviderTransferMutation({
        importedProviders,
        ...(args.admissionPermit ? { admissionPermit: args.admissionPermit } : {}),
        ...(args.permit === undefined ? {} : { permit: args.permit }),
      })
    : null;
  assertStorageBudget(syncWrites, localWrites);
  const effectData = args.domains['styles.video-effects'];
  const effectPlan = effectData
    ? await prepareEffectSettingsMutation(effectData.data, args.permit)
    : null;
  let effectsCommitted = false;

  let syncAttempted = false;
  let providerCommitted = false;
  let localAttempted = false;
  try {
    if (Object.keys(syncWrites).length > 0) {
      syncAttempted = true;
      await browserStorage.sync.set(syncWrites, args.permit);
    }
    if (providerPlan) {
      await providerPlan.commit();
      providerCommitted = true;
    }
    if (Object.keys(localWrites).length > 0) {
      localAttempted = true;
      await browserStorage.local.set(localWrites, args.permit);
    }
    if (effectPlan) {
      effectsCommitted = true;
      await effectPlan.commit();
    }
    args.summary.clearedAiSecretBindings.push(...(providerPlan?.clearedProviderIds ?? []));
    args.summary.missingAiSecretBindings.push(...(providerPlan?.missingProviderIds ?? []));
  } catch (error) {
    let rollbackFailed = error instanceof AIProviderTransferRollbackError;
    const compensate = async (operation: () => Promise<void>) => {
      try {
        await operation();
      } catch {
        rollbackFailed = true;
      }
    };
    if (effectsCommitted && effectPlan) await compensate(() => effectPlan.rollback());
    if (localAttempted)
      await compensate(() => restoreArea('local', beforeLocal, LOCAL_KEYS, args.permit));
    if (providerCommitted && providerPlan) await compensate(() => providerPlan.rollback());
    if (syncAttempted)
      await compensate(() =>
        restoreArea(
          'sync',
          beforeSync,
          [...SYNC_KEYS, ...(settingsWrite?.newChunkKeys ?? [])],
          args.permit
        )
      );
    if (rollbackFailed) throw new SettingsTransferRollbackError('Settings import rollback failed');
    throw error;
  }
  if (settingsWrite?.retiredChunkKeys.length)
    await browserStorage.sync
      .remove(settingsWrite.retiredChunkKeys, args.permit)
      .catch(() => undefined);
}

function buildWrites(args: {
  currentSettings: NormalizedSettings;
  currentVideo: Awaited<ReturnType<typeof loadVideoSettings>>;
  domains: Record<string, SettingsTransferDomainPayload>;
}) {
  const syncWrites: Record<string, unknown> = {};
  const localWrites: Record<string, unknown> = {};
  const nextSettings = structuredClone(args.currentSettings);
  const nextVideo = structuredClone(args.currentVideo);
  const data = (id: string) => asRecord(args.domains[id]?.data);
  const context: WriteBuildContext = {
    ...args,
    syncWrites,
    localWrites,
    nextSettings,
    nextVideo,
    data,
  };

  applySettingsWrites(context);
  applyVideoWrites(context);
  applyStyleWrites(context);
  applyAiWrites(context);
  return { syncWrites, localWrites };
}

type WriteBuildContext = {
  currentSettings: NormalizedSettings;
  currentVideo: Awaited<ReturnType<typeof loadVideoSettings>>;
  domains: Record<string, SettingsTransferDomainPayload>;
  syncWrites: Record<string, unknown>;
  localWrites: Record<string, unknown>;
  nextSettings: NormalizedSettings;
  nextVideo: Awaited<ReturnType<typeof loadVideoSettings>>;
  data: (id: string) => Record<string, unknown> | null;
};

function applySettingsWrites(context: WriteBuildContext): void {
  const { data, localWrites, nextSettings, syncWrites } = context;

  const preferences = data('interface.preferences');
  if (preferences) {
    if (preferences['theme'] !== undefined)
      localWrites['sniptale-theme-preference'] = preferences['theme'];
    if (preferences['locale'] !== undefined)
      localWrites['sniptale-locale-preference'] = preferences['locale'];
    if (preferences['popupStartup'] !== undefined)
      localWrites['sniptale_popup_startup'] = preferences['popupStartup'];
    if (preferences['interaction'] !== undefined) {
      const interaction = parseInteractionPreferences(preferences['interaction']);
      if (!interaction) throw new Error('Invalid interaction transfer preferences');
      nextSettings.interaction = interaction;
    }
    if (preferences['pageLaunch'] !== undefined) {
      const pageLaunch = parsePageLaunchPreferences(preferences['pageLaunch']);
      if (!pageLaunch) throw new Error('Invalid page-launch transfer preferences');
      nextSettings.pageLaunch = pageLaunch;
    }
    if (preferences['contextMenu'] !== undefined)
      nextSettings.contextMenu = preferences['contextMenu'] as NormalizedSettings['contextMenu'];
  }
  const quickActions = data('capture.quick-actions');
  if (quickActions?.['items'] !== undefined)
    localWrites['sniptale_quick_actions'] = quickActions['items'];
  const viewports = data('capture.viewport-presets');
  if (viewports?.['items'] !== undefined)
    nextSettings.viewportPresets = viewports['items'] as NormalizedSettings['viewportPresets'];
  if (viewports?.['defaultId'] !== undefined)
    nextSettings.defaultViewportPresetId = viewports['defaultId'] as string | null;
  const image = data('capture.image');
  if (image?.['format'] !== undefined)
    nextSettings.imageFormat = image['format'] as NormalizedSettings['imageFormat'];
  if (image?.['quality'] !== undefined) nextSettings.imageQuality = image['quality'] as number;
  if (image?.['fullPageQuality'] !== undefined) {
    nextSettings.fullPageQuality = image[
      'fullPageQuality'
    ] as NormalizedSettings['fullPageQuality'];
  }
  if (image) {
    const captureDefaults = parseStoredSettings({
      fullPageImage: image['fullPageImage'],
      fullPageCapture: image['fullPageCapture'],
    });
    if (captureDefaults.hasInvalidRoot || captureDefaults.invalidFieldCount > 0)
      throw new Error('Imported screenshot defaults are invalid');
    if (captureDefaults.value.fullPageImage)
      nextSettings.fullPageImage = captureDefaults.value.fullPageImage;
    if (captureDefaults.value.fullPageCapture)
      nextSettings.fullPageCapture = captureDefaults.value.fullPageCapture;
  }
  const pages = data('capture.pages');
  if (pages?.['timing'] !== undefined) {
    const timing = parsePagePackageCaptureTimingPolicy(pages['timing']);
    if (!timing) throw new Error('Imported page capture timing settings are invalid');
    nextSettings.pagePackageCaptureTiming = timing;
  }
  if (pages?.['resourceLimits'] !== undefined) {
    const resourceLimits = parseExportResourceLimits(pages['resourceLimits']);
    if (!resourceLimits) throw new Error('Imported export resource limits are invalid');
    nextSettings.exportResourceLimits = resourceLimits;
  }
  const afterCapture = data('capture.after-capture');
  if (afterCapture?.['action'] !== undefined)
    nextSettings.captureAction = afterCapture['action'] as NormalizedSettings['captureAction'];
  const saving = data('capture.saving');
  if (saving) {
    if (saving['filenameRules'] !== undefined) {
      const rules = parseFilenameRules(saving['filenameRules']);
      if (!rules) throw new Error('Imported filename rules are invalid');
      nextSettings.filenameRules = rules;
    }
    if (saving['templates'] !== undefined)
      nextSettings.presets = saving['templates'] as NonNullable<NormalizedSettings['presets']>;
    for (const key of [
      'defaultImagePresetId',
      'defaultVideoPresetId',
      'defaultExportPresetId',
    ] as const) {
      if (saving[key] !== undefined) nextSettings[key] = saving[key] as string | null;
    }
  }
  const retention = data('capture.retention');
  if (retention?.['policy'] !== undefined)
    nextSettings.localStoragePolicy = retention[
      'policy'
    ] as NormalizedSettings['localStoragePolicy'];
  const voice = data('system.voice');
  if (voice) {
    nextSettings.voiceInput = {
      ...nextSettings.voiceInput,
      language: (voice['language'] ?? nextSettings.voiceInput?.language ?? 'ru-RU') as NonNullable<
        NormalizedSettings['voiceInput']
      >['language'],
      mode: (voice['mode'] ?? nextSettings.voiceInput?.mode ?? 'local-first') as NonNullable<
        NormalizedSettings['voiceInput']
      >['mode'],
      microphoneDeviceId: nextSettings.voiceInput?.microphoneDeviceId ?? null,
    };
  }
  if (preferences || viewports || image || pages || afterCapture || saving || retention || voice)
    syncWrites['sniptale_settings'] = nextSettings;
}

function applyVideoWrites(context: WriteBuildContext): void {
  const { data, localWrites, nextVideo } = context;
  const video = data('capture.video');
  if (video) {
    if (video['profiles'] !== undefined)
      nextVideo.qualityProfiles = video['profiles'] as typeof nextVideo.qualityProfiles;
    if (video['qualityProfileId'] !== undefined)
      nextVideo.qualityProfileId = video['qualityProfileId'] as string | null;
    if (video['outputProfile'] !== undefined)
      nextVideo.outputProfile = video['outputProfile'] as typeof nextVideo.outputProfile;
  }
  if (video) localWrites['sniptale_video_settings'] = nextVideo;
}

function applyStyleWrites(context: WriteBuildContext): void {
  const { data, localWrites, syncWrites } = context;
  const borders = data('styles.borders');
  if (borders) {
    const parsed = parseStoredHighlighterSettings(borders);
    if (parsed.hasInvalidRoot || parsed.invalidFieldCount > 0)
      throw new TypeError('Invalid border catalog transfer state');
    syncWrites['sniptale_highlighter_settings'] = serializeHighlighterSettings(
      resolveLoadedHighlighterSettings(
        parsed.value.borderPresets,
        parsed.value.defaultBorderPresetId,
        parsed.value
      )
    );
  }
  const callouts = data('styles.callouts');
  if (callouts)
    syncWrites['sniptale_callout_presets'] = serializeCalloutPresetCatalog(
      requireCalloutCatalog(callouts)
    );
  const numbering = data('styles.numbering');
  if (numbering)
    syncWrites['sniptale_step_badge_presets'] = serializeStepBadgePresetCatalog(
      requireStepBadgeCatalog(numbering)
    );
  assign(syncWrites, 'sniptale_annotation_template_tags', data('styles.tags'));
  assign(localWrites, 'sniptale_editor_presets', data('styles.tool-presets'));
  const palette = data('styles.palettes');
  if (palette) {
    const slots = asRecord(palette['slots']) ?? {};
    const colors = Array.from({ length: 10 }, (_, index) => slots[`slot-${index}`]);
    if (colors.some((color) => typeof color !== 'string')) {
      throw new TypeError('Invalid drawing palette transfer state');
    }
    const parsed = parseDrawingPaletteState({
      schemaVersion: 1,
      colors,
      ...(palette['names'] === undefined ? {} : { names: palette['names'] }),
    });
    if (parsed.unsafeForWrite) throw new TypeError('Invalid drawing palette transfer state');
    localWrites['sniptale_drawing_palette'] = parsed.state;
  }
  assign(syncWrites, 'sniptale_gradient_presets', data('styles.gradients'));
  const surfaces = data('styles.surfaces');
  if (surfaces)
    syncWrites['sniptale_surface_style_presets'] = serializeSurfaceStylePresetCatalog(
      requireSurfaceStyleCatalog(surfaces)
    );
}

function applyAiWrites(context: WriteBuildContext): void {
  const { data, localWrites } = context;
  const templates = data('ai.prompt-templates');
  if (templates) {
    assign(localWrites, 'sniptale_prompt_templates', templates['items']);
    assign(localWrites, 'sniptale_template_order', templates['order']);
  }
  const models = data('ai.models');
  if (models) {
    if (Array.isArray(models['items'])) {
      localWrites['sniptale_ai_models'] = models['items'].map(parseSettingsTransferModelMetadata);
    }
  }
  const chromeAi = data('ai.chrome');
  if (chromeAi) assign(localWrites, 'sniptale_ai_chrome_enabled', chromeAi['enabled']);
  const prompts = data('ai.prompts');
  if (prompts) {
    assign(localWrites, 'sniptale_ai_global_prompt', prompts['global']);
    assign(localWrites, 'sniptale_ai_scenario_editor_prompt', prompts['scenario']);
    assign(localWrites, 'sniptale_ai_audio_transcription_prompt', prompts['recognition']);
    assign(localWrites, 'sniptale_ai_voice_input_correction_prompt', prompts['voiceCorrection']);
  }
}

function readImportedProviders(
  domains: Record<string, SettingsTransferDomainPayload>
): AIProvider[] | null {
  const providers = asRecord(domains['ai.providers']?.data);
  if (!providers || !Array.isArray(providers['items'])) return null;
  return providers['items'].map((value) => toImportedProvider(asRecord(value)!));
}

function toImportedProvider(imported: Record<string, unknown>): AIProvider {
  const management = imported['management'];
  const enabled = imported['enabled'];
  if (
    (management !== undefined && management !== 'automatic' && management !== 'manual') ||
    (enabled !== undefined && typeof enabled !== 'boolean')
  )
    throw new TypeError('Invalid settings transfer AI provider controls');
  return {
    id: imported['id'] as string,
    name: imported['name'] as string,
    connectionType: imported['connectionType'] as AIProvider['connectionType'],
    baseUrl: imported['baseUrl'] as string,
    createdAt: imported['createdAt'] as number,
    hasStoredApiKey: false,
    ...(management === undefined ? {} : { management }),
    ...(enabled === undefined ? {} : { enabled }),
  };
}

function assertStorageBudget(
  syncWrites: Record<string, unknown>,
  localWrites: Record<string, unknown>
) {
  const encoder = new TextEncoder();
  let syncTotal = 0;
  for (const [key, value] of Object.entries(syncWrites)) {
    const bytes = encoder.encode(`${key}${JSON.stringify(value)}`).byteLength;
    if (bytes > 8_192) throw new SettingsTransferQuotaError(`Sync item quota exceeded: ${key}`);
    syncTotal += bytes;
  }
  if (syncTotal > 102_400) throw new SettingsTransferQuotaError('Sync storage quota exceeded');
  if (encoder.encode(JSON.stringify(localWrites)).byteLength > 10 * 1024 * 1024)
    throw new SettingsTransferQuotaError('Local storage quota exceeded');
}

async function restoreArea(
  area: 'local' | 'sync',
  before: Record<string, unknown>,
  keys: readonly string[],
  permit?: PersistenceMutationPermit
) {
  if (!(await restoreSelectedStorageKeys(browserStorage[area], keys, before, permit)))
    throw new SettingsTransferRollbackError('Settings import rollback verification failed');
}

function assign(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined && value !== null) target[key] = value;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requireCalloutCatalog(value: unknown): CalloutPresetCatalog {
  if (!isCatalogRecord(value)) throw new TypeError('Invalid callout catalog transfer state');
  return value;
}

function requireStepBadgeCatalog(value: unknown): StepBadgePresetCatalog {
  if (!isCatalogRecord(value)) throw new TypeError('Invalid numbering catalog transfer state');
  return value;
}

function requireSurfaceStyleCatalog(value: unknown): SurfaceStylePresetCatalog {
  if (
    !isCatalogRecord(value) ||
    !Array.isArray(value.favoriteIds) ||
    typeof value.catalogRevision !== 'number' ||
    typeof value.systemCatalogRevision !== 'number' ||
    typeof value.unsafeForWrite !== 'boolean'
  )
    throw new TypeError('Invalid surface catalog transfer state');
  return value;
}

function isCatalogRecord(
  value: unknown
): value is CalloutPresetCatalog & StepBadgePresetCatalog & SurfaceStylePresetCatalog {
  const record = asRecord(value);
  return Boolean(
    record && Array.isArray(record['presets']) && typeof record['defaultPresetId'] === 'string'
  );
}
