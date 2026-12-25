// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createGalleryState,
  createMediaItem,
  createScenarioItem,
  createScenarioExportItem,
} from '../../library/actions/test-support/index';
import { createLocalBackupSummary } from './backup-export.test-support';

const {
  confirmDialogPropsMock,
  importConflictPropsMock,
  mediaImportConflictPropsMock,
  previewPanelPropsMock,
  previewPanelReal,
} = vi.hoisted(() => ({
  confirmDialogPropsMock: vi.fn(),
  importConflictPropsMock: vi.fn(),
  mediaImportConflictPropsMock: vi.fn(),
  previewPanelPropsMock: vi.fn(),
  previewPanelReal: { enabled: false },
}));

vi.mock('@sniptale/ui/product-feedback/confirm-dialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/ui/product-feedback/confirm-dialog')>()),
  ProductConfirmDialog: (props: unknown) => {
    confirmDialogPropsMock(props);
    return <div data-ui="test.confirm-dialog" />;
  },
}));

vi.mock('../../library/modals/backup-export-content', () => ({
  BackupExportModalContent: () => null,
}));

vi.mock('../../library/modals/import-conflict-content', () => ({
  ImportConflictModalContent: (props: unknown) => {
    importConflictPropsMock(props);
    return <div data-ui="test.import-modal" />;
  },
}));

vi.mock('../../library/modals/media-import-conflict-content', () => ({
  MediaImportConflictModalContent: (props: unknown) => {
    mediaImportConflictPropsMock(props);
    return <div data-ui="test.media-import-modal" />;
  },
}));

vi.mock('../../library/preview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../library/preview')>();
  return {
    PreviewPanel: (props: Parameters<typeof actual.PreviewPanel>[0]) => {
      previewPanelPropsMock(props);
      if (previewPanelReal.enabled) return <actual.PreviewPanel {...props} />;
      return <div data-ui="test.preview-panel" />;
    },
  };
});

import { GalleryOverlays } from './overlays';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createLayoutProps() {
  return {
    gridViewportRef: { current: null },
    importInputRef: { current: null },
    importTriggerRef: { current: null },
    mediaImportInputRef: { current: null },
    mediaImportTriggerRef: { current: null },
    onActiveTagsChange: vi.fn(),
    onActiveImportCancel: vi.fn(),
    onActiveImportDismiss: vi.fn(),
    onAddTag: vi.fn(),
    onApplySelectionTag: vi.fn(),
    onBackupExportConfirm: vi.fn(),
    onBackupExportInspect: vi.fn(async () => createLocalBackupSummary()),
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
    onPreviewPresented: vi.fn(),
    onPreviewClose: vi.fn(),
    onPreviewInspectorToggle: vi.fn(),
    onPreviewCopy: vi.fn(),
    onPreviewBackup: vi.fn(),
    onPreviewDelete: vi.fn(),
    onPreviewDownload: vi.fn(),
    onPreviewDownloadOriginal: vi.fn(),
    onPreviewEdit: vi.fn(),
    onPreviewOpen: vi.fn(),
    onPreviewNavigate: vi.fn(),
    onPreviewOpenSnapshotScreenshot: vi.fn(),
    onPreviewResetChanges: vi.fn(),
    onPreviewRestoreTrash: vi.fn(async () => true),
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
    state: createGalleryState(),
    viewMode: 'compact-grid' as const,
  };
}

function createOpenOverlayProps(onConfirm = vi.fn()) {
  const props = createLayoutProps();
  props.state = createGalleryState({
    confirmDialog: {
      cancelText: 'Cancel',
      confirmText: 'Delete',
      message: 'Confirm',
      onConfirm: async () => onConfirm(),
      title: 'Delete item',
    },
    pendingImport: {
      file: new File(['backup'], 'backup.zip', { type: 'application/zip' }),
      summary: {
        archiveFingerprint: 'a'.repeat(64),
        assetCount: 2,
        conflicts: ['asset-1'],
        manifest: {
          assetCount: 2,
          effectBundleCount: 0,
          exportedAt: '2026-03-31T00:00:00.000Z',
          format: 'sniptale-backup',
          thumbnailCount: 1,
          version: 1,
        },
        rootCount: 2,
        thumbnailCount: 1,
        totalBytes: 1024,
      },
    },
    previewItem: createMediaItem({ id: 'asset-7' }),
    previewInspectorCollapsed: false,
    previewUrl: 'blob:preview',
    previewDraft: {
      filename: 'capture.png',
      hasChanges: true,
      tagInput: 'draft',
      tags: ['alpha'],
    },
  });

  return props;
}

type PreviewOverlayProps = {
  selection?: { selected: boolean; toggle: () => void };
  onBackup: () => Promise<void>;
  item: { id: string };
  navigation?: {
    current: number;
    total: number;
    hasPrevious: boolean;
    hasNext: boolean;
    onPrevious: () => void;
    onNext: () => void;
  };
  onAddTag: () => void;
  onClose: () => void;
  onCopy: () => Promise<void>;
  onDelete: () => Promise<void>;
  onDownload: () => Promise<void>;
  onEdit: () => void;
  onRestoreTrash?: () => Promise<boolean>;
  trashMode?: boolean;
  onFilenameChange: (value: string) => void;
  onInspectorToggle: () => void;
  onRemoveTag: (tag: string) => void;
  onResetChanges: () => void;
  onTagDraftChange: (value: string) => void;
  hasChanges: boolean;
  previewUrl: string;
  tagDraft: string;
  tagDrafts: string[];
};

async function invokePreviewCallbacks(previewProps: PreviewOverlayProps) {
  previewProps.onClose();
  previewProps.onInspectorToggle();
  previewProps.onFilenameChange('renamed.png');
  previewProps.onTagDraftChange('next-tag');
  previewProps.onRemoveTag('alpha');
  previewProps.onAddTag();
  previewProps.onResetChanges();
  await previewProps.onBackup();
  await previewProps.onDownload();
  await previewProps.onCopy();
  previewProps.onEdit();
  await previewProps.onDelete();
}

beforeEach(() => {
  vi.clearAllMocks();
  previewPanelReal.enabled = false;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

it('keeps the real zoom toolbar mounted while navigating to a loading image', () => {
  previewPanelReal.enabled = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1600;
      naturalHeight = 900;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onload?.();
      }
    }
  );
  const first = createMediaItem({ id: 'zoom-first', kind: 'image', mimeType: 'image/png' });
  const second = createMediaItem({ id: 'zoom-second', kind: 'image', mimeType: 'image/png' });
  const props = createLayoutProps();
  props.state = createGalleryState({
    previewItem: first,
    previewUrl: 'blob:first',
    filteredItems: [first, second],
  });
  props.state.preview.session.loadStatus = 'ready';
  props.state.preview.session.requestRevision = 1;
  act(() => root?.render(<GalleryOverlays {...props} />));
  expect(props.onPreviewPresented).toHaveBeenCalledWith({
    requestRevision: 1,
    url: 'blob:first',
    outcome: 'presented',
  });
  const image = container?.querySelector('img');
  if (image) {
    Object.defineProperties(image, {
      naturalWidth: { configurable: true, value: 1600 },
      naturalHeight: { configurable: true, value: 900 },
    });
    act(() => image.dispatchEvent(new Event('load')));
  }
  const toolbar = container?.querySelector<HTMLInputElement>(
    '[data-ui="gallery.preview.zoomSlider"]'
  );
  expect(toolbar).not.toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(toolbar, '1.5');
    toolbar?.dispatchEvent(new Event('input', { bubbles: true }));
    toolbar?.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const lock = toolbar
    ?.closest('[data-ui="gallery.preview.zoomSliderPanel"]')
    ?.querySelector<HTMLButtonElement>('[aria-pressed]');
  expect(lock?.disabled).toBe(false);
  act(() => lock?.click());
  expect(lock?.getAttribute('aria-pressed')).toBe('true');

  props.state = createGalleryState({
    previewItem: second,
    previewUrl: null,
    filteredItems: [first, second],
  });
  props.state.preview.session.loadStatus = 'loading';
  act(() => root?.render(<GalleryOverlays {...props} />));
  expect(container?.querySelector('[data-ui="gallery.preview.zoomSlider"]')).toBe(toolbar);
  expect(toolbar?.value).toBe('1.5');
  expect(toolbar?.disabled).toBe(true);
  expect(lock?.disabled).toBe(true);
  expect(lock?.getAttribute('aria-pressed')).toBe('true');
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

it('renders no overlay surfaces when the app-shell state is closed', () => {
  const props = createLayoutProps();

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  expect(container?.textContent).toBe('');
  expect(importConflictPropsMock).not.toHaveBeenCalled();
  expect(confirmDialogPropsMock).not.toHaveBeenCalled();
  expect(previewPanelPropsMock).not.toHaveBeenCalled();
});

it('wires import and confirm overlays to parent callbacks', async () => {
  const onConfirm = vi.fn();
  const props = createOpenOverlayProps(onConfirm);

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  const importModalProps = importConflictPropsMock.mock.lastCall?.[0] as {
    onClose: () => void;
    onImport: (strategy: unknown) => Promise<void>;
    summary: unknown;
  };
  const confirmModalProps = confirmDialogPropsMock.mock.lastCall?.[0] as {
    dialogClassName: string;
    onCancel: () => void;
    onConfirm: () => void;
  };

  await importModalProps.onImport('replace');
  importModalProps.onClose();
  confirmModalProps.onCancel();
  confirmModalProps.onConfirm();

  expect(importModalProps.summary).toEqual(props.state.storage.pendingImport?.summary);
  expect(confirmModalProps.dialogClassName).toBe('sniptale-compact-workspace');
  expect(props.onImport).toHaveBeenCalledWith('replace');
  expect(props.onPendingImportClose).toHaveBeenCalledTimes(1);
  expect(props.onConfirmDialogClose).toHaveBeenCalledTimes(1);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it('wires local media conflict decisions through the dedicated overlay', () => {
  const props = createLayoutProps();
  props.state = createGalleryState({
    pendingMediaImport: {
      conflicts: [{ filename: 'capture.png', size: 1024 }],
      files: [new File(['image'], 'capture.png', { type: 'image/png' })],
    },
  });

  act(() => root?.render(<GalleryOverlays {...props} />));

  const modalProps = mediaImportConflictPropsMock.mock.lastCall?.[0] as {
    fileCount: number;
    onClose: () => void;
    onImport: (strategy: 'duplicate') => void;
  };
  expect(modalProps.fileCount).toBe(1);
  modalProps.onImport('duplicate');
  modalProps.onClose();
  expect(props.onMediaImportConfirm).toHaveBeenCalledWith('duplicate');
  expect(props.onPendingMediaImportClose).toHaveBeenCalledTimes(1);
});

it('wires preview overlay callbacks to the parent app-shell actions', async () => {
  const props = createOpenOverlayProps();

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  const previewProps = previewPanelPropsMock.mock.lastCall?.[0] as PreviewOverlayProps;

  await invokePreviewCallbacks(previewProps);

  expect(previewProps.hasChanges).toBe(true);
  expect(previewProps.previewUrl).toBe('blob:preview');
  expect(previewProps.tagDraft).toBe('draft');
  expect(previewProps.tagDrafts).toEqual(['alpha']);
  expect(props.onPreviewClose).toHaveBeenCalledTimes(1);
  expect(props.onPreviewInspectorToggle).toHaveBeenCalledTimes(1);
  expect(props.onFilenameChange).toHaveBeenCalledWith('renamed.png');
  expect(props.onTagDraftChange).toHaveBeenCalledWith('next-tag');
  expect(props.onRemoveTag).toHaveBeenCalledWith('alpha');
  expect(props.onAddTag).toHaveBeenCalledTimes(1);
  expect(props.onPreviewResetChanges).toHaveBeenCalledTimes(1);
  expect(props.onPreviewBackup).toHaveBeenCalledWith(props.state.preview.session.item);
  expect(props.onPreviewDownload).toHaveBeenCalledTimes(1);
  expect(props.onPreviewCopy).toHaveBeenCalledTimes(1);
  expect(props.onPreviewEdit).toHaveBeenCalledWith(props.state.preview.session.item);
  expect(props.onPreviewDelete).toHaveBeenCalledWith(props.state.preview.session.item, undefined);
});

it('passes the selected media load outcome to the keyed preview panel', () => {
  const props = createOpenOverlayProps();
  props.state.preview.session.loadStatus = 'missing';
  props.state.preview.session.url = null;

  act(() => root?.render(<GalleryOverlays {...props} />));

  const previewProps = previewPanelPropsMock.mock.lastCall?.[0] as {
    item: { id: string };
    previewLoadStatus?: string;
    previewUrl: string | null;
  };
  expect(previewProps.item.id).toBe(props.state.preview.session.item?.id);
  expect(previewProps.previewLoadStatus).toBe('missing');
  expect(previewProps.previewUrl).toBeNull();
});

it('omits optional preview props when the preview draft has no reset state or tag catalog', () => {
  const { onPreviewResetChanges: _onPreviewResetChanges, ...props } = createOpenOverlayProps();
  props.state = createGalleryState({
    allTags: [],
    previewItem: createMediaItem({ id: 'asset-9' }),
    previewInspectorCollapsed: false,
    previewUrl: 'blob:preview',
    previewDraft: {
      filename: 'capture.png',
      hasChanges: false,
      tagInput: '',
      tags: [],
    },
  });

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  const previewProps = previewPanelPropsMock.mock.lastCall?.[0] as Record<string, unknown>;

  expect(previewProps['allTags']).toBeUndefined();
  expect(previewProps['hasChanges']).toBeUndefined();
  expect(previewProps['onResetChanges']).toBeUndefined();
});

it('builds bounded previous and next navigation from the filtered media list', () => {
  const props = createLayoutProps();
  const items = [
    createMediaItem({ id: 'asset-1' }),
    createMediaItem({ id: 'asset-2' }),
    createMediaItem({ id: 'asset-3' }),
  ];
  props.state = createGalleryState({
    filteredItems: items,
    previewItem: items[1] ?? null,
    previewUrl: 'blob:preview',
  });

  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });

  const previewProps = previewPanelPropsMock.mock.lastCall?.[0] as PreviewOverlayProps;
  expect(previewProps.selection?.selected).toBe(false);
  previewProps.selection?.toggle();
  expect(props.onToggleSelection).toHaveBeenCalledWith('asset-2');
  expect(previewProps.navigation).toMatchObject({
    current: 2,
    total: 3,
    hasPrevious: true,
    hasNext: true,
  });
  act(() => {
    previewProps.navigation?.onPrevious();
    previewProps.navigation?.onNext();
  });
  expect(props.onPreviewNavigate).toHaveBeenNthCalledWith(1, items[0]);
  expect(props.onPreviewNavigate).toHaveBeenNthCalledWith(2, items[2]);
});

it('preserves confirmed async results through preview callbacks', async () => {
  const props = createOpenOverlayProps();
  props.onPreviewCopy = vi.fn().mockResolvedValue(true);
  props.onPreviewDownload = vi.fn().mockResolvedValue(false);
  act(() => {
    root?.render(<GalleryOverlays {...props} />);
  });
  const preview = previewPanelPropsMock.mock.lastCall?.[0] as PreviewOverlayProps;
  await expect(preview.onCopy()).resolves.toBe(true);
  await expect(preview.onDownload()).resolves.toBe(false);
});

it('marks a trashed preview read-only and wires its single restore action', async () => {
  const props = createLayoutProps();
  const lifecycle = { storageClass: 'library' as const, savedAt: 1, updatedAt: 2, trashedAt: 3 };
  const item = createMediaItem({ id: 'deleted', lifecycle });
  props.state = createGalleryState({
    filters: { ...props.state.filters, trashMode: true },
    previewItem: item,
  });
  act(() => root?.render(<GalleryOverlays {...props} />));
  const preview = previewPanelPropsMock.mock.lastCall?.[0] as PreviewOverlayProps;
  expect(preview.trashMode).toBe(true);
  expect(previewPanelPropsMock.mock.lastCall?.[0].listFocusReturn).toBe(true);
  expect(await preview.onRestoreTrash?.()).toBe(true);
  expect(props.onPreviewRestoreTrash).toHaveBeenCalledWith(item);
});

it('keeps scenarios and their exports in the complete filtered navigation order', () => {
  const props = createLayoutProps();
  const items = [
    createMediaItem({ id: 'before' }),
    createScenarioItem({ id: 'scenario:first', filename: 'First scenario' }),
    createScenarioItem({ id: 'scenario:second', filename: 'Second scenario' }),
    createScenarioExportItem({ id: 'scenario-export:html' }),
    createMediaItem({ id: 'after' }),
  ];
  for (let index = 0; index < items.length; index++) {
    props.state = createGalleryState({ filteredItems: items, previewItem: items[index]! });
    act(() => root?.render(<GalleryOverlays {...props} />));
    const navigation = (previewPanelPropsMock.mock.lastCall![0] as PreviewOverlayProps).navigation;
    expect(navigation).toMatchObject({
      current: index + 1,
      total: items.length,
      hasPrevious: index > 0,
      hasNext: index < items.length - 1,
    });
    vi.mocked(props.onPreviewNavigate).mockClear();
    act(() => {
      navigation?.onPrevious();
      navigation?.onNext();
    });
    expect(vi.mocked(props.onPreviewNavigate).mock.calls.map(([item]) => item)).toEqual(
      [items[index - 1], items[index + 1]].filter(Boolean)
    );
  }
  props.state = createGalleryState({ filteredItems: [items[1]!], previewItem: items[1]! });
  act(() => root?.render(<GalleryOverlays {...props} />));
  expect(
    (previewPanelPropsMock.mock.lastCall![0] as PreviewOverlayProps).navigation
  ).toBeUndefined();
});
