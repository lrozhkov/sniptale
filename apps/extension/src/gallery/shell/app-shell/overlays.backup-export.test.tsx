// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGalleryState } from '../../library/actions/test-support/index';
import { GalleryOverlays } from './overlays';

const { backupExportPropsMock } = vi.hoisted(() => ({
  backupExportPropsMock: vi.fn(),
}));

vi.mock('@sniptale/ui/product-feedback/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/confirm-dialog')>()),
  ProductConfirmDialog: () => null,
}));

vi.mock('../../library/modals/backup-export-content', () => ({
  BackupExportModalContent: (props: unknown) => {
    backupExportPropsMock(props);
    return <div data-ui="test.backup-export-modal" />;
  },
}));

vi.mock('../../library/modals/import-conflict-content', () => ({
  ImportConflictModalContent: () => null,
}));

vi.mock('../../library/preview', () => ({
  PreviewPanel: () => null,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createCallbackProps() {
  return {
    onActiveTagsChange: vi.fn(),
    onActiveImportCancel: vi.fn(),
    onActiveImportDismiss: vi.fn(),
    onAddTag: vi.fn(),
    onApplySelectionTag: vi.fn(),
    onBackupExportConfirm: vi.fn(),
    onBackupExportInspect: vi.fn(async () => createPendingExportState().summary),
    onBannerDismiss: vi.fn(),
    onClearSelection: vi.fn(),
    onConfirmDialogClose: vi.fn(),
    onDeletionRequestClose: vi.fn(),
    onDeleteMany: vi.fn(),
    onExportBackup: vi.fn(),
    onFilenameChange: vi.fn(),
    onFolderFilterChange: vi.fn(),
    onImport: vi.fn(),
    onImportBackupClick: vi.fn(),
    onImportMediaClick: vi.fn(),
    onImportFileChange: vi.fn(),
    onMediaImportFileChange: vi.fn(),
    onPendingExportClose: vi.fn(),
    onPendingImportClose: vi.fn(),
    onPendingMediaImportClose: vi.fn(),
    onMediaImportConfirm: vi.fn(),
    onPreviewClose: vi.fn(),
    onPreviewCopy: vi.fn(),
    onPreviewBackup: vi.fn(),
    onPreviewDelete: vi.fn(),
    onPreviewDownload: vi.fn(),
    onPreviewDownloadOriginal: vi.fn(),
    onPreviewEdit: vi.fn(),
    onPreviewInspectorToggle: vi.fn(),
    onPreviewOpen: vi.fn(),
    onPreviewNavigate: vi.fn(),
    onPreviewOpenSnapshotScreenshot: vi.fn(),
    onPreviewResetChanges: vi.fn(),
    onPreviewRestoreOriginal: vi.fn(),
    onPreviewSaveCopy: vi.fn(),
    onRemoveTag: vi.fn(),
    onResetFilters: vi.fn(),
    onSelectAllFiltered: vi.fn(),
    onSearchChange: vi.fn(),
    onSearchCommit: vi.fn(),
    onSelectionTagDraftChange: vi.fn(),
    onSelectionBackup: vi.fn(),
    onSelectionZip: vi.fn(),
    onSortModeChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onTagDraftChange: vi.fn(),
    onToggleSelection: vi.fn(),
    onSelectRange: vi.fn(() => new Set<string>()),
  };
}

function createPendingExportState() {
  return {
    options: {
      includeDrafts: false,
      scope: 'all' as const,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: true,
    },
    summary: {
      approximateSizeBytes: 4096,
      assetCount: 2,
      draftCount: 0,
      dataClasses: {
        drafts: false,
        mediaAssets: true,
        recordings: true,
        savedViews: true,
        scenarioProjects: true,
        sourceMetadata: true,
        telemetry: true,
        thumbnails: true,
        videoProjects: true,
        webSnapshots: true,
      },
      recordingCount: 1,
      savedViewCount: 2,
      scenarioProjectCount: 0,
      selectedCount: 0,
      sourceMetadataCount: 2,
      thumbnailCount: 1,
      videoProjectCount: 0,
      webSnapshotCount: 1,
    },
  };
}

function createLayoutProps() {
  return {
    gridViewportRef: { current: null },
    importInputRef: { current: null },
    importTriggerRef: { current: null },
    mediaImportInputRef: { current: null },
    mediaImportTriggerRef: { current: null },
    ...createCallbackProps(),
    state: createGalleryState({ pendingExport: createPendingExportState() }),
    viewMode: 'compact-grid' as const,
  };
}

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

it('wires backup export overlay to parent app-shell callbacks', async () => {
  const props = createLayoutProps();

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  const backupExportProps = backupExportPropsMock.mock.lastCall?.[0] as {
    isExporting: boolean;
    onClose: () => void;
    onExport: (options: unknown) => Promise<void>;
    onInspect: (options: unknown) => Promise<unknown>;
    options: unknown;
    summary: unknown;
  };

  await backupExportProps.onExport({ scope: 'all' });
  await backupExportProps.onInspect({ scope: 'all' });
  backupExportProps.onClose();

  expect(backupExportProps.isExporting).toBe(false);
  expect(backupExportProps.summary).toEqual(props.state.storage.pendingExport?.summary);
  expect(backupExportProps.options).toEqual(props.state.storage.pendingExport?.options);
  expect(props.onBackupExportConfirm).toHaveBeenCalledWith({ scope: 'all' });
  expect(props.onBackupExportInspect).toHaveBeenCalledWith({ scope: 'all' });
  expect(props.onPendingExportClose).toHaveBeenCalledTimes(1);
});

it('forwards active busy state to backup export overlay as isExporting', () => {
  const props = {
    ...createLayoutProps(),
    state: createGalleryState({ pendingExport: createPendingExportState() }),
  };
  props.state.storage.isBusy = true;

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  expect(backupExportPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ isExporting: true })
  );
});
