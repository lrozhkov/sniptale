// @vitest-environment jsdom

import { act, isValidElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createGalleryState, createMediaItem } from '../../library/actions/test-support/index';
import { EditorSettingsButton } from '../../video-review/standalone-settings';
import { createLocalBackupSummary } from './backup-export.test-support';

const { headerPropsMock, mainContentPropsMock, overlaysPropsMock, sidebarPropsMock } = vi.hoisted(
  () => ({
    headerPropsMock: vi.fn(),
    mainContentPropsMock: vi.fn(),
    overlaysPropsMock: vi.fn(),
    sidebarPropsMock: vi.fn(),
  })
);

vi.mock('../../library/main-content', () => ({
  GalleryMainContent: (props: unknown) => {
    mainContentPropsMock(props);
    return <div data-ui="test.main-content" />;
  },
}));

vi.mock('../../library/main-content/header', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../library/main-content/header')>()),
  GalleryHeader: (props: unknown) => {
    headerPropsMock(props);
    return <div data-ui="test.header" />;
  },
}));

vi.mock('./overlays', () => ({
  GalleryOverlays: (props: unknown) => {
    overlaysPropsMock(props);
    return <div data-ui="test.overlays" />;
  },
}));

vi.mock('../../library/sidebar', () => ({
  GallerySidebar: (props: unknown) => {
    sidebarPropsMock(props);
    return <div data-ui="test.sidebar" />;
  },
}));

import { GalleryAppLayout } from './layout';
import { useGalleryFolders, type GalleryFolders } from '../../state/useGalleryFolders';
import { emptyFolderSnapshot } from '../../../features/media-hub/folders/model';

vi.mock('../../library/folders/connection', () => ({
  readGalleryFolders: async () => ({
    snapshot: {
      ...emptyFolderSnapshot(),
      folders: [
        { id: 'a', name: 'Files A', tree: 'files', revision: '1', parentId: null },
        { id: 'b', name: 'Files B', tree: 'files', revision: '2', parentId: null },
      ],
    },
    enabled: true,
  }),
  saveGalleryFolderMode: vi.fn(),
  writeGalleryFolders: vi.fn(),
}));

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
    onFacetFilterChange: vi.fn(),
    onFilenameChange: vi.fn(),
    onFolderFilterChange: vi.fn(),
    onImport: vi.fn(),
    onImportBackupClick: vi.fn(),
    onImportFileChange: vi.fn(),
    onMediaImportFileChange: vi.fn(),
    onImportMediaClick: vi.fn(),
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
    onScopeChange: vi.fn(),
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

it('keeps a distinct Page Package picker separate from backup ZIP restore', () => {
  const props = {
    ...createLayoutProps(),
    webSnapshotImportInputRef: { current: null },
    webSnapshotImportTriggerRef: { current: null },
    onWebSnapshotImportFileChange: vi.fn(),
    onPendingWebSnapshotImportClose: vi.fn(),
    onWebSnapshotImportConfirm: vi.fn(async () => undefined),
    onImportWebSnapshotClick: vi.fn(),
  };
  act(() => {
    root?.render(<GalleryAppLayout {...props} />);
  });
  const inputs = Array.from(container?.querySelectorAll('input[type="file"]') ?? []);
  expect(inputs).toHaveLength(3);
  expect(inputs[0]?.getAttribute('accept')).toBe('.zip,application/zip');
  expect(inputs[2]?.getAttribute('accept')).toBe('.sniptale-page-package.zip,application/zip');
});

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
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function renderLayoutAndTriggerImport(props: ReturnType<typeof createLayoutProps>) {
  act(() => {
    root?.render(<GalleryAppLayout {...props} />);
  });

  const input = container?.querySelector('input');
  if (!input) {
    throw new Error('Expected import input');
  }

  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('wires sidebar/main/overlay sections and normalizes storage info branches', () => {
  const withStorage = createLayoutProps();
  withStorage.state = createGalleryState({
    allTags: ['alpha'],
    counts: { all: 4, audio: 0, export: 1, recording: 1, scenario: 1, screenshot: 2 },
    filteredItems: [createMediaItem({ id: 'asset-1', tags: ['alpha'] })],
    facets: [
      {
        id: 'format',
        searchable: false,
        options: [{ count: 1, label: 'PNG', value: 'png' }],
      },
    ],
    storageInfo: {
      usage: 10,
      quota: 20,
      remaining: 10,
      usageRatio: 0.5,
      pressure: 'healthy',
      isPersistent: null,
    },
  });

  renderLayoutAndTriggerImport(withStorage);

  expect(withStorage.onImportFileChange).toHaveBeenCalledWith(null);
  expectLayoutSections(withStorage);

  const withoutStorage = createLayoutProps();
  act(() => {
    root?.render(<GalleryAppLayout {...withoutStorage} />);
  });

  expect(headerPropsMock).toHaveBeenLastCalledWith(expect.objectContaining({ storageInfo: null }));
});

it('keeps the raw query in the header while the main content uses the applied query', () => {
  const props = createLayoutProps();
  props.state = createGalleryState({ search: 'unfinished query' });
  props.state.filters.appliedSearch = 'previous query';

  act(() => root?.render(<GalleryAppLayout {...props} />));

  expect(headerPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      search: 'unfinished query',
      onSearchCommit: props.onSearchCommit,
    })
  );
  expect(mainContentPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ search: 'previous query' })
  );
});

it('marks a confirmed empty Library for its first-run empty state', () => {
  const props = createLayoutProps();
  act(() => root?.render(<GalleryAppLayout {...props} />));
  expect(mainContentPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ libraryEmpty: true })
  );
  expect(sidebarPropsMock).toHaveBeenLastCalledWith(expect.objectContaining({ countsKnown: true }));
});

it('passes all selected local media files to the dedicated import action', () => {
  const props = createLayoutProps();
  act(() => root?.render(<GalleryAppLayout {...props} />));
  const mediaInput = container?.querySelectorAll<HTMLInputElement>('input[type="file"]')[1];
  const files = [
    new File(['image'], 'photo.png', { type: 'image/png' }),
    new File(['video'], 'clip.mp4', { type: 'video/mp4' }),
  ];
  Object.defineProperty(mediaInput, 'files', { configurable: true, value: files });

  act(() => mediaInput?.dispatchEvent(new Event('change', { bubbles: true })));

  expect(props.onMediaImportFileChange).toHaveBeenCalledWith(files);
});

function expectLayoutSections(withStorage: ReturnType<typeof createLayoutProps>): void {
  const pageRoot = container?.querySelector<HTMLElement>('[data-ui="gallery.page.root"]');
  expect(pageRoot?.className).toContain('h-full');
  expect(pageRoot?.className).toContain('min-h-0');
  expect(pageRoot?.className).toContain('overflow-hidden');
  expect(pageRoot?.className).not.toContain('fixed inset-0');
  expect(pageRoot?.className).not.toContain('h-screen');
  expect(pageRoot?.className).toContain('pl-3');
  expect(pageRoot?.className).toContain('pt-1');
  expect(pageRoot?.className).not.toContain('p-3');
  const shellColumn = container?.querySelector('[data-ui="test.header"]')?.parentElement;
  expect(shellColumn?.className).toContain('gap-2');
  expect(shellColumn?.className).toContain('[&>*:not(:last-child)]:mr-3');
  const workspaceRow = container?.querySelector('[data-ui="test.sidebar"]')?.parentElement;
  expect(workspaceRow?.className).toContain('gap-2');
  expect(workspaceRow?.className).toContain('[&>:first-child]:mb-3');
  expect(sidebarPropsMock).toHaveBeenCalledWith(
    expect.objectContaining({
      counts: expect.objectContaining({ scenario: 1 }),
      facets: [expect.objectContaining({ id: 'format' })],
      trashSummary: withStorage.state.derived.trashSummary,
    })
  );
  expect(headerPropsMock).toHaveBeenCalledWith(
    expect.objectContaining({
      folderFilter: withStorage.state.filters.folderFilter,
      search: withStorage.state.filters.search,
      sortMode: withStorage.state.filters.sortMode,
      storageInfo: expect.objectContaining({
        usage: 10,
        quota: 20,
        usageRatio: 0.5,
      }),
      viewMode: withStorage.viewMode,
    })
  );
  expect(mainContentPropsMock).toHaveBeenCalledWith(
    expect.objectContaining({
      allTags: ['alpha'],
      filteredItems: withStorage.state.derived.filteredItems,
    })
  );
  expect(overlaysPropsMock).toHaveBeenCalled();
}

it('forwards fully populated storage info when quota, ratio, and persistence are defined', () => {
  const props = createLayoutProps();
  props.state = createGalleryState({
    storageInfo: {
      usage: 10,
      quota: 40,
      remaining: 30,
      usageRatio: 0.25,
      pressure: 'healthy',
      isPersistent: true,
    },
  });

  act(() => {
    root?.render(<GalleryAppLayout {...props} />);
  });

  expect(headerPropsMock).toHaveBeenCalledWith(
    expect.objectContaining({
      storageInfo: expect.objectContaining({
        usage: 10,
        quota: 40,
        usageRatio: 0.25,
        isPersistent: true,
      }),
    })
  );
});

it('renders active import progress as a floating status outside the sidebar', () => {
  const props = createLayoutProps();
  props.state = createGalleryState({
    activeImport: {
      file: new File(['backup'], 'library-backup.zip'),
      id: 'active-import',
      progress: {
        bytesRead: 3,
        bytesWritten: 3,
        currentFilename: 'Screenshots/example.png',
        rootsComplete: 1,
      },
      status: 'running',
      strategy: 'replace',
      totalBytes: 6,
      totalRoots: 2,
    },
  });

  act(() => {
    root?.render(<GalleryAppLayout {...props} />);
  });

  const progress = container?.querySelector('[data-ui="gallery.import-progress"]');
  expect(progress?.className).toContain('fixed');
  expect(progress?.textContent).toContain('library-backup.zip');
  expect(sidebarPropsMock).toHaveBeenCalledWith(
    expect.not.objectContaining({ activeImport: expect.anything() })
  );
});

it('forwards facet, scope, grouped-recording, selection, and delete callbacks', () => {
  const props = createLayoutProps();
  const onRecordingGroupOpen = vi.fn();

  act(() => {
    root?.render(<GalleryAppLayout {...props} onRecordingGroupOpen={onRecordingGroupOpen} />);
  });

  const sidebarProps = sidebarPropsMock.mock.lastCall?.[0] as {
    onFacetFilterChange: (id: 'format', values: string[]) => void;
    onResetFilters: () => void;
  };
  const mainProps = mainContentPropsMock.mock.lastCall?.[0] as {
    onApplySelectionTag: (tag: string) => void;
    onRecordingGroupOpen: typeof onRecordingGroupOpen;
    onScopeChange: (scope: 'temporary') => void;
  };
  const headerProps = headerPropsMock.mock.lastCall?.[0] as { onDeleteAll: () => void };

  act(() => {
    sidebarProps.onFacetFilterChange('format', ['png']);
    sidebarProps.onResetFilters();
    mainProps.onApplySelectionTag('alpha');
    mainProps.onRecordingGroupOpen(createMediaItem());
    mainProps.onScopeChange('temporary');
    headerProps.onDeleteAll();
  });

  expect(props.onFacetFilterChange).toHaveBeenCalledWith('format', ['png']);
  expect(props.onResetFilters).toHaveBeenCalledTimes(1);
  expect(props.onApplySelectionTag).toHaveBeenCalledWith('alpha');
  expect(onRecordingGroupOpen).toHaveBeenCalledTimes(1);
  expect(props.onScopeChange).toHaveBeenCalledWith('temporary');
  expect(props.onDeleteMany).toHaveBeenCalledWith(props.state.derived.allItems, undefined);

  const {
    onFacetFilterChange: omittedFacetFilterChange,
    onScopeChange: omittedScopeChange,
    ...fallbackProps
  } = props;
  void omittedFacetFilterChange;
  void omittedScopeChange;
  act(() => {
    root?.render(<GalleryAppLayout {...fallbackProps} />);
  });
  const fallbackSidebarProps = sidebarPropsMock.mock.lastCall?.[0] as {
    onFacetFilterChange: (id: 'format', values: string[]) => void;
    onScopeChange: (scope: 'all') => void;
  };
  const fallbackMainProps = mainContentPropsMock.mock.lastCall?.[0] as {
    onScopeChange: (scope: 'all') => void;
  };
  expect(() => {
    fallbackSidebarProps.onFacetFilterChange('format', []);
    fallbackSidebarProps.onScopeChange('all');
    fallbackMainProps.onScopeChange('all');
  }).not.toThrow();
});

it('shares the current filtered result count and selection authority with the sidebar', () => {
  const props = createLayoutProps();
  props.state.derived.hasResultContext = true;
  props.state.derived.filteredItems = [createMediaItem({ id: 'matching' })];
  props.state.storage.isBusy = true;
  act(() => root?.render(<GalleryAppLayout {...props} />));
  const main = mainContentPropsMock.mock.lastCall?.[0] as {
    resultActions: { onSelectAll(): void };
  };
  expect(mainContentPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      resultActions: {
        visible: true,
        count: 1,
        disabled: true,
        onSelectAll: props.onSelectAllFiltered,
      },
    })
  );
  expect(sidebarPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      filteredItemCount: 1,
      onSelectAll: props.onSelectAllFiltered,
    })
  );
  main.resultActions.onSelectAll();
  expect(props.onSelectAllFiltered).toHaveBeenCalledOnce();
});

it('wires list keyboard commands and search exit through the existing shell handlers', () => {
  const props = {
    ...createLayoutProps(),
    gridViewportRef: { current: null as HTMLDivElement | null },
  };
  const grid = document.createElement('div');
  grid.tabIndex = -1;
  document.body.append(grid);
  props.gridViewportRef.current = grid;
  props.state.selection.selectedItems = [createMediaItem()];
  act(() => root?.render(<GalleryAppLayout {...props} />));
  const header = headerPropsMock.mock.lastCall?.[0] as {
    searchNavigation: {
      inputRef: { current: HTMLInputElement | null };
      onExit(): void;
    };
  };
  const input = document.createElement('input');
  input.value = 'current';
  document.body.append(input);
  header.searchNavigation.inputRef.current = input;
  act(() =>
    grid.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'KeyA',
        key: 'a',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  expect(props.onSelectAllFiltered).toHaveBeenCalledOnce();
  act(() =>
    grid.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(props.onClearSelection).toHaveBeenCalledOnce();
  act(() =>
    grid.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'KeyF',
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    )
  );
  expect(document.activeElement).toBe(input);
  expect(input.selectionEnd).toBe(7);
  header.searchNavigation.onExit();
  expect(document.activeElement).toBe(grid);
  grid.remove();
  input.remove();
});

it('presents one loading surface until the first snapshot, then preserves the shell on refresh or failure', () => {
  const props = createLayoutProps();
  props.state.storage.hasLoadedLibrarySnapshot = false;
  props.state.storage.isLoading = true;
  act(() => root?.render(<GalleryAppLayout {...props} />));
  expect(container?.querySelectorAll('[data-ui="gallery.loading"]')).toHaveLength(1);
  expect(container?.querySelector('[data-ui="test.sidebar"]')).toBeNull();
  expect(container?.querySelector('[data-ui="test.main-content"]')).toBeNull();

  props.state.storage.isLoading = false;
  props.state.storage.banner = 'load failed';
  act(() => root?.render(<GalleryAppLayout {...props} />));
  expect(container?.querySelector('[data-ui="gallery.loading"]')).toBeNull();
  expect(mainContentPropsMock.mock.lastCall?.[0].banner).toBe('load failed');

  props.state.storage.hasLoadedLibrarySnapshot = true;
  props.state.storage.isLoading = true;
  act(() => root?.render(<GalleryAppLayout {...props} />));
  expect(container?.querySelector('[data-ui="gallery.loading"]')).toBeNull();
  expect(container?.querySelector('[data-ui="test.sidebar"]')).not.toBeNull();
});

vi.mock('../../recording-recovery', () => ({
  GalleryRecordingRecovery: () => <div data-ui="test.recovery" />,
}));
it('does not probe browser recording recovery in a connected library', () => {
  vi.stubGlobal('sniptaleConnectedGallery', {});
  act(() => root?.render(<GalleryAppLayout {...createLayoutProps()} />));
  expect(container?.querySelector('[data-ui="test.header"]')).not.toBeNull();
  expect(container?.querySelector('[data-ui="test.recovery"]')).toBeNull();
});

it('passes EditorSettingsButton to GalleryHeader only in standalone mode', () => {
  act(() => root?.render(<GalleryAppLayout {...createLayoutProps()} />));
  const extensionHeaderProps = headerPropsMock.mock.lastCall?.[0] as { titleAction?: ReactNode };
  expect('titleAction' in extensionHeaderProps).toBe(false);

  vi.stubEnv('MODE', 'standalone');
  act(() => root?.render(<GalleryAppLayout {...createLayoutProps()} />));
  const standaloneHeaderProps = headerPropsMock.mock.lastCall?.[0] as { titleAction?: ReactNode };
  expect(isValidElement(standaloneHeaderProps.titleAction)).toBe(true);
  if (!isValidElement(standaloneHeaderProps.titleAction)) {
    throw new Error('Expected standalone titleAction element');
  }
  expect(standaloneHeaderProps.titleAction.type).toBe(EditorSettingsButton);

  const onOpenSettings = vi.fn();
  window.addEventListener('sniptale-open-settings', onOpenSettings);
  try {
    act(() => root?.render(standaloneHeaderProps.titleAction));
    const settingsButton = container?.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.editorSettings"]'
    );
    expect(settingsButton).not.toBeNull();
    act(() => settingsButton?.click());
    expect(onOpenSettings).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener('sniptale-open-settings', onOpenSettings);
  }
});

it('skips the covered browser during preview navigation and resumes with current handlers', () => {
  const props = createLayoutProps();
  const show = (id: string | null) => {
    const state = props.state;
    const session = { ...state.preview.session, item: id ? createMediaItem({ id }) : null };
    props.state = { ...state, preview: { ...state.preview, session } };
    act(() => root?.render(<GalleryAppLayout {...props} />));
  };
  show('a');
  const components = [headerPropsMock, sidebarPropsMock, mainContentPropsMock];
  for (const component of components) component.mockClear();
  const next = vi.fn();
  props.onSearchCommit = next;
  show('b');
  for (const component of components) expect(component).not.toHaveBeenCalled();
  show(null);
  for (const component of components) expect(component).toHaveBeenCalledOnce();
  expect(headerPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ onSearchCommit: next })
  );
});

it('scrolls the virtual window without rendering the sidebar, header or overlays', () => {
  const props = createLayoutProps();
  const listeners = new Set<() => void>();
  let snapshot = {
    ...props.state.derived.gridMetrics,
    visibleItems: [createMediaItem({ id: 'one' })],
  };
  props.state.derived.gridWindow = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
  };
  act(() => root?.render(<GalleryAppLayout {...props} />));
  vi.clearAllMocks();
  act(() => listeners.forEach((notify) => notify()));
  expect(mainContentPropsMock).not.toHaveBeenCalled();
  snapshot = { ...snapshot, visibleItems: [createMediaItem({ id: 'two' })] };
  act(() => listeners.forEach((notify) => notify()));
  expect(mainContentPropsMock).toHaveBeenLastCalledWith(
    expect.objectContaining({ visibleItems: snapshot.visibleItems })
  );
  expect(headerPropsMock).not.toHaveBeenCalled();
  expect(sidebarPropsMock).not.toHaveBeenCalled();
  expect(overlaysPropsMock).not.toHaveBeenCalled();
});

it('restores an open window’s independent scroll positions by tree and folder identity', async () => {
  const grid = document.createElement('div');
  const gridViewportRef = { current: grid };
  const props = createLayoutProps();
  let folders: GalleryFolders;
  function Probe() {
    folders = useGalleryFolders();
    return (
      <GalleryAppLayout
        {...props}
        gridViewportRef={gridViewportRef}
        state={{ ...props.state, folders }}
      />
    );
  }
  await act(async () => root?.render(<Probe />));
  function scroll(top: number) {
    grid.scrollTop = top;
    grid.dispatchEvent(new Event('scroll'));
  }
  scroll(72);
  act(() => folders.open('files', 'a'));
  expect(grid.scrollTop).toBe(0);
  scroll(128);
  act(() => folders.open('files', 'b'));
  expect(grid.scrollTop).toBe(0);
  scroll(243);
  act(() => folders.open('projects', null));
  expect(grid.scrollTop).toBe(0);
  act(() => folders.open('files', 'a'));
  expect(grid.scrollTop).toBe(128);
  act(() => folders.open('files', null));
  expect(grid.scrollTop).toBe(72);
});
