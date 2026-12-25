// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../catalog-fixture.test-support';

import { settingsEmptyStateClassName } from '../classes';
import { SettingsCollection } from '.';
import { SettingsCollectionRowIdentity } from './row-identity';
import type { SettingsCollectionItem } from './types';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

it('leaves vertical scrolling to the settings section instead of nesting a list scrollbar', () => {
  act(() =>
    root.render(
      <SettingsCollection ariaLabel="One scroll owner" items={items} onAction={vi.fn()} />
    )
  );
  const list = container.querySelector<HTMLElement>('[data-settings-collection-root]')!;
  expect(list.className).not.toContain('overflow-y-auto');
  expect(list.style.maxHeight).toBe('');
});

const items: readonly SettingsCollectionItem[] = [
  {
    id: 'first',
    title: 'First item',
    meta: 'Metadata',
    enabled: true,
    isBuiltIn: true,
    isDefault: true,
    capabilities: {
      edit: true,
      toggle: true,
      setDefault: true,
      reset: true,
      delete: true,
      reorder: true,
    },
  },
  { id: 'second', title: 'Second item', capabilities: { reorder: true } },
];

function getMenuTrigger(itemId: string): HTMLButtonElement | null {
  return container.querySelector(
    `[data-settings-collection-item="${itemId}"] [aria-label="Действия"][aria-expanded]`
  );
}

it('keeps busy controls visually stable while retaining native mutation locks', () => {
  const onAction = vi.fn();
  act(() =>
    root.render(
      <SettingsCollection
        ariaLabel="Pending"
        items={[{ ...items[0]!, busy: true }]}
        onAction={onAction}
        onMove={vi.fn()}
      />
    )
  );
  const handle = container.querySelector<HTMLButtonElement>('[aria-describedby]')!;
  const toggle = container.querySelector<HTMLButtonElement>('[role=switch]')!;
  const edit = container.querySelector<HTMLButtonElement>('button[title="Редактировать"]')!;
  expect(handle.className).not.toContain('aria-disabled:opacity-55');
  for (const control of [toggle, edit]) {
    expect(control.disabled).toBe(true);
    expect(control.className).toContain('disabled:!opacity-100');
    control.click();
  }
  expect(onAction).not.toHaveBeenCalled();
});

function dispatchPointer(
  target: Element | null,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  options: { clientX?: number; clientY?: number; pointerId?: number } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX: options.clientX ?? 0,
    clientY: options.clientY ?? 0,
  });
  Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 });
  target?.dispatchEvent(event);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('retains full user titles and readable metadata for plain and rich values', () => {
  const title = 'A user preset name with a long description that must remain complete';
  const metadata = 'A complete provider endpoint or preset description';
  const renderIdentity = (item: SettingsCollectionItem) =>
    act(() => root.render(<SettingsCollectionRowIdentity item={item} />));
  renderIdentity({ id: 'identity', title, meta: metadata, capabilities: {} });
  expect(container.querySelector('[title]')?.getAttribute('title')).toBe(title);
  expect(container.textContent).toBe(title + metadata);
  expect(container.querySelectorAll('[title]')[1]?.getAttribute('title')).toBe(metadata);
  renderIdentity({
    id: 'identity',
    title: <span>{title}</span>,
    meta: <span>{metadata}</span>,
    capabilities: {},
  });
  expect(container.textContent).toBe(title + metadata);
  expect(container.querySelector('[title]')).toBeNull();
  renderIdentity({ id: 'identity', title, capabilities: {} });
  expect(container.textContent).toBe(title);
});

describe('SettingsCollection', () => {
  it('renders the fixed row action contract and translates intents without owning state', () => {
    const onAction = vi.fn();
    const onMove = vi.fn();
    act(() =>
      root.render(
        <SettingsCollection ariaLabel="Presets" items={items} onAction={onAction} onMove={onMove} />
      )
    );

    expect(container.querySelector('section')?.getAttribute('aria-label')).toBe('Presets');
    expect(container.textContent).toContain('First item');
    expect(container.textContent).toContain('Metadata');
    expect(container.querySelector('[data-settings-collection-markers]')?.textContent).toContain(
      'Предустановленный'
    );
    expect(container.textContent).toContain('По умолчанию');
    for (const control of container.querySelectorAll<HTMLButtonElement>('button[aria-label]')) {
      if (control.getAttribute('role') === 'switch') {
        expect(control.getAttribute('data-full-state-label')).toBe('Включено');
        expect(control.title).toBe('');
      } else {
        expect(control.title).not.toBe('');
      }
    }
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Редактировать"]')?.click());
    expect(onAction).toHaveBeenCalledWith({ type: 'edit', itemId: 'first' });
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Выключить"]')?.click());
    expect(onAction).toHaveBeenCalledWith({ type: 'toggle', itemId: 'first', nextChecked: false });
  });

  it('supports loading, empty, and error states', () => {
    const renderState = (state: 'loading' | 'error' | 'ready', stateItems = items) =>
      act(() =>
        root.render(
          <SettingsCollection
            ariaLabel="States"
            items={stateItems}
            state={state}
            emptyState="Nothing here"
            errorState="Could not load"
            onAction={vi.fn()}
          />
        )
      );
    renderState('loading');
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    renderState('error');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Could not load');
    renderState('ready', []);
    expect(container.textContent).toContain('Nothing here');
  });

  it('renders the canonical plus icon for add actions', () => {
    const onInvoke = vi.fn();
    act(() =>
      root.render(
        <SettingsCollection
          ariaLabel="Add action"
          items={[]}
          addAction={{ label: 'Добавить', onInvoke }}
          onAction={vi.fn()}
        />
      )
    );

    const addButton = container.querySelector<HTMLButtonElement>('button');
    expect(addButton?.querySelector('.lucide-plus')).not.toBeNull();
    act(() => addButton?.click());
    expect(onInvoke).toHaveBeenCalledOnce();
  });

  it('shows a single secondary action directly without the three-dot trigger', () => {
    const onAction = vi.fn();
    act(() =>
      root.render(
        <SettingsCollection
          ariaLabel="Profiles"
          items={[{ id: 'profile', title: 'Profile', capabilities: { setDefault: true } }]}
          onAction={onAction}
        />
      )
    );

    expect(container.querySelector('[aria-label="Действия"]')).toBeNull();
    const directAction = container.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="set-default"]'
    );
    expect(directAction?.title).toBe('Сделать по умолчанию');
    expect(directAction?.className).not.toContain('opacity-0');
    expect(directAction?.getAttribute('aria-pressed')).toBe('false');
    expect(directAction?.tabIndex).toBe(0);
    act(() => directAction?.click());
    expect(onAction).toHaveBeenCalledWith({ type: 'set-default', itemId: 'profile' });
  });

  it('keeps a sole non-default action persistently visible', () => {
    act(() =>
      root.render(
        <SettingsCollection
          ariaLabel="Profiles"
          items={[{ id: 'profile', title: 'Profile', capabilities: { delete: true } }]}
          onAction={vi.fn()}
        />
      )
    );

    const directAction = container.querySelector<HTMLButtonElement>(
      '[data-collection-direct-action="delete"]'
    );
    expect(directAction).not.toBeNull();
    expect(directAction?.className).not.toContain('opacity-0');
  });

  it('emits keyboard move intents only after the handle is picked up', () => {
    const onMove = vi.fn();
    act(() =>
      root.render(
        <SettingsCollection ariaLabel="Keyboard" items={items} onAction={vi.fn()} onMove={onMove} />
      )
    );
    const handle = container.querySelector<HTMLButtonElement>('[aria-label="Изменить позицию"]');
    act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    act(() =>
      handle?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    );
    expect(onMove).not.toHaveBeenCalled();
    act(() => handle?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    expect(onMove).toHaveBeenCalledWith({
      itemId: 'first',
      groupId: null,
      beforeItemId: null,
      source: 'keyboard',
    });
    expect(container.textContent).toContain('Элемент перемещён');
  });

  it('exposes reorder controls only when the collection accepts move intents', () => {
    act(() =>
      root.render(<SettingsCollection ariaLabel="Static" items={items} onAction={vi.fn()} />)
    );
    expect(container.querySelector('[aria-label="Изменить позицию"]')).toBeNull();
    expect(container.textContent).not.toContain('Переместить вверх');
  });
});

describe('SettingsCollection pending and drag controls', () => {
  it('keeps disabled reasons and busy state in the presentation contract', () => {
    const onAction = vi.fn();
    const onMove = vi.fn();
    act(() =>
      root.render(
        <SettingsCollection
          ariaLabel="Disabled"
          items={[
            {
              ...items[0]!,
              busy: true,
              disabledActions: { toggle: 'Keep one enabled', delete: 'System item' },
            },
            items[1]!,
          ]}
          onAction={onAction}
          onMove={onMove}
        />
      )
    );
    expect(container.querySelector<HTMLButtonElement>('[title="Keep one enabled"]')?.disabled).toBe(
      true
    );
    act(() => getMenuTrigger('first')?.click());
    expect(container.querySelector<HTMLButtonElement>('[title="System item"]')?.disabled).toBe(
      true
    );
    expect(
      container
        .querySelector<HTMLButtonElement>('[aria-label="Изменить позицию"]')
        ?.getAttribute('aria-disabled')
    ).toBe('true');
    const handle = container.querySelector<HTMLButtonElement>('[aria-label="Изменить позицию"]')!;
    act(() => {
      handle.focus();
      for (const key of ['Enter', 'ArrowDown', 'Enter'])
        handle.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        );
    });
    expect(document.activeElement).toBe(handle);
    expect(onMove).not.toHaveBeenCalled();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('keeps the overflow actions in their fixed order', () => {
    act(() =>
      root.render(
        <SettingsCollection ariaLabel="Order" items={items} onAction={vi.fn()} onMove={vi.fn()} />
      )
    );
    act(() => getMenuTrigger('first')?.click());
    const labels = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-settings-collection-item="first"] [role="menuitem"]'
      ),
    ].map((button) => button.textContent);
    expect(labels).toEqual(['Переместить вверх', 'Переместить вниз', 'Сбросить', 'Удалить']);
  });

  it('translates drag placement to the same insertion contract', () => {
    const onMove = vi.fn();
    act(() =>
      root.render(
        <SettingsCollection ariaLabel="Drag" items={items} onAction={vi.fn()} onMove={onMove} />
      )
    );
    const handles = container.querySelectorAll<HTMLElement>('[aria-label="Изменить позицию"]');
    const target = container.querySelector<HTMLElement>('[data-settings-collection-item="second"]');
    if (target) {
      target.getBoundingClientRect = () =>
        ({ top: 0, height: 100 }) as ReturnType<HTMLElement['getBoundingClientRect']>;
    }
    act(() => dispatchPointer(handles[0] ?? null, 'pointerdown'));
    act(() => dispatchPointer(handles[0] ?? null, 'pointermove', { clientY: 90 }));
    expect(
      [...container.querySelectorAll('[data-settings-collection-item]')].map((row) =>
        row.getAttribute('data-settings-collection-item')
      )
    ).toEqual(['second', 'first']);
    expect(onMove).not.toHaveBeenCalled();
    expect(
      container
        .querySelector('[data-settings-collection-dragging="true"]')
        ?.getAttribute('data-settings-collection-item')
    ).toBe('first');
    expect(
      container.querySelector('[data-settings-collection-dragging]')?.getAttribute('style')
    ).toBeNull();
    expect(container.querySelector('[draggable]')).toBeNull();
    act(() => dispatchPointer(handles[0] ?? null, 'pointerup', { clientY: 90 }));
    expect(onMove).toHaveBeenCalledWith({
      itemId: 'first',
      groupId: null,
      beforeItemId: null,
      source: 'drag',
    });
    expect(container.textContent).toContain('Элемент перемещён');
  });

  it('announces a cancelled drag when the handle is released without a move', () => {
    act(() =>
      root.render(
        <SettingsCollection ariaLabel="Cancel" items={items} onAction={vi.fn()} onMove={vi.fn()} />
      )
    );
    const handle = container.querySelector<HTMLElement>('[aria-label="Изменить позицию"]');
    act(() => dispatchPointer(handle, 'pointerdown'));
    act(() => dispatchPointer(handle, 'pointermove', { clientY: 10 }));
    act(() => dispatchPointer(handle, 'pointercancel', { clientY: 10 }));
    expect(container.textContent).toContain('Перемещение отменено');
  });

  it('avoids nested empty-state borders and skips rendering empty frame for null emptyState', () => {
    act(() =>
      root.render(
        <SettingsCollection
          ariaLabel="Single empty border"
          items={[]}
          emptyState={<div className={settingsEmptyStateClassName}>Already framed</div>}
          onAction={vi.fn()}
        />
      )
    );
    const framedNodes = [...container.querySelectorAll('div')].filter((node) =>
      node.className.includes(settingsEmptyStateClassName)
    );
    expect(framedNodes).toHaveLength(1);
    expect(framedNodes[0]?.textContent).toBe('Already framed');

    act(() =>
      root.render(
        <SettingsCollection
          ariaLabel="Null empty state"
          items={[]}
          emptyState={null}
          onAction={vi.fn()}
        />
      )
    );
    const framedAfterNull = [...container.querySelectorAll('div')].filter((node) =>
      node.className.includes(settingsEmptyStateClassName)
    );
    expect(framedAfterNull).toHaveLength(0);
  });
});

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('ru'));
