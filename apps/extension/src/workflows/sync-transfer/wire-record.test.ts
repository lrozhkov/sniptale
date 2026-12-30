import { parsePortableMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';
import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { scanSyncCatalog } from './catalog';
import { syncCatalogRootKey } from './catalog-graph';
import type { SyncRemoteStore } from './remote-store';
import {
  mixedReviewCatalog,
  reviewAttemptFixture,
  reviewFormatFixture,
} from './review-format.test-support';
import { expect, it } from 'vitest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  fixture,
  object,
  projectWithExportsAttempt,
  recordingSource,
  ref,
} from './incoming.test-support';
import {
  withDisabledLayerMask,
  createPersistedEditorDocumentFixture,
} from '../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../editor/document/page-session/document.test-support';
import { encodePortableEditorDocument } from '../media-hub-backup/v6/root-codecs/editor-document';
import { parsePortableSyncRoot, preparePortableReplica } from './prepared-root';
import { parsePortableVideoProjectMetadata } from '../media-hub-backup/v6/root-codecs/projects';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { createMediaLibraryEntry } from '../../composition/persistence/projects/index.test-support';
import { createReviewCaptionSettings } from '../../features/video/review/text-document';
import { workspace as reviewWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { materializeVideoWorkspaceProject } from '../../composition/persistence/review-workspaces/project-metadata';
import { encodePortableReviewAssetRefs } from '../../composition/persistence/review-workspaces/asset-refs';
import {
  createSyncAttempt,
  hashSyncText,
  parseSyncAttemptText,
  parseSyncOperationText,
  syncOperationVersionForRoot,
  UnsupportedSyncVersionError,
} from './wire-record';

function operation(deleted = false) {
  const envelope = {
    descriptor: {
      rootKind: 'media',
      rootId: 'project-asset:source',
      mediaSubtype: 'library-item',
      metadataPath: 'Metadata/sync-root.json',
      objectCount: 1,
      totalBytes: 3,
    },
    metadata: {
      entry: createMediaLibraryEntry({
        id: 'project-asset:source',
        filename: 'original 100%.png',
        source: { kind: 'project-asset', projectAssetId: 'source' },
        mimeType: 'image/png',
        size: 3,
        workspaceRevision: 0,
        lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
      }),
      originalObjectId: 'sync-object-000001',
      projectAsset: { id: 'source', mimeType: 'image/png', size: 3, createdAt: 1 },
    },
    objects: [
      {
        objectId: 'sync-object-000001',
        path: '_sniptale/assets/sync-object-000001/original 100%.png',
        filename: 'original 100%.png',
        mimeType: 'image/png',
        size: 3,
      },
    ],
  };
  return {
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId: 'space',
    operationId: 'operation',
    rootKind: 'media',
    rootId: 'project-asset:source',
    kind: deleted ? 'delete' : 'edit',
    parents: ['parent'],
    dependencies: [],
    envelope: deleted ? null : parseRootEnvelope(envelope),
    objects: deleted ? [] : [{ objectId: 'sync-object-000001', sha256: 'a'.repeat(64) }],
  };
}
const id1 = '00000000-0000-0000-0000-000000000001';
const id2 = '00000000-0000-0000-0000-000000000002';

it('round trips a v5 project and refuses missing or downgraded parts', async () => {
  const legacy = await projectWithExportsAttempt(32);
  expect(legacy.operation.version).toBe(1);
  expect(legacy.operation.envelope?.metadata).toMatchObject({ projectExports: expect.any(Array) });
  const attempt = await projectWithExportsAttempt();
  const { operation, operationText } = attempt;
  expect(operation.version).toBe(5);
  expect(JSON.stringify(operation)).toBe(operationText);
  const published = await createSyncAttempt(operationText, id1);
  expect((await parseSyncAttemptText(published.recordText)).operation).toEqual(operation);
  const parsed = await parsePortableSyncRoot(operation.envelope);
  if (parsed.kind !== 'video-project') throw new Error('Expected project');
  expect(parsed.metadata.projectExports.map((item) => item.entry.id)).toEqual(
    Array.from({ length: 33 }, (_, index) => `export-${index}`)
  );
  const metadata = operation.envelope!.metadata;
  expect(() => parsePortableVideoProjectMetadata(metadata)).toThrow();
  if (!isRecord(metadata) || !isRecord(metadata['projectExports']))
    throw new Error('Expected versioned export inventory');
  const inventory = metadata['projectExports'];
  expect(inventory).toMatchObject({ count: 33, parts: [{ index: 0 }, { index: 1 }] });
  if (!Array.isArray(inventory['parts'])) throw new Error('Expected export parts');
  const malformed = (projectExports: unknown) =>
    JSON.stringify({
      ...operation,
      envelope: { ...operation.envelope, metadata: { ...metadata, projectExports } },
    });
  await expect(
    parseSyncOperationText(malformed({ ...inventory, parts: inventory['parts'].slice(0, 1) }))
  ).rejects.toThrow();
  await expect(parseSyncOperationText(malformed(parsed.metadata.projectExports))).rejects.toThrow();
  await expect(
    parsePortableSyncRoot({
      ...operation.envelope,
      metadata: { ...metadata, projectExports: parsed.metadata.projectExports },
    })
  ).rejects.toThrow('inventory exceeds');
  await expect(
    parseSyncOperationText(JSON.stringify({ ...operation, version: 1 }))
  ).rejects.toThrow();
  await expect(
    parseSyncOperationText(JSON.stringify({ ...legacy.operation, version: 5 }))
  ).rejects.toThrow();
  await expect(
    createSyncAttempt(operationText, id2, attempt.objects.slice(0, -1))
  ).rejects.toThrow();
});

it('refuses a v5 replica without its deferred export bindings', async () => {
  const { admission } = await fixture(true);
  const { operation, operationText } = await projectWithExportsAttempt();
  await expect(
    preparePortableReplica({
      envelope: operation.envelope,
      senderDependencies: operation.dependencies,
      verifiedObjects: new Map([['private', ref('staged-private')]]),
      admission: {
        ...admission,
        operationId: operation.operationId,
        sourceDigest: hashSyncText(operationText),
      },
    })
  ).rejects.toThrow('saved export inventory');
});

function reviewOperation(archived = false) {
  const base = operation();
  if (!base.envelope) throw new Error('Missing review carrier.');
  const rootId = archived ? 'project-asset:quick-project:previous' : 'project-asset:source';
  const childId = rootId.slice('project-asset:'.length);
  const { sourceAssetId: _localId, ...workspace } = materializeVideoWorkspaceProject(
    {
      ...reviewWorkspace,
      aggregateId: rootId,
      source: { ...reviewWorkspace.source, size: 3 },
      history: [],
      cursor: 0,
    },
    'Saved review'
  );
  const envelope = parseRootEnvelope({
    ...base.envelope,
    descriptor: { ...base.envelope.descriptor, rootId },
    metadata: {
      entry: createMediaLibraryEntry({
        id: rootId,
        source: { kind: 'project-asset', projectAssetId: childId },
        kind: 'video',
        mimeType: 'video/webm',
        size: 3,
        lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
      }),
      projectAsset: { id: childId, createdAt: 1, mimeType: 'video/webm', size: 3 },
      originalObjectId: 'sync-object-000001',
      videoReview: encodePortableReviewAssetRefs({ workspace, draft: null }),
    },
    objects: base.envelope.objects.map((object) => ({ ...object, mimeType: 'video/webm' })),
  });
  const {
    kind,
    parents,
    dependencies: _dependencies,
    envelope: _envelope,
    objects,
    ...head
  } = base;
  return {
    ...head,
    rootKind: 'video-review',
    rootId,
    reviewSourceMediaId: 'project-asset:source',
    kind,
    parents,
    dependencies: [{ mediaId: 'project-asset:source', basis: ['source-operation'] }],
    envelope,
    objects,
  };
}

it.each([false, true])(
  'keeps a source-dependent review separate from its media carrier (archived=%s)',
  async (archived) => {
    const value = reviewOperation(archived);
    const text = JSON.stringify(value);
    expect(await parseSyncOperationText(text)).toEqual(value);
    const restored = { ...value, kind: 'restore' };
    expect(await parseSyncOperationText(JSON.stringify(restored))).toEqual(restored);
    const attempt = await createSyncAttempt(text, id1);
    expect((await parseSyncAttemptText(attempt.recordText)).operation).toEqual(value);
    expect(value.envelope.descriptor.rootKind).toBe('media');
    expect(value.envelope.descriptor.rootId).toBe(value.rootId);
  }
);

it('reads Review schemas 63–65 and 68–69 under logical v1 and refuses downgraded fields', async () => {
  const speechEnhancement = [
    {
      kind: 'original',
      id: 'original',
      denoise: false,
      phrases: [{ start: 0, end: 0.1, gain: 1.1, clarity: true }],
    },
  ];
  const review = (schemaVersion: number, withFont: boolean, withAudio = false, margin?: number) => {
    const value = reviewOperation();
    const metadata: unknown = value.envelope.metadata;
    const owner = isRecord(metadata) ? metadata['videoReview'] : null;
    const workspace = isRecord(owner) ? owner['workspace'] : null;
    const advanced = isRecord(workspace) ? workspace['advanced'] : null;
    if (!isRecord(advanced)) throw new Error('Missing review metadata.');
    advanced['schemaVersion'] = schemaVersion;
    const captions = createReviewCaptionSettings();
    if (withFont) captions.style.font = 'face-literata';
    if (margin !== undefined) captions.style.margin = margin;
    advanced['captions'] = captions;
    if (withAudio) {
      const audio = advanced['audio'];
      if (!isRecord(audio)) throw new Error('Missing audio settings.');
      audio['normalization'] = 'tutorial-v1';
      audio['speechEnhancement'] = speechEnhancement;
    }
    return JSON.stringify(value);
  };
  for (const version of [63, 64, 65, 68, 69]) {
    const margin = version === 69 ? 0 : undefined;
    const text = review(version, version >= 64, version === 65, margin);
    const parsed = await parseSyncOperationText(text);
    expect(parsed.version).toBe(1);
    expect(JSON.stringify(parsed)).toBe(text);
    const metadata = parsePortableMediaMetadata(parsed.envelope!.metadata);
    const advanced = metadata.videoReview?.workspace.advanced;
    expect(advanced?.captions?.style.font).toBe(version >= 64 ? 'face-literata' : undefined);
    expect(advanced?.captions?.style.margin).toBe(margin);
    expect(advanced?.audio.normalization).toBe(version === 65 ? 'tutorial-v1' : undefined);
    expect(advanced?.audio.speechEnhancement).toEqual(
      version === 65 ? speechEnhancement : undefined
    );
  }
  await expect(parseSyncOperationText(review(68, true, false, 0))).rejects.toThrow(
    'Portable video review association is invalid.'
  );
  await expect(parseSyncOperationText(review(64, true, true))).rejects.toThrow(
    'Portable video review association is invalid.'
  );
  await expect(parseSyncOperationText(review(63, true))).rejects.toThrow(
    'Portable video review association is invalid.'
  );
});

it('preserves original wire fields and accepts review deletion without source binding', async () => {
  const original = operation();
  const parsed = await parseSyncOperationText(JSON.stringify(original));
  expect(JSON.stringify(parsed)).toBe(JSON.stringify(original));
  expect(parsed).not.toHaveProperty('reviewSourceMediaId');
  const { reviewSourceMediaId: _source, ...review } = reviewOperation(true);
  const deleted = { ...review, kind: 'delete', dependencies: [], envelope: null, objects: [] };
  expect(await parseSyncOperationText(JSON.stringify(deleted))).toEqual(deleted);
});

function claimOperation() {
  const original = operation();
  const envelope = original.envelope!;
  if (!isRecord(envelope.metadata)) throw new Error('Missing original metadata.');
  return {
    ...original,
    version: 4,
    envelope: { ...envelope, metadata: { ...envelope.metadata, savedIndependently: false } },
  };
}

it('admits an explicit original claim only under the versioned media wire contract', async () => {
  const original = operation();
  const linked = claimOperation();
  expect(await parseSyncOperationText(JSON.stringify(linked))).toEqual(linked);
  await expect(parseSyncOperationText(JSON.stringify({ ...linked, version: 1 }))).rejects.toThrow();
  await expect(
    parseSyncOperationText(JSON.stringify({ ...original, version: 4 }))
  ).rejects.toThrow();
});

it.each([
  [
    'missing binding',
    (value: ReturnType<typeof reviewOperation>) => {
      const { reviewSourceMediaId: _source, ...rest } = value;
      return rest;
    },
  ],
  [
    'binding on media',
    (value: ReturnType<typeof reviewOperation>) => ({ ...value, rootKind: 'media' }),
  ],
  [
    'binding on project',
    (value: ReturnType<typeof reviewOperation>) => ({ ...value, rootKind: 'video-project' }),
  ],
  [
    'binding on deletion',
    (value: ReturnType<typeof reviewOperation>) => ({
      ...value,
      kind: 'delete',
      dependencies: [],
      envelope: null,
      objects: [],
    }),
  ],
  [
    'missing source dependency',
    (value: ReturnType<typeof reviewOperation>) => ({ ...value, dependencies: [] }),
  ],
  [
    'unadmitted source alias',
    (value: ReturnType<typeof reviewOperation>) => ({
      ...value,
      reviewSourceMediaId: 'project-asset:other',
    }),
  ],
  [
    'unsupported source family',
    (value: ReturnType<typeof reviewOperation>) => ({
      ...value,
      reviewSourceMediaId: 'recording:source',
      dependencies: [{ mediaId: 'recording:source', basis: ['source-operation'] }],
    }),
  ],
  [
    'empty binding',
    (value: ReturnType<typeof reviewOperation>) => ({ ...value, reviewSourceMediaId: '' }),
  ],
])('refuses review %s', async (_label, change) => {
  const text = JSON.stringify(change(reviewOperation(true)));
  await expect(parseSyncOperationText(text)).rejects.toThrow();
});

it('keeps identical logical bytes under different checked physical file and manifest keys', async () => {
  const text = JSON.stringify(operation());
  const first = await createSyncAttempt(text, id1);
  const second = await createSyncAttempt(text, id2);
  expect(first.recordKey).not.toBe(second.recordKey);
  expect(first.objects[0]?.remoteKey).not.toBe(second.objects[0]?.remoteKey);
  expect(first.objects[0]?.remoteKey).toContain('original 100%.png');
  for (const attempt of [first, second]) {
    const parsed = await parseSyncAttemptText(attempt.recordText);
    expect(parsed.operation).toEqual(operation());
    expect(parsed.recordSha256).toBe(hashSyncText(attempt.recordText));
    expect(JSON.parse(attempt.recordText)['operationText']).toBe(text);
  }
});
it('supports a tombstone without files or a portable domain payload', async () => {
  const text = JSON.stringify(operation(true));
  expect(await parseSyncOperationText(text)).toEqual(operation(true));
  expect((await createSyncAttempt(text, id1)).objects).toEqual([]);
});
it.each([
  ['version', (value: ReturnType<typeof operation>) => ({ ...value, version: 2 })],
  [
    'unknown field',
    (value: ReturnType<typeof operation>) => ({ ...value, nativePath: '/private' }),
  ],
  [
    'self parent',
    (value: ReturnType<typeof operation>) => ({ ...value, parents: [value.operationId] }),
  ],
  [
    'duplicate parents',
    (value: ReturnType<typeof operation>) => ({ ...value, parents: ['parent', 'parent'] }),
  ],
  ['unsupported kind', (value: ReturnType<typeof operation>) => ({ ...value, kind: 'replace' })],
  ['missing object hash', (value: ReturnType<typeof operation>) => ({ ...value, objects: [] })],
  [
    'duplicate object hash',
    (value: ReturnType<typeof operation>) => ({
      ...value,
      objects: [value.objects[0], value.objects[0]],
    }),
  ],
  ['mismatched root', (value: ReturnType<typeof operation>) => ({ ...value, rootId: 'other' })],
  ['tombstone with files', (value: ReturnType<typeof operation>) => ({ ...value, kind: 'delete' })],
  [
    'media dependency',
    (value: ReturnType<typeof operation>) => ({
      ...value,
      dependencies: [{ mediaId: 'other', basis: ['a'] }],
    }),
  ],
])('refuses %s before remote use', async (_label, change) => {
  await expect(parseSyncOperationText(JSON.stringify(change(operation())))).rejects.toThrow();
});
it('refuses noncanonical, truncated and oversized logical records', async () => {
  for (const text of [JSON.stringify(operation(), null, 2), '{', ' '.repeat(4 * 1024 * 1024 + 1)]) {
    await expect(parseSyncOperationText(text)).rejects.toThrow();
  }
});
it('refuses physical mapping substitution and altered logical bytes', async () => {
  const first = await createSyncAttempt(JSON.stringify(operation()), id1);
  const value = JSON.parse(first.recordText);
  for (const changed of [
    { ...value, objects: [{ objectId: 'sync-object-000001', remoteKey: 'Files/other.png' }] },
    { ...value, operationText: value.operationText + ' ' },
    { ...value, extra: true },
  ]) {
    await expect(parseSyncAttemptText(JSON.stringify(changed))).rejects.toThrow();
  }
});

it('round-trips canonical reused mappings across revisions and different logical object IDs', async () => {
  const first = await createSyncAttempt(JSON.stringify(operation()), id1);
  const revised = operation();
  revised.operationId = 'next';
  revised.parents = ['operation'];
  if (!revised.envelope) throw new Error('Missing envelope.');
  revised.envelope.objects[0]!.objectId = 'different-logical-object';
  revised.envelope.objects[0]!.path = '_sniptale/assets/different-logical-object/original 100%.png';
  if (!isRecord(revised.envelope.metadata)) throw new Error('Missing media metadata.');
  revised.envelope.metadata = {
    ...revised.envelope.metadata,
    originalObjectId: 'different-logical-object',
  };
  revised.objects[0]!.objectId = 'different-logical-object';
  const reused = await createSyncAttempt(JSON.stringify(revised), id2, [
    { objectId: 'different-logical-object', remoteKey: first.objects[0]!.remoteKey },
  ]);
  const parsed = await parseSyncAttemptText(reused.recordText);
  expect(parsed.objects[0]?.remoteKey).toBe(first.objects[0]?.remoteKey);
  expect(parsed.recordKey).not.toBe(first.recordKey);
  expect(parsed.operation).toEqual(revised);
});
it.each([
  ['foreign space', (key: string) => key.replace(hashSyncText('space'), hashSyncText('foreign'))],
  ['unknown namespace', (key: string) => key.replace('Files/', 'Originals/')],
  ['invalid UUID', (key: string) => key.replace(id1, 'not-uuid')],
  ['traversal object', (key: string) => key.replace('/sync-object-000001/', '/../')],
  ['dot object', (key: string) => key.replace('/sync-object-000001/', '/./')],
  ['encoded object', (key: string) => key.replace('/sync-object-000001/', '/%2e%2e/')],
  ['unsafe object', (key: string) => key.replace('/sync-object-000001/', '/bad:object/')],
  ['control object', (key: string) => key.replace('/sync-object-000001/', '/bad\u0000object/')],
  ['wrong filename', (key: string) => key.replace('original 100%.png', 'other.png')],
  [
    'extra segment',
    (key: string) => key.replace('/sync-object-000001/', '/extra/sync-object-000001/'),
  ],
  ['oversized key', (key: string) => key.replace('/sync-object-000001/', `/${'x'.repeat(2048)}/`)],
])('rejects %s retained physical mappings in construction and parsing', async (_label, change) => {
  const first = await createSyncAttempt(JSON.stringify(operation()), id1);
  const objects = [{ ...first.objects[0]!, remoteKey: change(first.objects[0]!.remoteKey) }];
  await expect(createSyncAttempt(JSON.stringify(operation()), id2, objects)).rejects.toThrow();
  const value = JSON.parse(first.recordText);
  await expect(parseSyncAttemptText(JSON.stringify({ ...value, objects }))).rejects.toThrow();
});

it.each(['media', 'video-project', 'video-review'] as const)(
  'retains the ordinary %s logical object bound',
  async (rootKind) => {
    const objects = Array.from({ length: 65 }, (_, index) => ({
      objectId: `object-${index}`,
      sha256: 'a'.repeat(64),
    }));
    await expect(
      parseSyncOperationText(JSON.stringify({ ...operation(), rootKind, objects }))
    ).rejects.toThrow();
  }
);

it('refuses surplus physical mappings for an ordinary root', async () => {
  const attempt = await createSyncAttempt(JSON.stringify(operation()), id1);
  const physical: unknown = JSON.parse(attempt.recordText);
  if (!isRecord(physical)) throw new Error('Invalid physical fixture.');
  const objects = Array.from({ length: 65 }, (_, index) => ({
    objectId: `object-${index}`,
    remoteKey: attempt.objects[0]!.remoteKey,
  }));
  await expect(parseSyncAttemptText(JSON.stringify({ ...physical, objects }))).rejects.toThrow();
});

function cursorOperation() {
  const base = operation();
  const descriptor = {
    format: 'cursor-trajectory-v1',
    formatVersion: 1,
    algorithm: 'sed-window-v1',
    encoding: 'json-ascii-int-v1',
    trajectoryId: 'a'.repeat(32),
    state: 'complete',
    finalized: true,
    totalBlocks: 1,
    totalRecords: 3,
    totalSamples: 1,
    totalBytes: 512,
    streamSha256: 'b'.repeat(64),
  };
  const envelope = parseRootEnvelope({
    descriptor: {
      rootKind: 'media',
      mediaSubtype: 'library-item',
      rootId: 'recording:source',
      metadataPath: 'Metadata/sync-root.json',
      objectCount: 2,
      totalBytes: 519,
    },
    metadata: {
      entry: createMediaLibraryEntry({
        id: 'recording:source',
        source: { kind: 'recording', recordingId: 'source' },
        kind: 'recording',
        filename: 'source.webm',
        originalFilename: 'source.webm',
        mimeType: 'video/webm',
        size: 3,
      }),
      originalObjectId: 'video',
      recording: {
        entry: {
          id: 'source',
          createdAt: 1,
          filename: 'source.webm',
          mimeType: 'video/webm',
          size: 3,
        },
        telemetry: {
          recordingId: 'source',
          createdAt: 1,
          updatedAt: 1,
          captureMode: null,
          viewport: null,
          cursorTrack: null,
          actionEvents: [],
          signals: [],
          cursorTrajectory: descriptor,
        },
        cursorAttachment: {
          recordingId: 'source',
          sourceRecordingId: 'canonical',
          width: 160,
          height: 90,
          descriptor,
          objectId: 'cursor',
        },
      },
    },
    objects: [
      {
        objectId: 'video',
        filename: 'source.webm',
        path: '_sniptale/assets/video/source.webm',
        mimeType: 'video/webm',
        size: 3,
      },
      {
        objectId: 'cursor',
        filename: 'cursor.bin',
        path: '_sniptale/assets/cursor/cursor.bin',
        mimeType: 'application/octet-stream',
        size: 516,
      },
    ],
  });
  return {
    ...base,
    version: 2,
    rootId: envelope.descriptor.rootId,
    envelope,
    objects: [
      { objectId: 'video', sha256: 'a'.repeat(64) },
      { objectId: 'cursor', sha256: descriptor.streamSha256 },
    ],
  };
}

function historyOperation(masked = false, pixel = false, required?: 8) {
  const original = operation();
  const envelope = original.envelope!;
  const metadata = parsePortableMediaMetadata(envelope.metadata);
  const document = createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'source');
  const objects = [
    ...envelope.objects,
    object('document', 'source.png'),
    { ...object('snapshot', 'history.json'), mimeType: 'application/json' },
  ];
  return {
    ...original,
    version: 3,
    envelope: parseRootEnvelope({
      descriptor: { ...envelope.descriptor, objectCount: 3, totalBytes: 9 },
      metadata: {
        ...metadata,
        entry: { ...metadata.entry, workspaceRevision: 1 },
        workspace: {
          aggregateId: original.rootId,
          revision: 1,
          createdAt: 1,
          updatedAt: 1,
          sourceTitle: null,
          sourceUrl: null,
          document: encodePortableEditorDocument({
            document: masked ? withDisabledLayerMask(document, pixel) : document,
            objectsByAssetId: new Map([['source', 'document']]),
          }),
          history: {
            version: 1,
            ...(required ? { requiresDocumentVersion: required } : {}),
            epoch: 'legacy',
            cursor: 0,
            snapshots: [{ objectId: 'snapshot' }],
            values: [],
            actions: [null],
          },
        },
      },
      objects,
    }),
    objects: objects.map(({ objectId }) => ({ objectId, sha256: 'a'.repeat(64) })),
  };
}

it.each([
  { version: 1, build: operation },
  { version: 2, build: cursorOperation },
  { version: 3, build: historyOperation },
  { version: 4, build: claimOperation },
])(
  'reads legacy logical v$version without changing physical v1 bytes or file keys',
  async ({ version, build }) => {
    const value = build();
    const operationText = JSON.stringify(value);
    const objects = value.envelope!.objects.map(({ objectId, filename }) => ({
      objectId,
      remoteKey: `Files/${hashSyncText(value.spaceId)}/${id2}/${objectId}/${filename}`,
    }));
    const recordText = JSON.stringify({
      format: 'sniptale-sync-attempt',
      version: 1,
      attemptId: id1,
      operationText,
      operationSha256: hashSyncText(operationText),
      objects,
    });
    const result = await parseSyncAttemptText(recordText);
    expect(result.operation.version).toBe(version);
    expect(JSON.stringify(result.operation)).toBe(operationText);
    expect(result.objects).toEqual(objects);
    expect(result.recordText).toBe(recordText);
    expect(result.recordKey).toBe(
      `.sniptale/${hashSyncText(value.spaceId)}/records/${id1}-${hashSyncText(recordText)}.json`
    );
  }
);

it('distinguishes future wire versions before exact field checks without echoing input', async () => {
  const operationText = JSON.stringify({ ...operation(), version: 6, extra: 'private label' });
  const record = {
    format: 'sniptale-sync-attempt',
    version: 1,
    attemptId: id1,
    operationText,
    operationSha256: hashSyncText(operationText),
    objects: [],
  };
  await expect(parseSyncOperationText(operationText)).rejects.toBeInstanceOf(
    UnsupportedSyncVersionError
  );
  await expect(parseSyncAttemptText(JSON.stringify(record))).rejects.toBeInstanceOf(
    UnsupportedSyncVersionError
  );
  const physical = JSON.stringify({ ...record, version: 2, extra: 'private label' });
  await expect(parseSyncAttemptText(physical)).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  await expect(parseSyncAttemptText(physical)).rejects.toThrow(/^Unsupported sync version\.$/u);
  await expect(
    parseSyncAttemptText(JSON.stringify({ ...record, operationSha256: hashSyncText('other') }))
  ).rejects.toThrow('Invalid sync record.');
  await expect(
    parseSyncOperationText(JSON.stringify({ ...operation(), format: 'other', version: 6 }))
  ).rejects.toThrow('Invalid sync record.');
  await expect(
    parseSyncAttemptText(JSON.stringify({ ...record, format: 'other', version: 2 }))
  ).rejects.toThrow('Invalid sync record.');
});

it.each([0, -1, 6.5, '6', null, Number.MAX_SAFE_INTEGER + 1])(
  'keeps malformed version %j in the invalid-record path',
  async (version) => {
    const value = { ...operation(), version };
    await expect(parseSyncOperationText(JSON.stringify(value))).rejects.toThrow(
      'Invalid sync record.'
    );
    await expect(
      parseSyncAttemptText(JSON.stringify({ format: 'sniptale-sync-attempt', version }))
    ).rejects.toThrow('Invalid sync record.');
  }
);

it('requires logical version 2 for typed history roots while retaining physical version 1', async () => {
  const value = cursorOperation();
  expect(await parseSyncOperationText(JSON.stringify(value))).toEqual(value);
  const physical = await createSyncAttempt(JSON.stringify(value), id1);
  const received = await parseSyncAttemptText(physical.recordText);
  expect(received.operation.version).toBe(2);
  expect(JSON.parse(physical.recordText).version).toBe(1);
  await expect(parseSyncOperationText(JSON.stringify({ ...value, version: 1 }))).rejects.toThrow();
  await expect(parseSyncOperationText(JSON.stringify({ ...value, version: 3 }))).rejects.toThrow();
  await expect(
    parseSyncOperationText(JSON.stringify({ ...operation(), version: 2 }))
  ).rejects.toThrow();
  await expect(
    parseSyncOperationText(JSON.stringify({ ...operation(true), version: 2 }))
  ).rejects.toThrow();
});

it('refuses a physical hash that contradicts the cursor stream descriptor before admission', async () => {
  const value = cursorOperation();
  value.objects[1]!.sha256 = 'c'.repeat(64);
  await expect(parseSyncOperationText(JSON.stringify(value))).rejects.toThrow();
});

it('refuses missing, undeclared, misbound or incorrectly sized recording objects', async () => {
  const source = recordingSource();
  const base = {
    ...operation(),
    version: 2,
    rootId: source.root.rootId,
    envelope: source.envelope,
    objects: source.objects,
  };
  const [video, cursor, events] = base.envelope.objects;
  if (!video || !cursor || !events) throw new Error('Missing recording objects.');
  const invalid = (
    objects: typeof base.envelope.objects,
    metadata: unknown = base.envelope.metadata
  ) => {
    const envelope = parseRootEnvelope({
      descriptor: {
        ...base.envelope.descriptor,
        objectCount: objects.length,
        totalBytes: objects.reduce((total, item) => total + item.size, 0),
      },
      metadata,
      objects,
    });
    const hashes = objects.map(({ objectId }) => ({
      objectId,
      sha256:
        base.objects.find((item) => item.objectId === objectId)?.sha256 ?? hashSyncText('new'),
    }));
    return parseSyncOperationText(JSON.stringify({ ...base, envelope, objects: hashes }));
  };
  expect(await parseSyncOperationText(JSON.stringify(base))).toEqual(base);
  await expect(invalid([video, cursor])).rejects.toThrow('typed resource is missing');
  await expect(invalid([video, cursor, events, object('extra', 'extra.png')])).rejects.toThrow(
    'inventory contains unused objects'
  );
  await expect(invalid([video, { ...cursor, size: cursor.size - 4 }, events])).rejects.toThrow(
    'typed resource size or MIME'
  );
  await expect(invalid([video, cursor, { ...events, mimeType: 'video/webm' }])).rejects.toThrow(
    'typed resource size or MIME'
  );
  const metadata = parsePortableMediaMetadata(structuredClone(base.envelope.metadata));
  metadata.recording!.cursorAttachment!.recordingId = 'other';
  await expect(invalid(base.envelope.objects, metadata)).rejects.toThrow('recording association');
  const objects = base.objects.map((item) =>
    item.objectId === events.objectId ? { ...item, sha256: hashSyncText('other') } : item
  );
  await expect(parseSyncOperationText(JSON.stringify({ ...base, objects }))).rejects.toThrow(
    'Invalid sync record'
  );
});

it('requires v2 and the original stream hash for an events-only recording', async () => {
  const base = cursorOperation();
  const metadata = parsePortableMediaMetadata(base.envelope.metadata);
  if (!metadata.recording?.telemetry) throw new Error('Missing recording fixture.');
  delete metadata.recording.cursorAttachment;
  delete metadata.recording.telemetry.cursorTrajectory;
  const descriptor = {
    format: 'recording-events-v1' as const,
    formatVersion: 1 as const,
    algorithm: 'lossless-v1' as const,
    encoding: 'json-utf8-v1' as const,
    eventStreamId: 'd'.repeat(32),
    state: 'incomplete' as const,
    finalized: true,
    totalBlocks: 1,
    totalRecords: 3,
    totalBytes: 512,
    streamSha256: 'e'.repeat(64),
  };
  metadata.recording.telemetry.recordingEvents = descriptor;
  metadata.recording.eventsAttachment = {
    recordingId: metadata.recording.entry.id,
    sourceRecordingId: 'canonical',
    descriptor,
    objectId: 'cursor',
  };
  const value = {
    ...base,
    envelope: { ...base.envelope, metadata },
    objects: base.objects.map((object) =>
      object.objectId === 'cursor' ? { ...object, sha256: descriptor.streamSha256 } : object
    ),
  };
  expect(await parseSyncOperationText(JSON.stringify(value))).toEqual(value);
  await expect(parseSyncOperationText(JSON.stringify({ ...value, version: 1 }))).rejects.toThrow();
  await expect(
    parseSyncOperationText(JSON.stringify({ ...value, objects: base.objects }))
  ).rejects.toThrow();
});

it('round trips linked ramps as operation 6 with unchanged physical attempt version', async () => {
  for (const version of [6, 7] as const) {
    const { operation } = reviewFormatFixture(version);
    const input = reviewAttemptFixture(operation);
    expect(syncOperationVersionForRoot(operation.envelope, 'video-review')).toBe(6);
    expect(() => syncOperationVersionForRoot(operation.envelope, 'media')).toThrow(
      UnsupportedSyncVersionError
    );
    const attempt = await createSyncAttempt(input.operationText, input.attemptId);
    expect(attempt.recordText).toBe(input.recordText);
    const parsed = await parseSyncAttemptText(attempt.recordText);
    expect(parsed.operation).toEqual(operation);
    expect(parsed.recordKey).toBe(input.recordKey);
    expect(parsed.operationSha256).toBe(hashSyncText(input.operationText));
    expect(input.operationText).not.toContain('native-one');
    expect(input.operationText).not.toContain('first-generation');
    const parse = (change: object) =>
      parseSyncOperationText(JSON.stringify({ ...operation, ...change }), readSpeedRamps);
    await expect(parse({ kind: 'restore' })).resolves.toMatchObject({
      kind: 'restore',
      version: 6,
    });
    for (const change of [
      { version: 1 },
      { version: 4 },
      { version: 5 },
      { kind: 'delete' },
      { objects: [] },
      { dependencies: [] },
      { rootId: 'foreign' },
      { reader: 'readSpeedRamps' },
    ])
      await expect(parse(change)).rejects.toThrow();
    const damaged = JSON.parse(input.recordText);
    damaged.objects[0].remoteKey = 'Files/another-space/file';
    await expect(parseSyncAttemptText(JSON.stringify(damaged), readSpeedRamps)).rejects.toThrow();
  }
});

it('distinguishes masks, ramps and legacy deletion in a mixed catalog before decoding future data', async () => {
  const { records, operation: review } = await mixedReviewCatalog();
  const masked = {
    ...historyOperation(true),
    version: 6,
    operationId: 'masked',
    parents: ['media-op'],
  };
  const pixel = {
    ...historyOperation(true, true),
    version: 7,
    operationId: 'pixel',
    parents: [masked.operationId],
  };
  const filter = {
    ...historyOperation(false, false, 8),
    version: 8,
    operationId: 'filtered',
    parents: [pixel.operationId],
  };
  for (const [head, wrong] of [
    [filter, 7],
    [pixel, 6],
    [masked, 7],
  ] as const) {
    await expect(
      parseSyncOperationText(JSON.stringify({ ...head, version: wrong }), readSpeedRamps)
    ).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  }
  const deletion = { ...operation(true), operationId: 'removed', parents: [filter.operationId] };
  const attempts = [
    ...records,
    await createSyncAttempt(JSON.stringify(masked), '00000000-0000-0000-0000-000000000046'),
    await createSyncAttempt(JSON.stringify(pixel), '00000000-0000-0000-0000-000000000048'),
    await createSyncAttempt(JSON.stringify(filter), '00000000-0000-0000-0000-000000000049'),
    await createSyncAttempt(JSON.stringify(deletion), '00000000-0000-0000-0000-000000000047'),
  ];
  const files = new Map(attempts.map((row) => [row.recordKey, new Blob([row.recordText])]));
  let writes = 0;
  const remote: SyncRemoteStore = {
    list: async () => ({
      objects: [...files].map(([key, body]) => ({ key, size: body.size })),
      prefixes: [],
      nextCursor: null,
    }),
    read: async (key) => {
      const file = files.get(key);
      if (!file) throw new Error('Unexpected original read');
      return file.stream();
    },
    stat: async () => {
      throw new Error('Unexpected object lookup');
    },
    write: async () => {
      writes++;
      throw new Error('Unexpected catalog update');
    },
  };
  const signal = new AbortController().signal;
  const future = reviewAttemptFixture({ ...review, version: 9 });
  files.set(future.recordKey, new Blob([future.recordText]));
  await expect(scanSyncCatalog(remote, 'space', signal)).rejects.toMatchObject({
    code: 'unsupported-format',
  });
  files.delete(future.recordKey);
  const catalog = await scanSyncCatalog(remote, 'space', signal);
  expect(catalog.invalid).toEqual([]);
  expect(catalog.operations.size).toBe(attempts.length);
  expect(catalog.operations.get(review.operationId)?.operationText).toBe(JSON.stringify(review));
  expect(catalog.operations.get(filter.operationId)?.operationText).toBe(JSON.stringify(filter));
  expect(catalog.operations.get(pixel.operationId)?.operationText).toBe(JSON.stringify(pixel));
  expect(catalog.operations.get(masked.operationId)?.operationText).toBe(JSON.stringify(masked));
  expect(catalog.operations.get(deletion.operationId)?.operationText).toBe(
    JSON.stringify(deletion)
  );
  expect(catalog.roots.get(syncCatalogRootKey('media', masked.rootId))).toMatchObject({
    heads: [deletion.operationId],
    blocked: false,
  });
  // A damaged legacy row with a matching key must not hide the rest of the catalog.
  const legacy = historyOperation();
  const attempt = await createSyncAttempt(JSON.stringify(legacy), id1);
  const operationText = JSON.stringify(legacy, (key, value: unknown) =>
    key === 'document' && value && typeof value === 'object' ? { ...value, version: 7.5 } : value
  );
  const recordText = JSON.stringify({
    ...JSON.parse(attempt.recordText),
    operationText,
    operationSha256: hashSyncText(operationText),
  });
  const key = attempt.recordKey.replace(hashSyncText(attempt.recordText), hashSyncText(recordText));
  files.set(key, new Blob([recordText]));
  const recovered = await scanSyncCatalog(remote, 'space', signal, { reader: readSpeedRamps });
  expect(recovered.invalid).toEqual([{ key, code: 'invalid-manifest' }]);
  expect(recovered.operations).toEqual(catalog.operations);
  expect(writes).toBe(0);
});

it('requires level eight even when only undo retains the filter mask', async () => {
  const value = { ...historyOperation(false, false, 8), version: 8 };
  await expect(
    parseSyncOperationText(JSON.stringify({ ...value, version: 7 }))
  ).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  await expect(parseSyncOperationText(JSON.stringify(value))).resolves.toMatchObject({
    version: 8,
  });
  expect(syncOperationVersionForRoot(value.envelope)).toBe(8);
});

it('rejects a future mask format before parsing and fully validates a known mask envelope', async () => {
  const original = operation();
  const attempt = (version: number) =>
    JSON.stringify({
      ...original,
      version: 6,
      envelope: { ...original.envelope, metadata: { workspace: { document: { version } } } },
    });
  await expect(parseSyncOperationText(attempt(8))).rejects.toBeInstanceOf(
    UnsupportedSyncVersionError
  );
  await expect(parseSyncOperationText(attempt(7))).rejects.toThrow();
  await expect(
    parseSyncOperationText(JSON.stringify({ ...original, version: 6 }))
  ).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  expect(syncOperationVersionForRoot(null, 'image-project')).toBe(4);
  expect(syncOperationVersionForRoot(null, 'scenario-project')).toBe(1);
});

it('blocks unknown document kinds and ambiguous owners before decoding their payloads', async () => {
  const { operation: root } = reviewFormatFixture();
  const valid = reviewAttemptFixture(root);
  const mixed = JSON.parse(valid.operationText);
  mixed.envelope.metadata.workspace = { document: { version: 7 } };
  await expect(createSyncAttempt(JSON.stringify(mixed), id1)).rejects.toBeInstanceOf(
    UnsupportedSyncVersionError
  );
  expect(() => syncOperationVersionForRoot(mixed.envelope, 'video-review')).toThrow(
    UnsupportedSyncVersionError
  );
  const parse = (value: unknown) => parseSyncOperationText(JSON.stringify(value), readSpeedRamps);
  const deletion = operation(true);
  await expect(parse(deletion)).resolves.toEqual(deletion);
  await expect(
    parse({ ...deletion, rootKind: 'image-project', version: 4 })
  ).resolves.toMatchObject({ version: 4 });
  await expect(parse({ ...deletion, version: 6 })).rejects.toThrow();
  for (const [rootKind, metadata] of [
    ['media', { workspace: { document: { version: 7, invalid: true } } }],
    ['image-project', { workspace: { history: { requiresDocumentVersion: 6, rows: null } } }],
    [
      'scenario-project',
      { stepDocuments: [{ document: { version: 1 } }, { document: { version: 7 } }] },
    ],
    ['video-review', { videoReview: { workspace: { formatVersion: 8 } } }],
    ['media', {}],
  ] as const) {
    const descriptor = rootKind === 'scenario-project' ? { rootKind } : root.envelope.descriptor;
    const value = {
      ...root,
      rootKind,
      envelope: { ...root.envelope, descriptor, metadata, objects: null },
    };
    await expect(parse(value)).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  }
  for (const version of [7, 8])
    await expect(parse({ ...root, version })).rejects.toBeInstanceOf(UnsupportedSyncVersionError);
  const bad = JSON.parse(valid.operationText);
  bad.envelope.metadata.videoReview.workspace.history = null;
  await expect(createSyncAttempt(JSON.stringify(bad), id1)).rejects.toThrow(
    'Portable video review'
  );
  await expect(parse(bad)).rejects.toThrow('Portable video review');
});
