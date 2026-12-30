import { readSpeedRamps } from '../../../features/video/review/speed-ramp-storage';
import { beforeEach, expect, it, vi } from 'vitest';
import { setImmediate } from 'node:timers/promises';
import { createReviewWorkspaceStoreFixture } from './store.test-support';
import { listVideoProjectsForEditing, listVideoWorkspaceSummaries } from './summaries';
import { usageReferenceKey } from '../media-library/usage-index-keys';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';

const mocks = vi.hoisted(() => ({ initDB: vi.fn() }));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: mocks.initDB,
}));
const id = 'recording:beta-v1-recording';
const head = {
  aggregateId: id,
  formatVersion: 4,
  revision: 2,
  cursor: 0,
  historyLength: 0,
  sourceAssetId: 'beta-v1-recording-asset',
  source: { duration: 2, width: 640, height: 360, size: 4, mimeType: 'video/webm' },
  createdAt: 1,
  updatedAt: 2,
  project: { name: 'Saved edit', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 } },
};
let fixture: ReturnType<typeof createReviewWorkspaceStoreFixture>;
beforeEach(() => {
  fixture = createReviewWorkspaceStoreFixture(() => false);
  fixture.rows.get('video_workspaces')!.set(id, head);
  const recording = fixture.rows.get('recordings')!.get('beta-v1-recording');
  if (!recording || typeof recording !== 'object') throw new Error('Missing recording fixture');
  fixture.rows
    .get('recordings')!
    .set('beta-v1-recording', { ...recording, assetId: head.sourceAssetId });
  mocks.initDB.mockResolvedValue({
    transaction: (stores: string[], mode: string) => {
      expect(mode).toBe('readonly');
      expect(stores).not.toContain('video_workspace_history');
      expect(stores).not.toContain('asset_refs');
      return fixture.database.transaction(stores, mode);
    },
  });
});
it('keeps an old project and its separate original without reading history or mutating storage', async () => {
  const before = structuredClone(fixture.rows);
  expect(await listVideoWorkspaceSummaries()).toEqual([
    expect.objectContaining({
      aggregateId: id,
      name: 'Saved edit',
      unavailableReason: 'unsupported-version',
      legacyOriginalId: id,
      revision: 2,
    }),
  ]);
  expect(await listVideoProjectsForEditing(id)).toEqual([]);
  expect(fixture.rows).toEqual(before);
});

it('waits for a failed catalog transaction to abort and preserves the request error', async () => {
  const transaction = Promise.withResolvers<void>();
  const error = new Error('Workspace read failed');
  const getAll = vi.fn().mockRejectedValue(error);
  mocks.initDB.mockResolvedValueOnce({
    transaction: () => ({ objectStore: () => ({ getAll }), done: transaction.promise }),
  });

  const failed = vi.fn();
  const result = listVideoWorkspaceSummaries().catch(failed);
  await setImmediate();
  try {
    expect(getAll).toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  } finally {
    transaction.reject(new Error('Transaction aborted'));
    await result;
  }
  expect(failed).toHaveBeenCalledExactlyOnceWith(error);
});
it('projects legacy metadata without writing it and does not invent a preview project', async () => {
  const { project: _project, ...legacy } = head;
  fixture.rows.get('video_workspaces')!.set(id, { ...legacy, formatVersion: 2 });
  const before = structuredClone(fixture.rows);
  expect(await listVideoWorkspaceSummaries()).toEqual([
    expect.objectContaining({
      aggregateId: id,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2 },
    }),
  ]);
  expect(fixture.rows).toEqual(before);
  fixture.rows.get('video_workspaces')!.clear();
  expect(await listVideoWorkspaceSummaries()).toEqual([]);
});

it('accepts valid physical format 7 summary head with ui and hasEffectSnapshotsRow', async () => {
  fixture.rows.get('video_workspaces')!.set(id, {
    ...head,
    formatVersion: 7,
    historyStart: 0,
    ui: createQuickEditAdvancedState().ui,
    hasEffectSnapshotsRow: true,
  });
  expect(await listVideoWorkspaceSummaries()).toEqual([
    expect.objectContaining({ aggregateId: id, unavailableReason: 'unsupported-version' }),
  ]);
});
it.each(['missing', 'changed', 'invalid'] as const)(
  'keeps an unavailable card for a %s source',
  async (reason) => {
    if (reason === 'missing') fixture.rows.get('recordings')!.clear();
    if (reason === 'changed')
      fixture.rows.get('video_workspaces')!.set(id, { ...head, sourceAssetId: 'different' });
    if (reason === 'invalid')
      fixture.rows.get('video_workspaces')!.set(id, { ...head, source: {} });
    expect(await listVideoWorkspaceSummaries()).toEqual([
      expect.objectContaining({ aggregateId: id, unavailableReason: expect.any(String) }),
    ]);
  }
);

it.each([
  { formatVersion: 2 },
  { formatVersion: 3, historyStart: 0 },
  { formatVersion: 5 },
  { formatVersion: 5, historyStart: -1 },
  { formatVersion: 5, historyStart: Number.MAX_SAFE_INTEGER, historyLength: 1 },
  { history: [] },
  { advanced: {} },
  { baseline: {} },
  { effectSnapshots: [] },
  { ui: {} },
  { hasEffectSnapshotsRow: true },
  { formatVersion: 7, historyStart: 0 },
  { updatedAt: 0 },
  { sourceAssetId: 'x'.repeat(257) },
])('keeps invalid physical envelope unavailable: %j', async (patch) => {
  fixture.rows.get('video_workspaces')!.set(id, { ...head, ...patch });
  const before = structuredClone(fixture.rows);
  expect(await listVideoWorkspaceSummaries()).toEqual([
    expect.objectContaining({ aggregateId: id, unavailableReason: 'invalid-workspace' }),
  ]);
  expect(fixture.rows).toEqual(before);
});
it.each([1, 2])('rejects project metadata in logical legacy format %i', async (formatVersion) => {
  const { historyLength: _length, ...logical } = head;
  fixture.rows.get('video_workspaces')!.set(id, { ...logical, formatVersion, history: [] });
  expect(await listVideoWorkspaceSummaries()).toEqual([
    expect.objectContaining({ unavailableReason: 'invalid-workspace' }),
  ]);
});
it('rejects physical history offsets in a logical envelope', async () => {
  const { historyLength: _length, ...logical } = head;
  fixture.rows.get('video_workspaces')!.set(id, { ...logical, history: [], historyStart: 0 });
  expect(await listVideoWorkspaceSummaries()).toEqual([
    expect.objectContaining({ unavailableReason: 'invalid-workspace' }),
  ]);
});

it('finds active placements once per project, excluding old formats and mismatched sources', async () => {
  const heads = fixture.rows.get('video_workspaces')!;
  const entry = { mediaId: id, assetId: head.sourceAssetId, clips: 2, sounds: 1 };
  const indexed = {
    ...head,
    formatVersion: 8,
    historyStart: 0,
    ui: createQuickEditAdvancedState().ui,
    hasEffectSnapshotsRow: false,
    sequenceSummary: { duration: 12, media: [entry] },
    usageReferenceKeys: [usageReferenceKey('library-asset', id)],
  };
  heads.set(id, indexed);
  heads.set('old', {
    ...head,
    aggregateId: 'old',
    sourceMediaId: id,
    usageReferenceKeys: indexed.usageReferenceKeys,
  });
  const linked = { ...indexed, sourceMediaId: id };
  heads.set('older', { ...linked, aggregateId: 'older', updatedAt: 1 });
  heads.set('newer', { ...linked, aggregateId: 'newer', updatedAt: 5 });
  heads.set('auxiliary', {
    ...linked,
    aggregateId: 'auxiliary',
    sequenceSummary: { duration: 0, media: [] },
  });
  heads.set('unavailable', {
    ...linked,
    aggregateId: 'unavailable',
    sequenceSummary: { duration: 12, media: [{ ...entry, assetId: 'changed' }] },
  });
  heads.set('trashed', {
    ...linked,
    aggregateId: 'trashed',
    project: {
      ...head.project,
      lifecycle: { ...head.project.lifecycle, updatedAt: 3, trashedAt: 3 },
    },
  });
  heads.set('invalid', { ...linked, aggregateId: null });
  const before = structuredClone(fixture.rows);

  const projects = await listVideoProjectsForEditing(id);
  expect(projects.map(({ aggregateId }) => aggregateId)).toEqual(['newer', id, 'older']);
  expect(projects[0]?.sourceMediaId).toBe(id);
  expect(projects[0]?.placements).toEqual([
    { mediaId: id, clips: 2, sounds: 1, filename: expect.any(String) },
  ]);
  expect(await listVideoProjectsForEditing('unrelated')).toEqual([]);
  expect(fixture.rows).toEqual(before);
});

it('checks only named Review targets, independent of the material used to find the link', async () => {
  const rows = fixture.rows.get('video_workspaces')!;
  rows.set('linked', { ...head, aggregateId: 'linked', sourceMediaId: id });
  rows.set('trashed', {
    ...head,
    aggregateId: 'trashed',
    sourceMediaId: id,
    project: { ...head.project, lifecycle: { ...head.project.lifecycle, trashedAt: 2 } },
  });
  const result = await listVideoWorkspaceSummaries(['linked', 'missing', 'trashed']);
  expect(result.map((entry) => entry.aggregateId)).toEqual(['linked', 'trashed']);
  expect(result[0]?.unavailableReason).toBe('unsupported-version');
  expect(result[1]?.lifecycle.trashedAt).toBe(2);
});

it('preserves the source generation for gallery commands even at an identical revision', async () => {
  for (const generation of ['first', 'restored']) {
    fixture.rows.get('video_workspaces')!.set(id, { ...head, generation });
    expect((await listVideoWorkspaceSummaries())[0]).toMatchObject({ generation, revision: 2 });
  }
});

it('shows admitted ramp heads without treating a summary as an editing permit', async () => {
  const heads = fixture.rows.get('video_workspaces')!;
  const entry = { mediaId: id, assetId: head.sourceAssetId, clips: 2, sounds: 1 };
  const shared = {
    ...head,
    historyStart: 0,
    ui: createQuickEditAdvancedState().ui,
    generation: 'ramp-life',
    hasEffectSnapshotsRow: false,
    usageReferenceKeys: [usageReferenceKey('library-asset', id)],
  };
  heads.set(id, { ...shared, formatVersion: 9 });
  const sequence = {
    ...shared,
    aggregateId: 'sequence',
    sourceMediaId: 'recording:former',
    formatVersion: 10,
    sequenceSummary: { duration: 7.45, media: [entry] },
  };
  heads.set('sequence', sequence);
  heads.set('future', { ...sequence, aggregateId: 'future', formatVersion: 11 });
  heads.set('invalid', {
    ...sequence,
    aggregateId: 'invalid',
    sequenceSummary: { duration: -1, media: [entry] },
  });
  heads.set('trashed', {
    ...sequence,
    aggregateId: 'trashed',
    project: { ...head.project, lifecycle: { ...head.project.lifecycle, trashedAt: 3 } },
  });
  const before = structuredClone(fixture.rows);
  const projects = await listVideoProjectsForEditing(id);
  expect(projects).toMatchObject([
    {
      aggregateId: 'sequence',
      generation: 'ramp-life',
      hasRampFormat: true,
      sourceMediaId: id,
      source: { duration: 7.45 },
      placements: [{ mediaId: id, clips: 2, sounds: 1 }],
    },
  ]);
  const all = await listVideoWorkspaceSummaries([id, 'future', 'invalid'], readSpeedRamps);
  expect(all.map((item) => item.unavailableReason)).toEqual([
    'unsupported-version',
    'invalid-workspace',
    'invalid-workspace',
  ]);
  expect(all[0]).not.toHaveProperty('legacyOriginalId');
  expect(fixture.rows).toEqual(before);
});
