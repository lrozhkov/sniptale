// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { canNavigateStandalone, useStandaloneNavigationBlock } from './standalone-navigation';

it('requires every mounted draft owner to release navigation and ignores disposed owners', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('MODE', 'standalone');
  const root = createRoot(document.createElement('div'));
  const input = document.body.appendChild(document.createElement('textarea'));
  let pending = true;
  function Owners({ editing }: { editing: boolean }) {
    useStandaloneNavigationBlock(editing);
    useStandaloneNavigationBlock(() => pending);
    return null;
  }
  try {
    act(() => root.render(<Owners editing />));
    expect(canNavigateStandalone()).toBe(false);
    pending = false;
    expect(canNavigateStandalone()).toBe(false);
    act(() => root.render(<Owners editing={false} />));
    expect(canNavigateStandalone()).toBe(true);
    input.focus();
    expect(canNavigateStandalone()).toBe(false);
    input.blur();
    pending = true;
    expect(canNavigateStandalone()).toBe(false);
    act(() => root.render(null));
    expect(canNavigateStandalone()).toBe(true);
  } finally {
    act(() => root.unmount());
    input.remove();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
import { observeNavigation } from './standalone-navigation';
it('reports vetoes once per change and releases after unmount', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('MODE', 'standalone');
  const root = createRoot(document.createElement('div'));
  const mark = vi.fn();
  const input = document.body.appendChild(document.createElement('textarea'));
  function Block() {
    useStandaloneNavigationBlock(true);
    return null;
  }
  const stop = observeNavigation(mark);
  try {
    await act(async () => root.render(<Block />));
    expect(mark).toHaveBeenLastCalledWith(true);
    input.focus();
    await act(async () => root.render(null));
    expect(mark).toHaveBeenLastCalledWith(true);
    input.blur();
    await Promise.resolve();
    expect(mark).toHaveBeenLastCalledWith(false);
  } finally {
    stop();
    act(() => root.unmount());
    input.remove();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
