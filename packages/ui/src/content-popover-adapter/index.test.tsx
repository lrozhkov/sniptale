// @vitest-environment jsdom

import { act } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentPopoverAdapter, ContentPopoverSection } from './index';

let container: HTMLDivElement | null = null;
let portalTarget: HTMLDivElement | null = null;
let anchorEl: HTMLButtonElement | null = null;
let root: Root | null = null;

function renderPopover(isOpen: boolean, popoverRef?: { current: HTMLDivElement | null }) {
  if (!container || !portalTarget || !anchorEl) {
    throw new Error('Popover test scope is not initialized');
  }

  act(() => {
    root?.render(
      <ContentPopoverAdapter
        isOpen={isOpen}
        anchorEl={anchorEl}
        portalTarget={portalTarget}
        className="custom-popover"
        {...(popoverRef === undefined ? {} : { popoverRef })}
      >
        <div data-testid="popover-content">Popover content</div>
      </ContentPopoverAdapter>
    );
  });
}

function verifyPortalTargetRender() {
  const popoverRef = { current: null as HTMLDivElement | null };

  renderPopover(true, popoverRef);

  const popover = portalTarget?.querySelector<HTMLElement>('[data-ui="shared.ui.content-popover"]');

  expect(popover).not.toBeNull();
  expect(popover?.dataset['theme']).toBe('dark');
  expect(popover?.className).toContain('custom-popover');
  expect(popover?.className).toContain('sniptale-content-popover');
  expect(popover?.className).toContain('sniptale-content-ui-zoom-surface');
  expect(popover?.parentElement?.className).toContain('sniptale-content-popover-positioner');
  expect(popover?.textContent).toContain('Popover content');
  expect(popoverRef.current).toBe(popover);
}

function verifyFallbackPortalRender() {
  if (!container || !anchorEl) {
    throw new Error('Popover test scope is not initialized');
  }

  act(() => {
    root?.render(
      <ContentPopoverAdapter
        isOpen
        anchorEl={anchorEl}
        className="fallback-popover"
        style={{ top: 24, left: 16, position: 'fixed' }}
        dataUi="custom.content-popover"
      >
        <div>Fallback content</div>
      </ContentPopoverAdapter>
    );
  });

  const popover = document.body.querySelector<HTMLElement>('[data-ui="custom.content-popover"]');

  expect(popover).not.toBeNull();
  expect(popover?.className).toContain('fallback-popover');
  expect(popover?.parentElement?.style.top).toBe('24px');
  expect(popover?.parentElement?.style.left).toBe('16px');
  expect(popover?.parentElement?.style.width).toBe('max-content');
  expect(popover?.style.colorScheme).toBe('dark');
}

function renderSectionMarkup(section: ReactElement) {
  return renderToStaticMarkup(section);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  portalTarget = document.createElement('div');
  anchorEl = document.createElement('button');
  const themeOwner = document.createElement('div');
  themeOwner.setAttribute('data-theme', 'dark');
  themeOwner.appendChild(anchorEl);
  container.appendChild(themeOwner);
  container.appendChild(portalTarget);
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
  portalTarget = null;
  anchorEl = null;
  vi.unstubAllGlobals();
});

describe('ContentPopoverAdapter', () => {
  it('renders into the provided portal target and inherits the resolved theme', () => {
    verifyPortalTargetRender();
  });

  it('renders detached modal content as a sibling rather than inside the scaled popover', () => {
    act(() => {
      root?.render(
        <ContentPopoverAdapter
          isOpen
          anchorEl={anchorEl}
          portalTarget={portalTarget}
          detachedChildren={<div data-testid="detached-editor">Editor</div>}
        >
          <div>Popover</div>
        </ContentPopoverAdapter>
      );
    });

    const editor = portalTarget?.querySelector('[data-testid="detached-editor"]');
    expect(editor).not.toBeNull();
    expect(editor?.closest('.sniptale-content-popover')).toBeNull();
  });

  it('falls back to the resolved portal target and merges explicit style with the theme', () => {
    verifyFallbackPortalRender();
  });

  it('keeps an explicit surface width inside the unscaled positioner', () => {
    act(() => {
      root?.render(
        <ContentPopoverAdapter
          isOpen
          anchorEl={anchorEl}
          portalTarget={portalTarget}
          style={{ position: 'fixed', left: 12, top: 18, width: 360 }}
        >
          <div>Fixed-width content</div>
        </ContentPopoverAdapter>
      );
    });

    const popover = portalTarget?.querySelector<HTMLElement>(
      '[data-ui="shared.ui.content-popover"]'
    );
    expect(popover?.parentElement?.style.width).toBe('max-content');
    expect(popover?.style.width).toBe('360px');
  });

  it('forwards maxWidth to the zoom surface so narrow containers do not overflow', () => {
    act(() => {
      root?.render(
        <ContentPopoverAdapter
          isOpen
          anchorEl={anchorEl}
          portalTarget={portalTarget}
          style={{ position: 'relative', width: 340, maxWidth: '100%' }}
        >
          <div>Responsive content</div>
        </ContentPopoverAdapter>
      );
    });

    const popover = portalTarget?.querySelector<HTMLElement>(
      '[data-ui="shared.ui.content-popover"]'
    );
    expect(popover?.parentElement?.style.maxWidth).toBe('100%');
    expect(popover?.style.width).toBe('340px');
    expect(popover?.style.maxWidth).toBe('100%');
  });

  it('stops click and mousedown propagation from leaking to host-page listeners', () => {
    const hostClick = vi.fn();
    const hostMouseDown = vi.fn();
    const host = document.createElement('div');
    if (!portalTarget) throw new Error('Missing portal');
    host.append(portalTarget);
    host.addEventListener('click', hostClick);
    host.addEventListener('mousedown', hostMouseDown);

    renderPopover(true);
    const content = portalTarget?.querySelector<HTMLElement>('[data-testid="popover-content"]');
    expect(content).toBeTruthy();
    content?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    content?.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(hostMouseDown).not.toHaveBeenCalled();
    expect(hostClick).not.toHaveBeenCalled();
  });

  it('returns null when the popover is closed', () => {
    renderPopover(false);

    expect(portalTarget?.innerHTML).toBe('');
  });

  it('absorbs wheel input instead of scrolling the host page', () => {
    renderPopover(true);
    const popover = portalTarget?.querySelector<HTMLElement>(
      '[data-ui="shared.ui.content-popover"]'
    );
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });

    popover?.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('renders the dedicated content popover section contract', () => {
    const markup = renderSectionMarkup(
      <ContentPopoverSection title="Settings">
        <span>Body</span>
      </ContentPopoverSection>
    );

    expect(markup).toContain('shared.ui.content-popover-section');
    expect(markup).toContain('sniptale-content-popover-section');
    expect(markup).toContain('Settings');
    expect(markup).toContain('Body');
  });

  it('supports section overrides without a title label', () => {
    const markup = renderSectionMarkup(
      <ContentPopoverSection className="custom-section" dataUi="custom.section">
        <span>Body</span>
      </ContentPopoverSection>
    );

    expect(markup).toContain('custom-section');
    expect(markup).toContain('data-ui="custom.section"');
    expect(markup).not.toContain('sniptale-content-popover-section-label');
  });
});
