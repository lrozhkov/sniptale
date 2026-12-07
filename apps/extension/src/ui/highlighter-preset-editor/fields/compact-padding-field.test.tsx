// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompactBorderPaddingSpoiler, formatBorderPaddingSummary } from './compact-padding-field';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function setInputValue(element: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('formatBorderPaddingSummary', () => {
  it('formats uniform, axis-paired, and 4-side padding concisely', () => {
    expect(formatBorderPaddingSummary({ top: 0, right: 0, bottom: 0, left: 0 })).toBe('0 px');
    expect(formatBorderPaddingSummary({ top: 4, right: 8, bottom: 4, left: 8 })).toBe('4/8 px');
    expect(formatBorderPaddingSummary({ top: 2, right: 4, bottom: 6, left: 8 })).toBe('2/4/6/8 px');
  });
});

describe('CompactBorderPaddingSpoiler', () => {
  it('renders live summary and toggles between uniform and 2-up per-side pairs', async () => {
    const onChange = vi.fn();
    await act(async () => {
      root?.render(
        <CompactBorderPaddingSpoiler
          onChange={onChange}
          padding={{ top: 4, right: 4, bottom: 4, left: 4 }}
        />
      );
    });

    const summary = container?.querySelector(
      '[data-ui="highlighter.editor.padding-spoiler"] .sniptale-disclosure-value'
    );
    expect(summary?.textContent).toBe('4 px');

    await act(async () => {
      container
        ?.querySelector<HTMLElement>('[data-ui="highlighter.editor.padding-spoiler"] > summary')
        ?.click();
    });
    expect(container?.querySelectorAll('[data-padding-side]')).toHaveLength(1);

    await act(async () => {
      container?.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click();
    });
    expect(container?.querySelector('[data-padding-axis="vertical"]')).not.toBeNull();
    expect(container?.querySelector('[data-padding-axis="horizontal"]')).not.toBeNull();
    expect(container?.querySelectorAll('[data-padding-side]')).toHaveLength(4);

    const rightInput = container?.querySelector<HTMLInputElement>(
      '[data-padding-side="right"] input'
    );
    expect(rightInput).not.toBeNull();
    await act(async () => {
      rightInput?.focus();
      setInputValue(rightInput!, '12');
      rightInput?.blur();
    });
    expect(onChange).toHaveBeenCalledWith({ top: 4, right: 12, bottom: 4, left: 4 });

    await act(async () => {
      container?.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click();
    });
    expect(onChange).toHaveBeenLastCalledWith({ top: 4, right: 4, bottom: 4, left: 4 });
  });
});
