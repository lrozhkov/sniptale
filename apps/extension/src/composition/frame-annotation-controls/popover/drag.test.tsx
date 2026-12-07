// @vitest-environment jsdom
import { act, useRef, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useFloatingPopoverDrag, type FloatingPopoverDrag } from './drag';

let activeRoot: Root | null = null;
afterEach(() => {
  act(() => activeRoot?.unmount());
  activeRoot = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function firePointer(
  target: Element,
  type: string,
  { pointerId = 1, ...init }: MouseEventInit & { pointerId?: number } = {}
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  act(() => void target.dispatchEvent(event));
}

function mountDrag(basePosition: { left: number; top: number }, resetKey: string) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  activeRoot = root;
  let state!: FloatingPopoverDrag;
  function Harness(p: { popoverRef?: RefObject<HTMLDivElement | null>; resetKey: string }) {
    const ownRef = useRef<HTMLDivElement | null>(null);
    state = useFloatingPopoverDrag({
      basePosition,
      isOpen: true,
      popoverRef: p.popoverRef ?? ownRef,
      resetKey: p.resetKey,
    });
    const { onPointerDown, onPointerMove, onPointerUp } = state;
    return (
      <div ref={p.popoverRef ? undefined : ownRef}>
        <div {...{ onPointerDown, onPointerMove, onPointerUp }}>
          <button type="button">Close</button>
        </div>
      </div>
    );
  }
  const rerender = (key: string, popoverRef?: RefObject<HTMLDivElement | null>) =>
    act(() =>
      root.render(<Harness {...(popoverRef !== undefined ? { popoverRef } : {})} resetKey={key} />)
    );
  rerender(resetKey);
  const popover = host.firstElementChild as HTMLDivElement;
  const header = popover.firstElementChild as HTMLDivElement;
  Object.assign(header, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() });
  return { button: header.querySelector('button')!, get: () => state, header, popover, rerender };
}

it('drags within bounds, re-clamps on resize/orientation, and resets on key change', () => {
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 700);
  const [observe, disconnect] = [vi.fn(), vi.fn()];
  let onObservedResize: ResizeObserverCallback | null = null;
  vi.stubGlobal('ResizeObserver', function (cb: ResizeObserverCallback) {
    onObservedResize = cb;
    return { observe, disconnect };
  });
  const view = mountDrag({ left: 100, top: 120 }, 'frame-1');
  let size = { width: 320, height: 260 };
  vi.spyOn(view.popover, 'getBoundingClientRect').mockImplementation(
    () => ({ ...size, left: 0, top: 0, right: size.width, bottom: size.height }) as DOMRect
  );
  firePointer(view.header, 'pointerdown', { button: 2, clientX: 150, clientY: 150 });
  firePointer(view.button, 'pointerdown', { button: 0, clientX: 150, clientY: 150 });
  firePointer(view.header, 'pointermove', { clientX: 200, clientY: 200 });
  expect(view.get()).toMatchObject({ isDragging: false, position: { left: 100, top: 120 } });
  firePointer(view.header, 'pointerdown', { pointerId: 1, clientX: 150, clientY: 150 });
  expect(view.header.setPointerCapture).toHaveBeenCalledWith(1);
  firePointer(view.header, 'pointermove', { pointerId: 2, clientX: 500, clientY: 500 });
  firePointer(view.header, 'pointerup', { pointerId: 2 });
  expect(view.get().isDragging).toBe(true);
  firePointer(view.header, 'pointermove', { pointerId: 1, clientX: 1150, clientY: 950 });
  expect(view.get().position).toEqual({ left: 672, top: 432 });
  expect(observe).toHaveBeenCalledWith(view.popover);
  firePointer(view.header, 'pointerup', { pointerId: 1 });
  expect(view.get().isDragging).toBe(false);
  expect(view.header.releasePointerCapture).toHaveBeenCalledWith(1);
  size = { width: 320, height: 500 };
  act(() => onObservedResize?.([], {} as ResizeObserver));
  expect(view.get().position).toEqual({ left: 672, top: 192 });
  vi.stubGlobal('innerWidth', 480);
  vi.stubGlobal('innerHeight', 800);
  act(() => void window.dispatchEvent(new Event('resize')));
  expect(view.get().position).toEqual({ left: 152, top: 292 });
  view.rerender('frame-2');
  expect(view.get().position).toEqual({ left: 100, top: 120 });
  expect(disconnect).toHaveBeenCalled();
});

it('falls back to scaled offset and default dimensions when rect or element is missing', () => {
  vi.stubGlobal('innerWidth', 600);
  vi.stubGlobal('innerHeight', 400);
  vi.stubGlobal('ResizeObserver', undefined);
  const view = mountDrag({ left: 40, top: 40 }, 'scaled');
  view.popover.style.setProperty('--sniptale-content-ui-scale', '0.5');
  Object.defineProperty(view.popover, 'offsetWidth', { configurable: true, value: 300 });
  Object.defineProperty(view.popover, 'offsetHeight', { configurable: true, value: 200 });
  firePointer(view.header, 'pointerdown', { clientX: 50, clientY: 50 });
  firePointer(view.header, 'pointermove', { clientX: -400, clientY: -400 });
  expect(view.get().position).toEqual({ left: 4, top: 4 });
  firePointer(view.header, 'pointermove', { clientX: 900, clientY: 900 });
  expect(view.get().position).toEqual({ left: 446, top: 296 });
  firePointer(view.header, 'pointerup');
  vi.stubGlobal('innerHeight', 500);
  vi.stubGlobal('ResizeObserver', vi.fn());
  view.rerender('detached', { current: null });
  firePointer(view.header, 'pointerdown', { clientX: 50, clientY: 50 });
  firePointer(view.header, 'pointermove', { clientX: 900, clientY: 900 });
  expect(view.get().position).toEqual({ left: 192, top: 92 });
});
