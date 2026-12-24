// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductFormControlsPreviews } from './design-system';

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

function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('buildProductFormControlsPreviews', () => {
  it('builds the canonical product form controls preview set', () => {
    const previews = buildProductFormControlsPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    const input = container?.querySelector<HTMLInputElement>('input');

    expect(previews).toHaveLength(6);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.form-controls',
        variantId: 'input',
        previewId: 'product.ui.form-controls.input',
      })
    );
    expect(input?.value).toBeTruthy();
  });

  it('updates interactive form control previews through local state', () => {
    const previews = buildProductFormControlsPreviews('en');
    const byVariant = new Map(previews.map((item) => [item.variantId, item.preview]));

    act(() => {
      root?.render(byVariant.get('input'));
    });
    const input = container?.querySelector<HTMLInputElement>('input');
    expect(input?.readOnly).toBe(false);
    act(() => {
      if (input) setNativeValue(input, 'custom.example');
    });
    expect(input?.value).toBe('custom.example');

    act(() => {
      root?.render(byVariant.get('textarea'));
    });
    const textarea = container?.querySelector<HTMLTextAreaElement>('textarea');
    expect(textarea?.readOnly).toBe(false);
    act(() => {
      if (textarea) setNativeValue(textarea, 'Updated prompt copy');
    });
    expect(textarea?.value).toBe('Updated prompt copy');

    act(() => {
      root?.render(byVariant.get('checkbox'));
    });
    const checkbox = container?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(checkbox?.checked).toBe(true);
    act(() => {
      checkbox?.click();
    });
    expect(checkbox?.checked).toBe(false);

    act(() => {
      root?.render(byVariant.get('select'));
    });
    const selectTrigger = container?.querySelector<HTMLButtonElement>(
      '[data-ui="shared.ui.product-select"] button'
    );
    expect(selectTrigger?.textContent).toContain('Preset A');
    act(() => {
      selectTrigger?.click();
    });
    const presetBOption = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')
    ).find((option) => option.textContent?.includes('Preset B'));
    act(() => {
      presetBOption?.click();
    });
    expect(selectTrigger?.textContent).toContain('Preset B');

    act(() => {
      root?.render(byVariant.get('range'));
    });
    const range = container?.querySelector<HTMLInputElement>('input[type="range"]');
    expect(range?.value).toBe('72');
    expect(container?.textContent).toContain('72%');
    act(() => {
      if (range) setNativeValue(range, '40');
    });
    expect(range?.value).toBe('40');
    expect(container?.textContent).toContain('40%');
  });
});
