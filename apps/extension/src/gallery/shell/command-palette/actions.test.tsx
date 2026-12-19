// @vitest-environment jsdom

import { createRemoteRootGalleryItem } from '../../library/items/adapters';
import { expect, it, vi } from 'vitest';
import {
  createController,
  createMediaItem,
  createVideoProjectItem,
} from '../../library/actions/test-support/index';
import type { UseGalleryAppActionsResult } from '../../library/actions/useGalleryAppActions.types';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { buildGalleryCommandPaletteActions } from './actions';

function createActions(): UseGalleryAppActionsResult {
  return {
    backup: {
      closePendingExport: vi.fn(),
      confirmExport: vi.fn(),
      exportBackup: vi.fn(),
      inspectExport: vi.fn(),
    },
    importing: {
      cancelActiveImport: vi.fn(),
      closePendingImport: vi.fn(),
      closePendingMediaImport: vi.fn(),
      closePendingWebSnapshotImport: vi.fn(),
      confirmWebSnapshotImport: vi.fn(),
      confirmMediaFileImport: vi.fn(),
      dismissActiveImport: vi.fn(),
      importBackup: vi.fn(),
      importSelectedFile: vi.fn(),
      importMediaFiles: vi.fn(),
      importDroppedFiles: vi.fn(),
      inspectWebSnapshot: vi.fn(),
    },
    preview: {
      backup: vi.fn(),
      close: vi.fn(),
      copy: vi.fn(),
      download: vi.fn(),
      downloadOriginal: vi.fn(),
      navigate: vi.fn(),
      openInEditor: vi.fn(),
      openSnapshotScreenshotInEditor: vi.fn(),
      resetChanges: vi.fn(),
      restoreOriginal: vi.fn(),
      saveCopy: vi.fn(),
      saveMetadata: vi.fn(),
    },
    selection: {
      applyTag: vi.fn(),
      deleteMany: vi.fn(),
      downloadBackup: vi.fn(),
      downloadZip: vi.fn(),
    },
  };
}

function findAction(actionId: string, overrides: Parameters<typeof createController>[0] = {}) {
  const { controller } = createController(overrides);
  controller.actions.storage.refresh = vi.fn(async () => undefined);
  controller.actions.filters.setFolderFilter = vi.fn();
  controller.actions.filters.setSortMode = vi.fn();
  const actions = createActions();
  const action = buildGalleryCommandPaletteActions(controller, actions).find(
    ({ id }) => id === actionId
  );

  if (!action) {
    throw new Error(`Expected action ${actionId}`);
  }

  return { action, actions, controller };
}

it('builds scenario-aware sort labels and folder toggles', () => {
  const counts = {
    all: 3,
    audio: 0,
    screenshot: 0,
    recording: 0,
    export: 1,
    scenario: 1,
    'web-snapshot': 1,
  };
  const { action: scenarioSortAction } = findAction('gallery-filter-sort-name-asc', {
    folderFilter: 'scenario',
  });
  const { action: mediaSortAction } = findAction('gallery-filter-sort-size-desc');
  const { controller: scenarioController } = createController({ folderFilter: 'scenario', counts });
  const { action: scenarioFolderAction, controller } = findAction(
    'gallery-filter-folder-scenario',
    { counts }
  );
  const { action: webSnapshotFolderAction } = findAction('gallery-filter-folder-web-snapshot', {
    counts,
  });

  expect(scenarioSortAction.title).toBe('gallery.app.sortNameAsc');
  expect(mediaSortAction.title).toBe('gallery.app.sortSizeDesc');
  expect(
    buildGalleryCommandPaletteActions(scenarioController, createActions()).some(
      ({ id }) => id === 'gallery-filter-sort-size-desc'
    )
  ).toBe(false);
  expect(
    buildGalleryCommandPaletteActions(scenarioController, createActions()).some(
      ({ id }) => id === 'gallery-filter-folder-export'
    )
  ).toBe(true);
  expect(webSnapshotFolderAction.icon).toBeTruthy();

  scenarioFolderAction.onSelect?.();
  expect(controller.actions.filters.setFolderFilter).toHaveBeenCalledWith('scenario');
});

it('routes refresh through the override when provided and falls back to controller refresh', () => {
  const { controller } = createController();
  controller.actions.storage.refresh = vi.fn(async () => undefined);
  const onRefresh = vi.fn();
  const actions = createActions();
  const [overrideRefreshAction] = buildGalleryCommandPaletteActions(
    controller,
    actions,
    onRefresh
  ).filter(({ id }) => id === 'gallery-refresh');
  const [fallbackRefreshAction] = buildGalleryCommandPaletteActions(controller, actions).filter(
    ({ id }) => id === 'gallery-refresh'
  );

  overrideRefreshAction?.onSelect?.();
  fallbackRefreshAction?.onSelect?.();

  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(controller.actions.storage.refresh).toHaveBeenCalledTimes(1);
});

it('offers recently modified sorting and commits its typed mode', () => {
  const { action, controller } = findAction('gallery-filter-sort-recently-modified');
  expect(action.title).toBe('gallery.app.sortRecentlyModified');
  action.onSelect?.();
  expect(controller.actions.filters.setSortMode).toHaveBeenCalledWith('recently-modified');
});

it('disables selection and preview actions without context and enables them when context exists', () => {
  const empty = findAction('gallery-selection-delete');
  const selection = findAction('gallery-selection-delete', {
    selectedItems: [createMediaItem()],
  });
  const preview = findAction('gallery-preview-open-editor', {
    previewItem: createMediaItem({ id: 'asset-preview' }),
  });

  expect(empty.action.disabled).toBe(true);

  selection.action.onSelect?.();
  preview.action.onSelect?.();

  expect(selection.actions.selection.deleteMany).toHaveBeenCalledWith([createMediaItem()]);
  expect(preview.actions.preview.openInEditor).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'asset-preview' })
  );

  const unavailable = findAction('gallery-preview-open-editor', {
    previewItem: createVideoProjectItem({ unavailableReason: 'unsupported-engine1' }),
  });
  expect(unavailable.action.disabled).toBe(true);

  const originalDownload = findAction('gallery-preview-download-original', {
    previewItem: createMediaItem({ id: 'image-original', imageContentState: 'edited' }),
  });
  const saveCopy = findAction('gallery-preview-save-copy', {
    previewItem: createMediaItem({ id: 'image-copy' }),
  });
  const restoreOriginal = findAction('gallery-preview-restore-original', {
    previewItem: createMediaItem({ id: 'image-restore', imageContentState: 'edited' }),
  });
  const pristineOriginalDownload = findAction('gallery-preview-download-original', {
    previewItem: createMediaItem({ id: 'image-pristine', imageContentState: 'original' }),
  });
  originalDownload.action.onSelect?.();
  saveCopy.action.onSelect?.();
  restoreOriginal.action.onSelect?.();
  expect(originalDownload.actions.preview.downloadOriginal).toHaveBeenCalledOnce();
  expect(saveCopy.actions.preview.saveCopy).toHaveBeenCalledOnce();
  expect(restoreOriginal.actions.preview.restoreOriginal).toHaveBeenCalledOnce();
  expect(pristineOriginalDownload.action.disabled).toBe(true);
});

it('keeps selected backup and original-only ZIP as separate commands', () => {
  const backup = findAction('gallery-selection-download-backup', {
    selectedItems: [createMediaItem()],
  });
  const zip = findAction('gallery-selection-download-zip', {
    selectedItems: [createMediaItem()],
  });

  backup.action.onSelect?.();
  zip.action.onSelect?.();

  expect(backup.actions.selection.downloadBackup).toHaveBeenCalledTimes(1);
  expect(zip.actions.selection.downloadZip).toHaveBeenCalledTimes(1);
});

it('marks active filters as current context and keeps disabled reasons on guarded actions', () => {
  const { action: activeFolderAction } = findAction('gallery-filter-folder-scenario', {
    folderFilter: 'scenario',
    counts: { all: 1, audio: 0, screenshot: 0, recording: 0, export: 0, scenario: 1 },
  });
  const { action: emptyPreviewAction } = findAction('gallery-preview-download');

  expect(activeFolderAction.subtitle).toBe('shared.ui.commandPaletteCurrentContextHint');
  expect(emptyPreviewAction.disabled).toBe(true);
  expect(emptyPreviewAction.disabledReason).toBe('shared.ui.commandPaletteDisabledContextHint');
});

it('only offers folders with items after the library snapshot loads', () => {
  const counts = { all: 2, audio: 0, screenshot: 2, recording: 0, export: 0, scenario: 0 };
  const { controller } = createController({ counts });
  controller.actions.filters.setFolderFilter = vi.fn();
  const actions = buildGalleryCommandPaletteActions(controller, createActions());
  const folderIds = actions
    .filter(({ id }) => id.startsWith('gallery-filter-folder-'))
    .map(({ id }) => id);

  expect(folderIds).toEqual(['gallery-filter-folder-all', 'gallery-filter-folder-screenshot']);
  expect(controller.actions.filters.setFolderFilter).not.toHaveBeenCalled();

  const { controller: unknownController } = createController({
    counts,
    storage: { ...controller.state.storage, hasLoadedLibrarySnapshot: false },
  });
  const unknownActions = buildGalleryCommandPaletteActions(unknownController, createActions());
  expect(unknownActions.some(({ id }) => id === 'gallery-filter-folder-audio')).toBe(true);
});

it('does not offer Library folder actions while viewing Trash counts', () => {
  const { controller } = createController({
    counts: { all: 1, audio: 0, screenshot: 1, recording: 0, export: 0, scenario: 0 },
    filters: { ...createController().controller.state.filters, trashMode: true },
  });
  const actions = buildGalleryCommandPaletteActions(controller, createActions());

  expect(actions.filter(({ id }) => id.startsWith('gallery-filter-folder-'))).toEqual([]);
});

it('disables the open command for unreachable remote Review versions', () => {
  const item = createRemoteRootGalleryItem({
    source: 'remote',
    label: 'Remote video',
    mimeType: 'video/webm',
    kind: 'video-review',
    size: 12,
    tags: [],
    createdAt: 1,
    updatedAt: 2,
    conflict: false,
    deleted: false,
    unavailable: false,
    selection: {
      rootKind: 'video-review',
      rootId: 'p',
      operationId: 'v',
      sourceDigest: 'a'.repeat(64),
    },
  });
  for (const [status, disabled] of [
    [{}, false],
    [{ conflict: true }, true],
    [{ unavailable: true }, true],
    [{ deleted: true }, true],
  ] as const) {
    const previewItem = createRemoteRootGalleryItem({ ...item.remote, ...status });
    const { action } = findAction('gallery-preview-open-editor', { previewItem });
    expect(!!action.disabled).toBe(disabled);
  }
});
