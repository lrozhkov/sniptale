// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewKeyboardChord } from './keyboard-chord';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

it('selects Cmd and Win through search, keyboard navigation and removal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const previousScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const change = vi.fn();
  function Fixture() {
    const [keys, setKeys] = useState(['K']);
    return (
      <ReviewKeyboardChord
        label={keys.join('+')}
        keys={keys}
        onChange={(label, next) => {
          change(label, next);
          setKeys(next);
        }}
      />
    );
  }
  const search = async (input: HTMLInputElement, text: string) =>
    act(async () => {
      input.focus();
      input.click();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const choose = async (label: string) => {
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
      option.textContent?.startsWith(label)
    );
    expect(option).toBeDefined();
    await act(async () => option!.querySelector<HTMLButtonElement>('button')!.click());
  };
  try {
    await act(async () => root.render(<Fixture />));
    const add = () =>
      host.querySelector<HTMLInputElement>('[aria-label="gallery.videoReview.addChordKey"]')!;
    const removeButtons = () =>
      host.querySelectorAll<HTMLButtonElement>('[aria-label="gallery.videoReview.removeChordKey"]');
    expect(removeButtons()).toHaveLength(0);
    expect(host.querySelectorAll('.sniptale-parameter-row[data-layout="inline"]')).toHaveLength(2);
    await search(add(), 'c');
    expect(document.querySelector('[data-key-active="true"]')?.textContent).toBe('C');
    await search(add(), 'command');
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    await choose('Cmd');
    expect(change).toHaveBeenLastCalledWith('K+Cmd', ['K', 'Cmd']);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    await search(add(), 'windows');
    await choose('Win');
    expect(change).toHaveBeenLastCalledWith('K+Cmd+Win', ['K', 'Cmd', 'Win']);
    await search(add(), 'Cmd');
    expect(
      [...document.querySelectorAll('[role="option"]')].some((option) =>
        option.textContent?.startsWith('Cmd')
      )
    ).toBe(false);
    await search(add(), 'F12');
    await act(async () =>
      add().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    );
    expect(add().getAttribute('aria-activedescendant')).toBeTruthy();
    await act(async () =>
      add().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    expect(change).toHaveBeenLastCalledWith('K+Cmd+Win+F12', ['K', 'Cmd', 'Win', 'F12']);
    await search(add(), 'no-such-key');
    expect(document.body.textContent).toContain('gallery.videoReview.noChordKeys');
    await act(async () =>
      add().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(add().getAttribute('aria-expanded')).toBe('false');
    await act(async () =>
      add().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    );
    expect(add().value).toBe('');
    expect(document.querySelector('[data-key-active="true"]')?.textContent).toBe('Ctrl');
    await act(async () =>
      add().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(removeButtons()[0]!.getAttribute('aria-description')).toBe('K');
    const remove = (index: number) =>
      act(async () => {
        const button = removeButtons()[index]!;
        button.focus();
        button.click();
      });
    await remove(0);
    expect(change).toHaveBeenLastCalledWith('Cmd+Win+F12', ['Cmd', 'Win', 'F12']);
    expect(document.activeElement).toBe(host.querySelector('[role="combobox"]'));
    await remove(2);
    expect(change).toHaveBeenLastCalledWith('Cmd+Win', ['Cmd', 'Win']);
    expect(document.activeElement).toBe(host.querySelectorAll('[role="combobox"]')[1]);
    await remove(0);
    expect(change).toHaveBeenLastCalledWith('Win', ['Win']);
    expect(removeButtons()).toHaveLength(0);
    expect(document.activeElement).toBe(host.querySelector('[role="combobox"]'));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (previousScroll)
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previousScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.unstubAllGlobals();
  }
});

it('focuses the unassigned picker, ignores composition, and distinguishes Escape and cancel', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const previousScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const change = vi.fn();
  const cancel = vi.fn();
  try {
    await act(async () =>
      root.render(
        <ReviewKeyboardChord label="" keys={[]} autoFocus onChange={change} onCancel={cancel} />
      )
    );
    const chord = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.keyboardChord"]')!;
    expect(chord.dataset['pending']).toBe('true');
    expect(chord.querySelector('.sniptale-parameter-row')?.getAttribute('data-layout')).toBe(
      'inline'
    );
    const input = host.querySelector<HTMLInputElement>(
      '[aria-label="gallery.videoReview.chooseChordKey"]'
    )!;
    expect(input).not.toBeNull();
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(host.querySelector('[aria-label="gallery.videoReview.addChordKey"]')).toBeNull();
    expect(host.querySelector('[aria-label="gallery.videoReview.removeChordKey"]')).toBeNull();

    // IME composition keys must not trigger open/select/cancel.
    for (const key of ['Enter', 'Escape']) {
      const composing = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(composing, 'isComposing', { value: true });
      await act(async () => input.dispatchEvent(composing));
    }
    expect(cancel).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(document.querySelector('[role="listbox"]')).toBeNull();

    // Escape closes the open listbox without cancelling the draft.
    await act(async () => input.click());
    expect(document.querySelector('[role="listbox"]')).not.toBeNull();
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(cancel).not.toHaveBeenCalled();

    // Escape with the listbox closed cancels the pending draft.
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(cancel).toHaveBeenCalledOnce();

    // Selecting the first key commits it without any placeholder label.
    await act(async () => input.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((item) =>
      item.textContent?.startsWith('K')
    )!;
    await act(async () => option.querySelector<HTMLButtonElement>('button')!.click());
    expect(change).toHaveBeenCalledExactlyOnceWith('K', ['K']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (previousScroll)
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', previousScroll);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.unstubAllGlobals();
  }
});
