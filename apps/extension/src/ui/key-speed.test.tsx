// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { FocusSpeedControl, KeySpeedGraph } from './key-speed';

it('edits the outgoing speed inline and leaves Escape to the drawer outside a drag', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const back = vi.fn();
  const transform = { scale: 1.5, centerX: 0.5, centerY: 0.5 };
  const render = (transition: 'linear' | 'hold', to: number | null) =>
    act(() =>
      root.render(
        <div onKeyDown={back}>
          <FocusSpeedControl
            keys={[
              { family: 'zoom', id: 'a', at: 0, transform, transition },
              { family: 'zoom', id: 'b', at: 1, transform },
            ]}
            index={0}
            from={2}
            to={to}
            onChange={vi.fn()}
          />
        </div>
      )
    );
  try {
    render('linear', 3);
    const handles = host.querySelectorAll<HTMLButtonElement>('[role="slider"]');
    expect(handles).toHaveLength(2);
    expect(host.querySelector('button:not([role="slider"])')).toBeNull();
    act(() => {
      handles[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(back).toHaveBeenCalledOnce();
    render('hold', 3);
    expect(host.querySelector('[data-ui="key-speed-graph"]')).toBeNull();
    render('linear', null);
    expect(host.querySelector('[data-ui="key-speed-graph"]')).toBeNull();
    render('linear', 2);
    expect(host.querySelector('[data-ui="key-speed-graph"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it('commits once on release, cancels and refuses stale drags, and permits keyboard speed edits', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const commit = vi.fn();
  const interval = { name: 'X', from: 0, to: 3, speed: { start: 0.5, end: 1 }, commit };
  const render = () => act(() => root.render(<KeySpeedGraph interval={{ ...interval }} />));
  try {
    render();
    const start = host.querySelector<HTMLButtonElement>('[role=slider]')!;
    start.setPointerCapture = vi.fn();
    const pointer = (type: string, clientY: number) =>
      act(() => {
        start.dispatchEvent(
          new PointerEvent('pointer' + type, { pointerId: 1, clientY, bubbles: true })
        );
      });
    const key = (key: string) =>
      act(() => {
        start.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    pointer('down', 50);
    pointer('move', 10);
    expect(start.getAttribute('aria-valuenow')).toBe('100');
    key('Escape');
    pointer('up', 10);
    expect(start.getAttribute('aria-valuenow')).toBe('50');
    pointer('down', 50);
    render();
    pointer('up', 10);
    expect(commit).not.toHaveBeenCalled();
    pointer('down', 50);
    pointer('move', 39);
    pointer('up', 39);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith({ start: 1, end: 1 });
    key('Home');
    expect(commit).toHaveBeenLastCalledWith({ start: 0, end: 1 });
    expect(commit).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
