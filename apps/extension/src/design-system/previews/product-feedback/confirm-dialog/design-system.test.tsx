// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProductConfirmDialogPreviews } from './design-system';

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

describe('buildProductConfirmDialogPreviews', () => {
  it('builds distinct default and danger confirm dialog previews with canonical keys', () => {
    const previews = buildProductConfirmDialogPreviews('en');

    expect(previews).toHaveLength(2);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.confirm-dialog',
        variantId: 'default',
        previewId: 'product.ui.confirm-dialog.default',
      })
    );
    expect(previews[1]).toEqual(
      expect.objectContaining({
        componentId: 'product.ui.confirm-dialog',
        variantId: 'danger',
        previewId: 'product.ui.confirm-dialog.danger',
      })
    );

    act(() => {
      root?.render(previews[0]!.preview);
    });
    const defaultTitle = container?.querySelector('.sniptale-confirm-title')?.textContent;
    const defaultConfirm = container?.querySelector<HTMLButtonElement>(
      '[data-confirm-action="confirm"]'
    );
    expect(defaultConfirm?.getAttribute('data-confirm-tone')).toBe('primary');

    act(() => {
      root?.render(previews[1]!.preview);
    });
    const dangerTitle = container?.querySelector('.sniptale-confirm-title')?.textContent;
    const dangerConfirm = container?.querySelector<HTMLButtonElement>(
      '[data-confirm-action="confirm"]'
    );
    expect(dangerConfirm?.getAttribute('data-confirm-tone')).toBe('danger');
    expect(dangerTitle).not.toBe(defaultTitle);
  });

  it('handles local confirm, cancel and reopen interactions inside the preview', () => {
    const previews = buildProductConfirmDialogPreviews('en');

    act(() => {
      root?.render(previews[1]!.preview);
    });

    const confirmButton = container?.querySelector<HTMLButtonElement>(
      '[data-confirm-action="confirm"]'
    );
    expect(confirmButton).not.toBeNull();

    act(() => {
      confirmButton?.click();
    });
    expect(container?.querySelector('[data-confirm-preview-state="confirmed"]')).not.toBeNull();
    expect(container?.querySelector('.sniptale-confirm-dialog')).toBeNull();

    const reopenButton = container?.querySelector<HTMLButtonElement>('button');
    act(() => {
      reopenButton?.click();
    });
    expect(container?.querySelector('.sniptale-confirm-dialog')).not.toBeNull();

    const cancelButton = container?.querySelector<HTMLButtonElement>(
      '[data-confirm-action="cancel"]'
    );
    act(() => {
      cancelButton?.click();
    });
    expect(container?.querySelector('[data-confirm-preview-state="cancelled"]')).not.toBeNull();
  });
});
