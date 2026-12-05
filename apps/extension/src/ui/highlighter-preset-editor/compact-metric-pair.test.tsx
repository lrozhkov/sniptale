// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectorLayout } from '../compact-inspector-controls/layout';
import { CompactMetricPair } from './compact-metric-pair';

function setMetric(element: HTMLElement, property: 'clientWidth' | 'scrollWidth', value: number) {
  Object.defineProperty(element, property, { configurable: true, value });
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('CompactMetricPair', () => {
  it('renders both cells with InspectorParameterRow label typography on a 2-column row', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <InspectorLayout>
          <CompactMetricPair
            ariaLabel="Border geometry"
            first={{
              control: <input aria-label="Thickness" defaultValue="2" />,
              label: 'Thickness',
            }}
            second={{ control: <input aria-label="Radius" defaultValue="6" />, label: 'Radius' }}
          />
        </InspectorLayout>
      )
    );

    const group = host.querySelector<HTMLElement>(
      '[data-ui="shared.highlighter-preset-editor.compact-metric-pair"]'
    );
    expect(group?.getAttribute('role')).toBe('group');
    expect(group?.getAttribute('aria-label')).toBe('Border geometry');
    expect(group?.className).toContain('grid-cols-2');
    expect(group?.className).toContain('px-2');
    expect(group?.className).toContain('gap-2');

    const firstCell = host.querySelector<HTMLElement>('[data-metric-slot="first"]');
    const secondCell = host.querySelector<HTMLElement>('[data-metric-slot="second"]');
    expect(firstCell?.textContent).toContain('Thickness');
    expect(secondCell?.textContent).toContain('Radius');
    for (const cell of [firstCell, secondCell]) {
      expect(cell?.className).toContain('gap-2');
      expect(cell?.className).toContain('items-center');
      expect(cell?.className).toContain('min-h-[var(--sniptale-parameter-control-height,32px)]');
      const label = cell?.querySelector<HTMLSpanElement>(':scope > span');
      expect(label?.className).toEqual(
        expect.stringContaining('sniptale-interface-label min-w-0 truncate cursor-default')
      );
      expect(label?.className).toContain('text-[13px] leading-[18px] font-normal');
      expect(label?.className).toContain('text-[var(--sniptale-color-text-secondary)]');
      expect(label?.className).not.toMatch(/font-(medium|semibold|bold)|shrink-0/);
    }

    expect(host.querySelector('[data-metric-slot="first"] [title]')).toBeNull();
    expect(host.querySelector('[data-metric-slot="second"] [title]')).toBeNull();
    expect(host.querySelectorAll('input')).toHaveLength(2);

    act(() => root.unmount());
  });

  it('shows native tooltip on metric labels only when truncated', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverStub implements ResizeObserver {
        constructor(callback: ResizeObserverCallback) {
          callbacks.push(callback);
        }
        disconnect() {}
        observe() {}
        unobserve() {}
      }
    );

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <InspectorLayout>
          <CompactMetricPair
            first={{ control: <input aria-label="Толщина" defaultValue="2" />, label: 'Толщина' }}
            second={{
              control: <input aria-label="Скругление" defaultValue="6" />,
              label: 'Скругление',
            }}
          />
        </InspectorLayout>
      )
    );

    const secondLabel = host.querySelector<HTMLSpanElement>('[data-metric-slot="second"] > span');
    if (!secondLabel) throw new Error('Expected second metric label');
    setMetric(secondLabel, 'clientWidth', 48);
    setMetric(secondLabel, 'scrollWidth', 96);
    act(() => callbacks.forEach((cb) => cb([], {} as ResizeObserver)));
    expect(secondLabel.title).toBe('Скругление');

    setMetric(secondLabel, 'scrollWidth', 40);
    act(() => callbacks.forEach((cb) => cb([], {} as ResizeObserver)));
    expect(secondLabel.hasAttribute('title')).toBe(false);

    act(() => root.unmount());
  });
});
