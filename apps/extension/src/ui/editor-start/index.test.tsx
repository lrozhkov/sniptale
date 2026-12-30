// @vitest-environment jsdom

import { act } from 'react';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { emptyFolderSnapshot } from '../../features/media-hub/folders/model';
import {
  EditorStart,
  useEditorStartItems,
  sortEditorStartItems,
  type EditorStartItem,
} from './index';

const labels = {
  title: 'Editor',
  description: 'Choose a project',
  createLabel: 'Create',
  openLabel: 'Open',
  recentLabel: 'Recent',
  emptyLabel: 'Nothing here',
  loadingLabel: 'Loading',
  errorLabel: 'Unavailable',
  retryLabel: 'Retry',
  searchLabel: 'Search projects',
  unavailableLabel: 'Unsupported',
  icon: <span>icon</span>,
};
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render(items: EditorStartItem[], status: 'loading' | 'ready' | 'error' = 'ready') {
  const onSelect = vi.fn();
  const onCreate = vi.fn();
  const onOpen = vi.fn();
  const onRetry = vi.fn();
  act(() =>
    root.render(
      <EditorStart
        {...labels}
        items={items}
        status={status}
        browseOnOpen
        onSelect={onSelect}
        onCreate={onCreate}
        onOpen={onOpen}
        onRetry={onRetry}
      />
    )
  );
  return { onSelect, onCreate, onOpen, onRetry };
}

it('shows six recent cards, then searches all compatible projects with native buttons', () => {
  const items = Array.from({ length: 8 }, (_, index) => ({
    id: String(index),
    title: `Project ${index}`,
    detail: 'Saved',
  }));
  const actions = render(items);
  expect(container.querySelectorAll('section button')).toHaveLength(6);
  act(() => container.querySelector<HTMLButtonElement>('button:nth-of-type(2)')?.click());
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Search projects"]');
  expect(input).not.toBeNull();
  act(() => {
    if (input) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'Project 7');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  expect(container.querySelectorAll('section button')).toHaveLength(1);
  act(() => container.querySelector<HTMLButtonElement>('section button')?.click());
  expect(actions.onSelect).toHaveBeenCalledWith('7');
});

it('keeps Create and Open available when the recent list fails', () => {
  const actions = render([], 'error');
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Unavailable');
  act(() => container.querySelector<HTMLButtonElement>('button')?.click());
  expect(actions.onCreate).toHaveBeenCalledOnce();
  act(() => container.querySelector<HTMLButtonElement>('[role="alert"] button')?.click());
  expect(actions.onRetry).toHaveBeenCalledOnce();
});
it('opens a project folder independently of its source media and preserves the exact choice', () => {
  const project = { kind: 'image-project' as const, id: 'p' };
  const onSelect = vi.fn();
  act(() =>
    root.render(
      <EditorStart
        {...labels}
        items={[
          { id: 'm', title: 'Original', detail: '' },
          { id: 'p', title: 'Artwork', detail: '', folderItem: project },
        ]}
        status="ready"
        folders={{
          enabled: true,
          failed: false,
          change: vi.fn(),
          retry: vi.fn(),
          snapshot: {
            ...emptyFolderSnapshot(),
            folders: [{ id: 'f', tree: 'projects', name: 'Print', parentId: null, revision: '1' }],
            placements: [{ folderId: 'f', item: project, revision: '1' }],
          },
        }}
        onSelect={onSelect}
        onOpen={vi.fn()}
        onCreate={vi.fn()}
        onRetry={vi.fn()}
      />
    )
  );
  expect(container.textContent).toContain('Original');
  const folder = [...container.querySelectorAll<HTMLButtonElement>('nav button')].find(
    (item) => item.textContent === 'Print'
  );
  act(() => folder?.click());
  expect(container.textContent).not.toContain('Original');
  expect(onSelect).not.toHaveBeenCalled();
  act(() =>
    container.querySelector<HTMLButtonElement>('[data-ui="editor.start.project"]')!.click()
  );
  expect(onSelect).toHaveBeenCalledWith('p');
});

it('sorts equal timestamps by stable id without mutating the source', () => {
  const source = [
    { id: 'b', title: 'B', detail: '', updatedAt: 5 },
    { id: 'a', title: 'A', detail: '', updatedAt: 5 },
    { id: 'c', title: 'C', detail: '', updatedAt: 7 },
  ];
  expect(sortEditorStartItems(source).map((item) => item.id)).toEqual(['c', 'a', 'b']);
  expect(source[0]?.id).toBe('b');
});

it('retains full project names and blocks unavailable cards and pending actions', () => {
  const name = 'A detailed project name that remains available beyond its two visual lines';
  const actions = render([{ id: 'missing', title: name, detail: '', unavailable: true }]);
  const card = container.querySelector<HTMLButtonElement>('[data-ui="editor.start.project"]');
  expect(card?.title).toBe(name);
  expect(card?.disabled).toBe(true);
  act(() => card?.click());
  expect(actions.onSelect).not.toHaveBeenCalled();
  act(() =>
    root.render(
      <EditorStart
        {...labels}
        items={[]}
        status="ready"
        pending
        onCreate={actions.onCreate}
        onOpen={actions.onOpen}
        onSelect={actions.onSelect}
        onRetry={actions.onRetry}
      />
    )
  );
  for (const button of container.querySelectorAll<HTMLButtonElement>('button')) {
    expect(button.disabled).toBe(true);
    act(() => button.click());
  }
  expect(actions.onCreate).not.toHaveBeenCalled();
  expect(actions.onOpen).not.toHaveBeenCalled();
});

it('loads a project preview after browsing beyond the six recent cards', async () => {
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:seventh'), revokeObjectURL: vi.fn() });
  const list = vi.fn(async () =>
    Array.from({ length: 7 }, (_, index) => ({
      id: String(index),
      title: `Project ${index}`,
      detail: '',
      updatedAt: 7 - index,
      thumbnailId: String(index),
    }))
  );
  const thumbnail = vi.fn(async () => new Blob(['preview']));
  function Projects() {
    const state = useEditorStartItems(list, thumbnail);
    return (
      <EditorStart
        {...labels}
        {...state}
        browseOnOpen
        onCreate={vi.fn()}
        onOpen={vi.fn()}
        onSelect={vi.fn()}
        onRetry={vi.fn()}
      />
    );
  }
  await act(async () => root.render(<Projects />));
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button:nth-of-type(2)')?.click()
  );
  const cards = container.querySelectorAll('[data-ui="editor.start.project"]');
  expect(cards).toHaveLength(7);
  expect(cards[6]?.querySelector('img')).not.toBeNull();
});

it('clears a migrated search through its native input and retains matching project navigation', () => {
  const onSelect = vi.fn();
  act(() =>
    root.render(
      <CommandPressScope.Provider value={true}>
        <EditorStart
          {...labels}
          items={[{ id: 'one', title: 'One', detail: '' }]}
          status="ready"
          browseOnOpen
          onSelect={onSelect}
          onCreate={vi.fn()}
          onOpen={vi.fn()}
          onRetry={vi.fn()}
        />
      </CommandPressScope.Provider>
    )
  );
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[data-ui="editor.start.actions"] button:nth-of-type(2)')
      ?.click()
  );
  const input = container.querySelector<HTMLInputElement>('input')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
      input,
      'Missing'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.querySelector('[data-ui="editor.start.project"]')).toBeNull();
  act(() => container.querySelector<HTMLButtonElement>('.sniptale-field-clear')?.click());
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('.sniptale-field-clear')).toBeNull();
  const project = container.querySelector<HTMLButtonElement>('[data-ui="editor.start.project"]')!;
  expect(project.hasAttribute('data-command-press')).toBe(true);
  act(() => project.click());
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('one');
});

it('keeps pending editor starts outside the compact press and clear contract', () => {
  render([{ id: 'one', title: 'One', detail: '' }]);
  expect(
    container.querySelector('[data-ui="editor.start.project"]')?.hasAttribute('data-command-press')
  ).toBe(false);
  expect(container.querySelector('.sniptale-field-clear')).toBeNull();
});

it('keeps unavailable and pending projects inert in the migrated start surface', () => {
  const onSelect = vi.fn();
  const onCreate = vi.fn();
  act(() =>
    root.render(
      <CommandPressScope value={true}>
        <EditorStart
          {...labels}
          items={[{ id: 'one', title: 'One', detail: '', unavailable: true }]}
          status="ready"
          pending
          onSelect={onSelect}
          onCreate={onCreate}
          onOpen={vi.fn()}
          onRetry={vi.fn()}
        />
      </CommandPressScope>
    )
  );
  const project = container.querySelector<HTMLButtonElement>('[data-ui="editor.start.project"]')!;
  const create = container.querySelector<HTMLButtonElement>(
    '[data-ui="editor.start.actions"] button'
  )!;
  act(() => {
    project.click();
    create.click();
  });
  expect(project.disabled).toBe(true);
  expect(create.disabled).toBe(true);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onCreate).not.toHaveBeenCalled();
});

it('places optional host actions after the two editor commands', () => {
  const settings = vi.fn();
  act(() =>
    root.render(
      <EditorStart
        {...labels}
        items={[]}
        status="ready"
        onOpen={vi.fn()}
        onCreate={vi.fn()}
        onSelect={vi.fn()}
        onRetry={vi.fn()}
        extraActions={<button onClick={settings}>Settings</button>}
      />
    )
  );
  const buttons = container.querySelectorAll<HTMLButtonElement>(
    '[data-ui="editor.start.actions"] button'
  );
  expect([...buttons].map((button) => button.textContent)).toEqual(['Create', 'Open', 'Settings']);
  act(() => buttons[2]?.click());
  expect(settings).toHaveBeenCalledOnce();
});
