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
import { useGalleryFolders, type GalleryFolderDialog } from '../../state/useGalleryFolders';
import { createMediaItem, createScenarioItem } from '../test-support/items';
import { GalleryFolderModal } from './dialog';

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
let root: Root;
let host: HTMLDivElement;
const item = createMediaItem({ id: 'a1' });
const other = createMediaItem({ id: 'a2' });
const project = createScenarioItem({ entityId: 'p1' });
const placed = vi.fn();
const download = vi.fn();
let snapshot: FolderSnapshot;

function Probe({ dialog }: { dialog: GalleryFolderDialog }) {
  const folders = useGalleryFolders();
  if (!folders.snapshot) return null;
  return (
    <GalleryFolderModal
      folders={folders}
      dialog={dialog}
      allItems={[item, other, project]}
      visible={[item]}
      placed={placed}
      download={download}
      refresh={vi.fn()}
    />
  );
}
async function render(dialog: GalleryFolderDialog) {
  await act(async () => root.render(<Probe dialog={dialog} />));
}
function button(selector: string) {
  const target = host.querySelector<HTMLButtonElement>(selector);
  if (!target) throw Error(selector);
  return target;
}
const submit = () => button('button[type="submit"]');
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  snapshot = {
    ...emptyFolderSnapshot(),
    revision: 'start',
    folders: [
      { tree: 'files', id: 'a', name: 'Photos', parentId: null, revision: '1' },
      { tree: 'files', id: 'b', name: 'Summer', parentId: 'a', revision: '2' },
      { tree: 'projects', id: 'p', name: 'Guide', parentId: null, revision: '3' },
    ],
  };
  io.read.mockResolvedValue({ snapshot, enabled: true });
  io.write.mockResolvedValue({ ...snapshot, revision: 'saved' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('moves one chosen tree with hidden members and keeps the same command after refusal', async () => {
  await render({ kind: 'place', items: [item, project, other] });
  expect(host.textContent).toContain(translate('gallery.folders.hidden') + ' 1');
  expect(host.textContent).toContain(translate('gallery.folders.projects') + ' (1)');
  act(() => button('[title="Photos"]').click());
  io.write.mockRejectedValueOnce(Error('busy'));
  await act(async () => submit().click());
  expect(placed).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    translate('gallery.folders.failure')
  );
  await act(async () => submit().click());
  const expected = {
    type: 'place',
    expectedRevision: 'start',
    folderId: 'a',
    commandId: expect.any(String),
    items: [
      { kind: 'media', id: 'a1' },
      { kind: 'media', id: 'a2' },
    ],
  };
  expect(io.write.mock.calls[0]).toEqual([expected, [item, other]]);
  expect(io.write.mock.calls[1]).toEqual(io.write.mock.calls[0]);
  expect(placed).toHaveBeenCalledExactlyOnceWith(new Set(['a1', 'a2']));
});

it('stops deletion if a child would collide with a sibling after promotion', async () => {
  snapshot.folders.push({ id: 's', name: 'summer', parentId: null, tree: 'files', revision: '4' });
  await render({ kind: 'delete', folder: snapshot.folders[0]! });
  expect(submit().disabled).toBe(true);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Summer');
  expect(io.write).not.toHaveBeenCalled();
});

it('shows both candidate paths and only commits the explicitly chosen version', async () => {
  const conflict = {
    key: 'conflict',
    tree: 'files' as const,
    item: { kind: 'media' as const, id: 'a1' },
    choices: [
      { version: 'left', folderId: 'a' },
      { version: 'right', folderId: 'b' },
    ],
  };
  snapshot.conflicts.push(conflict);
  await render({ kind: 'resolve', conflict });
  expect(submit().disabled).toBe(true);
  const versions = host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
  expect(versions[1]?.textContent).toContain('Photos › Summer');
  act(() => versions[1]!.click());
  await act(async () => submit().click());
  expect(io.write).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      type: 'resolve',
      key: 'conflict',
      version: 'right',
      folderId: 'b',
    }),
    []
  );
});

it('keeps imported files after placement refusal', async () => {
  await render({ kind: 'import', ids: ['a1'], folderId: 'a' });
  io.write.mockRejectedValueOnce(Error('busy'));
  await act(async () => submit().click());
  expect(placed).not.toHaveBeenCalled();
  await act(async () => submit().click());
  expect(io.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: 'place',
      folderId: 'a',
      items: [{ kind: 'media', id: 'a1' }],
    }),
    [item]
  );
  expect(placed).toHaveBeenCalledExactlyOnceWith(new Set(['a1']));
});

it('selects a relative ZIP for a branch and excludes projects from file downloads', async () => {
  await render({ kind: 'download', folder: snapshot.folders[0]!, items: [item, project] });
  await act(async () => submit().click());
  expect(download).toHaveBeenCalledExactlyOnceWith({
    items: [item],
    snapshot,
    preserve: true,
    relativeTo: 'a',
  });
  expect(io.write).not.toHaveBeenCalled();
});

it('preserves the proposed name and requests a new revision after a concurrent rename', async () => {
  await render({ kind: 'rename', folder: snapshot.folders[0]! });
  const input = host.querySelector<HTMLInputElement>('input')!;
  const setName = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  function change(name: string) {
    act(() => {
      setName.call(input, name);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  change('   ');
  await act(async () => submit().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    translate('gallery.folders.invalidName')
  );
  expect(io.write).not.toHaveBeenCalled();
  change('  Expedition  ');
  io.write.mockRejectedValueOnce(Object.assign(Error('stale'), { code: 'stale' }));
  await act(async () => submit().click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    translate('gallery.folders.changed')
  );
  const first: unknown = io.write.mock.calls[0]?.[0];
  expect(first).toMatchObject({
    type: 'rename',
    id: 'a',
    expectedRevision: 'start',
    name: 'Expedition',
  });
  const changed = {
    ...snapshot,
    revision: 'later',
    folders: snapshot.folders.map((node) =>
      node.id === 'a' ? { ...node, name: 'Maps', revision: 'later' } : node
    ),
  };
  io.read.mockResolvedValueOnce({ snapshot: changed, enabled: true });
  await act(async () => button('[role="alert"] button').click());
  expect(input.value.trim()).toBe('Expedition');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(io.write).toHaveBeenCalledOnce();
  await act(async () => submit().click());
  expect(io.write).toHaveBeenLastCalledWith(
    expect.objectContaining({
      type: 'rename',
      id: 'a',
      expectedRevision: 'later',
      name: 'Expedition',
    }),
    []
  );
});
