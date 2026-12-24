// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildContentToolbarSharedPreviews } from './design-system';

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

describe('buildContentToolbarSharedPreviews', () => {
  it('builds the canonical content toolbar previews', () => {
    const previews = buildContentToolbarSharedPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(1);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'shared.ui.content-toolbar',
        variantId: 'shell',
        previewId: 'shared.ui.content-toolbar.shell',
      })
    );
    const buttons = () => Array.from(container!.querySelectorAll('button'));
    const click = (i: number) => act(() => buttons()[i]!.click());
    expect(buttons()).toHaveLength(4);
    click(0);
    expect(buttons()[0]?.getAttribute('aria-pressed')).toBe('true');
    click(1);
    expect(buttons()[1]?.getAttribute('aria-pressed')).toBe('true');
    click(2);
    expect(buttons()[0]?.getAttribute('aria-pressed')).toBe('true');
    click(3);
    expect(buttons()).toHaveLength(1);
    click(0);
    expect(buttons()).toHaveLength(4);
    expect(container?.innerHTML).toContain('shared.ui.content-toolbar');
  });
});
