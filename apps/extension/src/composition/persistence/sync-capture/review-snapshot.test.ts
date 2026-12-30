import { readValidAnimationSnapshot } from '../effect-bundles/fixture.test-support';
import { parseRecordingEntry } from '../recordings/index.guards';
import { buildRecordingMediaEntry } from '../media-library/entry-mapping';
import { expect, it } from 'vitest';
import { createReviewWorkspaceStoreFixture } from '../review-workspaces/store.test-support';
import {
  workspace as template,
  sequenceWithSources,
  annotation,
} from '../review-workspaces/backup-restore.test-support';
import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { createReviewPrivacy } from '../../../features/video/review/annotation-effects/shape';
import type { RampWorkspace, VideoWorkspace } from '../review-workspaces/contracts';
import { replaceRampWorkspaceStorage, replaceWorkspaceStorage } from '../review-workspaces/storage';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createProjectExportEntry,
} from '../projects/index.test-support';
import type { StoredProjectAssetEntry } from '../projects/contracts';
import type { AssetRef } from '../assets/contracts';
import { updateQuickEditBackground } from '../../../features/video/review/advanced/background';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { createQuickEditAdvancedContent } from '../../../features/video/review/advanced/defaults';
import { createSequence } from '../../../features/video/review/montage/clips';
import {
  differenceOfSequence,
  planSequenceEdit,
} from '../../../features/video/review/montage/history';
import { captureVideoReviewInTransaction } from './capture';
import { collectSyncCaptureClaims } from './claims';
import { collectNativeOutgoingAssetRefs } from './outgoing';
import {
  createReviewAdvancedContentOperation,
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import {
  capturedReviewMediaIds,
  digestCapturedVideoReviewRows,
  freezeVideoReviewInTransaction,
  parseCapturedVideoReviewRows,
} from './review-snapshot';

function fixture() {
  const fixture = createReviewWorkspaceStoreFixture(() => false);
  const stores = [...fixture.rows.keys()];
  const tx = () =>
    fixture.database.transaction(stores, 'readonly') as unknown as Parameters<
      typeof freezeVideoReviewInTransaction
    >[0];
  const seed = (store: string, id: string, value: unknown) =>
    fixture.rows.get(store)!.set(id, value);
  const asset = (id: string, mimeType = 'image/png', size = 6) => {
    const entry = createProjectAssetEntry({ id, assetId: `bytes-${id}`, mimeType, size });
    const ref: AssetRef = {
      assetId: entry.assetId,
      size,
      mimeType,
      createdAt: 1,
      sha256: null,
      location: { kind: 'opfs', objectKey: `objects/${entry.assetId}` },
    };
    seed('project_assets', id, entry);
    seed('asset_refs', ref.assetId, ref);
    seed('asset_owners', JSON.stringify(['project-asset', id, 'body']), {
      ownerKind: 'project-asset',
      ownerId: id,
      role: 'body',
      assetId: entry.assetId,
    });
    return entry;
  };
  const original = asset('original', 'video/webm');
  const mediaId = `project-asset:${original.id}`;
  seed(
    'media_library',
    mediaId,
    createMediaLibraryEntry({
      id: mediaId,
      kind: 'video',
      mimeType: original.mimeType,
      size: original.size,
      source: { kind: 'project-asset', projectAssetId: original.id },
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  const workspace = (id = mediaId, source = original): VideoWorkspace =>
    materializeVideoWorkspaceProject(
      {
        ...structuredClone(template),
        aggregateId: id,
        sourceAssetId: source.assetId,
        ...(id === mediaId || id === `project-asset:${source.id}`
          ? {}
          : { sourceMediaId: mediaId }),
        source: { ...template.source, mimeType: source.mimeType, size: source.size },
        history: [],
        cursor: 0,
      },
      id
    );
  const save = (value: VideoWorkspace) => {
    expect(parseVideoWorkspace(value)).not.toBeNull();
    seed('video_workspaces', value.aggregateId, value);
  };
  save(workspace());
  return { ...fixture, seed, asset, tx, workspace, save, mediaId, original };
}

function withImage(workspace: VideoWorkspace, asset: StoredProjectAssetEntry): VideoWorkspace {
  return {
    ...workspace,
    advanced: {
      ...workspace.advanced,
      background: updateQuickEditBackground(workspace.advanced.background, {
        enabled: true,
        type: 'image',
        assetId: `project-asset:${asset.id}`,
      }),
    },
  };
}

it('detaches the complete default and archived review graph', async () => {
  const f = fixture();
  const image = f.asset('image');
  const archive = withImage(f.workspace('project-asset:quick-project:archive'), image);
  f.save(archive);
  f.seed('video_workspace_drafts', archive.aggregateId, {
    aggregateId: archive.aggregateId,
    revision: 1,
    annotation,
    before: null,
    updatedAt: 3,
  });
  const defaultRows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  const archived = await freezeVideoReviewInTransaction(f.tx(), archive.aggregateId);
  expect(archived.review.workspace.sourceMediaId).toBe(f.mediaId);
  expect(f.rows.get('media_library')!.has(archive.aggregateId)).toBe(false);
  expect(defaultRows.assets).toEqual([]);
  expect(archived.assets).toEqual([image]);
  const digest = digestCapturedVideoReviewRows(archived);
  archive.project!.name = 'Changed after capture';
  image.assetId = 'replacement';
  f.rows.get('video_workspace_drafts')!.clear();
  expect(archived.review.workspace.project!.name).not.toBe(archive.project!.name);
  expect(archived.review.draft?.annotation.text).toBe(annotation.text);
  expect(digestCapturedVideoReviewRows(archived)).toBe(digest);
  const parsed = parseCapturedVideoReviewRows(archived)!;
  parsed.review.workspace.project!.name = 'Changed parsed result';
  expect(digestCapturedVideoReviewRows(archived)).toBe(digest);
});

it('rejects a changed source binding and unresolved resources', async () => {
  const f = fixture();
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(
    parseCapturedVideoReviewRows({
      ...rows,
      source: {
        ...rows.source,
        projectAsset: { ...rows.source.projectAsset, assetId: 'foreign-bytes' },
      },
    })
  ).toBeNull();
  const image = f.asset('image');
  f.save(withImage(f.workspace(), image));
  f.rows.get('asset_refs')!.delete(image.assetId);
  await expect(freezeVideoReviewInTransaction(f.tx(), f.mediaId)).rejects.toThrow();
});

it('rejects missing, duplicate and extra supplementary refs', async () => {
  const f = fixture();
  const image = f.asset('image');
  f.save(withImage(f.workspace(), image));
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(parseCapturedVideoReviewRows({ ...rows, refs: [] })).toBeNull();
  expect(parseCapturedVideoReviewRows({ ...rows, refs: [...rows.refs, rows.refs[0]] })).toBeNull();
  expect(
    parseCapturedVideoReviewRows({ ...rows, refs: [...rows.refs, rows.source.ref] })
  ).toBeNull();
  expect(
    parseCapturedVideoReviewRows({ ...rows, assets: [...rows.assets, rows.source.projectAsset] })
  ).toBeNull();
});

it('retains exact export origin rows for private supplementary resources without a parent project', async () => {
  const f = fixture();
  const resource = f.asset('supplementary-export', 'video/webm');
  const exported = createProjectExportEntry({
    id: 'origin-export',
    projectId: 'absent-project',
    assetId: resource.assetId,
    size: resource.size,
    mimeType: resource.mimeType,
  });
  f.rows.get('project_exports')!.set(exported.id, exported);
  f.rows
    .get('project_assets')!
    .set(resource.id, { ...resource, originMediaId: `export:${exported.id}` });
  f.rows.get('asset_owners')!.set(JSON.stringify(['project-export', exported.id, 'body']), {
    ownerKind: 'project-export',
    ownerId: exported.id,
    role: 'body',
    assetId: exported.assetId,
  });
  f.rows.get('media_library')!.set(
    `export:${exported.id}`,
    createMediaLibraryEntry({
      id: `export:${exported.id}`,
      kind: 'video',
      source: { kind: 'project-export', exportId: exported.id, projectId: exported.projectId },
      mimeType: resource.mimeType,
      size: resource.size,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  const workspace = f.workspace();
  f.save({
    ...workspace,
    advanced: {
      ...workspace.advanced,
      webcam: createQuickEditWebcam(
        `project-asset:${resource.id}`,
        workspace.source,
        workspace.source
      ),
    },
  });
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  expect(rows.projectExports).toEqual([exported]);
  expect(rows.media.map((entry) => entry.id)).toContain(`export:${exported.id}`);
  expect(parseCapturedVideoReviewRows({ ...rows, projectExports: [] })).toBeNull();
  expect(
    parseCapturedVideoReviewRows({ ...rows, projectExports: [exported, exported] })
  ).toBeNull();
  f.rows.get('asset_owners')!.set(JSON.stringify(['project-export', exported.id, 'body']), {
    ownerKind: 'project-export',
    ownerId: exported.id,
    role: 'body',
    assetId: 'foreign',
  });
  await expect(freezeVideoReviewInTransaction(f.tx(), f.mediaId)).rejects.toThrow('ownership');
});

it('retains disabled and redo-only resources', async () => {
  const f = fixture();
  const disabled = f.asset('disabled');
  const redo = f.asset('redo');
  const workspace = withImage(f.workspace(), disabled);
  workspace.advanced.background = updateQuickEditBackground(workspace.advanced.background, {
    enabled: false,
  });
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  const after = {
    ...before,
    background: updateQuickEditBackground(before.background, {
      enabled: true,
      type: 'image',
      assetId: `project-asset:${redo.id}`,
    }),
  };
  const operation = createReviewAdvancedContentOperation({
    id: 'redo-background',
    at: 4,
    before,
    after,
  });
  expect(operation).not.toBeNull();
  if (!operation) throw new Error('Invalid test operation');
  workspace.history = [operation];
  f.save(workspace);
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(rows.assets.map((asset) => asset.id).sort()).toEqual(['disabled', 'redo']);
  expect(rows.review.workspace.cursor).toBe(0);
});

it('retains nested private review resources and terminates resource cycles', async () => {
  const f = fixture();
  const first = f.asset('first', 'video/webm');
  const second = f.asset('second', 'video/webm');
  f.save(withImage(f.workspace(), first));
  f.save(withImage(f.workspace(`project-asset:${first.id}`, first), second));
  f.save(withImage(f.workspace(`project-asset:${second.id}`, second), first));
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(rows.assets.map((asset) => asset.id).sort()).toEqual(['first', 'second']);
  expect(rows.privateReviews).toHaveLength(2);
  expect(
    parseCapturedVideoReviewRows({ ...rows, privateReviews: [...rows.privateReviews, rows.review] })
  ).toBeNull();
});

it('keeps a published supplementary review independent', async () => {
  const f = fixture();
  const video = f.asset('published', 'video/webm');
  const image = f.asset('private-image');
  f.save(withImage(f.workspace(), video));
  f.save(withImage(f.workspace(`project-asset:${video.id}`, video), image));
  f.seed(
    'media_library',
    `project-asset:${video.id}`,
    createMediaLibraryEntry({
      id: `project-asset:${video.id}`,
      kind: 'video',
      mimeType: video.mimeType,
      size: video.size,
      source: { kind: 'project-asset', projectAssetId: video.id },
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(rows.assets.map((asset) => asset.id)).toEqual(['published']);
  expect(rows.media.map((entry) => entry.id)).toEqual(['project-asset:published']);
  expect(rows.privateReviews).toEqual([]);
});

it('refuses unsupported recording identity and foreign resource ownership', async () => {
  const f = fixture();
  const media = f.rows.get('media_library')!.get(f.mediaId);
  f.seed(
    'media_library',
    f.mediaId,
    createMediaLibraryEntry({
      id: f.mediaId,
      source: { kind: 'recording', recordingId: 'unsupported' },
    })
  );
  await expect(freezeVideoReviewInTransaction(f.tx(), f.mediaId)).rejects.toThrow();
  f.seed('media_library', f.mediaId, media);
  f.seed('asset_owners', JSON.stringify(['project-asset', f.original.id, 'body']), {
    ownerKind: 'project-asset',
    ownerId: 'foreign',
    role: 'body',
    assetId: f.original.assetId,
  });
  await expect(freezeVideoReviewInTransaction(f.tx(), f.mediaId)).rejects.toThrow('ownership');
});

it('freezes each retained original once through redo, B-only and compaction without the former A', async () => {
  const f = fixture();
  const original = f.workspace('project-asset:quick-project:montage');
  const second = f.asset('second', 'video/webm', 9);
  const mediaId = 'project-asset:second';
  f.seed(
    'media_library',
    mediaId,
    createMediaLibraryEntry({
      id: mediaId,
      kind: 'video',
      mimeType: second.mimeType,
      size: second.size,
      source: { kind: 'project-asset', projectAssetId: second.id },
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  const first = {
    ...original.source,
    id: 'A',
    mediaId: f.mediaId,
    assetId: f.original.assetId,
    hasAudio: true,
  };
  const source = {
    ...first,
    id: 'B',
    mediaId,
    assetId: second.assetId,
    size: second.size,
    duration: 4,
  };
  const initial = createSequence(first, { clipId: 'a', occurrenceId: 'one', trackId: 'screen' });
  let serial = 0;
  const ids = () => 'item-' + ++serial;
  const insert = planSequenceEdit(
    initial,
    {
      kind: 'insert',
      trackId: 'screen',
      source,
      time: 2,
      newTrack: false,
      ripple: true,
    },
    ids
  )!;
  const remove = planSequenceEdit(
    insert.after,
    {
      kind: 'remove',
      trackId: 'screen',
      clipId: 'a',
      ripple: true,
    },
    ids
  )!;
  const workspace: VideoWorkspace = {
    ...original,
    formatVersion: 5,
    baseline: {
      annotations: [],
      edits: [],
      canvasComments: [],
      advancedContent: createQuickEditAdvancedContent(),
      sequence: initial,
    },
    history: [
      { id: 'append', at: 1, target: 'sequence', action: 'insert', change: insert.change },
      { id: 'remove', at: 2, target: 'sequence', action: 'remove', change: remove.change },
    ],
  };
  async function save(next: VideoWorkspace) {
    const tx = f.database.transaction([...f.rows.keys()], 'readwrite');
    await replaceWorkspaceStorage(tx, next, []);
    await tx.done;
    return freezeVideoReviewInTransaction(f.tx(), next.aggregateId);
  }
  const draft = {
    aggregateId: workspace.aggregateId,
    revision: 1,
    annotation: { id: 'tail', text: 'on B', anchor: { kind: 'point' as const, time: 3 } },
    before: null,
    updatedAt: 3,
  };
  f.seed('video_workspace_drafts', workspace.aggregateId, draft);
  const redo = await save(workspace);
  expect(redo.review.draft).toEqual(draft);
  expect(parseCapturedVideoReviewRows(redo)?.review.draft).toEqual(draft);
  expect(capturedReviewMediaIds(redo)).toEqual([f.mediaId, mediaId]);
  const retained = await save({ ...workspace, cursor: 2 });
  expect(capturedReviewMediaIds(retained)).toEqual([mediaId, f.mediaId]);
  expect(retained.source.ref.assetId).toBe(second.assetId);
  expect(retained.reviewSources?.[0]?.ref.assetId).toBe(first.assetId);
  f.seed('sync_capture', 'profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled: true,
    spaceId: 'montage-space',
    connectionGeneration: 1,
  });
  const tx = f.database.transaction([...f.rows.keys()], 'readwrite');
  const captured = await captureVideoReviewInTransaction(
    tx as unknown as Parameters<typeof captureVideoReviewInTransaction>[0],
    workspace.aggregateId,
    { checkpoint: 'freeze' }
  );
  await tx.done;
  if (captured?.phase !== 'native' || captured.change.kind !== 'video-review')
    throw new Error('Missing native review operation.');
  expect(captured.change.mediaDependencies.map((item) => item.mediaId)).toEqual([
    mediaId,
    f.mediaId,
  ]);
  expect(collectSyncCaptureClaims([captured])).toEqual({
    valid: true,
    assetIds: new Set([second.assetId, first.assetId]),
  });
  expect(collectNativeOutgoingAssetRefs(captured).map((ref) => ref.assetId)).toEqual([
    second.assetId,
    first.assetId,
  ]);
  const renamed = structuredClone(retained);
  renamed.reviewSources![0]!.media.filename = 'Independent change.webm';
  expect(digestCapturedVideoReviewRows(renamed)).toBe(digestCapturedVideoReviewRows(retained));
  const missing = { ...retained };
  delete missing.reviewSources;
  expect(parseCapturedVideoReviewRows(missing)).toBeNull();
  expect(
    parseCapturedVideoReviewRows({ ...retained, reviewSources: [retained.source] })
  ).toBeNull();
  expect(
    parseCapturedVideoReviewRows({
      ...retained,
      reviewSources: [retained.reviewSources![0], retained.source],
    })
  ).toBeNull();
  f.rows.get('media_library')!.delete(f.mediaId);
  await expect(freezeVideoReviewInTransaction(f.tx(), workspace.aggregateId)).rejects.toThrow();
  const compact = await save({
    ...workspace,
    baseline: { ...workspace.baseline!, sequence: remove.after },
    history: [],
  });
  expect(capturedReviewMediaIds(compact)).toEqual([mediaId]);
  expect(compact.reviewSources).toBeUndefined();
  expect(parseCapturedVideoReviewRows(retained)).toEqual(retained);
});

it('reads split physical history through the existing transaction', async () => {
  const f = fixture();
  const tx = f.database.transaction([...f.rows.keys()], 'readwrite');
  await replaceWorkspaceStorage(tx, f.workspace(), []);
  await tx.done;
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(rows.review.workspace.aggregateId).toBe(f.mediaId);
  expect(rows.review.workspace.project).toEqual(f.workspace().project);
});

it('retains disabled embedded annotation sources from the redo suffix without external resource claims', async () => {
  const f = fixture(),
    workspace = f.workspace(),
    snapshot = await readValidAnimationSnapshot();
  const snapshotId = snapshot.id;
  workspace.effectSnapshots = [snapshot];
  const before = reviewAdvancedContentBaseline(workspace.advanced);
  workspace.history = [
    {
      id: 'effect-redo',
      at: 1,
      target: 'advancedContent',
      before,
      after: {
        ...before,
        annotationEffects: {
          enabled: false,
          instances: [
            {
              id: 'effect',
              snapshotId,
              enabled: false,
              start: 0,
              end: 1,
              attachment: 'viewport',
              transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
              controls: { accent: '#123456' },
              anchors: { tip: { x: 0.5, y: 0.5 } },
              order: 0,
            },
          ],
        },
      },
    },
  ];
  f.save(workspace);
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(rows.assets).toEqual([]);
  expect(rows.review.workspace.effectSnapshots).toEqual(workspace.effectSnapshots);
  expect(parseCapturedVideoReviewRows({ ...rows, assets: [] })).not.toBeNull();
});

it('retains only the selected workspace thumbnail and rejects a foreign thumbnail', async () => {
  const f = fixture();
  const archive = f.workspace('project-asset:quick-project:thumbnail');
  f.save(archive);
  f.seed('thumbnails', archive.aggregateId, {
    assetId: archive.aggregateId,
    blob: new Blob(['thumbnail'], { type: 'image/png' }),
    width: 100,
    height: 60,
    createdAt: 1,
    updatedAt: 1,
  });
  const rows = await freezeVideoReviewInTransaction(f.tx(), archive.aggregateId);
  expect(rows.thumbnail?.assetId).toBe(archive.aggregateId);
  expect(rows.thumbnail?.blob.size).toBe(9);
  expect((await freezeVideoReviewInTransaction(f.tx(), f.mediaId)).thumbnail).toBeUndefined();
  expect(
    parseCapturedVideoReviewRows({ ...rows, thumbnail: { ...rows.thumbnail, assetId: f.mediaId } })
  ).toBeNull();
});

it('rejects metadata and resource inventories outside the existing capture limits', async () => {
  const f = fixture();
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(
    parseCapturedVideoReviewRows({
      ...rows,
      assets: Array.from({ length: 33 }, () => f.original),
    })
  ).toBeNull();
  expect(
    parseCapturedVideoReviewRows({
      ...rows,
      review: {
        ...rows.review,
        workspace: {
          ...rows.review.workspace,
          unknown: 'x'.repeat(1024 * 1024),
        },
      },
    })
  ).toBeNull();
});

it('retains independently published origins and refuses a foreign mirror binding', async () => {
  const f = fixture();
  const image = f.asset('acquired');
  image.originMediaId = 'published-origin';
  f.seed(
    'media_library',
    image.originMediaId,
    createMediaLibraryEntry({
      id: image.originMediaId,
      source: { kind: 'stored-asset', assetId: 'origin-bytes' },
      mimeType: image.mimeType,
      size: image.size,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  f.seed('asset_refs', 'origin-bytes', {
    assetId: 'origin-bytes',
    size: image.size,
    mimeType: image.mimeType,
    createdAt: 1,
    sha256: null,
    location: { kind: 'opfs', objectKey: 'objects/origin-bytes' },
  });
  f.seed('asset_owners', JSON.stringify(['media-library', image.originMediaId, 'source']), {
    assetId: 'origin-bytes',
    ownerKind: 'media-library',
    ownerId: image.originMediaId,
    role: 'source',
  });
  f.save(withImage(f.workspace(), image));
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  expect(rows.media.map((entry) => entry.id)).toEqual(['published-origin']);
  expect(rows.refs.map((ref) => ref.assetId).sort()).toEqual(['bytes-acquired', 'origin-bytes']);
  f.seed(
    'media_library',
    `project-asset:${image.id}`,
    createMediaLibraryEntry({
      id: `project-asset:${image.id}`,
      source: { kind: 'project-asset', projectAssetId: f.original.id },
      mimeType: image.mimeType,
      size: image.size,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  await expect(freezeVideoReviewInTransaction(f.tx(), f.mediaId)).rejects.toThrow();
});

it('rejects a noncanonical primary source identity', async () => {
  const f = fixture();
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  const alias = 'project-asset:unrelated-source';
  expect(
    parseCapturedVideoReviewRows({
      ...rows,
      review: { ...rows.review, workspace: { ...rows.review.workspace, sourceMediaId: alias } },
      source: { ...rows.source, media: { ...rows.source.media, id: alias } },
    })
  ).toBeNull();
});

it('keeps the review fingerprint independent of its original metadata', async () => {
  const f = fixture();
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  const renamed = structuredClone(rows);
  renamed.source.media.filename = 'Renamed original.webm';
  renamed.source.media.tags = ['Source tag'];
  renamed.source.media.updatedAt += 1;
  expect(digestCapturedVideoReviewRows(renamed)).toBe(digestCapturedVideoReviewRows(rows));
  renamed.review.workspace.project!.name = 'Renamed review';
  expect(digestCapturedVideoReviewRows(renamed)).not.toBe(digestCapturedVideoReviewRows(rows));
});

it('retains inspected source codecs while associating the same original container', async () => {
  const f = fixture();
  const rows = await freezeVideoReviewInTransaction(f.tx(), f.mediaId);
  if (!('projectAsset' in rows.source)) throw new Error('Expected project asset original');
  rows.review.workspace.source.mimeType = 'video/webm; codecs="vp8, opus"';
  expect(parseCapturedVideoReviewRows(rows)?.review.workspace.source.mimeType).toBe(
    'video/webm; codecs="vp8, opus"'
  );
  rows.review.workspace.source.mimeType = 'video/mp4; codecs="avc1"';
  expect(parseCapturedVideoReviewRows(rows)).toBeNull();
});

function seedRecording(f: ReturnType<typeof fixture>, id = 'saved') {
  if (!f.rows.has('recording_telemetry')) f.rows.set('recording_telemetry', new Map());
  const recording = {
    id,
    assetId: `${id}-bytes`,
    filename: 'Saved.webm',
    createdAt: 1,
    size: f.original.size,
    mimeType: f.original.mimeType,
  };
  const media = buildRecordingMediaEntry(recording);
  f.seed('recordings', id, recording);
  f.seed('media_library', media.id, media);
  f.seed('asset_refs', recording.assetId, {
    assetId: recording.assetId,
    createdAt: 1,
    size: recording.size,
    mimeType: recording.mimeType,
    sha256: null,
    location: { kind: 'opfs', objectKey: `objects/${recording.assetId}` },
  });
  f.seed('asset_owners', JSON.stringify(['recording', id, 'body']), {
    ownerKind: 'recording',
    ownerId: id,
    role: 'body',
    assetId: recording.assetId,
  });
  return { recording, media };
}

function recordingTransaction(f: ReturnType<typeof fixture>) {
  return f.database.transaction([...f.rows.keys()], 'readonly') as unknown as Parameters<
    typeof freezeVideoReviewInTransaction
  >[0];
}

it('captures recording reviews independently from mutable source metadata', async () => {
  const f = fixture();
  const { recording, media } = seedRecording(f);
  const source = { ...f.original, assetId: recording.assetId };
  const workspace = { ...f.workspace(media.id, source), sourceMediaId: media.id };
  f.save(workspace);
  const archive = { ...workspace, aggregateId: 'review-archive', sourceMediaId: media.id };
  f.save(archive);
  const rows = await freezeVideoReviewInTransaction(recordingTransaction(f), media.id);
  const archived = await freezeVideoReviewInTransaction(
    recordingTransaction(f),
    archive.aggregateId
  );
  expect(archived.source).toMatchObject({ recording, telemetry: null });
  expect(archived.review.workspace.sourceMediaId).toBe(media.id);
  expect(f.rows.get('media_library')!.has(archive.aggregateId)).toBe(false);
  const digest = digestCapturedVideoReviewRows(rows);
  const renamed = structuredClone(rows);
  if (!('recording' in renamed.source)) throw new Error('Expected recording original');
  renamed.source.recording.filename = 'Renamed.webm';
  renamed.source.recording.lifecycle = {
    storageClass: 'library',
    savedAt: 1,
    updatedAt: 3,
    trashedAt: 3,
  };
  renamed.source.media.filename = 'Renamed.webm';
  renamed.source.telemetry = {
    recordingId: recording.id,
    createdAt: 1,
    updatedAt: 3,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
  };
  expect(digestCapturedVideoReviewRows(renamed)).toBe(digest);
  renamed.source.ref.sha256 = 'a'.repeat(64);
  expect(digestCapturedVideoReviewRows(renamed)).not.toBe(digest);
});

it('requires exact secondary recording child and ref closure while keeping its review independent', async () => {
  const f = fixture();
  const { recording, media } = seedRecording(f);
  const child = f.asset('acquired', recording.mimeType, recording.size);
  child.originMediaId = media.id;
  f.save(withImage(f.workspace(), child));
  const rows = await freezeVideoReviewInTransaction(recordingTransaction(f), f.mediaId);
  expect(rows.recordings).toEqual([parseRecordingEntry(recording)]);
  expect(rows.media.map((entry) => entry.id)).toEqual([media.id]);
  expect(rows.privateReviews).toEqual([]);
  expect(parseCapturedVideoReviewRows({ ...rows, recordings: [] })).toBeNull();
  expect(parseCapturedVideoReviewRows({ ...rows, recordings: [recording, recording] })).toBeNull();
  expect(
    parseCapturedVideoReviewRows({ ...rows, recordings: [{ ...recording, id: 'foreign' }] })
  ).toBeNull();
  expect(
    parseCapturedVideoReviewRows({
      ...rows,
      refs: rows.refs.filter((ref) => ref.assetId !== recording.assetId),
    })
  ).toBeNull();
  const digest = digestCapturedVideoReviewRows(rows);
  expect(
    digestCapturedVideoReviewRows({
      ...rows,
      recordings: [{ ...recording, filename: 'Later.webm' }],
    })
  ).toBe(digest);
});

it('refuses canonical recording review sources with foreign owners and telemetry identities', async () => {
  const f = fixture();
  const { recording, media } = seedRecording(f);
  f.save({
    ...f.workspace(media.id, { ...f.original, assetId: recording.assetId }),
    sourceMediaId: media.id,
  });
  f.seed('recording_telemetry', recording.id, {
    recordingId: 'foreign',
    createdAt: 1,
    updatedAt: 2,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
  });
  await expect(freezeVideoReviewInTransaction(recordingTransaction(f), media.id)).rejects.toThrow();
  f.rows.get('recording_telemetry')!.clear();
  f.seed('asset_owners', JSON.stringify(['recording', recording.id, 'body']), {
    ownerKind: 'recording',
    ownerId: 'foreign',
    role: 'body',
    assetId: recording.assetId,
  });
  await expect(freezeVideoReviewInTransaction(recordingTransaction(f), media.id)).rejects.toThrow(
    'ownership'
  );
});

async function storeRampProject(f: ReturnType<typeof fixture>, project: RampWorkspace) {
  const tx = f.database.transaction([...f.rows.keys()], 'readwrite');
  await replaceRampWorkspaceStorage(tx, project);
  await tx.done;
}

it('freezes linked ramp history in one transaction with an exact redo original and first sample', async () => {
  const f = fixture();
  const source = (id: string, startedAt: number) => {
    const { recording } = seedRecording(f, id);
    const recordingGroup = {
      role: 'display' as const,
      groupId: 'group-' + id,
      order: 0,
      sourceLabel: null,
      startedAt,
    };
    const owner = { ...recording, recordingGroup };
    const media = buildRecordingMediaEntry(owner);
    f.seed('recordings', id, owner);
    f.seed('media_library', media.id, media);
    return {
      ...template.source,
      duration: 12,
      id,
      assetId: owner.assetId,
      mediaId: media.id,
      hasAudio: true,
      recording: { id, role: recordingGroup.role, groupId: recordingGroup.groupId, startedAt },
    };
  };
  const base = sequenceWithSources(0, source('one', 0), source('two', 3.125));
  const before = replayReviewHistory(base.history, 2, base.source, base.baseline).sequence!;
  const track = before.tracks[0]!;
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
    windowEnd: 2.45,
  } as const;
  const clip = { ...track.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp };
  const change = differenceOfSequence(before, { ...before, tracks: [{ ...track, clips: [clip] }] });
  base.history.push({ target: 'sequence', action: 'speed', change, id: 'ramp', at: 4 });
  await storeRampProject(f, { ...base, formatVersion: 7 });
  const read = () => freezeVideoReviewInTransaction(recordingTransaction(f), base.aggregateId);
  const rows = await read();
  expect(rows.review.workspace).toMatchObject({ formatVersion: 7, cursor: 0 });
  expect(capturedReviewMediaIds(rows)).toEqual(['recording:one', 'recording:two']);
  expect(rows.source.media.recordingGroup?.startedAt).toBe(0);
  expect(rows.reviewSources![0]!.media.recordingGroup?.startedAt).toBe(3.125);
  const digest = digestCapturedVideoReviewRows(rows);
  expect(digestCapturedVideoReviewRows(await read())).toBe(digest);
  const changed = structuredClone(rows);
  changed.review.workspace.cursor = 3;
  expect(parseCapturedVideoReviewRows(changed)).toBeNull();
  changed.source = rows.reviewSources![0]!;
  changed.reviewSources = [rows.source];
  expect(digestCapturedVideoReviewRows(changed)).not.toBe(digest);
  const alias = structuredClone(changed);
  alias.review.workspace.aggregateId = rows.source.media.id;
  expect(parseCapturedVideoReviewRows(alias)).toBeNull();
  delete alias.review.workspace.sourceMediaId;
  expect(parseCapturedVideoReviewRows(alias)).toBeNull();
  const linear = structuredClone(rows);
  const newClip = { ...clip, ramp: { ...ramp, curve: 'linear' as const } };
  linear.review.workspace.history[2] = {
    target: 'sequence',
    action: 'speed',
    id: 'ramp',
    at: 4,
    change: differenceOfSequence(before, { ...before, tracks: [{ ...track, clips: [newClip] }] }),
  };
  expect(digestCapturedVideoReviewRows(linear)).not.toBe(digest);
  const renamed = structuredClone(rows);
  renamed.source.media.filename = 'Renamed.webm';
  expect(digestCapturedVideoReviewRows(renamed)).toBe(digest);
  const readRows = (value: unknown) => parseCapturedVideoReviewRows(value);
  expect(readRows({ ...rows, reviewSources: undefined })).toBeNull();
  expect(readRows({ ...rows, reviewSources: [rows.source, ...rows.reviewSources!] })).toBeNull();
  for (const time of [0, undefined]) {
    const substituted = structuredClone(rows);
    const second = substituted.reviewSources![0]!;
    if (!('recording' in second)) throw new Error('Missing recording.');
    for (const entry of [second.recording, second.media])
      Object.assign(entry.recordingGroup!, { startedAt: time });
    expect(readRows(substituted)).toBeNull();
    expect(() => digestCapturedVideoReviewRows(substituted)).toThrow();
  }
  expect(parseCapturedVideoReviewRows(rows)).toEqual(rows);
  const owners = f.rows.get('asset_owners')!;
  const key = JSON.stringify(['recording', 'two', 'body']);
  const owner = owners.get(key);
  owners.delete(key);
  await expect(read()).rejects.toThrow();
  owners.set(key, owner);
  expect(await read()).toEqual(rows);
});

it('rejects incomplete ramp capture and keeps the remaining mask and draft independent', async () => {
  const f = fixture();
  const base = f.workspace('project-asset:quick-project:covered');
  const id = base.aggregateId;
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
    ...base.advanced,
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [{ ...createReviewPrivacy(2, 2.4, 0, 'cover'), visualAnchor }],
    },
  };
  await storeRampProject(f, {
    ...base,
    formatVersion: 6,
    source: { ...base.source, duration: 12 },
    advanced,
    baseline: {
      edits: [],
      annotations: [],
      canvasComments: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
  });
  const draft = { aggregateId: id, revision: 3, annotation, before: null, updatedAt: 4 };
  f.seed('video_workspace_drafts', id, draft);
  f.seed('thumbnails', id, {
    assetId: id,
    blob: new Blob(['preview'], { type: 'image/png' }),
    width: 100,
    height: 64,
    createdAt: 1,
    updatedAt: 2,
  });
  const read = () => freezeVideoReviewInTransaction(f.tx(), id);
  const rows = await read();
  expect(rows.review.draft).toEqual(draft);
  expect(rows.review.workspace.history).toEqual([]);
  expect(rows.review.workspace.advanced.annotationEffects?.shapeClips?.[0]?.visualAnchor).toEqual(
    visualAnchor
  );
  expect(rows.thumbnail?.assetId).toBe(id);
  const parse = (value: unknown) => parseCapturedVideoReviewRows(value);
  const broken = structuredClone(rows);
  broken.review.workspace.advanced.annotationEffects!.shapeClips![0]!.visualAnchor![0]!.ramp!.sourceEnd = 13;
  expect(parse(broken)).toBeNull();
  expect(parse({ ...rows, thumbnail: { ...rows.thumbnail, assetId: f.mediaId } })).toBeNull();
  expect(parse({ ...rows, privateReviews: [rows.review] })).toBeNull();
  const unlinked = structuredClone(rows);
  unlinked.review.workspace.aggregateId = f.mediaId;
  unlinked.review.draft = null;
  delete unlinked.review.workspace.sourceMediaId;
  delete unlinked.thumbnail;
  expect(parse(unlinked)).toBeNull();
  const history = f.rows.get('video_workspace_history')!;
  const [key, row] = [...history][0]!;
  history.delete(key);
  await expect(read()).rejects.toThrow();
  history.set(key, row);
  f.seed('video_workspace_drafts', id, { ...draft, aggregateId: 'foreign' });
  await expect(read()).rejects.toThrow();
  expect(rows.review.draft).toEqual(draft);
  f.seed('video_workspace_drafts', id, draft);
  expect(await read()).toEqual(rows);
  await expect(freezeVideoReviewInTransaction(f.tx(), f.mediaId)).resolves.toMatchObject({
    review: { workspace: { formatVersion: 3 } },
  });
});

it('refuses a speed profile on an original before a deferred checkpoint can commit', async () => {
  const f = fixture();
  f.seed('sync_capture', 'profile', {
    version: 1,
    kind: 'profile',
    key: 'profile',
    createdAt: 1,
    enabled: true,
    spaceId: 'linked-space',
    connectionGeneration: 1,
    checkpointIntervalMs: 300000,
  });
  const original = structuredClone(f.rows);
  const stores = [...f.rows.keys()];
  const upgrade = async (tx: ReturnType<typeof f.database.transaction>, id: string) => {
    const base = f.workspace(id);
    await replaceRampWorkspaceStorage(tx, {
      ...base,
      formatVersion: 6,
      baseline: {
        edits: [],
        annotations: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(base.advanced),
      },
    });
    return captureVideoReviewInTransaction(
      tx as unknown as Parameters<typeof captureVideoReviewInTransaction>[0],
      id
    );
  };
  const failed = f.database.transaction(stores, 'readwrite');
  await expect(upgrade(failed, f.mediaId)).rejects.toThrow('independent identity');
  failed.abort();
  await expect(failed.done).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.rows).toEqual(original);

  const linked = f.database.transaction(stores, 'readwrite');
  const id = 'project-asset:quick-project:independent';
  expect(await upgrade(linked, id)).toBeNull();
  await linked.done;
  expect(f.rows.get('video_workspaces')!.get(id)).toMatchObject({ formatVersion: 9 });
  const flush = f.database.transaction(stores, 'readwrite');
  const captured = await captureVideoReviewInTransaction(
    flush as unknown as Parameters<typeof captureVideoReviewInTransaction>[0],
    id,
    { checkpoint: 'freeze' }
  );
  await flush.done;
  if (captured?.phase !== 'native' || captured.change.kind !== 'video-review')
    throw new Error('Review capture is missing.');
  expect(captured.change.rows.review.workspace.formatVersion).toBe(6);
  expect(captured.change.mediaDependencies.map((item) => item.mediaId)).toEqual([f.mediaId]);
  expect(collectNativeOutgoingAssetRefs(captured).map((item) => item.assetId)).toEqual([
    f.original.assetId,
  ]);
});
