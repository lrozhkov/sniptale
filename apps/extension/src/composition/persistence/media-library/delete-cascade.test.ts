import { createSceneGradientBackground } from '../../../features/video/project/scene/background-gradient';
import { isExportReadyVideoProject } from '../../../features/video/project/validation/root';
import {
  readReviewWorkspaceFixture,
  installCascadeSource,
  createCascadeReviewWorkspace,
  readCascadeVideoProject,
  forbidGlobalDeletionReads,
} from './delete-cascade.test-support';
import { expect, it, vi } from 'vitest';
import { harness, mediaId, physicalId, mediaEntry, rows } from './delete-cascade.test-support';
import {
  deleteMediaAssetWithProjectCascade,
  StaleMediaAssetDeletePreviewError,
} from './delete-cascade';
import { createVideoProjectEntryWithMediaClip } from '../projects/index.test-support';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createQuickEditAdvancedContent } from '../../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../../features/video/review/advanced/webcam';
import { sequenceWithSources } from '../review-workspaces/backup-restore.test-support';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { buildReviewTimeMap } from '../../../features/video/review/timeline';
import { withReviewWorkspaceUsage, withVideoProjectUsage } from './usage-index-keys';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../features/video/review/document';
import { workspaceStorageHead, workspaceStorageRows } from '../review-workspaces/storage-format';
import { PrimaryMediaAssetDeleteError } from './deletion-errors';
import { acquireAssetResourceSession } from '../assets/resource-sessions';
import { listMediaAssetProjectUsageBatch } from './usage';

it('atomically removes placements, library metadata and the last physical owner', async () => {
  const project = readCascadeVideoProject();
  await deleteMediaAssetWithProjectCascade(mediaId, [
    { id: project.id, kind: 'video', name: project.project.name, primary: false },
  ]);
  const saved = rows.get('video_projects')!.get(project.id) as typeof project;
  expect(saved.project.assets).toEqual([]);
  expect(saved.project.clips).toEqual([]);
  expect(saved.workspaceRevision).toBe(1);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('project_assets')?.has('project-asset-1')).toBe(false);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(false);
  expect(harness.complete).toHaveBeenCalledTimes(1);
});

it('retains an original with an independent image project', async () => {
  rows.set(
    'image_workspaces',
    new Map([['image-project', { aggregateId: 'image-project', sourceMediaId: mediaId }]])
  );
  const before = structuredClone(rows);
  const project = readCascadeVideoProject();
  await expect(
    deleteMediaAssetWithProjectCascade(mediaId, [
      { id: project.id, kind: 'video', name: project.project.name, primary: false },
    ])
  ).rejects.toBeInstanceOf(PrimaryMediaAssetDeleteError);
  expect(rows).toEqual(before);
  expect(harness.complete).not.toHaveBeenCalled();
});

it.each(['history-only', 'current-placement', 'recovery'])(
  'preserves all source and project data when deleting a retained Montage %s dependency',
  async (mode) => {
    const original = readCascadeVideoProject();
    const project =
      mode === 'history-only' ? { ...original.project, assets: [], clips: [] } : original.project;
    const entry = withVideoProjectUsage({
      ...original,
      project,
      history: {
        version: 1,
        epoch: 'epoch',
        past: mode === 'recovery' ? [] : [{ assetId: 'history-change' }],
        future: [],
        ...(mode === 'recovery' ? { recovery: { assetId: 'recovery-change' } } : {}),
        sources: mode === 'history-only' ? [{ kind: 'project-asset', id: 'project-asset-1' }] : [],
      },
    });
    rows.get('video_projects')!.set(entry.id, entry);
    const before = structuredClone(rows);
    await expect(
      deleteMediaAssetWithProjectCascade(mediaId, [
        { id: entry.id, kind: 'video', name: entry.project.name, primary: false },
      ])
    ).rejects.toMatchObject({ name: 'MediaAssetDeletionBlockedError', reason: 'retained-history' });
    expect(rows).toEqual(before);
    expect(harness.complete).not.toHaveBeenCalled();
  }
);

it('rolls back when a new project use was not in the user warning', async () => {
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toBeInstanceOf(
    StaleMediaAssetDeletePreviewError
  );
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  expect(rows.get('video_projects')!.size).toBe(1);
  expect(harness.complete).not.toHaveBeenCalled();
});

it('deletes an unreferenced library source and its final physical object', async () => {
  rows.get('video_projects')!.clear();
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(false);
  expect(harness.complete).toHaveBeenCalledTimes(1);
});

it('retains an original saved independently after collection admission', async () => {
  rows.get('video_projects')!.clear();
  const source = { ...mediaEntry(), savedIndependently: false };
  rows.get('media_library')!.set(mediaId, source);
  const admittedOriginal = rows.get('media_library')!.get(mediaId);
  expect(admittedOriginal).toMatchObject({ savedIndependently: false });

  const saved = { ...source, savedIndependently: true };
  rows.get('media_library')!.set(mediaId, saved);
  await deleteMediaAssetWithProjectCascade(mediaId, [], undefined, true);

  expect(rows.get('media_library')!.get(mediaId)).toEqual(saved);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(true);
  expect(harness.complete).not.toHaveBeenCalled();
});

it('defers automatic logical deletion when a reader opens after candidate discovery', async () => {
  rows.get('video_projects')!.clear();
  const original = {
    ...mediaEntry(),
    savedIndependently: false,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  };
  rows.get('media_library')!.set(mediaId, original);
  expect(rows.get('media_library')!.get(mediaId)).toEqual(original);
  let readers = 0;
  vi.stubGlobal('navigator', {
    locks: {
      request: async (
        _name: string,
        options: { mode: string },
        action: (lock: object | null) => Promise<unknown>
      ) => {
        if (options.mode === 'exclusive') return action(readers ? null : {});
        readers++;
        try {
          return await action({});
        } finally {
          readers--;
        }
      },
    },
  });
  const reader = await acquireAssetResourceSession();
  try {
    await deleteMediaAssetWithProjectCascade(mediaId, [], undefined, true);
    expect(rows.get('media_library')!.get(mediaId)).toEqual(original);
    expect(rows.get('asset_refs')?.has(physicalId)).toBe(true);
    expect(harness.complete).not.toHaveBeenCalled();
    await reader.release();
    await deleteMediaAssetWithProjectCascade(mediaId, [], undefined, true);
    expect(rows.get('media_library')?.has(mediaId)).toBe(false);
    expect(harness.complete).toHaveBeenCalledOnce();
  } finally {
    await reader.release();
    vi.unstubAllGlobals();
  }
});

it('keeps shared physical bytes when another owner remains', async () => {
  rows.get('video_projects')!.clear();
  rows.get('asset_owners')!.set(JSON.stringify(['scenario-asset', 'other', 'body']), {
    assetId: physicalId,
    ownerId: 'other',
    ownerKind: 'scenario-asset',
    role: 'body',
  });
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(true);
  expect(rows.get('asset_operations')?.size ?? 0).toBe(0);
  expect(harness.complete).not.toHaveBeenCalled();
});

it('keeps the committed deletion intent when physical cleanup must retry', async () => {
  rows.get('video_projects')!.clear();
  harness.complete.mockRejectedValueOnce(new Error('OPFS unavailable'));
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toThrow('OPFS unavailable');
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_operations')?.size).toBe(1);
});

it('refuses to delete a recording required as a video primary source', async () => {
  const project = readCascadeVideoProject();
  project.project.baseRecordingId = 'recording-1';
  rows.get('video_projects')!.set(project.id, project);
  rows.get('media_library')!.set(mediaId, {
    ...mediaEntry(),
    source: { kind: 'recording', recordingId: 'recording-1' },
  });
  await expect(
    deleteMediaAssetWithProjectCascade(mediaId, [
      { id: project.id, kind: 'video', name: project.project.name, primary: true },
    ])
  ).rejects.toThrow('primary source');
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  expect(harness.complete).not.toHaveBeenCalled();
});

it('fails closed on an invalid project row without deleting the file', async () => {
  rows.get('video_projects')!.set('invalid', { id: 'invalid' });
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  expect(harness.complete).not.toHaveBeenCalled();
});

it.each([
  ['music', 1, false],
  ['voiceover', 1, false],
  ['music', 2, false],
  ['voiceover', 2, false],
  ['music', 2, true],
] as const)(
  'purges auxiliary %s in format %i, invalid baseline=%s',
  async (lane, formatVersion, invalidBaseline) => {
    const advanced = createQuickEditAdvancedState();
    advanced.audio[lane].push({
      id: 'music',
      assetId: mediaId,
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    });
    advanced.audio.original.mutes = [
      { id: 'detached', kind: 'range', start: 1, end: 2, volume: 0.5 },
    ];
    if (lane === 'voiceover') {
      advanced.audio.voiceoverSegments = buildReviewTimeMap(2, []);
      advanced.audio.original.mutes.push({ id: 'take-mute', kind: 'take', clipId: 'music' });
    }
    rows.set(
      'video_workspaces',
      new Map([['recording:other', createCascadeReviewWorkspace(advanced)]])
    );
    if (formatVersion === 2) {
      const previous = parseVideoWorkspace(rows.get('video_workspaces')!.get('recording:other'));
      if (!previous) throw new Error('Invalid review fixture');
      const workspace = {
        ...previous,
        formatVersion: 2 as const,
        baseline: replayReviewHistory(
          [],
          0,
          previous.source,
          reviewAdvancedContentBaseline(previous.advanced)
        ),
      };
      rows
        .get('video_workspaces')!
        .set(
          workspace.aggregateId,
          workspaceStorageHead(workspace, withReviewWorkspaceUsage(workspace).usageReferenceKeys)
        );
      const historyRows = workspaceStorageRows(workspace);
      if (invalidBaseline) {
        const baselineRow = historyRows.find((row) => 'baseline' in row);
        if (!baselineRow || !('baseline' in baselineRow)) throw new Error('Missing baseline');
        baselineRow.baseline.edits = [
          { id: 'invalid-cut', kind: 'cut', start: 2, end: 1, requestedStart: 2, requestedEnd: 1 },
        ];
      }
      rows.set(
        'video_workspace_history',
        new Map(historyRows.map((row) => [JSON.stringify([row.aggregateId, row.ordinal]), row]))
      );
    }
    const project = [...rows.get('video_projects')!.values()][0] as ReturnType<
      typeof createVideoProjectEntryWithMediaClip
    >;
    if (invalidBaseline) {
      const snapshot = structuredClone(rows);
      await expect(
        deleteMediaAssetWithProjectCascade(mediaId, [
          { id: project.id, kind: 'video', name: project.project.name, primary: false },
          { id: 'recording:other', kind: 'review', name: 'clip.webm', primary: false },
        ])
      ).rejects.toMatchObject({ reason: 'invalid-graph' });
      expect([...rows].map(([name, store]) => [name, [...store]])).toEqual(
        [...snapshot].map(([name, store]) => [name, [...store]])
      );
      expect(harness.complete).not.toHaveBeenCalled();
      return;
    }
    await deleteMediaAssetWithProjectCascade(mediaId, [
      { id: project.id, kind: 'video', name: project.project.name, primary: false },
      { id: 'recording:other', kind: 'review', name: 'clip.webm', primary: false },
    ]);
    const review = parseVideoWorkspace(readReviewWorkspaceFixture('recording:other'));
    expect(review).not.toBeNull();
    expect(review!.advanced.audio[lane]).toEqual([]);
    expect(review!.advanced.audio.original.mutes).toEqual([
      { id: 'detached', kind: 'range', start: 1, end: 2, volume: 0.5 },
    ]);
    expect(review!.revision).toBe(2);
    expect(rows.get('media_library')?.has(mediaId)).toBe(false);
    expect(harness.complete).toHaveBeenCalledTimes(1);
  }
);

it('detaches a disabled webcam held only by redo history when its Library origin is deleted', async () => {
  const source = { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' };
  const before = createQuickEditAdvancedContent();
  const webcam = {
    ...createQuickEditWebcam('project-asset:private-camera', source, source),
    enabled: false,
  };
  rows.get('project_assets')!.set('private-camera', {
    id: 'private-camera',
    assetId: 'camera-body',
    mimeType: 'video/webm',
    size: 5,
    createdAt: 1,
    originMediaId: mediaId,
  });
  rows.get('asset_refs')!.set('camera-body', { assetId: 'camera-body' });
  rows.get('asset_owners')!.set(JSON.stringify(['project-asset', 'private-camera', 'body']), {
    ownerKind: 'project-asset',
    ownerId: 'private-camera',
    role: 'body',
    assetId: 'camera-body',
  });
  rows.set(
    'video_workspaces',
    new Map([
      [
        'recording:other',
        {
          aggregateId: 'recording:other',
          formatVersion: 1,
          sourceAssetId: 'primary-physical',
          source,
          revision: 1,
          cursor: 0,
          advanced: createQuickEditAdvancedState(),
          createdAt: 1,
          updatedAt: 1,
          history: [
            {
              id: 'attach',
              at: 1,
              target: 'advancedContent',
              before,
              after: { ...before, webcam },
            },
          ],
        },
      ],
    ])
  );
  rows.get('video_projects')!.clear();
  await deleteMediaAssetWithProjectCascade(mediaId, [
    { id: 'recording:other', kind: 'review', name: 'clip.webm', primary: false },
  ]);
  const review = parseVideoWorkspace(readReviewWorkspaceFixture('recording:other'));
  expect(review).not.toBeNull();
  expect(review!.history).toEqual([]);
  expect(review!.advanced.webcam).toBeUndefined();
  expect(review!.cursor).toBe(0);
  expect(rows.get('project_assets')!.has('private-camera')).toBe(false);
  expect(rows.get('asset_refs')!.has('camera-body')).toBe(false);
});

it('retains a primary source while its own quick-edit project exists', async () => {
  rows.get('video_projects')!.clear();
  rows.set(
    'video_workspaces',
    new Map([
      [
        mediaId,
        {
          aggregateId: mediaId,
          formatVersion: 1,
          sourceAssetId: physicalId,
          source: { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' },
          revision: 1,
          cursor: 0,
          history: [],
          advanced: createQuickEditAdvancedState(),
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    ])
  );
  const before = structuredClone(rows);
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toThrow('primary source');
  expect(rows).toEqual(before);
});

it('retains an active source when Quick Edit commits after delete confirmation was prepared', async () => {
  const id = 'selected-recording';
  const original = {
    ...mediaEntry(),
    id,
    source: { kind: 'recording', recordingId: 'original-recording' },
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 20 },
  };
  rows.get('media_library')!.set(id, original);
  expect((await listMediaAssetProjectUsageBatch([id])).get(id)).toEqual([]);

  const review = parseVideoWorkspace({ ...createCascadeReviewWorkspace(), sourceMediaId: id });
  if (!review) throw new Error('Invalid Quick Edit fixture');
  const db = await harness.db();
  const publication = db.transaction(['video_workspaces', 'video_workspace_history'], 'readwrite');
  await publication.objectStore('video_workspaces').put(workspaceStorageHead(review, []));
  for (const row of workspaceStorageRows(review)) {
    await publication.objectStore('video_workspace_history').put(row);
  }
  await publication.done;

  const before = structuredClone(rows);
  const onCommitted = vi.fn();
  await expect(
    deleteMediaAssetWithProjectCascade(id, [], undefined, false, {
      confirmedLibraryDeletion: true,
      onCommitted,
    })
  ).rejects.toBeInstanceOf(PrimaryMediaAssetDeleteError);
  expect(rows).toEqual(before);
  expect(onCommitted).not.toHaveBeenCalled();
  expect(harness.complete).not.toHaveBeenCalled();
});

it('ignores unrelated invalid scenario metadata with a known disjoint project identity', async () => {
  rows.get('video_projects')!.clear();
  rows.set('scenario_projects', new Map([['other', { id: 'other', invalid: true }]]));
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('scenario_projects')?.has('other')).toBe(true);
});

it('ignores invalid metadata on a scenario child with disjoint dependency locators', async () => {
  rows.get('video_projects')!.clear();
  rows.set(
    'scenario_assets',
    new Map([
      [
        'other',
        {
          id: 'other',
          assetId: 'other-physical',
          galleryAssetId: 'other-library',
          borrowedMediaId: 'other-library',
        },
      ],
    ])
  );
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('scenario_assets')?.has('other')).toBe(true);
});

it.each([mediaId, null, 42, '', 'x'.repeat(257), undefined])(
  'retains a source when quick-edit primary-source evidence is invalid (%s)',
  async (sourceMediaId) => {
    rows.get('video_projects')!.clear();
    rows
      .get('media_library')!
      .set(mediaId, { ...mediaEntry(), source: { kind: 'recording', recordingId: 'recording-1' } });
    const aggregateId = sourceMediaId === mediaId ? mediaId : 'recording:quick-project:uncertain';
    const evidence = {
      aggregateId: sourceMediaId === undefined ? undefined : aggregateId,
      sourceMediaId,
      invalid: true,
    };
    rows.set('video_workspaces', new Map([['uncertain-archive', evidence]]));
    const before = structuredClone(rows);
    await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'quick-edit',
    });
    expect(rows).toEqual(before);
    expect(harness.complete).not.toHaveBeenCalled();
  }
);

it.each([
  { aggregateId: 'other', invalid: true },
  { aggregateId: 'other', sourceMediaId: 'disjoint-source', invalid: true },
])('does not validate disjoint quick-edit primary-source rows (%j)', async (evidence) => {
  rows.get('video_projects')!.clear();
  rows.set('video_workspaces', new Map([['other', evidence]]));
  rows.get('media_library')!.set(mediaId, {
    ...mediaEntry(),
    kind: 'image',
    source: { kind: 'stored-asset', assetId: physicalId },
  });
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('video_workspaces')?.has('other')).toBe(true);
});

it('ignores unrelated video entry metadata only when its complete project document proves no use', async () => {
  const entry = createVideoProjectEntryWithMediaClip();
  entry.project.assets[0]!.source = { kind: 'project-asset', projectAssetId: 'other-source' };
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, { ...entry, updatedAt: 'invalid' });
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('video_projects')?.has(entry.id)).toBe(true);
});

it('refuses related invalid scenario children and retains every store', async () => {
  rows.get('video_projects')!.clear();
  rows.set(
    'scenario_assets',
    new Map([['related', { id: 'related', assetId: physicalId, borrowedMediaId: mediaId }]])
  );
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'scenario-asset',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(true);
});

it('refuses ambiguous scenario dependency locators', async () => {
  rows.get('video_projects')!.clear();
  rows.set(
    'scenario_assets',
    new Map([['unknown', { id: 'unknown', assetId: physicalId, borrowedMediaId: 42 }]])
  );
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'scenario-asset',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
});

it('refuses invalid video metadata when the domain document references the selected media', async () => {
  const entry = createVideoProjectEntryWithMediaClip();
  rows.get('video_projects')!.set(entry.id, { ...entry, updatedAt: 'invalid' });
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'video-project',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
});

it.each([true, false])(
  'refuses a related invalid scenario root (borrowed=%s)',
  async (borrowed) => {
    rows.get('video_projects')!.clear();
    rows.set(
      'scenario_assets',
      new Map([
        [
          'child',
          {
            id: 'child',
            assetId: physicalId,
            projectId: 'related',
            galleryAssetId: mediaId,
            ...(borrowed ? { borrowedMediaId: mediaId } : {}),
            mimeType: 'image/png',
            width: 100,
            height: 100,
            size: 5,
            createdAt: 1,
          },
        ],
      ])
    );
    rows.set('scenario_projects', new Map([['related', { id: 'related', invalid: true }]]));
    await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'scenario-project',
    });
    expect(rows.get('scenario_assets')?.has('child')).toBe(true);
    expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  }
);

it('retains a stored image used by an invalid child with legacy empty borrowing', async () => {
  rows.get('video_projects')!.clear();
  rows
    .get('media_library')!
    .set(mediaId, { ...mediaEntry(), source: { kind: 'stored-asset', assetId: physicalId } });
  rows.set(
    'scenario_assets',
    new Map([['related', { id: 'related', assetId: physicalId, borrowedMediaId: '' }]])
  );
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'scenario-asset',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
});

it.each(['timeline', 'effects', 'asset metadata'] as const)(
  'ignores disjoint video %s failures while preserving the project record',
  async (failure) => {
    const entry = createVideoProjectEntryWithMediaClip();
    entry.project.assets[0]!.source = { kind: 'project-asset', projectAssetId: 'other-source' };
    const project = {
      ...entry.project,
      ...(failure === 'timeline' ? { tracks: 'invalid' } : {}),
      ...(failure === 'effects' ? { effectSnapshots: 'invalid' } : {}),
      ...(failure === 'asset metadata'
        ? {
            assets: entry.project.assets.map((asset) => ({
              ...asset,
              metadata: { ...asset.metadata, width: -1 },
            })),
          }
        : {}),
    };
    rows.get('video_projects')!.clear();
    const invalid = { ...entry, project };
    rows.get('video_projects')!.set(entry.id, invalid);
    await deleteMediaAssetWithProjectCascade(mediaId, []);
    expect(rows.get('media_library')?.has(mediaId)).toBe(false);
    expect(rows.get('video_projects')?.get(entry.id)).toEqual(invalid);
  }
);

it.each([
  { kind: 'library-asset', mediaId: 'other' },
  { kind: 'recording', recordingId: 'other' },
  { kind: 'project-asset', projectAssetId: 'other' },
  { kind: 'scenario-asset', scenarioAssetId: 'other' },
])('checks disjoint source identities despite invalid effects: %j', async (source) => {
  const entry = createVideoProjectEntryWithMediaClip();
  const project = {
    ...entry.project,
    effectSnapshots: 'invalid',
    assets: entry.project.assets.map((asset) => ({ ...asset, source })),
  };
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, { ...entry, project });
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
});

it.each([
  { version: 1 },
  { assets: null },
  { assets: [null] },
  { assets: [{ source: { kind: 'unknown', mediaId } }] },
  { assets: [{ source: { kind: 'library-asset' } }] },
  { source: { kind: 'unknown' } },
  { source: { kind: 'recording' } },
  { source: { kind: 'scenario' } },
  { baseRecordingId: [] },
  { templateInstances: [{}] },
])('retains media when the video dependency envelope is ambiguous: %j', async (changes) => {
  const entry = createVideoProjectEntryWithMediaClip();
  rows
    .get('video_projects')!
    .set(entry.id, { ...entry, project: { ...entry.project, ...changes } });
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'video-project',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
});

it.each([
  { retired: false, templateInstances: [] },
  { retired: true, templateInstances: [] },
  { retired: true, templateInstances: [{ id: 'obsolete' }] },
])(
  'removes an unrelated file without losing the legacy project’s exact claims: %j',
  async ({ retired, templateInstances }) => {
    const entry = createVideoProjectEntryWithMediaClip();
    const legacy = {
      ...entry,
      project: { ...entry.project, templateInstances },
      ...(retired ? { __sniptaleRetiredVideoProjectV1: true } : {}),
    };
    const independent = {
      ...mediaEntry(),
      id: 'independent',
      kind: 'screenshot',
      source: { kind: 'screenshot' },
      mimeType: 'image/png',
      blob: new Blob(['image'], { type: 'image/png' }),
      imageContentState: 'original',
      workspaceRevision: 0,
    };
    rows.get('video_projects')!.clear();
    rows.get('video_projects')!.set(entry.id, legacy);
    rows.get('media_library')!.set(independent.id, independent);

    await deleteMediaAssetWithProjectCascade(independent.id, [], undefined, false, {
      confirmedLibraryDeletion: true,
    });
    expect(rows.get('media_library')?.has(independent.id)).toBe(false);
    expect(rows.get('video_projects')?.get(entry.id)).toEqual(legacy);

    await expect(
      deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
        confirmedLibraryDeletion: true,
      })
    ).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'video-project',
    });
    expect(rows.get('media_library')?.has(mediaId)).toBe(true);
    expect(rows.get('video_projects')?.get(entry.id)).toEqual(legacy);
  }
);

it('does not globally block deletion on an already retired opaque Montage', async () => {
  const entry = createVideoProjectEntryWithMediaClip();
  const retired = {
    ...entry,
    project: {
      ...entry.project,
      assets: entry.project.assets.map((asset) => ({
        ...asset,
        source: { kind: 'library-asset', mediaId: 'other-source' },
      })),
      effectSnapshots: 'invalid',
      templateInstances: [{ id: 'opaque' }],
    },
    __sniptaleRetiredVideoProjectV1: true,
  };
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, retired);
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'video-project',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  await deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
    confirmedLibraryDeletion: true,
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('video_projects')?.get(entry.id)).toEqual(retired);
});

it.each([
  { retired: false, invalid: false },
  { retired: false, invalid: true },
  { retired: true, invalid: true },
])('retains a legacy Montage recording-part source: %j', async ({ retired, invalid }) => {
  const entry = createVideoProjectEntryWithMediaClip({ version: 5 });
  const project = {
    ...entry.project,
    templateInstances: [],
    ...(invalid ? { effectSnapshots: 'invalid' } : {}),
    assets: entry.project.assets.map((asset) => ({
      ...asset,
      type: 'RECORDING',
      recordingPart: { recordingId: 'camera-source', role: 'camera' },
    })),
  };
  rows.get('media_library')!.set(mediaId, {
    ...mediaEntry(),
    source: { kind: 'recording', recordingId: 'camera-source' },
  });
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, {
    ...entry,
    project,
    ...(retired ? { __sniptaleRetiredVideoProjectV1: true } : {}),
  });

  await expect(
    deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
      confirmedLibraryDeletion: true,
    })
  ).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'video-project',
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
});

it.each(['current source', 'history source'] as const)(
  'retains the exact %s in a retired Montage with an unreadable sibling',
  async (claim) => {
    const entry = createVideoProjectEntryWithMediaClip();
    const retired = {
      ...entry,
      __sniptaleRetiredVideoProjectV1: true,
      project: {
        ...entry.project,
        templateInstances: [],
        assets: [
          ...(claim === 'current source' ? entry.project.assets : []),
          { source: { kind: 'unknown' } },
        ],
      },
      ...(claim === 'history source'
        ? { history: { sources: [{ kind: 'project-asset', id: 'project-asset-1' }, null] } }
        : {}),
    };
    rows.get('video_projects')!.clear();
    rows.get('video_projects')!.set(entry.id, retired);
    await expect(
      deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
        confirmedLibraryDeletion: true,
      })
    ).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'video-project',
    });
    expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  }
);

it.each([
  {
    id: mediaId,
    media: { kind: 'recording', source: { kind: 'recording', recordingId: '' } },
    project: { baseRecordingId: '', assets: [] },
  },
  {
    id: 'project-asset:legacy-source',
    media: { kind: 'screenshot', source: { kind: 'screenshot' } },
    project: {
      assets: [{ source: { kind: 'project-asset', projectAssetId: 'legacy-source' } }],
    },
  },
])('protects known retired Montage legacy identities: $id', async ({ id, media, project }) => {
  const entry = createVideoProjectEntryWithMediaClip();
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, {
    ...entry,
    __sniptaleRetiredVideoProjectV1: true,
    project: { ...entry.project, ...project, templateInstances: [] },
  });
  rows.get('media_library')!.set(id, { ...mediaEntry(), ...media, id });

  await expect(
    deleteMediaAssetWithProjectCascade(id, [], undefined, false, { confirmedLibraryDeletion: true })
  ).rejects.toMatchObject({ reason: 'invalid-graph', graphDomain: 'video-project' });
  expect(rows.get('media_library')?.has(id)).toBe(true);
});

it.each(['base', 'origin'] as const)(
  'protects a recording used by an invalid project %s source',
  async (primary) => {
    const entry = createVideoProjectEntryWithMediaClip();
    const project = {
      ...entry.project,
      effectSnapshots: 'invalid',
      assets: [],
      baseRecordingId: primary === 'base' ? 'required' : null,
      source:
        primary === 'origin' ? { kind: 'recording', recordingId: 'required' } : { kind: 'manual' },
    };
    rows
      .get('media_library')!
      .set(mediaId, { ...mediaEntry(), source: { kind: 'recording', recordingId: 'required' } });
    rows.get('video_projects')!.clear();
    rows.get('video_projects')!.set(entry.id, { ...entry, project });
    await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'video-project',
    });
    expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  }
);

it.each([
  { kind: 'recording', recordingId: 'other' },
  { kind: 'scenario', scenarioProjectId: 'other' },
])('accepts a disjoint project origin: %j', async (source) => {
  const entry = createVideoProjectEntryWithMediaClip();
  const project = { ...entry.project, source, assets: [], effectSnapshots: 'invalid' };
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, { ...entry, project });
  await deleteMediaAssetWithProjectCascade(mediaId, []);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
});

it('purges a secondary source from a text-capable project and retains independent authored text', async () => {
  const project = createVideoProjectEntryWithMediaClip({ version: 5 });
  const asset = project.project.assets[0]!;
  project.project.textDocuments = [
    {
      id: 'source-text',
      binding: { kind: 'source', assetId: asset.id, sourceInstanceId: 'source-placement' },
      document: { version: 1, fragments: [] },
    },
    {
      id: 'independent-text',
      binding: { kind: 'project' },
      document: { version: 1, fragments: [] },
    },
  ];
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(project.id, project);
  await deleteMediaAssetWithProjectCascade(mediaId, [
    { id: project.id, kind: 'video', name: project.project.name, primary: false },
  ]);
  const saved = rows.get('video_projects')!.get(project.id) as typeof project;
  expect(saved.project.textDocuments?.map(({ id }) => id)).toEqual(['independent-text']);
  expect(saved.project.assets).toEqual([]);
  expect(saved.project.clips).toEqual([]);
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(false);
  expect(harness.complete).toHaveBeenCalledTimes(1);
});

it.each(
  ([undefined, 18] as const).flatMap((blur) =>
    (['dormant', 'active'] as const).map((mode) => ({ mode, blur }))
  )
)(
  'purges a confirmed %s background source without losing unrelated variants',
  async ({ mode, blur }) => {
    const entry = createVideoProjectEntryWithMediaClip({ version: blur === undefined ? 14 : 16 });
    const originalAsset = entry.project.assets[0]!;
    const image = {
      ...originalAsset,
      type: 'IMAGE' as const,
      metadata: {
        ...originalAsset.metadata,
        duration: null,
        hasAudio: false,
        mimeType: 'image/png',
      },
    };
    const solid = { kind: 'solid' as const, color: '#abcdef' };
    const gradient = {
      ...createSceneGradientBackground('#123456ff'),
      animation: { mode: 'breathe' as const, speed: 42, intensity: 61 },
    };
    const remembered = {
      solid,
      gradient,
      image: { kind: 'image' as const, assetId: image.id, imageFit: 'contain' as const },
    };
    entry.project.assets = [image];
    entry.project.clips = [];
    entry.project.sceneBackground =
      mode === 'dormant'
        ? { ...gradient, remembered }
        : { kind: 'image', assetId: image.id, remembered };
    if (blur !== undefined) entry.project.sceneBackground.blur = blur;
    rows.get('video_projects')!.clear();
    rows.get('video_projects')!.set(entry.id, entry);
    rows.get('media_library')!.set(mediaId, {
      ...mediaEntry(),
      kind: 'image',
      mimeType: 'image/png',
      filename: 'background.png',
      originalFilename: 'background.png',
      duration: null,
    });
    rows.get('project_assets')!.set('project-asset-1', {
      id: 'project-asset-1',
      assetId: physicalId,
      createdAt: 1,
      size: 5,
      mimeType: 'image/png',
    });
    rows.get('asset_refs')!.set(physicalId, {
      assetId: physicalId,
      createdAt: 1,
      size: 5,
      mimeType: 'image/png',
      storagePath: 'object',
    });
    expect(isExportReadyVideoProject(entry.project)).toBe(true);
    await deleteMediaAssetWithProjectCascade(mediaId, [
      { id: entry.id, kind: 'video', name: entry.project.name, primary: false },
    ]);
    const saved = rows.get('video_projects')!.get(entry.id) as typeof entry;
    expect(saved.workspaceRevision).toBe(1);
    expect(saved.project.version).toBe(blur === undefined ? 14 : 16);
    expect(saved.project.sceneBackground?.blur).toBe(blur);
    expect(saved.project.assets).toEqual([]);
    expect(saved.project.sceneBackground).toMatchObject({ remembered: { solid, gradient } });
    expect(saved.project.sceneBackground?.remembered?.image).toBeUndefined();
    expect(saved.project.sceneBackground).toMatchObject(mode === 'dormant' ? gradient : solid);
    expect(isExportReadyVideoProject(saved.project)).toBe(true);
    expect(rows.get('media_library')?.has(mediaId)).toBe(false);
    expect(rows.get('project_assets')?.has('project-asset-1')).toBe(false);
    expect(rows.get('asset_refs')?.has(physicalId)).toBe(false);
    expect(harness.complete).toHaveBeenCalledOnce();
  }
);

it('purges deleted comment sources through the cascade and preserves independent notes', async () => {
  const entry = createVideoProjectEntryWithMediaClip({ version: 23 });
  const asset = entry.project.assets[0]!;
  entry.project.commentDocuments = [
    {
      id: 'bound',
      binding: { kind: 'source', assetId: asset.id, sourceInstanceId: 'placement' },
      annotations: [],
      canvasComments: [],
    },
    {
      id: 'independent',
      binding: { kind: 'project' },
      annotations: [{ id: 'note', text: 'Independent note', anchor: { kind: 'point', time: 0 } }],
      canvasComments: [],
    },
  ];
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, entry);
  await deleteMediaAssetWithProjectCascade(mediaId, [
    { id: entry.id, kind: 'video', name: entry.project.name, primary: false },
  ]);
  const saved = rows.get('video_projects')!.get(entry.id);
  expect(saved).toMatchObject({
    project: {
      version: 23,
      commentDocuments: [entry.project.commentDocuments[1]],
      assets: [],
      clips: [],
    },
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(false);
  expect(harness.complete).toHaveBeenCalledTimes(1);
});

it('purges dormant source audio documents in the same root as their deleted source', async () => {
  const entry = createVideoProjectEntryWithMediaClip({ version: 28 });
  const asset = entry.project.assets[0]!;
  entry.project.sourceAudioDocuments = [
    {
      id: 'envelope',
      binding: { kind: 'source', assetId: asset.id, sourceInstanceId: 'dormant' },
      ranges: [{ id: 'gain', start: 0, end: 1, volume: 2 }],
      mutes: [],
    },
  ];
  entry.project.clips = [];
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, entry);
  await deleteMediaAssetWithProjectCascade(mediaId, [
    { id: entry.id, kind: 'video', name: entry.project.name, primary: false },
  ]);
  expect(rows.get('video_projects')!.get(entry.id)).toMatchObject({
    project: { version: 28, sourceAudioDocuments: [], assets: [], clips: [] },
  });
  expect(harness.complete).toHaveBeenCalledOnce();
});

it('purges dormant whole source voice documents atomically with their source Library material', async () => {
  const { createVideoProjectTrack } =
    await import('../../../features/video/project/factories/creation');
  const entry = createVideoProjectEntryWithMediaClip({ version: 31 });
  const source = entry.project.assets[0]!;
  const audio = {
    ...source,
    id: 'retained-native-take',
    type: 'AUDIO' as const,
    source: { kind: 'project-asset' as const, projectAssetId: 'voice-private' },
  };
  const track = createVideoProjectTrack('Voice', 1, 'AUDIO');
  entry.project.assets.push(audio);
  entry.project.tracks.push(track);
  entry.project.clips = [];
  entry.project.sourceVoiceoverDocuments = [
    {
      id: 'voice',
      trackId: track.id,
      enabled: false,
      binding: { kind: 'source', assetId: source.id, sourceInstanceId: 'dormant-source' },
      reference: [
        { kind: 'keep', rate: 1, sourceStart: 0, sourceEnd: 10, resultStart: 0, resultEnd: 10 },
      ],
      take: {
        id: 'take',
        assetId: audio.id,
        timelineStart: 0,
        sourceOffset: 0,
        duration: 4,
        volume: 1,
        muted: true,
        dormant: true,
        fadeIn: 0,
        fadeOut: 0,
        sourceAnchor: [{ start: 0, end: 4, offset: 0, duration: 4 }],
      },
    },
  ];
  expect(isExportReadyVideoProject(entry.project)).toBe(true);
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, entry);
  await deleteMediaAssetWithProjectCascade(mediaId, [
    { id: entry.id, kind: 'video', name: entry.project.name, primary: false },
  ]);
  expect(rows.get('video_projects')!.get(entry.id)).toMatchObject({
    workspaceRevision: 1,
    project: { version: 31, sourceVoiceoverDocuments: [], assets: [audio], clips: [] },
  });
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_refs')?.has(physicalId)).toBe(false);
  expect(harness.complete).toHaveBeenCalledOnce();
});

it('deletes one source without enumerating unrelated project stores', async () => {
  rows.get('video_projects')!.clear();
  await forbidGlobalDeletionReads();
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).resolves.toBeUndefined();
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(harness.complete).toHaveBeenCalledTimes(1);
});

it('purges unrelated Trash and retains known retired Montage references', async () => {
  const entry = createVideoProjectEntryWithMediaClip();
  const retired = {
    ...entry,
    __sniptaleRetiredVideoProjectV1: true,
    project: {
      ...entry.project,
      templateInstances: [{ id: 'opaque' }],
      assets: [
        ...entry.project.assets,
        { source: { kind: 'project-asset', projectAssetId: 'legacy-source' } },
        { source: { kind: 'unknown', mediaId: 'opaque-source' } },
      ],
    },
    history: {
      sources: [
        { kind: 'library-asset', id: 'history-held' },
        { kind: 'unknown', id: 'opaque-history' },
        { kind: 'scenario-project', id: 'independent' },
        { kind: 'scenario-project', id: 'manual-independent' },
      ],
    },
  };
  const makeScreenshot = (id: string, extra: Record<string, unknown> = {}) => ({
    ...mediaEntry(),
    id,
    kind: 'screenshot',
    source: { kind: 'screenshot' },
    mimeType: 'image/png',
    blob: new Blob(['image'], { type: 'image/png' }),
    imageContentState: 'original',
    workspaceRevision: 0,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 20, trashedAt: 20 },
    ...extra,
  });
  const independent = makeScreenshot('independent');
  const manualIndependent = makeScreenshot('manual-independent');
  const collectable = makeScreenshot('collectable-original', {
    savedIndependently: false,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
  const legacyAlias = makeScreenshot('project-asset:legacy-source');
  const historyHeld = makeScreenshot('history-held');
  const opaqueSource = makeScreenshot('opaque-source');
  const opaqueHistory = makeScreenshot('opaque-history');
  rows.get('video_projects')!.clear();
  rows.get('video_projects')!.set(entry.id, retired);
  rows.get('media_library')!.set(independent.id, independent);
  rows.get('media_library')!.set(manualIndependent.id, manualIndependent);
  rows.get('media_library')!.set(collectable.id, collectable);
  rows.get('media_library')!.set(legacyAlias.id, legacyAlias);
  rows.get('media_library')!.set(historyHeld.id, historyHeld);
  rows.get('media_library')!.set(opaqueSource.id, opaqueSource);
  rows.get('media_library')!.set(opaqueHistory.id, opaqueHistory);
  rows.get('media_library')!.set(mediaId, {
    ...mediaEntry(),
    lifecycle: independent.lifecycle,
  });

  await expect(deleteMediaAssetWithProjectCascade(independent.id, [])).rejects.toMatchObject({
    reason: 'invalid-graph',
    graphDomain: 'video-project',
  });
  expect(rows.get('media_library')?.has(independent.id)).toBe(true);

  // Admit project-retained cleanup so this assertion reaches graph validation.
  // Native Node locks can be held by resource readers in other Vitest workers.
  const request = vi.fn(
    async (_name: string, _options: LockOptions, run: (lock: object) => Promise<void>) => run({})
  );
  const beforeCollection = structuredClone(rows);
  vi.stubGlobal('navigator', { locks: { request } });
  try {
    await expect(
      deleteMediaAssetWithProjectCascade(collectable.id, [], undefined, true)
    ).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'video-project',
    });
  } finally {
    vi.unstubAllGlobals();
  }
  expect(request).toHaveBeenCalledExactlyOnceWith(
    'sniptale:assets:resource-readers',
    { mode: 'exclusive', ifAvailable: true },
    expect.any(Function)
  );
  expect(rows).toEqual(beforeCollection);
  expect(harness.complete).not.toHaveBeenCalled();

  await deleteMediaAssetWithProjectCascade(independent.id, [], undefined, false, {
    automaticTrashAdmission: { trashedAt: 20, originalSaveId: undefined },
  });
  expect(rows.get('media_library')?.has(independent.id)).toBe(false);
  expect(rows.get('video_projects')?.get(entry.id)).toEqual(retired);

  await deleteMediaAssetWithProjectCascade(manualIndependent.id, [], undefined, false, {
    confirmedLibraryDeletion: true,
  });
  expect(rows.get('media_library')?.has(manualIndependent.id)).toBe(false);

  for (const retainedId of [
    mediaId,
    legacyAlias.id,
    historyHeld.id,
    opaqueSource.id,
    opaqueHistory.id,
  ]) {
    await expect(
      deleteMediaAssetWithProjectCascade(retainedId, [], undefined, false, {
        automaticTrashAdmission: { trashedAt: 20, originalSaveId: undefined },
      })
    ).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'video-project',
    });
    expect(rows.get('media_library')?.has(retainedId)).toBe(true);
    expect(rows.get('video_projects')?.get(entry.id)).toEqual(retired);
  }
});

it.each([
  { assets: [{ source: { kind: 'unknown', mediaId: 'unknown:media' } }] },
  { templateInstances: [] },
])(
  'retains unrelated media during unattended Trash cleanup when a non-retired Montage is unverified: %j',
  async (changes) => {
    const entry = createVideoProjectEntryWithMediaClip();
    const independent = {
      ...mediaEntry(),
      id: 'independent',
      kind: 'screenshot',
      source: { kind: 'screenshot' },
      mimeType: 'image/png',
      blob: new Blob(['image'], { type: 'image/png' }),
      imageContentState: 'original',
      workspaceRevision: 0,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 20, trashedAt: 20 },
    };
    rows.get('video_projects')!.clear();
    rows.get('video_projects')!.set(entry.id, {
      ...entry,
      project: { ...entry.project, ...changes },
    });
    rows.get('media_library')!.set(independent.id, independent);

    await expect(
      deleteMediaAssetWithProjectCascade(independent.id, [], undefined, false, {
        automaticTrashAdmission: { trashedAt: 20, originalSaveId: undefined },
      })
    ).rejects.toMatchObject({
      reason: 'invalid-graph',
      graphDomain: 'video-project',
    });
    expect(rows.get('media_library')?.has(independent.id)).toBe(true);
    expect(harness.complete).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  'retains a live Montage Library alias with invalid metadata=%s',
  async (invalid) => {
    const entry = createVideoProjectEntryWithMediaClip();
    const projectAssetId = 'legacy-source-alias';
    const id = `project-asset:${projectAssetId}`;
    entry.project.assets[0]!.source = { kind: 'project-asset', projectAssetId };
    const media = {
      ...mediaEntry(),
      id,
      kind: 'screenshot',
      source: { kind: 'screenshot' },
      mimeType: 'image/png',
      blob: new Blob(['image'], { type: 'image/png' }),
      imageContentState: 'original',
      workspaceRevision: 0,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 20, trashedAt: 20 },
    };
    rows.get('video_projects')!.clear();
    rows
      .get('video_projects')!
      .set(entry.id, invalid ? { ...entry, workspaceRevision: 'invalid' } : entry);
    rows.get('media_library')!.set(id, media);
    const before = structuredClone(rows);

    await expect(
      deleteMediaAssetWithProjectCascade(id, [], undefined, false, {
        automaticTrashAdmission: { trashedAt: 20, originalSaveId: undefined },
      })
    ).rejects.toMatchObject(
      invalid
        ? { reason: 'invalid-graph', graphDomain: 'video-project' }
        : { name: 'StaleMediaAssetDeletePreviewError' }
    );
    expect(rows).toEqual(before);
    expect(harness.complete).not.toHaveBeenCalled();
  }
);

it.each([undefined, 21, 20])(
  'rejects stale automatic Trash admission after replacement at %s',
  async (trashedAt) => {
    rows.get('video_projects')!.clear();
    const replacement = {
      ...mediaEntry(),
      originalSaveId: '22222222-2222-4222-8222-222222222222',
      lifecycle: {
        storageClass: 'library',
        savedAt: 21,
        updatedAt: 21,
        ...(trashedAt === undefined ? {} : { trashedAt }),
      },
    };
    rows.get('media_library')!.set(mediaId, replacement);
    const onCommitted = vi.fn();

    await expect(
      deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
        automaticTrashAdmission: {
          trashedAt: 20,
          originalSaveId: '11111111-1111-4111-8111-111111111111',
        },
        onCommitted,
      })
    ).rejects.toBeInstanceOf(StaleMediaAssetDeletePreviewError);
    expect(rows.get('media_library')?.get(mediaId)).toEqual(replacement);
    expect(rows.get('asset_refs')?.has(physicalId)).toBe(true);
    expect(onCommitted).not.toHaveBeenCalled();
    expect(harness.complete).not.toHaveBeenCalled();
  }
);

it('reports logical commit only after IndexedDB commit, including when physical cleanup fails', async () => {
  const onPreCommitFail = vi.fn();
  rows.get('video_projects')!.set('invalid', { id: 'invalid' });
  await expect(
    deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
      onCommitted: onPreCommitFail,
    })
  ).rejects.toMatchObject({ reason: 'invalid-graph', graphDomain: 'video-project' });
  expect(onPreCommitFail).not.toHaveBeenCalled();
  expect(rows.get('media_library')?.has(mediaId)).toBe(true);
  expect(rows.get('asset_operations')?.size ?? 0).toBe(0);

  rows.get('video_projects')!.clear();
  const onPostCommitFail = vi.fn();
  harness.complete.mockRejectedValueOnce(new Error('OPFS unavailable'));
  await expect(
    deleteMediaAssetWithProjectCascade(mediaId, [], undefined, false, {
      onCommitted: onPostCommitFail,
    })
  ).rejects.toThrow('OPFS unavailable');
  expect(onPostCommitFail).toHaveBeenCalledOnce();
  expect(rows.get('media_library')?.has(mediaId)).toBe(false);
  expect(rows.get('asset_operations')?.size).toBe(1);
});

it.each([1, 2] as const)('protects a sequence original on delete at cursor %i', async (cursor) => {
  rows.get('video_projects')!.clear();
  const first = {
    id: 'A',
    mediaId,
    assetId: physicalId,
    hasAudio: true,
    duration: 2,
    width: 100,
    height: 100,
    size: 5,
    mimeType: 'video/webm',
  };
  const review = sequenceWithSources(cursor, first, {
    ...first,
    id: 'B',
    mediaId: 'project-asset:other',
    assetId: 'other',
  });
  const db = await harness.db();
  const publication = db.transaction(['video_workspaces', 'video_workspace_history'], 'readwrite');
  await publication.objectStore('video_workspaces').put(workspaceStorageHead(review, []));
  for (const row of workspaceStorageRows(review))
    await publication.objectStore('video_workspace_history').put(row);
  await publication.done;
  const before = structuredClone(rows);
  await expect(deleteMediaAssetWithProjectCascade(mediaId, [])).rejects.toMatchObject(
    cursor === 1
      ? { name: 'PrimaryMediaAssetDeleteError' }
      : { name: 'MediaAssetDeletionBlockedError', reason: 'retained-history' }
  );
  expect(rows).toEqual(before);
  expect(harness.complete).not.toHaveBeenCalled();
});

it.each(['unknown', 'incomplete', 'orphan'] as const)(
  'protects recording B with an %s review owner',
  async (mode) => {
    const source = { kind: 'recording' as const, recordingId: 'recording-1' };
    installCascadeSource(source);
    rows.get('video_projects')!.clear();
    const target = 'recording:recording-1';
    rows.get('media_library')!.delete(mediaId);
    rows.get('media_library')!.set(target, { ...mediaEntry(), id: target, source });
    const first = {
      id: 'A',
      mediaId: 'recording:other',
      assetId: 'other',
      hasAudio: true,
      duration: 2,
      width: 100,
      height: 100,
      size: 5,
      mimeType: 'video/webm',
    };
    const review = sequenceWithSources(1, first, {
      ...first,
      id: 'B',
      mediaId: target,
      assetId: physicalId,
    });
    const db = await harness.db();
    const tx = db.transaction(['video_workspaces', 'video_workspace_history'], 'readwrite');
    const head = workspaceStorageHead(review, []);
    await tx
      .objectStore('video_workspaces')
      .put(mode === 'unknown' ? { ...head, formatVersion: 9 } : head);
    for (const row of workspaceStorageRows(review)) {
      if (mode === 'incomplete' && row.ordinal === -1) continue;
      await tx.objectStore('video_workspace_history').put(row);
    }
    if (mode === 'orphan') await tx.objectStore('video_workspaces').delete(review.aggregateId);
    await tx.done;
    const before = structuredClone(rows);
    await expect(deleteMediaAssetWithProjectCascade(target, [])).rejects.toMatchObject({
      reason: 'invalid-graph',
    });
    expect(rows).toEqual(before);
    expect(harness.complete).not.toHaveBeenCalled();
  }
);
