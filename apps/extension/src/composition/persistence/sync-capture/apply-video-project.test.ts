import { deferCheckpointInTransaction, consumeCheckpointInTransaction } from './checkpoints';
import {
  createVideoProjectReplicaFixture,
  spaceId,
  sourceId,
  projectId,
  mediaState,
} from './apply-video-project.test-support';
import { hashCaptureText } from './guards';
import { createNativeCapture } from './test-support/frozen-snapshot-database';
import { beforeEach, expect, it, vi } from 'vitest';
import { runWithDurableAssetLifecycleLock } from '../infrastructure/mutation-barrier';
import {
  createVideoProjectEntryWithMediaClip,
  createProjectExportEntry,
  createProjectAssetEntry,
} from '../projects/index.test-support';
import type { AssetRef } from '../assets';
import { captureRootKey } from './contracts';
import { createProjectExportParts } from './project-export-parts';
import {
  applyPreparedVideoProjectRevision,
  loadProjectReplicaExport,
  type ApplyPreparedVideoProjectRevisionInput,
} from './apply-video-project';

const io = vi.hoisted(() => ({ database: vi.fn(), cleanup: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: io.database,
}));
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  completePhysicalDeleteOperation: io.cleanup,
  recoverStandaloneAssetPublications: vi.fn(async () => 0),
  readAssetFile: vi.fn(
    async (ref: AssetRef) =>
      new File([new Uint8Array(ref.size)], 'scenario.png', { type: ref.mimeType })
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  io.cleanup.mockResolvedValue(undefined);
});

const setup = (trashed = false) =>
  createVideoProjectReplicaFixture((db) => io.database.mockResolvedValue(db), trashed);

it.each([false, true])(
  'releases replaced history once and preserves shared owners: receipt failure=%s',
  async (failReceipt) => {
    const f = setup();
    await applyPreparedVideoProjectRevision(f.input);
    const current = {
      ...f.input.root.entry,
      workspaceRevision: 1,
      history: {
        version: 1 as const,
        epoch: 'previous',
        past: [{ assetId: 'old-inverse' }, { assetId: 'shared-inverse' }],
        future: [],
        sources: [{ kind: 'project-asset' as const, id: 'history-only-private' }],
      },
    };
    f.table('video_projects').set(projectId, current);
    for (const assetId of ['old-inverse', 'shared-inverse']) {
      f.table('asset_refs').set(assetId, { ...f.ref, assetId, mimeType: 'application/json' });
      f.table('asset_owners').set(
        JSON.stringify(['video-project-history', projectId, `history:change:${assetId}`]),
        {
          assetId,
          ownerKind: 'video-project-history',
          ownerId: projectId,
          role: `history:change:${assetId}`,
        }
      );
    }
    f.table('asset_owners').set(JSON.stringify(['external', 'other', 'body']), {
      assetId: 'shared-inverse',
      ownerKind: 'external',
      ownerId: 'other',
      role: 'body',
    });
    const privateAsset = createProjectAssetEntry({
      id: 'history-only-private',
      assetId: 'private-body',
    });
    f.table('project_assets').set(privateAsset.id, privateAsset);
    f.table('asset_refs').set(privateAsset.assetId, { ...f.ref, assetId: privateAsset.assetId });
    f.table('asset_owners').set(JSON.stringify(['project-asset', privateAsset.id, 'body']), {
      assetId: privateAsset.assetId,
      ownerKind: 'project-asset',
      ownerId: privateAsset.id,
      role: 'body',
    });
    const next = {
      ...f.input,
      operationId: 'replace-without-history',
      expectedLocalGeneration: 1,
      expectedWorkspaceRevision: 1,
      expectedBasis: [f.input.operationId],
    };
    io.cleanup.mockClear();
    if (failReceipt) {
      const before = structuredClone(f.rows);
      f.failReceipt();
      await expect(applyPreparedVideoProjectRevision(next)).rejects.toThrow();
      expect(f.rows).toEqual(before);
      expect(io.cleanup).not.toHaveBeenCalled();
      f.allowWrites();
    }
    await expect(applyPreparedVideoProjectRevision(next)).resolves.toMatchObject({
      status: 'applied',
    });
    expect(f.table('asset_refs').has('old-inverse')).toBe(false);
    expect(f.table('asset_refs').has('shared-inverse')).toBe(true);
    expect(f.table('project_assets').has(privateAsset.id)).toBe(false);
    expect(f.table('asset_refs').has(privateAsset.assetId)).toBe(false);
    for (const assetId of ['old-inverse', 'shared-inverse'])
      expect(
        f
          .table('asset_owners')
          .has(JSON.stringify(['video-project-history', projectId, `history:change:${assetId}`]))
      ).toBe(false);
    expect(io.cleanup).toHaveBeenCalledTimes(1);
    expect(io.cleanup.mock.calls[0]?.[0].assetIds).toEqual(['old-inverse', privateAsset.assetId]);
    await expect(applyPreparedVideoProjectRevision(next)).resolves.toMatchObject({
      status: 'duplicate',
    });
    expect(io.cleanup).toHaveBeenCalledTimes(1);
  }
);

it.each([false, true])('preserves sources and exports: Trash=%s', async (trashed) => {
  const fixture = setup(trashed);
  const independent = createProjectExportEntry({ projectId });
  fixture.table('project_exports').set(independent.id, independent);
  const beforeExports = structuredClone(fixture.table('project_exports'));
  const beforeMedia = structuredClone(fixture.table('media_library'));
  const project = structuredClone(fixture.input.root.entry.project);
  await expect(applyPreparedVideoProjectRevision(fixture.input)).resolves.toEqual({
    status: 'applied',
    generation: 1,
  });
  expect(fixture.table('video_projects').get(projectId)).toMatchObject({
    project,
    workspaceRevision: 1,
  });
  expect(fixture.table('project_exports')).toEqual(beforeExports);
  expect(fixture.table('media_library')).toEqual(beforeMedia);
  expect(fixture.input.root.entry.project).toEqual(project);
  expect(fixture.table('sync_capture').size).toBe(4);
});

it('refuses a changed retained Trash dependency after preparation', async () => {
  const fixture = setup(true);
  fixture.table('asset_refs').set(fixture.ref.assetId, {
    ...fixture.ref,
    location: { kind: 'opfs', objectKey: 'objects/replaced-source' },
  });
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoProjectRevision(fixture.input)).rejects.toMatchObject({
    code: 'dependency-changed',
  });
  expect(fixture.rows).toEqual(before);
  expect(io.cleanup).not.toHaveBeenCalled();
});

it('refuses deleted and recreated dependency generations even when bytes match', async () => {
  for (const state of [
    undefined,
    mediaState(8, ['delete']),
    mediaState(9, ['recreated']),
    mediaState(7, ['later-operation']),
    { ...mediaState(), deleted: true },
  ]) {
    const fixture = setup();
    if (state) fixture.table('sync_capture').set(state.key, state);
    else {
      fixture.table('media_library').delete(sourceId);
      fixture.table('sync_capture').delete(mediaState().key);
    }
    const before = structuredClone(fixture.rows);
    await expect(applyPreparedVideoProjectRevision(fixture.input)).rejects.toMatchObject({
      code: 'dependency-changed',
    });
    expect(fixture.rows).toEqual(before);
  }
});

it('refuses a local pending edit and a stale native project revision', async () => {
  const stale = setup();
  stale.table('video_projects').set(projectId, { ...stale.input.root.entry, workspaceRevision: 4 });
  const beforeStale = structuredClone(stale.rows);
  await expect(applyPreparedVideoProjectRevision(stale.input)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(stale.rows).toEqual(beforeStale);
  const pending = setup();
  const rootKey = captureRootKey(spaceId, 'video-project', projectId);
  pending.table('sync_capture').set(
    'pending',
    createNativeCapture({
      version: 1,
      kind: 'sync-operation',
      key: 'pending',
      createdAt: 1,
      spaceId,
      connectionGeneration: 3,
      rootKind: 'video-project',
      rootId: projectId,
      rootKey,
      generation: 1,
      operationId: 'local-deletion',
      basis: [],
      origin: 'local-edit',
      publicationId: null,
      change: { kind: 'tombstone' },
    })
  );
  const beforePending = structuredClone(pending.rows);
  await expect(applyPreparedVideoProjectRevision(pending.input)).rejects.toMatchObject({
    code: 'pending-local-change',
  });
  expect(pending.rows).toEqual(beforePending);
});

it('returns a duplicate before rechecking later dependency changes', async () => {
  const fixture = setup();
  await applyPreparedVideoProjectRevision(fixture.input);
  fixture.table('media_library').delete(sourceId);
  fixture.table('sync_capture').set(mediaState().key, mediaState(9, ['replacement']));
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoProjectRevision(fixture.input)).resolves.toEqual({
    status: 'duplicate',
    generation: 1,
  });
  expect(fixture.rows).toEqual(before);
  await expect(
    applyPreparedVideoProjectRevision({ ...fixture.input, sourceDigest: 'c'.repeat(64) })
  ).rejects.toThrow('durable receipt');
  expect(fixture.rows).toEqual(before);
});

it('preserves the candidate after refusal and accepts an explicitly prepared independent copy', async () => {
  const fixture = setup();
  fixture.table('media_library').delete(sourceId);
  const candidate = structuredClone(fixture.input);
  await expect(applyPreparedVideoProjectRevision(fixture.input)).rejects.toMatchObject({
    code: 'dependency-changed',
  });
  expect(fixture.input).toEqual(candidate);
  const root = structuredClone(candidate.root);
  root.entry.project.assets[0]!.source = {
    kind: 'project-asset',
    projectAssetId: 'independent-copy',
  };
  root.assets = [
    {
      entry: {
        id: 'independent-copy',
        assetId: 'copy-body',
        createdAt: 1,
        mimeType: fixture.ref.mimeType,
        size: fixture.ref.size,
      },
      filename: 'copy.webm',
      publishToLibrary: false,
      ref: {
        ...fixture.ref,
        assetId: 'copy-body',
        location: { kind: 'opfs', objectKey: 'objects/copy-body' },
      },
    },
  ];
  await expect(
    applyPreparedVideoProjectRevision({
      ...candidate,
      root,
      dependencies: [],
      operationId: 'explicit-copy',
    })
  ).resolves.toEqual({ status: 'applied', generation: 1 });
  expect(fixture.table('video_projects').get(projectId)).toMatchObject({
    project: root.entry.project,
  });
  expect(fixture.table('project_assets').get('independent-copy')).toEqual(root.assets[0]!.entry);
  expect(fixture.table('media_library').has('project-asset:independent-copy')).toBe(false);
  expect(fixture.input).toEqual(candidate);
});

it('refuses a second writer prepared against the same native and capture predecessor', async () => {
  const fixture = setup();
  const second = structuredClone({ ...fixture.input, operationId: 'second-writer' });
  await applyPreparedVideoProjectRevision(fixture.input);
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoProjectRevision(second)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(fixture.rows).toEqual(before);
});

it.each(['missing', 'disabled', 'rotated'] as const)(
  'refuses an unavailable profile: %s',
  async (state) => {
    const fixture = setup();
    if (state === 'missing') fixture.table('sync_capture').delete('profile');
    else
      fixture.table('sync_capture').set('profile', {
        version: 1,
        kind: 'profile',
        key: 'profile',
        createdAt: 1,
        enabled: state !== 'disabled',
        spaceId,
        connectionGeneration: state === 'rotated' ? 4 : 3,
      });
    const before = structuredClone(fixture.rows);
    await expect(applyPreparedVideoProjectRevision(fixture.input)).rejects.toMatchObject({
      code: 'profile-changed',
    });
    expect(fixture.rows).toEqual(before);
  }
);

it('refuses unsupported or incomplete dependency closure before mutation', async () => {
  const fixture = setup();
  for (const input of [
    { ...fixture.input, dependencies: [] },
    {
      ...fixture.input,
      dependencies: [...fixture.input.dependencies, ...fixture.input.dependencies],
    },
    {
      ...fixture.input,
      root: {
        ...fixture.input.root,
        entry: {
          ...fixture.input.root.entry,
          project: { ...fixture.input.root.entry.project, baseRecordingId: 'recording' },
        },
      },
    },
  ]) {
    const before = structuredClone(fixture.rows);
    await expect(applyPreparedVideoProjectRevision(input)).rejects.toMatchObject({
      code: 'unsupported-project',
    });
    expect(fixture.rows).toEqual(before);
  }
});

it('clears stale project sidecars without deleting unrelated sidecars', async () => {
  const fixture = setup();
  fixture.table('thumbnails').set(`video-project:${projectId}`, { stale: true });
  fixture.table('thumbnails').set('unrelated', { retained: true });
  const presentationKey = JSON.stringify(['video-project', projectId]);
  fixture.table('aggregate_presentations').set(presentationKey, { stale: true });
  fixture.table('aggregate_presentations').set('unrelated', { retained: true });
  await applyPreparedVideoProjectRevision(fixture.input);
  expect(fixture.table('thumbnails').has(`video-project:${projectId}`)).toBe(false);
  expect(fixture.table('aggregate_presentations').has(presentationKey)).toBe(false);
  expect(fixture.table('thumbnails').get('unrelated')).toEqual({ retained: true });
  expect(fixture.table('aggregate_presentations').get('unrelated')).toEqual({ retained: true });
});

it('refuses a temporary dependency without changing its independent lifecycle', async () => {
  const fixture = setup();
  const temporary = {
    ...fixture.media,
    lifecycle: { storageClass: 'temporary' as const, savedAt: null, updatedAt: 1 },
  };
  fixture.table('media_library').set(sourceId, temporary);
  fixture.input.dependencies = [{ ...fixture.input.dependencies[0]!, entry: temporary }];
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoProjectRevision(fixture.input)).rejects.toMatchObject({
    code: 'unsupported-project',
  });
  expect(fixture.rows).toEqual(before);
});

it('refuses a changed capture generation even when the native predecessor still matches', async () => {
  const fixture = setup();
  const rootKey = captureRootKey(spaceId, 'video-project', projectId);
  fixture.table('sync_capture').set(JSON.stringify(['root-state', rootKey]), {
    ...mediaState(),
    key: JSON.stringify(['root-state', rootKey]),
    rootKey,
    rootKind: 'video-project',
    rootId: projectId,
    generation: 4,
    basis: ['previous-apply'],
  });
  const before = structuredClone(fixture.rows);
  await expect(applyPreparedVideoProjectRevision(fixture.input)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(fixture.rows).toEqual(before);
});

it('releases only detached private assets after publication and retains the native revision fence', async () => {
  const fixture = setup();
  const current = createVideoProjectEntryWithMediaClip({ id: projectId });
  current.workspaceRevision = 2;
  fixture.table('video_projects').set(projectId, current);
  fixture.table('video_project_revisions').set(projectId, { version: 1, projectId, revision: 10 });
  fixture.input.expectedWorkspaceRevision = 2;
  fixture.input.expectedLocalGeneration = 1;
  fixture.input.expectedBasis = ['previous-project'];
  const rootKey = captureRootKey(spaceId, 'video-project', projectId);
  const stateKey = JSON.stringify(['root-state', rootKey]);
  fixture.table('sync_capture').set(stateKey, {
    ...mediaState(1, [...fixture.input.expectedBasis]),
    key: stateKey,
    rootKey,
    rootKind: 'video-project',
    rootId: projectId,
  });
  const entry = {
    id: 'project-asset-1',
    assetId: 'detached-body',
    createdAt: 1,
    mimeType: 'video/webm',
    size: 1024,
  };
  fixture.table('project_assets').set(entry.id, entry);
  fixture.table('asset_refs').set(entry.assetId, {
    ...fixture.ref,
    assetId: entry.assetId,
    location: { kind: 'opfs', objectKey: 'objects/detached-body' },
  });
  fixture.table('asset_owners').set(JSON.stringify(['project-asset', entry.id, 'body']), {
    assetId: entry.assetId,
    ownerKind: 'project-asset',
    ownerId: entry.id,
    role: 'body',
  });
  io.cleanup.mockImplementation(async () => {
    expect(fixture.table('video_projects').get(projectId)).toMatchObject({ workspaceRevision: 11 });
    expect(fixture.table('project_assets').has(entry.id)).toBe(false);
    expect(fixture.table('sync_capture').size).toBe(4);
  });
  await applyPreparedVideoProjectRevision(fixture.input);
  expect(fixture.table('project_assets').has(entry.id)).toBe(false);
  expect(fixture.table('asset_refs').has(entry.assetId)).toBe(false);
  expect(fixture.table('asset_refs').get(fixture.ref.assetId)).toEqual(fixture.ref);
  expect(io.cleanup).toHaveBeenCalledOnce();
  expect(io.cleanup).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: [entry.assetId] }),
    undefined
  );
});

function privateCopy(
  input: ApplyPreparedVideoProjectRevisionInput
): ApplyPreparedVideoProjectRevisionInput {
  const candidate = structuredClone(input);
  const ref = candidate.dependencies[0]!.ref;
  candidate.root.entry.project.assets[0]!.source = {
    kind: 'project-asset',
    projectAssetId: 'private-copy',
  };
  candidate.root.assets = [
    {
      entry: {
        id: 'private-copy',
        assetId: 'private-body',
        createdAt: 1,
        mimeType: ref.mimeType,
        size: ref.size,
      },
      filename: 'private.webm',
      publishToLibrary: false,
      ref: {
        ...ref,
        assetId: 'private-body',
        location: { kind: 'opfs', objectKey: 'objects/private-body' },
      },
    },
  ];
  candidate.dependencies = [];
  return candidate;
}

it('applies a second incoming revision with the exact private native binding', async () => {
  const fixture = setup();
  const first = privateCopy(fixture.input);
  await applyPreparedVideoProjectRevision(first);
  const second = structuredClone(first);
  second.operationId = 'second-private-revision';
  second.expectedLocalGeneration = 1;
  second.expectedBasis = [first.operationId];
  second.expectedWorkspaceRevision = 1;
  second.root.entry.project.name = 'Accepted later edit';
  await expect(applyPreparedVideoProjectRevision(second)).resolves.toEqual({
    status: 'applied',
    generation: 2,
  });
  expect(fixture.table('video_projects').get(projectId)).toMatchObject({
    workspaceRevision: 2,
    project: second.root.entry.project,
  });
  expect(fixture.table('project_assets').get('private-copy')).toEqual(first.root.assets[0]!.entry);
  expect(fixture.table('asset_refs').get('private-body')).toEqual(first.root.assets[0]!.ref);
  expect(fixture.table('media_library').has('project-asset:private-copy')).toBe(false);
});

it.each(['entry', 'physical-ref', 'other-project'] as const)(
  'refuses a changed or colliding private binding: %s',
  async (change) => {
    const fixture = setup();
    const first = privateCopy(fixture.input);
    await applyPreparedVideoProjectRevision(first);
    const second = structuredClone(first);
    second.operationId = 'changed-private-revision';
    second.expectedLocalGeneration = 1;
    second.expectedBasis = [first.operationId];
    second.expectedWorkspaceRevision = 1;
    if (change === 'entry') second.root.assets[0]!.entry.createdAt = 2;
    if (change === 'physical-ref') second.root.assets[0]!.ref.sha256 = 'c'.repeat(64);
    if (change === 'other-project') {
      second.root.entry.id = 'another-project';
      second.root.entry.project.id = 'another-project';
      second.expectedLocalGeneration = 0;
      second.expectedBasis = [];
      second.expectedWorkspaceRevision = null;
    }
    const before = structuredClone(fixture.rows);
    await expect(applyPreparedVideoProjectRevision(second)).rejects.toMatchObject({
      code: 'project-changed',
    });
    expect(fixture.rows).toEqual(before);
  }
);

it('refuses malformed prepared assets', async () => {
  const fixture = setup();
  const invalidRef = privateCopy(fixture.input);
  invalidRef.root.assets[0]!.ref.location = { kind: 'opfs', objectKey: 'objects/mismatched-id' };
  for (const input of [invalidRef]) {
    const before = structuredClone(fixture.rows);
    await expect(applyPreparedVideoProjectRevision(input)).rejects.toMatchObject({
      code: 'unsupported-project',
    });
    expect(fixture.rows).toEqual(before);
  }
});

it('forwards the active lifecycle permit to detached cleanup after commit', async () => {
  const fixture = setup();
  await applyPreparedVideoProjectRevision(privateCopy(fixture.input));
  const replacement = structuredClone(fixture.input);
  replacement.operationId = 'replacement-with-held-lifecycle';
  replacement.expectedLocalGeneration = 1;
  replacement.expectedBasis = [fixture.input.operationId];
  replacement.expectedWorkspaceRevision = 1;
  await runWithDurableAssetLifecycleLock(async (permit) => {
    await applyPreparedVideoProjectRevision(replacement, permit);
    expect(io.cleanup).toHaveBeenCalledWith(
      expect.objectContaining({ assetIds: ['private-body'] }),
      permit
    );
    expect(fixture.table('video_projects').get(projectId)).toMatchObject({ workspaceRevision: 2 });
    expect(fixture.table('project_assets').has('private-copy')).toBe(false);
  });
});

it.each(['native', 'prepared', 'published'] as const)(
  'treats only unpublished local deletion as pending before incoming restore: %s',
  async (phase) => {
    const f = setup();
    const rootKey = captureRootKey(spaceId, 'video-project', projectId);
    const native = createNativeCapture({
      version: 1,
      kind: 'sync-operation',
      key: 'local-deletion',
      createdAt: 1,
      spaceId,
      connectionGeneration: 3,
      rootKind: 'video-project',
      rootId: projectId,
      rootKey,
      generation: 1,
      operationId: 'local-deletion',
      basis: [],
      origin: 'local-edit',
      publicationId: null,
      change: { kind: 'tombstone' },
    });
    const { change: _change, phase: _phase, ...header } = native;
    const prepared = {
      ...header,
      phase: 'prepared',
      prepared: { recordText: '{}', recordSha256: hashCaptureText('{}'), objects: [] },
    };
    const published = {
      ...header,
      phase: 'published',
      publication: {
        kind: 'verified',
        acceptedAt: 2,
        preparedSha256: hashCaptureText('{}'),
        attemptId: '11111111-1111-4111-8111-111111111111',
        recordKey: 'records/deletion.json',
        recordSha256: 'a'.repeat(64),
      },
      objects: [],
    };
    f.table('sync_capture').set(
      native.key,
      phase === 'native' ? native : phase === 'prepared' ? prepared : published
    );
    f.table('sync_capture').set(JSON.stringify(['root-state', rootKey]), {
      version: 1,
      kind: 'root-state',
      key: JSON.stringify(['root-state', rootKey]),
      createdAt: 1,
      spaceId,
      rootKind: 'video-project',
      rootId: projectId,
      rootKey,
      generation: 1,
      basis: [native.operationId],
      deleted: true,
    });
    f.input.expectedLocalGeneration = 1;
    f.input.expectedBasis = [native.operationId];
    if (phase === 'published')
      await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
        status: 'applied',
        generation: 2,
      });
    else {
      const before = structuredClone(f.rows);
      await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toMatchObject({
        code: 'pending-local-change',
      });
      expect(f.rows).toEqual(before);
    }
  }
);

it('refuses a remote revision outside the admitted local basis', async () => {
  const f = setup();
  await applyPreparedVideoProjectRevision(f.input);
  const next = structuredClone(f.input);
  next.operationId = 'incoming-other-branch';
  next.expectedLocalGeneration = 1;
  next.expectedWorkspaceRevision = 1;
  next.expectedBasis = ['stale-catalog-head'];
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(next)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(f.rows).toEqual(before);
});

it('refuses a prepared project after enrollment recreation with the same connection counter', async () => {
  const f = setup();
  f.input.profileCreatedAt = 2;
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toMatchObject({
    code: 'profile-changed',
  });
  expect(f.rows).toEqual(before);
});

it('refuses a stale catalog basis after a local branch has been published', async () => {
  const f = setup();
  await applyPreparedVideoProjectRevision(f.input);
  const rootKey = captureRootKey(spaceId, 'video-project', projectId);
  const local = createNativeCapture({
    version: 1,
    kind: 'sync-operation',
    key: 'published-local-branch',
    createdAt: 2,
    spaceId,
    connectionGeneration: 3,
    rootKind: 'video-project',
    rootId: projectId,
    rootKey,
    generation: 2,
    operationId: 'published-local-branch',
    basis: [f.input.operationId],
    origin: 'local-edit',
    publicationId: null,
    change: { kind: 'tombstone' },
  });
  const { change: _change, phase: _phase, ...header } = local;
  f.table('sync_capture').set(local.key, {
    ...header,
    phase: 'published',
    publication: {
      kind: 'verified',
      acceptedAt: 3,
      preparedSha256: hashCaptureText('{}'),
      attemptId: '11111111-1111-4111-8111-111111111111',
      recordKey: 'records/local-branch.json',
      recordSha256: 'a'.repeat(64),
    },
    objects: [],
  });
  f.table('sync_capture').set(JSON.stringify(['root-state', rootKey]), {
    version: 1,
    kind: 'root-state',
    key: JSON.stringify(['root-state', rootKey]),
    createdAt: 2,
    spaceId,
    rootKind: 'video-project',
    rootId: projectId,
    rootKey,
    generation: 2,
    basis: [local.operationId],
  });
  const incoming = {
    ...f.input,
    operationId: 'stale-incoming-successor',
    expectedLocalGeneration: 2,
    expectedBasis: [f.input.operationId],
    expectedWorkspaceRevision: null,
  };
  f.table('video_projects').delete(projectId);
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(incoming)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(f.rows).toEqual(before);
});

it.each(['live', 'legacy'] as const)(
  'refuses an absent nonzero project predecessor with %s state instead of restoring it',
  async (kind) => {
    const f = setup();
    await applyPreparedVideoProjectRevision(f.input);
    const rootKey = captureRootKey(spaceId, 'video-project', projectId);
    const stateKey = JSON.stringify(['root-state', rootKey]);
    f.table('video_projects').delete(projectId);
    const next = {
      ...f.input,
      operationId: 'unproven-restore',
      expectedLocalGeneration: 1,
      expectedBasis: [f.input.operationId],
      expectedWorkspaceRevision: null,
    };
    if (kind === 'legacy')
      f.table('sync_capture').set(stateKey, {
        version: 1,
        kind: 'root-state',
        key: stateKey,
        createdAt: 1,
        spaceId,
        rootKind: 'video-project',
        rootId: projectId,
        rootKey,
        generation: 1,
        basis: [f.input.operationId],
      });
    const before = structuredClone(f.rows);
    await expect(applyPreparedVideoProjectRevision(next)).rejects.toMatchObject({
      code: 'project-changed',
    });
    expect(f.rows).toEqual(before);
  }
);

it('checks authorization before mutation and replays committed results after pause', async () => {
  const f = setup();
  const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
  f.input.authorization = authorization;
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
      connectionGeneration: 3,
    },
    identity: authorization,
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  };
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toThrow('admission refused');
  expect(f.rows).toEqual(before);
  f.table('sync_connection').set('connection', connection);
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'applied',
  });
  f.table('sync_connection').set('connection', {
    ...connection,
    identity: { ...authorization, revision: 2 },
    phase: 'paused',
  });
  const committed = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'duplicate',
  });
  expect(f.rows).toEqual(committed);
});

function retainedExportFixture() {
  const f = setup();
  const authorization = { incarnation: '10000000-0000-4000-8000-000000000001', revision: 1 };
  f.input.authorization = authorization;
  const binding = {
    provider: 'webdav' as const,
    rootUrl: 'https://dav.example.test/root/',
    accountId: 'alice',
    spaceId,
    profileCreatedAt: 1,
    connectionGeneration: 3,
  };
  f.table('sync_connection').set('connection', {
    version: 1,
    kind: 'sync-connection',
    key: 'connection',
    binding,
    identity: authorization,
    phase: 'active',
    updateNonce: null,
    credentialId: '10000000-0000-4000-8000-000000000002',
  });
  const ref: AssetRef = {
    ...f.ref,
    assetId: 'retained-export-body',
    location: { kind: 'opfs', objectKey: 'objects/retained-export-body' },
  };
  const entry = createProjectExportEntry({
    id: 'saved-export',
    projectId,
    assetId: ref.assetId,
    size: ref.size,
    mimeType: ref.mimeType,
  });
  const item = { entry, ref, remote: { key: 'Files/project/export.webm', sha256: ref.sha256! } };
  f.input.root.exports = [item];
  return { ...f, item, binding };
}

it('retains a remote saved export atomically, retries a failed receipt and replays without its bytes', async () => {
  const f = retainedExportFixture();
  const before = structuredClone(f.rows);
  f.failReceipt();
  await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toThrow();
  expect(f.rows).toEqual(before);
  f.allowWrites();
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'applied',
  });
  expect(f.table('project_exports').get(f.item.entry.id)).toEqual(f.item.entry);
  expect(f.table('asset_refs').get(f.item.ref.assetId)).toEqual(f.item.ref);
  expect(f.table('media_library').has(`export:${f.item.entry.id}`)).toBe(false);
  expect([...f.table('asset_residency').values()]).toEqual([
    expect.objectContaining({
      phase: 'unloaded',
      revision: 1,
      target: { kind: 'opfs', ref: f.item.ref },
      remote: { ...f.item.remote, binding: f.binding },
    }),
  ]);
  const committed = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'duplicate',
  });
  expect(f.rows).toEqual(committed);
});

it.each(['export', 'ref', 'owner'] as const)(
  'does not take a pre-existing %s identity for a remote export',
  async (collision) => {
    const f = retainedExportFixture();
    if (collision === 'export')
      f.table('project_exports').set(f.item.entry.id, { ...f.item.entry, projectId: 'foreign' });
    if (collision === 'ref') f.table('asset_refs').set(f.item.ref.assetId, f.item.ref);
    if (collision === 'owner')
      f.table('asset_owners').set(JSON.stringify(['project-export', f.item.entry.id, 'body']), {
        assetId: 'foreign',
        ownerKind: 'project-export',
        ownerId: f.item.entry.id,
        role: 'body',
      });
    const before = structuredClone(f.rows);
    await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toThrow();
    expect(f.rows).toEqual(before);
  }
);

it('reuses an implicit WebM only for the same export lifetime and preserves the stored row', async () => {
  const f = retainedExportFixture();
  expect(f.item.ref.mimeType).toBe('video/webm');
  await applyPreparedVideoProjectRevision(f.input);
  const { mimeType: _implicit, ...legacy } = f.item.entry;
  const exports = f.table('project_exports');
  exports.set(legacy.id, legacy);
  const saved = await loadProjectReplicaExport({
    ...f.binding,
    projectId,
    exportId: legacy.id,
    authorization: f.input.authorization!,
  });
  if (!saved) throw new Error('Missing retained export.');
  expect(saved.entry.mimeType).toBe('video/webm');
  const next = {
    ...f.input,
    operationId: 'legacy-successor',
    expectedLocalGeneration: 1,
    expectedWorkspaceRevision: 1,
    expectedBasis: [f.input.operationId],
    root: { ...f.input.root, exports: [{ ...f.item, entry: saved.entry, reuseExisting: true }] },
  };
  exports.set(legacy.id, { ...legacy, createdAt: legacy.createdAt + 1 });
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(next)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(f.rows).toEqual(before);
  exports.set(legacy.id, legacy);
  await expect(applyPreparedVideoProjectRevision(next)).resolves.toMatchObject({
    status: 'applied',
  });
  expect(f.table('project_exports').get(legacy.id)).toStrictEqual(legacy);
});

it('retains an existing export through a successor and refuses a changed owner after preparation', async () => {
  const f = retainedExportFixture();
  await applyPreparedVideoProjectRevision(f.input);
  const next = {
    ...f.input,
    operationId: 'project-successor',
    expectedLocalGeneration: 1,
    expectedWorkspaceRevision: 1,
    expectedBasis: [f.input.operationId],
    root: { ...f.input.root, exports: [{ ...f.item, reuseExisting: true }] },
  };
  const beforeExports = structuredClone(f.table('project_exports'));
  await applyPreparedVideoProjectRevision(next);
  expect(f.table('project_exports')).toEqual(beforeExports);
  f.table('asset_owners').set(JSON.stringify(['project-export', f.item.entry.id, 'body']), {
    assetId: 'replaced',
    ownerKind: 'project-export',
    ownerId: f.item.entry.id,
    role: 'body',
  });
  const before = structuredClone(f.rows);
  await expect(
    applyPreparedVideoProjectRevision({
      ...next,
      operationId: 'delayed-project',
      expectedLocalGeneration: 2,
      expectedWorkspaceRevision: 2,
      expectedBasis: [next.operationId],
    })
  ).rejects.toThrow();
  expect(f.rows).toEqual(before);
});

it('refuses a pending checkpoint before the first causal project state', async () => {
  const f = setup();
  const tx = f.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'video-project', rootId: f.input.root.entry.id },
    2
  );
  await tx.done;
  expect(pending).not.toBeNull();
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toThrow();
  expect(f.rows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = f.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'applied',
  });
});

it('refuses pending work with unchanged causal generation and native digest', async () => {
  const f = setup();
  const first = privateCopy(f.input);
  await applyPreparedVideoProjectRevision(first);
  const next = structuredClone(first);
  next.operationId = 'pending-successor';
  next.expectedLocalGeneration = 1;
  next.expectedBasis = [first.operationId];
  next.expectedWorkspaceRevision = 1;
  const tx = f.database.transaction(['sync_capture'], 'readwrite');
  const pending = await deferCheckpointInTransaction(
    tx,
    { rootKind: 'video-project', rootId: first.root.entry.id },
    2
  );
  await tx.done;
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(next)).rejects.toThrow();
  expect(f.rows).toEqual(before);
  if (!pending) throw new Error('Missing pending checkpoint fixture');
  const consume = f.database.transaction(['sync_capture'], 'readwrite');
  expect(await consumeCheckpointInTransaction(consume, pending)).toBe(true);
  await consume.done;
  await expect(applyPreparedVideoProjectRevision(next)).resolves.toMatchObject({
    status: 'applied',
  });
});

it('refuses a dependency marked pending after project preparation without causal advancement', async () => {
  const f = setup();
  const tx = f.database.transaction(['sync_capture'], 'readwrite');
  await deferCheckpointInTransaction(tx, { rootKind: 'media', rootId: sourceId }, 2);
  await tx.done;
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toMatchObject({
    code: 'dependency-changed',
  });
  expect(f.rows).toEqual(before);
});

it('restores all 33 exports under one project receipt and rolls back a conflict on the last file', async () => {
  const f = retainedExportFixture();
  const items = Array.from({ length: 33 }, (_, index) => {
    const id = `result-${index}`;
    const assetId = `bytes-${index}`;
    const sha256 = hashCaptureText(`contents-${index}`);
    const ref: AssetRef = {
      ...f.item.ref,
      assetId,
      sha256,
      location: { kind: 'opfs', objectKey: `objects/${assetId}` },
    };
    return {
      ref,
      entry: { ...f.item.entry, id, assetId },
      remote: { key: `Files/project/${id}.webm`, sha256 },
    };
  });
  delete f.input.root.exports;
  f.input.root.exportParts = createProjectExportParts(projectId, items);
  const last = items[32]!;
  f.table('project_exports').set(last.entry.id, { ...last.entry, projectId: 'other' });
  const before = structuredClone(f.rows);
  await expect(applyPreparedVideoProjectRevision(f.input)).rejects.toMatchObject({
    code: 'project-changed',
  });
  expect(f.rows).toEqual(before);
  f.table('project_exports').delete(last.entry.id);
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'applied',
  });
  expect(f.table('project_exports').size).toBe(items.length);
  for (const { entry, ref, remote } of items) {
    const saved = await loadProjectReplicaExport({
      ...f.binding,
      projectId,
      exportId: entry.id,
      authorization: f.input.authorization!,
    });
    expect(saved).toMatchObject({
      entry,
      ref,
      copy: { phase: 'unloaded', remote: { ...remote, binding: f.binding } },
    });
  }
  await expect(applyPreparedVideoProjectRevision(f.input)).resolves.toMatchObject({
    status: 'duplicate',
  });
  expect(f.table('asset_residency').size).toBe(items.length);
});
