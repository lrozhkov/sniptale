// @vitest-environment jsdom
import { createRemoteRootGalleryItem } from '../../library/items/adapters';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createController,
  createMediaItem,
  createVideoProjectItem,
} from '../../library/actions/test-support/index';
import type { UseGalleryAppActionsResult } from '../../library/actions/useGalleryAppActions.types';
import type { GalleryViewMode } from '../../state/types';
import { createLocalBackupSummary } from './backup-export.test-support';

const { layoutPropsMock, sendRuntimeMessageMock, setOriginalClaimMock } = vi.hoisted(() => ({
  layoutPropsMock: vi.fn(),
  sendRuntimeMessageMock: vi.fn(),
  setOriginalClaimMock: vi.fn(),
}));

vi.mock('../../../workflows/media-hub/store', async (original) => ({
  ...(await original<typeof import('../../../workflows/media-hub/store')>()),
  setMediaOriginalClaim: setOriginalClaimMock,
}));

vi.mock('./layout', () => ({
  GalleryAppLayout: (props: unknown) => {
    layoutPropsMock(props);
    return <div data-ui="test.layout" />;
  },
}));

vi.mock('../../library/actions/library-page', async (original) => ({
  ...(await original()),
  libraryTargetUrl: () => 'about:blank',
}));

import { GalleryAppBindings } from './bindings';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

type TestLayoutProps = {
  onPreviewRetry: (itemId: string, requestRevision: number | undefined) => void;
  onPreviewPresented: (
    presentation: import('../../library/types').GalleryPreviewPresentation
  ) => void;
  onAddTag: (tag?: string) => void;
  onApplySelectionTag: (tag?: string) => void;
  onBackupExportConfirm: (options: unknown) => void;
  onBackupExportInspect: (options: unknown) => Promise<unknown>;
  onBannerDismiss: () => void;
  onClearSelection: () => void;
  onConfirmDialogClose: () => void;
  onDeleteMany: (items: unknown[]) => void;
  onExportBackup: () => void;
  onImport: (strategy: unknown) => void;
  onImportBackupClick: () => void;
  onImportFileChange: (file: File | null) => void;
  onMediaImportFileChange: (files: File[]) => void;
  onImportMediaClick: () => void;
  onImportFilesDrop: (files: File[]) => void;
  onPendingExportClose: () => void;
  onPendingImportClose: () => void;
  onPendingMediaImportClose: () => void;
  onMediaImportConfirm: (strategy: 'skip' | 'duplicate') => Promise<void>;
  onPreviewClose: () => void;
  onPreviewInspectorToggle: () => void;
  onPreviewBackup: (item: unknown) => Promise<void>;
  onPreviewDelete: (item: unknown) => void;
  onPreviewEdit: (item: unknown) => void;
  onPreviewOpenSnapshotScreenshot: () => void;
  onPreviewOpen: (item: unknown, options?: { inspectorCollapsed?: boolean }) => void;
  onProjectOpen: (item: unknown) => void;
  onPreviewNavigate: (item: unknown) => void;
  onPreviewPromote: (item: unknown) => Promise<void>;
  onPreviewRemoveFromOriginals: (item: unknown) => Promise<void>;
  onPreviewRestoreTrash: (item: unknown) => Promise<boolean>;
  onPreviewResetChanges: () => void;
  onRemoveTag: (tag: string) => void;
  onResetFilters: () => void;
  onSelectAllFiltered: () => void;
  onSelectionBackup: () => void;
  onSelectionZip: () => void;
  onViewModeChange: (mode: string) => void;
  viewMode: string;
};

beforeEach(() => {
  vi.clearAllMocks();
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

function createActions(): UseGalleryAppActionsResult {
  return {
    backup: {
      closePendingExport: vi.fn(),
      confirmExport: vi.fn(async () => undefined),
      exportBackup: vi.fn(async () => undefined),
      inspectExport: vi.fn(async () => createLocalBackupSummary()),
    },
    importing: {
      cancelActiveImport: vi.fn(),
      closePendingImport: vi.fn(),
      closePendingMediaImport: vi.fn(),
      closePendingWebSnapshotImport: vi.fn(),
      confirmWebSnapshotImport: vi.fn(async () => undefined),
      confirmMediaFileImport: vi.fn(async () => undefined),
      dismissActiveImport: vi.fn(),
      importBackup: vi.fn(async () => undefined),
      importSelectedFile: vi.fn(async () => undefined),
      importMediaFiles: vi.fn(async () => undefined),
      importDroppedFiles: vi.fn(async () => undefined),
      inspectWebSnapshot: vi.fn(async () => undefined),
    },
    preview: {
      backup: vi.fn(),
      close: vi.fn(async () => undefined),
      copy: vi.fn(),
      download: vi.fn(),
      downloadOriginal: vi.fn(),
      navigate: vi.fn(async () => undefined),
      openInEditor: vi.fn(),
      openSnapshotScreenshotInEditor: vi.fn(),
      resetChanges: vi.fn(),
      restoreOriginal: vi.fn(),
      saveCopy: vi.fn(),
      saveMetadata: vi.fn(async () => undefined),
    },
    selection: {
      applyTag: vi.fn(async () => undefined),
      deleteMany: vi.fn(),
      downloadBackup: vi.fn(async () => undefined),
      downloadZip: vi.fn(async () => undefined),
      restoreTrash: vi.fn(async () => true),
    },
  };
}

function createControllerState() {
  const selectableItem = createMediaItem({ id: 'asset-1' });
  const state = createController({
    filteredItems: [selectableItem],
    previewItem: selectableItem,
    previewInspectorCollapsed: false,
    tagDraft: 'beta',
    tagDrafts: ['alpha'],
  });
  const importInputRef = state.controller.refs.importInputRef as {
    current: { click: ReturnType<typeof vi.fn> } | null;
  };
  importInputRef.current = { click: vi.fn() };
  const mediaImportInputRef = state.controller.refs.mediaImportInputRef as {
    current: { click: ReturnType<typeof vi.fn> } | null;
  };
  mediaImportInputRef.current = { click: vi.fn() };

  return { ...state, importInputRef, mediaImportInputRef };
}

function renderBindings() {
  const controllerState = createControllerState();
  const actions = createActions();
  let viewMode: GalleryViewMode = 'compact-grid';
  const setViewMode = vi.fn(
    (next: GalleryViewMode | ((previous: GalleryViewMode) => GalleryViewMode)) => {
      viewMode = typeof next === 'function' ? next(viewMode) : next;
    }
  );
  const render = () =>
    act(() => {
      root?.render(
        <GalleryAppBindings
          actions={actions}
          controller={controllerState.controller}
          messaging={{ sendRuntimeMessage: sendRuntimeMessageMock }}
          setViewMode={setViewMode}
          viewMode={viewMode}
        />
      );
    });

  render();
  return {
    render,
    actions,
    ...controllerState,
    importInputRef: controllerState.importInputRef,
    layoutProps: layoutPropsMock.mock.lastCall?.[0] as TestLayoutProps,
    readViewMode: () => viewMode,
  };
}

it.each(['back', 'close'] as const)(
  'handles %s from a Library tool and refreshes the source',
  (destination) => {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.open = false;
    };
    vi.stubGlobal('CSS', { ...globalThis.CSS, escape: (id: string) => id });
    const { controller, getState, render } = renderBindings();
    const grid = document.createElement('div');
    const card = document.createElement('button');
    card.setAttribute('data-gallery-keyboard-id', 'asset-1');
    grid.append(card);
    container!.append(grid);
    controller.refs.gridViewportRef.current = grid;
    controller.state.storage.libraryPage = {
      target: { kind: 'image', assetId: 'original-1' },
      previewId: 'asset-1',
    };
    controller.actions.surface.setLibraryPage = vi.fn(() => {
      controller.state.storage.libraryPage = null;
    });
    render();
    const button = container!.querySelector<HTMLButtonElement>(
      `[data-ui="library.page.${destination}"]`
    )!;
    act(() => button.click());
    render();
    expect(container!.querySelector('dialog')).toBeNull();
    expect(controller.actions.surface.setLibraryPage).toHaveBeenCalledExactlyOnceWith(null);
    expect(controller.actions.storage.refresh).toHaveBeenCalledTimes(1);
    if (destination === 'back') {
      expect(getState().preview.session.item?.id).toBe('asset-1');
      expect(document.activeElement).not.toBe(card);
    } else {
      expect(getState().preview.session.item).toBeNull();
      expect(document.activeElement).toBe(card);
    }
  }
);

it('maps gallery actions into layout props and handles primary callbacks', () => {
  const { actions, getState, importInputRef, layoutProps, mediaImportInputRef, readViewMode } =
    renderBindings();

  act(() => {
    layoutProps.onImportFileChange(null);
    layoutProps.onMediaImportFileChange([]);
    layoutProps.onImportFilesDrop([new File(['image'], 'photo.png', { type: 'image/png' })]);
    layoutProps.onConfirmDialogClose();
    layoutProps.onPendingExportClose();
    layoutProps.onBackupExportConfirm({ scope: 'all' });
    void layoutProps.onBackupExportInspect({ scope: 'all' });
    layoutProps.onPendingImportClose();
    layoutProps.onPendingMediaImportClose();
    expect(layoutProps.onMediaImportConfirm('skip')).toBeInstanceOf(Promise);
    layoutProps.onImport('replace');
    layoutProps.onPreviewInspectorToggle();
    layoutProps.onPreviewClose();
    layoutProps.onRemoveTag('alpha');
    layoutProps.onResetFilters();
    layoutProps.onPreviewResetChanges();
    void layoutProps.onPreviewBackup({ id: 'asset-1' });
    layoutProps.onPreviewDelete({ id: 'asset-1' });
    layoutProps.onPreviewOpenSnapshotScreenshot();
    layoutProps.onExportBackup();
    layoutProps.onImportBackupClick();
    layoutProps.onImportMediaClick();
    layoutProps.onBannerDismiss();
    layoutProps.onApplySelectionTag();
    layoutProps.onSelectionBackup();
    layoutProps.onSelectionZip();
    layoutProps.onDeleteMany([{ id: 'asset-2' }]);
    layoutProps.onClearSelection();
    layoutProps.onSelectAllFiltered();
    layoutProps.onPreviewOpen({ id: 'asset-3' }, { inspectorCollapsed: true });
    layoutProps.onViewModeChange('list');
  });

  expect(actions.preview.backup).toHaveBeenCalledWith({ id: 'asset-1' });
  expect(layoutPropsMock).toHaveBeenCalled();
  expect(actions.preview.close).toHaveBeenCalledTimes(1);
  expect(actions.preview.openSnapshotScreenshotInEditor).toHaveBeenCalledTimes(1);
  expect(actions.preview.resetChanges).toHaveBeenCalledTimes(1);
  expect(actions.backup.closePendingExport).toHaveBeenCalledTimes(1);
  expect(actions.backup.confirmExport).toHaveBeenCalledWith({ scope: 'all' });
  expect(actions.backup.inspectExport).toHaveBeenCalledWith({ scope: 'all' });
  expect(getState().storage.pendingExport).toBeNull();
  expect(getState().preview.session.inspectorCollapsed).toBe(true);
  expect(getState().preview.session.item).toEqual({ id: 'asset-3' });
  expect(readViewMode()).toBe('list');
  expect(importInputRef.current?.click).toHaveBeenCalledTimes(1);
  expect(mediaImportInputRef.current?.click).toHaveBeenCalledTimes(1);
  expect(actions.importing.importMediaFiles).toHaveBeenCalledWith([]);
  expect(actions.importing.importDroppedFiles).toHaveBeenCalledWith([
    expect.objectContaining({ name: 'photo.png', type: 'image/png' }),
  ]);
  expect(actions.importing.closePendingMediaImport).toHaveBeenCalledTimes(1);
  expect(actions.importing.confirmMediaFileImport).toHaveBeenCalledWith('skip');
  expect(actions.selection.downloadBackup).toHaveBeenCalledTimes(1);
  expect(actions.selection.downloadZip).toHaveBeenCalledTimes(1);
  expect(Array.from(getState().selection.selectedIds)).toEqual(['asset-1']);
});

it('deduplicates tags when the add-tag action runs repeatedly', () => {
  const { controller, getState, layoutProps } = renderBindings();

  act(() => {
    layoutProps.onAddTag();
  });

  expect(getState().preview.draft.tags).toEqual(['alpha', 'beta']);

  act(() => {
    controller.actions.preview.setTagDrafts(['beta']);
    controller.actions.preview.setTagDraft('beta');
    layoutProps.onAddTag();
  });

  expect(getState().preview.draft.tags).toEqual(['beta']);
});

it('adds the exact tag chosen from the suggestion list', () => {
  const { getState, layoutProps } = renderBindings();

  act(() => {
    layoutProps.onAddTag('suggested-tag');
  });

  expect(getState().preview.draft.tags).toContain('suggested-tag');
});

it('reuses the last inspector position when opening another preview item', () => {
  const { getState, layoutProps } = renderBindings();

  act(() => {
    layoutProps.onPreviewInspectorToggle();
    layoutProps.onPreviewOpen(createMediaItem({ id: 'asset-next' }));
  });

  expect(getState().preview.session.item?.id).toBe('asset-next');
  expect(getState().preview.session.inspectorCollapsed).toBe(true);
});

it('persists metadata before navigating to an adjacent preview item', async () => {
  const { actions, layoutProps } = renderBindings();
  const nextItem = createMediaItem({ id: 'asset-next' });

  await act(async () => {
    layoutProps.onPreviewNavigate(nextItem);
    await Promise.resolve();
  });

  expect(actions.preview.navigate).toHaveBeenCalledWith(nextItem);
});

it('saves the original directly while a project retains it', async () => {
  const { controller, layoutProps } = renderBindings();
  sendRuntimeMessageMock.mockResolvedValue({ result: 'promoted', success: true });
  const item = { ...createMediaItem({ id: 'original' }), savedIndependently: false };

  await act(async () => layoutProps.onPreviewPromote(item));

  expect(setOriginalClaimMock).toHaveBeenCalledExactlyOnceWith(
    {
      id: 'original',
      createdAt: item.createdAt,
      lifecycleUpdatedAt: item.lifecycle?.updatedAt ?? item.updatedAt,
      originalSaveId: null,
    },
    true
  );
  expect(sendRuntimeMessageMock).not.toHaveBeenCalled();
  expect(controller.actions.storage.refresh).toHaveBeenCalledExactlyOnceWith(['original']);
});

it('refreshes only the original after removing its independent claim', async () => {
  const { controller, layoutProps } = renderBindings();
  const item = {
    ...createMediaItem({ id: 'original' }),
    originalSaveId: '1803c9b9-7ea5-4435-9167-8c30f20b7541',
  };
  await act(async () => layoutProps.onPreviewRemoveFromOriginals(item));
  expect(setOriginalClaimMock).toHaveBeenCalledExactlyOnceWith(
    {
      id: item.id,
      createdAt: item.createdAt,
      lifecycleUpdatedAt: item.lifecycle?.updatedAt ?? item.updatedAt,
      originalSaveId: item.originalSaveId,
    },
    false
  );
  expect(controller.actions.storage.refresh).toHaveBeenCalledExactlyOnceWith([item.id]);
});

it('promotes each supported gallery owner and refreshes the active scope', async () => {
  const { controller, layoutProps } = renderBindings();
  sendRuntimeMessageMock.mockResolvedValue({ result: 'promoted', success: true });
  const items = [
    createMediaItem({ id: 'media-1' }),
    { entityId: 'scenario-1', id: 'scenario:scenario-1', type: 'scenario' },
    { entityId: 'video-1', id: 'video-project:video-1', type: 'video-project' },
    {
      entityId: 'export-1',
      id: 'scenario-export:export-1',
      project: { id: 'scenario-2' },
      type: 'scenario-export',
    },
  ];

  for (const item of items) {
    await act(async () => layoutProps.onPreviewPromote(item));
  }

  expect(sendRuntimeMessageMock).toHaveBeenNthCalledWith(1, {
    aggregate: { id: 'media-1', kind: 'image' },
    type: 'PROMOTE_AGGREGATE_TO_LIBRARY',
  });
  expect(sendRuntimeMessageMock).toHaveBeenNthCalledWith(2, {
    aggregate: { id: 'scenario-1', kind: 'scenario' },
    type: 'PROMOTE_AGGREGATE_TO_LIBRARY',
  });
  expect(sendRuntimeMessageMock).toHaveBeenNthCalledWith(3, {
    aggregate: { id: 'video-1', kind: 'video-project' },
    type: 'PROMOTE_AGGREGATE_TO_LIBRARY',
  });
  expect(sendRuntimeMessageMock).toHaveBeenNthCalledWith(4, {
    aggregate: { id: 'scenario-2', kind: 'scenario' },
    type: 'PROMOTE_AGGREGATE_TO_LIBRARY',
  });
  expect(sendRuntimeMessageMock).toHaveBeenCalledTimes(4);
  expect(controller.actions.storage.refresh).toHaveBeenCalledTimes(4);
});

it('refreshes a stored Montage response even when it has no media aliases', async () => {
  const { controller, layoutProps } = renderBindings();
  sendRuntimeMessageMock.mockResolvedValue({
    promotedMediaIds: [],
    result: 'promoted',
    success: true,
  });

  await act(async () =>
    layoutProps.onPreviewPromote({
      entityId: 'video-1',
      id: 'video-project:video-1',
      type: 'video-project',
    })
  );
  expect(controller.actions.storage.refresh).toHaveBeenCalledExactlyOnceWith([], {
    promotedVideoProjectId: 'video-1',
  });
});

it('opens active projects but preserves the Trash navigation restriction', () => {
  const { actions, controller, layoutProps } = renderBindings();
  const item = createVideoProjectItem();
  layoutProps.onProjectOpen(item);
  expect(actions.preview.openInEditor).toHaveBeenCalledWith(item);
  vi.mocked(actions.preview.openInEditor).mockClear();
  controller.state.filters.trashMode = true;
  layoutProps.onProjectOpen(item);
  expect(actions.preview.openInEditor).not.toHaveBeenCalled();
});

it('opens trashed material read-only, navigates without saving, and restores only the current item', async () => {
  const { actions, controller, getState, layoutProps } = renderBindings();
  const trashedAt = 42;
  const lifecycle = { storageClass: 'library' as const, savedAt: 1, updatedAt: 2, trashedAt };
  const first = createMediaItem({ id: 'deleted-1', lifecycle });
  const next = createMediaItem({ id: 'deleted-2', lifecycle });
  controller.state.filters.trashMode = true;

  act(() => {
    layoutProps.onPreviewOpen(first, { inspectorCollapsed: true });
  });
  expect(getState().preview.session.item?.id).toBe('deleted-1');
  expect(getState().preview.session.inspectorCollapsed).toBe(false);

  act(() => {
    layoutProps.onPreviewNavigate(next);
    layoutProps.onPreviewDelete(next);
    layoutProps.onPreviewOpenSnapshotScreenshot();
    layoutProps.onPreviewResetChanges();
    layoutProps.onSelectionBackup();
    layoutProps.onApplySelectionTag('blocked');
  });
  await act(async () => {
    await layoutProps.onPreviewBackup(next);
    await layoutProps.onPreviewPromote(next);
  });
  expect(getState().preview.session.item?.id).toBe('deleted-2');
  expect(actions.preview.navigate).not.toHaveBeenCalled();
  expect(actions.selection.deleteMany).toHaveBeenCalledExactlyOnceWith([next], undefined);
  expect(actions.preview.openSnapshotScreenshotInEditor).not.toHaveBeenCalled();
  expect(actions.preview.resetChanges).not.toHaveBeenCalled();
  expect(actions.preview.backup).not.toHaveBeenCalled();
  expect(actions.selection.downloadBackup).not.toHaveBeenCalled();
  expect(actions.selection.applyTag).not.toHaveBeenCalled();
  expect(sendRuntimeMessageMock).not.toHaveBeenCalled();

  expect(await layoutProps.onPreviewRestoreTrash(first)).toBe(false);
  expect(await layoutProps.onPreviewRestoreTrash(next)).toBe(true);
  expect(actions.selection.restoreTrash).toHaveBeenCalledWith([next]);

  act(() => layoutProps.onPreviewClose());
  expect(getState().preview.session.item).toBeNull();
  expect(actions.preview.close).not.toHaveBeenCalled();
});

it('forwards presentation acknowledgements to the resource owner without rewriting the request', () => {
  const { controller, layoutProps } = renderBindings();
  const acknowledgePresented = vi.fn();
  controller.actions.preview.acknowledgePresented = acknowledgePresented;
  const presentation = { requestRevision: 4, url: null, outcome: 'terminal' as const };
  layoutProps.onPreviewPresented(presentation);
  expect(acknowledgePresented).toHaveBeenCalledExactlyOnceWith(presentation);
});

it('retries only the failed preview revision and preserves its draft and inspector state', () => {
  const { controller, getState, layoutProps } = renderBindings();
  const item = createMediaItem({ id: 'current' });
  controller.actions.preview.setPreview({
    item,
    url: null,
    inspectorCollapsed: true,
    requestRevision: 4,
    loadStatus: 'missing',
  });
  controller.actions.preview.setFilenameDraft('draft name');
  const preview = getState().preview;

  layoutProps.onPreviewRetry('old-item', 4);
  layoutProps.onPreviewRetry(item.id, 3);
  expect(getState().preview.session).toEqual(preview.session);

  layoutProps.onPreviewRetry(item.id, 4);
  layoutProps.onPreviewRetry(item.id, 5);
  expect(getState().preview.session).toEqual({
    ...preview.session,
    requestRevision: 5,
    loadStatus: 'loading',
  });
  expect(getState().preview.draft).toEqual(preview.draft);
});

it('keeps the active preview open when saving it to the library', async () => {
  const { controller, layoutProps } = renderBindings();
  const item = createMediaItem({ id: 'media-promoted' });
  layoutProps.onPreviewOpen(item);
  sendRuntimeMessageMock.mockResolvedValue({ result: 'promoted', success: true });
  await act(async () => layoutProps.onPreviewPromote(item));
  expect(controller.state.preview.session.item?.id).toBe(item.id);
  expect(controller.actions.storage.refresh).toHaveBeenCalledOnce();
});

it('routes remote activation through preview navigation so a local draft is saved before selection changes', () => {
  const remote = createRemoteRootGalleryItem({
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
  const { actions, layoutProps } = renderBindings();
  layoutProps.onProjectOpen(remote);
  expect(actions.preview.navigate).toHaveBeenCalledWith(remote);
  expect(actions.preview.openInEditor).not.toHaveBeenCalled();
});

function remotePreviewItem() {
  return createRemoteRootGalleryItem({
    source: 'remote',
    tags: [],
    label: 'Remote image',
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

it.each(['onPreviewEdit', 'onProjectOpen'] as const)(
  '%s opens an inactive remote preview before any editor materialization',
  (activate) => {
    const { actions, controller, getState, layoutProps } = renderBindings();
    const remote = remotePreviewItem();
    controller.actions.preview.setPreview({
      item: null,
      url: 'blob:old',
      inspectorCollapsed: true,
    });
    act(() => layoutProps[activate](remote));
    expect(getState().preview.session).toEqual({
      item: remote,
      url: null,
      inspectorCollapsed: false,
    });
    act(() => layoutProps[activate](remote));
    expect(actions.preview.navigate).not.toHaveBeenCalled();
    expect(actions.preview.openInEditor).not.toHaveBeenCalled();
  }
);

it('routes remote edit and both remote/local preview transitions through draft-saving navigation', () => {
  const { actions, controller, getState, layoutProps } = renderBindings();
  const remote = remotePreviewItem();
  const local = createMediaItem({ id: 'local-next' });
  const original = getState().preview.session.item;
  act(() => {
    layoutProps.onPreviewEdit(remote);
    layoutProps.onPreviewOpen(remote);
  });
  expect(actions.preview.navigate).toHaveBeenCalledTimes(2);
  expect(actions.preview.navigate).toHaveBeenLastCalledWith(remote);
  expect(getState().preview.session.item).toBe(original);
  controller.actions.preview.setPreview({ item: remote, url: null, inspectorCollapsed: false });
  act(() => layoutProps.onPreviewOpen(local));
  expect(actions.preview.navigate).toHaveBeenLastCalledWith(local);
  expect(getState().preview.session.item).toBe(remote);
  expect(actions.preview.openInEditor).not.toHaveBeenCalled();
});

it('blocks remote edit and project activation while the Library is showing Trash', () => {
  const { actions, controller, getState, layoutProps } = renderBindings();
  const remote = remotePreviewItem();
  const original = getState().preview.session.item;
  controller.state.filters.trashMode = true;
  act(() => {
    layoutProps.onPreviewEdit(remote);
    layoutProps.onProjectOpen(remote);
    layoutProps.onPreviewOpen(remote);
  });
  expect(getState().preview.session.item).toBe(original);
  expect(actions.preview.navigate).not.toHaveBeenCalled();
  expect(actions.preview.openInEditor).not.toHaveBeenCalled();
});
