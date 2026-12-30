import { beforeEach, expect, it, vi } from 'vitest';
import { createInspectorDisclosureStore } from '../inspector-disclosures/store';
import { isNativeAppTrusted, readNativeAppAutoConnectPause } from '../native-app-trust';

import { EXPECTED_STORES } from '../infrastructure/indexed-db/core.stores.ts';
import { AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY } from '../ai-settings/constants';
import { erasePersistentLocalExtensionData } from './cleanup';
import { runWithPersistenceMutationPermit } from '../infrastructure/mutation-barrier';

function createStorageArea() {
  return {
    get: vi.fn().mockResolvedValue({}),
    isAvailable: vi.fn(() => true),
    remove: vi.fn<(...args: [string | string[]]) => Promise<void>>().mockResolvedValue(undefined),
    set: vi.fn(),
  };
}

function createErasureDeps() {
  return {
    browserStorageAreas: {
      local: createStorageArea(),
      session: createStorageArea(),
      sync: createStorageArea(),
    },
    editorBootstrapRetention: {
      erase: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      verifyEmpty: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    },
    indexedDb: {
      countStores: vi.fn<(storeNames: readonly string[]) => Promise<number>>().mockResolvedValue(0),
      clearStores: vi.fn<(storeNames: readonly string[]) => Promise<void>>().mockResolvedValue(),
    },
    assetStorage: {
      countRoots: vi.fn<() => Promise<number>>().mockResolvedValue(0),
      erase: vi.fn<() => Promise<number>>().mockResolvedValue(0),
    },
    voiceInputHistory: {
      erase: vi.fn().mockResolvedValue(undefined),
      verifyEmpty: vi.fn().mockResolvedValue(true),
    },
    eventHistory: {
      erase: vi.fn().mockResolvedValue(undefined),
      verifyEmpty: vi.fn().mockResolvedValue(true),
    },
    videoPreviewCache: {
      erase: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      verifyEmpty: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    },
  };
}

let deps: ReturnType<typeof createErasureDeps>;

beforeEach(() => {
  deps = createErasureDeps();
});

it.each([true, false])(
  'reopens inspector preferences after erasure with preservation %s',
  async (preservePreferences) => {
    const values: Record<string, unknown> = {};
    const area = deps.browserStorageAreas.local;
    area.get.mockImplementation(async () => ({ ...values }));
    area.set.mockImplementation(async (items: Record<string, unknown>) => {
      Object.assign(values, items);
    });
    area.remove.mockImplementation(async (keys) => {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key];
    });
    const first = createInspectorDisclosureStore(area);
    const view = JSON.stringify(['gallery:inspector', 'show-all']);
    const group = JSON.stringify(['gallery:sequence-clip', 'speed:rate']);
    await first.set(view, true);
    await first.set(group, false);
    expect(Object.keys(values)).toHaveLength(2);
    const erased = await erasePersistentLocalExtensionData(
      { includeAiProviderSecrets: false, preservePreferences },
      deps
    );
    expect(erased.success).toBe(true);
    const reopened = createInspectorDisclosureStore(area);
    await Promise.all([reopened.load(view), reopened.load(group)]);
    expect(reopened.read(view)).toBe(preservePreferences ? true : undefined);
    expect(reopened.read(group)).toBe(preservePreferences ? false : undefined);
  }
);

it('clears every IndexedDB store before removing browser storage keys', async () => {
  await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    deps
  );

  expect(deps.indexedDb.clearStores).toHaveBeenCalledWith(EXPECTED_STORES);
  expect(deps.indexedDb.countStores).toHaveBeenCalledWith(EXPECTED_STORES);
  expect(deps.editorBootstrapRetention.erase).toHaveBeenCalledOnce();
  expect(deps.editorBootstrapRetention.verifyEmpty).toHaveBeenCalledTimes(2);
  expect(deps.videoPreviewCache.erase).toHaveBeenCalledOnce();
  expect(deps.videoPreviewCache.verifyEmpty).toHaveBeenCalledTimes(2);
  expect(deps.assetStorage.erase).toHaveBeenCalledOnce();
  expect(deps.assetStorage.countRoots).toHaveBeenCalledTimes(2);
  expect(deps.browserStorageAreas.local.remove).toHaveBeenCalled();
  expect(deps.browserStorageAreas.session.remove).toHaveBeenCalled();
  expect(deps.browserStorageAreas.sync.remove).toHaveBeenCalled();
  expect(deps.indexedDb.clearStores.mock.invocationCallOrder[0]).toBeLessThan(
    deps.browserStorageAreas.local.remove.mock.invocationCallOrder[0] ?? 0
  );
});

it('returns the keys removed from each browser storage area', async () => {
  deps.browserStorageAreas.local.get
    .mockResolvedValueOnce({
      'sniptale_video_editor_track_panel_prefs:project-1': { collapsed: true },
    })
    .mockResolvedValue({});
  deps.browserStorageAreas.session.get
    .mockResolvedValueOnce({
      'scenarioPresentationSession:session-1': { slideId: 'slide-1' },
    })
    .mockResolvedValue({});
  deps.browserStorageAreas.sync.get
    .mockResolvedValueOnce({ sniptale_context_menu_layout_generation_0: 'chunk' })
    .mockResolvedValue({});

  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    deps
  );

  expect(result.indexedDbStoresCleared).toBe(EXPECTED_STORES.length);
  expect(result.success).toBe(true);
  expect(result.failedRequiredParticipantIds).toEqual([]);
  expect(result.participants).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'indexed-db:core', status: 'verified-empty' }),
      expect.objectContaining({ id: 'indexed-db:editor-bootstrap', status: 'verified-empty' }),
      expect.objectContaining({ id: 'indexed-db:video-preview-cache', status: 'verified-empty' }),
      expect.objectContaining({ id: 'browser-storage:local', status: 'verified-empty' }),
      expect.objectContaining({ id: 'browser-storage:session', status: 'verified-empty' }),
    ])
  );
  expect(result.localStorageKeysRemoved).toContain('llm_request_history');
  expect(result.localStorageKeysRemoved).toContain('sniptale_ai_provider_secrets');
  expect(result.localStorageKeysRemoved).toContain(
    'sniptale_video_editor_track_panel_prefs:project-1'
  );
  expect(result.sessionStorageKeysRemoved).toContain('diagnostics-active-sessions');
  expect(result.sessionStorageKeysRemoved).toContain('interaction-diagnostics-active-sessions');
  expect(result.sessionStorageKeysRemoved).toContain('sniptale_popup_export_job');
  expect(result.sessionStorageKeysRemoved).toContain('sniptale_page_package_job');
  expect(result.sessionStorageKeysRemoved).toContain('sniptale_page_package_temporary_tabs');
  expect(result.sessionStorageKeysRemoved).toContain(AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY);
  expect(result.sessionStorageKeysRemoved).toContain('scenarioPresentationSession:session-1');
  expect(result.syncStorageKeysRemoved).toContain('sniptale_settings');
  expect(result.syncStorageKeysRemoved).toContain('sniptale_context_menu_layout_generation_0');
});

it('keeps offscreen page storage inside the owner barrier and repeats final verification', async () => {
  const pageStorage = {
    erase: vi.fn(async () => 2),
    prepare: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    verifyEmpty: vi.fn(async () => true),
  };

  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    { ...deps, extensionPageLocalStorage: pageStorage }
  );

  expect(pageStorage.prepare).toHaveBeenCalledOnce();
  expect(pageStorage.erase).toHaveBeenCalledWith({ preservePreferences: false });
  expect(pageStorage.verifyEmpty).toHaveBeenCalledTimes(2);
  expect(pageStorage.release).toHaveBeenCalledOnce();
  expect(result.participants).toContainEqual(
    expect.objectContaining({
      id: 'extension-page:local-storage',
      removedCount: 2,
      status: 'verified-empty',
    })
  );
});

it('skips unavailable browser storage areas without failing IndexedDB erasure', async () => {
  deps.browserStorageAreas.session.isAvailable.mockReturnValue(false);

  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    deps
  );

  expect(deps.indexedDb.clearStores).toHaveBeenCalledWith(EXPECTED_STORES);
  expect(deps.browserStorageAreas.session.remove).not.toHaveBeenCalled();
  expect(result.success).toBe(false);
  expect(result.failedRequiredParticipantIds).toContain('browser-storage:session');
});

it('does not remove browser storage when a plan has no direct or prefix keys', async () => {
  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: false, preservePreferences: true },
    {
      browserStorageAreas: {
        local: { ...deps.browserStorageAreas.local, get: vi.fn().mockResolvedValue({}) },
        session: {
          ...deps.browserStorageAreas.session,
          get: vi.fn().mockResolvedValue({ unrelated: true }),
        },
        sync: { ...deps.browserStorageAreas.sync, isAvailable: vi.fn(() => false) },
      },
      indexedDb: deps.indexedDb,
      editorBootstrapRetention: deps.editorBootstrapRetention,
      assetStorage: deps.assetStorage,
      videoPreviewCache: deps.videoPreviewCache,
      eventHistory: deps.eventHistory,
      voiceInputHistory: deps.voiceInputHistory,
    }
  );

  expect(result.syncStorageKeysRemoved).toEqual([]);
  expect(deps.browserStorageAreas.sync.remove).not.toHaveBeenCalled();
});

it('fails required verification when editor bootstrap retention is not empty after erasure', async () => {
  deps.editorBootstrapRetention.verifyEmpty.mockResolvedValueOnce(false);

  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    deps
  );

  expect(result.success).toBe(false);
  expect(result.failedRequiredParticipantIds).toContain('indexed-db:editor-bootstrap');
  expect(result.participants).toContainEqual(
    expect.objectContaining({
      id: 'indexed-db:editor-bootstrap',
      remainingCount: 1,
      status: 'failed',
    })
  );
});

it('fails required verification when derived preview media remains after erasure', async () => {
  deps.videoPreviewCache.verifyEmpty.mockResolvedValueOnce(false);

  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: true },
    deps
  );

  expect(result.success).toBe(false);
  expect(result.failedRequiredParticipantIds).toContain('indexed-db:video-preview-cache');
});

it('returns a fixed participant failure without exposing storage error data', async () => {
  deps.indexedDb.clearStores.mockRejectedValueOnce(new Error('secret-bearing storage failure'));

  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    deps
  );

  expect(result.participants).toContainEqual(
    expect.objectContaining({
      error: 'Local data erasure participant failed',
      id: 'indexed-db:core',
      status: 'failed',
    })
  );
  expect(JSON.stringify(result)).not.toContain('secret-bearing');
});

it('queues persistent recreation until final participant verification completes', async () => {
  let finishVerification!: (remainingCount: number) => void;
  deps.indexedDb.countStores.mockReturnValueOnce(
    new Promise<number>((resolve) => {
      finishVerification = resolve;
    })
  );
  const erasure = erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: false },
    deps
  );
  await vi.waitFor(() => expect(deps.indexedDb.countStores).toHaveBeenCalledOnce());

  const lateWriter = vi.fn(async () => undefined);
  const lateMutation = runWithPersistenceMutationPermit(lateWriter);
  await Promise.resolve();
  expect(lateWriter).not.toHaveBeenCalled();

  finishVerification(0);
  await expect(erasure).resolves.toEqual(expect.objectContaining({ success: true }));
  await expect(lateMutation).resolves.toBeUndefined();
  expect(lateWriter).toHaveBeenCalledOnce();
});

it('requires event history erasure and verifies the archive store twice', async () => {
  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: false, preservePreferences: true },
    deps
  );
  expect(result.success).toBe(true);
  expect(deps.eventHistory.erase).toHaveBeenCalledOnce();
  expect(deps.eventHistory.verifyEmpty).toHaveBeenCalledTimes(2);
  deps.eventHistory.verifyEmpty.mockResolvedValue(false);
  const failed = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: false, preservePreferences: true },
    deps
  );
  expect(failed.success).toBe(false);
  expect(failed.failedRequiredParticipantIds).toContain('indexed-db:event-history');
});

it('requires voice audio erasure and verification even when preferences remain', async () => {
  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: false, preservePreferences: true },
    deps
  );
  expect(deps.voiceInputHistory.erase).toHaveBeenCalledOnce();
  expect(deps.voiceInputHistory.verifyEmpty).toHaveBeenCalledTimes(2);
  expect(result.participants).toContainEqual(
    expect.objectContaining({
      id: 'opfs:voice-input-history',
      severity: 'required',
      status: 'verified-empty',
    })
  );
  deps.voiceInputHistory.verifyEmpty.mockResolvedValue(false);
  expect(
    (
      await erasePersistentLocalExtensionData(
        { includeAiProviderSecrets: false, preservePreferences: true },
        deps
      )
    ).failedRequiredParticipantIds
  ).toContain('opfs:voice-input-history');
});

it('erases private recovery records and claims through the canonical inventory', async () => {
  const local: Record<string, unknown> = { sniptale_page_recovery: { private: 'authored' } };
  const session: Record<string, unknown> = { sniptale_page_recovery_claims: { private: 'lease' } };
  deps.browserStorageAreas.local.get.mockImplementation(async () => ({ ...local }));
  deps.browserStorageAreas.session.get.mockImplementation(async () => ({ ...session }));
  deps.browserStorageAreas.local.remove.mockImplementation(async (keys) => {
    for (const key of typeof keys === 'string' ? [keys] : keys) delete local[key];
  });
  deps.browserStorageAreas.session.remove.mockImplementation(async (keys) => {
    for (const key of typeof keys === 'string' ? [keys] : keys) delete session[key];
  });
  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: false, preservePreferences: true },
    deps
  );
  expect(result.success).toBe(true);
  expect(local).toEqual({});
  expect(session).toEqual({});
});

it.each([
  [true, true],
  [false, true],
  [true, 'incompatible-protocol'],
  [false, 'extension-upgrade-required'],
] as const)(
  'removes native trust and session pause during actual erasure with preferences %s and pause %s',
  async (preservePreferences, pause) => {
    const local: Record<string, unknown> = {
      'sniptale.nativeApp.trustedClient': {
        hostName: 'com.sniptale.native_host',
        clientId: 'a'.repeat(64),
        trustVersion: 1,
      },
    };
    const session: Record<string, unknown> = { 'sniptale.nativeApp.autoConnectPaused': pause };
    for (const [area, values] of [
      [deps.browserStorageAreas.local, local],
      [deps.browserStorageAreas.session, session],
    ] as const) {
      area.get.mockImplementation(async () => ({ ...values }));
      area.remove.mockImplementation(async (keys) => {
        for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key];
      });
    }
    expect(
      await isNativeAppTrusted(
        deps.browserStorageAreas.local,
        'com.sniptale.native_host',
        'a'.repeat(64)
      )
    ).toBe(true);
    const result = await erasePersistentLocalExtensionData(
      { includeAiProviderSecrets: false, preservePreferences },
      deps
    );
    expect(result.success).toBe(true);
    expect(local).toEqual({});
    expect(session).toEqual({});
    expect(
      await isNativeAppTrusted(
        deps.browserStorageAreas.local,
        'com.sniptale.native_host',
        'a'.repeat(64)
      )
    ).toBe(false);
    expect(await readNativeAppAutoConnectPause(deps.browserStorageAreas.session)).toBe(false);
  }
);
it('removes shared protection with preferences retained', async () => {
  const native = new Map<string, unknown>([
    ['control', { key: 'control', phase: 'transitioning' }],
    ['journal', { key: 'journal', envelope: 'encrypted-target', recoveryKey: 'opaque-native-key' }],
  ]);
  const local = new Map<string, unknown>([
    ['sniptale_ai_secret_protection', { mode: 'passphrase', verifier: 'encrypted-verifier' }],
    ['sniptale-theme-preference', 'dark'],
  ]);
  const session = new Map<string, unknown>([
    [AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY, { requestId: 'pending' }],
  ]);
  function install(area: ReturnType<typeof createStorageArea>, values: Map<string, unknown>) {
    area.get.mockImplementation(async (input: unknown) => {
      const keys =
        input === null ? [...values.keys()] : typeof input === 'string' ? [input] : input;
      if (!Array.isArray(keys) || !keys.every((key): key is string => typeof key === 'string'))
        throw new Error('Invalid fixture read');
      return Object.fromEntries(
        keys.filter((key) => values.has(key)).map((key) => [key, values.get(key)])
      );
    });
    area.remove.mockImplementation(async (input) => {
      for (const key of typeof input === 'string' ? [input] : input) values.delete(key);
    });
  }
  install(deps.browserStorageAreas.local, local);
  install(deps.browserStorageAreas.session, session);
  deps.indexedDb.clearStores.mockImplementation(async (names) => {
    if (names.includes('secret_protection')) native.clear();
  });
  deps.indexedDb.countStores.mockImplementation(async (names) =>
    names.includes('secret_protection') ? native.size : 0
  );
  const result = await erasePersistentLocalExtensionData(
    { includeAiProviderSecrets: true, preservePreferences: true },
    deps
  );
  expect(result.success).toBe(true);
  expect(native.size).toBe(0);
  expect(local.has('sniptale_ai_secret_protection')).toBe(false);
  expect(session.has(AI_SECRET_UNLOCK_REQUESTS_STORAGE_KEY)).toBe(false);
  expect(local.get('sniptale-theme-preference')).toBe('dark');
});
