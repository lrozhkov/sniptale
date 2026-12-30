// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTranslator } from '../../platform/i18n';
import type { MediaLibraryItem } from '../../composition/persistence/media-library/contracts';
const io = vi.hoisted(() => ({
  list: vi.fn(),
  views: vi.fn(),
  presentation: vi.fn(),
  thumbnail: vi.fn(),
  create: vi.fn(),
  revoke: vi.fn(),
  choose: vi.fn(),
  drag: vi.fn(),
}));
vi.mock('../../composition/persistence/media-library', () => ({
  listMediaLibrary: io.list,
  getMediaThumbnail: io.thumbnail,
}));
vi.mock('../../composition/persistence/gallery-saved-views', () => ({
  listGallerySavedViews: io.views,
}));
vi.mock('../../composition/persistence/aggregate-presentations', () => ({
  getAggregatePresentation: io.presentation,
}));
import { GuideLibraryBrowser } from './library-browser';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';
let root: Root;
let host: HTMLDivElement;
const item: MediaLibraryItem = {
  id: 'image',
  kind: 'image',
  filename: 'Current.png',
  originalFilename: 'Current.png',
  source: { kind: 'screenshot' },
  createdAt: 1,
  updatedAt: 2,
  size: 100,
  mimeType: 'image/png',
  width: 640,
  height: 480,
  duration: null,
  sourceUrl: null,
  sourceTitle: null,
  sourceFavicon: null,
  tags: ['guide'],
  workspaceRevision: 2,
  hasThumbnail: true,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.list.mockResolvedValue([item]);
  io.views.mockResolvedValue([]);
  io.presentation.mockResolvedValue({
    presentationRevision: 2,
    thumbnailBlob: new Blob(['thumb']),
    previewBlob: new Blob(['current']),
  });
  let serial = 0;
  io.create.mockImplementation(() => `blob:${++serial}`);
  vi.stubGlobal('URL', { createObjectURL: io.create, revokeObjectURL: io.revoke });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function render(disabled = false, selectedIds: string[] = []) {
  await act(async () =>
    root.render(
      <GuideLibraryBrowser
        t={createTranslator('en')}
        disabled={disabled}
        selectedIds={selectedIds}
        onChoose={io.choose}
        onDragStart={io.drag}
      />
    )
  );
}
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(
    (entry) =>
      entry.textContent === label ||
      entry.getAttribute('aria-label') === label ||
      entry.title === label
  );
  if (!button) throw new Error(`Missing ${label}`);
  await act(async () => button.click());
}
it('suspends categories while navigating a mixed folder and preserves image order on return', async () => {
  io.list.mockResolvedValue([
    item,
    { ...item, id: 'movie', kind: 'video', mimeType: 'video/webm', filename: 'Source.webm' },
    { ...item, id: 'hidden', filename: 'Private.png', savedIndependently: false },
  ]);
  vi.stubGlobal('sniptaleConnectedGallery', {
    read: vi.fn().mockResolvedValue({
      enabled: true,
      snapshot: {
        ...emptyFolderSnapshot(),
        folders: [{ tree: 'files', id: 'course', name: 'Course', parentId: null, revision: '1' }],
        placements: ['image', 'movie', 'hidden'].map((id) => ({
          item: { kind: 'media', id },
          folderId: 'course',
          revision: '2',
        })),
      },
    }),
  });
  await render(false, ['another', 'image']);
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(0);
  expect(io.create).not.toHaveBeenCalled();
  await click('Course');
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(2);
  expect(host.textContent).toContain('Source.webm');
  expect(host.textContent).not.toContain('Private');
  await click('Current.png');
  await click('Back to materials');
  expect(host.querySelector('.guide-library-card-select')?.textContent).toBe('2');
  expect(io.choose).not.toHaveBeenCalled();
});

it('loads images immediately and displays current revision previews with URL cleanup', async () => {
  await render();
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(1);
  await click('Current.png');
  expect(io.choose).not.toHaveBeenCalled();
  await click('Select item: Current.png');
  expect(io.choose).toHaveBeenCalledWith('image', 'Current.png', 'image');
  expect(host.querySelector('.guide-library-preview img')?.getAttribute('src')).toBe('blob:2');
  expect(io.create.mock.calls[1]?.[0]).toEqual(new Blob(['current']));
  act(() => root.render(null));
  expect(io.revoke.mock.calls.map((entry) => entry[0])).toEqual(
    expect.arrayContaining(['blob:1', 'blob:2'])
  );
});
it('does not substitute an original or stale preview and allows retry', async () => {
  io.presentation.mockResolvedValue({
    presentationRevision: 1,
    thumbnailBlob: new Blob(['old']),
    previewBlob: new Blob(['old']),
  });
  await render();
  await click('Current.png');
  expect(host.querySelector('.guide-library-preview [role="alert"]')).not.toBeNull();
  expect(io.create).not.toHaveBeenCalled();
  io.list.mockResolvedValue([{ ...item }]);
  io.presentation.mockResolvedValue({
    presentationRevision: 2,
    thumbnailBlob: new Blob(['new']),
    previewBlob: new Blob(['new']),
  });
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(host.querySelector('.guide-library-preview img')).not.toBeNull();
});
it('rejects late presentation results after unmount', async () => {
  let finish: ((value: unknown) => void) | undefined;
  io.presentation.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await render();
  act(() => root.render(null));
  await act(async () => finish?.({ presentationRevision: 2, thumbnailBlob: new Blob(['late']) }));
  expect(io.create).not.toHaveBeenCalled();
});
it('retries metadata failures and applies saved library filters', async () => {
  io.list.mockRejectedValueOnce(new Error('unavailable'));
  io.views.mockResolvedValue([
    {
      id: 'saved',
      name: 'Tagged guide',
      folderFilter: 'screenshot',
      createdAt: 1,
      updatedAt: 1,
      filters: {
        activeTags: ['guide'],
        scope: 'all',
        facetFilters: {
          created: [],
          updated: [],
          format: [],
          size: [],
          resolution: [],
          duration: [],
          source: [],
        },
      },
    },
  ]);
  await render();
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  expect(host.querySelector('[aria-label="Refresh library"]')).toBeNull();
  io.list.mockResolvedValue([item, { ...item, id: 'other', filename: 'Other.png', tags: [] }]);
  await click('Retry loading');
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(2);
  await click('Tagged guide');
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(1);
  await click('Images');
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(2);
  await click('Video');
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(0);
});

it('exports only the library identity for native dragging and rejects disabled drags', async () => {
  await render();
  const card = host.querySelector('.guide-library-card')!;
  const setData = vi.fn();
  const event = new Event('dragstart', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { setData, effectAllowed: 'none' } });
  act(() => card.dispatchEvent(event));
  expect(setData).toHaveBeenCalledWith(
    'application/x-sniptale-library-image',
    JSON.stringify({ mediaId: 'image' })
  );
  expect(io.drag).toHaveBeenCalledTimes(1);
  expect(io.choose).not.toHaveBeenCalled();
  await render(true);
  const disabledEvent = new Event('dragstart', { bubbles: true, cancelable: true });
  Object.defineProperty(disabledEvent, 'dataTransfer', {
    value: { setData, effectAllowed: 'none' },
  });
  act(() => card.dispatchEvent(disabledEvent));
  expect(disabledEvent.defaultPrevented).toBe(true);
  expect(io.drag).toHaveBeenCalledTimes(1);
});
it('video mode shows only videos, reuses thumbnail owner and cannot emit image drag payloads', async () => {
  io.list.mockResolvedValue([
    item,
    {
      ...item,
      id: 'video',
      kind: 'recording',
      filename: 'Source.webm',
      mimeType: 'video/webm',
      source: { kind: 'recording', recordingId: 'recording' },
    },
  ]);
  io.thumbnail.mockResolvedValue({ blob: new Blob(['thumbnail']) });
  await act(async () =>
    root.render(
      <GuideLibraryBrowser
        t={createTranslator('en')}
        disabled={false}
        selectedIds={[]}
        onChoose={io.choose}
        onDragStart={io.drag}
        previewContent={<p>Source player</p>}
      />
    )
  );
  io.presentation.mockClear();
  await click('Video');
  const card = host.querySelector<HTMLButtonElement>('.guide-library-card')!;
  expect(card.textContent).toContain('Source.webm');
  expect(host.querySelectorAll('.guide-library-card')).toHaveLength(1);
  expect(card.draggable).toBe(false);
  const event = new Event('dragstart', { bubbles: true, cancelable: true });
  card.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(io.drag).not.toHaveBeenCalled();
  expect(io.presentation).not.toHaveBeenCalled();
  await act(async () => card.click());
  expect(io.choose).toHaveBeenCalledWith('video', 'Source.webm', 'video');
});

it('shows selection order independently of preview and locks selection while disabled', async () => {
  await render(false, ['another', 'image']);
  const select = host.querySelector<HTMLButtonElement>('.guide-library-card-select')!;
  expect(select.textContent).toBe('2');
  expect(select.getAttribute('aria-pressed')).toBe('true');
  await click('Current.png');
  expect(io.choose).not.toHaveBeenCalled();
  expect(select.textContent).toBe('2');
  await render(true, ['another', 'image']);
  await act(async () => select.click());
  expect(io.choose).not.toHaveBeenCalled();
});

it('keeps a native drag source mounted while focus refreshes library metadata', async () => {
  await render();
  const card = host.querySelector('.guide-library-card');
  let finish: (items: MediaLibraryItem[]) => void = () => undefined;
  io.list.mockImplementationOnce(
    () =>
      new Promise<MediaLibraryItem[]>((resolve) => {
        finish = resolve;
      })
  );
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(host.querySelector('.guide-library-card')).toBe(card);
  await act(async () => finish([{ ...item }]));
  expect(host.querySelector('.guide-library-card')).toBe(card);
});

it('applies a nonempty format preset to filenames and extensionless MIME metadata', async () => {
  io.list.mockResolvedValue([
    { ...item, id: 'file', filename: 'File.png' },
    { ...item, id: 'fallback', filename: 'Extensionless' },
    { ...item, id: 'jpeg', filename: 'Other.jpg', mimeType: 'image/jpeg' },
  ]);
  io.views.mockResolvedValue([
    {
      id: 'format-view',
      name: 'PNG files',
      folderFilter: 'all',
      createdAt: 1,
      updatedAt: 1,
      filters: {
        activeTags: [],
        scope: 'all',
        facetFilters: {
          created: [],
          updated: [],
          format: ['png'],
          size: [],
          resolution: [],
          duration: [],
          source: [],
        },
      },
    },
  ]);
  await render();
  await click('PNG files');
  const cards = Array.from(host.querySelectorAll('.guide-library-card')).map(
    (card) => card.textContent
  );
  expect(cards.join(' ')).toContain('File.png');
  expect(cards.join(' ')).toContain('Extensionless');
  expect(cards.join(' ')).not.toContain('Other.jpg');
});

it('keeps the catalog in place independently of ordered insertion and releases a filtered preview URL', async () => {
  await render(false, ['image']);
  expect(host.querySelector('.guide-library-preview')).toBeNull();
  await click('Current.png');
  const previewUrl = host.querySelector('.guide-library-preview img')?.getAttribute('src');
  expect(host.querySelector('.guide-library-card')).not.toBeNull();
  expect(host.querySelector('.guide-library-preview img')?.getAttribute('src')).toBe(previewUrl);
  expect(io.choose).not.toHaveBeenCalled();
  expect(host.querySelector('.guide-library-card-select')?.textContent).toBe('1');
  await click('Video');
  expect(host.querySelector('.guide-library-preview')).toBeNull();
  expect(io.revoke).toHaveBeenCalledWith(previewUrl);
  expect(
    host.querySelector('[data-ui="library-materials-list"]')?.getAttribute('data-layout')
  ).toBe('grid');
});

it.each(['image', 'video'] as const)(
  'returns from %s preview without clearing selected order or category',
  async (kind) => {
    io.list.mockResolvedValue([
      item,
      { ...item, id: 'clip', kind: 'video', mimeType: 'video/mp4', filename: 'Clip.mp4' },
    ]);
    await render(false, ['image']);
    await click('All materials');
    const name = kind === 'image' ? 'Current.png' : 'Clip.mp4';
    for (let cycle = 0; cycle < 2; cycle++) {
      await click(name);
      expect(host.querySelector('.guide-library-preview')).not.toBeNull();
      expect(host.querySelectorAll('.guide-library-card')).toHaveLength(2);
      if (cycle === 0)
        await act(async () => {
          document.activeElement?.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
          );
        });
      else await click('Back to materials');
      expect(host.querySelector('.guide-library-preview')).toBeNull();
      expect(host.querySelector('[data-layout="grid"]')).not.toBeNull();
      expect(host.querySelector('.guide-library-card-select')?.textContent).toBe('1');
      expect(host.querySelectorAll('.guide-library-card')).toHaveLength(2);
      expect(document.activeElement?.textContent).toContain(name);
    }
  }
);
