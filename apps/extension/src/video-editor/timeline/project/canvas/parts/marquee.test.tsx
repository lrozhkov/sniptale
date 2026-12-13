// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useTimelineMarquee } from './marquee';

it('selects intersecting clips on release, consumes the click and cancels on Escape', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const select = vi.fn();
  function Harness() {
    const box = useTimelineMarquee('project', select);
    return (
      <div onPointerDown={box.begin} onClick={box.consumeClick} data-track-lane-id="lane">
        <div data-project-timeline-clip="a" />
        <div data-project-timeline-clip="b" />
        {box.overlay}
      </div>
    );
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(<Harness />));
    const canvas = host.firstElementChild as HTMLElement;
    Object.defineProperties(canvas, { clientWidth: { value: 300 }, clientHeight: { value: 200 } });
    Array.from(canvas.children)
      .slice(0, 2)
      .forEach((el, i) => {
        el.getBoundingClientRect = () => new DOMRect(30 + 150 * i, 60, 30, 20);
      });
    const drag = (x: number) => {
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', { clientX: 10, clientY: 45, ctrlKey: true, bubbles: true })
      );
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: 100 }));
    };
    const overlay = canvas.lastElementChild as HTMLElement;
    drag(240);
    expect(overlay.hidden).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(overlay.hidden).toBe(true);
    expect(select).not.toHaveBeenCalled();
    drag(160);
    window.dispatchEvent(new PointerEvent('pointerup'));
    expect(select).toHaveBeenCalledWith('a', { kind: 'marquee', clipIds: ['a'] });
    const click = () =>
      canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(click()).toBe(false);
    expect(click()).toBe(true);
    drag(240);
    window.dispatchEvent(new PointerEvent('pointerup'));
    expect(select).toHaveBeenLastCalledWith('a', { kind: 'marquee', clipIds: ['a', 'b'] });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
