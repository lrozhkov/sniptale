// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildContentPopoverSharedPreviews } from './design-system';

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

function renderPreview(locale: 'en' | 'ru') {
  const previews = buildContentPopoverSharedPreviews(locale);
  act(() => {
    root?.render(previews[0]!.preview);
  });
  return previews;
}

describe('buildContentPopoverSharedPreviews', () => {
  it('builds a single live recording menu popover using real adapter and toolbar-menu geometry', () => {
    const previews = renderPreview('en');

    expect(previews).toHaveLength(1);
    expect(previews[0]).toEqual(
      expect.objectContaining({
        componentId: 'shared.ui.content-popover',
        variantId: 'popover',
        previewId: 'shared.ui.content-popover.popover',
      })
    );

    const frame = container?.querySelector<HTMLElement>('[data-ui="design-system.preview-frame"]');
    const popover = container?.querySelector<HTMLElement>('[data-ui="shared.ui.content-popover"]');
    const sections = container?.querySelectorAll('[data-ui="shared.ui.content-popover-section"]');

    expect(frame).not.toBeNull();
    expect(popover).not.toBeNull();
    expect(frame?.contains(popover!)).toBe(true);
    expect(sections?.length).toBe(2);
    expect(popover?.className).toContain('sniptale-content-popover--toolbar-menu');
    expect(popover?.className).toContain('sniptale-content-popover--compact');
    expect(popover?.className).toContain('sniptale-inspector-surface');
    expect(popover?.style.maxWidth).toBe('100%');
    expect(popover?.textContent).toContain('Recording menu');
    expect(popover?.textContent).toContain('Capture settings');
  });

  it('supports live recording controls, reset, and start/stop actions', () => {
    renderPreview('en');

    const screenOption = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === 'Screen'
    );
    const resetButton = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === 'Reset'
    );
    const startButton = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === 'Start recording'
    );
    const micSwitch = container!.querySelector<HTMLButtonElement>('[role="switch"]');

    expect(resetButton?.disabled).toBe(true);
    expect(micSwitch?.getAttribute('aria-checked')).toBe('true');

    act(() => {
      screenOption?.click();
      micSwitch?.click();
    });

    expect(resetButton?.disabled).toBe(false);
    expect(micSwitch?.getAttribute('aria-checked')).toBe('false');

    act(() => {
      resetButton?.click();
    });

    expect(resetButton?.disabled).toBe(true);
    expect(micSwitch?.getAttribute('aria-checked')).toBe('true');

    act(() => {
      startButton?.click();
    });

    expect(container?.textContent).toContain('Recording active');
    expect(container?.textContent).toContain('Stop recording');
  });

  it('closes via Escape or close button and restores focus to the toolbar trigger', () => {
    renderPreview('ru');

    const trigger = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Параметры записи"]'
    );
    const dialog = container!.querySelector<HTMLElement>('[role="dialog"]');
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(dialog).not.toBeNull();

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(container?.querySelector('[data-ui="shared.ui.content-popover"]')).toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    act(() => {
      trigger?.click();
    });

    expect(container?.querySelector('[data-ui="shared.ui.content-popover"]')).not.toBeNull();

    const closeButton = container!.querySelector<HTMLButtonElement>('button[aria-label="Закрыть"]');
    act(() => {
      closeButton?.click();
    });

    expect(container?.querySelector('[data-ui="shared.ui.content-popover"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
