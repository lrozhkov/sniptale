import { createRuntimeMessageFreshnessAuthorizer } from '@sniptale/platform/security/runtime-message-freshness-authorizer';
import { attachRuntimeMessageFreshness } from '@sniptale/platform/security/runtime-message-freshness';
import { describe, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { parseSyncProductExecutorRequest } from '../../contracts/messaging/contracts/runtime/sync-product';
import type { SyncConnectionMetadata } from '../../composition/persistence/remote-connection/model';
import type { SyncWorkspaceSelection } from '../../composition/persistence/remote-connection/workspace-selection';
import type { SyncExecutorSnapshot } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import {
  createSyncConnectionCoordinator,
  type SyncConnectionCoordinatorDependencies,
} from './coordinator';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const metadata: SyncConnectionMetadata = {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding: {
      provider: 'webdav',
      rootUrl: 'https://dav.example/root/',
      accountId: 'account',
      spaceId: 'space',
      connectionGeneration: 1,
      profileCreatedAt: 1,
    },
    identity: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  };
  const selection = {
    scope: { spaceId: 'space', connectionGeneration: 1, profileCreatedAt: 1 },
    authorization: metadata.identity,
    operationId: 'operation',
    expectedRevision: 1,
  };
  const snapshot: SyncExecutorSnapshot = {
    offscreenStartupId: 'startup',
    executorId: 'executor',
    executorRevision: 4,
    phase: 'running',
    binding: { scope: selection.scope, authorization: selection.authorization },
    jobs: [],
    workspace: null,
  };
  const deps = {
    loadConnection: vi.fn(async (): Promise<SyncConnectionMetadata | null> => metadata),
    completeLocalOnly: vi.fn(async (): Promise<'delivered' | 'incomplete'> => 'delivered'),
    loadWorkspace: vi.fn(async (): Promise<SyncWorkspaceSelection | null> => null),
    revokeWorkspace: vi.fn(async () => undefined),
    hasOriginPermission: vi.fn(async () => true),
    enrollConnection: vi.fn(async () => metadata),
    startWorkspaceExecutor: vi.fn(async () => ({ executorId: 'executor', executorRevision: 4 })),
    revokeConnection: vi.fn(async () => {
      metadata.phase = 'paused';
    }),
    ensureDocument: vi.fn(async () => 'startup'),
    inspectExecutor: vi.fn<SyncConnectionCoordinatorDependencies['inspectExecutor']>(
      async (_startupId, challenge) => ({
        kind: 'present' as const,
        challenge,
        snapshot,
      })
    ),
    startExecutor: vi.fn(async () => ({ executorId: 'executor', executorRevision: 4 })),
    stopExecutor: vi.fn(async () => ({ executorId: 'executor', executorRevision: 5 })),
    createChallenge: vi.fn(() => 'challenge'),
  } satisfies SyncConnectionCoordinatorDependencies;
  return {
    metadata,
    selection,
    snapshot,
    deps,
    coordinator: createSyncConnectionCoordinator(deps),
  };
}

describe('sync lifecycle coordinator', () => {
  it('adopts a surviving executor only with the exact startup challenge and durable identity', async () => {
    const f = fixture();
    await expect(f.coordinator.start(f.selection)).resolves.toEqual({
      executorId: 'executor',
      executorRevision: 4,
    });
    expect(f.deps.startExecutor).toHaveBeenCalledWith({
      ...f.selection,
      offscreenStartupId: 'startup',
      executorId: 'executor',
      executorRevision: 4,
    });
    f.snapshot.binding!.authorization = { ...f.selection.authorization, revision: 2 };
    await expect(f.coordinator.inspect()).rejects.toThrow('refused');
  });

  it('refuses a stale challenge or startup without sending Start', async () => {
    const f = fixture();
    f.deps.inspectExecutor.mockImplementation(async () => ({
      kind: 'present',
      challenge: 'old',
      snapshot: f.snapshot,
    }));
    await expect(f.coordinator.start(f.selection)).rejects.toMatchObject({
      code: 'coordinator-refused',
      message: 'Sync coordinator operation refused',
    });
    expect(f.deps.startExecutor).not.toHaveBeenCalled();
    f.deps.inspectExecutor.mockImplementation(async (_id, challenge) => ({
      kind: 'present',
      challenge,
      snapshot: { ...f.snapshot, offscreenStartupId: 'old' },
    }));
    await expect(f.coordinator.start(f.selection)).rejects.toMatchObject({
      code: 'coordinator-refused',
      message: 'Sync coordinator operation refused',
    });
  });

  it('reserves erasure synchronously and prevents late Start after held Inspect', async () => {
    const f = fixture();
    const entered = deferred<void>();
    const held = deferred<void>();
    f.deps.inspectExecutor.mockImplementation(async (_id, challenge) => {
      entered.resolve();
      await held.promise;
      return { kind: 'present', challenge, snapshot: f.snapshot };
    });
    const start = f.coordinator.start(f.selection);
    const refusedStart = expect(start).rejects.toMatchObject({
      code: 'generation-changed',
      message: 'Sync coordinator operation refused',
    });
    await entered.promise;
    const reservation = f.coordinator.reserveErasure();
    await expect(f.coordinator.start(f.selection)).rejects.toMatchObject({
      code: 'privacy-exclusion',
      message: 'Sync coordinator operation refused',
    });
    const drain = reservation.quiesce();
    held.resolve();
    await refusedStart;
    await drain;
    expect(f.deps.startExecutor).not.toHaveBeenCalled();
    expect(f.deps.revokeConnection).toHaveBeenCalledOnce();
    reservation.release();
  });

  it('commits revocation before Stop and targets the observed executor after authorization closes', async () => {
    const f = fixture();
    const entered = deferred<void>();
    const revoked = deferred<void>();
    f.deps.revokeConnection.mockImplementation(async () => {
      entered.resolve();
      await revoked.promise;
      f.metadata.phase = 'paused';
    });
    const reservation = f.coordinator.reserveErasure();
    const drain = reservation.quiesce();
    await entered.promise;
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    await expect(f.coordinator.start(f.selection)).rejects.toThrow('refused');
    revoked.resolve();
    await drain;
    expect(f.deps.stopExecutor).toHaveBeenCalledWith({
      offscreenStartupId: 'startup',
      executorId: 'executor',
      executorRevision: 4,
    });
    reservation.release();
  });

  it('keeps the transition queue responsive while Stop waits for workflow containment', async () => {
    const f = fixture();
    const stopped = deferred<{ executorId: string; executorRevision: number }>();
    const entered = deferred<void>();
    f.deps.stopExecutor.mockImplementation(() => {
      entered.resolve();
      return stopped.promise;
    });
    const reservation = f.coordinator.reserveErasure();
    const drain = reservation.quiesce();
    await entered.promise;
    f.snapshot.binding = null;
    await expect(f.coordinator.inspect()).resolves.toBe(f.snapshot);
    stopped.resolve({ executorId: 'executor', executorRevision: 5 });
    await drain;
    reservation.release();
  });

  it('refuses erasure on inconclusive inspection or failed containment and permits a fresh retry', async () => {
    const f = fixture();
    f.deps.inspectExecutor.mockRejectedValueOnce(new Error('transport unavailable'));
    const first = f.coordinator.reserveErasure();
    await expect(first.quiesce()).rejects.toThrow('transport unavailable');
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    first.release();
    f.deps.stopExecutor.mockRejectedValueOnce(new Error('containment failed'));
    const second = f.coordinator.reserveErasure();
    await expect(second.quiesce()).rejects.toThrow('containment failed');
    second.release();
    const retry = f.coordinator.reserveErasure();
    await expect(retry.quiesce()).resolves.toBeUndefined();
    retry.release();
  });

  it('requires positive gateway absence and revokes durable authorization even without a worker map', async () => {
    const f = fixture();
    const coordinator = createSyncConnectionCoordinator({
      ...f.deps,
      inspectExecutor: async () => ({ kind: 'absent' }),
    });
    const reservation = coordinator.reserveErasure();
    await expect(reservation.quiesce()).resolves.toBeUndefined();
    expect(f.deps.revokeConnection).toHaveBeenCalledOnce();
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    reservation.release();
  });

  it('refuses erasure when durable revocation fails and retries without forgetting the executor', async () => {
    const f = fixture();
    f.deps.revokeConnection.mockRejectedValueOnce(new Error('revocation failed'));
    const first = f.coordinator.reserveErasure();
    await expect(first.quiesce()).rejects.toThrow('refused');
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    first.release();
    const retry = f.coordinator.reserveErasure();
    await expect(retry.quiesce()).resolves.toBeUndefined();
    expect(f.deps.stopExecutor).toHaveBeenCalledTimes(2);
    retry.release();
  });

  it('rejects a stale Stop receipt rather than asserting producer absence', async () => {
    const f = fixture();
    f.deps.stopExecutor.mockResolvedValue({ executorId: 'executor', executorRevision: 4 });
    const reservation = f.coordinator.reserveErasure();
    await expect(reservation.quiesce()).rejects.toThrow('refused');
    reservation.release();
  });

  it('stops only work affected by permission removal', async () => {
    const f = fixture();
    await f.coordinator.permissionsRemoved((origin) => origin === 'https://unrelated.example');
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    await f.coordinator.permissionsRemoved((origin) => origin === 'https://dav.example');
    expect(f.deps.revokeConnection).toHaveBeenCalledOnce();
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
  });

  it('rechecks durable authorization after asynchronous document admission', async () => {
    const f = fixture();
    f.deps.ensureDocument.mockImplementation(async () => {
      f.metadata.identity = { ...f.metadata.identity, revision: 2 };
      return 'startup';
    });
    await expect(f.coordinator.start(f.selection)).rejects.toMatchObject({
      code: 'binding-changed',
      message: 'Sync coordinator operation refused',
    });
    expect(f.deps.startExecutor).not.toHaveBeenCalled();
  });
});

function workspaceFixture() {
  const f = fixture();
  const workspace: SyncWorkspaceSelection = {
    source: {
      kind: 'allocation',
      identity: { incarnation: '10000000-0000-4000-8000-000000000005', revision: 1 },
    },
    rootUrl: 'https://dav.example/root/Sniptale-10000000-0000-4000-8000-000000000003/',
    accountId: 'account',
    createdAt: 1,
    bindingKey: 'allocation-binding',
    phase: 'planned',
  };
  f.deps.loadConnection.mockResolvedValue(null);
  f.deps.loadWorkspace.mockImplementation(async () => workspace);
  f.snapshot.binding = null;
  const selection = {
    source: structuredClone(workspace.source),
    authentication: { kind: 'basic' as const, username: 'account', password: 'private-password' },
    storagePolicy: { version: 1 as const, mode: 'on-demand' as const },
  };
  return { ...f, workspace, selection };
}

describe('workspace lifecycle coordinator', () => {
  it('detaches command input and checks current allocation before starting', async () => {
    const f = workspaceFixture();
    const promise = f.coordinator.startWorkspace(f.selection);
    f.selection.authentication.password = 'mutated';
    await expect(promise).resolves.toEqual({ executorId: 'executor', executorRevision: 4 });
    expect(f.deps.startWorkspaceExecutor).toHaveBeenCalledWith(
      expect.objectContaining({
        source: f.workspace.source,
        authentication: { kind: 'basic', username: 'account', password: 'private-password' },
      })
    );
  });
  it.each(['allocating', 'missing'] as const)(
    'refuses %s allocation without issuing a command',
    async (phase) => {
      const f = workspaceFixture();
      if (phase === 'missing') f.deps.loadWorkspace.mockResolvedValue(null);
      else f.workspace.phase = phase;
      await expect(f.coordinator.startWorkspace(f.selection)).rejects.toThrow('refused');
      expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
    }
  );
  it('refuses changed native revision after asynchronous document admission', async () => {
    const f = workspaceFixture();
    f.deps.ensureDocument.mockImplementation(async () => {
      f.workspace.source.identity.revision += 1;
      return 'startup';
    });
    await expect(f.coordinator.startWorkspace(f.selection)).rejects.toThrow('refused');
    expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
  });
  it('adopts a surviving workspace through phase revisions without restarting it', async () => {
    const f = workspaceFixture();
    f.snapshot.workspace = {
      sourceKind: f.workspace.source.kind,
      selectionIncarnation: f.workspace.source.identity.incarnation,
      selectionRevision: 1,
      state: 'running',
      failureCode: null,
    };
    f.workspace.source.identity.revision = 4;
    f.workspace.phase = 'checking';
    await expect(f.coordinator.inspect()).resolves.toBe(f.snapshot);
    expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
    f.deps.loadWorkspace.mockResolvedValue(null);
    await expect(f.coordinator.inspect()).rejects.toThrow('refused');
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
  });
  it('contains orphaned workspace when native authority is unreadable', async () => {
    const f = workspaceFixture();
    f.snapshot.workspace = {
      sourceKind: f.workspace.source.kind,
      selectionIncarnation: f.workspace.source.identity.incarnation,
      selectionRevision: 1,
      state: 'running',
      failureCode: null,
    };
    f.deps.loadWorkspace.mockRejectedValue(new Error('private native error'));
    await expect(f.coordinator.inspect()).rejects.toThrow('refused');
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
  });
  it('invalidates held start before privacy containment and revokes current lifetime', async () => {
    const f = workspaceFixture();
    const entered = deferred<void>();
    const held = deferred<void>();
    f.deps.ensureDocument.mockImplementation(async () => {
      entered.resolve();
      await held.promise;
      return 'startup';
    });
    const start = expect(f.coordinator.startWorkspace(f.selection)).rejects.toThrow('refused');
    await entered.promise;
    f.workspace.source.identity.revision = 5;
    const reservation = f.coordinator.reserveErasure();
    const quiescence = reservation.quiesce();
    held.resolve();
    await start;
    await quiescence;
    expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
    expect(f.deps.revokeWorkspace).toHaveBeenCalledWith(f.workspace.source);
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    reservation.release();
  });
  it('revokes workspace before containment on relevant permission removal', async () => {
    const f = workspaceFixture();
    await f.coordinator.permissionsRemoved((origin) => origin === 'https://elsewhere.example');
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    f.deps.stopExecutor.mockImplementation(async () => {
      expect(f.deps.revokeWorkspace).toHaveBeenCalledWith(f.workspace.source);
      return { executorId: 'executor', executorRevision: 5 };
    });
    await f.coordinator.permissionsRemoved((origin) => origin === 'https://dav.example');
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
  });
  it('still contains on failed lifetime revocation without reporting privacy success', async () => {
    const f = workspaceFixture();
    f.deps.revokeWorkspace.mockRejectedValue(new Error('private failure'));
    const reservation = f.coordinator.reserveErasure();
    await expect(reservation.quiesce()).rejects.toThrow('refused');
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    reservation.release();
  });
  it('contains on missing or unreadable native state during permission removal', async () => {
    const f = workspaceFixture();
    f.deps.loadWorkspace.mockResolvedValue(null);
    await f.coordinator.permissionsRemoved(() => true);
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    f.deps.loadWorkspace.mockRejectedValue(new Error('private native error'));
    await expect(f.coordinator.permissionsRemoved(() => true)).rejects.toThrow('refused');
    expect(f.deps.stopExecutor).toHaveBeenCalledTimes(2);
  });
});

describe('workspace enrollment handoff', () => {
  function readyFixture(kind: 'allocation' | 'join' = 'allocation') {
    const f = workspaceFixture();
    f.workspace.source.kind = kind;
    f.workspace.phase = 'ready';
    f.selection.source = structuredClone(f.workspace.source);
    f.snapshot.phase = 'idle';
    f.snapshot.workspace = {
      sourceKind: kind,
      selectionIncarnation: f.workspace.source.identity.incarnation,
      selectionRevision: 1,
      state: 'ready',
      failureCode: null,
    };
    return f;
  }
  it.each(['allocation', 'join'] as const)(
    'enrolls %s only after acknowledged containment',
    async (kind) => {
      const f = readyFixture(kind);
      const entered = deferred<void>();
      const stopped = deferred<void>();
      f.deps.stopExecutor.mockImplementation(async () => {
        entered.resolve();
        await stopped.promise;
        return { executorId: 'executor', executorRevision: 5 };
      });
      const pending = f.coordinator.enrollWorkspace(f.selection);
      f.selection.authentication.password = 'mutated';
      await entered.promise;
      expect(f.deps.enrollConnection).not.toHaveBeenCalled();
      stopped.resolve();
      expect(await pending).toBe(f.metadata);
      expect(f.deps.enrollConnection).toHaveBeenCalledWith(
        f.workspace.source,
        {
          kind: 'basic',
          username: 'account',
          password: 'private-password',
        },
        { version: 1, mode: 'on-demand' }
      );
      expect(f.deps.startExecutor).not.toHaveBeenCalled();
    }
  );
  it.each(['workspace', 'queue', 'unsafe'] as const)(
    'refuses %s execution before installation',
    async (condition) => {
      const f = readyFixture();
      if (condition === 'workspace') f.snapshot.workspace!.state = 'running';
      if (condition === 'queue')
        f.snapshot.jobs.push({
          operationId: 'operation',
          expectedRevision: 1,
          state: 'running',
          stage: 'writing',
          failureCode: null,
          runId: null,
        });
      if (condition === 'unsafe') f.snapshot.phase = 'failed';
      await expect(f.coordinator.enrollWorkspace(f.selection)).rejects.toThrow('refused');
      expect(f.deps.enrollConnection).not.toHaveBeenCalled();
    }
  );
  it('refuses changed source after held containment and allows retry', async () => {
    const f = readyFixture('join');
    f.deps.stopExecutor.mockImplementationOnce(async () => {
      f.workspace.source.identity.revision++;
      return { executorId: 'executor', executorRevision: 5 };
    });
    await expect(f.coordinator.enrollWorkspace(f.selection)).rejects.toThrow('refused');
    expect(f.deps.enrollConnection).not.toHaveBeenCalled();
    f.selection.source = structuredClone(f.workspace.source);
    await expect(f.coordinator.enrollWorkspace(f.selection)).resolves.toBe(f.metadata);
  });
  it('does not install after failed containment', async () => {
    const f = readyFixture();
    f.deps.stopExecutor.mockRejectedValueOnce(new Error('private failure'));
    await expect(f.coordinator.enrollWorkspace(f.selection)).rejects.toThrow();
    expect(f.workspace.phase).toBe('ready');
    expect(f.deps.enrollConnection).not.toHaveBeenCalled();
    await expect(f.coordinator.enrollWorkspace(f.selection)).resolves.toBe(f.metadata);
  });
  it('refuses denied permission and privacy reservation before installation', async () => {
    const f = readyFixture('join');
    f.deps.hasOriginPermission.mockResolvedValueOnce(false);
    await expect(f.coordinator.enrollWorkspace(f.selection)).rejects.toThrow('refused');
    const entered = deferred<void>();
    const permission = deferred<boolean>();
    f.deps.hasOriginPermission.mockImplementationOnce(async () => {
      entered.resolve();
      return permission.promise;
    });
    const pending = expect(f.coordinator.enrollWorkspace(f.selection)).rejects.toThrow('refused');
    await entered.promise;
    const reservation = f.coordinator.reserveErasure();
    permission.resolve(true);
    await pending;
    expect(f.deps.enrollConnection).not.toHaveBeenCalled();
    await reservation.quiesce();
    expect(f.deps.revokeWorkspace).toHaveBeenCalledWith(f.workspace.source);
    reservation.release();
  });
  it('accepts positive absence and replays through the native installer', async () => {
    const f = readyFixture();
    f.deps.inspectExecutor.mockImplementation(async () => ({ kind: 'absent' as const }));
    await expect(f.coordinator.enrollWorkspace(f.selection)).resolves.toBe(f.metadata);
    f.deps.loadConnection.mockResolvedValue(f.metadata);
    await expect(f.coordinator.enrollWorkspace(f.selection)).resolves.toBe(f.metadata);
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    expect(f.deps.enrollConnection).toHaveBeenCalledTimes(2);
  });
});

describe('product admission in the existing coordinator', () => {
  it('derives product execution binding from native enrollment after document admission', async () => {
    const f = fixture();
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async (input) => ({
      success: true,
      result: { kind: 'accepted', requestId: input.command.operationRequestId },
    }));
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    await expect(
      coordinator.productCommand('11111111-1111-4111-8111-111111111111', {
        kind: 'catalog-refresh',
        bypassCache: false,
      })
    ).resolves.toMatchObject({ success: true });
    const sent = productExecutor.mock.calls[0]?.[0];
    expect(sent).toBeDefined();
    expect(
      parseSyncProductExecutorRequest({
        ...sent,
        type: MessageType.OFFSCREEN_SYNC_PRODUCT_COMMAND,
        requestId: '21111111-1111-4111-8111-111111111111',
        capabilityToken: 'test-capability',
        offscreenStartupId: '31111111-1111-4111-8111-111111111111',
        executorId: '41111111-1111-4111-8111-111111111111',
      })
    ).not.toBeNull();
    expect(productExecutor).toHaveBeenCalledWith(
      expect.objectContaining({
        command: {
          kind: 'start',
          operationRequestId: '11111111-1111-4111-8111-111111111111',
          binding: { scope: f.selection.scope, authorization: f.metadata.identity },
          work: { kind: 'catalog-refresh', bypassCache: false },
        },
      })
    );
  });
  it('privacy reservation invalidates a product start held in document admission before dispatch', async () => {
    const f = fixture();
    const document = deferred<string>();
    f.deps.ensureDocument.mockReturnValue(document.promise);
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async () => ({
      success: true,
      result: { kind: 'accepted', requestId: '11111111-1111-4111-8111-111111111111' },
    }));
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    const started = coordinator.productCommand('11111111-1111-4111-8111-111111111111', {
      kind: 'catalog-refresh',
      bypassCache: false,
    });
    const refusal = expect(started).rejects.toThrow('refused');
    await Promise.resolve();
    await Promise.resolve();
    const reservation = coordinator.reserveErasure();
    const quiescent = reservation.quiesce();
    document.resolve('startup');
    await refusal;
    await quiescent;
    reservation.release();
    expect(productExecutor).not.toHaveBeenCalled();
    expect(f.deps.revokeConnection).toHaveBeenCalled();
  });
});

describe('local workspace abandonment', () => {
  it('abandons an uncertain allocating selection after restart with positive executor absence', async () => {
    const f = workspaceFixture();
    f.workspace.phase = 'allocating';
    f.deps.inspectExecutor.mockResolvedValue({ kind: 'absent' });
    await expect(f.coordinator.abandonWorkspace(f.workspace.source)).resolves.toEqual({
      kind: 'cancelled',
      outcome: 'cancelled',
    });
    expect(f.deps.revokeWorkspace).toHaveBeenCalledExactlyOnceWith(f.workspace.source);
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    expect(f.deps.ensureDocument).not.toHaveBeenCalled();
    expect(f.deps.hasOriginPermission).not.toHaveBeenCalled();
    expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
  });

  it.each(['revision', 'incarnation', 'kind'] as const)(
    'refuses an outdated %s selection before native revocation or containment',
    async (field) => {
      const f = workspaceFixture();
      const source = structuredClone(f.workspace.source);
      if (field === 'revision') source.identity.revision += 1;
      else if (field === 'incarnation')
        source.identity.incarnation = '20000000-0000-4000-8000-000000000002';
      else source.kind = source.kind === 'allocation' ? 'join' : 'allocation';
      await expect(f.coordinator.abandonWorkspace(source)).rejects.toThrow('refused');
      expect(f.deps.revokeWorkspace).not.toHaveBeenCalled();
      expect(f.deps.inspectExecutor).not.toHaveBeenCalled();
      expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    }
  );

  it('refuses abandonment after enrollment without revoking either native lifetime', async () => {
    const f = workspaceFixture();
    f.deps.loadConnection.mockResolvedValue(f.metadata);
    await expect(f.coordinator.abandonWorkspace(f.workspace.source)).rejects.toThrow('refused');
    expect(f.deps.revokeWorkspace).not.toHaveBeenCalled();
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
  });

  it('commits native revocation then waits for surviving execution containment before success', async () => {
    const f = workspaceFixture();
    f.workspace.phase = 'allocating';
    const revoking = deferred<void>();
    const revoked = deferred<void>();
    const stopping = deferred<void>();
    const stopped = deferred<void>();
    f.deps.revokeWorkspace.mockImplementation(async () => {
      revoking.resolve();
      await revoked.promise;
    });
    f.deps.stopExecutor.mockImplementation(async () => {
      stopping.resolve();
      await stopped.promise;
      return { executorId: 'executor', executorRevision: 5 };
    });
    let acknowledged = false;
    const completion = f.coordinator.abandonWorkspace(f.workspace.source).then((result) => {
      acknowledged = true;
      return result;
    });
    await revoking.promise;
    expect(f.deps.inspectExecutor).not.toHaveBeenCalled();
    expect(acknowledged).toBe(false);
    revoked.resolve();
    await stopping.promise;
    expect(acknowledged).toBe(false);
    expect(f.deps.revokeWorkspace).toHaveBeenCalledBefore(f.deps.stopExecutor);
    stopped.resolve();
    await expect(completion).resolves.toEqual({ kind: 'cancelled', outcome: 'cancelled' });
  });

  it('does not acknowledge abandonment when surviving execution containment fails', async () => {
    const f = workspaceFixture();
    f.deps.stopExecutor.mockRejectedValue(new Error('Containment refused'));
    await expect(f.coordinator.abandonWorkspace(f.workspace.source)).rejects.toThrow(
      'Containment refused'
    );
    expect(f.deps.revokeWorkspace).toHaveBeenCalledExactlyOnceWith(f.workspace.source);
    expect(f.deps.hasOriginPermission).not.toHaveBeenCalled();
  });
});

describe('single-observation product target authority', () => {
  it('refuses repair outside Gallery or against a changed connection before opening offscreen', async () => {
    const f = fixture();
    const requestId = '11111111-1111-4111-8111-111111111111';
    const work = {
      kind: 'native-repair' as const,
      root: { rootKind: 'media' as const, rootId: 'asset' },
      expected: { ...f.metadata.identity },
      operationId: 'head',
    };
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async () => ({ success: true, result: { kind: 'accepted', requestId } }));
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    for (const owner of ['settings', 'editor', undefined] as const)
      await expect(coordinator.productCommand(requestId, work, owner)).rejects.toThrow('refused');
    for (const expected of [
      { ...work.expected, revision: 2 },
      { ...work.expected, incarnation: requestId },
    ])
      await expect(
        coordinator.productCommand(requestId, { ...work, expected }, 'gallery')
      ).rejects.toThrow('refused');
    expect(f.deps.ensureDocument).not.toHaveBeenCalled();
    expect(productExecutor).not.toHaveBeenCalled();
    await expect(coordinator.productCommand(requestId, work, 'gallery')).resolves.toMatchObject({
      success: true,
    });
    expect(productExecutor).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        command: {
          kind: 'start',
          operationRequestId: requestId,
          binding: { scope: f.selection.scope, authorization: f.selection.authorization },
          work,
        },
      })
    );
  });

  it.each(['inspect', 'cancel'] as const)(
    'limits repair %s to Gallery without granting editors access to workspace operations',
    async (kind) => {
      const f = fixture();
      const requestId = '11111111-1111-4111-8111-111111111111';
      f.snapshot.products = [
        { requestId, kind: 'native-repair', state: 'running', failureCode: null },
      ];
      const productExecutor = vi.fn<
        NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
      >(async () => ({
        success: true,
        result: { kind: 'operation', job: null, completion: null },
      }));
      const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
      for (const owner of ['settings', 'editor', undefined] as const)
        await expect(coordinator.productCommand(requestId, { kind }, owner)).rejects.toThrow(
          'refused'
        );
      expect(productExecutor).not.toHaveBeenCalled();
      await expect(
        coordinator.productCommand(requestId, { kind }, 'gallery')
      ).resolves.toMatchObject({ success: true });
      f.snapshot.products = [];
      f.snapshot.workspace = {
        requestId,
        sourceKind: 'join',
        selectionIncarnation: f.metadata.identity.incarnation,
        selectionRevision: 1,
        state: 'running',
        failureCode: null,
      };
      await expect(coordinator.productCommand(requestId, { kind }, 'editor')).rejects.toThrow(
        'refused'
      );
      expect(productExecutor).toHaveBeenCalledOnce();
    }
  );

  it.each(['inspect', 'cancel'] as const)(
    'restricts Settings %s to supported preparation jobs using its one owner observation',
    async (kind) => {
      const f = fixture();
      const requestId = '11111111-1111-4111-8111-111111111111';
      f.snapshot.products = [
        { requestId, kind: 'thumbnail-read', state: 'running', failureCode: null },
      ];
      const productExecutor = vi.fn<
        NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
      >(async () => ({
        success: true,
        result: { kind: 'operation', job: null, completion: null },
      }));
      const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
      await expect(coordinator.productCommand(requestId, { kind }, 'settings')).rejects.toThrow(
        'refused'
      );
      expect(f.deps.inspectExecutor).toHaveBeenCalledTimes(1);
      expect(productExecutor).not.toHaveBeenCalled();
      f.snapshot.products[0]!.kind = 'catalog-refresh';
      await expect(
        coordinator.productCommand(requestId, { kind }, 'settings')
      ).resolves.toMatchObject({ success: true });
      expect(f.deps.inspectExecutor).toHaveBeenCalledTimes(2);
      expect(productExecutor).toHaveBeenCalledTimes(1);
      f.snapshot.products[0]!.kind = 'cache-trim';
      await expect(
        coordinator.productCommand(requestId, { kind }, 'settings')
      ).resolves.toMatchObject({ success: true });
      expect(productExecutor).toHaveBeenCalledTimes(2);
      f.snapshot.products[0]!.kind = 'backup-prepare';
      await expect(
        coordinator.productCommand(requestId, { kind }, 'settings')
      ).resolves.toMatchObject({ success: true });
      expect(productExecutor).toHaveBeenCalledTimes(3);
      for (const jobKind of [
        'replica-prepare',
        'native-prepare',
        'native-release',
        'scenario-export-prepare',
        'library-backup-prepare',
      ] as const) {
        f.snapshot.products[0]!.kind = jobKind;
        await expect(
          coordinator.productCommand(requestId, { kind }, 'settings')
        ).resolves.toMatchObject({ success: true });
      }
      expect(productExecutor).toHaveBeenCalledTimes(8);
      f.snapshot.products[0]!.kind = 'thumbnail-read';
      await expect(coordinator.productCommand(requestId, { kind }, 'settings')).rejects.toThrow(
        'refused'
      );
      expect(productExecutor).toHaveBeenCalledTimes(8);
    }
  );

  it('refuses Gallery cancellation of a workspace before native revocation', async () => {
    const f = workspaceFixture();
    const requestId = '11111111-1111-4111-8111-111111111111';
    f.snapshot.workspace = {
      requestId,
      sourceKind: f.workspace.source.kind,
      selectionIncarnation: f.workspace.source.identity.incarnation,
      selectionRevision: 1,
      state: 'running',
      failureCode: null,
    };
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async () => ({ success: true, result: { kind: 'cancelled', outcome: 'cancelled' } }));
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    await expect(
      coordinator.productCommand(requestId, { kind: 'cancel' }, 'gallery')
    ).rejects.toThrow('refused');
    expect(f.deps.inspectExecutor).toHaveBeenCalledTimes(1);
    expect(f.deps.revokeWorkspace).not.toHaveBeenCalled();
    expect(productExecutor).not.toHaveBeenCalled();
  });
});

it('keeps foreground preparation and Stop available after 100 thumbnail start/inspect turns', async () => {
  const f = fixture();
  let nonce = 0;
  const now = 2_100_000_000_000;
  const authorizer = createRuntimeMessageFreshnessAuthorizer({
    maxAcceptedNoncesPerScope: 4096,
    reservedAcceptedNonces: 256,
  });
  const admit = (type: string, advisory?: true) => {
    const result = authorizer.authorize({
      scope: 'background',
      capacity: { reserved: !advisory },
      nowEpochMs: now,
      message: attachRuntimeMessageFreshness(
        { type, ...(advisory ? { advisory } : {}) },
        { issuedAtEpochMs: now, nonce: `coordinator-${++nonce}` }
      ),
    });
    expect(result.authorized).toBe(true);
  };
  f.deps.inspectExecutor.mockImplementation(async (_startup, challenge, advisory) => {
    admit('OFFSCREEN_SYNC_INSPECT', advisory);
    return { kind: 'present', challenge, snapshot: f.snapshot };
  });
  const productExecutor = vi.fn<
    NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
  >(async (input) => {
    admit('OFFSCREEN_SYNC_PRODUCT_COMMAND', input.advisory);
    if (input.command.kind === 'start')
      return {
        success: true,
        result: { kind: 'accepted', requestId: input.command.operationRequestId },
      };
    return { success: true, result: { kind: 'operation', job: null, completion: null } };
  });
  const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
  const selection = {
    rootKind: 'media' as const,
    rootId: 'media',
    operationId: 'operation',
    sourceDigest: 'a'.repeat(64),
  };
  for (let index = 0; index < 100; index += 1) {
    const requestId = `thumbnail-${index}`;
    await coordinator.productCommand(requestId, { kind: 'thumbnail-read', selection }, 'gallery');
    expect(productExecutor).toHaveBeenLastCalledWith(expect.objectContaining({ advisory: true }));
    await coordinator.productCommand(requestId, { kind: 'inspect', advisory: true }, 'gallery');
    expect(productExecutor).toHaveBeenLastCalledWith(expect.objectContaining({ advisory: true }));
  }
  expect(nonce).toBe(400);
  await coordinator.productCommand('foreground', { kind: 'replica-prepare', selection }, 'gallery');
  expect(productExecutor.mock.lastCall![0].advisory).toBeUndefined();
  await coordinator.productCommand('foreground', { kind: 'inspect' }, 'gallery');
  expect(productExecutor.mock.lastCall![0].advisory).toBeUndefined();
  await coordinator.inspect();
  expect(f.deps.inspectExecutor.mock.lastCall).toHaveLength(2);
  f.deps.stopExecutor.mockImplementation(async () => {
    admit('OFFSCREEN_SYNC_STOP');
    return { executorId: 'executor', executorRevision: 5 };
  });
  const erasure = coordinator.reserveErasure();
  try {
    await erasure.quiesce();
  } finally {
    erasure.release();
  }
  expect(f.deps.stopExecutor).toHaveBeenCalledTimes(1);
});

describe('complete local-only retirement', () => {
  const snapshotDigest = 'a'.repeat(64);
  function retirementFixture() {
    const f = fixture();
    const checkLocalOnly = vi.fn(async () => true);
    const inspect = vi.fn<() => Promise<void>>(async () => undefined);
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async ({ command }) => {
      const requestId = command.operationRequestId;
      if (command.kind === 'start') {
        f.snapshot.binding = structuredClone(command.binding);
        f.snapshot.phase = 'running';
        f.snapshot.products = [
          { requestId, kind: command.work.kind, state: 'running', failureCode: null },
        ];
        return { success: true, result: { kind: 'accepted', requestId } };
      }
      if (command.kind === 'cancel')
        return { success: true, result: { kind: 'cancelled', outcome: 'cancelled' } };
      await inspect();
      return {
        success: true,
        result: {
          kind: 'operation',
          job: { requestId, kind: 'catalog-refresh', state: 'ready', failureCode: null },
          completion: { kind: 'catalog', count: 0, snapshotDigest },
        },
      };
    });
    const coordinator = createSyncConnectionCoordinator({
      ...f.deps,
      checkLocalOnly,
      productExecutor,
    });
    return { ...f, checkLocalOnly, productExecutor, coordinator, inspect };
  }
  it('does not revoke the active connection after a failed or stale retirement refresh', async () => {
    for (const failure of [
      'unavailable',
      'wrong-ack',
      'failed',
      'interrupted',
      'wrong-request',
      'missing-receipt',
      'rollback',
    ]) {
      const f = retirementFixture();
      if (failure === 'unavailable')
        f.deps.ensureDocument.mockRejectedValueOnce(new Error('unavailable'));
      else if (failure === 'wrong-ack')
        f.productExecutor.mockResolvedValueOnce({
          success: true,
          result: { kind: 'accepted', requestId: 'stale' },
        });
      else if (failure === 'rollback') f.checkLocalOnly.mockResolvedValueOnce(false);
      const start = f.productExecutor.getMockImplementation();
      if (!start) throw new Error('Missing product executor');
      f.productExecutor.mockImplementation(async (input) => {
        const response = await start(input);
        if (response.success && response.result.kind === 'operation' && response.result.job) {
          if (failure === 'wrong-request') response.result.job.requestId = 'stale';
          if (failure === 'failed' || failure === 'interrupted')
            response.result.job.state = failure;
          if (failure === 'missing-receipt')
            response.result.completion = { kind: 'catalog', count: 0 };
        }
        return response;
      });
      await expect(f.coordinator.localOnly(f.metadata.identity, snapshotDigest)).rejects.toThrow();
      expect(f.deps.revokeConnection).not.toHaveBeenCalled();
      expect(f.deps.stopExecutor).not.toHaveBeenCalled();
      expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
      expect(f.metadata.phase).toBe('active');
    }
    const f = fixture();
    await expect(f.coordinator.localOnly(f.metadata.identity, snapshotDigest)).rejects.toThrow(
      'refused'
    );
    expect(f.deps.ensureDocument).not.toHaveBeenCalled();
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
  });
  it('cannot reuse a stale executor or a replaced profile during retirement', async () => {
    for (const change of ['executor', 'profile', 'authorization']) {
      const f = retirementFixture();
      if (change === 'executor')
        f.deps.inspectExecutor.mockResolvedValueOnce({
          kind: 'present',
          challenge: 'challenge',
          snapshot: { ...f.snapshot, executorId: 'prior-executor' },
        });
      else
        f.inspect.mockImplementationOnce(async () => {
          if (change === 'profile') f.metadata.binding.connectionGeneration++;
          else f.metadata.identity = { ...f.metadata.identity, revision: 3 };
        });
      await expect(f.coordinator.localOnly(f.metadata.identity, snapshotDigest)).rejects.toThrow(
        'refused'
      );
      expect(f.deps.revokeConnection).not.toHaveBeenCalled();
      expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
    }
  });
  it('keeps privacy containment independent of a running retirement refresh', async () => {
    const f = retirementFixture();
    const entered = deferred<void>();
    const held = deferred<void>();
    f.inspect.mockImplementationOnce(async () => {
      entered.resolve();
      await held.promise;
    });
    const operation = expect(
      f.coordinator.localOnly(f.metadata.identity, snapshotDigest)
    ).rejects.toThrow();
    await entered.promise;
    await f.coordinator.containForSecretProtection();
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    held.resolve();
    await operation;
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
    expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
  });
  it('allows Settings to cancel its own retirement before revocation', async () => {
    const f = retirementFixture();
    const clientRequestId = '22222222-2222-4222-8222-222222222222';
    const entered = deferred<void>();
    const held = deferred<void>();
    f.inspect.mockImplementationOnce(async () => {
      entered.resolve();
      await held.promise;
    });
    const operation = expect(
      f.coordinator.localOnly(f.metadata.identity, snapshotDigest, clientRequestId)
    ).rejects.toThrow();
    await entered.promise;
    const requestId = f.productExecutor.mock.calls[0]?.[0].command.operationRequestId;
    expect(requestId).not.toBe(clientRequestId);
    await f.coordinator.productCommand(clientRequestId, { kind: 'cancel' }, 'settings');
    expect(f.productExecutor).toHaveBeenLastCalledWith(
      expect.objectContaining({
        command: { kind: 'cancel', operationRequestId: requestId },
      })
    );
    held.resolve();
    await operation;
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
  });
  it('revokes and drains before clearing authority and excludes new work while stop is pending', async () => {
    const f = retirementFixture();
    f.deps.revokeConnection.mockImplementation(async () => {
      f.metadata.phase = 'paused';
      f.metadata.identity = { ...f.metadata.identity, revision: f.metadata.identity.revision + 1 };
    });
    const stop = deferred<{ executorId: string; executorRevision: number }>();
    f.deps.stopExecutor.mockReturnValueOnce(stop.promise);
    const expected = structuredClone(f.metadata.identity);
    const operation = f.coordinator.localOnly(expected, snapshotDigest);
    await vi.waitFor(() => expect(f.deps.stopExecutor).toHaveBeenCalledOnce());
    expect(f.deps.revokeConnection).toHaveBeenCalledWith(expected, {
      binding: f.metadata.binding,
      snapshotDigest,
    });
    expect(f.metadata.phase).toBe('paused');
    expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
    await expect(f.coordinator.start(f.selection)).rejects.toThrow('refused');
    stop.resolve({ executorId: 'executor', executorRevision: 5 });
    await operation;
    expect(f.deps.completeLocalOnly).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'paused' }),
      snapshotDigest
    );
  });
  it('preserves paused authority after a failed stop and permits a fresh retry', async () => {
    const f = retirementFixture();
    f.deps.revokeConnection.mockImplementation(async () => {
      f.metadata.phase = 'paused';
      f.metadata.identity = { ...f.metadata.identity, revision: f.metadata.identity.revision + 1 };
    });
    f.deps.stopExecutor.mockRejectedValueOnce(new Error('unavailable'));
    await expect(
      f.coordinator.localOnly(structuredClone(f.metadata.identity), snapshotDigest)
    ).rejects.toThrow('unavailable');
    expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
    expect(f.metadata.phase).toBe('paused');
    await expect(
      f.coordinator.localOnly(structuredClone(f.metadata.identity), snapshotDigest)
    ).rejects.toThrow('refused');
    expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
    f.metadata.phase = 'active';
    f.metadata.identity = { ...f.metadata.identity, revision: f.metadata.identity.revision + 1 };
    f.snapshot.phase = 'stopped';
    await f.coordinator.localOnly(structuredClone(f.metadata.identity), snapshotDigest);
    expect(f.deps.completeLocalOnly).toHaveBeenCalledOnce();
  });
  it('refuses stale or replaced connection identities before clearing any namespace', async () => {
    const f = retirementFixture();
    f.deps.revokeConnection.mockImplementation(async () => {
      f.metadata.phase = 'paused';
      f.metadata.identity = { ...f.metadata.identity, revision: f.metadata.identity.revision + 1 };
    });
    await expect(
      f.coordinator.localOnly({ ...f.metadata.identity, revision: 99 }, snapshotDigest)
    ).rejects.toThrow('refused');
    expect(f.deps.ensureDocument).not.toHaveBeenCalled();
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
    const stop = deferred<{ executorId: string; executorRevision: number }>();
    f.deps.stopExecutor.mockReturnValueOnce(stop.promise);
    const operation = f.coordinator.localOnly(structuredClone(f.metadata.identity), snapshotDigest);
    const observed = expect(operation).rejects.toThrow('refused');
    await vi.waitFor(() => expect(f.deps.stopExecutor).toHaveBeenCalledOnce());
    f.metadata.identity = { incarnation: '20000000-0000-4000-8000-000000000001', revision: 1 };
    stop.resolve({ executorId: 'executor', executorRevision: 5 });
    await observed;
    expect(f.deps.completeLocalOnly).not.toHaveBeenCalled();
  });
});

it('reads a fully stopped executor after local-only retirement without admitting its old authorization', async () => {
  const f = fixture();
  f.snapshot.phase = 'stopped';
  f.deps.loadConnection.mockResolvedValue(null);
  await expect(f.coordinator.inspect()).resolves.toEqual(f.snapshot);
  await expect(f.coordinator.start(f.selection)).rejects.toThrow('refused');
  expect(f.deps.startExecutor).not.toHaveBeenCalled();
});

it.each([
  'selection-changed',
  'executor-unavailable',
  'binding-changed',
  'receipt-invalid',
] as const)('preserves refusal behavior with the finite %s start reason', async (code) => {
  const f = fixture();
  if (code === 'selection-changed') f.metadata.phase = 'paused';
  if (code === 'executor-unavailable') f.snapshot.phase = 'failed';
  if (code === 'binding-changed')
    f.snapshot.binding = {
      scope: { ...f.selection.scope, connectionGeneration: 2 },
      authorization: f.selection.authorization,
    };
  if (code === 'receipt-invalid')
    f.deps.startExecutor.mockResolvedValue({ executorId: 'replaced', executorRevision: 4 });
  await expect(f.coordinator.start(f.selection)).rejects.toMatchObject({
    code,
    message: 'Sync coordinator operation refused',
  });
  expect(f.deps.startExecutor).toHaveBeenCalledTimes(code === 'receipt-invalid' ? 1 : 0);
});

it('preserves user pause across shared lock and unlock', async () => {
  const f = fixture();
  f.metadata.phase = 'paused';
  await f.coordinator.containForSecretProtection();
  expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
  expect(f.deps.revokeConnection).not.toHaveBeenCalled();
  expect(f.metadata.phase).toBe('paused');
});

it('reports lock failure when body containment fails', async () => {
  const f = fixture();
  f.deps.stopExecutor.mockRejectedValueOnce(new Error('Unsafe containment'));
  await expect(f.coordinator.containForSecretProtection()).rejects.toThrow('Unsafe containment');
  expect(f.deps.revokeConnection).not.toHaveBeenCalled();
});

describe('read-only sync activity observation', () => {
  const unknown = { activity: 'unknown', remote: { knowledge: 'unknown' }, failureCode: null };
  function activityFixture() {
    const f = fixture();
    f.snapshot.phase = 'idle';
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async () => ({
      success: true,
      result: {
        kind: 'operation',
        job: f.snapshot.products?.at(-1) ?? null,
        completion: { kind: 'automatic', applied: 0, deferred: 0, remaining: false },
      },
    }));
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    const observe = () =>
      coordinator.observeActivity({
        scope: f.selection.scope,
        authorization: f.selection.authorization,
      });
    return { ...f, coordinator, productExecutor, observe };
  }
  function automatic(
    state: 'running' | 'ready' | 'failed' | 'interrupted' = 'ready',
    requestId = 'latest'
  ) {
    return { requestId, kind: 'automatic-sync' as const, state, failureCode: null };
  }
  function expectNoEffects(f: ReturnType<typeof activityFixture>) {
    for (const key of [
      'loadConnection',
      'loadWorkspace',
      'ensureDocument',
      'startExecutor',
      'stopExecutor',
      'revokeConnection',
      'revokeWorkspace',
      'enrollConnection',
      'startWorkspaceExecutor',
      'hasOriginPermission',
    ] as const)
      expect(f.deps[key]).not.toHaveBeenCalled();
  }

  it('observes cold and stale bindings without loading native state or controlling execution', async () => {
    const f = activityFixture();
    await expect(f.observe()).resolves.toEqual({ ...unknown, activity: 'idle' });
    expect(f.deps.inspectExecutor).toHaveBeenCalledWith(null, 'challenge', true);
    f.snapshot.binding = {
      ...f.snapshot.binding!,
      authorization: { ...f.metadata.identity, revision: 2 },
    };
    await expect(f.observe()).resolves.toEqual(unknown);
    f.snapshot.binding = {
      scope: { ...f.selection.scope, spaceId: 'foreign' },
      authorization: f.selection.authorization,
    };
    await expect(f.observe()).resolves.toEqual(unknown);
    f.snapshot.binding = null;
    await expect(f.observe()).resolves.toEqual(unknown);
    expectNoEffects(f);
    expect(f.productExecutor).not.toHaveBeenCalled();
  });

  it('does not inspect during exclusion and does not block privacy drain over IPC', async () => {
    const f = activityFixture();
    const reservation = f.coordinator.reserveErasure();
    await expect(f.observe()).resolves.toEqual(unknown);
    expect(f.deps.inspectExecutor).not.toHaveBeenCalled();
    reservation.release();
    const entered = deferred<void>();
    const held = deferred<void>();
    f.deps.inspectExecutor.mockImplementation(async (_startup, challenge) => {
      entered.resolve();
      await held.promise;
      return { kind: 'present', challenge, snapshot: f.snapshot };
    });
    const observation = f.observe();
    await entered.promise;
    const next = f.coordinator.reserveErasure();
    next.release();
    held.resolve();
    await expect(observation).resolves.toEqual(unknown);
    expectNoEffects(f);
  });

  it.each(['idle', 'stopped'] as const)(
    'reports stable %s without inferring remote completion from local state',
    async (phase) => {
      const f = activityFixture();
      f.snapshot.phase = phase;
      await expect(f.observe()).resolves.toEqual({ ...unknown, activity: 'idle' });
      expect(f.productExecutor).not.toHaveBeenCalled();
    }
  );

  it('includes automatic work, ignores thumbnail work, and gives stopping priority', async () => {
    const f = activityFixture();
    f.snapshot.products = [automatic('running')];
    await expect(f.observe()).resolves.toMatchObject({ activity: 'running' });
    f.snapshot.products = [{ ...automatic('running'), kind: 'thumbnail-read' }];
    await expect(f.observe()).resolves.toEqual({ ...unknown, activity: 'idle' });
    f.snapshot.jobs = [
      {
        operationId: 'outgoing',
        expectedRevision: 1,
        state: 'running',
        stage: 'queued',
        failureCode: null,
        runId: null,
      },
    ];
    await expect(f.observe()).resolves.toMatchObject({ activity: 'running' });
    f.snapshot.phase = 'stopping';
    await expect(f.observe()).resolves.toMatchObject({ activity: 'stopping' });
    expect(f.productExecutor).not.toHaveBeenCalled();
  });

  it.each([
    { deferred: 0, remaining: false, outcome: 'complete' },
    { deferred: 1, remaining: false, outcome: 'deferred' },
    { deferred: 0, remaining: true, outcome: 'deferred' },
  ] as const)(
    'uses actual automatic completion $outcome after replacing an old failure',
    async ({ deferred, remaining, outcome }) => {
      const f = activityFixture();
      const latest = automatic();
      f.snapshot.products = [
        { ...automatic('failed', 'old'), failureCode: 'authentication' },
        latest,
      ];
      f.productExecutor.mockResolvedValue({
        success: true,
        result: {
          kind: 'operation',
          job: latest,
          completion: { kind: 'automatic', applied: 0, deferred, remaining },
        },
      });
      await expect(f.observe()).resolves.toEqual({
        activity: 'idle',
        remote: { knowledge: 'observed-pass', outcome },
        failureCode: null,
      });
      expect(f.productExecutor).toHaveBeenCalledExactlyOnceWith({
        offscreenStartupId: 'startup',
        executorId: 'executor',
        executorRevision: 4,
        command: { kind: 'inspect', operationRequestId: 'latest' },
        advisory: true,
      });
      expect(f.deps.inspectExecutor).toHaveBeenCalledTimes(2);
      expectNoEffects(f);
    }
  );

  it('requires a product port and exact automatic completion evidence', async () => {
    const f = activityFixture();
    f.snapshot.products = [automatic()];
    const missing = createSyncConnectionCoordinator(f.deps);
    await expect(missing.observeActivity(f.snapshot.binding!)).resolves.toEqual({
      ...unknown,
      activity: 'idle',
    });
    for (const result of [
      { kind: 'operation' as const, job: automatic(), completion: null },
      {
        kind: 'operation' as const,
        job: automatic('ready', 'other'),
        completion: { kind: 'automatic' as const, applied: 1, deferred: 0, remaining: false },
      },
      {
        kind: 'operation' as const,
        job: automatic('running'),
        completion: { kind: 'automatic' as const, applied: 1, deferred: 0, remaining: false },
      },
      {
        kind: 'operation' as const,
        job: automatic(),
        completion: { kind: 'catalog' as const, count: 1 },
      },
      {
        kind: 'operation' as const,
        job: { ...automatic(), kind: 'catalog-refresh' as const },
        completion: { kind: 'automatic' as const, applied: 1, deferred: 0, remaining: false },
      },
    ]) {
      f.productExecutor.mockResolvedValue({ success: true, result });
      await expect(f.observe()).resolves.toEqual({ ...unknown, activity: 'idle' });
    }
    expectNoEffects(f);
  });

  it.each(['binding', 'attempt', 'phase', 'executor', 'generation'] as const)(
    'refuses completion after %s changes during inspection',
    async (change) => {
      const f = activityFixture();
      const latest = automatic();
      f.snapshot.products = [latest];
      f.productExecutor.mockImplementation(async () => {
        if (change === 'binding') f.snapshot.binding = null;
        if (change === 'attempt') f.snapshot.products = [automatic('ready', 'replacement')];
        if (change === 'phase') f.snapshot.phase = 'running';
        if (change === 'executor') f.snapshot.executorId = 'replacement';
        if (change === 'generation') f.coordinator.reserveErasure().release();
        return {
          success: true,
          result: {
            kind: 'operation',
            job: latest,
            completion: { kind: 'automatic', applied: 0, deferred: 0, remaining: false },
          },
        };
      });
      await expect(f.observe()).resolves.toEqual(unknown);
      expectNoEffects(f);
    }
  );

  it.each(['snapshot', 'completion'] as const)(
    'does not hold a mutation permit or transition queue during %s IPC',
    async (wait) => {
      const f = activityFixture();
      const entered = deferred<void>();
      const held = deferred<void>();
      if (wait === 'snapshot') {
        f.deps.inspectExecutor.mockImplementationOnce(async (_startup, challenge) => {
          entered.resolve();
          await held.promise;
          return { kind: 'present', challenge, snapshot: f.snapshot };
        });
      } else {
        const latest = automatic();
        f.snapshot.products = [latest];
        f.productExecutor.mockImplementationOnce(async () => {
          entered.resolve();
          await held.promise;
          return {
            success: true,
            result: {
              kind: 'operation',
              job: latest,
              completion: { kind: 'automatic', applied: 0, deferred: 0, remaining: false },
            },
          };
        });
      }
      const observation = f.observe();
      await entered.promise;
      const reservation = f.coordinator.reserveErasure();
      await reservation.quiesce();
      expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
      reservation.release();
      held.resolve();
      await expect(observation).resolves.toEqual(unknown);
    }
  );

  it('rechecks binding after the final executor observation wait', async () => {
    const f = activityFixture();
    f.snapshot.products = [automatic()];
    const entered = deferred<void>();
    const held = deferred<void>();
    f.deps.inspectExecutor.mockImplementationOnce(async (_startup, challenge) => ({
      kind: 'present',
      challenge,
      snapshot: f.snapshot,
    }));
    f.deps.inspectExecutor.mockImplementationOnce(async (_startup, challenge) => {
      entered.resolve();
      await held.promise;
      return { kind: 'present', challenge, snapshot: f.snapshot };
    });
    const observation = f.observe();
    await entered.promise;
    f.snapshot.binding!.authorization = { ...f.metadata.identity, revision: 2 };
    held.resolve();
    await expect(observation).resolves.toEqual(unknown);
    expectNoEffects(f);
  });
  it('reports only the latest automatic failure and ignores outgoing terminal history', async () => {
    const f = activityFixture();
    f.snapshot.products = [{ ...automatic('failed'), failureCode: 'authentication' }];
    await expect(f.observe()).resolves.toEqual({
      ...unknown,
      activity: 'idle',
      failureCode: 'authentication',
    });
    f.snapshot.products = [automatic('interrupted')];
    await expect(f.observe()).resolves.toEqual({
      ...unknown,
      activity: 'idle',
      failureCode: 'interrupted',
    });
    f.snapshot.products = [];
    f.snapshot.jobs = [
      {
        operationId: 'old',
        expectedRevision: 1,
        state: 'failed',
        stage: 'queued',
        failureCode: 'internal',
        runId: null,
      },
    ];
    await expect(f.observe()).resolves.toEqual({ ...unknown, activity: 'idle' });
  });

  it('fails softly on absence, failed executors, stale challenges, and advisory transport errors', async () => {
    const f = activityFixture();
    f.deps.inspectExecutor.mockResolvedValueOnce({ kind: 'absent' });
    await expect(f.observe()).resolves.toEqual(unknown);
    f.snapshot.phase = 'failed';
    await expect(f.observe()).resolves.toEqual(unknown);
    f.snapshot.phase = 'idle';
    f.deps.inspectExecutor.mockResolvedValueOnce({
      kind: 'present',
      challenge: 'stale',
      snapshot: f.snapshot,
    });
    await expect(f.observe()).resolves.toEqual(unknown);
    f.deps.inspectExecutor.mockRejectedValueOnce(new Error('private transport detail'));
    await expect(f.observe()).resolves.toEqual(unknown);
    f.snapshot.products = [automatic()];
    f.productExecutor.mockRejectedValueOnce(new Error('private completion detail'));
    await expect(f.observe()).resolves.toEqual(unknown);
    f.productExecutor.mockResolvedValueOnce({ success: false, error: 'Sync operation refused' });
    await expect(f.observe()).resolves.toEqual(unknown);
    expectNoEffects(f);
  });
});

describe('workspace discovered selection', () => {
  function discovered() {
    const f = workspaceFixture();
    f.workspace.source.kind = 'join';
    f.workspace.source.identity.revision = 2;
    f.workspace.phase = 'checking';
    f.snapshot.phase = 'idle';
    const expected = {
      spaceId: '10000000-0000-4000-8000-000000000003',
      bootstrapId: '10000000-0000-4000-8000-000000000004',
      fingerprint: 'a'.repeat(64),
    };
    const source = {
      kind: 'join' as const,
      identity: structuredClone(f.workspace.source.identity),
    };
    f.snapshot.workspace = {
      sourceKind: 'join',
      selectionIncarnation: source.identity.incarnation,
      selectionRevision: 2,
      state: 'discovered',
      failureCode: null,
      discovery: {
        source,
        scope: 'children',
        complete: true,
        candidates: [{ prefix: 'Team space/', identity: expected }],
        issues: [],
      },
    };
    const next = {
      kind: 'join' as const,
      identity: { incarnation: '10000000-0000-4000-8000-000000000006', revision: 1 },
    };
    const create = vi.fn(async () => next);
    const coordinator = createSyncConnectionCoordinator({
      ...f.deps,
      createWorkspaceSelection: create,
    });
    return {
      ...f,
      source,
      expected,
      next,
      create,
      coordinator,
      input: { source, prefix: 'Team space/', expected },
    };
  }
  it('selects only the exact contained discovered candidate through native CAS', async () => {
    const f = discovered();
    expect(await f.coordinator.selectWorkspace(f.input)).toEqual(f.next);
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    expect(f.create).toHaveBeenCalledExactlyOnceWith({
      kind: 'join',
      rootUrl: f.workspace.rootUrl + 'Team%20space/',
      accountId: 'account',
      expected: f.expected,
      previous: f.source,
    });
    expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
  });
  it('refuses discovery selection after held containment changes its source', async () => {
    const f = discovered();
    const entered = deferred<void>();
    const release = deferred<void>();
    f.deps.stopExecutor.mockImplementationOnce(async () => {
      entered.resolve();
      await release.promise;
      return { executorId: 'executor', executorRevision: 5 };
    });
    const pending = f.coordinator.selectWorkspace(f.input);
    await entered.promise;
    f.workspace.source.identity.revision++;
    release.resolve();
    await expect(pending).rejects.toThrow('refused');
    expect(f.create).not.toHaveBeenCalled();
  });
  it('refuses unknown or running discovery selection without replacing native intent', async () => {
    for (const state of ['unknown', 'running', 'candidate-missing'] as const) {
      const f = discovered();
      if (state === 'unknown') f.snapshot.workspace = null;
      else if (state === 'running')
        f.snapshot.workspace = {
          sourceKind: 'join',
          selectionIncarnation: f.source.identity.incarnation,
          selectionRevision: 2,
          state: 'running',
          failureCode: null,
        };
      else f.input.prefix = 'Other/';
      await expect(f.coordinator.selectWorkspace(f.input)).rejects.toThrow('refused');
      expect(f.create).not.toHaveBeenCalled();
    }
  });
});

it('does not convert a restarted search into enrollment', async () => {
  const f = workspaceFixture();
  f.workspace.source.kind = 'join';
  f.workspace.phase = 'checking';
  f.selection.source = structuredClone(f.workspace.source);
  f.snapshot.workspace = null;
  await expect(f.coordinator.enrollWorkspace(f.selection)).rejects.toThrow('refused');
  expect(f.deps.enrollConnection).not.toHaveBeenCalled();
});

it.each(['revision', 'incarnation'] as const)(
  'refuses stale Library batch %s before allocating the offscreen document',
  async (changed) => {
    const f = fixture();
    const productExecutor =
      vi.fn<NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>>();
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    const options = {
      includeDrafts: false,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: true,
      scope: 'all' as const,
    };
    await expect(
      coordinator.productCommand('11111111-1111-4111-8111-111111111111', {
        kind: 'library-backup-prepare',
        expected:
          changed === 'revision'
            ? { ...f.metadata.identity, revision: 2 }
            : { ...f.metadata.identity, incarnation: '21111111-1111-4111-8111-111111111111' },
        options,
      })
    ).rejects.toThrow('refused');
    expect(f.deps.ensureDocument).not.toHaveBeenCalled();
    expect(productExecutor).not.toHaveBeenCalled();
  }
);
it(
  'derives Library batch dispatch from the current connection and refuses replacement ' +
    'during document admission',
  async () => {
    const f = fixture();
    const document = deferred<string>();
    f.deps.ensureDocument.mockReturnValueOnce(document.promise);
    const productExecutor = vi.fn<
      NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
    >(async (input) => ({
      success: true,
      result: { kind: 'accepted', requestId: input.command.operationRequestId },
    }));
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
    const options = {
      includeDrafts: false,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: true,
      scope: 'all' as const,
    };
    const started = coordinator.productCommand('11111111-1111-4111-8111-111111111111', {
      kind: 'library-backup-prepare',
      expected: { ...f.metadata.identity },
      options,
    });
    const refused = expect(started).rejects.toThrow('refused');
    await vi.waitFor(() => expect(f.deps.ensureDocument).toHaveBeenCalledOnce());
    f.metadata.identity = { ...f.metadata.identity, revision: 2 };
    document.resolve('startup');
    await refused;
    expect(productExecutor).not.toHaveBeenCalled();
  }
);

it('forwards one current Library batch using only native execution binding and detached options', async () => {
  const f = fixture();
  const productExecutor = vi.fn<
    NonNullable<SyncConnectionCoordinatorDependencies['productExecutor']>
  >(async (input) => ({
    success: true,
    result: { kind: 'accepted', requestId: input.command.operationRequestId },
  }));
  const coordinator = createSyncConnectionCoordinator({ ...f.deps, productExecutor });
  const options = {
    includeDrafts: false,
    includeSourceMetadata: true,
    includeTelemetry: false,
    includeWebSnapshots: false,
    scope: 'selected' as const,
    selected: {
      mediaAssetIds: ['image'],
      scenarioProjectIds: [] as string[],
      videoProjectIds: [] as string[],
    },
  };
  const work = {
    kind: 'library-backup-prepare' as const,
    expected: { ...f.metadata.identity },
    options,
  };
  await expect(
    coordinator.productCommand('11111111-1111-4111-8111-111111111111', work)
  ).resolves.toMatchObject({ success: true });
  expect(productExecutor).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      command: {
        kind: 'start',
        operationRequestId: '11111111-1111-4111-8111-111111111111',
        binding: { scope: f.selection.scope, authorization: f.metadata.identity },
        work,
      },
    })
  );
  options.selected.mediaAssetIds.push('later');
  work.expected.revision = 2;
  expect(productExecutor.mock.calls[0]?.[0].command).toMatchObject({
    work: {
      expected: { incarnation: f.metadata.identity.incarnation, revision: 1 },
      options: { selected: { mediaAssetIds: ['image'] } },
    },
  });
  expect(f.deps.startExecutor).not.toHaveBeenCalled();
  expect(f.deps.enrollConnection).not.toHaveBeenCalled();
});

describe('connected credential repair', () => {
  function repairFixture() {
    const f = fixture();
    const begin = vi.fn(async () => {
      f.metadata.identity = { ...f.metadata.identity, revision: f.metadata.identity.revision + 1 };
      f.metadata.phase = 'updating-auth';
      return structuredClone(f.metadata);
    });
    const commit = vi.fn(async (reservation: SyncConnectionMetadata) => reservation);
    const coordinator = createSyncConnectionCoordinator({
      ...f.deps,
      beginAuthenticationUpdate: begin,
      commitAuthenticationUpdate: commit,
    });
    return { ...f, begin, commit, coordinator };
  }
  const authentication = { kind: 'basic' as const, username: 'account', password: 'replacement' };
  it('reserves the selected identity, drains the old executor and commits without replacing its binding', async () => {
    const f = repairFixture();
    const expected = structuredClone(f.metadata.identity);
    const binding = structuredClone(f.metadata.binding);
    await f.coordinator.updateAuthentication(expected, authentication);
    expect(f.begin).toHaveBeenCalledOnce();
    expect(f.deps.stopExecutor).toHaveBeenCalledOnce();
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ binding }),
      authentication
    );
    expect(f.begin.mock.invocationCallOrder[0]).toBeLessThan(
      f.deps.stopExecutor.mock.invocationCallOrder[0]!
    );
    expect(f.deps.stopExecutor.mock.invocationCallOrder[0]).toBeLessThan(
      f.commit.mock.invocationCallOrder[0]!
    );
    expect(f.deps.revokeConnection).not.toHaveBeenCalled();
  });
  it('refuses the second parallel writer against the old identity', async () => {
    const f = repairFixture();
    const expected = structuredClone(f.metadata.identity);
    const first = f.coordinator.updateAuthentication(expected, authentication);
    const second = f.coordinator.updateAuthentication(expected, authentication);
    await first;
    await expect(second).rejects.toThrow();
    expect(f.commit).toHaveBeenCalledOnce();
  });
  it('does not commit when executor containment fails', async () => {
    const f = repairFixture();
    f.deps.stopExecutor.mockRejectedValue(new Error('unavailable'));
    await expect(
      f.coordinator.updateAuthentication(f.metadata.identity, authentication)
    ).rejects.toThrow();
    expect(f.commit).not.toHaveBeenCalled();
  });
  it('refuses another account and revoked permission before reservation', async () => {
    const f = repairFixture();
    await expect(
      f.coordinator.updateAuthentication(f.metadata.identity, {
        ...authentication,
        username: 'other',
      })
    ).rejects.toThrow();
    f.deps.hasOriginPermission.mockResolvedValue(false);
    await expect(
      f.coordinator.updateAuthentication(f.metadata.identity, authentication)
    ).rejects.toThrow();
    expect(f.begin).not.toHaveBeenCalled();
  });
  it('refuses a delayed credential commit after lifecycle exclusion and allows a fresh retry', async () => {
    const f = repairFixture();
    const observed = deferred<Awaited<ReturnType<typeof f.deps.inspectExecutor>>>();
    const entered = deferred<void>();
    f.deps.inspectExecutor.mockImplementationOnce(async () => {
      entered.resolve();
      return observed.promise;
    });
    const updating = f.coordinator.updateAuthentication(f.metadata.identity, authentication);
    await entered.promise;
    const exclusion = f.coordinator.reserveErasure();
    observed.resolve({ kind: 'absent' });
    await expect(updating).rejects.toThrow();
    expect(f.commit).not.toHaveBeenCalled();
    exclusion.release();
    f.deps.inspectExecutor.mockResolvedValue({ kind: 'absent' });
    await f.coordinator.updateAuthentication(f.metadata.identity, authentication);
    expect(f.commit).toHaveBeenCalledOnce();
  });
  it('preserves authority when shared secret admission refuses a locked update', async () => {
    const f = repairFixture();
    const original = structuredClone(f.metadata);
    f.begin.mockRejectedValue(new Error('secrets-locked'));
    await expect(
      f.coordinator.updateAuthentication(f.metadata.identity, authentication)
    ).rejects.toThrow();
    expect(f.metadata).toEqual(original);
    expect(f.deps.stopExecutor).not.toHaveBeenCalled();
    expect(f.commit).not.toHaveBeenCalled();
  });
});

describe('explicit native connection resume', () => {
  function resumeFixture() {
    const f = fixture();
    f.metadata.phase = 'paused';
    const resume = vi.fn(async () => {
      f.metadata.phase = 'active';
    });
    const coordinator = createSyncConnectionCoordinator({ ...f.deps, resumeConnection: resume });
    return { ...f, resume, coordinator };
  }
  it('resumes only the selected native connection after origin admission and containment', async () => {
    const f = resumeFixture();
    const expected = structuredClone(f.metadata.identity);
    await f.coordinator.resumeConnection(expected);
    expect(f.resume).toHaveBeenCalledExactlyOnceWith(expected);
    expect(f.deps.stopExecutor.mock.invocationCallOrder[0]).toBeLessThan(
      f.resume.mock.invocationCallOrder[0]!
    );
    expect(f.metadata.phase).toBe('active');
  });
  it('refuses revoked permission and stale identities without native resume', async () => {
    const f = resumeFixture();
    f.deps.hasOriginPermission.mockResolvedValue(false);
    await expect(f.coordinator.resumeConnection(f.metadata.identity)).rejects.toThrow();
    f.deps.hasOriginPermission.mockResolvedValue(true);
    await expect(
      f.coordinator.resumeConnection({ ...f.metadata.identity, revision: 99 })
    ).rejects.toThrow();
    expect(f.resume).not.toHaveBeenCalled();
  });
  it('refuses native resume after a lifecycle exclusion during containment', async () => {
    const f = resumeFixture();
    const stopped = deferred<{ executorId: string; executorRevision: number }>();
    const entered = deferred<void>();
    f.deps.stopExecutor.mockImplementation(async () => {
      entered.resolve();
      return stopped.promise;
    });
    const pending = f.coordinator.resumeConnection(f.metadata.identity);
    await entered.promise;
    const exclusion = f.coordinator.reserveErasure();
    stopped.resolve({ executorId: 'executor', executorRevision: 5 });
    await expect(pending).rejects.toThrow();
    expect(f.resume).not.toHaveBeenCalled();
    exclusion.release();
  });
});

it('refuses another provider and preserves the selected S3 binding at workspace handoff', async () => {
  const f = workspaceFixture();
  const s3 = {
    endpoint: 'https://store.example',
    region: 'auto',
    bucket: 'sample',
    addressing: 'path' as const,
  };
  f.workspace.s3 = s3;
  f.workspace.accountId = 's3';
  f.workspace.rootUrl = 'https://store.example/sample/';
  await expect(f.coordinator.startWorkspace(f.selection)).rejects.toThrow('refused');
  expect(f.deps.startWorkspaceExecutor).not.toHaveBeenCalled();
  const authentication = {
    kind: 's3' as const,
    accessKeyId: 'sample',
    secretAccessKey: 'test-only',
  };
  await f.coordinator.startWorkspace({ ...f.selection, authentication });
  expect(f.deps.startWorkspaceExecutor).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ source: f.selection.source, authentication })
  );
});
