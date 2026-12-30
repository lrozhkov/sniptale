// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { productSelectPropsMock, translateMock } = vi.hoisted(() => ({
  productSelectPropsMock: vi.fn(),
  translateMock: vi.fn((key: string) => key),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/i18n')>();
  return {
    ...actual,
    translate: translateMock,
  };
});

vi.mock('@sniptale/ui/product-form-controls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sniptale/ui/product-form-controls')>();
  return {
    ...actual,
    ProductSelect: (props: {
      onChange: (value: string) => void;
      options: Array<{ value: string }>;
      value: string;
    }) => {
      productSelectPropsMock(props);
      const isSort = props.options.some((option) => option.value === 'newest');
      return (
        <button
          type="button"
          data-ui={isSort ? 'test.sort' : 'test.scope'}
          onClick={() => props.onChange(isSort ? 'name-asc' : 'temporary')}
        >
          {props.value}
        </button>
      );
    },
  };
});

import { GalleryResultActions } from './selection-bar';
import { GalleryHeader, GalleryHeaderBanner } from './header';
import { createMediaItem } from '../actions/test-support/index';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function updateInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!setter) {
    throw new Error('Expected native input value setter');
  }

  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function clickButton(button: Element | null | undefined) {
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Expected button');
  }

  act(() => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

function renderHeader(
  props: Partial<
    Parameters<typeof GalleryHeader>[0] & Parameters<typeof GalleryResultActions>[0]
  > = {}
) {
  const headerProps = {
    resultActions: { visible: false, count: 0, disabled: false, onSelectAll: vi.fn() },
    allTags: [],
    activeStorageBarClass: 'storage-normal',
    folderFilter: 'all' as const,
    isBusy: false,
    importTriggerRef: { current: null },
    mediaImportTriggerRef: { current: null },
    onApplySelectionTag: vi.fn(),
    onClearSelection: vi.fn(),
    onDeleteMany: vi.fn(),
    onDeleteAll: vi.fn(),
    onExportBackup: vi.fn(),
    onImportBackupClick: vi.fn(),
    onImportMediaClick: vi.fn(),
    onSearchChange: vi.fn(),
    onSearchCommit: vi.fn(),
    onScopeChange: vi.fn(),
    onSelectionTagDraftChange: vi.fn(),
    onSelectionBackup: vi.fn(),
    onSelectionZip: vi.fn(),
    onSortModeChange: vi.fn(),
    onViewModeChange: vi.fn(),
    search: '',
    scope: 'all' as const,
    selectedItems: [],
    selectedSize: 0,
    selectionTagDraft: '',
    sortMode: 'newest' as const,
    storageInfo: {
      usage: 1024,
      quota: 4096,
      remaining: 3072,
      usageRatio: 0.25,
      pressure: 'healthy' as const,
      isPersistent: true,
    },
    viewMode: 'compact-grid' as const,
    ...props,
  };

  act(() => {
    root?.render(
      <>
        <GalleryHeader {...headerProps} />
        <GalleryResultActions {...headerProps} />
      </>
    );
  });

  return headerProps;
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

it('wires compact search, sort, and centered view-mode controls without manual refresh', () => {
  const props = renderHeader({ search: 'needle' });
  const segment = container?.querySelector('[data-ui="gallery.header.segment"]');
  const input = container?.querySelector('input');
  const sortButton = container?.querySelector('[data-ui="test.sort"]');
  const listModeButton = container?.querySelector(
    '[data-ui="gallery.header.view-mode.gallery.app.viewModeList"]'
  );

  if (!input || !sortButton || !listModeButton) {
    throw new Error('Expected gallery header controls');
  }

  expect(container?.querySelector('header')?.className).toContain('min-h-12');
  expect(container?.querySelector('header')?.className).toContain('h-12');
  expect(container?.querySelector('header')?.className).not.toContain('border');
  expect(container?.querySelector('header')?.className).toContain('z-30');
  expect(container?.querySelector('header')?.className).not.toContain('px-3');
  expect(segment?.className).toContain('w-[var(--gallery-rail-width)]');
  expect(segment?.className).toContain('px-3');
  const controls = container?.querySelector('[data-ui="gallery.header.controls"]');
  const workspace = container?.querySelector('[data-ui="gallery.header.workspace"]');
  expect(controls?.className).toContain('flex-nowrap');
  expect(controls?.className).toContain('w-full');
  expect(workspace?.className).toContain('flex-col');
  expect(container?.querySelector('[aria-label="gallery.app.refresh"]')).toBeNull();
  expect(input.closest('[data-ui="gallery.header.search"]')?.classList).toContain(
    'sniptale-inspector-search'
  );
  expect(listModeButton.className).toContain('h-8');
  expect(listModeButton.querySelector('svg')?.classList.contains('block')).toBe(true);

  act(() => {
    updateInputValue(input, 'updated search');
    sortButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    listModeButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(productSelectPropsMock).toHaveBeenCalledWith(expect.objectContaining({ value: 'newest' }));
  expect(productSelectPropsMock).toHaveBeenCalledWith(
    expect.objectContaining({
      className: expect.stringContaining('!h-8'),
      containerClassName: expect.stringContaining('w-[10.5rem]'),
      controlSize: 'sm',
      value: 'newest',
    })
  );
  expect(props.onSearchChange).toHaveBeenCalled();
  expect(props.onSortModeChange).toHaveBeenCalledWith('name-asc');
  expect(props.onViewModeChange).toHaveBeenCalledWith('list');
  expect(container?.querySelector('[data-application-mark="library"]')).not.toBeNull();
  expect(container?.textContent).toContain('gallery.app.title');
  expect(container?.textContent).not.toContain('gallery.app.description');
});

it('keeps Trash search, sort and all view controls without Library actions', () => {
  const props = renderHeader({
    trashMode: true,
    search: 'deleted',
    selectedItems: [createMediaItem({ id: 'selected' })],
  });
  const input = container?.querySelector<HTMLInputElement>('input');
  expect(container?.querySelector('[data-application-mark]')).toBeNull();
  expect(container?.textContent).toContain('gallery.app.trashTitle');
  expect(input?.value).toBe('deleted');
  expect(input?.getAttribute('aria-label')).toBe('gallery.app.trashSearchLabel');
  expect(input?.placeholder).toBe('gallery.app.trashSearchPlaceholder');
  expect(container?.querySelector('[data-ui="test.sort"]')).not.toBeNull();
  expect(container?.querySelectorAll('[data-ui^="gallery.header.view-mode."]')).toHaveLength(3);
  clickButton(container?.querySelector<HTMLButtonElement>('[data-primary-menu]'));
  expect(container?.textContent).toContain('gallery.keyboard.title');
  expect(container?.textContent).not.toContain('gallery.app.deleteAll');
  expect(container?.textContent).not.toContain('gallery.app.importBackup');
  expect(container?.textContent).not.toContain('gallery.app.selectedPrefix');
  act(() => updateInputValue(input!, 'another'));
  expect(props.onSearchChange).toHaveBeenCalled();
});

it('keeps canonical name sorts and removes size sorting for scenarios', () => {
  renderHeader({ folderFilter: 'scenario' });

  const sortProps = productSelectPropsMock.mock.calls
    .map(([props]) => props)
    .find((props) => props.value === 'newest');
  expect(sortProps.options).toEqual(
    expect.arrayContaining([{ value: 'name-asc', label: 'gallery.app.sortNameAsc' }])
  );
  expect(sortProps.options).toEqual(
    expect.arrayContaining([
      { value: 'recently-modified', label: 'gallery.app.sortRecentlyModified' },
    ])
  );
  expect(sortProps.options).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ value: 'size-desc' })])
  );
});

it('preserves an active size sort option in scenarios so the select trigger stays populated', () => {
  renderHeader({ folderFilter: 'scenario', sortMode: 'size-desc' });

  const sortProps = productSelectPropsMock.mock.calls
    .map(([props]) => props)
    .find((props) => props.value === 'size-desc');
  expect(sortProps?.value).toBe('size-desc');
  expect(sortProps?.options).toEqual(
    expect.arrayContaining([{ value: 'size-desc', label: 'gallery.app.sortSizeDesc' }])
  );
});

it('keeps browsing controls on the right and adds selection actions on the left', () => {
  renderHeader({ selectedItems: [createMediaItem({ id: 'selected' })], selectedSize: 256 });

  expect(container?.querySelector('input[aria-label="gallery.app.searchLabel"]')).not.toBeNull();
  expect(container?.textContent).toContain('gallery.app.selectedPrefix 1');
  expect(container?.querySelector('[data-ui="test.sort"]')).not.toBeNull();
  expect(container?.querySelector('[data-ui="gallery.header.workspace"]')).not.toBeNull();
  expect(container?.querySelector('header [data-ui="gallery.selection.toolbar"]')).toBeNull();
  expect(container?.querySelector('[data-ui="gallery.header.workspace"]')?.className).toContain(
    'flex-col'
  );
  expect(container?.querySelector('[data-ui="gallery.header.controls"]')?.className).toContain(
    'w-full'
  );
});

it('opens compact storage actions without a separate cleanup workflow', () => {
  const props = renderHeader();
  const storageButton = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.header.storage"] > button'
  );

  expect(storageButton?.className).toContain('h-8');
  expect(storageButton?.hasAttribute('data-primary-menu')).toBe(true);
  expect(storageButton?.textContent).toBe('');
  expect(storageButton?.getAttribute('aria-label')).toBe('gallery.app.storageTools');

  clickButton(storageButton);

  const menu = container?.querySelector('[data-ui="gallery.header.storage-menu"]');
  const exportButton = Array.from(menu?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes('gallery.app.exportBackup')
  );
  expect(menu?.textContent).toContain('gallery.app.storageUsed');
  expect(menu?.textContent).toContain('gallery.app.storageAvailable');

  expect(menu?.querySelectorAll('[role="menuitem"]')).toHaveLength(5);
  expect(menu?.textContent).toContain('gallery.app.importMediaFiles');
  const dangerSeparator = menu?.querySelector(
    '[data-ui="gallery.header.storage-menu-danger-separator"]'
  );
  expect(dangerSeparator?.getAttribute('role')).toBe('separator');
  expect(dangerSeparator?.previousElementSibling?.textContent).toContain('gallery.keyboard.title');
  expect(dangerSeparator?.nextElementSibling?.textContent).toContain('gallery.app.deleteAll');
  clickButton(exportButton);

  expect(props.onExportBackup).toHaveBeenCalledTimes(1);
  expect(container?.querySelector('[data-ui="gallery.header.storage-menu"]')).toBeNull();
});

it('exposes Web Snapshot as a distinct action in the Library import section', () => {
  const onImportWebSnapshotClick = vi.fn();
  renderHeader({
    onImportWebSnapshotClick,
    webSnapshotImportTriggerRef: { current: null },
  });
  clickButton(
    container?.querySelector<HTMLButtonElement>('[data-ui="gallery.header.storage"] > button')
  );
  const menu = container?.querySelector('[data-ui="gallery.header.storage-menu"]');
  const action = Array.from(menu?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes('gallery.app.importWebSnapshot')
  );
  expect(menu?.textContent).toContain('gallery.app.importSection');
  expect(menu?.querySelectorAll('[role="menuitem"]')).toHaveLength(6);
  clickButton(action);
  expect(onImportWebSnapshotClick).toHaveBeenCalledOnce();
});

it('shows storage progress only in the open menu above the threshold', () => {
  renderHeader({
    storageInfo: {
      usage: 24,
      quota: 100,
      remaining: 76,
      usageRatio: 0.24,
      pressure: 'healthy',
      isPersistent: true,
    },
  });

  clickButton(container?.querySelector<HTMLButtonElement>('[data-primary-menu]'));
  expect(container?.querySelector('[data-ui="gallery.header.storage-progress"]')).toBeNull();
  renderHeader();
  expect(container?.querySelector('[data-ui="gallery.header.storage-progress"]')).not.toBeNull();
});

it('renders banner actions only when warning copy exists', () => {
  const withBanner = {
    banner: 'Storage warning',
    onBannerDismiss: vi.fn(),
  };

  act(() => {
    root?.render(<GalleryHeaderBanner {...withBanner} />);
  });

  const buttons = Array.from(container?.querySelectorAll('button') ?? []);
  const closeButton = buttons.find((button) =>
    button.textContent?.includes('common.actions.close')
  );

  if (!closeButton) {
    throw new Error('Expected banner actions');
  }

  act(() => {
    closeButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  expect(withBanner.onBannerDismiss).toHaveBeenCalledTimes(1);
  expect(buttons).toHaveLength(1);

  act(() => {
    root?.render(<GalleryHeaderBanner banner={null} onBannerDismiss={vi.fn()} />);
  });
  expect(container?.textContent).not.toContain('Storage warning');
});

it('replaces Found with selection actions and restores it after deselection', () => {
  expect(renderHeader().resultActions.visible).toBe(false);
  expect(container?.querySelector('[data-ui="gallery.results.toolbar"]')).toBeNull();
  const resultActions = { visible: true, count: 7, disabled: false, onSelectAll: vi.fn() };
  renderHeader({ resultActions });
  const results = container?.querySelector('[data-ui="gallery.results.toolbar"]');
  expect(results?.textContent).toContain('gallery.app.facetResults: 7');
  expect(container?.querySelector('header [data-ui="gallery.selection.toolbar"]')).toBeNull();
  clickButton(results?.querySelector('button'));
  expect(resultActions.onSelectAll).toHaveBeenCalledOnce();
  const selectedItems = [createMediaItem({ id: 'selected' })];
  const selected = renderHeader({ resultActions, selectedItems });
  expect(container?.querySelector('[data-ui="gallery.results.toolbar"]')).toBeNull();
  expect(container?.textContent).toContain('gallery.app.selectedPrefix 1');
  clickButton(container?.querySelector('button[aria-label="gallery.app.clearSelection"]'));
  expect(selected.onClearSelection).toHaveBeenCalledOnce();
  renderHeader({ resultActions, selectedItems: [] });
  expect(container?.querySelector('[data-ui="gallery.results.toolbar"]')).not.toBeNull();
  renderHeader({ resultActions, trashMode: true });
  expect(container?.querySelector('[data-ui="gallery.results.toolbar"]')).toBeNull();
});

it('passes the shell search navigation contract through the header controls', () => {
  const inputRef = { current: null as HTMLInputElement | null };
  const onExit = vi.fn();
  renderHeader({ searchNavigation: { inputRef, onExit }, search: 'preserved' });
  expect(inputRef.current).toBe(container?.querySelector('input'));
  act(() =>
    inputRef.current?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  );
  expect(onExit).toHaveBeenCalledOnce();
  expect(inputRef.current?.value).toBe('preserved');
});

it('renders an optional title action immediately after the header title', () => {
  renderHeader();
  const segment = container?.querySelector('[data-ui="gallery.header.segment"]');
  const heading = segment?.querySelector('h1');
  expect(heading?.nextElementSibling).toBeNull();

  renderHeader({
    titleAction: (
      <button type="button" data-ui="test.title-action">
        Settings
      </button>
    ),
  });
  const action = segment?.querySelector('[data-ui="test.title-action"]');
  expect(action).not.toBeNull();
  expect(segment?.querySelector('h1')?.nextElementSibling).toBe(action);

  renderHeader({
    trashMode: true,
    titleAction: (
      <button type="button" data-ui="test.title-action">
        Settings
      </button>
    ),
  });
  expect(segment?.querySelector('h1')?.nextElementSibling).toBe(
    segment?.querySelector('[data-ui="test.title-action"]')
  );
});
