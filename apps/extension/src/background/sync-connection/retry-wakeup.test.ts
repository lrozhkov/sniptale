import { createSyncConnectionCoordinator, SyncConnectionCoordinatorError } from './coordinator';
import { SyncWorkspaceError } from '../../workflows/sync-transfer/workspace';
import { SyncCatalogError } from '../../workflows/sync-transfer/catalog';
import { SyncRemoteError } from '../../workflows/sync-transfer/remote-store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SyncConnectionMetadata } from '../../composition/persistence/remote-connection/model';
import type {
  SyncQueueOperation,
  SyncQueueScheduleProgress,
} from '../../composition/persistence/sync-capture/queue-model';
import type { SyncQueueDueCandidate } from '../../composition/persistence/sync-capture/queue-schedule';
import type { SyncExecutorSnapshot } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { createSyncQueueRetryWakeup, type SyncQueueRetryWakeupDependencies } from './retry-wakeup';

const { warn, info } = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn() }));
vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => ({ warn, info }),
}));
const scope = {
  spaceId: '33333333-3333-4333-8333-333333333333',
  connectionGeneration: 3,
  profileCreatedAt: 1,
};
const authorization = { incarnation: '11111111-1111-4111-8111-111111111111', revision: 2 };
const alarmName = 'sniptale:sync-queue-retry';
function connection(): SyncConnectionMetadata {
  return {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding: {
      ...scope,
      provider: 'webdav',
      rootUrl: 'https://dav.example.test/root/',
      accountId: 'alice',
    },
    identity: authorization,
    workspace: {
      spaceId: scope.spaceId,
      bootstrapId: '44444444-4444-4444-8444-444444444444',
      fingerprint: 'a'.repeat(64),
    },
    phase: 'active',
    updateNonce: null,
    credentialId: '22222222-2222-4222-8222-222222222222',
  };
}
function progress(overrides: Partial<SyncQueueScheduleProgress> = {}): SyncQueueScheduleProgress {
  return {
    authorization,
    revision: 3,
    afterKey: null,
    complete: true,
    dueAfter: null,
    ...overrides,
  };
}
function candidate(overrides: Partial<SyncQueueDueCandidate> = {}): SyncQueueDueCandidate {
  return {
    scope,
    authorization,
    operationId: 'operation',
    revision: 4,
    nextDueAt: 30_000,
    runId: null,
    runAuthorization: null,
    status: 'failed',
    ...overrides,
  };
}
function snapshot(overrides: Partial<SyncExecutorSnapshot> = {}): SyncExecutorSnapshot {
  return {
    offscreenStartupId: 'document',
    executorId: 'executor',
    executorRevision: 2,
    phase: 'idle',
    binding: { scope, authorization },
    jobs: [],
    workspace: null,
    ...overrides,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function dependencies() {
  return {
    loadConnection: vi
      .fn<SyncQueueRetryWakeupDependencies['loadConnection']>()
      .mockResolvedValue(connection()),
    reconcileCaptures: vi
      .fn<SyncQueueRetryWakeupDependencies['reconcileCaptures']>()
      .mockResolvedValue({ enqueued: 0, existing: 0, refused: 0 }),
    loadProgress: vi
      .fn<SyncQueueRetryWakeupDependencies['loadProgress']>()
      .mockResolvedValue(progress()),
    initializePage: vi
      .fn<SyncQueueRetryWakeupDependencies['initializePage']>()
      .mockResolvedValue(progress()),
    discoverDue: vi
      .fn<SyncQueueRetryWakeupDependencies['discoverDue']>()
      .mockResolvedValue({ candidates: [], progress: progress() }),
    deferDue: vi.fn<SyncQueueRetryWakeupDependencies['deferDue']>().mockResolvedValue(true),
    recoverInterrupted: vi
      .fn<SyncQueueRetryWakeupDependencies['recoverInterrupted']>()
      .mockResolvedValue({ status: 'busy' }),
    coordinator: {
      inspect: vi
        .fn<SyncQueueRetryWakeupDependencies['coordinator']['inspect']>()
        .mockResolvedValue(null),
      start: vi
        .fn<SyncQueueRetryWakeupDependencies['coordinator']['start']>()
        .mockResolvedValue({ executorId: 'executor', executorRevision: 3 }),
    },
    getAlarm: vi
      .fn<SyncQueueRetryWakeupDependencies['getAlarm']>()
      .mockResolvedValue({ periodInMinutes: 1 }),
    createAlarm: vi
      .fn<SyncQueueRetryWakeupDependencies['createAlarm']>()
      .mockResolvedValue(undefined),
    subscribeStartup: vi.fn<(listener: () => void) => () => void>().mockReturnValue(vi.fn()),
    subscribeAlarm: vi
      .fn<SyncQueueRetryWakeupDependencies['subscribeAlarm']>()
      .mockReturnValue(vi.fn()),
  };
}
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

it('recreates the distinct periodic alarm on restart and dispatches exact native due identities', async () => {
  const deps = dependencies();
  deps.getAlarm.mockResolvedValue(undefined);
  const due = candidate();
  deps.discoverDue.mockResolvedValue({ candidates: [due], progress: progress() });
  const owner = createSyncQueueRetryWakeup(deps);
  expect(deps.loadConnection).not.toHaveBeenCalled();
  await owner.run();
  expect(deps.getAlarm).toHaveBeenCalledWith(alarmName);
  expect(deps.createAlarm).toHaveBeenCalledWith(alarmName, { periodInMinutes: 1 });
  expect(deps.loadProgress).toHaveBeenCalledWith(scope, authorization);
  expect(deps.discoverDue).toHaveBeenCalledWith(scope, authorization, 16);
  expect(deps.coordinator.start).toHaveBeenCalledExactlyOnceWith({
    scope,
    authorization,
    operationId: due.operationId,
    expectedRevision: due.revision,
  });
  expect(deps.initializePage).not.toHaveBeenCalled();
});

it.each([null, 'paused', 'updating-auth'] as const)(
  'requires native active connection on every pass: %s',
  async (phase) => {
    const deps = dependencies();
    deps.loadConnection.mockResolvedValue(phase === null ? null : { ...connection(), phase });
    const owner = createSyncQueueRetryWakeup(deps);
    await owner.run();
    expect(deps.loadProgress).not.toHaveBeenCalled();
    expect(deps.discoverDue).not.toHaveBeenCalled();
    expect(deps.coordinator.start).not.toHaveBeenCalled();
    deps.loadConnection.mockResolvedValue(connection());
    await owner.run();
    expect(deps.loadConnection).toHaveBeenCalledTimes(2);
    expect(deps.discoverDue).toHaveBeenCalledOnce();
  }
);

it('bounds legacy initialization to two pages of 64 with exact progress revision', async () => {
  const deps = dependencies();
  deps.loadProgress.mockResolvedValue(null);
  deps.initializePage
    .mockResolvedValueOnce(progress({ complete: false, afterKey: 'first', revision: 1 }))
    .mockResolvedValueOnce(progress({ complete: false, afterKey: 'second', revision: 2 }));
  const owner = createSyncQueueRetryWakeup(deps);
  await owner.run();
  expect(deps.initializePage.mock.calls).toEqual([
    [scope, authorization, null, 64],
    [scope, authorization, 1, 64],
  ]);
});

it('bounds discovery to two durable pages and starts at most two operations', async () => {
  const deps = dependencies();
  deps.discoverDue
    .mockResolvedValueOnce({
      candidates: [],
      progress: progress({ dueAfter: { dueAt: 30_000, key: 'malformed-prefix' } }),
    })
    .mockResolvedValueOnce({
      candidates: Array.from({ length: 16 }, (_, index) =>
        candidate({ operationId: `operation-${index}` })
      ),
      progress: progress({ dueAfter: { dueAt: 30_000, key: 'next-page' } }),
    });
  const owner = createSyncQueueRetryWakeup(deps);
  await owner.run();
  expect(deps.discoverDue).toHaveBeenCalledTimes(2);
  expect(deps.coordinator.start).toHaveBeenCalledTimes(2);
  expect(deps.coordinator.start.mock.calls.map(([input]) => input.operationId)).toEqual([
    'operation-0',
    'operation-1',
  ]);
});

it('coalesces startup and matching alarm passes while ignoring the local history alarm', async () => {
  const deps = dependencies();
  const loaded = deferred<SyncConnectionMetadata | null>();
  deps.loadConnection.mockReturnValueOnce(loaded.promise);
  const owner = createSyncQueueRetryWakeup(deps);
  const first = owner.run();
  expect(owner.run()).toBe(first);
  const listener = deps.subscribeAlarm.mock.calls[0]?.[0];
  expect(listener).toBeDefined();
  listener?.({ name: 'sniptale:sync-queue-history' });
  listener?.({ name: alarmName });
  loaded.resolve(connection());
  await first;
  expect(deps.loadConnection).toHaveBeenCalledOnce();
  listener?.({ name: 'sniptale:sync-queue-history' });
  expect(deps.getAlarm).toHaveBeenCalledOnce();
  await owner.run();
  expect(deps.loadConnection).toHaveBeenCalledTimes(2);
});

it.each(['failed', 'stopping', 'workspace', 'job'] as const)(
  'defers unsafe executor state %s through native CAS',
  async (state) => {
    const deps = dependencies();
    const due = candidate({ status: 'running', runId: 'run', runAuthorization: authorization });
    const current = snapshot();
    if (state === 'failed' || state === 'stopping') current.phase = state;
    if (state === 'workspace')
      current.workspace = {
        sourceKind: 'allocation',
        selectionIncarnation: 'workspace',
        selectionRevision: 1,
        state: 'running',
        failureCode: null,
      };
    if (state === 'job')
      current.jobs = [
        {
          operationId: due.operationId,
          expectedRevision: due.revision,
          runId: due.runId,
          state: 'running',
          stage: 'writing',
          failureCode: null,
        },
      ];
    deps.coordinator.inspect.mockResolvedValue(current);
    deps.discoverDue.mockResolvedValue({ candidates: [due], progress: progress() });
    await createSyncQueueRetryWakeup(deps).run();
    expect(deps.deferDue).toHaveBeenCalledExactlyOnceWith(due);
    expect(deps.recoverInterrupted).not.toHaveBeenCalled();
    expect(deps.coordinator.start).not.toHaveBeenCalled();
  }
);

it('recovers only an unowned running row and leaves its new deadline for a later pass', async () => {
  const deps = dependencies();
  const due = candidate({ status: 'running', runId: 'run', runAuthorization: authorization });
  const recovered: SyncQueueOperation = {
    ...scope,
    version: 1,
    kind: 'queue-operation',
    key: 'native-operation-key',
    operationId: due.operationId,
    captureKey: 'capture',
    captureSha256: 'digest',
    rootKey: 'root',
    generation: 1,
    revision: due.revision + 1,
    status: 'interrupted',
    stage: 'writing',
    runId: null,
    authorization,
    writeStarted: true,
    outcome: 'unknown',
    attemptId: 'attempt',
    failureCode: 'interrupted',
    eventSequence: 1,
    pendingTransitions: [],
    droppedTransitions: 0,
    nextDueAt: 60_000,
    automaticRetryCount: 1,
  };
  deps.recoverInterrupted.mockResolvedValue({ status: 'finished', operation: recovered });
  deps.discoverDue.mockResolvedValue({ candidates: [due], progress: progress() });
  await createSyncQueueRetryWakeup(deps).run();
  expect(deps.recoverInterrupted).toHaveBeenCalledExactlyOnceWith(
    scope,
    due.operationId,
    due.revision
  );
  expect(deps.deferDue).not.toHaveBeenCalled();
  expect(deps.coordinator.start).not.toHaveBeenCalled();
});

it('continues past a busy recovery to a later eligible operation', async () => {
  const deps = dependencies();
  const busy = candidate({ status: 'running', runId: 'run', runAuthorization: authorization });
  const later = candidate({ operationId: 'later' });
  deps.discoverDue.mockResolvedValue({ candidates: [busy, later], progress: progress() });
  await createSyncQueueRetryWakeup(deps).run();
  expect(deps.deferDue).toHaveBeenCalledWith(busy);
  expect(deps.coordinator.start).toHaveBeenCalledExactlyOnceWith({
    scope,
    authorization,
    operationId: 'later',
    expectedRevision: later.revision,
  });
});

it('preserves the due deadline while an acknowledged matching job awaits its native queued claim', async () => {
  const deps = dependencies();
  const due = candidate({ status: 'queued', revision: 1 });
  const original = structuredClone(due);
  deps.discoverDue.mockResolvedValue({ candidates: [due], progress: progress() });
  deps.coordinator.inspect.mockResolvedValue(
    snapshot({
      phase: 'running',
      jobs: [
        {
          operationId: due.operationId,
          expectedRevision: due.revision,
          runId: null,
          state: 'running',
          stage: 'preparing',
          failureCode: null,
        },
      ],
    })
  );
  await createSyncQueueRetryWakeup(deps).run();
  expect(deps.deferDue).not.toHaveBeenCalled();
  expect(deps.coordinator.start).not.toHaveBeenCalled();
  expect(deps.recoverInterrupted).not.toHaveBeenCalled();
  expect(due).toEqual(original);
});

it('uses the second existing executor slot and refreshes observation before later dispatch', async () => {
  const deps = dependencies();
  const active = {
    operationId: 'unrelated',
    expectedRevision: 1,
    runId: 'live',
    state: 'running' as const,
    stage: 'writing' as const,
    failureCode: null,
  };
  const first = candidate();
  const later = candidate({ operationId: 'later' });
  deps.coordinator.inspect
    .mockResolvedValueOnce(snapshot({ phase: 'running', jobs: [active] }))
    .mockResolvedValueOnce(
      snapshot({ phase: 'running', jobs: [active, { ...active, operationId: first.operationId }] })
    );
  deps.discoverDue.mockResolvedValue({ candidates: [first, later], progress: progress() });
  await createSyncQueueRetryWakeup(deps).run();
  expect(deps.coordinator.start).toHaveBeenCalledExactlyOnceWith({
    scope,
    authorization,
    operationId: first.operationId,
    expectedRevision: first.revision,
  });
  expect(deps.coordinator.inspect).toHaveBeenCalledTimes(2);
  expect(deps.deferDue).toHaveBeenCalledExactlyOnceWith(later);
});

it.each([
  'alarm-get',
  'alarm-create',
  'connection-load',
  'schedule-load',
  'schedule-initialize',
  'discovery',
  'dispatch-inspect',
  'dispatch-start',
  'dispatch-defer',
  'dispatch-recover',
] as const)(
  'contains %s failure with a fixed diagnostic and allows a later pass',
  async (stage) => {
    const deps = dependencies();
    const error = new Error('private URL and credential detail');
    deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
    if (stage === 'alarm-get') deps.getAlarm.mockRejectedValueOnce(error);
    if (stage === 'alarm-create') {
      deps.createAlarm.mockRejectedValueOnce(error);
      deps.getAlarm.mockResolvedValueOnce(null);
    }
    if (stage === 'connection-load') deps.loadConnection.mockRejectedValueOnce(error);
    if (stage === 'schedule-load') deps.loadProgress.mockRejectedValueOnce(error);
    if (stage === 'schedule-initialize') {
      deps.loadProgress.mockResolvedValueOnce(null);
      deps.initializePage.mockRejectedValueOnce(error);
    }
    if (stage === 'discovery') deps.discoverDue.mockRejectedValueOnce(error);
    if (stage === 'dispatch-inspect') deps.coordinator.inspect.mockRejectedValueOnce(error);
    if (stage === 'dispatch-start') deps.coordinator.start.mockRejectedValueOnce(error);
    if (stage === 'dispatch-defer' || stage === 'dispatch-recover') {
      deps.discoverDue.mockResolvedValueOnce({
        candidates: [candidate({ status: 'running' })],
        progress: progress(),
      });
      if (stage === 'dispatch-defer') {
        deps.coordinator.inspect.mockResolvedValueOnce(snapshot({ phase: 'failed' }));
        deps.deferDue.mockRejectedValueOnce(error);
      } else deps.recoverInterrupted.mockRejectedValueOnce(error);
    }
    const owner = createSyncQueueRetryWakeup(deps);
    await expect(owner.run()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `sync.retry.deferred stage=${stage} reason=unexpected`
    );
    await owner.run();
    expect(deps.coordinator.start).toHaveBeenCalled();
  }
);

it('disposes pending work and unregisters without clearing restart state', async () => {
  const deps = dependencies();
  const unsubscribe = vi.fn();
  deps.subscribeAlarm.mockReturnValue(unsubscribe);
  const loaded = deferred<SyncConnectionMetadata | null>();
  deps.loadConnection.mockReturnValueOnce(loaded.promise);
  const entered = deferred<void>();
  deps.getAlarm.mockImplementationOnce(async () => {
    entered.resolve();
    return { periodInMinutes: 1 };
  });
  const owner = createSyncQueueRetryWakeup(deps);
  const work = owner.run();
  await entered.promise;
  owner.dispose();
  loaded.resolve(connection());
  await work;
  await owner.run();
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(deps.discoverDue).not.toHaveBeenCalled();
});

it('registers the browser startup event to recover a missing alarm without another extension event', async () => {
  const deps = dependencies();
  deps.getAlarm.mockResolvedValue(undefined);
  const owner = createSyncQueueRetryWakeup(deps);
  expect(deps.subscribeStartup).toHaveBeenCalledOnce();
  deps.subscribeStartup.mock.calls[0]![0]();
  await owner.run();
  expect(deps.createAlarm).toHaveBeenCalledExactlyOnceWith('sniptale:sync-queue-retry', {
    periodInMinutes: 1,
  });
  const unsubscribe = deps.subscribeStartup.mock.results[0]!.value;
  owner.dispose();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('reconciles committed captures before due discovery without requiring a save notification', async () => {
  const deps = dependencies();
  const reached = deferred<void>();
  const release = deferred<{ enqueued: number; existing: number; refused: number }>();
  deps.reconcileCaptures.mockImplementationOnce(() => {
    reached.resolve();
    return release.promise;
  });
  const owner = createSyncQueueRetryWakeup(deps);
  const running = owner.run();
  await reached.promise;
  expect(deps.reconcileCaptures).toHaveBeenCalledExactlyOnceWith(scope, authorization);
  expect(deps.loadProgress).not.toHaveBeenCalled();
  expect(deps.discoverDue).not.toHaveBeenCalled();
  release.resolve({ enqueued: 2, existing: 1, refused: 0 });
  await running;
  expect(deps.discoverDue).toHaveBeenCalledWith(scope, authorization, 16);
  owner.dispose();
});

it('preserves queued retries when reconciliation refuses and logs only a fixed message', async () => {
  const deps = dependencies();
  deps.reconcileCaptures.mockRejectedValueOnce(new Error('private endpoint and secret'));
  deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
  const owner = createSyncQueueRetryWakeup(deps);
  await owner.run();
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'sync.retry.deferred stage=capture-enqueue reason=unexpected'
  );
  await owner.run();
  expect(deps.reconcileCaptures).toHaveBeenCalledTimes(2);
  owner.dispose();
});

it('does not discover or dispatch after disposal while capture reconciliation is pending', async () => {
  const deps = dependencies();
  const reached = deferred<void>();
  const release = deferred<{ enqueued: number; existing: number; refused: number }>();
  deps.reconcileCaptures.mockImplementationOnce(() => {
    reached.resolve();
    return release.promise;
  });
  const owner = createSyncQueueRetryWakeup(deps);
  const running = owner.run();
  await reached.promise;
  owner.dispose();
  release.resolve({ enqueued: 1, existing: 0, refused: 0 });
  await running;
  expect(deps.loadProgress).not.toHaveBeenCalled();
  expect(deps.discoverDue).not.toHaveBeenCalled();
  expect(deps.coordinator.start).not.toHaveBeenCalled();
});

it('continues valid due work after a per-capture refusal without leaking capture details', async () => {
  const deps = dependencies();
  deps.reconcileCaptures.mockResolvedValue({ enqueued: 1, existing: 0, refused: 1 });
  deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
  const owner = createSyncQueueRetryWakeup(deps);
  await owner.run();
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'sync.retry.deferred stage=capture-enqueue reason=refused'
  );
  owner.dispose();
});

it('preserves legacy explicit queue retries without enabling automatic capture discovery', async () => {
  const deps = dependencies();
  const { workspace, ...legacy } = connection();
  void workspace;
  deps.loadConnection.mockResolvedValue(legacy);
  deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
  const owner = createSyncQueueRetryWakeup(deps);
  await owner.run();
  expect(deps.reconcileCaptures).not.toHaveBeenCalled();
  expect(deps.discoverDue).toHaveBeenCalledWith(scope, authorization, 16);
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  owner.dispose();
});

it('coalesces queue completions during an active pass into one trailing pass', async () => {
  const deps = dependencies();
  const held = deferred<SyncConnectionMetadata | null>();
  const entered = deferred<void>();
  deps.loadConnection.mockImplementationOnce(() => {
    entered.resolve();
    return held.promise;
  });
  const subscribeQueueSettled = vi
    .fn<(listener: () => void) => () => void>()
    .mockReturnValue(vi.fn());
  const owner = createSyncQueueRetryWakeup({ ...deps, subscribeQueueSettled });
  const first = owner.run();
  await entered.promise;
  const notify = subscribeQueueSettled.mock.calls[0]![0];
  notify();
  notify();
  notify();
  expect(deps.loadConnection).toHaveBeenCalledOnce();
  held.resolve(connection());
  await first;
  await owner.run();
  expect(deps.loadConnection).toHaveBeenCalledTimes(2);
  expect(deps.discoverDue).toHaveBeenCalledTimes(2);
  owner.dispose();
  notify();
  expect(deps.getAlarm).toHaveBeenCalledTimes(2);
});

it('starts the next native due work on completion and rechecks paused authority', async () => {
  const deps = dependencies();
  const subscribeQueueSettled = vi
    .fn<(listener: () => void) => () => void>()
    .mockReturnValue(vi.fn());
  const owner = createSyncQueueRetryWakeup({ ...deps, subscribeQueueSettled });
  await owner.run();
  deps.discoverDue.mockResolvedValueOnce({
    candidates: [candidate({ operationId: 'later' })],
    progress: progress(),
  });
  subscribeQueueSettled.mock.calls[0]![0]();
  await owner.run();
  expect(deps.coordinator.start).toHaveBeenCalledExactlyOnceWith({
    scope,
    authorization,
    operationId: 'later',
    expectedRevision: 4,
  });
  deps.loadConnection.mockResolvedValue({ ...connection(), phase: 'paused' });
  subscribeQueueSettled.mock.calls[0]![0]();
  await owner.run();
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  owner.dispose();
});

it('follows successful bounded initial discovery before reconciling its captures', async () => {
  const deps = dependencies();
  const discoverInitialRoots = vi
    .fn<NonNullable<SyncQueueRetryWakeupDependencies['discoverInitialRoots']>>()
    .mockResolvedValueOnce({ captured: 2, existing: 0, refused: 0, remaining: true })
    .mockResolvedValue({ captured: 1, existing: 0, refused: 0, remaining: false });
  const owner = createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots });
  await owner.run();
  await owner.run();
  expect(discoverInitialRoots).toHaveBeenCalledTimes(2);
  expect(discoverInitialRoots).toHaveBeenNthCalledWith(1, scope, authorization);
  expect(discoverInitialRoots.mock.invocationCallOrder[0]).toBeLessThan(
    deps.reconcileCaptures.mock.invocationCallOrder[0]!
  );
  expect(deps.reconcileCaptures).toHaveBeenCalledTimes(2);
  owner.dispose();
});

it.each([
  { captured: 0, existing: 0, refused: 0, remaining: true },
  { captured: 1, existing: 0, refused: 1, remaining: true },
])('leaves refused or stalled discovery for the alarm without a hot loop: %j', async (result) => {
  const deps = dependencies();
  const discoverInitialRoots = vi
    .fn<NonNullable<SyncQueueRetryWakeupDependencies['discoverInitialRoots']>>()
    .mockResolvedValue(result);
  const owner = createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots });
  await owner.run();
  expect(discoverInitialRoots).toHaveBeenCalledOnce();
  expect(deps.reconcileCaptures).toHaveBeenCalledOnce();
  owner.dispose();
});

it('continues four fresh queued jobs through two slots without deferring later work to the alarm', async () => {
  const deps = dependencies();
  const active = new Set<string>();
  const started = new Set<string>();
  const queued = ['first', 'second', 'third', 'fourth'];
  deps.coordinator.inspect.mockImplementation(async () =>
    snapshot({
      phase: active.size ? 'running' : 'idle',
      jobs: [...active].map((operationId) => ({
        operationId,
        expectedRevision: 4,
        state: 'running',
        stage: 'writing',
        runId: null,
        failureCode: null,
      })),
    })
  );
  deps.coordinator.start.mockImplementation(async ({ operationId }) => {
    active.add(operationId);
    started.add(operationId);
    return { executorId: 'executor', executorRevision: 3 };
  });
  deps.discoverDue.mockImplementation(async () => ({
    candidates: queued
      .filter((id) => !started.has(id))
      .map((operationId) => candidate({ operationId, status: 'queued' })),
    progress: progress(),
  }));
  const subscribeQueueSettled = vi
    .fn<(listener: () => void) => () => void>()
    .mockReturnValue(vi.fn());
  const owner = createSyncQueueRetryWakeup({ ...deps, subscribeQueueSettled });
  await owner.run();
  expect([...started]).toEqual(['first', 'second']);
  const notify = subscribeQueueSettled.mock.calls[0]![0];
  active.delete('first');
  notify();
  await owner.run();
  expect([...started]).toEqual(['first', 'second', 'third']);
  expect(deps.deferDue).not.toHaveBeenCalled();
  active.delete('second');
  notify();
  await owner.run();
  expect([...started]).toEqual(queued);
  expect(active.size).toBe(2);
  expect(deps.deferDue).not.toHaveBeenCalled();
  owner.dispose();
});

it('continues an empty source family only after its durable cursor advanced', async () => {
  const deps = dependencies();
  const discoverInitialRoots = vi
    .fn<NonNullable<SyncQueueRetryWakeupDependencies['discoverInitialRoots']>>()
    .mockResolvedValueOnce({
      captured: 0,
      existing: 0,
      refused: 0,
      remaining: true,
      advanced: true,
    })
    .mockResolvedValue({ captured: 0, existing: 0, refused: 0, remaining: false });
  const owner = createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots });
  await owner.run();
  await owner.run();
  expect(discoverInitialRoots).toHaveBeenCalledTimes(2);
  owner.dispose();
});

it('starts incoming after enrollment and preserves outgoing dispatch on refusal', async () => {
  const deps = dependencies();
  const discoverInitialRoots = vi
    .fn<NonNullable<SyncQueueRetryWakeupDependencies['discoverInitialRoots']>>()
    .mockResolvedValueOnce({ captured: 0, existing: 0, refused: 0, remaining: true })
    .mockResolvedValue({ captured: 0, existing: 0, refused: 0, remaining: false });
  const refreshIncoming = vi.fn().mockRejectedValue(new Error('Temporary incoming refusal'));
  deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
  const owner = createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots, refreshIncoming });
  await owner.run();
  expect(refreshIncoming).not.toHaveBeenCalled();
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  await owner.run();
  expect(refreshIncoming).toHaveBeenCalledOnce();
  expect(deps.coordinator.start).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalled();
  owner.dispose();
});

it('retains only known typed refusal codes and continues after a failed candidate', async () => {
  const deps = dependencies();
  deps.discoverDue.mockResolvedValue({
    candidates: [candidate(), candidate({ operationId: 'later' })],
    progress: progress(),
  });
  deps.coordinator.start.mockRejectedValueOnce(new SyncRemoteError('authentication', 401));
  await createSyncQueueRetryWakeup(deps).run();
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'sync.retry.deferred stage=dispatch-start reason=authentication'
  );
  expect(deps.coordinator.start).toHaveBeenCalledTimes(2);
});

it('excludes hostile errors and contains a throwing diagnostic sink', async () => {
  const deps = dependencies();
  const secret = 'https://private.test/path?id=secret Authorization: Bearer password capture-id';
  deps.coordinator.start.mockRejectedValueOnce(Object.assign(new Error(secret), { code: secret }));
  deps.discoverDue.mockResolvedValue({
    candidates: [candidate(), candidate({ operationId: 'later' })],
    progress: progress(),
  });
  warn.mockImplementationOnce(() => {
    throw new Error(secret);
  });
  const owner = createSyncQueueRetryWakeup(deps);
  await expect(owner.run()).resolves.toBeUndefined();
  expect(deps.coordinator.start).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'sync.retry.deferred stage=dispatch-start reason=unexpected'
  );
  expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  await owner.run();
  expect(deps.coordinator.start).toHaveBeenCalledTimes(4);
});

it.each([
  [new SyncWorkspaceError('workspace-changed'), 'workspace-changed'],
  [new SyncCatalogError('metadata-limit'), 'metadata-limit'],
  [Object.assign(new SyncRemoteError('transport'), { code: 'private-hostile-code' }), 'unexpected'],
])('retains only allowlisted typed retry reasons: %s', async (error, reason) => {
  const deps = dependencies();
  deps.discoverDue.mockRejectedValueOnce(error);
  await createSyncQueueRetryWakeup(deps).run();
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    `sync.retry.deferred stage=discovery reason=${reason}`
  );
});

it.each(['initial-discovery', 'capture-enqueue', 'incoming-refresh'] as const)(
  'names the contained %s failure and still dispatches queued work',
  async (stage) => {
    const deps = dependencies();
    const error = new SyncRemoteError('temporary');
    const discoverInitialRoots = vi
      .fn()
      .mockResolvedValue({ captured: 0, existing: 0, refused: 0, remaining: false });
    const refreshIncoming = vi.fn().mockResolvedValue(undefined);
    if (stage === 'initial-discovery') discoverInitialRoots.mockRejectedValueOnce(error);
    if (stage === 'capture-enqueue') deps.reconcileCaptures.mockRejectedValueOnce(error);
    if (stage === 'incoming-refresh') refreshIncoming.mockRejectedValueOnce(error);
    deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
    await createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots, refreshIncoming }).run();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `sync.retry.deferred stage=${stage} reason=temporary`
    );
    expect(deps.coordinator.start).toHaveBeenCalledOnce();
  }
);

it('retains stage and reason through the real persisted diagnostic observer', async () => {
  const actual = await vi.importActual<typeof import('@sniptale/platform/observability/logger')>(
    '@sniptale/platform/observability/logger'
  );
  const observed = vi.fn();
  const dispose = actual.installDiagnosticLogObserver(observed);
  const sink = { debug: vi.fn(), error: vi.fn(), info: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const real = actual.createLogger({ namespace: 'SyncQueueRetry', sink });
  warn.mockImplementationOnce(real.warn);
  const deps = dependencies();
  deps.discoverDue.mockRejectedValueOnce(new SyncRemoteError('authentication', 401));
  try {
    await createSyncQueueRetryWakeup(deps).run();
    expect(observed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        source: 'SyncQueueRetry',
        level: 'warn',
        message: 'sync.retry.deferred stage=discovery reason=authentication',
      })
    );
  } finally {
    dispose();
  }
});

it('retains an actual coordinator selection refusal in the persisted diagnostic message', async () => {
  const deps = dependencies();
  const coordinator = createSyncConnectionCoordinator({
    loadConnection: async () => null,
    loadWorkspace: async () => null,
    revokeWorkspace: vi.fn(),
    hasOriginPermission: async () => false,
    enrollConnection: vi.fn(),
    revokeConnection: vi.fn(),
    ensureDocument: vi.fn(),
    inspectExecutor: vi.fn(),
    startExecutor: vi.fn(),
    stopExecutor: vi.fn(),
    startWorkspaceExecutor: vi.fn(),
    createChallenge: () => 'challenge',
  });
  deps.coordinator.start.mockImplementation(coordinator.start.bind(coordinator));
  deps.discoverDue.mockResolvedValueOnce({ candidates: [candidate()], progress: progress() });
  await createSyncQueueRetryWakeup(deps).run();
  expect(warn).toHaveBeenCalledExactlyOnceWith(
    'sync.retry.deferred stage=dispatch-start reason=selection-changed'
  );
});

it.each([
  'coordinator-refused',
  'privacy-exclusion',
  'generation-changed',
  'selection-changed',
  'executor-unavailable',
  'binding-changed',
  'catalog-changed',
  'receipt-invalid',
] as const)(
  'retains the finite coordinator %s reason and continues later candidates',
  async (code) => {
    const deps = dependencies();
    deps.discoverDue.mockResolvedValue({
      candidates: [candidate(), candidate({ operationId: 'later' })],
      progress: progress(),
    });
    deps.coordinator.start.mockRejectedValueOnce(new SyncConnectionCoordinatorError(code));
    await createSyncQueueRetryWakeup(deps).run();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      `sync.retry.deferred stage=dispatch-start reason=${code}`
    );
    expect(deps.coordinator.start).toHaveBeenCalledTimes(2);
  }
);

it.each(['value', 'getter'] as const)(
  'rejects a hostile typed coordinator code %s without leaking or changing retry',
  async (kind) => {
    const deps = dependencies();
    const secret = 'https://private.test/path?id=private Authorization: Bearer password capture-id';
    const error = new SyncConnectionCoordinatorError('selection-changed');
    if (kind === 'value') Object.assign(error, { code: secret });
    else
      Object.defineProperty(error, 'code', {
        get() {
          throw new Error(secret);
        },
      });
    deps.coordinator.start.mockRejectedValueOnce(error);
    deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
    const owner = createSyncQueueRetryWakeup(deps);
    await expect(owner.run()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'sync.retry.deferred stage=dispatch-start reason=unexpected'
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
    await owner.run();
    expect(deps.coordinator.start).toHaveBeenCalledTimes(2);
  }
);

it('materializes checkpoints before reconciliation and incoming refresh', async () => {
  const deps = dependencies();
  const flushCheckpoints = vi
    .fn()
    .mockResolvedValue({ captured: 1, skipped: 0, refused: 0, remaining: false, advanced: true });
  const refreshIncoming = vi.fn().mockResolvedValue(undefined);
  const owner = createSyncQueueRetryWakeup({ ...deps, flushCheckpoints, refreshIncoming });
  await owner.run();
  expect(flushCheckpoints).toHaveBeenCalledExactlyOnceWith(
    scope,
    authorization,
    expect.any(Function)
  );
  expect(flushCheckpoints.mock.invocationCallOrder[0]).toBeLessThan(
    deps.reconcileCaptures.mock.invocationCallOrder[0]!
  );
  expect(deps.reconcileCaptures.mock.invocationCallOrder[0]).toBeLessThan(
    refreshIncoming.mock.invocationCallOrder[0]!
  );
  owner.dispose();
});

it('finishes a refused checkpoint suffix once and stops at wrap', async () => {
  const deps = dependencies();
  const completed = deferred<void>();
  const flushCheckpoints = vi
    .fn()
    .mockResolvedValueOnce({
      captured: 0,
      skipped: 63,
      refused: 1,
      remaining: true,
      advanced: true,
    })
    .mockImplementationOnce(async () => {
      completed.resolve();
      return { captured: 0, skipped: 1, refused: 0, remaining: false, advanced: true };
    });
  const owner = createSyncQueueRetryWakeup({ ...deps, flushCheckpoints });
  await owner.run();
  await completed.promise;
  await owner.run();
  expect(flushCheckpoints).toHaveBeenCalledTimes(2);
  owner.dispose();
});

it('preserves queued retries after checkpoint refusal with fixed diagnostics', async () => {
  const deps = dependencies();
  const flushCheckpoints = vi.fn().mockRejectedValue(new Error('private endpoint credential'));
  deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
  const owner = createSyncQueueRetryWakeup({ ...deps, flushCheckpoints });
  await owner.run();
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(
    'sync.retry.deferred stage=checkpoint-capture reason=unexpected'
  );
  owner.dispose();
});

it('stops after disposal while checkpoint materialization is pending', async () => {
  const deps = dependencies();
  const entered = deferred<void>();
  const release = deferred<{
    captured: number;
    skipped: number;
    refused: number;
    remaining: boolean;
    advanced: boolean;
  }>();
  const flushCheckpoints = vi.fn().mockImplementationOnce(() => {
    entered.resolve();
    return release.promise;
  });
  const refreshIncoming = vi.fn();
  const owner = createSyncQueueRetryWakeup({ ...deps, flushCheckpoints, refreshIncoming });
  const running = owner.run();
  await entered.promise;
  owner.dispose();
  release.resolve({ captured: 1, skipped: 0, refused: 0, remaining: true, advanced: true });
  await running;
  expect(deps.reconcileCaptures).not.toHaveBeenCalled();
  expect(refreshIncoming).not.toHaveBeenCalled();
  expect(deps.discoverDue).not.toHaveBeenCalled();
});

it('does not retry or mutate native work while shared secrets are locked', async () => {
  const deps = dependencies();
  const canDispatch = vi.fn(async () => false);
  const owner = createSyncQueueRetryWakeup({ ...deps, canDispatch });
  await owner.run();
  await owner.run();
  await owner.run();
  expect(deps.loadConnection).not.toHaveBeenCalled();
  expect(deps.reconcileCaptures).not.toHaveBeenCalled();
  expect(deps.discoverDue).not.toHaveBeenCalled();
  expect(deps.deferDue).not.toHaveBeenCalled();
  expect(deps.coordinator.start).not.toHaveBeenCalled();
  canDispatch.mockResolvedValue(true);
  await owner.run();
  expect(deps.discoverDue).toHaveBeenCalledOnce();
});

it('logs one fixed checkpoint phase and aggregate root/pass counts without generic duplicate refusal', async () => {
  const deps = dependencies();
  const flushCheckpoints = vi.fn().mockImplementation(async (_scope, _identity, observe) => {
    observe?.({ phase: 'preparing' });
    observe?.({
      phase: 'settled',
      counts: {
        capturedRoots: 1,
        acknowledgedRoots: 1,
        deadlineWaitingRoots: 2,
        scopeMismatchRoots: 0,
        invalidPendingRoots: 0,
        revisionChangedRoots: 1,
        predecessorWaitingRoots: 1,
        admissionRefusedRoots: 1,
        captureFailedRoots: 0,
        deferredRoots: 0,
        publicationBusyPasses: 0,
        progressChangedPasses: 0,
        admissionRefusedPasses: 0,
        failedPasses: 0,
      },
    });
    return { captured: 1, skipped: 4, refused: 1, remaining: false, advanced: true };
  });
  const owner = createSyncQueueRetryWakeup({ ...deps, flushCheckpoints });
  await owner.run();
  expect(info).toHaveBeenCalledTimes(2);
  expect(info).toHaveBeenCalledWith('sync.checkpoint.preparing');
  expect(info).toHaveBeenCalledWith(expect.stringContaining('deadlineWaitingRoots=2'));
  expect(info).toHaveBeenCalledWith(expect.stringContaining('revisionChangedRoots=1'));
  expect(warn).not.toHaveBeenCalledWith(
    'sync.retry.deferred stage=checkpoint-capture reason=refused'
  );
  owner.dispose();
});

it('contains checkpoint logger failure and continues queued retry dispatch', async () => {
  const deps = dependencies();
  info.mockImplementationOnce(() => {
    throw new Error('private logger failure');
  });
  const flushCheckpoints = vi.fn().mockImplementation(async (_scope, _identity, observe) => {
    observe?.({ phase: 'preparing' });
    return { captured: 1, skipped: 0, refused: 0, remaining: false, advanced: true };
  });
  deps.discoverDue.mockResolvedValue({ candidates: [candidate()], progress: progress() });
  const owner = createSyncQueueRetryWakeup({ ...deps, flushCheckpoints });
  await expect(owner.run()).resolves.toBeUndefined();
  expect(deps.coordinator.start).toHaveBeenCalledOnce();
  owner.dispose();
});

it('continues past a durably deferred initial refusal and retries the checkpoint after restart', async () => {
  const deps = dependencies();
  const discoverInitialRoots = vi
    .fn<NonNullable<SyncQueueRetryWakeupDependencies['discoverInitialRoots']>>()
    .mockResolvedValueOnce({
      captured: 0,
      existing: 0,
      refused: 1,
      remaining: true,
      advanced: true,
    })
    .mockResolvedValue({ captured: 0, existing: 0, refused: 0, remaining: false });
  const flushCheckpoints = vi
    .fn<NonNullable<SyncQueueRetryWakeupDependencies['flushCheckpoints']>>()
    .mockResolvedValue({ captured: 0, skipped: 0, refused: 1, remaining: false, advanced: true });
  const owner = createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots, flushCheckpoints });
  await owner.run();
  expect(deps.getAlarm).toHaveBeenCalledTimes(2);
  await owner.run();
  expect(discoverInitialRoots).toHaveBeenCalledTimes(2);
  expect(flushCheckpoints).toHaveBeenCalledTimes(2);
  owner.dispose();
  flushCheckpoints.mockResolvedValue({
    captured: 1,
    skipped: 0,
    refused: 0,
    remaining: false,
    advanced: true,
  });
  const restarted = createSyncQueueRetryWakeup({ ...deps, discoverInitialRoots, flushCheckpoints });
  await restarted.run();
  expect(flushCheckpoints).toHaveBeenCalledTimes(3);
  expect(flushCheckpoints.mock.invocationCallOrder[2]).toBeLessThan(
    deps.reconcileCaptures.mock.invocationCallOrder[2]!
  );
  restarted.dispose();
});
