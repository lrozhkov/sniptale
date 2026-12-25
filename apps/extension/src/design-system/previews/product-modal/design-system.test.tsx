// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductModalPreviews } from './design-system';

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

describe('buildProductModalPreviews', () => {
  it('builds the canonical product modal preview set', () => {
    const previews = buildProductModalPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(6);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.modal-shell',
        variantId: 'default',
        previewId: 'product.ui.modal-shell.default',
      })
    );
    expect(container?.textContent).toContain('Continue');
    const dialog = container?.querySelector<HTMLElement>('[role="dialog"]');
    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(container?.querySelector('[role="dialog"]')).not.toBeNull();
    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container?.querySelector('[role="dialog"]')).toBeNull();
  });
});

it('edits the compact field, reopens a fresh form and toggles layouts', () => {
  const examples = buildProductModalPreviews('en');
  const click = (selector: string) =>
    act(() => container!.querySelector<HTMLButtonElement>(selector)!.click());
  act(() => root?.render(examples[1]!.preview));
  const input = container!.querySelector('input')!;
  expect(input.readOnly).toBe(false);
  input.value = 'updated';
  click('button[type="submit"]');
  expect(container!.querySelector('input')).toBeNull();
  click('button');
  expect(container!.querySelector('input')!.value).toBe(input.defaultValue);
  act(() => root?.render(examples[5]!.preview));
  click('button:last-child');
  expect(container!.querySelector('button:last-child')!.getAttribute('aria-pressed')).toBe('true');
  click('button:first-child');
  expect(container!.querySelector('button:first-child')!.getAttribute('aria-pressed')).toBe('true');
});
