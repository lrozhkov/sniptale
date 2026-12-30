import {
  createSyncConnectionCoordinator,
  type SyncConnectionCoordinatorDependencies,
} from './coordinator';
import type { SyncConnectionMetadata } from '../../composition/persistence/remote-connection/model';
import { syncCatalogSnapshotDigest } from '../../composition/persistence/sync-catalog/catalog-cache';
import { createVideoProjectEntry } from '../../composition/persistence/projects/index.test-support';
import { parseRootEnvelope } from '../../workflows/media-hub-backup/v6/codec';
import { createSyncAttempt } from '../../workflows/sync-transfer/wire-record';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type {
  SyncProductCommand,
  SyncExecutorSnapshot,
} from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { parseSyncProductResponse } from '../../contracts/messaging/contracts/runtime/sync-product';
import {
  configureSyncProductRoute,
  authorizeSyncProductSender,
  isSyncProductSenderAllowed,
  routeSyncProductCommand,
} from './product-route';
const reviews = vi.hoisted(() => ({
  summaries: vi.fn(),
  media: vi.fn(),
  retained: vi.fn(),
  card: vi.fn(),
}));
vi.mock('../../workflows/sync-transfer/catalog-view', () => ({
  readCurrentCatalogCard: reviews.card,
}));
vi.mock('../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoWorkspaceSummaries: reviews.summaries,
  listVideoProjectsForEditing: reviews.retained,
}));
vi.mock('../../composition/persistence/media-library/index.library', () => ({
  getMediaLibraryEntry: reviews.media,
}));

const checkpoints = vi.hoisted(() => ({
  read: vi.fn(),
  interval: vi.fn(),
  flush: vi.fn(),
  exit: vi.fn(),
}));
vi.mock('../../composition/persistence/sync-capture/checkpoint-commands', () => ({
  readSyncCheckpointInterval: checkpoints.read,
  updateSyncCheckpointInterval: checkpoints.interval,
  requestSyncCheckpointFlush: checkpoints.flush,
  requestSyncCheckpointExit: checkpoints.exit,
}));
const cache = vi.hoisted(() => ({ status: vi.fn(), root: vi.fn(), budget: vi.fn(), pin: vi.fn() }));
vi.mock('../../workflows/sync-transfer/native-cache-policy', () => ({
  readNativeCacheStatus: cache.status,
}));
vi.mock('../../workflows/sync-transfer/native-cache', () => ({
  readNativeCacheRootStatus: cache.root,
  setNativeCacheBudget: cache.budget,
  setNativeCacheRootPinned: cache.pin,
}));
const nativeStatus = vi.hoisted(() => ({ connection: vi.fn(), workspace: vi.fn() }));
vi.mock('../../composition/persistence/remote-connection/store', () => ({
  loadSyncConnection: nativeStatus.connection,
}));
vi.mock('../../composition/persistence/remote-connection/workspace-selection', () => ({
  loadSyncWorkspaceSelection: nativeStatus.workspace,
}));
beforeEach(() => {
  nativeStatus.connection.mockResolvedValue(null);
  nativeStatus.workspace.mockResolvedValue(null);
});
const contexts = vi.hoisted(() => vi.fn());
vi.mock('@sniptale/platform/browser/runtime', async (original) => ({
  ...(await original<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getContexts: contexts,
    getURL: (path: string) => `chrome-extension://test/${path}`,
  },
}));
const settings = {
  url: 'chrome-extension://test/apps/extension/src/settings/index.html',
  frameId: 0,
};
const gallery = {
  url: 'chrome-extension://test/apps/extension/src/gallery/index.html',
  frameId: 0,
};
describe('sync product document authority', () => {
  it('admits only Settings connection verbs and Gallery transfer verbs', () => {
    const create = {
      kind: 'workspace-create' as const,
      parentUrl: 'https://dav.test/root/',
      accountId: 'alice',
      authentication: { kind: 'bearer' as const, accessToken: 'private' },
    };
    expect(isSyncProductSenderAllowed(create, settings)).toBe(true);
    expect(isSyncProductSenderAllowed(create, gallery)).toBe(false);
    expect(
      isSyncProductSenderAllowed({ kind: 'catalog-refresh', bypassCache: false }, gallery)
    ).toBe(true);
    expect(
      isSyncProductSenderAllowed({ kind: 'catalog-refresh', bypassCache: false }, settings)
    ).toBe(true);
    expect(
      isSyncProductSenderAllowed(
        {
          kind: 'replica-prepare',
          selection: {
            rootKind: 'media',
            rootId: 'id',
            operationId: 'op',
            sourceDigest: 'a'.repeat(64),
          },
        },
        settings
      )
    ).toBe(false);
    for (const sender of [
      { url: 'https://host.test' },
      { ...gallery, frameId: 1 },
      { ...settings, url: `${settings.url}?aiUnlock=1` },
    ])
      expect(isSyncProductSenderAllowed({ kind: 'status' }, sender)).toBe(false);
  });
  it('refuses unconfigured release ingress without dispatching a product command', () => {
    const response = vi.fn();
    expect(
      routeSyncProductCommand(
        {
          type: MessageType.SYNC_PRODUCT_COMMAND,
          requestId: '11111111-1111-4111-8111-111111111111',
          command: { kind: 'status' },
        },
        settings,
        response,
        null
      )
    ).toBe(true);
    expect(response).toHaveBeenCalledWith({
      success: false,
      error: 'Sync product command refused',
    });
  });
});

it('forwards abandonment and consumer identity without duplicate observation', async () => {
  const source = {
    kind: 'allocation' as const,
    identity: { incarnation: '11111111-1111-4111-8111-111111111111', revision: 2 },
  };
  const command = { kind: 'workspace-abandon' as const, source };
  expect(isSyncProductSenderAllowed(command, settings)).toBe(true);
  for (const sender of [
    gallery,
    { url: 'https://host.test' },
    { ...settings, frameId: 1 },
    { ...settings, url: `${settings.url}?aiUnlock=1` },
  ])
    expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
  const revokeWorkspace = vi.fn(async () => undefined);
  const coordinator = createSyncConnectionCoordinator({
    loadConnection: async () => null,
    loadWorkspace: async () => ({
      source,
      bindingKey: 'native-selection',
      rootUrl: 'https://dav.test/root/',
      accountId: 'alice',
      createdAt: 1,
      phase: 'allocating',
    }),
    revokeWorkspace,
    hasOriginPermission: async () => {
      throw new Error('Abandonment must not query a remote origin');
    },
    enrollConnection: async () => {
      throw new Error('Abandonment must not enroll');
    },
    revokeConnection: async () => {
      throw new Error('Abandonment must not revoke an enrolled connection');
    },
    ensureDocument: async () => {
      throw new Error('Abandonment must not create an executor');
    },
    inspectExecutor: async () => ({ kind: 'absent' }),
    startExecutor: async () => {
      throw new Error('Abandonment must not start outgoing work');
    },
    stopExecutor: async () => {
      throw new Error('No executor is present');
    },
    startWorkspaceExecutor: async () => {
      throw new Error('Abandonment must not start workspace IO');
    },
    createChallenge: () => '22222222-2222-4222-8222-222222222222',
  });
  let respond!: (value: unknown) => void;
  const response = new Promise<unknown>((resolve) => {
    respond = resolve;
  });
  expect(
    routeSyncProductCommand(
      {
        type: MessageType.SYNC_PRODUCT_COMMAND,
        requestId: '33333333-3333-4333-8333-333333333333',
        command,
      },
      settings,
      respond,
      coordinator
    )
  ).toBe(true);
  await expect(response).resolves.toEqual({
    success: true,
    result: { kind: 'cancelled', outcome: 'cancelled' },
  });
  expect(revokeWorkspace).toHaveBeenCalledExactlyOnceWith(source);
  const inspect = vi.spyOn(coordinator, 'inspect');
  const productCommand = vi.spyOn(coordinator, 'productCommand').mockResolvedValue({
    success: true,
    result: { kind: 'operation', job: null, completion: null },
  });
  for (const [sender, consumer] of [
    [settings, 'settings'],
    [gallery, 'gallery'],
  ] as const) {
    let complete!: (value: unknown) => void;
    const answer = new Promise<unknown>((resolve) => {
      complete = resolve;
    });
    const selectedRequestId = '44444444-4444-4444-8444-444444444444';
    routeSyncProductCommand(
      {
        type: MessageType.SYNC_PRODUCT_COMMAND,
        requestId: '55555555-5555-4555-8555-555555555555',
        command: { kind: 'inspect', requestId: selectedRequestId },
      },
      sender,
      complete,
      coordinator
    );
    await expect(answer).resolves.toMatchObject({ success: true });
    expect(productCommand).toHaveBeenLastCalledWith(
      selectedRequestId,
      { kind: 'inspect', requestId: selectedRequestId },
      consumer
    );
  }
  expect(inspect).not.toHaveBeenCalled();
});

const routeRequestId = '66666666-6666-4666-8666-666666666666';
const routeSource = {
  kind: 'allocation' as const,
  identity: { incarnation: routeRequestId, revision: 1 },
};
const routeAuthentication = { kind: 'bearer' as const, accessToken: 'private-token' };

function routeCoordinator(overrides: Partial<SyncConnectionCoordinatorDependencies> = {}) {
  const unavailable = async (): Promise<never> => {
    throw new Error('Unexpected native side effect');
  };
  const coordinator = createSyncConnectionCoordinator({
    loadConnection: async () => null,
    loadWorkspace: async () => null,
    revokeWorkspace: unavailable,
    hasOriginPermission: async () => false,
    enrollConnection: unavailable,
    revokeConnection: unavailable,
    ensureDocument: unavailable,
    inspectExecutor: async () => ({ kind: 'absent' }),
    startExecutor: unavailable,
    stopExecutor: unavailable,
    startWorkspaceExecutor: unavailable,
    createChallenge: () => routeRequestId,
    ...overrides,
  });
  return coordinator;
}

function productAnswer(
  coordinator: ReturnType<typeof createSyncConnectionCoordinator>,
  command: SyncProductCommand,
  sender: chrome.runtime.MessageSender = settings
) {
  return new Promise<unknown>((resolve) => {
    expect(
      routeSyncProductCommand(
        { type: MessageType.SYNC_PRODUCT_COMMAND, requestId: routeRequestId, command },
        sender,
        resolve,
        coordinator
      )
    ).toBe(true);
  });
}

it.each(['workspace-create', 'workspace-discover'] as const)(
  'starts %s with the planned native source and returns only acceptance',
  async (kind) => {
    const coordinator = routeCoordinator();
    const plan = vi.spyOn(coordinator, 'planWorkspace').mockResolvedValue(routeSource);
    const start = vi.spyOn(coordinator, 'startWorkspace').mockResolvedValue({
      executorId: routeRequestId,
      executorRevision: 1,
    });
    const endpoint = 'https://dav.test/root/';
    const command =
      kind === 'workspace-create'
        ? { kind, parentUrl: endpoint, accountId: 'alice', authentication: routeAuthentication }
        : {
            kind,
            rootUrl: endpoint,
            accountId: 'alice',
            authentication: routeAuthentication,
            previous: null,
          };
    await expect(productAnswer(coordinator, command)).resolves.toEqual({
      success: true,
      result: { kind: 'accepted', requestId: routeRequestId },
    });
    expect(plan).toHaveBeenCalledExactlyOnceWith(
      kind === 'workspace-create'
        ? { kind: 'allocation', parentUrl: endpoint, accountId: 'alice' }
        : { kind: 'join', rootUrl: endpoint, accountId: 'alice', previous: null }
    );
    expect(start).toHaveBeenCalledExactlyOnceWith({
      source: routeSource,
      authentication: routeAuthentication,
      requestId: routeRequestId,
      ...(kind === 'workspace-discover' ? { operation: 'discover' } : {}),
    });
    expect(plan).toHaveBeenCalledBefore(start);
  }
);

it('retries the exact selected source and enrolls without creating another workspace', async () => {
  const coordinator = routeCoordinator();
  const plan = vi.spyOn(coordinator, 'planWorkspace');
  const start = vi.spyOn(coordinator, 'startWorkspace').mockResolvedValue({
    executorId: routeRequestId,
    executorRevision: 1,
  });
  const enrollment = {
    version: 1 as const,
    kind: 'sync-connection' as const,
    key: 'connection' as const,
    binding: {
      provider: 'webdav' as const,
      rootUrl: 'https://dav.test/root/',
      accountId: 'alice',
      spaceId: 'space',
      profileCreatedAt: 1,
      connectionGeneration: 1,
    },
    identity: routeSource.identity,
    phase: 'active' as const,
    updateNonce: null,
    credentialId: 'private-credential-reference',
  };
  const enroll = vi.spyOn(coordinator, 'enrollWorkspace').mockResolvedValue(enrollment);
  await expect(
    productAnswer(coordinator, {
      kind: 'workspace-retry',
      source: routeSource,
      authentication: routeAuthentication,
    })
  ).resolves.toEqual({ success: true, result: { kind: 'accepted', requestId: routeRequestId } });
  expect(start).toHaveBeenCalledExactlyOnceWith({
    source: routeSource,
    authentication: routeAuthentication,
    requestId: routeRequestId,
  });
  await expect(
    productAnswer(coordinator, {
      kind: 'workspace-enroll',
      storagePolicy: { version: 1, mode: 'on-demand' },
      source: routeSource,
      authentication: routeAuthentication,
    })
  ).resolves.toEqual({ success: true, result: { kind: 'enrolled' } });
  expect(enroll).toHaveBeenCalledExactlyOnceWith({
    storagePolicy: { version: 1, mode: 'on-demand' },
    source: routeSource,
    authentication: routeAuthentication,
  });
  expect(plan).not.toHaveBeenCalled();
});

it('projects native status into the exact credential-free response contract', async () => {
  const coordinator = routeCoordinator();
  const inspect = vi.spyOn(coordinator, 'inspect').mockResolvedValue(null);
  const empty = { connection: null, workspace: null, products: [], workspaceJob: null };
  await expect(productAnswer(coordinator, { kind: 'status' })).resolves.toEqual({
    success: true,
    result: { kind: 'status', status: empty },
  });
  const expected = { incarnation: routeRequestId, revision: 1 };
  const connection = {
    expected,
    phase: 'paused',
    rootUrl: 'https://dav.test/root/',
    accountId: 'alice',
  };
  const workspace = {
    rootUrl: connection.rootUrl,
    accountId: connection.accountId,
    phase: 'ready',
    source: routeSource,
  };
  const workspaceJob = {
    requestId: routeRequestId,
    sourceKind: 'allocation' as const,
    selectionIncarnation: routeRequestId,
    selectionRevision: 1,
    state: 'ready' as const,
    failureCode: null,
  };
  nativeStatus.connection.mockResolvedValue({
    phase: connection.phase,
    identity: expected,
    binding: connection,
    credentialId: 'private-reference',
  });
  nativeStatus.workspace.mockResolvedValue({ ...workspace, privateDetail: 'private' });
  inspect.mockResolvedValue({
    offscreenStartupId: routeRequestId,
    executorId: routeRequestId,
    executorRevision: 1,
    phase: 'idle',
    binding: null,
    jobs: [],
    workspace: workspaceJob,
  });
  const response = await productAnswer(coordinator, { kind: 'status' }, gallery);
  expect(response).toEqual({
    success: true,
    result: { kind: 'status', status: { connection, workspace, workspaceJob, products: [] } },
  });
  expect(parseSyncProductResponse(response)).toEqual(response);
});

it.each(['refused', 'rejected'] as const)(
  'returns a generic error when product work is %s',
  async (mode) => {
    const coordinator = routeCoordinator();
    const dispatch = vi.spyOn(coordinator, 'productCommand');
    if (mode === 'refused') dispatch.mockResolvedValue({ success: false, error: 'private detail' });
    else dispatch.mockRejectedValue(new Error('private provider body'));
    await expect(
      productAnswer(coordinator, { kind: 'catalog-refresh', bypassCache: true }, gallery)
    ).resolves.toEqual({ success: false, error: 'Sync product command refused' });
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      routeRequestId,
      { kind: 'catalog-refresh', bypassCache: true },
      'gallery'
    );
  }
);

it('rejects malformed or unauthorized ingress before coordinator effects', () => {
  const coordinator = routeCoordinator();
  const plan = vi.spyOn(coordinator, 'planWorkspace');
  const response = vi.fn();
  expect(
    routeSyncProductCommand(
      { type: MessageType.SYNC_PRODUCT_COMMAND },
      settings,
      response,
      coordinator
    )
  ).toBe(false);
  expect(response).not.toHaveBeenCalled();
  const command = {
    kind: 'workspace-create',
    parentUrl: 'https://dav.test/root/',
    accountId: 'alice',
    authentication: routeAuthentication,
  };
  expect(
    routeSyncProductCommand(
      { type: MessageType.SYNC_PRODUCT_COMMAND, requestId: routeRequestId, command },
      gallery,
      response,
      coordinator
    )
  ).toBe(true);
  expect(response).toHaveBeenCalledExactlyOnceWith({
    success: false,
    error: 'Sync product command refused',
  });
  expect(plan).not.toHaveBeenCalled();
  expect(
    isSyncProductSenderAllowed({ kind: 'status' }, { ...settings, documentLifecycle: 'cached' })
  ).toBe(false);
});

it('restricts version decisions to the exact Gallery document', () => {
  const command: SyncProductCommand = {
    kind: 'conflict-resolve',
    resolutionId: '11111111-1111-4111-8111-111111111111',
    expectedHeads: ['first', 'second'],
    selection: {
      rootKind: 'media',
      rootId: 'root',
      operationId: 'first',
      sourceDigest: 'a'.repeat(64),
    },
  };
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(true);
  expect(isSyncProductSenderAllowed(command, settings)).toBe(false);
  expect(isSyncProductSenderAllowed(command, { ...gallery, frameId: 1 })).toBe(false);
  expect(
    isSyncProductSenderAllowed(command, { ...gallery, documentLifecycle: 'prerender' as const })
  ).toBe(false);
});

it('wakes initial capture only after committed enrollment and contains a missed advisory notification', async () => {
  const coordinator = routeCoordinator();
  const enroll = vi.spyOn(coordinator, 'enrollWorkspace').mockResolvedValue({} as never);
  const wake = vi.fn(() => {
    throw new Error('Advisory transport unavailable');
  });
  configureSyncProductRoute(coordinator, wake);
  const command = {
    kind: 'workspace-enroll' as const,
    storagePolicy: { version: 1 as const, mode: 'on-demand' as const },
    source: routeSource,
    authentication: routeAuthentication,
  };
  await expect(productAnswer(coordinator, command)).resolves.toEqual({
    success: true,
    result: { kind: 'enrolled' },
  });
  expect(enroll).toHaveBeenCalledBefore(wake);
  expect(wake).toHaveBeenCalledOnce();
  enroll.mockRejectedValueOnce(new Error('Native enrollment refused'));
  await expect(productAnswer(coordinator, command)).resolves.toMatchObject({ success: false });
  expect(wake).toHaveBeenCalledOnce();
});

it('allows editor preparation and observation but refuses connection and remote commands', () => {
  for (const page of ['editor', 'scenario-editor']) {
    const sender = {
      url: `chrome-extension://test/apps/extension/src/${page}/index.html`,
      frameId: 0,
    };
    expect(
      isSyncProductSenderAllowed(
        { kind: 'native-prepare', root: { rootKind: 'media', rootId: 'asset' } },
        sender
      )
    ).toBe(true);
    expect(isSyncProductSenderAllowed({ kind: 'inspect', requestId: 'job' }, sender)).toBe(true);
    expect(
      isSyncProductSenderAllowed({ kind: 'catalog-refresh', bypassCache: false }, sender)
    ).toBe(false);
    expect(isSyncProductSenderAllowed({ kind: 'status' }, sender)).toBe(false);
    expect(
      isSyncProductSenderAllowed(
        { kind: 'native-prepare', root: { rootKind: 'media', rootId: 'asset' } },
        { ...sender, frameId: 1 }
      )
    ).toBe(false);
  }
  expect(
    isSyncProductSenderAllowed(
      { kind: 'native-prepare', root: { rootKind: 'media', rootId: 'asset' } },
      settings
    )
  ).toBe(false);
});

it('restricts cache effects to their exact Settings or Gallery owner', () => {
  const root = { rootKind: 'media' as const, rootId: 'asset' };
  const editor = {
    url: 'chrome-extension://test/apps/extension/src/editor/index.html',
    frameId: 0,
  };
  const commands: SyncProductCommand[] = [
    { kind: 'cache-status' },
    { kind: 'cache-budget', budgetBytes: 0, revision: 0 },
    { kind: 'cache-trim' },
    { kind: 'cache-root-status', root },
    { kind: 'cache-pin', root, pinned: true },
    { kind: 'native-release', root },
  ];
  for (const command of commands) {
    expect(isSyncProductSenderAllowed(command, settings)).toBe(
      ['cache-status', 'cache-budget', 'cache-trim'].includes(command.kind)
    );
    expect(isSyncProductSenderAllowed(command, gallery)).toBe(
      ['cache-status', 'cache-root-status', 'cache-pin', 'native-release'].includes(command.kind)
    );
    for (const sender of [
      editor,
      { ...gallery, frameId: 1 },
      { ...settings, documentLifecycle: 'prerender' as const },
      { url: 'https://untrusted.test/' },
    ])
      expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
  }
});
it('restricts explicit repair to the active top-level Gallery and separates editor observers', async () => {
  const coordinator = routeCoordinator();
  const product = vi.spyOn(coordinator, 'productCommand').mockResolvedValue({
    success: true,
    result: { kind: 'accepted', requestId: routeRequestId },
  });
  const command = {
    kind: 'native-repair' as const,
    root: { rootKind: 'media' as const, rootId: 'native' },
    expected: routeSource.identity,
    operationId: 'head',
  };
  const editor = {
    url: 'chrome-extension://test/apps/extension/src/editor/index.html',
    frameId: 0,
  };
  for (const sender of [
    settings,
    editor,
    { url: gallery.url },
    { ...gallery, frameId: 1 },
    { ...gallery, documentLifecycle: 'cached' as const },
    { url: 'https://other.test/', frameId: 0 },
  ])
    await expect(productAnswer(coordinator, command, sender)).resolves.toEqual({
      success: false,
      error: 'Sync product command refused',
    });
  expect(product).not.toHaveBeenCalled();
  await expect(productAnswer(coordinator, command, gallery)).resolves.toMatchObject({
    success: true,
  });
  expect(product).toHaveBeenCalledExactlyOnceWith(routeRequestId, command, 'gallery');
  for (const kind of ['inspect', 'cancel'] as const) {
    const observation = { kind, requestId: routeRequestId };
    await productAnswer(coordinator, observation, editor);
    expect(product).toHaveBeenLastCalledWith(routeRequestId, observation, 'editor');
  }
});

it('keeps repair jobs in Gallery status without exposing their request IDs to Settings', async () => {
  const coordinator = routeCoordinator();
  nativeStatus.connection.mockResolvedValue({
    phase: 'active',
    identity: routeSource.identity,
    binding: { rootUrl: 'https://dav.test/root/', accountId: 'alice' },
  });
  const job = {
    requestId: routeRequestId,
    state: 'running' as const,
    kind: 'native-repair' as const,
    failureCode: null,
  };
  vi.spyOn(coordinator, 'inspect').mockResolvedValue({
    offscreenStartupId: routeRequestId,
    executorId: routeRequestId,
    executorRevision: 1,
    phase: 'running',
    binding: null,
    jobs: [],
    workspace: null,
    products: [job],
  });
  const status = { kind: 'status' as const };
  await expect(productAnswer(coordinator, status, gallery)).resolves.toMatchObject({
    result: { status: { products: [job] } },
  });
  for (const sender of [settings, { url: gallery.url }])
    await expect(productAnswer(coordinator, status, sender)).resolves.toMatchObject({
      result: { status: { products: [] } },
    });
});

it('persists a pin before preparation and performs local-ready pin/unpin without starting remote work', async () => {
  const coordinator = routeCoordinator();
  const product = vi
    .spyOn(coordinator, 'productCommand')
    .mockResolvedValue({ success: true, result: { kind: 'accepted', requestId: routeRequestId } });
  const root = { rootKind: 'media' as const, rootId: 'asset' };
  const status = { root, configured: true, pinned: true, ready: true, releaseAllowed: true };
  cache.pin.mockResolvedValue(undefined);
  cache.root.mockResolvedValue(status);
  await expect(
    productAnswer(coordinator, { kind: 'cache-pin', root, pinned: true }, gallery)
  ).resolves.toEqual({ success: true, result: { kind: 'cache-root', status } });
  expect(cache.pin).toHaveBeenLastCalledWith(root, true);
  expect(cache.pin).toHaveBeenCalledBefore(cache.root);
  expect(product).not.toHaveBeenCalled();
  cache.root.mockResolvedValue({ ...status, ready: false });
  await expect(
    productAnswer(coordinator, { kind: 'cache-pin', root, pinned: true }, gallery)
  ).resolves.toEqual({ success: true, result: { kind: 'accepted', requestId: routeRequestId } });
  expect(product).toHaveBeenCalledExactlyOnceWith(
    routeRequestId,
    { kind: 'native-prepare', root },
    'gallery'
  );
  product.mockClear();
  cache.root.mockResolvedValue({ ...status, pinned: false, ready: false });
  await expect(
    productAnswer(coordinator, { kind: 'cache-pin', root, pinned: false }, gallery)
  ).resolves.toMatchObject({
    success: true,
    result: { kind: 'cache-root', status: { pinned: false } },
  });
  expect(product).not.toHaveBeenCalled();
});
it('keeps pin intent when missing-byte preparation is refused and does not report offline success', async () => {
  const coordinator = routeCoordinator();
  const root = { rootKind: 'media' as const, rootId: 'asset' };
  cache.pin.mockResolvedValue(undefined);
  cache.root.mockResolvedValue({
    root,
    configured: true,
    pinned: true,
    ready: false,
    releaseAllowed: true,
  });
  vi.spyOn(coordinator, 'productCommand').mockRejectedValue(new Error('Executor unavailable'));
  await expect(
    productAnswer(coordinator, { kind: 'cache-pin', root, pinned: true }, gallery)
  ).resolves.toEqual({ success: false, error: 'Sync product command refused' });
  expect(cache.pin).toHaveBeenLastCalledWith(root, true);
});

it('admits only exact owned product pages for backup byte preparation', () => {
  const command = {
    kind: 'backup-prepare' as const,
    root: { rootKind: 'video-project' as const, rootId: 'project' },
  };
  expect(isSyncProductSenderAllowed(command, settings)).toBe(true);
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(true);
  for (const sender of [
    { ...settings, frameId: 1 },
    { ...gallery, documentLifecycle: 'prerender' as const },
    { url: 'https://untrusted.test/' },
  ])
    expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
});

it('admits local-only retirement only from the ordinary top-level Settings document', () => {
  const command: SyncProductCommand = {
    kind: 'connection-local-only',
    snapshotDigest: 'a'.repeat(64),
    expected: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
  };
  expect(isSyncProductSenderAllowed(command, settings)).toBe(true);
  for (const sender of [
    gallery,
    { ...settings, frameId: 1 },
    { ...settings, documentLifecycle: 'prerender' as const },
  ])
    expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
});

it('passes the reviewed catalog and connection identity through the Settings route', async () => {
  const coordinator = routeCoordinator();
  const retire = vi.spyOn(coordinator, 'localOnly').mockResolvedValue('delivered');
  const expected = { incarnation: routeRequestId, revision: 1 };
  const snapshotDigest = 'a'.repeat(64);
  await expect(
    productAnswer(coordinator, { kind: 'connection-local-only', expected, snapshotDigest })
  ).resolves.toEqual({ success: true, result: { kind: 'local-only', history: 'delivered' } });
  expect(retire).toHaveBeenCalledExactlyOnceWith(expected, snapshotDigest, routeRequestId);
});

it('requires fresh consent and a local copy for a project added before Settings disconnects', async () => {
  const expected = { incarnation: routeRequestId, revision: 1 };
  const scope = { spaceId: 'space', connectionGeneration: 7, profileCreatedAt: 4 };
  const metadata: SyncConnectionMetadata = {
    key: 'connection',
    version: 1,
    kind: 'sync-connection',
    phase: 'active',
    updateNonce: null,
    identity: expected,
    credentialId: routeRequestId,
    binding: {
      ...scope,
      provider: 'webdav',
      accountId: 'account',
      rootUrl: 'https://dav.example/root/',
    },
  };
  const snapshot: SyncExecutorSnapshot = {
    offscreenStartupId: 'startup',
    executorId: 'executor',
    executorRevision: 4,
    binding: { scope, authorization: expected },
    phase: 'idle',
    jobs: [],
    workspace: null,
  };
  const initial = { ...scope, key: 'active', version: 1, manifests: [] };
  const entry = createVideoProjectEntry({ name: 'Project B' });
  const root = { rootKind: 'video-project', rootId: entry.id };
  const envelope = parseRootEnvelope({
    descriptor: { ...root, metadataPath: 'Metadata/root.json', objectCount: 0, totalBytes: 0 },
    metadata: { entry, projectAssets: [], projectExports: [] },
    objects: [],
  });
  const { recordKey, recordText } = await createSyncAttempt(
    JSON.stringify({
      format: 'sniptale-sync-operation',
      version: 1,
      spaceId: scope.spaceId,
      operationId: 'later-project',
      ...root,
      kind: 'edit',
      parents: [],
      dependencies: [],
      envelope,
      objects: [],
    }),
    '20000000-0000-4000-8000-000000000003'
  );
  const published = {
    ...initial,
    manifests: [{ manifestKey: recordKey, size: new Blob([recordText]).size, text: recordText }],
  };
  const first = syncCatalogSnapshotDigest(initial, scope);
  const later = syncCatalogSnapshotDigest(published, scope);
  if (!first || !later || first === later) throw new Error('Missing fixture digest');
  let cached = first;
  let local = false;
  let temporaryFailure = false;
  const started = new Set<string>();
  const revokeConnection = vi.fn(async () => {
    metadata.phase = 'paused';
    metadata.identity = { ...expected, revision: 2 };
  });
  const completeLocalOnly = vi.fn(async () => 'delivered' as const);
  const coordinator = routeCoordinator({
    loadConnection: async () => metadata,
    ensureDocument: async () => 'startup',
    inspectExecutor: async (_startupId, challenge) => ({ kind: 'present', challenge, snapshot }),
    productExecutor: async ({ command }) => {
      const requestId = command.operationRequestId;
      if (command.kind === 'start') {
        expect(command.binding).toEqual({ scope, authorization: expected });
        expect(command.work).toEqual({ kind: 'catalog-refresh', bypassCache: true });
        expect(requestId).not.toBe(routeRequestId);
        started.add(requestId);
        if (!temporaryFailure) cached = later;
        snapshot.products = [
          {
            requestId,
            kind: 'catalog-refresh',
            state: temporaryFailure ? 'failed' : 'ready',
            failureCode: temporaryFailure ? 'temporary' : null,
          },
        ];
        return { success: true, result: { kind: 'accepted', requestId } };
      }
      const job = snapshot.products?.find((item) => item.requestId === requestId);
      if (!job) throw new Error('Unknown product operation');
      return {
        success: true,
        result: {
          kind: 'operation',
          job,
          completion: temporaryFailure
            ? null
            : { kind: 'catalog', count: 1, snapshotDigest: cached },
        },
      };
    },
    checkLocalOnly: async (_current, digest) => digest === cached && local,
    revokeConnection,
    stopExecutor: async () => ({ executorId: 'executor', executorRevision: 5 }),
    completeLocalOnly,
  });
  const retire = (snapshotDigest: string) =>
    productAnswer(coordinator, { kind: 'connection-local-only', expected, snapshotDigest });
  await expect(retire(first)).resolves.toEqual({
    success: true,
    result: { kind: 'local-only-refused', code: 'catalog-changed' },
  });
  expect(cached).toBe(later);
  await expect(retire(later)).resolves.toMatchObject({ success: false });
  local = true;
  temporaryFailure = true;
  await expect(retire(later)).resolves.toMatchObject({ success: false });
  expect(metadata.phase).toBe('active');
  expect(revokeConnection).not.toHaveBeenCalled();
  expect(completeLocalOnly).not.toHaveBeenCalled();
  temporaryFailure = false;
  await expect(retire(later)).resolves.toEqual({
    success: true,
    result: { kind: 'local-only', history: 'delivered' },
  });
  expect(started.size).toBe(4);
  expect(revokeConnection).toHaveBeenCalledExactlyOnceWith(expected, {
    binding: metadata.binding,
    snapshotDigest: later,
  });
  expect(completeLocalOnly).toHaveBeenCalledExactlyOnceWith(metadata, later);
});

it('allows Settings to prepare an absent catalog root only with native-preservation admission', () => {
  const selection = {
    rootKind: 'video-project' as const,
    rootId: 'project',
    operationId: 'op',
    sourceDigest: 'a'.repeat(64),
  };
  expect(
    isSyncProductSenderAllowed(
      { kind: 'replica-prepare', selection, preserveNative: true },
      settings
    )
  ).toBe(true);
  expect(isSyncProductSenderAllowed({ kind: 'replica-prepare', selection }, settings)).toBe(false);
});

it('preserves a shared locked command refusal through the product boundary', async () => {
  const { SecretProtectionLockedError } =
    await import('../../composition/persistence/secret-protection/model');
  const coordinator = routeCoordinator();
  vi.spyOn(coordinator, 'productCommand').mockRejectedValueOnce(new SecretProtectionLockedError());
  const response = await productAnswer(coordinator, {
    kind: 'catalog-refresh',
    bypassCache: false,
  });
  expect(response).toEqual({ success: false, error: 'secrets-locked' });
  expect(parseSyncProductResponse(response)).toEqual(response);
});

describe('checkpoint product admission', () => {
  it('restricts local policy and flush commands to ordinary Settings', () => {
    for (const command of [
      { kind: 'checkpoint-policy' },
      { kind: 'checkpoint-flush' },
      { kind: 'checkpoint-interval', intervalMs: 300000 },
    ] satisfies SyncProductCommand[]) {
      expect(isSyncProductSenderAllowed(command, settings)).toBe(true);
      for (const sender of [
        gallery,
        { url: 'https://host.test' },
        { ...settings, frameId: 1 },
        { ...settings, url: `${settings.url}?aiUnlock=1` },
      ])
        expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
    }
  });
  it('uses current native scope and identity, then wakes only after the durable command', async () => {
    const coordinator = routeCoordinator();
    const binding = { spaceId: 'space', profileCreatedAt: 1, connectionGeneration: 1 };
    const identity = { incarnation: routeRequestId, revision: 1 };
    nativeStatus.connection.mockResolvedValue({ binding, identity });
    checkpoints.read.mockResolvedValue(300000);
    checkpoints.interval.mockResolvedValue({ intervalMs: 60000, updated: 2 });
    checkpoints.flush.mockResolvedValue({ updated: 2, alreadyDue: 1 });
    const wake = vi.fn(() => {
      throw new Error('Missed advisory wakeup');
    });
    configureSyncProductRoute(coordinator, wake);
    await expect(productAnswer(coordinator, { kind: 'checkpoint-policy' })).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-policy', intervalMs: 300000 },
    });
    expect(checkpoints.read).toHaveBeenLastCalledWith(binding);
    expect(wake).not.toHaveBeenCalled();
    await expect(
      productAnswer(coordinator, { kind: 'checkpoint-interval', intervalMs: 60000 })
    ).resolves.toEqual({ success: true, result: { kind: 'checkpoint-policy', intervalMs: 60000 } });
    expect(checkpoints.interval).toHaveBeenLastCalledWith(binding, 60000);
    await expect(productAnswer(coordinator, { kind: 'checkpoint-flush' })).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-flushed', updated: 2, alreadyDue: 1 },
    });
    expect(checkpoints.flush).toHaveBeenLastCalledWith(binding, identity);
    expect(wake).toHaveBeenCalledTimes(2);
    checkpoints.flush.mockRejectedValueOnce(new Error('Native admission refused'));
    await expect(productAnswer(coordinator, { kind: 'checkpoint-flush' })).resolves.toEqual({
      success: false,
      error: 'Sync product command refused',
    });
    expect(wake).toHaveBeenCalledTimes(2);
    nativeStatus.connection.mockResolvedValue(null);
    await expect(productAnswer(coordinator, { kind: 'checkpoint-flush' })).resolves.toEqual({
      success: false,
      error: 'Sync product command refused',
    });
  });
});

describe('due-only checkpoint wake admission', () => {
  const command = { kind: 'checkpoint-wake' } as const;
  it('admits only active top-level product documents', () => {
    for (const sender of [
      settings,
      gallery,
      ...['editor', 'scenario-editor'].map((page) => ({
        url: `chrome-extension://test/apps/extension/src/${page}/index.html`,
        frameId: 0,
      })),
    ]) {
      expect(isSyncProductSenderAllowed(command, sender)).toBe(true);
      expect(isSyncProductSenderAllowed(command, { ...sender, frameId: 1 })).toBe(false);
      expect(isSyncProductSenderAllowed(command, { ...sender, documentLifecycle: 'cached' })).toBe(
        false
      );
      expect(isSyncProductSenderAllowed(command, { url: sender.url })).toBe(false);
    }
    for (const sender of [
      { url: 'https://host.test', frameId: 0 },
      { ...settings, url: `${settings.url}?aiUnlock=1` },
      { ...gallery, url: gallery.url.replace('//test/', '//other/') },
      { frameId: 0 },
    ])
      expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
  });
  it('only requests the configured retry wake without native policy or product execution', async () => {
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    const wake = vi.fn();
    configureSyncProductRoute(coordinator, wake);
    nativeStatus.connection.mockClear();
    checkpoints.read.mockClear();
    checkpoints.interval.mockClear();
    checkpoints.flush.mockClear();
    await expect(productAnswer(coordinator, command, gallery)).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-woken' },
    });
    expect(wake).toHaveBeenCalledOnce();
    expect(nativeStatus.connection).not.toHaveBeenCalled();
    expect(checkpoints.read).not.toHaveBeenCalled();
    expect(checkpoints.interval).not.toHaveBeenCalled();
    expect(checkpoints.flush).not.toHaveBeenCalled();
    expect(product).not.toHaveBeenCalled();
  });
  it('does not wake a replacement coordinator and preserves alarm recovery after missed callbacks', async () => {
    const previous = routeCoordinator();
    const current = routeCoordinator();
    const wake = vi.fn(() => {
      throw new Error('Missed wake');
    });
    configureSyncProductRoute(current, wake);
    await expect(productAnswer(previous, command)).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-woken' },
    });
    expect(wake).not.toHaveBeenCalled();
    await expect(productAnswer(current, command)).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-woken' },
    });
    expect(wake).toHaveBeenCalledOnce();
    configureSyncProductRoute(current);
    await expect(productAnswer(current, command)).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-woken' },
    });
  });
});

it('refuses an unconfigured checkpoint wake without claiming publication or starting work', () => {
  const response = vi.fn();
  expect(
    routeSyncProductCommand(
      {
        type: MessageType.SYNC_PRODUCT_COMMAND,
        requestId: routeRequestId,
        command: { kind: 'checkpoint-wake' },
      },
      settings,
      response,
      null
    )
  ).toBe(true);
  expect(response).toHaveBeenCalledWith({ success: false, error: 'Sync product command refused' });
});

describe('exact checkpoint exit admission', () => {
  const receipt = { rootKind: 'media' as const, rootId: 'image', revision: routeRequestId };
  const image = { url: 'chrome-extension://test/apps/extension/src/editor/index.html', frameId: 0 };
  it('binds exit root families to active top-level document owners', () => {
    const owners = [
      { sender: image, kinds: ['media'] },
      {
        sender: {
          url: 'chrome-extension://test/apps/extension/src/video-editor/index.html',
          frameId: 0,
        },
        kinds: [],
      },
      {
        sender: {
          url: 'chrome-extension://test/apps/extension/src/scenario-editor/index.html',
          frameId: 0,
        },
        kinds: ['scenario-project'],
      },
      { sender: gallery, kinds: ['media', 'video-review'] },
    ];
    for (const { sender, kinds } of owners) {
      for (const rootKind of [
        'media',
        'video-project',
        'scenario-project',
        'video-review',
      ] as const) {
        const command: SyncProductCommand = {
          kind: 'checkpoint-exit',
          receipt: { ...receipt, rootKind },
        };
        expect(isSyncProductSenderAllowed(command, sender)).toBe(kinds.includes(rootKind));
        expect(isSyncProductSenderAllowed(command, { ...sender, frameId: 1 })).toBe(false);
        expect(isSyncProductSenderAllowed(command, { url: sender.url })).toBe(false);
        expect(
          isSyncProductSenderAllowed(command, { ...sender, documentLifecycle: 'cached' })
        ).toBe(false);
      }
    }
    for (const sender of [
      settings,
      { ...settings, url: `${settings.url}?aiUnlock=1` },
      { url: 'https://host.test', frameId: 0 },
      { ...image, url: image.url.replace('//test/', '//other/') },
    ])
      expect(isSyncProductSenderAllowed({ kind: 'checkpoint-exit', receipt }, sender)).toBe(false);
  });
  it('derives current exit authority and wakes only after durable intent', async () => {
    const coordinator = routeCoordinator();
    const binding = { spaceId: 'current-space', profileCreatedAt: 4, connectionGeneration: 7 };
    const identity = { incarnation: routeRequestId, revision: 9 };
    nativeStatus.connection.mockResolvedValue({ binding, identity });
    let finish!: (value: { outcome: 'requested' }) => void;
    const durable = new Promise<{ outcome: 'requested' }>((resolve) => {
      finish = resolve;
    });
    checkpoints.exit.mockReturnValueOnce(durable);
    const wake = vi.fn(() => {
      throw new Error('Missed advisory wake');
    });
    configureSyncProductRoute(coordinator, wake);
    const result = productAnswer(coordinator, { kind: 'checkpoint-exit', receipt }, image);
    await Promise.resolve();
    expect(checkpoints.exit).toHaveBeenLastCalledWith(binding, identity, receipt);
    expect(wake).not.toHaveBeenCalled();
    finish({ outcome: 'requested' });
    await expect(result).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-exit', outcome: 'requested' },
    });
    expect(wake).toHaveBeenCalledOnce();
  });
  it('preserves paused exit intent without product or network execution', async () => {
    const coordinator = routeCoordinator();
    const binding = { spaceId: 'space', profileCreatedAt: 1, connectionGeneration: 1 };
    const identity = { incarnation: routeRequestId, revision: 1 };
    nativeStatus.connection.mockResolvedValue({ binding, identity, phase: 'paused' });
    checkpoints.exit.mockResolvedValueOnce({ outcome: 'already-due' });
    const product = vi.spyOn(coordinator, 'productCommand');
    const wake = vi.fn();
    configureSyncProductRoute(coordinator, wake);
    await expect(
      productAnswer(coordinator, { kind: 'checkpoint-exit', receipt }, image)
    ).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-exit', outcome: 'already-due' },
    });
    expect(checkpoints.exit).toHaveBeenLastCalledWith(binding, identity, receipt);
    expect(product).not.toHaveBeenCalled();
    expect(wake).toHaveBeenCalledOnce();
  });
  it('does not wake for stale missing or unconfigured exit intent', async () => {
    const coordinator = routeCoordinator();
    const wake = vi.fn();
    configureSyncProductRoute(coordinator, wake);
    const binding = { spaceId: 'space', profileCreatedAt: 1, connectionGeneration: 1 };
    const identity = { incarnation: routeRequestId, revision: 1 };
    nativeStatus.connection.mockResolvedValue({ binding, identity });
    checkpoints.flush.mockClear();
    checkpoints.exit.mockClear();
    for (const outcome of ['stale', 'not-pending'] as const) {
      checkpoints.exit.mockResolvedValueOnce({ outcome });
      await expect(
        productAnswer(coordinator, { kind: 'checkpoint-exit', receipt }, image)
      ).resolves.toEqual({ success: true, result: { kind: 'checkpoint-exit', outcome } });
    }
    nativeStatus.connection.mockResolvedValue(null);
    await expect(
      productAnswer(coordinator, { kind: 'checkpoint-exit', receipt }, image)
    ).resolves.toEqual({
      success: true,
      result: { kind: 'checkpoint-exit', outcome: 'unconfigured' },
    });
    expect(checkpoints.exit).toHaveBeenCalledTimes(2);
    expect(checkpoints.flush).not.toHaveBeenCalled();
    expect(wake).not.toHaveBeenCalled();
  });
  it('does not wake a replacement coordinator or a failed native intent', async () => {
    const old = routeCoordinator();
    const current = routeCoordinator();
    const wake = vi.fn();
    configureSyncProductRoute(current, wake);
    nativeStatus.connection.mockResolvedValue({
      binding: { spaceId: 'space', profileCreatedAt: 1, connectionGeneration: 1 },
      identity: { incarnation: routeRequestId, revision: 1 },
    });
    checkpoints.exit.mockResolvedValueOnce({ outcome: 'requested' });
    await expect(
      productAnswer(old, { kind: 'checkpoint-exit', receipt }, image)
    ).resolves.toMatchObject({ success: true });
    checkpoints.exit.mockRejectedValueOnce(new Error('Native intent refused'));
    await expect(
      productAnswer(current, { kind: 'checkpoint-exit', receipt }, image)
    ).resolves.toEqual({ success: false, error: 'Sync product command refused' });
    expect(wake).not.toHaveBeenCalled();
  });
});

it('refuses exit ingress from Settings and wrong editor families before native reads', async () => {
  const coordinator = routeCoordinator();
  const command: SyncProductCommand = {
    kind: 'checkpoint-exit',
    receipt: { rootKind: 'video-review', rootId: 'review', revision: routeRequestId },
  };
  nativeStatus.connection.mockClear();
  checkpoints.exit.mockClear();
  for (const sender of [
    settings,
    { ...gallery, frameId: 1 },
    { url: 'chrome-extension://test/apps/extension/src/editor/index.html', frameId: 0 },
    { url: 'https://host.test', frameId: 0 },
  ])
    await expect(productAnswer(coordinator, command, sender)).resolves.toEqual({
      success: false,
      error: 'Sync product command refused',
    });
  expect(nativeStatus.connection).not.toHaveBeenCalled();
  expect(checkpoints.exit).not.toHaveBeenCalled();
});
it('admits only runtime status and manual flush from an exact popup document', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  try {
    const popup = {
      id: 'test',
      documentId: 'popup-document',
      frameId: 0,
      documentLifecycle: 'active' as const,
      url: 'chrome-extension://test/apps/extension/src/popup/index.html',
    };
    expect(isSyncProductSenderAllowed({ kind: 'runtime-status' }, popup)).toBe(true);
    expect(isSyncProductSenderAllowed({ kind: 'checkpoint-flush' }, popup)).toBe(true);
    for (const command of [
      { kind: 'status' },
      { kind: 'checkpoint-wake' },
      { kind: 'checkpoint-policy' },
      { kind: 'cache-status' },
      { kind: 'catalog-refresh', bypassCache: false },
    ] as const)
      expect(isSyncProductSenderAllowed(command, popup)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('refuses popup lookalikes and privileged verbs before invoking the observer', async () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  try {
    const coordinator = routeCoordinator();
    const read = vi.fn();
    configureSyncProductRoute(coordinator, undefined, read);
    const popup = {
      id: 'test',
      documentId: 'popup-document',
      frameId: 0,
      url: 'chrome-extension://test/apps/extension/src/popup/index.html',
    };
    for (const candidate of [
      { ...popup, id: 'other' },
      { ...popup, tab: { id: 1 } as chrome.tabs.Tab },
      { ...popup, frameId: 1 },
      { ...popup, documentLifecycle: 'cached' as const },
      { ...popup, url: popup.url + '?fake=1' },
      { ...popup, url: popup.url + '#fake' },
      settings,
    ])
      expect(isSyncProductSenderAllowed({ kind: 'runtime-status' }, candidate)).toBe(false);
    expect(read).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
it('returns only the configured readonly projection and refuses stale observer completion', async () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  try {
    const coordinator = routeCoordinator();
    const popup = {
      id: 'test',
      documentId: 'popup-document',
      frameId: 0,
      url: 'chrome-extension://test/apps/extension/src/popup/index.html',
    };
    const status = {
      configuration: 'unconfigured' as const,
      connection: null,
      localPublication: 'unknown' as const,
      activity: 'unknown' as const,
      remote: { knowledge: 'unknown' as const },
      protection: 'unknown' as const,
      issue: null,
      repair: null,
    };
    const read = vi.fn(async () => status);
    configureSyncProductRoute(coordinator, undefined, read);
    const product = vi.spyOn(coordinator, 'productCommand');
    nativeStatus.connection.mockClear();
    checkpoints.flush.mockClear();
    expect(await productAnswer(coordinator, { kind: 'runtime-status' }, popup)).toEqual({
      success: true,
      result: { kind: 'runtime-status', status },
    });
    expect(product).not.toHaveBeenCalled();
    expect(nativeStatus.connection).not.toHaveBeenCalled();
    expect(checkpoints.flush).not.toHaveBeenCalled();
    let complete: ((value: typeof status) => void) | undefined;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        })
    );
    const pending = productAnswer(coordinator, { kind: 'runtime-status' }, popup);
    configureSyncProductRoute(routeCoordinator());
    if (!complete) throw new Error('Observer not entered');
    complete(status);
    expect(await pending).toEqual({ success: false, error: 'Sync product command refused' });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('admits the observed native action popup without optional document or frame fields', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  try {
    const popup = {
      id: 'test',
      url: 'chrome-extension://test/apps/extension/src/popup/index.html',
    };
    expect(isSyncProductSenderAllowed({ kind: 'runtime-status' }, popup)).toBe(true);
    expect(isSyncProductSenderAllowed({ kind: 'checkpoint-flush' }, popup)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('routes selected JOIN with the exact discovery identity before starting preparation', async () => {
  const coordinator = routeCoordinator();
  const source = { kind: 'join' as const, identity: routeSource.identity };
  const expected = {
    spaceId: routeRequestId,
    bootstrapId: routeRequestId,
    fingerprint: 'a'.repeat(64),
  };
  const select = vi.spyOn(coordinator, 'selectWorkspace').mockResolvedValue(source);
  const start = vi
    .spyOn(coordinator, 'startWorkspace')
    .mockResolvedValue({ executorId: routeRequestId, executorRevision: 1 });
  await expect(
    productAnswer(coordinator, {
      kind: 'workspace-join',
      source,
      prefix: 'Workspace/',
      expected,
      authentication: routeAuthentication,
    })
  ).resolves.toEqual({ success: true, result: { kind: 'accepted', requestId: routeRequestId } });
  expect(select).toHaveBeenCalledExactlyOnceWith({ source, prefix: 'Workspace/', expected });
  expect(select).toHaveBeenCalledBefore(start);
  expect(start).toHaveBeenCalledExactlyOnceWith({
    source,
    authentication: routeAuthentication,
    requestId: routeRequestId,
  });
  expect(
    isSyncProductSenderAllowed(
      {
        kind: 'workspace-discover',
        rootUrl: 'https://dav.test/',
        accountId: 'alice',
        authentication: routeAuthentication,
        previous: null,
      },
      gallery
    )
  ).toBe(false);
});

it('starts saved Scenario HTML only from Gallery while preserving Settings job control', () => {
  const command: SyncProductCommand = {
    kind: 'scenario-export-prepare',
    projectId: 'scenario',
    exportId: 'saved-html',
  };
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(true);
  for (const sender of [
    settings,
    { url: 'chrome-extension://test/apps/extension/src/scenario-editor/index.html', frameId: 0 },
    { url: 'chrome-extension://test/apps/extension/src/editor/index.html', frameId: 0 },
    { id: 'test', url: 'chrome-extension://test/apps/extension/src/popup/index.html' },
  ])
    expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
  expect(isSyncProductSenderAllowed({ kind: 'inspect', requestId: routeRequestId }, settings)).toBe(
    true
  );
  expect(isSyncProductSenderAllowed({ kind: 'cancel', requestId: routeRequestId }, settings)).toBe(
    true
  );
});

it('starts the whole Library batch only from Gallery and permits Settings observation only', () => {
  const command: SyncProductCommand = {
    kind: 'library-backup-prepare',
    expected: { incarnation: routeRequestId, revision: 1 },
    options: {
      includeDrafts: false,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: true,
      scope: 'all',
    },
  };
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(true);
  for (const candidate of [
    settings,
    { url: 'chrome-extension://test/apps/extension/src/editor/index.html', frameId: 0 },
    { url: 'chrome-extension://test/apps/extension/src/scenario-editor/index.html', frameId: 0 },
    { url: 'chrome-extension://test/apps/extension/src/video-editor/index.html', frameId: 0 },
    { id: 'test', url: 'chrome-extension://test/apps/extension/src/popup/index.html' },
  ])
    expect(isSyncProductSenderAllowed(command, candidate)).toBe(false);
  expect(isSyncProductSenderAllowed({ kind: 'inspect', requestId: routeRequestId }, settings)).toBe(
    true
  );
  expect(isSyncProductSenderAllowed({ kind: 'cancel', requestId: routeRequestId }, settings)).toBe(
    true
  );
});

it('limits connection credential replacement to canonical top-level Settings', () => {
  const command = {
    kind: 'connection-authentication' as const,
    expected: { incarnation: routeRequestId, revision: 1 },
    authentication: routeAuthentication,
  };
  expect(isSyncProductSenderAllowed(command, settings)).toBe(true);
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(false);
  expect(isSyncProductSenderAllowed(command, { ...settings, frameId: 1 })).toBe(false);
});

it('limits native connection resume to canonical Settings', () => {
  const command = {
    kind: 'connection-resume' as const,
    expected: { incarnation: routeRequestId, revision: 1 },
  };
  expect(isSyncProductSenderAllowed(command, settings)).toBe(true);
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(false);
  expect(isSyncProductSenderAllowed(command, { ...settings, frameId: 1 })).toBe(false);
});

describe('standalone Review sync admission', () => {
  const page = 'chrome-extension://test/apps/extension/src/video-editor/index.html';
  const editor = { id: 'test', documentId: 'doc', frameId: 0, url: page + '?workspaceId=a' };
  const media = { ...editor, url: page + '?mediaId=recording:a' };
  const root = { rootKind: 'video-review' as const, rootId: 'a' };
  const original = { rootKind: 'media' as const, rootId: 'recording:a' };
  const expected = { incarnation: routeRequestId, revision: 1 };
  const selected = { mediaAssetIds: ['a'], scenarioProjectIds: [], videoProjectIds: [] };
  const options = {
    scope: 'selected' as const,
    selected,
    includeDrafts: true,
    includeSourceMetadata: true,
    includeTelemetry: true,
    includeWebSnapshots: true,
  };
  beforeEach(() => {
    vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  });
  afterEach(() => vi.unstubAllGlobals());

  const project = { aggregateId: 'a', lifecycle: {}, unavailableReason: null };
  beforeEach(() => {
    reviews.summaries.mockReset().mockResolvedValue([project]);
    reviews.media.mockReset().mockResolvedValue({ id: original.rootId, mimeType: 'video/webm' });
    reviews.retained.mockReset();
    reviews.card
      .mockReset()
      .mockImplementation(async (selection: typeof root | typeof original) => ({
        kind: selection.rootKind === 'media' ? 'video' : 'video-review',
        mimeType: 'video/webm',
        selection,
      }));
  });

  it('prepares the video and Review chosen on the start page and scopes observations to that document', async () => {
    const start = { ...editor, url: page };
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    for (const picked of [original, root]) {
      const selection = { ...picked, operationId: 'op', sourceDigest: 'f'.repeat(64) };
      for (const command of [
        { kind: 'replica-prepare', selection, preserveNative: true },
        { kind: 'native-prepare', root: picked, fromPicker: true },
      ] as const) {
        product.mockImplementationOnce(async (requestId) => ({
          success: true,
          result: { kind: 'accepted', requestId },
        }));
        const response = await productAnswer(coordinator, command, start);
        const requestId = product.mock.calls.at(-1)![0];
        expect(requestId).not.toBe(routeRequestId);
        expect(response).toEqual({ success: true, result: { kind: 'accepted', requestId } });
        const job = { requestId, kind: command.kind, state: 'running' as const, failureCode: null };
        const observe = { kind: 'inspect' as const, requestId };
        const cancel = { kind: 'cancel' as const, requestId };
        expect(isSyncProductSenderAllowed(cancel, start)).toBe(true);
        for (const verb of [observe, cancel]) {
          expect(isSyncProductSenderAllowed({ ...verb, advisory: true }, start)).toBe(false);
          for (const sender of [start, editor])
            expect(isSyncProductSenderAllowed(verb, { ...sender, documentId: 'other' })).toBe(
              false
            );
        }
        product.mockResolvedValueOnce({
          success: true,
          result: { kind: 'operation', job, completion: null },
        });
        await expect(productAnswer(coordinator, observe, start)).resolves.toMatchObject({
          success: true,
        });
        product.mockResolvedValueOnce({
          success: true,
          result: { kind: 'operation', job: { ...job, kind: 'backup-prepare' }, completion: null },
        });
        await expect(productAnswer(coordinator, observe, start)).resolves.toMatchObject({
          success: false,
        });
        const completion =
          command.kind === 'replica-prepare'
            ? { kind: 'replica' as const, selection }
            : { kind: 'native' as const, root: picked };
        product.mockResolvedValueOnce({
          success: true,
          result: { kind: 'operation', job: { ...job, state: 'ready' }, completion },
        });
        await expect(productAnswer(coordinator, observe, start)).resolves.toMatchObject({
          success: true,
          result: { completion },
        });
        expect(isSyncProductSenderAllowed(observe, start)).toBe(false);
        expect(isSyncProductSenderAllowed(cancel, start)).toBe(false);
      }
    }
  });

  const preview = {
    kind: 'file-read',
    selection: { ...original, operationId: 'op', sourceDigest: 'f'.repeat(64) },
    exportId: null,
    usage: { bytes: 0, objects: 0 },
    channelId: routeRequestId,
  } as const;

  it('admits preview of the selected video before navigation and rejects non-startable catalog entries', async () => {
    const start = { ...editor, url: page };
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    const replica = {
      kind: 'replica-prepare' as const,
      selection: preview.selection,
      preserveNative: true as const,
    };
    for (const patch of [
      null,
      { kind: 'image', mimeType: 'image/png' },
      { kind: 'audio' },
      { mimeType: 'audio/webm' },
      { auxiliaryRecording: true },
      { recordingGroup: { role: 'webcam' } },
      { lifecycle: { trashedAt: 0 } },
      { lifecycle: { storageClass: 'temporary' } },
    ]) {
      for (const request of [preview, replica]) {
        reviews.card.mockResolvedValueOnce(
          patch && { kind: 'video', mimeType: 'video/webm', ...patch }
        );
        await expect(productAnswer(coordinator, request, start)).resolves.toMatchObject({
          success: false,
        });
        expect(reviews.card).toHaveBeenLastCalledWith(preview.selection);
      }
    }
    for (const lifecycle of [{ trashedAt: 0 }, { storageClass: 'temporary' }]) {
      reviews.card.mockResolvedValueOnce({ kind: 'video-review', lifecycle });
      const selection = { ...preview.selection, ...root };
      await expect(
        productAnswer(coordinator, { ...replica, selection }, start)
      ).resolves.toMatchObject({ success: false });
      expect(reviews.card).toHaveBeenLastCalledWith(selection);
    }
    expect(product).not.toHaveBeenCalled();
    product.mockImplementationOnce(async (requestId) => ({
      success: true,
      result: { kind: 'accepted', requestId },
    }));
    await expect(productAnswer(coordinator, preview, start)).resolves.toMatchObject({
      success: true,
    });
    const requestId = product.mock.calls[0]![0];
    const completion = {
      kind: 'file' as const,
      size: 7,
      digest: 'd'.repeat(64),
      usage: { objects: 1, bytes: 7 },
    };
    const job = { requestId, kind: preview.kind, state: 'ready' as const, failureCode: null };
    product.mockResolvedValueOnce({
      success: true,
      result: { kind: 'operation', job, completion },
    });
    await expect(
      productAnswer(coordinator, { kind: 'inspect', requestId }, start)
    ).resolves.toMatchObject({
      success: true,
      result: { completion },
    });
  });

  it('drops Review picker grants on worker restart and refuses stale observations', async () => {
    const start = { ...editor, url: page };
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    product.mockResolvedValueOnce({
      success: true,
      result: { kind: 'accepted', requestId: routeRequestId },
    });
    await expect(productAnswer(coordinator, preview, start)).resolves.toMatchObject({
      success: false,
    });
    const refused = product.mock.calls[0]![0];
    expect(isSyncProductSenderAllowed({ kind: 'cancel', requestId: refused }, start)).toBe(false);

    product.mockImplementationOnce(async (requestId) => ({
      success: true,
      result: { kind: 'accepted', requestId },
    }));
    await expect(productAnswer(coordinator, preview, start)).resolves.toMatchObject({
      success: true,
    });
    const requestId = product.mock.calls[1]![0];
    vi.resetModules();
    const restarted = await import('./product-route');
    expect(restarted.isSyncProductSenderAllowed(preview, start)).toBe(true);
    for (const kind of ['inspect', 'cancel'] as const) {
      const command = { kind, requestId };
      expect(isSyncProductSenderAllowed(command, start)).toBe(true);
      expect(restarted.isSyncProductSenderAllowed(command, start)).toBe(false);
    }
    expect(product).toHaveBeenCalledTimes(2);
  });

  it('keeps concurrent Review selections separate when another document replays the caller or settled ID', async () => {
    const first = { ...editor, url: page };
    const second = { ...first, documentId: 'second' };
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    let acknowledge!: () => void;
    let entered!: (value: string) => void;
    const pending = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    const issued = new Promise<string>((resolve) => {
      entered = resolve;
    });
    const accept = (requestId: string) =>
      ({ success: true, result: { kind: 'accepted', requestId } }) as const;
    product
      .mockImplementationOnce(async (id) => {
        entered(id);
        await pending;
        return accept(id);
      })
      .mockImplementation(async (id) => accept(id));
    const reply = productAnswer(coordinator, preview, first);
    const firstId = await issued;
    await expect(productAnswer(coordinator, preview, second)).resolves.toMatchObject({
      success: true,
    });
    const nextId = product.mock.calls[1]![0];
    expect(nextId).not.toBe(firstId);
    acknowledge();
    await expect(reply).resolves.toEqual(accept(firstId));
    const replay = (requestId: string) =>
      new Promise<unknown>((resolve) => {
        expect(
          routeSyncProductCommand(
            { type: MessageType.SYNC_PRODUCT_COMMAND, requestId, command: preview },
            second,
            resolve,
            coordinator
          )
        ).toBe(true);
      });
    await expect(replay(firstId)).resolves.toMatchObject({ success: true });
    expect(product.mock.calls[2]![0]).not.toBe(firstId);
    product.mockResolvedValueOnce(accept(firstId));
    await expect(replay(firstId)).resolves.toMatchObject({ success: false });
    for (const kind of ['inspect', 'cancel'] as const) {
      expect(isSyncProductSenderAllowed({ kind, requestId: firstId }, first)).toBe(true);
      expect(isSyncProductSenderAllowed({ kind, requestId: firstId }, second)).toBe(false);
      expect(isSyncProductSenderAllowed({ kind, requestId: nextId }, first)).toBe(false);
      expect(isSyncProductSenderAllowed({ kind, requestId: nextId }, second)).toBe(true);
    }
  });

  it('refuses unrelated work and withdrawn picker choices before Review navigation', async () => {
    const start = { ...editor, url: page };
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    const selection = { ...original, operationId: 'op', sourceDigest: 'a'.repeat(64) };
    const replica = { kind: 'replica-prepare' as const, selection, preserveNative: true as const };
    const denied: SyncProductCommand[] = [
      { kind: 'native-prepare', root: original },
      { kind: 'replica-prepare', selection },
      { ...replica, selection: { ...selection, rootKind: 'scenario-project' } },
      {
        kind: 'file-read',
        selection: { ...selection, rootKind: 'scenario-project' },
        channelId: routeRequestId,
        exportId: 'private',
        usage: { bytes: 0, objects: 0 },
      },
      { kind: 'library-backup-prepare', expected, options },
      { kind: 'inspect', requestId: routeRequestId },
      { kind: 'cancel', requestId: routeRequestId },
      { kind: 'status' },
    ];
    for (const command of denied) expect(isSyncProductSenderAllowed(command, start)).toBe(false);
    for (const patch of [
      { frameId: 1 },
      { id: 'other' },
      { url: page + '#other' },
      { documentId: '' },
    ])
      expect(isSyncProductSenderAllowed(replica, { ...start, ...patch })).toBe(false);
    for (const entry of [
      { mimeType: 'image/png' },
      { savedIndependently: false },
      { lifecycle: { trashedAt: 0 } },
      { recordingGroup: { role: 'webcam' } },
    ]) {
      reviews.media.mockResolvedValueOnce({
        id: original.rootId,
        mimeType: 'video/webm',
        ...entry,
      });
      await expect(
        productAnswer(
          coordinator,
          { kind: 'native-prepare', root: original, fromPicker: true },
          start
        )
      ).resolves.toMatchObject({ success: false });
    }
    reviews.summaries.mockResolvedValueOnce([{ ...project, lifecycle: { trashedAt: 0 } }]);
    await expect(
      productAnswer(coordinator, { kind: 'native-prepare', root, fromPicker: true }, start)
    ).resolves.toMatchObject({ success: false });
    expect(product).not.toHaveBeenCalled();
  });

  it('requires a current Review before preparing a selected project or its backup', async () => {
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand').mockResolvedValue({
      success: true,
      result: { kind: 'accepted', requestId: routeRequestId },
    });
    for (const result of [
      [],
      [{ ...project, aggregateId: 'b' }],
      [{ ...project, unavailableReason: 'missing-source' }],
      [{ ...project, lifecycle: { trashedAt: 0 } }],
    ]) {
      reviews.summaries.mockResolvedValue(result);
      for (const command of [
        { kind: 'native-prepare', root },
        { kind: 'library-backup-prepare', expected, options },
      ] as const) {
        await expect(productAnswer(coordinator, command, editor)).resolves.toMatchObject({
          success: false,
        });
      }
    }
    expect(product).not.toHaveBeenCalled();
    expect(reviews.media).not.toHaveBeenCalled();
  });

  it('checks original kind and availability before requesting native preparation', async () => {
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand').mockResolvedValue({
      success: true,
      result: { kind: 'accepted', requestId: routeRequestId },
    });
    const command = { kind: 'native-prepare' as const, root: original };
    for (const entry of [
      null,
      { mimeType: 'image/png' },
      { lifecycle: { trashedAt: 0 } },
      { recordingGroup: { role: 'webcam' } },
      { savedIndependently: false },
    ]) {
      reviews.media.mockResolvedValueOnce(
        entry && { id: original.rootId, mimeType: 'video/webm', ...entry }
      );
      reviews.retained.mockResolvedValue([]);
      await expect(productAnswer(coordinator, command, media)).resolves.toMatchObject({
        success: false,
      });
    }
    expect(product).not.toHaveBeenCalled();
    await expect(productAnswer(coordinator, command, media)).resolves.toMatchObject({
      success: true,
    });
    expect(product).toHaveBeenCalledOnce();
  });

  it('prepares only the selected source or workspace and binds the exit receipt to it', () => {
    for (const [owner, target, foreign] of [
      [editor, root, original],
      [media, original, root],
    ] as const) {
      expect(isSyncProductSenderAllowed({ kind: 'checkpoint-wake' }, owner)).toBe(true);
      for (const candidate of [
        target,
        foreign,
        { ...target, rootId: 'b' },
        { ...target, rootKind: 'video-project' as const },
      ]) {
        expect(isSyncProductSenderAllowed({ kind: 'native-prepare', root: candidate }, owner)).toBe(
          candidate === target
        );
        const receipt = { ...candidate, revision: routeRequestId };
        expect(isSyncProductSenderAllowed({ kind: 'checkpoint-exit', receipt }, owner)).toBe(
          candidate === target
        );
      }
    }
    for (const patch of [
      { frameId: 1 },
      { id: 'other' },
      { documentId: '' },
      { documentLifecycle: 'cached' as const },
      { url: page + '?project=a' },
      { url: page },
      { url: page + '?workspaceId=a&id=b' },
    ])
      expect(
        isSyncProductSenderAllowed({ kind: 'native-prepare', root }, { ...editor, ...patch })
      ).toBe(false);
  });

  it('admits one saved Review backup and no broader Library or connection commands', async () => {
    const backup = { kind: 'library-backup-prepare' as const, expected, options };
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand').mockResolvedValue({
      success: true,
      result: { kind: 'accepted', requestId: routeRequestId },
    });
    await expect(productAnswer(coordinator, backup, editor)).resolves.toMatchObject({
      success: true,
    });
    expect(product).toHaveBeenCalledExactlyOnceWith(routeRequestId, backup, 'gallery');
    expect(isSyncProductSenderAllowed(backup, media)).toBe(false);
    for (const selection of [
      { ...selected, mediaAssetIds: ['b'] },
      { ...selected, mediaAssetIds: ['a', 'b'] },
      { ...selected, videoProjectIds: ['a'] },
      { ...selected, scenarioProjectIds: ['a'] },
    ])
      expect(
        isSyncProductSenderAllowed(
          { ...backup, options: { ...options, selected: selection } },
          editor
        )
      ).toBe(false);
    const denied: SyncProductCommand[] = [
      { ...backup, options: { ...options, scope: 'all' } },
      { ...backup, options: { ...options, requireFolders: true } },
      { kind: 'status' },
      { kind: 'backup-prepare', root },
      { kind: 'native-release', root },
      { kind: 'catalog-refresh', bypassCache: false },
      { kind: 'cancel', requestId: routeRequestId },
    ];
    for (const command of denied) expect(isSyncProductSenderAllowed(command, editor)).toBe(false);
  });

  it('withholds operations for other kinds and completion data for other projects', async () => {
    const coordinator = routeCoordinator();
    const product = vi.spyOn(coordinator, 'productCommand');
    const command = { kind: 'inspect' as const, requestId: routeRequestId };
    const job = { requestId: routeRequestId, state: 'ready' as const, failureCode: null };
    const library = { kind: 'library-backup' as const, expected, options };
    const native = { kind: 'native' as const, root };
    for (const [kind, completion, allowed] of [
      ['native-prepare', native, true],
      ['native-prepare', { ...native, root: original }, false],
      ['native-prepare', null, true],
      ['library-backup-prepare', library, true],
      ['library-backup-prepare', { ...library, options: { ...options, scope: 'all' } }, false],
      ['replica-prepare', null, false],
    ] as const) {
      product.mockResolvedValueOnce({
        success: true,
        result: { kind: 'operation', job: { ...job, kind }, completion },
      });
      await expect(productAnswer(coordinator, command, editor)).resolves.toMatchObject({
        success: allowed,
      });
    }
  });
});

it('keeps saved HTML reads in the Library and rejects remote paths from other documents', () => {
  const command: SyncProductCommand = {
    kind: 'file-read',
    channelId: routeRequestId,
    exportId: 'saved',
    usage: { objects: 0, bytes: 0 },
    selection: {
      rootKind: 'scenario-project',
      rootId: 'guide',
      operationId: 'op',
      sourceDigest: 'a'.repeat(64),
    },
  };
  expect(isSyncProductSenderAllowed(command, gallery)).toBe(true);
  for (const sender of [
    settings,
    { ...gallery, frameId: 1 },
    { ...gallery, url: 'https://test.invalid/' },
  ])
    expect(isSyncProductSenderAllowed(command, sender)).toBe(false);
});

it('plans the S3 address without exposing any credentials in intent or acceptance', async () => {
  const coordinator = routeCoordinator();
  const plan = vi.spyOn(coordinator, 'planWorkspace').mockResolvedValue(routeSource);
  const start = vi.spyOn(coordinator, 'startWorkspace').mockResolvedValue({
    executorId: routeRequestId,
    executorRevision: 1,
  });
  const s3 = {
    endpoint: 'https://store.example',
    region: 'auto',
    bucket: 'sample',
    addressing: 'path' as const,
  };
  const authentication = {
    kind: 's3' as const,
    accessKeyId: 'sample',
    secretAccessKey: 'test-only',
  };
  const parentUrl = 'https://store.example/sample/';
  const result = await productAnswer(coordinator, {
    kind: 'workspace-create',
    s3,
    parentUrl,
    accountId: 's3',
    authentication,
  });
  expect(plan).toHaveBeenCalledExactlyOnceWith({
    kind: 'allocation',
    s3,
    parentUrl,
    accountId: 's3',
  });
  expect(start).toHaveBeenCalledExactlyOnceWith({
    source: routeSource,
    requestId: routeRequestId,
    authentication,
  });
  expect(result).toEqual({
    success: true,
    result: { kind: 'accepted', requestId: routeRequestId },
  });
});

it('checks current Library documents again before editor preparation and keeps Settings private', async () => {
  const sender = {
    frameId: 7,
    url: 'chrome-extension://test/apps/extension/src/editor/index.html?assetId=asset',
    id: 'test',
    tab: { id: 8, url: gallery.url } as chrome.tabs.Tab,
    documentId: 'image',
    documentLifecycle: 'active' as const,
  };
  const page = { contextType: 'TAB', tabId: 8 };
  contexts
    .mockResolvedValueOnce([
      { ...page, documentId: 'top', documentUrl: gallery.url, frameId: 0 },
      { ...page, documentId: 'image', documentUrl: sender.url, frameId: 7 },
    ])
    .mockResolvedValueOnce([]);
  const command = { kind: 'native-prepare', root: { rootKind: 'media', rootId: 'asset' } } as const;
  expect(await authorizeSyncProductSender(command, sender)).toBe(true);
  expect(await authorizeSyncProductSender({ kind: 'status' }, sender)).toBe(false);
  await expect(productAnswer(routeCoordinator(), command, sender)).resolves.toMatchObject({
    success: false,
  });
  expect(contexts).toHaveBeenCalledTimes(2);
});
