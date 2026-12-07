// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CompactSubeditorRow } from './compact-subeditor-row';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('CompactSubeditorRow', () => {
  it('supports quick toggle and sheet trigger in popover sheet mode', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const onEnabledChange = vi.fn();
    const onOpenChange = vi.fn();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <CompactSubeditorRow
          active={false}
          configureLabel="Configure title"
          enabled
          label="Title"
          mode="sheet"
          onEnabledChange={onEnabledChange}
          onOpenChange={onOpenChange}
          summary="14 px"
        />
      )
    );

    expect(
      host.querySelector('[data-ui="shared.highlighter-preset-editor.compact-subeditor-summary"]')
        ?.textContent
    ).toBe('14 px');

    const switchEl = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
    act(() => switchEl.click());
    expect(onEnabledChange).toHaveBeenCalledWith(false);

    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"]'
    )!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    act(() => trigger.click());
    expect(onOpenChange).toHaveBeenCalledWith(true);

    act(() => root.unmount());
  });

  it('expands inline details with the same primitive pattern for Settings drawers', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <CompactSubeditorRow
          configureLabel="Configure badge"
          label="Badge"
          mode="inline-details"
          summary="Circle · 20 px"
        >
          <div data-testid="inline-badge-controls">Badge fields</div>
        </CompactSubeditorRow>
      )
    );

    expect(host.querySelector('[data-testid="inline-badge-controls"]')).toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"]'
    )!;
    act(() => trigger.click());
    expect(host.querySelector('[data-testid="inline-badge-controls"]')?.textContent).toBe(
      'Badge fields'
    );

    act(() => root.unmount());
  });

  it('exposes label and summary native tooltips only when clipped', () => {
    const callbacks: ResizeObserverCallback[] = [];
    class ResizeObserverStub implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }

      disconnect() {}
      observe() {}
      unobserve() {}
    }
    const setMetric = (
      element: HTMLElement,
      property: 'clientWidth' | 'scrollWidth',
      value: number
    ) => {
      Object.defineProperty(element, property, { configurable: true, value });
    };

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <CompactSubeditorRow
          configureLabel="Configure title"
          label="Callout title"
          mode="sheet"
          summary="14 px · Semibold"
        />
      )
    );

    const summaryHost = host.querySelector<HTMLElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-summary"]'
    )!;
    const summaryText = summaryHost.querySelector<HTMLElement>('span')!;
    const labelText = summaryHost.previousElementSibling as HTMLElement;
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-subeditor-trigger"]'
    )!;

    expect(labelText.textContent).toBe('Callout title');
    expect(labelText.hasAttribute('title')).toBe(false);
    expect(summaryHost.hasAttribute('title')).toBe(false);
    expect(summaryText.hasAttribute('title')).toBe(false);
    expect(trigger.getAttribute('aria-label')).toBe('Configure title');
    expect(trigger.getAttribute('title')).toBe('Configure title');

    setMetric(labelText, 'clientWidth', 60);
    setMetric(labelText, 'scrollWidth', 120);
    setMetric(summaryText, 'clientWidth', 50);
    setMetric(summaryText, 'scrollWidth', 110);
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });

    expect(labelText.getAttribute('title')).toBe('Callout title');
    expect(summaryText.getAttribute('title')).toBe('14 px · Semibold');

    setMetric(labelText, 'scrollWidth', 50);
    setMetric(summaryText, 'scrollWidth', 40);
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });

    expect(labelText.hasAttribute('title')).toBe(false);
    expect(summaryText.hasAttribute('title')).toBe(false);

    act(() => root.unmount());
  });
});
