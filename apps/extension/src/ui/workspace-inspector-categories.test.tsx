// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OverflowHintScope } from './compact-inspector-controls/overflow-hint';
import { WorkspaceInspectorTabs } from './workspace-inspector-categories';

function StubIcon() {
  return <svg aria-hidden="true" />;
}

const SECTIONS = [
  { id: 'appearance', label: 'Appearance', icon: StubIcon },
  { id: 'behavior', label: 'Behavior', icon: StubIcon },
] as const;

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('WorkspaceInspectorTabs hideSectionHeading', () => {
  it('renders the section heading by default and omits it when hideSectionHeading is opted in', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    act(() =>
      root.render(
        <WorkspaceInspectorTabs
          ariaLabel="Inspector sections"
          initialSection="appearance"
          renderSection={(id) => <div data-testid="panel">{id}</div>}
          sections={SECTIONS}
        />
      )
    );
    expect(
      host.querySelector('[data-ui="shared.categorized-inspector.section-heading"]')?.textContent
    ).toBe('Appearance');

    act(() =>
      root.render(
        <WorkspaceInspectorTabs
          ariaLabel="Inspector sections"
          hideSectionHeading
          initialSection="appearance"
          renderSection={(id) => <div data-testid="panel">{id}</div>}
          sections={SECTIONS}
        />
      )
    );
    expect(
      host.querySelector('[data-ui="shared.categorized-inspector.section-heading"]')
    ).toBeNull();
    expect(
      host
        .querySelector('.sniptale-workspace-inspector-tabs')
        ?.getAttribute('data-hide-section-heading')
    ).toBe('true');
    expect(host.querySelector('[data-testid="panel"]')?.textContent).toBe('appearance');

    act(() => root.unmount());
  });

  it('keeps titles outside OverflowHintScope and only shows clipped/icon titles inside', () => {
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

    // Outside OverflowHintScope: other inspector UIs preserve existing tab titles.
    act(() =>
      root.render(
        <WorkspaceInspectorTabs
          ariaLabel="Inspector sections"
          initialSection="appearance"
          renderSection={(id) => <div data-testid="panel">{id}</div>}
          sections={SECTIONS}
        />
      )
    );
    const defaultTabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(defaultTabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Appearance',
      'Behavior',
    ]);
    expect(defaultTabs.map((tab) => tab.getAttribute('title'))).toEqual(['Appearance', 'Behavior']);

    // Inside OverflowHintScope with visible unclipped labels: omit redundant title, keep aria-label.
    callbacks.length = 0;
    act(() =>
      root.render(
        <OverflowHintScope>
          <WorkspaceInspectorTabs
            ariaLabel="Inspector sections"
            initialSection="appearance"
            renderSection={(id) => <div data-testid="panel">{id}</div>}
            sections={SECTIONS}
          />
        </OverflowHintScope>
      )
    );
    const scopedTabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(scopedTabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Appearance',
      'Behavior',
    ]);
    expect(scopedTabs.map((tab) => tab.hasAttribute('title'))).toEqual([false, false]);

    // When a visible tab label is clipped, expose title for that tab only.
    const firstLabel = scopedTabs[0]!.querySelector<HTMLElement>('.review-inspector-tab-label')!;
    setMetric(firstLabel, 'clientWidth', 40);
    setMetric(firstLabel, 'scrollWidth', 96);
    act(() => {
      for (const callback of callbacks) callback([], {} as ResizeObserver);
    });
    expect(scopedTabs[0]!.getAttribute('title')).toBe('Appearance');
    expect(scopedTabs[1]!.hasAttribute('title')).toBe(false);

    // When tabs collapse to icon-only track layout, keep title and aria-label.
    const fiveSections = [
      ...SECTIONS,
      { id: 'layout', label: 'Layout', icon: StubIcon },
      { id: 'advanced', label: 'Advanced', icon: StubIcon },
      { id: 'export', label: 'Export', icon: StubIcon },
    ] as const;
    act(() =>
      root.render(
        <OverflowHintScope>
          <WorkspaceInspectorTabs
            key="icon-tabs"
            ariaLabel="Inspector sections"
            initialSection="appearance"
            renderSection={(id) => <div data-testid="panel">{id}</div>}
            sections={fiveSections}
          />
        </OverflowHintScope>
      )
    );
    expect(host.querySelector('[role="tablist"]')?.getAttribute('data-track-layout')).toBe('icons');
    const iconTabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(iconTabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([
      'Appearance',
      'Behavior',
      'Layout',
      'Advanced',
      'Export',
    ]);
    expect(iconTabs.map((tab) => tab.getAttribute('title'))).toEqual([
      'Appearance',
      'Behavior',
      'Layout',
      'Advanced',
      'Export',
    ]);

    act(() => root.unmount());
  });
});
