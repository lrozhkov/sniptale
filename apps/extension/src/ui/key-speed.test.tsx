// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { KeySpeedGraph } from './key-speed';

it('commits once on release, cancels and refuses stale drags, and permits keyboard speed edits', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const commit = vi.fn(),
    close = vi.fn();
  const interval = { name: 'X', from: 0, to: 3, speed: { start: 0.5, end: 1 }, commit, close };
  const render = () => act(() => root.render(<KeySpeedGraph wide interval={{ ...interval }} />));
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
    key('Escape');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
