// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductDropdownMenuPreviews } from './design-system';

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

describe('buildProductDropdownMenuPreviews', () => {
  it('builds the canonical dropdown menu preview set', () => {
    const previews = buildProductDropdownMenuPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(2);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.dropdown-menu',
        variantId: 'default',
        previewId: 'product.ui.dropdown-menu.default',
      })
    );
    const click = (selector: string) =>
      act(() => container!.querySelector<HTMLButtonElement>(selector)!.click());
    expect(container?.textContent).toContain('Duplicate');
    click('.sniptale-dropdown-item');
    expect(container?.textContent).toContain('Clip 2');
    expect(container?.querySelector('.sniptale-dropdown-menu')).toBeNull();
    click('[aria-expanded]');
    click('.danger');
    click('[aria-expanded]');
    click('.danger');
    expect(container?.textContent).toContain('Restore');
    click('button');
    expect(container?.textContent).toContain('Clip 1');
    act(() => root?.render(previews[1]!.preview));
    expect(
      container?.querySelectorAll('.sniptale-command-menu .sniptale-dropdown-section')
    ).toHaveLength(2);
    click('[role="menuitemcheckbox"]');
    expect(
      container?.querySelector('[role="menuitemcheckbox"]')?.getAttribute('aria-checked')
    ).toBe('false');
    click('.sniptale-dropdown-emphasis');
    expect(container?.textContent).toContain('Back to menu');
    click('button');
    expect(container?.textContent).toContain('Export');
  });
});
