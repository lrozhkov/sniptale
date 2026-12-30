// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SyncProductStatus } from '../../../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { createSyncProductClient } from '../../../../platform/runtime-messaging/sync-product-client';
import {
  createSyncConnectionController,
  type SyncConnectionViewState,
} from './sync-connection-controller';

const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
  vi.restoreAllMocks();
});
function ready(revision = 1, phase: 'ready' | 'checking' = 'ready'): SyncProductStatus {
  return {
    connection: null,
    products: [],
    workspaceJob: null,
    workspace: {
      source: {
        kind: 'join',
        identity: { incarnation: '11111111-1111-4111-8111-111111111111', revision },
      },
      phase,
      rootUrl: 'https://dav.example/workspace/',
      accountId: 'fixture',
    },
  };
}
function setup(
  readLocalPresence: () => Promise<boolean>,
  initial = ready(),
  ensureUnlocked?: () => Promise<void>
) {
  const client = createSyncProductClient();
  const status = vi
    .spyOn(client, 'readStatus')
    .mockResolvedValue({ kind: 'status', status: initial });
  vi.spyOn(client, 'readCheckpointPolicy').mockResolvedValue({
    kind: 'checkpoint-policy',
    intervalMs: 300000,
  });
  let settled = () => {};
  vi.spyOn(client, 'subscribeToWorkspaceSettled').mockImplementation((listener) => {
    settled = listener;
    return () => {};
  });
  const snapshots: SyncConnectionViewState[] = [];
  const changed = vi.fn((state: SyncConnectionViewState) => {
    snapshots.push(structuredClone(state));
  });
  const controller = createSyncConnectionController({
    client,
    ...(ensureUnlocked ? { ensureUnlocked } : {}),
    requestPermission: async () => false,
    onChange: changed,
    readLocalPresence,
  });
  disposals.push(() => controller.dispose());
  const latest = () => snapshots.at(-1);
  const refresh = async (next: SyncProductStatus) => {
    status.mockResolvedValue({ kind: 'status', status: next });
    await act(async () => settled());
  };
  return { client, controller, changed, snapshots, latest, refresh };
}
it('checks presence once per ready source and ignores the older source response', async () => {
  let finishOld!: (value: boolean) => void;
  const read = vi
    .fn<() => Promise<boolean>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        })
    )
    .mockResolvedValue(false);
  const f = setup(read);
  await act(async () => f.controller.activate());
  expect(read).toHaveBeenCalledOnce();
  expect(f.latest()?.localPresence).toBe('loading');
  await f.refresh(ready(2));
  expect(f.latest()?.localPresence).toBe('empty');
  await act(async () => finishOld(true));
  expect(f.latest()?.localPresence).toBe('empty');
  await f.refresh(structuredClone(ready(2)));
  expect(read).toHaveBeenCalledTimes(2);
});
it('keeps a failed presence query unavailable without retaining its private error', async () => {
  const read = vi
    .fn<() => Promise<boolean>>()
    .mockRejectedValue(new Error('private-native-canary'));
  const f = setup(read);
  await act(async () => f.controller.activate());
  expect(f.latest()?.localPresence).toBe('unavailable');
  expect(JSON.stringify(f.snapshots)).not.toContain('private-native-canary');
});
it('does not inspect checking or invalidated setup and rejects a response after ready is lost', async () => {
  let finish!: (value: boolean) => void;
  const read = vi.fn<() => Promise<boolean>>().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const f = setup(read, ready(1, 'checking'));
  await act(async () => f.controller.activate());
  expect(read).not.toHaveBeenCalled();
  await f.refresh(ready());
  expect(read).toHaveBeenCalledOnce();
  await f.refresh(ready(1, 'checking'));
  await act(async () => finish(true));
  expect(f.latest()?.localPresence).toBe('loading');
  f.controller.invalidateSetup();
  await f.refresh(ready());
  expect(read).toHaveBeenCalledOnce();
  expect(f.latest()?.localPresence).toBe('loading');
});
it('does not publish a retained presence result after disposal', async () => {
  let finish!: (value: boolean) => void;
  const read = vi.fn<() => Promise<boolean>>().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const f = setup(read);
  await act(async () => f.controller.activate());
  expect(read).toHaveBeenCalledOnce();
  f.controller.dispose();
  const before = f.changed.mock.calls.length;
  await act(async () => finish(true));
  expect(f.changed).toHaveBeenCalledTimes(before);
});
it('rereads a reactivated lifetime and ignores its predecessor with the same source identity', async () => {
  let finishOld!: (value: boolean) => void;
  const read = vi
    .fn<() => Promise<boolean>>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        })
    )
    .mockResolvedValue(false);
  const f = setup(read);
  await act(async () => f.controller.activate());
  f.controller.dispose();
  await act(async () => f.controller.activate());
  expect(read).toHaveBeenCalledTimes(2);
  expect(f.latest()?.localPresence).toBe('empty');
  const before = f.changed.mock.calls.length;
  await act(async () => finishOld(true));
  expect(f.changed).toHaveBeenCalledTimes(before);
  expect(f.latest()?.localPresence).toBe('empty');
});
it('does not inspect connected state that retains a ready workspace', async () => {
  let finish!: (value: boolean) => void;
  const read = vi.fn<() => Promise<boolean>>().mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const connected = ready();
  connected.connection = {
    expected: { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 },
    phase: 'active',
    rootUrl: 'https://dav.example/workspace/',
    accountId: 'fixture',
  };
  const f = setup(read, connected);
  await act(async () => f.controller.activate());
  expect(read).not.toHaveBeenCalled();
  await f.refresh(ready());
  expect(read).toHaveBeenCalledOnce();
  await f.refresh(connected);
  await act(async () => finish(true));
  expect(f.latest()?.localPresence).toBe('loading');
});
it('does not start a presence read after the ready observer closes its controller', async () => {
  const read = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
  const f = setup(read);
  f.changed.mockImplementationOnce(() => f.controller.dispose());
  await act(async () => f.controller.activate());
  expect(read).not.toHaveBeenCalled();
});

function connectedStatus(revision = 1): SyncProductStatus {
  return {
    connection: {
      expected: { incarnation: '10000000-0000-4000-8000-000000000001', revision },
      phase: 'paused',
      rootUrl: 'https://dav.example/workspace/',
      accountId: 'fixture',
    },
    workspace: null,
    products: [],
    workspaceJob: null,
  };
}
it('does not prepare or automatically resume a paused local-only selection', async () => {
  const f = setup(async () => false, connectedStatus());
  const flush = vi.spyOn(f.client, 'flushCheckpoints');
  const resume = vi.spyOn(f.client, 'resumeConnection');
  await act(async () => f.controller.activate());
  await act(async () => f.controller.prepareLocalOnly());
  expect(f.latest()?.localOnly).toBeNull();
  expect(f.latest()?.message).toBeNull();
  expect(flush).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  f.controller.dispose();
});
it('holds duplicate credential submission through shared unlock and cancels continuation on disposal', async () => {
  let unlock!: () => void;
  const ensureUnlocked = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        unlock = resolve;
      })
  );
  const f = setup(async () => false, connectedStatus(), ensureUnlocked);
  const update = vi.spyOn(f.client, 'updateConnectionAuthentication');
  await act(async () => f.controller.activate());
  const saved = vi.fn();
  const authentication = { kind: 'basic' as const, username: 'fixture', password: 'secret' };
  const first = f.controller.updateAuthentication(authentication, saved);
  await f.controller.updateAuthentication(authentication, saved);
  expect(ensureUnlocked).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalled();
  f.controller.dispose();
  unlock();
  await first;
  expect(update).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
});
it('reloads the reservation after refusal so explicit retry uses fresh identity', async () => {
  const f = setup(async () => false, connectedStatus());
  const update = vi
    .spyOn(f.client, 'updateConnectionAuthentication')
    .mockRejectedValueOnce(new Error('refused'))
    .mockResolvedValue({ kind: 'status', status: connectedStatus(4) });
  await act(async () => f.controller.activate());
  vi.mocked(f.client.readStatus).mockResolvedValue({ kind: 'status', status: connectedStatus(2) });
  const authentication = { kind: 'basic' as const, username: 'fixture', password: 'secret' };
  await f.controller.updateAuthentication(authentication, vi.fn());
  expect(f.latest()?.status?.connection?.expected.revision).toBe(2);
  expect(f.latest()?.message).toBe('failed');
  await f.controller.updateAuthentication(authentication, vi.fn());
  expect(update).toHaveBeenLastCalledWith({
    expected: connectedStatus(2).connection!.expected,
    authentication,
  });
  expect(f.latest()?.status?.connection?.phase).toBe('paused');
});

it.each([
  ['catalog-storage', 'catalogStorage'],
  ['metadata-limit', 'catalogCapacity'],
  ['invalid-data', 'catalogIncomplete'],
] as const)(
  'reports %s in Settings and admits a successful catalog retry',
  async (failureCode, message) => {
    const f = setup(async () => false);
    await act(async () => f.controller.activate());
    const requestId = '12345678-0000-4000-8000-000000000001';
    vi.spyOn(f.client, 'refreshCatalog').mockResolvedValue({ kind: 'accepted', requestId });
    vi.spyOn(f.client, 'waitForOperation')
      .mockResolvedValueOnce({
        kind: 'operation',
        job: { requestId, kind: 'catalog-refresh', state: 'failed', failureCode },
        completion: null,
      })
      .mockResolvedValueOnce({
        kind: 'operation',
        job: { requestId, kind: 'catalog-refresh', state: 'ready', failureCode: null },
        completion: { kind: 'catalog', count: 1 },
      });
    await act(async () => f.controller.refresh());
    expect(f.latest()?.message).toBe(message);
    await act(async () => f.controller.refresh());
    expect(f.latest()?.message).toBe('refreshed');
  }
);

const s3Authentication = {
  kind: 's3' as const,
  accessKeyId: 'private-test-id',
  secretAccessKey: 'private-test-key',
  sessionToken: 'private-test-token',
};

function s3Status(revision = 1): SyncProductStatus {
  const status = connectedStatus(revision);
  return {
    ...status,
    connection: {
      ...status.connection!,
      accountId: 's3',
      rootUrl: 'https://storage.example/library/workspace/',
      s3: {
        endpoint: 'https://storage.example',
        bucket: 'library',
        region: 'us-east-1',
        addressing: 'path',
      },
    },
  };
}

it('does not dispatch S3 credential repair after disposal during unlock', async () => {
  let unlock!: () => void;
  const ensureUnlocked = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        unlock = resolve;
      })
  );
  const f = setup(async () => false, s3Status(), ensureUnlocked);
  const update = vi.spyOn(f.client, 'updateConnectionAuthentication');
  await act(async () => f.controller.activate());
  const saved = vi.fn();
  const pending = f.controller.updateAuthentication(s3Authentication, saved);
  await f.controller.updateAuthentication(s3Authentication, saved);
  expect(ensureUnlocked).toHaveBeenCalledOnce();
  f.controller.dispose();
  f.controller.activate();
  unlock();
  await pending;
  expect(update).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
  expect(JSON.stringify(f.snapshots)).not.toContain('private-test-');
});

it('retries S3 credential repair only against the refreshed revision', async () => {
  const f = setup(async () => false, s3Status());
  const update = vi
    .spyOn(f.client, 'updateConnectionAuthentication')
    .mockRejectedValueOnce(new Error('private-test-transport'))
    .mockResolvedValue({ kind: 'status', status: s3Status(5) });
  await act(async () => f.controller.activate());
  const saved = vi.fn();
  vi.mocked(f.client.readStatus).mockResolvedValue({ kind: 'status', status: s3Status(3) });
  await f.controller.updateAuthentication(s3Authentication, saved);
  expect(f.latest()?.message).toBe('failed');
  expect(saved).not.toHaveBeenCalled();
  await f.controller.updateAuthentication(s3Authentication, saved);
  expect(update.mock.calls.map(([input]) => input.expected.revision)).toEqual([1, 3]);
  expect(saved).toHaveBeenCalledOnce();
  expect(f.latest()?.status?.connection).toEqual(s3Status(5).connection);
  expect(JSON.stringify(f.snapshots)).not.toContain('private-test-');
});

it('refuses to rotate keys across WebDAV and S3 even when the account label matches', async () => {
  const status = connectedStatus();
  status.connection!.accountId = 's3';
  const f = setup(async () => false, status);
  const update = vi.spyOn(f.client, 'updateConnectionAuthentication');
  await act(async () => f.controller.activate());
  await f.controller.updateAuthentication(s3Authentication, vi.fn());
  await f.refresh(s3Status());
  await f.controller.updateAuthentication(
    { kind: 'basic', username: 's3', password: 'test' },
    vi.fn()
  );
  expect(update).not.toHaveBeenCalled();
});
