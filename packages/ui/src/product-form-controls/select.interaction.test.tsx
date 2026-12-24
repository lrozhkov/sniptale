// @vitest-environment jsdom

import { CommandPressScope } from '../control-language/press';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ProductSelect } from '@sniptale/ui/product-form-controls';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderElement(element: React.ReactElement) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  act(() => {
    root?.render(element);
  });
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

function renderLanguageSelect(props?: Partial<React.ComponentProps<typeof ProductSelect>>) {
  renderElement(
    <ProductSelect
      value="ru"
      onChange={() => undefined}
      options={[
        { value: 'ru', label: 'Русский' },
        { value: 'en', label: 'English' },
      ]}
      {...props}
    />
  );
}

function openRenderedSelect() {
  act(() => {
    container?.querySelector('button')?.click();
  });
}

function getRenderedMenu() {
  return document.body.querySelector('[role="listbox"]');
}

function getRenderedOptions() {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'));
}

function dispatchKeydown(target: Element | null | undefined, key: string) {
  act(() => {
    target?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
  });
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve();
  });
}

it('renders a custom listbox and marks the selected option', () => {
  renderLanguageSelect();

  const trigger = container?.querySelector('button');
  expect(trigger?.textContent).toContain('Русский');

  openRenderedSelect();

  const menu = getRenderedMenu();
  const selectedOption = menu?.querySelector('[aria-selected="true"]');
  expect(menu).toBeTruthy();
  expect(container?.contains(menu ?? null)).toBe(false);
  expect(menu?.className).toContain('sniptale-select-menu-portal');
  expect(menu?.classList.contains('sniptale-compact-workspace')).toBe(false);
  expect((menu as HTMLElement | null)?.style.zIndex).toBe('2147483647');
  expect(trigger?.className).toContain('sniptale-select-open');
  expect(selectedOption?.className).toContain('sniptale-select-option-selected');
  expect(selectedOption?.textContent).toContain('Русский');
  expect(selectedOption?.querySelector('.sniptale-select-value-label-menu')).not.toBeNull();
});

it('calls onChange when a new option is chosen from the custom menu', () => {
  const onChange = vi.fn();

  renderLanguageSelect({ onChange });
  openRenderedSelect();

  const englishOption = getRenderedOptions().find((option) =>
    option.textContent?.includes('English')
  );

  expect(englishOption).toBeTruthy();

  act(() => {
    englishOption?.click();
  });

  expect(onChange).toHaveBeenCalledWith('en');
  expect(getRenderedMenu()).toBeNull();
});

it('applies custom menu classes to the rendered listbox', () => {
  renderLanguageSelect({
    'aria-label': 'Preset',
    menuClassName: 'w-[15rem]',
  });
  openRenderedSelect();

  expect(getRenderedMenu()?.className).toContain('w-[15rem]');
});

it('absorbs wheel input at the listbox boundary', () => {
  renderLanguageSelect();
  openRenderedSelect();
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });

  getRenderedMenu()?.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
});

it('opts a consumer into an unbounded portaled menu without changing the default', () => {
  renderLanguageSelect({ menuScrollable: false });
  openRenderedSelect();

  expect(getRenderedMenu()?.className).toContain('sniptale-select-menu-overflow-visible');
});

it('supports keyboard navigation, selection, and escape-to-trigger focus restoration', async () => {
  const onChange = vi.fn();

  renderLanguageSelect({ onChange });

  const trigger = container?.querySelector('button');
  trigger?.focus();
  dispatchKeydown(trigger, 'ArrowDown');

  const options = getRenderedOptions();
  expect(getRenderedMenu()).not.toBeNull();
  expect(document.activeElement?.textContent).toContain('Русский');

  dispatchKeydown(options[0], 'ArrowDown');
  expect(document.activeElement?.textContent).toContain('English');

  act(() => {
    (document.activeElement as HTMLButtonElement | null)?.click();
  });
  await flushMicrotasks();

  expect(onChange).toHaveBeenCalledWith('en');
  expect(getRenderedMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);

  dispatchKeydown(trigger, 'ArrowDown');
  const reopenedOptions = getRenderedOptions();
  dispatchKeydown(reopenedOptions[1], 'Escape');
  await flushMicrotasks();

  expect(getRenderedMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('renders the placeholder copy when the current value is missing from the options', () => {
  renderElement(
    <ProductSelect
      value=""
      onChange={() => undefined}
      placeholder="Choose language"
      options={[
        { value: 'ru', label: 'Русский' },
        { value: 'en', label: 'English' },
      ]}
    />
  );

  expect(container?.querySelector('button')?.textContent).toContain('Choose language');
});

it('routes explicit menu width through ProductSelect while keeping its compact trigger and option selection', () => {
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
  const onChange = vi.fn();
  renderLanguageSelect({ menuWidth: 360, style: { width: 40, height: 24 }, onChange });
  const shell = container!.querySelector<HTMLDivElement>('[data-ui="shared.ui.product-select"]')!;
  vi.spyOn(shell, 'getBoundingClientRect').mockReturnValue({
    x: 960,
    y: 100,
    top: 100,
    bottom: 124,
    left: 960,
    right: 1000,
    width: 40,
    height: 24,
    toJSON: () => ({}),
  });
  openRenderedSelect();
  const menu = getRenderedMenu() as HTMLElement;
  expect(menu.style.width).toBe('360px');
  expect(menu.style.left).toBe('632px');
  expect(container!.querySelector('button')!.style.width).toBe('40px');
  const english = getRenderedOptions().find((option) => option.textContent?.includes('English'))!;
  act(() => english.click());
  expect(onChange).toHaveBeenCalledWith('en');
  expect(getRenderedMenu()).toBeNull();
});

it('groups nested options without changing keyboard order or selected identity', () => {
  const onChange = vi.fn();
  renderElement(
    <ProductSelect
      aria-label="Media"
      value="all"
      onChange={onChange}
      options={[
        { value: 'all', label: 'All media' },
        { value: 'saved-all', label: 'Work', group: 'All media' },
        { value: 'images', label: 'Images' },
        { value: 'saved-images', label: 'Work', group: 'Images' },
        { value: 'videos', label: 'Videos' },
      ]}
    />
  );
  openRenderedSelect();
  const menu = getRenderedMenu()!;
  expect(menu.querySelectorAll('[role="group"]')).toHaveLength(2);
  expect(menu.querySelector('[role="group"][aria-label="Images"]')!.textContent).toContain('Work');
  const options = getRenderedOptions();
  act(() =>
    options[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  );
  expect(document.activeElement).toBe(options[3]);
  act(() => options[3]!.click());
  expect(onChange).toHaveBeenCalledExactlyOnceWith('saved-images');
  expect(getRenderedMenu()).toBeNull();
});

it('carries adoption into its portaled menu while preserving selection and trigger focus', async () => {
  const onChange = vi.fn();
  renderElement(
    <CommandPressScope value={true}>
      <ProductSelect
        value="ru"
        onChange={onChange}
        options={[
          { value: 'ru', label: 'Русский' },
          { value: 'en', label: 'English' },
        ]}
      />
    </CommandPressScope>
  );
  const trigger = container!.querySelector('button')!;
  openRenderedSelect();
  const menu = getRenderedMenu()!;
  expect(container!.contains(menu)).toBe(false);
  expect(menu.classList.contains('sniptale-compact-workspace')).toBe(true);
  const english = getRenderedOptions().find((option) => option.textContent?.includes('English'))!;
  act(() => english.click());
  await flushMicrotasks();
  expect(onChange).toHaveBeenCalledExactlyOnceWith('en');
  expect(getRenderedMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('focuses the active option once when the listbox is positioned', async () => {
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);

  const originalFocus = HTMLElement.prototype.focus;
  const optionFocusAttempts: Array<{ hidden: boolean; left: string; top: string }> = [];

  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
    this: HTMLElement,
    options?: FocusOptions
  ) {
    if (this.getAttribute('role') === 'option') {
      const menu = this.closest<HTMLElement>('[role="listbox"]');
      const hidden =
        menu !== null &&
        (menu.style.visibility === 'hidden' ||
          getComputedStyle(menu).visibility === 'hidden' ||
          menu.style.top === '' ||
          menu.style.left === '');

      optionFocusAttempts.push({
        hidden,
        left: menu?.style.left ?? '',
        top: menu?.style.top ?? '',
      });

      if (hidden) {
        return;
      }
    }

    originalFocus.call(this, options);
  });

  renderLanguageSelect();

  const shell = container!.querySelector<HTMLDivElement>('[data-ui="shared.ui.product-select"]')!;
  let triggerTop = 100;
  vi.spyOn(shell, 'getBoundingClientRect').mockImplementation(() => ({
    x: 120,
    y: triggerTop,
    top: triggerTop,
    bottom: triggerTop + 24,
    left: 120,
    right: 280,
    width: 160,
    height: 24,
    toJSON: () => ({}),
  }));

  const trigger = container!.querySelector('button')!;
  trigger.focus();
  dispatchKeydown(trigger, 'ArrowDown');

  const options = getRenderedOptions();
  expect(getRenderedMenu()).not.toBeNull();
  expect(optionFocusAttempts).toHaveLength(1);
  expect(optionFocusAttempts[0]).toEqual(
    expect.objectContaining({
      hidden: false,
    })
  );
  expect(optionFocusAttempts[0]?.top).not.toBe('');
  expect(optionFocusAttempts[0]?.left).not.toBe('');
  expect(document.activeElement).toBe(options[0]);

  trigger.focus();
  triggerTop = 220;
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });

  expect(optionFocusAttempts).toHaveLength(1);
  expect(document.activeElement).toBe(trigger);

  dispatchKeydown(options[0], 'Escape');
  await flushMicrotasks();
  expect(getRenderedMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);

  openRenderedSelect();
  const reopenedOptions = getRenderedOptions();
  expect(optionFocusAttempts).toHaveLength(2);
  expect(optionFocusAttempts[1]?.hidden).toBe(false);
  expect(document.activeElement).toBe(reopenedOptions[0]);
});

it('places an optional search action outside the listbox and keeps it keyboard reachable', async () => {
  const action = vi.fn();
  renderLanguageSelect({
    searchable: true,
    options: [],
    searchAction: { label: 'Settings', icon: <span aria-hidden="true">S</span>, onClick: action },
  });
  openRenderedSelect();
  await flushMicrotasks();
  const search = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
  const settings = document.querySelector<HTMLButtonElement>('[aria-label="Settings"]')!;
  expect(getRenderedMenu()?.contains(settings)).toBe(false);
  dispatchKeydown(search, 'Tab');
  expect(document.activeElement).toBe(settings);
  act(() => {
    settings.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
  });
  expect(document.activeElement).toBe(search);
  act(() => settings.click());
  expect(action).toHaveBeenCalledTimes(1);
  expect(getRenderedMenu()).toBeNull();
});

it('allows selection owner to restore its own native editor focus', async () => {
  const textarea = document.createElement('textarea');
  document.body.append(textarea);
  try {
    renderLanguageSelect({
      searchable: true,
      restoreFocusOnSelect: false,
      onChange: () => textarea.focus(),
    });
    openRenderedSelect();
    await flushMicrotasks();
    act(() => getRenderedOptions()[0]?.click());
    await flushMicrotasks();
    expect(document.activeElement).toBe(textarea);
    expect(getRenderedMenu()).toBeNull();
  } finally {
    textarea.remove();
  }
});

it('portals into the innermost fullscreen layer inside an open dialog and inherits dynamic dark theme', async () => {
  document.documentElement.setAttribute('data-theme', 'light');
  const dialog = document.createElement('dialog');
  dialog.open = true;
  const fullscreen = document.createElement('div');
  const mount = document.createElement('div');
  fullscreen.append(mount);
  dialog.append(fullscreen);
  document.body.append(dialog);

  const localRoot = createRoot(mount);
  try {
    act(() => {
      localRoot.render(
        <ProductSelect
          value="1"
          onChange={() => undefined}
          menuPlacement="top"
          options={[
            { value: '1', label: '1×' },
            { value: '1.5', label: '1.5×' },
          ]}
        />
      );
    });

    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      value: fullscreen,
    });
    await act(async () => {
      fullscreen.setAttribute('data-theme', 'dark');
      await Promise.resolve();
    });

    const trigger = mount.querySelector('button')!;
    trigger.focus();
    act(() => {
      trigger.click();
    });

    const menu = getRenderedMenu() as HTMLElement | null;
    expect(menu).not.toBeNull();
    expect(menu?.parentElement).toBe(fullscreen);
    expect(menu?.getAttribute('data-theme')).toBe('dark');

    dispatchKeydown(getRenderedOptions()[0], 'Escape');
    await flushMicrotasks();

    expect(getRenderedMenu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    act(() => {
      localRoot.unmount();
    });
    dialog.remove();
    document.documentElement.removeAttribute('data-theme');
  }
});

it('portals into an inner open dialog nested inside a fullscreen container', () => {
  const fullscreen = document.createElement('div');
  const dialog = document.createElement('dialog');
  dialog.open = true;
  const mount = document.createElement('div');
  dialog.append(mount);
  fullscreen.append(dialog);
  document.body.append(fullscreen);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: fullscreen });

  const localRoot = createRoot(mount);
  try {
    act(() => {
      localRoot.render(
        <ProductSelect
          value="fit"
          onChange={() => undefined}
          menuPlacement="top"
          options={[
            { value: 'fit', label: 'Fit' },
            { value: 'original', label: 'Original' },
          ]}
        />
      );
    });

    act(() => {
      mount.querySelector('button')?.click();
    });

    const menu = getRenderedMenu();
    expect(menu).not.toBeNull();
    expect(menu?.parentElement).toBe(dialog);
  } finally {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
    act(() => {
      localRoot.unmount();
    });
    fullscreen.remove();
  }
});

it(
  'positions menuPlacement="top" with measured bounds and preserves keyboard selection ' +
    'and focus restoration',
  async () => {
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 560);
    let notifyResize: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          notifyResize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );

    const onChange = vi.fn();
    renderElement(
      <ProductSelect
        value="1"
        onChange={onChange}
        menuPlacement="top"
        options={[
          { value: '0.5', label: '0.5×' },
          { value: '1', label: '1×' },
          { value: '2', label: '2×' },
        ]}
      />
    );

    const shell = container!.querySelector<HTMLDivElement>('[data-ui="shared.ui.product-select"]')!;
    vi.spyOn(shell, 'getBoundingClientRect').mockReturnValue({
      x: 940,
      y: 500,
      top: 500,
      bottom: 540,
      left: 940,
      right: 992,
      width: 52,
      height: 40,
      toJSON: () => ({}),
    });

    const trigger = container!.querySelector('button')!;
    trigger.focus();
    dispatchKeydown(trigger, 'ArrowUp');

    const menu = getRenderedMenu() as HTMLElement;
    expect(menu).not.toBeNull();
    expect(document.activeElement?.textContent).toContain('1×');

    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      bottom: 140,
      left: 0,
      right: 112,
      width: 112,
      height: 140,
      toJSON: () => ({}),
    });
    act(() => notifyResize?.());

    expect(menu.style.top).toBe('352px');
    expect(menu.style.left).toBe('880px');

    dispatchKeydown(document.activeElement, 'ArrowDown');
    expect(document.activeElement?.textContent).toContain('2×');

    act(() => {
      (document.activeElement as HTMLButtonElement | null)?.click();
    });
    await flushMicrotasks();

    expect(onChange).toHaveBeenCalledExactlyOnceWith('2');
    expect(getRenderedMenu()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  }
);

it('expands parameter lists to the label while keeping the field right edge', () => {
  renderLanguageSelect();
  const row = container!;
  row.dataset['compactSelectMenuBounds'] = 'parameter';
  const label = document.createElement('span');
  label.dataset['compactSelectMenuLabel'] = '';
  row.prepend(label);
  label.getBoundingClientRect = () => new DOMRect(100, 50, 180, 32);
  const shell = row.querySelector<HTMLElement>('[data-ui="shared.ui.product-select"]')!;
  shell.getBoundingClientRect = () => new DOMRect(300, 50, 360, 32);
  openRenderedSelect();
  const menu = getRenderedMenu() as HTMLElement;
  expect(menu.style.left).toBe('100px');
  expect(menu.style.width).toBe('560px');
});
