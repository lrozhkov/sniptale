// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { scanSyncCatalog } from './catalog';
import { compactCatalogAttempt } from './catalog-archive';
import { projectSyncCatalog } from './catalog-graph';
import {
  attempt,
  fixture,
  mediaEnvelope,
  projectWithExportsAttempt,
} from './incoming.test-support';
import { createSyncDownloadAllowance } from './native-residency';
import { repairNativeEditingRoot } from './native-repair';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';
import { createSyncAttempt, hashSyncText, parseSyncAttemptText } from './wire-record';
import { MAX_CATALOG_METADATA_BYTES } from '../../composition/persistence/sync-catalog/limits';

const io = vi.hoisted(() => ({
  admission: vi.fn(),
  sources: vi.fn(),
}));
vi.mock('../../composition/persistence/sync-capture/catalog-admission', () => ({
  loadMaterializedCatalogSelections: io.admission,
}));
vi.mock('./native-cache', () => ({ readNativeRepairSources: io.sources }));
beforeEach(() => {
  vi.resetAllMocks();
  io.admission.mockImplementation(async ({ selections }: { selections: unknown[] }) => selections);
  io.sources.mockReturnValue([{ blob: new Blob([new Uint8Array(3)]), mimeType: 'image/png' }]);
});

async function selectedFixture(project = false, duplicate = false) {
  const f = await fixture(project, duplicate);
  const { operation } = f.selected;
  const bodies = new Map<string, Blob>(f.data);
  for (const entry of f.catalog.operations.values()) {
    for (const existing of entry.attempts) {
      const { recordText, recordKey } = await createSyncAttempt(
        existing.operationText,
        existing.attemptId,
        existing.objects
      );
      bodies.set(recordKey, new Blob([recordText]));
    }
  }
  const read = vi.fn<SyncRemoteStore['read']>(async (key) => {
    const body = bodies.get(key);
    if (!body) throw new SyncRemoteError('missing');
    return body.stream();
  });
  const write = vi.fn<SyncRemoteStore['write']>(async (key, body) => {
    expect(bodies.has(key)).toBe(false);
    bodies.set(key, body);
  });
  const remote: SyncRemoteStore = {
    ...f.remote,
    read,
    write,
    list: async (prefix) => ({
      objects: [...bodies]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, blob]) => ({ key, size: blob.size })),
      prefixes: [],
      nextCursor: null,
    }),
  };
  const authorization = { incarnation: '22222222-2222-4222-8222-222222222222', revision: 1 };
  const controller = new AbortController();
  const args = {
    root: { rootKind: operation.rootKind, rootId: operation.rootId },
    operationId: operation.operationId,
    expected: { ...authorization },
    authorization,
    binding: {
      provider: 'webdav' as const,
      accountId: 'owner',
      rootUrl: 'https://dav.example.test/workspace/',
      spaceId: 'space',
      connectionGeneration: 3,
      profileCreatedAt: 1,
    },
    catalog: f.catalog,
    refreshCatalog: vi.fn(() => scanSyncCatalog(remote, 'space', controller.signal)),
    assertCurrent: vi.fn(async () => undefined),
    signal: controller.signal,
    remote,
  };
  return { ...f, args, controller, bodies, read, write, key: f.selected.objects[0]!.remoteKey };
}

it('repairs only damaged project bytes and verifies the new file and immutable manifest', async () => {
  const f = await selectedFixture(true);
  const [first, second] = f.selected.objects;
  f.bodies.set(second!.remoteKey, new Blob(['bad']));
  await expect(repairNativeEditingRoot(f.args)).resolves.toEqual({
    checked: 2,
    restored: 1,
    unavailable: 0,
    firstUnavailable: null,
  });
  expect(f.write).toHaveBeenCalledTimes(2);
  const [fileKey] = f.write.mock.calls[0]!;
  const [manifestKey, manifest] = f.write.mock.calls[1]!;
  const checked = await parseSyncAttemptText(await manifest.text());
  expect(checked.operation).toEqual(f.selected.operation);
  expect(checked.recordKey).toBe(manifestKey);
  expect(checked.objects).toEqual([first, { ...second, remoteKey: fileKey }]);
  expect(fileKey).toContain('/' + checked.attemptId + '/');
  expect(await f.bodies.get(second!.remoteKey)!.text()).toBe('bad');
  expect(f.read.mock.calls.map(([key]) => key)).toEqual(
    expect.arrayContaining([fileKey, manifestKey])
  );
  expect(f.read.mock.calls.map(([key]) => key)).not.toContain(
    f.catalog.operations.get('media-op')!.attempts[0]!.objects[0]!.remoteKey
  );
  expect(io.admission).toHaveBeenCalledWith(
    expect.objectContaining({
      forOpening: true,
      selections: [
        {
          ...f.args.root,
          operationId: f.args.operationId,
          sourceDigest: hashSyncText(f.selected.operationText),
        },
      ],
    })
  );
});

it('stops after verifying the first complete attempt without reading spare copies', async () => {
  const f = await selectedFixture(false, true);
  expect(f.catalog.operations.get(f.args.operationId)!.attempts).toHaveLength(2);
  await expect(repairNativeEditingRoot(f.args)).resolves.toEqual({
    checked: 1,
    restored: 0,
    unavailable: 0,
    firstUnavailable: null,
  });
  expect(f.read.mock.calls.map(([key]) => key)).toEqual([f.key]);
  expect(io.sources).not.toHaveBeenCalled();
  expect(f.write).not.toHaveBeenCalled();
});

it('uses an intact alternative without writing a redundant attempt or reading local bytes', async () => {
  const f = await selectedFixture(false, true);
  f.bodies.set(f.key, new Blob(['bad']));
  await expect(repairNativeEditingRoot(f.args)).resolves.toMatchObject({
    checked: 1,
    restored: 0,
    unavailable: 0,
  });
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(io.sources).not.toHaveBeenCalled();
  expect(f.write).not.toHaveBeenCalled();
});

it.each([false, true])(
  'rechecks compact historical mappings before a repair write, altered body %s',
  async (damaged) => {
    const f = await selectedFixture();
    const current = await attempt(mediaEnvelope().envelope, 'later', 3, ['media-op']);
    const physical = await createSyncAttempt(current.operationText, current.attemptId);
    f.bodies.set(physical.recordKey, new Blob([physical.recordText]));
    f.bodies.set(current.objects[0]!.remoteKey, new Blob(['bad']));
    const compact = compactCatalogAttempt(f.selected, f.bodies.get(f.selected.recordKey)!);
    if (damaged) compact.body = new Blob([physical.recordText]);
    const catalog = { ...f.catalog, ...projectSyncCatalog('space', [compact, current]) };
    const result = repairNativeEditingRoot({ ...f.args, catalog, operationId: 'later' });
    if (damaged) {
      await expect(result).rejects.toThrow();
      expect(f.read.mock.calls.map(([key]) => key)).not.toContain(f.key);
      expect(f.write).not.toHaveBeenCalled();
    } else {
      await expect(result).resolves.toMatchObject({ restored: 1, unavailable: 0 });
      expect(f.write).toHaveBeenCalledOnce();
      const checked = await parseSyncAttemptText(await f.write.mock.calls[0]![1].text());
      expect(checked.operation).toEqual(current.operation);
      expect(checked.objects).toEqual(f.selected.objects);
    }
    expect(io.sources).not.toHaveBeenCalled();
  }
);

it('relinks verified older bytes of the same root after a later edit reused a damaged key', async () => {
  const f = await selectedFixture();
  const current = await attempt(mediaEnvelope().envelope, 'later', 3, ['media-op']);
  const physical = await createSyncAttempt(current.operationText, current.attemptId);
  f.bodies.set(physical.recordKey, new Blob([physical.recordText]));
  f.bodies.set(current.objects[0]!.remoteKey, new Blob(['bad']));
  const catalog = await f.args.refreshCatalog();
  await expect(
    repairNativeEditingRoot({ ...f.args, catalog, operationId: 'later' })
  ).resolves.toMatchObject({ restored: 1, unavailable: 0 });
  expect(f.write).toHaveBeenCalledOnce();
  const checked = await parseSyncAttemptText(await f.write.mock.calls[0]![1].text());
  expect(checked.operation).toEqual(current.operation);
  expect(checked.objects).toEqual(f.selected.objects);
  expect(io.sources).not.toHaveBeenCalled();
});

it.each([
  { reason: 'missing', sources: [] },
  { reason: 'corrupt', sources: [{ blob: new Blob(['bad']), mimeType: 'image/png' }] },
])(
  'reports the unavailable original by ordinal and refuses $reason local data',
  async ({ sources }) => {
    const f = await selectedFixture();
    f.bodies.delete(f.key);
    io.sources.mockReturnValue(sources);
    await expect(repairNativeEditingRoot(f.args)).resolves.toEqual({
      checked: 1,
      restored: 0,
      unavailable: 1,
      firstUnavailable: 1,
    });
    expect(f.write).not.toHaveBeenCalled();
  }
);

it.each(['authentication', 'temporary', 'access-denied', 'transport'] as const)(
  'refuses a second read or a write after %s',
  async (code) => {
    const f = await selectedFixture(false, true);
    f.read.mockRejectedValueOnce(new SyncRemoteError(code));
    await expect(repairNativeEditingRoot(f.args)).rejects.toMatchObject({ code });
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.write).not.toHaveBeenCalled();
  }
);

it.each(['connection', 'root', 'receipt', 'pending', 'mapping', 'fork'] as const)(
  'refuses a changed %s before trusting any remote bytes',
  async (change) => {
    const f = await selectedFixture();
    switch (change) {
      case 'connection':
        f.args.expected.revision++;
        break;
      case 'root':
        f.args.root.rootId = 'other';
        break;
      case 'pending':
        f.args.catalog.pending.push('unavailable');
        break;
      case 'fork':
        [...f.args.catalog.roots.values()][0]!.conflict = true;
        break;
      case 'receipt':
        io.admission.mockResolvedValue([]);
        break;
      case 'mapping':
        f.args.catalog.operations.get('media-op')!.attempts[0]!.objects[0]!.remoteKey =
          'Files/other/unauthorized';
        break;
    }
    await expect(repairNativeEditingRoot(f.args)).rejects.toThrow();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  }
);

it('does not upload bytes when the additional manifest exceeds catalog capacity', async () => {
  const f = await selectedFixture();
  f.args.catalog.metadataBytes = MAX_CATALOG_METADATA_BYTES;
  f.bodies.delete(f.key);
  await expect(repairNativeEditingRoot(f.args)).rejects.toMatchObject({ code: 'metadata-limit' });
  expect(f.write).not.toHaveBeenCalled();
});

it.each([
  'concurrent writer',
  'deleted root',
  'recreated root',
  'cancellation',
  'bad upload',
] as const)('withholds the manifest after a delayed file write and %s', async (change) => {
  const f = await selectedFixture();
  f.bodies.delete(f.key);
  f.write.mockImplementationOnce(async (key, blob) => {
    f.bodies.set(key, change === 'bad upload' ? new Blob(['bad']) : blob);
    if (change === 'cancellation') f.controller.abort();
    if (change === 'recreated root') f.args.assertCurrent.mockRejectedValue(new Error('stale'));
    if (change === 'deleted root') io.admission.mockResolvedValue([]);
    if (change === 'concurrent writer') {
      const newer = await attempt(mediaEnvelope().envelope, 'newer', 4, ['media-op']);
      const record = await createSyncAttempt(newer.operationText, newer.attemptId);
      f.bodies.set(record.recordKey, new Blob([record.recordText]));
    }
  });
  await expect(repairNativeEditingRoot(f.args)).rejects.toThrow();
  expect(f.write).toHaveBeenCalledOnce();
  expect(f.write.mock.calls[0]![0]).toMatch(/^Files\//u);
});

it('rechecks the catalog on retry after an interrupted manifest acknowledgement', async () => {
  const f = await selectedFixture();
  f.bodies.delete(f.key);
  f.write.mockImplementation(async (key, blob) => {
    f.bodies.set(key, blob);
    if (key.startsWith('.sniptale/')) throw new SyncRemoteError('transport');
  });
  await expect(repairNativeEditingRoot(f.args)).rejects.toMatchObject({ code: 'transport' });
  const catalog = await f.args.refreshCatalog();
  await expect(repairNativeEditingRoot({ ...f.args, catalog })).resolves.toMatchObject({
    checked: 1,
    restored: 0,
    unavailable: 0,
  });
  expect(f.write).toHaveBeenCalledTimes(2);
});

async function deferredExportsFixture() {
  const f = await selectedFixture();
  const project = await projectWithExportsAttempt(2);
  const original = new Blob(['src']);
  const exported = new Blob(['exp']);
  const operationText = JSON.stringify({
    ...project.operation,
    objects: project.operation.objects.map(({ objectId }) => ({
      objectId,
      sha256: hashSyncText(objectId === 'private' ? 'src' : 'exp'),
    })),
  });
  const first = await createSyncAttempt(operationText, project.attemptId);
  const fresh = await createSyncAttempt(operationText, '00000000-0000-0000-0000-000000000003');
  const shared = first.objects.find((item) => item.objectId === 'export-0')!;
  const second = await createSyncAttempt(
    operationText,
    fresh.attemptId,
    fresh.objects.map((item) =>
      item.objectId === 'export-1' ? { ...item, remoteKey: shared.remoteKey } : item
    )
  );
  for (const record of [first, second])
    f.bodies.set(record.recordKey, new Blob([record.recordText]));
  const source = first.objects.find((item) => item.objectId === 'private')!;
  const replacement = second.objects.find((item) => item.objectId === 'export-0')!;
  f.bodies.set(source.remoteKey, original);
  f.bodies.set(shared.remoteKey, exported);
  f.bodies.set(replacement.remoteKey, exported);
  // Only the project source is resident. Neither deferred export can be repaired from it.
  io.sources.mockReturnValue([{ blob: original, mimeType: 'image/png' }]);
  const { rootKind, rootId, operationId } = project.operation;
  const args = {
    ...f.args,
    root: { rootKind, rootId },
    operationId,
    catalog: await f.args.refreshCatalog(),
  };
  f.read.mockClear();
  return { ...f, args, first, second, operationText, source, replacement };
}

it('reassigns verified copies for deferred duplicate exports across incomplete attempts', async () => {
  const f = await deferredExportsFixture();
  const downloadAllowance = createSyncDownloadAllowance({ maxBytes: 1024 * 1024, maxObjects: 6 });
  await expect(repairNativeEditingRoot({ ...f.args, downloadAllowance })).resolves.toEqual({
    checked: 3,
    restored: 2,
    unavailable: 0,
    firstUnavailable: null,
  });
  expect(io.sources).not.toHaveBeenCalled();
  expect(f.write).toHaveBeenCalledOnce();
  const [key, manifest] = f.write.mock.calls[0]!;
  const checked = await parseSyncAttemptText(await manifest.text());
  expect(checked.recordKey).toBe(key);
  expect(JSON.stringify(checked.operation)).toBe(f.operationText);
  expect(checked.objects).toEqual(
    f.second.objects.map((item) => (item.objectId === 'private' ? f.source : item))
  );
  const reads = f.read.mock.calls.map(([path]) => path).filter((path) => path.startsWith('Files/'));
  const keys = new Set([...f.first.objects, ...f.second.objects].map((item) => item.remoteKey));
  expect(reads.sort()).toEqual([...keys].sort());
  expect(downloadAllowance.usage()).toEqual({ bytes: 15 + manifest.size, objects: 6 });
  const refreshed = await f.args.refreshCatalog();
  expect(
    refreshed.operations.get(f.args.operationId)!.attempts.map((row) => row.recordKey)
  ).toEqual([f.first.recordKey, f.second.recordKey, key].sort());
});

it.each(['transport', 'limit', 'cancellation'] as const)(
  'keeps the repair retryable after %s while reassigning a deferred export',
  async (failure) => {
    const f = await deferredExportsFixture();
    const controller = new AbortController();
    const read = f.read.getMockImplementation()!;
    f.read.mockImplementation(async (key, signal) => {
      if (key === f.replacement.remoteKey) {
        if (failure === 'cancellation') controller.abort();
        if (failure === 'transport') throw new SyncRemoteError('transport');
      }
      return read(key, signal);
    });
    const downloadAllowance = createSyncDownloadAllowance({
      maxBytes: 1024 * 1024,
      maxObjects: failure === 'limit' ? 4 : 6,
    });
    const result = repairNativeEditingRoot({
      ...f.args,
      signal: controller.signal,
      downloadAllowance,
    });
    if (failure === 'limit')
      await expect(result).rejects.toThrow('Sync download allowance exceeded.');
    else if (failure === 'cancellation')
      await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    else await expect(result).rejects.toMatchObject({ code: 'transport' });
    expect(f.read).toHaveBeenCalledTimes(failure === 'limit' ? 4 : 5);
    expect(f.write).not.toHaveBeenCalled();
    expect(io.sources).not.toHaveBeenCalled();
    f.read.mockImplementation(read);
    await expect(repairNativeEditingRoot(f.args)).resolves.toMatchObject({
      restored: 2,
      unavailable: 0,
    });
    expect(f.write).toHaveBeenCalledOnce();
  }
);

it('resumes only a repaired file and publishes its verified key', async () => {
  const f = await selectedFixture();
  f.bodies.delete(f.key);
  const retryKey = f.key.split('/');
  retryKey[2] = crypto.randomUUID();
  const key = retryKey.join('/');
  const resume = vi.fn(async () => key);
  f.args.remote.resumeUploadKey = resume;
  await expect(repairNativeEditingRoot(f.args)).resolves.toMatchObject({ restored: 1 });
  expect(resume).toHaveBeenCalledOnce();
  const [file, publication] = f.write.mock.calls;
  expect(file?.[0]).toBe(key);
  expect(file?.[3]).toMatchObject({
    objectId: f.selected.objects[0]!.objectId,
    preparedSha256: hashSyncText(f.selected.operationText),
    operationId: f.args.operationId,
    size: 3,
    sha256: f.selected.operation.objects[0]!.sha256,
  });
  expect(f.read.mock.calls.map(([item]) => item)).toContain(key);
  expect((await parseSyncAttemptText(await publication![1].text())).objects[0]?.remoteKey).toBe(
    key
  );
});

it('uses the single reserved read when multipart completion is uncertain', async () => {
  const f = await selectedFixture();
  f.bodies.delete(f.key);
  f.args.remote.resumeUploadKey = async (key) => key;
  const downloadAllowance = createSyncDownloadAllowance();
  const reserve = vi.spyOn(downloadAllowance, 'reserveObject');
  f.write.mockImplementationOnce(async (key, body, _signal, _source, _check, verify) => {
    f.bodies.set(key, body);
    if (!verify) throw new Error('Missing integrity check.');
    await verify();
  });
  await expect(repairNativeEditingRoot({ ...f.args, downloadAllowance })).resolves.toMatchObject({
    restored: 1,
  });
  const [file] = f.write.mock.calls[0]!;
  expect(f.read.mock.calls.filter(([key]) => key === file)).toHaveLength(1);
  expect(reserve.mock.calls.filter(([size]) => size === 3)).toHaveLength(2);
  expect(f.write).toHaveBeenCalledTimes(2);
});
