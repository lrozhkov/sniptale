// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductSaveDialogPreviews } from './design-system';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function changeInputValue(input: HTMLInputElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (!valueSetter) {
    throw new Error('Expected native HTMLInputElement value setter');
  }

  act(() => {
    valueSetter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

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

describe('buildProductSaveDialogPreviews', () => {
  it('builds a live save dialog preview with filename editing, folder switching, and reopen', () => {
    const previews = buildProductSaveDialogPreviews('en');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(previews).toHaveLength(1);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.modal-shell',
        variantId: 'save-dialog',
        previewId: 'product.ui.modal-shell.save-dialog',
      })
    );

    const input = container?.querySelector<HTMLInputElement>('#save-dialog-filename');
    const presetButton = container?.querySelector<HTMLButtonElement>('.sniptale-save-dialog-item');
    const systemButton = container?.querySelector<HTMLButtonElement>(
      '.sniptale-save-dialog-system'
    );
    const status = () => container?.querySelector<HTMLDivElement>('[role="status"]');

    expect(input?.value).toBe('Screenshot.png');
    expect(presetButton?.getAttribute('data-selected')).toBe('true');
    expect(systemButton?.getAttribute('data-selected')).toBeNull();
    expect(status()?.textContent).toContain('Project folder (/design/reports)');
    expect(status()?.textContent).toContain('Screenshot.png');

    if (!input) {
      throw new Error('Expected save dialog filename input');
    }

    changeInputValue(input, 'release-note.png');
    expect(input.value).toBe('release-note.png');
    expect(status()?.textContent).toContain('release-note.png');

    act(() => {
      systemButton?.click();
    });
    expect(systemButton?.getAttribute('data-selected')).toBe('true');
    expect(presetButton?.getAttribute('data-selected')).toBeNull();
    expect(status()?.textContent).toContain('Other folder');

    act(() => {
      presetButton?.click();
    });
    expect(presetButton?.getAttribute('data-selected')).toBe('true');

    const closeButton = container?.querySelector<HTMLButtonElement>('.sniptale-modal-close');
    act(() => {
      closeButton?.click();
    });

    expect(container?.querySelector('[role="dialog"]')).toBeNull();
    const reopenButton = container?.querySelector<HTMLButtonElement>('button');
    expect(reopenButton?.textContent).toBe('Reopen dialog');

    act(() => {
      reopenButton?.click();
    });

    expect(container?.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container?.querySelector<HTMLInputElement>('#save-dialog-filename')?.value).toBe(
      'release-note.png'
    );
  });

  it('localizes the live save dialog preview and reopen trigger for Russian', () => {
    const previews = buildProductSaveDialogPreviews('ru');

    act(() => {
      root?.render(previews[0]!.preview);
    });

    expect(container?.textContent).toContain('Другая папка');
    const clearButton = container?.querySelector<HTMLButtonElement>('.sniptale-save-dialog-clear');
    expect(clearButton?.getAttribute('aria-label')).toBe('Очистить имя файла');

    act(() => {
      container?.querySelector<HTMLButtonElement>('.sniptale-modal-close')?.click();
    });

    expect(container?.querySelector<HTMLButtonElement>('button')?.textContent).toBe(
      'Открыть снова'
    );
  });
});
