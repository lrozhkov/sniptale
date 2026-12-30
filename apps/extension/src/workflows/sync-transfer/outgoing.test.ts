import { fingerprintNativeCapture } from '../../composition/persistence/sync-capture/guards';
import { createPersistedEditorDocumentFixture } from '../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../editor/document/page-session/document.test-support';
import { createNativeCapture } from '../../composition/persistence/sync-capture/test-support/frozen-snapshot-database';
import { buildProjectExportMediaEntry } from '../../composition/persistence/media-library/entry-mapping';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  capture,
  io,
  nextRevision,
  projectCapture,
  remote,
  resetOutgoingFixture,
} from './outgoing.test-support';
import * as nativeOutgoing from '../../composition/persistence/sync-capture/outgoing';
import { MissingAssetObjectError } from '../../composition/persistence/assets';
import {
  assetResidencyCopyId,
  type AssetResidencyCopy,
} from '../../composition/persistence/assets/residency-records';
import { captureRootKey } from '../../composition/persistence/sync-capture/contracts';
import { createGuideProject } from '../../features/scenario/project/factories';
import { createScenarioProjectEntry } from '../../composition/persistence/scenario/projects/entry';
import type { AssetRef } from '../../composition/persistence/assets';
import { hashSyncText, parseSyncAttemptText, parseSyncOperationText } from './wire-record';
import { parsePortableSyncRoot } from './prepared-root';
import { dispatchPreparedOutgoing, prepareCapturedOutgoing } from './outgoing';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';

beforeEach(resetOutgoingFixture);

it('persists exact logical and physical bytes before IO and verifies files before manifest publication', async () => {
  const prepared = await prepareCapturedOutgoing(capture());
  const dav = remote();
  const attempt = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  expect(dav.writes).toEqual([...attempt.objects.map((item) => item.remoteKey), attempt.recordKey]);
  expect(
    (await parseSyncAttemptText(await dav.objects.get(attempt.recordKey)!.text())).operation
      .objects[0]?.sha256
  ).toBe(prepared.objects[0]?.sha256);
  expect(await dav.objects.get(attempt.recordKey)!.text()).not.toContain('objects/native-file');
});
it('keeps frozen bytes on explicit retry and reserves fresh physical keys after a lost response', async () => {
  const prepared = await prepareCapturedOutgoing(capture());
  const dav = remote();
  dav.lose();
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow('Lost response');
  expect(io.attempts.size).toBe(1);
  expect(io.prepared.get('operation')).toEqual(prepared);
  const first = [...io.attempts.values()][0]!;
  const recovered = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  expect(recovered.recordKey).not.toBe(first.recordKey);
  expect(recovered.objects[0]?.remoteKey).not.toBe(first.objects[0]?.remoteKey);
  expect(JSON.parse(await dav.objects.get(recovered.recordKey)!.text())['operationText']).toBe(
    prepared.recordText
  );
  expect(io.attempts.size).toBe(2);
});
it('uses independent physical attempts for concurrent explicit dispatches', async () => {
  await prepareCapturedOutgoing(capture());
  const dav = remote();
  const results = await Promise.all(
    [1, 2].map(() =>
      dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
    )
  );
  expect(new Set(results.map((item) => item.recordKey)).size).toBe(2);
  expect(
    new Set(results.flatMap((item) => item.objects.map((object) => object.remoteKey))).size
  ).toBe(2);
});
it('refuses source corruption, native refusal and cancellation without network writes', async () => {
  await prepareCapturedOutgoing(capture());
  const dav = remote();
  io.read.mockImplementation(async () => new File(['bad'], 'original.png', { type: 'image/png' }));
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow();
  io.read.mockImplementation(
    async () => new File([new Uint8Array(3)], 'original.png', { type: 'image/png' })
  );
  io.refuse = true;
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow('Native refusal');
  const controller = new AbortController();
  controller.abort();
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, controller.signal)
  ).rejects.toThrow();
  expect(dav.writes).toEqual([]);
  expect(io.attempts.size).toBe(0);
});
it('does not publish a manifest when the server returns different file bytes', async () => {
  await prepareCapturedOutgoing(capture());
  const dav = remote();
  dav.corrupt();
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow();
  expect(dav.writes).toHaveLength(1);
  expect(dav.writes[0]).toMatch(/^Files\//u);
  expect(io.attempts.size).toBe(1);
  expect(io.prepared.size).toBe(1);
});
it('reuses accepted preparation without reading a newer live source', async () => {
  const first = await prepareCapturedOutgoing(capture());
  io.read.mockRejectedValue(new Error('Unavailable'));
  expect(await prepareCapturedOutgoing(capture())).toEqual(first);
});

it('publishes a tombstone without reading or uploading original bytes', async () => {
  const value = capture();
  value.change = { kind: 'tombstone' };
  value.basis = ['previous'];
  const prepared = await prepareCapturedOutgoing(createNativeCapture(value));
  const dav = remote();
  const attempt = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  expect(io.read).not.toHaveBeenCalled();
  expect(attempt.objects).toEqual([]);
  expect(dav.writes).toEqual([attempt.recordKey]);
  expect(
    (await parseSyncAttemptText(await dav.objects.get(attempt.recordKey)!.text())).operation
  ).toMatchObject({
    kind: 'delete',
    parents: ['previous'],
    envelope: null,
  });
  expect(prepared.objects).toEqual([]);
});
it('retains explicit restore provenance and causal parents in the frozen logical record', async () => {
  const value = capture();
  value.origin = 'local-restore';
  value.basis = ['deleted-operation', 'other-head'];
  const prepared = await prepareCapturedOutgoing(createNativeCapture(value));
  expect(JSON.parse(prepared.recordText)).toMatchObject({ kind: 'restore', parents: value.basis });
});

it.each(['image/png', 'image/png;charset=utf-8'])(
  'reuses unchanged %s files for a metadata-only revision without media GET or PUT',
  async (mimeType) => {
    const firstCapture = capture();
    if (firstCapture.change.kind !== 'media' || !('projectAsset' in firstCapture.change.rows))
      throw new Error('Expected project asset source.');
    firstCapture.change.rows.media.mimeType = mimeType;
    firstCapture.change.rows.projectAsset.mimeType = mimeType;
    firstCapture.change.rows.ref.mimeType = mimeType;
    const firstPrepared = await prepareCapturedOutgoing(createNativeCapture(firstCapture));
    const dav = remote();
    const first = await dispatchPreparedOutgoing(
      'space',
      'operation',
      dav.adapter,
      new AbortController().signal
    );
    const nextCapture = structuredClone(firstCapture);
    nextCapture.key = 'capture-next';
    nextCapture.operationId = 'operation-next';
    nextCapture.generation = 2;
    nextCapture.basis = ['operation'];
    expect(nextCapture.change.kind).toBe('media');
    if (nextCapture.change.kind === 'media')
      nextCapture.change.rows.media.sourceTitle = 'Updated title';
    const nextPrepared = await prepareCapturedOutgoing(createNativeCapture(nextCapture));
    const previousReads = dav.reads.length;
    const previousWrites = dav.writes.length;
    const next = await dispatchPreparedOutgoing(
      'space',
      'operation-next',
      dav.adapter,
      new AbortController().signal
    );
    expect(dav.reads.slice(previousReads).filter((key) => key.startsWith('Files/'))).toEqual([]);
    expect(dav.writes.slice(previousWrites).filter((key) => key.startsWith('Files/'))).toEqual([]);
    expect(nextPrepared.recordText).not.toBe(firstPrepared.recordText);
    expect(next.recordKey).not.toBe(first.recordKey);
    expect(next.objects[0]?.remoteKey).toBe(first.objects[0]?.remoteKey);
    expect(dav.writes.filter((key) => key.startsWith('Files/'))).toHaveLength(1);
    expect(
      (await parseSyncAttemptText(await dav.objects.get(next.recordKey)!.text())).operation
        .operationId
    ).toBe('operation-next');
  }
);

it.each([32, 33])(
  'publishes a single checked project operation with %s saved export bindings',
  async (count) => {
    const captured = projectCapture();
    if (captured.change.kind !== 'video-project') throw new Error('Expected project');
    const rows = captured.change.rows;
    const sample = rows.exports[0]!;
    const native = rows.refs[1]!;
    rows.exports = Array.from({ length: count }, (_, index) => ({
      ...sample,
      id: `export-${index}`,
      assetId: `saved-${index}`,
    }));
    rows.media = rows.exports.map(buildProjectExportMediaEntry);
    rows.refs = [
      rows.refs[0]!,
      ...rows.exports.map(({ assetId }) => ({
        ...native,
        assetId,
        location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
      })),
    ];
    const bytes = new Map(
      rows.exports.map((item, index) => [item.assetId, new Uint8Array([0, index, 1])])
    );
    io.read.mockImplementation(
      async (ref: AssetRef, filename: string) =>
        new File([bytes.get(ref.assetId) ?? new Uint8Array(ref.size)], filename, {
          type: ref.mimeType,
        })
    );
    const prepared = await prepareCapturedOutgoing(createNativeCapture(captured));
    const dav = remote();
    const result = await dispatchPreparedOutgoing(
      captured.spaceId,
      captured.operationId,
      dav.adapter,
      new AbortController().signal
    );
    expect(dav.writes).toEqual([...result.objects.map((item) => item.remoteKey), result.recordKey]);
    const { operation } = await parseSyncAttemptText(
      await dav.objects.get(result.recordKey)!.text()
    );
    expect(operation.version).toBe(count === 32 ? 1 : 5);
    expect(operation.dependencies).toEqual([]);
    expect(operation.objects).toHaveLength(count + 1);
    const root = await parsePortableSyncRoot(operation.envelope);
    if (root.kind !== 'video-project') throw new Error('Expected project');
    expect(root.metadata.projectExports).toHaveLength(count);
    for (const { entry, objectId, libraryMediaId } of root.metadata.projectExports) {
      const source = rows.exports.find((item) => item.id === entry.id)!;
      const binding = prepared.objects.find((item) => item.objectId === objectId)!;
      const target = result.objects.find((item) => item.objectId === objectId)!;
      expect(libraryMediaId).toBe(`export:${entry.id}`);
      expect(binding.ref.assetId).toBe(source.assetId);
      expect(new Uint8Array(await dav.objects.get(target.remoteKey)!.arrayBuffer())).toEqual(
        bytes.get(source.assetId)
      );
    }
    if (count === 33) {
      await expect(
        parseSyncOperationText(JSON.stringify({ ...operation, version: 1 }))
      ).rejects.toThrow();
    }
  }
);

it('reuses unchanged originals and exports while changed export bytes get a fresh path', async () => {
  const captured = projectCapture();
  await prepareCapturedOutgoing(createNativeCapture(captured));
  const dav = remote();
  const first = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  const metadata = nextRevision(captured);
  if (metadata.change.kind === 'video-project')
    metadata.change.rows.project.project.name = 'Updated name';
  await prepareCapturedOutgoing(createNativeCapture(metadata));
  const second = await dispatchPreparedOutgoing(
    'space',
    metadata.operationId,
    dav.adapter,
    new AbortController().signal
  );
  expect(second.objects.map((item) => item.remoteKey)).toEqual(
    first.objects.map((item) => item.remoteKey)
  );
  expect(dav.writes.filter((key) => key.startsWith('Files/'))).toHaveLength(2);
  const changed = nextRevision(metadata);
  if (changed.change.kind === 'video-project') changed.change.rows.refs[1]!.sha256 = null;
  io.read.mockImplementation(
    async (ref: AssetRef, filename: string) =>
      new File(
        [ref.assetId === 'export-file' ? new Uint8Array([1, 2, 3]) : new Uint8Array(3)],
        filename,
        { type: ref.mimeType }
      )
  );
  await prepareCapturedOutgoing(createNativeCapture(changed));
  const third = await dispatchPreparedOutgoing(
    'space',
    changed.operationId,
    dav.adapter,
    new AbortController().signal
  );
  expect(third.objects[0]?.remoteKey).toBe(first.objects[0]?.remoteKey);
  expect(third.objects[1]?.remoteKey).not.toBe(first.objects[1]?.remoteKey);
  expect(await dav.objects.get(first.objects[1]!.remoteKey)!.arrayBuffer()).toEqual(
    new Uint8Array(3).buffer
  );
  expect(dav.writes.filter((key) => key.startsWith('Files/'))).toHaveLength(3);
});
it('reuses a durable completed part after restart and gives unfinished parts fresh keys', async () => {
  await prepareCapturedOutgoing(projectCapture());
  const dav = remote();
  const adapter: SyncRemoteStore = {
    ...dav.adapter,
    write: async (key, body, signal) => {
      if (key.startsWith('Files/') && dav.writes.length === 1)
        throw new SyncRemoteError('temporary');
      await dav.adapter.write(key, body, signal);
    },
  };
  await expect(
    dispatchPreparedOutgoing('space', 'operation', adapter, new AbortController().signal)
  ).rejects.toThrow('temporary');
  const first = [...io.attempts.values()][0]!;
  expect(io.completed.size).toBe(1);
  vi.resetModules();
  const restarted = await import('./outgoing');
  const next = await restarted.dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  expect(next.objects[0]?.remoteKey).toBe(first.objects[0]?.remoteKey);
  expect(next.objects[1]?.remoteKey).not.toBe(first.objects[1]?.remoteKey);
  expect(dav.writes.filter((key) => key.startsWith('Files/'))).toHaveLength(2);
});
it('does not reuse unknown-outcome PUT bytes observed before a delayed server write', async () => {
  await prepareCapturedOutgoing(capture());
  const dav = remote();
  let pendingKey = '';
  const ambiguous: SyncRemoteStore = {
    ...dav.adapter,
    write: async (key, body, signal) => {
      await dav.adapter.write(key, body, signal);
      pendingKey = key;
      throw new SyncRemoteError('transport');
    },
  };
  await expect(
    dispatchPreparedOutgoing('space', 'operation', ambiguous, new AbortController().signal)
  ).rejects.toThrow('transport');
  // A successful read cannot establish that the failed PUT has stopped writing.
  expect(
    await new Response(
      await dav.adapter.read(pendingKey, new AbortController().signal)
    ).arrayBuffer()
  ).toEqual(new Uint8Array(3).buffer);
  expect(io.completed.size).toBe(0);
  const next = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  dav.objects.set(pendingKey, new Blob(['late mutation']));
  expect(next.objects[0]?.remoteKey).not.toBe(pendingKey);
  expect(await dav.objects.get(next.objects[0]!.remoteKey)!.arrayBuffer()).toEqual(
    new Uint8Array(3).buffer
  );
});
it.each(['missing', 'digest', 'short', 'long'])(
  'uses explicit content recheck to replace a %s completed candidate without overwrite',
  async (kind) => {
    await prepareCapturedOutgoing(capture());
    const dav = remote();
    const first = await dispatchPreparedOutgoing(
      'space',
      'operation',
      dav.adapter,
      new AbortController().signal
    );
    const key = first.objects[0]!.remoteKey;
    if (kind === 'missing') dav.objects.delete(key);
    else
      dav.objects.set(key, new Blob([kind === 'short' ? 'x' : kind === 'long' ? 'longer' : 'bad']));
    const before = dav.objects.get(key);
    const next = await dispatchPreparedOutgoing(
      'space',
      'operation',
      dav.adapter,
      new AbortController().signal,
      { checkReusedContents: true }
    );
    expect(next.objects[0]?.remoteKey).not.toBe(key);
    expect(dav.objects.get(key)).toBe(before);
    expect(dav.writes.filter((item) => item === key)).toHaveLength(1);
  }
);
it.each(['temporary', 'authentication', 'access-denied', 'cancelled', 'invalid-response'] as const)(
  'stops on a %s candidate stat and retains completion evidence',
  async (code) => {
    await prepareCapturedOutgoing(capture());
    const dav = remote();
    await dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal);
    const before = structuredClone(io.completed);
    const writes = [...dav.writes];
    const attempts = io.attempts.size;
    await expect(
      dispatchPreparedOutgoing(
        'space',
        'operation',
        {
          ...dav.adapter,
          stat: async () => {
            throw new SyncRemoteError(code);
          },
        },
        new AbortController().signal
      )
    ).rejects.toThrow(code);
    expect(io.completed).toEqual(before);
    expect(dav.writes).toEqual(writes);
    expect(io.attempts.size).toBe(attempts);
  }
);
it('shares completed checked files between warm concurrent dispatches with independent manifests', async () => {
  await prepareCapturedOutgoing(capture());
  const dav = remote();
  const first = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  const next = await Promise.all(
    [1, 2].map(() =>
      dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
    )
  );
  expect(new Set(next.map((item) => item.recordKey)).size).toBe(2);
  expect(next.every((item) => item.objects[0]?.remoteKey === first.objects[0]?.remoteKey)).toBe(
    true
  );
  expect(dav.writes.filter((item) => item.startsWith('Files/'))).toHaveLength(1);
});
it('refuses failed completion admission without publishing a manifest and retries on a fresh key', async () => {
  await prepareCapturedOutgoing(capture());
  const dav = remote();
  io.failCompletion = true;
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow('Completion refusal');
  expect(io.completed.size).toBe(0);
  expect(dav.writes).toHaveLength(1);
  const first = [...io.attempts.values()][0]!;
  io.failCompletion = false;
  const next = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  expect(next.objects[0]?.remoteKey).not.toBe(first.objects[0]?.remoteKey);
});

it('persists manifest evidence only after acknowledged PUT and exact full readback', async () => {
  const value = capture();
  value.change = { kind: 'tombstone' };
  const prepared = await prepareCapturedOutgoing(createNativeCapture(value));
  const dav = remote();
  dav.corrupt();
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow();
  expect(io.verified).not.toHaveBeenCalled();
  const clean = remote();
  const attempt = await dispatchPreparedOutgoing(
    'space',
    'operation',
    clean.adapter,
    new AbortController().signal
  );
  expect(io.verified).toHaveBeenCalledExactlyOnceWith(prepared, attempt);
});

it('preserves prepared sources if receipt persistence fails after remote publication', async () => {
  const prepared = await prepareCapturedOutgoing(capture());
  const dav = remote();
  io.verified.mockRejectedValueOnce(new Error('Receipt persistence refused.'));
  await expect(
    dispatchPreparedOutgoing('space', 'operation', dav.adapter, new AbortController().signal)
  ).rejects.toThrow('Receipt persistence refused');
  expect(dav.writes.at(-1)).toBe([...io.attempts.values()][0]!.recordKey);
  expect(io.prepared.get('operation')).toEqual(prepared);
  expect(io.completed.size).toBe(1);
});

it('refuses completed mappings from a foreign namespace before remote reuse checks', async () => {
  const original = capture();
  await prepareCapturedOutgoing(original);
  const dav = remote();
  const first = await dispatchPreparedOutgoing(
    'space',
    original.operationId,
    dav.adapter,
    new AbortController().signal
  );
  const foreignKey = first.objects[0]!.remoteKey.replace(
    /Files\/[^/]+/u,
    'Files/foreign-namespace'
  );
  const retained = io.attempts.get(first.attemptId)!;
  retained.objects[0]!.remoteKey = foreignKey;
  dav.objects.set(foreignKey, dav.objects.get(first.objects[0]!.remoteKey)!);
  const next = nextRevision(original);
  await prepareCapturedOutgoing(next);
  dav.reads.length = 0;
  dav.stats.length = 0;
  const fresh = await dispatchPreparedOutgoing(
    'space',
    next.operationId,
    dav.adapter,
    new AbortController().signal
  );
  expect(fresh.objects[0]!.remoteKey).not.toBe(foreignKey);
  expect(dav.reads).not.toContain(foreignKey);
  expect(dav.stats).not.toContain(foreignKey);
});

it('dispatches a native MIME with parameters through its normalized portable descriptor', async () => {
  const prepared = await prepareCapturedOutgoing(capture());
  prepared.objects[0]!.ref.mimeType = 'image/png;charset=utf-8';
  io.prepared.set(prepared.operationId, prepared);
  const dav = remote();
  const attempt = await dispatchPreparedOutgoing(
    'space',
    'operation',
    dav.adapter,
    new AbortController().signal
  );
  expect(dav.writes).toContain(attempt.recordKey);
  expect(
    (await parseSyncAttemptText(await dav.objects.get(attempt.recordKey)!.text())).operation
      .envelope!.objects[0]!.mimeType
  ).toBe('image/png');
});

function scenarioWithUnloadedExport() {
  const base = capture();
  const body = new Blob(['<html>Original historical body</html>'], {
    type: 'text/html;charset=utf-8',
  });
  const ref: AssetRef = {
    assetId: 'html-only',
    createdAt: 1,
    size: body.size,
    mimeType: body.type,
    sha256: hashSyncText('<html>Original historical body</html>'),
    location: { kind: 'opfs', objectKey: 'objects/html-only' },
  };
  const entry = createScenarioProjectEntry({
    project: createGuideProject('Edited guide', 'scenario', 1),
    existing: undefined,
    updatedAt: 2,
  });
  const frozen = createNativeCapture({
    ...base,
    rootId: entry.id,
    rootKind: 'scenario-project',
    rootKey: captureRootKey('space', 'scenario-project', entry.id),
    change: {
      kind: 'scenario-project',
      rows: {
        entry,
        assets: [],
        documents: [],
        exports: [
          {
            id: 'saved-html',
            projectId: entry.id,
            filename: 'Renamed by user.html',
            format: 'html',
            createdAt: 1,
            size: ref.size,
            html: { mode: 'guide', assetId: ref.assetId },
          },
        ],
        refs: [ref],
        media: [],
        mediaDependencies: [],
        thumbnails: [],
        presentation: null,
      },
    },
  });
  const copy: AssetResidencyCopy = {
    version: 1,
    kind: 'copy',
    id: assetResidencyCopyId({ kind: 'opfs', ref }),
    revision: 1,
    operationId: 'incoming-original',
    phase: 'unloaded',
    lastUsedAt: 1,
    target: { kind: 'opfs', ref },
    remote: {
      binding: {
        provider: 'webdav',
        rootUrl: 'https://dav.test/root/',
        accountId: 'user',
        spaceId: 'space',
        profileCreatedAt: 1,
        connectionGeneration: 1,
      },
      key: `Files/${hashSyncText('space')}/00000000-0000-0000-0000-000000000001/accepted-html/original.html`,
      sha256: ref.sha256!,
    },
  };
  const load = vi.spyOn(nativeOutgoing, 'loadNativeOutgoingRecoveryCopy').mockResolvedValue(copy);
  io.read.mockImplementation(async (candidate: AssetRef) => {
    throw new MissingAssetObjectError(candidate.assetId);
  });
  const dav = remote();
  dav.objects.set(copy.remote.key, body);
  const recovery = {
    remote: dav.adapter,
    authorization: { incarnation: 'connection', revision: 1 },
    signal: new AbortController().signal,
  };
  return { frozen, ref, copy, load, dav, recovery };
}

it(
  'prepares a renamed unloaded Scenario HTML export without a GET and keeps exact ' +
    'historical SHA and native capture',
  async () => {
    const { frozen, ref, copy, load, dav, recovery } = scenarioWithUnloadedExport();
    const before = structuredClone(frozen);
    const prepared = await prepareCapturedOutgoing(frozen, recovery);
    const logical = await parseSyncOperationText(prepared.recordText);
    const portable = await parsePortableSyncRoot(logical.envelope);
    if (portable.kind !== 'scenario-project') throw new Error('Expected Scenario.');
    expect(portable.metadata.exports[0]).toMatchObject({
      filename: 'Renamed by user.html',
      html: { mode: 'guide' },
    });
    const objectId = portable.metadata.exports[0]!.html!.objectId;
    expect(portable.envelope.objects).toEqual([
      expect.objectContaining({
        objectId,
        filename: 'original.html',
        size: ref.size,
        mimeType: 'text/html',
      }),
    ]);
    expect(logical.objects).toEqual([{ objectId, sha256: copy.remote.sha256 }]);
    expect(prepared.objects).toEqual([]);
    expect(prepared.retainedObjects).toEqual([{ objectId, remoteKey: copy.remote.key }]);
    expect(load).toHaveBeenCalledExactlyOnceWith({
      capture: frozen,
      ref,
      authorization: recovery.authorization,
    });
    expect(dav.reads).toEqual([]);
    expect(dav.writes).toEqual([]);
    expect(frozen).toEqual(before);
    expect(frozen.sourceSha256).toBe(before.sourceSha256);
  }
);

it(
  'restarts and retries retained Scenario publication without reading or replacing ' +
    'the unloaded historical body',
  async () => {
    const { frozen, copy, dav, recovery } = scenarioWithUnloadedExport();
    const prepared = await prepareCapturedOutgoing(frozen, recovery);
    const originalBody = dav.objects.get(copy.remote.key);
    dav.lose();
    await expect(
      dispatchPreparedOutgoing('space', frozen.operationId, dav.adapter, recovery.signal)
    ).rejects.toThrow('Lost response');
    vi.resetModules();
    const restarted = await import('./outgoing');
    io.read.mockClear();
    expect(await restarted.prepareCapturedOutgoing(frozen, recovery)).toEqual(prepared);
    const attempt = await restarted.dispatchPreparedOutgoing(
      'space',
      frozen.operationId,
      dav.adapter,
      recovery.signal
    );
    expect(attempt.objects[0]?.remoteKey).toBe(copy.remote.key);
    expect(dav.reads).not.toContain(copy.remote.key);
    expect(dav.writes.filter((key) => key.startsWith('Files/'))).toEqual([]);
    expect(dav.objects.get(copy.remote.key)).toBe(originalBody);
    expect(io.read).not.toHaveBeenCalled();
    expect(
      (await parseSyncAttemptText(await dav.objects.get(attempt.recordKey)!.text())).operation
        .objects
    ).toEqual([{ objectId: attempt.objects[0]!.objectId, sha256: copy.remote.sha256 }]);
  }
);

it('refuses a foreign retained Scenario copy before any GET or prepared write', async () => {
  const { frozen, copy, load, dav, recovery } = scenarioWithUnloadedExport();
  load.mockResolvedValue({
    ...copy,
    remote: {
      ...copy.remote,
      key: copy.remote.key.replace(hashSyncText('space'), hashSyncText('foreign')),
    },
  });
  await expect(prepareCapturedOutgoing(frozen, recovery)).rejects.toThrow('Invalid outgoing');
  expect(dav.reads).toEqual([]);
  expect(io.prepared.size).toBe(0);
});

it(
  'propagates exact native capture or authorization refusal before touching the ' +
    'remote historical body and permits retry',
  async () => {
    const { frozen, copy, load, dav, recovery } = scenarioWithUnloadedExport();
    load.mockRejectedValueOnce(new Error('Native outgoing capture changed.'));
    await expect(prepareCapturedOutgoing(frozen, recovery)).rejects.toThrow(
      'Native outgoing capture changed'
    );
    expect(dav.reads).toEqual([]);
    expect(io.prepared.size).toBe(0);
    load.mockResolvedValue(copy);
    await expect(prepareCapturedOutgoing(frozen, recovery)).resolves.toHaveProperty(
      'retainedObjects'
    );
    expect(dav.reads).toEqual([]);
  }
);

it('refuses a corrupt known native SHA before preparation can read or write remote bytes', async () => {
  const source = capture();
  if (source.change.kind !== 'media') throw new Error('Expected native media fixture.');
  source.change.rows.ref.sha256 = '0'.repeat(64);
  const frozen = createNativeCapture(source);
  const dav = remote();
  await expect(
    prepareCapturedOutgoing(frozen, {
      remote: dav.adapter,
      signal: new AbortController().signal,
    })
  ).rejects.toThrow('Invalid outgoing sync evidence');
  expect(dav.reads).toEqual([]);
  expect(dav.writes).toEqual([]);
  expect(io.prepared.size).toBe(0);
});

it('publishes two independent image projects with one confirmed remote original', async () => {
  const original = capture();
  if (original.change.kind !== 'media' || !('projectAsset' in original.change.rows))
    throw new Error('Expected a project asset original.');
  const { media, projectAsset, ref } = original.change.rows;
  const dav = remote();
  const signal = new AbortController().signal;
  await prepareCapturedOutgoing(original);
  const first = await dispatchPreparedOutgoing('space', original.operationId, dav.adapter, signal);

  for (const rootId of ['first-image', 'second-image']) {
    const linked = createNativeCapture({
      ...original,
      key: JSON.stringify(['change', rootId]),
      operationId: rootId,
      rootKind: 'image-project',
      rootId,
      rootKey: captureRootKey('space', 'image-project', rootId),
      change: {
        kind: 'image',
        rows: {
          media,
          projectAsset,
          originalRef: ref,
          workspace: {
            aggregateId: rootId,
            sourceMediaId: media.id,
            revision: 1,
            createdAt: 1,
            updatedAt: 1,
            lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
            document: createPersistedEditorDocumentFixture(
              createEditorDocumentFixture(),
              ref.assetId
            ),
            sourceTitle: null,
            sourceUrl: null,
          },
          presentation: null,
          refs: [ref],
        },
      },
    });
    if (linked.change.kind !== 'image') throw new Error('Expected a native image project.');
    linked.change.mediaDependencies = [
      { mediaId: media.id, generation: 1, basis: [original.operationId] },
    ];
    linked.sourceSha256 = fingerprintNativeCapture(linked);
    const prepared = await prepareCapturedOutgoing(linked);
    const operation = await parseSyncOperationText(prepared.recordText);
    expect(operation).toMatchObject({
      version: 4,
      rootKind: 'image-project',
      rootId,
      dependencies: [{ mediaId: media.id, basis: [original.operationId] }],
    });
    const writesBefore = dav.writes.length;
    const sent = await dispatchPreparedOutgoing('space', rootId, dav.adapter, signal);
    const metadata = await parsePortableSyncRoot(operation.envelope);
    if (metadata.kind !== 'image') throw new Error('Expected a portable image project.');
    expect(
      sent.objects.find((item) => item.objectId === metadata.metadata.originalObjectId)?.remoteKey
    ).toBe(first.objects[0]?.remoteKey);
    expect(dav.writes.slice(writesBefore)).toEqual([sent.recordKey]);
  }
});

it('binds a resumed physical key to the frozen file and checks the bytes before publication', async () => {
  const prepared = await prepareCapturedOutgoing(capture());
  const dav = remote();
  const resume = vi.fn(async (key: string) => {
    const parts = key.split('/');
    parts[2] = crypto.randomUUID();
    return parts.join('/');
  });
  const write = vi.fn(dav.adapter.write);
  const store: SyncRemoteStore = { ...dav.adapter, resumeUploadKey: resume, write };
  const attempt = await dispatchPreparedOutgoing(
    'space',
    'operation',
    store,
    new AbortController().signal
  );
  expect(resume).toHaveBeenCalledOnce();
  const key = await resume.mock.results[0]!.value;
  expect(attempt.objects[0]?.remoteKey).toBe(key);
  expect(dav.writes).toEqual([key, attempt.recordKey]);
  expect(write.mock.calls[0]?.[3]).toEqual({
    objectId: prepared.objects[0]!.objectId,
    sha256: prepared.objects[0]!.sha256,
    operationId: prepared.operationId,
    preparedSha256: prepared.recordSha256,
    size: prepared.objects[0]!.ref.size,
  });
  expect(write.mock.calls[1]).toHaveLength(3);
});
