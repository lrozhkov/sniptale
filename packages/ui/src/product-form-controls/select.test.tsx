// @vitest-environment jsdom

import { act } from 'react';
import type { ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getDocumentFloatingEscapeStack } from '../floating-interactions/dismissal';
import { ProductSelect, type ProductSelectOption } from './select';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

const treeOptions: readonly ProductSelectOption<string>[] = [
  { value: 'root/header', label: 'Header Bar', description: 'Top navigation chrome' },
  { value: 'root/sidebar', label: 'Workspace Tree', description: 'Nested design items' },
  {
    value: 'root/disabled',
    label: 'Archived Frame',
    description: 'Read-only snapshot',
    disabled: true,
  },
  { value: 'root/footer', label: 'Status Footer', description: 'Zoom and coordinate readout' },
];

function renderSelect(overrides: Partial<ComponentProps<typeof ProductSelect>> = {}) {
  const onChange = overrides.onChange ?? vi.fn();
  const props: ComponentProps<typeof ProductSelect> = {
    'aria-label': 'Workspace child',
    onChange,
    options: treeOptions,
    value: 'root/header',
    ...overrides,
  };

  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(<ProductSelect {...props} />);
  });

  const trigger = container.querySelector<HTMLButtonElement>('button.sniptale-select');
  return { onChange, trigger };
}

function openSelect(trigger: HTMLButtonElement | null) {
  act(() => {
    trigger?.click();
  });
}

async function setSearchValue(input: HTMLInputElement | null, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

  await act(async () => {
    valueSetter?.call(input, value);
    input?.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
  });
}

function getSearchInput() {
  return document.body.querySelector<HTMLInputElement>('input.sniptale-select-search-input');
}

function getVisibleOptionButtons() {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ProductSelect searchable filtering', () => {
  it('focuses the top search input on open and filters by label and description case-insensitively', async () => {
    const { trigger } = renderSelect({
      searchable: true,
      searchEmptyLabel: 'Nothing matched',
      searchPlaceholder: 'Filter items',
    });

    openSelect(trigger);

    const searchInput = getSearchInput();
    expect(searchInput).not.toBeNull();
    expect(document.activeElement).toBe(searchInput);
    expect(searchInput?.getAttribute('placeholder')).toBe('Filter items');
    expect(searchInput?.getAttribute('aria-label')).toBe('Filter items');
    const listbox = document.body.querySelector('[role="listbox"]');
    expect(listbox?.id).toBeTruthy();
    expect(trigger?.getAttribute('aria-controls')).toBe(listbox?.id);
    expect(searchInput?.getAttribute('aria-controls')).toBe(listbox?.id);
    expect(getVisibleOptionButtons()).toHaveLength(4);

    await setSearchValue(searchInput, '  DESIGN ');
    expect(getVisibleOptionButtons().map((button) => button.textContent)).toEqual([
      'Workspace TreeNested design items',
    ]);
    expect(trigger?.textContent).toContain('Header Bar');

    await setSearchValue(searchInput, 'status');
    expect(getVisibleOptionButtons().map((button) => button.textContent)).toEqual([
      'Status FooterZoom and coordinate readout',
    ]);
  });

  it('uses the trigger label to name an otherwise unlabeled search and listbox', () => {
    const { trigger } = renderSelect({ searchable: true });
    openSelect(trigger);
    expect(getSearchInput()?.getAttribute('aria-label')).toBe('Workspace child');
    expect(document.body.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe(
      'Workspace child'
    );
  });

  it('renders localized empty state when no options match and ignores Enter', async () => {
    const onChange = vi.fn();
    const { trigger } = renderSelect({
      onChange,
      searchable: true,
      searchEmptyLabel: 'Совпадений нет',
      searchPlaceholder: 'Поиск',
    });

    openSelect(trigger);
    const searchInput = getSearchInput();
    await setSearchValue(searchInput, 'non-existent-node');

    expect(getVisibleOptionButtons()).toHaveLength(0);
    expect(document.body.querySelector('.sniptale-select-empty')?.textContent).toBe(
      'Совпадений нет'
    );

    act(() => {
      searchInput?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
      );
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(getSearchInput()).not.toBeNull();
  });

  it('navigates visible enabled options with arrows and selects original value on Enter', async () => {
    const onChange = vi.fn();
    const { trigger } = renderSelect({
      onChange,
      searchable: true,
      searchPlaceholder: 'Filter items',
      value: 'root/header',
    });

    openSelect(trigger);
    const searchInput = getSearchInput();
    await setSearchValue(searchInput, 'o');

    const visibleButtons = getVisibleOptionButtons();
    expect(visibleButtons).toHaveLength(4);
    expect(visibleButtons[0]?.getAttribute('data-active')).toBe('true');

    act(() => {
      searchInput?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
      );
    });
    expect(getVisibleOptionButtons()[1]?.getAttribute('data-active')).toBe('true');

    act(() => {
      searchInput?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' })
      );
    });
    // Skips disabled index 2 ("Archived Frame") and lands on index 3 ("Status Footer").
    expect(getVisibleOptionButtons()[3]?.getAttribute('data-active')).toBe('true');
    expect(searchInput?.getAttribute('aria-activedescendant')).toBe(
      getVisibleOptionButtons()[3]?.id
    );
    expect(document.activeElement).toBe(searchInput);

    act(() => {
      searchInput?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
      );
    });

    expect(onChange).toHaveBeenCalledWith('root/footer');
    expect(getSearchInput()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps the searchable menu open while IME owns navigation, Enter, and Escape', () => {
    const onChange = vi.fn();
    const { trigger } = renderSelect({ searchable: true, onChange });
    openSelect(trigger);
    const input = getSearchInput();
    const active = input?.getAttribute('aria-activedescendant');
    for (const key of ['ArrowDown', 'Enter', 'Escape']) {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      act(() => {
        input?.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(getSearchInput()).toBe(input);
      expect(input?.getAttribute('aria-activedescendant')).toBe(active);
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not select or close on unflagged IME keys until composition has ended', () => {
    const onChange = vi.fn();
    const { trigger } = renderSelect({ searchable: true, onChange });
    openSelect(trigger);
    const input = getSearchInput()!;
    const active = input.getAttribute('aria-activedescendant');
    act(() => {
      input.dispatchEvent(
        new CompositionEvent('compositionstart', { bubbles: true, composed: true })
      );
    });
    for (const key of ['ArrowDown', 'Enter', 'Escape']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      act(() => input.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      expect(getSearchInput()).toBe(input);
      expect(input.getAttribute('aria-activedescendant')).toBe(active);
    }
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      input.dispatchEvent(
        new CompositionEvent('compositionend', { bubbles: true, composed: true })
      );
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    expect(getSearchInput()).toBeNull();
  });

  it('reconciles active option identity across reorder, removal, and disabled updates', () => {
    const onChange = vi.fn();
    const { trigger } = renderSelect({ searchable: true, onChange, value: 'root/footer' });
    openSelect(trigger);
    const input = getSearchInput()!;
    const activeOption = () =>
      getVisibleOptionButtons().find((button) => button.getAttribute('data-active') === 'true');
    expect(activeOption()?.textContent).toContain('Status Footer');

    renderSelect({
      searchable: true,
      onChange,
      value: 'root/footer',
      options: [...treeOptions].reverse(),
    });
    expect(activeOption()?.textContent).toContain('Status Footer');
    expect(input.getAttribute('aria-activedescendant')).toBe(activeOption()?.id);

    renderSelect({ searchable: true, onChange, value: 'root/footer', options: [treeOptions[0]!] });
    expect(activeOption()).toBeUndefined();
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      )
    );
    expect(activeOption()?.textContent).toContain('Header Bar');

    renderSelect({
      searchable: true,
      onChange,
      options: [{ ...treeOptions[0]!, disabled: true }, treeOptions[1]!],
    });
    expect(activeOption()).toBeUndefined();
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      )
    );
    expect(activeOption()?.textContent).toContain('Workspace Tree');
    act(() =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      )
    );
    expect(onChange).toHaveBeenCalledExactlyOnceWith('root/sidebar');
  });

  it('preserves search input focus during option pointer selection', () => {
    const onChange = vi.fn();
    const { trigger } = renderSelect({ searchable: true, onChange });
    openSelect(trigger);
    const input = getSearchInput();
    const option = getVisibleOptionButtons()[1]!;
    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    act(() => option.dispatchEvent(mouseDown));
    expect(mouseDown.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(onChange).not.toHaveBeenCalled();
    act(() => option.click());
    expect(onChange).toHaveBeenCalledExactlyOnceWith('root/sidebar');
  });

  it('closes only the dropdown on Escape, resets query, and restores focus to trigger', async () => {
    const parentEscape = vi.fn(() => true);
    const unregisterParent = getDocumentFloatingEscapeStack(document).push({
      onEscape: parentEscape,
    });

    try {
      const { trigger } = renderSelect({
        searchable: true,
        searchPlaceholder: 'Filter items',
      });

      openSelect(trigger);
      await setSearchValue(getSearchInput(), 'footer');
      expect(getVisibleOptionButtons()).toHaveLength(1);

      act(() => {
        getSearchInput()?.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
        );
      });

      expect(getSearchInput()).toBeNull();
      expect(parentEscape).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);

      openSelect(trigger);
      expect(getSearchInput()?.value).toBe('');
      expect(getVisibleOptionButtons()).toHaveLength(4);
    } finally {
      unregisterParent();
    }
  });

  it('closes and resets query on Tab and on outside mousedown', async () => {
    const { trigger } = renderSelect({
      searchable: true,
      searchPlaceholder: 'Filter items',
    });

    openSelect(trigger);
    await setSearchValue(getSearchInput(), 'tree');
    expect(getVisibleOptionButtons()).toHaveLength(1);

    const tabEvent = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' });
    act(() => {
      getSearchInput()?.dispatchEvent(tabEvent);
    });
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(getSearchInput()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    const next = document.createElement('button');
    document.body.append(next);
    next.focus(); // Simulate native sequential navigation in jsdom.
    await Promise.resolve();
    expect(document.activeElement).toBe(next);
    next.remove();

    openSelect(trigger);
    const shiftTabEvent = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Tab',
      shiftKey: true,
    });
    act(() => {
      getSearchInput()?.dispatchEvent(shiftTabEvent);
    });
    expect(shiftTabEvent.defaultPrevented).toBe(false);
    expect(getSearchInput()).toBeNull();
    expect(document.activeElement).toBe(trigger);

    openSelect(trigger);
    expect(getSearchInput()?.value).toBe('');
    expect(getVisibleOptionButtons()).toHaveLength(4);
    await setSearchValue(getSearchInput(), 'header');
    expect(getVisibleOptionButtons()).toHaveLength(1);

    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(getSearchInput()).toBeNull();

    openSelect(trigger);
    expect(getSearchInput()?.value).toBe('');
    expect(getVisibleOptionButtons()).toHaveLength(4);
  });
});

describe('ProductSelect non-searchable behavior', () => {
  it('omits search input, focuses active option on open, and restores focus on Escape', () => {
    const { trigger } = renderSelect({
      value: 'root/sidebar',
    });

    openSelect(trigger);

    expect(getSearchInput()).toBeNull();
    const options = getVisibleOptionButtons();
    expect(options).toHaveLength(4);
    expect(document.activeElement).toBe(options[1]);

    act(() => {
      options[1]?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
      );
    });

    expect(getVisibleOptionButtons()).toHaveLength(0);
    expect(document.activeElement).toBe(trigger);
  });
});
