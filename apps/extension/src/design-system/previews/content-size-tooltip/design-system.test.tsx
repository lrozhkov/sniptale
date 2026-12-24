// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContentSizeTooltipSharedPreviews } from './design-system';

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

describe('buildContentSizeTooltipSharedPreviews', () => {
  it('builds the canonical floating preview with local sizing and inherited theme', () => {
    const previews = buildContentSizeTooltipSharedPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(1);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'shared.ui.content-size-tooltip',
        previewId: 'shared.ui.content-size-tooltip.floating',
        variantId: 'floating',
      })
    );
    expect(container?.querySelector('[data-ui="design-system.preview-frame"]')).not.toBeNull();
    expect(
      container?.querySelector('.sniptale-content-size-tooltip')?.getAttribute('data-theme')
    ).toBeNull();
    const input = container?.querySelector('input');
    const plus = container?.querySelector<HTMLButtonElement>('button[aria-label="Increase width"]');
    expect(input?.value).toBe('640');
    act(() => plus?.click());
    expect(input?.value).toBe('641');
    expect(container?.textContent).toContain('Apply');
  });
});
it('preserves accepted dimensions and allows independent sizing after unlocking', () => {
  act(() => {
    root?.render(buildContentSizeTooltipSharedPreviews('en')[0]!.preview);
  });
  const click = (name: string) => {
    const button = Array.from(container!.querySelectorAll('button')).find(
      (node) => node.getAttribute('aria-label') === name || node.textContent === name
    );
    expect(button).toBeDefined();
    act(() => button!.click());
  };
  const values = () => Array.from(container!.querySelectorAll('input'), (input) => input.value);
  click('Increase height');
  expect(values()).toEqual(['642', '361']);
  click('Decrease height');
  click('Keep aspect ratio');
  click('Decrease width');
  expect(values()).toEqual(['639', '360']);
  click('Apply');
  click('Increase height');
  expect(values()).toEqual(['639', '361']);
  click('Close');
  expect(values()).toEqual(['639', '360']);
  click('Keep aspect ratio');
  click('Increase height');
  expect(values()).toEqual(['641', '361']);
});
