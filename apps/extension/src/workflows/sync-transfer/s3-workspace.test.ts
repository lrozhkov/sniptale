// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import {
  encodeSyncWorkspaceMarker,
  SYNC_WORKSPACE_MARKER_KEY,
} from '../../contracts/sync-workspace';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { finishSyncWorkspaceCreation } from './workspace-create';

const native = vi.hoisted(() => ({ load: vi.fn(), command: vi.fn(), complete: vi.fn() }));
vi.mock('../../composition/persistence/remote-connection/workspace-allocation', () => ({
  loadSyncWorkspaceAllocation: native.load,
  commandSyncWorkspaceAllocation: native.command,
  completeSyncWorkspaceMarker: native.complete,
}));
beforeEach(() => vi.resetAllMocks());

const spaceId = '10000000-0000-4000-8000-000000000001';
const bootstrapId = '20000000-0000-4000-8000-000000000002';
const incarnation = '30000000-0000-4000-8000-000000000003';
const marker = encodeSyncWorkspaceMarker(spaceId, bootstrapId);
function create(scenario: 'lost' | 'collision' | 'foreign' | 'extra') {
  const identity = { incarnation, revision: 3 };
  const plan = {
    version: 2,
    kind: 'sync-workspace-allocation',
    key: 'workspace-allocation',
    provider: 's3',
    s3: { endpoint: 'https://store.example', region: 'auto', bucket: 'sample', addressing: 'path' },
    accountId: 's3',
    parentUrl: 'https://store.example/sample/',
    rootUrl: 'https://store.example/sample/Sniptale-' + bootstrapId + '/',
    phase: 'preparing-marker',
    marker: { text: marker.text, fingerprint: marker.identity.fingerprint },
    identity,
    spaceId,
    bootstrapId,
    createdAt: 1,
  };
  native.load.mockResolvedValue(plan);
  native.command.mockResolvedValue({
    ...plan,
    phase: 'publishing-marker',
    identity: { incarnation, revision: 4 },
  });
  native.complete.mockResolvedValue({
    ...plan,
    phase: 'ready',
    identity: { incarnation, revision: 5 },
  });
  let body: Blob | null = null;
  const remote: SyncRemoteStore = {
    async list(prefix) {
      const objects = [];
      if (body && prefix === '.sniptale/')
        objects.push({ key: SYNC_WORKSPACE_MARKER_KEY, size: body.size });
      if (body && prefix === '' && scenario === 'extra')
        objects.push({ key: 'foreign.txt', size: 1 });
      return { objects, prefixes: body && prefix === '' ? ['.sniptale/'] : [], nextCursor: null };
    },
    async stat(key) {
      if (!body || key !== SYNC_WORKSPACE_MARKER_KEY) throw new SyncRemoteError('missing');
      return { size: body.size };
    },
    async read() {
      return body!.stream();
    },
    write: vi.fn(),
  };
  const publishMarker = vi.fn(async (value: string) => {
    body = new Blob([
      scenario === 'foreign' ? encodeSyncWorkspaceMarker(spaceId, incarnation).text : value,
    ]);
    if (scenario === 'lost') throw new SyncRemoteError('transport');
    throw new SyncRemoteError('collision', scenario === 'foreign' ? 409 : 412);
  });
  const result = finishSyncWorkspaceCreation(
    async () => ({ remote, publishMarker }),
    identity,
    new AbortController().signal
  );
  return { result, remote, publishMarker };
}
it.each(['lost', 'collision'] as const)(
  'admits only the matching creation after a lost response (%s)',
  async (scenario) => {
    const f = create(scenario);
    await expect(f.result).resolves.toMatchObject({
      identity: marker.identity,
      allocation: { phase: 'ready' },
    });
    expect(f.publishMarker).toHaveBeenCalledOnce();
    expect(native.complete).toHaveBeenCalledExactlyOnceWith(
      { incarnation, revision: 4 },
      marker.identity
    );
    expect(f.remote.write).not.toHaveBeenCalled();
  }
);
it.each(['foreign', 'extra'] as const)(
  'refuses a concurrent foreign marker or extra object (%s)',
  async (scenario) => {
    const f = create(scenario);
    await expect(f.result).rejects.toMatchObject({
      code: scenario === 'extra' ? 'foreign-metadata' : 'collision',
    });
    expect(f.publishMarker).toHaveBeenCalledOnce();
    expect(f.remote.write).not.toHaveBeenCalled();
    expect(native.complete).not.toHaveBeenCalled();
  }
);
