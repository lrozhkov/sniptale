// @vitest-environment jsdom

import JSZip from 'jszip';
import { createSyncDownloadAllowance } from '../../../workflows/sync-transfer/native-residency';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createArchiveMemorySink } from '../../../composition/archive-transfer/test-support';
import {
  createController,
  createMediaItem,
  createScenarioItem,
  createVideoProjectItem,
  runBusyAction,
} from './test-support/index';
import { createSelectionBackupAction, createSelectionZipAction } from './selection-export';

const {
  createDirectFileSinkMock,
  downloadBlobMock,
  exportMediaHubBackupMock,
  getMediaAssetBlobMock,
  acquire,
  release,
  needs,
  start,
  wait,
  cancel,
  prepareLibraryBackupMock,
} = vi.hoisted(() => ({
  createDirectFileSinkMock: vi.fn(),
  downloadBlobMock: vi.fn(),
  exportMediaHubBackupMock: vi.fn(),
  getMediaAssetBlobMock: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  needs: vi.fn(),
  start: vi.fn(),
  wait: vi.fn(),
  cancel: vi.fn(),
  prepareLibraryBackupMock: vi.fn(),
}));

vi.mock('../../../composition/archive-transfer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/archive-transfer')>()),
  createDirectFileSink: createDirectFileSinkMock,
}));

vi.mock(
  '../../../composition/persistence/media-library/index.library.ts',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../composition/persistence/media-library/index.library.ts')
    >()),
    getMediaAssetBlob: getMediaAssetBlobMock,
  })
);

vi.mock('../../../workflows/media-hub-backup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../workflows/media-hub-backup')>()),
  exportMediaHubBackup: exportMediaHubBackupMock,
}));

vi.mock('../../../composition/persistence/assets/resource-sessions', async (original) => ({
  ...(await original<typeof import('../../../composition/persistence/assets/resource-sessions')>()),
  acquireAssetResourceSession: acquire,
}));

vi.mock('../../../workflows/sync-transfer/native-residency', async (original) => {
  const native =
    await original<typeof import('../../../workflows/sync-transfer/native-residency')>();
  return {
    ...native,
    createSyncDownloadAllowance: vi.fn(native.createSyncDownloadAllowance),
    needsNativeEditingPreparation: needs,
    isNativeEditingRootReady: async () => true,
  };
});

vi.mock('../../../platform/runtime-messaging/sync-product-client', async (original) => ({
  ...(await original<typeof import('../../../platform/runtime-messaging/sync-product-client')>()),
  createSyncProductClient: () => ({ prepareMediaOriginal: start, waitForOperation: wait, cancel }),
}));

vi.mock('../../../workflows/sync-transfer/retained-library', () => ({
  prepareLibraryBackup: prepareLibraryBackupMock,
}));

vi.mock('./shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shared')>()),
  downloadBlob: downloadBlobMock,
}));

beforeEach(() => {
  prepareLibraryBackupMock.mockReset();
  prepareLibraryBackupMock.mockResolvedValue(false);
  createDirectFileSinkMock.mockReset();
  downloadBlobMock.mockReset();
  exportMediaHubBackupMock.mockReset();
  getMediaAssetBlobMock.mockReset().mockResolvedValue(undefined);
  acquire.mockReset().mockResolvedValue({ release });
  release.mockReset().mockResolvedValue(undefined);
  needs.mockReset().mockResolvedValue(false);
  start.mockReset().mockResolvedValue({ kind: 'accepted', requestId: 'original-prepare' });
  wait.mockReset().mockResolvedValue({
    job: { state: 'ready' },
    completion: {
      kind: 'native',
      root: { rootKind: 'media', rootId: 'released' },
      originalUsage: { bytes: 8, objects: 1 },
    },
  });
  cancel.mockReset().mockResolvedValue({ kind: 'cancelled', outcome: 'refused' });
  exportMediaHubBackupMock.mockResolvedValue(undefined);
});

function createReadableBlob(value: string, type: string): Blob {
  const bytes = new TextEncoder().encode(value);
  const blob = new Blob([bytes], { type });
  Object.defineProperty(blob, 'stream', {
    configurable: true,
    value: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
  });
  return blob;
}

describe('gallery selected export modes', () => {
  it('keeps the existing portable package as the selected backup action', async () => {
    const { controller } = createController({
      selectedItems: [
        createMediaItem({
          entityId: 'asset-1',
          filename: 'asset.png',
          lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 1 },
        }),
        createMediaItem({ entityId: 'asset-2', filename: 'recording.webm' }),
        createScenarioItem({ entityId: 'scenario-1' }),
        createVideoProjectItem({ entityId: 'video-project-1' }),
      ],
    });

    await createSelectionBackupAction(controller)(runBusyAction);

    expect(exportMediaHubBackupMock).toHaveBeenCalledWith(
      expect.objectContaining({
        includeSourceMetadata: true,
        includeTelemetry: true,
        includeWebSnapshots: true,
        includeDrafts: true,
        scope: 'selected',
        selected: {
          mediaAssetIds: ['asset-1', 'asset-2'],
          scenarioProjectIds: ['scenario-1'],
          videoProjectIds: ['video-project-1'],
        },
      }),
      expect.objectContaining({
        requireSelected: true,
        filename: expect.stringMatching(/^Sniptale_media-hub-selection-backup_.*\.zip$/),
      })
    );
    expect(createDirectFileSinkMock).not.toHaveBeenCalled();
  });

  it('exports a selected project even when no media asset is selected', async () => {
    const { controller } = createController({
      selectedItems: [createVideoProjectItem({ entityId: 'video-project-1' })],
    });

    await createSelectionBackupAction(controller)(runBusyAction);

    expect(exportMediaHubBackupMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'selected',
        selected: {
          mediaAssetIds: [],
          scenarioProjectIds: [],
          videoProjectIds: ['video-project-1'],
        },
      }),
      expect.any(Object)
    );
  });

  it('writes only original asset bytes with safe unique filenames to raw ZIP', async () => {
    const output = createArchiveMemorySink();
    createDirectFileSinkMock.mockResolvedValue(output.sink);
    getMediaAssetBlobMock
      .mockResolvedValueOnce(createReadableBlob('first-original', 'image/png'))
      .mockResolvedValueOnce(createReadableBlob('second-original', 'image/png'))
      .mockResolvedValueOnce(createReadableBlob('third-original', 'video/webm'));
    const { controller } = createController({
      selectedItems: [
        createMediaItem({
          entityId: 'asset-1',
          filename: 'edited.png',
          originalFilename: '../asset.png',
        }),
        createMediaItem({
          entityId: 'asset-2',
          filename: 'renamed.png',
          originalFilename: '../asset.png',
        }),
        createMediaItem({
          entityId: 'asset-3',
          filename: 'recording.webm',
          originalFilename: 'CON',
        }),
      ],
    });

    await createSelectionZipAction(controller)(runBusyAction);

    const zip = await JSZip.loadAsync(output.bytes());
    const paths = Object.keys(zip.files);
    expect(paths).toEqual(['..-asset.png', '..-asset (2).png', '_CON']);
    await expect(zip.file('..-asset.png')?.async('text')).resolves.toBe('first-original');
    await expect(zip.file('..-asset (2).png')?.async('text')).resolves.toBe('second-original');
    await expect(zip.file('_CON')?.async('text')).resolves.toBe('third-original');
    expect(paths).not.toContain('manifest.json');
    expect(exportMediaHubBackupMock).not.toHaveBeenCalled();
    expect(createDirectFileSinkMock).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: expect.stringMatching(/^Sniptale_media-hub-assets_.*\.zip$/),
        mimeType: 'application/zip',
      })
    );
  });

  it('downloads the original file directly when one media item is selected', async () => {
    const blob = createReadableBlob('original', 'image/png');
    getMediaAssetBlobMock.mockResolvedValue(blob);
    const { controller } = createController({
      selectedItems: [
        createMediaItem({
          entityId: 'asset-1',
          filename: 'edited.png',
          originalFilename: 'capture.png',
        }),
      ],
    });

    await createSelectionZipAction(controller)(runBusyAction);

    expect(getMediaAssetBlobMock).toHaveBeenCalledWith('asset-1');
    expect(downloadBlobMock).toHaveBeenCalledWith(blob, 'capture.png', expect.any(Function));
    expect(start).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    await downloadBlobMock.mock.calls[0]![2]();
    expect(release).toHaveBeenCalledOnce();
    expect(createDirectFileSinkMock).not.toHaveBeenCalled();
  });

  it('retries one released file after a network failure and holds its reader until download cleanup', async () => {
    const blob = createReadableBlob('restored', 'image/png');
    needs.mockResolvedValue(true);
    wait.mockRejectedValueOnce(new Error('offline'));
    getMediaAssetBlobMock
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(blob);
    const { controller } = createController({
      selectedItems: [createMediaItem({ entityId: 'released' })],
    });
    const download = createSelectionZipAction(controller);
    await expect(download(runBusyAction)).rejects.toThrow('offline');
    expect(downloadBlobMock).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    await download(runBusyAction);
    expect(start.mock.calls).toEqual(Array(2).fill(['released', { bytes: 0, objects: 0 }]));
    expect(downloadBlobMock).toHaveBeenCalledExactlyOnceWith(
      blob,
      'capture.png',
      expect.any(Function)
    );
    expect(release).toHaveBeenCalledOnce();
    await downloadBlobMock.mock.calls[0]![2]();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('releases the original reader once if browser dispatch and cleanup both report a failure', async () => {
    getMediaAssetBlobMock.mockResolvedValueOnce(createReadableBlob('local', 'image/png'));
    downloadBlobMock.mockImplementationOnce((_blob, _filename, cleanup: () => Promise<void>) => {
      void cleanup();
      throw new Error('dispatch failed');
    });
    const { controller } = createController({ selectedItems: [createMediaItem()] });
    await expect(createSelectionZipAction(controller)(runBusyAction)).rejects.toThrow(
      'dispatch failed'
    );
    expect(release).toHaveBeenCalledOnce();
  });

  it('opens the picker before hydration, restores only the missing ZIP entry and releases after close', async () => {
    const output = createArchiveMemorySink();
    createDirectFileSinkMock.mockResolvedValue(output.sink);
    const close = vi.spyOn(output.sink, 'close');
    needs.mockResolvedValue(true);
    getMediaAssetBlobMock
      .mockRejectedValueOnce(new DOMException('Missing', 'NotFoundError'))
      .mockResolvedValueOnce(createReadableBlob('restored', 'image/png'))
      .mockResolvedValueOnce(createReadableBlob('resident', 'image/png'));
    const { controller } = createController({
      selectedItems: [
        createMediaItem({ entityId: 'released', originalFilename: 'one.png' }),
        createMediaItem({ entityId: 'local', originalFilename: 'two.png' }),
        createVideoProjectItem({ entityId: 'excluded-project' }),
      ],
    });
    await createSelectionZipAction(controller)(runBusyAction);
    expect(createDirectFileSinkMock).toHaveBeenCalledBefore(acquire);
    expect(acquire).toHaveBeenCalledBefore(start);
    expect(start).toHaveBeenCalledExactlyOnceWith('released', { bytes: 0, objects: 0 });
    expect(getMediaAssetBlobMock.mock.calls).toEqual([['released'], ['released'], ['local']]);
    expect(close).toHaveBeenCalledBefore(release);
    expect(release).toHaveBeenCalledOnce();
    const zip = await JSZip.loadAsync(output.bytes());
    await expect(zip.file('one.png')?.async('text')).resolves.toBe('restored');
    await expect(zip.file('two.png')?.async('text')).resolves.toBe('resident');
  });

  it('aborts an unfinished ZIP on cancellation without another selected download or a partial close', async () => {
    const output = createArchiveMemorySink();
    const abort = vi.spyOn(output.sink, 'abort');
    const close = vi.spyOn(output.sink, 'close');
    createDirectFileSinkMock.mockResolvedValue(output.sink);
    needs.mockResolvedValue(true);
    getMediaAssetBlobMock.mockResolvedValueOnce(createReadableBlob('resident', 'image/png'));
    const { controller } = createController({
      selectedItems: [
        createMediaItem({ entityId: 'local' }),
        createMediaItem({ entityId: 'released' }),
        createMediaItem({ entityId: 'next' }),
      ],
    });
    wait.mockImplementationOnce(async () => {
      controller.actions.surface.cancelActiveBackupExport();
      expect(release).not.toHaveBeenCalled();
      return { job: { state: 'interrupted' }, completion: null };
    });
    await expect(createSelectionZipAction(controller)(runBusyAction)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(cancel).toHaveBeenCalledExactlyOnceWith('original-prepare');
    expect(start).toHaveBeenCalledExactlyOnceWith('released', { bytes: 0, objects: 0 });
    expect(getMediaAssetBlobMock.mock.calls).toEqual([['local'], ['released']]);
    expect(close).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledBefore(release);
    expect(release).toHaveBeenCalledOnce();
  });

  it('starts no file reads or remote preparations after cancelling the picker', async () => {
    const { controller } = createController({
      selectedItems: [createMediaItem({ entityId: 'one' }), createMediaItem({ entityId: 'two' })],
    });
    createDirectFileSinkMock.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
    await expect(createSelectionZipAction(controller)(runBusyAction)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(getMediaAssetBlobMock).not.toHaveBeenCalled();
    expect(acquire).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it('aborts the raw archive and surfaces missing original assets', async () => {
    const output = createArchiveMemorySink();
    const abort = vi.spyOn(output.sink, 'abort');
    createDirectFileSinkMock.mockResolvedValue(output.sink);
    getMediaAssetBlobMock.mockResolvedValue(undefined);
    const { controller } = createController({
      selectedItems: [
        createMediaItem({
          entityId: 'missing',
          filename: 'missing.png',
          originalFilename: 'missing.png',
        }),
        createMediaItem({
          entityId: 'asset-2',
          filename: 'available.png',
          originalFilename: 'available.png',
        }),
      ],
    });

    await expect(createSelectionZipAction(controller)(runBusyAction)).rejects.toThrow(
      'missing.png'
    );
    expect(abort).toHaveBeenCalledOnce();
  });

  it('surfaces backup sink failures without falling back to raw ZIP', async () => {
    const { controller } = createController({
      selectedItems: [createMediaItem({ entityId: 'asset-1', filename: 'asset.png' })],
    });
    exportMediaHubBackupMock.mockRejectedValue(new Error('disk full'));

    await expect(createSelectionBackupAction(controller)(runBusyAction)).rejects.toThrow(
      'disk full'
    );
    expect(createDirectFileSinkMock).not.toHaveBeenCalled();
  });
});

it('exports the explicit preview target without changing the library selection', async () => {
  const selected = createMediaItem({ id: 'selected' });
  const target = createMediaItem({ id: 'preview' });
  const { controller } = createController({ selectedItems: [selected] });
  await createSelectionBackupAction(controller)(runBusyAction, [target]);
  expect(exportMediaHubBackupMock).toHaveBeenCalledWith(
    expect.objectContaining({
      scope: 'selected',
      selected: { mediaAssetIds: ['preview'], scenarioProjectIds: [], videoProjectIds: [] },
    }),
    expect.objectContaining({ requireSelected: true })
  );
  expect(controller.state.selection.selectedItems).toEqual([selected]);
});

it('waits one cumulative preparation for direct multi-selection before starting a readonly archive', async () => {
  let finish!: (value: boolean) => void;
  prepareLibraryBackupMock.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const { controller } = createController({
    selectedItems: [createMediaItem({ entityId: 'one' }), createMediaItem({ entityId: 'two' })],
  });
  const exporting = createSelectionBackupAction(controller)(runBusyAction);
  await Promise.resolve();
  expect(prepareLibraryBackupMock).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      scope: 'selected',
      selected: { mediaAssetIds: ['one', 'two'], scenarioProjectIds: [], videoProjectIds: [] },
    })
  );
  expect(exportMediaHubBackupMock).not.toHaveBeenCalled();
  finish(true);
  await exporting;
  expect(exportMediaHubBackupMock).toHaveBeenCalledExactlyOnceWith(
    expect.any(Object),
    expect.objectContaining({ requireSelected: true, requirePreparedNative: true })
  );
});

it('does not start a selected archive after its cumulative preparation refuses', async () => {
  prepareLibraryBackupMock.mockRejectedValueOnce(new Error('Download allowance exhausted'));
  const { controller } = createController({
    selectedItems: [createMediaItem({ entityId: 'one' })],
  });
  await expect(createSelectionBackupAction(controller)(runBusyAction)).rejects.toThrow(
    'Download allowance exhausted'
  );
  expect(exportMediaHubBackupMock).not.toHaveBeenCalled();
});

it.each([
  { maxBytes: 6, maxObjects: 4 },
  { maxBytes: 12, maxObjects: 2 },
])(
  'aborts ZIP before a third GET after one missing copy with $maxBytes bytes and $maxObjects reads',
  async (limits) => {
    const output = createArchiveMemorySink();
    const abort = vi.spyOn(output.sink, 'abort');
    const close = vi.spyOn(output.sink, 'close');
    createDirectFileSinkMock.mockResolvedValue(output.sink);
    const selection = createSyncDownloadAllowance(limits);
    vi.mocked(createSyncDownloadAllowance).mockReturnValueOnce(selection);
    const local = new Map<string, Blob>();
    getMediaAssetBlobMock.mockImplementation(async (id: string) => local.get(id));
    needs.mockImplementation(async (_root, _purpose, budget: typeof selection) => {
      budget.checkObject(3);
      return true;
    });
    const attempts: string[] = [];
    start.mockImplementation(async (id: string, previous: ReturnType<typeof selection.usage>) => {
      const current = createSyncDownloadAllowance(limits);
      current.resume(previous);
      for (const key of ['missing', 'repaired']) {
        current.reserveObject(3);
        attempts.push(id + '/' + key);
      }
      local.set(id, createReadableBlob('abc', 'image/png'));
      wait.mockResolvedValueOnce({
        job: { state: 'ready' },
        completion: {
          kind: 'native',
          root: { rootKind: 'media', rootId: id },
          originalUsage: current.usage(),
        },
      });
      return { kind: 'accepted', requestId: 'original-prepare' };
    });
    const { controller } = createController({
      selectedItems: [
        createMediaItem({ entityId: 'first' }),
        createMediaItem({ entityId: 'second' }),
      ],
    });
    await expect(createSelectionZipAction(controller)(runBusyAction)).rejects.toThrow(
      'allowance exceeded'
    );
    expect(start).toHaveBeenCalledExactlyOnceWith('first', { bytes: 0, objects: 0 });
    expect(attempts).toEqual(['first/missing', 'first/repaired']);
    expect([...local.keys()]).toEqual(['first']);
    expect(selection.usage()).toEqual({ bytes: 6, objects: 2 });
    expect(close).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledBefore(release);
    expect(release).toHaveBeenCalledOnce();
  }
);

it('passes cumulative physical reads to the next original and starts a fresh action at zero', async () => {
  const local = new Map<string, Blob>();
  needs.mockResolvedValue(true);
  getMediaAssetBlobMock.mockImplementation(async (id: string) => local.get(id));
  start.mockImplementation(async (id: string, previous: { bytes: number; objects: number }) => {
    local.set(id, createReadableBlob('abc', 'image/png'));
    const originalUsage = { bytes: previous.bytes + 6, objects: previous.objects + 2 };
    wait.mockResolvedValueOnce({
      job: { state: 'ready' },
      completion: { kind: 'native', root: { rootKind: 'media', rootId: id }, originalUsage },
    });
    return { kind: 'accepted', requestId: 'original-prepare' };
  });
  const { controller } = createController({
    selectedItems: [
      createMediaItem({ entityId: 'first' }),
      createMediaItem({ entityId: 'second' }),
    ],
  });
  const download = createSelectionZipAction(controller);
  for (let action = 0; action < 2; action++) {
    local.clear();
    createDirectFileSinkMock.mockResolvedValueOnce(createArchiveMemorySink().sink);
    await download(runBusyAction);
  }
  expect(start.mock.calls).toEqual([
    ['first', { bytes: 0, objects: 0 }],
    ['second', { bytes: 6, objects: 2 }],
    ['first', { bytes: 0, objects: 0 }],
    ['second', { bytes: 6, objects: 2 }],
  ]);
});

it('writes all descendants relative to the selected folder and preserves duplicate names', async () => {
  const { emptyFolderSnapshot } = await import('../../../features/media-hub/folders/model');
  const output = createArchiveMemorySink();
  createDirectFileSinkMock.mockResolvedValue(output.sink);
  getMediaAssetBlobMock.mockResolvedValue(createReadableBlob('original', 'image/png'));
  const { controller } = createController({ selectedItems: [createMediaItem({ id: 'outside' })] });
  const items = ['one', 'two'].map((id) => createMediaItem({ id }));
  await createSelectionZipAction(controller)(runBusyAction, {
    items,
    preserve: true,
    relativeTo: 'a',
    snapshot: {
      ...emptyFolderSnapshot(),
      folders: [
        { tree: 'files', id: 'a', name: 'Root', parentId: null, revision: '1' },
        { tree: 'files', id: 'b', name: 'Child', parentId: 'a', revision: '2' },
      ],
      placements: items.map((item) => ({
        item: { kind: 'media', id: item.id },
        folderId: 'b',
        revision: '3',
      })),
    },
  });
  const zip = await JSZip.loadAsync(output.bytes());
  expect(Object.keys(zip.files)).toEqual(['Child/capture.png', 'Child/capture (2).png']);
  expect(getMediaAssetBlobMock.mock.calls).toEqual([['one'], ['two']]);
});

it('delegates a connected ZIP only with issued revisions and never reads local files', async () => {
  const { emptyFolderSnapshot } = await import('../../../features/media-hub/folders/model');
  const read = vi.fn().mockResolvedValue({ id: 'download' });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  try {
    const { controller } = createController();
    const items = ['one', 'two'].map((id) => ({
      ...createMediaItem({ id }),
      libraryRevision: crypto.randomUUID(),
    }));
    await createSelectionZipAction(controller)(runBusyAction, {
      items,
      preserve: true,
      relativeTo: 'folder',
      snapshot: emptyFolderSnapshot(),
    });
    expect(read).toHaveBeenCalledExactlyOnceWith({
      kind: 'library-zip',
      ticket: expect.any(String),
      revision: 'initial',
      relativeTo: 'folder',
      preserve: true,
      targets: items.map((item) => ({ id: item.id, revision: item.libraryRevision })),
    });
    expect(getMediaAssetBlobMock).not.toHaveBeenCalled();
    expect(createDirectFileSinkMock).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('reports the failed member to an open folder dialog after the global banner handles it', async () => {
  const { emptyFolderSnapshot } = await import('../../../features/media-hub/folders/model');
  const output = createArchiveMemorySink();
  const close = vi.spyOn(output.sink, 'close');
  createDirectFileSinkMock.mockResolvedValue(output.sink);
  getMediaAssetBlobMock.mockResolvedValueOnce(createReadableBlob('first', 'image/png'));
  const { controller } = createController();
  const items = ['one', 'missing'].map((id) => createMediaItem({ id }));
  const banner = vi.fn();
  const report = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      banner(error);
    }
  };
  await expect(
    createSelectionZipAction(controller)(report, {
      items,
      preserve: true,
      relativeTo: null,
      snapshot: emptyFolderSnapshot(),
    })
  ).rejects.toMatchObject({ failedItemId: 'missing' });
  expect(banner).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});
