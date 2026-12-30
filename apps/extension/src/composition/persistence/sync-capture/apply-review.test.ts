import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deferCheckpointInTransaction, consumeCheckpointInTransaction } from './checkpoints';
import {
  buildRecordingMediaEntry,
  buildProjectExportMediaEntry,
} from '../media-library/entry-mapping';
import { parseMediaThumbnailEntry } from '../media-library/read-guards';
import { parseRecordingEntry } from '../recordings/index.guards';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { acquireAssetResourceSession } from '../assets/resource-sessions';
import {
  createReviewWorkspaceStoreFixture,
  fixtureWorkspaceValue,
} from '../review-workspaces/store.test-support';
import {
  sequenceWithSources,
  workspace as template,
  annotation,
} from '../review-workspaces/backup-restore.test-support';
import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createProjectExportEntry,
} from '../projects/index.test-support';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { readArchiveSnapshot } from '../review-workspaces/backup-restore';
import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { SpeedRamp } from '../../../features/video/review/speed-ramp';
import { saveVideoWorkspaceDraft, commitVideoWorkspace } from '../review-workspaces/store';
import { deleteVideoWorkspaceProject } from '../review-workspaces/project-commands';
import { updateQuickEditBackground } from '../../../features/video/review/advanced/background';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { createQuickEditAdvancedContent } from '../../../features/video/review/advanced/defaults';
import { createSequence } from '../../../features/video/review/montage/clips';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../../features/video/review/montage/history';
import { replayReviewHistory } from '../../../features/video/review/document';
import type { AssetRef } from '../assets/contracts';
import { digestCapturedMediaRows } from './freeze';
import {
  publishPreparedReplicaJournal,
  syncReplicaPublicationAdapter,
} from './replica-publication';
import { captureRootKey } from './contracts';
import { parseSyncCaptureRecord } from './guards';
import {
  applyPreparedVideoReviewReplica,
  parseApplyPreparedVideoReviewReplicaInput,
  type ApplyPreparedVideoReviewReplicaInput,
} from './apply-review';

const io = vi.hoisted(() => ({
  db: vi.fn(),
  read: vi.fn(),
  cleanup: vi.fn(),
  writes: Promise.resolve<unknown>(undefined),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.db,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: (operation: (db: unknown) => Promise<unknown>) => {
    const pending = io.writes.then(async () => operation(await io.db()));
    io.writes = pending.catch(() => undefined);
    return pending;
  },
}));
vi.mock('../assets/opfs-store', async (original) => ({
  ...(await original<typeof import('../assets/opfs-store')>()),
  readAssetFile: io.read,
  listReadyJournals: async () => [],
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: io.cleanup,
}));

const spaceId = 'review-apply-space';
const mediaId = 'project-asset:original';
let fail: string | undefined;
let fixture: ReturnType<typeof createReviewWorkspaceStoreFixture>;
function table(name: string) {
  return fixture.rows.get(name)!;
}
function stateKey(id: string) {
  return JSON.stringify(['root-state', captureRootKey(spaceId, 'video-review', id)]);
}
function current(id = mediaId) {
  const value = parseVideoWorkspace(fixtureWorkspaceValue(fixture.rows, id));
  if (!value) throw new Error('Missing native review');
  return value;
}
function registerOriginal(name: string, size: number) {
  const mediaId = 'project-asset:' + name;
  const source = createProjectAssetEntry({
    id: name,
    assetId: name + '-bytes',
    mimeType: 'video/webm',
    size,
  });
  const ref: AssetRef = {
    assetId: source.assetId,
    size: source.size,
    mimeType: source.mimeType,
    createdAt: 1,
    sha256: null,
    location: { kind: 'opfs', objectKey: `objects/${source.assetId}` },
  };
  const media = createMediaLibraryEntry({
    id: mediaId,
    kind: 'video',
    mimeType: source.mimeType,
    size: source.size,
    source: { kind: 'project-asset', projectAssetId: source.id },
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
  const rootKey = captureRootKey(spaceId, 'media', mediaId);
  table('media_library').set(mediaId, media);
  table('project_assets').set(source.id, source);
  table('asset_refs').set(ref.assetId, ref);
  table('asset_owners').set(JSON.stringify(['project-asset', source.id, 'body']), {
    assetId: ref.assetId,
    ownerKind: 'project-asset',
    ownerId: source.id,
    role: 'body',
  });
  table('sync_capture').set(JSON.stringify(['root-state', rootKey]), {
    version: 1,
    kind: 'root-state',
    key: JSON.stringify(['root-state', rootKey]),
    createdAt: 1,
    spaceId,
    rootKind: 'media',
    rootId: mediaId,
    rootKey,
    generation: 1,
    basis: ['source-operation'],
    nativeDigest: digestCapturedMediaRows({ media, projectAsset: source, ref }),
  });
  return { entry: media, ref, expectedGeneration: 1, expectedBasis: ['source-operation'] };
}
function input(id = mediaId): ApplyPreparedVideoReviewReplicaInput {
  const dependency = registerOriginal('original', 6);
  return {
    root: {
      review: {
        workspace: materializeVideoWorkspaceProject(
          {
            ...structuredClone(template),
            aggregateId: id,
            ...(id === mediaId ? {} : { sourceMediaId: mediaId }),
            sourceAssetId: dependency.ref.assetId,
            history: [],
            cursor: 0,
          },
          'Transferred review'
        ),
        draft: null,
      },
      sourceMediaId: mediaId,
      assets: [],
    },
    operationId: `incoming-${id}`,
    sourceDigest: 'a'.repeat(64),
    spaceId,
    profileCreatedAt: 1,
    connectionGeneration: 1,
    expectedLocalGeneration: 0,
    expectedBasis: [],
    expectedWorkspaceRevision: null,
    dependencies: [dependency],
  };
}
function replacement(
  previous: ApplyPreparedVideoReviewReplicaInput
): ApplyPreparedVideoReviewReplicaInput {
  return {
    ...structuredClone(previous),
    operationId: `replace-${previous.operationId}`,
    expectedWorkspaceRevision: current(previous.root.review.workspace.aggregateId).revision,
    expectedLocalGeneration: 1,
    expectedBasis: [previous.operationId],
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  io.writes = Promise.resolve();
  io.cleanup.mockResolvedValue(undefined);
  fail = undefined;
  fixture = createReviewWorkspaceStoreFixture((name) => name === fail);
  io.db.mockResolvedValue(fixture.database);
  table('sync_capture').set('profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    enabled: true,
    spaceId,
    createdAt: 1,
    connectionGeneration: 1,
  });
});

it('admits independently saved incoming originals without publishing a duplicate review', async () => {
  const incoming = input();
  const dependency = incoming.dependencies[0]!;
  const entry = {
    ...dependency.entry,
    savedIndependently: true,
    originalSaveId: crypto.randomUUID(),
  };
  table('media_library').set(entry.id, entry);
  dependency.entry = entry;
  await applyPreparedVideoReviewReplica(incoming);
  const previous = structuredClone(fixture.rows);
  await applyPreparedVideoReviewReplica(incoming);
  expect(fixture.rows).toEqual(previous);
  expect(table('media_library').get(entry.id)).toEqual(entry);
});

it('changes the active video to B, refuses missing Undo material, and commits a retry only once', async () => {
  const id = 'project-asset:quick-project:montage';
  const initial = input(id);
  const a = initial.dependencies[0]!;
  const b = registerOriginal('replacement', 9);
  const first = {
    ...template.source,
    hasAudio: true,
    id: 'A',
    assetId: a.ref.assetId,
    mediaId: a.entry.id,
  };
  const second = {
    ...first,
    id: 'B',
    assetId: b.ref.assetId,
    mediaId: b.entry.id,
    size: b.ref.size,
    duration: 4,
  };
  const trackId = 'video';
  const sequence = createSequence(first, { clipId: 'original', occurrenceId: 'first', trackId });
  const insert = planSequenceEdit(
    sequence,
    {
      kind: 'insert',
      trackId,
      source: second,
      time: 2,
      newTrack: false,
      ripple: true,
    },
    () => crypto.randomUUID()
  )!;
  const remove = planSequenceEdit(
    insert.after,
    {
      kind: 'remove',
      trackId,
      clipId: 'original',
      ripple: true,
    },
    () => crypto.randomUUID()
  )!;
  initial.root.review.workspace = {
    ...initial.root.review.workspace,
    formatVersion: 5,
    cursor: 1,
    baseline: {
      sequence,
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
    },
    history: [
      { id: 'insert', at: 1, target: 'sequence', action: 'insert', change: insert.change },
      { id: 'remove', at: 2, target: 'sequence', action: 'remove', change: remove.change },
    ],
  };
  initial.dependencies = [a, b];
  await applyPreparedVideoReviewReplica(initial);
  const update = replacement(initial);
  update.root.sourceMediaId = second.mediaId;
  update.root.review.workspace = {
    ...update.root.review.workspace,
    cursor: 2,
    sourceMediaId: second.mediaId,
    sourceAssetId: second.assetId,
  };
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica({ ...update, dependencies: [b] })).rejects.toThrow();
  await expect(
    applyPreparedVideoReviewReplica({
      ...update,
      dependencies: [b, { ...a, expectedGeneration: a.expectedGeneration + 1 }],
    })
  ).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  fail = 'sync_capture';
  await expect(applyPreparedVideoReviewReplica(update)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  fail = undefined;
  await applyPreparedVideoReviewReplica(update);
  const accepted = current(id);
  expect(accepted.cursor).toBe(2);
  expect(
    replayReviewHistory(accepted.history, 1, accepted.source, accepted.baseline).sequence
  ).toEqual(insert.after);
  expect(
    replayReviewHistory(accepted.history, 2, accepted.source, accepted.baseline).sequence
  ).toEqual(remove.after);
  await applyPreparedVideoReviewReplica(update);
  expect(current(id)).toEqual(accepted);
  expect(table('media_library')).toEqual(before.get('media_library'));
});

it('applies default and archived reviews through native consumers without fake Library rows', async () => {
  const first = input();
  const sourceBefore = structuredClone(table('media_library'));
  expect(await applyPreparedVideoReviewReplica(first)).toEqual({
    status: 'applied',
    generation: 1,
  });
  const archiveId = 'project-asset:quick-project:archive';
  const archive = input(archiveId);
  await applyPreparedVideoReviewReplica(archive);
  expect(current(archiveId).sourceMediaId).toBe(mediaId);
  expect(table('media_library')).toEqual(sourceBefore);
  expect(current().project?.name).toBe('Transferred review');
  expect(current(archiveId).revision).toBeGreaterThan(archive.root.review.workspace.revision);
});

function exportReview(implicit = false) {
  const exportId = 'export:original';
  const candidate = input(exportId);
  const dependency = candidate.dependencies[0]!;
  const explicit = createProjectExportEntry({
    id: 'original',
    projectId: 'absent-parent',
    assetId: dependency.ref.assetId,
    size: dependency.ref.size,
    mimeType: dependency.ref.mimeType,
  });
  const { mimeType: _mime, ...legacy } = explicit;
  const projectExport = implicit ? legacy : explicit;
  const media = buildProjectExportMediaEntry(projectExport);
  table('media_library').set(exportId, media);
  table('project_exports').set(projectExport.id, projectExport);
  table('asset_owners').set(JSON.stringify(['project-export', projectExport.id, 'body']), {
    assetId: dependency.ref.assetId,
    ownerKind: 'project-export',
    ownerId: projectExport.id,
    role: 'body',
  });
  const rootKey = captureRootKey(spaceId, 'media', exportId);
  table('sync_capture').set(JSON.stringify(['root-state', rootKey]), {
    version: 1,
    kind: 'root-state',
    key: JSON.stringify(['root-state', rootKey]),
    createdAt: 1,
    spaceId,
    rootKind: 'media',
    rootId: exportId,
    rootKey,
    generation: 1,
    basis: ['source-operation'],
    nativeDigest: digestCapturedMediaRows({ media, projectExport, ref: dependency.ref }),
  });
  candidate.root.sourceMediaId = exportId;
  candidate.root.review.workspace.sourceMediaId = exportId;
  candidate.dependencies = [{ ...dependency, entry: media }];
  return { candidate, exportId, media, rootKey, projectExport, explicit, ref: dependency.ref };
}

it.each(['ready journal', 'current writer'])(
  'accepts the next Review after replaying a tag change on an implicit WebM export (%s)',
  async (path) => {
    const { candidate, exportId, media, rootKey, projectExport, explicit, ref } =
      exportReview(true);
    await applyPreparedVideoReviewReplica(candidate);
    const reviewState = structuredClone(table('sync_capture').get(stateKey(exportId)));
    const tagged = { ...media, tags: ['work'] };
    const operationId = 'tag-export';
    const journal = {
      journalId: '00000000-0000-4000-8000-000000000001',
      domain: syncReplicaPublicationAdapter.domain,
      createdAt: 1,
      assetRefs: [ref],
      payload: {
        kind: 'media',
        input: {
          spaceId,
          profileCreatedAt: 1,
          connectionGeneration: 1,
          expectedBasis: ['source-operation'],
          expectedLocalGeneration: 1,
          operationId,
          sourceDigest: 'b'.repeat(64),
          rows: {
            media: tagged,
            ref,
            projectExport: path === 'ready journal' ? projectExport : explicit,
          },
        },
      },
    };
    // A competing native change after preparation still invalidates the accepted predecessor.
    table('project_exports').set(projectExport.id, explicit);
    const before = structuredClone(fixture.rows);
    await expect(publishPreparedReplicaJournal(journal)).rejects.toThrow('source-changed');
    expect(fixture.rows).toEqual(before);
    table('project_exports').set(projectExport.id, projectExport);
    const changed = structuredClone(journal);
    changed.payload.input.rows.projectExport.duration += 1;
    const original = structuredClone(fixture.rows);
    await expect(publishPreparedReplicaJournal(changed)).rejects.toMatchObject({
      name: 'SupersededAssetPublicationError',
    });
    expect(fixture.rows).toEqual(original);
    await publishPreparedReplicaJournal(journal);
    const committed = structuredClone(fixture.rows);
    await publishPreparedReplicaJournal(journal);
    expect(fixture.rows).toEqual(committed);
    expect(table('project_exports').get(projectExport.id)).toEqual(projectExport);
    expect(table('media_library').get(exportId)).toMatchObject(tagged);
    expect(table('sync_capture').get(stateKey(exportId))).toEqual(reviewState);
    expect(table('sync_capture').get(JSON.stringify(['root-state', rootKey]))).toMatchObject({
      basis: [operationId],
      generation: 2,
      nativeDigest: digestCapturedMediaRows({ media: tagged, projectExport, ref }),
    });
    const next = replacement(candidate);
    next.dependencies = [
      { entry: tagged, ref, expectedGeneration: 2, expectedBasis: [operationId] },
    ];
    await expect(applyPreparedVideoReviewReplica(next)).resolves.toMatchObject({
      status: 'applied',
      generation: 2,
    });
    expect(current(exportId).sourceAssetId).toBe(ref.assetId);
  }
);

it('preserves accepted Review versions across export renames without trusting local edits', async () => {
  const { candidate, exportId, media, projectExport, explicit, ref } = exportReview(true);
  await applyPreparedVideoReviewReplica(candidate);
  const archive = (id: string) => {
    const value = structuredClone(candidate);
    value.root.review.workspace.aggregateId = id;
    value.operationId = 'import-' + id;
    return value;
  };
  const shared = archive('project-asset:quick-project:shared');
  const stale = archive('project-asset:quick-project:stale');
  await applyPreparedVideoReviewReplica(shared);
  await applyPreparedVideoReviewReplica(stale);
  // A separate Review borrows this export as a private camera, outside its primary source.
  const auxiliary = input('project-asset:quick-project:camera');
  const owner = registerOriginal('independent-original', 6);
  auxiliary.root.sourceMediaId = owner.entry.id;
  const workspace = auxiliary.root.review.workspace;
  workspace.sourceMediaId = owner.entry.id;
  workspace.sourceAssetId = owner.ref.assetId;
  const camera = createProjectAssetEntry({
    id: 'camera',
    assetId: 'camera-body',
    mimeType: ref.mimeType,
    size: ref.size,
    originMediaId: exportId,
  });
  const cameraRef = {
    ...ref,
    assetId: camera.assetId,
    location: { kind: 'opfs' as const, objectKey: 'objects/camera-body' },
  };
  workspace.advanced.webcam = createQuickEditWebcam(
    'project-asset:camera',
    workspace.source,
    workspace.source
  );
  auxiliary.root.assets = [{ entry: camera, ref: cameraRef, filename: 'camera.webm' }];
  auxiliary.dependencies = [owner, candidate.dependencies[0]!];
  await applyPreparedVideoReviewReplica(auxiliary);
  const filename = 'renamed.webm';
  const renamed = { ...media, filename };
  const operationId = 'rename-export';
  const journal = {
    journalId: '00000000-0000-4000-8000-000000000001',
    domain: syncReplicaPublicationAdapter.domain,
    createdAt: 1,
    assetRefs: [ref],
    payload: {
      kind: 'media',
      input: {
        spaceId,
        profileCreatedAt: 1,
        connectionGeneration: 1,
        expectedBasis: ['source-operation'],
        expectedLocalGeneration: 1,
        operationId,
        sourceDigest: 'c'.repeat(64),
        rows: { media: renamed, ref, projectExport: { ...explicit, filename } },
      },
    },
  };
  const staleId = stale.root.review.workspace.aggregateId;
  table('video_workspace_drafts').set(staleId, {
    aggregateId: staleId,
    revision: 1,
    annotation,
    before: null,
    updatedAt: 2,
  });
  const before = structuredClone(fixture.rows);
  fail = 'sync_capture';
  await expect(publishPreparedReplicaJournal(journal)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  fail = undefined;
  await publishPreparedReplicaJournal(journal);
  const committed = structuredClone(fixture.rows);
  await publishPreparedReplicaJournal(journal);
  expect(fixture.rows).toEqual(committed);
  expect(table('project_exports').get(projectExport.id)).toEqual({ ...projectExport, filename });
  expect(table('media_library').get(exportId)).toMatchObject(renamed);
  for (const name of ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'])
    expect(table(name)).toEqual(before.get(name));
  const removeCamera = replacement(auxiliary);
  removeCamera.root.assets = [];
  removeCamera.root.review.workspace.advanced = structuredClone(template.advanced);
  removeCamera.dependencies = [owner];
  await expect(applyPreparedVideoReviewReplica(removeCamera)).resolves.toMatchObject({
    status: 'applied',
    generation: 2,
  });
  for (const value of [candidate, shared, stale]) {
    const id = value.root.review.workspace.aggregateId;
    const key = stateKey(id);
    const old = parseSyncCaptureRecord(before.get('sync_capture')!.get(key));
    if (old?.kind !== 'root-state') throw new Error('Review state missing.');
    const next = replacement(value);
    next.dependencies = [
      { entry: renamed, ref, expectedGeneration: 2, expectedBasis: [operationId] },
    ];
    if (id === staleId) {
      expect(table('sync_capture').get(key)).toEqual(old);
      await expect(applyPreparedVideoReviewReplica(next)).rejects.toThrow();
      expect(table('video_workspace_drafts').get(id)).toEqual(
        before.get('video_workspace_drafts')!.get(id)
      );
    } else {
      const updated = parseSyncCaptureRecord(table('sync_capture').get(key));
      if (updated?.kind !== 'root-state') throw new Error('Review state missing.');
      expect(updated.nativeDigest).not.toEqual(old.nativeDigest);
      expect({ ...updated, nativeDigest: old.nativeDigest }).toEqual(old);
      await expect(applyPreparedVideoReviewReplica(next)).resolves.toMatchObject({
        status: 'applied',
        generation: 2,
      });
    }
  }
});

it('applies a review of the native export media kind without requiring its parent project', async () => {
  const { candidate, exportId, media } = exportReview();
  expect(parseApplyPreparedVideoReviewReplicaInput(candidate)).not.toBeNull();
  await expect(applyPreparedVideoReviewReplica(candidate)).resolves.toMatchObject({
    status: 'applied',
  });
  expect(current(exportId).sourceMediaId).toBe(exportId);
  expect(table('video_projects').has('absent-parent')).toBe(false);
  expect(
    parseApplyPreparedVideoReviewReplicaInput({
      ...candidate,
      dependencies: [
        {
          ...candidate.dependencies[0],
          entry: { ...media, source: { kind: 'recording', recordingId: 'original' } },
        },
      ],
    })
  ).toBeNull();
});
it('rebases workspace and draft clocks and refuses a stale local writer', async () => {
  const value = input();
  value.root.review.draft = {
    aggregateId: mediaId,
    revision: 40,
    annotation,
    before: null,
    updatedAt: 1,
  };
  await applyPreparedVideoReviewReplica(value);
  const beforeRevision = current().revision;
  const next = replacement(value);
  await applyPreparedVideoReviewReplica(next);
  expect(current().revision).toBeGreaterThan(beforeRevision);
  expect(table('video_workspace_drafts').get(mediaId)).toMatchObject({ revision: 42 });
  await expect(
    commitVideoWorkspace({
      aggregateId: mediaId,
      expectedRevision: beforeRevision,
      expectedSourceAssetId: 'original-bytes',
      operation: { id: 'stale', at: 1, target: 'annotation', before: null, after: annotation },
    })
  ).rejects.toThrow();
});
it('detects uncaptured draft-only changes through the own native digest', async () => {
  const value = input();
  await applyPreparedVideoReviewReplica(value);
  const next = replacement(value);
  table('video_workspace_drafts').set(mediaId, {
    aggregateId: mediaId,
    revision: 1,
    annotation,
    before: null,
    updatedAt: 2,
  });
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(next)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});
it('refuses pending captured local edits instead of replacing their authored recovery', async () => {
  const value = input();
  await applyPreparedVideoReviewReplica(value);
  const next = replacement(value);
  await saveVideoWorkspaceDraft({
    aggregateId: mediaId,
    expectedRevision: current().revision,
    expectedSourceAssetId: 'original-bytes',
    expectedDraftRevision: null,
    annotation,
    before: null,
  });
  const state = parseSyncCaptureRecord(table('sync_capture').get(stateKey(mediaId)));
  if (!state || state.kind !== 'root-state') throw new Error('Missing captured state');
  next.expectedLocalGeneration = state.generation;
  next.expectedBasis = state.basis;
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(next)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});
it('repeats dependency admission after controlled preparation interleaving', async () => {
  const value = input();
  value.root.thumbnail = {
    entry: { assetId: mediaId, createdAt: 1, updatedAt: 1, width: 1, height: 1 },
    ref: {
      assetId: 'thumbnail',
      size: 6,
      mimeType: 'image/png',
      createdAt: 1,
      sha256: null,
      location: { kind: 'opfs', objectKey: 'objects/thumbnail' },
    },
  };
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  io.read.mockImplementation(async () => {
    entered();
    await paused;
    return new File(['123456'], 'thumbnail', { type: 'image/png' });
  });
  const applying = applyPreparedVideoReviewReplica(value);
  await started;
  table('asset_owners').delete(JSON.stringify(['project-asset', 'original', 'body']));
  const before = structuredClone(fixture.rows);
  release();
  await expect(applying).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});
it('acknowledges receipt replay before reading unavailable thumbnail bytes', async () => {
  const value = input();
  value.root.thumbnail = {
    entry: { assetId: mediaId, createdAt: 1, updatedAt: 1, width: 1, height: 1 },
    ref: {
      assetId: 'thumbnail',
      size: 6,
      mimeType: 'image/png',
      createdAt: 1,
      sha256: null,
      location: { kind: 'opfs', objectKey: 'objects/thumbnail' },
    },
  };
  io.read.mockResolvedValue(new File(['123456'], 'thumbnail', { type: 'image/png' }));
  await applyPreparedVideoReviewReplica(value);
  io.read.mockRejectedValue(new Error('Staged bytes retired'));
  expect(await applyPreparedVideoReviewReplica(value)).toEqual({
    status: 'duplicate',
    generation: 1,
  });
  expect(io.read).toHaveBeenCalledTimes(1);
});
it('rolls back native publication when provenance cannot be committed', async () => {
  const value = input();
  const before = structuredClone(fixture.rows);
  fail = 'sync_capture';
  await expect(applyPreparedVideoReviewReplica(value)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  fail = undefined;
  expect(await applyPreparedVideoReviewReplica(value)).toEqual({
    status: 'applied',
    generation: 1,
  });
});
it('rejects private asset identity collisions without overwriting another authored review', async () => {
  const value = input();
  const entry = createProjectAssetEntry({ id: 'private', assetId: 'private-bytes', size: 6 });
  const ref: AssetRef = {
    assetId: entry.assetId,
    size: 6,
    mimeType: entry.mimeType,
    createdAt: 1,
    sha256: null,
    location: { kind: 'opfs', objectKey: 'objects/private-bytes' },
  };
  value.root.assets = [{ entry, ref, filename: 'private.png' }];
  value.root.review.workspace.advanced.background = updateQuickEditBackground(
    value.root.review.workspace.advanced.background,
    { enabled: true, type: 'image', assetId: 'project-asset:private' }
  );
  table('project_assets').set(entry.id, entry);
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(value)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});
it('restores a deleted graveyard identity above its surviving revision fence', async () => {
  // Scope native locks to this in-memory profile. Node shares its LockManager across workers.
  const scope = 'review-replica:' + crypto.randomUUID() + ':';
  const locks = navigator.locks;
  vi.stubGlobal('navigator', {
    locks: {
      request: (name: string, ...args: unknown[]) =>
        Reflect.apply(locks.request, locks, [scope + name, ...args]),
    },
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const value = input();
  await applyPreparedVideoReviewReplica(value);
  const revision = current().revision;
  const before = structuredClone(fixture.rows);
  const reader = await acquireAssetResourceSession();
  try {
    await expect(deleteVideoWorkspaceProject(mediaId, revision)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(fixture.rows).toEqual(before);
  } finally {
    await reader.release();
  }
  await deleteVideoWorkspaceProject(mediaId, revision);
  const state = parseSyncCaptureRecord(table('sync_capture').get(stateKey(mediaId)));
  if (!state || state.kind !== 'root-state') throw new Error('Missing graveyard');
  // Model delivery of the completed outgoing tombstone; causal state is retained.
  for (const [key, raw] of table('sync_capture'))
    if (raw && typeof raw === 'object' && 'kind' in raw && raw.kind === 'sync-operation')
      table('sync_capture').delete(key);
  const restore = {
    ...value,
    operationId: 'restore-graveyard',
    expectedWorkspaceRevision: null,
    expectedLocalGeneration: 2,
    expectedBasis: state.basis,
  };
  await applyPreparedVideoReviewReplica(restore);
  expect(current().revision).toBeGreaterThan(revision);
});
it('rejects unsupported and incomplete dependency declarations at the receiving boundary', () => {
  const value = input();
  expect(parseApplyPreparedVideoReviewReplicaInput({ ...value, dependencies: [] })).toBeNull();
  expect(
    parseApplyPreparedVideoReviewReplicaInput({
      ...value,
      dependencies: [...value.dependencies, value.dependencies[0]],
    })
  ).toBeNull();
  expect(
    parseApplyPreparedVideoReviewReplicaInput({
      ...value,
      dependencies: [
        {
          ...value.dependencies[0],
          entry: {
            ...value.dependencies[0]!.entry,
            source: { kind: 'recording', recordingId: 'unsupported' },
          },
        },
      ],
    })
  ).toBeNull();
});

it('admits only one of two parallel replacements against the same absent predecessor', async () => {
  const value = input();
  const result = await Promise.allSettled([
    applyPreparedVideoReviewReplica(value),
    applyPreparedVideoReviewReplica({ ...value, operationId: 'competing-command' }),
  ]);
  expect(result.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(current().project?.name).toBe('Transferred review');
});

it('publishes private resource ownership and its nested review without a Library mirror', async () => {
  const value = input('project-asset:quick-project:private-parent');
  const entry = createProjectAssetEntry({
    id: 'private-video',
    assetId: 'private-video-bytes',
    size: 6,
    mimeType: 'video/webm',
  });
  const ref: AssetRef = {
    assetId: entry.assetId,
    size: entry.size,
    mimeType: entry.mimeType,
    createdAt: 1,
    sha256: null,
    location: { kind: 'opfs', objectKey: 'objects/private-video-bytes' },
  };
  const nested = materializeVideoWorkspaceProject(
    {
      ...structuredClone(template),
      aggregateId: 'project-asset:private-video',
      sourceAssetId: ref.assetId,
      history: [],
      cursor: 0,
    },
    'Private child'
  );
  value.root.assets = [
    { entry, ref, filename: 'private.webm', videoReview: { workspace: nested, draft: null } },
  ];
  value.root.review.workspace.advanced.background = updateQuickEditBackground(
    value.root.review.workspace.advanced.background,
    { enabled: true, type: 'image', assetId: 'project-asset:private-video' }
  );
  await applyPreparedVideoReviewReplica(value);
  expect(current('project-asset:private-video').project?.name).toBe('Private child');
  expect(table('media_library').has('project-asset:private-video')).toBe(false);
  expect(
    table('asset_owners').get(JSON.stringify(['project-asset', entry.id, 'body']))
  ).toMatchObject({ assetId: ref.assetId });
});

it('publishes a reachable private review cycle once without creating Library mirrors', async () => {
  const value = input('project-asset:quick-project:cycle-parent');
  const resource = (id: string, linked: string) => {
    const entry = createProjectAssetEntry({
      id,
      assetId: `${id}-bytes`,
      size: 6,
      mimeType: 'video/webm',
    });
    const ref: AssetRef = {
      assetId: entry.assetId,
      size: 6,
      mimeType: entry.mimeType,
      createdAt: 1,
      sha256: null,
      location: { kind: 'opfs', objectKey: `objects/${entry.assetId}` },
    };
    const workspace = materializeVideoWorkspaceProject(
      {
        ...structuredClone(template),
        aggregateId: `project-asset:${id}`,
        sourceAssetId: ref.assetId,
        history: [],
        cursor: 0,
      },
      id
    );
    workspace.advanced.background = updateQuickEditBackground(workspace.advanced.background, {
      enabled: true,
      type: 'image',
      assetId: `project-asset:${linked}`,
    });
    return { entry, ref, filename: `${id}.webm`, videoReview: { workspace, draft: null } };
  };
  value.root.assets = [resource('cycle-b', 'cycle-c'), resource('cycle-c', 'cycle-b')];
  value.root.review.workspace.advanced.background = updateQuickEditBackground(
    value.root.review.workspace.advanced.background,
    { enabled: true, type: 'image', assetId: 'project-asset:cycle-b' }
  );
  expect(await applyPreparedVideoReviewReplica(value)).toEqual({
    status: 'applied',
    generation: 1,
  });
  expect(current('project-asset:cycle-b').advanced.background).toMatchObject({
    type: 'image',
    assetId: 'project-asset:cycle-c',
  });
  expect(current('project-asset:cycle-c').advanced.background).toMatchObject({
    type: 'image',
    assetId: 'project-asset:cycle-b',
  });
  expect(table('media_library').has('project-asset:cycle-b')).toBe(false);
  expect(table('media_library').has('project-asset:cycle-c')).toBe(false);
  expect(
    [...table('asset_owners').values()].filter(
      (raw) =>
        raw &&
        typeof raw === 'object' &&
        'ownerId' in raw &&
        (raw.ownerId === 'cycle-b' || raw.ownerId === 'cycle-c')
    )
  ).toHaveLength(2);
  const before = structuredClone(fixture.rows);
  expect(await applyPreparedVideoReviewReplica(value)).toEqual({
    status: 'duplicate',
    generation: 1,
  });
  expect(fixture.rows).toEqual(before);
});

it('preserves decoder codec metadata without changing the original byte declaration', async () => {
  const value = input();
  value.root.review.workspace.source.mimeType = 'video/webm; codecs="vp8, opus"';
  expect(await applyPreparedVideoReviewReplica(value)).toEqual({
    status: 'applied',
    generation: 1,
  });
  expect(current().source.mimeType).toBe('video/webm; codecs="vp8, opus"');
  expect(table('asset_refs').get('original-bytes')).toMatchObject({ mimeType: 'video/webm' });
  const invalid = replacement(value);
  invalid.root.review.workspace.source.mimeType = 'video/mp4; codecs="avc1"';
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(invalid)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
});

it.each([false, true])(
  'applies an independent saved recording review and replays before source reads (archive=%s)',
  async (archived) => {
    const candidate = input();
    const dependency = candidate.dependencies[0]!;
    const recording = parseRecordingEntry({
      id: 'recording-review-source',
      assetId: dependency.ref.assetId,
      filename: 'Recording.webm',
      mimeType: dependency.ref.mimeType,
      size: dependency.ref.size,
      createdAt: 1,
    });
    if (!recording) throw new Error('Invalid recording fixture.');
    const media = buildRecordingMediaEntry(recording);
    table('project_assets').delete('original');
    table('asset_owners').delete(JSON.stringify(['project-asset', 'original', 'body']));
    table('recordings').set(recording.id, recording);
    table('media_library').set(media.id, media);
    table('asset_owners').set(JSON.stringify(['recording', recording.id, 'body']), {
      assetId: recording.assetId,
      ownerKind: 'recording',
      ownerId: recording.id,
      role: 'body',
    });
    const originalKey = captureRootKey(spaceId, 'media', media.id);
    table('sync_capture').set(JSON.stringify(['root-state', originalKey]), {
      version: 1,
      kind: 'root-state',
      key: JSON.stringify(['root-state', originalKey]),
      createdAt: 1,
      spaceId,
      rootKind: 'media',
      rootId: media.id,
      rootKey: originalKey,
      generation: 1,
      basis: ['source-operation'],
      nativeDigest: digestCapturedMediaRows({
        media,
        recording,
        ref: dependency.ref,
        telemetry: null,
      }),
    });
    const id = archived ? 'recording:quick-project:received' : media.id;
    candidate.root.sourceMediaId = media.id;
    candidate.root.review.workspace.aggregateId = id;
    candidate.root.review.workspace.sourceMediaId = media.id;
    candidate.dependencies = [{ ...dependency, entry: media }];
    candidate.operationId = `incoming-${id}`;
    await expect(applyPreparedVideoReviewReplica(candidate)).resolves.toMatchObject({
      status: 'applied',
    });
    expect(current(id).sourceAssetId).toBe(recording.assetId);
    expect(current(id).sourceMediaId).toBe(media.id);
    expect(table('media_library').has(id)).toBe(!archived);
    table('recordings').delete(recording.id);
    await expect(applyPreparedVideoReviewReplica(candidate)).resolves.toMatchObject({
      status: 'duplicate',
    });
  }
);

it('checks authorization before mutation and replays committed results after pause', async () => {
  const value = input();
  const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
  value.authorization = authorization;
  const connection = {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding: {
      provider: 'webdav',
      rootUrl: 'https://dav.example.test/root/',
      accountId: 'alice',
      spaceId: spaceId,
      profileCreatedAt: 1,
      connectionGeneration: 1,
    },
    identity: authorization,
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  };
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(value)).rejects.toThrow('admission refused');
  expect(fixture.rows).toEqual(before);
  table('sync_connection').set('connection', connection);
  await expect(applyPreparedVideoReviewReplica(value)).resolves.toMatchObject({
    status: 'applied',
  });
  table('sync_connection').set('connection', {
    ...connection,
    identity: { ...authorization, revision: 2 },
    phase: 'paused',
  });
  const committed = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(value)).resolves.toMatchObject({
    status: 'duplicate',
  });
  expect(fixture.rows).toEqual(committed);
});

it('refuses a pending checkpoint before the first causal review state', async () => {
  const candidate = input();
  const tx = fixture.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'video-review', rootId: candidate.root.review.workspace.aggregateId },
    2
  );
  await tx.done;
  expect(pending).not.toBeNull();
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(candidate)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = fixture.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyPreparedVideoReviewReplica(candidate)).resolves.toMatchObject({
    status: 'applied',
  });
});

it('refuses pending work with unchanged causal generation and native digest', async () => {
  const first = input();
  await applyPreparedVideoReviewReplica(first);
  const next = replacement(first);
  const tx = fixture.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'video-review', rootId: first.root.review.workspace.aggregateId },
    2
  );
  await tx.done;
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(next)).rejects.toThrow();
  expect(fixture.rows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = fixture.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyPreparedVideoReviewReplica(next)).resolves.toMatchObject({ status: 'applied' });
});

const speed = SpeedRamp.create(
  { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
  { mode: 'speed', rate: 4 }
).store();

async function nativeSnapshot(id: string) {
  const tx = fixture.database.transaction([...fixture.rows.keys()], 'readonly');
  const snapshot = await readArchiveSnapshot(
    tx as unknown as Parameters<typeof readArchiveSnapshot>[0],
    id,
    readSpeedRamps
  );
  if (!snapshot) throw new Error('Review project is missing.');
  return snapshot;
}

it('admits one ramp successor and rejects local draft, cover and competing revision races before receipt', async () => {
  const id = 'project-asset:quick-project:linked';
  const base = input(id);
  base.root.review.workspace.source.duration = 12;
  base.root.thumbnail = {
    entry: { assetId: id, createdAt: 1, updatedAt: 1, width: 1, height: 1 },
    ref: {
      assetId: 'cover',
      size: 6,
      mimeType: 'image/png',
      createdAt: 1,
      sha256: null,
      location: { kind: 'opfs', objectKey: 'objects/cover' },
    },
  };
  io.read.mockResolvedValue(new File(['author'], 'cover', { type: 'image/png' }));
  await applyPreparedVideoReviewReplica(base);
  const next = replacement(base);
  delete next.root.thumbnail;
  next.root.review.workspace = {
    ...next.root.review.workspace,
    formatVersion: 6,
    baseline: {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
    },
    history: [
      {
        id: 'speed-op',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed',
          kind: 'speed',
          start: 2,
          end: 10,
          requestedStart: 2,
          requestedEnd: 10,
          rate: 4,
          audio: 'speed',
          ramp: speed,
        },
      },
    ],
    cursor: 1,
  };
  const draft = { aggregateId: id, revision: 1, annotation, before: null, updatedAt: 2 };
  next.root.review.draft = draft;
  const previous = structuredClone(fixture.rows);
  const cover = parseMediaThumbnailEntry(table('thumbnails').get(id));
  if (!cover) throw new Error('Review cover is missing.');
  expect(cover).toMatchObject({ assetId: id, width: 1 });
  for (const [name, local] of [
    ['video_workspace_drafts', draft],
    ['thumbnails', { ...cover, updatedAt: 10, generatorVersion: 2 }],
  ] as const) {
    table(name).set(id, local);
    const before = structuredClone(fixture.rows);
    await expect(applyPreparedVideoReviewReplica(next)).rejects.toMatchObject({
      name: 'SupersededAssetPublicationError',
    });
    expect(fixture.rows).toEqual(before);
    if (name === 'thumbnails') table(name).set(id, cover);
    else table(name).delete(id);
  }
  fail = 'sync_capture';
  await expect(applyPreparedVideoReviewReplica(next)).rejects.toThrow('No space');
  expect(fixture.rows).toEqual(previous);
  fail = undefined;
  const competing = { ...next, operationId: 'concurrent' };
  const results = await Promise.allSettled(
    [next, competing].map((value) => applyPreparedVideoReviewReplica(value))
  );
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  const accepted = results[0]!.status === 'fulfilled' ? next : competing;
  const stored = await nativeSnapshot(id);
  expect(stored.workspace.history).toEqual(next.root.review.workspace.history);
  expect(stored.draft?.annotation).toEqual(annotation);
  expect(table('video_workspaces').get(id)).toMatchObject({ formatVersion: 9 });
  expect(table('thumbnails').get(id)).toEqual(cover);
  expect(table('sync_capture').get(stateKey(id))).toMatchObject({
    generation: 2,
    basis: [accepted.operationId],
  });
  expect(await applyPreparedVideoReviewReplica(accepted)).toEqual({
    status: 'duplicate',
    generation: 2,
  });
  expect(await nativeSnapshot(id)).toEqual(stored);
});

it('keeps a ramp sequence and its redo originals across receipt replay and a downgrade attempt', async () => {
  const id = 'project-asset:quick-project:redo';
  const incoming = input(id);
  const a = incoming.dependencies[0]!;
  const b = registerOriginal('second', 9);
  const source = (item: typeof a) => ({
    ...template.source,
    duration: 12,
    size: item.ref.size,
    hasAudio: true,
    id: item.ref.assetId,
    mediaId: item.entry.id,
    assetId: item.ref.assetId,
  });
  const sequence = sequenceWithSources(0, source(a), source(b));
  const before = replayReviewHistory(
    sequence.history,
    2,
    sequence.source,
    sequence.baseline
  ).sequence!;
  const track = before.tracks[0]!;
  const clip = { ...track.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp: speed };
  const change = differenceOfSequence(before, { ...before, tracks: [{ ...track, clips: [clip] }] });
  const legacy = { ...sequence, aggregateId: id };
  incoming.root.review.workspace = {
    ...legacy,
    formatVersion: 7,
    history: [
      ...legacy.history,
      { id: 'ramp', target: 'sequence', action: 'speed', at: 3, change },
    ],
  };
  const original = structuredClone(fixture.rows);
  await expect(applyPreparedVideoReviewReplica(incoming)).rejects.toThrow();
  expect(fixture.rows).toEqual(original);
  incoming.dependencies = [a, b];
  expect(await applyPreparedVideoReviewReplica(incoming)).toEqual({
    status: 'applied',
    generation: 1,
  });
  const { workspace } = await nativeSnapshot(id);
  expect(table('video_workspaces').get(id)).toMatchObject({ formatVersion: 10 });
  expect(workspace.cursor).toBe(0);
  expect(
    replayReviewHistory(workspace.history, 3, workspace.source, workspace.baseline).sequence
      ?.tracks[0]?.clips[0]?.ramp
  ).toEqual(speed);
  const admitted = structuredClone(fixture.rows);
  const downgrade = {
    ...incoming,
    operationId: 'older-client',
    expectedLocalGeneration: 1,
    expectedBasis: [incoming.operationId],
    expectedWorkspaceRevision: workspace.revision,
    root: { ...incoming.root, review: { workspace: legacy, draft: null } },
  };
  await expect(applyPreparedVideoReviewReplica(downgrade)).rejects.toMatchObject({
    name: 'SupersededAssetPublicationError',
  });
  expect(await applyPreparedVideoReviewReplica(incoming)).toEqual({
    status: 'duplicate',
    generation: 1,
  });
  expect(fixture.rows).toEqual(admitted);
});
