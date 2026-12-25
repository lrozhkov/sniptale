// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Plus } from 'lucide-react';
import { ReviewTrackControlsDropdown, type TrackMenuCommand } from './track-controls-menu';
it('navigates enabled commands, previews on hover and follows a single settlement', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const preview = vi.fn(),
    dismiss = vi.fn(),
    settled = vi.fn(),
    opened = vi.fn();
  const promise = Promise.resolve();
  const a: TrackMenuCommand = {
    label: 'A',
    icon: Plus,
    preview,
    run(track) {
      track?.(promise);
      return promise;
    },
  };
  const b = { ...a, label: 'B', disabled: true };
  const c = { ...a, label: 'C' };
  const render = (items: TrackMenuCommand[], busy = false) =>
    act(async () =>
      root.render(
        <ReviewTrackControlsDropdown
          busy={busy}
          items={items}
          label="Commands"
          icon={Plus}
          menuDataUi="test"
          onOpenMenu={opened}
          onItemActivate={() => settled}
          onDismiss={dismiss}
        />
      )
    );
  const key = (node: Element, key: string) =>
    act(async () => {
      node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
  try {
    await render([a, b, c]);
    const trigger = host.querySelector('button')!;
    await key(trigger, 'ArrowUp');
    expect(document.activeElement).toBe(buttons()[2]);
    await key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(buttons()[0]);
    await key(trigger, 'ArrowUp');
    expect(document.activeElement).toBe(buttons()[2]);
    await key(document.activeElement!, 'Home');
    await key(document.activeElement!, 'End');
    expect(document.activeElement).toBe(buttons()[2]);
    preview.mockClear();
    await act(async () => {
      for (const button of buttons())
        button.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    });
    expect(preview).toHaveBeenCalledTimes(2);
    await render([a, b]);
    expect(document.activeElement).toBe(buttons()[0]);
    await act(async () => buttons()[0]!.click());
    expect(settled).toHaveBeenCalledExactlyOnceWith(promise);
    expect(document.activeElement).toBe(trigger);
    for (const name of ['Escape', 'Tab']) {
      await act(async () => trigger.click());
      await key(buttons()[0]!, name);
      expect(dismiss).toHaveBeenLastCalledWith(name.toLowerCase());
      await key(trigger, 'ArrowDown');
      await key(trigger, name);
      expect(buttons()).toHaveLength(0);
    }
    await act(async () => trigger.click());
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(dismiss).toHaveBeenLastCalledWith('outside-pointer');
    await render([b]);
    await act(async () => trigger.click());
    expect(dismiss).toHaveBeenLastCalledWith('empty');
    await render([a]);
    await act(async () => trigger.click());
    await render([]);
    expect(buttons()).toHaveLength(0);
    await render([a], true);
    await key(trigger, 'ArrowDown');
    expect(buttons()).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
