// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductGlassControlsPreviews } from './design-system';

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

describe('buildProductGlassControlsPreviews', () => {
  it('builds the canonical glass controls preview set without unused variants', () => {
    const previews = buildProductGlassControlsPreviews('en');
    const variantIds = previews.map((item) => item.variantId);

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(9);
    expect(variantIds).toEqual([
      'chip',
      'icon-button',
      'input',
      'preset-list',
      'color-trigger',
      'bold-button',
      'arrow-grid',
      'row',
      'dim-marker',
    ]);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.glass-controls',
        variantId: 'chip',
        previewId: 'product.ui.glass-controls.chip',
      })
    );
    expect(container?.textContent).toContain('Numbers');
    expect(container?.textContent).not.toContain('Active');
  });

  it('supports live local interaction across glass control previews', () => {
    const previews = buildProductGlassControlsPreviews('en');
    const findPreview = (variantId: string) =>
      previews.find((item) => item.variantId === variantId)!.preview;

    act(() => {
      root?.render(findPreview('chip'));
    });
    const chips = container!.querySelectorAll<HTMLButtonElement>('.sniptale-glass-chip');
    expect(chips[0]?.className).toContain('sniptale-glass-chip--active');
    act(() => {
      chips[1]?.click();
    });
    expect(chips[0]?.className).not.toContain('sniptale-glass-chip--active');
    expect(chips[1]?.className).toContain('sniptale-glass-chip--active');

    act(() => {
      root?.render(findPreview('input'));
    });
    const input = container!.querySelector<HTMLInputElement>('.sniptale-glass-input');
    expect(input?.readOnly).toBe(false);
    expect(input?.classList.contains('sniptale-input')).toBe(true);
    expect(input?.getAttribute('placeholder')).toBe('Search effects');
    expect(container?.querySelector('.sniptale-glass-mini-button')).toBeNull();

    act(() => {
      root?.render(findPreview('color-trigger'));
    });
    expect(container?.querySelector('.sniptale-glass-color-control')).toBeNull();
    expect(container?.querySelector('.sniptale-glass-color-palette')).not.toBeNull();
    const swatches = container!.querySelectorAll<HTMLButtonElement>('.sniptale-glass-color-option');
    expect(swatches).toHaveLength(4);
    expect(swatches[0]?.className).toContain('sniptale-glass-color-option--active');
    act(() => {
      swatches[1]?.click();
    });
    expect(swatches[0]?.className).not.toContain('sniptale-glass-color-option--active');
    expect(swatches[1]?.className).toContain('sniptale-glass-color-option--active');
    act(() => {
      swatches[3]?.click();
    });
    expect(swatches[1]?.className).not.toContain('sniptale-glass-color-option--active');
    expect(swatches[3]?.className).toContain('sniptale-glass-color-option--active');
    expect(swatches[3]?.getAttribute('aria-pressed')).toBe('true');
  });

  it('uses meaningful localized copy without placeholder labels', () => {
    for (const locale of ['en', 'ru'] as const) {
      const previews = buildProductGlassControlsPreviews(locale);
      for (const item of previews) {
        act(() => {
          root?.render(item.preview);
        });
        const text = container?.textContent ?? '';
        expect(text).not.toMatch(/Preset [AB]|Активно|Обычный|\bActive\b|\bDefault\b/);
      }
    }
  });
});

it.each(['chip', 'icon-button', 'preset-list', 'arrow-grid'])(
  'moves selection in %s without retaining the previous one',
  (variant) => {
    const preview = buildProductGlassControlsPreviews('en').find(
      (item) => item.variantId === variant
    );
    act(() => {
      root?.render(preview?.preview);
    });
    const buttons = container!.querySelectorAll<HTMLButtonElement>('button[aria-pressed]');
    expect(buttons.length).toBeGreaterThan(1);
    for (const button of [...Array.from(buttons), buttons[0]!]) {
      act(() => button.click());
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(container!.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
    }
  }
);

it('toggles bold-button locally without leaving the example', () => {
  const preview = buildProductGlassControlsPreviews('en').find(
    (item) => item.variantId === 'bold-button'
  );
  act(() => {
    root?.render(preview?.preview);
  });
  const button = container!.querySelector<HTMLButtonElement>('button')!;
  const before = button.getAttribute('aria-pressed');
  act(() => button.click());
  expect(button.getAttribute('aria-pressed')).not.toBe(before);
  act(() => button.click());
  expect(button.getAttribute('aria-pressed')).toBe(before);
});

it('clears the effect query on Escape', () => {
  const preview = buildProductGlassControlsPreviews('en').find(
    (item) => item.variantId === 'input'
  );
  act(() => {
    root?.render(preview?.preview);
  });
  const input = container!.querySelector('input')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, 'Shadow');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(input.value).toBe('Shadow');
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(input.value).toBe('');
});

it('keeps the row buttons and direct selection in sync at both limits', () => {
  const row = buildProductGlassControlsPreviews('en').find((item) => item.variantId === 'row');
  act(() => {
    root?.render(row?.preview);
  });
  const choices = container!.querySelectorAll<HTMLButtonElement>('[aria-pressed]');
  const steps = container!.querySelectorAll<HTMLButtonElement>('.sniptale-glass-mini-button');
  const select = (button: HTMLButtonElement, index: number) => {
    act(() => button.click());
    expect(choices[index]?.getAttribute('aria-pressed')).toBe('true');
    expect(container!.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1);
  };
  select(steps[0]!, 0);
  select(choices[1]!, 1);
  select(steps[1]!, 2);
  select(steps[1]!, 2);
  select(steps[0]!, 1);
});
