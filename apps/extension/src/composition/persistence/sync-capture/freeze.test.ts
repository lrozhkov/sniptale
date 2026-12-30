import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';

import { readValidAnimationSnapshot } from '../effect-bundles/fixture.test-support';
import { verifyVideoProjectEffectSnapshotIntegrity } from '../../../features/video/project/effect-instance';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { workspace as reviewWorkspace } from '../review-workspaces/backup-restore.test-support';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { parseVideoProjectEntry } from '../projects/read-guards';
import type { VideoWorkspace } from '../review-workspaces/contracts';
import { collectCapturedProjectEditingMediaIds } from './project-snapshot';
import { MAX_CAPTURE_PROJECT_EXPORTS } from './contracts';
import { parseMediaLibraryEntry } from '../media-library/read-guards';
import { buildProjectExportMediaEntry } from '../media-library/entry-mapping';
import { expect, it } from 'vitest';
import { createMediaLibraryEntry, createProjectAssetEntry } from '../projects/index.test-support';

import {
  freezeVideoProjectInTransaction,
  freezeMediaInTransaction,
  digestCapturedMediaRows,
  UnsupportedSyncCaptureGraphError,
} from './freeze';

import {
  createProjectFreezeFixture as fixture,
  memoryStore,
  reference,
} from './test-support/freeze';
import { EDITOR_HISTORY_LIMITS } from '../../../features/editor-history/policy';
import { VIDEO_PROJECT_HISTORY_OWNER_KIND } from '../projects/history-contracts';

it.each([1, EDITOR_HISTORY_LIMITS.maxActions])(
  'freezes %s history bodies and historical private sources after their current placement is removed',
  async (count) => {
    const data = fixture();
    const changes = Array.from({ length: count }, (_, index) => ({ assetId: `history-${index}` }));
    data.project.history = {
      version: 1,
      epoch: 'epoch',
      past: changes,
      future: [],
      sources: [{ kind: 'project-asset', id: data.asset.id }],
    };
    data.project.project.assets = [];
    data.project.project.clips = [];
    data.stores.projects.seed(data.project.id, data.project);
    for (const { assetId } of changes) {
      data.stores.refs.seed(assetId, {
        ...reference(assetId, 'application/json', 10),
        sha256: 'a'.repeat(64),
      });
      const role = `history:change:${assetId}`;
      data.stores.owners.seed([VIDEO_PROJECT_HISTORY_OWNER_KIND, data.project.id, role], {
        assetId,
        role,
        ownerId: data.project.id,
        ownerKind: VIDEO_PROJECT_HISTORY_OWNER_KIND,
      });
    }
    const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
    expect(rows.assets).toEqual([data.asset]);
    for (const { assetId } of changes)
      expect(rows.refs.some((ref) => ref.assetId === assetId)).toBe(true);
    expect(collectCapturedProjectEditingMediaIds(rows)).toContain(data.original.id);
    for (const store of Object.values(data.stores)) {
      expect(store.put).not.toHaveBeenCalled();
      expect(store.delete).not.toHaveBeenCalled();
    }
  }
);

it.each(['owner', 'ref', 'mime', 'digest', 'logical-budget'] as const)(
  'refuses incomplete native history capture before acceptance: %s',
  async (failure) => {
    const data = fixture();
    const assetId = 'history';
    const role = `history:change:${assetId}`;
    data.project.history = {
      version: 1,
      epoch: 'epoch',
      past: [{ assetId }],
      future: [],
      sources: [],
    };
    data.stores.projects.seed(data.project.id, data.project);
    if (failure !== 'owner')
      data.stores.owners.seed([VIDEO_PROJECT_HISTORY_OWNER_KIND, data.project.id, role], {
        assetId,
        role,
        ownerKind: VIDEO_PROJECT_HISTORY_OWNER_KIND,
        ownerId: data.project.id,
      });
    if (failure !== 'ref')
      data.stores.refs.seed(assetId, {
        ...reference(
          assetId,
          failure === 'mime' ? 'video/webm' : 'application/json',
          failure === 'logical-budget' ? EDITOR_HISTORY_LIMITS.maxBytes + 1 : 10
        ),
        sha256: failure === 'digest' ? null : 'a'.repeat(64),
      });
    await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
      UnsupportedSyncCaptureGraphError
    );
  }
);

it('freezes exact native rows and the origin media dependency without reading another database', async () => {
  const data = fixture();
  const rawProject = { ...data.project, usageReferenceKeys: ['owner-index-value'] };
  data.stores.projects.seed(data.project.id, rawProject);
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.project).toEqual(rawProject);
  expect(rows.assets).toEqual([data.asset]);
  expect(rows.exports).toEqual([data.exported]);
  expect(rows.media).toEqual(
    expect.arrayContaining([data.mirror, data.original, data.exportMirror])
  );
  expect(rows.media).toHaveLength(3);
  expect(new Set(rows.refs.map((row) => row.assetId))).toEqual(
    new Set(['asset-object-1', 'export-object-1', 'original-bytes'])
  );
  rawProject.project.name = 'Changed after capture';
  data.asset.originMediaId = 'replacement';
  expect(rows.project.project.name).not.toBe(rawProject.project.name);
  expect(rows.assets[0]?.originMediaId).toBe('original-1');
  for (const store of Object.values(data.stores)) {
    expect(store.getAll).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  }
});

it('captures a borrowed stored media source and its physical ref once', async () => {
  const data = fixture();
  const source = data.project.project.assets[0]!;
  const borrowed = {
    ...source,
    type: 'VIDEO' as const,
    id: 'borrowed-placement',
    source: { kind: 'library-asset' as const, mediaId: data.original.id },
    metadata: { ...source.metadata, mimeType: data.original.mimeType, size: data.original.size },
  };
  data.project.project.assets.push(borrowed);
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.project.project.assets).toHaveLength(2);
  expect(rows.media.filter((row) => row.id === data.original.id)).toHaveLength(1);
  expect(rows.refs.filter((row) => row.assetId === 'original-bytes')).toHaveLength(1);
});

it('refuses a missing dependency rather than dropping it from the snapshot', async () => {
  const data = fixture();
  data.stores.media.rows.delete(JSON.stringify(data.original.id));
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it('refuses source descriptor and physical ref disagreements', async () => {
  const data = fixture();
  data.stores.refs.seed(
    data.asset.assetId,
    reference(data.asset.assetId, data.asset.mimeType, data.asset.size + 1)
  );
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it('refuses a mismatched published mirror instead of silently changing backup metadata', async () => {
  const data = fixture();
  data.stores.media.seed(data.mirror.id, {
    ...data.mirror,
    source: { kind: 'stored-asset', assetId: 'original-bytes' },
  });
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it.each(['review', 'draft', 'thumbnail', 'presentation'] as const)(
  'refuses an unsupported %s sidecar in the captured graph',
  async (kind) => {
    const data = fixture();
    if (kind === 'review')
      data.stores.videoWorkspaces.seed(data.mirror.id, { aggregateId: data.mirror.id });
    if (kind === 'draft')
      data.stores.videoDrafts.seed(data.mirror.id, { aggregateId: data.mirror.id });
    if (kind === 'thumbnail')
      data.stores.thumbnails.seed(`video-project:${data.project.id}`, {
        blob: new Blob(['thumbnail']),
      });
    if (kind === 'presentation')
      data.stores.presentations.seed(['video-project', data.project.id], {
        aggregateId: data.project.id,
      });
    await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
      UnsupportedSyncCaptureGraphError
    );
  }
);

it('refuses orphan review history even when its workspace head is absent', async () => {
  const data = fixture();
  const tx = new Proxy(data.tx, {
    get(target, property) {
      if (property !== 'objectStore') return Reflect.get(target, property);
      return (name: string) =>
        name === 'video_workspace_history'
          ? { index: () => ({ getAllKeys: async () => ['orphan-history'] }) }
          : target.objectStore(name);
    },
  });
  await expect(freezeVideoProjectInTransaction(tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it('retains the last export mirror and refuses a missing final body without truncating the project', async () => {
  const data = fixture();
  for (let index = 2; index <= 33; index++) {
    const id = `export-${index}`;
    const assetId = `export-object-${index}`;
    const entry = { ...data.exported, id, assetId };
    const mirror = buildProjectExportMediaEntry(entry);
    data.stores.exports.seed(id, entry);
    data.stores.refs.seed(assetId, reference(assetId, entry.mimeType!, entry.size));
    data.stores.media.seed(mirror.id, mirror);
    data.stores.owners.seed(['project-export', id, 'body'], {
      assetId,
      ownerId: id,
      ownerKind: 'project-export',
      role: 'body',
    });
  }
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.exports).toHaveLength(33);
  expect(rows.refs).toHaveLength(35);
  expect(rows.media).toHaveLength(35);
  const last = await freezeMediaInTransaction(data.tx, 'export:export-33');
  expect(rows.refs).toContainEqual(last.ref);
  const mirror = rows.media.find((item) => item.id === last.media.id);
  expect(mirror).toEqual(await data.stores.media.get('export:export-33'));
  expect(parseMediaLibraryEntry(mirror)).toEqual(last.media);
  data.stores.refs.rows.delete(JSON.stringify(last.ref.assetId));
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
  expect(data.stores.exports.rows.size).toBe(33);
  expect(data.stores.exports.delete).not.toHaveBeenCalled();
});

it('captures a legacy project export as WebM without rewriting the native source or admitting MP4', async () => {
  const data = fixture();
  const { mimeType: _implicit, ...legacy } = data.exported;
  data.stores.exports.seed(legacy.id, legacy);
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.exports).toEqual([{ ...legacy, mimeType: 'video/webm' }]);
  expect(await data.stores.exports.get(legacy.id)).toEqual(legacy);
  data.stores.refs.seed(legacy.assetId, reference(legacy.assetId, 'video/mp4', legacy.size));
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it.each(['implicit', 'explicit'])(
  'keeps a standalone export Review independent when recapturing its parent (%s WebM)',
  async (kind) => {
    const data = fixture();
    const { mimeType: _implicit, ...legacy } = data.exported;
    const entry = kind === 'implicit' ? legacy : data.exported;
    const media = buildProjectExportMediaEntry(entry);
    const owner = {
      ownerKind: 'project-export',
      ownerId: entry.id,
      assetId: entry.assetId,
      role: 'body',
    };
    const ownerKey = [owner.ownerKind, owner.ownerId, owner.role];
    data.stores.owners.seed(ownerKey, owner);
    data.stores.exports.seed(entry.id, entry);
    data.stores.media.seed(media.id, media);
    const source = await freezeMediaInTransaction(data.tx, media.id);
    const digest = digestCapturedMediaRows(source);
    const review = {
      ...reviewWorkspace,
      aggregateId: media.id,
      sourceAssetId: entry.assetId,
      source: { ...reviewWorkspace.source, size: entry.size },
    };
    data.stores.videoWorkspaces.seed(media.id, { ...review, sourceAssetId: 'other-bytes' });
    await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
      UnsupportedSyncCaptureGraphError
    );
    data.stores.videoWorkspaces.seed(media.id, review);
    const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
    expect(rows.reviews).toEqual([]);
    expect(rows.exports).toEqual([data.exported]);
    expect(rows.refs).toContainEqual(source.ref);
    expect(rows.media).toContainEqual(media);
    expect(await data.stores.owners.get(ownerKey)).toEqual(owner);
    expect(await data.stores.exports.get(entry.id)).toEqual(entry);
    expect(await data.stores.videoWorkspaces.get(media.id)).toEqual(review);
    const after = await freezeMediaInTransaction(data.tx, media.id, {
      allowIndependentReview: true,
    });
    expect(digestCapturedMediaRows(after)).toBe(digest);
  }
);

it('refuses an export count beyond the bounded part table before reading export bodies', async () => {
  const data = fixture();
  for (let index = 0; index < MAX_CAPTURE_PROJECT_EXPORTS; index++) {
    const id = `surplus-${index}`;
    data.stores.exports.seed(id, { ...data.exported, id, assetId: `bytes-${id}` });
  }
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
  expect(data.stores.refs.get).not.toHaveBeenCalledWith(data.exported.assetId);
});

it('refuses a malformed saved export rather than omitting it as ordinary backup listing can', async () => {
  const data = fixture();
  data.stores.exports.seed('malformed', { id: 'malformed', projectId: data.project.id });
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it('refuses legacy inline media bytes in an otherwise supported graph', async () => {
  const data = fixture();
  data.stores.media.seed(data.original.id, { ...data.original, blob: new Blob(['private bytes']) });
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it('does not inspect unrelated roots or sidecars', async () => {
  const data = fixture();
  data.stores.projects.seed('unrelated', { unsupported: true });
  data.stores.videoWorkspaces.seed('unrelated', { unsupported: true });
  data.stores.media.seed('unrelated', { blob: new Blob(['unrelated']) });
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).resolves.toHaveProperty(
    'project.id',
    data.project.id
  );
});

function originalOnlyMediaFixture() {
  const data = fixture();
  const { originMediaId: _origin, ...asset } = data.asset;
  data.stores.assets.seed(asset.id, asset);
  return { ...data, asset };
}

it('freezes one original-only media publication without reading unrelated roots', async () => {
  const data = originalOnlyMediaFixture();
  const rows = await freezeMediaInTransaction(data.tx, data.mirror.id);
  expect(rows).toMatchObject({
    media: data.mirror,
    projectAsset: data.asset,
    ref: { assetId: data.asset.assetId, size: data.asset.size, mimeType: data.asset.mimeType },
  });
  expect(data.stores.projects.get).not.toHaveBeenCalled();
  expect(data.stores.exports.get).not.toHaveBeenCalled();
  for (const store of Object.values(data.stores)) expect(store.getAll).not.toHaveBeenCalled();
});

it('hashes normalized native media facts and detects metadata or local ref changes', async () => {
  const data = originalOnlyMediaFixture();
  const rows = await freezeMediaInTransaction(data.tx, data.mirror.id);
  const digest = digestCapturedMediaRows(rows);
  expect(digest).toMatch(/^[a-f0-9]{64}$/u);
  if (!('projectAsset' in rows)) throw new Error('Expected project source');
  const reordered = { ref: rows.ref, projectAsset: rows.projectAsset, media: rows.media };
  expect(digestCapturedMediaRows(reordered)).toBe(digest);
  expect(
    digestCapturedMediaRows({ ...rows, media: { ...rows.media, tags: ['changed'] } })
  ).not.toBe(digest);
  expect(
    digestCapturedMediaRows({ ...rows, ref: { ...rows.ref, sha256: 'a'.repeat(64) } })
  ).not.toBe(digest);
});

function derivedThumbnail(assetId: string) {
  return {
    assetId,
    blob: new Blob(['derived-preview'], { type: 'image/png' }),
    createdAt: 1,
    updatedAt: 2,
    width: 64,
    height: 36,
    generatorVersion: 1,
  };
}

it('keeps derived source thumbnails outside the authored project snapshot', async () => {
  const data = fixture();
  const before = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  for (const media of [data.mirror, data.original]) {
    data.stores.thumbnails.seed(media.id, derivedThumbnail(media.id));
  }
  const after = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(after).toEqual(before);
  expect(await data.stores.thumbnails.get(data.mirror.id)).toEqual(
    derivedThumbnail(data.mirror.id)
  );
  expect(data.stores.thumbnails.delete).not.toHaveBeenCalled();
  expect(data.stores.thumbnails.put).not.toHaveBeenCalled();
});

it('keeps a derived media thumbnail outside the publication digest', async () => {
  const data = originalOnlyMediaFixture();
  const before = await freezeMediaInTransaction(data.tx, data.mirror.id);
  data.stores.thumbnails.seed(data.mirror.id, derivedThumbnail(data.mirror.id));
  const after = await freezeMediaInTransaction(data.tx, data.mirror.id);
  expect(after).toEqual(before);
  expect(digestCapturedMediaRows(after)).toBe(digestCapturedMediaRows(before));
  expect(await data.stores.thumbnails.get(data.mirror.id)).toEqual(
    derivedThumbnail(data.mirror.id)
  );
  expect(data.stores.thumbnails.delete).not.toHaveBeenCalled();
});

it('refuses a derived thumbnail stored under another media identity', async () => {
  const data = fixture();
  data.stores.thumbnails.seed(data.mirror.id, derivedThumbnail('another-media'));
  await expect(freezeVideoProjectInTransaction(data.tx, data.project.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

it('refuses media sidecars and origin relations that have no bounded publication owner', async () => {
  const unsupported = fixture();
  await expect(
    freezeMediaInTransaction(unsupported.tx, unsupported.mirror.id)
  ).rejects.toBeInstanceOf(UnsupportedSyncCaptureGraphError);
  const data = originalOnlyMediaFixture();
  data.stores.thumbnails.seed(data.mirror.id, { blob: new Blob(['preview']) });
  await expect(freezeMediaInTransaction(data.tx, data.mirror.id)).rejects.toBeInstanceOf(
    UnsupportedSyncCaptureGraphError
  );
});

function privateReview(
  aggregateId: string,
  sourceAssetId: string,
  supplementaryId: string,
  source: { size: number; mimeType: string }
): VideoWorkspace {
  const workspace: VideoWorkspace = {
    ...reviewWorkspace,
    aggregateId,
    sourceAssetId,
    source: { ...reviewWorkspace.source, size: source.size, mimeType: source.mimeType },
    history: [],
    cursor: 0,
    advanced: {
      ...reviewWorkspace.advanced,
      webcam: createQuickEditWebcam(
        `project-asset:${supplementaryId}`,
        reviewWorkspace.source,
        reviewWorkspace.source
      ),
    },
  };
  const parsed = parseVideoWorkspace(workspace);
  if (!parsed) throw new Error('Expected valid native private review fixture');
  return parsed;
}

function seedSupplementary(data: ReturnType<typeof fixture>, id: string, originMediaId?: string) {
  const entry = createProjectAssetEntry({
    id,
    assetId: `${id}-bytes`,
    mimeType: 'video/webm',
    size: 6,
    ...(originMediaId ? { originMediaId } : {}),
  });
  data.stores.assets.seed(id, entry);
  data.stores.refs.seed(entry.assetId, reference(entry.assetId, entry.mimeType, entry.size));
  if (originMediaId) {
    const media = createMediaLibraryEntry({
      id: originMediaId,
      kind: 'video',
      source: { kind: 'stored-asset', assetId: `${originMediaId}-bytes` },
      mimeType: entry.mimeType,
      size: entry.size,
    });
    data.stores.media.seed(media.id, media);
    data.stores.refs.seed(
      `${originMediaId}-bytes`,
      reference(`${originMediaId}-bytes`, media.mimeType, media.size)
    );
  }
  return entry;
}

it('freezes recursive private source reviews and their supplementary children without enumeration', async () => {
  const data = fixture();
  data.stores.media.rows.delete(JSON.stringify(data.mirror.id));
  const child = seedSupplementary(data, 'review-camera');
  const nested = seedSupplementary(data, 'nested-camera');
  const sourceReview = privateReview(data.mirror.id, data.asset.assetId, child.id, data.asset);
  const childReview = privateReview(`project-asset:${child.id}`, child.assetId, nested.id, child);
  data.stores.videoWorkspaces.seed(sourceReview.aggregateId, sourceReview);
  data.stores.videoWorkspaces.seed(childReview.aggregateId, childReview);
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(new Set(rows.assets.map((asset) => asset.id))).toEqual(
    new Set([data.asset.id, child.id, nested.id])
  );
  expect(rows.reviews).toEqual(
    expect.arrayContaining([
      { workspace: sourceReview, draft: null },
      { workspace: childReview, draft: null },
    ])
  );
  expect(rows.reviews).toHaveLength(2);
  expect(rows.refs).toEqual(
    expect.arrayContaining([
      reference(child.assetId, child.mimeType, child.size),
      reference(nested.assetId, nested.mimeType, nested.size),
    ])
  );
  sourceReview.advanced.webcam!.assetId = 'project-asset:later-camera';
  expect(rows.reviews![0]!.workspace.advanced.webcam!.assetId).toBe(`project-asset:${child.id}`);
  for (const store of Object.values(data.stores)) {
    expect(store.getAll).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  }
});

it('freezes project thumbnail and presentation preview bytes as independent retained sidecars', async () => {
  const data = fixture();
  const thumbnail = {
    assetId: `video-project:${data.project.id}`,
    blob: new Blob(['project-thumbnail'], { type: 'image/png' }),
    createdAt: 1,
    updatedAt: 2,
    width: 64,
    height: 36,
  };
  const presentation = {
    aggregateId: data.project.id,
    aggregateKind: 'video-project' as const,
    presentationRevision: data.project.workspaceRevision ?? 0,
    updatedAt: 2,
    thumbnailBlob: new Blob(['presentation-thumbnail'], { type: 'image/png' }),
    previewBlob: new Blob(['presentation-preview'], { type: 'image/png' }),
  };
  data.stores.thumbnails.seed(thumbnail.assetId, thumbnail);
  data.stores.presentations.seed(['video-project', data.project.id], presentation);
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.thumbnails).toEqual([thumbnail]);
  expect(rows.presentation).toEqual(presentation);
  thumbnail.blob = new Blob(['new-thumbnail']);
  presentation.previewBlob = new Blob(['new-preview']);
  data.stores.thumbnails.rows.clear();
  data.stores.presentations.rows.clear();
  expect(await rows.thumbnails![0]!.blob.text()).toBe('project-thumbnail');
  expect(await rows.presentation!.thumbnailBlob.text()).toBe('presentation-thumbnail');
  expect(await rows.presentation!.previewBlob!.text()).toBe('presentation-preview');
});

it('freezes an immutable native effect snapshot from the asset-bearing corpus', async () => {
  const data = fixture();
  const snapshot = await readValidAnimationSnapshot();
  data.project.project.effectSnapshots = [snapshot];
  expect(parseVideoProjectEntry(data.project)).not.toBeNull();
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.project.project.effectSnapshots![0]!.source).toBe(snapshot.source);
  snapshot.source = '{}';
  snapshot.assets.length = 0;
  data.stores.projects.rows.clear();
  expect(parseVideoProjectEntry(rows.project)).not.toBeNull();
  await expect(
    verifyVideoProjectEffectSnapshotIntegrity(rows.project.project)
  ).resolves.toBeUndefined();
});

it('retains export-only review assets outside editing dependencies', async () => {
  const data = fixture();
  data.stores.media.rows.delete(JSON.stringify(data.exportMirror.id));
  const child = seedSupplementary(data, 'export-camera', 'export-camera-origin');
  const nested = seedSupplementary(data, 'export-nested-camera', 'export-nested-origin');
  const exportedReview = privateReview(data.exportMirror.id, data.exported.assetId, child.id, {
    size: data.exported.size,
    mimeType: data.exported.mimeType!,
  });
  const nestedReview = privateReview(`project-asset:${child.id}`, child.assetId, nested.id, child);
  data.stores.videoWorkspaces.seed(exportedReview.aggregateId, exportedReview);
  data.stores.videoWorkspaces.seed(nestedReview.aggregateId, nestedReview);
  const rows = await freezeVideoProjectInTransaction(data.tx, data.project.id);
  expect(rows.assets).toEqual(expect.arrayContaining([child, nested]));
  expect(rows.media).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'export-camera-origin' }),
      expect.objectContaining({ id: 'export-nested-origin' }),
    ])
  );
  expect(rows.reviews).toHaveLength(2);
  const editing = collectCapturedProjectEditingMediaIds(rows);
  expect(editing).toEqual(new Set([data.original.id, data.mirror.id]));
  expect(editing.has('export-camera-origin')).toBe(false);
  expect(editing.has('export-nested-origin')).toBe(false);
});

it('keeps a borrowed image original stable when its independent image workspace is edited later', async () => {
  const data = fixture();
  const source = {
    ...data.original,
    kind: 'image' as const,
    mimeType: 'image/png',
    workspaceRevision: 0,
    imageContentState: 'original' as const,
  };
  data.stores.media.seed(source.id, source);
  data.stores.refs.seed(
    'original-bytes',
    reference('original-bytes', source.mimeType, source.size)
  );
  data.stores.owners.seed(['media-library', source.id, 'source'], {
    ownerKind: 'media-library',
    ownerId: source.id,
    role: 'source',
    assetId: 'original-bytes',
  });
  const nativeImages = memoryStore();
  const tx = new Proxy(data.tx, {
    get(target, property) {
      if (property !== 'objectStore') return Reflect.get(target, property);
      return (name: string) =>
        name === 'image_workspaces' ? nativeImages : target.objectStore(name);
    },
  });
  const pristine = await freezeVideoProjectInTransaction(tx, data.project.id);
  data.stores.media.seed(source.id, {
    ...source,
    workspaceRevision: 1,
    imageContentState: 'edited',
  });
  nativeImages.seed(source.id, {
    aggregateId: source.id,
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
    sourceUrl: null,
    sourceTitle: null,
    document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'original-bytes'),
  });
  const edited = await freezeVideoProjectInTransaction(tx, data.project.id);
  expect(edited.project).toEqual(pristine.project);
  expect(edited.refs).toEqual(pristine.refs);
  expect(edited.assets).toEqual(pristine.assets);
  expect(edited.media.find((entry) => entry.id === source.id)).toMatchObject({
    source: { kind: 'stored-asset', assetId: 'original-bytes' },
    workspaceRevision: 1,
  });
  expect(edited.reviews).toEqual([]);
  expect(nativeImages.put).not.toHaveBeenCalled();
});
