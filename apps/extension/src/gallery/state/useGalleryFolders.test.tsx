// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  emptyFolderSnapshot,
  type FolderCommand,
  type FolderSnapshot,
} from '../../features/media-hub/folders/model';
import { useGalleryFolders, type GalleryFolders } from './useGalleryFolders';

const io = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), write: vi.fn() }));
vi.mock('../library/folders/connection', () => ({
  readGalleryFolders: io.read,
  saveGalleryFolderMode: io.save,
  writeGalleryFolders: io.write,
}));
vi.mock('../../features/media-hub/events', () => ({ subscribeToMediaHubEvents: () => () => {} }));

function snapshot(revision: string): FolderSnapshot {
  return {
    ...emptyFolderSnapshot(),
    revision,
    folders: [
      { tree: 'files', id: 'a', name: 'Group', parentId: null, revision: '1' },
      { tree: 'files', id: 'b', name: 'Child', parentId: 'a', revision: '2' },
    ],
  };
}
const command: FolderCommand = {
  commandId: 'once',
  type: 'rename',
  id: 'a',
  name: 'Renamed',
  expectedRevision: 'old',
};
let folders: GalleryFolders;
let root: Root;
function Probe() {
  folders = useGalleryFolders();
  return <output>{folders.snapshot?.revision}</output>;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.read.mockReset().mockResolvedValue({ snapshot: snapshot('old'), enabled: true });
  io.save.mockReset().mockResolvedValue(undefined);
  io.write.mockReset().mockResolvedValue(snapshot('saved'));
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

it('ignores an older read after a folder command', async () => {
  await act(async () => root.render(<Probe />));
  const pending = Promise.withResolvers<{ snapshot: FolderSnapshot; enabled: boolean }>();
  io.read.mockReturnValueOnce(pending.promise);
  const old = folders.refresh();
  await act(async () => {
    await folders.apply(command);
  });
  await act(async () => {
    pending.resolve({ snapshot: snapshot('stale'), enabled: false });
    await old;
  });
  expect(folders.snapshot?.revision).toBe('saved');
  expect(folders.active).toBe(true);
});

it('keeps the previous snapshot and retries a refused command with its identity', async () => {
  await act(async () => root.render(<Probe />));
  io.read.mockRejectedValueOnce(Error('unavailable'));
  io.write.mockRejectedValueOnce(Error('busy'));
  await act(async () => {
    await folders.refresh();
  });
  expect(folders.readFailed).toBe(true);
  await expect(folders.apply(command)).rejects.toThrow('busy');
  expect(folders.snapshot?.revision).toBe('old');
  await act(async () => {
    await folders.apply(command);
  });
  expect(io.write.mock.calls).toEqual([
    [command, []],
    [command, []],
  ]);
  expect(folders.snapshot?.revision).toBe('saved');
  expect(folders.readFailed).toBe(false);
});

it('recovers the closest parent after another window removes the current level', async () => {
  await act(async () => root.render(<Probe />));
  act(() => folders.open('files', 'b'));
  act(() => folders.offerImport(['saved']));
  expect(folders.dialog).toEqual({ kind: 'import', ids: ['saved'], folderId: 'b' });
  const changed = snapshot('current');
  changed.folders.pop();
  io.read.mockResolvedValueOnce({ snapshot: changed, enabled: true });
  await act(async () => {
    await folders.refresh();
  });
  expect(folders.folderId).toBe('a');
  act(() => folders.open('projects', null));
  act(() => folders.setDialog(null));
  act(() => folders.offerImport(['from-projects']));
  expect(folders.dialog).toBeNull();
  expect(io.write).not.toHaveBeenCalled();
});

it.each(['folder=audio', 'mediaId=recording%3Ax', 'recordingId=x', 'scope=temporary'])(
  'gives an explicit Gallery link priority over the saved mode for %s',
  async (query) => {
    window.history.replaceState(null, '', '/?' + query);
    await act(async () => root.render(<Probe />));
    expect(folders.active).toBe(false);
    expect(io.save).not.toHaveBeenCalled();
    await act(async () => folders.setMode(true));
    act(() => folders.open('files', 'a'));
    expect(io.save.mock.calls).toEqual([[true]]);
  }
);
