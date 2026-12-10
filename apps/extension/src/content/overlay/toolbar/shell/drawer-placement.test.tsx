// @vitest-environment jsdom

import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { resolveToolbarDrawerPlacement, useToolbarDrawerGeometry } from './drawer-placement';

it('accommodates the drawer without replacing the original position', () => {
  const preferredLeft = 480;
  expect(resolveToolbarDrawerPlacement(preferredLeft, null)).toEqual({
    left: preferredLeft,
    maxWidth: undefined,
  });
  expect(resolveToolbarDrawerPlacement(preferredLeft, { left: 760, toolbarWidth: 600 })).toEqual({
    left: 152,
    maxWidth: undefined,
  });
  expect(resolveToolbarDrawerPlacement(preferredLeft, { left: 450, toolbarWidth: 600 })).toEqual({
    left: 0,
    maxWidth: 442,
  });
  expect(resolveToolbarDrawerPlacement(preferredLeft, null).left).toBe(preferredLeft);
});

it('observes mounted drawer geometry, updates on resize, and restores on removal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const drawer = document.createElement('aside');
  drawer.dataset['ui'] = 'content.ai-drawer';
  let drawerLeft = 760;
  drawer.getBoundingClientRect = () => new DOMRect(drawerLeft, 0, 520, 720);
  const bounds = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(480, 5, 600, 50));
  function Harness() {
    const ref = useRef<HTMLDivElement>(null);
    const geometry = useToolbarDrawerGeometry(ref);
    const placement = resolveToolbarDrawerPlacement(480, geometry);
    return <div ref={ref} data-left={placement.left} data-width={placement.maxWidth} />;
  }
  try {
    act(() => root.render(<Harness />));
    expect(host.firstElementChild?.getAttribute('data-left')).toBe('480');
    await act(async () => document.body.append(drawer));
    expect(host.firstElementChild?.getAttribute('data-left')).toBe('152');
    drawerLeft = 450;
    act(() => window.dispatchEvent(new Event('resize')));
    expect(host.firstElementChild?.getAttribute('data-left')).toBe('0');
    expect(host.firstElementChild?.getAttribute('data-width')).toBe('442');
    await act(async () => drawer.remove());
    expect(host.firstElementChild?.getAttribute('data-left')).toBe('480');
    expect(host.firstElementChild?.hasAttribute('data-width')).toBe(false);
  } finally {
    act(() => root.unmount());
    drawer.remove();
    host.remove();
    bounds.mockRestore();
    vi.unstubAllGlobals();
  }
});
