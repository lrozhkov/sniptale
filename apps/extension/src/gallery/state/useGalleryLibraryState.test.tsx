// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MediaLibraryItem } from '../../composition/persistence/media-library/contracts';
import type { maintainLibraryAssets } from '../../workflows/media-hub/maintenance';
import {
  createImageProjectItem,
  createMediaItem,
  createScenarioExportItem,
  createScenarioItem,
  createVideoProjectItem,
} from '../library/test-support/items';
import {
  createGalleryItems,
  createRemoteRootGalleryItem,
  type GalleryItem,
} from '../library/items';
import { createQuickEditProjectGalleryItem } from '../library/items/adapters';

const {
  getLibraryTrashStorageBytesMock,
  getMediaLibraryEntryMock,
  loadGalleryLibrarySnapshotMock,
  loadSyncConnectionMock,
  loadSettingsMock,
  readVideoProjectPromotionRowsMock,
  subscribeToMediaHubEventsMock,
} = vi.hoisted(() => ({
  getLibraryTrashStorageBytesMock: vi.fn(),
  getMediaLibraryEntryMock: vi.fn(),
  loadGalleryLibrarySnapshotMock: vi.fn(),
  loadSyncConnectionMock: vi.fn(),
  loadSettingsMock: vi.fn(),
  readVideoProjectPromotionRowsMock: vi.fn(),
  subscribeToMediaHubEventsMock: vi.fn(),
}));

vi.mock('../../composition/persistence/library-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/library-lifecycle')>()),
  getLibraryTrashStorageBytes: getLibraryTrashStorageBytesMock,
}));

vi.mock('../../features/media-hub/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/media-hub/events')>()),
  subscribeToMediaHubEvents: subscribeToMediaHubEventsMock,
}));

vi.mock('../../composition/persistence/media-library/index.library', () => ({
  getMediaLibraryEntry: getMediaLibraryEntryMock,
}));

vi.mock('../../composition/persistence/projects/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/projects/index')>()),
  readVideoProjectPromotionRows: readVideoProjectPromotionRowsMock,
}));

vi.mock('../../composition/persistence/remote-connection/store', () => ({
  loadSyncConnection: loadSyncConnectionMock,
}));

vi.mock('../library/snapshot', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../library/snapshot')>()),
  loadGalleryLibrarySnapshot: loadGalleryLibrarySnapshotMock,
}));

vi.mock('../../composition/persistence/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../composition/persistence/settings')>()),
  loadSettings: loadSettingsMock,
}));

const maintainLibraryAssetsMock = vi.hoisted(() =>
  vi.fn(
    async (
      _signal: AbortSignal,
      _onFailure?: () => void,
      _resumeBlockedClaim?: string
    ): ReturnType<typeof maintainLibraryAssets> => ({ kind: 'settled', waitMs: 300_000 })
  )
);
vi.mock('../../workflows/media-hub/maintenance', () => ({
  maintainLibraryAssets: maintainLibraryAssetsMock,
}));

import { useGalleryLibraryState } from './useGalleryLibraryState';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  getMediaLibraryEntryMock.mockReset();
  loadGalleryLibrarySnapshotMock.mockReset();
  loadSyncConnectionMock.mockReset().mockResolvedValue(null);
  loadSettingsMock.mockReset().mockResolvedValue(null);
  readVideoProjectPromotionRowsMock.mockReset();
  getLibraryTrashStorageBytesMock.mockResolvedValue(0);
  loadGalleryLibrarySnapshotMock.mockResolvedValue({
    estimate: { usage: 10, quota: 20 },
    nextItems: [createMediaItem({ id: 'asset-1' })],
  });
  subscribeToMediaHubEventsMock.mockImplementation((handler) => {
    (subscribeToMediaHubEventsMock as unknown as { handler?: typeof handler }).handler = handler;
    return () => undefined;
  });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderConnectedProbe(
  values: Array<ReturnType<typeof useGalleryLibraryState>>,
  handlers: {
    onBanner: (message: string) => void;
    onPreviewItemRefresh: (items: Array<{ id: string }>) => void;
    onSelectionRefresh: (items: Array<{ id: string }>) => void;
  }
) {
  function ConnectedProbe() {
    values.push(
      useGalleryLibraryState({
        onBanner: handlers.onBanner,
        onPreviewItemRefresh: handlers.onPreviewItemRefresh,
        onSelectionRefresh: handlers.onSelectionRefresh,
      })
    );
    return null;
  }

  act(() => {
    root?.render(<ConnectedProbe />);
  });
}

async function flushLibraryState() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function createSnapshotDeferred(nextItems: GalleryItem[]) {
  let resolve: () => void = () => undefined;
  const promise = new Promise<{
    estimate: { quota: number; usage: number };
    nextItems: GalleryItem[];
  }>((promiseResolve) => {
    resolve = () => promiseResolve({ estimate: { usage: 10, quota: 20 }, nextItems });
  });
  return { promise, resolve };
}

it('loads library state and reacts to media-hub events', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onBanner = vi.fn<(message: string) => void>();
  const onPreviewItemRefresh = vi.fn<(items: Array<{ id: string }>) => void>();
  const onSelectionRefresh = vi.fn<(items: Array<{ id: string }>) => void>();

  renderConnectedProbe(values, {
    onBanner,
    onPreviewItemRefresh,
    onSelectionRefresh,
  });
  await flushLibraryState();

  expect(values.at(-1)?.items).toEqual([expect.objectContaining({ id: 'asset-1' })]);
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(true);
  expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalled();
  expect(onPreviewItemRefresh).toHaveBeenCalledWith([expect.objectContaining({ id: 'asset-1' })]);
  expect(onSelectionRefresh).toHaveBeenCalledWith([expect.objectContaining({ id: 'asset-1' })]);

  const handler = (
    subscribeToMediaHubEventsMock as unknown as {
      handler: (event: { type: string; message: string }) => void;
    }
  ).handler;
  act(() => {
    handler({ type: 'library-changed', message: 'updated' });
    handler({ type: 'storage-warning', message: 'warning' });
  });
  await flushLibraryState();

  expect(onBanner).toHaveBeenCalledWith('warning');
});

function mediaWithStableLifecycle(id: string) {
  const lifecycle: Parameters<typeof createQuickEditProjectGalleryItem>[0]['lifecycle'] = {
    storageClass: 'library',
    savedAt: 1,
    updatedAt: 1,
  };
  return {
    ...createMediaItem({ id, lifecycle }),
    lifecycle,
    expiresAt: null,
  };
}

function storedMontageFixture() {
  const project = createVideoProjectItem().project;
  const media: MediaLibraryItem = {
    createdAt: 1,
    duration: 12,
    filename: 'recording.webm',
    hasThumbnail: false,
    height: 720,
    id: 'recording-alias',
    kind: 'video',
    mimeType: 'video/webm',
    originalFilename: 'recording.webm',
    size: 256,
    source: { kind: 'recording', recordingId: 'original' },
    sourceFavicon: null,
    sourceTitle: null,
    sourceUrl: null,
    tags: [],
    updatedAt: 1,
    width: 1280,
  };
  const presentation = {
    aggregateId: project.id,
    aggregateKind: 'video-project' as const,
    presentationRevision: 0,
    thumbnailBlob: new Blob(['preview']),
    updatedAt: 1,
  };
  const permanent = { storageClass: 'library' as const, updatedAt: 2, savedAt: 2 };
  const draft = { storageClass: 'temporary' as const, updatedAt: 1, savedAt: null };
  const rows = {
    project: { ...project, lifecycle: permanent },
    mediaItems: [{ ...media, lifecycle: permanent, savedIndependently: false }],
    presentation,
  };
  const draftItems = createGalleryItems({
    mediaItems: [{ ...media, lifecycle: draft }],
    videoProjects: [{ ...project, lifecycle: draft }],
    scenarioProjects: [],
    scenarioExportsByProjectId: new Map(),
    presentations: [presentation],
    thumbnailIds: new Set(),
  });
  return { draftItems, media, project, rows };
}

it('refreshes the saved Montage and retained source without reading unrelated catalogue cards', async () => {
  const { draftItems, media, project, rows } = storedMontageFixture();
  const unrelated = mediaWithStableLifecycle('other');
  loadGalleryLibrarySnapshotMock.mockResolvedValue({
    estimate: null,
    nextItems: [...draftItems, unrelated],
  });
  readVideoProjectPromotionRowsMock.mockResolvedValue(rows);
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  await act(async () => values.at(-1)?.refresh([media.id], { promotedVideoProjectId: project.id }));

  expect(readVideoProjectPromotionRowsMock).toHaveBeenCalledExactlyOnceWith(project.id, [media.id]);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
  expect(onPreviewItemRefresh).toHaveBeenLastCalledWith(
    expect.arrayContaining([
      expect.objectContaining({ entityId: project.id, lifecycle: rows.project.lifecycle }),
      expect.objectContaining({
        id: media.id,
        savedIndependently: false,
        lifecycle: rows.mediaItems[0]!.lifecycle,
      }),
    ])
  );
  expect(values.at(-1)?.items.at(-1)).toBe(unrelated);
});

it('refreshes other draft deadlines against current retention when promoting a stored Montage', async () => {
  const { draftItems, media, project, rows } = storedMontageFixture();
  const draft = {
    ...mediaWithStableLifecycle('other-draft'),
    lifecycle: { storageClass: 'temporary' as const, updatedAt: 10, savedAt: null },
    expiresAt: 10 + 30 * 86_400_000,
  };
  loadGalleryLibrarySnapshotMock.mockResolvedValue({
    estimate: null,
    nextItems: [...draftItems, draft],
  });
  readVideoProjectPromotionRowsMock.mockResolvedValue(rows);
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  loadSettingsMock.mockResolvedValueOnce({
    localStoragePolicy: { cleanupEnabled: true, draftRetentionDays: 7 },
  });
  await act(async () => values.at(-1)?.refresh([media.id], { promotedVideoProjectId: project.id }));

  expect(values.at(-1)?.items.at(-1)?.expiresAt).toBe(10 + 7 * 86_400_000);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it('discards an in-flight Montage read when a later catalogue event moves the project to Trash', async () => {
  const { draftItems, media, project, rows } = storedMontageFixture();
  const trashed = draftItems.map((item) =>
    item.entityId === project.id
      ? { ...item, lifecycle: { ...rows.project.lifecycle, trashedAt: 3 } }
      : item
  );
  loadGalleryLibrarySnapshotMock
    .mockResolvedValueOnce({ estimate: null, nextItems: draftItems })
    .mockResolvedValueOnce({ estimate: null, nextItems: trashed });
  const delayed = Promise.withResolvers<typeof rows>();
  readVideoProjectPromotionRowsMock.mockReturnValueOnce(delayed.promise);
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  act(() => {
    void values.at(-1)?.refresh([media.id], { promotedVideoProjectId: project.id });
  });
  await flushLibraryState();
  expect(readVideoProjectPromotionRowsMock).toHaveBeenCalledOnce();
  act(() => {
    void values.at(-1)?.refresh();
  });
  delayed.resolve(rows);
  await flushLibraryState();

  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
  expect(onPreviewItemRefresh).toHaveBeenCalledTimes(2);
  expect(values.at(-1)?.items).toEqual(trashed);
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  });
});

it.each(['missing', 'recreated', 'trashed'] as const)(
  'rebuilds the catalogue when the project from a promotion acknowledgement is %s',
  async (state) => {
    const { draftItems, media, project, rows } = storedMontageFixture();
    const nextRows =
      state === 'missing'
        ? null
        : state === 'recreated'
          ? { ...rows, project: { ...rows.project, createdAt: 3 } }
          : {
              ...rows,
              project: { ...rows.project, lifecycle: { ...rows.project.lifecycle, trashedAt: 3 } },
            };
    readVideoProjectPromotionRowsMock.mockResolvedValue(nextRows);
    const finalItems = [mediaWithStableLifecycle('current-full-snapshot')];
    loadGalleryLibrarySnapshotMock
      .mockResolvedValueOnce({ estimate: null, nextItems: draftItems })
      .mockResolvedValueOnce({ estimate: null, nextItems: finalItems });
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();

    await act(async () =>
      values.at(-1)?.refresh([media.id], { promotedVideoProjectId: project.id })
    );

    expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
    expect(values.at(-1)?.items).toEqual(finalItems);
  }
);

function emitMetadataChange(...assetIds: string[]) {
  emitMediaRowChange('media-metadata', ...assetIds);
}

function emitMediaRowChange(scope: string, ...assetIds: string[]) {
  const handler = (
    subscribeToMediaHubEventsMock as unknown as { handler: (event: unknown) => void }
  ).handler;
  handler({
    type: 'library-changed',
    reason: 'update',
    scope,
    assetIds,
    timestamp: 2,
  });
}

it('reconciles a moved and restored media card and Trash bytes without a full catalogue read', async () => {
  const active = mediaWithStableLifecycle('asset-1');
  const trashed = { ...active, lifecycle: { ...active.lifecycle!, trashedAt: 2 } };
  loadGalleryLibrarySnapshotMock.mockResolvedValue({ estimate: null, nextItems: [active] });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  getMediaLibraryEntryMock.mockResolvedValueOnce(trashed);
  getLibraryTrashStorageBytesMock.mockResolvedValueOnce(40);
  act(() => emitMediaRowChange('media-lifecycle', active.id));
  await flushLibraryState();
  expect(values.at(-1)?.items[0]?.lifecycle).toEqual(trashed.lifecycle);
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 40 });
  });
  getMediaLibraryEntryMock.mockResolvedValueOnce(active);
  act(() => emitMediaRowChange('media-lifecycle', active.id));
  await flushLibraryState();
  expect(values.at(-1)?.items[0]?.lifecycle).toEqual(active.lifecycle);
  expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  expect(getLibraryTrashStorageBytesMock).toHaveBeenCalledOnce();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it.each(['connected', 'unavailable'])(
  'refreshes the full catalogue when the current Sync connection is %s',
  async (connection) => {
    const active = mediaWithStableLifecycle('asset-1');
    const trashed = { ...active, lifecycle: { ...active.lifecycle!, trashedAt: 2 } };
    loadGalleryLibrarySnapshotMock
      .mockResolvedValueOnce({ estimate: null, nextItems: [active] })
      .mockResolvedValueOnce({ estimate: null, nextItems: [trashed] });
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();
    if (connection === 'connected') loadSyncConnectionMock.mockResolvedValueOnce({});
    else loadSyncConnectionMock.mockRejectedValueOnce(new Error('Connection unavailable'));
    getMediaLibraryEntryMock.mockResolvedValueOnce(trashed);

    act(() => emitMediaRowChange('media-lifecycle', active.id));
    await flushLibraryState();

    expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
    expect(getMediaLibraryEntryMock).not.toHaveBeenCalled();
    expect(values.at(-1)?.items[0]?.lifecycle).toEqual(trashed.lifecycle);
    await vi.waitFor(async () => {
      await flushLibraryState();
      expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
    });
  }
);

it('clears prior Sync cards on a lifecycle refresh after the connection was removed', async () => {
  const active = mediaWithStableLifecycle('asset-1');
  const trashed = { ...active, lifecycle: { ...active.lifecycle!, trashedAt: 2 } };
  const remote = createRemoteRootGalleryItem({
    source: 'remote',
    tags: [],
    label: 'Remote image',
    kind: 'image',
    mimeType: 'image/png',
    size: 256,
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    unavailable: false,
    deleted: false,
    selection: {
      rootKind: 'media',
      rootId: 'remote-image',
      operationId: 'operation-1',
      sourceDigest: 'a'.repeat(64),
    },
  });
  loadGalleryLibrarySnapshotMock
    .mockResolvedValueOnce({ estimate: null, nextItems: [active, remote] })
    .mockResolvedValueOnce({ estimate: null, nextItems: [trashed] });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(values.at(-1)?.items).toEqual([active, remote]);
  getMediaLibraryEntryMock.mockResolvedValueOnce(trashed);

  act(() => emitMediaRowChange('media-lifecycle', active.id));
  await flushLibraryState();

  expect(values.at(-1)?.items).toEqual([trashed]);
  expect(getMediaLibraryEntryMock).not.toHaveBeenCalled();
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  });
});

it('reconciles a linked legacy Quick Edit name when a rename overlaps a move', async () => {
  const active = mediaWithStableLifecycle('asset-1');
  const project = createQuickEditProjectGalleryItem({
    aggregateId: active.id,
    name: active.filename,
    lifecycle: active.lifecycle,
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    source: null,
    unavailableReason: 'invalid-workspace',
  });
  const renamed = {
    ...active,
    filename: 'Renamed.mp4',
    lifecycle: { ...active.lifecycle!, trashedAt: 2 },
  };
  const updatedProject = createQuickEditProjectGalleryItem({
    ...project.project,
    name: renamed.filename,
  });
  loadGalleryLibrarySnapshotMock
    .mockResolvedValueOnce({ estimate: null, nextItems: [active, project] })
    .mockResolvedValueOnce({ estimate: null, nextItems: [renamed, updatedProject] });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const binding = Promise.withResolvers<null>();
  loadSyncConnectionMock.mockReturnValueOnce(binding.promise);
  getMediaLibraryEntryMock.mockResolvedValueOnce(renamed);
  act(() => emitMediaRowChange('media-lifecycle', active.id));
  await flushLibraryState();
  expect(loadSyncConnectionMock).toHaveBeenCalledOnce();
  act(() => emitMediaRowChange('media-metadata', active.id));
  await act(async () => binding.resolve(null));

  expect(values.at(-1)?.items).toEqual([renamed, updatedProject]);
  expect(getMediaLibraryEntryMock).not.toHaveBeenCalled();
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  });
});

it('replaces obsolete Trash bytes after a move and restore leave the card unchanged', async () => {
  const active = mediaWithStableLifecycle('active');
  const existing = mediaWithStableLifecycle('existing');
  const trashed = { ...existing, lifecycle: { ...existing.lifecycle!, trashedAt: 1 } };
  const obsoleteUsage = Promise.withResolvers<number>();
  getLibraryTrashStorageBytesMock
    .mockReturnValueOnce(obsoleteUsage.promise)
    .mockResolvedValueOnce(40);
  loadGalleryLibrarySnapshotMock.mockResolvedValue({
    estimate: null,
    nextItems: [active, trashed],
  });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  await vi.waitFor(() => expect(getLibraryTrashStorageBytesMock).toHaveBeenCalledOnce());

  const moved = Promise.withResolvers<typeof active>();
  getMediaLibraryEntryMock.mockReturnValueOnce(moved.promise).mockResolvedValueOnce(active);
  act(() => emitMediaRowChange('media-lifecycle', active.id));
  await flushLibraryState();
  expect(getMediaLibraryEntryMock).toHaveBeenCalledExactlyOnceWith(active.id);
  act(() => emitMediaRowChange('media-lifecycle', active.id));

  await act(async () => obsoleteUsage.resolve(140));
  expect(values.at(-1)?.trashUsage).not.toEqual({ status: 'ready', bytes: 140 });
  await act(async () =>
    moved.resolve({ ...active, lifecycle: { ...active.lifecycle!, trashedAt: 2 } })
  );
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 40 });
  });
  expect(values.at(-1)?.items).toEqual([active, trashed]);
  expect(getLibraryTrashStorageBytesMock).toHaveBeenCalledTimes(2);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it('recomputes the retention deadline when an ordinary draft is restored', async () => {
  const initial = mediaWithStableLifecycle('draft');
  const trashed = {
    ...initial,
    lifecycle: { storageClass: 'temporary' as const, updatedAt: 1, savedAt: null, trashedAt: 2 },
  };
  loadGalleryLibrarySnapshotMock.mockResolvedValue({ estimate: null, nextItems: [trashed] });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  getMediaLibraryEntryMock.mockResolvedValueOnce({
    ...initial,
    lifecycle: { storageClass: 'temporary', updatedAt: 10, savedAt: null },
  });
  await act(async () => values.at(-1)?.refresh([initial.id], 'lifecycle'));
  expect(values.at(-1)?.items[0]?.expiresAt).toBe(10 + 30 * 86_400_000);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it('recalculates visible draft deadlines when the retention policy changes before a restore', async () => {
  const active = mediaWithStableLifecycle('asset-1');
  const trashed = { ...active, lifecycle: { ...active.lifecycle!, trashedAt: 2 } };
  const draft = {
    ...mediaWithStableLifecycle('draft'),
    lifecycle: { storageClass: 'temporary' as const, updatedAt: 10, savedAt: null },
    expiresAt: 10 + 30 * 86_400_000,
  };
  loadGalleryLibrarySnapshotMock.mockResolvedValue({
    estimate: null,
    nextItems: [trashed, draft],
  });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  });
  loadSettingsMock.mockResolvedValueOnce({
    localStoragePolicy: { cleanupEnabled: true, draftRetentionDays: 7 },
  });
  getMediaLibraryEntryMock.mockResolvedValueOnce(active);

  await act(async () => values.at(-1)?.refresh([active.id], 'lifecycle'));

  expect(values.at(-1)?.items[0]?.lifecycle).toEqual(active.lifecycle);
  expect(values.at(-1)?.items[1]?.expiresAt).toBe(10 + 7 * 86_400_000);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it('uses a current single media row for a metadata event without rereading the catalogue', async () => {
  const original = mediaWithStableLifecycle('asset-1');
  const sibling = mediaWithStableLifecycle('asset-2');
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: null,
    nextItems: [original, sibling],
  });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  const onSelectionRefresh = vi.fn();
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh,
  });
  await flushLibraryState();

  getMediaLibraryEntryMock.mockResolvedValue({
    ...original,
    filename: 'renamed.png',
    tags: ['updated'],
    updatedAt: 2,
  });
  act(() => emitMetadataChange('asset-1'));
  await flushLibraryState();

  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(1);
  expect(getMediaLibraryEntryMock).toHaveBeenCalledExactlyOnceWith('asset-1');
  const refreshed = values.at(-1)?.items;
  expect(refreshed?.[0]).toEqual(
    expect.objectContaining({ filename: 'renamed.png', tags: ['updated'] })
  );
  expect(refreshed?.[1]).toBe(sibling);
  expect(onPreviewItemRefresh).toHaveBeenLastCalledWith(refreshed);
  expect(onSelectionRefresh).toHaveBeenLastCalledWith(refreshed);
});

it('reconciles an Originals claim and current draft policy without rereading a linked Image project', async () => {
  const project = createImageProjectItem();
  const original = {
    ...mediaWithStableLifecycle(project.project.sourceMediaId),
    savedIndependently: true,
  };
  const retained = { ...original, savedIndependently: false };
  const resaved = { ...original, originalSaveId: '1803c9b9-7ea5-4435-9167-8c30f20b7541' };
  const draft = {
    ...mediaWithStableLifecycle('other-draft'),
    lifecycle: { storageClass: 'temporary' as const, updatedAt: 10, savedAt: null },
    expiresAt: 10 + 30 * 86_400_000,
  };
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: null,
    nextItems: [original, project, draft],
  });
  getMediaLibraryEntryMock.mockResolvedValueOnce(retained).mockResolvedValueOnce(resaved);
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  loadSettingsMock.mockResolvedValue({
    localStoragePolicy: { cleanupEnabled: true, draftRetentionDays: 7 },
  });
  act(() => emitMetadataChange(original.id));
  await flushLibraryState();
  expect(onPreviewItemRefresh).toHaveBeenLastCalledWith([
    expect.objectContaining({ id: original.id, savedIndependently: false }),
    project,
    expect.objectContaining({ id: draft.id, expiresAt: 10 + 7 * 86_400_000 }),
  ]);
  expect(values.at(-1)?.items[1]).toBe(project);

  await act(async () => values.at(-1)?.refresh([original.id]));
  expect(values.at(-1)?.items[0]).toMatchObject({
    savedIndependently: true,
    originalSaveId: resaved.originalSaveId,
  });
  expect(getMediaLibraryEntryMock.mock.calls).toEqual([[original.id], [original.id]]);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it('discards a delayed Originals removal result when a later save refresh is queued', async () => {
  const original = { ...mediaWithStableLifecycle('asset-1'), savedIndependently: true };
  const delayed = Promise.withResolvers<typeof original>();
  const resaved = { ...original, originalSaveId: '1803c9b9-7ea5-4435-9167-8c30f20b7541' };
  getMediaLibraryEntryMock.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(resaved);
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({ estimate: null, nextItems: [original] });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  act(() => emitMetadataChange(original.id));
  await flushLibraryState();
  expect(getMediaLibraryEntryMock).toHaveBeenCalledExactlyOnceWith(original.id);
  act(() => emitMetadataChange(original.id));
  await act(async () => delayed.resolve({ ...original, savedIndependently: false }));

  expect(values.at(-1)?.items[0]).toMatchObject({ originalSaveId: resaved.originalSaveId });
  expect(
    values.some((value) =>
      value.items.some((item) => item.type === 'media' && item.savedIndependently === false)
    )
  ).toBe(false);
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it.each([
  'claim',
  'linked Image metadata',
  'unreadable Sync',
  'cached remote after disconnect',
] as const)(
  'rebuilds the catalogue when a scoped update can change the remote projection: %s',
  async (change) => {
    const project = createImageProjectItem();
    const original = {
      ...mediaWithStableLifecycle(project.project.sourceMediaId),
      savedIndependently: true,
    };
    const updated =
      change === 'linked Image metadata'
        ? { ...original, tags: ['updated'] }
        : { ...original, savedIndependently: false };
    const remote = createRemoteRootGalleryItem({
      source: 'remote',
      tags: [],
      label: 'Published original',
      kind: 'image',
      mimeType: 'image/png',
      size: 256,
      createdAt: 1,
      updatedAt: 2,
      conflict: false,
      unavailable: false,
      deleted: false,
      selection: {
        rootKind: 'media',
        rootId: original.id,
        operationId: 'published-head',
        sourceDigest: 'a'.repeat(64),
      },
    });
    const linked = change === 'linked Image metadata' ? [project] : [];
    const disconnected = change === 'cached remote after disconnect';
    const before = [original, ...linked, ...(disconnected ? [remote] : [])];
    const after = [updated, ...linked, ...(disconnected ? [] : [remote])];
    loadGalleryLibrarySnapshotMock
      .mockResolvedValueOnce({ estimate: null, nextItems: before })
      .mockResolvedValueOnce({ estimate: null, nextItems: after });
    getMediaLibraryEntryMock.mockResolvedValue(updated);
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();

    if (change === 'unreadable Sync') {
      loadSyncConnectionMock.mockRejectedValueOnce(new Error('Connection unavailable'));
    } else if (!disconnected) {
      loadSyncConnectionMock.mockResolvedValueOnce({});
    }
    await act(async () => values.at(-1)?.refresh([original.id]));

    expect(getMediaLibraryEntryMock).toHaveBeenCalledExactlyOnceWith(original.id);
    expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
    expect(values.at(-1)?.items).toEqual(after);
  }
);

it.each(['media-metadata', 'media-lifecycle'])(
  'retains both row identities when a later metadata write interrupts %s',
  async (scope) => {
    const first = mediaWithStableLifecycle('asset-1');
    const second = mediaWithStableLifecycle('asset-2');
    const delayed = Promise.withResolvers<typeof first>();
    getMediaLibraryEntryMock
      .mockImplementation((id: string) =>
        Promise.resolve(
          id === first.id
            ? {
                ...first,
                filename: 'latest.png',
                updatedAt: 3,
                ...(scope === 'media-lifecycle'
                  ? { lifecycle: { ...first.lifecycle!, trashedAt: 3 } }
                  : {}),
              }
            : { ...second, filename: 'second.png', updatedAt: 2 }
        )
      )
      .mockReturnValueOnce(delayed.promise);
    loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
      estimate: null,
      nextItems: [first, second],
    });
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();

    act(() => emitMediaRowChange(scope, first.id));
    await flushLibraryState();
    expect(getMediaLibraryEntryMock).toHaveBeenCalledExactlyOnceWith(first.id);
    act(() => emitMetadataChange(second.id));
    await act(async () => delayed.resolve({ ...first, filename: 'stale.png', updatedAt: 2 }));

    expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(1);
    expect(values.at(-1)?.items.map((item) => item.filename)).toEqual(['latest.png', 'second.png']);
    expect(values.at(-1)?.items[0]?.lifecycle?.trashedAt).toBe(
      scope === 'media-lifecycle' ? 3 : undefined
    );
    expect(values.some((value) => value.items.some((item) => item.filename === 'stale.png'))).toBe(
      false
    );
  }
);

it.each(['media-metadata', 'media-lifecycle'])(
  'rereads the catalogue for a linked Image project on %s',
  async (scope) => {
    const project = createImageProjectItem();
    const original = mediaWithStableLifecycle(project.project.sourceMediaId);
    const updated = { ...project, filename: 'renamed original.png' };
    const renamedOriginal = { ...original, filename: updated.filename };
    getMediaLibraryEntryMock.mockResolvedValue(renamedOriginal);
    loadGalleryLibrarySnapshotMock
      .mockResolvedValueOnce({ estimate: null, nextItems: [original, project] })
      .mockResolvedValueOnce({ estimate: null, nextItems: [renamedOriginal, updated] });
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();

    act(() => emitMediaRowChange(scope, original.id));
    await flushLibraryState();

    expect(getMediaLibraryEntryMock).toHaveBeenCalledTimes(scope === 'media-metadata' ? 1 : 0);
    expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
    expect(values.at(-1)?.items[1]).toBe(updated);
  }
);

it('does not reapply an old metadata row after a subsequent catalogue invalidation', async () => {
  const original = mediaWithStableLifecycle('asset-1');
  const row = Promise.withResolvers<typeof original>();
  getMediaLibraryEntryMock.mockReturnValueOnce(row.promise);
  loadGalleryLibrarySnapshotMock
    .mockResolvedValueOnce({ estimate: null, nextItems: [original] })
    .mockResolvedValueOnce({ estimate: null, nextItems: [] });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  act(() => emitMetadataChange(original.id));
  await flushLibraryState();
  expect(getMediaLibraryEntryMock).toHaveBeenCalledExactlyOnceWith(original.id);
  const invalidation = values.at(-1)?.refresh();
  await act(async () => {
    row.resolve({ ...original, filename: 'stale.png', updatedAt: 2 });
    await invalidation;
  });

  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
  expect(values.at(-1)?.items).toEqual([]);
  expect(values.some((value) => value.items.some((item) => item.filename === 'stale.png'))).toBe(
    false
  );
});

it('falls back to the catalogue after a failed row read and supports a later retry', async () => {
  const original = mediaWithStableLifecycle('asset-1');
  const updated = { ...original, filename: 'saved.png', updatedAt: 2 };
  loadGalleryLibrarySnapshotMock
    .mockResolvedValueOnce({ estimate: null, nextItems: [original] })
    .mockResolvedValueOnce({ estimate: null, nextItems: [updated] });
  getMediaLibraryEntryMock
    .mockRejectedValueOnce(new Error('Read failed'))
    .mockResolvedValueOnce({ ...updated, tags: ['retried'], updatedAt: 3 });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onBanner = vi.fn();
  renderConnectedProbe(values, {
    onBanner,
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  act(() => emitMetadataChange(original.id));
  await flushLibraryState();
  expect(values.at(-1)?.items[0]).toBe(updated);
  act(() => emitMetadataChange(original.id));
  await flushLibraryState();

  expect(onBanner).not.toHaveBeenCalled();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(2);
  expect(values.at(-1)?.items[0]?.tags).toEqual(['retried']);
});

it.each(['failed', 'degraded'])(
  'retries a %s catalogue when the next request only changes media metadata',
  async (outcome) => {
    const original = mediaWithStableLifecycle('asset-1');
    const other = mediaWithStableLifecycle('asset-2');
    const updated = { ...original, filename: 'renamed.png', updatedAt: 2 };
    loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
      estimate: null,
      nextItems: [original, other],
    });
    if (outcome === 'failed') {
      loadGalleryLibrarySnapshotMock.mockRejectedValueOnce(new Error('Catalogue unavailable'));
    } else {
      loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
        estimate: null,
        nextItems: [original, other],
        remoteUnavailable: true,
      });
    }
    loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({ estimate: null, nextItems: [updated] });
    getMediaLibraryEntryMock.mockResolvedValue(updated);
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    const onBanner = vi.fn();
    renderConnectedProbe(values, {
      onBanner,
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();
    await act(async () => values.at(-1)?.refresh());
    expect(onBanner).toHaveBeenCalledOnce();
    expect(values.at(-1)?.items).toEqual([original, other]);

    act(() => emitMetadataChange(original.id));
    await flushLibraryState();

    expect(getMediaLibraryEntryMock).not.toHaveBeenCalled();
    expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(3);
    expect(values.at(-1)?.items).toEqual([updated]);
  }
);

it('reconciles a mounted library when its tab regains focus', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const initialReads = loadGalleryLibrarySnapshotMock.mock.calls.length;
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 10, quota: 20 },
    nextItems: [createMediaItem({ id: 'asset-1', presentationRevision: 2, workspaceRevision: 2 })],
  });
  act(() => window.dispatchEvent(new Event('focus')));
  await flushLibraryState();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(initialReads + 1);
  expect(values.at(-1)?.items[0]).toEqual(
    expect.objectContaining({ presentationRevision: 2, workspaceRevision: 2 })
  );
});

it('reports library refresh failures through the gallery banner without throwing', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onBanner = vi.fn<(message: string) => void>();

  loadGalleryLibrarySnapshotMock.mockRejectedValueOnce(new Error('snapshot failed'));

  renderConnectedProbe(values, {
    onBanner,
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  expect(values.at(-1)?.isLoading).toBe(false);
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(false);
  expect(values.at(-1)?.items).toEqual([]);
  expect(onBanner).toHaveBeenCalledWith(expect.any(String));

  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 0, quota: 20 },
    nextItems: [],
  });
  await act(async () => values.at(-1)?.refresh());
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(true);
  expect(values.at(-1)?.items).toEqual([]);

  loadGalleryLibrarySnapshotMock.mockRejectedValueOnce(new Error('later snapshot failed'));
  await act(async () => values.at(-1)?.refresh());
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(true);
  expect(values.at(-1)?.items).toEqual([]);
});

it('accepts readiness only from the winning successful refresh epoch', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const initialRefresh = createSnapshotDeferred([createMediaItem({ id: 'stale-asset' })]);
  loadGalleryLibrarySnapshotMock.mockReturnValueOnce(initialRefresh.promise);
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(false);

  loadGalleryLibrarySnapshotMock.mockRejectedValueOnce(new Error('winning refresh failed'));
  let queued: Promise<void> | undefined;
  act(() => {
    queued = values.at(-1)?.refresh();
  });
  await act(async () => {
    initialRefresh.resolve();
    await queued;
  });
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(false);
  expect(values.at(-1)?.items).toEqual([]);

  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 0, quota: 20 },
    nextItems: [],
  });
  await act(async () => values.at(-1)?.refresh());
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(true);
});

it('ignores an in-flight snapshot when a newer direct refresh was requested', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const firstRefresh = createSnapshotDeferred([createMediaItem({ id: 'stale-asset' })]);
  const secondRefresh = createSnapshotDeferred([createMediaItem({ id: 'fresh-asset' })]);

  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(true);

  loadGalleryLibrarySnapshotMock
    .mockReturnValueOnce(firstRefresh.promise)
    .mockReturnValueOnce(secondRefresh.promise);

  act(() => {
    void values.at(-1)?.refresh();
  });
  await flushLibraryState();
  act(() => {
    void values.at(-1)?.refresh();
  });
  await act(async () => firstRefresh.resolve());
  expect(values.at(-1)?.items[0]?.id).toBe('asset-1');
  await act(async () => secondRefresh.resolve());
  expect(values.at(-1)?.items).toEqual([expect.objectContaining({ id: 'fresh-asset' })]);
  expect(values.at(-1)?.hasLoadedLibrarySnapshot).toBe(true);
});

it('updates advisory Trash size after the item snapshot and ignores stale byte reads', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const trashed = createMediaItem({
    id: 'trashed',
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1, trashedAt: 0 },
  });
  loadGalleryLibrarySnapshotMock.mockResolvedValue({
    estimate: { usage: 10, quota: 20 },
    nextItems: [trashed],
  });
  let resolveOld: (value: number) => void = () => undefined;
  getLibraryTrashStorageBytesMock.mockReturnValueOnce(
    new Promise<number>((resolve) => {
      resolveOld = resolve;
    })
  );
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(values.at(-1)?.items).toEqual([trashed]);
  expect(values.at(-1)?.trashUsage).toEqual({ status: 'loading' });
  await vi.waitFor(() =>
    expect(getLibraryTrashStorageBytesMock).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
    })
  );

  getLibraryTrashStorageBytesMock.mockResolvedValueOnce(42);
  await act(async () => values.at(-1)?.refresh());
  await flushLibraryState();
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 42 });
  });

  await act(async () => resolveOld(99));
  expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 42 });

  const usageReads = getLibraryTrashStorageBytesMock.mock.calls.length;
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 0, quota: 20 },
    nextItems: [],
  });
  await act(async () => values.at(-1)?.refresh());
  expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 0 });
  expect(getLibraryTrashStorageBytesMock).toHaveBeenCalledTimes(usageReads);

  getLibraryTrashStorageBytesMock.mockRejectedValueOnce(new Error('usage unavailable'));
  await act(async () => values.at(-1)?.refresh());
  await flushLibraryState();
  expect(values.at(-1)?.items).toEqual([trashed]);
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'unavailable' });
  });
});

it('keeps gallery items stable when a background refresh returns an equivalent snapshot', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn<(items: Array<{ id: string }>) => void>();
  const onSelectionRefresh = vi.fn<(items: Array<{ id: string }>) => void>();

  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh,
  });
  await flushLibraryState();

  const initialItems = values.at(-1)?.items;
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 10, quota: 20 },
    nextItems: [createMediaItem({ id: 'asset-1' })],
  });

  await act(async () => {
    await values.at(-1)?.refresh();
  });

  expect(values.at(-1)?.items).toBe(initialItems);
  expect(onPreviewItemRefresh).toHaveBeenCalledTimes(1);
  expect(onSelectionRefresh).toHaveBeenCalledTimes(1);
});

async function verifyUiSignificantItemChange(initial: GalleryItem, changed: GalleryItem) {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  const onSelectionRefresh = vi.fn();
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 10, quota: 20 },
    nextItems: [initial],
  });
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh,
  });
  await flushLibraryState();
  const initialItems = values.at(-1)?.items;

  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 10, quota: 20 },
    nextItems: [changed],
  });
  await act(async () => values.at(-1)?.refresh());

  expect(values.at(-1)?.items).not.toBe(initialItems);
  expect(onPreviewItemRefresh).toHaveBeenCalledTimes(2);
  expect(onSelectionRefresh).toHaveBeenCalledTimes(2);
}

function createScenarioItemWithProjectUpdatedAt(updatedAt: number) {
  const item = createScenarioItem();
  return createScenarioItem({ project: { ...item.project, updatedAt } });
}

it.each([
  [
    'media content state',
    createMediaItem({ imageContentState: 'original' }),
    createMediaItem({ imageContentState: 'edited' }),
  ],
  [
    'media source identity',
    createMediaItem({ source: { kind: 'recording', recordingId: 'recording-1' } }),
    createMediaItem({ source: { kind: 'recording', recordingId: 'recording-2' } }),
  ],
  [
    'project export source identity',
    createMediaItem({
      source: { kind: 'project-export', exportId: 'export-1', projectId: 'project-1' },
    }),
    createMediaItem({
      source: { kind: 'project-export', exportId: 'export-2', projectId: 'project-1' },
    }),
  ],
  [
    'recording group presentation',
    createMediaItem({
      recordingGroupView: {
        groupId: 'group-1',
        memberCount: 2,
        order: 0,
        projectId: 'project-1',
        projectName: 'Before',
        role: 'display',
        sourceLabel: 'Display',
      },
    }),
    createMediaItem({
      recordingGroupView: {
        groupId: 'group-1',
        memberCount: 2,
        order: 0,
        projectId: 'project-1',
        projectName: 'After',
        role: 'display',
        sourceLabel: 'Display',
      },
    }),
  ],
  ['tag projection', createMediaItem({ tags: ['before'] }), createMediaItem({ tags: ['after'] })],
  [
    'lifecycle projection',
    createMediaItem({ lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 1 } }),
    createMediaItem({ lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 2 } }),
  ],
  [
    'independent original claim',
    { ...createMediaItem(), savedIndependently: false },
    { ...createMediaItem(), savedIndependently: true },
  ],
  [
    'scenario project revision',
    createScenarioItemWithProjectUpdatedAt(1),
    createScenarioItemWithProjectUpdatedAt(2),
  ],
  [
    'scenario export format',
    createScenarioExportItem({ format: 'html' }),
    createScenarioExportItem({ format: 'markdown' }),
  ],
  [
    'video project availability',
    createVideoProjectItem({ unavailableReason: null }),
    createVideoProjectItem({ unavailableReason: 'invalid' }),
  ],
] as const)('refreshes selection and preview for a changed %s', async (_name, initial, changed) => {
  await verifyUiSignificantItemChange(initial, changed);
});

it("does not traverse an equivalent item's unrelated large nested graph", async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onBanner = vi.fn();
  const onPreviewItemRefresh = vi.fn();
  const createItemWithUnrelatedGraph = () => {
    const item = createMediaItem();
    Object.defineProperty(item, 'unrelatedLargeGraph', {
      enumerable: true,
      get: () => {
        throw new Error('unrelated graph was traversed');
      },
    });
    return item;
  };
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 10, quota: 20 },
    nextItems: [createItemWithUnrelatedGraph()],
  });
  renderConnectedProbe(values, {
    onBanner,
    onPreviewItemRefresh,
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const initialItems = values.at(-1)?.items;

  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: { usage: 10, quota: 20 },
    nextItems: [createItemWithUnrelatedGraph()],
  });
  await act(async () => values.at(-1)?.refresh());

  expect(values.at(-1)?.items).toBe(initialItems);
  expect(onBanner).not.toHaveBeenCalled();
  expect(onPreviewItemRefresh).toHaveBeenCalledOnce();
});

it.each(['reject', 'empty'] as const)(
  'ignores old usage completion after a newer %s refresh',
  async (outcome) => {
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    const trashed = createMediaItem({
      id: 'trash',
      lifecycle: {
        storageClass: 'library',
        savedAt: 1,
        updatedAt: 1,
        trashedAt: 0,
      },
    });
    loadGalleryLibrarySnapshotMock.mockResolvedValue({
      estimate: { usage: 0, quota: 20 },
      nextItems: [trashed],
    });
    let resolveOld: (value: number) => void = () => undefined;
    let rejectOld: (reason: Error) => void = () => undefined;
    getLibraryTrashStorageBytesMock.mockReturnValueOnce(
      new Promise<number>((resolve, reject) => {
        resolveOld = resolve;
        rejectOld = reject;
      })
    );
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();
    await vi.waitFor(() => expect(getLibraryTrashStorageBytesMock).toHaveBeenCalledOnce());
    if (outcome === 'empty')
      loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
        estimate: { usage: 0, quota: 20 },
        nextItems: [],
      });
    else getLibraryTrashStorageBytesMock.mockResolvedValueOnce(42);
    await act(async () => values.at(-1)?.refresh());
    await flushLibraryState();
    const expected = { status: 'ready', bytes: outcome === 'empty' ? 0 : 42 };
    await vi.waitFor(async () => {
      await flushLibraryState();
      expect(values.at(-1)?.trashUsage).toEqual(expected);
    });
    await act(async () => {
      if (outcome === 'empty') resolveOld(99);
      else rejectOld(new Error('stale read failed'));
    });
    expect(values.at(-1)?.trashUsage).toEqual(expected);
  }
);

it('coalesces focus and visibility notifications and reloads once after changes during a read', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const initial = loadGalleryLibrarySnapshotMock.mock.calls.length;
  const pending = createSnapshotDeferred([createMediaItem({ id: 'before-change' })]);
  loadGalleryLibrarySnapshotMock.mockReturnValueOnce(pending.promise);
  act(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await flushLibraryState();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(initial + 1);
  act(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('focus'));
  });
  await flushLibraryState();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(initial + 1);
  const latest = createSnapshotDeferred([createMediaItem({ id: 'after-change' })]);
  loadGalleryLibrarySnapshotMock.mockReturnValueOnce(latest.promise);
  await act(async () => pending.resolve());
  await flushLibraryState();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(initial + 2);
  expect(values.at(-1)?.items[0]?.id).toBe('asset-1');
  await act(async () => latest.resolve());
  await flushLibraryState();
  expect(values.at(-1)?.items[0]?.id).toBe('after-change');
});

it('shares a trailing catalog read between a command and a media-hub event', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const initial = loadGalleryLibrarySnapshotMock.mock.calls.length;
  const stale = createSnapshotDeferred([createMediaItem({ id: 'stale' })]);
  const fresh = createSnapshotDeferred([createMediaItem({ id: 'fresh' })]);
  loadGalleryLibrarySnapshotMock
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(fresh.promise);
  act(() => window.dispatchEvent(new Event('focus')));
  await flushLibraryState();

  const finished = vi.fn();
  const handler = subscribeToMediaHubEventsMock.mock.calls.at(-1)?.[0];
  act(() => {
    void values.at(-1)?.refresh().then(finished);
    handler?.({ type: 'library-changed' });
  });
  await flushLibraryState();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(initial + 1);

  await act(async () => stale.resolve());
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledTimes(initial + 2);
  expect(values.at(-1)?.items[0]?.id).toBe('asset-1');
  expect(finished).not.toHaveBeenCalled();

  await act(async () => fresh.resolve());
  expect(values.at(-1)?.items[0]?.id).toBe('fresh');
  expect(finished).toHaveBeenCalledOnce();
  expect(onPreviewItemRefresh.mock.calls.map(([items]) => items[0]?.id)).toEqual([
    'asset-1',
    'fresh',
  ]);
});

it('discards trailing catalog reads and admitted results after unmount', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onPreviewItemRefresh = vi.fn();
  const snapshot = createSnapshotDeferred([createMediaItem({ id: 'detached' })]);
  loadGalleryLibrarySnapshotMock.mockReturnValueOnce(snapshot.promise);
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh,
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();

  const refresh = values.at(-1)!.refresh;
  const next = refresh();
  const [readOptions] = loadGalleryLibrarySnapshotMock.mock.calls[0]!;
  expect(readOptions.signal.aborted).toBe(false);
  act(() => root?.unmount());
  root = null;
  expect(readOptions.signal.aborted).toBe(true);
  snapshot.resolve();
  await next;
  await refresh();
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
  expect(onPreviewItemRefresh).not.toHaveBeenCalled();
});

it('keeps the pending storage estimate when a lifecycle event refreshes Trash bytes', async () => {
  const original = mediaWithStableLifecycle('file');
  const estimate = Promise.withResolvers<{ usage: number; quota: number }>();
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate: estimate.promise,
    nextItems: [original],
  });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(values.at(-1)?.storageInfo).toBeNull();
  getMediaLibraryEntryMock.mockResolvedValueOnce({
    ...original,
    lifecycle: { ...original.lifecycle!, trashedAt: 2 },
  });
  getLibraryTrashStorageBytesMock.mockResolvedValueOnce(40);
  await act(async () => values.at(-1)?.refresh([original.id], 'lifecycle'));
  await act(async () => estimate.resolve({ usage: 99, quota: 100 }));
  expect(values.at(-1)?.storageInfo).toMatchObject({ usage: 99, quota: 100 });
  await vi.waitFor(async () => {
    await flushLibraryState();
    expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 40 });
  });
  expect(loadGalleryLibrarySnapshotMock).toHaveBeenCalledOnce();
});

it('renders the snapshot before storage estimation and ignores its superseded result', async () => {
  let resolveOld!: (value: { usage: number; quota: number }) => void;
  const estimate = new Promise<{ usage: number; quota: number }>((resolve) => {
    resolveOld = resolve;
  });
  loadGalleryLibrarySnapshotMock.mockResolvedValueOnce({
    estimate,
    nextItems: [createMediaItem({ id: 'first' })],
  });
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(values.at(-1)?.isLoading).toBe(false);
  expect(values.at(-1)?.items[0]?.id).toBe('first');
  await act(async () => values.at(-1)?.refresh());
  await flushLibraryState();
  await act(async () => resolveOld({ usage: 99, quota: 100 }));
  expect(values.at(-1)?.storageInfo).toMatchObject({ usage: 10, quota: 20 });
});

it('keeps maintenance feedback valid across refreshes and discards it after unmount', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  const onBanner = vi.fn();
  renderConnectedProbe(values, {
    onBanner,
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const failure = maintainLibraryAssetsMock.mock.calls.at(-1)?.[1];
  expect(failure).toBeTypeOf('function');
  await act(async () => values.at(-1)?.refresh());
  await flushLibraryState();
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  act(() => failure?.());
  expect(onBanner).toHaveBeenCalledOnce();
  act(() => root?.unmount());
  root = null;
  act(() => failure?.());
  expect(onBanner).toHaveBeenCalledOnce();
  expect(values.at(-1)?.isLoading).toBe(false);
});

it('does not restart or cancel maintenance when the mounted library refreshes', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const signal = maintainLibraryAssetsMock.mock.calls[0]![0];
  await act(async () => {
    await values.at(-1)!.refresh();
    await values.at(-1)!.refresh();
  });
  await flushLibraryState();
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  expect(signal.aborted).toBe(false);
});

it('coalesces repeated focus and visibility checks after a full maintenance pass', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  renderConnectedProbe([], {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  const wake = async () => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  };
  await act(wake);
  await act(wake);
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(299_999));
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
  await act(async () => vi.advanceTimersByTimeAsync(300_000));
  expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
});

it('retries on focus immediately after the previous Gallery lock refusal', async () => {
  maintainLibraryAssetsMock.mockResolvedValueOnce({ kind: 'busy' });
  renderConnectedProbe([], {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
});

it('ignores reader disposal when maintenance did not defer to a reader', async () => {
  const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
  renderConnectedProbe(values, {
    onBanner: vi.fn(),
    onPreviewItemRefresh: vi.fn(),
    onSelectionRefresh: vi.fn(),
  });
  await flushLibraryState();
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  await act(async () => window.dispatchEvent(new Event('sniptale:asset-resource-released')));
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
  act(() => root?.unmount());
  root = null;
  window.dispatchEvent(new Event('sniptale:asset-resource-released'));
  expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
});

it.each(['during', 'after'] as const)(
  'retries deferred maintenance when a reader releases %s the pass',
  async (timing) => {
    const blocked = { kind: 'resource-blocked', waitMs: 300_000, blockedClaim: 'claim-1' } as const;
    let settle!: (outcome: typeof blocked) => void;
    const pass = new Promise<typeof blocked>((resolve) => {
      settle = resolve;
    });
    maintainLibraryAssetsMock.mockReturnValueOnce(pass);
    renderConnectedProbe([], {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();
    expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
    const release = async () => window.dispatchEvent(new Event('sniptale:asset-resource-released'));
    if (timing === 'during') {
      await act(release);
      expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
    }
    await act(async () => settle(blocked));
    if (timing === 'after') await act(release);
    expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
    expect(maintainLibraryAssetsMock.mock.calls[1]?.[2]).toBe(blocked.blockedClaim);
    await act(release);
    expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
  }
);

it('keeps a delayed pass out of the hidden Gallery and clears the timer on unmount', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  try {
    renderConnectedProbe([], {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();
    await act(async () => window.dispatchEvent(new Event('focus')));
    visibility.mockReturnValue('hidden');
    await act(async () => vi.advanceTimersByTimeAsync(300_000));
    expect(maintainLibraryAssetsMock).toHaveBeenCalledOnce();
    visibility.mockReturnValue('visible');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
    await act(async () => window.dispatchEvent(new Event('focus')));
    act(() => root?.unmount());
    root = null;
    await act(async () => vi.advanceTimersByTimeAsync(300_000));
    expect(maintainLibraryAssetsMock).toHaveBeenCalledTimes(2);
  } finally {
    visibility.mockRestore();
  }
});

it('reads Trash bytes from the server and reuses unchanged connected rows', async () => {
  const active = mediaWithStableLifecycle('asset-1');
  const other = mediaWithStableLifecycle('asset-2');
  const trashed = { ...active, lifecycle: { ...active.lifecycle!, trashedAt: 2 } };
  const read = vi.fn().mockResolvedValue(45);
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  try {
    loadGalleryLibrarySnapshotMock.mockResolvedValue({
      estimate: null,
      nextItems: [active, other],
    });
    const values: Array<ReturnType<typeof useGalleryLibraryState>> = [];
    renderConnectedProbe(values, {
      onBanner: vi.fn(),
      onPreviewItemRefresh: vi.fn(),
      onSelectionRefresh: vi.fn(),
    });
    await flushLibraryState();
    const prior = values.at(-1)?.items[1];
    loadGalleryLibrarySnapshotMock.mockResolvedValue({
      estimate: null,
      nextItems: [trashed, { ...other }],
    });
    act(() => {
      window.dispatchEvent(new Event('sniptale-library-changed'));
    });
    await vi.waitFor(async () => {
      await flushLibraryState();
      expect(values.at(-1)?.trashUsage).toEqual({ status: 'ready', bytes: 45 });
    });
    expect(read).toHaveBeenCalledWith({ kind: 'trash-size' });
    expect(values.at(-1)?.items[1]).toBe(prior);
  } finally {
    vi.unstubAllGlobals();
  }
});
