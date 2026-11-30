import { beforeEach, expect, it, vi } from 'vitest';
import { createReviewWorkspaceStoreFixture } from '../review-workspaces/store.test-support';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import {
  createMediaLibraryEntry,
  createVideoProjectEntryWithMediaClip,
} from '../projects/index.test-support';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { videoEntryIsUnrelated } from '../media-library/dependencies';
import { MediaAssetDeletionBlockedError } from '../media-library/deletion-errors';
import { rowReferenceKey } from '../infrastructure/indexed-db/row-index-contract';
import type { MediaLibraryEntry } from '../media-library/contracts';
import type { VideoProjectAssetSource } from '../../../features/video/project/types';
import { createLibraryLifecycle } from './contracts';
import { DEFAULT_LOCAL_STORAGE_POLICY } from './policy';
import { cleanupDrafts } from './cleanup';

const mocks = vi.hoisted(() => ({
  media: vi.fn(),
  projects: vi.fn(),
  mutate: vi.fn(),
  pages: vi.fn(),
  recoverSnapshot: vi.fn(),
  log: vi.fn(),
}));
vi.mock('../assets/recovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../assets/recovery')>()),
  recoverStandaloneAssetPublicationGroups: vi.fn().mockResolvedValue(0),
}));

vi.mock('./draft-candidates', async (original) => ({
  ...(await original<typeof import('./draft-candidates')>()),
  readDraftCandidatePages: mocks.pages,
}));
vi.mock('../projects', async (original) => ({
  ...(await original<typeof import('../projects')>()),
  listVideoProjectEntries: mocks.projects,
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.mutate,
}));
vi.mock('./project-retention', () => ({ repairTemporaryProjectLifecycles: async () => {} }));
vi.mock('../media-library/delete-cascade.recovery', () => ({
  recoverMediaSourcePublications: mocks.recoverSnapshot,
}));
vi.mock('./maintenance-log', () => ({ createMaintenanceLog: () => ({ append: mocks.log }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mutate.mockReset();
  mocks.recoverSnapshot.mockReset().mockResolvedValue(undefined);
  mocks.projects.mockResolvedValue([]);
  mocks.pages.mockImplementation(async function* () {
    yield await mocks.media();
  });
});

const now = 40 * 24 * 60 * 60 * 1000;
const args = { now, policy: DEFAULT_LOCAL_STORAGE_POLICY };

function fixture(count: number, failure: (storeName?: string) => boolean = () => false) {
  const owner = createReviewWorkspaceStoreFixture(failure);
  for (const rows of owner.rows.values()) rows.clear();
  const media = Array.from({ length: count }, (_, index) =>
    createMediaLibraryEntry({
      id: `root-${index}`,
      workspaceRevision: 0,
      imageContentState: 'original',
      source: { kind: 'screenshot' },
      lifecycle: createLibraryLifecycle('temporary', 1),
    })
  );
  for (const row of media) owner.rows.get('media_library')!.set(row.id, row);
  const reads = vi.fn();
  const indexReads = vi.fn();
  const transaction = owner.database.transaction.bind(owner.database);
  const transactions = vi
    .spyOn(owner.database, 'transaction')
    .mockImplementation((stores, mode) => {
      const tx = transaction(stores, mode);
      const objectStore = tx.objectStore.bind(tx);
      vi.spyOn(tx, 'objectStore').mockImplementation((name) => {
        const store = objectStore(name);
        const index = store.index.bind(store);
        store.index = (indexName) => {
          const selected = index(indexName);
          const getAllIndexed = selected.getAll.bind(selected);
          return {
            ...selected,
            getAll: (query) => {
              indexReads(name, indexName, query);
              return getAllIndexed(query);
            },
          };
        };
        const getAll = store.getAll;
        store.getAll = async (query, count) => {
          reads(name, count);
          return getAll(query, count);
        };
        return store;
      });
      return tx;
    });
  mocks.media.mockResolvedValue(media);
  mocks.mutate.mockImplementation(async (operation) => operation(owner.database));
  return { ...owner, media, reads, indexReads, transactions };
}

it('checks unknown references and materializes the same review only once per expiry transaction', async () => {
  const f = fixture(129);
  f.rows.get('video_workspaces')!.set('uncertain', {
    aggregateId: 'uncertain',
    formatVersion: 999,
  });
  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 0, retainedCount: 129 });
  expect(mocks.log.mock.calls).toEqual([
    [{ operation: 'drafts', code: 'invalid', counts: { retained: 64 } }],
    [{ operation: 'drafts', code: 'invalid', counts: { retained: 64 } }],
    [{ operation: 'drafts', code: 'invalid', counts: { retained: 1 } }],
  ]);
  const calls = f.indexReads.mock.calls;
  expect(
    calls.filter(
      ([store, , key]) => store === 'video_workspace_history' && key === 'unknown:history'
    )
  ).toHaveLength(3);
  expect(
    calls.filter(
      ([store, index, key]) =>
        store === 'video_workspace_history' && index === 'aggregateId' && key === 'uncertain'
    )
  ).toHaveLength(3);
});

it('expires an unrelated draft while keeping the primary and possible auxiliary of an unreadable review', async () => {
  const f = fixture(3);
  const [primary, unrelated, auxiliary] = f.media;
  auxiliary!.source = { kind: 'project-asset', projectAssetId: 'private-audio' };
  f.rows.get('video_workspaces')!.set('different-workspace', {
    aggregateId: 'different-workspace',
    sourceMediaId: primary!.id,
    sourceAssetId: 'source-asset',
    formatVersion: 5,
    historyLength: 1,
    historyStart: 0,
  });

  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 1,
    movedIds: [unrelated!.id],
    retainedCount: 2,
  });
  const stored = f.rows.get('media_library')!;
  expect(stored.get(primary!.id)).toEqual(primary);
  expect(stored.get(auxiliary!.id)).toEqual(auxiliary);
  expect(stored.get(unrelated!.id)).toMatchObject({ lifecycle: { trashedAt: now } });
  expect(f.rows.get('asset_operations')!.size).toBe(0);
});

it('keeps a draft on opaque review evidence and reevaluates it after the primary is recovered', async () => {
  const f = fixture(1);
  const workspace = {
    aggregateId: 'different-workspace',
    formatVersion: 5,
    historyLength: 1,
    historyStart: 0,
  };
  f.rows.get('video_workspaces')!.set(workspace.aggregateId, { ...workspace, sourceMediaId: null });
  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 0, retainedCount: 1 });

  f.rows.get('video_workspaces')!.set(workspace.aggregateId, {
    ...workspace,
    sourceMediaId: 'known-other-source',
  });
  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 1, retainedCount: 0 });
  expect(f.rows.get('media_library')!.get(f.media[0]!.id)).toMatchObject({
    lifecycle: { trashedAt: now },
  });
});

it.each([true, false])(
  'preserves image sources in a mixed damaged workspace graph (binding known: %s)',
  async (knownBinding) => {
    const f = fixture(2);
    const [linked, unrelated] = f.media;
    f.rows.get('image_workspaces')!.set('separate-image-project', {
      aggregateId: 'separate-image-project',
      sourceMediaId: knownBinding ? linked!.id : null,
      filename: 17,
    });
    f.rows.get('video_workspaces')!.set('different-workspace', {
      aggregateId: 'different-workspace',
      sourceMediaId: 'known-other-source',
      formatVersion: 5,
      historyLength: 1,
      historyStart: 0,
    });

    await expect(cleanupDrafts(args)).resolves.toEqual({
      movedCount: knownBinding ? 1 : 0,
      movedIds: knownBinding ? [unrelated!.id] : [],
      retainedCount: knownBinding ? 1 : 2,
    });
    expect(f.rows.get('media_library')!.get(linked!.id)).toEqual(linked);
    expect(
      f.indexReads.mock.calls.filter(
        ([store, , key]) => store === 'image_workspaces' && key === 'unknown:media'
      )
    ).toHaveLength(1);
  }
);

it('allows an expired recording to move while an unresolved Image source retains screenshots', async () => {
  const f = fixture(2);
  const screenshot = f.media[0]!;
  const recording = {
    ...betaV1Fixture.records.recordings[0]!,
    lifecycle: createLibraryLifecycle('temporary', 1),
  };
  const recordingMedia = {
    ...betaV1Fixture.records.media_library[0]!,
    lifecycle: createLibraryLifecycle('temporary', 1),
  };
  f.rows.get('media_library')!.delete(f.media[1]!.id);
  f.rows.get('media_library')!.set(recordingMedia.id, recordingMedia);
  f.rows.get('recordings')!.set(recording.id, recording);
  f.rows.get('image_workspaces')!.set('separate-image-project', {
    aggregateId: 'separate-image-project',
    sourceMediaId: null,
  });
  mocks.media.mockResolvedValue([screenshot, recordingMedia]);

  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 1,
    movedIds: [recordingMedia.id],
    retainedCount: 1,
  });
  expect(f.rows.get('media_library')!.get(screenshot.id)).toEqual(screenshot);
  expect(f.rows.get('recordings')!.get(recording.id)).toEqual(recording);
  expect(f.rows.get('asset_operations')!.size).toBe(0);
});

it('admits bounded groups of expired roots without global dependency reads', async () => {
  const f = fixture(129);
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 129,
    movedIds: f.media.map((row) => row.id),
    retainedCount: 0,
  });
  expect(f.transactions).toHaveBeenCalledTimes(3);
  expect(mocks.projects).not.toHaveBeenCalled();
  for (const store of [
    'image_workspaces',
    'project_assets',
    'scenario_assets',
    'video_projects',
    'video_workspaces',
    'video_workspace_history',
  ]) {
    expect(f.reads.mock.calls.filter(([name]) => name === store)).toHaveLength(0);
  }
  expect(f.rows.get('asset_operations')!.size).toBe(0);
  for (const row of f.media)
    expect(f.rows.get('media_library')!.get(row.id)).toEqual({
      ...row,
      lifecycle: { ...row.lifecycle, trashedAt: now },
    });
});

function addReference(f: ReturnType<typeof fixture>, mediaId: string) {
  const video = createVideoProjectEntryWithMediaClip();
  video.project.assets[0]!.source = { kind: 'library-asset', mediaId };
  f.rows.get('video_projects')!.set(video.id, { ...video, usageReferenceKeys: ['indexed:v2'] });
}

it('retains a dependency committed after discovery without trusting an incomplete advisory index', async () => {
  const f = fixture(3);
  mocks.mutate.mockImplementation(async (operation) => {
    addReference(f, f.media[1]!.id);
    return operation(f.database);
  });
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 2,
    movedIds: [f.media[0]!.id, f.media[2]!.id],
    retainedCount: 1,
  });
  expect(f.rows.get('media_library')!.get(f.media[1]!.id)).toEqual(f.media[1]);
});

it('rereads dependency evidence when the next batch starts', async () => {
  const f = fixture(66);
  let admissions = 0;
  mocks.mutate.mockImplementation(async (operation) => {
    if (++admissions === 2) addReference(f, f.media[64]!.id);
    return operation(f.database);
  });
  const result = await cleanupDrafts(args);
  expect(result.movedIds).toEqual(f.media.filter((_, index) => index !== 64).map((row) => row.id));
  expect(result.retainedCount).toBe(1);
  expect(f.rows.get('media_library')!.get(f.media[64]!.id)).toEqual(f.media[64]);
});

it('does not scan references or overwrite a permanent recreation of the candidate identity', async () => {
  const f = fixture(1);
  const replacement = {
    ...f.media[0]!,
    filename: 'replacement.png',
    lifecycle: createLibraryLifecycle('library', now),
  };
  mocks.mutate.mockImplementation(async (operation) => {
    f.rows.get('media_library')!.delete(replacement.id);
    f.rows.get('media_library')!.set(replacement.id, replacement);
    return operation(f.database);
  });
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 0,
    movedIds: [],
    retainedCount: 0,
  });
  expect(f.reads).not.toHaveBeenCalled();
  expect(f.rows.get('media_library')!.get(replacement.id)).toEqual(replacement);
});

it('does not reuse a discovery deadline after recreation in the other retention group', async () => {
  const f = fixture(1);
  f.media[0]!.source = { kind: 'recording', recordingId: 'previous-recording' };
  const replacement = {
    ...f.media[0]!,
    source: { kind: 'screenshot' },
    lifecycle: createLibraryLifecycle('temporary', now - 8 * 24 * 60 * 60 * 1000),
  };
  mocks.mutate.mockImplementation(async (operation) => {
    f.rows.get('media_library')!.set(replacement.id, replacement);
    return operation(f.database);
  });
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 0,
    movedIds: [],
    retainedCount: 0,
  });
  expect(f.indexReads).not.toHaveBeenCalled();
  expect(f.rows.get('media_library')!.get(replacement.id)).toEqual(replacement);
});

it('does not start a mutation when candidate selection is empty', async () => {
  fixture(0);
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 0,
    movedIds: [],
    retainedCount: 0,
  });
  expect(mocks.projects).not.toHaveBeenCalled();
});

it('preserves a selected draft restored before the manual batch writes it', async () => {
  const f = fixture(2);
  const restored = {
    ...f.media[0]!,
    lifecycle: createLibraryLifecycle('temporary', now),
  };
  mocks.mutate.mockImplementation(async (operation) => {
    f.rows.get('media_library')!.set(restored.id, restored);
    return operation(f.database);
  });
  await expect(cleanupDrafts({ ...args, includeUnexpired: true })).resolves.toEqual({
    movedCount: 1,
    movedIds: [f.media[1]!.id],
    retainedCount: 0,
  });
  expect(f.rows.get('media_library')!.get(restored.id)).toEqual(restored);
});

it('preserves the first committed batch when the next candidate page fails and retries the rest', async () => {
  const f = fixture(65);
  const first = f.media.slice(0, 64);
  const remaining = f.media.slice(64);
  const failure = new Error('Candidate index unavailable');
  mocks.pages.mockImplementationOnce(async function* () {
    yield first;
    throw failure;
  });
  await expect(cleanupDrafts(args)).rejects.toMatchObject({
    result: { movedCount: 64, movedIds: first.map(({ id }) => id), retainedCount: 0 },
    cause: failure,
  });
  expect(mocks.mutate).toHaveBeenCalledOnce();
  expect(f.rows.get('media_library')!.get(first[0]!.id)).toMatchObject({
    lifecycle: { trashedAt: now },
  });
  expect(f.rows.get('media_library')!.get(remaining[0]!.id)).toEqual(remaining[0]);

  mocks.media.mockResolvedValue(remaining);
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 1,
    movedIds: [remaining[0]!.id],
    retainedCount: 0,
  });
});

it('does not publish outcomes from before an erasure between candidate pages', async () => {
  const f = fixture(65);
  mocks.pages.mockImplementationOnce(async function* () {
    yield f.media.slice(0, 64);
    expect(mocks.log).toHaveBeenCalledWith({
      operation: 'drafts',
      code: 'moved-to-trash',
      counts: { moved: 64, retained: 0 },
    });
    for (const rows of f.rows.values()) rows.clear();
    mocks.log.mockClear();
    yield f.media.slice(64);
  });

  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 64 });
  expect(mocks.log).not.toHaveBeenCalled();
});

it('rolls back every staged move in the failed batch before an explicit retry', async () => {
  let writes = 0;
  let fail = true;
  const f = fixture(3, (store) => store === 'media_library' && ++writes === 2 && fail);
  await expect(cleanupDrafts(args)).rejects.toMatchObject({
    result: { movedCount: 0, movedIds: [], retainedCount: 0 },
    cause: { name: 'QuotaExceededError' },
  });
  expect([...f.rows.get('media_library')!.values()]).toEqual(f.media);
  fail = false;
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 3,
    movedIds: f.media.map((row) => row.id),
    retainedCount: 0,
  });
});

it('does not start a queued batch after cancellation and preserves the previous commit', async () => {
  const controller = new AbortController();
  const f = fixture(66);
  let admissions = 0;
  mocks.mutate.mockImplementation(async (operation) => {
    if (++admissions === 2) controller.abort();
    return operation(f.database);
  });
  await expect(cleanupDrafts({ ...args, signal: controller.signal })).resolves.toEqual({
    movedCount: 64,
    movedIds: f.media.slice(0, 64).map((row) => row.id),
    retainedCount: 0,
  });
  expect(f.transactions).toHaveBeenCalledTimes(1);
  expect(f.rows.get('media_library')!.get(f.media[64]!.id)).toEqual(f.media[64]);
});

it('retires only invalid Montage roots and moves unrelated expired drafts', async () => {
  const f = fixture(3);
  const projects = f.rows.get('video_projects')!;
  const legacy = createVideoProjectEntryWithMediaClip();
  const invalid = {
    ...legacy,
    id: 'invalid-montage',
    project: { ...legacy.project, id: 'invalid-montage', templateInstances: [] },
  };
  const valid = createVideoProjectEntryWithMediaClip({ id: 'valid-montage' });
  valid.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.media[1]!.id };
  projects.set(invalid.id, invalid);
  projects.set(valid.id, valid);

  await expect(cleanupDrafts(args)).resolves.toMatchObject({
    movedCount: 2,
    movedIds: [f.media[0]!.id, f.media[2]!.id],
    retainedCount: 1,
  });
  expect(f.rows.get('video_projects')!.get(invalid.id)).toEqual({
    ...invalid,
    __sniptaleRetiredVideoProjectV1: true,
  });
  expect(f.rows.get('video_projects')!.get(valid.id)).toEqual(valid);
  expect(f.rows.get('asset_operations')!.size).toBe(0);

  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 0, retainedCount: 1 });
  expect(f.rows.get('video_projects')!.get(invalid.id)).toEqual({
    ...invalid,
    __sniptaleRetiredVideoProjectV1: true,
  });
});

it('rolls back retirement on a failed expiry write and reevaluates a recreated project', async () => {
  const writes: (string | undefined)[] = [];
  const f = fixture(2, (store) => {
    writes.push(store);
    return writes.length === 3 && store === 'media_library';
  });
  const current = createVideoProjectEntryWithMediaClip({ id: 'recreated-montage' });
  const invalid = { ...current, project: { ...current.project, templateInstances: [] } };
  f.rows.get('video_projects')!.set(current.id, invalid);
  await expect(cleanupDrafts(args)).rejects.toMatchObject({ name: 'DraftCleanupError' });
  expect(writes).toEqual(['media_library', 'video_projects', 'media_library']);
  expect(f.rows.get('video_projects')!.get(current.id)).toEqual(invalid);
  for (const row of f.media) expect(f.rows.get('media_library')!.get(row.id)).toEqual(row);

  current.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.media[0]!.id };
  f.rows.get('video_projects')!.set(current.id, current);
  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 1, retainedCount: 1 });
  expect(f.rows.get('video_projects')!.get(current.id)).toEqual(current);
});

it('keeps a current Montage openable when only its history is invalid', async () => {
  const f = fixture(1);
  const project = createVideoProjectEntryWithMediaClip({ id: 'damaged-history' });
  const row = { ...project, history: { version: 99 } };
  f.rows.get('video_projects')!.set(project.id, row);

  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 0, retainedCount: 1 });
  expect(f.rows.get('video_projects')!.get(project.id)).toEqual(row);
});

it('does not retire a project when cancellation stops the triggering draft move', async () => {
  const f = fixture(1);
  const controller = new AbortController();
  const valid = createVideoProjectEntryWithMediaClip({ id: 'cancelled-retirement' });
  const row = { ...valid, project: { ...valid.project, templateInstances: [] } };
  f.rows.get('video_projects')!.set(valid.id, row);
  f.indexReads.mockImplementation((store, _index, key) => {
    if (store === 'video_projects' && key === 'unknown:media') controller.abort();
  });

  await expect(cleanupDrafts({ ...args, signal: controller.signal })).resolves.toMatchObject({
    movedCount: 0,
    retainedCount: 0,
  });
  expect(f.rows.get('video_projects')!.get(valid.id)).toEqual(row);
});

it.each(['video_projects', 'scenario_assets', 'video_workspaces', 'video_workspace_history'])(
  'retains the complete batch when %s contains ambiguous evidence',
  async (store) => {
    const f = fixture(3);
    f.rows.get(store)!.set('unknown', {
      id: 'unknown',
      aggregateId: 'unknown',
      formatVersion: 999,
      project: { version: 999 },
      usageReferenceKeys: ['indexed:v2'],
    });
    await expect(cleanupDrafts(args)).resolves.toEqual({
      movedCount: 0,
      movedIds: [],
      retainedCount: 3,
    });
    expect([...f.rows.get('media_library')!.values()]).toEqual(f.media);
    expect(mocks.log).toHaveBeenCalledWith({
      operation: 'drafts',
      code: 'invalid',
      counts: { retained: 3 },
    });
  }
);

it.each([
  {
    name: 'private project asset',
    mediaSource: { kind: 'project-asset', projectAssetId: 'file' },
    source: { kind: 'project-asset', projectAssetId: 'file' },
  },
  {
    name: 'private media origin',
    mediaSource: { kind: 'screenshot' },
    source: { kind: 'project-asset', projectAssetId: 'file', originMediaId: 'root-0' },
  },
  {
    name: 'recording locator',
    mediaSource: { kind: 'recording', recordingId: 'recording' },
    source: { kind: 'recording', recordingId: 'recording' },
  },
  {
    name: 'private recording origin',
    mediaSource: { kind: 'recording', recordingId: 'recording' },
    source: { kind: 'project-asset', projectAssetId: 'file', originRecordingId: 'recording' },
  },
] satisfies {
  name: string;
  mediaSource: MediaLibraryEntry['source'];
  source: VideoProjectAssetSource;
}[])(
  'retains the canonical $name identity from freshly admitted video evidence',
  async ({ mediaSource, source }) => {
    const f = fixture(1);
    f.media[0]!.source = mediaSource;
    if (mediaSource.kind === 'recording') {
      f.media[0]!.kind = 'recording';
      f.media[0]!.mimeType = 'video/webm';
      delete f.media[0]!.imageContentState;
    }
    const video = createVideoProjectEntryWithMediaClip();
    video.project.assets[0]!.source = source;
    f.rows.get('video_projects')!.set(video.id, video);
    await expect(cleanupDrafts(args)).resolves.toEqual({
      movedCount: 0,
      movedIds: [],
      retainedCount: 1,
    });
    expect(f.rows.get('media_library')!.get(f.media[0]!.id)).toEqual(f.media[0]);
    expect(mocks.log).toHaveBeenCalledWith({
      operation: 'drafts',
      code: 'in-use',
      counts: { retained: 1 },
    });
  }
);

it.each(['base', 'origin'] as const)(
  'retains a %s primary recording without any placement asset',
  async (kind) => {
    const f = fixture(1);
    f.media[0]!.source = { kind: 'recording', recordingId: 'recording' };
    f.media[0]!.kind = 'recording';
    f.media[0]!.mimeType = 'video/webm';
    delete f.media[0]!.imageContentState;
    const video = createVideoProjectEntryWithMediaClip();
    video.project.assets = [];
    if (kind === 'base') video.project.baseRecordingId = 'recording';
    else video.project.source = { kind: 'recording', recordingId: 'recording' };
    f.rows.get('video_projects')!.set(video.id, video);
    await expect(cleanupDrafts(args)).resolves.toEqual({
      movedCount: 0,
      movedIds: [],
      retainedCount: 1,
    });
  }
);

it('keeps a private auxiliary named by another workspace and permits an unrelated root', async () => {
  const f = fixture(2);
  f.media[0]!.source = { kind: 'project-asset', projectAssetId: 'private-music' };
  const advanced = createQuickEditAdvancedState();
  advanced.audio.music.push({
    id: 'music',
    assetId: 'project-asset:private-music',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  });
  const review = {
    aggregateId: 'other',
    formatVersion: 1,
    sourceAssetId: 'source',
    source: { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' },
    revision: 1,
    cursor: 0,
    history: [],
    advanced,
    createdAt: 1,
    updatedAt: 1,
  };
  f.rows.get('video_workspaces')!.set('other', review);
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 1,
    movedIds: [f.media[1]!.id],
    retainedCount: 1,
  });
  expect(f.rows.get('media_library')!.get(f.media[0]!.id)).toEqual(f.media[0]);
  expect(f.rows.get('video_workspaces')!.get('other')).toEqual(review);
});

it('preserves the existing retention match for a legacy empty base-recording locator', async () => {
  const f = fixture(1);
  f.media[0]!.source = { kind: 'recording', recordingId: '' };
  f.media[0]!.kind = 'recording';
  f.media[0]!.mimeType = 'video/webm';
  delete f.media[0]!.imageContentState;
  const video = createVideoProjectEntryWithMediaClip();
  video.project.assets = [];
  video.project.baseRecordingId = '';
  f.rows.get('video_projects')!.set(video.id, video);
  expect(videoEntryIsUnrelated(video, f.media[0]!, new Set())).toBe(false);
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 0,
    movedIds: [],
    retainedCount: 1,
  });
});

it('finds a reference among unrelated videos and refuses malformed evidence without scanning pages', async () => {
  vi.stubGlobal('IDBKeyRange', {
    lowerBound: (lower: IDBValidKey, lowerOpen: boolean) => ({ lower, lowerOpen }),
  });
  try {
    const f = fixture(2);
    const videos = f.rows.get('video_projects')!;
    for (let index = 0; index < 1025; index++) {
      const id = `video-${String(index).padStart(4, '0')}`;
      videos.set(id, createVideoProjectEntryWithMediaClip({ id }));
    }
    const reference = createVideoProjectEntryWithMediaClip({ id: 'video-1024' });
    reference.project.assets[0]!.source = { kind: 'library-asset', mediaId: f.media[0]!.id };
    videos.set(reference.id, reference);
    const result = await cleanupDrafts(args);
    expect(result).toMatchObject({ movedIds: [f.media[1]!.id], retainedCount: 1 });
    expect(f.reads.mock.calls.filter(([name]) => name === 'video_projects')).toEqual([]);
    const retained = fixture(1);
    for (const [id, value] of videos) retained.rows.get('video_projects')!.set(id, value);
    retained.rows.get('video_projects')!.set('video-1024', { id: 'video-1024' });
    await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 0, retainedCount: 1 });
    expect(retained.rows.get('media_library')!.get(retained.media[0]!.id)).toEqual(
      retained.media[0]
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('admits expired candidates without reading every dependency document', async () => {
  const f = fixture(2);
  await expect(cleanupDrafts(args)).resolves.toMatchObject({ movedCount: 2, retainedCount: 0 });
  for (const store of [
    'project_assets',
    'scenario_assets',
    'video_projects',
    'video_workspaces',
    'video_workspace_history',
  ]) {
    expect(
      f.reads.mock.calls.filter(([name]) => name === store),
      store
    ).toHaveLength(0);
  }
});

it('checks a legacy project-asset mirror key against retained history inside the transaction', async () => {
  const f = fixture(2);
  const [protectedMedia, unrelated] = f.media;
  for (const [row, asset] of [
    [protectedMedia!, 'retained'],
    [unrelated!, 'independent'],
  ] as const) {
    f.rows.get('media_library')!.delete(row.id);
    row.id = 'project-asset:' + asset;
    f.rows.get('media_library')!.set(row.id, row);
  }
  const video = {
    ...createVideoProjectEntryWithMediaClip({ version: 57 }),
    history: {
      version: 1,
      epoch: 'epoch',
      past: [{ assetId: 'change' }],
      future: [],
      sources: [{ kind: 'project-asset', id: 'retained' }],
    },
  };
  f.rows.get('video_projects')!.set(video.id, video);
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 1,
    movedIds: [unrelated!.id],
    retainedCount: 1,
  });
  expect(f.rows.get('media_library')!.get(protectedMedia!.id)).toEqual(protectedMedia);
  expect(
    f.indexReads.mock.calls.some(
      ([store, , key]) =>
        store === 'video_projects' && key === rowReferenceKey('project-asset', 'retained')
    )
  ).toBe(true);
});

it('retains a draft with a pending snapshot publication and moves the rest of the batch', async () => {
  const f = fixture(3);
  const [first, snapshot, last] = f.media;
  snapshot!.kind = 'web-archive';
  snapshot!.source = { kind: 'web-snapshot', snapshotId: 'unavailable' };
  delete snapshot!.imageContentState;
  mocks.recoverSnapshot.mockRejectedValueOnce(
    new MediaAssetDeletionBlockedError('pending-publication')
  );

  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 2,
    movedIds: [first!.id, last!.id],
    retainedCount: 1,
  });
  expect(mocks.recoverSnapshot).toHaveBeenCalledExactlyOnceWith(snapshot);
  expect(f.rows.get('media_library')!.get(snapshot!.id)).toEqual(snapshot);
  expect(mocks.log).toHaveBeenCalledWith({
    operation: 'drafts',
    code: 'publication',
    counts: { retained: 1 },
  });
  expect(mocks.log).toHaveBeenCalledWith({
    operation: 'drafts',
    code: 'moved-to-trash',
    counts: { moved: 2, retained: 1 },
  });
});

it('retains a draft with a damaged private asset and moves unrelated drafts in the same transaction', async () => {
  const f = fixture(3);
  const [first, damaged, last] = f.media;
  const assets = f.rows.get('project_assets')!;
  assets.set('damaged-asset', { id: 'damaged-asset', originMediaId: damaged!.id });

  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 2,
    movedIds: [first!.id, last!.id],
    retainedCount: 1,
  });
  const media = f.rows.get('media_library')!;
  expect(media.get(damaged!.id)).toEqual(damaged);
  for (const id of [first!.id, last!.id])
    expect(media.get(id)).toMatchObject({ lifecycle: { trashedAt: now } });
  expect(mocks.log).toHaveBeenCalledWith({
    operation: 'drafts',
    code: 'invalid',
    counts: { retained: 1 },
  });
  expect(f.rows.get('asset_operations')!.size).toBe(0);

  f.rows.get('project_assets')!.delete('damaged-asset');
  await expect(cleanupDrafts(args)).resolves.toEqual({
    movedCount: 1,
    movedIds: [damaged!.id],
    retainedCount: 0,
  });
});
