// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductGlassToolbarPreviews } from './design-system';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('buildProductGlassToolbarPreviews', () => {
  it('builds the canonical glass toolbar preview set', () => {
    const previews = buildProductGlassToolbarPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(1);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.glass-toolbar',
        variantId: 'default',
        previewId: 'product.ui.glass-toolbar.default',
      })
    );
    const button = container?.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Bold');
    expect(button?.getAttribute('aria-pressed')).toBe('false');
    act(() => button?.click());
    const click = (n: number) => act(() => container!.querySelectorAll('button')[n]!.click());
    click(1);
    expect(container?.querySelector('span')?.style.fontStyle).toBe('normal');
    click(2);
    expect(container?.textContent).toContain('Restore caption');
    click(0);
    expect(container?.textContent).toContain('Frame caption');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
  });
});
