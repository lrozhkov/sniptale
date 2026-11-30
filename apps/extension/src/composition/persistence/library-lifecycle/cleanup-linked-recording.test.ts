import '../infrastructure/indexed-db/fake-indexed-db.test-support';
vi.mock('../scenario/aggregate-mutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scenario/aggregate-mutations')>()),
  recoverScenarioAssetPublications: vi.fn().mockResolvedValue(0),
}));
import { expect, it, vi } from 'vitest';

import { createMediaLibraryEntry, createVideoProjectEntry } from '../projects/index.test-support';
import { createLibraryLifecycle } from './contracts';
import { isRecord } from '../infrastructure/indexed-db/read-primitives';
import { RETENTION_CLASS_INDEX } from '../infrastructure/indexed-db/core.stores';

const mocks = vi.hoisted(() => ({
  readMediaCandidates: vi.fn(),
  listScenarioProjectEntries: vi.fn(),
  runWithIndexedDbMutation: vi.fn(),
}));

vi.mock('../projects/asset-publication', async (importOriginal) => ({
  ...(await importOriginal()),
  recoverProjectMediaPublications: vi.fn().mockResolvedValue(0),
}));
vi.mock('../recordings/asset-publication', async (importOriginal) => ({
  ...(await importOriginal()),
  recoverRecordingAssetPublications: vi.fn().mockResolvedValue(0),
}));
vi.mock('../image-aggregates/mutations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../image-aggregates/mutations')>()),
  recoverImageWorkspacePublications: vi.fn().mockResolvedValue(0),
}));
vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: mocks.runWithIndexedDbMutation,
}));
vi.mock('./draft-candidates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./draft-candidates')>()),
  async *readDraftCandidatePages() {
    yield await mocks.readMediaCandidates();
  },
}));
vi.mock('../scenario/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scenario/projects')>()),
  listScenarioProjectEntries: mocks.listScenarioProjectEntries,
}));

import { cleanupDrafts, DEFAULT_LOCAL_STORAGE_POLICY } from '.';

it('retains legacy current and history recording links in one cleanup repair pass', async () => {
  const day = 24 * 60 * 60 * 1000;
  const now = 10 * day;
  const lifecycle = createLibraryLifecycle('temporary', 1);
  const project = createVideoProjectEntry(
    { baseRecordingId: 'recording-current' },
    {
      lifecycle,
      history: {
        version: 1,
        epoch: 'epoch',
        past: [{ assetId: 'inverse' }],
        future: [],
        sources: [{ kind: 'recording', id: 'recording-history' }],
      },
    }
  );
  const recordings = ['recording-current', 'recording-history'].map((id) => ({
    assetId: 'object-' + id,
    createdAt: 1,
    filename: 'recording.webm',
    id,
    lifecycle: id === 'recording-history' ? { ...lifecycle, trashedAt: 2 } : lifecycle,
    mimeType: 'video/webm',
    size: 20,
  }));
  const mirrors = recordings.map((recording) =>
    createMediaLibraryEntry({
      id: 'recording:' + recording.id,
      kind: 'recording',
      lifecycle: recording.lifecycle,
      source: { kind: 'recording', recordingId: recording.id },
    })
  );
  const malformed = { id: 'unknown', project: { version: 0 } };
  const values = new Map<string, Map<string, unknown>>([
    [
      'video_projects',
      new Map<string, unknown>([
        [project.id, project],
        [malformed.id, malformed],
      ]),
    ],
    ['recordings', new Map(recordings.map((recording) => [recording.id, recording]))],
    ['media_library', new Map(mirrors.map((mirror) => [mirror.id, mirror]))],
  ]);
  const videoReads = vi.fn();
  mocks.readMediaCandidates.mockImplementation(async () => [
    ...values.get('media_library')!.values(),
  ]);
  mocks.listScenarioProjectEntries.mockResolvedValue([]);
  mocks.runWithIndexedDbMutation.mockImplementation(async (effect) =>
    effect({
      transaction: vi.fn(() => ({
        done: Promise.resolve(),
        objectStore: vi.fn((name: string) => ({
          delete: vi.fn(async (id: string) => values.get(name)?.delete(id)),
          get: vi.fn(async (id: string) => values.get(name)?.get(id)),
          getAll: vi.fn(async () => {
            if (name === 'video_projects') videoReads();
            return [...(values.get(name)?.values() ?? [])];
          }),
          getAllKeys: vi.fn(async () => [...(values.get(name)?.keys() ?? [])].sort()),
          index: (field: string) => {
            const selected = () =>
              [...(values.get(name)?.entries() ?? [])].filter(
                ([, row]) =>
                  isRecord(row) &&
                  isRecord(row['lifecycle']) &&
                  row['lifecycle']['storageClass'] === 'temporary'
              );
            return {
              openKeyCursor: async () => null,
              getAll: async () => {
                if (field !== RETENTION_CLASS_INDEX) return [];
                if (name === 'video_projects') videoReads();
                return selected().map(([, row]) => row);
              },
              getAllKeys: async () => {
                if (field !== RETENTION_CLASS_INDEX) return [];
                return selected().map(([key]) => key);
              },
            };
          },
          put: vi.fn(async (entry: { id: string }) => values.get(name)?.set(entry.id, entry)),
        })),
      })),
    })
  );

  await expect(cleanupDrafts({ now, policy: DEFAULT_LOCAL_STORAGE_POLICY })).resolves.toEqual({
    movedCount: 0,
    retainedCount: 0,
    movedIds: [],
  });
  expect(videoReads).toHaveBeenCalledOnce();
  expect(values.get('video_projects')?.get(project.id)).toEqual({
    ...project,
    lifecycle: { storageClass: 'library', savedAt: now, updatedAt: now },
  });
  expect(values.get('video_projects')?.get(malformed.id)).toEqual(malformed);
  for (const recording of recordings)
    expect(values.get('recordings')?.get(recording.id)).toEqual({
      ...recording,
      lifecycle: {
        storageClass: 'library',
        savedAt: now,
        updatedAt: now,
        ...(recording.lifecycle.trashedAt && { trashedAt: recording.lifecycle.trashedAt }),
      },
    });
  for (const mirror of mirrors)
    expect(values.get('media_library')?.get(mirror.id)).toMatchObject({
      savedIndependently: false,
      lifecycle: { storageClass: 'library', savedAt: now },
    });
});
