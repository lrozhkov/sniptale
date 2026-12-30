// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useReviewWorkspaceColor } from './workspace-color';

const changes = vi.hoisted(() => new Set<() => void>());
vi.mock('../../ui/theme', () => ({
  subscribeAppTheme(listener: () => void) {
    changes.add(listener);
    return () => changes.delete(listener);
  },
}));

it('updates the automatic color within a mode without committing or cancelling a live preview', () => {
  const host = document.createElement('div');
  document.body.append(host);
  document.body.dataset['theme'] = 'dark';
  const root = createRoot(host);
  const change = vi.fn();
  let control!: ReturnType<typeof useReviewWorkspaceColor>;
  function Harness() {
    const container = useRef<HTMLDivElement>(null);
    control = useReviewWorkspaceColor(container, undefined, change);
    return (
      <div
        ref={container}
        style={{ '--sniptale-color-surface-canvas': '#11191b' } as React.CSSProperties}
      />
    );
  }
  try {
    act(() => root.render(<Harness />));
    expect(control.value).toBe('#11191bff');
    act(() => control.preview('#887766'));
    expect(control.canReset).toBe(false);
    const surface = host.querySelector('div')!;
    surface.style.setProperty('--sniptale-color-surface-canvas', '#2f2031');
    act(() => changes.forEach((notify) => notify()));
    expect(control.value).toBe('#2f2031ff');
    expect(control.style['--sniptale-review-workspace-color']).toBe('#887766ff');
    act(() => control.cancel());
    expect(control.style['--sniptale-review-workspace-color']).toBeUndefined();
    expect(control.value).toBe('#2f2031ff');
    expect(change).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    delete document.body.dataset['theme'];
    host.remove();
  }
  expect(changes.size).toBe(0);
});

it('resolves the automatic workspace color after the initial mode choice', () => {
  const host = document.createElement('div');
  document.body.append(host);
  document.body.dataset['theme'] = 'light';
  const root = createRoot(host);
  const change = vi.fn();
  let control!: ReturnType<typeof useReviewWorkspaceColor>;
  function Harness({ ready }: { ready: boolean }) {
    const container = useRef<HTMLDivElement>(null);
    control = useReviewWorkspaceColor(container, undefined, change, ready);
    return ready ? (
      <div
        ref={container}
        style={{ '--sniptale-color-surface-canvas': '#123456' } as React.CSSProperties}
      />
    ) : null;
  }
  try {
    act(() => root.render(<Harness ready={false} />));
    act(() => root.render(<Harness ready />));
    expect(control.value).toBe('#123456ff');
    expect(change).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    delete document.body.dataset['theme'];
  }
});

it('cancels previews on theme changes and resets only the current saved override', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  document.body.dataset['theme'] = 'light';
  const root = createRoot(host);
  const change = vi.fn();
  let control!: ReturnType<typeof useReviewWorkspaceColor>;
  function Harness() {
    const container = useRef<HTMLDivElement>(null);
    control = useReviewWorkspaceColor(container, { light: '#abcdefff' }, change);
    return (
      <div
        ref={container}
        style={{ '--sniptale-color-surface-canvas': '#123456' } as React.CSSProperties}
      />
    );
  }
  try {
    act(() => root.render(<Harness />));
    expect(change).not.toHaveBeenCalled();
    act(() => control.preview('#334455'));
    expect(control.style['--sniptale-review-workspace-color']).toBe('#334455ff');
    act(() => control.cancel());
    expect(control.style['--sniptale-review-workspace-color']).toBe('#abcdefff');
    act(() => control.preview('#334455'));
    await act(async () => {
      document.body.dataset['theme'] = 'dark';
    });
    expect(control.style['--sniptale-review-workspace-color']).toBeUndefined();
    expect(control.value).toBe('#123456ff');
    expect(control.canReset).toBe(false);
    act(() => control.reset());
    expect(change).not.toHaveBeenCalled();
    act(() => control.change('invalid'));
    expect(change).not.toHaveBeenCalled();
    act(() => control.change('#556677'));
    expect(change).toHaveBeenLastCalledWith('dark', '#556677ff');
    await act(async () => {
      document.body.dataset['theme'] = 'light';
    });
    expect(control.style['--sniptale-review-workspace-color']).toBe('#abcdefff');
    expect(control.canReset).toBe(true);
    act(() => control.reset());
    expect(change).toHaveBeenLastCalledWith('light', null);
  } finally {
    act(() => root.unmount());
    host.remove();
    delete document.body.dataset['theme'];
  }
});
