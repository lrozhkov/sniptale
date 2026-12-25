// @vitest-environment jsdom

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadGalleryCatalogFixture,
  prepareGalleryTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadGalleryCatalogFixture>[0]) =>
    loadGalleryCatalogFixture(locale),
}));

beforeAll(() => prepareGalleryTranslations('ru'));
import { translate } from '../../../platform/i18n';
import { GallerySavedViewError } from '../../../composition/persistence/gallery-saved-views';
import {
  GalleryFacetFilters as Filters,
  GalleryFilterActions,
  GalleryFolderList,
} from './sections';

function GalleryFacetFilters(props: Parameters<typeof Filters>[0]) {
  return (
    <>
      <Filters {...props} />
      <GalleryFilterActions {...props} />
    </>
  );
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function render(node: ReactNode) {
  act(() => {
    root?.render(node);
  });
}

function findButton(label: string) {
  return Array.from(container?.querySelectorAll('button') ?? []).find((button) =>
    button.textContent?.includes(label)
  );
}

function click(element: Element | null | undefined, detail = 0) {
  if (!(element instanceof HTMLElement)) {
    throw new Error('Expected clickable element');
  }

  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
  });
}

function updateInputValue(input: HTMLInputElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  valueSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  window.localStorage.clear();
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

it('renders folder actions, highlights the active folder, and forwards selection changes', () => {
  const onFolderFilterChange = vi.fn();

  render(
    <GalleryFolderList
      countsKnown
      counts={{ all: 7, audio: 0, export: 1, recording: 2, scenario: 3, screenshot: 4 }}
      folderFilter="recording"
      onFolderFilterChange={onFolderFilterChange}
    />
  );

  const activeButton = findButton(translate('gallery.preview.folderRecording'));
  expect(container?.firstElementChild?.className).toContain('shrink-0');
  expect(activeButton?.className).toContain('bg-[var(--sniptale-color-surface-hover)]');
  expect(activeButton?.className).toContain(
    'focus-visible:ring-[var(--sniptale-color-text-primary)]'
  );
  expect(container?.textContent).toContain('7');
  expect(findButton(translate('gallery.preview.folderExport'))).toBeDefined();
  expect(findButton(translate('gallery.preview.folderVideoProject'))).toBeUndefined();
  expect(translate('gallery.preview.folderWebSnapshot')).toBe('Веб-снимки');
  expect(container?.textContent).not.toContain('Веб-снимки');

  click(findButton(translate('gallery.preview.folderScenario')));
  expect(onFolderFilterChange).toHaveBeenCalledWith('scenario');

  render(
    <GalleryFolderList
      countsKnown
      counts={{
        all: 8,
        audio: 0,
        export: 1,
        recording: 2,
        scenario: 3,
        screenshot: 4,
        'web-snapshot': 5,
      }}
      folderFilter="web-snapshot"
      onFolderFilterChange={onFolderFilterChange}
    />
  );

  expect(findButton(translate('gallery.preview.folderWebSnapshot'))?.textContent).toContain('5');
  expect(translate('gallery.preview.kindWebSnapshot')).toBe('Веб-снимок');
});

it('renders saved views under their category without icons or counters and requests deletion', () => {
  const onSavedViewSelect = vi.fn();
  const onDeleteSavedView = vi.fn();
  const onMoveSavedView = vi.fn();
  const view = {
    createdAt: 1,
    filters: {
      activeTags: [],
      facetFilters: {
        created: [],
        duration: [],
        format: ['png'],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      },
      scope: 'all' as const,
    },
    folderFilter: 'screenshot' as const,
    id: 'view-1',
    name: 'PNG review',
    updatedAt: 1,
  };

  render(
    <GalleryFolderList
      countsKnown
      activeSavedView={view}
      counts={{ all: 7, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 4 }}
      folderFilter="screenshot"
      savedViews={[view]}
      savedViewsLoaded
      onDeleteSavedView={onDeleteSavedView}
      onFolderFilterChange={vi.fn()}
      onMoveSavedView={onMoveSavedView}
      onSavedViewSelect={onSavedViewSelect}
    />
  );

  const viewButton = findButton('PNG review');
  expect(viewButton?.parentElement?.className).toContain(
    'bg-[var(--sniptale-color-surface-hover)]'
  );
  expect(viewButton?.parentElement?.className).toContain('border-transparent');
  expect(viewButton?.className).toContain(
    'focus-visible:ring-[var(--sniptale-color-text-primary)]'
  );
  expect(viewButton?.querySelector('svg')).toBeNull();
  expect(viewButton?.className).toContain('h-full w-full');
  expect(viewButton?.parentElement?.querySelector('div')?.className).toContain('opacity-0');
  click(viewButton);
  expect(onSavedViewSelect).toHaveBeenCalledWith('view-1');
  click(
    container?.querySelector(
      `[aria-label="${translate('gallery.app.savedViewDelete')} PNG review"]`
    )
  );
  expect(onDeleteSavedView).toHaveBeenCalledWith(view);
});

it('reveals saved views in batches and requests sibling reordering', () => {
  const onMoveSavedView = vi.fn();
  const views = Array.from({ length: 6 }, (_, index) => ({
    createdAt: index + 1,
    filters: {
      activeTags: [],
      facetFilters: {
        created: [],
        duration: [],
        format: [],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      },
      scope: 'all' as const,
    },
    folderFilter: 'screenshot' as const,
    id: `view-${index + 1}`,
    name: `View ${index + 1}`,
    updatedAt: index + 1,
  }));

  render(
    <GalleryFolderList
      countsKnown
      counts={{ all: 6, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 6 }}
      folderFilter="screenshot"
      savedViews={views}
      savedViewsLoaded
      onFolderFilterChange={vi.fn()}
      onMoveSavedView={onMoveSavedView}
      onSavedViewSelect={vi.fn()}
    />
  );

  expect(findButton('View 5')).toBeDefined();
  expect(findButton('View 6')).toBeUndefined();
  click(findButton(translate('gallery.app.savedViewShowMore')));
  expect(findButton('View 6')).toBeDefined();
  expect(document.activeElement).toBe(findButton('View 6'));

  const moveButton = container?.querySelector<HTMLButtonElement>(
    `[aria-label="${translate('gallery.app.savedViewMoveUp')} View 6"]`
  );
  moveButton?.focus();
  expect(document.activeElement).toBe(moveButton);
  click(moveButton);
  expect(onMoveSavedView).toHaveBeenCalledWith('view-6', 'up');
  expect(document.activeElement).toBe(moveButton);
  click(moveButton, 1);
  expect(document.activeElement).not.toBe(moveButton);
  const toggle = container?.querySelector<HTMLButtonElement>(
    '[data-gallery-folder="screenshot"] [aria-expanded]'
  );
  expect(findButton(translate('gallery.app.savedViewShowMore'))).toBeUndefined();
  click(toggle);
  click(toggle);
  expect(findButton(translate('gallery.app.savedViewShowMore'))).toBeDefined();
  expect(findButton('View 6')).toBeUndefined();
  render(
    <GalleryFolderList
      countsKnown
      counts={{ all: 6, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 6 }}
      folderFilter="screenshot"
      activeSavedView={views[5]!}
      savedViews={views}
      savedViewsLoaded
      onFolderFilterChange={vi.fn()}
    />
  );
  expect(findButton('View 6')?.getAttribute('aria-pressed')).toBe('true');
  expect(findButton(translate('gallery.app.savedViewShowMore'))).toBeDefined();
  click(toggle);
  expect(findButton('View 6')).toBeUndefined();
  expect(toggle?.getAttribute('aria-expanded')).toBe('false');
  click(toggle);
  expect(findButton('View 6')?.getAttribute('aria-pressed')).toBe('true');
  click(findButton(translate('gallery.app.savedViewShowMore')));
  expect(findButton('View 5')).toBeDefined();
  expect(document.activeElement).toBe(findButton('View 5'));
});

it('renders searchable facet groups and forwards tag, status, and range selections', () => {
  const onActiveTagsChange = vi.fn();
  const onFacetFilterChange = vi.fn();
  const onResetFilters = vi.fn();
  const onScopeChange = vi.fn();

  render(
    <GalleryFacetFilters
      countsKnown
      activeTags={['beta']}
      allTags={['alpha', 'beta']}
      counts={{ all: 2, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 2 }}
      facetFilters={{
        created: [],
        duration: [],
        format: [],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      }}
      facets={[
        {
          id: 'status',
          searchable: false,
          options: [
            { count: 1, label: 'Сохранённые', value: 'library' },
            { count: 1, label: 'Черновики', value: 'temporary' },
          ],
        },
        {
          id: 'tags',
          searchable: true,
          options: [
            { count: 1, label: 'alpha', value: 'alpha' },
            { count: 1, label: 'beta', value: 'beta' },
          ],
        },
        {
          id: 'size',
          searchable: false,
          options: [{ count: 2, label: 'До 1 МБ', value: 'small' }],
        },
      ]}
      folderFilter="all"
      filteredItemCount={2}
      scope="all"
      onActiveTagsChange={onActiveTagsChange}
      onFacetFilterChange={onFacetFilterChange}
      onFolderFilterChange={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={vi.fn()}
      onResetFilters={onResetFilters}
      onScopeChange={onScopeChange}
    />
  );

  const initialSummaries = Array.from(container?.querySelectorAll('summary') ?? []);
  expect(container?.firstElementChild?.className).toContain('shrink-0');
  for (const summary of initialSummaries) {
    expect(summary.className).toContain('min-h-8');
    expect(summary.className).toContain('px-2');
    expect(summary.className).toContain('rounded-[4px]');
    expect(summary.className).toContain('[&::-webkit-details-marker]:hidden');
    expect(summary.className).toContain('focus-visible:outline-[var(--sniptale-color-accent)]');
    const chevron = summary.querySelector(':scope > svg:last-child');
    expect(chevron?.getAttribute('class')).toContain('h-3.5 w-3.5');
    expect(chevron?.getAttribute('class')).toContain('group-open/facet:rotate-180');
    expect(chevron?.getAttribute('class')).toContain('motion-reduce:transition-none');
  }
  for (const section of Array.from(container?.querySelectorAll('details') ?? [])) {
    expect(section.className).toContain('py-0.5');
  }
  expect(initialSummaries[0]?.textContent).not.toContain(
    `${translate('gallery.app.facetSelected')} 2`
  );
  expect(initialSummaries[1]?.textContent).toContain('beta');
  expect(initialSummaries[1]?.textContent).not.toContain(
    `${translate('gallery.app.facetSelected')} 1`
  );

  const labels = Array.from(container?.querySelectorAll('label') ?? []);
  const selectedLabel = labels.find((label) => label.textContent?.includes('beta'));
  expect(selectedLabel?.className).toContain('has-[:focus-visible]:ring-2');
  expect(selectedLabel?.className).not.toContain('focus-within:ring-2');
  expect(selectedLabel?.className).toContain('border-transparent');
  expect(selectedLabel?.className).not.toContain('bg-[var(--sniptale-color-surface-hover)]');
  expect(selectedLabel?.querySelector(':scope > span[class*="pointer-events-none"]')).toBeNull();
  expect(selectedLabel?.className).not.toContain('group-hover:');
  expect(selectedLabel?.querySelector('[aria-hidden="true"]')?.className).not.toContain('accent');
  click(labels.find((label) => label.textContent?.includes('alpha')));
  click(labels.find((label) => label.textContent?.includes('Сохранённые')));
  click(container?.querySelectorAll('summary')[2]);
  const sizeLabel = Array.from(container?.querySelectorAll('label') ?? []).find((label) =>
    label.textContent?.includes('До 1 МБ')
  );
  click(sizeLabel);

  expect(onActiveTagsChange).toHaveBeenCalledWith(['beta', 'alpha']);
  expect(onScopeChange).toHaveBeenCalledWith('temporary');
  expect(onFacetFilterChange).toHaveBeenCalledWith('size', ['small']);
  expect(container?.textContent).not.toContain(`${translate('gallery.app.facetSelected')} 2`);
  expect(container?.textContent).not.toContain(`${translate('gallery.app.facetResults')}: 2`);
  expect(findButton(translate('gallery.app.selectAllResults'))).toBeUndefined();

  click(
    container?.querySelector(
      `[aria-label="${translate('gallery.app.facetClear')} ${translate('gallery.app.facetTitle.tags')}"]`
    )
  );
  expect(container?.querySelectorAll('details')[1]?.open).toBe(true);
  click(findButton(translate('gallery.app.facetResetAll')));

  expect(onActiveTagsChange).toHaveBeenLastCalledWith([]);
  expect(onResetFilters).toHaveBeenCalledTimes(1);
  expect(
    container?.querySelector(
      `[aria-label="${translate('gallery.app.facetClear')} ${translate('gallery.app.facetTitle.status')}"]`
    )
  ).toBeNull();
});

it('opens a compact saved-view name field, reports a conflict, and confirms creation', async () => {
  const createdView = (name: string) => ({
    createdAt: 1,
    filters: {
      activeTags: [],
      facetFilters: {
        created: [],
        duration: [],
        format: ['png'],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      },
      scope: 'all' as const,
    },
    folderFilter: 'screenshot' as const,
    id: 'view-1',
    name,
    updatedAt: 1,
  });
  const onCreateSavedView = vi
    .fn()
    .mockRejectedValueOnce(new GallerySavedViewError('conflict', 'duplicate'))
    .mockImplementation(async (name: string) => createdView(name));
  render(
    <GalleryFacetFilters
      countsKnown
      activeSavedView={null}
      activeTags={[]}
      allTags={[]}
      counts={{ all: 1, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 1 }}
      facetFilters={{
        created: [],
        duration: [],
        format: ['png'],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      }}
      facets={[]}
      filteredItemCount={1}
      folderFilter="screenshot"
      scope="all"
      onActiveTagsChange={vi.fn()}
      onCreateSavedView={onCreateSavedView}
      onFacetFilterChange={vi.fn()}
      onFolderFilterChange={vi.fn()}
      onResetFilters={vi.fn()}
      onScopeChange={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={vi.fn()}
    />
  );

  click(findButton(translate('gallery.app.savedViewSave')));
  const input = container?.querySelector<HTMLInputElement>(
    `[aria-label="${translate('gallery.app.savedViewName')}"]`
  );
  expect(input).not.toBeNull();
  act(() => updateInputValue(input!, 'Discard draft'));
  const clear = input?.parentElement?.querySelector('.sniptale-field-clear');
  expect(clear).toBeInstanceOf(HTMLButtonElement);
  click(clear);
  expect(input?.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(input?.parentElement?.querySelector('.sniptale-field-clear')).toBeNull();
  expect(onCreateSavedView).not.toHaveBeenCalled();
  expect(
    container?.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.app.savedViewConfirm')}"]`
    )?.disabled
  ).toBe(true);
  act(() => updateInputValue(input!, 'Review PNG'));
  act(() => {
    for (const key of ['Enter', 'Escape']) {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true }));
    }
  });
  expect(input?.isConnected).toBe(true);
  expect(onCreateSavedView).not.toHaveBeenCalled();
  click(container?.querySelector(`[aria-label="${translate('gallery.app.savedViewConfirm')}"]`));

  await vi.waitFor(() => expect(onCreateSavedView).toHaveBeenCalledWith('Review PNG'));
  await vi.waitFor(() =>
    expect(container?.textContent).toContain(translate('gallery.app.savedViewNameConflict'))
  );
  expect(input?.getAttribute('aria-invalid')).toBe('true');
  const error = document.getElementById(input!.getAttribute('aria-describedby')!);
  expect(error?.getAttribute('role')).toBe('alert');
  expect(error?.textContent).toContain(translate('gallery.app.savedViewNameConflict'));
  click(container?.querySelector(`[aria-label="${translate('gallery.app.savedViewConfirm')}"]`));
  await vi.waitFor(() => expect(onCreateSavedView).toHaveBeenCalledTimes(2));
});

it('updates a changed active saved view instead of opening the name field', async () => {
  const onUpdateSavedView = vi.fn(async () => undefined);
  const view = {
    createdAt: 1,
    filters: {
      activeTags: [],
      facetFilters: {
        created: [],
        duration: [],
        format: ['png'],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      },
      scope: 'all' as const,
    },
    folderFilter: 'screenshot' as const,
    id: 'view-1',
    name: 'PNG',
    updatedAt: 1,
  };
  render(
    <GalleryFacetFilters
      countsKnown
      activeSavedView={view}
      activeTags={[]}
      allTags={[]}
      counts={{ all: 1, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 1 }}
      facetFilters={{
        created: [],
        duration: [],
        format: [],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      }}
      facets={[]}
      filteredItemCount={1}
      folderFilter="screenshot"
      isSavedViewDirty
      scope="all"
      onActiveTagsChange={vi.fn()}
      onFacetFilterChange={vi.fn()}
      onFolderFilterChange={vi.fn()}
      onResetFilters={vi.fn()}
      onScopeChange={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={vi.fn()}
      onUpdateSavedView={onUpdateSavedView}
    />
  );

  click(findButton(translate('gallery.app.savedViewUpdate')));
  await vi.waitFor(() => expect(onUpdateSavedView).toHaveBeenCalledOnce());
  expect(
    container?.querySelector(`[aria-label="${translate('gallery.app.savedViewName')}"]`)
  ).toBeNull();
});

it('hides reset and update actions while the active saved view matches its baseline', () => {
  const view = {
    createdAt: 1,
    filters: {
      activeTags: ['review'],
      facetFilters: {
        created: [],
        duration: [],
        format: ['png'],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      },
      scope: 'library' as const,
    },
    folderFilter: 'screenshot' as const,
    id: 'view-1',
    name: 'Review PNG',
    updatedAt: 1,
  };

  render(
    <GalleryFacetFilters
      countsKnown
      activeSavedView={view}
      activeTags={view.filters.activeTags}
      allTags={['review']}
      counts={{ all: 1, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 1 }}
      facetFilters={view.filters.facetFilters}
      facets={[]}
      filteredItemCount={1}
      folderFilter="screenshot"
      isSavedViewDirty={false}
      scope={view.filters.scope}
      onActiveTagsChange={vi.fn()}
      onFacetFilterChange={vi.fn()}
      onFolderFilterChange={vi.fn()}
      onResetFilters={vi.fn()}
      onScopeChange={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={vi.fn()}
      onUpdateSavedView={vi.fn()}
    />
  );

  expect(findButton(translate('gallery.app.facetResetAll'))).toBeUndefined();
  expect(findButton(translate('gallery.app.savedViewUpdate'))).toBeUndefined();
});

it('shows search and scrolling only for facet lists with more than ten values', () => {
  const onActiveTagsChange = vi.fn();
  const options = Array.from({ length: 11 }, (_, index) => ({
    count: 1,
    label: `tag-${index}`,
    value: `tag-${index}`,
  }));

  render(
    <GalleryFacetFilters
      countsKnown
      activeTags={[]}
      allTags={options.map((option) => option.value)}
      counts={{ all: 11, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 11 }}
      facetFilters={{
        created: [],
        duration: [],
        format: [],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      }}
      facets={[{ id: 'tags', searchable: true, options }]}
      filteredItemCount={11}
      folderFilter="all"
      scope="all"
      onActiveTagsChange={onActiveTagsChange}
      onFacetFilterChange={vi.fn()}
      onFolderFilterChange={vi.fn()}
      onResetFilters={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={vi.fn()}
      onScopeChange={vi.fn()}
    />
  );

  const searchInput = container?.querySelector<HTMLInputElement>(
    `input[placeholder="${translate('gallery.app.facetSearch')}"]`
  );
  if (!searchInput) throw new Error('Expected facet search input');

  const fieldLabel = `${translate('gallery.app.facetSearch')} ${translate('gallery.app.facetTitle.tags')}`;
  const clearLabel = translate('shared.ui.clearField').replace('{field}', fieldLabel);
  expect(container?.querySelector(`[aria-label="${clearLabel}"]`)).toBeNull();
  expect(container?.querySelector('.max-h-56')?.className).toContain('overflow-y-auto');
  expect(findButton(translate('gallery.app.facetResetAll'))).toBeUndefined();

  act(() => updateInputValue(searchInput, 'tag-10'));

  expect(container?.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  click(container?.querySelector(`[aria-label="${clearLabel}"]`));

  expect(searchInput.value).toBe('');
  expect(document.activeElement).toBe(searchInput);
  expect(container?.querySelectorAll('input[type="checkbox"]')).toHaveLength(11);
  click(
    Array.from(container?.querySelectorAll('label') ?? []).find((label) =>
      label.textContent?.includes('tag-10')
    )
  );
  expect(onActiveTagsChange).toHaveBeenCalledWith(['tag-10']);
});

it('leaves selection to the results toolbar and omits redundant reset in a category', () => {
  const onSelectAll = vi.fn();
  render(
    <GalleryFacetFilters
      countsKnown
      activeTags={[]}
      allTags={[]}
      counts={{ all: 3, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 3 }}
      facetFilters={{
        created: [],
        duration: [],
        format: [],
        resolution: [],
        size: [],
        source: [],
        updated: [],
      }}
      facets={[]}
      filteredItemCount={3}
      folderFilter="screenshot"
      scope="all"
      onActiveTagsChange={vi.fn()}
      onFacetFilterChange={vi.fn()}
      onFolderFilterChange={vi.fn()}
      onResetFilters={vi.fn()}
      onScopeChange={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={onSelectAll}
    />
  );

  expect(findButton(translate('gallery.app.selectAllResults'))).toBeUndefined();
  expect(onSelectAll).not.toHaveBeenCalled();
  expect(container?.textContent).not.toContain(`${translate('gallery.app.facetResults')}: 3`);
  expect(findButton(translate('gallery.app.facetResetAll'))).toBeUndefined();
});

it('keeps a selected unavailable facet visible and allows only clearing it', () => {
  const onFacetFilterChange = vi.fn();
  render(
    <GalleryFacetFilters
      countsKnown
      activeTags={[]}
      allTags={[]}
      counts={{ all: 1, audio: 0, export: 0, recording: 1, scenario: 0, screenshot: 0 }}
      facetFilters={{
        created: [],
        duration: [],
        format: [],
        resolution: [],
        size: [],
        source: ['shots.example'],
        updated: [],
      }}
      facets={[
        {
          id: 'source',
          searchable: false,
          options: [
            { count: 0, label: 'shots.example', value: 'shots.example' },
            { count: 1, label: 'video.example', value: 'video.example' },
          ],
        },
      ]}
      filteredItemCount={0}
      folderFilter="recording"
      scope="all"
      onActiveTagsChange={vi.fn()}
      onFacetFilterChange={onFacetFilterChange}
      onFolderFilterChange={vi.fn()}
      onResetFilters={vi.fn()}
      onScopeChange={vi.fn()}
      onClearSelection={vi.fn()}
      onSelectAll={vi.fn()}
    />
  );

  click(container?.querySelector('summary'));
  const unavailableInput = Array.from(
    container?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? []
  ).find((input) => input.closest('label')?.textContent?.includes('shots.example'));
  expect(unavailableInput?.disabled).toBe(false);
  act(() => unavailableInput?.click());
  expect(onFacetFilterChange).toHaveBeenCalledWith('source', []);
  onFacetFilterChange.mockClear();

  click(
    container?.querySelector(
      `[aria-label="${translate('gallery.app.facetClear')} ${translate('gallery.app.facetTitle.source')}"]`
    )
  );
  expect(onFacetFilterChange).toHaveBeenCalledWith('source', []);
});

function createFacetProps(searchable = false) {
  return {
    activeTags: [],
    allTags: [],
    countsKnown: true,
    counts: { all: 1, audio: 0, export: 0, recording: 0, scenario: 0, screenshot: 1 },
    facetFilters: {
      created: [],
      duration: [],
      format: [],
      resolution: [],
      size: [],
      source: [],
      updated: [],
    },
    facets: [
      {
        id: 'format' as const,
        searchable,
        options: [{ count: 1, label: 'PNG', value: 'png' }],
      },
    ],
    filteredItemCount: 1,
    folderFilter: 'screenshot' as const,
    scope: 'all' as const,
    onActiveTagsChange: vi.fn(),
    onFacetFilterChange: vi.fn(),
    onFolderFilterChange: vi.fn(),
    onResetFilters: vi.fn(),
    onScopeChange: vi.fn(),
    onSelectAll: vi.fn(),
    onClearSelection: vi.fn(),
  };
}

it('restores expanded facet sections after remounting the sidebar', async () => {
  const facetProps = createFacetProps();

  render(<GalleryFacetFilters {...facetProps} />);
  click(container?.querySelector('summary'));
  await vi.waitFor(() =>
    expect(window.localStorage.getItem('sniptale.gallery.facet-disclosures')).toContain('format')
  );

  act(() => root?.unmount());
  root = createRoot(container!);
  render(<GalleryFacetFilters {...facetProps} />);
  expect(container?.querySelector('details')?.open).toBe(true);
});

it('shows the Audio count and selects its section', () => {
  const onFolderFilterChange = vi.fn();
  render(
    <GalleryFolderList
      countsKnown
      counts={{ all: 3, audio: 2, export: 0, recording: 1, scenario: 0, screenshot: 0 }}
      folderFilter="audio"
      onFolderFilterChange={onFolderFilterChange}
    />
  );
  const button = findButton(translate('gallery.preview.kindAudio'));
  expect(button?.textContent).toContain('2');
  expect(button?.className).toContain('bg-[var(--sniptale-color-surface-hover)]');
  click(button);
  expect(onFolderFilterChange).toHaveBeenCalledWith('audio');
});

it('preserves the Find query and accessible name through focus and blur', () => {
  render(<GalleryFacetFilters {...createFacetProps(true)} />);
  click(container?.querySelector('summary'));
  const input = container!.querySelector<HTMLInputElement>('input[type="search"]')!;
  const label = `${translate('gallery.app.facetSearch')} ${translate('gallery.app.facetTitle.format')}`;
  expect(input.getAttribute('aria-label')).toBe(label);
  act(() => input.focus());
  act(() => updateInputValue(input, 'PNG'));
  act(() => input.blur());
  expect(input.value).toBe('PNG');
  expect(input.getAttribute('aria-label')).toBe(label);
  expect(container!.querySelector('label')!.textContent).toContain('PNG');
});

it('clears and ignores facet search when the facet stops being searchable', () => {
  const allOptions = Array.from({ length: 11 }, (_, index) => ({
    count: 1,
    label: `tag-${index}`,
    value: `tag-${index}`,
  }));
  const baseProps = createFacetProps(true);

  render(
    <GalleryFacetFilters
      {...baseProps}
      facets={[{ id: 'tags', searchable: true, options: allOptions }]}
    />
  );
  click(container?.querySelector('summary'));

  const searchInput = container?.querySelector<HTMLInputElement>(
    `input[placeholder="${translate('gallery.app.facetSearch')}"]`
  );
  if (!searchInput) throw new Error('Expected facet search input');
  act(() => updateInputValue(searchInput, 'tag-10'));
  expect(container?.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);

  render(
    <GalleryFacetFilters
      {...baseProps}
      facets={[{ id: 'tags', searchable: false, options: allOptions.slice(0, 2) }]}
    />
  );
  expect(
    container?.querySelector(`input[placeholder="${translate('gallery.app.facetSearch')}"]`)
  ).toBeNull();
  expect(container?.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  expect(container?.textContent).not.toContain(translate('gallery.app.facetNoMatches'));

  render(
    <GalleryFacetFilters
      {...baseProps}
      facets={[{ id: 'tags', searchable: true, options: allOptions }]}
    />
  );
  const restoredInput = container?.querySelector<HTMLInputElement>(
    `input[placeholder="${translate('gallery.app.facetSearch')}"]`
  );
  expect(restoredInput?.value).toBe('');
  expect(container?.querySelectorAll('input[type="checkbox"]')).toHaveLength(11);
});
