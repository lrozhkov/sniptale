import { readArchiveRootObjectSource } from '../media-hub-backup/v6/object-source.test-support';
import {
  assetResidencyCopyId,
  type AssetResidencyCopy,
} from '../../composition/persistence/assets/residency-records';
import {
  createSyncAttempt,
  parseSyncAttemptText,
  UnsupportedSyncVersionError,
  hashSyncText,
  parseSyncOperationText,
  syncOperationVersionForRoot,
} from './wire-record';
import { createScenarioReplicaFixture } from '../../composition/persistence/sync-capture/test-support/scenario-replica.test-support';
import { applyPreparedImageReplica } from '../../composition/persistence/sync-capture/apply-image';
import { commitImagePresentation } from '../../composition/persistence/image-aggregates/mutations';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
} from '../../composition/persistence/projects/index.test-support';
import {
  createPersistedEditorDocumentFixture,
  createMaskedImageFixture,
  withDisabledLayerMask,
} from '../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../editor/document/page-session/document.test-support';
import type {
  CapturedChange,
  CapturedImageRows,
} from '../../composition/persistence/sync-capture/contracts';
import type { AssetRef } from '../../composition/persistence/assets';
import type {
  PreparedOutgoingOperation,
  PreparedOutgoingOperationDraft,
} from '../../composition/persistence/sync-capture/outgoing';
import { createNativeCapture } from '../../composition/persistence/sync-capture/test-support/frozen-snapshot-database';
import { captureRootKey } from '../../composition/persistence/sync-capture/contracts';
import { prepareCapturedOutgoing } from './outgoing';
import { encodeCapturedImageRoot } from './captured-image';
import { preparePortableReplica } from './prepared-root';
import { parsePortableMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';
import * as nativeOutgoing from '../../composition/persistence/sync-capture/outgoing';
import { installPersistenceLockManagerForTests } from '../../composition/persistence/infrastructure/mutation-barrier';
import type { SyncRemoteStore } from './remote-store';
import {
  IMAGE_HISTORY_VALUE_TOKEN_PREFIX,
  encodeEditorImageHistorySnapshot,
} from '../../features/editor-history/image-snapshot';

const io = vi.hoisted(() => ({
  live: vi.fn(),
  read: vi.fn(),
  discard: vi.fn(),
  release: vi.fn(),
  settle: vi.fn(),
  canonical: null as CapturedChange | null,
  accepted: null as PreparedOutgoingOperation | null,
  refuse: false,
  sequence: 0,
  bytes: new Map<string, Blob>(),
  staged: [] as string[],
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: io.live,
}));
vi.mock('../../composition/persistence/assets', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/assets')>()),
  readAssetFile: io.read,
  discardPreparedAsset: io.discard,
  collectPreparedAssetCleanupFailures: async (assetIds: readonly string[]) => {
    const results = await Promise.allSettled(assetIds.map((id) => io.discard(id)));
    return results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : []
    );
  },
  releaseAssetReadyProtection: io.release,
  settleAssetWritingMarkers: io.settle,
}));
vi.mock('../../composition/persistence/sync-capture/outgoing', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/sync-capture/outgoing')>()),
  loadNativeOutgoingCapture: async () => {
    if (!io.canonical) throw new Error('Missing retained image.');
    return structuredClone(io.canonical);
  },
  loadPreparedOutgoingOperation: async () => structuredClone(io.accepted),
  commitPreparedOutgoingOperation: async (
    capture: CapturedChange,
    draft: PreparedOutgoingOperationDraft
  ) => {
    if (io.refuse) throw new Error('Prepared commit refused.');
    io.accepted ??= {
      ...structuredClone(draft),
      profileCreatedAt: capture.profileCreatedAt,
      captureSha256: capture.sourceSha256,
    };
    return structuredClone(io.accepted);
  },
}));
vi.mock('../media-hub-backup/v6/staging', async (original) => ({
  ...(await original<typeof import('../media-hub-backup/v6/staging')>()),
  stageRootObjects: async (
    args: Parameters<typeof import('../media-hub-backup/v6/staging').stageRootObjects>[0]
  ) => {
    const { sha256 } = await import('@noble/hashes/sha2.js');
    const staged = [];
    for (const object of args.objects) {
      const source = await args.readObject(object);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      await source.pipeTo(
        new WritableStream({
          write: (chunk: Uint8Array) => {
            parts.push(new Uint8Array(chunk));
          },
        })
      );
      const blob = new Blob(parts, { type: object.mimeType });
      const actual = Array.from(sha256(new Uint8Array(await blob.arrayBuffer())), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join('');
      if (actual !== args.expectedSha256?.get(object.objectId))
        throw new Error('Staged image SHA mismatch.');
      const assetId = `image-transport-${++io.sequence}`;
      io.bytes.set(assetId, blob);
      io.staged.push(assetId);
      staged.push({
        objectId: object.objectId,
        ref: {
          assetId,
          createdAt: 1,
          location: {
            kind: 'opfs' as const,
            objectKey: `objects/${assetId}`,
          },
          mimeType: object.mimeType,
          size: blob.size,
          sha256: null,
        },
      });
    }
    return staged;
  },
}));
beforeEach(() => {
  vi.clearAllMocks();
  io.canonical = null;
  io.accepted = null;
  io.refuse = false;
  io.sequence = 0;
  io.bytes.clear();
  io.staged = [];
  io.discard.mockImplementation(async (id: string) => {
    io.bytes.delete(id);
  });
  io.release.mockResolvedValue(undefined);
  io.read.mockImplementation(
    async (_ref: AssetRef, name: string) => new File(['document'], name, { type: 'image/png' })
  );
});
function imageRows(): CapturedImageRows {
  const blob = new Blob(['original'], { type: 'image/png' });
  return {
    media: createMediaLibraryEntry({
      id: 'image-one',
      kind: 'image',
      source: { kind: 'screenshot' },
      blob,
      size: blob.size,
      mimeType: blob.type,
      workspaceRevision: 1,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    }),
    workspace: {
      aggregateId: 'image-one',
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: createPersistedEditorDocumentFixture(
        createEditorDocumentFixture(),
        'document-source'
      ),
    },
    presentation: {
      aggregateId: 'image-one',
      aggregateKind: 'image',
      presentationRevision: 1,
      updatedAt: 1,
      previewBlob: new Blob(['preview'], { type: 'image/png' }),
      thumbnailBlob: new Blob(['thumbnail'], { type: 'image/png' }),
    },
    refs: [
      {
        assetId: 'document-source',
        createdAt: 1,
        location: { kind: 'opfs', objectKey: 'objects/document-source' },
        mimeType: 'image/png',
        size: 8,
        sha256: null,
      },
    ],
  };
}
it('binds parameterized native image document MIME and refuses a changed reader MIME', async () => {
  const rows = imageRows();
  const mimeType = 'image/png;charset=utf-8';
  rows.refs[0]!.mimeType = mimeType;
  io.read.mockImplementation(
    async (_ref: AssetRef, filename: string) => new File(['document'], filename, { type: mimeType })
  );
  const encoded = await encodeCapturedImageRoot(rows);
  expect(encoded.bindings).toHaveLength(1);
  expect(encoded.bindings[0]!.ref).toEqual(rows.refs[0]);
  const { parsePortableSyncRoot } = await import('./prepared-root');
  await parsePortableSyncRoot(encoded.envelope);
  await preparePortableReplica({
    envelope: encoded.envelope,
    verifiedObjects: new Map(
      encoded.objects.map(({ ref }) => [
        ref.objectId,
        {
          ...rows.refs[0]!,
          assetId: `received-${ref.objectId}`,
          location: { kind: 'opfs' as const, objectKey: `objects/received-${ref.objectId}` },
          size: ref.size,
          mimeType: ref.mimeType,
        },
      ])
    ),
    senderDependencies: [],
    admission: {
      operationId: 'mime-image',
      sourceDigest: 'a'.repeat(64),
      connectionGeneration: 1,
      spaceId: 'space',
      profileCreatedAt: 1,
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  });
  const object = encoded.objects.find(({ ref }) => ref.objectId === encoded.bindings[0]!.objectId)!;
  expect(object.ref.mimeType).toBe('image/png');
  expect(object.blob?.type).toBe(mimeType);
  expect(await (await readArchiveRootObjectSource(object)).text()).toBe('document');
  io.read.mockImplementationOnce(
    async (_ref: AssetRef, filename: string) =>
      new File(['document'], filename, { type: 'image/jpeg' })
  );
  await expect(encodeCapturedImageRoot(rows)).rejects.toThrow('native reference');
});

it('restores parameterized image original MIME from its typed portable declaration', async () => {
  const rows = imageRows();
  const mimeType = 'image/png;charset=utf-8';
  rows.media.mimeType = mimeType;
  rows.media.blob = new Blob(['original'], { type: mimeType });
  rows.workspace = null;
  rows.presentation = null;
  rows.refs = [];
  const encoded = await encodeCapturedImageRoot(rows);
  const { parsePortableSyncRoot } = await import('./prepared-root');
  await parsePortableSyncRoot(encoded.envelope);
  const object = encoded.envelope.objects[0]!;
  const staged: AssetRef = {
    assetId: 'received-original',
    createdAt: 1,
    location: { kind: 'opfs', objectKey: 'objects/received-original' },
    size: object.size,
    mimeType: object.mimeType,
    sha256: null,
  };
  const args = {
    envelope: encoded.envelope,
    verifiedObjects: new Map([[object.objectId, staged]]),
    senderDependencies: [],
    admission: {
      operationId: 'mime-original',
      sourceDigest: 'a'.repeat(64),
      connectionGeneration: 1,
      spaceId: 'space',
      profileCreatedAt: 1,
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  };
  const payload = await preparePortableReplica(args);
  if (payload.kind !== 'image') throw new Error('Expected image replica.');
  expect(payload.input.media.mimeType).toBe(mimeType);
  expect(payload.input.originalRef.mimeType).toBe(mimeType);
  expect(staged.mimeType).toBe('image/png');
  await expect(
    preparePortableReplica({
      ...args,
      verifiedObjects: new Map([[object.objectId, { ...staged, mimeType: 'image/jpeg' }]]),
    })
  ).rejects.toThrow('binding');
});

it('encodes the retained image after a later native edit', async () => {
  const rows = imageRows();
  let release!: () => void;
  let started!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  io.read.mockImplementationOnce(async (_ref: AssetRef, name: string) => {
    started();
    await gate;
    return new File(['document'], name, { type: 'image/png' });
  });
  const pending = encodeCapturedImageRoot(rows);
  await entered;
  rows.media.filename = 'later-name.png';
  rows.media.blob = new Blob(['later-original'], { type: 'image/png' });
  rows.workspace!.document.sourceName = 'later-source';
  rows.presentation!.thumbnailBlob = new Blob(['later-thumbnail']);
  rows.refs[0]!.assetId = 'later-document-ref';
  release();
  const result = await pending;
  expect(JSON.stringify(result.envelope.metadata)).not.toContain('later-');
  const bodies = await Promise.all(
    result.objects.map(async (object) => (await readArchiveRootObjectSource(object)).text())
  );
  expect(bodies).toEqual(expect.arrayContaining(['original', 'document', 'preview', 'thumbnail']));
  expect(result.dependencies).toEqual([]);
  expect(io.read).toHaveBeenCalledTimes(1);
});
it.each([
  ['screenshot', false],
  ['screenshot', true],
  ['stored-asset', false],
  ['stored-asset', true],
] as const)(
  'decodes the complete %s image editing closure with trashed=%s',
  async (sourceKind, trashed) => {
    const rows = imageRows();
    if (sourceKind === 'stored-asset') {
      const { blob: _blob, ...media } = rows.media;
      rows.originalRef = {
        ...rows.refs[0]!,
        assetId: 'stored-original',
        location: { kind: 'opfs', objectKey: 'objects/stored-original' },
      };
      rows.media = {
        ...media,
        source: { kind: 'stored-asset', assetId: rows.originalRef.assetId },
      };
    }
    rows.media.lifecycle = {
      storageClass: 'library',
      savedAt: 1,
      updatedAt: 2,
      ...(trashed ? { trashedAt: 2 } : {}),
    };
    const encoded = await encodeCapturedImageRoot(rows);
    if (rows.originalRef)
      expect(encoded.bindings).toEqual(
        expect.arrayContaining([
          {
            objectId: parsePortableMediaMetadata(encoded.envelope.metadata).originalObjectId,
            ref: rows.originalRef,
          },
        ])
      );
    const refs = new Map(
      encoded.envelope.objects.map((object, index) => {
        const assetId = `received-${index}`;
        return [
          object.objectId,
          {
            assetId,
            createdAt: 1,
            location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
            mimeType: object.mimeType,
            size: object.size,
            sha256: null,
          },
        ];
      })
    );
    const payload = await preparePortableReplica({
      envelope: encoded.envelope,
      verifiedObjects: refs,
      senderDependencies: [],
      admission: {
        spaceId: 'space',
        profileCreatedAt: 1,
        operationId: 'remote-image',
        sourceDigest: 'a'.repeat(64),
        connectionGeneration: 1,
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
        dependencies: [],
      },
    });
    if (payload.kind !== 'image') throw new Error('Expected image replica.');
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    expect(payload.input.originalRef).toEqual(refs.get(metadata.originalObjectId));
    expect(payload.input.workspace!.document.sourceImage.assetId).toBe(
      payload.input.documentRefs[0]!.assetId
    );
    expect(payload.input.presentation!.thumbnailRef).toEqual(
      refs.get(metadata.presentation!.thumbnailObjectId)
    );
    expect(JSON.stringify(payload)).not.toContain('document-source');
    expect(payload.input.media).not.toHaveProperty('blob');
    expect(payload.input.expectedNativeRevision).toBeNull();
    expect(payload.input.media.lifecycle).toEqual(rows.media.lifecycle);
  }
);
it('preserves stale presentation status and refuses incomplete or foreign image workspace metadata', async () => {
  const rows = imageRows();
  rows.presentation!.presentationRevision = 0;
  const encoded = await encodeCapturedImageRoot(rows);
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(metadata.presentation!.entry.presentationRevision).toBe(0);
  const { parsePortableSyncRoot } = await import('./prepared-root');
  expect((await parsePortableSyncRoot(encoded.envelope)).kind).toBe('image');
  const missing = structuredClone(encoded.envelope);
  missing.objects.pop();
  missing.descriptor.objectCount = missing.objects.length;
  missing.descriptor.totalBytes = missing.objects.reduce((sum, object) => sum + object.size, 0);
  await expect(parsePortableSyncRoot(missing)).rejects.toThrow();
  const foreign = structuredClone(encoded.envelope);
  const value = parsePortableMediaMetadata(foreign.metadata);
  value.workspace!.aggregateId = 'foreign-root';
  foreign.metadata = JSON.parse(JSON.stringify(value));
  await expect(parsePortableSyncRoot(foreign)).rejects.toThrow('workspace');
});

it.each([false, true])(
  'requires operation six for a disabled image mask, linked %s',
  async (linked) => {
    const rows = imageRows();
    const workspace = rows.workspace!;
    workspace.document = withDisabledLayerMask(workspace.document);
    if (linked) {
      workspace.aggregateId = 'linked-image';
      workspace.sourceMediaId = rows.media.id;
      workspace.lifecycle = { storageClass: 'library', savedAt: 1, updatedAt: 1 };
      rows.presentation!.aggregateId = workspace.aggregateId;
    }
    const rootKind = linked ? 'image-project' : 'media';
    const { envelope } = await encodeCapturedImageRoot(rows);
    expect(syncOperationVersionForRoot(envelope)).toBe(6);
    expect(syncOperationVersionForRoot(envelope, rootKind)).toBe(6);
    expect(() => syncOperationVersionForRoot(envelope, linked ? 'media' : 'image-project')).toThrow(
      UnsupportedSyncVersionError
    );
    const op = {
      format: 'sniptale-sync-operation',
      version: 6,
      spaceId: 'space',
      operationId: 'mask',
      rootKind,
      rootId: workspace.aggregateId,
      kind: 'edit',
      parents: [],
      dependencies: linked ? [{ mediaId: rows.media.id, basis: ['original'] }] : [],
      envelope,
      objects: envelope.objects.map(({ objectId }) => ({
        objectId,
        sha256: hashSyncText(objectId),
      })),
    };
    const text = JSON.stringify(op);
    await expect(parseSyncOperationText(text)).resolves.toEqual(op);
    const attempt = await createSyncAttempt(text, '00000000-0000-0000-0000-000000000001');
    expect((await parseSyncAttemptText(attempt.recordText)).operation.version).toBe(6);
    await expect(
      parseSyncOperationText(JSON.stringify({ ...op, version: linked ? 4 : 1 }))
    ).rejects.toThrow();
    await expect(parseSyncOperationText(JSON.stringify({ ...op, objects: [] }))).rejects.toThrow();
    await expect(
      parseSyncOperationText(JSON.stringify({ ...op, rootKind: 'scenario-project' }))
    ).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  }
);

function nativeImageCapture(rows = imageRows()) {
  return createNativeCapture({
    version: 1,
    kind: 'sync-operation',
    key: '["change","image-op"]',
    createdAt: 1,
    spaceId: 'space',
    connectionGeneration: 1,
    rootKind: 'media',
    rootId: rows.media.id,
    rootKey: captureRootKey('space', 'media', rows.media.id),
    generation: 1,
    operationId: 'image-op',
    basis: [],
    origin: 'local-edit',
    publicationId: null,
    change: { kind: 'image', rows },
  });
}
it('prepares authoritative image bytes instead of a caller replacement Blob', async () => {
  io.canonical = nativeImageCapture();
  const supplied = structuredClone(io.canonical);
  if (supplied.change.kind !== 'image') throw new Error('Expected image.');
  supplied.change.rows.media.blob = new Blob(['forgery!'], { type: 'image/png' });
  const prepared = await prepareCapturedOutgoing(supplied);
  const bodies = await Promise.all([...io.bytes.values()].map((blob) => blob.text()));
  expect(bodies).toContain('original');
  expect(bodies).not.toContain('forgery!');
  expect(prepared.objects).toHaveLength(4);
  expect(io.release).toHaveBeenCalledWith(
    prepared.objects
      .filter((object) => object.ref.assetId !== 'document-source')
      .map((object) => object.ref.assetId)
  );
});
it('retains native image data after preparation refusal and permits exact retry', async () => {
  io.canonical = nativeImageCapture();
  const before = structuredClone(io.canonical);
  io.refuse = true;
  await expect(prepareCapturedOutgoing(before)).rejects.toThrow('Prepared commit refused');
  expect(io.bytes.size).toBe(0);
  expect(io.accepted).toBeNull();
  expect(io.canonical).toEqual(before);
  io.refuse = false;
  const prepared = await prepareCapturedOutgoing(before);
  expect(prepared.objects).toHaveLength(4);
  expect(await prepareCapturedOutgoing(before)).toEqual(prepared);
  expect(io.bytes.size).toBe(3);
});
it('keeps the first image preparation and releases competing transport copies', async () => {
  io.canonical = nativeImageCapture();
  const results = await Promise.all([
    prepareCapturedOutgoing(io.canonical),
    prepareCapturedOutgoing(io.canonical),
  ]);
  expect(results[0]).toEqual(results[1]);
  expect(io.staged).toHaveLength(6);
  expect(new Set(io.bytes.keys())).toEqual(
    new Set(
      results[0]!.objects
        .filter((object) => object.ref.assetId !== 'document-source')
        .map((object) => object.ref.assetId)
    )
  );
  expect(io.discard).toHaveBeenCalledTimes(3);
});

it('publishes backup image object names through a safe DAV path without changing original metadata', async () => {
  const rows = imageRows();
  rows.media.filename = 'original: screenshot?.png';
  rows.workspace!.document.assets[0]!.role = 'canvas:$.objects[0].src';
  io.canonical = nativeImageCapture(rows);
  const prepared = await prepareCapturedOutgoing(io.canonical);
  const attempt = await createSyncAttempt(
    prepared.recordText,
    '00000000-0000-4000-8000-000000000001'
  );
  expect(attempt.objects.every((object) => !/[?:]/u.test(object.remoteKey))).toBe(true);
  const metadata = parsePortableMediaMetadata(JSON.parse(prepared.recordText).envelope.metadata);
  expect(metadata.entry.filename).toBe('original: screenshot?.png');
});

it('reuses the frozen workspace source without creating or releasing a transport copy', async () => {
  const rows = imageRows();
  io.canonical = nativeImageCapture(rows);
  const prepared = await prepareCapturedOutgoing(io.canonical);
  const source = prepared.objects.find((object) => object.ref.assetId === 'document-source');
  expect(source?.ref).toEqual(rows.refs[0]);
  expect(io.staged).toHaveLength(3);
  expect(io.discard).not.toHaveBeenCalledWith('document-source');
  expect(io.release.mock.calls.flat(2)).not.toContain('document-source');
  expect(await prepareCapturedOutgoing(io.canonical)).toEqual(prepared);
  expect(io.staged).toHaveLength(3);
});

it('shares identical original, workspace and preview bytes through one portable object', async () => {
  const rows = imageRows();
  rows.media.blob = new Blob(['document'], { type: 'image/png' });
  rows.presentation!.previewBlob = new Blob(['document'], { type: 'image/png' });
  const encoded = await encodeCapturedImageRoot(rows);
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(encoded.objects).toHaveLength(2);
  expect(metadata.originalObjectId).toBe(metadata.workspace!.document.sourceImage.objectId);
  expect(metadata.originalObjectId).toBe(metadata.presentation!.previewObjectId);
  expect(encoded.bindings).toEqual([{ objectId: metadata.originalObjectId, ref: rows.refs[0] }]);
  const refs = new Map(
    encoded.objects.map((object, index) => [
      object.ref.objectId,
      {
        assetId: `shared-${index}`,
        createdAt: 1,
        location: { kind: 'opfs' as const, objectKey: `objects/shared-${index}` },
        mimeType: object.ref.mimeType,
        size: object.ref.size,
        sha256: null,
      },
    ])
  );
  const payload = await preparePortableReplica({
    envelope: encoded.envelope,
    verifiedObjects: refs,
    senderDependencies: [],
    admission: {
      spaceId: 'space',
      profileCreatedAt: 1,
      operationId: 'remote-image',
      sourceDigest: 'a'.repeat(64),
      connectionGeneration: 1,
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  });
  if (payload.kind !== 'image') throw new Error('Expected image replica.');
  expect(payload.input.originalRef.assetId).toBe(payload.input.documentRefs[0]!.assetId);
  expect(payload.input.presentation!.previewRef).toEqual(payload.input.originalRef);
  expect(payload.input.media.filename).toBe(rows.media.filename);
});

it.each(['content', 'mime'] as const)('keeps different %s objects separate', async (difference) => {
  const rows = imageRows();
  rows.media.blob = new Blob(['document'], { type: 'image/png' });
  rows.presentation!.previewBlob = new Blob([difference === 'content' ? 'documenT' : 'document'], {
    type: difference === 'mime' ? 'image/webp' : 'image/png',
  });
  const encoded = await encodeCapturedImageRoot(rows);
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(encoded.objects).toHaveLength(3);
  expect(metadata.originalObjectId).toBe(metadata.workspace!.document.sourceImage.objectId);
  expect(metadata.presentation!.previewObjectId).not.toBe(metadata.originalObjectId);
});

it('preserves distinct workspace roles and canvas pointers when equal native assets share one object', async () => {
  const rows = imageRows();
  rows.workspace!.document.assets.push({
    assetId: 'other-source',
    role: 'canvas:$.objects[0].src',
  });
  rows.workspace!.document.canvasJson = JSON.stringify({
    objects: [{ type: 'image', src: 'sniptale-asset:other-source' }],
  });
  rows.refs.push({
    ...rows.refs[0]!,
    assetId: 'other-source',
    location: { kind: 'opfs', objectKey: 'objects/other-source' },
  });
  const encoded = await encodeCapturedImageRoot(rows);
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  const document = metadata.workspace!.document;
  expect(document.assets).toHaveLength(2);
  expect(new Set(document.assets.map((asset) => asset.objectId)).size).toBe(1);
  expect(document.canvasJson).toContain(`sniptale-object:${document.sourceImage.objectId}`);
  expect(encoded.bindings).toEqual([
    { objectId: document.sourceImage.objectId, ref: rows.refs[0] },
  ]);
  expect(encoded.objects).toHaveLength(4);
});

it('hands off only committed transport markers and preserves accepted bytes after unlink failure', async () => {
  io.canonical = nativeImageCapture();
  io.settle.mockImplementationOnce(async () => {
    expect(io.accepted).not.toBeNull();
    expect(io.release).toHaveBeenCalledOnce();
    throw new Error('Marker unlink refused');
  });
  await expect(prepareCapturedOutgoing(io.canonical)).rejects.toThrow('Marker unlink refused');
  expect(io.discard).not.toHaveBeenCalled();
  expect(io.bytes.size).toBe(3);
  expect(io.accepted).not.toBeNull();
  expect(io.settle.mock.calls[0]![0]).not.toContain('document-source');
  io.release.mockClear();
  await expect(prepareCapturedOutgoing(io.canonical)).resolves.toEqual(io.accepted);
  expect(io.release).not.toHaveBeenCalled();
  expect(io.settle).toHaveBeenCalledTimes(2);
});

it('applies a document fallback without waiting for a later presentation', async () => {
  const rows = imageRows();
  rows.presentation = null;
  const capture = nativeImageCapture(rows);
  const frozen = structuredClone(capture);
  const encoded = await encodeCapturedImageRoot(rows);
  const fixture = createScenarioReplicaFixture();
  fixture.fixture.rows.get('media_library')!.clear();
  io.live.mockResolvedValue(fixture.database);
  const verified = new Map<string, AssetRef>();
  const files = new Map<string, Blob>();
  for (const object of encoded.objects) {
    const blob = await readArchiveRootObjectSource(object);
    const assetId = `received-${object.ref.objectId}`;
    verified.set(object.ref.objectId, {
      assetId,
      createdAt: 1,
      size: blob.size,
      mimeType: blob.type,
      location: { kind: 'opfs', objectKey: `objects/${assetId}` },
      sha256: null,
    });
    files.set(assetId, blob);
  }
  io.read.mockImplementation(
    async (ref: AssetRef, filename: string) =>
      new File([files.get(ref.assetId) ?? 'document'], filename, { type: ref.mimeType })
  );
  const payload = await preparePortableReplica({
    envelope: encoded.envelope,
    verifiedObjects: verified,
    senderDependencies: [],
    admission: {
      spaceId: 'space',
      profileCreatedAt: 1,
      connectionGeneration: 1,
      operationId: 'fallback-image',
      sourceDigest: capture.sourceSha256,
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  });
  if (payload.kind !== 'image') throw new Error('Expected image replica.');
  expect(payload.input.presentation).toBeNull();
  await expect(applyPreparedImageReplica(payload.input)).resolves.toMatchObject({
    status: 'applied',
  });
  const workspace = fixture.fixture.rows.get('image_workspaces')!.get(rows.media.id);
  expect(workspace).toMatchObject({
    document: { sourceImage: { assetId: expect.stringMatching(/^received-/u) } },
  });
  await commitImagePresentation({
    aggregateId: rows.media.id,
    expectedWorkspaceRevision: (
      fixture.fixture.rows.get('media_library')!.get(rows.media.id) as { workspaceRevision: number }
    ).workspaceRevision,
    previewBlob: new Blob(['late-preview'], { type: 'image/png' }),
    thumbnailBlob: new Blob(['late-thumbnail'], { type: 'image/png' }),
  });
  expect(capture).toEqual(frozen);
  const repeated = await encodeCapturedImageRoot(rows);
  expect(repeated.envelope).toEqual(encoded.envelope);
  expect(
    await Promise.all(
      repeated.objects.map(async (object) => (await readArchiveRootObjectSource(object)).text())
    )
  ).toEqual(
    await Promise.all(
      encoded.objects.map(async (object) => (await readArchiveRootObjectSource(object)).text())
    )
  );
  expect(
    [...fixture.fixture.rows.get('sync_capture')!.values()].filter(
      (row) =>
        (row as { kind?: string }).kind === 'sync-operation' ||
        (row as { kind?: string }).kind === 'pending-checkpoint'
    )
  ).toEqual([]);
  await expect(applyPreparedImageReplica(payload.input)).resolves.toMatchObject({
    status: 'duplicate',
  });
});

function verifiedDeferredCopy(ref: AssetRef, index = 0): AssetResidencyCopy {
  return {
    version: 1,
    kind: 'copy',
    id: assetResidencyCopyId({ kind: 'opfs', ref }),
    revision: 1,
    operationId: 'accepted-copy',
    phase: 'unloaded',
    lastUsedAt: 1,
    target: { kind: 'opfs', ref },
    remote: {
      binding: {
        provider: 'webdav',
        rootUrl: 'https://dav.test/root/',
        accountId: 'user',
        spaceId: 'space',
        connectionGeneration: 1,
        profileCreatedAt: 1,
      },
      key: `Files/${hashSyncText('space')}/00000000-0000-0000-0000-000000000001/native-${index}/original-${index}.bin`,
      sha256: ref.sha256 ?? String(index % 10).repeat(64),
    },
  };
}

function imageRowsWithHistory() {
  const rows = imageRows();
  const snapshots = [0, 1].map((index) => {
    const assetId = `history-state-${index}`;
    const blob = new Blob(
      [
        JSON.stringify({
          ...createEditorDocumentFixture(),
          sourceImageData: 'data:image/png;base64,ZG9jdW1lbnQ=',
          displayName: `Picture ${index}`,
        }),
      ],
      { type: 'application/json' }
    );
    io.bytes.set(assetId, blob);
    rows.refs.push({
      ...rows.refs[0]!,
      assetId,
      size: blob.size,
      mimeType: blob.type,
      location: { kind: 'opfs', objectKey: `objects/${assetId}` },
      sha256: null,
    });
    return { assetId };
  });
  rows.workspace!.history = {
    version: 1,
    epoch: 'sync-history',
    cursor: 0,
    snapshots,
    values: [],
    actions: [null, { operation: 'rename', target: null }],
  };
  io.read.mockImplementation(async (ref: AssetRef, name: string) => {
    const blob = io.bytes.get(ref.assetId) ?? new Blob(['document'], { type: 'image/png' });
    return new File([blob], name, { type: blob.type });
  });
  return rows;
}

it('prepares portable Image history and remaps all historical resources on receipt', async () => {
  const rows = imageRowsWithHistory();
  const encoded = await encodeCapturedImageRoot(rows);
  const portable = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(portable.workspace?.history).toMatchObject({ cursor: 0, epoch: 'sync-history' });
  expect(syncOperationVersionForRoot(encoded.envelope)).toBe(3);
  expect(portable.workspace?.history?.snapshots).toHaveLength(2);
  const verified = new Map<string, AssetRef>();
  for (const object of encoded.objects) {
    const blob = await readArchiveRootObjectSource(object);
    const assetId = `received-${object.ref.objectId}`;
    io.bytes.set(assetId, blob);
    verified.set(object.ref.objectId, {
      ...rows.refs[0]!,
      assetId,
      size: blob.size,
      mimeType: object.ref.mimeType,
      location: { kind: 'opfs', objectKey: `objects/${assetId}` },
    });
  }
  const result = await preparePortableReplica({
    envelope: encoded.envelope,
    verifiedObjects: verified,
    senderDependencies: [],
    admission: {
      operationId: 'history-receive',
      sourceDigest: 'a'.repeat(64),
      connectionGeneration: 1,
      spaceId: 'space',
      profileCreatedAt: 1,
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  });
  expect(result.kind).toBe('image');
  if (result.kind !== 'image') throw new Error('Expected Image.');
  const portableHistory = portable.workspace!.history!;
  if (portableHistory.version !== 1) throw new Error('Expected legacy file history.');
  expect(result.input.workspace?.history?.snapshots).toEqual(
    portableHistory.snapshots.map(({ objectId }) => ({
      assetId: `received-${objectId}`,
    }))
  );
  io.canonical = nativeImageCapture(rows);
  const prepared = await prepareCapturedOutgoing(io.canonical);
  const operation = await parseSyncOperationText(prepared.recordText);
  expect(operation.version).toBe(3);
  for (const version of [1, 2])
    await expect(
      parseSyncOperationText(JSON.stringify({ ...operation, version }))
    ).rejects.toThrow();
});

it('keeps a shared unloaded history bitmap remote while reading only history metadata', async () => {
  const rows = imageRowsWithHistory();
  const history = rows.workspace!.history!;
  if (history.version !== 1) throw new Error('Expected legacy file history.');
  const id = `${IMAGE_HISTORY_VALUE_TOKEN_PREFIX}shared-source`;
  for (const { assetId } of history.snapshots) {
    const blob = io.bytes.get(assetId)!;
    const text = (await blob.text()).replace('data:image/png;base64,ZG9jdW1lbnQ=', id);
    io.bytes.set(assetId, new Blob([text], { type: 'application/json' }));
    rows.refs.find((ref) => ref.assetId === assetId)!.size = io.bytes.get(assetId)!.size;
  }
  rows.workspace!.history = {
    ...history,
    values: [
      {
        id,
        kind: 'image',
        assetId: 'document-source',
        dataUrl: { header: 'data:image/png;base64,', lastCharacter: 'Q', padding: 1 },
      },
    ],
  };
  const originalRead = io.read.getMockImplementation()!;
  io.read.mockImplementation(async (ref: AssetRef, name: string) => {
    if (ref.assetId === 'document-source') throw new Error('Bitmap must stay remote.');
    return originalRead(ref, name);
  });
  const copy = verifiedDeferredCopy(rows.refs[0]!);
  const encoded = await encodeCapturedImageRoot(rows, new Map([['document-source', copy]]));
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  const value = metadata.workspace!.history!.values[0]!;
  if (!('objectId' in value)) throw new Error('Expected immutable image resource.');
  const objectId = value.objectId;
  expect(objectId).toBe(metadata.workspace!.document.sourceImage.objectId);
  expect(encoded.retainedObjects).toContainEqual({
    objectId,
    remoteKey: copy.remote.key,
    sha256: copy.remote.sha256,
  });
  expect(io.read.mock.calls.some(([ref]) => ref.assetId === 'document-source')).toBe(false);
});

it.each(['installed', 'busy', 'refused', 'digest-mismatch'] as const)(
  'recovers missing history JSON before publication locks: %s',
  async (outcome) => {
    const rows = imageRowsWithHistory();
    const ref = rows.refs.find(({ assetId }) => assetId === 'history-state-0')!;
    const blob = io.bytes.get(ref.assetId)!;
    ref.sha256 = hashSyncText(await blob.text());
    const copy = verifiedDeferredCopy(ref);
    io.bytes.delete(ref.assetId);
    let restored = false;
    let heldLocks = 0;
    const read = vi.fn(async () => {
      expect(heldLocks).toBe(0);
      return outcome === 'digest-mismatch'
        ? new Blob(['x'.repeat(blob.size)]).stream()
        : blob.stream();
    });
    const remote: SyncRemoteStore = {
      read,
      list: async () => ({ objects: [], prefixes: [], nextCursor: null }),
      stat: async () => ({ size: blob.size }),
      write: async () => undefined,
    };
    const authorization = { incarnation: 'connection', revision: 1 };
    const load = vi.spyOn(nativeOutgoing, 'loadNativeOutgoingRecoveryCopy').mockResolvedValue(copy);
    const restore = vi
      .spyOn(nativeOutgoing, 'restoreNativeOutgoingAsset')
      .mockImplementation(async (input) => {
        expect(heldLocks).toBe(0);
        expect(input.authorization).toEqual(authorization);
        expect(await input.sourceBlob.text()).toBe(await blob.text());
        if (outcome === 'busy') return 'busy';
        if (outcome === 'refused') throw new Error('Recovery source changed.');
        io.bytes.set(ref.assetId, input.sourceBlob);
        restored = true;
        return 'installed';
      });
    io.read.mockImplementation(async (resource: AssetRef, name: string) => {
      if (resource.assetId === ref.assetId && !restored)
        throw new DOMException('Missing', 'NotFoundError');
      const bytes = io.bytes.get(resource.assetId) ?? new Blob(['document'], { type: 'image/png' });
      return new File([bytes], name, { type: bytes.type });
    });
    installPersistenceLockManagerForTests({
      request: async (_name, _options, operation) => {
        heldLocks++;
        try {
          return await operation();
        } finally {
          heldLocks--;
        }
      },
    });
    io.canonical = nativeImageCapture(rows);
    try {
      const pending = prepareCapturedOutgoing(io.canonical, {
        remote,
        authorization,
        signal: new AbortController().signal,
      });
      if (outcome === 'installed') {
        const result = await pending;
        expect(result.objects.length).toBeGreaterThan(0);
      } else {
        await expect(pending).rejects.toThrow();
        expect(io.accepted).toBeNull();
        expect(io.bytes.has(ref.assetId)).toBe(false);
      }
      expect(read).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledWith({ capture: io.canonical, ref, authorization });
      expect(restore).toHaveBeenCalledTimes(outcome === 'digest-mismatch' ? 0 : 1);
      if (outcome === 'busy') {
        restore.mockImplementationOnce(async (input) => {
          io.bytes.set(ref.assetId, input.sourceBlob);
          restored = true;
          return 'installed';
        });
        await expect(
          prepareCapturedOutgoing(io.canonical, {
            remote,
            authorization,
            signal: new AbortController().signal,
          })
        ).resolves.toMatchObject({ operationId: 'image-op' });
      }
    } finally {
      installPersistenceLockManagerForTests(null);
      load.mockRestore();
      restore.mockRestore();
    }
  }
);

it(
  'retains an unloaded image document slot while inline original and presentation ' +
    'remain genuine local objects',
  async () => {
    const rows = imageRows();
    const ref = rows.refs[0]!;
    io.read.mockRejectedValue(new Error('Unloaded document must not be read.'));
    const copy = verifiedDeferredCopy(ref);
    const encoded = await encodeCapturedImageRoot(rows, new Map([[ref.assetId, copy]]));
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    const id = metadata.workspace!.document.assets[0]!.objectId;
    expect(encoded.retainedObjects).toEqual([
      { objectId: id, remoteKey: copy.remote.key, sha256: copy.remote.sha256 },
    ]);
    expect(encoded.bindings.find((binding) => binding.objectId === id)?.ref).toEqual(ref);
    expect(encoded.objects.some((object) => object.ref.objectId === id)).toBe(false);
    expect(
      encoded.objects.find((object) => object.ref.objectId === metadata.originalObjectId)?.blob
    ).toBeInstanceOf(Blob);
    expect(encoded.envelope.descriptor.objectCount).toBe(encoded.objects.length + 1);
    expect(io.read).not.toHaveBeenCalled();
  }
);

it('does not lend an unloaded document copy to an identical inline original or presentation', async () => {
  const rows = imageRows();
  const digest = hashSyncText('document');
  rows.refs[0]!.sha256 = digest;
  rows.media.blob = new Blob(['document'], { type: 'image/png' });
  rows.presentation!.previewBlob = new Blob(['document'], { type: 'image/png' });
  const ref = rows.refs[0]!;
  const copy = verifiedDeferredCopy(ref);
  io.read.mockRejectedValue(new Error('Must remain unloaded.'));
  const encoded = await encodeCapturedImageRoot(rows, new Map([[ref.assetId, copy]]));
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  const documentId = metadata.workspace!.document.sourceImage.objectId;
  expect(documentId).not.toBe(metadata.originalObjectId);
  expect(metadata.presentation!.previewObjectId).toBe(metadata.originalObjectId);
  expect(
    encoded.objects.find((object) => object.ref.objectId === metadata.originalObjectId)?.blob
  ).toBeInstanceOf(Blob);
  expect(encoded.retainedObjects?.map((object) => object.objectId)).toEqual([documentId]);
  expect(encoded.bindings).toEqual([{ objectId: documentId, ref }]);
  expect(io.read).not.toHaveBeenCalled();
});

it.each([false, true])(
  'canonicalizes copied image role aliases only when native expected SHA proves equality (proved=%s)',
  async (proved) => {
    const rows = imageRows();
    rows.presentation = null;
    const digest = hashSyncText('document');
    const source = rows.refs[0]!;
    source.sha256 = proved ? digest : null;
    const background: AssetRef = {
      ...source,
      assetId: 'background-copy',
      location: { kind: 'opfs', objectKey: 'objects/background-copy' },
    };
    rows.refs.push(background);
    const asset = rows.workspace!.document.sourceImage;
    rows.workspace!.document.frame.backgroundImage = { ...asset, assetId: background.assetId };
    rows.workspace!.document.assets.push({
      ...asset,
      assetId: background.assetId,
      role: 'frame-background',
    });
    const copies = new Map(
      [source, background].map((ref, index) => {
        const copy = verifiedDeferredCopy(ref, index);
        copy.remote.sha256 = digest;
        return [ref.assetId, copy] as const;
      })
    );
    io.read.mockRejectedValue(new Error('Must remain unloaded.'));
    const encoded = await encodeCapturedImageRoot(rows, copies);
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    const ids = metadata.workspace!.document.assets.map((asset) => asset.objectId);
    expect(new Set(ids).size).toBe(proved ? 1 : 2);
    const backgroundId = metadata.workspace!.document.assets.find(
      (asset) => asset.role === 'frame-background'
    )!.objectId;
    expect(metadata.workspace!.document.frame.backgroundImage?.objectId).toBe(backgroundId);
    expect(encoded.retainedObjects).toHaveLength(proved ? 1 : 2);
    expect(encoded.objects).toHaveLength(1);
    expect(io.read).not.toHaveBeenCalled();
  }
);

it('cannot invent an original ref for an inline image by supplying a copied asset', async () => {
  const rows = imageRows();
  rows.workspace = null;
  rows.refs = [];
  const foreign: AssetRef = {
    assetId: 'made-up-original',
    createdAt: 1,
    location: { kind: 'opfs', objectKey: 'objects/made-up-original' },
    mimeType: rows.media.mimeType,
    size: rows.media.size,
    sha256: null,
  };
  await expect(
    encodeCapturedImageRoot(rows, new Map([[foreign.assetId, verifiedDeferredCopy(foreign)]]))
  ).rejects.toThrow('Deferred');
  expect(io.read).not.toHaveBeenCalled();
});

it('encodes imported Image frozen child document and presentation using one verified original binding', async () => {
  const rows = imageRows();
  const id = 'project-asset:imported-image';
  const original = rows.refs[0]!;
  const { blob: _blob, ...media } = rows.media;
  rows.media = {
    ...media,
    id,
    source: { kind: 'project-asset', projectAssetId: 'imported-image' },
    size: original.size,
  };
  rows.originalRef = original;
  rows.projectAsset = createProjectAssetEntry({
    id: 'imported-image',
    assetId: original.assetId,
    size: original.size,
    mimeType: original.mimeType,
  });
  rows.workspace = { ...rows.workspace!, aggregateId: id };
  rows.presentation = null;
  const encoded = await encodeCapturedImageRoot(rows);
  expect(encoded.objects).toHaveLength(1);
  expect(encoded.bindings).toEqual([{ objectId: encoded.objects[0]!.ref.objectId, ref: original }]);
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(metadata.entry.source).toEqual(rows.media.source);
  expect(metadata.projectAsset?.id).toBe(rows.projectAsset.id);
  expect(metadata.projectAsset).not.toHaveProperty('assetId');
  expect(metadata.workspace?.document.sourceImage.objectId).toBe(metadata.originalObjectId);
  const { parsePortableSyncRoot } = await import('./prepared-root');
  expect((await parsePortableSyncRoot(encoded.envelope)).kind).toBe('image');
  const received = {
    ...original,
    assetId: 'received-imported-original',
    location: { kind: 'opfs' as const, objectKey: 'objects/received-imported-original' },
  };
  const payload = await preparePortableReplica({
    envelope: encoded.envelope,
    verifiedObjects: new Map([[metadata.originalObjectId, received]]),
    senderDependencies: [],
    admission: {
      spaceId: 'space',
      profileCreatedAt: 1,
      connectionGeneration: 1,
      operationId: 'imported-image-incoming',
      sourceDigest: 'a'.repeat(64),
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  });
  if (payload.kind !== 'image') throw new Error('Expected imported Image payload');
  expect(payload.input.media.source).toEqual(rows.media.source);
  expect(payload.input.projectAsset).toEqual({ ...rows.projectAsset, assetId: received.assetId });
  expect(payload.input.originalRef).toEqual(received);
  expect(payload.input.workspace?.document.sourceImage.assetId).toBe(received.assetId);
  expect(payload.input.media).not.toHaveProperty('blob');
  const forged = structuredClone(encoded.envelope);
  const forgedMetadata = parsePortableMediaMetadata(forged.metadata);
  if (!forgedMetadata.projectAsset) throw new Error('Expected source child');
  forgedMetadata.projectAsset.id = 'foreign-child';
  forged.metadata = JSON.parse(JSON.stringify(forgedMetadata));
  await expect(parsePortableSyncRoot(forged)).rejects.toThrow('association');
});

it.each([0, 1])(
  'classifies an imported original-only snapshot by its native revision, revision=%s',
  async (revision) => {
    const rows = imageRows();
    const original = rows.refs[0]!;
    const { blob: _blob, ...media } = rows.media;
    rows.media = {
      ...media,
      id: 'project-asset:original-only-image',
      source: { kind: 'project-asset', projectAssetId: 'original-only-image' },
      workspaceRevision: revision,
      imageContentState: 'original',
      size: original.size,
    };
    rows.projectAsset = createProjectAssetEntry({
      id: 'original-only-image',
      assetId: original.assetId,
      size: original.size,
      mimeType: original.mimeType,
    });
    rows.originalRef = original;
    rows.workspace = null;
    rows.presentation = null;
    rows.refs = [];
    const encoded = await encodeCapturedImageRoot(rows);
    const { parsePortableSyncRoot } = await import('./prepared-root');
    expect((await parsePortableSyncRoot(encoded.envelope)).kind).toBe(
      revision === 0 ? 'media' : 'image'
    );
    expect(encoded.objects).toHaveLength(1);
  }
);

async function packHistoryRows(
  rows: CapturedImageRows,
  snapshots: string[],
  values: readonly { id: string; kind: 'json'; value: string }[] = []
) {
  const blob = new Blob([JSON.stringify({ version: 1, snapshots, values })], {
    type: 'application/json',
  });
  const assetId = 'packed-history';
  io.bytes.set(assetId, blob);
  rows.refs = rows.refs.filter((ref) => ref.mimeType !== 'application/json');
  rows.refs.push({
    ...rows.refs[0]!,
    assetId,
    size: blob.size,
    mimeType: blob.type,
    sha256: null,
    location: { kind: 'opfs', objectKey: `objects/${assetId}` },
  });
  rows.workspace!.history = {
    version: 2,
    epoch: 'packed-history',
    cursor: snapshots.length - 1,
    snapshots: snapshots.map(() => ({ assetId })),
    values: values.map((unit) => ({ id: unit.id, kind: 'json', assetId })),
    actions: snapshots.map((_, index) =>
      index === 0 ? null : { operation: 'update', target: null }
    ),
  };
  return rows;
}

it.each([false, true])(
  'transports one Image history bundle and restores both directions with mask in Redo %s',
  async (masked) => {
    const rows = imageRowsWithHistory();
    const snapshots = await Promise.all(
      rows.workspace!.history!.snapshots.map(async ({ assetId }) => io.bytes.get(assetId)!.text())
    );
    const values: { id: string; kind: 'json'; value: string }[] = [];
    if (masked) {
      const src = 'data:image/png;base64,ZG9jdW1lbnQ=';
      snapshots[1] = encodeEditorImageHistorySnapshot(
        {
          ...createEditorDocumentFixture(),
          version: 6,
          sourceImageData: src,
          canvasJson: JSON.stringify({ objects: [createMaskedImageFixture(src)] }),
        },
        {
          intern(value, kind) {
            if (kind !== 'json') throw new Error('Expected compact shape metadata.');
            const id = IMAGE_HISTORY_VALUE_TOKEN_PREFIX + values.length;
            values.push({ id, kind, value });
            return id;
          },
        },
        new Set()
      );
    }
    await packHistoryRows(rows, snapshots, values);
    if (masked) {
      await expect(encodeCapturedImageRoot(rows)).rejects.toThrow();
      rows.workspace!.history!.requiresDocumentVersion = 6;
    }
    rows.workspace!.history!.cursor = 0;
    io.read.mockClear();
    const encoded = await encodeCapturedImageRoot(rows);
    expect(
      encoded.objects.filter((object) => object.ref.mimeType === 'application/json')
    ).toHaveLength(1);
    expect(io.read.mock.calls.filter(([ref]) => ref.mimeType === 'application/json')).toHaveLength(
      1
    );
    const portable = parsePortableMediaMetadata(encoded.envelope.metadata);
    expect(portable.workspace?.history).toMatchObject({
      version: 2,
      cursor: 0,
      actions: rows.workspace!.history!.actions,
    });
    expect(portable.workspace?.history?.requiresDocumentVersion).toBe(masked ? 6 : undefined);
    expect(syncOperationVersionForRoot(encoded.envelope, 'media')).toBe(masked ? 6 : 3);
    expect(
      new Set(portable.workspace!.history!.snapshots.map((entry) => entry.objectId)).size
    ).toBe(1);
    const verified = new Map<string, AssetRef>();
    for (const object of encoded.objects) {
      const blob = await readArchiveRootObjectSource(object);
      const assetId = `received-${object.ref.objectId}`;
      io.bytes.set(assetId, blob);
      verified.set(object.ref.objectId, {
        ...rows.refs[0]!,
        assetId,
        size: blob.size,
        mimeType: object.ref.mimeType,
        location: { kind: 'opfs', objectKey: `objects/${assetId}` },
      });
    }
    const result = await preparePortableReplica({
      envelope: encoded.envelope,
      verifiedObjects: verified,
      senderDependencies: [],
      admission: {
        operationId: 'packed-image-receive',
        sourceDigest: 'a'.repeat(64),
        connectionGeneration: 1,
        spaceId: 'space',
        profileCreatedAt: 1,
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
        dependencies: [],
      },
    });
    if (result.kind !== 'image') throw new Error('Expected Image.');
    expect(result.input.workspace?.history?.requiresDocumentVersion).toBe(masked ? 6 : undefined);
    io.canonical = nativeImageCapture(rows);
    const prepared = await prepareCapturedOutgoing(io.canonical);
    const operation = await parseSyncOperationText(prepared.recordText);
    expect(operation.version).toBe(masked ? 6 : 3);
    await expect(
      parseSyncOperationText(JSON.stringify({ ...operation, version: masked ? 3 : 6 }))
    ).rejects.toThrow();
    expect(result.input.workspace?.history).toMatchObject({
      version: 2,
      cursor: 0,
      snapshots: portable.workspace!.history!.snapshots.map(({ objectId }) => ({
        assetId: `received-${objectId}`,
      })),
    });
  }
);

it('transports an admitted drawing larger than the general metadata envelope in one history resource', async () => {
  const rows = imageRowsWithHistory();
  const document = {
    ...createEditorDocumentFixture(),
    sourceImageData: 'data:image/png;base64,ZG9jdW1lbnQ=',
    canvasJson: JSON.stringify({
      objects: [{ type: 'textbox', text: 'Authored '.repeat(140_000) }],
    }),
  };
  const values: { id: string; kind: 'json'; value: string }[] = [];
  const snapshot = encodeEditorImageHistorySnapshot(
    document,
    {
      intern(value, kind) {
        if (kind !== 'json') throw new Error('Expected drawing JSON.');
        const id = IMAGE_HISTORY_VALUE_TOKEN_PREFIX + values.length;
        values.push({ id, kind, value });
        return id;
      },
    },
    new Set()
  );
  const current = await io.bytes.get(rows.workspace!.history!.snapshots[1]!.assetId)!.text();
  await packHistoryRows(rows, [snapshot, current], values);
  const encoded = await encodeCapturedImageRoot(rows);
  expect(
    new TextEncoder().encode(JSON.stringify(encoded.envelope.metadata)).byteLength
  ).toBeLessThan(1024 * 1024);
  expect(
    encoded.objects.filter((object) => object.ref.mimeType === 'application/json')
  ).toHaveLength(1);
  expect(
    encoded.objects.find((object) => object.ref.mimeType === 'application/json')!.ref.size
  ).toBeGreaterThan(1024 * 1024);
  io.canonical = nativeImageCapture(rows);
  const prepared = await prepareCapturedOutgoing(io.canonical);
  expect((await parseSyncOperationText(prepared.recordText)).version).toBe(3);
});

it('applies independent image projects against one committed original and rejects a stale source basis', async () => {
  const fixture = createScenarioReplicaFixture();
  const media = () => fixture.fixture.rows.get('media_library')!;
  const workspaces = () => fixture.fixture.rows.get('image_workspaces')!;
  media().clear();
  io.live.mockResolvedValue(fixture.database);
  const files = new Map<string, Blob>();
  io.read.mockImplementation(
    async (ref: AssetRef, filename: string) =>
      new File([files.get(ref.assetId) ?? 'document'], filename, { type: ref.mimeType })
  );

  async function prepare(rows: CapturedImageRows, operationId: string) {
    const encoded = await encodeCapturedImageRoot(rows);
    const verifiedObjects = new Map<string, AssetRef>();
    for (const object of encoded.objects) {
      const blob = await readArchiveRootObjectSource(object);
      const assetId = `${operationId}-${object.ref.objectId}`;
      files.set(assetId, blob);
      verifiedObjects.set(object.ref.objectId, {
        assetId,
        createdAt: 1,
        size: blob.size,
        mimeType: blob.type,
        location: { kind: 'opfs', objectKey: `objects/${assetId}` },
        sha256: null,
      });
    }
    const sourceId = rows.workspace?.sourceMediaId;
    const imageOriginal = sourceId
      ? { mediaId: sourceId, generation: 1, basis: ['shared-original'] }
      : undefined;
    expect(syncOperationVersionForRoot(encoded.envelope)).toBe(4);
    const payload = await preparePortableReplica({
      envelope: encoded.envelope,
      verifiedObjects,
      senderDependencies: imageOriginal ? [imageOriginal] : [],
      admission: {
        spaceId: 'space',
        profileCreatedAt: 1,
        connectionGeneration: 1,
        operationId,
        sourceDigest: hashSyncText(operationId),
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
        dependencies: [],
        ...(imageOriginal ? { imageOriginal } : {}),
      },
    });
    if (payload.kind !== 'image') throw new Error('Expected image replica.');
    return payload.input;
  }

  const rows = imageRows();
  const original = await prepare(
    {
      ...rows,
      media: { ...rows.media, workspaceRevision: 0 },
      workspace: null,
      presentation: null,
      refs: [],
      savedIndependently: false,
    },
    'shared-original'
  );
  await expect(applyPreparedImageReplica(original)).resolves.toMatchObject({ status: 'applied' });
  const acceptedOriginal = structuredClone(media().get(rows.media.id));

  for (const aggregateId of ['first-project', 'second-project']) {
    const input = await prepare(
      {
        ...rows,
        workspace: {
          ...rows.workspace!,
          aggregateId,
          sourceMediaId: rows.media.id,
          lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
          document: { ...rows.workspace!.document, displayName: aggregateId },
        },
        presentation: { ...rows.presentation!, aggregateId },
      },
      aggregateId
    );
    await expect(
      applyPreparedImageReplica({
        ...input,
        linkedOriginal: { ...input.linkedOriginal!, generation: 2 },
      })
    ).rejects.toThrow('Image replica predecessor changed');
    expect(workspaces().has(aggregateId)).toBe(false);
    await expect(applyPreparedImageReplica(input)).resolves.toMatchObject({ status: 'applied' });
    await expect(applyPreparedImageReplica(input)).resolves.toMatchObject({ status: 'duplicate' });
    expect(workspaces().get(aggregateId)).toMatchObject({
      sourceMediaId: rows.media.id,
      document: { displayName: aggregateId },
    });
  }

  expect([...media().keys()]).toEqual([rows.media.id]);
  expect(media().get(rows.media.id)).toEqual(acceptedOriginal);
});
