import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  PAGE_ACCESS_ALL_SITES_ORIGIN_PATTERNS,
  PageAccessOperation,
} from '@sniptale/runtime-contracts/messaging/page-access';
import {
  VOICE_INPUT_HISTORY_PORT_NAME,
  parseVoiceHistoryServerEvent,
  type VoiceHistoryScope,
} from '@sniptale/runtime-contracts/voice-input';
import { expect, it, vi } from 'vitest';
import { parseRuntimeResponseForMessage } from '../../../apps/extension/src/contracts/messaging/parsers/boundary';
import { createVoiceInputHistoryClient } from '../../../apps/extension/src/workflows/voice-input/history-client';
import {
  createSettingsDevRuntimeResponses,
  installSettingsDevChromeExtensionMock,
  installSettingsDevVoiceHistoryPortMock,
} from './dev-surface-settings';

function invokeHandler(
  type: keyof ReturnType<typeof createSettingsDevRuntimeResponses>,
  message: unknown
): unknown {
  const responses = createSettingsDevRuntimeResponses();
  const handler = responses[type];
  expect(typeof handler).toBe('function');
  return typeof handler === 'function' ? handler(message) : handler;
}

it('returns contract-valid empty/disconnected sync read-only fixtures and refuses sync mutations', () => {
  const status = parseRuntimeResponseForMessage(
    MessageType.SYNC_PRODUCT_COMMAND,
    invokeHandler(MessageType.SYNC_PRODUCT_COMMAND, {
      type: MessageType.SYNC_PRODUCT_COMMAND,
      requestId: '10000000-0000-4000-8000-000000000001',
      command: { kind: 'status' },
    })
  );
  expect(status).toEqual({
    success: true,
    result: {
      kind: 'status',
      status: { connection: null, workspace: null, workspaceJob: null, products: [] },
    },
  });

  const policy = parseRuntimeResponseForMessage(
    MessageType.SYNC_PRODUCT_COMMAND,
    invokeHandler(MessageType.SYNC_PRODUCT_COMMAND, {
      type: MessageType.SYNC_PRODUCT_COMMAND,
      requestId: '10000000-0000-4000-8000-000000000002',
      command: { kind: 'checkpoint-policy' },
    })
  );
  expect(policy).toEqual({
    success: true,
    result: { kind: 'checkpoint-policy', intervalMs: 300_000 },
  });

  const cache = parseRuntimeResponseForMessage(
    MessageType.SYNC_PRODUCT_COMMAND,
    invokeHandler(MessageType.SYNC_PRODUCT_COMMAND, {
      type: MessageType.SYNC_PRODUCT_COMMAND,
      requestId: '10000000-0000-4000-8000-000000000003',
      command: { kind: 'cache-status' },
    })
  );
  expect(cache).toMatchObject({
    success: true,
    result: {
      kind: 'cache-status',
      status: { residentBytes: 0, missingBytes: 0, pinnedBytes: 0, overBudgetBytes: 0 },
    },
  });

  const runtimeStatus = parseRuntimeResponseForMessage(
    MessageType.SYNC_PRODUCT_COMMAND,
    invokeHandler(MessageType.SYNC_PRODUCT_COMMAND, {
      type: MessageType.SYNC_PRODUCT_COMMAND,
      requestId: '10000000-0000-4000-8000-000000000004',
      command: { kind: 'runtime-status' },
    })
  );
  expect(runtimeStatus).toMatchObject({
    success: true,
    result: {
      kind: 'runtime-status',
      status: { configuration: 'unconfigured', connection: null, issue: null },
    },
  });

  for (const kind of ['cache-trim', 'cache-budget', 'workspace-create', 'workspace-enroll']) {
    const refused = parseRuntimeResponseForMessage(
      MessageType.SYNC_PRODUCT_COMMAND,
      invokeHandler(MessageType.SYNC_PRODUCT_COMMAND, {
        type: MessageType.SYNC_PRODUCT_COMMAND,
        requestId: '10000000-0000-4000-8000-000000000005',
        command: { kind },
      })
    );
    expect(refused.success).toBe(false);
  }
});

it('returns a contract-valid settings transfer export tree and refuses export/import mutations', () => {
  const treeResponse = parseRuntimeResponseForMessage(
    MessageType.SETTINGS_TRANSFER,
    invokeHandler(MessageType.SETTINGS_TRANSFER, {
      type: MessageType.SETTINGS_TRANSFER,
      operation: 'read-export-tree',
    })
  );
  expect(treeResponse.success).toBe(true);
  if (treeResponse.success && treeResponse.operation === 'read-export-tree') {
    expect(treeResponse.tree.length).toBeGreaterThan(0);
  }

  for (const operation of ['build-export-package', 'inspect-import', 'commit-import'] as const) {
    const refused = parseRuntimeResponseForMessage(
      MessageType.SETTINGS_TRANSFER,
      invokeHandler(MessageType.SETTINGS_TRANSFER, {
        type: MessageType.SETTINGS_TRANSFER,
        operation,
      })
    );
    expect(refused).toMatchObject({
      success: false,
      operation,
      errorCode: 'unauthorized',
    });
  }
});

it('returns contract-valid page-access status and denies file-scheme/site registration mutations', () => {
  const readStatus = parseRuntimeResponseForMessage(
    MessageType.PAGE_ACCESS,
    invokeHandler(MessageType.PAGE_ACCESS, {
      type: MessageType.PAGE_ACCESS,
      operation: PageAccessOperation.READ_STATUS,
    })
  );
  expect(readStatus).toMatchObject({
    success: true,
    status: { allSitesGranted: false, siteGranted: false, supported: false },
  });

  for (const operation of [
    PageAccessOperation.REGISTER_GRANTED_FILE_SCHEME,
    PageAccessOperation.REGISTER_GRANTED_ALL_SITES,
    PageAccessOperation.GRANT_ALL_SITES,
    PageAccessOperation.REVOKE_SITE,
  ]) {
    const refused = parseRuntimeResponseForMessage(
      MessageType.PAGE_ACCESS,
      invokeHandler(MessageType.PAGE_ACCESS, {
        type: MessageType.PAGE_ACCESS,
        operation,
      })
    );
    expect(refused).toMatchObject({
      success: false,
      result: 'permission-denied',
      status: { allSitesGranted: false, siteGranted: false, supported: false },
    });
  }
});

it('tracks all-sites grant and revoke through chrome.permissions and page-access registration', async () => {
  const onAdded = { emit: vi.fn() };
  const onRemoved = { emit: vi.fn() };
  const host: { chrome: Record<string, unknown> } = {
    chrome: { permissions: { onAdded, onRemoved } },
  };

  installSettingsDevChromeExtensionMock(host);

  const permissions = host.chrome['permissions'] as {
    contains: (query: chrome.permissions.Permissions) => Promise<boolean>;
    getAll: () => Promise<chrome.permissions.Permissions>;
    request: (query: chrome.permissions.Permissions) => Promise<boolean>;
    remove: (query: chrome.permissions.Permissions) => Promise<boolean>;
  };
  const origins = [...PAGE_ACCESS_ALL_SITES_ORIGIN_PATTERNS];

  await expect(permissions.contains({ origins })).resolves.toBe(false);
  await expect(permissions.request({ origins })).resolves.toBe(true);
  await expect(permissions.contains({ origins })).resolves.toBe(true);
  await expect(permissions.getAll()).resolves.toEqual({ origins, permissions: [] });
  expect(onAdded.emit).toHaveBeenCalledWith({ origins });

  const registered = parseRuntimeResponseForMessage(
    MessageType.PAGE_ACCESS,
    invokeHandler(MessageType.PAGE_ACCESS, {
      type: MessageType.PAGE_ACCESS,
      operation: PageAccessOperation.REGISTER_GRANTED_ALL_SITES,
    })
  );
  expect(registered).toMatchObject({
    success: true,
    result: 'registered',
    status: { allSitesGranted: true, siteGranted: false, supported: false },
  });

  const readGranted = parseRuntimeResponseForMessage(
    MessageType.PAGE_ACCESS,
    invokeHandler(MessageType.PAGE_ACCESS, {
      type: MessageType.PAGE_ACCESS,
      operation: PageAccessOperation.READ_STATUS,
    })
  );
  expect(readGranted).toMatchObject({
    success: true,
    status: { allSitesGranted: true, siteGranted: false, supported: false },
  });

  await expect(permissions.remove({ origins })).resolves.toBe(true);
  await expect(permissions.contains({ origins })).resolves.toBe(false);
  expect(onRemoved.emit).toHaveBeenCalledWith({ origins });

  const deniedAfterRevoke = parseRuntimeResponseForMessage(
    MessageType.PAGE_ACCESS,
    invokeHandler(MessageType.PAGE_ACCESS, {
      type: MessageType.PAGE_ACCESS,
      operation: PageAccessOperation.REGISTER_GRANTED_ALL_SITES,
    })
  );
  expect(deniedAfterRevoke).toMatchObject({
    success: false,
    result: 'permission-denied',
    status: { allSitesGranted: false, siteGranted: false, supported: false },
  });

  await expect(permissions.contains({ permissions: ['downloads'] })).resolves.toBe(false);
  await expect(permissions.request({ permissions: ['downloads'] })).resolves.toBe(true);
  await expect(permissions.contains({ permissions: ['downloads'] })).resolves.toBe(true);
  await expect(permissions.getAll()).resolves.toEqual({ origins: [], permissions: ['downloads'] });
  expect(onAdded.emit).toHaveBeenLastCalledWith({ permissions: ['downloads'] });

  await expect(permissions.remove({ permissions: ['downloads'] })).resolves.toBe(true);
  await expect(permissions.contains({ permissions: ['downloads'] })).resolves.toBe(false);
  expect(onRemoved.emit).toHaveBeenLastCalledWith({ permissions: ['downloads'] });
});

it('serves an empty settings voice history list, refuses retry/delete, and delegates other ports', async () => {
  const otherPort = { name: 'other-port' } as chrome.runtime.Port;
  const baseConnect = vi.fn(() => otherPort);
  const host = { chrome: { runtime: { connect: baseConnect } } };

  installSettingsDevVoiceHistoryPortMock(host);
  installSettingsDevVoiceHistoryPortMock(host);

  expect(host.chrome.runtime.connect({ name: 'other-port' })).toBe(otherPort);
  expect(baseConnect).toHaveBeenCalledOnce();
  expect(baseConnect).toHaveBeenCalledWith({ name: 'other-port' });

  const port = host.chrome.runtime.connect({ name: VOICE_INPUT_HISTORY_PORT_NAME });
  expect(baseConnect).toHaveBeenCalledOnce();
  const received: unknown[] = [];
  port.onMessage.addListener((event) => received.push(event));

  const scope: VoiceHistoryScope = {
    entryId: 'entry-1',
    incarnation: 'inc-1',
    epoch: 'epoch-1',
    revision: 1,
    audioDigest: 'sha256:' + 'a'.repeat(64),
  };

  port.postMessage({ type: 'list', requestId: 'req-list' });
  port.postMessage({ type: 'retry', requestId: 'req-retry', scope });
  port.postMessage({ type: 'delete', requestId: 'req-delete', scope });
  port.postMessage({ type: 'list', requestId: 'req-invalid', extra: true });
  await Promise.resolve();

  expect(received.map((item) => parseVoiceHistoryServerEvent(item))).toEqual([
    { type: 'list', requestId: 'req-list', entries: [] },
    { type: 'failure', requestId: 'req-retry', code: 'model-unavailable' },
    { type: 'failure', requestId: 'req-delete', code: 'stale' },
  ]);

  port.disconnect();
  port.postMessage({ type: 'list', requestId: 'req-after-disconnect' });
  await Promise.resolve();
  expect(received).toHaveLength(3);

  const client = createVoiceInputHistoryClient({
    connect: () => host.chrome.runtime.connect({ name: VOICE_INPUT_HISTORY_PORT_NAME }),
  });
  await expect(client.list()).resolves.toEqual([]);
  await expect(client.retry(scope)).rejects.toThrow('model-unavailable');
  await expect(client.remove(scope)).rejects.toThrow('stale');
  client.disconnect();
});

it('isolates the sample preferences and supplies readable model lists without credentials', async () => {
  const { settingsExample, settingsExampleStorage } = await import('./dev-surface-settings');
  expect(settingsExampleStorage(settingsExample('unknown'))).toEqual({});
  for (const variant of ['compact', 'studio'] as const) {
    const handler = createSettingsDevRuntimeResponses(variant)[MessageType.AI_SETTINGS_QUERY];
    if (typeof handler !== 'function') throw new Error('Missing AI query');
    const data = parseRuntimeResponseForMessage(
      MessageType.AI_SETTINGS_QUERY,
      handler({
        type: MessageType.AI_SETTINGS_QUERY,
        operation: 'read-settings-page-runtime-data',
      })
    );
    expect(data).toMatchObject({
      success: true,
      settingsRuntimeData: {
        selectionBootstrap: {
          providers: expect.arrayContaining([expect.objectContaining({ hasStoredApiKey: false })]),
          models: expect.any(Array),
        },
      },
    });
    expect(settingsExampleStorage(variant)).toMatchObject({
      sniptale_settings: {
        imageFormat: variant === 'compact' ? 'jpeg' : 'webp',
        presets: expect.arrayContaining([expect.objectContaining({ id: 'studio-folder-0' })]),
        defaultImagePresetId: 'studio-folder-0',
        defaultVideoPresetId: variant === 'studio' ? 'studio-folder-1' : null,
      },
    });
  }
});

it('provides valid sample voice history without connecting to a microphone', async () => {
  const { handleSettingsDevVoiceHistoryRequest } =
    await import('./dev-surface-settings-voice-history-port');
  for (const [example, count] of [
    ['compact', 1],
    ['studio', 8],
  ] as const) {
    const event = handleSettingsDevVoiceHistoryRequest(
      { type: 'list', requestId: 'sample' },
      example
    );
    expect(parseVoiceHistoryServerEvent(event)).toEqual(event);
    expect(event?.type === 'list' && event.entries.length).toBe(count);
    if (event?.type === 'list') {
      expect(new Set(event.entries.map((entry) => entry.incarnation)).size).toBe(count);
    }
  }
});

it('opens both sample tag catalogs without blocking changes', async () => {
  const { settingsExampleStorage } = await import('./dev-surface-settings');
  const { parseAnnotationTemplateTagState, isUnsafeAnnotationTemplateTagState } =
    await import('../../../apps/extension/src/composition/persistence/annotation-template-tags/parser');
  for (const example of ['studio', 'compact'] as const) {
    const data = settingsExampleStorage(example);
    const parsed = parseAnnotationTemplateTagState(data.sniptale_annotation_template_tags);
    expect(isUnsafeAnnotationTemplateTagState(parsed)).toBe(false);
    expect(parsed.value.tags.filter((tag) => tag.origin === 'user')).toHaveLength(
      example === 'studio' ? 10 : 1
    );
  }
});
