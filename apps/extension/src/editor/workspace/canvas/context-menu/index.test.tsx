// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { CanvasContextMenu } from './index';

vi.mock('../../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

it('shares all four operations with the toolbar and clears previews on dismissal', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const actions = {
    operation: null,
    isCurrent: () => true,
    preview: vi.fn(() => 'ready'),
    cancel: vi.fn(),
    apply: vi.fn(() => true),
    separate: vi.fn(),
  };
  const controller = {
    getCompoundActions: () => actions,
    getVectorClipboardAvailability: () => ({ canCopy: false, canPaste: false }),
  };
  const close = vi.fn();
  const open = () => act(() => el.querySelector('button')!.click());
  try {
    act(() =>
      root.render(
        <CanvasContextMenu
          controller={controller as never}
          layers={[]}
          onClose={close}
          onOpenImage={vi.fn()}
          state={{
            request: { kind: 'multi', layer: null },
            style: {},
            anchor: { x: 0, y: 0 },
            submenuSide: 'right',
          }}
        />
      )
    );
    open();
    const items = [...el.querySelectorAll<HTMLButtonElement>('[data-ui^="editor.contours."]')];
    expect(items.map((i) => i.dataset['ui'])).toEqual([
      'editor.contours.union',
      'editor.contours.subtract',
      'editor.contours.intersect',
      'editor.contours.xor',
    ]);
    act(() => {
      items[1]!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(actions.preview).toHaveBeenLastCalledWith('subtract');
    act(() => items[2]!.focus());
    expect(actions.preview).toHaveBeenLastCalledWith('intersect');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    expect(el.querySelector('[data-ui="editor.contours.union"]')).toBeNull();
    expect(actions.cancel).toHaveBeenCalled();
    expect(actions.apply).not.toHaveBeenCalled();
    open();
    act(() => el.querySelector<HTMLButtonElement>('[data-ui="editor.contours.xor"]')!.click());
    expect(actions.apply).toHaveBeenCalledWith('xor');
    expect(close).toHaveBeenCalledOnce();
    act(() => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(close).toHaveBeenCalledTimes(2);
    actions.cancel.mockClear();
  } finally {
    act(() => root.unmount());
    el.remove();
    vi.unstubAllGlobals();
  }
  expect(actions.cancel).toHaveBeenCalled();
});
