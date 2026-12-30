import { legacyImageProjectId } from '../../../../composition/persistence/media-library/legacy-projects';
import { captureRootKey } from '../../../../composition/persistence/sync-capture/contracts';
import { parseSyncCaptureRecord } from '../../../../composition/persistence/sync-capture/guards';
import { deleteImageWorkspaceProject } from '../../../../composition/persistence/image-aggregates/mutations';
import { beforeEach, expect, it, vi } from 'vitest';
import { createLibraryLifecycle } from '../../../../composition/persistence/library-lifecycle/contracts';
import { createPersistedEditorDocumentFixture } from '../../../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../../../editor/document/page-session/document.test-support';
import { createMediaLibraryEntry } from '../../../../composition/persistence/projects/index.test-support';
import {
  sequenceBackupWorkspace,
  snapshotDatabase,
  workspace as quickEdit,
} from '../../../../composition/persistence/review-workspaces/backup-restore.test-support';
import { readVideoReviewForBackup } from '../../../../composition/persistence/review-workspaces/backup-restore';
import { encodePortableReviewAssetRefs } from '../../../../composition/persistence/review-workspaces/asset-refs';
import {
  buildProjectAssetMediaEntry,
  buildRecordingMediaEntry,
} from '../../../../composition/persistence/media-library/entry-mapping';
import { readSpeedRamps } from '../../../../features/video/review/speed-ramp-storage';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../../features/video/review/document';
import { hasLinkedEditorClaims } from './linked-project';
import {
  rowReferenceKey,
  UNKNOWN_HISTORY_REFERENCES,
} from '../../../../composition/persistence/infrastructure/indexed-db/row-index-contract';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ArchiveRootPublisher } from '../restore';
import { encodePortableEditorDocument } from '../root-codecs/editor-document';
import {
  journal,
  logicalReviewValues,
  portableJson,
  reviewFixture,
  session,
} from './media.review-assets.test-support';

const mocks = vi.hoisted(() => ({
  initDb: vi.fn(),
  mutate: vi.fn(),
  readFile: vi.fn(),
  checkpoint: vi.fn(),
  finishDeletion: vi.fn(),
}));

vi.mock('../../../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: mocks.initDb,
}));
vi.mock('../../../../composition/persistence/infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.mutate,
}));
vi.mock('../../../../composition/persistence/assets', async (original) => ({
  ...(await original<typeof import('../../../../composition/persistence/assets')>()),
  readAssetFile: mocks.readFile,
  appendCommittedArchiveRootInTransaction: mocks.checkpoint,
  completePhysicalDeleteOperation: mocks.finishDeletion,
}));

import { mediaLibraryRootPublisher } from './media';

function fixture(bytes = 'image', archiveId = 'archive-project') {
  const { blob: _blob, ...entry } = createMediaLibraryEntry({
    id: archiveId,
    filename: 'original.png',
    kind: 'screenshot',
    mimeType: 'image/png',
    size: 5,
    source: { kind: 'screenshot' },
    lifecycle: createLibraryLifecycle('library', 1),
  });
  const original = {
    ...entry,
    id: 'local-original',
    savedIndependently: false,
    blob: new Blob([bytes], { type: 'image/png' }),
  };
  const identity = {
    version: 1,
    aggregateId: original.id,
    generation: 'first-source-lifetime',
    retired: false,
  };
  const tables = new Map<string, Map<string, unknown>>([
    ['media_library', new Map([[original.id, original]])],
    ['image_workspace_identities', new Map([[original.id, identity]])],
  ]);
  const writes = vi.fn();
  const objectStore = (name: string) => {
    const records = tables.get(name) ?? new Map<string, unknown>();
    tables.set(name, records);
    const put = async (value: {
      key?: string;
      id?: string;
      aggregateId?: string;
      assetId?: string;
      ordinal?: number;
    }) => {
      writes(name, value);
      const key =
        value.ordinal === undefined
          ? (value.key ?? value.id ?? value.aggregateId ?? value.assetId ?? '')
          : JSON.stringify([value.aggregateId, value.ordinal]);
      records.set(key, value);
    };
    return {
      get: async (id: string) => records.get(id),
      getAll: async () => [...records.values()],
      add: put,
      put,
      delete: async (id: string) => records.delete(id),
      index: () => ({
        getAll: async (key: string) =>
          [...records.values()].filter(
            (row) =>
              isRecord(row) &&
              typeof row['sourceMediaId'] === 'string' &&
              rowReferenceKey('media', row['sourceMediaId']) === key
          ),
        getAllKeys: async () => [],
        count: async () => 0,
      }),
    };
  };
  const transaction = (names: string[]) => ({
    objectStore(name: string) {
      if (!names.includes(name))
        throw new DOMException(`Store ${name} is outside the transaction.`, 'NotFoundError');
      return objectStore(name);
    },
    done: Promise.resolve(),
    abort: vi.fn(),
  });
  const db = { transaction, get: (name: string, id: string) => objectStore(name).get(id) };
  mocks.initDb.mockResolvedValue(db);
  mocks.mutate.mockImplementation(async (effect) => effect(db));
  mocks.readFile.mockResolvedValue(new File(['image'], 'original.png', { type: 'image/png' }));
  const document = encodePortableEditorDocument({
    document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'source'),
    objectsByAssetId: new Map([['source', 'workspace']]),
  });
  const staged = ['original', 'workspace'].map((objectId) => ({
    objectId,
    ref: {
      assetId: `staged-${objectId}`,
      createdAt: 1,
      location: { kind: 'opfs' as const, objectKey: `objects/staged-${objectId}` },
      mimeType: 'image/png',
      sha256: null,
      size: 5,
    },
  }));
  const publication: Parameters<ArchiveRootPublisher['publish']>[0] = {
    envelope: {
      descriptor: {
        mediaSubtype: 'library-item',
        metadataPath: '_sniptale/metadata/media/archive-project.json',
        objectCount: staged.length,
        rootId: entry.id,
        rootKind: 'media',
        totalBytes: 10,
      },
      metadata: portableJson({
        entry,
        linkedSourceMediaId: 'archive-original',
        originalObjectId: 'original',
        workspace: {
          aggregateId: entry.id,
          document,
          createdAt: 1,
          updatedAt: 2,
          revision: 1,
          sourceTitle: null,
          sourceUrl: null,
        },
      }),
      objects: [],
    },
    journal,
    staged,
    session: {
      ...session('skip'),
      rootIdMap: { 'media:library-item:archive-original': original.id },
    },
  };
  const publish = () => mediaLibraryRootPublisher.publish(publication);
  const replaceOriginal = (savedIndependently?: boolean) =>
    mediaLibraryRootPublisher.publish({
      ...publication,
      envelope: {
        ...publication.envelope,
        descriptor: { ...publication.envelope.descriptor, rootId: original.id },
        metadata: portableJson({
          entry: { ...entry, id: original.id },
          originalObjectId: 'original',
          ...(savedIndependently === undefined ? {} : { savedIndependently }),
        }),
      },
      staged: staged.slice(0, 1),
      session: { ...publication.session, strategy: 'replace' },
    });
  return { db, writes, original, identity, tables, publication, publish, replaceOriginal };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.finishDeletion.mockResolvedValue(undefined);
});

function legacyImageArchive(archiveId?: string) {
  const { publication, tables } = fixture('image', archiveId);
  const { linkedSourceMediaId: _source, ...metadata } = publication.envelope.metadata as Record<
    string,
    unknown
  >;
  const legacy = {
    ...publication,
    envelope: { ...publication.envelope, metadata: portableJson(metadata) },
  };
  return { legacy, tables };
}

it('keeps a combined Image root readable when its legacy ID cannot be linked', async () => {
  const id = 'a'.repeat(257);
  const { legacy, tables } = legacyImageArchive(id);
  expect(await mediaLibraryRootPublisher.publish(legacy)).toMatchObject({ imported: true });
  expect(tables.get('media_library')?.get(id)).toMatchObject({ id });
  expect(tables.get('image_workspaces')?.get(id)).toMatchObject({ aggregateId: id });
  expect(tables.get('image_workspaces')?.has(legacyImageProjectId(id))).toBe(false);
});

it('restores a combined Image root as one original and the stable legacy project', async () => {
  const { legacy, tables } = legacyImageArchive();
  const id = legacy.envelope.descriptor.rootId;
  const projectId = legacyImageProjectId(id);
  expect(await mediaLibraryRootPublisher.publish(legacy)).toMatchObject({ imported: true });
  expect(tables.get('media_library')?.get(id)).toMatchObject({
    id,
    imageContentState: 'original',
    workspaceRevision: 0,
  });
  expect(tables.get('media_library')?.has(projectId)).toBe(false);
  expect(tables.get('image_workspaces')?.get(projectId)).toMatchObject({
    aggregateId: projectId,
    sourceMediaId: id,
    document: { sourceImage: { assetId: 'staged-workspace' } },
  });
  expect(tables.get('image_workspaces')?.has(id)).toBe(false);
  expect(await mediaLibraryRootPublisher.publish(legacy)).toMatchObject({
    imported: false,
    conflicted: true,
  });
  expect(tables.get('image_workspaces')?.size).toBe(1);
});

it('restores a missing Image project over a skipped original without publishing another media row', async () => {
  const { publish, original, writes, tables } = fixture();
  const result = await publish();
  expect(result).toEqual({
    imported: true,
    conflicted: false,
    retainedAssetIds: ['staged-workspace'],
  });
  expect(writes).toHaveBeenCalledWith(
    'image_workspaces',
    expect.objectContaining({
      aggregateId: 'archive-project',
      sourceMediaId: original.id,
      lifecycle: { storageClass: 'library', updatedAt: 1, savedAt: 1 },
    })
  );
  expect(tables.get('media_library')).toEqual(new Map([[original.id, original]]));
  expect(mocks.checkpoint).toHaveBeenCalledWith(
    expect.anything(),
    'restore-1',
    expect.objectContaining({ imported: true, targetRootId: 'archive-project' })
  );
});

it('refuses an existing original with the same size and different bytes', async () => {
  const { publish, writes } = fixture('other');
  await expect(publish()).rejects.toThrow('original differs');
  expect(writes).not.toHaveBeenCalled();
  expect(mocks.checkpoint).not.toHaveBeenCalled();
});

it('duplicates a conflicting linked project with a new identity and the selected original', async () => {
  const { publish, publication, tables, original } = fixture();
  await publish();
  const result = await mediaLibraryRootPublisher.publish({
    ...publication,
    session: { ...publication.session, strategy: 'duplicate' },
  });
  expect(result.imported).toBe(true);
  expect(tables.get('media_library')?.size).toBe(1);
  const projects = tables.get('image_workspaces');
  expect(projects?.size).toBe(2);
  expect([...projects!.values()]).toEqual([
    expect.objectContaining({ aggregateId: 'archive-project', sourceMediaId: original.id }),
    expect.objectContaining({
      aggregateId: expect.not.stringMatching(/^archive-project$/),
      sourceMediaId: original.id,
    }),
  ]);
});

it('refuses publication when the original is recreated after the archived bytes are checked', async () => {
  const { db, publish, identity, writes, tables } = fixture();
  mocks.mutate.mockImplementationOnce(async (effect) => {
    tables.get('image_workspace_identities')?.set(identity.aggregateId, {
      ...identity,
      generation: 'replacement-source-lifetime',
    });
    return effect(db);
  });
  await expect(publish()).rejects.toThrow('original differs');
  expect(writes).not.toHaveBeenCalled();
  expect(mocks.checkpoint).not.toHaveBeenCalled();
});

it.each([true, false])(
  'preserves an Image source under Replace when it already has a linked project, equal bytes=%s',
  async (sameBytes) => {
    const { replaceOriginal, publish, original, tables, writes } = fixture();
    await publish();
    writes.mockClear();
    if (!sameBytes)
      mocks.readFile.mockResolvedValue(new File(['other'], 'original.png', { type: 'image/png' }));
    const restore = replaceOriginal();
    if (sameBytes)
      await expect(restore).resolves.toEqual({
        imported: false,
        conflicted: true,
        retainedAssetIds: [],
      });
    else await expect(restore).rejects.toThrow('original differs');
    expect(writes).not.toHaveBeenCalled();
    expect(tables.get('media_library')?.get(original.id)).toEqual(original);
    expect(tables.get('image_workspaces')?.get('archive-project')).toMatchObject({
      sourceMediaId: original.id,
    });
  }
);

it('refuses a source replacement if an Image project acquires it after preparation', async () => {
  const { db, publish, replaceOriginal, original, tables } = fixture();
  mocks.mutate.mockImplementationOnce(async (effect) => {
    const preparation = await effect(db);
    await publish();
    return preparation;
  });
  await expect(replaceOriginal()).rejects.toThrow('acquired another project');
  expect(mocks.checkpoint).toHaveBeenCalledTimes(1);
  expect(tables.get('media_library')?.get(original.id)).toEqual(original);
  expect(tables.get('image_workspaces')?.get('archive-project')).toMatchObject({
    sourceMediaId: original.id,
  });
});

function quickFixture() {
  const { original, publication, tables, writes } = fixture();
  const originalId = 'project-asset:local-video';
  const reviewId = 'project-asset:quick-project:archived';
  const child = {
    id: 'local-video',
    assetId: 'source-bytes',
    size: 6,
    mimeType: 'video/webm',
    createdAt: 1,
  };
  const { blob: _blob, savedIndependently: _claim, ...media } = original;
  const { sourceAssetId: _sourceAssetId, ...review } = quickEdit;
  const entry = {
    ...media,
    id: originalId,
    source: { kind: 'project-asset', projectAssetId: child.id },
    kind: 'video',
    duration: 2,
    size: 6,
    mimeType: 'video/webm',
    filename: 'video.webm',
    originalFilename: 'video.webm',
  };
  const pointer = {
    assetId: child.assetId,
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: 'objects/source-bytes' },
    mimeType: 'video/webm',
    sha256: null,
    size: 6,
  };
  tables.set('media_library', new Map([[originalId, entry]]));
  tables.set('project_assets', new Map([[child.id, child]]));
  tables.set('asset_refs', new Map([[pointer.assetId, pointer]]));
  mocks.readFile.mockResolvedValue(new File(['video!'], 'video.webm', { type: 'video/webm' }));
  const quickPublication: Parameters<ArchiveRootPublisher['publish']>[0] = {
    ...publication,
    envelope: {
      ...publication.envelope,
      descriptor: { ...publication.envelope.descriptor, rootId: reviewId },
      metadata: portableJson({
        entry: {
          ...entry,
          id: reviewId,
          source: { kind: 'project-asset', projectAssetId: 'local-video' },
        },
        projectAsset: {
          id: 'local-video',
          size: 6,
          mimeType: 'video/webm',
          createdAt: 1,
        },
        originalObjectId: 'original',
        linkedSourceMediaId: originalId,
        videoReview: {
          workspace: {
            ...review,
            aggregateId: reviewId,
            formatVersion: 3,
            project: {
              name: 'Independent video work',
              lifecycle: createLibraryLifecycle('library', 2),
            },
          },
          draft: null,
        },
      }),
    },
    staged: [
      {
        objectId: 'original',
        ref: {
          ...pointer,
          assetId: 'staged-video',
          location: { kind: 'opfs', objectKey: 'objects/staged-video' },
        },
      },
    ],
    session: {
      ...publication.session,
      rootIdMap: { [`media:library-item:${originalId}`]: originalId },
    },
  };
  return { quickPublication, originalId, reviewId, child, entry, pointer, tables, writes };
}

it('publishes the retained sequence only after all restored originals pass byte and identity checks', async () => {
  const { tables, publication, writes } = fixture();
  const native = sequenceBackupWorkspace(2);
  const remove = native.history[1]!;
  if (remove.target !== 'sequence') throw Error('Expected sequence');
  const before = native.baseline!.advancedContent;
  const after = {
    ...before,
    audio: {
      ...before.audio,
      original: {
        ...before.audio.original,
        volume: 0.31,
      },
    },
  };
  remove.content = { before, after };
  const review = await readVideoReviewForBackup({
    aggregateId: native.aggregateId,
    sourceAssetId: 'local-second',
    db: {
      ...snapshotDatabase(undefined, undefined),
      frozenReview: { workspace: native, draft: null },
    },
  });
  const lifecycle = createLibraryLifecycle('library', 1);
  const file = { mimeType: 'video/webm', createdAt: 1 };
  const a = {
    ...file,
    id: 'one',
    filename: 'one.webm',
    size: 6,
    lifecycle,
    recordingGroup: {
      groupId: 'capture-one',
      role: 'display' as const,
      order: 0,
      sourceLabel: null,
    },
  };
  const b = { ...file, id: 'two', size: 7 };
  const archivedA = buildRecordingMediaEntry({ ...a, assetId: 'original-local' });
  const archivedB = {
    ...buildProjectAssetMediaEntry({ ...b, assetId: 'local-second' }),
    lifecycle,
  };
  const localA = {
    ...a,
    id: 'copied-a',
    assetId: 'bytes-a',
    recordingGroup: { ...a.recordingGroup, groupId: 'restored-group' },
  };
  const localB = { ...b, id: 'copied-b', assetId: 'bytes-b' };
  const actualA = buildRecordingMediaEntry(localA);
  const actualB = { ...buildProjectAssetMediaEntry(localB), lifecycle };
  tables.set('recordings', new Map([[localA.id, localA]]));
  tables.set('project_assets', new Map([[localB.id, localB]]));
  tables.set(
    'media_library',
    new Map([
      [actualA.id, actualA],
      [actualB.id, actualB],
    ])
  );
  const pointer = (assetId: string, size: number) => ({
    ...file,
    assetId,
    size,
    sha256: null,
    location: { kind: 'opfs' as const, objectKey: 'objects/' + assetId },
  });
  tables.set(
    'asset_refs',
    new Map([
      [localA.assetId, pointer(localA.assetId, 6)],
      [localB.assetId, pointer(localB.assetId, 7)],
    ])
  );
  const metadata = {
    entry: { ...archivedB, id: native.aggregateId },
    linkedSourceMediaId: archivedB.id,
    originalObjectId: 'main',
    projectAsset: b,
    videoReview: encodePortableReviewAssetRefs(review),
    reviewSources: [
      {
        entry: archivedA,
        originalObjectId: 'retained',
        libraryMediaId: archivedA.id,
        recording: { entry: a },
      },
    ],
  };
  const rootIdMap = {
    ['media:library-item:' + archivedA.id]: actualA.id,
    ['media:library-item:' + archivedB.id]: actualB.id,
  };
  const request = {
    ...publication,
    envelope: {
      ...publication.envelope,
      descriptor: {
        ...publication.envelope.descriptor,
        rootId: native.aggregateId,
        totalBytes: 13,
      },
      metadata: portableJson(metadata),
    },
    session: { ...publication.session, rootIdMap },
    staged: [
      { objectId: 'main', ref: pointer('staged-b', 7) },
      { objectId: 'retained', ref: pointer('staged-a', 6) },
    ],
  };
  let substitution = true;
  mocks.readFile.mockImplementation(async (ref: { assetId: string; size: number }) => {
    const bytes =
      ref.size === 7 ? 'second!' : substitution && ref.assetId === 'staged-a' ? 'wrong!' : 'first!';
    return new File([bytes], 'file.webm', { type: file.mimeType });
  });
  await expect(
    mediaLibraryRootPublisher.publish({
      ...request,
      staged: request.staged.slice(0, 1),
    })
  ).rejects.toThrow();
  await expect(mediaLibraryRootPublisher.publish(request)).rejects.toThrow(
    'differs from the archive'
  );
  expect(writes).not.toHaveBeenCalled();
  expect(mocks.checkpoint).not.toHaveBeenCalled();
  substitution = false;
  await expect(mediaLibraryRootPublisher.publish(request)).resolves.toMatchObject({
    imported: true,
    retainedAssetIds: [],
  });
  expect(mocks.checkpoint).toHaveBeenCalledTimes(1);
  const [restored] = logicalReviewValues(tables);
  expect(restored).toMatchObject({
    aggregateId: native.aggregateId,
    sourceMediaId: actualB.id,
    sourceAssetId: localB.assetId,
    cursor: 2,
  });
  const undone = replayReviewHistory(restored!.history, 1, restored!.source, restored!.baseline);
  expect(undone.advancedContent).toEqual(before);
  expect(
    replayReviewHistory(restored!.history, 2, restored!.source, restored!.baseline).advancedContent
  ).toEqual(after);
  expect(undone.sequence?.sources).toMatchObject([
    {
      id: 'A',
      mediaId: actualA.id,
      assetId: localA.assetId,
      recording: { id: localA.id, groupId: 'restored-group' },
    },
    { id: 'B', mediaId: actualB.id, assetId: localB.assetId },
  ]);
});

it('keeps Quick Edit copies bound to the same native asset through Duplicate and source Replace', async () => {
  const { quickPublication, originalId, reviewId, child, entry, pointer, tables, writes } =
    quickFixture();
  const result = await mediaLibraryRootPublisher.publish(quickPublication);
  expect(result).toEqual({ imported: true, conflicted: false, retainedAssetIds: [] });
  expect(writes).toHaveBeenCalledWith(
    'video_workspaces',
    expect.objectContaining({
      aggregateId: reviewId,
      sourceMediaId: originalId,
      sourceAssetId: pointer.assetId,
      project: expect.objectContaining({ name: 'Independent video work' }),
    })
  );
  expect(tables.get('media_library')).toEqual(new Map([[originalId, entry]]));
  await mediaLibraryRootPublisher.publish({
    ...quickPublication,
    session: { ...quickPublication.session, strategy: 'duplicate' },
  });
  const ids = [...(tables.get('video_workspaces')?.keys() ?? [])];
  expect(ids).toEqual([reviewId, expect.stringMatching(/^project-asset:quick-project:/)]);
  expect(ids[1]).not.toBe(reviewId);

  const replace = await mediaLibraryRootPublisher.publish({
    ...quickPublication,
    envelope: {
      ...quickPublication.envelope,
      descriptor: { ...quickPublication.envelope.descriptor, rootId: originalId },
      metadata: portableJson({
        entry,
        projectAsset: { id: child.id, size: 6, mimeType: child.mimeType, createdAt: 1 },
        originalObjectId: 'original',
      }),
    },
    session: { ...quickPublication.session, strategy: 'replace' },
  });
  expect(replace).toEqual({ imported: false, conflicted: true, retainedAssetIds: [] });
  expect(tables.get('project_assets')?.get(child.id)).toEqual(child);
  expect(tables.get('asset_refs')?.get(pointer.assetId)).toEqual(pointer);
  expect(tables.get('video_workspaces')?.size).toBe(2);
});

it('replaces a Quick Edit project and releases its former private auxiliary after checking export inputs', async () => {
  const { quickPublication, originalId, reviewId, child, tables, writes } = quickFixture();
  const prior = {
    ...reviewFixture().workspace,
    aggregateId: reviewId,
    sourceMediaId: originalId,
    sourceAssetId: child.assetId,
  };
  tables.set('video_workspaces', new Map([[reviewId, prior]]));
  tables.get('project_assets')?.set('voice', {
    id: 'voice',
    assetId: 'private-voice-bytes',
    createdAt: 1,
    mimeType: 'audio/mpeg',
    size: 10,
  });
  const result = await mediaLibraryRootPublisher.publish({
    ...quickPublication,
    session: { ...quickPublication.session, strategy: 'replace' },
  });
  expect(result).toEqual({ imported: true, conflicted: true, retainedAssetIds: [] });
  expect(writes).toHaveBeenCalledWith(
    'video_workspaces',
    expect.objectContaining({
      aggregateId: reviewId,
      sourceAssetId: child.assetId,
      sourceMediaId: originalId,
    })
  );
  expect(tables.get('project_assets')?.has('voice')).toBe(false);
  expect(mocks.finishDeletion).toHaveBeenCalledWith(
    expect.objectContaining({
      assetIds: ['private-voice-bytes'],
    }),
    undefined
  );
});

function enableSync(tables: ReturnType<typeof fixture>['tables']) {
  const sync = new Map<string, unknown>();
  sync.set('profile', {
    kind: 'profile',
    version: 1,
    key: 'profile',
    spaceId: 'space',
    createdAt: 1,
    connectionGeneration: 1,
    enabled: true,
  });
  tables.set('sync_capture', sync);
  return sync;
}

it('captures a hidden ZIP replacement of an enrolled original before its project', async () => {
  const { tables, original, replaceOriginal, publish } = fixture();
  const sync = enableSync(tables);
  await expect(replaceOriginal(true)).resolves.toMatchObject({ imported: true });
  await expect(replaceOriginal(false)).resolves.toMatchObject({ imported: true });
  await expect(publish()).resolves.toMatchObject({ imported: true });
  const captures = [...sync.values()]
    .map(parseSyncCaptureRecord)
    .filter((item) => item?.kind === 'sync-operation' && item.phase === 'native');
  const replacement = captures.find((item) => item.rootKind === 'media' && item.generation === 2);
  expect(replacement?.change).toMatchObject({ kind: 'image', rows: { savedIndependently: false } });
  expect(captures.find((item) => item.rootKind === 'image-project')?.change).toMatchObject({
    mediaDependencies: [{ mediaId: original.id, generation: 2, basis: [replacement!.operationId] }],
  });
});

it.each([false, true])(
  'fences stale purges across linked ZIP Replace or recreation, tombstone=%s',
  async (tombstone) => {
    const { tables, publication, publish } = fixture();
    const sync = enableSync(tables);
    const rootId = publication.envelope.descriptor.rootId;
    const metadata = publication.envelope.metadata;
    if (!isRecord(metadata) || !isRecord(metadata['entry']))
      throw new Error('Expected image metadata.');
    metadata['entry']['lifecycle'] = {
      storageClass: 'library',
      savedAt: 1,
      updatedAt: 2,
      trashedAt: 2,
    };
    await expect(publish()).resolves.toMatchObject({ imported: true });
    const rootKey = captureRootKey('space', 'image-project', rootId);
    const stateKey = JSON.stringify(['root-state', rootKey]);
    const workspace = tables.get('image_workspaces')?.get(rootId);
    const state = parseSyncCaptureRecord(sync.get(stateKey));
    if (!isRecord(workspace) || state?.kind !== 'root-state')
      throw new Error('Expected a saved project.');
    const oldRevision = tombstone ? 7 : 1;
    if (tombstone) {
      const { nativeDigest: _digest, ...previous } = state;
      sync.set(stateKey, { ...previous, nativeRevision: oldRevision, deleted: true });
      tables.get('image_workspaces')?.delete(rootId);
    }
    await expect(
      mediaLibraryRootPublisher.publish({
        ...publication,
        session: { ...publication.session, strategy: 'replace' },
      })
    ).resolves.toMatchObject({ imported: true });
    expect(tables.get('image_workspaces')?.get(rootId)).toMatchObject({
      revision: oldRevision + 1,
      lifecycle: { trashedAt: 2, updatedAt: 2 },
    });
    await expect(deleteImageWorkspaceProject(rootId, oldRevision, 2)).rejects.toMatchObject({
      name: 'StaleImageWorkspaceError',
    });
    expect(tables.get('image_workspaces')?.has(rootId)).toBe(true);
  }
);

it('fences an offline Image project purge after the same ZIP is restored', async () => {
  const { tables, publication, publish } = fixture();
  const id = publication.envelope.descriptor.rootId;
  const metadata = publication.envelope.metadata;
  if (!isRecord(metadata) || !isRecord(metadata['entry']))
    throw new Error('Expected image metadata.');
  metadata['entry']['lifecycle'] = {
    storageClass: 'library',
    savedAt: 1,
    updatedAt: 2,
    trashedAt: 2,
  };
  await expect(publish()).resolves.toMatchObject({ imported: true });
  await deleteImageWorkspaceProject(id, 1, 2);
  expect(tables.get('image_workspaces')?.has(id)).toBe(false);
  await expect(publish()).resolves.toMatchObject({ imported: true });
  expect(tables.get('image_workspaces')?.get(id)).toMatchObject({
    revision: 2,
    lifecycle: { updatedAt: 2, trashedAt: 2 },
  });
  await expect(deleteImageWorkspaceProject(id, 1, 2)).rejects.toMatchObject({
    name: 'StaleImageWorkspaceError',
  });
  expect(tables.get('image_workspaces')?.has(id)).toBe(true);
});

it.each(['video_workspaces', 'video_workspace_history'])(
  'preserves a video when %s has unknown references',
  async (store) => {
    const entry = createMediaLibraryEntry({
      id: 'recording:B',
      kind: 'video',
      mimeType: 'video/webm',
    });
    let uncertain = false;
    const tx = {
      objectStore: (name: string) => ({
        get: vi.fn(),
        index: () => ({
          getAll: async (key: string) =>
            uncertain && store === name && key === UNKNOWN_HISTORY_REFERENCES
              ? [{ aggregateId: 'recording:A' }]
              : [],
        }),
      }),
    };
    expect(await hasLinkedEditorClaims(tx, entry)).toBe(false);
    uncertain = true;
    expect(await hasLinkedEditorClaims(tx, entry)).toBe(true);
  }
);

it('rechecks retained ramp originals before publication and preserves committed dependencies', async () => {
  const { quickPublication, originalId, reviewId, entry, tables, writes } = quickFixture();
  const metadata = quickPublication.envelope.metadata;
  if (
    !isRecord(metadata) ||
    !isRecord(metadata['videoReview']) ||
    !isRecord(metadata['videoReview']['workspace'])
  )
    throw new Error('Review fixture is incomplete.');
  const project = metadata['videoReview']['workspace'];
  project['formatVersion'] = 6;
  project['baseline'] = portableJson({
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: reviewAdvancedContentBaseline(quickEdit.advanced),
  });
  const before = structuredClone(entry);
  const key = JSON.stringify(['original', originalId]);
  let changed = false;
  mocks.readFile.mockImplementation(async () => {
    // Recreate the original with identical visible data after the byte read started.
    changed = true;
    tables.set(
      'video_review_identities',
      new Map([[key, { key, generation: 'another-original' }]])
    );
    return new File(['video!'], 'video.webm', { type: 'video/webm' });
  });
  await expect(mediaLibraryRootPublisher.publish(quickPublication)).rejects.toThrow();
  expect(changed).toBe(false);
  await expect(
    mediaLibraryRootPublisher.publish({ ...quickPublication, reviewReader: readSpeedRamps })
  ).rejects.toThrow('differs from the archive');
  expect(changed).toBe(true);
  expect(tables.get('media_library')?.get(originalId)).toEqual(before);
  expect(tables.get('video_workspaces')?.has(reviewId)).toBeFalsy();
  expect(mocks.checkpoint).not.toHaveBeenCalled();
  expect(writes).not.toHaveBeenCalled();
});
