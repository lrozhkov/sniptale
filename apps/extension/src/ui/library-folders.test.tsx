// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyFolderSnapshot } from '../features/media-hub/folders/model';
import {
  PickerDirectories,
  PickerFolderBar,
  PickerResultPath,
  useFolderNavigation,
  type FolderNavigation,
} from './library-folders';

vi.mock('../platform/i18n', () => ({ translate: (key: string) => key }));
const folder = {
  id: 'course',
  tree: 'files' as const,
  name: 'Course',
  parentId: null,
  revision: '1',
};
const snapshot = {
  ...emptyFolderSnapshot(),
  folders: [
    folder,
    { ...folder, name: 'Long slide title', id: 'slides', parentId: 'course' },
    { ...folder, name: 'Unavailable branch', id: 'private' },
  ],
  placements: [
    { item: { kind: 'media' as const, id: 'nested' }, revision: '1', folderId: 'slides' },
    { item: { kind: 'media' as const, id: 'ineligible' }, revision: '1', folderId: 'private' },
  ],
};
const items = [{ id: 'nested' }, { id: 'root' }];
let navigation: FolderNavigation;
function Picker() {
  const [enabled, change] = useState(false);
  const [query, setQuery] = useState('');
  navigation = useFolderNavigation(
    { enabled, change, snapshot, failed: false, retry: vi.fn() },
    items,
    query,
    () => setQuery('')
  );
  const results = items.filter((item) => navigation.accepts(item) && item.id.includes(query));
  return (
    <>
      <PickerFolderBar navigation={navigation} />
      <button onClick={() => setQuery('root')}>Find root</button>
      <button onClick={() => setQuery('')}>Clear</button>
      <PickerDirectories navigation={navigation} empty={!results.length} />
      {results.map((item) => (
        <div key={item.id} data-result={item.id}>
          <PickerResultPath navigation={navigation} item={item} />
        </div>
      ))}
    </>
  );
}
let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Picker />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function click(text: string) {
  const button = [...host.querySelectorAll('button')].find((item) => item.textContent === text);
  if (!button) throw Error(text);
  act(() => button.click());
}
it('scopes search to eligible descendants and restores the current level after clearing', () => {
  click('shared.libraryPicker.folders');
  expect(host.textContent).not.toContain('Unavailable branch');
  click('Course');
  expect(host.querySelectorAll('[data-result]')).toHaveLength(0);
  click('Find root');
  click('shared.libraryPicker.searchAll');
  expect(host.querySelector('[data-result="root"] button')?.textContent).toContain(
    'shared.libraryPicker.files'
  );
  click('Clear');
  expect(navigation.id).toBe('course');
  click('Long slide title');
  expect(host.querySelector('[data-result="nested"]')).toBeTruthy();
  click('shared.libraryPicker.all');
  expect(host.querySelectorAll('[data-result]')).toHaveLength(2);
  click('shared.libraryPicker.folders');
  expect(navigation.id).toBe('slides');
  act(() =>
    host.querySelector<HTMLButtonElement>('[aria-label="shared.libraryPicker.up"]')?.click()
  );
  expect(navigation.id).toBe('course');
});
