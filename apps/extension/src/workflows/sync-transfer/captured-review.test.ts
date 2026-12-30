import {
  assetResidencyCopyId,
  type AssetResidencyCopy,
} from '../../composition/persistence/assets/residency-records';
import { hashSyncText } from './wire-record';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  createArchivePathAllocator,
  sanitizeArchivePathSegment,
} from '../../composition/archive-transfer';
import type { AssetRef } from '../../composition/persistence/assets';
import {
  buildProjectAssetMediaEntry,
  buildProjectExportMediaEntry,
} from '../../composition/persistence/media-library/entry-mapping';
import {
  createProjectAssetEntry,
  createProjectExportEntry,
} from '../../composition/persistence/projects/index.test-support';
import { workspace as reviewWorkspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { parseVideoWorkspace } from '../../composition/persistence/review-workspaces/parser';
import { materializeVideoWorkspaceProject } from '../../composition/persistence/review-workspaces/project-metadata';
import {
  freezeVideoReviewInTransaction,
  type CapturedVideoReviewRows,
} from '../../composition/persistence/sync-capture/review-snapshot';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createSequence } from '../../features/video/review/montage/clips';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../features/video/review/montage/history';
import { readSpeedRamps } from '../../features/video/review/speed-ramp-storage';
import { createReviewPrivacy } from '../../features/video/review/annotation-effects/shape';
import { createReviewWorkspaceStoreFixture } from '../../composition/persistence/review-workspaces/store.test-support';
import { replaceRampWorkspaceStorage } from '../../composition/persistence/review-workspaces/storage';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../features/video/review/document';
import type { ReviewOperation } from '../../features/video/review/types';
import type { SequenceCommand } from '../../features/video/review/montage/commands';
import { buildMediaRootInventory } from '../media-hub-backup/v6/inventory/media';
import { createMediaHubBackupExportOptions } from '../media-hub-backup/v6/options';
import { parsePortableMediaMetadata } from '../media-hub-backup/v6/root-codecs/media';
import { encodeCapturedVideoReviewRoot, frozenReviewDatabase } from './captured-review';
import { parseCapturedMediaRows } from '../../composition/persistence/sync-capture/media-snapshot';
import {
  preparePortableReplica,
  parsePortableSyncRoot,
  parseRampSyncRoot,
  portableSyncDependencyIds,
} from './prepared-root';
import { nestedMediaReviewFixture } from '../media-hub-backup/v6/root-publication/media.review-assets.test-support';
import { createCleanupWebSnapshotRecord } from '../media-hub/cleanup.test-support';
import { PAGE_PACKAGE_ARCHIVE_MIME_TYPE } from '@sniptale/runtime-contracts/page-package';
import { createMediaLibraryEntry } from '../../composition/persistence/projects/index.test-support';
import { createNativeCapture } from '../../composition/persistence/sync-capture/test-support/frozen-snapshot-database';
import { captureRootKey } from '../../composition/persistence/sync-capture/contracts';
import { encodeCapturedPortableRoot } from './captured-root';

const io = vi.hoisted(() => ({ read: vi.fn(), liveRead: vi.fn(), files: new Map<string, File>() }));
vi.mock('../../features/web-snapshot/provenance', async (original) => ({
  ...(await original<typeof import('../../features/web-snapshot/provenance')>()),
  sanitizeWebSnapshotPackageProvenance: async (packageBlob: Blob, manifest: unknown) => ({
    packageBlob,
    manifest,
    changed: false,
  }),
}));
vi.mock('../../composition/persistence/assets', async (original) => ({
  ...(await original<typeof import('../../composition/persistence/assets')>()),
  readAssetFile: io.read,
}));
vi.mock('../../composition/persistence/review-workspaces/store', () => ({
  readVideoWorkspace: io.liveRead,
}));
vi.mock('../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: io.liveRead,
}));
beforeEach(() => {
  vi.clearAllMocks();
  io.files.clear();
  io.liveRead.mockRejectedValue(new Error('Live workspace reads are forbidden.'));
  io.read.mockImplementation(async (ref: AssetRef, filename: string) => {
    const file = new File([new Uint8Array(ref.size)], filename, { type: ref.mimeType });
    io.files.set(ref.assetId, file);
    return file;
  });
});

function assetRef(entry: { assetId: string; size: number; mimeType: string }): AssetRef {
  return {
    assetId: entry.assetId,
    createdAt: 1,
    location: { kind: 'opfs', objectKey: `objects/${entry.assetId}` },
    mimeType: entry.mimeType,
    size: entry.size,
    sha256: null,
  };
}

function reviewRows(archived = false): CapturedVideoReviewRows & {
  source: Extract<CapturedVideoReviewRows['source'], { projectAsset: unknown }>;
} {
  const original = createProjectAssetEntry({
    id: 'source',
    assetId: 'source-original',
    mimeType: 'video/webm',
    size: 6,
  });
  const supplementary = createProjectAssetEntry({
    id: 'camera',
    assetId: 'camera-original',
    mimeType: 'video/webm',
    size: 6,
  });
  const libraryLifecycle = { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 };
  const media = {
    ...buildProjectAssetMediaEntry(original),
    filename: 'movie: original.webm',
    originalFilename: 'movie: original.webm',
    lifecycle: libraryLifecycle,
  };
  const aggregateId = archived ? 'project-asset:quick-project:previous' : media.id;
  const workspace = parseVideoWorkspace({
    ...reviewWorkspace,
    aggregateId,
    sourceAssetId: original.assetId,
    ...(archived ? { sourceMediaId: media.id } : {}),
    advanced: {
      ...reviewWorkspace.advanced,
      webcam: createQuickEditWebcam(
        `project-asset:${supplementary.id}`,
        reviewWorkspace.source,
        reviewWorkspace.source
      ),
    },
  });
  if (!workspace) throw new Error('Invalid video review fixture.');
  return {
    source: { media, projectAsset: original, ref: assetRef(original) },
    review: {
      workspace: materializeVideoWorkspaceProject(workspace, 'Saved video review'),
      draft: {
        aggregateId,
        revision: workspace.revision,
        annotation: { id: 'draft', text: 'Unfinished comment', anchor: { kind: 'point', time: 1 } },
        before: null,
        updatedAt: 4,
      },
    },
    assets: [supplementary],
    refs: [assetRef(supplementary)],
    media: [{ ...buildProjectAssetMediaEntry(supplementary), lifecycle: libraryLifecycle }],
    privateReviews: [],
    thumbnail: {
      assetId: aggregateId,
      blob: new Blob(['preview'], { type: 'image/png' }),
      createdAt: 1,
      updatedAt: 2,
      width: 100,
      height: 80,
    },
  };
}

function montageRows(cursor: number): CapturedVideoReviewRows {
  const { source: first, media, assets, refs, review } = reviewRows(true);
  const second = { media: media[0]!, projectAsset: assets[0]!, ref: refs[0]! };
  const a = {
    ...review.workspace.source,
    duration: 12,
    hasAudio: true,
    id: 'A',
    mediaId: first.media.id,
    assetId: first.ref.assetId,
  };
  const b = { ...a, id: 'B', mediaId: second.media.id, assetId: second.ref.assetId, duration: 4 };
  const trackId = 'screen';
  const sequence = createSequence(a, { trackId, clipId: 'original', occurrenceId: 'first' });
  let current = sequence;
  const history: ReviewOperation[] = [];
  let serial = 0;
  const ids = () => 'item-' + ++serial;
  function commit(command: SequenceCommand) {
    const plan = planSequenceEdit(current, command, ids)!;
    history.push({
      id: ids(),
      at: history.length,
      target: 'sequence',
      action: command.kind,
      change: plan.change,
    });
    current = plan.after;
  }
  const insert = { kind: 'insert', trackId, ripple: true, newTrack: false } as const;
  commit({ ...insert, source: b, time: 12 });
  commit({ ...insert, source: a, time: 16 });
  commit({ kind: 'remove', trackId, clipId: current.tracks[0]!.clips[2]!.id, ripple: true });
  commit({ kind: 'remove', trackId, clipId: 'original', ripple: true });
  const workspace = parseVideoWorkspace({
    ...review.workspace,
    formatVersion: 5,
    history,
    cursor,
    advanced: reviewWorkspace.advanced,
    source: { ...review.workspace.source, duration: 12 },
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
      sequence,
    },
  });
  if (!workspace) throw new Error('Invalid montage review fixture.');
  return {
    review: { workspace, draft: null },
    source: cursor === 4 ? second : first,
    reviewSources: [cursor === 4 ? first : second],
    assets: [],
    refs: [],
    media: [],
    privateReviews: [],
  };
}

it.each([0, 2, 4])(
  'delivers both retained originals once and remaps every history position at cursor %s',
  async (cursor) => {
    const rows = montageRows(cursor);
    const sources = [rows.source, ...rows.reviewSources!];
    const encoded = await encodeCapturedVideoReviewRoot(rows);
    const parsed = await parsePortableSyncRoot(encoded.envelope, encoded.reviewSourceMediaId);
    if (parsed.kind !== 'video-review') throw new Error('Missing review root.');
    expect(portableSyncDependencyIds(parsed)).toEqual(sources.map((item) => item.media.id).sort());
    expect(parsed.sourceMediaId).toBe(rows.source.media.id);
    expect(encoded.bindings).toHaveLength(2);
    const verified = new Map(
      encoded.bindings.map(({ objectId, ref }) => {
        const assetId = 'destination-' + ref.assetId;
        return [
          objectId,
          { ...ref, assetId, location: { kind: 'opfs' as const, objectKey: 'objects/' + assetId } },
        ];
      })
    );
    const dependencies = sources.map(({ media, ref }) => ({
      entry: media,
      expectedGeneration: 1,
      expectedBasis: ['op-' + media.id],
      ref: verified.get(
        encoded.bindings.find((binding) => binding.ref.assetId === ref.assetId)!.objectId
      )!,
    }));
    const request = {
      envelope: encoded.envelope,
      reviewSourceMediaId: parsed.sourceMediaId,
      verifiedObjects: verified,
      senderDependencies: dependencies.map((item) => ({
        mediaId: item.entry.id,
        basis: item.expectedBasis,
      })),
      admission: {
        spaceId: 'space',
        profileCreatedAt: 1,
        connectionGeneration: 1,
        operationId: 'incoming-montage',
        sourceDigest: 'a'.repeat(64),
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
        dependencies,
      },
    };
    const prepared = await preparePortableReplica(request);
    if (prepared.kind !== 'video-review') throw new Error('Missing prepared review.');
    const { workspace } = prepared.input.root.review;
    expect(workspace.cursor).toBe(cursor);
    const at = (index: number) =>
      replayReviewHistory(workspace.history, index, workspace.source, workspace.baseline).sequence!;
    expect(at(0).sources[0]?.assetId).toBe('destination-source-original');
    expect(at(2).tracks[0]?.clips.map((clip) => clip.sourceId)).toEqual(['A', 'B', 'A']);
    expect(at(3).sources).toHaveLength(2);
    expect(at(4).sources.map((item) => item.assetId)).toEqual(['destination-camera-original']);
    await expect(
      preparePortableReplica({
        ...request,
        admission: { ...request.admission, dependencies: dependencies.slice(0, 1) },
      })
    ).rejects.toThrow();
    const replaced = new Map(verified);
    replaced.set(parsed.metadata.reviewSources![0]!.originalObjectId, dependencies[0]!.ref);
    await expect(
      preparePortableReplica({ ...request, verifiedObjects: replaced })
    ).rejects.toThrow();
    expect(io.liveRead).not.toHaveBeenCalled();
  }
);

function backupDatabase(rows: CapturedVideoReviewRows) {
  const values = new Map<string, Map<string, unknown>>([
    [
      'media_library',
      new Map([rows.source.media, ...rows.media].map((entry) => [entry.id, entry])),
    ],
    [
      'project_assets',
      new Map(
        [...('projectAsset' in rows.source ? [rows.source.projectAsset] : []), ...rows.assets].map(
          (entry) => [entry.id, entry]
        )
      ),
    ],
    ['asset_refs', new Map([rows.source.ref, ...rows.refs].map((ref) => [ref.assetId, ref]))],
    [
      'video_workspaces',
      new Map(
        [rows.review, ...rows.privateReviews].map((review) => [
          review.workspace.aggregateId,
          review.workspace,
        ])
      ),
    ],
    [
      'video_workspace_drafts',
      new Map(
        [rows.review, ...rows.privateReviews].map((review) => [
          review.workspace.aggregateId,
          review.draft ?? undefined,
        ])
      ),
    ],
    ['thumbnails', new Map(rows.thumbnail ? [[rows.thumbnail.assetId, rows.thumbnail]] : [])],
  ]);
  const get = vi.fn(async (store: string, key: unknown) =>
    typeof key === 'string' ? values.get(store)?.get(key) : undefined
  );
  return {
    get,
    transaction: () => ({
      done: Promise.resolve(),
      objectStore: (store: string) => ({
        get: (key: string) => get(store, key),
        index: () => ({ getAll: async () => [] }),
      }),
    }),
  };
}

it.each([false, true])(
  'keeps independent export review editing closure without its parent (archived=%s)',
  async (archived) => {
    const original = reviewRows();
    const projectExport = createProjectExportEntry({
      id: 'saved-export',
      projectId: 'absent-parent',
      assetId: original.source.ref.assetId,
      size: original.source.ref.size,
      mimeType: original.source.ref.mimeType,
    });
    const media = { ...buildProjectExportMediaEntry(projectExport), workspaceRevision: 0 };
    const aggregateId = archived ? 'export:quick-project:old' : media.id;
    const rows: CapturedVideoReviewRows = {
      ...original,
      source: { media, projectExport, ref: original.source.ref },
      review: {
        workspace: { ...original.review.workspace, aggregateId, sourceMediaId: media.id },
        draft: original.review.draft ? { ...original.review.draft, aggregateId } : null,
      },
      ...(original.thumbnail ? { thumbnail: { ...original.thumbnail, assetId: aggregateId } } : {}),
    };
    const encoded = await encodeCapturedVideoReviewRoot(rows);
    expect(encoded.reviewSourceMediaId).toBe(media.id);
    const parsed = await parsePortableSyncRoot(encoded.envelope, media.id);
    expect(parsed.kind).toBe('video-review');
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    expect(metadata.projectExport?.projectId).toBe('absent-parent');
    const verified = new Map(encoded.bindings.map((binding) => [binding.objectId, binding.ref]));
    for (const object of encoded.envelope.objects)
      if (!verified.has(object.objectId))
        verified.set(object.objectId, {
          ...original.source.ref,
          assetId: object.objectId,
          size: object.size,
          mimeType: object.mimeType,
          location: { kind: 'opfs', objectKey: `objects/${object.objectId}` },
        });
    const dependency = {
      entry: media,
      ref: original.source.ref,
      expectedGeneration: 1,
      expectedBasis: ['source-op'],
    };
    const supplementary = original.media.map((entry) => ({
      entry,
      ref: original.refs[0]!,
      expectedGeneration: 1,
      expectedBasis: ['camera-op'],
    }));
    const dependencies = [dependency, ...supplementary];
    const prepared = await preparePortableReplica({
      envelope: encoded.envelope,
      reviewSourceMediaId: media.id,
      verifiedObjects: verified,
      senderDependencies: dependencies.map((item) => ({
        mediaId: item.entry.id,
        basis: item.expectedBasis,
      })),
      admission: {
        spaceId: 'space',
        profileCreatedAt: 1,
        connectionGeneration: 1,
        operationId: 'incoming-export-review',
        sourceDigest: 'a'.repeat(64),
        expectedLocalGeneration: 0,
        expectedBasis: [],
        expectedWorkspaceRevision: null,
        dependencies,
      },
    });
    expect(prepared.kind).toBe('video-review');
    if (prepared.kind === 'video-review') expect(prepared.input.root.sourceMediaId).toBe(media.id);
    expect(io.liveRead).not.toHaveBeenCalled();
  }
);

it('round trips frozen saved snapshot metadata with both native asset bindings', async () => {
  const webSnapshot = createCleanupWebSnapshotRecord('saved-page');
  const ref = assetRef({
    assetId: webSnapshot.packageAssetId,
    size: webSnapshot.size,
    mimeType: PAGE_PACKAGE_ARCHIVE_MIME_TYPE,
  });
  const screenshotRef = assetRef({
    assetId: webSnapshot.screenshotAssetId,
    size: webSnapshot.screenshotSize,
    mimeType: webSnapshot.screenshotMimeType,
  });
  const media = createMediaLibraryEntry({
    id: webSnapshot.id,
    kind: 'web-archive',
    source: { kind: 'web-snapshot', snapshotId: webSnapshot.id },
    size: ref.size,
    mimeType: ref.mimeType,
    filename: 'page.sniptale-page-package.zip',
    originalFilename: 'page.sniptale-page-package.zip',
    workspaceRevision: 0,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
  const captured = createNativeCapture({
    version: 1,
    kind: 'sync-operation',
    key: 'snapshot-op',
    createdAt: 1,
    spaceId: 'space',
    connectionGeneration: 1,
    rootKind: 'media',
    rootId: media.id,
    rootKey: captureRootKey('space', 'media', media.id),
    generation: 1,
    operationId: 'snapshot-op',
    basis: [],
    origin: 'local-edit',
    publicationId: null,
    change: { kind: 'media', rows: { media, webSnapshot, ref, screenshotRef } },
  });
  const portable = await encodeCapturedPortableRoot(captured);
  const metadata = parsePortableMediaMetadata(portable.envelope.metadata);
  expect(portable.bindings).toEqual(
    expect.arrayContaining([
      { objectId: metadata.originalObjectId, ref },
      { objectId: metadata.webSnapshot!.screenshotObjectId, ref: screenshotRef },
    ])
  );
  const incoming = new Map(
    portable.envelope.objects.map((object) => [
      object.objectId,
      {
        ...ref,
        assetId: `incoming-${object.objectId}`,
        size: object.size,
        mimeType: object.mimeType,
        location: { kind: 'opfs' as const, objectKey: `objects/incoming-${object.objectId}` },
      },
    ])
  );
  const payload = await preparePortableReplica({
    envelope: portable.envelope,
    verifiedObjects: incoming,
    senderDependencies: [],
    admission: {
      spaceId: 'space',
      profileCreatedAt: 1,
      connectionGeneration: 1,
      operationId: 'snapshot-received',
      sourceDigest: 'a'.repeat(64),
      expectedLocalGeneration: 0,
      expectedBasis: [],
      expectedWorkspaceRevision: null,
      dependencies: [],
    },
  });
  expect(payload.kind).toBe('media');
  if (payload.kind !== 'media' || !('webSnapshot' in payload.input.rows))
    throw new Error('Expected saved snapshot.');
  expect(payload.input.rows.webSnapshot.packageAssetId).toBe(
    incoming.get(metadata.originalObjectId)!.assetId
  );
  expect(payload.input.rows.webSnapshot.screenshotAssetId).toBe(
    incoming.get(metadata.webSnapshot!.screenshotObjectId)!.assetId
  );
  expect(payload.input.rows.webSnapshot.manifest).toEqual(webSnapshot.manifest);
  expect(io.liveRead).not.toHaveBeenCalled();
  io.read.mockClear();
  await expect(
    encodeCapturedPortableRoot(captured, new Map([[ref.assetId, verifiedDeferredCopy(ref)]]))
  ).rejects.toThrow('Deferred');
  expect(io.read).not.toHaveBeenCalled();
  const screenshotCopy = verifiedDeferredCopy(screenshotRef);
  io.read.mockImplementation(async (candidate: AssetRef, filename: string) => {
    if (candidate.assetId === screenshotRef.assetId)
      throw new Error('Screenshot must stay unloaded.');
    return new File([new Uint8Array(candidate.size)], filename, { type: candidate.mimeType });
  });
  const retainedScreenshot = await encodeCapturedPortableRoot(
    captured,
    new Map([[screenshotRef.assetId, screenshotCopy]])
  );
  expect(retainedScreenshot.retainedObjects).toEqual([
    {
      objectId: metadata.webSnapshot!.screenshotObjectId,
      remoteKey: screenshotCopy.remote.key,
      sha256: screenshotCopy.remote.sha256,
    },
  ]);
  expect(
    retainedScreenshot.objects.find((object) => object.ref.objectId === metadata.originalObjectId)
      ?.blob
  ).toBeInstanceOf(Blob);
  expect(
    io.read.mock.calls.every(([candidate]) => candidate.assetId !== screenshotRef.assetId)
  ).toBe(true);
});

it.each([false, true])(
  'matches the actual backup carrier without native aliases (archived=%s)',
  async (archived) => {
    const rows = reviewRows(archived);
    const aggregateId = rows.review.workspace.aggregateId;
    const db = backupDatabase(rows);
    const roots = await buildMediaRootInventory({
      db,
      items: [{ ...rows.source.media, hasThumbnail: false }],
      ...(archived ? { reviewWorkspaceHeads: [rows.review.workspace] } : {}),
      expectedReview: rows.review,
      options: createMediaHubBackupExportOptions({
        includeWebSnapshots: false,
        scope: 'selected',
        selected: { mediaAssetIds: [aggregateId], scenarioProjectIds: [], videoProjectIds: [] },
      }),
      paths: createArchivePathAllocator(),
    });
    expect(roots).toHaveLength(1);
    const backup = await roots[0]!.load();
    const encoded = await encodeCapturedVideoReviewRoot(rows);
    expect(encoded.envelope.metadata).toEqual(JSON.parse(JSON.stringify(backup.metadata)));
    expect(encoded.envelope.objects).toEqual(
      backup.objects.map((object) => ({
        ...object.ref,
        filename: sanitizeArchivePathSegment(object.ref.filename),
      }))
    );
    expect(encoded.envelope.descriptor).toEqual({
      ...roots[0]!.descriptor,
      metadataPath: 'Metadata/sync-root.json',
    });
    expect(encoded.reviewSourceMediaId).toBe(rows.source.media.id);
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    expect(metadata.videoReview?.workspace.aggregateId).toBe(aggregateId);
    expect(metadata.videoReview?.workspace.project?.name).toBe('Saved video review');
    expect(metadata.videoReview?.workspace.history).toEqual(rows.review.workspace.history);
    expect(metadata.videoReview?.draft).toEqual(rows.review.draft);
    expect(metadata.thumbnail).toBeDefined();
    expect(encoded.bindings).toEqual([
      { objectId: metadata.originalObjectId, ref: rows.source.ref },
      { objectId: metadata.reviewAssets![0]!.objectId, ref: rows.refs[0] },
    ]);
    for (const binding of encoded.bindings)
      expect(encoded.objects.find((object) => object.ref.objectId === binding.objectId)?.blob).toBe(
        io.files.get(binding.ref.assetId)
      );
    expect(encoded.objects).toHaveLength(3);
    expect(encoded.bindings).toHaveLength(2);
    expect(JSON.stringify(encoded.envelope)).not.toContain('source-original');
    expect(JSON.stringify(encoded.envelope)).not.toContain('camera-original');
    if (archived)
      expect(
        db.get.mock.calls.filter(([store]) => store === 'media_library').map(([, key]) => key)
      ).not.toContain(aggregateId);
    expect(io.liveRead).not.toHaveBeenCalled();
  }
);

it('detaches the original, review, resources and draft before the first asynchronous source read', async () => {
  const rows = reviewRows(true);
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  io.read.mockImplementationOnce(async (ref: AssetRef, filename: string) => {
    entered();
    await gate;
    return new File([new Uint8Array(ref.size)], filename, { type: ref.mimeType });
  });
  const pending = encodeCapturedVideoReviewRoot(rows);
  await started;
  rows.source.media.filename = 'Live replacement';
  rows.source.ref.assetId = 'live-original';
  rows.assets[0]!.assetId = 'live-camera';
  rows.refs[0]!.assetId = 'live-camera';
  rows.review.workspace.project!.name = 'Live replacement';
  rows.review.draft!.annotation.text = 'Live replacement';
  release();
  const encoded = await pending;
  expect(JSON.stringify(encoded.envelope)).not.toContain('Live replacement');
  expect(encoded.bindings.map((binding) => binding.ref.assetId)).toEqual([
    'source-original',
    'camera-original',
  ]);
  expect(io.liveRead).not.toHaveBeenCalled();
});

it('refuses missing native refs before reads and mismatched or missing source objects', async () => {
  const rows = reviewRows();
  rows.refs = [];
  await expect(encodeCapturedVideoReviewRoot(rows)).rejects.toThrow('Invalid frozen video review');
  expect(io.read).not.toHaveBeenCalled();
  io.read.mockResolvedValue(new File(['short'], 'camera.webm', { type: 'video/webm' }));
  await expect(encodeCapturedVideoReviewRoot(reviewRows())).rejects.toThrow(
    /inconsistent|native reference/u
  );
  io.read.mockRejectedValue(new Error('Source object is missing.'));
  await expect(encodeCapturedVideoReviewRoot(reviewRows())).rejects.toThrow(
    'Source object is missing'
  );
});

it('refuses a missing private sidecar resource before reading files', async () => {
  const rows = reviewRows();
  rows.media = [];
  const asset = rows.assets[0]!;
  const workspace = parseVideoWorkspace({
    ...reviewWorkspace,
    aggregateId: `project-asset:${asset.id}`,
    sourceAssetId: asset.assetId,
    history: [],
    cursor: 0,
    advanced: {
      ...reviewWorkspace.advanced,
      webcam: createQuickEditWebcam(
        'project-asset:missing',
        reviewWorkspace.source,
        reviewWorkspace.source
      ),
    },
  });
  if (!workspace) throw new Error('Invalid nested review fixture.');
  rows.privateReviews = [{ workspace, draft: null }];
  await expect(encodeCapturedVideoReviewRoot(rows)).rejects.toThrow('Invalid frozen video review');
  expect(io.read).not.toHaveBeenCalled();
});

it.each([false, true])(
  'encodes each reachable nested sidecar and exact native original once (cycle=%s)',
  async (cycle) => {
    const { rows } = nestedMediaReviewFixture(cycle);
    const result = await encodeCapturedVideoReviewRoot(rows);
    const metadata = parsePortableMediaMetadata(result.envelope.metadata);
    expect(
      metadata.reviewAssets?.map((asset) => [
        asset.entry.id,
        asset.videoReview?.workspace.aggregateId,
      ])
    ).toEqual([
      ['b', 'project-asset:b'],
      ['c', 'project-asset:c'],
    ]);
    expect(metadata.reviewAssets?.[0]?.videoReview?.workspace.history).toHaveLength(1);
    expect(metadata.reviewAssets?.[1]?.videoReview?.draft?.annotation.text).toBe('Draft c');
    expect(result.bindings.map((binding) => binding.ref.assetId)).toEqual([
      'review-original-bytes',
      'b-bytes',
      'c-bytes',
    ]);
    expect(result.objects).toHaveLength(3);
    expect(io.read).toHaveBeenCalledTimes(3);
    const roots = await buildMediaRootInventory({
      db: backupDatabase(rows),
      items: [{ ...rows.source.media, hasThumbnail: false }],
      expectedReview: rows.review,
      options: createMediaHubBackupExportOptions({ includeWebSnapshots: false }),
      paths: createArchivePathAllocator(),
    });
    expect(result.envelope.metadata).toEqual(
      JSON.parse(JSON.stringify((await roots[0]!.load()).metadata))
    );
    expect(io.liveRead).not.toHaveBeenCalled();
  }
);

it('detaches nested sidecar history and recovery before asynchronous file reads', async () => {
  const { rows } = nestedMediaReviewFixture(true);
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  io.read.mockImplementationOnce(async (ref: AssetRef, filename: string) => {
    entered();
    await gate;
    return new File([new Uint8Array(ref.size)], filename, { type: ref.mimeType });
  });
  const pending = encodeCapturedVideoReviewRoot(rows);
  await started;
  rows.privateReviews[0]!.workspace.history = [];
  rows.privateReviews[1]!.draft!.annotation.text = 'Live nested edit';
  release();
  const metadata = parsePortableMediaMetadata((await pending).envelope.metadata);
  expect(metadata.reviewAssets?.[0]?.videoReview?.workspace.history).toHaveLength(1);
  expect(metadata.reviewAssets?.[1]?.videoReview?.draft?.annotation.text).toBe('Draft c');
});

it.each([false, true])(
  'encodes a frozen recording review through the existing backup carrier (archived=%s)',
  async (archived) => {
    const previous = reviewRows();
    const recording = {
      id: 'saved-recording',
      assetId: previous.source.ref.assetId,
      filename: 'Saved recording.webm',
      createdAt: 1,
      mimeType: previous.source.ref.mimeType,
      size: previous.source.ref.size,
      ...(previous.source.media.lifecycle ? { lifecycle: previous.source.media.lifecycle } : {}),
    };
    const media = {
      ...previous.source.media,
      kind: 'recording' as const,
      id: `recording:${recording.id}`,
      source: { kind: 'recording' as const, recordingId: recording.id },
    };
    const aggregateId = archived ? 'recording:quick-project:previous' : media.id;
    const rows: CapturedVideoReviewRows = {
      ...previous,
      source: { media, recording, ref: previous.source.ref, telemetry: null },
      review: {
        ...previous.review,
        workspace: {
          ...previous.review.workspace,
          aggregateId,
          ...(archived ? { sourceMediaId: media.id } : {}),
        },
        draft: previous.review.draft ? { ...previous.review.draft, aggregateId } : null,
      },
      ...(previous.thumbnail ? { thumbnail: { ...previous.thumbnail, assetId: aggregateId } } : {}),
    };
    const encoded = await encodeCapturedVideoReviewRoot(rows);
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    expect(encoded.reviewSourceMediaId).toBe(media.id);
    expect(metadata.recording?.entry.id).toBe(aggregateId.slice('recording:'.length));
    expect(metadata.videoReview?.workspace.aggregateId).toBe(aggregateId);
    expect(encoded.bindings[0]?.ref).toEqual(rows.source.ref);
    expect(io.liveRead).not.toHaveBeenCalled();
  }
);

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

it('retains every recursively owned Review resource without reading originals or sidecar bodies', async () => {
  const { rows } = nestedMediaReviewFixture(true);
  const refs = [rows.source.ref, ...rows.refs];
  const copies = new Map(refs.map((ref, index) => [ref.assetId, verifiedDeferredCopy(ref, index)]));
  io.read.mockRejectedValue(new Error('Unloaded Review resource must not be read.'));
  const encoded = await encodeCapturedVideoReviewRoot(rows, copies);
  expect(encoded.objects).toEqual([]);
  expect(encoded.retainedObjects).toHaveLength(refs.length);
  expect(encoded.bindings.map(({ ref }) => ref.assetId)).toEqual(refs.map((ref) => ref.assetId));
  expect(encoded.envelope.descriptor.objectCount).toBe(refs.length);
  expect(io.read).not.toHaveBeenCalled();
  expect(io.liveRead).not.toHaveBeenCalled();
});

it('retains verified copies of active and Undo originals without reopening the Library', async () => {
  const rows = montageRows(4);
  const refs = [rows.source.ref, rows.reviewSources![0]!.ref];
  const copies = new Map(refs.map((ref, index) => [ref.assetId, verifiedDeferredCopy(ref, index)]));
  io.read.mockRejectedValue(new Error('Unloaded source must remain remote.'));
  const encoded = await encodeCapturedVideoReviewRoot(rows, copies);
  expect(encoded.objects).toEqual([]);
  expect(encoded.retainedObjects).toHaveLength(2);
  expect(encoded.bindings.map(({ ref }) => ref.assetId)).toEqual(refs.map((ref) => ref.assetId));
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(metadata.reviewSources![0]!.entry.id).toBe(rows.reviewSources![0]!.media.id);
  expect(io.read).not.toHaveBeenCalled();
  expect(io.liveRead).not.toHaveBeenCalled();
});

it('retains a plain native media original through the root encoder without reading bytes', async () => {
  const rows = reviewRows();
  const ref = rows.source.ref;
  const value = createNativeCapture({
    version: 1,
    kind: 'sync-operation',
    key: 'plain',
    createdAt: 1,
    spaceId: 'space',
    connectionGeneration: 1,
    rootKind: 'media',
    rootId: rows.source.media.id,
    rootKey: captureRootKey('space', 'media', rows.source.media.id),
    generation: 1,
    operationId: 'plain',
    basis: [],
    origin: 'local-edit',
    publicationId: null,
    change: { kind: 'media', rows: rows.source },
  });
  const copy = verifiedDeferredCopy(ref);
  io.read.mockRejectedValue(new Error('Unloaded media must not be read.'));
  const encoded = await encodeCapturedPortableRoot(value, new Map([[ref.assetId, copy]]));
  const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
  expect(encoded.retainedObjects).toEqual([
    { objectId: metadata.originalObjectId, remoteKey: copy.remote.key, sha256: copy.remote.sha256 },
  ]);
  expect(encoded.objects).toEqual([]);
  expect(encoded.bindings).toEqual([{ objectId: metadata.originalObjectId, ref }]);
  expect(encoded.envelope.objects[0]?.filename).toBe('original-0.bin');
  expect(io.read).not.toHaveBeenCalled();
  expect(io.liveRead).not.toHaveBeenCalled();
});

it('rejects a foreign Review copied ref before reading any native source', async () => {
  const rows = reviewRows();
  const foreign = { ...rows.source.ref, assetId: 'foreign' };
  await expect(
    encodeCapturedVideoReviewRoot(rows, new Map([[foreign.assetId, verifiedDeferredCopy(foreign)]]))
  ).rejects.toThrow('Deferred');
  expect(io.read).not.toHaveBeenCalled();
});

function legacyImageSource() {
  const projectAsset = createProjectAssetEntry({
    id: 'legacy-image',
    assetId: 'legacy-original',
    mimeType: 'image/png',
    size: 3,
  });
  const media = {
    ...buildProjectAssetMediaEntry(projectAsset),
    workspaceRevision: 0,
    imageContentState: 'original' as const,
    lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
  };
  const source = parseCapturedMediaRows({ media, projectAsset, ref: assetRef(projectAsset) });
  if (!source) throw new Error('Canonical legacy image source is unavailable.');
  return source;
}
it(
  'encodes a canonical legacy original Image source without fabricating or reading ' +
    'authored workspace metadata',
  async () => {
    const source = legacyImageSource();
    const db = frozenReviewDatabase({
      source,
      assets: [],
      refs: [],
      media: [],
      privateReviews: [],
    });
    await expect(db.get('image_workspaces', source.media.id)).resolves.toBeUndefined();
    await expect(
      db.get('aggregate_presentations', ['image', source.media.id])
    ).resolves.toBeUndefined();
    const capture = createNativeCapture({
      version: 1,
      kind: 'sync-operation',
      key: 'legacy-image-capture',
      createdAt: 1,
      spaceId: 'space',
      connectionGeneration: 1,
      rootKind: 'media',
      rootId: source.media.id,
      rootKey: captureRootKey('space', 'media', source.media.id),
      generation: 1,
      operationId: 'legacy-image-operation',
      basis: [],
      origin: 'local-edit',
      publicationId: null,
      change: { kind: 'media', rows: source },
    });
    const encoded = await encodeCapturedPortableRoot(capture);
    const parsed = await parsePortableSyncRoot(encoded.envelope);
    expect(parsed.kind).toBe('media');
    const metadata = parsePortableMediaMetadata(encoded.envelope.metadata);
    expect(metadata.workspace).toBeUndefined();
    expect(metadata.presentation).toBeUndefined();
    expect(metadata.projectAsset?.id).toBe('legacy-image');
    expect(encoded.bindings).toEqual([{ objectId: metadata.originalObjectId, ref: source.ref }]);
    expect(io.liveRead).not.toHaveBeenCalled();
  }
);
it.each([
  'foreign-workspace',
  'foreign-presentation',
  'wrong-kind',
  'edited',
  'revision',
  'foreign-ref',
] as const)('refuses unsupported legacy Image metadata lookup: %s', async (mode) => {
  const source = legacyImageSource();
  const ref = { ...source.ref, ...(mode === 'foreign-ref' ? { assetId: 'foreign-ref' } : {}) };
  const changed = {
    ...source,
    ref,
    media: {
      ...source.media,
      ...(mode === 'edited' ? { imageContentState: 'edited' as const } : {}),
      ...(mode === 'revision' ? { workspaceRevision: 1 } : {}),
    },
  };
  const db = frozenReviewDatabase({
    source: changed,
    assets: [],
    refs: [],
    media: [],
    privateReviews: [],
  });
  const store =
    mode === 'foreign-presentation' || mode === 'wrong-kind'
      ? 'aggregate_presentations'
      : 'image_workspaces';
  const key =
    mode === 'foreign-presentation'
      ? ['image', 'foreign']
      : mode === 'wrong-kind'
        ? ['video-project', source.media.id]
        : mode === 'foreign-workspace'
          ? 'foreign'
          : source.media.id;
  await expect(db.get(store, key)).rejects.toThrow('unsupported');
  expect(io.liveRead).not.toHaveBeenCalled();
});

async function frozenProtectedProject() {
  const { source, assets, media, refs, review, thumbnail } = reviewRows(true);
  const local = createReviewWorkspaceStoreFixture(() => false);
  const put = (store: string, key: string, value: unknown) =>
    local.rows.get(store)!.set(key, value);
  for (const entry of [source.media, ...media]) put('media_library', entry.id, entry);
  for (const ref of [source.ref, ...refs]) put('asset_refs', ref.assetId, ref);
  for (const asset of [source.projectAsset, ...assets]) {
    put('project_assets', asset.id, asset);
    put('asset_owners', JSON.stringify(['project-asset', asset.id, 'body']), {
      ownerKind: 'project-asset',
      ownerId: asset.id,
      role: 'body',
      assetId: asset.assetId,
    });
  }
  const id = review.workspace.aggregateId;
  put('thumbnails', id, thumbnail);
  put('video_workspace_drafts', id, review.draft);
  const ramp = {
    version: 1,
    mode: 'speed',
    curve: 'smooth',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    windowStart: 0,
    windowEnd: 0.4,
  } as const;
  const visualAnchor = [{ start: 2, end: 3, offset: 0, rate: 4, ramp }];
  const advanced = {
    ...review.workspace.advanced,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [{ ...createReviewPrivacy(2, 2.4, 0, 'cover'), visualAnchor }],
    },
  };
  const stores = [...local.rows.keys()];
  const write = local.database.transaction(stores, 'readwrite');
  await replaceRampWorkspaceStorage(write, {
    ...review.workspace,
    formatVersion: 6,
    generation: 'local-only-generation',
    source: { ...review.workspace.source, duration: 12 },
    advanced,
    history: [],
    cursor: 0,
    baseline: {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
  });
  await write.done;
  const read = local.database.transaction(stores, 'readonly') as unknown as Parameters<
    typeof freezeVideoReviewInTransaction
  >[0];
  const rows = await freezeVideoReviewInTransaction(read, id);
  await read.done;
  return rows;
}

it('encodes a detached linked review with a mask and checked supplementary bindings', async () => {
  const rows = await frozenProtectedProject();
  expect(rows.thumbnail?.blob.size).toBe(7);
  const expected = rows.review.workspace.project!.name;
  await expect(encodeCapturedVideoReviewRoot({ ...rows, refs: [] })).rejects.toThrow();
  expect(io.read).not.toHaveBeenCalled();
  const pending = encodeCapturedVideoReviewRoot(rows);
  rows.review.workspace.project!.name = 'Changed after capture';
  rows.review.draft!.annotation.text = 'Not submitted';
  rows.source.ref.assetId = 'different-original';
  rows.refs[0]!.assetId = 'different-camera';
  const encoded = await pending;
  expect(encoded.bindings.map((item) => item.ref.assetId)).toEqual([
    'source-original',
    'camera-original',
  ]);
  const root = await parseRampSyncRoot(
    encoded.envelope,
    encoded.reviewSourceMediaId,
    readSpeedRamps
  );
  expect(portableSyncDependencyIds(root)).toEqual(['project-asset:camera', 'project-asset:source']);
  const review = root.metadata.videoReview!;
  expect(review.workspace.history).toEqual([]);
  expect(review.workspace.project?.name).toBe(expected);
  expect(review.draft?.annotation.text).toBe('Unfinished comment');
  expect(
    review.workspace.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor?.[0]?.ramp?.windowEnd
  ).toBe(0.4);
  expect(root.metadata.thumbnail).toBeUndefined();
  for (const value of [
    'source-original',
    'camera-original',
    'local-only-generation',
    'objects/',
    'different-original',
  ])
    expect(JSON.stringify(encoded.envelope)).not.toContain(value);
  await expect(
    parsePortableSyncRoot(encoded.envelope, encoded.reviewSourceMediaId)
  ).resolves.toEqual(root);
  await expect(parsePortableSyncRoot(encoded.envelope)).rejects.toThrow();
  expect(io.liveRead).not.toHaveBeenCalled();
});

it('encodes a frozen ramp sequence with a new carrier and verified retained originals', async () => {
  const rows = montageRows(4);
  const { history, source, baseline } = rows.review.workspace;
  const before = replayReviewHistory(history, 4, source, baseline).sequence!;
  const track = before.tracks[0]!;
  const ramp = {
    version: 1,
    mode: 'duration',
    curve: 'linear',
    sourceStart: 0,
    sourceEnd: 4,
    seconds: 2.3,
    inSeconds: 0.4,
    outSeconds: 0.8,
    windowStart: 0,
    windowEnd: 2.3,
  } as const;
  const clip = { ...track.clips[0]!, rate: 2, ramp };
  const change = differenceOfSequence(before, { ...before, tracks: [{ ...track, clips: [clip] }] });
  history.push({ id: 'ramp', target: 'sequence', action: 'speed', at: 4, change });
  const project = {
    ...rows,
    review: {
      workspace: { ...rows.review.workspace, cursor: 5, formatVersion: 7 as const },
      draft: null,
    },
  };
  const refs = [rows.source.ref, rows.reviewSources![0]!.ref];
  const copies = new Map(refs.map((ref, index) => [ref.assetId, verifiedDeferredCopy(ref, index)]));
  const encode = (values: typeof copies) => encodeCapturedVideoReviewRoot(project, values);
  const wrong = { ...refs[0]!, assetId: 'foreign' };
  await expect(encode(new Map([[wrong.assetId, verifiedDeferredCopy(wrong)]]))).rejects.toThrow(
    'Deferred'
  );
  const encoded = await encode(copies);
  expect(encoded.objects).toEqual([]);
  expect(encoded.retainedObjects).toHaveLength(2);
  expect(encoded.bindings.map((item) => item.ref.assetId)).toEqual(
    refs.map((item) => item.assetId)
  );
  const root = await parseRampSyncRoot(
    encoded.envelope,
    encoded.reviewSourceMediaId,
    readSpeedRamps
  );
  expect(root.sourceMediaId).toBe(rows.source.media.id);
  expect(root.sourceMediaId).not.toBe(project.review.workspace.sourceMediaId);
  expect(root.metadata.videoReview?.primaryMediaId).toBe(rows.source.media.id);
  expect(root.metadata.reviewSources?.[0]?.entry.id).toBe(rows.reviewSources![0]!.media.id);
  const result = root.metadata.videoReview!.workspace;
  expect(
    replayReviewHistory(result.history, result.cursor, result.source, result.baseline).sequence
      ?.tracks[0]?.clips[0]?.ramp
  ).toEqual(ramp);
  expect(io.read).not.toHaveBeenCalled();
  expect(io.liveRead).not.toHaveBeenCalled();
});
