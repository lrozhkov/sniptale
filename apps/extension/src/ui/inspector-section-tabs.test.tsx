// @vitest-environment jsdom

import { act, useState, type ButtonHTMLAttributes } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InspectorSectionTabs } from './inspector-section-tabs';

function TestTabButton({
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...props} aria-label={label} type="button">
      {children}
    </button>
  );
}

function DummyIcon({ size }: { size?: number }) {
  return <svg data-size={size} />;
}

const FIVE_CALLOUT_TABS = [
  { id: 'card', label: 'Карточка', icon: DummyIcon },
  { id: 'text', label: 'Текст', icon: DummyIcon },
  { id: 'elements', label: 'Элементы', icon: DummyIcon },
  { id: 'connector', label: 'Указатель', icon: DummyIcon },
  { id: 'css', label: 'Стили', icon: DummyIcon },
] as const;

describe('InspectorSectionTabs', () => {
  let host: HTMLDivElement;
  let root: Root;
  let clientWidthValue = 388;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
      () => clientWidthValue
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: (text: string) => ({ width: text.length * 7 }),
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses labels-compact for 5 callout tabs at 420px popover width instead of icon-only', () => {
    clientWidthValue = 388;
    act(() => {
      root.render(
        <InspectorSectionTabs
          Button={TestTabButton}
          id="callout-tabs"
          items={FIVE_CALLOUT_TABS}
          label="Callout sections"
          onChange={() => undefined}
          requireFullTrackLabels
          value="card"
          variant="track"
        />
      );
    });

    const tablist = host.querySelector<HTMLElement>('[role="tablist"]');
    expect(tablist?.getAttribute('data-track-layout')).toBe('labels-compact');
  });

  it('keeps full labels with icons when 5 callout tabs fit at 720px drawer width', () => {
    clientWidthValue = 440;
    act(() => {
      root.render(
        <InspectorSectionTabs
          Button={TestTabButton}
          id="callout-tabs"
          items={FIVE_CALLOUT_TABS}
          label="Callout sections"
          onChange={() => undefined}
          requireFullTrackLabels
          value="card"
          variant="track"
        />
      );
    });

    const tablist = host.querySelector<HTMLElement>('[role="tablist"]');
    expect(tablist?.getAttribute('data-track-layout')).toBe('labels');
  });

  it('falls back to icons when even compact labels cannot fit', () => {
    clientWidthValue = 220;
    act(() => {
      root.render(
        <InspectorSectionTabs
          Button={TestTabButton}
          id="callout-tabs"
          items={FIVE_CALLOUT_TABS}
          label="Callout sections"
          onChange={() => undefined}
          requireFullTrackLabels
          value="card"
          variant="track"
        />
      );
    });

    const tablist = host.querySelector<HTMLElement>('[role="tablist"]');
    expect(tablist?.getAttribute('data-track-layout')).toBe('icons');
  });

  it('avoids forced label reads on mount and updates on resize, fonts, and keys', async () => {
    const resizeCallbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resizeCallbacks.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );

    let resolveFonts!: () => void;
    const fontsReady = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: fontsReady },
    });

    let fontScale = 7;
    let labelMetricReads = 0;
    clientWidthValue = 440;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: (text: string) => ({ width: text.length * fontScale }),
    } as unknown as CanvasRenderingContext2D);

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.getAttribute('role') === 'tablist') return clientWidthValue;
      if (this.classList.contains('review-inspector-tab-label')) {
        labelMetricReads += 1;
        const slot = this.closest<HTMLElement>('[data-inspector-tab-motion]');
        const slotWidth = Number.parseFloat(
          slot?.style.getPropertyValue('--review-tab-width') ?? ''
        );
        const natural = Math.ceil((this.textContent?.length ?? 0) * fontScale);
        return Math.min(
          natural,
          Number.isFinite(slotWidth) ? Math.max(0, Math.floor(slotWidth - 32)) : 0
        );
      }
      return 0;
    });

    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.classList.contains('review-inspector-tab-label')) {
        labelMetricReads += 1;
        return Math.ceil((this.textContent?.length ?? 0) * fontScale);
      }
      return 0;
    });

    const clippedReports: boolean[] = [];
    function Harness() {
      const [value, setValue] = useState('card');
      return (
        <InspectorSectionTabs
          Button={TestTabButton}
          id="callout-tabs"
          items={FIVE_CALLOUT_TABS}
          label="Callout sections"
          onActiveLabelClippedChange={(clipped) => clippedReports.push(clipped)}
          onChange={setValue}
          requireFullTrackLabels
          value={value}
          variant="track"
        />
      );
    }

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const tablist = host.querySelector<HTMLElement>('[role="tablist"]')!;
      expect(tablist.getAttribute('data-track-layout')).toBe('labels');
      expect(clippedReports.at(-1)).toBe(false);
      expect(labelMetricReads).toBe(0);

      clientWidthValue = 220;
      await act(async () => {
        resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver));
      });
      expect(tablist.getAttribute('data-track-layout')).toBe('icons');
      expect(clippedReports.at(-1)).toBe(true);

      clientWidthValue = 440;
      await act(async () => {
        resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver));
      });
      expect(tablist.getAttribute('data-track-layout')).toBe('labels');
      expect(clippedReports.at(-1)).toBe(false);

      fontScale = 11;
      await act(async () => {
        resolveFonts();
        await fontsReady;
      });
      expect(tablist.getAttribute('data-track-layout')).toBe('icons');
      expect(clippedReports.at(-1)).toBe(true);

      clientWidthValue = 580;
      await act(async () => {
        resizeCallbacks.forEach((callback) => callback([], {} as ResizeObserver));
      });
      expect(tablist.getAttribute('data-track-layout')).toBe('labels');
      expect(clippedReports.at(-1)).toBe(false);

      const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      tabs[0]!.focus();
      await act(async () => {
        tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabs[1]);
    } finally {
      if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('skips redundant fonts.ready refit on mount when document.fonts is already loaded', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );

    const fontsReady = Promise.resolve();
    const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { status: 'loaded', ready: fontsReady },
    });

    let navigationClientWidthReads = 0;
    let labelMetricReads = 0;
    clientWidthValue = 440;

    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.getAttribute('role') === 'tablist') {
        navigationClientWidthReads += 1;
        return clientWidthValue;
      }
      if (this.classList.contains('review-inspector-tab-label')) {
        labelMetricReads += 1;
        return 60;
      }
      return 0;
    });

    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.classList.contains('review-inspector-tab-label')) {
        labelMetricReads += 1;
        return 60;
      }
      return 0;
    });

    try {
      act(() => {
        root.render(
          <InspectorSectionTabs
            Button={TestTabButton}
            id="callout-tabs"
            items={FIVE_CALLOUT_TABS}
            label="Callout sections"
            onActiveLabelClippedChange={() => undefined}
            onChange={() => undefined}
            requireFullTrackLabels
            value="card"
            variant="track"
          />
        );
      });

      await act(async () => {
        await fontsReady;
        await Promise.resolve();
      });

      const tablist = host.querySelector<HTMLElement>('[role="tablist"]');
      expect(tablist?.getAttribute('data-track-layout')).toBe('labels');
      expect(navigationClientWidthReads).toBe(1);
      expect(labelMetricReads).toBe(0);
    } finally {
      if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('skips initial getBoundingClientRect after writing default tab widths and still animates tab switches', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );

    const threeTabs = FIVE_CALLOUT_TABS.slice(0, 3);
    let rectCalls = 0;
    clientWidthValue = 320;

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      rectCalls += 1;
      if (this.getAttribute('role') === 'tablist') {
        return { left: 0, right: 320, top: 0, bottom: 32, width: 320, height: 32 } as DOMRect;
      }
      if (this.hasAttribute('data-inspector-tab-motion')) {
        const siblings = [
          ...(this.parentElement?.querySelectorAll<HTMLElement>('[data-inspector-tab-motion]') ??
            []),
        ];
        const index = siblings.indexOf(this);
        const activeIndex = siblings.findIndex((node) => node.dataset['active'] === 'true');
        const positions = activeIndex === 1 ? [0, 60, 210] : [0, 120, 180];
        const left = positions[index] ?? 0;
        return { left, right: left + 60, top: 0, bottom: 32, width: 60, height: 32 } as DOMRect;
      }
      return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 } as DOMRect;
    });

    const animateSpy = vi.fn(() => ({
      cancel: vi.fn(),
      effect: { getComputedTiming: () => ({ progress: 0.5 }) },
    }));
    const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value: animateSpy,
    });

    function Harness() {
      const [value, setValue] = useState('card');
      return (
        <InspectorSectionTabs
          Button={TestTabButton}
          id="default-tabs"
          items={threeTabs}
          label="Default sections"
          onChange={setValue}
          value={value}
          variant="default"
        />
      );
    }

    try {
      act(() => {
        root.render(<Harness />);
      });
      expect(rectCalls).toBe(0);

      const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
      tabs[0]!.focus();
      act(() => {
        tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabs[1]);
      expect(animateSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (originalAnimate) Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate);
      else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    }
  });
});
