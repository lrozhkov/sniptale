import en from '../../platform/i18n/catalogs/en.json';
import ru from '../../platform/i18n/catalogs/ru.json';
import type { AppLocale } from '@sniptale/platform/i18n/config';
import { createPagePackageManifestFixture } from '../../features/web-snapshot/manifest.test-support';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (language: AppLocale) => Promise.resolve(catalogFixtureMessages(language)),
}));

function catalogFixtureMessages(language: AppLocale): Record<string, string> {
  const messages: Record<string, string> = {};
  function visit(value: unknown, prefix: string) {
    if (typeof value === 'string') {
      messages[prefix] = value;
      return;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid authored catalog fixture');
    }
    for (const [key, child] of Object.entries(value)) {
      visit(child, prefix ? `${prefix}.${key}` : key);
    }
  }
  visit({ en, ru }[language], '');
  return messages;
}

import {
  createMediaEntry,
  createMediaItem,
  createProjectExportEntry,
  createScreenshotInput,
  createTelemetryEntry,
} from './store.test.helpers.ts';

const mediaHubStoreMocks = vi.hoisted(() => ({
  addMediaLibraryEntryTagsMock: vi.fn(),
  collectStorageCleanupReportMock: vi.fn(),
  commitProjectExportMock: vi.fn(),
  deleteMediaLibraryAssetMock: vi.fn(),
  deleteRecordingMock: vi.fn(),
  publishMediaHubLibraryChangedMock: vi.fn(),
  saveProjectAssetMock: vi.fn(),
  saveRecordingMock: vi.fn(),
  saveRecordingsBatchMock: vi.fn(),
  saveRecordingsBatchWithCompletionMock: vi.fn(),
  saveRecordingTelemetryMock: vi.fn(),
  saveScreenshotMediaAssetMock: vi.fn(),
  saveWebSnapshotMediaAssetMock: vi.fn(),
  setMediaLibraryOriginalClaimMock: vi.fn(),
  updateMediaLibraryEntryMock: vi.fn(),
  withMediaHubWriteGuardMock: vi.fn(),
}));

vi.mock('../sync-transfer/editing-admission', () => ({
  runWithNativePublicationResources: async (_roots: unknown, operation: () => Promise<unknown>) =>
    operation(),
}));

vi.mock('../../composition/persistence/media-library/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/media-library/index')>()),
  addMediaLibraryEntryTags: mediaHubStoreMocks.addMediaLibraryEntryTagsMock,
  deleteMediaLibraryAsset: mediaHubStoreMocks.deleteMediaLibraryAssetMock,
  saveScreenshotMediaAsset: mediaHubStoreMocks.saveScreenshotMediaAssetMock,
  setMediaLibraryOriginalClaim: mediaHubStoreMocks.setMediaLibraryOriginalClaimMock,
  updateMediaLibraryEntry: mediaHubStoreMocks.updateMediaLibraryEntryMock,
}));

vi.mock('../../composition/persistence/recordings/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/recordings/index')>()),
  deleteRecording: mediaHubStoreMocks.deleteRecordingMock,
  saveRecording: mediaHubStoreMocks.saveRecordingMock,
  saveRecordingsBatch: mediaHubStoreMocks.saveRecordingsBatchMock,
  saveRecordingsBatchWithCompletion: mediaHubStoreMocks.saveRecordingsBatchWithCompletionMock,
}));

vi.mock('../../composition/persistence/recordings/telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/recordings/telemetry')>()),
  saveRecordingTelemetry: mediaHubStoreMocks.saveRecordingTelemetryMock,
}));

vi.mock('../../composition/persistence/projects/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/projects/index')>()),
  commitProjectExport: mediaHubStoreMocks.commitProjectExportMock,
  saveProjectAsset: mediaHubStoreMocks.saveProjectAssetMock,
}));

vi.mock('../../composition/persistence/web-snapshots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/web-snapshots')>()),
  saveWebSnapshotMediaAsset: mediaHubStoreMocks.saveWebSnapshotMediaAssetMock,
}));

vi.mock('../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform/i18n')>();

  return {
    ...actual,
    translate: (key: string) =>
      key === 'shared.mediaHub.saveWebSnapshotAction'
        ? actual.translate(key as Parameters<typeof actual.translate>[0], 'ru')
        : key,
  };
});

vi.mock('../../features/media-hub/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/media-hub/events')>()),
  publishMediaHubLibraryChanged: mediaHubStoreMocks.publishMediaHubLibraryChangedMock,
}));

vi.mock('../../features/media-hub/storage-errors', () => ({
  createMediaHubStorageHeadroomError: vi.fn(),
  withMediaHubWriteGuard: mediaHubStoreMocks.withMediaHubWriteGuardMock,
}));

vi.mock('./assembly', () => ({
  collectStorageCleanupReport: mediaHubStoreMocks.collectStorageCleanupReportMock,
}));

function resetMediaHubStoreMocks() {
  vi.clearAllMocks();
  mediaHubStoreMocks.withMediaHubWriteGuardMock.mockImplementation(
    async (_operation: string, callback: () => Promise<unknown>) => callback()
  );
  mediaHubStoreMocks.collectStorageCleanupReportMock.mockResolvedValue({
    groups: [],
    potentialBytes: 0,
  });
  mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockResolvedValue(true);
  mediaHubStoreMocks.saveRecordingsBatchMock.mockResolvedValue([]);
  mediaHubStoreMocks.saveRecordingsBatchWithCompletionMock.mockResolvedValue([]);
}

async function importMediaHubStoreModule() {
  vi.resetModules();
  const { prepareTranslations } = await import('../../platform/i18n/locale/state');
  await prepareTranslations('gallery', 'ru');
  return import('./store');
}

beforeEach(resetMediaHubStoreMocks);

describe('media-hub-store screenshot save flows', () => {
  it('saves screenshot assets through the write guard and publishes change events', async () => {
    const { saveScreenshotMediaAssetSafely } = await importMediaHubStoreModule();
    const createdEntry = createMediaEntry();
    mediaHubStoreMocks.saveScreenshotMediaAssetMock.mockResolvedValue(createdEntry);

    await expect(saveScreenshotMediaAssetSafely(createScreenshotInput())).resolves.toEqual(
      createdEntry
    );

    expect(mediaHubStoreMocks.withMediaHubWriteGuardMock).toHaveBeenNthCalledWith(
      1,
      'shared.mediaHub.saveScreenshotAction',
      expect.any(Function)
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      1,
      'create',
      ['asset-1']
    );
    expect(mediaHubStoreMocks.withMediaHubWriteGuardMock).toHaveBeenCalledTimes(1);
  });
});

describe('media-hub-store web snapshot save flow', () => {
  it('saves web snapshot assets through the write guard and publishes change events', async () => {
    const { saveWebSnapshotMediaAssetSafely } = await importMediaHubStoreModule();
    mediaHubStoreMocks.saveWebSnapshotMediaAssetMock.mockResolvedValue({
      assetId: 'asset-web',
      snapshot: { id: 'asset-web' },
    });
    const input = {
      filename: 'snapshot.zip',
      manifest: createPagePackageManifestFixture({
        source: { faviconUrl: null, title: 'Page', url: 'https://example.com' },
      }),
      packageBlob: new Blob(['zip']),
      screenshotBlob: new Blob(['png']),
    };
    const assertPersistenceAllowed = vi.fn().mockResolvedValue(undefined);

    await expect(saveWebSnapshotMediaAssetSafely(input, assertPersistenceAllowed)).resolves.toEqual(
      {
        assetId: 'asset-web',
      }
    );

    expect(mediaHubStoreMocks.withMediaHubWriteGuardMock).toHaveBeenCalledWith(
      'сохранение Веб-снимка в Библиотеку',
      expect.any(Function)
    );
    expect(assertPersistenceAllowed).toHaveBeenCalledOnce();
    expect(assertPersistenceAllowed.mock.invocationCallOrder[0]).toBeLessThan(
      mediaHubStoreMocks.saveWebSnapshotMediaAssetMock.mock.invocationCallOrder[0] ?? Infinity
    );
    expect(mediaHubStoreMocks.saveWebSnapshotMediaAssetMock).toHaveBeenCalledWith(input);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('create', [
      'asset-web',
    ]);
  });
});

describe('media-hub-store recording and asset save flows', () => {
  it('saves recordings and telemetry through the guarded db seams', async () => {
    const { saveRecordingSafely, saveRecordingTelemetrySafely } = await importMediaHubStoreModule();
    const telemetryEntry = createTelemetryEntry();

    await saveRecordingSafely('recording-1', new Blob(['recording']), 'recording.webm');
    await saveRecordingTelemetrySafely(telemetryEntry);

    expect(mediaHubStoreMocks.saveRecordingMock).toHaveBeenCalledWith(
      'recording-1',
      expect.any(Blob),
      'recording.webm'
    );
    expect(mediaHubStoreMocks.saveRecordingTelemetryMock).toHaveBeenCalledWith(telemetryEntry);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      1,
      'create',
      ['recording:recording-1']
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      2,
      'update',
      ['recording:recording-1']
    );
  });

  it('commits recording batches through one guarded repository call and publishes after success', async () => {
    const { saveRecordingsBatchSafely } = await importMediaHubStoreModule();
    const inputs = [
      { id: 'recording-1', blob: new Blob(['one']), filename: 'one.webm' },
      { id: 'recording-2', blob: new Blob(['two']), filename: 'two.webm' },
    ];
    mediaHubStoreMocks.saveRecordingsBatchMock.mockResolvedValue(
      inputs.map((input) => ({ ...input, createdAt: 1_700, size: input.blob.size }))
    );

    await saveRecordingsBatchSafely(inputs);

    expect(mediaHubStoreMocks.saveRecordingsBatchMock).toHaveBeenCalledWith(inputs);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('create', [
      'recording:recording-1',
      'recording:recording-2',
    ]);
  });

  it('does not publish a recording batch when its atomic repository commit fails', async () => {
    const { saveRecordingsBatchSafely } = await importMediaHubStoreModule();
    const error = new Error('batch failed');
    const inputs = [{ id: 'recording-1', blob: new Blob(['one']), filename: 'one.webm' }];
    mediaHubStoreMocks.saveRecordingsBatchMock.mockRejectedValue(error);

    await expect(saveRecordingsBatchSafely(inputs)).rejects.toBe(error);

    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
  });

  it('commits recording media and its completion outbox through one guarded repository call', async () => {
    const { saveRecordingsBatchWithCompletionSafely } = await importMediaHubStoreModule();
    const inputs = [{ id: 'recording-1', blob: new Blob(['one']), filename: 'one.webm' }];
    const completion = {
      primaryRecordingId: 'recording-1',
      projectId: null,
      recordingId: 'session-1',
    };
    mediaHubStoreMocks.saveRecordingsBatchWithCompletionMock.mockResolvedValue(
      inputs.map((input) => ({ ...input, createdAt: 1_700, size: input.blob.size }))
    );

    await saveRecordingsBatchWithCompletionSafely(inputs, completion);

    expect(mediaHubStoreMocks.saveRecordingsBatchWithCompletionMock).toHaveBeenCalledWith(
      inputs,
      completion
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('create', [
      'recording:recording-1',
    ]);
  });

  it('saves project assets and exports through the guarded db seams', async () => {
    const { saveProjectAssetSafely, saveProjectExportSafely } = await importMediaHubStoreModule();
    const exportEntry = createProjectExportEntry();

    await saveProjectAssetSafely('asset-1', new Blob(['asset']), 'image/png', 'asset.png');
    await saveProjectExportSafely(exportEntry);

    expect(mediaHubStoreMocks.saveProjectAssetMock).toHaveBeenCalledWith(
      'asset-1',
      expect.any(Blob),
      'image/png',
      'asset.png',
      expect.any(Number),
      {}
    );
    expect(mediaHubStoreMocks.commitProjectExportMock).toHaveBeenCalledWith(exportEntry);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      1,
      'create',
      ['project-asset:asset-1']
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      2,
      'create',
      ['export:export-1']
    );
  });
});

describe('media-hub-store metadata mutation flows', () => {
  it('publishes the exact original after a changed claim and skips unchanged or refused claims', async () => {
    const { setMediaOriginalClaim } = await importMediaHubStoreModule();
    const witness = { id: 'asset-1', createdAt: 1, lifecycleUpdatedAt: 2, originalSaveId: null };
    const mutation = mediaHubStoreMocks.setMediaLibraryOriginalClaimMock;
    mutation
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('The original changed.'));

    await setMediaOriginalClaim(witness, true);
    await setMediaOriginalClaim(witness, true);
    await expect(setMediaOriginalClaim(witness, false)).rejects.toThrow('The original changed.');

    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledExactlyOnceWith(
      'update',
      [witness.id],
      'media-metadata'
    );
  });

  it('updates and deletes media entries, including batched deletes', async () => {
    const { deleteMediaLibraryAssetsBatchSafely, updateMediaLibraryEntrySafely } =
      await importMediaHubStoreModule();

    await updateMediaLibraryEntrySafely('asset-1', { filename: 'renamed.png', tags: ['tag'] });
    await deleteMediaLibraryAssetsBatchSafely(['asset-1']);
    await deleteMediaLibraryAssetsBatchSafely(['asset-2', 'asset-3']);

    expect(mediaHubStoreMocks.updateMediaLibraryEntryMock).toHaveBeenCalledWith('asset-1', {
      filename: 'renamed.png',
      tags: ['tag'],
    });
    expect(mediaHubStoreMocks.deleteMediaLibraryAssetMock).toHaveBeenNthCalledWith(
      1,
      'asset-1',
      {}
    );
    expect(mediaHubStoreMocks.deleteMediaLibraryAssetMock).toHaveBeenNthCalledWith(
      2,
      'asset-2',
      {}
    );
    expect(mediaHubStoreMocks.deleteMediaLibraryAssetMock).toHaveBeenNthCalledWith(
      3,
      'asset-3',
      {}
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      1,
      'update',
      ['asset-1'],
      'media-metadata'
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      2,
      'delete',
      ['asset-1']
    );
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenNthCalledWith(
      3,
      'delete',
      ['asset-2', 'asset-3']
    );
  });

  it('publishes only committed IDs when a batch stops on a refusal', async () => {
    const { deleteMediaLibraryAssetsBatchSafely } = await importMediaHubStoreModule();
    const { MediaLibraryDeleteError } =
      await import('../../composition/persistence/media-library/index.library.ts');
    const preCommitError = new MediaLibraryDeleteError(
      'asset-1',
      'linked-source-cleanup',
      new Error('blocked')
    );
    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockRejectedValueOnce(preCommitError);

    await expect(deleteMediaLibraryAssetsBatchSafely(['asset-1'])).rejects.toBe(preCommitError);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();

    const secondError = new MediaLibraryDeleteError(
      'asset-2',
      'linked-source-cleanup',
      new Error('blocked')
    );
    mediaHubStoreMocks.deleteMediaLibraryAssetMock
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(secondError);

    await expect(
      deleteMediaLibraryAssetsBatchSafely(['asset-1', 'asset-2', 'asset-3'])
    ).rejects.toBe(secondError);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledExactlyOnceWith(
      'delete',
      ['asset-1']
    );
  });

  it('does not publish deletion for an asset that was already absent', async () => {
    const { deleteMediaLibraryAssetsBatchSafely } = await importMediaHubStoreModule();
    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockResolvedValueOnce(false);

    await deleteMediaLibraryAssetsBatchSafely(['missing']);

    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
  });

  it('publishes delete for a logically committed ID while preserving the original physical cleanup error', async () => {
    const { deleteMediaLibraryAssetsBatchSafely } = await importMediaHubStoreModule();
    const { MediaLibraryDeleteError } =
      await import('../../composition/persistence/media-library/index.library.ts');
    const opfsCause = new Error('OPFS unavailable');
    const postCommitError = new MediaLibraryDeleteError(
      'asset-1',
      'linked-source-cleanup',
      opfsCause,
      true
    );
    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockRejectedValueOnce(postCommitError);

    await expect(deleteMediaLibraryAssetsBatchSafely(['asset-1'])).rejects.toBe(postCommitError);
    expect(postCommitError.cause).toBe(opfsCause);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledExactlyOnceWith(
      'delete',
      ['asset-1']
    );

    mediaHubStoreMocks.publishMediaHubLibraryChangedMock.mockClear();
    const batchPostCommitError = new MediaLibraryDeleteError(
      'asset-2',
      'linked-source-cleanup',
      opfsCause,
      true
    );
    mediaHubStoreMocks.deleteMediaLibraryAssetMock
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(batchPostCommitError);

    await expect(
      deleteMediaLibraryAssetsBatchSafely(['asset-1', 'asset-2', 'asset-3'])
    ).rejects.toBe(batchPostCommitError);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledExactlyOnceWith(
      'delete',
      ['asset-1', 'asset-2']
    );
  });

  it('forwards explicit unattended Trash cleanup context and skips delete events on primary refusal', async () => {
    const { deleteMediaLibraryAssetsBatchSafely } = await importMediaHubStoreModule();
    const { PrimaryMediaAssetDeleteError } =
      await import('../../composition/persistence/media-library/deletion-errors');

    await deleteMediaLibraryAssetsBatchSafely(['asset-1'], undefined, {
      automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
    });
    await deleteMediaLibraryAssetsBatchSafely(['asset-2'], new Map([['asset-2', []]]));

    expect(mediaHubStoreMocks.deleteMediaLibraryAssetMock).toHaveBeenNthCalledWith(1, 'asset-1', {
      automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
    });
    expect(mediaHubStoreMocks.deleteMediaLibraryAssetMock).toHaveBeenNthCalledWith(2, 'asset-2', {
      expectedUsage: [],
    });

    mediaHubStoreMocks.publishMediaHubLibraryChangedMock.mockClear();
    await expect(
      deleteMediaLibraryAssetsBatchSafely(
        ['primary-1'],
        new Map([['primary-1', [{ id: 'p1', kind: 'video', name: 'Project', primary: true }]]])
      )
    ).rejects.toBeInstanceOf(PrimaryMediaAssetDeleteError);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
  });

  it('forwards committed IDs to an explicit delete collector without publishing immediately', async () => {
    const { deleteMediaLibraryAssetsBatchSafely } = await importMediaHubStoreModule();
    const { MediaLibraryDeleteError } =
      await import('../../composition/persistence/media-library/index.library.ts');
    const collected: string[][] = [];
    const onCommittedDelete = (ids: string[]) => collected.push(ids);

    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockResolvedValueOnce(true);
    await deleteMediaLibraryAssetsBatchSafely(['asset-1'], undefined, {
      automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
      onCommittedDelete,
    });
    expect(mediaHubStoreMocks.deleteMediaLibraryAssetMock).toHaveBeenCalledWith('asset-1', {
      automaticTrashAdmission: { trashedAt: 1, originalSaveId: undefined },
    });

    const postCommitError = new MediaLibraryDeleteError(
      'asset-2',
      'linked-source-cleanup',
      new Error('OPFS unavailable'),
      true
    );
    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockRejectedValueOnce(postCommitError);
    await expect(
      deleteMediaLibraryAssetsBatchSafely(['asset-2'], undefined, { onCommittedDelete })
    ).rejects.toBe(postCommitError);

    const preCommitError = new MediaLibraryDeleteError(
      'asset-3',
      'linked-source-cleanup',
      new Error('blocked'),
      false
    );
    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockRejectedValueOnce(preCommitError);
    await expect(
      deleteMediaLibraryAssetsBatchSafely(['asset-3'], undefined, { onCommittedDelete })
    ).rejects.toBe(preCommitError);

    mediaHubStoreMocks.deleteMediaLibraryAssetMock.mockResolvedValueOnce(false);
    await deleteMediaLibraryAssetsBatchSafely(['asset-4'], undefined, { onCommittedDelete });

    expect(collected).toEqual([['asset-1'], ['asset-2']]);
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).not.toHaveBeenCalled();
  });
});

describe('media-hub-store cleanup and filtering flows', () => {
  it('deletes orphaned recordings and delegates storage cleanup reporting', async () => {
    const { deleteOrphanedRawRecordingsSafely, getStorageCleanupReport } =
      await importMediaHubStoreModule();
    mediaHubStoreMocks.collectStorageCleanupReportMock.mockResolvedValue({
      groups: [{ id: 'heavy-files', items: [], potentialBytes: 10 }],
      potentialBytes: 10,
    });

    await deleteOrphanedRawRecordingsSafely(['recording-1', 'recording-2']);
    await expect(getStorageCleanupReport(5)).resolves.toEqual({
      groups: [{ id: 'heavy-files', items: [], potentialBytes: 10 }],
      potentialBytes: 10,
    });

    expect(mediaHubStoreMocks.deleteRecordingMock).toHaveBeenNthCalledWith(1, 'recording-1');
    expect(mediaHubStoreMocks.deleteRecordingMock).toHaveBeenNthCalledWith(2, 'recording-2');
    expect(mediaHubStoreMocks.publishMediaHubLibraryChangedMock).toHaveBeenCalledWith('cleanup', [
      'recording:recording-1',
      'recording:recording-2',
    ]);
    expect(mediaHubStoreMocks.collectStorageCleanupReportMock).toHaveBeenCalledWith(5);
  });

  it('filters media items by required tag sets', async () => {
    const { filterMediaItemsByTags } = await importMediaHubStoreModule();
    const items = [
      createMediaItem({ id: 'asset-1', tags: ['a', 'b'] }),
      createMediaItem({ id: 'asset-2', tags: ['a'] }),
      createMediaItem({ id: 'asset-3', tags: ['b', 'c'] }),
    ];

    expect(filterMediaItemsByTags(items, [])).toEqual(items);
    expect(filterMediaItemsByTags(items, ['a'])).toEqual([
      createMediaItem({ id: 'asset-1', tags: ['a', 'b'] }),
      createMediaItem({ id: 'asset-2', tags: ['a'] }),
    ]);
    expect(filterMediaItemsByTags(items, ['a', 'b'])).toEqual([
      createMediaItem({ id: 'asset-1', tags: ['a', 'b'] }),
    ]);
  });
});
