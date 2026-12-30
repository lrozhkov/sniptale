// @vitest-environment jsdom

import { act } from 'react';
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
import { createMediaItem } from '../actions/test-support/index';
import { translate, getCurrentLocale, setLocalePreference } from '../../../platform/i18n';
import { GRID_GAP } from '../constants';
import { createGridMetricsFixture, createVideoProjectItem } from '../test-support/items';

vi.mock('../../../platform/i18n/format-bytes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n/format-bytes')>()),
  formatCompactBytes: (size: number) => `compact-size:${size}`,
  formatBytes: (size: number) => `size:${size}`,
}));

const thumbRenders = vi.hoisted(() => vi.fn());

vi.mock('../ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ui')>()),
  MediaThumb: (props: {
    assetId?: string;
    deferUntilVisible?: boolean;
    fit?: string;
    item?: { id: string };
  }) => {
    thumbRenders(props.item?.id);
    return (
      <div
        data-fit={props.fit ?? 'cover'}
        data-deferred={String(props.deferUntilVisible ?? false)}
        data-ui="test.thumb"
      >
        {props.item?.id ?? props.assetId}
      </div>
    );
  },
  formatDate: (timestamp: number) => `date:${timestamp}`,
  getKindIcon: () => (props: { className?: string }) => <svg data-ui="test.icon" {...props} />,
}));

import { GalleryFolderContext } from '../folders/navigation';
import { useGalleryFolders, type GalleryFolders } from '../../state/useGalleryFolders';
import { emptyFolderSnapshot } from '../../../features/media-hub/folders/model';
import { buildGalleryListLayout } from './recording-units';
import { GalleryGridCanvas, GalleryMediaList } from './grid-cards';

vi.mock('../folders/connection', () => ({
  readGalleryFolders: async () => ({ snapshot: emptyFolderSnapshot(), enabled: true }),
  saveGalleryFolderMode: vi.fn(),
  writeGalleryFolders: vi.fn(),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const metrics = (
  items: Parameters<typeof createGridMetricsFixture>[0]['items'],
  gridWidth: number,
  viewMode: 'compact-grid' | 'large-grid',
  columnCount: number
) => createGridMetricsFixture({ items, gridWidth, viewMode, columnCount });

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

it('renders compact grid cards with thumbnail preview actions and optional tags', () => {
  const firstItem = createMediaItem({
    id: 'asset-1',
    filename: 'capture.png',
    size: 512,
    tags: ['alpha'],
  });
  const secondItem = createMediaItem({
    id: 'asset-2',
    filename: 'plain.png',
    size: 256,
    tags: [],
  });
  const onPreviewOpen = vi.fn();
  const onToggleSelection = vi.fn();

  act(() => {
    root?.render(
      <GalleryGridCanvas
        filteredItems={[firstItem, secondItem]}
        gridMetrics={metrics([firstItem, secondItem], 800, 'compact-grid', 2)}
        gridWidth={800}
        onPreviewOpen={onPreviewOpen}
        onToggleSelection={onToggleSelection}
        selectedIds={new Set(['asset-2'])}
        viewMode="compact-grid"
        visibleItems={[firstItem, secondItem]}
      />
    );
  });

  const previewButton = container?.querySelector('button[aria-label="capture.png"]');
  const selectionButtons = Array.from(container?.querySelectorAll('button') ?? []).filter(
    (button) => button.dataset['ui'] === 'gallery.selection.caption'
  );

  if (!(previewButton instanceof HTMLButtonElement) || selectionButtons.length < 2) {
    throw new Error('Expected compact grid controls');
  }

  expect(selectionButtons[0]?.closest('[data-ui="gallery.compact.details"]')).not.toBeNull();
  expect(container?.querySelector('button button')).toBeNull();
  expect(
    previewButton
      .closest('[data-ui="gallery.grid.thumbnail-viewport"]')
      ?.querySelector('[aria-pressed]')
  ).toBeNull();
  act(() => {
    selectionButtons[0]?.click();
    previewButton.click();
  });

  expect(onToggleSelection).toHaveBeenCalledWith('asset-1', { shiftKey: false });
  expect(onPreviewOpen).toHaveBeenCalledWith(firstItem);
  expectCompactGridPointerCursors(previewButton, selectionButtons[0]);
  expect(previewButton.closest('article')?.className).toContain('rounded-[4px]');
  expect(previewButton.closest('article')?.querySelector('.gallery-format')?.textContent).toBe(
    'png'
  );
  expect(previewButton.getAttribute('title')).toBe('capture.png');
  const compactMetadata = previewButton
    .closest('article')
    ?.querySelector<HTMLElement>('[data-ui="gallery.compact.metadata"]');
  expect(compactMetadata?.className).toContain('whitespace-nowrap');
  expect(compactMetadata?.textContent).toContain('date:1');
  expect(compactMetadata?.textContent).toContain('compact-size:512');
  expect(container?.textContent).toContain('alpha');
  expect(container?.textContent).not.toContain('plain.pngalpha');
  expect(container?.querySelector('[data-ui="test.thumb"]')?.getAttribute('data-fit')).toBe(
    'contain'
  );
});

it('keeps the vertical grid gap equal to the horizontal tile gap', () => {
  const items = Array.from({ length: 4 }, (_, index) =>
    createMediaItem({ id: `asset-${index + 1}` })
  );

  act(() => {
    root?.render(
      <GalleryGridCanvas
        filteredItems={items}
        gridMetrics={metrics(items, 800, 'compact-grid', 2)}
        gridWidth={800}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
        viewMode="compact-grid"
        visibleItems={items}
      />
    );
  });

  const cards = container?.querySelectorAll<HTMLElement>('article');
  const firstHeight = Number.parseFloat(cards?.[0]?.style.height ?? '');
  const secondRowTop = Number.parseFloat(cards?.[2]?.style.top ?? '');

  expect(firstHeight).toBeLessThan(300);
  expect(secondRowTop - firstHeight).toBe(GRID_GAP);
});

it('keeps large-grid cards compact with the canonical row gap', () => {
  const items = Array.from({ length: 2 }, (_, index) =>
    createMediaItem({ id: `large-asset-${index + 1}` })
  );

  act(() => {
    root?.render(
      <GalleryGridCanvas
        filteredItems={items}
        gridMetrics={metrics(items, 400, 'large-grid', 1)}
        gridWidth={400}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
        viewMode="large-grid"
        visibleItems={items}
      />
    );
  });

  const cards = container?.querySelectorAll<HTMLElement>('article');
  const firstHeight = Number.parseFloat(cards?.[0]?.style.height ?? '');
  const secondRowTop = Number.parseFloat(cards?.[1]?.style.top ?? '');
  const details = cards?.[0]?.querySelector<HTMLElement>('[data-ui="gallery.large.details"]');
  const metadata = cards?.[0]?.querySelector<HTMLElement>('[data-ui="gallery.large.metadata"]');

  expect(firstHeight).toBeLessThan(360);
  expect(secondRowTop - firstHeight).toBe(GRID_GAP);
  expect(cards?.[0]?.className).toContain('flex flex-col');
  expect(details?.className).toContain('h-[72px]');
  expect(details?.className).toContain('content-center');
  expect(details?.className).toContain('shrink-0');
  expect(metadata?.className).not.toContain('mt-auto');
  expect(
    cards?.[0]?.querySelector<HTMLElement>('[data-ui="gallery.grid.thumbnail-viewport"]')?.className
  ).toContain('flex-1');
  expect(cards?.[0]?.querySelector('[data-ui="test.thumb"]')?.getAttribute('data-fit')).toBe(
    'contain'
  );
});

it('keeps the distinguishing filename tail and extension visible in constrained layouts', () => {
  const filename = 'shared-capture-prefix-that-keeps-growing-unique-tail.png';
  const item = createMediaItem({ filename, id: 'asset-long-name' });

  act(() => {
    root?.render(
      <GalleryGridCanvas
        filteredItems={[item]}
        gridMetrics={metrics([item], 240, 'large-grid', 1)}
        gridWidth={240}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
        viewMode="large-grid"
        visibleItems={[item]}
      />
    );
  });

  const label = container?.querySelector<HTMLElement>('[data-ui="gallery.filename"]');
  const segments = Array.from(label?.querySelectorAll('span') ?? []);
  const previewButton = label
    ?.closest('article')
    ?.querySelector('[data-ui="gallery.grid.thumbnail-viewport"] button');

  expect(label?.textContent).toBe(filename.replace('.png', 'png'));
  expect(label?.getAttribute('aria-hidden')).toBe('true');
  expect(segments.map((segment) => segment.textContent)).toEqual([
    'shared-capture-prefix-that-keeps-growing',
    '-unique-tailpng',
    '-unique-tail',
    'png',
  ]);
  expect(label?.className).toContain('overflow-hidden');
  expect(segments[0]?.className).toContain('shrink');
  expect(segments[1]?.className).toContain('max-w-[55%]');
  expect(segments[2]?.className).toContain('truncate');
  expect(segments[3]?.className).toContain('shrink-0');
  expect(previewButton?.getAttribute('title')).toBe(filename);
  expect(previewButton?.getAttribute('aria-label')).toBe(filename);
});

it('renders one composite grid card for raw recording tracks without a project', () => {
  const display = createMediaItem({
    id: 'recording:display',
    filename: 'window.webm',
    kind: 'recording',
    recordingGroupView: {
      groupId: 'capture-1',
      memberCount: 2,
      order: 0,
      projectId: null,
      projectName: null,
      role: 'display',
      sourceLabel: 'Design review',
    },
  });
  const webcam = createMediaItem({
    id: 'recording:webcam',
    filename: 'webcam.webm',
    kind: 'recording',
    recordingGroupView: {
      groupId: 'capture-1',
      memberCount: 2,
      order: 1,
      projectId: null,
      projectName: null,
      role: 'webcam',
      sourceLabel: 'HD Camera',
    },
  });
  const onPreviewOpen = vi.fn();
  const onRecordingGroupOpen = vi.fn();
  const onToggleSelection = vi.fn();

  const render = (selectedIds = new Set<string>()) =>
    act(() => {
      root?.render(
        <GalleryGridCanvas
          filteredItems={[display, webcam]}
          gridMetrics={metrics([display], 800, 'compact-grid', 2)}
          gridWidth={800}
          onPreviewOpen={onPreviewOpen}
          onRecordingGroupOpen={onRecordingGroupOpen}
          onToggleSelection={onToggleSelection}
          selectedIds={selectedIds}
          viewMode="compact-grid"
          visibleItems={[display]}
        />
      );
    });
  render();

  const recordingGroupCard = container?.querySelector('[data-ui="gallery.recording-group.card"]');
  expect(recordingGroupCard).not.toBeNull();
  expect(recordingGroupCard?.className).toContain('border-[var(--sniptale-color-border-soft)]');
  expect(recordingGroupCard?.className).not.toContain(
    'border-[var(--sniptale-color-border-accent-soft)]'
  );
  expect(recordingGroupCard?.className).toContain('rounded-[var(--sniptale-radius-lg)]');
  expect(container?.querySelectorAll('[data-ui="test.thumb"]')).toHaveLength(2);
  expect(container?.querySelector('[data-ui="test.thumb"]')?.getAttribute('data-fit')).toBe(
    'contain'
  );
  expect(container?.textContent).toContain('Экран или окно');
  expect(container?.textContent).toContain('Design review');
  expect(container?.textContent).toContain('Веб-камера');
  expect(container?.textContent).toContain('HD Camera');
  expect(container?.textContent).not.toContain('Запись из нескольких источников');
  const groupMetadata = container?.querySelector('[data-ui="gallery.compact.group-metadata"]');
  expect(groupMetadata?.textContent).toContain('date:1');
  expect(groupMetadata?.textContent).toContain('compact-size:512');

  const webcamButton = container?.querySelector<HTMLButtonElement>(
    'button[aria-label^="Веб-камера:"]'
  );
  const editorButton = [...(container?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent?.includes('Открыть в редакторе')
  );
  expect(editorButton).toBeUndefined();
  const selectButton = container?.querySelector<HTMLButtonElement>(
    'button[aria-label="Выбрать всю запись"]'
  );

  act(() => {
    webcamButton?.click();
    selectButton?.click();
  });

  expect(onPreviewOpen).toHaveBeenCalledWith(webcam);
  expect(onRecordingGroupOpen).not.toHaveBeenCalled();
  expect(onToggleSelection).toHaveBeenCalledWith('recording:display');
  expect(onToggleSelection).toHaveBeenCalledWith('recording:webcam');
  render(new Set([display.id]));
  expect(container?.querySelector('[data-ui="gallery.recording-group.card"]')?.className).toContain(
    'border-[var(--sniptale-color-border-soft)]'
  );
  render(new Set([display.id, webcam.id]));
  const selectedCard = container?.querySelector('[data-ui="gallery.recording-group.card"]');
  expect(selectedCard?.className).toContain('border-[var(--sniptale-color-border-accent-strong)]');
  expect(selectedCard?.className).not.toContain('border-[var(--sniptale-color-border-soft)]');
});

it.each([null, 'Длинное пользовательское название проекта группы записи'])(
  'renders one unduplicated recording-group title in large grid: %s',
  (projectName) => {
    const items = ['display', 'webcam'].map((role, order) =>
      createMediaItem({
        id: `recording:${role}`,
        kind: 'recording',
        recordingGroupView: {
          groupId: 'capture-1',
          memberCount: 2,
          order,
          projectId: projectName ? 'project-1' : null,
          projectName,
          role: role === 'webcam' ? 'webcam' : 'display',
          sourceLabel: role,
        },
      })
    );

    const onOpen = vi.fn();
    const onPreview = vi.fn();
    act(() => {
      root?.render(
        <GalleryGridCanvas
          filteredItems={items}
          gridMetrics={metrics([items[0]!], 400, 'large-grid', 1)}
          gridWidth={400}
          onPreviewOpen={onPreview}
          onRecordingGroupOpen={onOpen}
          onToggleSelection={vi.fn()}
          selectedIds={new Set()}
          viewMode="large-grid"
          visibleItems={[items[0]!]}
        />
      );
    });

    expect(
      container?.textContent?.split(projectName ?? 'Запись из нескольких источников')
    ).toHaveLength(2);
    expect(container?.textContent).not.toContain(translate('gallery.preview.recordingGroup'));
    expect(
      container?.querySelector<HTMLElement>('[data-ui="gallery.large.group-details"]')?.className
    ).toContain('h-[72px]');
    expect(
      container?.querySelector<HTMLElement>('[data-ui="gallery.large.group-metadata"]')?.className
    ).not.toContain('mt-auto');
    expect(container?.querySelector('[data-ui="test.thumb"]')?.getAttribute('data-fit')).toBe(
      'contain'
    );
    if (projectName) {
      const footer = container?.querySelector('[data-ui="gallery.large.group-details"]');
      expect(footer?.querySelector('.truncate[title]')?.getAttribute('title')).toBe(projectName);
      const open = [...(footer?.querySelectorAll('button') ?? [])].find((button) =>
        button.textContent?.includes(translate('gallery.preview.openRecordingGroupShort'))
      );
      expect(open).toBeDefined();
      act(() => open?.click());
      expect(document.querySelector('[role=menu]')?.textContent).toContain(
        translate('gallery.preview.reviewNewTab')
      );
      expect(onOpen).not.toHaveBeenCalled();
      expect(onPreview).not.toHaveBeenCalled();
    }
  }
);

it.each(['compact-grid', 'large-grid'] as const)(
  'keeps creation primary and expiry in the group badge in %s',
  (viewMode) => {
    const items = ['display', 'webcam'].map((role, order) => ({
      ...createMediaItem({
        createdAt: 1,
        id: `recording:${role}`,
        kind: 'recording',
        lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 22 },
        recordingGroupView: {
          groupId: 'capture-1',
          memberCount: 2,
          order,
          projectId: null,
          projectName: null,
          role: role === 'webcam' ? ('webcam' as const) : ('display' as const),
          sourceLabel: role,
        },
      }),
      expiresAt: 99,
    }));

    act(() => {
      root?.render(
        <GalleryGridCanvas
          filteredItems={items}
          gridMetrics={metrics([items[0]!], 400, viewMode, 1)}
          gridWidth={400}
          onPreviewOpen={vi.fn()}
          onToggleSelection={vi.fn()}
          selectedIds={new Set()}
          viewMode={viewMode}
          visibleItems={[items[0]!]}
        />
      );
    });

    const metadata = container?.querySelector<HTMLElement>(
      `[data-ui="gallery.${viewMode === 'compact-grid' ? 'compact' : 'large'}.group-metadata"]`
    );
    expect(metadata?.textContent).toContain('date:1');
    expect(metadata?.textContent).not.toContain('date:99');
    expect(
      container?.querySelector('[data-ui="gallery.card.expiration"]')?.getAttribute('title')
    ).toBe(`${translate('gallery.app.draftExpires')} date:99`);
    expect(metadata?.querySelector('svg.lucide-trash-2')).toBeNull();
    expect(
      metadata
        ?.closest('[data-ui$="group-details"]')
        ?.querySelector('[data-ui="gallery.card.kind"]')
    ).not.toBeNull();
  }
);

function expectCompactGridPointerCursors(
  previewButton: HTMLButtonElement,
  selectionButton: HTMLButtonElement | undefined
) {
  expect(previewButton.className).toContain('cursor-pointer');
  expect(selectionButton?.className).toContain('cursor-pointer');
}

it('renders list rows with fallback tags and detail-preview actions', () => {
  const firstItem = createMediaItem({
    id: 'asset-1',
    filename: 'capture.png',
    size: 512,
    sourceTitle: 'Example page',
    sourceUrl: 'https://www.example.com/articles/capture',
    tags: [],
  });
  const onPreviewOpen = vi.fn();
  const onToggleSelection = vi.fn();

  act(() => {
    root?.render(
      <GalleryMediaList
        filteredItems={[firstItem]}
        onPreviewOpen={onPreviewOpen}
        onToggleSelection={onToggleSelection}
        selectedIds={new Set(['asset-1'])}
      />
    );
  });

  const buttons = Array.from(container?.querySelectorAll('button') ?? []);
  const selectionButton = buttons.find((button) => button.className.includes('h-8 w-8'));
  const detailButton = buttons.find(
    (button) =>
      button.getAttribute('aria-label') === 'capture.png' &&
      button.querySelector('.gallery-format')?.textContent === 'png'
  );

  if (
    !(selectionButton instanceof HTMLButtonElement) ||
    !(detailButton instanceof HTMLButtonElement)
  ) {
    throw new Error('Expected list row controls');
  }

  act(() => {
    selectionButton.click();
    detailButton.click();
  });

  expect(onToggleSelection).toHaveBeenCalledWith('asset-1', { shiftKey: false });
  expect(onPreviewOpen).toHaveBeenCalledWith(firstItem);
  expect(container?.textContent).toContain('—');
  expect(container?.textContent).toContain('size:512');
  expect(container?.textContent).toContain('date:1');
  expect(container?.querySelector('[data-ui="gallery.list.source"]')?.textContent).toContain(
    'Example page'
  );
  expect(container?.querySelector('[data-ui="gallery.list.source"]')?.textContent).toContain(
    'example.com'
  );
  const kindIcon = container?.querySelector('[data-ui="test.icon"]');
  const thumbnail = container?.querySelector('[data-ui="test.thumb"]');
  expect(kindIcon?.closest('[role="cell"]')).not.toBe(thumbnail?.closest('[role="cell"]'));
  expect(thumbnail?.getAttribute('data-deferred')).toBe('false');
});

it('keeps creation first and expiry second in the Created table column', () => {
  const draft = {
    ...createMediaItem({
      id: 'draft-1',
      createdAt: 1,
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 22 },
      presentationRevision: 1,
      workspaceRevision: 2,
    }),
    expiresAt: 99,
  };

  act(() => {
    root?.render(
      <GalleryMediaList
        filteredItems={[draft]}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
      />
    );
  });

  expect(container?.textContent).toContain('date:1');
  expect(container?.textContent).not.toContain('date:22');
  expect(container?.textContent).toContain('date:99');
  expect(container?.textContent).toContain(translate('gallery.app.draftExpires'));
  expect(container?.textContent).not.toContain(translate('gallery.app.updatingPreview'));
});

it('keeps creation visible and expiry in the native badge hint', () => {
  const draft = {
    ...createMediaItem({
      id: 'draft-1',
      createdAt: 1,
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 22 },
    }),
    expiresAt: 99,
  };

  act(() => {
    root?.render(
      <GalleryGridCanvas
        filteredItems={[draft]}
        gridMetrics={metrics([draft], 400, 'compact-grid', 1)}
        gridWidth={400}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
        viewMode="compact-grid"
        visibleItems={[draft]}
      />
    );
  });

  expect(container?.textContent).toContain('date:1');
  expect(container?.textContent).not.toContain('date:99');
  expect(container?.textContent).not.toContain(translate('gallery.app.draftExpires'));
  expect(container?.textContent).not.toContain('date:22');
  const compactMetadata = container?.querySelector('[data-ui="gallery.compact.metadata"]');
  expect(compactMetadata?.className).toContain('whitespace-nowrap');
  expect(compactMetadata?.textContent).toContain('date:1');
  expect(
    container?.querySelector('[data-ui="gallery.card.expiration"]')?.getAttribute('title')
  ).toBe(`${translate('gallery.app.draftExpires')} date:99`);
  expect(compactMetadata?.querySelector('svg.lucide-trash-2')).toBeNull();
});

it('shows grouped recording role and member count outside the thumbnail', () => {
  const item = createMediaItem({
    filename: 'webcam.webm',
    kind: 'recording',
    recordingGroupView: {
      groupId: 'capture-1',
      memberCount: 2,
      order: 1,
      projectId: 'project-1',
      role: 'webcam',
      sourceLabel: null,
    },
  });
  const onRecordingGroupOpen = vi.fn();

  const render = (selectedIds = new Set<string>()) =>
    act(() => {
      root?.render(
        <GalleryMediaList
          filteredItems={[item]}
          onPreviewOpen={vi.fn()}
          onRecordingGroupOpen={onRecordingGroupOpen}
          onToggleSelection={vi.fn()}
          selectedIds={selectedIds}
        />
      );
    });
  render();

  const thumbnailCell = container
    ?.querySelector('[data-ui="test.thumb"]')
    ?.closest('[role="cell"]');
  expect(container?.textContent).toContain('Веб-камера');
  expect(container?.textContent).toContain('Дорожек в группе: 2');
  expect(container?.textContent).toContain('Запись из нескольких источников');
  expect(container?.querySelector('[role="rowgroup"]')?.className).toContain(
    'border-[var(--sniptale-color-border-soft)]'
  );
  expect(thumbnailCell?.textContent).not.toContain('Веб-камера');
  const openButton = [...(container?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent?.includes('Открыть в редакторе')
  );
  act(() => openButton?.click());
  expect(document.querySelector('[role=menu]')?.textContent).toContain(
    translate('gallery.preview.reviewNewTab')
  );
  expect(onRecordingGroupOpen).not.toHaveBeenCalled();
  render(new Set([item.id]));
  expect(container?.querySelector('[role="rowgroup"]')?.className).toContain(
    'border-[var(--sniptale-color-border-accent-strong)]'
  );
});

it('skips unchanged cards on parent renders but uses the latest action and selection', () => {
  const items = [createMediaItem({ id: 'memo', filename: 'memo.png' })];
  const onPreviewOpen = vi.fn();
  const onToggleSelection = vi.fn();
  const props = {
    filteredItems: items,
    visibleItems: items,
    gridWidth: 800,
    gridMetrics: metrics(items, 800, 'compact-grid', 2),
    viewMode: 'compact-grid' as const,
    selectedIds: new Set<string>(),
    onPreviewOpen,
    onToggleSelection,
  };
  act(() => root?.render(<GalleryGridCanvas {...props} />));
  const renders = thumbRenders.mock.calls.length;
  const latestPreview = vi.fn();
  act(() => root?.render(<GalleryGridCanvas {...props} onPreviewOpen={latestPreview} />));
  expect(thumbRenders).toHaveBeenCalledTimes(renders);
  act(() => container?.querySelector<HTMLButtonElement>('button[aria-label="memo.png"]')?.click());
  expect(latestPreview).toHaveBeenCalledWith(items[0]);
  expect(onPreviewOpen).not.toHaveBeenCalled();
  act(() => root?.render(<GalleryGridCanvas {...props} selectedIds={new Set(['memo'])} />));
  expect(container?.querySelector('[aria-pressed="true"]')).not.toBeNull();
});

it('updates memoized card labels when the application locale changes', async () => {
  const original = getCurrentLocale();
  const items = [createMediaItem({ id: 'locale', filename: 'locale.png' })];
  act(() =>
    root?.render(
      <GalleryGridCanvas
        filteredItems={items}
        visibleItems={items}
        gridWidth={800}
        gridMetrics={metrics(items, 800, 'compact-grid', 2)}
        viewMode="compact-grid"
        selectedIds={new Set()}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
      />
    )
  );
  const previous = container?.querySelector('[aria-pressed]')?.getAttribute('aria-label');
  try {
    await act(async () => setLocalePreference(original === 'ru' ? 'en' : 'ru'));
    const current = container?.querySelector('[aria-pressed]')?.getAttribute('aria-label');
    expect(current).toBe(translate('gallery.app.selectItem'));
    expect(current).not.toBe(previous);
  } finally {
    await act(async () => setLocalePreference(original));
  }
});

it('mounts only visible list rows, including a window inside a large recording group', () => {
  const items = Array.from({ length: 500 }, (_, index) =>
    createMediaItem({
      id: `member-${index}`,
      kind: 'recording',
      recordingGroupView: {
        groupId: 'large-group',
        sourceLabel: 'Display',
        role: 'display',
        order: index,
        memberCount: 500,
        projectId: null,
      },
    })
  );
  act(() =>
    root?.render(
      <GalleryMediaList
        filteredItems={items}
        visibleItems={items.slice(240, 260)}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
      />
    )
  );
  expect(container?.querySelectorAll('[data-ui="gallery.list.row"]')).toHaveLength(20);
  expect(buildGalleryListLayout(items).rowCount).toBe(502);
  expect(
    container
      ?.querySelector('[data-gallery-keyboard-id="member-240"]')
      ?.getAttribute('aria-rowindex')
  ).toBe('243');
  expect(container?.querySelectorAll('*').length).toBeLessThan(1000);
  expect(container?.querySelector('[data-gallery-keyboard-id="member-240"]')).not.toBeNull();
  expect(container?.querySelector('[data-gallery-keyboard-id="member-0"]')).toBeNull();
});

it('aligns compact-grid project and recording-group footers to 58px and keeps thumbnail focus visible', () => {
  const mediaItem = createMediaItem({ id: 'asset-focus', filename: 'capture.png' });
  const projectItem = createVideoProjectItem({ id: 'project-compact', filename: 'Montage' });
  const groupItems = ['display', 'webcam'].map((role, order) =>
    createMediaItem({
      id: `group:${role}`,
      kind: 'recording',
      recordingGroupView: {
        groupId: 'group-compact',
        memberCount: 2,
        order,
        projectId: null,
        projectName: null,
        role: role === 'webcam' ? 'webcam' : 'display',
        sourceLabel: role,
      },
    })
  );
  const items = [mediaItem, projectItem, ...groupItems];

  act(() => {
    root?.render(
      <GalleryGridCanvas
        filteredItems={items}
        gridMetrics={metrics([mediaItem, projectItem, groupItems[0]!], 900, 'compact-grid', 3)}
        gridWidth={900}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
        viewMode="compact-grid"
        visibleItems={[mediaItem, projectItem, groupItems[0]!]}
      />
    );
  });

  const projectFooter = container?.querySelector<HTMLElement>(
    '[data-ui="gallery.project.details"]'
  );
  const groupFooter = container?.querySelector<HTMLElement>(
    '[data-ui="gallery.compact.group-details"]'
  );
  const gridThumbButton = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.grid.thumbnail-viewport"] > button[aria-label="capture.png"]'
  );

  expect(projectFooter?.className).toContain('h-[58px]');
  expect(
    projectFooter?.querySelector('[data-ui="gallery.selection.caption"]')?.className
  ).toContain('absolute inset-0');
  expect(groupFooter?.className).toContain('h-[58px]');
  expect(groupFooter?.querySelector('[data-ui="gallery.selection.caption"]')?.className).toContain(
    'absolute inset-0'
  );
  for (const token of [
    'focus-visible:z-10',
    'focus-visible:outline-2',
    'focus-visible:outline-offset-[-2px]',
    'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
  ]) {
    expect(gridThumbButton?.className).toContain(token);
  }

  act(() => {
    root?.render(
      <GalleryMediaList
        filteredItems={[mediaItem]}
        onPreviewOpen={vi.fn()}
        onToggleSelection={vi.fn()}
        selectedIds={new Set()}
      />
    );
  });

  const listThumbButton = container?.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.list.row"] > [role="cell"] > button[aria-label="capture.png"]'
  );
  expect(listThumbButton?.className).toContain('focus-visible:z-10');
  expect(listThumbButton?.className).toContain(
    'focus-visible:outline-[var(--sniptale-color-focus-ring)]'
  );
});

it('moves all sources of the chosen recording group including members outside the current result', async () => {
  const display = createMediaItem({
    id: 'display',
    kind: 'recording',
    filename: 'display.webm',
    recordingGroupView: {
      groupId: 'session',
      memberCount: 2,
      order: 0,
      role: 'display',
      sourceLabel: 'Screen',
      projectId: 'project',
    },
  });
  const camera = createMediaItem({
    id: 'camera',
    kind: 'recording',
    filename: 'webcam.webm',
    recordingGroupView: {
      groupId: 'session',
      memberCount: 2,
      order: 1,
      role: 'webcam',
      sourceLabel: 'Camera',
      projectId: 'project',
    },
  });
  let folders: GalleryFolders;
  function Probe({ list = false }: { list?: boolean }) {
    folders = useGalleryFolders();
    return (
      <GalleryFolderContext.Provider
        value={{
          folders,
          allItems: [display, camera, createVideoProjectItem(), createMediaItem()],
          query: 'display',
          busy: false,
          backup: vi.fn(),
          open: folders.open,
        }}
      >
        {list ? (
          <GalleryMediaList
            filteredItems={[display]}
            onPreviewOpen={vi.fn()}
            onRecordingGroupOpen={vi.fn()}
            onToggleSelection={vi.fn()}
            selectedIds={new Set()}
          />
        ) : (
          <GalleryGridCanvas
            filteredItems={[display]}
            gridMetrics={metrics([display], 800, 'compact-grid', 2)}
            gridWidth={800}
            onPreviewOpen={vi.fn()}
            onRecordingGroupOpen={vi.fn()}
            onToggleSelection={vi.fn()}
            selectedIds={new Set()}
            viewMode="compact-grid"
            visibleItems={[display]}
          />
        )}
      </GalleryFolderContext.Provider>
    );
  }
  await act(async () => root?.render(<Probe />));
  const card = container!.querySelector('[data-ui="gallery.recording-group.card"]')!;
  expect(card.querySelectorAll('[data-review-member]')).toHaveLength(1);
  const move = card.querySelector<HTMLButtonElement>(
    'button[title="' + translate('gallery.folders.move') + '"]'
  );
  act(() => move!.click());
  expect(folders!.dialog).toEqual({ kind: 'place', items: [display, camera] });
  act(() => folders.setDialog(null));
  await act(async () => root?.render(<Probe list />));
  const moveGroup = container!.querySelector<HTMLButtonElement>(
    '[role="rowgroup"] [role="row"] button[title="' + translate('gallery.folders.move') + '"]'
  );
  act(() => moveGroup!.click());
  expect(folders!.dialog).toEqual({ kind: 'place', items: [display, camera] });
  const moveOne = container!.querySelector<HTMLButtonElement>(
    '[data-gallery-keyboard-id] button[title="' + translate('gallery.folders.move') + '"]'
  );
  act(() => moveOne!.click());
  expect(folders!.dialog).toEqual({ kind: 'place', items: [display] });
});
