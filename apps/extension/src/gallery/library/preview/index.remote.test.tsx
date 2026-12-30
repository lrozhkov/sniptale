// @vitest-environment jsdom
import { createQuickEditProjectGalleryItem, createRemoteRootGalleryItem } from '../items/adapters';

import { GalleryGrid } from '../main-content/grid';
import { createGridMetricsFixture } from '../test-support/items';
import type { GalleryItem } from '../items';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMediaItem } from '../actions/test-support/index';
import { PreviewPanel } from './index';
import type { PreviewPanelProps } from './types';

const {
  resolveConflictMock,
  prepareReplicaMock,
  waitReplicaMock,
  cancelReplicaMock,
  loadNativeSnapshotMock,
  openNativeEditorMock,
  formatDateMock,
  translateMock,
} = vi.hoisted(() => ({
  resolveConflictMock: vi.fn(),
  prepareReplicaMock: vi.fn(),
  waitReplicaMock: vi.fn(),
  cancelReplicaMock: vi.fn().mockResolvedValue({ kind: 'cancelled', outcome: 'cancelled' }),
  loadNativeSnapshotMock: vi.fn(),
  openNativeEditorMock: vi.fn(),
  formatDateMock: vi.fn(() => '31 Mar 2026'),
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/runtime-messaging/sync-product-client', () => ({
  createSyncProductClient: () => ({
    resolveConflict: resolveConflictMock,
    prepareReplica: prepareReplicaMock,
    waitForOperation: waitReplicaMock,
    cancel: cancelReplicaMock,
  }),
}));
const video = vi.hoisted(() => ({ tab: vi.fn(), projects: vi.fn(), current: vi.fn() }));
vi.mock('../../../workflows/sync-transfer/catalog-view', () => ({
  isCurrentCatalogSelection: video.current,
}));
vi.mock('../../../platform/navigation/extension-pages', () => ({ openVideoEditorPage: video.tab }));
vi.mock('../../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoProjectsForEditing: video.projects,
}));
vi.mock('../snapshot', () => ({
  loadGalleryLibrarySnapshot: loadNativeSnapshotMock,
}));
vi.mock('../actions/preview', () => ({ openInEditor: openNativeEditorMock }));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: translateMock,
}));

vi.mock('../ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ui')>()),
  formatDate: formatDateMock,
  MediaThumb: () => <div data-ui="remote-thumbnail" />,
}));

vi.mock('../../../composition/video-review', () => ({
  VideoReview: (props: { aggregateId: string }) => (
    <div data-ui="preview.videoReview">{props.aggregateId}</div>
  ),
}));

vi.mock('./sidebar-sections', () => ({
  PreviewReadFailure: () => null,
  PreviewActions: (props: Pick<PreviewPanelProps, 'trashMode' | 'onRestoreTrash'>) =>
    props.trashMode ? (
      <section data-ui="preview.actions">
        <button
          type="button"
          data-ui="gallery.preview.restore"
          onClick={() => void props.onRestoreTrash?.()}
        >
          Restore
        </button>
      </section>
    ) : (
      <div data-ui="preview.actions" />
    ),
  PreviewMetadataCards: (props: Pick<PreviewPanelProps, 'item'>) => (
    <div data-ui="preview.metadata">{props.item.mimeType}</div>
  ),
  PreviewTagEditor: (props: Pick<PreviewPanelProps, 'tagDraft'>) => (
    <div data-ui="preview.tags">{props.tagDraft}</div>
  ),
  PreviewPromotionAction: () => <div data-ui="preview.promotion" />,
  PreviewProjectUsage: () => <div data-ui="preview.project-usage" />,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createProps(overrides: Partial<PreviewPanelProps> = {}): PreviewPanelProps {
  return {
    item: {
      id: 'asset-1',
      kind: 'screenshot',
      source: { kind: 'screenshot' },
      filename: 'preview.png',
      originalFilename: 'preview.png',
      createdAt: 1,
      updatedAt: 2,
      size: 2048,
      mimeType: 'image/png',
      width: 1280,
      height: 720,
      duration: null,
      sourceUrl: null,
      sourceTitle: null,
      sourceFavicon: null,
      tags: [],
      hasThumbnail: false,
    },
    previewUrl: 'blob:preview',
    inspectorCollapsed: false,
    filenameDraft: 'preview.png',
    tagDraft: '',
    tagDrafts: [],
    onClose: vi.fn(),
    onInspectorToggle: vi.fn(),
    onFilenameChange: vi.fn(),
    onTagDraftChange: vi.fn(),
    onRemoveTag: vi.fn(),
    onAddTag: vi.fn(),
    onSave: vi.fn(async () => undefined),
    onDownload: vi.fn(async () => undefined),
    onCopy: vi.fn(async () => undefined),
    onEdit: vi.fn(),
    onDelete: vi.fn(async () => undefined),
    ...overrides,
  };
}

function render(props: PreviewPanelProps) {
  act(() => {
    root?.render(<PreviewPanel {...props} />);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  loadNativeSnapshotMock.mockReset();
  video.projects.mockReset();
  video.current.mockReset().mockResolvedValue(true);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

function remoteItem() {
  return createRemoteRootGalleryItem({
    source: 'remote',
    tags: [],
    label: 'Remote project',
    kind: 'image',
    mimeType: 'image/png',
    size: 100,
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    unavailable: false,
    deleted: false,
    selection: {
      rootKind: 'media',
      rootId: 'remote-root',
      operationId: 'operation-1',
      sourceDigest: 'a'.repeat(64),
    },
  });
}
function remoteButton(key: string) {
  const node = [...(container?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent === `gallery.app.${key}`
  );
  if (!node) throw new Error(`Missing remote action ${key}`);
  return node;
}
it.each(['image', 'web-archive'] as const)(
  'opens the committed native %s after selected preparation and snapshot reload',
  async (kind) => {
    const item = createRemoteRootGalleryItem({ ...remoteItem().remote, kind });
    const native = createMediaItem({
      kind,
      id: item.remote.selection.rootId,
      entityId: item.remote.selection.rootId,
    });
    prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'replica' });
    waitReplicaMock.mockResolvedValueOnce({
      kind: 'operation',
      job: { state: 'ready' },
      completion: { kind: 'replica', selection: item.remote.selection },
    });
    loadNativeSnapshotMock.mockResolvedValueOnce({ nextItems: [item, native] });
    render(createProps({ item }));
    expect(container?.querySelector('input')).toBeNull();
    expect(container?.querySelector('[data-ui="preview.actions"]')).toBeNull();
    await act(async () => remoteButton('remoteDownloadOpen').click());
    expect(prepareReplicaMock).toHaveBeenCalledWith(item.remote.selection);
    expect(loadNativeSnapshotMock).toHaveBeenCalledWith({
      includeRemote: false,
      signal: expect.any(AbortSignal),
    });
    expect(openNativeEditorMock).toHaveBeenCalledWith(native);
    expect(openNativeEditorMock).not.toHaveBeenCalledWith(item);
  }
);

it('reports a rejected editor launch and allows opening the remote project again', async () => {
  const item = remoteItem();
  const native = createMediaItem({ entityId: item.remote.selection.rootId });
  const launch = Promise.withResolvers<void>();
  const completion = {
    kind: 'operation',
    job: { state: 'ready' },
    completion: { kind: 'replica', selection: item.remote.selection },
  };
  prepareReplicaMock
    .mockResolvedValueOnce({ kind: 'accepted', requestId: 'replica-launch-failed' })
    .mockResolvedValueOnce({ kind: 'accepted', requestId: 'replica-retry' });
  waitReplicaMock.mockResolvedValueOnce(completion).mockResolvedValueOnce(completion);
  loadNativeSnapshotMock
    .mockResolvedValueOnce({ nextItems: [native] })
    .mockResolvedValueOnce({ nextItems: [native] });
  // Observe the deferred in the test too, so the baseline assertion can fail cleanly.
  void launch.promise.catch(() => undefined);
  openNativeEditorMock.mockReturnValueOnce(launch.promise);
  render(createProps({ item }));

  await act(async () => remoteButton('remoteDownloadOpen').click());
  expect(openNativeEditorMock).toHaveBeenCalledWith(native);
  expect(remoteButton('remoteDownloadOpen').disabled).toBe(true);
  expect(container?.textContent).not.toContain('gallery.app.remoteCancel');

  await act(async () => launch.reject(new Error('Editor tab refused')));
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
    'gallery.preview.projectUnavailable'
  );
  expect(remoteButton('remoteDownloadOpen').disabled).toBe(false);
  await act(async () => remoteButton('remoteDownloadOpen').click());
  expect(openNativeEditorMock).toHaveBeenCalledTimes(2);
  expect(container?.querySelector('[role="alert"]')).toBeNull();
});

it('keeps a failed remote preparation in the preview without opening an older local project', async () => {
  const item = remoteItem();
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'replica-failed' });
  waitReplicaMock.mockResolvedValueOnce({
    kind: 'operation',
    job: { state: 'failed', failureCode: 'invalid-data' },
    completion: null,
  });
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe('gallery.app.remoteFailed');
  expect(loadNativeSnapshotMock).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
});

it('confirms cancellation without native navigation and retains remote metadata', async () => {
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'replica-cancel' });
  const item = remoteItem();
  let finishWait:
    | ((result: {
        kind: 'operation';
        job: { state: 'ready' };
        completion: { kind: 'replica'; selection: typeof item.remote.selection };
      }) => void)
    | undefined;
  waitReplicaMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishWait = resolve;
      })
  );
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  await act(async () => remoteButton('remoteCancel').click());
  expect(cancelReplicaMock).toHaveBeenCalledWith('replica-cancel');
  expect(waitReplicaMock.mock.calls.at(-1)?.[1]?.aborted).toBe(true);
  await act(async () =>
    finishWait?.({
      kind: 'operation',
      job: { state: 'ready' },
      completion: { kind: 'replica', selection: item.remote.selection },
    })
  );
  expect(container?.querySelector('[role="status"]')?.textContent).toBe(
    'gallery.app.remoteCancelled'
  );
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  expect(container?.textContent).toContain('Remote project');
});

it('observes completion when cancellation rejects after delayed preparation admission', async () => {
  const item = remoteItem();
  const native = createMediaItem({
    id: item.remote.selection.rootId,
    entityId: item.remote.selection.rootId,
  });
  let accept: ((value: { kind: 'accepted'; requestId: string }) => void) | undefined;
  let finishWait: ((value: unknown) => void) | undefined;
  prepareReplicaMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      })
  );
  cancelReplicaMock.mockRejectedValueOnce(new Error('Cancellation response unavailable'));
  waitReplicaMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishWait = resolve;
      })
  );
  loadNativeSnapshotMock.mockResolvedValueOnce({ nextItems: [native] });
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  await act(async () => remoteButton('remoteCancel').click());
  expect(cancelReplicaMock).not.toHaveBeenCalled();
  await act(async () => accept?.({ kind: 'accepted', requestId: 'late-cancel-rejected' }));
  expect(cancelReplicaMock).toHaveBeenCalledWith('late-cancel-rejected');
  expect(waitReplicaMock).toHaveBeenCalledWith('late-cancel-rejected', expect.any(AbortSignal));
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe(
    'gallery.app.remoteCancelRefused'
  );
  expect(remoteButton('remoteCancel').disabled).toBe(false);
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  await act(async () =>
    finishWait?.({
      kind: 'operation',
      job: { state: 'ready' },
      completion: { kind: 'replica', selection: item.remote.selection },
    })
  );
  expect(loadNativeSnapshotMock).toHaveBeenCalledWith({
    includeRemote: false,
    signal: expect.any(AbortSignal),
  });
  expect(openNativeEditorMock).toHaveBeenCalledWith(native);
});

it('cancels a late accepted request after preview closes without opening an editor', async () => {
  let accept: ((value: { kind: 'accepted'; requestId: string }) => void) | undefined;
  prepareReplicaMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      })
  );
  render(createProps({ item: remoteItem() }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  render(createProps({ item: createMediaItem() }));
  await act(async () => accept?.({ kind: 'accepted', requestId: 'late-accepted' }));
  expect(cancelReplicaMock).toHaveBeenCalledWith('late-accepted');
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  expect(loadNativeSnapshotMock).not.toHaveBeenCalled();
});

it('aborts a terminal wait when the remote preview unmounts and ignores its late committed result', async () => {
  const item = remoteItem();
  let finishWait:
    | ((result: {
        kind: 'operation';
        job: { state: 'ready' };
        completion: { kind: 'replica'; selection: typeof item.remote.selection };
      }) => void)
    | undefined;
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'unmounted-wait' });
  waitReplicaMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishWait = resolve;
      })
  );
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  const signal = waitReplicaMock.mock.calls.at(-1)?.[1];
  render(createProps({ item: createMediaItem() }));
  expect(signal?.aborted).toBe(true);
  expect(cancelReplicaMock).toHaveBeenCalledWith('unmounted-wait');
  await act(async () =>
    finishWait?.({
      kind: 'operation',
      job: { state: 'ready' },
      completion: { kind: 'replica', selection: item.remote.selection },
    })
  );
  expect(loadNativeSnapshotMock).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
});

it('refuses a terminal replica completion for a different selected version', async () => {
  const item = remoteItem();
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'different-version' });
  waitReplicaMock.mockResolvedValueOnce({
    kind: 'operation',
    job: { state: 'ready' },
    completion: {
      kind: 'replica',
      selection: { ...item.remote.selection, operationId: 'another-operation' },
    },
  });
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  expect(loadNativeSnapshotMock).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  expect(container?.querySelector('[role="alert"]')?.textContent).toBe('gallery.app.remoteFailed');
});

it('cancels a queued local verification when the remote preview closes', async () => {
  const item = remoteItem();
  const admission = Promise.withResolvers<void>();
  const readLocalCatalog = vi.fn(() => ({ nextItems: [createMediaItem()] }));
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'closed-verification' });
  waitReplicaMock.mockResolvedValueOnce({
    kind: 'operation',
    job: { state: 'ready' },
    completion: { kind: 'replica', selection: item.remote.selection },
  });
  loadNativeSnapshotMock.mockImplementationOnce(async (options: { signal?: AbortSignal }) => {
    await admission.promise;
    options.signal?.throwIfAborted();
    return readLocalCatalog();
  });
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  render(createProps({ item: createMediaItem() }));
  expect(cancelReplicaMock).toHaveBeenCalledWith('closed-verification');
  await act(async () => admission.resolve());
  expect(readLocalCatalog).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
});

it.each(['refused', 'already-completed', 'rejected'] as const)(
  'resumes terminal observation after admitted cancellation is %s',
  async (outcome) => {
    const item = remoteItem();
    const native = createMediaItem({
      id: item.remote.selection.rootId,
      entityId: item.remote.selection.rootId,
    });
    let finishWait: ((value: unknown) => void) | undefined;
    prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'cancel-recovery' });
    waitReplicaMock.mockImplementationOnce(
      (_id: string, signal: AbortSignal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        })
    );
    waitReplicaMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWait = resolve;
        })
    );
    if (outcome === 'rejected')
      cancelReplicaMock.mockRejectedValueOnce(new Error('Lost cancel response'));
    else cancelReplicaMock.mockResolvedValueOnce({ kind: 'cancelled', outcome });
    loadNativeSnapshotMock.mockResolvedValueOnce({ nextItems: [native] });
    render(createProps({ item }));
    await act(async () => remoteButton('remoteDownloadOpen').click());
    const initialSignal = waitReplicaMock.mock.calls.at(-1)?.[1];
    await act(async () => remoteButton('remoteCancel').click());
    expect(initialSignal?.aborted).toBe(true);
    expect(waitReplicaMock).toHaveBeenCalledTimes(2);
    expect(waitReplicaMock).toHaveBeenLastCalledWith('cancel-recovery', expect.any(AbortSignal));
    const feedback = outcome === 'already-completed' ? 'remotePreparing' : 'remoteCancelRefused';
    expect(container?.textContent).toContain(`gallery.app.${feedback}`);
    expect(remoteButton('remoteCancel').disabled).toBe(false);
    expect(remoteButton('remoteDownloadOpen').disabled).toBe(true);
    expect(openNativeEditorMock).not.toHaveBeenCalled();
    await act(async () =>
      finishWait?.({
        kind: 'operation',
        job: { state: 'ready' },
        completion: { kind: 'replica', selection: item.remote.selection },
      })
    );
    expect(openNativeEditorMock).toHaveBeenCalledExactlyOnceWith(native);
  }
);

it('queues the selected competing version without preparing files or opening an editor', async () => {
  const original = remoteItem();
  const first = { ...original.remote.selection, operationId: 'first' };
  const deleted = {
    ...original.remote.selection,
    operationId: 'deleted',
    sourceDigest: 'b'.repeat(64),
  };
  const item = createRemoteRootGalleryItem({
    ...original.remote,
    conflict: true,
    deleted: true,
    versions: [
      { selection: first, label: 'Edited version', deleted: false },
      { selection: deleted, label: 'Deleted version', deleted: true },
    ],
  });
  resolveConflictMock.mockImplementationOnce(async (_selection, _heads, id) => {
    waitReplicaMock.mockResolvedValueOnce({
      kind: 'operation',
      job: { state: 'ready' },
      completion: { kind: 'resolution', operationId: id },
    });
    return { kind: 'accepted', requestId: 'decision' };
  });
  render(createProps({ item }));
  expect(remoteButton('remoteDownloadOpen').disabled).toBe(true);
  expect(remoteButton('remoteChooseDeletion').disabled).toBe(false);
  const choose = [...(container?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent?.includes('Edited version')
  );
  if (!choose) throw new Error('Missing competing version choice');
  await act(async () => choose.click());
  expect(resolveConflictMock).toHaveBeenCalledWith(first, ['deleted', 'first'], expect.any(String));
  expect(container?.querySelector('[role="status"]')?.textContent).toBe(
    'gallery.app.remoteResolutionQueued'
  );
  expect(prepareReplicaMock).not.toHaveBeenCalled();
  expect(loadNativeSnapshotMock).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
});

it('retains the same decision identity when its first acknowledgement is lost', async () => {
  const original = remoteItem();
  const first = { ...original.remote.selection, operationId: 'first' };
  const second = { ...original.remote.selection, operationId: 'second' };
  const item = createRemoteRootGalleryItem({
    ...original.remote,
    conflict: true,
    versions: [
      { selection: first, label: 'Chosen version', deleted: false },
      { selection: second, label: 'Other version', deleted: false },
    ],
  });
  resolveConflictMock
    .mockRejectedValueOnce(new Error('Response lost'))
    .mockImplementationOnce(async (_selection, _heads, id) => {
      waitReplicaMock.mockResolvedValueOnce({
        kind: 'operation',
        job: { state: 'ready' },
        completion: { kind: 'resolution', operationId: id },
      });
      return { kind: 'accepted', requestId: 'retry' };
    });
  render(createProps({ item }));
  const choose = [...(container?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent?.includes('Chosen version')
  );
  if (!choose) throw new Error('Missing version choice');
  await act(async () => choose.click());
  await act(async () => choose.click());
  expect(resolveConflictMock).toHaveBeenCalledTimes(2);
  expect(resolveConflictMock.mock.calls[0]?.[2]).toBe(resolveConflictMock.mock.calls[1]?.[2]);
  expect(openNativeEditorMock).not.toHaveBeenCalled();
});

function remoteReview() {
  const { remote } = remoteItem();
  return createRemoteRootGalleryItem({
    ...remote,
    kind: 'video-review',
    selection: { ...remote.selection, rootKind: 'video-review' },
  });
}

function prepareVideo(item: ReturnType<typeof remoteItem>, source: unknown) {
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'review' });
  waitReplicaMock.mockResolvedValueOnce({
    kind: 'operation',
    job: { state: 'ready' },
    completion: { kind: 'replica', selection: item.remote.selection },
  });
  loadNativeSnapshotMock.mockResolvedValueOnce({ nextItems: [source] });
}

function localReview() {
  return createQuickEditProjectGalleryItem({
    aggregateId: 'remote-root',
    sourceMediaId: 'recording:other',
    revision: 1,
    createdAt: 1,
    updatedAt: 2,
    name: 'Remote review',
    source: null,
    unavailableReason: null,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
  });
}

it.each([true, false])(
  'keeps the selected remote Review destination through preparation, tab=%s',
  async (tab) => {
    const item = remoteReview();
    prepareVideo(item, localReview());
    render(createProps({ item }));
    const button = tab
      ? container!.querySelector<HTMLButtonElement>('[aria-label="gallery.preview.reviewNewTab"]')!
      : remoteButton('remoteDownloadOpen');
    await act(async () => button.click());
    expect(prepareReplicaMock).toHaveBeenCalledExactlyOnceWith(item.remote.selection);
    if (tab) {
      expect(video.tab).toHaveBeenCalledExactlyOnceWith({ kind: 'workspace', id: 'remote-root' });
      expect(container?.querySelector('[data-ui="preview.videoReview"]')).toBeNull();
    } else {
      expect(video.tab).not.toHaveBeenCalled();
      expect(container?.querySelector('[data-ui="preview.videoReview"]')?.textContent).toBe(
        'remote-root'
      );
    }
    expect(openNativeEditorMock).not.toHaveBeenCalled();
  }
);

it('blocks missing source replicas and does not request legacy montage preparation', async () => {
  const item = remoteReview();
  prepareVideo(item, { ...localReview(), unavailableReason: 'missing-source' });
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  expect(container!.querySelector('[role=alert]')?.textContent).toBe('gallery.app.remoteFailed');
  const legacy = createRemoteRootGalleryItem({
    ...item.remote,
    kind: 'video-project',
    selection: { ...item.remote.selection, rootKind: 'video-project' },
  });
  render(createProps({ item: legacy }));
  expect(container?.textContent).toContain('gallery.preview.legacyMontage');
  expect(container?.textContent).not.toContain('gallery.app.remoteDownloadOpen');
  expect(prepareReplicaMock).toHaveBeenCalledOnce();
  expect(video.tab).not.toHaveBeenCalled();
});

it('preserves the tab choice while a remote video resolves its linked projects', async () => {
  const { remote } = remoteItem();
  const item = createRemoteRootGalleryItem({ ...remote, kind: 'video', mimeType: 'video/webm' });
  prepareVideo(item, createMediaItem({ id: 'remote-root', kind: 'video', mimeType: 'video/webm' }));
  video.projects.mockResolvedValueOnce([
    { aggregateId: 'review-2', name: 'Second edit', updatedAt: 2 },
  ]);
  render(createProps({ item }));
  await act(async () =>
    container!
      .querySelector<HTMLButtonElement>('[aria-label="gallery.preview.reviewNewTab"]')!
      .click()
  );
  expect(video.tab).not.toHaveBeenCalled();
  const button = [...container!.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Second edit')
  )!;
  await act(async () => button.click());
  expect(video.tab).toHaveBeenCalledExactlyOnceWith({ kind: 'workspace', id: 'review-2' });
});

it('cancels the remote video opening if selection changes during the project lookup', async () => {
  const { remote } = remoteItem();
  const item = createRemoteRootGalleryItem({ ...remote, kind: 'video', mimeType: 'video/webm' });
  prepareVideo(item, createMediaItem({ id: 'remote-root', kind: 'video', mimeType: 'video/webm' }));
  const pending = Promise.withResolvers<never[]>();
  video.projects.mockReturnValueOnce(pending.promise);
  render(createProps({ item }));
  await act(async () =>
    container!
      .querySelector<HTMLButtonElement>('[aria-label="gallery.preview.reviewNewTab"]')!
      .click()
  );
  expect(video.projects).toHaveBeenCalledWith('remote-root');
  render(createProps({ item: remoteReview() }));
  await act(async () => pending.resolve([]));
  expect(video.tab).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
});

it('opens a remote Review from the command palette using the selected version once', async () => {
  const item = remoteReview();
  prepareVideo(item, localReview());
  const props = createProps({ item, reviewRequest: { id: 'palette', target: 'choose' } });
  await act(async () => root!.render(<PreviewPanel {...props} />));
  render(props);
  expect(prepareReplicaMock).toHaveBeenCalledExactlyOnceWith(item.remote.selection);
  expect(container!.querySelector('[data-ui="preview.videoReview"]')?.textContent).toBe(
    'remote-root'
  );
});

it('keeps focus in the remote menu through replica preparation and Escape', async () => {
  const { remote } = remoteItem();
  const item = createRemoteRootGalleryItem({ ...remote, kind: 'video', mimeType: 'video/webm' });
  prepareVideo(item, createMediaItem({ id: 'remote-root', kind: 'video', mimeType: 'video/webm' }));
  video.projects.mockResolvedValueOnce([
    { aggregateId: 'linked', name: 'Linked edit', updatedAt: 2 },
  ]);
  const { trigger } = await openGridMenu(item, false);
  expect(document.activeElement?.getAttribute('role')).toBe('menuitem');
  expect(document.activeElement?.textContent).toContain('Linked edit');
  await act(async () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })
    );
  });
  expect(document.querySelector('[role=menu]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('downloads a remote webcam only on explicit save, never for a Review request', async () => {
  const item = createRemoteRootGalleryItem({
    ...remoteItem().remote,
    kind: 'video',
    mimeType: 'video/webm',
    auxiliaryRecording: true,
  });
  prepareVideo(
    item,
    createMediaItem({
      id: 'remote-root',
      kind: 'recording',
      mimeType: 'video/webm',
      recordingGroup: { role: 'webcam', order: 2, groupId: 'g', sourceLabel: 'Camera' },
    })
  );
  const props = createProps({ item, reviewRequest: { id: 'palette', target: 'choose' } });
  await act(async () => root!.render(<PreviewPanel {...props} />));
  expect(prepareReplicaMock).not.toHaveBeenCalled();
  expect(container!.querySelector('[aria-label="gallery.preview.reviewNewTab"]')).toBeNull();
  expect(container!.textContent).not.toContain('gallery.app.remoteDownloadOpen');
  const save = [...container!.querySelectorAll('button')].find(
    (button) => button.textContent === 'gallery.preview.saveToLibrary'
  )!;
  await act(async () => save.click());
  expect(prepareReplicaMock).toHaveBeenCalledExactlyOnceWith(item.remote.selection);
  expect(video.tab).not.toHaveBeenCalled();
  expect(video.projects).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  expect(container!.querySelector('[data-ui="preview.videoReview"]')).toBeNull();
});

async function openGridMenu(item: GalleryItem, tab: boolean) {
  const open = vi.fn();
  const gridViewportRef = { current: null };
  function show(next: GalleryItem, navigationContext = 'grid') {
    const items = [next];
    const layout = { items, columnCount: 1, gridWidth: 800, viewMode: 'compact-grid' as const };
    act(() =>
      root!.render(
        <GalleryGrid
          filteredItems={items}
          visibleItems={items}
          folderFilter="all"
          gridMetrics={createGridMetricsFixture(layout)}
          gridWidth={layout.gridWidth}
          gridViewportRef={gridViewportRef}
          isLoading={false}
          keyboardEnabled
          libraryEmpty={false}
          navigationContext={navigationContext}
          previewOpen={false}
          search=""
          selectedIds={new Set()}
          viewMode={layout.viewMode}
          onPreviewOpen={vi.fn()}
          onProjectOpen={open}
          onToggleSelection={vi.fn()}
          onSelectRange={() => new Set<string>()}
        />
      )
    );
  }
  show(item);
  const trigger = container!.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.menu"]'
  )!;
  await act(async () => trigger.click());
  const command = document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')[tab ? 1 : 0]!;
  await act(async () => command.click());
  return { trigger, open, show, gridViewportRef };
}

it.each([true, false])(
  'continues a pinned Review after the grid replaces its card before ready, tab=%s',
  async (tab) => {
    const item = remoteReview();
    const local = localReview();
    const done = Promise.withResolvers<void>();
    prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'replica' });
    waitReplicaMock.mockImplementationOnce(async () => {
      await done.promise;
      return {
        kind: 'operation',
        job: { state: 'ready' },
        completion: { kind: 'replica', selection: item.remote.selection },
      };
    });
    loadNativeSnapshotMock.mockResolvedValueOnce({ nextItems: [local] });
    const { trigger, open, show } = await openGridMenu(item, tab);
    show(local);
    expect(trigger.isConnected).toBe(false);
    await act(async () => done.resolve());
    expect(cancelReplicaMock).not.toHaveBeenCalled();
    if (tab) {
      expect(video.tab).toHaveBeenCalledExactlyOnceWith({ kind: 'workspace', id: local.entityId });
      expect(open).not.toHaveBeenCalled();
    } else {
      expect(open).toHaveBeenCalledExactlyOnceWith(local, { projectId: local.entityId });
      expect(video.tab).not.toHaveBeenCalled();
    }
    expect(document.querySelector('[role=menu]')).toBeNull();
  }
);

it.each(['linked', 'escape', 'navigation', 'changed', 'dismiss'])(
  'keeps the project choice across a refresh after ready and handles %s',
  async (action) => {
    const item = createRemoteRootGalleryItem({
      ...remoteItem().remote,
      kind: 'video',
      mimeType: 'video/webm',
    });
    const local = createMediaItem({ id: 'remote-root', kind: 'video', mimeType: 'video/webm' });
    prepareVideo(item, local);
    video.projects.mockResolvedValueOnce([
      { aggregateId: 'one', name: 'Linked edit', updatedAt: 2 },
    ]);
    const { trigger, show, gridViewportRef } = await openGridMenu(item, true);
    expect(document.activeElement?.textContent).toContain('Linked edit');
    show(local);
    expect(trigger.isConnected).toBe(false);
    expect(document.activeElement?.textContent).toContain('Linked edit');
    const choice = document.activeElement as HTMLButtonElement;
    const escape = () =>
      act(() => {
        choice.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      });
    if (action === 'escape') {
      escape();
      expect(document.activeElement).toBe(gridViewportRef.current);
    } else if (action === 'navigation') show(local, 'other');
    else if (action === 'dismiss') {
      const current = Promise.withResolvers<boolean>();
      video.current.mockReturnValueOnce(current.promise);
      await act(async () => choice.click());
      escape();
      await act(async () => current.resolve(true));
    } else {
      if (action === 'changed') video.current.mockResolvedValueOnce(false);
      await act(async () => choice.click());
    }
    if (action === 'linked')
      expect(video.tab).toHaveBeenCalledExactlyOnceWith({ kind: 'workspace', id: 'one' });
    else expect(video.tab).not.toHaveBeenCalled();
    if (action === 'changed') expect(document.querySelector('[role=alert]')).not.toBeNull();
    else expect(document.querySelector('[role=menu]')).toBeNull();
  }
);

it('does not open a different local revision for a completed historical receipt', async () => {
  const item = remoteReview();
  prepareVideo(item, { ...localReview(), revision: 2 });
  video.current.mockResolvedValueOnce(false);
  render(createProps({ item }));
  await act(async () => remoteButton('remoteDownloadOpen').click());
  expect(video.current).toHaveBeenCalledExactlyOnceWith(item.remote.selection);
  expect(container!.querySelector('[data-ui="preview.videoReview"]')).toBeNull();
  expect(container!.querySelector('[role=alert]')).not.toBeNull();
});

it('keeps adjacent navigation available while previewing remote materials', () => {
  const onNext = vi.fn();
  render(
    createProps({
      item: remoteItem(),
      previewUrl: null,
      navigation: {
        current: 1,
        total: 2,
        hasPrevious: false,
        hasNext: true,
        onPrevious: vi.fn(),
        onNext,
      },
    })
  );
  expect(container?.querySelector('[data-ui="remote-thumbnail"]')).not.toBeNull();
  const next = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.preview.navigationZone.next"]'
  );
  act(() => next?.click());
  expect(onNext).toHaveBeenCalledOnce();
});

it('prepares an item in Trash without opening it or restoring it implicitly', async () => {
  const lifecycle = { storageClass: 'library' as const, savedAt: 1, updatedAt: 2, trashedAt: 2 };
  const item = createRemoteRootGalleryItem({ ...remoteItem().remote, lifecycle });
  const native = createMediaItem({ entityId: item.remote.selection.rootId, lifecycle });
  prepareReplicaMock.mockResolvedValueOnce({ kind: 'accepted', requestId: 'trash' });
  waitReplicaMock.mockResolvedValueOnce({
    kind: 'operation',
    job: { state: 'ready' },
    completion: { kind: 'replica', selection: item.remote.selection },
  });
  loadNativeSnapshotMock.mockResolvedValueOnce({ nextItems: [native] });
  render(createProps({ item, trashMode: true }));
  await act(async () => remoteButton('remotePrepareTrash').click());
  expect(prepareReplicaMock).toHaveBeenCalledWith(item.remote.selection);
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  expect(container?.textContent).not.toContain('gallery.app.remoteFailed');
});

it('downloads a saved export by its own card without opening or rendering its project', async () => {
  const item = createRemoteRootGalleryItem({
    ...remoteItem().remote,
    kind: 'scenario',
    selection: { ...remoteItem().remote.selection, rootKind: 'scenario-project' },
    scenarioExport: { id: 'saved', projectId: 'remote-root', format: 'html' },
  });
  const props = createProps({ item });
  render(props);
  const find = () =>
    [...container!.querySelectorAll('button')].find(
      (button) => button.textContent === 'gallery.preview.downloadOriginal'
    );
  await act(async () => find()!.click());
  expect(props.onDownload).toHaveBeenCalledOnce();
  expect(prepareReplicaMock).not.toHaveBeenCalled();
  expect(openNativeEditorMock).not.toHaveBeenCalled();
  render(createProps({ item: createRemoteRootGalleryItem({ ...item.remote, unavailable: true }) }));
  expect(find()).toBeUndefined();
  expect(container?.textContent).toContain('gallery.folders.missing');
});
