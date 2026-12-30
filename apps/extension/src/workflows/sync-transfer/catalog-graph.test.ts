import { expect, it } from 'vitest';
import { recordingSource, recordingProjectEnvelope } from './incoming.test-support';
import { workspace } from '../../composition/persistence/review-workspaces/backup-restore.test-support';
import { buildProjectExportMediaEntry } from '../../composition/persistence/media-library/entry-mapping';
import { createAudioClipFromAsset } from '../../features/video/project/factories/clip';
import { createVideoProjectTrack } from '../../features/video/project/factories/creation';
import { VideoProjectAssetType, VideoTrackKind } from '../../features/video/project/types';
import { materializeVideoWorkspaceProject } from '../../composition/persistence/review-workspaces/project-metadata';
import { encodePortableReviewAssetRefs } from '../../composition/persistence/review-workspaces/asset-refs';
import { createGuideProject } from '../../features/scenario/project/factories';
import { createScenarioProjectEntry } from '../../composition/persistence/scenario/projects/entry';
import { resolveSyncScenarioDependency } from './catalog-graph';
import { compactCatalogAttempt } from './catalog-archive';
import {
  createMediaLibraryEntry,
  createProjectExportEntry,
  createVideoProjectEntryWithMediaClip,
} from '../../composition/persistence/projects/index.test-support';
import { encodePortableVideoProjectAssetRefs } from '../media-hub-backup/v6/root-codecs/projects';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import {
  parsePortableMediaMetadata,
  type PortableMediaMetadata,
} from '../media-hub-backup/v6/root-codecs/media';
import { createSyncAttempt, hashSyncText, parseSyncOperationText } from './wire-record';
import { projectSyncCatalog, syncCatalogRootKey, type CatalogAttempt } from './catalog-graph';

type Operation = CatalogAttempt['operation'];
const mediaId = 'project-asset:source';
const mediaKey = syncCatalogRootKey('media', mediaId);
const projectKey = syncCatalogRootKey('video-project', 'project');
const object = {
  objectId: 'sync-object-000001',
  path: '_sniptale/assets/sync-object-000001/original.png',
  filename: 'original.png',
  mimeType: 'image/png',
  size: 3,
};

function envelope(rootKind: Operation['rootKind'], rootId: string) {
  const sourceId = rootKind === 'media' ? rootId.slice('project-asset:'.length) : 'source';
  const project = createVideoProjectEntryWithMediaClip({ id: rootId });
  project.project.assets[0]!.source = { kind: 'project-asset', projectAssetId: 'source' };
  return parseRootEnvelope({
    descriptor: {
      rootKind,
      rootId,
      ...(rootKind === 'media' ? { mediaSubtype: 'library-item' } : {}),
      metadataPath: 'Metadata/sync-root.json',
      objectCount: 1,
      totalBytes: 3,
    },
    metadata:
      rootKind === 'media'
        ? {
            entry: createMediaLibraryEntry({
              id: rootId,
              filename: object.filename,
              source: { kind: 'project-asset', projectAssetId: sourceId },
              mimeType: object.mimeType,
              size: object.size,
              workspaceRevision: 0,
              lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 },
            }),
            originalObjectId: object.objectId,
            projectAsset: {
              id: sourceId,
              mimeType: object.mimeType,
              size: object.size,
              createdAt: 1,
            },
          }
        : {
            entry: { ...project, project: encodePortableVideoProjectAssetRefs(project.project) },
            projectAssets: [
              {
                entry: { id: 'source', mimeType: object.mimeType, size: object.size, createdAt: 1 },
                filename: object.filename,
                objectId: object.objectId,
                libraryMediaId: mediaId,
              },
            ],
            projectExports: [],
          },
    objects: [object],
  });
}

async function attempt(
  id: string,
  changes: Partial<Operation> = {},
  physical = 1
): Promise<CatalogAttempt> {
  const rootKind = changes.rootKind ?? 'media';
  const rootId = changes.rootId ?? mediaId;
  const kind = changes.kind ?? 'edit';
  const value = {
    format: 'sniptale-sync-operation',
    version: 1,
    spaceId: 'space',
    operationId: id,
    rootKind,
    rootId,
    ...(changes.reviewSourceMediaId ? { reviewSourceMediaId: changes.reviewSourceMediaId } : {}),
    kind,
    parents: [],
    dependencies: [],
    envelope: kind === 'delete' ? null : (changes.envelope ?? envelope(rootKind, rootId)),
    objects: kind === 'delete' ? [] : [{ objectId: object.objectId, sha256: 'a'.repeat(64) }],
    ...changes,
  };
  const operationText = JSON.stringify(value);
  const operation = await parseSyncOperationText(operationText);
  const attemptId = `00000000-0000-0000-0000-${physical.toString().padStart(12, '0')}`;
  return { ...(await createSyncAttempt(operationText, attemptId)), operationText, operation };
}

async function scenarioAttempt(
  id: string,
  parents: string[] = [],
  sha256 = 'a'.repeat(64),
  name = 'Guide',
  borrowedMediaId?: string
) {
  const entry = createScenarioProjectEntry({
    project: createGuideProject(name, 'scenario-source', 1),
    existing: undefined,
    updatedAt: 1,
  });
  const asset = {
    id: 'scenario-child',
    projectId: entry.id,
    mimeType: object.mimeType,
    size: object.size,
    width: 10,
    height: 10,
    createdAt: 1,
    galleryAssetId: borrowedMediaId ?? null,
    ...(borrowedMediaId ? { borrowedMediaId } : {}),
  };
  return attempt(id, {
    rootKind: 'scenario-project',
    rootId: entry.id,
    parents,
    dependencies: borrowedMediaId ? [{ mediaId: borrowedMediaId, basis: ['library-head'] }] : [],
    envelope: parseRootEnvelope({
      descriptor: {
        rootKind: 'scenario-project',
        rootId: entry.id,
        metadataPath: 'Metadata/sync-root.json',
        objectCount: 1,
        totalBytes: object.size,
      },
      metadata: {
        entry,
        assets: [{ entry: asset, objectId: object.objectId }],
        stepDocuments: [],
        exports: [],
        exportThumbnails: [],
      },
      objects: [object],
    }),
    objects: [{ objectId: object.objectId, sha256 }],
  });
}

async function archived(selected: CatalogAttempt) {
  const physical = await createSyncAttempt(
    selected.operationText,
    selected.attemptId,
    selected.objects
  );
  return compactCatalogAttempt(selected, new Blob([physical.recordText]));
}

it('preserves physical alternatives and quarantines conflicting digests in compact or mixed history', async () => {
  const first = await attempt('logical');
  const second = await attempt('logical', {}, 2);
  const other = await attempt('logical', { rootId: 'project-asset:other' }, 3);
  const child = await attempt('child', { parents: ['logical'] });
  const a = await archived(first);
  const b = await archived(second);
  const conflict = await archived(other);
  for (const pair of [
    [a, b],
    [a, second],
    [second, a],
  ]) {
    const graph = projectSyncCatalog('space', [...pair, child]);
    expect(graph.quarantined).toEqual([]);
    expect(graph.roots.get(mediaKey)?.heads).toEqual(['child']);
    const logical = graph.operations.get('logical')!;
    expect(logical.attempts.map((row) => row.recordKey)).toEqual([a.recordKey, b.recordKey]);
    for (const physical of logical.attempts) {
      expect(physical.operation).toBe(logical.operation);
      if (pair.includes(second)) {
        expect(physical.operationText).toBe(first.operationText);
        expect(physical).not.toHaveProperty('compact');
        expect(physical).not.toHaveProperty('body');
      }
    }
  }
  for (const pair of [
    [a, conflict],
    [a, other],
    [first, conflict],
  ]) {
    const graph = projectSyncCatalog('space', [...pair, child]);
    expect(graph.quarantined).toEqual(['logical']);
    expect(graph.pending).toEqual(['child']);
    expect(graph.roots.get(mediaKey)?.blocked).toBe(true);
    expect(graph.roots.get(syncCatalogRootKey('media', 'project-asset:other'))?.blocked).toBe(true);
  }
  // Only stripped metadata changes. Neither the compact header nor file digests detect it.
  const original = await archived(await scenarioAttempt('same'));
  const rename = await scenarioAttempt('same', [], 'a'.repeat(64), 'Renamed');
  const renamed = await archived(rename);
  expect(original.operation).toEqual(renamed.operation);
  expect(original.compact?.operationSha256).not.toBe(renamed.compact?.operationSha256);
  for (const variant of [rename, renamed]) {
    const graph = projectSyncCatalog('space', [original, variant]);
    expect(graph.quarantined).toEqual(['same']);
    expect(graph.operations.size).toBe(0);
  }
});

it('keeps media dependency lifetime and concurrent branches through compact ancestry', async () => {
  const source = await archived(await attempt('before'));
  const project = await archived(
    await attempt('project-op', {
      rootKind: 'video-project',
      rootId: 'project',
      dependencies: [{ mediaId, basis: ['before'] }],
    })
  );
  const unchanged = await attempt('branch', { parents: ['before'] });
  const parallel = await archived(await attempt('parallel', { parents: ['before'] }));
  const merged = await attempt('merged', { parents: ['branch', 'parallel'] });
  const changed = await attempt('branch', {
    parents: ['before'],
    objects: [{ objectId: object.objectId, sha256: 'b'.repeat(64) }],
  });
  const deleted = await attempt('branch', { kind: 'delete', parents: ['before'] });
  for (const head of [merged, await archived(merged)]) {
    for (const branch of [unchanged, changed, deleted]) {
      const graph = projectSyncCatalog('space', [
        project,
        parallel,
        head,
        source,
        await archived(branch),
      ]);
      expect(graph.roots.get(projectKey)?.unavailableDependencies).toEqual(
        branch === unchanged ? [] : [mediaId]
      );
    }
  }
});

it('checks every required Scenario child across compact changes and restored bytes', async () => {
  const source = await archived(await scenarioAttempt('before'));
  const rename = await scenarioAttempt('middle', ['before'], 'a'.repeat(64), 'Renamed');
  const changed = await scenarioAttempt('middle', ['before'], 'b'.repeat(64));
  const current = await scenarioAttempt('current', ['middle']);
  for (const head of [current, await archived(current)]) {
    for (const previous of [rename, changed]) {
      const { operations } = projectSyncCatalog('space', [source, await archived(previous), head]);
      const resolves = (children: string[]) =>
        resolveSyncScenarioDependency(
          operations,
          'scenario-source',
          children,
          ['before'],
          ['current']
        );
      expect(resolves(['scenario-child'])).toBe(previous === rename);
      expect(resolves(['scenario-child', 'missing'])).toBe(false);
    }
  }
});

it('admits a Scenario dependency and rename but refuses changed child bytes at each causal node', async () => {
  const first = await scenarioAttempt('scenario-first');
  const rename = await scenarioAttempt(
    'scenario-rename',
    ['scenario-first'],
    'a'.repeat(64),
    'Renamed'
  );
  const graph = projectSyncCatalog('space', [rename, first]);
  expect(
    resolveSyncScenarioDependency(
      graph.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-first']
    )
  ).toBe(true);
  expect(
    resolveSyncScenarioDependency(
      graph.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-rename']
    )
  ).toBe(true);
  const adopted = await scenarioAttempt(
    'scenario-restored-rename',
    ['scenario-rename'],
    'a'.repeat(64),
    'Renamed after restore',
    mediaId
  );
  const restored = projectSyncCatalog('space', [first, rename, adopted]);
  expect(
    resolveSyncScenarioDependency(
      restored.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-restored-rename']
    )
  ).toBe(true);
  expect(
    resolveSyncScenarioDependency(
      graph.operations,
      'scenario-source',
      ['missing-child'],
      ['scenario-first'],
      ['scenario-rename']
    )
  ).toBe(false);
  const changed = await scenarioAttempt('scenario-changed', ['scenario-rename'], 'b'.repeat(64));
  const changedBack = await scenarioAttempt('scenario-back', ['scenario-changed']);
  const changedGraph = projectSyncCatalog('space', [first, rename, changed, changedBack]);
  expect(
    resolveSyncScenarioDependency(
      changedGraph.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-changed']
    )
  ).toBe(false);
  expect(
    resolveSyncScenarioDependency(
      changedGraph.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-back']
    )
  ).toBe(false);
  expect(
    resolveSyncScenarioDependency(
      graph.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-first', 'scenario-rename']
    )
  ).toBe(false);
  const deletion = await attempt('scenario-delete', {
    rootKind: 'scenario-project',
    rootId: 'scenario-source',
    kind: 'delete',
    parents: ['scenario-rename'],
  });
  const deleted = projectSyncCatalog('space', [first, rename, deletion]);
  expect(
    resolveSyncScenarioDependency(
      deleted.operations,
      'scenario-source',
      ['scenario-child'],
      ['scenario-first'],
      ['scenario-delete']
    )
  ).toBe(false);
});

it('deduplicates exact logical bytes and preserves sorted distinct physical alternatives', async () => {
  const first = await attempt('a', {}, 1);
  const second = await attempt('a', {}, 2);
  const graph = projectSyncCatalog('space', [second, first, second]);
  expect(graph.operations.get('a')!.attempts.map((entry) => entry.recordKey)).toEqual(
    [first.recordKey, second.recordKey].sort()
  );
  expect(graph.roots.get(mediaKey)).toMatchObject({
    heads: ['a'],
    blocked: false,
    deleted: false,
    conflict: false,
  });
  expect(graph).toEqual(projectSyncCatalog('space', [first, second]));
  const logical = graph.operations.get('a')!;
  expect(logical.attempts.every((physical) => physical.operation === logical.operation)).toBe(true);
});

it('produces the same complete graph for shuffled ancestors and concurrent heads', async () => {
  const a = await attempt('a');
  const b = await attempt('b', { parents: ['a'] });
  const c = await attempt('c', { parents: ['a'] });
  const graph = projectSyncCatalog('space', [a, b, c]);
  for (const records of [
    [c, a, b],
    [b, c, a],
    [c, b, a],
  ])
    expect(projectSyncCatalog('space', records)).toEqual(graph);
  expect(graph.roots.get(mediaKey)).toMatchObject({
    heads: ['b', 'c'],
    conflict: true,
    blocked: false,
  });
});

it('quarantines every contradictory identity variant and blocks every mentioned root in both orders', async () => {
  const first = await attempt('ambiguous');
  const other = await attempt('ambiguous', { rootId: 'project-asset:other' }, 2);
  const child = await attempt('child', { parents: ['ambiguous'] });
  const safe = await attempt('safe', { rootId: 'project-asset:safe' });
  for (const records of [
    [first, other, child, safe],
    [other, first, safe, child],
  ]) {
    const graph = projectSyncCatalog('space', records);
    expect(graph.quarantined).toEqual(['ambiguous']);
    expect(graph.pending).toEqual(['child']);
    expect([...graph.operations.keys()]).toEqual(['safe']);
    expect(graph.roots.get(mediaKey)?.blocked).toBe(true);
    expect(graph.roots.get(syncCatalogRootKey('media', 'project-asset:other'))?.blocked).toBe(true);
    expect(graph.roots.get(syncCatalogRootKey('media', 'project-asset:safe'))?.blocked).toBe(false);
  }
});

it('blocks an older head while a later parent is missing and admits its child after arrival', async () => {
  const a = await attempt('a');
  const b = await attempt('b', { parents: ['a'] });
  const c = await attempt('c', { parents: ['b'] });
  const incomplete = projectSyncCatalog('space', [a, c]);
  expect(incomplete.pending).toEqual(['c']);
  expect(incomplete.roots.get(mediaKey)).toMatchObject({ heads: ['a'], blocked: true });
  expect(projectSyncCatalog('space', [c, b, a]).roots.get(mediaKey)).toMatchObject({
    heads: ['c'],
    blocked: false,
  });
});

it('keeps cycles pending without suppressing an unrelated root', async () => {
  const a = await attempt('a', { parents: ['b'] });
  const b = await attempt('b', { parents: ['a'] });
  const safe = await attempt('safe', { rootId: 'project-asset:safe' });
  const graph = projectSyncCatalog('space', [b, safe, a]);
  expect(graph.pending).toEqual(['a', 'b']);
  expect(graph.roots.get(mediaKey)?.blocked).toBe(true);
  expect([...graph.operations.keys()]).toEqual(['safe']);
});

it('rejects foreign-root and foreign-space ancestry and keeps descendants pending', async () => {
  const parent = await attempt('parent', { rootId: 'project-asset:other' });
  const child = await attempt('child', { parents: ['parent'] });
  const descendant = await attempt('descendant', { parents: ['child'] });
  const foreign = await attempt('foreign', { spaceId: 'foreign' });
  const spaceChild = await attempt('space-child', { parents: ['foreign'] });
  const graph = projectSyncCatalog('space', [parent, child, descendant, foreign, spaceChild]);
  expect(graph.invalidOperations).toEqual(['child', 'foreign', 'space-child']);
  expect(graph.pending).toEqual(['descendant']);
  expect(graph.roots.get(mediaKey)?.blocked).toBe(true);
  expect(graph.roots.get(syncCatalogRootKey('media', 'project-asset:other'))?.blocked).toBe(false);
});

it('keeps deletion sticky through late edits until an explicit descendant restore', async () => {
  const a = await attempt('a');
  const deletion = await attempt('deletion', { kind: 'delete', parents: ['a'] });
  const late = await attempt('late', { parents: ['deletion'] });
  expect(projectSyncCatalog('space', [late, a, deletion]).roots.get(mediaKey)).toMatchObject({
    heads: ['late'],
    deleted: true,
  });
  const restore = await attempt('restore', { kind: 'restore', parents: ['late'] });
  const laterDelete = await attempt('later-delete', { kind: 'delete', parents: ['restore'] });
  expect(
    projectSyncCatalog('space', [restore, late, deletion, a]).roots.get(mediaKey)?.deleted
  ).toBe(false);
  expect(
    projectSyncCatalog('space', [laterDelete, restore, late, deletion, a]).roots.get(mediaKey)
      ?.deleted
  ).toBe(true);
});

it('preserves concurrent tombstones through partial restores until a restore covers both branches', async () => {
  const a = await attempt('a');
  const left = await attempt('left-delete', { kind: 'delete', parents: ['a'] });
  const right = await attempt('right-delete', { kind: 'delete', parents: ['a'] });
  const partialLeft = await attempt('left-restore', { kind: 'restore', parents: ['left-delete'] });
  const partialRight = await attempt('right-restore', {
    kind: 'restore',
    parents: ['right-delete'],
  });
  const records = [a, left, right, partialLeft, partialRight];
  for (const order of [records, [...records].reverse()])
    expect(projectSyncCatalog('space', order).roots.get(mediaKey)).toMatchObject({
      heads: ['left-restore', 'right-restore'],
      conflict: true,
      deleted: true,
    });
  const mergeEdit = await attempt('merge-edit', { parents: ['left-restore', 'right-restore'] });
  expect(projectSyncCatalog('space', [...records, mergeEdit]).roots.get(mediaKey)).toMatchObject({
    conflict: false,
    deleted: true,
  });
  const restore = await attempt('restore', { kind: 'restore', parents: ['merge-edit'] });
  expect(
    projectSyncCatalog('space', [restore, mergeEdit, ...records]).roots.get(mediaKey)
  ).toMatchObject({ heads: ['restore'], conflict: false, deleted: false });
});

it('requires a live unambiguous unchanged source for each project dependency', async () => {
  const project = await attempt('project-op', {
    rootKind: 'video-project',
    rootId: 'project',
    dependencies: [{ mediaId, basis: ['media-op'] }],
  });
  const media = await attempt('media-op');
  const updated = await attempt('media-updated', { parents: ['media-op'] });
  const concurrent = await attempt('media-concurrent');
  const missing = await attempt('media-pending', { parents: ['missing'] });
  const deleted = await attempt('media-deleted', { kind: 'delete', parents: ['media-op'] });
  expect(
    projectSyncCatalog('space', [project]).roots.get(projectKey)?.unavailableDependencies
  ).toEqual([mediaId]);
  expect(
    projectSyncCatalog('space', [project, media]).roots.get(projectKey)?.unavailableDependencies
  ).toEqual([]);
  expect(
    projectSyncCatalog('space', [project, media, updated]).roots.get(projectKey)
      ?.unavailableDependencies
  ).toEqual([]);
  for (const alternative of [concurrent, missing, deleted]) {
    const root = projectSyncCatalog('space', [project, media, alternative]).roots.get(projectKey);
    expect(root?.unavailableDependencies).toEqual([mediaId]);
    expect(root?.heads).toEqual(['project-op']);
  }
});

it('preserves the result of a long alternating delete and restore history in either order', async () => {
  const records = await Promise.all(
    Array.from({ length: 1000 }, (_, index) =>
      attempt(`operation-${index}`, {
        kind: index % 2 ? 'restore' : 'delete',
        parents: index ? [`operation-${index - 1}`] : [],
      })
    )
  );
  for (const order of [records, [...records].reverse()]) {
    const graph = projectSyncCatalog('space', order);
    expect(graph.operations.size).toBe(1000);
    expect(graph.pending).toEqual([]);
    expect(graph.roots.get(mediaKey)).toMatchObject({
      heads: ['operation-999'],
      deleted: false,
      conflict: false,
      blocked: false,
    });
  }
  const nextDelete = await attempt('operation-1000', {
    kind: 'delete',
    parents: ['operation-999'],
  });
  expect(projectSyncCatalog('space', [...records, nextDelete]).roots.get(mediaKey)?.deleted).toBe(
    true
  );
});

it('keeps a dependent project available after an original rename or tag edit', async () => {
  const source = await attempt('source-before');
  const root = envelope('media', mediaId);
  const metadata = parsePortableMediaMetadata(root.metadata);
  metadata.entry.filename = 'Renamed.png';
  metadata.entry.tags = ['Retained source'];
  metadata.entry.updatedAt += 1;
  const renamed = await attempt('source-renamed', {
    parents: ['source-before'],
    envelope: parseRootEnvelope({ ...root, metadata }),
  });
  const project = await attempt('dependent-project', {
    rootKind: 'video-project',
    rootId: 'project',
    dependencies: [{ mediaId, basis: ['source-before'] }],
  });
  const graph = projectSyncCatalog('space', [renamed, project, source]);
  expect(graph.roots.get(mediaKey)?.heads).toEqual(['source-renamed']);
  expect(graph.roots.get(projectKey)?.unavailableDependencies).toEqual([]);
});

it('refuses dependency advancement through changed bytes or a deleted source lifetime', async () => {
  const source = await attempt('source-before');
  const project = await attempt('dependent-project', {
    rootKind: 'video-project',
    rootId: 'project',
    dependencies: [{ mediaId, basis: ['source-before'] }],
  });
  const changed = await attempt('source-changed', {
    parents: ['source-before'],
    objects: [{ objectId: object.objectId, sha256: 'b'.repeat(64) }],
  });
  const changedBack = await attempt('source-changed-back', { parents: ['source-changed'] });
  const deleted = await attempt('source-deleted', { kind: 'delete', parents: ['source-before'] });
  const restored = await attempt('source-restored', {
    kind: 'restore',
    parents: ['source-deleted'],
  });
  for (const history of [[changed], [changed, changedBack], [deleted, restored]]) {
    expect(
      projectSyncCatalog('space', [source, project, ...history]).roots.get(projectKey)
        ?.unavailableDependencies
    ).toEqual([mediaId]);
  }
});

it('checks every merged dependency branch before accepting unchanged original bytes', async () => {
  const source = await attempt('source-before');
  const project = await attempt('dependent-project', {
    rootKind: 'video-project',
    rootId: 'project',
    dependencies: [{ mediaId, basis: ['source-before'] }],
  });
  const first = await attempt('source-first', { parents: ['source-before'] });
  const second = await attempt('source-second', { parents: ['source-before'] });
  const merged = await attempt('source-merged', { parents: ['source-first', 'source-second'] });
  expect(
    projectSyncCatalog('space', [source, project, first, second, merged]).roots.get(projectKey)
      ?.unavailableDependencies
  ).toEqual([]);
  const changedSecond = await attempt('source-second', {
    parents: ['source-before'],
    objects: [{ objectId: object.objectId, sha256: 'b'.repeat(64) }],
  });
  expect(
    projectSyncCatalog('space', [source, project, first, changedSecond, merged]).roots.get(
      projectKey
    )?.unavailableDependencies
  ).toEqual([mediaId]);
});

function projectUsingMedia(
  before: CatalogAttempt,
  project = recordingProjectEnvelope(before.operation.rootId)
) {
  const { rootId, operationId } = before.operation;
  return attempt('media-consumer', {
    rootKind: 'video-project',
    rootId: 'project',
    envelope: project,
    objects: [],
    dependencies: [{ mediaId: rootId, basis: [operationId] }],
  });
}

function reviewUsingMedia(before: CatalogAttempt) {
  const { rootId, operationId, envelope, version, objects } = before.operation;
  if (!envelope) throw new Error('Missing media envelope.');
  const metadata = parsePortableMediaMetadata(envelope.metadata);
  const { width, height, duration, mimeType, size } = metadata.entry;
  const source = {
    width: width ?? workspace.source.width,
    height: height ?? workspace.source.height,
    duration: duration ?? workspace.source.duration,
    mimeType,
    size,
  };
  const { sourceAssetId: _local, ...portable } = materializeVideoWorkspaceProject(
    { ...workspace, aggregateId: rootId, source },
    'Saved review'
  );
  return attempt('review', {
    rootId,
    version,
    objects,
    rootKind: 'video-review',
    reviewSourceMediaId: rootId,
    dependencies: [{ mediaId: rootId, basis: [operationId] }],
    envelope: parseRootEnvelope({
      ...envelope,
      metadata: {
        ...metadata,
        videoReview: encodePortableReviewAssetRefs({ workspace: portable, draft: null }),
      },
    }),
  });
}

async function dependencyChecker(before: CatalogAttempt, consumers: CatalogAttempt[]) {
  const { rootId } = before.operation;
  const published = [before, ...consumers];
  const compact = await Promise.all(published.map(archived));
  return async (history: CatalogAttempt[], expected: string[]) => {
    for (const records of [
      [...published, ...history],
      [compact[0]!, ...consumers, ...history],
      [...compact, ...(await Promise.all(history.map(archived)))],
    ]) {
      const { roots } = projectSyncCatalog('space', records);
      expect(roots.get(syncCatalogRootKey('media', rootId))).toMatchObject({
        heads: [history.at(-1)!.operation.operationId],
        blocked: false,
        deleted: false,
      });
      for (const { operation } of consumers) {
        const key = syncCatalogRootKey(operation.rootKind, operation.rootId);
        expect(roots.get(key)?.unavailableDependencies).toEqual(expected);
      }
    }
  };
}

function originalFile(metadata: PortableMediaMetadata, bytes = 'src') {
  const { id: rootId, filename, mimeType, size } = metadata.entry;
  const objectId = metadata.originalObjectId;
  return {
    rootId,
    objects: [{ objectId, sha256: hashSyncText(bytes) }],
    envelope: parseRootEnvelope({
      descriptor: {
        rootKind: 'media',
        rootId,
        mediaSubtype: 'library-item',
        metadataPath: 'Metadata/root.json',
        objectCount: 1,
        totalBytes: size,
      },
      metadata,
      objects: [
        { objectId, path: `_sniptale/assets/${objectId}/${filename}`, filename, mimeType, size },
      ],
    }),
  };
}

it('keeps export reviews and projects after a tag or rename but rejects a new parent, file or lifetime', async () => {
  const native = createProjectExportEntry({
    id: 'saved',
    projectId: 'absent-parent',
    duration: 10,
    size: 3,
  });
  const { assetId: _assetId, ...projectExport } = native;
  const entry = { ...buildProjectExportMediaEntry(native), workspaceRevision: 0 };
  const metadata = { entry, projectExport, originalObjectId: 'original' };
  const original = originalFile(metadata);
  const before = await attempt('export-before', original);
  const assertDependencies = await dependencyChecker(before, [
    await projectUsingMedia(before),
    await reviewUsingMedia(before),
  ]);
  const parents = ['export-before'];
  const tagged = await attempt('tagged', {
    ...originalFile({ ...metadata, entry: { ...entry, tags: ['Saved'], updatedAt: 400 } }),
    parents,
  });
  const { mimeType: _default, ...legacy } = projectExport;
  const renamed = await attempt('renamed', {
    ...originalFile({
      ...metadata,
      entry: { ...entry, filename: 'renamed.webm', updatedAt: 500 },
      projectExport: { ...legacy, filename: 'renamed.webm' },
    }),
    parents: ['tagged'],
  });
  await assertDependencies([tagged], []);
  await assertDependencies([tagged, renamed], []);
  const rejected = [entry.id];
  const projectId = 'different-parent';
  const moved = originalFile({
    ...metadata,
    entry: { ...entry, source: { kind: 'project-export', exportId: native.id, projectId } },
    projectExport: { ...projectExport, projectId },
  });
  const recreated = originalFile({
    ...metadata,
    projectExport: { ...projectExport, createdAt: 400 },
  });
  const wrongSize = originalFile({ ...metadata, projectExport: { ...projectExport, size: 4 } });
  const changedMime = originalFile({
    ...metadata,
    entry: { ...entry, mimeType: 'video/mp4' },
    projectExport: { ...projectExport, mimeType: 'video/mp4' },
  });
  for (const replacement of [
    moved,
    recreated,
    wrongSize,
    changedMime,
    originalFile(metadata, 'new'),
  ]) {
    const changed = await attempt('replaced', { ...replacement, parents });
    await assertDependencies([changed], rejected);
  }
  const deleted = await attempt('deleted', { kind: 'delete', rootId: entry.id, parents });
  const restored = await attempt('restored', {
    ...original,
    kind: 'restore',
    parents: ['deleted'],
  });
  await assertDependencies([deleted, restored], rejected);
});

function storedAudioProject(mediaId: string) {
  const entry = createVideoProjectEntryWithMediaClip({ id: 'project' });
  const asset = entry.project.assets[0]!;
  asset.type = VideoProjectAssetType.AUDIO;
  asset.source = { kind: 'library-asset', mediaId };
  asset.metadata = { ...asset.metadata, width: 0, height: 0, size: 3, mimeType: 'audio/webm' };
  const track = createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO);
  entry.project.tracks.push(track);
  entry.project.clips = [createAudioClipFromAsset(track.id, asset)];
  entry.project.duration = entry.project.clips[0]!.duration;
  return parseRootEnvelope({
    ...recordingProjectEnvelope(mediaId),
    metadata: {
      entry: { ...entry, project: encodePortableVideoProjectAssetRefs(entry.project) },
      projectAssets: [],
      projectExports: [],
    },
  });
}

it.each(['video', 'audio'] as const)(
  'keeps a project after stored %s metadata edits but refuses replacement or recreation',
  async (kind) => {
    const entry = createMediaLibraryEntry({
      id: `stored-${kind}`,
      kind,
      filename: 'source.webm',
      originalFilename: 'source.webm',
      mimeType: `${kind}/webm`,
      size: 3,
      workspaceRevision: 0,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    });
    const metadata = {
      entry: { ...entry, source: { kind: 'stored-asset' as const } },
      originalObjectId: 'original',
    };
    const before = await attempt('stored-before', originalFile(metadata));
    const audio = kind === 'audio' ? storedAudioProject(entry.id) : undefined;
    const project = await projectUsingMedia(before, audio);
    const assertDependencies = await dependencyChecker(before, [project]);
    const parents = ['stored-before'];
    const renamed = await attempt('renamed', {
      ...originalFile({
        ...metadata,
        entry: { ...metadata.entry, filename: 'renamed.webm', updatedAt: 2, tags: ['Saved'] },
      }),
      parents,
    });
    await assertDependencies([renamed], []);
    const recreated = originalFile({
      ...metadata,
      entry: { ...metadata.entry, createdAt: 2, updatedAt: 2 },
    });
    for (const replacement of [recreated, originalFile(metadata, 'new')]) {
      const changed = await attempt('replaced', { ...replacement, parents });
      await assertDependencies([changed], [entry.id]);
    }
  }
);

async function recordingWithStreams() {
  const { metadata, envelope, objects, root } = recordingSource();
  const { rootId } = root;
  const original = { rootId, version: 2 as const, envelope, objects };
  const before = await attempt('recording-before', original);
  const assertDependencies = await dependencyChecker(before, [
    await projectUsingMedia(before),
    await reviewUsingMedia(before),
  ]);
  return { metadata, original, assertDependencies };
}

it('keeps projects and reviews available after recording tag or visibility edits with both streams', async () => {
  const { metadata, original, assertDependencies } = await recordingWithStreams();
  const { descriptor, ...cursor } = metadata.recording.cursorAttachment;
  const { format, ...fields } = descriptor;
  metadata.recording.cursorAttachment = { descriptor: { ...fields, format }, ...cursor };
  const tagged = await attempt('tagged', {
    ...original,
    parents: ['recording-before'],
    envelope: parseRootEnvelope({
      ...original.envelope,
      metadata: { ...metadata, entry: { ...metadata.entry, tags: ['Saved'], updatedAt: 2 } },
      objects: [...original.envelope.objects].reverse(),
    }),
  });
  const hidden = await attempt('hidden', {
    ...original,
    version: 4,
    parents: ['recording-before'],
    envelope: parseRootEnvelope({
      ...original.envelope,
      metadata: { ...metadata, savedIndependently: false },
    }),
  });
  await assertDependencies([tagged], []);
  await assertDependencies([hidden], []);
});

it('refuses changed recording bytes, stream origins, geometry or lifetime for projects and reviews', async () => {
  const { metadata, original, assertDependencies } = await recordingWithStreams();
  const rejected = [original.rootId];
  const next = { ...original, parents: ['recording-before'] };
  const replaced = await attempt('replaced', {
    ...next,
    objects: next.objects.map((item) =>
      item.objectId === 'video' ? { ...item, sha256: hashSyncText('new') } : item
    ),
  });
  await assertDependencies([replaced], rejected);
  const deleted = await attempt('deleted', {
    rootId: original.rootId,
    kind: 'delete',
    parents: next.parents,
  });
  const restored = await attempt('restored', {
    ...original,
    kind: 'restore',
    parents: ['deleted'],
  });
  await assertDependencies([deleted, restored], rejected);
  const { cursorAttachment, eventsAttachment, entry, telemetry } = metadata.recording;
  const descriptor = { ...eventsAttachment.descriptor, streamSha256: hashSyncText('other') };
  const replacedEvents = await attempt('replaced-events', {
    ...next,
    objects: next.objects.map((item) =>
      item.objectId === eventsAttachment.objectId
        ? { ...item, sha256: descriptor.streamSha256 }
        : item
    ),
    envelope: parseRootEnvelope({
      ...next.envelope,
      metadata: {
        ...metadata,
        recording: {
          ...metadata.recording,
          telemetry: { ...telemetry, recordingEvents: descriptor },
          eventsAttachment: { ...eventsAttachment, descriptor },
        },
      },
    }),
  });
  await assertDependencies([replacedEvents], rejected);
  for (const change of [
    { entry: { ...entry, createdAt: 2 } },
    { cursorAttachment: { ...cursorAttachment, width: 1279 } },
    { cursorAttachment: { ...cursorAttachment, sourceRecordingId: 'other' } },
    { eventsAttachment: { ...eventsAttachment, sourceRecordingId: 'other' } },
  ]) {
    const changed = await attempt('changed', {
      ...next,
      envelope: parseRootEnvelope({
        ...next.envelope,
        metadata: { ...metadata, recording: { ...metadata.recording, ...change } },
      }),
    });
    await assertDependencies([changed], rejected);
  }
});

it('admits recording metadata and telemetry successors but refuses byte and lifetime changes', async () => {
  const recordingMediaId = 'recording:saved-source';
  const original = envelope('media', mediaId);
  const originalMetadata = parsePortableMediaMetadata(original.metadata);
  const recordingEnvelope = parseRootEnvelope({
    ...original,
    descriptor: { ...original.descriptor, rootId: recordingMediaId },
    metadata: {
      entry: {
        ...originalMetadata.entry,
        id: recordingMediaId,
        source: { kind: 'recording', recordingId: 'saved-source' },
      },
      originalObjectId: object.objectId,
      recording: {
        entry: {
          id: 'saved-source',
          filename: 'Original.png',
          createdAt: 1,
          mimeType: object.mimeType,
          size: object.size,
        },
      },
    },
  });
  const before = await attempt('recording-before', {
    rootId: recordingMediaId,
    envelope: recordingEnvelope,
  });
  const metadata = parsePortableMediaMetadata(recordingEnvelope.metadata);
  metadata.entry.filename = 'Renamed.png';
  metadata.entry.tags = ['Saved'];
  metadata.recording!.entry.filename = 'Renamed.png';
  metadata.recording!.telemetry = {
    recordingId: 'saved-source',
    createdAt: 1,
    updatedAt: 2,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
  };
  const updatedEnvelope = parseRootEnvelope({ ...recordingEnvelope, metadata });
  const updated = await attempt('recording-updated', {
    rootId: recordingMediaId,
    parents: ['recording-before'],
    envelope: updatedEnvelope,
  });
  const project = await projectUsingMedia(before);
  expect(
    projectSyncCatalog('space', [before, updated, project]).roots.get(projectKey)
      ?.unavailableDependencies
  ).toEqual([]);
  const changed = await attempt('recording-changed', {
    rootId: recordingMediaId,
    parents: ['recording-updated'],
    envelope: updatedEnvelope,
    objects: [{ objectId: object.objectId, sha256: 'b'.repeat(64) }],
  });
  const changedBack = await attempt('recording-back', {
    rootId: recordingMediaId,
    parents: ['recording-changed'],
    envelope: updatedEnvelope,
  });
  const deleted = await attempt('recording-deleted', {
    rootId: recordingMediaId,
    parents: ['recording-updated'],
    kind: 'delete',
  });
  const restored = await attempt('recording-restored', {
    rootId: recordingMediaId,
    parents: ['recording-deleted'],
    kind: 'restore',
    envelope: updatedEnvelope,
  });
  const concurrent = await attempt('recording-concurrent', {
    rootId: recordingMediaId,
    envelope: updatedEnvelope,
  });
  for (const history of [[changed], [changed, changedBack], [deleted, restored], [concurrent]])
    expect(
      projectSyncCatalog('space', [before, updated, project, ...history]).roots.get(projectKey)
        ?.unavailableDependencies
    ).toEqual([recordingMediaId]);
});

it('follows causal order in long linear histories regardless of lexical order', async () => {
  const chain: CatalogAttempt[] = [];
  let parents: string[] = [];
  for (let i = 0; i < 64; i++) {
    const id = 'v-' + String(64 - i);
    chain.push(await attempt(id, { kind: i % 2 === 0 ? 'delete' : 'restore', parents }, i + 1));
    parents = [id];
  }
  expect(
    projectSyncCatalog('space', chain.slice(0, -1).reverse()).roots.get(mediaKey)?.deleted
  ).toBe(true);
  expect(projectSyncCatalog('space', chain.reverse()).roots.get(mediaKey)?.deleted).toBe(false);
});
