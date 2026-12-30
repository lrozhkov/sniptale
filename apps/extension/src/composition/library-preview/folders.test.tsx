// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';
import { useFolderNavigation, type FolderNavigation } from '../../ui/library-folders';
import { usePickerFolders } from './folders';

const io = vi.hoisted(() => ({ read: vi.fn(), mode: vi.fn(), save: vi.fn() }));
vi.mock('../persistence/library-folders/commands', () => ({
  readLibraryFolders: io.read,
  readFolderMode: io.mode,
  saveFolderMode: io.save,
}));
const folder = { id: 'one', name: 'Course', parentId: null, tree: 'files' as const, revision: '1' };
const initial = {
  ...emptyFolderSnapshot(),
  folders: [folder, { ...folder, id: 'two', name: 'Slides', parentId: 'one' }],
};
let nav: FolderNavigation;
function Harness() {
  nav = useFolderNavigation(usePickerFolders('image-layer'), [], '', () => {});
  return null;
}
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
it('ignores superseded reads and restores the nearest ancestor', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('indexedDB', {});
  io.mode.mockResolvedValue(true);
  io.read.mockResolvedValue(initial);
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness />));
  await act(async () => vi.dynamicImportSettled());
  await act(async () => nav.open('two'));
  expect(nav.id).toBe('two');
  const stale = Promise.withResolvers<typeof initial>();
  io.read
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce({ ...initial, folders: [folder] });
  const refresh = () => window.dispatchEvent(new Event('sniptale-library-changed'));
  await act(async () => {
    refresh();
  });
  await act(async () => {
    refresh();
  });
  expect(nav.id).toBe('one');
  await act(async () => stale.resolve(initial));
  expect(nav.id).toBe('one');
  io.read.mockResolvedValueOnce(initial);
  await act(async () => {
    refresh();
  });
  expect(nav.id).toBe('one');
  io.read.mockRejectedValueOnce(Error('read'));
  await act(async () => {
    refresh();
  });
  expect(nav.source?.failed).toBe(true);
  expect(nav.id).toBe('one');
  expect(io.save).not.toHaveBeenCalled();
  io.mode.mockResolvedValue(false);
  await act(async () => nav.source?.change(false));
  expect(io.save).toHaveBeenCalledExactlyOnceWith('image-layer', false);
  expect(nav.enabled).toBe(false);
  act(() => root.unmount());
});
