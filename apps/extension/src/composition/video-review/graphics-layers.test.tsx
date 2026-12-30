// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GraphicsLayers, insertGraphicLayers } from './graphics-layers';
import type { ReviewTrackItem } from './track-items';

it('moves non-contiguous layers together in paint order at the original drop gap', () => {
  const stack = ['top', 'a', 'middle', 'b', 'bottom'];
  const selected = new Set(['b', 'a']);
  expect(insertGraphicLayers(stack, selected, 0)).toEqual(['a', 'b', 'top', 'middle', 'bottom']);
  expect(insertGraphicLayers(stack, selected, 3)).toEqual(['top', 'middle', 'a', 'b', 'bottom']);
  expect(insertGraphicLayers(stack, selected, 5)).toEqual(['top', 'middle', 'bottom', 'a', 'b']);
  expect(stack).toEqual(['top', 'a', 'middle', 'b', 'bottom']);
});

const original = ['top', 'a', 'middle', 'b', 'bottom'];

function layer(id: string, index: number): ReviewTrackItem {
  return {
    id,
    label: id,
    layerOrder: original.length - index,
    layerPlane: 'viewport',
    start: 1,
    end: 4,
    detail: '',
    removable: true,
    selection: { kind: 'annotation-effect', id },
  };
}

function mountLayers() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  const reorder = vi.fn((_before: readonly string[], after: readonly string[]) => render(after));
  function render(order: readonly string[] = original, locked = false, disabled = false) {
    const rows: ReviewTrackItem[] = [
      ...order.map(layer),
      { ...layer('content', 0), layerPlane: 'content' },
      { ...layer('privacy', 0), layerPlane: 'content', privacyMode: 'blur' },
    ];
    root.render(
      <GraphicsLayers
        rows={rows}
        locked={locked}
        disabled={disabled}
        onOpen={open}
        onReorder={reorder}
      />
    );
  }
  act(() => render());
  const list = host.querySelector('ol')!;
  const order = () => [...list.children].map((node) => node.getAttribute('data-graphic-layer'));
  const row = (id: string) => list.querySelector<HTMLElement>(`[data-graphic-layer="${id}"]`)!;
  const grip = (id: string) => row(id).querySelector<HTMLButtonElement>('[data-layer-grip]')!;
  const check = (id: string) => act(() => row(id).querySelector('input')!.click());
  const animate = vi.fn();
  list.getBoundingClientRect = () => new DOMRect(0, 0, 256, 52 * list.children.length);
  for (const id of original) {
    row(id).getBoundingClientRect = () => new DOMRect(0, order().indexOf(id) * 52, 256, 52);
    row(id).animate = animate;
  }
  const pointer = (type: string, y: number, target: EventTarget = list, pointerId = 1) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 16,
      clientY: y,
    });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    act(() => {
      target.dispatchEvent(event);
    });
  };
  const key = (name: string, target: EventTarget = window) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: name });
    act(() => {
      target.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  return {
    host,
    root,
    list,
    order,
    row,
    grip,
    check,
    animate,
    pointer,
    key,
    render,
    reorder,
    open,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it('swaps rows live without a drag image or insertion line and commits the checked block once', () => {
  const view = mountLayers();
  try {
    const { host, check, grip, pointer, order, reorder, open } = view;
    expect(host.querySelector('[draggable="true"]')).toBeNull();
    check('b');
    check('a');
    const handle = grip('a');
    pointer('pointerdown', 78, handle);
    pointer('pointermove', 80);
    expect(order()).toEqual(original);
    pointer('pointermove', 95);
    expect(order()).toEqual(original);
    pointer('pointermove', 242, view.list, 2);
    expect(order()).toEqual(original);
    pointer('pointermove', 242);
    const projected = ['top', 'middle', 'bottom', 'a', 'b'];
    expect(order()).toEqual(projected);
    expect(grip('a')).toBe(handle);
    expect(host.querySelector('[data-insert]')).toBeNull();
    expect(view.animate).toHaveBeenCalled();
    expect(reorder).not.toHaveBeenCalled();
    pointer('pointermove', 233);
    expect(order()).toEqual(projected);
    pointer('pointerup', 233);
    pointer('pointerup', 233);
    expect(reorder).toHaveBeenCalledExactlyOnceWith(original, projected);
    expect(order()).toEqual(projected);
    expect(view.row('a').querySelector('input')!.checked).toBe(true);
    expect(view.row('b').querySelector('input')!.checked).toBe(true);
    expect(open).not.toHaveBeenCalled();
  } finally {
    act(() => view.root.unmount());
    view.host.remove();
  }
});

it('keeps the original order when the grip returns to its starting row before release', () => {
  const view = mountLayers();
  try {
    const { pointer, order, reorder, grip } = view;
    pointer('pointerdown', 26, grip('top'));
    pointer('pointermove', 78);
    expect(order()).toEqual(['a', 'top', 'middle', 'b', 'bottom']);
    pointer('pointermove', 26);
    expect(order()).toEqual(original);
    pointer('pointerup', 26);
    expect(reorder).not.toHaveBeenCalled();
  } finally {
    act(() => view.root.unmount());
    view.host.remove();
  }
});

it('scrolls a clipped stack at the pointer edge and stops scrolling on cancellation', () => {
  const view = mountLayers();
  try {
    const { pointer, host, row, grip, list, order, reorder } = view;
    const queued = new Map<number, FrameRequestCallback>();
    let frame = 0;
    vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => {
      queued.set(++frame, tick);
      return frame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => queued.delete(id));
    host.className = 'review-track-tabpanel';
    host.getBoundingClientRect = () => new DOMRect(0, 0, 256, 124);
    Object.defineProperty(host, 'scrollHeight', { value: 260 });
    Object.defineProperty(host, 'clientHeight', { value: 124 });
    list.getBoundingClientRect = () => new DOMRect(0, -host.scrollTop, 256, 260);
    for (const id of original) {
      row(id).getBoundingClientRect = () =>
        new DOMRect(0, order().indexOf(id) * 52 - host.scrollTop, 256, 52);
    }
    pointer('pointerdown', 26, grip('top'));
    pointer('pointermove', 120);
    expect(order()).toEqual(['a', 'top', 'middle', 'b', 'bottom']);
    for (let i = 0; i < 2; i++) {
      const callbacks = [...queued.values()];
      queued.clear();
      act(() => callbacks.forEach((tick) => tick(i * 16)));
    }
    expect(host.scrollTop).toBeGreaterThan(0);
    expect(order()).toEqual(['a', 'middle', 'top', 'b', 'bottom']);
    pointer('pointercancel', 120);
    expect(queued.size).toBe(0);
    expect(order()).toEqual(original);
    expect(reorder).not.toHaveBeenCalled();
  } finally {
    act(() => view.root.unmount());
    view.host.remove();
  }
});

it('cancels the preview on interruption or release over another plane without moving any layers', () => {
  const view = mountLayers();
  try {
    const { grip, pointer, order, key, reorder, host } = view;
    for (const cancel of [
      () => expect(key('Escape')).toBe(true),
      () => pointer('pointercancel', 132),
      () => pointer('lostpointercapture', 132),
      () => {
        act(() => {
          window.dispatchEvent(new Event('blur'));
        });
      },
      () => pointer('pointerup', 310, host.querySelector('[data-graphic-layer="content"]')!),
    ]) {
      pointer('pointerdown', 26, grip('top'));
      pointer('pointermove', 132);
      expect(order()).toEqual(['a', 'middle', 'top', 'b', 'bottom']);
      cancel();
      expect(order()).toEqual(original);
      pointer('pointerup', 132);
    }
    expect(host.querySelectorAll('ol')).toHaveLength(3);
    expect(reorder).not.toHaveBeenCalled();
  } finally {
    act(() => view.root.unmount());
    view.host.remove();
  }
});

it('discards a drag if the stack changes or is locked or busy before release', () => {
  const view = mountLayers();
  try {
    const { grip, pointer, order, render, reorder } = view;
    for (const block of ['lock', 'busy', 'replace']) {
      act(() => render());
      pointer('pointerdown', 234, grip('bottom'));
      pointer('pointermove', 12);
      expect(order()[0]).toBe('bottom');
      const current = block === 'replace' ? original.toReversed() : original;
      act(() => render(current, block === 'lock', block === 'busy'));
      expect(order()).toEqual(current);
      act(() => render());
      pointer('pointerup', 12);
      expect(order()).toEqual(original);
    }
    expect(reorder).not.toHaveBeenCalled();
  } finally {
    act(() => view.root.unmount());
    view.host.remove();
  }
});

it('moves from the focused grip by keyboard and restores the saved order on Escape', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const view = mountLayers();
  try {
    const { grip, key, order, reorder, animate } = view;
    const handle = grip('middle');
    handle.focus();
    expect(key(' ', handle)).toBe(true);
    expect(key('ArrowUp', handle)).toBe(true);
    expect(order()).toEqual(['top', 'middle', 'a', 'b', 'bottom']);
    expect(handle.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(handle);
    expect(key('Escape', handle)).toBe(true);
    expect(order()).toEqual(original);
    expect(reorder).not.toHaveBeenCalled();
    key('Enter', handle);
    key('ArrowDown', handle);
    key('Enter', handle);
    expect(reorder).toHaveBeenCalledExactlyOnceWith(original, [
      'top',
      'a',
      'b',
      'middle',
      'bottom',
    ]);
    expect(document.activeElement).toBe(handle);
    expect(animate).not.toHaveBeenCalled();
  } finally {
    act(() => view.root.unmount());
    view.host.remove();
  }
});
