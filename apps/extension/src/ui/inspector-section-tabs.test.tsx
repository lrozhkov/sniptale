// @vitest-environment jsdom

import { act, type ButtonHTMLAttributes } from 'react';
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
});
