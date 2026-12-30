import { expect, it, vi } from 'vitest';
import { PAGE_PACKAGE_ARCHIVE_MIME_TYPE } from '@sniptale/runtime-contracts/page-package';
import { createCleanupWebSnapshotRecord } from '../../../workflows/media-hub/cleanup.test-support';
import { workspaceStorageHead, workspaceStorageRows } from '../review-workspaces/storage-format';
import { createReviewWorkspaceStoreFixture } from '../review-workspaces/store.test-support';
import {
  workspace as template,
  sequenceWithSources,
} from '../review-workspaces/backup-restore.test-support';
import { materializeVideoWorkspaceProject } from '../review-workspaces/project-metadata';
import type { VideoWorkspace } from '../review-workspaces/contracts';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createVideoProjectEntryWithMediaClip,
  createProjectExportEntry,
} from '../projects/index.test-support';
import { VideoProjectAssetType } from '../../../features/video/project/types';
import { parseRecordingTelemetryEntry } from '../recordings/telemetry.guards';
import eventsFixture from '../../../features/video/project/recording-events/fixtures.json';
import { parseCapturedMediaRows } from '../sync-capture/media-snapshot';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { reference } from '../sync-capture/test-support/freeze';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { updateQuickEditBackground } from '../../../features/video/review/advanced/background';
import {
  replayReviewHistory,
  createReviewAdvancedContentOperation,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
  createTourDocument,
} from '../../../features/scenario/project/factories';
import { createScenarioProjectEntry } from '../scenario/projects/entry';
import { encodeScenarioUnitStorage } from '../scenario/storage-units';
import { collectNativeEditingResources, NATIVE_EDITING_RESOURCE_STORES } from './editing-resources';

function fixture() {
  const f = createReviewWorkspaceStoreFixture(() => false);
  for (const name of NATIVE_EDITING_RESOURCE_STORES) f.rows.set(name, new Map());
  const seed = (store: string, key: IDBValidKey, value: unknown) =>
    f.rows.get(store)!.set(typeof key === 'string' ? key : JSON.stringify(key), value);
  const tx = () =>
    f.database.transaction(
      [...NATIVE_EDITING_RESOURCE_STORES],
      'readonly'
    ) as unknown as Parameters<typeof collectNativeEditingResources>[0];
  const project = (id: string) =>
    collectNativeEditingResources(tx(), { rootKind: 'video-project', rootId: id });
  const media = (id: string) =>
    collectNativeEditingResources(tx(), { rootKind: 'media', rootId: id });
  const owner = (kind: string, id: string, assetId: string, role = 'body') =>
    seed('asset_owners', [kind, id, role], { ownerKind: kind, ownerId: id, role, assetId });
  const asset = (id: string, mimeType = 'image/png', originMediaId?: string) => {
    const entry = createProjectAssetEntry({
      id,
      assetId: `bytes-${id}`,
      mimeType,
      size: 6,
      ...(originMediaId ? { originMediaId } : {}),
    });
    seed('project_assets', id, entry);
    seed('asset_refs', entry.assetId, reference(entry.assetId, mimeType, entry.size));
    owner('project-asset', id, entry.assetId);
    return entry;
  };
  const image = (id: string, source: 'screenshot' | 'stored-asset' = 'screenshot') => {
    const entry = createMediaLibraryEntry({
      id,
      kind: source === 'screenshot' ? 'screenshot' : 'image',
      source:
        source === 'screenshot'
          ? { kind: 'screenshot' }
          : { kind: 'stored-asset', assetId: `original-${id}` },
      mimeType: 'image/png',
      size: 6,
      workspaceRevision: 1,
    });
    seed('media_library', id, entry);
    if (source === 'stored-asset') {
      seed('asset_refs', `original-${id}`, reference(`original-${id}`, 'image/png', 6));
      owner('media-library', id, `original-${id}`, 'source');
    }
    const document = createPersistedEditorDocumentFixture(
      createEditorDocumentFixture(),
      `document-${id}`
    );
    seed('image_workspaces', id, {
      aggregateId: id,
      document,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      sourceUrl: null,
      sourceTitle: null,
    });
    seed('asset_refs', `document-${id}`, reference(`document-${id}`, 'image/png', 6));
    return entry;
  };
  const review = (source: ReturnType<typeof asset>, child?: ReturnType<typeof asset>) => {
    const id = `project-asset:${source.id}`;
    let workspace: VideoWorkspace = materializeVideoWorkspaceProject(
      {
        ...structuredClone(template),
        aggregateId: id,
        sourceAssetId: source.assetId,
        source: { ...template.source, mimeType: source.mimeType, size: source.size },
        history: [],
        cursor: 0,
      },
      id
    );
    if (child)
      workspace = {
        ...workspace,
        advanced: {
          ...workspace.advanced,
          background: updateQuickEditBackground(workspace.advanced.background, {
            enabled: true,
            type: 'image',
            assetId: `project-asset:${child.id}`,
          }),
        },
      };
    seed('video_workspaces', id, workspace);
    return workspace;
  };
  const publish = (entry: ReturnType<typeof asset>) => {
    const id = `project-asset:${entry.id}`;
    seed(
      'media_library',
      id,
      createMediaLibraryEntry({
        id,
        kind: 'video',
        source: { kind: 'project-asset', projectAssetId: entry.id },
        size: entry.size,
        mimeType: entry.mimeType,
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      })
    );
    return id;
  };
  return { ...f, seed, tx, project, media, owner, asset, image, review, publish };
}

it.each([false, true])(
  'projects an inline screenshot with bytes present=%s without reading bytes',
  async (present) => {
    const f = fixture();
    const image = f.image('screen');
    if (present)
      f.seed('media_library', image.id, {
        ...image,
        blob: new Blob(['source'], { type: 'image/png' }),
      });
    const stream = vi.spyOn(Blob.prototype, 'stream').mockImplementation(() => {
      throw new Error('Original bytes must not be read');
    });
    const buffer = vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(() => {
      throw new Error('Original bytes must not be read');
    });
    try {
      expect(await f.media('screen')).toEqual({
        refs: [reference('document-screen', 'image/png', 6)],
        inlineMediaIds: ['screen'],
      });
    } finally {
      stream.mockRestore();
      buffer.mockRestore();
    }
  }
);

it('projects only selected original bytes without image history, parent files or Review dependencies', async () => {
  const f = fixture();
  f.image('screen');
  f.image('photo', 'stored-asset');
  const video = f.asset('video', 'video/webm', 'photo');
  const id = f.publish(video);
  f.review(video, f.asset('background'));
  const original = (rootId: string) =>
    collectNativeEditingResources(f.tx(), { rootKind: 'media', rootId }, 'original');
  expect(await original('screen')).toEqual({ refs: [], inlineMediaIds: ['screen'] });
  expect(await original('photo')).toEqual({
    refs: [reference('original-photo', 'image/png', 6)],
    inlineMediaIds: [],
  });
  expect(await original(id)).toEqual({
    refs: [reference(video.assetId, video.mimeType, video.size)],
    inlineMediaIds: [],
  });
  await expect(
    collectNativeEditingResources(
      f.tx(),
      { rootKind: 'image-project', rootId: 'photo' },
      'original'
    )
  ).rejects.toThrow('unavailable');
  f.rows.get('asset_owners')!.clear();
  await expect(original(id)).rejects.toThrow('unavailable');
});

it('selects the page package without the web snapshot screenshot', async () => {
  const f = fixture();
  const snapshot = createCleanupWebSnapshotRecord('snapshot');
  f.seed(
    'media_library',
    snapshot.id,
    createMediaLibraryEntry({
      id: snapshot.id,
      kind: 'web-archive',
      source: { kind: 'web-snapshot', snapshotId: snapshot.id },
      size: snapshot.size,
      mimeType: PAGE_PACKAGE_ARCHIVE_MIME_TYPE,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    })
  );
  f.seed('web_snapshots', snapshot.id, snapshot);
  for (const [assetId, role, size, mimeType] of [
    [snapshot.packageAssetId, 'package', snapshot.size, PAGE_PACKAGE_ARCHIVE_MIME_TYPE],
    [
      snapshot.screenshotAssetId,
      'screenshot',
      snapshot.screenshotSize,
      snapshot.screenshotMimeType,
    ],
  ] as const) {
    f.seed('asset_refs', assetId, reference(assetId, mimeType, size));
    f.owner('web-snapshot', snapshot.id, assetId, role);
  }
  const root = { rootKind: 'media' as const, rootId: snapshot.id };
  const resources = await collectNativeEditingResources(f.tx(), root, 'original');
  expect(resources.refs.map((ref) => ref.assetId)).toEqual([snapshot.packageAssetId]);
  expect((await collectNativeEditingResources(f.tx(), root, 'cache')).refs).toHaveLength(2);
});

it('projects an original-only image after its workspace was removed at a nonzero revision', async () => {
  const f = fixture();
  f.image('restored-original');
  f.rows.get('image_workspaces')!.delete('restored-original');
  expect(await f.media('restored-original')).toEqual({
    refs: [],
    inlineMediaIds: ['restored-original'],
  });
});

it('retains a stored image original and projects newly saved document resources on the next call', async () => {
  const f = fixture();
  f.image('photo', 'stored-asset');
  expect((await f.media('photo')).refs.map((ref) => ref.assetId)).toEqual([
    'original-photo',
    'document-photo',
  ]);
  const document = createPersistedEditorDocumentFixture(
    createEditorDocumentFixture(),
    'new-source'
  );
  f.seed('image_workspaces', 'photo', {
    aggregateId: 'photo',
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
    sourceUrl: null,
    sourceTitle: null,
    document,
  });
  f.seed('asset_refs', 'new-source', reference('new-source', 'image/png', 9));
  expect((await f.media('photo')).refs.map((ref) => ref.assetId)).toEqual([
    'original-photo',
    'new-source',
  ]);
});

it('refuses a missing or contradictory reachable source binding and preserves native rows', async () => {
  const f = fixture();
  f.image('photo', 'stored-asset');
  f.seed('asset_refs', 'original-photo', reference('wrong-key', 'image/png', 6));
  const before = structuredClone(f.rows);
  await expect(f.media('photo')).rejects.toThrow('unavailable');
  expect(f.rows).toEqual(before);
  f.rows.get('asset_refs')!.delete('original-photo');
  await expect(f.media('photo')).rejects.toThrow('unavailable');
});

it('retains Montage private Review cycles and redo-only resources, excluding parent exports', async () => {
  const f = fixture();
  const montage = createVideoProjectEntryWithMediaClip();
  const source = montage.project.assets[0]!;
  if (source.source.kind !== 'project-asset') throw new Error('Expected native fixture source');
  const first = f.asset(source.source.projectAssetId, source.metadata.mimeType);
  first.size = source.metadata.size;
  f.seed('project_assets', first.id, first);
  f.seed('asset_refs', first.assetId, reference(first.assetId, first.mimeType, first.size));
  const second = f.asset('nested', 'video/webm');
  const redo = f.asset('redo');
  const review = f.review(first, second);
  f.review(second, first);
  const before = reviewAdvancedContentBaseline(review.advanced);
  const operation = createReviewAdvancedContentOperation({
    id: 'redo',
    at: 4,
    before,
    after: {
      ...before,
      background: updateQuickEditBackground(before.background, {
        type: 'image',
        assetId: `project-asset:${redo.id}`,
        enabled: true,
      }),
    },
  });
  if (!operation) throw new Error('Expected valid native history');
  review.history = [operation];
  f.seed('video_workspaces', review.aggregateId, review);
  f.seed('video_projects', montage.id, montage);
  const exported = createProjectExportEntry({ projectId: montage.id });
  f.seed('project_exports', exported.id, exported);
  // An export-only private Review is intentionally malformed: editable closure must never read it.
  f.seed('video_workspaces', `export:${exported.id}`, { invalid: true });
  const result = await f.project(montage.id);
  expect(result.refs.map((ref) => ref.assetId).sort()).toEqual(
    [first.assetId, second.assetId, redo.assetId].sort()
  );
});

it('deduplicates shared Montage resources while including the origin image document and original', async () => {
  const f = fixture();
  f.image('origin', 'stored-asset');
  const montage = createVideoProjectEntryWithMediaClip();
  const source = montage.project.assets[0]!;
  if (source.source.kind !== 'project-asset') throw new Error('Expected fixture source');
  const entry = f.asset(source.source.projectAssetId, source.metadata.mimeType, 'origin');
  entry.size = source.metadata.size;
  f.seed('project_assets', entry.id, entry);
  f.seed('asset_refs', entry.assetId, reference(entry.assetId, entry.mimeType, entry.size));
  montage.project.assets.push(structuredClone(source));
  montage.project.assets[1]!.id += '-shared';
  f.seed('video_projects', montage.id, montage);
  const result = await f.project(montage.id);
  expect(result.refs.map((ref) => ref.assetId).sort()).toEqual(
    [entry.assetId, 'original-origin', 'document-origin'].sort()
  );
  expect(new Set(result.refs.map((ref) => ref.assetId)).size).toBe(result.refs.length);
});

it('projects a native Review root with nested private resources', async () => {
  const f = fixture();
  const original = f.asset('original', 'video/webm');
  const nested = f.asset('nested', 'video/webm');
  const still = f.asset('still');
  const id = f.publish(original);
  f.review(original, nested);
  f.review(nested, still);
  const result = await collectNativeEditingResources(f.tx(), {
    rootKind: 'video-review',
    rootId: id,
  });
  expect(result.refs.map((ref) => ref.assetId).sort()).toEqual(
    [original.assetId, nested.assetId, still.assetId].sort()
  );
});

it('admits a saved Review with an image background mirrored in the Library', async () => {
  const f = fixture();
  const original = f.asset('original', 'video/webm');
  const background = f.asset('background');
  const backgroundId = `project-asset:${background.id}`;
  f.seed(
    'media_library',
    backgroundId,
    createMediaLibraryEntry({
      id: backgroundId,
      kind: 'image',
      source: { kind: 'project-asset', projectAssetId: background.id },
      mimeType: background.mimeType,
      size: background.size,
    })
  );
  const rootId = f.publish(original);
  f.review(original, background);
  const resources = await collectNativeEditingResources(f.tx(), {
    rootKind: 'video-review',
    rootId,
  });
  expect(resources.refs.map((ref) => ref.assetId).sort()).toEqual(
    [original.assetId, background.assetId].sort()
  );
});

it.each(['video-review', 'media'] as const)(
  'preserves bounded saved Review diagnostics during %s resource admission',
  async (rootKind) => {
    const f = fixture();
    const original = f.asset('original', 'video/webm');
    const rootId = f.publish(original);
    const workspace = f.review(original);
    const content = reviewAdvancedContentBaseline(workspace.advanced);
    const corrupt = {
      ...workspace,
      history: [
        {
          id: 'private-operation-name',
          at: 1,
          target: 'advancedContent',
          before: content,
          after: content,
        },
      ],
    };
    f.seed('video_workspaces', rootId, corrupt);

    await expect(collectNativeEditingResources(f.tx(), { rootKind, rootId })).rejects.toMatchObject(
      {
        name: 'VideoWorkspaceError',
        code: 'invalid',
        diagnostic: {
          check: 'history-replay',
          reason: 'no-change',
          operationIndex: 0,
          target: 'advancedContent',
          cursor: 0,
          historyLength: 1,
        },
      }
    );
    expect(f.rows.get('video_workspaces')!.get(rootId)).toEqual(corrupt);
    f.seed('video_workspaces', rootId, workspace);
    await expect(
      collectNativeEditingResources(f.tx(), { rootKind, rootId })
    ).resolves.toMatchObject({
      refs: [expect.objectContaining({ assetId: original.assetId })],
    });
  }
);

it('distinguishes invalid Review identity and draft from a resource binding mismatch', async () => {
  const f = fixture();
  const original = f.asset('original', 'video/webm');
  const rootId = f.publish(original);
  const workspace = f.review(original);
  const admit = () => collectNativeEditingResources(f.tx(), { rootKind: 'video-review', rootId });
  f.seed('video_workspaces', rootId, { ...workspace, aggregateId: 'project-asset:other' });
  await expect(admit()).rejects.toMatchObject({
    name: 'VideoWorkspaceError',
    code: 'invalid',
    diagnostic: { check: 'workspace-identity', reason: 'invalid' },
  });

  f.seed('video_workspaces', rootId, workspace);
  f.seed('video_workspace_drafts', rootId, { aggregateId: rootId, invalid: true });
  await expect(admit()).rejects.toMatchObject({
    name: 'VideoWorkspaceError',
    code: 'invalid',
    diagnostic: { check: 'draft', reason: 'invalid' },
  });

  f.rows.get('video_workspace_drafts')!.delete(rootId);
  f.seed('video_workspaces', rootId, { ...workspace, sourceAssetId: 'different-source' });
  await expect(admit()).rejects.toThrow('Native editing resources are unavailable.');
});

it('opens the selected archived Review without downloading another Review on the same original', async () => {
  const f = fixture();
  const original = f.asset('original', 'video/webm');
  const archivedMaterial = f.asset('archived-material');
  const unrelatedMaterial = f.asset('current-material');
  const sourceId = f.publish(original);
  const previous = f.review(original, archivedMaterial);
  const archiveId = 'recording:quick-project:archive';
  f.seed('video_workspaces', archiveId, {
    ...previous,
    aggregateId: archiveId,
    sourceMediaId: sourceId,
  });
  f.review(original, unrelatedMaterial);
  const result = await collectNativeEditingResources(f.tx(), {
    rootKind: 'video-review',
    rootId: archiveId,
  });
  expect(result.refs.map((ref) => ref.assetId).sort()).toEqual(
    [original.assetId, archivedMaterial.assetId].sort()
  );
});

it('includes an exported media source when that media is selected', async () => {
  const f = fixture();
  const exported = createProjectExportEntry();
  const id = `export:${exported.id}`;
  f.seed('project_exports', exported.id, exported);
  f.seed(
    'asset_refs',
    exported.assetId,
    reference(exported.assetId, exported.mimeType!, exported.size)
  );
  f.owner('project-export', exported.id, exported.assetId);
  f.seed(
    'media_library',
    id,
    createMediaLibraryEntry({
      id,
      kind: 'export',
      source: { kind: 'project-export', exportId: exported.id, projectId: exported.projectId },
      mimeType: exported.mimeType!,
      size: exported.size,
    })
  );
  expect((await f.media(id)).refs.map((ref) => ref.assetId)).toEqual([exported.assetId]);
});

it('uses exact Scenario children from Montage without reading the unrelated Scenario root', async () => {
  const f = fixture();
  const montage = createVideoProjectEntryWithMediaClip();
  const source = montage.project.assets[0]!;
  source.source = { kind: 'scenario-asset', scenarioAssetId: 'child' };
  source.type = VideoProjectAssetType.IMAGE;
  source.metadata = {
    ...source.metadata,
    mimeType: 'image/png',
    size: 6,
    width: 10,
    height: 10,
    duration: null,
    hasAudio: false,
  };
  f.seed('scenario_assets', 'child', {
    id: 'child',
    projectId: 'unrelated-root',
    assetId: 'child-bytes',
    galleryAssetId: null,
    mimeType: 'image/png',
    width: 10,
    height: 10,
    size: 6,
    createdAt: 1,
  });
  f.owner('scenario-asset', 'child', 'child-bytes');
  f.seed('asset_refs', 'child-bytes', reference('child-bytes', 'image/png', 6));
  f.seed('scenario_projects', 'unrelated-root', { invalid: true });
  f.seed('video_projects', montage.id, montage);
  expect((await f.project(montage.id)).refs.map((ref) => ref.assetId)).toEqual(['child-bytes']);
});

it.each(['saved', 'past', 'future'] as const)(
  'materializes Scenario %s history and keeps its documents and detached Tour audio',
  async (branch) => {
    const f = fixture();
    const project = createGuideProject('Guide', 'guide', 100);
    const old = structuredClone(project);
    const step = createGuideStep('Old image', 'old-step');
    step.blocks.push(
      createGuideImageBlock({
        id: 'old-image',
        assetId: 'child',
        editDocumentId: 'old-edit',
        width: 10,
        height: 10,
        source: { kind: 'import', filename: 'old.png' },
      })
    );
    old.items.push(step);
    old.tour = createTourDocument('tour');
    old.tour.audioResources = [{ assetId: 'audio', duration: 2, name: 'Take.wav' }];
    const entry = {
      ...createScenarioProjectEntry({ project, existing: undefined, updatedAt: 200 }),
      workspaceRevision: 2,
      ...(branch === 'saved'
        ? { history: [{ revision: 1, savedAt: 100, project: old }] }
        : {
            editingHistory: {
              version: 1 as const,
              past: branch === 'past' ? [old] : [],
              future: branch === 'future' ? [old] : [],
            },
          }),
    };
    const encoded = encodeScenarioUnitStorage(entry, []);
    f.seed('scenario_projects', entry.id, encoded.head);
    for (const row of encoded.rows)
      f.seed('scenario_project_history', [row.projectId, row.revision], row);
    for (const row of encoded.units)
      f.seed('scenario_project_units', [row.projectId, row.unitId, row.revision], row);
    for (const [id, mimeType, width, height, duration] of [
      ['child', 'image/png', 10, 10, undefined],
      ['audio', 'audio/wav', 0, 0, 2],
    ] as const) {
      f.seed('scenario_assets', id, {
        id,
        projectId: project.id,
        assetId: `bytes-${id}`,
        galleryAssetId: null,
        mimeType,
        width,
        height,
        size: 6,
        createdAt: 1,
        ...(duration ? { duration } : {}),
      });
      f.seed('asset_refs', `bytes-${id}`, reference(`bytes-${id}`, mimeType, 6));
      f.owner('scenario-asset', id, `bytes-${id}`);
    }
    f.seed('scenario_step_editor_documents', 'old-edit', {
      stepId: 'old-edit',
      projectId: project.id,
      createdAt: 1,
      updatedAt: 1,
      document: createPersistedEditorDocumentFixture(
        createEditorDocumentFixture(),
        'history-document'
      ),
    });
    f.seed('asset_refs', 'history-document', reference('history-document', 'image/png', 6));
    const result = await collectNativeEditingResources(f.tx(), {
      rootKind: 'scenario-project',
      rootId: project.id,
    });
    expect(result.refs.map((ref) => ref.assetId).sort()).toEqual(
      ['bytes-child', 'bytes-audio', 'history-document'].sort()
    );
    f.rows.get('asset_refs')!.delete('history-document');
    const beforeFailure = structuredClone(f.rows);
    await expect(
      collectNativeEditingResources(f.tx(), { rootKind: 'scenario-project', rootId: project.id })
    ).rejects.toThrow('unavailable');
    expect(f.rows).toEqual(beforeFailure);
  }
);

it('keeps screenshot provenance and its editable document in a native Review closure', async () => {
  const f = fixture();
  f.image('screen');
  const original = f.asset('original', 'video/webm');
  const derived = f.asset('derived', 'image/png', 'screen');
  const id = f.publish(original);
  f.review(original, derived);
  const result = await collectNativeEditingResources(f.tx(), {
    rootKind: 'video-review',
    rootId: id,
  });
  expect(result.inlineMediaIds).toEqual(['screen']);
  expect(result.refs.map((ref) => ref.assetId).sort()).toEqual(
    [original.assetId, derived.assetId, 'document-screen'].sort()
  );
});

it('keeps recording graph originals that have no authored media clip', async () => {
  const f = fixture();
  const recording = betaV1Fixture.records.recordings[0];
  const media = betaV1Fixture.records.media_library[0];
  const ref = betaV1Fixture.records.asset_refs[0];
  f.seed('recordings', recording.id, recording);
  f.seed('media_library', media.id, media);
  f.seed('asset_refs', ref.assetId, ref);
  f.owner('recording', recording.id, ref.assetId);
  const montage = createVideoProjectEntryWithMediaClip();
  const source = montage.project.assets[0]!;
  if (source.source.kind !== 'project-asset') throw new Error('Expected fixture source');
  const asset = f.asset(source.source.projectAssetId, source.metadata.mimeType);
  asset.size = source.metadata.size;
  f.seed('project_assets', asset.id, asset);
  f.seed('asset_refs', asset.assetId, reference(asset.assetId, asset.mimeType, asset.size));
  montage.project.baseRecordingId = recording.id;
  f.seed('video_projects', montage.id, montage);
  expect((await f.project(montage.id)).refs.map((item) => item.assetId).sort()).toEqual(
    [ref.assetId, asset.assetId].sort()
  );
});

it.each([
  ['video/mp4; codecs="avc1.640028"', 0, true],
  ['video/mp4; codecs="avc1.640028"', 1, false],
  ['video/webm', 0, false],
  ['audio/mp4', 0, false],
] as const)(
  'checks a Native recording project with inspected MIME %s and size delta %s',
  async (mimeType, sizeDelta, accepted) => {
    const f = fixture();
    const recording = { ...betaV1Fixture.records.recordings[0], mimeType: 'video/mp4' };
    const media = { ...betaV1Fixture.records.media_library[0], mimeType: 'video/mp4' };
    const ref = { ...betaV1Fixture.records.asset_refs[0], mimeType: 'video/mp4' };
    f.seed('recordings', recording.id, recording);
    f.seed('media_library', media.id, media);
    f.seed('asset_refs', ref.assetId, ref);
    f.owner('recording', recording.id, ref.assetId);
    const entry = createVideoProjectEntryWithMediaClip();
    const asset = entry.project.assets[0]!;
    asset.type = VideoProjectAssetType.RECORDING;
    asset.source = { kind: 'recording', recordingId: recording.id };
    asset.metadata.mimeType = mimeType;
    asset.metadata.size = recording.size + sizeDelta;
    f.seed('video_projects', entry.id, entry);
    const before = structuredClone(f.rows);
    if (accepted)
      expect((await f.project(entry.id)).refs.map((item) => item.assetId)).toEqual([ref.assetId]);
    else {
      await expect(f.project(entry.id)).rejects.toThrow('unavailable');
      asset.metadata.mimeType = 'video/mp4; codecs="avc1.640028"';
      asset.metadata.size = recording.size;
      f.seed('video_projects', entry.id, entry);
      await expect(f.project(entry.id)).resolves.toMatchObject({ refs: [ref] });
      asset.metadata.mimeType = mimeType;
      asset.metadata.size = recording.size + sizeDelta;
    }
    expect(f.rows).toEqual(before);
  }
);

it('deduplicates borrowed Scenario originals and retains the current Library image workspace', async () => {
  const f = fixture();
  f.image('photo', 'stored-asset');
  const project = createGuideProject('Borrowed', 'borrowed', 100);
  const step = createGuideStep('Shared image', 'step');
  for (const id of ['first', 'second']) {
    step.blocks.push(
      createGuideImageBlock({
        id: `block-${id}`,
        assetId: id,
        width: 10,
        height: 10,
        source: { kind: 'import', filename: 'image.png' },
      })
    );
    f.seed('scenario_assets', id, {
      id,
      projectId: project.id,
      assetId: 'original-photo',
      galleryAssetId: 'photo',
      borrowedMediaId: 'photo',
      mimeType: 'image/png',
      width: 10,
      height: 10,
      size: 6,
      createdAt: 1,
    });
    f.owner('scenario-asset', id, 'original-photo');
  }
  project.items.push(step);
  f.seed(
    'scenario_projects',
    project.id,
    createScenarioProjectEntry({ project, existing: undefined, updatedAt: 100 })
  );
  const result = await collectNativeEditingResources(f.tx(), {
    rootKind: 'scenario-project',
    rootId: project.id,
  });
  expect(result.refs.map((item) => item.assetId).sort()).toEqual(
    ['original-photo', 'document-photo'].sort()
  );
  f.seed('scenario_assets', 'second', {
    id: 'second',
    projectId: project.id,
    assetId: 'foreign-same-shape',
    galleryAssetId: 'photo',
    borrowedMediaId: 'photo',
    mimeType: 'image/png',
    width: 10,
    height: 10,
    size: 6,
    createdAt: 1,
  });
  f.seed('asset_refs', 'foreign-same-shape', reference('foreign-same-shape', 'image/png', 6));
  f.owner('scenario-asset', 'second', 'foreign-same-shape');
  await expect(
    collectNativeEditingResources(f.tx(), { rootKind: 'scenario-project', rootId: project.id })
  ).rejects.toThrow('unavailable');
});

it('collects the original before the first Review opening creates its workspace', async () => {
  const f = fixture();
  const source = f.asset('first-review', 'video/webm');
  const id = f.publish(source);
  await expect(
    collectNativeEditingResources(f.tx(), { rootKind: 'video-review', rootId: id })
  ).resolves.toMatchObject({
    refs: [expect.objectContaining({ assetId: source.assetId })],
    inlineMediaIds: [],
  });
  expect(f.rows.get('video_workspaces')!.size).toBe(0);
});

function archivedExport() {
  const f = fixture();
  const entry = createVideoProjectEntryWithMediaClip();
  const source = entry.project.assets[0]!;
  if (source.source.kind !== 'project-asset') throw new Error('Expected project source');
  const original = f.asset(source.source.projectAssetId, source.metadata.mimeType);
  original.size = source.metadata.size;
  f.seed('project_assets', original.id, original);
  f.seed(
    'asset_refs',
    original.assetId,
    reference(original.assetId, original.mimeType, original.size)
  );
  f.seed('video_projects', entry.id, entry);
  const saved = createProjectExportEntry({
    id: 'saved-export',
    projectId: entry.id,
    assetId: 'export-bytes',
    size: 6,
    mimeType: 'video/webm',
  });
  f.seed('project_exports', saved.id, saved);
  f.seed('asset_refs', saved.assetId, reference(saved.assetId, 'video/webm', 6));
  f.owner('project-export', saved.id, saved.assetId);
  return { f, entry, saved };
}

it.each(['backup', 'cache', 'repair'] as const)(
  'checks the export container before including it in project archives (%s)',
  async (purpose) => {
    const { f, entry, saved } = archivedExport();
    const collect = () =>
      collectNativeEditingResources(
        f.tx(),
        { rootKind: 'video-project', rootId: entry.id },
        purpose === 'repair' ? 'backup' : purpose,
        purpose === 'repair' ? { thumbnails: new Map() } : undefined
      );
    const { mimeType: _implicit, ...legacy } = saved;
    f.seed('project_exports', saved.id, legacy);
    const webm = reference(saved.assetId, 'video/webm', saved.size);
    expect((await collect()).refs).toContainEqual(webm);
    f.seed('project_exports', saved.id, { ...saved, mimeType: '' });
    await expect(collect()).rejects.toThrow('unavailable');
    const mp4 = reference(saved.assetId, 'video/mp4', saved.size);
    f.seed('asset_refs', saved.assetId, mp4);
    f.seed('project_exports', saved.id, legacy);
    await expect(collect()).rejects.toThrow('unavailable');
    f.seed('project_exports', saved.id, { ...saved, mimeType: mp4.mimeType });
    expect((await collect()).refs).toContainEqual(mp4);
    f.seed('asset_refs', saved.assetId, { ...mp4, size: mp4.size + 1 });
    await expect(collect()).rejects.toThrow('unavailable');
  }
);

it('includes native project exports for backup while ordinary editing keeps its smaller closure', async () => {
  const { f, entry, saved } = archivedExport();
  expect((await f.project(entry.id)).refs.map((ref) => ref.assetId)).not.toContain(saved.assetId);
  expect(
    (
      await collectNativeEditingResources(
        f.tx(),
        { rootKind: 'video-project', rootId: entry.id },
        'backup'
      )
    ).refs.map((ref) => ref.assetId)
  ).toContain(saved.assetId);
});

function repairThumbnail(assetId: string) {
  return {
    assetId,
    blob: new Blob([assetId], { type: 'image/png' }),
    createdAt: 1,
    updatedAt: 1,
    width: 10,
    height: 10,
  };
}

it('keeps linked image presentations separate from the borrowed media and rejects stale revisions', async () => {
  const f = fixture();
  f.image('source', 'stored-asset');
  const root = { rootKind: 'image-project' as const, rootId: 'linked' };
  const workspace = {
    aggregateId: root.rootId,
    sourceMediaId: 'source',
    revision: 3,
    createdAt: 1,
    updatedAt: 1,
    sourceTitle: null,
    sourceUrl: null,
    document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'linked-bytes'),
  };
  f.seed('image_workspaces', root.rootId, workspace);
  f.seed('asset_refs', 'linked-bytes', reference('linked-bytes', 'image/png', 6));
  const present = (id: string, revision: number) =>
    f.seed('aggregate_presentations', ['image', id], {
      aggregateKind: 'image',
      aggregateId: id,
      presentationRevision: revision,
      updatedAt: 1,
      thumbnailBlob: new Blob([id]),
      previewBlob: new Blob([id + '-preview']),
    });
  present('source', 1);
  const selection = { thumbnails: new Map<string, string>(), presentationPreview: 'preview' };
  const read = () => collectNativeEditingResources(f.tx(), root, 'backup', selection);
  expect((await read()).repairImages).toBeUndefined();
  present('linked', 2);
  expect((await read()).repairImages).toBeUndefined();
  present('linked', 3);
  const images = (await read()).repairImages!;
  expect([...images.keys()]).toEqual(['preview']);
  expect(await images.get('preview')?.text()).toBe('linked-preview');
  await expect(collectNativeEditingResources(f.tx(), root, 'cache', selection)).rejects.toThrow(
    'unavailable'
  );
});

it('requires the admitted Review workspace before selecting its thumbnail', async () => {
  const f = fixture();
  const video = f.asset('repair-review', 'video/webm');
  const id = f.publish(video);
  f.seed('thumbnails', id, repairThumbnail(id));
  const read = () =>
    collectNativeEditingResources(f.tx(), { rootKind: 'video-review', rootId: id }, 'backup', {
      thumbnails: new Map([[id, 'image']]),
    });
  expect((await read()).repairImages).toBeUndefined();
  f.review(video);
  expect(await (await read()).repairImages?.get('image')?.text()).toBe(id);
  f.seed('thumbnails', id, repairThumbnail('project-asset:other'));
  expect((await read()).repairImages).toBeUndefined();
});

it('binds Scenario images and history to their project and retained presentation revision', async () => {
  const f = fixture();
  const project = createGuideProject('Guide', 'guide', 100);
  const root = { rootKind: 'scenario-project' as const, rootId: project.id };
  const entry = {
    ...createScenarioProjectEntry({ project, existing: undefined, updatedAt: 200 }),
    workspaceRevision: 3,
    history: [{ revision: 1, savedAt: 100, project: { ...project, name: 'Old guide' } }],
  };
  f.seed('scenario_projects', project.id, entry);
  const presentation = {
    aggregateKind: 'scenario',
    aggregateId: project.id,
    presentationRevision: 2,
    updatedAt: 1,
    thumbnailBlob: new Blob(['image']),
    previewBlob: new Blob(['preview']),
  };
  const key = ['scenario', project.id];
  f.seed('aggregate_presentations', key, presentation);
  for (const id of ['own', 'foreign']) {
    f.seed('scenario_exports', id, {
      id,
      projectId: id === 'own' ? project.id : 'other',
      createdAt: 1,
      filename: 'export.html',
      format: 'html',
      size: 1,
    });
  }
  const keys = [`scenario:${project.id}`, 'scenario-export:own', 'scenario-export:foreign'];
  for (const id of keys) f.seed('thumbnails', id, repairThumbnail(id));
  const read = () =>
    collectNativeEditingResources(f.tx(), root, 'backup', {
      thumbnails: new Map(keys.map((id) => [id, id])),
      presentationThumbnail: 'presentation',
      presentationPreview: 'preview',
      scenarioPresentationRevision: 2,
      scenarioHistory: 'history',
    });
  const projected = await read();
  expect([...projected.repairImages!.keys()].sort()).toEqual(
    [`scenario:${project.id}`, 'scenario-export:own', 'presentation', 'preview'].sort()
  );
  expect(projected.repairScenario?.history?.[0]?.project.name).toBe('Old guide');
  expect(await collectNativeEditingResources(f.tx(), root, 'backup')).not.toHaveProperty(
    'repairScenario'
  );
  f.seed('aggregate_presentations', key, { ...presentation, presentationRevision: 3 });
  expect((await read()).repairImages?.has('preview')).toBe(false);
});

it('selects recording attachments only through their recording owner and exact snapshot roles', async () => {
  const f = fixture();
  const recording = betaV1Fixture.records.recordings[0];
  const media = betaV1Fixture.records.media_library[0];
  const body = betaV1Fixture.records.asset_refs[0];
  const events = eventsFixture.descriptor;
  const cursor = {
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
  const attach = (id: string, descriptor: typeof events | typeof cursor) => {
    const ref = {
      ...reference(
        id,
        'application/octet-stream',
        descriptor.totalBytes + 4 * descriptor.totalBlocks
      ),
      sha256: descriptor.streamSha256,
    };
    f.seed('asset_refs', id, ref);
    f.owner('recording', recording.id, id, id);
    return { sourceRecordingId: 'canonical', ref };
  };
  f.seed('recordings', recording.id, recording);
  f.seed('media_library', media.id, media);
  f.seed('asset_refs', body.assetId, body);
  f.owner('recording', recording.id, body.assetId);
  f.seed('recording_telemetry', recording.id, {
    recordingId: recording.id,
    createdAt: 1,
    updatedAt: 1,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
    cursorTrajectory: cursor,
    cursorTrajectorySnapshot: { ...attach('cursor-trajectory', cursor), width: 160, height: 90 },
    recordingEvents: events,
    recordingEventsSnapshot: attach('recording-events', events),
  });
  const root = { rootKind: 'media' as const, rootId: media.id };
  const read = (mediaId: string) =>
    collectNativeEditingResources(f.tx(), root, 'backup', {
      thumbnails: new Map<string, string>(),
      recording: { mediaId, cursor: 'cursor', events: 'events' },
    });
  expect((await read('foreign')).repairAttachments).toBeUndefined();
  const selected = await read(media.id);
  expect(selected.refs).toEqual([body]);
  expect(selected.repairAttachments?.get('cursor')?.assetId).toBe('cursor-trajectory');
  expect(selected.repairAttachments?.get('events')?.assetId).toBe('recording-events');
  f.owner('recording', recording.id, 'cursor-trajectory', 'recording-events');
  await expect(read(media.id)).rejects.toThrow();
  expect((await collectNativeEditingResources(f.tx(), root, 'backup')).refs).toEqual([body]);
});

it('selects only requested thumbnails owned by the repaired project in the same read transaction', async () => {
  const f = fixture();
  const entry = createVideoProjectEntryWithMediaClip();
  const clip = entry.project.assets[0]!;
  if (clip.source.kind !== 'project-asset') throw new Error('Expected project source');
  const source = f.asset(clip.source.projectAssetId, clip.metadata.mimeType);
  clip.metadata.size = source.size;
  f.seed('video_projects', entry.id, entry);
  const root = { rootKind: 'video-project' as const, rootId: entry.id };
  const saved = createProjectExportEntry({
    id: 'checked',
    projectId: entry.id,
    assetId: 'bytes-checked',
    size: 6,
    mimeType: 'video/webm',
  });
  f.seed('project_exports', saved.id, saved);
  f.seed('asset_refs', saved.assetId, reference(saved.assetId, 'video/webm', 6));
  f.owner('project-export', saved.id, saved.assetId);
  const exportKey = `export:${saved.id}`;
  const key = `video-project:${entry.id}`;
  for (const id of [key, exportKey, 'export:other', 'video-project:other'])
    f.seed('thumbnails', id, repairThumbnail(id));
  const request = {
    thumbnails: new Map([
      [exportKey, 'export-image'],
      ['export:other', 'foreign-export'],
      ['video-project:other', 'foreign-root'],
    ]),
  };
  for (const purpose of ['editing', 'cache', 'backup'] as const)
    expect(await collectNativeEditingResources(f.tx(), root, purpose)).not.toHaveProperty(
      'repairImages'
    );
  const read = () => collectNativeEditingResources(f.tx(), root, 'backup', request);
  expect([...(await read()).repairImages!.keys()]).toEqual(['export-image']);
  f.seed('thumbnails', exportKey, repairThumbnail('export:other'));
  expect((await read()).repairImages?.size ?? 0).toBe(0);
  f.owner('project-export', saved.id, 'other');
  await expect(read()).rejects.toThrow('unavailable');
});

it.each(['project-asset', 'export', 'legacy export'] as const)(
  'prepares a %s Review source from its native owner without creating a media mirror',
  async (kind) => {
    const f = fixture();
    const source = f.asset('virtual-source', 'video/webm');
    const child = f.asset('review-image');
    const workspace = f.review(source, child);
    const id = kind === 'project-asset' ? `project-asset:${source.id}` : 'export:retained';
    if (kind !== 'project-asset') {
      const entry = createProjectExportEntry({
        id: 'retained',
        projectId: 'project',
        assetId: source.assetId,
        filename: 'saved.webm',
        mimeType: source.mimeType,
        size: source.size,
      });
      if (kind === 'legacy export') delete entry.mimeType;
      f.seed('project_exports', entry.id, entry);
      f.owner('project-export', entry.id, source.assetId);
    }
    f.seed('video_workspaces', id, { ...workspace, aggregateId: id });
    const resources = await collectNativeEditingResources(
      f.tx(),
      { rootKind: 'video-review', rootId: id },
      'backup'
    );
    expect(resources.refs.map((ref) => ref.assetId).sort()).toEqual(
      [source.assetId, child.assetId].sort()
    );
    expect(f.rows.get('media_library')!.has(id)).toBe(false);
  }
);

it.each(['media', 'video-review', 'video-project'] as const)(
  'projects %s recording resources beyond sync telemetry limits without changing native data',
  async (rootKind) => {
    const f = fixture();
    const recording = betaV1Fixture.records.recordings[0];
    const media = betaV1Fixture.records.media_library[0];
    const ref = betaV1Fixture.records.asset_refs[0];
    const telemetry = {
      recordingId: recording.id,
      createdAt: 1,
      updatedAt: 2,
      captureMode: null,
      viewport: null,
      cursorTrack: {
        captureMode: 'embedded-fallback',
        skin: { color: '#000000', hidden: false, scale: 1, shadow: false },
        samples: Array.from({ length: 20_000 }, (_, index) => ({
          id: `cursor-sample-${index}`,
          time: index / 20_000,
          x: 100,
          y: 100,
          visible: true,
        })),
      },
      actionEvents: [],
      signals: [],
    };
    expect(parseRecordingTelemetryEntry(telemetry)).not.toBeNull();
    expect(new TextEncoder().encode(JSON.stringify(telemetry)).byteLength).toBeGreaterThan(
      1024 * 1024
    );
    expect(parseCapturedMediaRows({ media, recording, ref, telemetry })).toBeNull();
    f.seed('recordings', recording.id, recording);
    f.seed('media_library', media.id, media);
    f.seed('asset_refs', ref.assetId, ref);
    f.owner('recording', recording.id, ref.assetId);
    f.seed('recording_telemetry', recording.id, telemetry);
    let rootId: string = media.id;
    if (rootKind === 'video-project') {
      const montage = createVideoProjectEntryWithMediaClip();
      const source = montage.project.assets[0]!;
      if (source.source.kind !== 'project-asset') throw new Error('Expected project source');
      const asset = f.asset(source.source.projectAssetId, source.metadata.mimeType);
      asset.size = source.metadata.size;
      f.seed('project_assets', asset.id, asset);
      f.seed('asset_refs', asset.assetId, reference(asset.assetId, asset.mimeType, asset.size));
      montage.project.baseRecordingId = recording.id;
      f.seed('video_projects', montage.id, montage);
      rootId = montage.id;
    }
    const root = { rootKind, rootId };
    // First opening has no workspace. Later openings retain the saved document.
    for (const saved of [false, true]) {
      if (saved)
        f.seed('video_workspaces', media.id, {
          ...structuredClone(template),
          aggregateId: media.id,
          sourceAssetId: ref.assetId,
          source: { ...template.source, size: ref.size, mimeType: ref.mimeType },
          history: [],
          cursor: 0,
        });
      const before = structuredClone(f.rows);
      for (const purpose of ['editing', 'backup'] as const) {
        const result = await collectNativeEditingResources(f.tx(), root, purpose);
        expect(result.refs).toContainEqual(ref);
      }
      expect(f.rows).toEqual(before);
    }
  }
);

it.each(['recording', 'owner', 'ref', 'size', 'mimeType', 'identity', 'group'] as const)(
  'refuses a contradictory recording %s binding and admits retry after repair',
  async (failure) => {
    const f = fixture();
    const recording = betaV1Fixture.records.recordings[0];
    const media = betaV1Fixture.records.media_library[0];
    const ref = betaV1Fixture.records.asset_refs[0];
    const seed = () => {
      f.seed('recordings', recording.id, recording);
      f.seed('media_library', media.id, media);
      f.seed('asset_refs', ref.assetId, ref);
      f.owner('recording', recording.id, ref.assetId);
    };
    seed();
    if (failure === 'recording') f.rows.get('recordings')!.delete(recording.id);
    if (failure === 'owner') f.owner('recording', recording.id, 'foreign');
    if (failure === 'ref') f.seed('asset_refs', ref.assetId, { ...ref, assetId: 'foreign' });
    if (failure === 'size')
      f.seed('recordings', recording.id, { ...recording, size: ref.size + 1 });
    if (failure === 'mimeType')
      f.seed('recordings', recording.id, { ...recording, mimeType: 'video/mp4' });
    if (failure === 'identity') f.seed('recordings', recording.id, { ...recording, id: 'foreign' });
    if (failure === 'group')
      f.seed('media_library', media.id, {
        ...media,
        recordingGroup: { groupId: 'other', order: 0, role: 'display' },
      });
    const before = structuredClone(f.rows);
    await expect(f.media(media.id)).rejects.toThrow('unavailable');
    expect(f.rows).toEqual(before);
    seed();
    await expect(f.media(media.id)).resolves.toEqual({ refs: [ref], inlineMediaIds: [] });
  }
);

it.each(['recording', 'project-asset'] as const)(
  'admits decoder MIME parameters for %s video metadata without changing the original binding',
  async (kind) => {
    const f = fixture();
    const montage = createVideoProjectEntryWithMediaClip();
    const asset = montage.project.assets[0]!;
    const original = 'video/mp4';
    let expectedRef;
    if (kind === 'recording') {
      const recording = { ...betaV1Fixture.records.recordings[0], mimeType: original };
      const media = { ...betaV1Fixture.records.media_library[0], mimeType: original };
      expectedRef = { ...betaV1Fixture.records.asset_refs[0], mimeType: original };
      f.seed('recordings', recording.id, recording);
      f.seed('media_library', media.id, media);
      f.seed('asset_refs', expectedRef.assetId, expectedRef);
      f.owner('recording', recording.id, expectedRef.assetId);
      asset.source = { kind: 'recording', recordingId: recording.id };
      asset.metadata.size = recording.size;
    } else {
      const entry = f.asset('decoder-video', original);
      expectedRef = reference(entry.assetId, original, entry.size);
      asset.source = { kind: 'project-asset', projectAssetId: entry.id };
      asset.metadata.size = entry.size;
    }
    asset.metadata.mimeType = 'video/mp4; codecs="avc1.64002a, mp4a.40.2"';
    f.seed('video_projects', montage.id, montage);
    const before = structuredClone(f.rows);
    for (const purpose of ['editing', 'backup'] as const) {
      await expect(
        collectNativeEditingResources(
          f.tx(),
          { rootKind: 'video-project', rootId: montage.id },
          purpose
        )
      ).resolves.toEqual({ refs: [expectedRef], inlineMediaIds: [] });
    }
    expect(f.rows).toEqual(before);

    for (const mismatch of ['container', 'size'] as const) {
      const incompatible = structuredClone(montage);
      if (mismatch === 'container')
        incompatible.project.assets[0]!.metadata.mimeType = 'video/webm';
      else incompatible.project.assets[0]!.metadata.size += 1;
      f.seed('video_projects', montage.id, incompatible);
      const refused = structuredClone(f.rows);
      await expect(f.project(montage.id)).rejects.toThrow('unavailable');
      expect(f.rows).toEqual(refused);
      f.seed('video_projects', montage.id, montage);
      await expect(f.project(montage.id)).resolves.toEqual({
        refs: [expectedRef],
        inlineMediaIds: [],
      });
    }
  }
);

it('opens B with all and only retained sequence originals before and after purging history', async () => {
  const f = fixture();
  const a = f.asset('a', 'video/webm');
  const b = f.asset('b', 'video/webm');
  const first = {
    ...template.source,
    id: 'A',
    assetId: a.assetId,
    mediaId: f.publish(a),
    hasAudio: true,
  };
  const second = {
    ...template.source,
    id: 'B',
    assetId: b.assetId,
    mediaId: f.publish(b),
    hasAudio: false,
  };
  const project = sequenceWithSources(2, first, second);
  const id = project.aggregateId;
  f.review(b, f.asset('unrelated'));
  const persist = (workspace: VideoWorkspace) => {
    f.seed('video_workspaces', id, workspaceStorageHead(workspace, []));
    f.rows.get('video_workspace_history')!.clear();
    for (const row of workspaceStorageRows(workspace))
      f.seed('video_workspace_history', [id, row.ordinal], row);
  };
  persist(project);
  const read = async () =>
    (await collectNativeEditingResources(f.tx(), { rootKind: 'video-review', rootId: id })).refs
      .map((ref) => ref.assetId)
      .sort();
  expect(await read()).toEqual([a.assetId, b.assetId]);
  f.rows.get('asset_refs')!.delete(a.assetId);
  await expect(read()).rejects.toThrow();
  persist({
    ...project,
    baseline: replayReviewHistory(
      project.history,
      project.cursor,
      project.source,
      project.baseline
    ),
    history: [],
    cursor: 0,
  });
  expect(await read()).toEqual([b.assetId]);
  f.rows.get('asset_refs')!.delete(b.assetId);
  await expect(read()).rejects.toThrow();
});
