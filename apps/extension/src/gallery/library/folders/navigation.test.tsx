// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  emptyFolderSnapshot,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import { translate } from '../../../platform/i18n';
import {
  loadGalleryCatalogFixture,
  prepareGalleryTranslations,
} from '../../test-support/translations.test-support';
import { useGalleryFolders, type GalleryFolders } from '../../state/useGalleryFolders';
import { createMediaItem } from '../test-support/items';
import {
  FolderCardLocation,
  GalleryFolderContext,
  GalleryFolderTree,
  GalleryFolderLevel,
  MoveCard,
} from './navigation';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadGalleryCatalogFixture>[0]) =>
    loadGalleryCatalogFixture(locale),
}));
beforeAll(() => prepareGalleryTranslations('en'));
const io = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock('./connection', () => ({
  readGalleryFolders: io.read,
  saveGalleryFolderMode: vi.fn(),
  writeGalleryFolders: io.write,
}));
vi.mock('../../../features/media-hub/events', () => ({
  subscribeToMediaHubEvents: () => () => {},
}));
const snapshot: FolderSnapshot = {
  ...emptyFolderSnapshot(),
  folders: [
    { tree: 'files', id: 'a', name: 'Photos', parentId: null, revision: '1' },
    { tree: 'files', id: 'b', name: 'Summer', parentId: 'a', revision: '2' },
    { tree: 'projects', id: 'p', name: 'Summer tour', parentId: null, revision: '3' },
  ],
  placements: [{ item: { kind: 'media', id: 'a1' }, folderId: 'b', revision: '4' }],
};
let root: Root;
let host: HTMLDivElement;
let folders: GalleryFolders;
const media = createMediaItem({ id: 'a1' });
const backup = vi.fn();

function Gallery({ query = '' }: { query?: string }) {
  folders = useGalleryFolders();
  return (
    <GalleryFolderContext.Provider
      value={{
        folders,
        allItems: [media],
        query,
        open: folders.open,
        busy: false,
        backup,
      }}
    >
      <GalleryFolderTree compact={false} expand={vi.fn()} />
      <GalleryFolderLevel count={0} />
      <FolderCardLocation item={media} list />
      <MoveCard item={media} />
    </GalleryFolderContext.Provider>
  );
}

function button(selector: string) {
  const target = host.querySelector<HTMLButtonElement>(selector);
  if (!target) throw Error(selector);
  return target;
}
beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.read.mockResolvedValue({ snapshot, enabled: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Gallery />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('expands without opening, opens the named level and navigates to its parent without writes', () => {
  const row = 'nav button[title="Photos"]';
  expect(host.querySelector('nav button[title="Summer"]')).toBeNull();
  act(() => (button(row).previousElementSibling as HTMLButtonElement).click());
  expect(folders.folderId).toBeNull();
  act(() => button('nav button[title="Summer"]').click());
  expect(folders.folderId).toBe('b');
  act(() => button('button[aria-label="' + translate('gallery.folders.up') + '"]').click());
  expect(folders.folderId).toBe('a');
  expect(button(row).getAttribute('aria-current')).toBe('location');
  act(() => button('nav button[title="Summer tour"]').click());
  expect(folders.tree).toBe('projects');
  expect(io.write).not.toHaveBeenCalled();
});

it('searches nested folders here or everywhere and opens the file location from a result', () => {
  act(() => root.render(<Gallery query="summer" />));
  const results = '[role="group"][aria-label="' + translate('gallery.folders.matches') + '"]';
  expect(host.querySelector(results)?.textContent).toContain('Photos › Summer');
  expect(host.querySelector(results)?.textContent).not.toContain('Summer tour');
  const more = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent === translate('gallery.folders.searchAll')
  );
  act(() => more!.click());
  expect(host.querySelector(results)?.textContent).toContain('Summer tour');
  act(() => button('button[aria-label^="' + translate('gallery.folders.open') + ' ·"]').click());
  expect(folders.folderId).toBe('b');
  expect(io.write).not.toHaveBeenCalled();
});

it('provides branch actions for empty folders and a move action for a card', () => {
  const trigger = button(
    'nav button[title="Summer tour"]'
  ).parentElement!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
  act(() => trigger.click());
  const menu = host.querySelector('[role="menu"]');
  const copy = [...menu!.querySelectorAll('button')].find(
    (entry) => entry.textContent === translate('gallery.folders.backup')
  );
  act(() => copy!.click());
  expect(backup).toHaveBeenCalledExactlyOnceWith([], snapshot.folders[2]);
  expect(document.activeElement).toBe(trigger);
  act(() => button('button[title="' + translate('gallery.folders.move') + '"]').click());
  expect(folders.dialog).toEqual({ kind: 'place', items: [media] });
});
