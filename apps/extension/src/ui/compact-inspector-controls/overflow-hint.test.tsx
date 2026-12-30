// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SegmentedRow } from './controls';
import { InspectorLayout, InspectorParameterRow } from './layout';
import {
  OverflowHintScope,
  PresetNameWithOverflowHint,
  TextWithOverflowHint,
} from './overflow-hint';

let container: HTMLDivElement | null = null;
let observerCallback: ResizeObserverCallback | null = null;
let root: Root | null = null;

class ResizeObserverStub implements ResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    observerCallback = callback;
  }

  disconnect() {}
  observe() {}
  unobserve() {}
}

function setMetric(element: HTMLElement, property: 'clientWidth' | 'scrollWidth', value: number) {
  Object.defineProperty(element, property, { configurable: true, value });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  observerCallback = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('overflow hints', () => {
  it('exposes the full name as a native hint only while the rendered label is clipped', () => {
    act(() => root?.render(<PresetNameWithOverflowHint name="A very long frame style name" />));
    const name = container?.querySelector<HTMLElement>('.sniptale-glass-preset-name');
    if (!name || !observerCallback) throw new Error('Expected observed preset name');

    setMetric(name, 'clientWidth', 80);
    setMetric(name, 'scrollWidth', 160);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(name.title).toBe('A very long frame style name');

    setMetric(name, 'scrollWidth', 72);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(name.hasAttribute('title')).toBe(false);
  });

  it('uses the same clipped-only hint behavior for inspector property labels', () => {
    act(() => root?.render(<TextWithOverflowHint className="property-label" text="Padding" />));
    const label = container?.querySelector<HTMLElement>('.property-label');
    if (!label || !observerCallback) throw new Error('Expected observed property label');

    setMetric(label, 'clientWidth', 120);
    setMetric(label, 'scrollWidth', 80);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(label.hasAttribute('title')).toBe(false);

    setMetric(label, 'scrollWidth', 180);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(label.title).toBe('Padding');
  });

  it('opts InspectorParameterRow into clipped-only tooltips under OverflowHintScope', () => {
    act(() =>
      root?.render(
        <InspectorLayout>
          <OverflowHintScope>
            <InspectorParameterRow label="Border width">
              <input aria-label="Border width" />
            </InspectorParameterRow>
          </OverflowHintScope>
        </InspectorLayout>
      )
    );
    const outer = container?.querySelector<HTMLElement>('.sniptale-parameter-name');
    const inner = outer?.querySelector<HTMLElement>('span');
    if (!outer || !inner || !observerCallback) throw new Error('Expected observed parameter label');

    expect(outer.hasAttribute('title')).toBe(false);
    setMetric(inner, 'clientWidth', 120);
    setMetric(inner, 'scrollWidth', 90);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(inner.hasAttribute('title')).toBe(false);

    setMetric(inner, 'scrollWidth', 180);
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(inner.title).toBe('Border width');
  });

  it('omits redundant text-segment tooltips under OverflowHintScope but keeps icon and description hints', () => {
    act(() =>
      root?.render(
        <OverflowHintScope>
          <SegmentedRow
            ariaLabel="Alignment"
            label="Alignment"
            options={[
              { label: 'Left', value: 'left' },
              { description: 'Align text to center', label: 'Center', value: 'center' },
              { icon: <svg aria-hidden="true" />, label: 'Right', value: 'right' },
            ]}
            value="left"
            onChange={() => undefined}
          />
        </OverflowHintScope>
      )
    );
    const buttons = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('[data-segment-face]') ?? []
    );
    expect(buttons).toHaveLength(3);
    expect(buttons[0]?.getAttribute('aria-label')).toBe('Left');
    expect(buttons[0]?.hasAttribute('title')).toBe(false);
    expect(buttons[1]?.getAttribute('title')).toBe('Align text to center');
    expect(buttons[1]?.getAttribute('aria-description')).toBe('Align text to center');
    expect(buttons[1]?.textContent).toBe('Center');
    expect(buttons[2]?.getAttribute('aria-label')).toBe('Right');
    expect(buttons[2]?.getAttribute('title')).toBe('Right');
  });

  it('defers initial and text-update overflow reads until ResizeObserver runs', () => {
    let clientWidthReads = 0;
    let scrollWidthReads = 0;
    let scrollWidthValue = 200;

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.classList.contains('property-label')) {
        clientWidthReads += 1;
        return 120;
      }
      return 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.classList.contains('property-label')) {
        scrollWidthReads += 1;
        return scrollWidthValue;
      }
      return 0;
    });

    act(() =>
      root?.render(
        <TextWithOverflowHint className="property-label" text="A very long property label" />
      )
    );
    const label = container?.querySelector<HTMLElement>('.property-label');
    if (!label || !observerCallback) throw new Error('Expected observed property label');

    expect(scrollWidthReads).toBe(0);
    expect(clientWidthReads).toBe(0);
    expect(label.hasAttribute('title')).toBe(false);

    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(label.title).toBe('A very long property label');

    clientWidthReads = 0;
    scrollWidthReads = 0;
    act(() =>
      root?.render(
        <TextWithOverflowHint className="property-label" text="Updated clipped property label" />
      )
    );
    expect(scrollWidthReads).toBe(0);
    expect(clientWidthReads).toBe(0);

    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(label.title).toBe('Updated clipped property label');

    scrollWidthValue = 80;
    act(() => observerCallback?.([], {} as ResizeObserver));
    expect(label.hasAttribute('title')).toBe(false);
  });
});

it('detects vertical clipping only when requested for line-clamped menu labels', () => {
  act(() =>
    root?.render(
      <TextWithOverflowHint text="A long child label" className="child-label" includeVertical />
    )
  );
  const label = container?.querySelector<HTMLElement>('.child-label');
  if (!label || !observerCallback) throw new Error('Expected observed menu label');
  Object.defineProperty(label, 'clientHeight', { configurable: true, value: 36 });
  Object.defineProperty(label, 'scrollHeight', { configurable: true, value: 54 });
  act(() => observerCallback?.([], {} as ResizeObserver));
  expect(label.title).toBe('A long child label');
  Object.defineProperty(label, 'scrollHeight', { configurable: true, value: 36 });
  act(() => observerCallback?.([], {} as ResizeObserver));
  expect(label.hasAttribute('title')).toBe(false);
});
