// @vitest-environment jsdom

import { createRemoteRootGalleryItem } from '../items/adapters';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createController,
  createMediaItem,
  createScenarioItem,
  runBusyAction,
} from './test-support/index';
import { useGalleryAppActions } from './useGalleryAppActions';

const actionMocks = vi.hoisted(() => ({
  copyPreviewItemMock: vi.fn(async () => undefined),
  createCancelActiveImportActionMock: vi.fn(),
  createDismissActiveImportActionMock: vi.fn(),
  createApplySelectionTagActionMock: vi.fn(),
  createBusyActionRunnerMock: vi.fn(),
  createClosePendingImportActionMock: vi.fn(),
  createClosePendingExportActionMock: vi.fn(),
  createClosePreviewActionMock: vi.fn(),
  createConfirmExportBackupActionMock: vi.fn(),
  createDeleteManyActionMock: vi.fn(),
  createExportBackupActionMock: vi.fn(),
  createInspectExportBackupActionMock: vi.fn(),
  createImportActionMock: vi.fn(),
  createImportMediaFilesActionMock: vi.fn(),
  createImportSelectedFileActionMock: vi.fn(),
  createNavigatePreviewActionMock: vi.fn(),
  savePreviewDraftAfterPendingMock: vi.fn(),
  createSaveMetadataActionMock: vi.fn(),
  createRestoreOriginalActionMock: vi.fn(),
  createSaveImageCopyActionMock: vi.fn(),
  createSelectionBackupActionMock: vi.fn(),
  createSelectedBackupExportOptionsMock: vi.fn(),
  createSelectionZipActionMock: vi.fn(),
  downloadPreviewItemMock: vi.fn(async () => undefined),
  downloadOriginalPreviewItemMock: vi.fn(async () => undefined),
  openInEditorMock: vi.fn(),
  openSnapshotScreenshotInEditorMock: vi.fn(async () => undefined),
  resetPreviewChangesMock: vi.fn(),
}));

vi.mock('./backup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./backup')>()),
  createCancelActiveImportAction: actionMocks.createCancelActiveImportActionMock,
  createClosePendingImportAction: actionMocks.createClosePendingImportActionMock,
  createClosePendingExportAction: actionMocks.createClosePendingExportActionMock,
  createConfirmExportBackupAction: actionMocks.createConfirmExportBackupActionMock,
  createExportBackupAction: actionMocks.createExportBackupActionMock,
  createImportAction: actionMocks.createImportActionMock,
  createImportSelectedFileAction: actionMocks.createImportSelectedFileActionMock,
  createInspectExportBackupAction: actionMocks.createInspectExportBackupActionMock,
  createSelectedBackupExportOptions: actionMocks.createSelectedBackupExportOptionsMock,
  createDismissActiveImportAction: actionMocks.createDismissActiveImportActionMock,
}));

vi.mock('./preview', () => ({
  copyPreviewItem: actionMocks.copyPreviewItemMock,
  createClosePreviewAction: actionMocks.createClosePreviewActionMock,
  createSaveMetadataAction: actionMocks.createSaveMetadataActionMock,
  createRestoreOriginalAction: actionMocks.createRestoreOriginalActionMock,
  createSaveImageCopyAction: actionMocks.createSaveImageCopyActionMock,
  downloadPreviewItem: actionMocks.downloadPreviewItemMock,
  downloadOriginalPreviewItem: actionMocks.downloadOriginalPreviewItemMock,
  openInEditor: actionMocks.openInEditorMock,
  resetPreviewChanges: actionMocks.resetPreviewChangesMock,
}));

vi.mock('./preview-navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./preview-navigation')>()),
  createNavigatePreviewAction: actionMocks.createNavigatePreviewActionMock,
  savePreviewDraftAfterPending: actionMocks.savePreviewDraftAfterPendingMock,
}));

vi.mock('./media-file-import', () => ({
  createImportMediaFilesAction: actionMocks.createImportMediaFilesActionMock,
}));

vi.mock('./selection', () => ({
  createApplySelectionTagAction: actionMocks.createApplySelectionTagActionMock,
  createDeleteManyAction: actionMocks.createDeleteManyActionMock,
}));

vi.mock('./selection-export', () => ({
  createSelectionBackupAction: actionMocks.createSelectionBackupActionMock,
  createSelectionZipAction: actionMocks.createSelectionZipActionMock,
}));

vi.mock('./shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shared')>()),
  createBusyActionRunner: actionMocks.createBusyActionRunnerMock,
}));

vi.mock('./snapshot-screenshot', () => ({
  openSnapshotScreenshotInEditor: actionMocks.openSnapshotScreenshotInEditorMock,
}));

function prepareActionFactoryMocks() {
  actionMocks.createBusyActionRunnerMock.mockReturnValue(runBusyAction);
  actionMocks.savePreviewDraftAfterPendingMock.mockResolvedValue(false);
  actionMocks.createDeleteManyActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createClosePendingExportActionMock.mockReturnValue(vi.fn());
  actionMocks.createClosePendingImportActionMock.mockReturnValue(vi.fn());
  actionMocks.createCancelActiveImportActionMock.mockReturnValue(vi.fn());
  actionMocks.createDismissActiveImportActionMock.mockReturnValue(vi.fn());
  actionMocks.createConfirmExportBackupActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createExportBackupActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createInspectExportBackupActionMock.mockReturnValue(vi.fn(async () => ({})));
  actionMocks.createImportSelectedFileActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createImportMediaFilesActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createImportActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createClosePreviewActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createNavigatePreviewActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createSelectionBackupActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createSelectionZipActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createSaveMetadataActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createApplySelectionTagActionMock.mockReturnValue(vi.fn(async () => undefined));
  actionMocks.createRestoreOriginalActionMock.mockReturnValue(vi.fn());
  actionMocks.createSaveImageCopyActionMock.mockReturnValue(vi.fn(async () => undefined));
}

const mountedRoots: Root[] = [];

function renderActions(controller: Parameters<typeof useGalleryAppActions>[0]) {
  const root = createRoot(document.createElement('div'));
  mountedRoots.push(root);
  const result: { current?: ReturnType<typeof useGalleryAppActions> } = {};
  function Harness() {
    result.current = useGalleryAppActions(controller);
    return null;
  }
  act(() => root.render(createElement(Harness)));
  if (!result.current) throw new Error('Gallery actions did not render');
  return result.current;
}

afterEach(() => {
  for (const root of mountedRoots.splice(0)) act(() => root.unmount());
});

describe('useGalleryAppActions', () => {
  it('wires gallery action factories through the shared busy runner and preview helpers', async () => {
    vi.clearAllMocks();
    prepareActionFactoryMocks();
    const { controller, getState } = createController({
      previewItem: createMediaItem({ id: 'asset-1' }),
    });
    const actions = renderActions(controller);
    const backupOptions = {
      includeDrafts: false,
      scope: 'all' as const,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: true,
    };

    await actions.selection.deleteMany([createMediaItem({ id: 'asset-2' })]);
    const readController = actionMocks.createDeleteManyActionMock.mock.calls.at(-1)?.[1];
    expect(readController()).toBe(controller);
    await actions.backup.exportBackup();
    await actions.backup.confirmExport(backupOptions);
    await actions.backup.inspectExport(backupOptions);
    await actions.importing.importSelectedFile(null);
    await actions.importing.importBackup('replace');
    actions.importing.closePendingImport();
    actions.importing.closePendingMediaImport();
    await actions.importing.importMediaFiles([]);
    await actions.importing.confirmMediaFileImport('skip');
    actions.importing.cancelActiveImport();
    actions.importing.dismissActiveImport();
    await actions.selection.downloadBackup();
    await actions.selection.downloadZip();
    await actions.preview.saveMetadata();
    await actions.preview.navigate(createMediaItem({ id: 'asset-next' }));
    await actions.selection.applyTag();
    actions.preview.copy();
    actions.preview.download();
    actions.preview.downloadOriginal();
    actions.preview.restoreOriginal();
    actions.preview.saveCopy();
    actions.preview.openSnapshotScreenshotInEditor();
    actions.preview.openInEditor(createMediaItem({ id: 'asset-3', kind: 'recording' }));

    expect(actionMocks.createBusyActionRunnerMock).toHaveBeenCalledWith(controller);
    expect(actions.importing.importDroppedFiles).toEqual(expect.any(Function));
    expect(getState().storage.pendingMediaImport).toBeNull();
    expect(actionMocks.createInspectExportBackupActionMock).toHaveBeenCalledTimes(1);
    expect(actionMocks.createNavigatePreviewActionMock).toHaveBeenCalledWith(
      controller,
      expect.objectContaining({ revision: 0 }),
      expect.any(Function)
    );
    expect(actionMocks.copyPreviewItemMock).toHaveBeenCalledWith(controller, runBusyAction);
    expect(actionMocks.downloadPreviewItemMock).toHaveBeenCalledWith(
      controller,
      runBusyAction,
      expect.any(Function)
    );
    expect(actionMocks.downloadOriginalPreviewItemMock).toHaveBeenCalledWith(
      controller,
      runBusyAction
    );
    expect(actionMocks.createRestoreOriginalActionMock).toHaveBeenCalledWith(
      controller,
      runBusyAction
    );
    expect(actionMocks.createSaveImageCopyActionMock).toHaveBeenCalledWith(
      controller,
      runBusyAction
    );
    expect(actionMocks.openSnapshotScreenshotInEditorMock).toHaveBeenCalledWith(
      controller,
      runBusyAction,
      expect.any(Function)
    );
    expect(actionMocks.openInEditorMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'asset-3' }),
      expect.any(Function)
    );
  });

  it('keeps the Scenario open request inside the Gallery action until admission settles', async () => {
    vi.clearAllMocks();
    prepareActionFactoryMocks();
    const runner = vi.fn(runBusyAction);
    actionMocks.createBusyActionRunnerMock.mockReturnValue(runner);
    const item = createScenarioItem();
    const { controller } = createController({ previewItem: item });
    const admission = Promise.withResolvers<void>();
    actionMocks.openInEditorMock.mockReturnValueOnce(admission.promise);
    const actions = renderActions(controller);

    actions.preview.openInEditor(item);

    expect(runner).toHaveBeenCalledOnce();
    expect(actionMocks.openInEditorMock).toHaveBeenCalledExactlyOnceWith(
      item,
      expect.any(Function)
    );
    const complete = vi.fn();
    const action = runner.mock.results[0]?.value;
    void action?.then(complete);
    await Promise.resolve();
    expect(complete).not.toHaveBeenCalled();
    admission.resolve();
    await action;
    expect(complete).toHaveBeenCalledOnce();
  });

  it('requests the pinned remote target from the active inspector only', () => {
    vi.clearAllMocks();
    prepareActionFactoryMocks();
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
    const { controller, getState } = createController({
      previewItem: item,
      previewInspectorCollapsed: true,
    });
    const actions = renderActions(controller);
    actions.preview.openInEditor(item);
    const opened = getState().preview.session;
    expect(opened).toMatchObject({
      inspectorCollapsed: false,
      reviewRequest: { target: 'choose' },
    });
    actions.preview.openInEditor({ ...item, id: 'old' });
    expect(getState().preview.session).toBe(opened);
    expect(actionMocks.openInEditorMock).not.toHaveBeenCalled();
  });

  it('opens the selected original project picker and refuses a stale selection', () => {
    vi.clearAllMocks();
    prepareActionFactoryMocks();
    const item = createMediaItem({ id: 'original', kind: 'screenshot' });
    const { controller, getState } = createController({
      previewItem: item,
      previewInspectorCollapsed: true,
    });
    const actions = renderActions(controller);

    actions.preview.openInEditor(item);
    expect(getState().preview.session).toMatchObject({
      item,
      inspectorCollapsed: false,
      imageProjectPickerRequest: expect.any(String),
    });
    const current = getState().preview.session;
    actions.preview.openInEditor(createMediaItem({ id: 'former-original' }));
    expect(getState().preview.session).toBe(current);
    expect(actionMocks.openInEditorMock).not.toHaveBeenCalled();
  });

  it('confirms a pending media import with the selected conflict strategy', async () => {
    vi.clearAllMocks();
    prepareActionFactoryMocks();
    const pendingFiles = [new File(['image'], 'photo.png', { type: 'image/png' })];
    const { controller } = createController({
      pendingMediaImport: { conflicts: [], files: pendingFiles },
    });
    const importMediaFiles = vi.fn(async () => undefined);
    actionMocks.createImportMediaFilesActionMock.mockReturnValue(importMediaFiles);

    const actions = renderActions(controller);
    await actions.importing.confirmMediaFileImport('duplicate');

    expect(importMediaFiles).toHaveBeenCalledWith(pendingFiles, 'duplicate');
  });
});

it('closes the current preview through fresh callbacks and rejects callbacks after replacement', async () => {
  vi.clearAllMocks();
  prepareActionFactoryMocks();
  const { controller } = createController({ previewItem: createMediaItem({ id: 'source' }) });
  const saved = vi.fn();
  actionMocks.createClosePreviewActionMock.mockImplementation(
    (current, canContinue, save) => async () => {
      expect(canContinue()).toBe(true);
      saved(await save());
      expect(actionMocks.savePreviewDraftAfterPendingMock.mock.calls.at(-1)?.[4]()).toBe(true);
      current.actions.preview.setPreview({ inspectorCollapsed: false, item: null, url: null });
      expect(canContinue()).toBe(false);
    }
  );
  const actions = renderActions(controller);
  await actions.preview.close();
  expect(saved).toHaveBeenCalledWith(false);
  expect(controller.state.preview.session.item).toBeNull();
  await actions.preview.close();
  expect(actionMocks.createClosePreviewActionMock).toHaveBeenCalledOnce();
});

it('retries a failed pending preview save before closing and rejects an obsolete save result', async () => {
  vi.clearAllMocks();
  prepareActionFactoryMocks();
  const { controller } = createController({ previewItem: createMediaItem({ id: 'source' }) });
  const actions = renderActions(controller);
  await actions.preview.navigate(createMediaItem({ id: 'next' }));
  const coordinator = actionMocks.createNavigatePreviewActionMock.mock.calls.at(-1)?.[1];
  const gate = Promise.withResolvers<boolean>();
  coordinator.pendingSave = { sourceId: 'source', draftKey: 'same', promise: gate.promise };
  actionMocks.savePreviewDraftAfterPendingMock.mockResolvedValue(null);
  const saved = vi.fn();
  actionMocks.createClosePreviewActionMock.mockImplementation(
    (_current, _canContinue, save) => async () => saved(await save())
  );
  const closing = actions.preview.close();
  expect(actionMocks.createClosePreviewActionMock).not.toHaveBeenCalled();
  gate.reject(new Error('write failed'));
  await closing;
  expect(actionMocks.createClosePreviewActionMock).toHaveBeenCalledOnce();
  expect(saved).toHaveBeenCalledWith(false);
  expect(controller.state.preview.session.item?.id).toBe('source');
});

it('ignores a pending close superseded by another preview request', async () => {
  vi.clearAllMocks();
  prepareActionFactoryMocks();
  const { controller } = createController({ previewItem: createMediaItem({ id: 'source' }) });
  const actions = renderActions(controller);
  await actions.preview.navigate(createMediaItem({ id: 'next' }));
  const coordinator = actionMocks.createNavigatePreviewActionMock.mock.calls.at(-1)?.[1];
  const gate = Promise.withResolvers<boolean>();
  coordinator.pendingSave = { sourceId: 'source', draftKey: 'same', promise: gate.promise };
  const closing = actions.preview.close();
  coordinator.revision += 1;
  gate.resolve(true);
  await closing;
  expect(actionMocks.createClosePreviewActionMock).not.toHaveBeenCalled();
  expect(controller.state.preview.session.item?.id).toBe('source');
});
