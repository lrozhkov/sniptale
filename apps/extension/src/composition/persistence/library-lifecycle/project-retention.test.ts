import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import {
  materializeWorkspaceStorage,
  workspaceStorageHead,
  workspaceStorageRows,
} from '../review-workspaces/storage-format';
import { parseVideoWorkspace } from '../review-workspaces/parser';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  encodeScenarioUnitStorage,
  materializeScenarioUnitStorage,
} from '../scenario/storage-units';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { expect, it, vi } from 'vitest';
import { projectRowReferenceKeys } from '../assets/retention-index-projection';
import {
  RETENTION_CLASS_INDEX,
  MEDIA_RECORDING_SOURCE_INDEX,
  REVIEW_WORKSPACE_FORMAT_INDEX,
} from '../infrastructure/indexed-db/core.stores';
import {
  ROW_REFERENCE_FIELD,
  ROW_REFERENCE_INDEX,
} from '../infrastructure/indexed-db/row-index-contract';
import { projectWorkspaceReferenceKeys } from '../review-workspaces/index-projection';
import {
  createVideoProjectEntry,
  createVideoProjectEntryWithMediaClip,
  createMediaLibraryEntry,
  createProjectAssetEntry,
} from '../projects/index.test-support';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
} from '../../../features/scenario/project/factories';
import { createLibraryLifecycle } from './contracts';

const runWithIndexedDbMutation = vi.hoisted(() => vi.fn());
vi.mock('../infrastructure/indexed-db/mutation', () => ({ runWithIndexedDbMutation }));

import { repairTemporaryProjectLifecycles } from './project-retention';

interface FixtureCursor {
  value: unknown;
  primaryKey: IDBValidKey;
  continue(): Promise<FixtureCursor | null>;
  continuePrimaryKey(key: IDBValidKey, primaryKey: IDBValidKey): Promise<FixtureCursor | null>;
}

function fixtureIndexKeys(
  name: string,
  field: string,
  row: Record<string, unknown>
): IDBValidKey[] {
  if (field === RETENTION_CLASS_INDEX) {
    const kind = isRecord(row['lifecycle']) ? row['lifecycle']['storageClass'] : undefined;
    return typeof kind === 'string' && typeof row['id'] === 'string' ? [[kind, row['id']]] : [];
  }
  if (field === ROW_REFERENCE_INDEX) {
    const keys = row[ROW_REFERENCE_FIELD];
    if (Array.isArray(keys)) return keys.filter((key) => typeof key === 'string');
    if (name === 'video_workspace_history') return [];
    return projectRowReferenceKeys(name, row);
  }
  if (field === MEDIA_RECORDING_SOURCE_INDEX && isRecord(row['source'])) {
    const source = row['source'];
    return source['kind'] === 'recording' && typeof source['recordingId'] === 'string'
      ? [['recording', source['recordingId']]]
      : [];
  }
  const key = row[field];
  return typeof key === 'string' || typeof key === 'number' ? [key] : [];
}

function createProjectStores(
  options: {
    failScenarioPut?: boolean;
    failReviewPut?: boolean;
    failReviewPutId?: string;
    failVideoReadAt?: number;
    failRecordingMirrorPut?: boolean;
    afterCommit?: (root: string, stores: readonly string[]) => void;
  } = {}
) {
  const video = {
    ...createVideoProjectEntry({ id: 'video-1' }),
    lifecycle: createLibraryLifecycle('temporary', 10),
    workspaceRevision: 7,
    retainedField: 'preserve',
  };
  const project = createGuideProject('Scenario');
  const scenario = {
    id: project.id,
    project,
    createdAt: 10,
    updatedAt: 10,
    lifecycle: { ...createLibraryLifecycle('temporary', 10), trashedAt: 20 },
    workspaceRevision: 4,
    history: [],
    retainedField: 'preserve',
  };
  const persisted = new Map([
    ['video_projects', new Map<string, unknown>([[video.id, video]])],
    ['scenario_projects', new Map<string, unknown>([[scenario.id, scenario]])],
    ['scenario_project_history', new Map<string, unknown>()],
    ['scenario_project_units', new Map<string, unknown>()],
    ['media_library', new Map<string, unknown>()],
    ['project_assets', new Map<string, unknown>()],
    ['scenario_assets', new Map<string, unknown>()],
    ['recordings', new Map<string, unknown>()],
    ['image_workspaces', new Map<string, unknown>()],
    ['video_workspaces', new Map<string, unknown>()],
    ['video_workspace_history', new Map<string, unknown>()],
  ]);
  const abort = vi.fn();
  const reads = vi.fn();
  const indexReads = vi.fn();
  const montageVisits = vi.fn();
  runWithIndexedDbMutation.mockImplementation(async (effect) => {
    let videoReads = 0;
    return effect({
      transaction(scope: string[] | string, mode: IDBTransactionMode = 'readwrite') {
        const stores = typeof scope === 'string' ? [scope] : scope;
        const pending = new Map(stores.map((name) => [name, new Map(persisted.get(name))]));
        const root = stores[0]!;
        let aborted = false;
        const select = (name: string, query?: IDBKeyRange, count?: number) =>
          [...(pending.get(name)?.entries() ?? [])]
            .sort(([left], [right]) => left.localeCompare(right))
            .filter(([key]) => !query || query.includes(key))
            .slice(0, count);
        return {
          abort() {
            aborted = true;
            abort();
          },
          get done() {
            return Promise.resolve().then(() => {
              if (aborted || mode === 'readonly') return;
              for (const [name, entries] of pending) persisted.set(name, entries);
              options.afterCommit?.(root, stores);
            });
          },
          objectStore: (name: string) => ({
            get: async (id: string) => pending.get(name)?.get(id),
            getAll: async (query?: IDBKeyRange, count?: number) => {
              reads(name, count);
              if (name === 'video_projects' && ++videoReads === options.failVideoReadAt)
                throw new DOMException('Page read failed', 'UnknownError');
              return select(name, query, count).map(([, value]) => value);
            },
            getAllKeys: async (query?: IDBKeyRange, count?: number) =>
              select(name, query, count).map(([key]) => key),
            index: (field: string) => {
              const keysFor = (row: Record<string, unknown>) => {
                if (
                  name === 'video_workspaces' &&
                  field === ROW_REFERENCE_INDEX &&
                  !Array.isArray(row[ROW_REFERENCE_FIELD])
                ) {
                  const history = [
                    ...(persisted.get('video_workspace_history')?.values() ?? []),
                  ].filter((item) => isRecord(item) && item['aggregateId'] === row['aggregateId']);
                  return projectWorkspaceReferenceKeys(row, history);
                }
                return fixtureIndexKeys(name, field, row);
              };
              const matching = (query: IDBValidKey | IDBKeyRange, count?: number) =>
                select(name)
                  .filter(
                    ([, value]) =>
                      isRecord(value) &&
                      keysFor(value).some((key) =>
                        query instanceof IDBKeyRange
                          ? query.includes(key)
                          : indexedDB.cmp(key, query) === 0
                      )
                  )
                  .slice(0, count);
              const openCursor = async (query: IDBValidKey) => {
                indexReads(name, field, query);
                const selected = matching(query);
                const primaryKey = ([key, value]: [string, unknown]): IDBValidKey =>
                  name === 'video_workspace_history' &&
                  isRecord(value) &&
                  typeof value['aggregateId'] === 'string' &&
                  typeof value['ordinal'] === 'number'
                    ? [value['aggregateId'], value['ordinal']]
                    : key;
                const at = (offset: number): FixtureCursor | null => {
                  const row = selected[offset];
                  if (!row) return null;
                  return {
                    get value() {
                      if (name === 'video_projects') montageVisits(row[0]);
                      return row[1];
                    },
                    primaryKey: primaryKey(row),
                    continue: async () => at(offset + 1),
                    continuePrimaryKey: async (_key, target) =>
                      at(
                        selected.findIndex((entry) => indexedDB.cmp(primaryKey(entry), target) >= 0)
                      ),
                  };
                };
                return at(0);
              };
              return {
                openCursor,
                openKeyCursor: openCursor,
                getAll: async (query: IDBValidKey | IDBKeyRange, count?: number) => {
                  indexReads(name, field, query);
                  if (field === RETENTION_CLASS_INDEX) {
                    reads(name, count);
                    if (name === 'video_projects' && ++videoReads === options.failVideoReadAt)
                      throw new DOMException('Page read failed', 'UnknownError');
                  }
                  return matching(query, count).map(([, value]) => value);
                },
                getAllKeys: async (query: IDBValidKey | IDBKeyRange, count?: number) =>
                  matching(query, count).map(([key, row]): IDBValidKey =>
                    name === 'video_workspace_history' &&
                    isRecord(row) &&
                    typeof row['aggregateId'] === 'string' &&
                    typeof row['ordinal'] === 'number'
                      ? [row['aggregateId'], row['ordinal']]
                      : key
                  ),
              };
            },
            delete: async (key: IDBValidKey) => pending.get(name)?.delete(JSON.stringify(key)),
            put: async (entry: {
              id?: string;
              aggregateId?: string;
              ordinal?: number;
              projectId?: string;
              revision?: number;
              unitId?: string;
            }) => {
              if (name === 'media_library' && options.failRecordingMirrorPut)
                throw new Error('recording mirror write failed');
              if (name === 'scenario_projects' && options.failScenarioPut) {
                throw new Error('scenario write failed');
              }
              if (
                name === 'video_workspaces' &&
                (options.failReviewPut ||
                  (options.failReviewPutId !== undefined &&
                    options.failReviewPutId === entry.aggregateId))
              )
                throw new Error('review write failed');
              let key = entry.id!;
              switch (name) {
                case 'video_workspace_history':
                  key = JSON.stringify([entry.aggregateId, entry.ordinal]);
                  break;
                case 'video_workspaces':
                  key = entry.aggregateId!;
                  break;
                case 'scenario_project_units':
                  key = JSON.stringify([entry.projectId, entry.unitId, entry.revision]);
                  break;
                case 'scenario_project_history':
                  key = JSON.stringify([entry.projectId, entry.revision]);
                  break;
              }
              pending.get(name)?.set(key, entry);
            },
          }),
        };
      },
    });
  });
  return { abort, persisted, scenario, video, reads, indexReads, montageVisits };
}

it('reads bounded root pages and avoids unrestricted Scenario and Quick Edit history queries', async () => {
  const { reads } = createProjectStores();
  await repairTemporaryProjectLifecycles(100);
  expect(reads.mock.calls).toEqual([
    ['video_projects', 128],
    ['recordings', 128],
    ['media_library', 128],
    ['scenario_projects', 128],
    ['recordings', 128],
    ['media_library', 128],
    ['recordings', 128],
    ['media_library', 128],
    ['recordings', 128],
    ['media_library', 128],
  ]);
});

it('avoids enumerating unrelated modern Quick Edit heads and history', async () => {
  const f = createProjectStores();
  for (let index = 0; index < 260; index++) {
    const id = `review-${index}`;
    f.persisted.get('video_workspaces')!.set(id, { aggregateId: id, formatVersion: 5 });
    f.persisted.get('video_workspace_history')!.set(JSON.stringify([id, 0]), {
      aggregateId: id,
      ordinal: 0,
    });
  }
  await repairTemporaryProjectLifecycles(100);
  expect(f.reads.mock.calls.filter(([name]) => name === 'video_workspaces')).toEqual([]);
  expect(
    f.indexReads.mock.calls.filter(
      ([name, index]) => name === 'video_workspaces' && index === REVIEW_WORKSPACE_FORMAT_INDEX
    )
  ).toHaveLength(3);
  expect(
    f.indexReads.mock.calls.filter(([name, index]) => {
      return name === 'video_workspace_history' && index === 'aggregateId';
    })
  ).toEqual([]);
});

it('selects only temporary Scenario roots and skips unrelated Image workspaces', async () => {
  const f = createProjectStores();
  for (let index = 0; index < 260; index++) {
    const project = createGuideProject('Unrelated');
    f.persisted.get('scenario_projects')!.set(project.id, {
      ...f.scenario,
      id: project.id,
      project,
      lifecycle: createLibraryLifecycle('library', 1),
    });
    const id = `unused-workspace-${index}`;
    f.persisted.get('image_workspaces')!.set(id, { aggregateId: id });
  }
  f.persisted.get('media_library')!.set(
    'unrelated-draft',
    createMediaLibraryEntry({
      id: 'unrelated-draft',
      lifecycle: createLibraryLifecycle('temporary', 1),
    })
  );
  expect(await repairTemporaryProjectLifecycles(100)).toBe(2);
  expect(f.indexReads.mock.calls).toContainEqual([
    'scenario_projects',
    RETENTION_CLASS_INDEX,
    IDBKeyRange.bound(['temporary'], ['temporary', []], true),
  ]);
  expect(f.reads.mock.calls.filter(([store]) => store === 'image_workspaces')).toEqual([]);
  expect(f.reads.mock.calls.filter(([store]) => store === 'scenario_projects')).toHaveLength(1);
});

it.each(['implicit', 'explicit', 'recording alias'] as const)(
  'repairs a late Image source through its %s link',
  async (kind) => {
    const f = createProjectStores();
    const recording = betaV1Fixture.records.recordings[0]!;
    const mediaId = 'late-image-origin';
    const explicit = kind !== 'implicit';
    const aggregateId = explicit ? 'saved-image' : mediaId;
    const document = createPersistedEditorDocumentFixture(createEditorDocumentFixture());
    f.persisted.get('image_workspaces')!.set(aggregateId, {
      aggregateId,
      createdAt: 1,
      updatedAt: 1,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document,
      ...(explicit
        ? { sourceMediaId: mediaId, lifecycle: createLibraryLifecycle('library', 1) }
        : {}),
    });
    await repairTemporaryProjectLifecycles(100);
    const alias = kind === 'recording alias';
    if (alias)
      f.persisted.get('recordings')!.set(recording.id, {
        ...recording,
        lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 20 },
      });
    f.persisted.get('media_library')!.set(
      mediaId,
      createMediaLibraryEntry({
        id: mediaId,
        ...(alias
          ? { kind: 'recording', source: { kind: 'recording', recordingId: recording.id } }
          : {}),
        lifecycle: alias
          ? createLibraryLifecycle('library', 1)
          : { ...createLibraryLifecycle('temporary', 1), trashedAt: 20 },
      })
    );
    await repairTemporaryProjectLifecycles(200);
    const root = alias
      ? f.persisted.get('recordings')!.get(recording.id)
      : f.persisted.get('media_library')!.get(mediaId);
    expect(root).toMatchObject({
      lifecycle: { storageClass: 'library', savedAt: 200, trashedAt: 20 },
    });
    const media = f.persisted.get('media_library')!.get(mediaId);
    if (kind === 'implicit') expect(media).not.toHaveProperty('savedIndependently');
    if (kind === 'explicit') expect(media).toHaveProperty('savedIndependently', false);
    expect(f.reads.mock.calls.some(([store]) => store === 'image_workspaces')).toBe(false);
  }
);

it.each(['a-image', 'z-image'])(
  'preserves the original Image visibility when the explicit workspace is %s',
  async (explicitId) => {
    const f = createProjectStores();
    const media = createMediaLibraryEntry({
      id: 'legacy-image',
      lifecycle: createLibraryLifecycle('temporary', 1),
    });
    f.persisted.get('media_library')!.set(media.id, media);
    const implicit = {
      aggregateId: media.id,
      createdAt: 1,
      updatedAt: 1,
      revision: 1,
      sourceTitle: null,
      sourceUrl: null,
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture()),
    };
    const workspaces = f.persisted.get('image_workspaces')!;
    workspaces.set(implicit.aggregateId, implicit);
    workspaces.set(explicitId, {
      ...implicit,
      aggregateId: explicitId,
      sourceMediaId: media.id,
      lifecycle: createLibraryLifecycle('library', 1),
    });
    await repairTemporaryProjectLifecycles(100);
    const repaired = f.persisted.get('media_library')!.get(media.id);
    expect(repaired).toMatchObject({ lifecycle: { storageClass: 'library' } });
    if (explicitId === 'a-image') expect(repaired).toHaveProperty('savedIndependently', false);
    else expect(repaired).not.toHaveProperty('savedIndependently');
  }
);

it('does not enumerate permanent Montage roots during an unrelated draft pass', async () => {
  const f = createProjectStores();
  const rows = f.persisted.get('video_projects')!;
  rows.clear();
  for (let index = 0; index < 1000; index++) {
    const id = `library-montage-${index}`;
    rows.set(
      id,
      createVideoProjectEntry({ id }, { lifecycle: createLibraryLifecycle('library', 1) })
    );
  }
  f.persisted.get('media_library')!.set(
    'unrelated',
    createMediaLibraryEntry({
      id: 'unrelated',
      lifecycle: createLibraryLifecycle('temporary', 1),
    })
  );
  await repairTemporaryProjectLifecycles(100);
  expect(f.indexReads.mock.calls.filter(([store]) => store === 'video_projects')).toEqual([
    [
      'video_projects',
      RETENTION_CLASS_INDEX,
      IDBKeyRange.bound(['temporary'], ['temporary', []], true),
    ],
    ['video_projects', ROW_REFERENCE_INDEX, 'unknown:media'],
    ['video_projects', ROW_REFERENCE_INDEX, 'media:unrelated'],
    ['video_projects', ROW_REFERENCE_INDEX, 'project-asset:asset-1'],
  ]);
  expect(rows.size).toBe(1000);
});

it('does not promote or rewrite an opaque Montage encountered with a temporary source', async () => {
  const f = createProjectStores();
  const opaque = { id: 'opaque', project: { version: 0 } };
  f.persisted.get('video_projects')!.set(opaque.id, opaque);
  const media = createMediaLibraryEntry({
    id: 'unrelated',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  f.persisted.get('media_library')!.set(media.id, media);
  await repairTemporaryProjectLifecycles(100);
  expect(f.montageVisits).toHaveBeenCalledExactlyOnceWith(opaque.id);
  expect(f.persisted.get('video_projects')!.get(opaque.id)).toEqual(opaque);
  expect(f.persisted.get('media_library')!.get(media.id)).toEqual(media);
});

it('promotes both legacy project roots once without changing documents, revisions, or trash', async () => {
  const { persisted, scenario, video } = createProjectStores();
  expect(await repairTemporaryProjectLifecycles(100)).toBe(2);
  expect(persisted.get('video_projects')?.get(video.id)).toEqual({
    ...video,
    lifecycle: { savedAt: 100, storageClass: 'library', updatedAt: 100 },
  });
  expect(
    materializeScenarioUnitStorage(
      persisted.get('scenario_projects')?.get(scenario.id),
      [...persisted.get('scenario_project_history')!.values()],
      [...persisted.get('scenario_project_units')!.values()]
    )
  ).toEqual({
    ...scenario,
    history: undefined,
    lifecycle: { savedAt: 100, storageClass: 'library', trashedAt: 20, updatedAt: 100 },
  });
  expect(await repairTemporaryProjectLifecycles(200)).toBe(0);
  expect(persisted.get('video_projects')?.get(video.id)).toMatchObject({
    lifecycle: { savedAt: 100, storageClass: 'library', updatedAt: 100 },
  });
});

it('preserves committed Montage repair when the Scenario page cannot be written', async () => {
  const { abort, persisted, scenario, video } = createProjectStores({ failScenarioPut: true });
  await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('scenario write failed');
  expect(abort).toHaveBeenCalledOnce();
  expect(persisted.get('video_projects')?.get(video.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('scenario_projects')?.get(scenario.id)).toEqual(scenario);
});

it('promotes private origins referenced only by retained Montage history', async () => {
  const { persisted } = createProjectStores();
  const video = createVideoProjectEntry(
    {},
    {
      lifecycle: createLibraryLifecycle('library', 1),
      history: {
        version: 1,
        epoch: 'epoch',
        past: [],
        future: [{ assetId: 'inverse' }],
        sources: [{ kind: 'project-asset', id: 'private' }],
      },
    }
  );
  persisted.get('video_projects')!.set(video.id, video);
  const origin = createMediaLibraryEntry({
    id: 'origin',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  persisted.get('media_library')!.set(origin.id, origin);
  persisted.get('project_assets')!.set(
    'private',
    createProjectAssetEntry({
      id: 'private',
      originMediaId: origin.id,
    })
  );
  await repairTemporaryProjectLifecycles(100);
  expect(persisted.get('media_library')!.get(origin.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('video_projects')!.get(video.id)).toEqual(video);
});

it('repairs a late private origin through retained Montage history on the next pass', async () => {
  const f = createProjectStores();
  const parent = createVideoProjectEntry(
    {},
    {
      lifecycle: createLibraryLifecycle('library', 1),
      history: {
        version: 1,
        epoch: 'late',
        past: [{ assetId: 'inverse' }],
        future: [],
        sources: [{ kind: 'project-asset', id: 'late-private' }],
      },
    }
  );
  f.persisted.get('video_projects')!.set(parent.id, parent);
  await repairTemporaryProjectLifecycles(100);
  const media = createMediaLibraryEntry({
    id: 'late-origin',
    lifecycle: { ...createLibraryLifecycle('temporary', 120), trashedAt: 140 },
  });
  f.persisted.get('media_library')!.set(media.id, media);
  f.persisted.get('project_assets')!.set(
    'late-private',
    createProjectAssetEntry({
      id: 'late-private',
      originMediaId: media.id,
    })
  );
  await repairTemporaryProjectLifecycles(200);
  expect(f.persisted.get('media_library')!.get(media.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 200, trashedAt: 140 },
  });
  expect(f.persisted.get('video_projects')!.get(parent.id)).toEqual(parent);
});

it('promotes a temporary recording linked through a permanent noncanonical Library alias', async () => {
  const f = createProjectStores();
  const id = 'legacy-recording';
  const recording = {
    id,
    assetId: 'object',
    filename: 'recording.webm',
    mimeType: 'video/webm',
    size: 20,
    createdAt: 1,
    lifecycle: createLibraryLifecycle('temporary', 1),
  };
  const alias = createMediaLibraryEntry({
    id: 'different-id',
    kind: 'recording',
    source: { kind: 'recording', recordingId: id },
    lifecycle: createLibraryLifecycle('library', 1),
  });
  const parent = createVideoProjectEntryWithMediaClip();
  parent.project.assets[0]!.source = { kind: 'library-asset', mediaId: alias.id };
  f.persisted.get('recordings')!.set(id, recording);
  f.persisted.get('media_library')!.set(alias.id, alias);
  f.persisted.get('video_projects')!.set(parent.id, parent);
  await repairTemporaryProjectLifecycles(100);
  expect(f.persisted.get('recordings')!.get(id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(f.persisted.get('media_library')!.get(alias.id)).toEqual(alias);
});

it('stops visiting shared Montage consumers when the first one retains the source', async () => {
  const f = createProjectStores();
  const media = createMediaLibraryEntry({
    id: 'shared-origin',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  f.persisted.get('media_library')!.set(media.id, media);
  for (let i = 0; i < 12; i++) {
    const parent = createVideoProjectEntryWithMediaClip({ id: `consumer-${i}` });
    parent.project.assets[0]!.source = { kind: 'library-asset', mediaId: media.id };
    f.persisted.get('video_projects')!.set(parent.id, parent);
  }
  await repairTemporaryProjectLifecycles(100);
  expect(f.montageVisits).toHaveBeenCalledExactlyOnceWith('consumer-0');
  expect(f.persisted.get('media_library')!.get(media.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
});

it.each(['private origins', 'recording aliases'] as const)(
  'bounds lookup work before reaching the only Montage linked through %s',
  async (kind) => {
    const options: Parameters<typeof createProjectStores>[0] = {};
    const f = createProjectStores(options);
    const source = createMediaLibraryEntry({
      id: 'shared-origin',
      lifecycle: createLibraryLifecycle('temporary', 1),
    });
    const recording = {
      id: 'shared-recording',
      assetId: 'bytes',
      filename: 'recording.webm',
      mimeType: 'video/webm',
      size: 1,
      createdAt: 1,
      lifecycle: createLibraryLifecycle('temporary', 1),
    };
    const root = kind === 'private origins' ? 'media_library' : 'recordings';
    const target = kind === 'private origins' ? source : recording;
    f.persisted.get(root)!.set(target.id, target);
    const parent = createVideoProjectEntryWithMediaClip({ id: 'linked-last' });
    for (let index = 0; index < 260; index++) {
      const id = `child-${String(index).padStart(3, '0')}`;
      if (kind === 'private origins') {
        f.persisted
          .get('project_assets')!
          .set(id, createProjectAssetEntry({ id, originMediaId: source.id }));
        parent.project.assets[0]!.source = { kind: 'project-asset', projectAssetId: id };
      } else {
        f.persisted.get('media_library')!.set(
          id,
          createMediaLibraryEntry({
            id,
            kind: 'recording',
            source: { kind: 'recording', recordingId: recording.id },
            lifecycle: createLibraryLifecycle('library', 1),
          })
        );
        parent.project.assets[0]!.source = { kind: 'library-asset', mediaId: id };
      }
    }
    f.persisted.get('video_projects')!.set(parent.id, parent);
    const probes: number[] = [];
    let previous = 0;
    options.afterCommit = (owner) => {
      if (owner !== root) return;
      const total = f.indexReads.mock.calls.filter(
        ([store, field]) => store === 'video_projects' && field === ROW_REFERENCE_INDEX
      ).length;
      probes.push(total - previous);
      previous = total;
    };
    await repairTemporaryProjectLifecycles(100);
    expect(probes.length).toBeGreaterThan(2);
    expect(Math.max(...probes)).toBeLessThanOrEqual(130);
    expect(f.montageVisits).toHaveBeenCalledExactlyOnceWith(parent.id);
    expect(f.persisted.get(root)!.get(target.id)).toMatchObject({
      lifecycle: { storageClass: 'library', savedAt: 100 },
    });
  }
);

it('repairs one shared Montage once when its first visit retains several sources', async () => {
  const f = createProjectStores();
  const mediaIds = Array.from({ length: 12 }, (_, index) => `shared-${index}`);
  for (const id of mediaIds)
    f.persisted.get('media_library')!.set(
      id,
      createMediaLibraryEntry({
        id,
        lifecycle: createLibraryLifecycle('temporary', 1),
      })
    );
  const parent = createVideoProjectEntry(
    { id: 'retained-many' },
    {
      history: {
        version: 1,
        epoch: 'shared',
        past: [{ assetId: 'old' }],
        future: [],
        sources: mediaIds.map((id) => ({ kind: 'library-asset', id })),
      },
    }
  );
  f.persisted.get('video_projects')!.set(parent.id, parent);
  await repairTemporaryProjectLifecycles(100);
  expect(f.montageVisits).toHaveBeenCalledExactlyOnceWith(parent.id);
  for (const id of mediaIds)
    expect(f.persisted.get('media_library')!.get(id)).toMatchObject({
      lifecycle: { storageClass: 'library', savedAt: 100 },
    });
});

it.each(['opaque', 'missing-recording', 'cancelled'] as const)(
  'limits visits to one reference page at a time for %s',
  async (kind) => {
    const controller = new AbortController();
    const options: Parameters<typeof createProjectStores>[0] = {};
    const f = createProjectStores(options);
    for (let i = 0; i < 260; i++) {
      const id = `consumer-${String(i).padStart(3, '0')}`;
      f.persisted
        .get('video_projects')!
        .set(
          id,
          kind === 'missing-recording'
            ? createVideoProjectEntry({ id, baseRecordingId: 'missing' })
            : { id, project: { version: 0 } }
        );
    }
    const media = createMediaLibraryEntry({
      id: 'recording:missing',
      kind: 'recording',
      source: { kind: 'recording', recordingId: 'missing' },
      lifecycle: createLibraryLifecycle('temporary', 1),
    });
    f.persisted.get('media_library')!.set(media.id, media);
    const commits: number[] = [];
    options.afterCommit = (root, stores) => {
      if (root !== 'media_library' || !stores.includes('video_projects')) return;
      commits.push(f.montageVisits.mock.calls.length);
      if (kind === 'cancelled') controller.abort();
    };
    await repairTemporaryProjectLifecycles(100, controller.signal);
    const expected = {
      opaque: [128, 256, 260],
      'missing-recording': [127, 255, 260],
      cancelled: [128],
    };
    expect(commits).toEqual(expected[kind]);
    expect(f.persisted.get('media_library')!.get(media.id)).toEqual(media);
  }
);

it('selects a Montage by a Scenario child borrowed origin without repairing an unrelated gallery card', async () => {
  const f = createProjectStores();
  const parent = createVideoProjectEntryWithMediaClip();
  parent.project.assets[0]!.source = { kind: 'scenario-asset', scenarioAssetId: 'child' };
  f.persisted.get('video_projects')!.set(parent.id, parent);
  f.persisted.get('scenario_assets')!.set('child', {
    id: 'child',
    projectId: f.scenario.id,
    assetId: 'bytes',
    borrowedMediaId: 'borrowed',
    galleryAssetId: 'borrowed',
    width: 10,
    height: 10,
    createdAt: 1,
    size: 1,
    mimeType: 'image/png',
  });
  for (const id of ['borrowed', 'gallery'])
    f.persisted.get('media_library')!.set(
      id,
      createMediaLibraryEntry({
        id,
        lifecycle: createLibraryLifecycle('temporary', 1),
      })
    );
  await repairTemporaryProjectLifecycles(100);
  expect(f.persisted.get('media_library')!.get('borrowed')).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(f.persisted.get('media_library')!.get('gallery')).toMatchObject({
    lifecycle: { storageClass: 'temporary' },
  });
});

it('repairs used logical sources even when their parent is already permanent', async () => {
  const { persisted } = createProjectStores();
  const video = createVideoProjectEntryWithMediaClip({ id: 'accepted-video' });
  video.lifecycle = createLibraryLifecycle('library', 1);
  const media = createMediaLibraryEntry({
    id: 'origin',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  const unrelated = createMediaLibraryEntry({
    id: 'unused',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  persisted.get('video_projects')!.set(video.id, video);
  persisted.get('media_library')!.set(media.id, media);
  persisted.get('media_library')!.set(unrelated.id, unrelated);
  persisted.get('project_assets')!.set(
    'project-asset-1',
    createProjectAssetEntry({
      id: 'project-asset-1',
      originMediaId: media.id,
    })
  );
  const mirror = createMediaLibraryEntry({
    id: 'project-asset:project-asset-1',
    source: { kind: 'project-asset', projectAssetId: 'project-asset-1' },
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  persisted.get('media_library')!.set(mirror.id, mirror);
  await repairTemporaryProjectLifecycles(100);
  expect(persisted.get('media_library')!.get(mirror.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('media_library')!.get(media.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('media_library')!.get(unrelated.id)).toEqual(unrelated);
  await repairTemporaryProjectLifecycles(200);
  expect(persisted.get('media_library')!.get(media.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
});

it.each(['current', 'history', 'stored-history'] as const)(
  'repairs a late source used by a permanent Scenario in %s',
  async (location) => {
    const { persisted, scenario, indexReads } = createProjectStores();
    const step = createGuideStep('Retained');
    step.blocks = [
      createGuideImageBlock({
        id: 'retained-block',
        assetId: 'child',
        width: 10,
        height: 10,
        source: { kind: 'import', filename: 'original.png' },
      }),
    ];
    const usedProject = { ...scenario.project, createdAt: 0, updatedAt: 1, items: [step] };
    const entry = {
      ...scenario,
      lifecycle: createLibraryLifecycle('library', 1),
      project:
        location === 'current' ? usedProject : { ...scenario.project, createdAt: 0, updatedAt: 2 },
      history: location !== 'current' ? [{ revision: 1, savedAt: 1, project: usedProject }] : [],
    };
    if (location === 'stored-history') {
      const stored = encodeScenarioUnitStorage(entry, []);
      persisted.get('scenario_projects')!.set(scenario.id, stored.head);
      for (const row of stored.rows)
        persisted
          .get('scenario_project_history')!
          .set(JSON.stringify([scenario.id, row.revision]), row);
      for (const unit of stored.units)
        persisted
          .get('scenario_project_units')!
          .set(JSON.stringify([scenario.id, unit.unitId, unit.revision]), unit);
    } else persisted.get('scenario_projects')!.set(scenario.id, entry);
    persisted.get('scenario_assets')!.set('child', {
      id: 'child',
      projectId: scenario.id,
      assetId: 'bytes',
      galleryAssetId: 'origin',
      width: 10,
      height: 10,
      createdAt: 1,
      size: 1,
      mimeType: 'image/png',
    });
    await repairTemporaryProjectLifecycles(80);
    persisted.get('media_library')!.set(
      'origin',
      createMediaLibraryEntry({
        id: 'origin',
        lifecycle: createLibraryLifecycle('temporary', 1),
      })
    );
    await repairTemporaryProjectLifecycles(100);
    if (location === 'stored-history')
      expect(indexReads.mock.calls).toContainEqual([
        'scenario_project_units',
        'projectId',
        IDBKeyRange.only(scenario.id),
      ]);
    expect(persisted.get('media_library')!.get('origin')).toMatchObject({
      savedIndependently: false,
      lifecycle: { storageClass: 'library', savedAt: 100 },
    });
  }
);

it('bounds Scenario recording aliases without children and reaches the final linked alias', async () => {
  const options: Parameters<typeof createProjectStores>[0] = {};
  const f = createProjectStores(options);
  const recording = betaV1Fixture.records.recordings[0]!;
  f.persisted.get('recordings')!.set(recording.id, {
    ...recording,
    lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 20 },
  });
  const step = createGuideStep('Uses final alias');
  step.blocks = [
    createGuideImageBlock({
      id: 'linked-block',
      assetId: 'linked-child',
      width: 10,
      height: 10,
      source: { kind: 'import', filename: 'original.png' },
    }),
  ];
  f.persisted.get('scenario_projects')!.set(f.scenario.id, {
    ...f.scenario,
    lifecycle: createLibraryLifecycle('library', 1),
    project: { ...f.scenario.project, items: [step] },
  });
  for (let index = 0; index < 260; index++) {
    const id = `recording-alias-${String(index).padStart(3, '0')}`;
    f.persisted.get('media_library')!.set(
      id,
      createMediaLibraryEntry({
        id,
        kind: 'recording',
        source: { kind: 'recording', recordingId: recording.id },
        lifecycle: createLibraryLifecycle('library', 1),
      })
    );
  }
  f.persisted.get('scenario_assets')!.set('linked-child', {
    id: 'linked-child',
    projectId: f.scenario.id,
    assetId: 'bytes',
    galleryAssetId: 'recording-alias-259',
    width: 10,
    height: 10,
    createdAt: 1,
    size: 1,
    mimeType: 'image/png',
  });
  const scenarioPages: number[] = [];
  let previous = 0;
  options.afterCommit = (owner, stores) => {
    const probes = f.indexReads.mock.calls.filter(
      ([store, field, key]) =>
        store === 'scenario_assets' &&
        field === ROW_REFERENCE_INDEX &&
        typeof key === 'string' &&
        key.startsWith('media:recording-alias-')
    ).length;
    if (owner === 'recordings' && stores.includes('scenario_projects'))
      scenarioPages.push(probes - previous);
    previous = probes;
  };
  await repairTemporaryProjectLifecycles(100);
  expect(scenarioPages).toHaveLength(3);
  expect(Math.max(...scenarioPages)).toBeLessThanOrEqual(129);
  expect(f.persisted.get('recordings')!.get(recording.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100, trashedAt: 20 },
  });
});

it('promotes stored review auxiliary origins without promoting an unrelated draft', async () => {
  const { persisted, indexReads } = createProjectStores();
  const advanced = createQuickEditAdvancedState();
  advanced.audio.music.push({
    id: 'music',
    assetId: 'project-asset:audio',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  });
  const workspace = parseVideoWorkspace({
    aggregateId: 'root',
    formatVersion: 1,
    sourceAssetId: 'root-bytes',
    source: { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' },
    revision: 1,
    cursor: 0,
    history: [],
    advanced,
    createdAt: 1,
    updatedAt: 1,
  });
  if (!workspace) throw new Error('Invalid review fixture');
  persisted.get('video_workspaces')!.set('root', workspaceStorageHead(workspace, []));
  for (const row of workspaceStorageRows(workspace))
    persisted.get('video_workspace_history')!.set(JSON.stringify(['root', row.ordinal]), row);
  for (const id of ['origin', 'unrelated'])
    persisted
      .get('media_library')!
      .set(id, createMediaLibraryEntry({ id, lifecycle: createLibraryLifecycle('temporary', 1) }));
  persisted
    .get('project_assets')!
    .set('audio', createProjectAssetEntry({ id: 'audio', originMediaId: 'origin' }));
  await repairTemporaryProjectLifecycles(100);
  expect(indexReads.mock.calls).toContainEqual(['video_workspace_history', 'aggregateId', 'root']);
  expect(persisted.get('media_library')!.get('origin')).toMatchObject({
    lifecycle: { storageClass: 'library' },
  });
  expect(persisted.get('media_library')!.get('unrelated')).toMatchObject({
    lifecycle: { storageClass: 'temporary' },
  });
});

function putModernReview(
  persisted: ReturnType<typeof createProjectStores>['persisted'],
  id: string,
  options: { mediaId?: string; music?: boolean; unadmittedHistory?: boolean } = {}
) {
  const advanced = createQuickEditAdvancedState();
  if (options.music)
    advanced.audio.music.push({
      id: 'music',
      assetId: 'project-asset:audio',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    });
  const workspace = parseVideoWorkspace({
    aggregateId: id,
    ...(options.mediaId ? { sourceMediaId: options.mediaId } : {}),
    formatVersion: 3,
    project: { name: 'Quick Edit', lifecycle: createLibraryLifecycle('library', 1) },
    sourceAssetId: 'root-bytes',
    source: { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' },
    revision: 1,
    cursor: 0,
    history: [],
    advanced,
    createdAt: 1,
    updatedAt: 1,
  });
  if (!workspace) throw new Error('Invalid modern review fixture');
  const head = workspaceStorageHead(workspace, []);
  const rows = workspaceStorageRows(workspace);
  persisted
    .get('video_workspaces')!
    .set(
      id,
      options.unadmittedHistory ? { ...head, [ROW_REFERENCE_FIELD]: ['media:' + id] } : head
    );
  for (const row of rows)
    persisted
      .get('video_workspace_history')!
      .set(
        JSON.stringify([id, row.ordinal]),
        options.unadmittedHistory ? { ...row, [ROW_REFERENCE_FIELD]: ['unknown:history'] } : row
      );
}

it.each(['private origin', 'mirror', 'unadmitted history'] as const)(
  'selects a late Quick Edit source through %s',
  async (kind) => {
    const f = createProjectStores();
    const id = kind === 'mirror' ? 'project-asset:audio' : 'late-origin';
    putModernReview(f.persisted, 'retained-review', {
      music: true,
      unadmittedHistory: kind === 'unadmitted history',
    });
    await repairTemporaryProjectLifecycles(100);
    f.persisted.get('project_assets')!.set(
      'audio',
      createProjectAssetEntry({
        id: 'audio',
        ...(kind === 'mirror' ? {} : { originMediaId: id }),
      })
    );
    f.persisted.get('media_library')!.set(
      id,
      createMediaLibraryEntry({
        id,
        ...(kind === 'mirror'
          ? { source: { kind: 'project-asset', projectAssetId: 'audio' } }
          : {}),
        lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 20 },
      })
    );
    await repairTemporaryProjectLifecycles(200);
    expect(f.persisted.get('media_library')!.get(id)).toMatchObject({
      savedIndependently: false,
      lifecycle: { storageClass: 'library', trashedAt: 20 },
    });
    expect(f.reads.mock.calls.some(([name]) => name === 'video_workspaces')).toBe(false);
  }
);

it('repairs a temporary recording through a permanent Quick Edit source alias', async () => {
  const f = createProjectStores();
  const recording = betaV1Fixture.records.recordings[0]!;
  const id = 'saved-recording-alias';
  putModernReview(f.persisted, 'retained-review', { mediaId: id });
  f.persisted.get('media_library')!.set(
    id,
    createMediaLibraryEntry({
      id,
      kind: 'recording',
      source: { kind: 'recording', recordingId: recording.id },
      lifecycle: createLibraryLifecycle('library', 1),
    })
  );
  await repairTemporaryProjectLifecycles(100);
  f.persisted.get('recordings')!.set(recording.id, {
    ...recording,
    lifecycle: { ...createLibraryLifecycle('temporary', 1), trashedAt: 20 },
  });
  await repairTemporaryProjectLifecycles(200);
  expect(f.persisted.get('recordings')!.get(recording.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 200, trashedAt: 20 },
  });
});

it.each(['a-review', 'z-review'])(
  'keeps Quick Edit source visibility in workspace order when the auxiliary consumer is %s',
  async (auxiliaryId) => {
    const f = createProjectStores();
    const id = 'implicit-primary';
    putModernReview(f.persisted, id);
    putModernReview(f.persisted, auxiliaryId, { music: true });
    f.persisted
      .get('project_assets')!
      .set('audio', createProjectAssetEntry({ id: 'audio', originMediaId: id }));
    f.persisted
      .get('media_library')!
      .set(id, createMediaLibraryEntry({ id, lifecycle: createLibraryLifecycle('temporary', 1) }));
    await repairTemporaryProjectLifecycles(100);
    const media = f.persisted.get('media_library')!.get(id);
    expect(media).toMatchObject({ lifecycle: { storageClass: 'library' } });
    if (auxiliaryId === 'a-review') expect(media).toHaveProperty('savedIndependently', false);
    else expect(media).not.toHaveProperty('savedIndependently');
  }
);

it.each(['removed', 'recreated'] as const)(
  'rechecks a Quick Edit workspace %s after source discovery',
  async (kind) => {
    const options: Parameters<typeof createProjectStores>[0] = {};
    const f = createProjectStores(options);
    putModernReview(f.persisted, 'selected', { mediaId: 'old-origin' });
    for (const id of ['old-origin', 'recreated-origin'])
      f.persisted
        .get('media_library')!
        .set(
          id,
          createMediaLibraryEntry({ id, lifecycle: createLibraryLifecycle('temporary', 1) })
        );
    options.afterCommit = (root, stores) => {
      if (root !== 'media_library' || !stores.includes('video_workspaces')) return;
      delete options.afterCommit;
      f.persisted.get('video_workspaces')!.delete('selected');
      f.persisted.get('video_workspace_history')!.delete(JSON.stringify(['selected', 0]));
      if (kind === 'recreated')
        putModernReview(f.persisted, 'selected', { mediaId: 'recreated-origin' });
    };
    await repairTemporaryProjectLifecycles(100);
    expect(f.persisted.get('media_library')!.get('old-origin')).toMatchObject({
      lifecycle: { storageClass: 'temporary' },
    });
    expect(f.persisted.get('media_library')!.get('recreated-origin')).toMatchObject({
      lifecycle: { storageClass: kind === 'recreated' ? 'library' : 'temporary' },
    });
  }
);

it('keeps the committed Quick Edit page and retries a refused second page', async () => {
  const refusedId = 'legacy-128';
  const options: Parameters<typeof createProjectStores>[0] = { failReviewPutId: refusedId };
  const f = createProjectStores(options);
  const media = betaV1Fixture.records.media_library[0]!;
  const heads = f.persisted.get('video_workspaces')!;
  for (let index = 0; index < 129; index++) {
    const id = `legacy-${String(index).padStart(3, '0')}`;
    heads.set(id, {
      aggregateId: id,
      formatVersion: 1,
      sourceAssetId: 'original',
      source: { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    });
    f.persisted.get('media_library')!.set(id, {
      ...media,
      id,
      lifecycle: createLibraryLifecycle('library', 1),
    });
  }

  const refused = heads.get(refusedId);
  await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('review write failed');
  expect(
    f.indexReads.mock.calls.filter(
      ([store, index, key]) =>
        store === 'video_workspaces' && index === REVIEW_WORKSPACE_FORMAT_INDEX && key === 1
    )
  ).toHaveLength(2);
  const committed = f.persisted.get('video_workspaces')!;
  expect(committed.get(refusedId)).toEqual(refused);
  const history = f.persisted.get('video_workspace_history')!;
  expect(history.size).toBe(128);
  expect(history.has(JSON.stringify([refusedId, 0]))).toBe(false);
  const prefix = [...committed.entries()].filter(([id]) => id !== refusedId);
  expect(prefix).toHaveLength(128);
  for (const [, head] of prefix) expect(head).toMatchObject({ formatVersion: 4, revision: 2 });
  expect(f.abort).toHaveBeenCalledOnce();

  delete options.failReviewPutId;
  expect(await repairTemporaryProjectLifecycles(200)).toBe(1);
  const retried = f.persisted.get('video_workspaces')!;
  expect(retried.get(refusedId)).toMatchObject({ formatVersion: 4, revision: 2, updatedAt: 200 });
  expect(f.persisted.get('video_workspace_history')!.has(JSON.stringify([refusedId, 0]))).toBe(
    true
  );
  for (const [id, head] of prefix) expect(retried.get(id)).toEqual(head);
});

it.each(['image', 'review', 'review-permanent', 'review-missing', 'review-failure'] as const)(
  'repairs the primary Library root of a saved legacy %s project',
  async (kind) => {
    const options = { failReviewPut: kind === 'review-failure' };
    const { persisted } = createProjectStores(options);
    const recording = betaV1Fixture.records.recordings[0]!;
    const media =
      kind === 'image'
        ? createMediaLibraryEntry({
            id: 'legacy-image',
            lifecycle: createLibraryLifecycle('temporary', 1),
          })
        : {
            ...betaV1Fixture.records.media_library[0]!,
            lifecycle: createLibraryLifecycle(
              kind === 'review-permanent' ? 'library' : 'temporary',
              1
            ),
          };
    persisted.get('media_library')!.set(media.id, media);
    let workspace: unknown;
    if (kind === 'image') {
      workspace = {
        aggregateId: media.id,
        createdAt: 1,
        updatedAt: 1,
        revision: 1,
        sourceTitle: null,
        sourceUrl: null,
        document: createPersistedEditorDocumentFixture(createEditorDocumentFixture()),
      };
      persisted.set('image_workspaces', new Map([[media.id, workspace]]));
    } else {
      persisted.get('recordings')!.set(recording.id, {
        ...recording,
        lifecycle: createLibraryLifecycle(kind === 'review-permanent' ? 'library' : 'temporary', 1),
      });
      workspace = {
        aggregateId: media.id,
        formatVersion: 1,
        sourceAssetId: recording.assetId,
        source: {
          duration: media.duration ?? 1,
          width: media.width ?? 640,
          height: media.height ?? 360,
          size: media.size,
          mimeType: media.mimeType,
        },
        revision: 1,
        cursor: 0,
        history: [],
        advanced: createQuickEditAdvancedState(),
        createdAt: 1,
        updatedAt: 1,
      };
      persisted.set('video_workspaces', new Map([[media.id, workspace]]));
    }
    const before = structuredClone(workspace);
    if (kind === 'review-missing') {
      persisted.get('media_library')!.delete(media.id);
      await repairTemporaryProjectLifecycles(100);
      expect(persisted.get('media_library')!.has(media.id)).toBe(false);
      expect(persisted.get('video_workspaces')!.get(media.id)).toEqual(before);
      return;
    }
    if (kind === 'review-failure') {
      const allBefore = structuredClone(persisted);
      await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('review write failed');
      for (const store of [
        'video_workspaces',
        'video_workspace_history',
        'media_library',
        'recordings',
      ])
        expect(persisted.get(store)).toEqual(allBefore.get(store));
      options.failReviewPut = false;
    }
    await repairTemporaryProjectLifecycles(100);
    expect(persisted.get('media_library')!.get(media.id)).toMatchObject({
      lifecycle: { storageClass: 'library' },
    });
    if (kind === 'image') expect(persisted.get('image_workspaces')!.get(media.id)).toEqual(before);
    else {
      if (!isRecord(before)) throw new Error('Missing fixture workspace');
      const repaired = materializeWorkspaceStorage(
        persisted.get('video_workspaces')!.get(media.id),
        [...persisted.get('video_workspace_history')!.values()]
      );
      expect(repaired).toEqual(
        expect.objectContaining({
          ...before,
          formatVersion: 3,
          revision: 2,
          updatedAt: 100,
          project: {
            name: media.filename,
            lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
          },
        })
      );
      const after = structuredClone(persisted);
      expect(await repairTemporaryProjectLifecycles(200)).toBe(0);
      expect(persisted).toEqual(after);
    }
  }
);

function addMontagePages(f: ReturnType<typeof createProjectStores>, count: number) {
  for (let index = 0; index < count; index++) {
    const id = `paged-${String(index).padStart(4, '0')}`;
    f.persisted.get('video_projects')!.set(id, {
      ...f.video,
      id,
      project: { ...f.video.project, id },
    });
  }
}

it('preserves the first page after a later read failure and retries the remaining repair', async () => {
  const options = { failVideoReadAt: 2 };
  const f = createProjectStores(options);
  addMontagePages(f, 512);
  await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('Page read failed');
  expect(f.abort).toHaveBeenCalledOnce();
  expect(f.persisted.get('video_projects')!.get('paged-0127')).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(f.persisted.get('video_projects')!.get('paged-0128')).toMatchObject({
    lifecycle: { storageClass: 'temporary' },
  });
  options.failVideoReadAt = 0;
  f.reads.mockClear();
  await expect(repairTemporaryProjectLifecycles(200)).resolves.toBe(386);
  expect(f.persisted.get('video_projects')!.get('paged-0127')).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(f.persisted.get('video_projects')!.get('paged-0128')).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 200 },
  });
  expect(f.reads.mock.calls.filter(([name]) => name === 'video_projects')).toEqual(
    Array.from({ length: 4 }, () => ['video_projects', 128])
  );
});

it('rolls back project and recording changes when the same page mirror write fails', async () => {
  const options = { failRecordingMirrorPut: true };
  const f = createProjectStores(options);
  const recording = {
    id: 'linked-recording',
    assetId: 'recording-object',
    filename: 'linked.webm',
    mimeType: 'video/webm',
    size: 20,
    createdAt: 10,
    lifecycle: createLibraryLifecycle('temporary', 10),
  };
  const mirror = createMediaLibraryEntry({
    id: 'recording:' + recording.id,
    source: { kind: 'recording', recordingId: recording.id },
    kind: 'recording',
    lifecycle: recording.lifecycle,
  });
  const linked = createVideoProjectEntry(
    { id: f.video.id, baseRecordingId: recording.id },
    { lifecycle: f.video.lifecycle }
  );
  f.persisted.get('video_projects')!.set(linked.id, linked);
  f.persisted.get('recordings')!.set(recording.id, recording);
  f.persisted.get('media_library')!.set(mirror.id, mirror);
  const before = structuredClone(f.persisted);
  await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow(
    'recording mirror write failed'
  );
  expect(f.abort).toHaveBeenCalledOnce();
  expect(f.persisted).toEqual(before);
  options.failRecordingMirrorPut = false;
  await expect(repairTemporaryProjectLifecycles(100)).resolves.toBe(2);
  expect(f.persisted.get('recordings')?.get(recording.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(f.persisted.get('media_library')?.get(mirror.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
});

it('reads the recreated identity and its Trash state after an overlapping writer between pages', async () => {
  const options: Parameters<typeof createProjectStores>[0] = {};
  const f = createProjectStores(options);
  addMontagePages(f, 128);
  const replacement = createVideoProjectEntry(
    { id: f.video.id, name: 'New incarnation', baseRecordingId: 'replacement-recording' },
    { lifecycle: { ...createLibraryLifecycle('temporary', 30), trashedAt: 40 } }
  );
  const recording = {
    id: 'replacement-recording',
    assetId: 'new-object',
    filename: 'new.webm',
    mimeType: 'video/webm',
    size: 20,
    createdAt: 30,
    lifecycle: createLibraryLifecycle('temporary', 30),
  };
  options.afterCommit = () => {
    delete options.afterCommit;
    const store = f.persisted.get('video_projects')!;
    store.delete(f.video.id);
    store.set(replacement.id, replacement);
    f.persisted.get('recordings')!.set(recording.id, recording);
  };
  await repairTemporaryProjectLifecycles(100);
  expect(f.persisted.get('video_projects')!.get(f.video.id)).toMatchObject({
    project: replacement.project,
    lifecycle: { storageClass: 'library', savedAt: 100, trashedAt: 40 },
  });
  expect(f.persisted.get('recordings')!.get(recording.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
});

it('stops an aborted pass at the committed page boundary', async () => {
  const controller = new AbortController();
  const f = createProjectStores({ afterCommit: () => controller.abort() });
  addMontagePages(f, 128);
  await expect(repairTemporaryProjectLifecycles(100, controller.signal)).resolves.toBe(128);
  expect(f.reads.mock.calls).toEqual([['video_projects', 128]]);
  expect(f.persisted.get('video_projects')!.get(f.video.id)).toEqual(f.video);
});
