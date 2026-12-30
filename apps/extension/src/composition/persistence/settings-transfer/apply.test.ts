import { defaultInterfacePalette } from '../../../contracts/settings/interface-palette';
import { createPaletteRecord, INTERFACE_PALETTE_KEY } from '../interface-palette';
import { runWithExclusivePersistenceMutationPermit } from '../infrastructure/mutation-barrier';
import { SecretProtectionAdmissionPermit } from '../secret-protection/model';
import { createContextMenuLayout } from '../../../contracts/settings/context-menu-layout';
import { parseSettingsTransferDomains } from '../../../workflows/settings-transfer/domain-parser';
import { createDefaultHighlighterSettings } from '../../../features/highlighter/style/defaults';
import { serializeHighlighterSettings } from '../highlighter/mutation-write';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VIDEO_SETTINGS } from '@sniptale/runtime-contracts/video/types/defaults';
import type { NormalizedSettings } from '../../../contracts/settings';
import type { SettingsTransferDomainPayload } from '../../../contracts/settings-transfer';
import { cloneSettingsTransferJsonValue } from '../../../contracts/settings-transfer';
import { emptySummary } from '../../../workflows/settings-transfer/planner';
import { resolveStoredCalloutPresetCatalog } from '../callout-presets/migration';
import { resolveStoredStepBadgePresetCatalog } from '../step-badge-presets/migration';
import { createSurfaceStylePresetCatalog } from '../surface-style-presets/catalog';

const mocks = vi.hoisted(() => ({
  localGet: vi.fn(),
  localRemove: vi.fn(),
  localSet: vi.fn(),
  syncGet: vi.fn(),
  syncRemove: vi.fn(),
  syncSet: vi.fn(),
  loadSettings: vi.fn(),
  loadVideoSettings: vi.fn(),
}));

vi.mock('../infrastructure/browser-storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/browser-storage')>()),
  browserStorage: {
    local: { get: mocks.localGet, remove: mocks.localRemove, set: mocks.localSet },
    sync: { get: mocks.syncGet, remove: mocks.syncRemove, set: mocks.syncSet },
  },
}));
vi.mock('../settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../settings')>()),
  loadSettings: mocks.loadSettings,
}));
vi.mock('../capture-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../capture-settings')>()),
  loadVideoSettings: mocks.loadVideoSettings,
}));

import { applySettingsTransferDomains, SettingsTransferRollbackError } from './apply';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadSettings.mockResolvedValue(settingsFixture());
  mocks.loadVideoSettings.mockResolvedValue(structuredClone(DEFAULT_VIDEO_SETTINGS));
  mocks.syncGet.mockResolvedValue({ sniptale_settings: { imageFormat: 'png' } });
  mocks.localGet.mockResolvedValue({});
  mocks.syncSet.mockResolvedValue(undefined);
  mocks.syncRemove.mockResolvedValue(undefined);
  mocks.localRemove.mockResolvedValue(undefined);
  mocks.localSet.mockResolvedValue(undefined);
});

function paletteImport() {
  const palettes = defaultInterfacePalette();
  palettes.dark.selected = 'nature';
  return {
    domains: {
      'interface.preferences': {
        schemaVersion: 1,
        data: cloneSettingsTransferJsonValue({ palettes }),
      },
    },
    summary: emptySummary(),
  };
}

it('restores a fresh local palette generation and rejects metadata before writing', async () => {
  const stored = createPaletteRecord(defaultInterfacePalette());
  mocks.localGet.mockResolvedValue({ [INTERFACE_PALETTE_KEY]: stored });
  await applySettingsTransferDomains(paletteImport());
  const write = mocks.localSet.mock.calls[0]![0];
  expect(Object.keys(write)).toEqual([INTERFACE_PALETTE_KEY]);
  expect(write[INTERFACE_PALETTE_KEY]).toMatchObject({
    generation: expect.any(String),
    revision: 0,
    palettes: { dark: { selected: 'nature' } },
  });
  expect(write[INTERFACE_PALETTE_KEY].generation).not.toBe(stored.generation);
  const invalid = paletteImport();
  invalid.domains['interface.preferences'].data = cloneSettingsTransferJsonValue({
    palettes: stored,
  });
  await expect(applySettingsTransferDomains(invalid)).rejects.toThrow('Invalid interface palettes');
  expect(mocks.localSet).toHaveBeenCalledTimes(1);
});

it('checks acceptance only for effective replacement before any settings publication', async () => {
  const acceptedPalettes = defaultInterfacePalette();
  acceptedPalettes.light.overrides.warm = { secondary: '#737373' };
  const request = paletteImport();
  request.domains['interface.preferences'].data = cloneSettingsTransferJsonValue({
    theme: 'dark',
    palettes: acceptedPalettes,
  });
  const input = {
    ...request,
    domains: {
      ...request.domains,
      'capture.image': { schemaVersion: 1, data: { format: 'jpeg' } },
    },
  };
  await expect(applySettingsTransferDomains({ ...input, acceptedPalettes })).rejects.toThrow(
    'Unconfirmed palette replacement'
  );
  await expect(
    applySettingsTransferDomains({ ...paletteImport(), acceptedPalettes })
  ).rejects.toThrow('Unexpected palette acceptance');
  await SecretProtectionAdmissionPermit.run((admissionPermit) =>
    runWithExclusivePersistenceMutationPermit(async (permit) => {
      const admitted = { ...input, permit, admissionPermit };
      await expect(
        applySettingsTransferDomains({ ...input, permit, acceptedPalettes })
      ).rejects.toThrow('Unconfirmed palette replacement');
      await expect(applySettingsTransferDomains(admitted)).rejects.toThrow(
        'Unconfirmed palette replacement'
      );
      await expect(
        applySettingsTransferDomains({ ...admitted, acceptedPalettes: defaultInterfacePalette() })
      ).rejects.toThrow('Unconfirmed palette replacement');
      expect(mocks.syncSet).not.toHaveBeenCalled();
      expect(mocks.localSet).not.toHaveBeenCalled();
      await applySettingsTransferDomains({ ...admitted, acceptedPalettes });
      expect(mocks.localSet).toHaveBeenCalledExactlyOnceWith(
        {
          [INTERFACE_PALETTE_KEY]: {
            generation: expect.any(String),
            revision: 0,
            palettes: acceptedPalettes,
          },
          'sniptale-theme-preference': 'dark',
        },
        permit
      );
    })
  );
  expect(mocks.syncSet).toHaveBeenCalledTimes(1);
});

it.each([true, false])('palette rollback with existing profile %s', async (existing) => {
  const before = existing
    ? { [INTERFACE_PALETTE_KEY]: createPaletteRecord(defaultInterfacePalette()) }
    : {};
  const data: Record<string, unknown> = { ...before };
  mocks.localGet.mockImplementation(async () => ({ ...data }));
  mocks.localSet.mockImplementationOnce(async (values: Record<string, unknown>) => {
    Object.assign(data, values);
    throw new Error('partial write');
  });
  mocks.localSet.mockImplementation(async (values: Record<string, unknown>) => {
    Object.assign(data, values);
  });
  mocks.localRemove.mockImplementation(async (keys: string[]) => {
    for (const key of keys) delete data[key];
  });
  await expect(applySettingsTransferDomains(paletteImport())).rejects.toThrow('partial write');
  expect(data).toEqual(before);
  expect(mocks.localGet).toHaveBeenCalledWith(expect.arrayContaining([INTERFACE_PALETTE_KEY]));
});

it('reports failed palette rollback when the new key cannot be removed', async () => {
  mocks.localSet.mockRejectedValueOnce(new Error('lost reply'));
  mocks.localRemove.mockRejectedValueOnce(new Error('remove'));
  await expect(applySettingsTransferDomains(paletteImport())).rejects.toThrow(
    SettingsTransferRollbackError
  );
});

describe('settings transfer AI owner transaction', () => {
  it('stores restored system borders using the canonical compact sync format', async () => {
    const settings = createDefaultHighlighterSettings();
    await applySettingsTransferDomains({
      domains: {
        'styles.borders': { schemaVersion: 1, data: cloneSettingsTransferJsonValue(settings) },
      },
      summary: emptySummary(),
    });
    expect(mocks.syncSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sniptale_highlighter_settings: serializeHighlighterSettings(settings),
      }),
      undefined
    );
  });
  it('applies transferable settings while preserving local consent and matching AI secrets', async () => {
    const summary = emptySummary();
    mocks.localGet.mockResolvedValue({
      sniptale_ai_providers: [
        {
          id: 'provider-a',
          incarnation: 'current-local-incarnation',
          name: 'Provider',
          connectionType: 'openai-compatible',
          baseUrl: 'https://private.example',
          hasStoredApiKey: true,
          createdAt: 1,
        },
      ],
      sniptale_ai_provider_secrets: {
        'provider-a': {
          version: 1,
          algorithm: 'AES-GCM',
          iv: 'iv',
          ciphertext: 'ciphertext',
        },
      },
    });
    await applySettingsTransferDomains({
      domains: allDomainFixtures(),
      summary,
    });

    expect(mocks.syncSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sniptale_settings: expect.objectContaining({
          imageFormat: 'webp',
          authenticatedSnapshotAssetsEnabled: false,
          anonymousCrossOriginSnapshotAssetsEnabled: false,
          exportResourceLimits: { maxFileCount: 50, maxFileSizeMiB: 20, maxTotalSizeMiB: 100 },
          pagePackageCaptureTiming: { loadTimeoutMs: 60_000, settleDelayMs: 3_000 },
          voiceInput: expect.objectContaining({ microphoneDeviceId: null }),
        }),
        sniptale_callout_presets: expect.any(Object),
        sniptale_step_badge_presets: expect.any(Object),
        sniptale_surface_style_presets: expect.any(Object),
      }),
      undefined
    );
    expect(mocks.localSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sniptale_ai_provider_secrets: {
          'provider-a': expect.objectContaining({ version: 1, algorithm: 'AES-GCM' }),
        },
        sniptale_ai_providers: [expect.objectContaining({ id: 'provider-a' })],
      }),
      undefined
    );
    expect(mocks.localSet).toHaveBeenCalledWith(
      expect.objectContaining({
        'sniptale-theme-preference': 'dark',
        sniptale_video_settings: expect.any(Object),
      }),
      undefined
    );
    expect(summary.clearedAiSecretBindings).toEqual([]);
    expect(summary.missingAiSecretBindings).toEqual([]);
  });

  it('clears secrets whose provider binding changed and reports missing bindings', async () => {
    const summary = emptySummary();
    mocks.localGet.mockResolvedValue({
      sniptale_ai_providers: [
        {
          id: 'provider-a',
          name: 'Provider',
          connectionType: 'openai-compatible',
          baseUrl: 'https://old.example',
          hasStoredApiKey: true,
          createdAt: 1,
        },
        {
          id: 'removed',
          name: 'Removed',
          connectionType: 'openai-compatible',
          baseUrl: 'https://removed.example',
          hasStoredApiKey: true,
          createdAt: 2,
        },
      ],
      sniptale_ai_provider_secrets: { 'provider-a': 'secret-a', removed: 'secret-b' },
    });
    await applySettingsTransferDomains({
      domains: {
        'ai.providers': {
          schemaVersion: 1,
          data: {
            items: [
              {
                id: 'provider-a',
                name: 'Provider',
                connectionType: 'openai-compatible',
                baseUrl: 'https://new.example',
                createdAt: 1,
                authorization: 'canary-secret',
              },
            ],
          },
        },
        'ai.models': {
          schemaVersion: 1,
          data: {
            items: [
              {
                id: 'model-a',
                providerId: 'provider-a',
                modelCode: 'model-code',
                displayName: 'Model',
              },
            ],
          },
        },
      },
      summary,
    });
    expect(summary.clearedAiSecretBindings).toEqual(['provider-a', 'removed']);
    expect(summary.missingAiSecretBindings).toEqual(['provider-a']);
    expect(mocks.localSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sniptale_ai_provider_secrets: {},
        sniptale_ai_providers: [expect.not.objectContaining({ authorization: 'canary-secret' })],
      }),
      undefined
    );
    expect(mocks.localSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sniptale_ai_models: [expect.not.objectContaining({ authorization: 'canary-secret' })],
      }),
      undefined
    );
  });

  it('rejects undeclared AI model metadata before storage writes', async () => {
    await expect(
      applySettingsTransferDomains({
        domains: {
          'ai.models': {
            schemaVersion: 1,
            data: {
              items: [
                {
                  id: 'model-a',
                  providerId: 'provider-a',
                  modelCode: 'model-code',
                  displayName: 'Model',
                  authorization: 'canary-secret',
                },
              ],
            },
          },
        },
        summary: emptySummary(),
      })
    ).rejects.toThrow('Invalid settings transfer AI model metadata');
    expect(mocks.localSet).not.toHaveBeenCalled();
  });
});

describe('settings transfer storage transaction', () => {
  it('restores local keys after a rejected write partially applies them', async () => {
    const stored: Record<string, unknown> = { 'sniptale-theme-preference': 'dark' };
    mocks.localGet.mockImplementation(async (keys: string[]) =>
      Object.fromEntries(keys.filter((key) => key in stored).map((key) => [key, stored[key]]))
    );
    mocks.localSet.mockImplementationOnce(async (values: Record<string, unknown>) => {
      Object.assign(stored, values);
      throw new Error('partially applied local write');
    });
    mocks.localSet.mockImplementation(async (values: Record<string, unknown>) => {
      Object.assign(stored, values);
    });
    mocks.localRemove.mockImplementation(async (keys: string[]) => {
      for (const key of keys) delete stored[key];
    });
    await expect(
      applySettingsTransferDomains({
        domains: {
          'interface.preferences': { schemaVersion: 1, data: { theme: 'light', locale: 'en' } },
        },
        summary: emptySummary(),
      })
    ).rejects.toThrow('partially applied local write');
    expect(stored).toEqual({ 'sniptale-theme-preference': 'dark' });
  });
  it('reports an unverified local rollback after a rejected partial write', async () => {
    const stored: Record<string, unknown> = { 'sniptale-theme-preference': 'dark' };
    mocks.localGet.mockImplementation(async (keys: string[]) =>
      Object.fromEntries(keys.filter((key) => key in stored).map((key) => [key, stored[key]]))
    );
    mocks.localSet.mockImplementationOnce(async (values: Record<string, unknown>) => {
      Object.assign(stored, values);
      throw new Error('partially applied local write');
    });
    mocks.localSet.mockImplementation(async () => {
      throw new Error('local rollback failed');
    });
    await expect(
      applySettingsTransferDomains({
        domains: {
          'interface.preferences': { schemaVersion: 1, data: { theme: 'light', locale: 'en' } },
        },
        summary: emptySummary(),
      })
    ).rejects.toBeInstanceOf(SettingsTransferRollbackError);
  });
  it('performs no writes for an empty domain selection', async () => {
    await applySettingsTransferDomains({ domains: {}, summary: emptySummary() });
    expect(mocks.syncSet).not.toHaveBeenCalled();
    expect(mocks.localSet).not.toHaveBeenCalled();
  });

  it('applies the parsed full-page quality policy through the canonical settings payload', async () => {
    await applySettingsTransferDomains({
      domains: {
        'capture.image': {
          schemaVersion: 1,
          data: {
            fullPageQuality: {
              maxFileSizeMiB: 72,
              maxMegapixels: 70,
              minScalePercent: 40,
              profile: 'custom',
            },
          },
        },
      },
      summary: emptySummary(),
    });

    expect(mocks.syncSet).toHaveBeenCalledWith(
      {
        sniptale_settings: expect.objectContaining({
          fullPageQuality: {
            maxFileSizeMiB: 72,
            maxMegapixels: 70,
            minScalePercent: 40,
            profile: 'custom',
          },
        }),
      },
      undefined
    );
  });

  it('rejects an oversized sync item before any write', async () => {
    await expect(
      applySettingsTransferDomains({
        domains: {
          'styles.tags': { schemaVersion: 1, data: { tags: ['x'.repeat(9_000)] } },
        },
        summary: emptySummary(),
      })
    ).rejects.toThrow('Sync item quota exceeded');
    expect(mocks.syncSet).not.toHaveBeenCalled();
  });

  it.each([
    ['styles.callouts', 'Invalid callout catalog transfer state'],
    ['styles.numbering', 'Invalid numbering catalog transfer state'],
    ['styles.surfaces', 'Invalid surface catalog transfer state'],
  ])('rejects a malformed %s owner payload', async (domainId, error) => {
    await expect(
      applySettingsTransferDomains({
        domains: { [domainId]: { schemaVersion: 1, data: {} } },
        summary: emptySummary(),
      })
    ).rejects.toThrow(error);
  });
});

describe('settings transfer rollback across storage owners', () => {
  it('restores a completed sync write when the local area fails', async () => {
    mocks.localSet.mockRejectedValueOnce(new Error('local write failed'));
    await expect(
      applySettingsTransferDomains({
        domains: {
          'capture.image': {
            schemaVersion: 1,
            data: { format: 'webp', quality: 80 },
          },
          'capture.quick-actions': {
            schemaVersion: 1,
            data: { items: [{ id: 'quick-a' }] },
          },
        },
        summary: emptySummary(),
      })
    ).rejects.toThrow('local write failed');
    expect(mocks.syncSet).toHaveBeenNthCalledWith(
      2,
      {
        sniptale_settings: { imageFormat: 'png' },
      },
      undefined
    );
  });

  it('compensates the canonical AI owner when a later local write fails', async () => {
    const providers = [
      {
        id: 'provider-a',
        name: 'Provider',
        connectionType: 'openai-compatible',
        baseUrl: 'https://old.example',
        hasStoredApiKey: false,
        createdAt: 1,
      },
    ];
    mocks.localGet.mockImplementation(async (keys: string[]) =>
      keys.includes('sniptale_ai_providers') ? { sniptale_ai_providers: providers } : {}
    );
    mocks.localSet
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('local write failed'))
      .mockResolvedValueOnce(undefined);
    await expect(
      applySettingsTransferDomains({
        domains: {
          'ai.providers': {
            schemaVersion: 1,
            data: {
              items: [
                {
                  id: 'provider-a',
                  name: 'Provider',
                  connectionType: 'openai-compatible',
                  baseUrl: 'https://new.example',
                  createdAt: 1,
                },
              ],
            },
          },
          'capture.quick-actions': {
            schemaVersion: 1,
            data: { items: [{ id: 'quick-a' }] },
          },
        },
        summary: emptySummary(),
      })
    ).rejects.toThrow('local write failed');
    expect(mocks.localSet).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ sniptale_ai_providers: expect.any(Array) }),
      undefined
    );
  });

  it('surfaces an unverified rollback as a blocking failure', async () => {
    mocks.localSet.mockRejectedValueOnce(new Error('local write failed'));
    mocks.syncSet
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('rollback failed'));
    await expect(
      applySettingsTransferDomains({
        domains: {
          'capture.image': {
            schemaVersion: 1,
            data: { format: 'webp', quality: 80 },
          },
          'capture.quick-actions': {
            schemaVersion: 1,
            data: { items: [{ id: 'quick-a' }] },
          },
        },
        summary: emptySummary(),
      })
    ).rejects.toBeInstanceOf(SettingsTransferRollbackError);
  });

  it('continues reverse compensation after the AI owner rollback fails', async () => {
    mocks.localGet.mockResolvedValue({
      sniptale_ai_providers: [
        {
          id: 'provider-a',
          name: 'Provider',
          connectionType: 'openai-compatible',
          baseUrl: 'https://old.example',
          hasStoredApiKey: false,
          createdAt: 1,
        },
      ],
    });
    mocks.localSet
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('local write failed'))
      .mockRejectedValueOnce(new Error('provider rollback failed'));

    await expect(
      applySettingsTransferDomains({
        domains: {
          'capture.image': {
            schemaVersion: 1,
            data: { format: 'webp', quality: 80 },
          },
          'ai.providers': {
            schemaVersion: 1,
            data: {
              items: [
                {
                  id: 'provider-a',
                  name: 'Provider',
                  connectionType: 'openai-compatible',
                  baseUrl: 'https://new.example',
                  createdAt: 1,
                },
              ],
            },
          },
          'capture.quick-actions': {
            schemaVersion: 1,
            data: { items: [{ id: 'quick-a' }] },
          },
        },
        summary: emptySummary(),
      })
    ).rejects.toBeInstanceOf(SettingsTransferRollbackError);
    expect(mocks.syncSet).toHaveBeenNthCalledWith(
      2,
      { sniptale_settings: { imageFormat: 'png' } },
      undefined
    );
  });
});

function allDomainFixtures(): Record<string, SettingsTransferDomainPayload> {
  const video = structuredClone(DEFAULT_VIDEO_SETTINGS);
  const domains = {
    'interface.preferences': {
      schemaVersion: 1,
      data: {
        theme: 'dark',
        locale: 'en',
        popupStartup: { page: 'capture' },
        contextMenu: settingsFixture().contextMenu,
      },
    },
    'capture.quick-actions': { schemaVersion: 1, data: { items: [{ id: 'quick-a' }] } },
    'capture.viewport-presets': {
      schemaVersion: 1,
      data: { items: [{ id: 'viewport-a', width: 1280, height: 720 }], defaultId: 'viewport-a' },
    },
    'capture.image': { schemaVersion: 1, data: { format: 'webp', quality: 80 } },
    'capture.pages': {
      schemaVersion: 1,
      data: {
        resourceLimits: { maxFileCount: 50, maxFileSizeMiB: 20, maxTotalSizeMiB: 100 },
        timing: { loadTimeoutMs: 60_000, settleDelayMs: 3_000 },
      },
    },
    'capture.after-capture': { schemaVersion: 1, data: { action: 'copy' } },
    'capture.saving': {
      schemaVersion: 1,
      data: {
        templates: [],
        defaultImagePresetId: null,
        defaultVideoPresetId: null,
        defaultExportPresetId: null,
      },
    },
    'capture.retention': {
      schemaVersion: 1,
      data: { policy: settingsFixture().localStoragePolicy },
    },
    'system.voice': { schemaVersion: 1, data: { language: 'en-US', mode: 'browser' } },
    'capture.video': {
      schemaVersion: 1,
      data: {
        profiles: video.qualityProfiles,
        qualityProfileId: video.qualityProfileId,
        outputProfile: video.outputProfile,
      },
    },
    'styles.borders': { schemaVersion: 1, data: { borderPresets: [] } },
    'styles.callouts': { schemaVersion: 1, data: resolveStoredCalloutPresetCatalog({}) },
    'styles.numbering': { schemaVersion: 1, data: resolveStoredStepBadgePresetCatalog({}) },
    'styles.tags': { schemaVersion: 1, data: { tags: [] } },
    'styles.tool-presets': { schemaVersion: 1, data: { step: { presets: [] } } },
    'styles.palettes': { schemaVersion: 1, data: { slots: paletteSlots() } },
    'styles.gradients': { schemaVersion: 1, data: { presets: [] } },
    'styles.surfaces': { schemaVersion: 1, data: createSurfaceStylePresetCatalog() },
    'ai.prompt-templates': { schemaVersion: 1, data: { items: [], order: [] } },
    'ai.models': { schemaVersion: 1, data: { items: [] } },
    'ai.chrome': { schemaVersion: 1, data: { enabled: true } },
    'ai.prompts': { schemaVersion: 1, data: { global: 'Global', scenario: 'Scenario' } },
    'ai.providers': {
      schemaVersion: 1,
      data: {
        items: [
          {
            id: 'provider-a',
            name: 'Provider',
            connectionType: 'openai-compatible',
            baseUrl: 'https://private.example',
            createdAt: 1,
          },
        ],
      },
    },
  };
  return Object.fromEntries(
    Object.entries(domains).map(([domainId, payload]) => [
      domainId,
      { schemaVersion: 1, data: cloneSettingsTransferJsonValue(payload.data) },
    ])
  );
}

function paletteSlots(): Record<string, string> {
  return Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`slot-${index}`, '#000000']));
}

function settingsFixture(): NormalizedSettings {
  return {
    interaction: { hand: true, details: false, keys: true },
    captureAction: 'download_default',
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
    localStoragePolicy: {
      cleanupEnabled: true,
      defaultDestination: 'temporary',
      draftRetentionDays: 7,
      videoDraftRetentionDays: 7,
    },
    saveCapturesToGallery: false,
    viewportPresets: [],
    defaultViewportPresetId: null,
    presets: [],
    defaultImagePresetId: null,
    defaultVideoPresetId: null,
    defaultExportPresetId: null,
    imageFormat: 'png',
    imageQuality: 100,
    fullPageQuality: {
      maxFileSizeMiB: 64,
      maxMegapixels: 64,
      minScalePercent: 50,
      profile: 'safe',
    },
    authenticatedSnapshotAssetsEnabled: false,
    anonymousCrossOriginSnapshotAssetsEnabled: false,
    externalSnapshotAssetRedirectsEnabled: true,
    externalSnapshotLinksEnabled: false,
    exportResourceLimits: { maxFileCount: 30, maxFileSizeMiB: 30, maxTotalSizeMiB: 150 },
    pagePackageCaptureTiming: { loadTimeoutMs: 30_000, settleDelayMs: 2_000 },
  };
}

it('applies the validated menu layout through the existing settings transfer transaction', async () => {
  const layout = createContextMenuLayout();
  const contextMenu = { ...settingsFixture().contextMenu, showVideo: false, layout };
  const domains = parseSettingsTransferDomains({
    'interface.preferences': { schemaVersion: 1, data: { contextMenu } },
  });
  await applySettingsTransferDomains({ domains, summary: emptySummary() });
  expect(mocks.syncSet).toHaveBeenCalledWith(
    expect.objectContaining({ sniptale_settings: expect.objectContaining({ contextMenu }) }),
    undefined
  );
});

it('imports a 100-command layout without exceeding sync item quota', async () => {
  const layout = {
    version: 2 as const,
    nodes: Array.from({ length: 100 }, (_, index) => ({
      type: 'command' as const,
      command: `sniptale.screenshots.quick-action.action-${index}`,
      enabled: true,
    })),
  };
  const contextMenu = { ...settingsFixture().contextMenu, layout };
  const domains = parseSettingsTransferDomains({
    'interface.preferences': { schemaVersion: 1, data: { contextMenu } },
  });
  mocks.syncSet.mockImplementation(async (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) {
      if (new TextEncoder().encode(key + JSON.stringify(value)).length > 8192)
        throw new Error('QUOTA_BYTES_PER_ITEM exceeded');
    }
  });
  await applySettingsTransferDomains({ domains, summary: emptySummary() });
  const saved = mocks.syncSet.mock.calls[0]?.[0] as Record<string, unknown>;
  expect(saved['sniptale_settings']).toMatchObject({
    contextMenuLayoutChunks: { version: 1, encoding: 'gzip' },
  });
  expect(Object.keys(saved).some((key) => key.startsWith('sniptale_context_menu_layout_'))).toBe(
    true
  );
});

it('reuses a saved large menu while importing an unrelated settings domain', async () => {
  const layout = {
    version: 2 as const,
    nodes: Array.from({ length: 100 }, (_, index) => ({
      type: 'command' as const,
      command: `sniptale.screenshots.quick-action.action-${index}`,
      enabled: true,
    })),
  };
  const manifest = { version: 1, encoding: 'gzip', id: crypto.randomUUID(), count: 1 };
  mocks.loadSettings.mockResolvedValue({
    ...settingsFixture(),
    contextMenu: { ...settingsFixture().contextMenu, layout },
  });
  mocks.syncGet.mockResolvedValue({
    sniptale_settings: {
      contextMenu: settingsFixture().contextMenu,
      contextMenuLayoutChunks: manifest,
    },
  });
  await applySettingsTransferDomains({
    domains: {
      'capture.image': { schemaVersion: 1, data: { format: 'webp' } },
    },
    summary: emptySummary(),
  });
  const saved = mocks.syncSet.mock.calls[0]?.[0] as Record<string, unknown>;
  expect(saved['sniptale_settings']).toMatchObject({ contextMenuLayoutChunks: manifest });
  expect(Object.keys(saved)).toEqual(['sniptale_settings']);
});

it('removes new menu chunks when a later import write fails', async () => {
  const layout = {
    version: 2 as const,
    nodes: Array.from({ length: 100 }, (_, index) => ({
      type: 'command' as const,
      command: `sniptale.screenshots.quick-action.action-${index}`,
      enabled: true,
    })),
  };
  const contextMenu = { ...settingsFixture().contextMenu, layout };
  mocks.localSet.mockRejectedValueOnce(new Error('local write failed'));
  await expect(
    applySettingsTransferDomains({
      domains: parseSettingsTransferDomains({
        'interface.preferences': {
          schemaVersion: 1,
          data: { contextMenu, locale: 'en' },
        },
      }),
      summary: emptySummary(),
    })
  ).rejects.toThrow('local write failed');
  const written = mocks.syncSet.mock.calls[0]?.[0] as Record<string, unknown>;
  const newKeys = Object.keys(written).filter((key) =>
    key.startsWith('sniptale_context_menu_layout_')
  );
  expect(newKeys.length).toBeGreaterThan(0);
  expect(mocks.syncRemove).toHaveBeenCalledWith(expect.arrayContaining(newKeys), undefined);
});

it('restores settings and removes new chunks after a partially applied sync write rejects', async () => {
  const layout = {
    version: 2 as const,
    nodes: Array.from({ length: 100 }, (_, index) => ({
      type: 'command' as const,
      command: `sniptale.screenshots.quick-action.action-${index}`,
      enabled: true,
    })),
  };
  mocks.syncSet.mockRejectedValueOnce(new Error('partial sync write'));
  await expect(
    applySettingsTransferDomains({
      domains: parseSettingsTransferDomains({
        'interface.preferences': {
          schemaVersion: 1,
          data: { contextMenu: { ...settingsFixture().contextMenu, layout } },
        },
      }),
      summary: emptySummary(),
    })
  ).rejects.toThrow('partial sync write');
  const attempted = mocks.syncSet.mock.calls[0]?.[0] as Record<string, unknown>;
  const newKeys = Object.keys(attempted).filter((key) =>
    key.startsWith('sniptale_context_menu_layout_')
  );
  expect(mocks.syncSet).toHaveBeenCalledWith(
    { sniptale_settings: { imageFormat: 'png' } },
    undefined
  );
  expect(mocks.syncRemove).toHaveBeenCalledWith(expect.arrayContaining(newKeys), undefined);
});

it('applies full-page defaults without changing regular image defaults', async () => {
  const fullPageImage = { imageFormat: 'webp', imageQuality: 68 };
  const fullPageCapture = {
    freezeMotion: false,
    preloadLazyContent: true,
    floatingElements: 'hide',
  };
  await applySettingsTransferDomains({
    domains: parseSettingsTransferDomains({
      'capture.image': { schemaVersion: 1, data: { fullPageImage, fullPageCapture } },
    }),
    summary: emptySummary(),
  });
  expect(mocks.syncSet).toHaveBeenCalledWith(
    { sniptale_settings: expect.objectContaining({ fullPageImage, fullPageCapture }) },
    undefined
  );
});

import {
  parseAudioPresetCatalog,
  restoreAudioPresetCatalog,
  AUDIO_PRESET_STORAGE_KEY,
} from '../audio-presets/catalog';
import { listBuiltInAudioPresets } from '../../../features/video/audio/effects/presets';
it(
  'applies audio preferences without replacing unchanged ' +
    'source incarnations and invalidates stale writers',
  async () => {
    const preset = listBuiltInAudioPresets()[0]!.preset;
    const current = restoreAudioPresetCatalog(parseAudioPresetCatalog(undefined)!, {
      presets: [{ id: 'a', name: preset.name, preset }],
      preferences: { defaultId: null, disabledIds: [] },
    })!;
    mocks.localGet.mockResolvedValue({ [AUDIO_PRESET_STORAGE_KEY]: current });
    await applySettingsTransferDomains({
      domains: {
        'styles.audio-effects': {
          schemaVersion: 1,
          data: { preferences: { defaultId: 'a', disabledIds: [] } },
        },
      },
      summary: emptySummary(),
    });
    const saved = mocks.localSet.mock.calls.at(-1)![0][AUDIO_PRESET_STORAGE_KEY];
    expect(parseAudioPresetCatalog(saved)).not.toBeNull();
    expect(saved.preferences).toEqual({ defaultId: 'a', disabledIds: [] });
    expect(saved.presets).toEqual(current.presets);
    expect(saved.generation).not.toBe(current.generation);
  }
);
it('refuses an invalid audio default before any local or sync writes', async () => {
  await expect(
    applySettingsTransferDomains({
      domains: {
        'styles.audio-effects': {
          schemaVersion: 1,
          data: { presets: [], preferences: { defaultId: 'missing', disabledIds: [] } },
        },
      },
      summary: emptySummary(),
    })
  ).rejects.toThrow('Audio preset references are invalid.');
  expect(mocks.localSet).not.toHaveBeenCalled();
  expect(mocks.syncSet).not.toHaveBeenCalled();
});
it('does not touch audio catalogue or tokens when another Settings domain is selected', async () => {
  await applySettingsTransferDomains({
    domains: { 'interface.preferences': { schemaVersion: 1, data: { theme: 'dark' } } },
    summary: emptySummary(),
  });
  expect(mocks.localSet.mock.calls[0]![0]).not.toHaveProperty(AUDIO_PRESET_STORAGE_KEY);
});

it(
  'restores audio values and tokens after a partially committed ' +
    'local write and accepts an explicit retry',
  async () => {
    const preset = listBuiltInAudioPresets()[0]!.preset;
    const current = restoreAudioPresetCatalog(parseAudioPresetCatalog(undefined)!, {
      presets: [{ id: 'a', name: preset.name, preset }],
      preferences: { defaultId: null, disabledIds: [] },
    })!;
    const stored: Record<string, unknown> = {
      [AUDIO_PRESET_STORAGE_KEY]: structuredClone(current),
    };
    mocks.localGet.mockImplementation(async (keys: string[]) =>
      Object.fromEntries(keys.filter((key) => key in stored).map((key) => [key, stored[key]]))
    );
    mocks.localSet.mockImplementation(async (values: Record<string, unknown>) => {
      Object.assign(stored, structuredClone(values));
    });
    mocks.localSet.mockImplementationOnce(async (values: Record<string, unknown>) => {
      Object.assign(stored, structuredClone(values));
      throw new Error('Partial audio write');
    });
    const domains = {
      'styles.audio-effects': {
        schemaVersion: 1,
        data: { preferences: { defaultId: 'a', disabledIds: [] } },
      },
    };
    await expect(
      applySettingsTransferDomains({ domains, summary: emptySummary() })
    ).rejects.toThrow('Partial audio write');
    expect(stored[AUDIO_PRESET_STORAGE_KEY]).toEqual(current);
    await applySettingsTransferDomains({ domains, summary: emptySummary() });
    const accepted = parseAudioPresetCatalog(stored[AUDIO_PRESET_STORAGE_KEY])!;
    expect(accepted.preferences.defaultId).toBe('a');
    expect(accepted.presets).toEqual(current.presets);
    expect(accepted.generation).not.toBe(current.generation);
  }
);
