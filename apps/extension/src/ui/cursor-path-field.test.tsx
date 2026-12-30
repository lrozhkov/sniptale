// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { CursorMotion } from '../features/video/project/cursor-motion';
import { CursorPathField } from './cursor-path-field';

it('commits only completed drags on the current cursor path and keeps holds disconnected', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const move = vi.fn(),
    select = vi.fn();
  const motion: CursorMotion = {
    id: 'motion',
    start: 0,
    end: 3,
    enabled: true,
    shape: 'arrow',
    size: 32,
    color: '#000000',
    outline: '#ffffff',
    shadow: false,
    easing: 'smooth',
    points: [
      { id: 'p0', at: 0, x: 0.25, y: 0.25 },
      { id: 'p1', at: 0.5, x: 0.75, y: 0.5, easing: 'hold' },
      { id: 'p2', at: 1, x: 1, y: 0.5 },
    ],
  };
  const render = (source = motion, disabled = false) =>
    act(() =>
      root.render(
        <CursorPathField
          label="Path"
          motion={source}
          name={(i) => 'Point ' + i}
          disabled={disabled}
          onSelect={select}
          onChange={move}
        />
      )
    );
  try {
    render();
    const first = host.querySelector('button')!;
    const curve = host.querySelector('path[stroke="currentColor"]')!;
    expect(curve.getAttribute('d')).toMatch(/^M25 25 C.+ M100 50$/);
    first.setPointerCapture = vi.fn();
    first.parentElement!.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
    const fire = (type: string, x = 50, y = 25, pointerId = 1) =>
      act(() => {
        first.dispatchEvent(
          new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId, button: 0 })
        );
      });
    const click = () =>
      act(() => {
        first.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
    fire('pointerdown');
    fire('pointerup');
    click();
    expect(select).toHaveBeenCalledExactlyOnceWith(0);
    fire('pointerdown');
    fire('pointermove', 90, 75);
    expect(curve.getAttribute('d')).toMatch(/^M45 75 /);
    fire('pointerup', 100, 80, 2);
    expect(move).not.toHaveBeenCalled();
    fire('pointerup', 110, 99);
    click();
    expect(move).toHaveBeenCalledExactlyOnceWith('p0', { x: 0.55, y: 0.99 });
    expect(select).toHaveBeenCalledTimes(1);
    move.mockClear();
    for (const cancel of [
      () => fire('pointercancel'),
      () => fire('lostpointercapture'),
      () =>
        act(() => {
          first.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
        }),
      () => render({ ...motion, points: motion.points.slice(0, 2) }),
      () => render(motion, true),
    ]) {
      render();
      fire('pointerdown');
      fire('pointermove', 135, 60);
      cancel();
      fire('pointerup', 135, 60);
      expect(move).not.toHaveBeenCalled();
    }
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
