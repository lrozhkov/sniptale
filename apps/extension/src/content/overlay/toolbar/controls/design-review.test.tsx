// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock('../design-review/export-menu', () => ({
  AnnotationExportMenu: (props: { disabled?: boolean }) => (
    <div data-disabled={String(Boolean(props.disabled))} data-ui="test.design-review-export" />
  ),
}));

import {
  enableDesignReviewMode,
  disableDesignReviewMode,
  getDesignReviewModeState,
} from '../../../selection/design-review';
import { ReviewSessionContext } from '../../../application/design-review-session/use-session';
import type {
  ReviewSessionRuntime,
  ReviewSessionState,
} from '../../../application/design-review-session/runtime';
import {
  browserAnnotationSession,
  createBrowserAnnotationTargetEvidence,
} from '../../../parser/page-preparation/annotations';
import { ToolbarDesignReviewControls } from './design-review';
import type { ToolbarMenuState } from '../state/menu';
import { createToolbarMenuFocusOwner } from '../state/menu-focus';

let container: HTMLDivElement;
let root: Root;

function createClosedToolbarMenuState(): ToolbarMenuState {
  return {
    activeMenuType: null,
    closeMenu: vi.fn(),
    closeMenus: vi.fn(),
    focusOwner: createToolbarMenuFocusOwner(),
    setActiveMenuType: vi.fn(),
    setShowCaptureMenu: vi.fn(),
    setShowTimerMenu: vi.fn(),
    setViewportMenuOpen: vi.fn(),
    showCaptureMenu: false,
    showTimerMenu: false,
    toggleMenu: vi.fn(),
    viewportMenuOpen: false,
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    disableDesignReviewMode();
    browserAnnotationSession.resetForDocument();
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

it('renders the active panel toggle beside the Design Review export command', () => {
  const onTogglePanel = vi.fn();
  act(() => {
    root.render(
      <ToolbarDesignReviewControls
        compactMenus={false}
        displayMode="horizontal"
        panelOpen
        toolbarMenuState={createClosedToolbarMenuState()}
        onTogglePanel={onTogglePanel}
      />
    );
  });

  const toggle = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.design-review-panel-button"]'
  );
  expect(toggle?.getAttribute('aria-pressed')).toBe('true');
  expect(toggle?.getAttribute('title')).toBe('content.designReview.hideFeedbackPanel');
  expect(container.querySelector('[data-ui="content.toolbar.design-review-divider"]')).toBeNull();
  expect(container.querySelector('[data-ui="test.design-review-export"]')).not.toBeNull();

  act(() => toggle?.click());
  expect(onTogglePanel).toHaveBeenCalledOnce();
});

it('toggles rulers through the mode owner and reflects reset on exit', () => {
  act(() => {
    enableDesignReviewMode();
    root.render(
      <ToolbarDesignReviewControls
        compactMenus={false}
        displayMode="vertical"
        panelOpen={false}
        toolbarMenuState={createClosedToolbarMenuState()}
        onTogglePanel={vi.fn()}
      />
    );
  });
  const toggle = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.design-review-measurements-button"]'
  )!;
  const details = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.design-review-measurement-details-button"]'
  )!;
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(details.disabled).toBe(false);
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(toggle.getAttribute('data-content-tool')).toBeNull();
  expect(toggle.className).not.toContain('sniptale-glass-toolbar-button--active');
  expect(toggle.title).toBe('content.designReview.hideDistances');
  expect(getDesignReviewModeState().measurementsEnabled).toBe(true);
  expect(details.disabled).toBe(false);
  act(() => details.click());
  expect(details.getAttribute('aria-pressed')).toBe('true');
  expect(details.getAttribute('data-content-tool')).toBeNull();
  expect(details.className).not.toContain('sniptale-glass-toolbar-button--active');
  expect(
    container
      .querySelector('[data-ui="content.toolbar.review-tool.comment"]')
      ?.getAttribute('data-content-tool')
  ).toBe('true');
  expect(getDesignReviewModeState().measurementsExpanded).toBe(true);
  act(() => toggle.click());
  expect(details.disabled).toBe(false);
  expect(details.getAttribute('aria-pressed')).toBe('true');
  expect(getDesignReviewModeState()).toMatchObject({
    measurementsEnabled: false,
    measurementsExpanded: true,
  });
  act(() => details.click());
  expect(details.getAttribute('aria-pressed')).toBe('false');
  act(() => toggle.click());
  act(() => disableDesignReviewMode());
  expect(toggle.disabled).toBe(true);
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  act(() => toggle.click());
  expect(getDesignReviewModeState().measurementsEnabled).toBe(false);
});

it('exposes independent review tools with exclusive page interaction semantics', () => {
  act(() => {
    enableDesignReviewMode();
    root.render(
      <ToolbarDesignReviewControls
        compactMenus={false}
        displayMode="horizontal"
        panelOpen={false}
        toolbarMenuState={createClosedToolbarMenuState()}
        onTogglePanel={vi.fn()}
      />
    );
  });
  for (const tool of ['navigate', 'inspect', 'compare', 'move', 'comment']) {
    const button = container.querySelector<HTMLButtonElement>(
      `[data-ui="content.toolbar.review-tool.${tool}"]`
    );
    expect(button).not.toBeNull();
    act(() => button!.click());
    expect(getDesignReviewModeState()).toMatchObject({ tool });
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    expect(
      container.querySelectorAll('[data-ui^="content.toolbar.review-tool."][aria-pressed="true"]')
    ).toHaveLength(1);
  }
});

it('opens Check without changing the selected page tool', () => {
  act(() => {
    enableDesignReviewMode();
    root.render(
      <ToolbarDesignReviewControls
        compactMenus={false}
        displayMode="horizontal"
        panelOpen={false}
        toolbarMenuState={createClosedToolbarMenuState()}
        onTogglePanel={vi.fn()}
      />
    );
  });
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[data-ui="content.toolbar.review-tool.compare"]')!
      .click()
  );
  act(() =>
    container.querySelector<HTMLButtonElement>('[data-ui="content.toolbar.review-check"]')!.click()
  );
  expect(getDesignReviewModeState()).toMatchObject({ tool: 'compare', checkOpen: true });
  expect(
    container
      .querySelector('[data-ui="content.toolbar.review-tool.compare"]')
      ?.getAttribute('aria-pressed')
  ).toBe('true');
  const checkButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.review-check"]'
  )!;
  expect(checkButton.getAttribute('aria-pressed')).toBe('true');
  expect(checkButton.getAttribute('aria-expanded')).toBe('true');
  act(() => checkButton.click());
  expect(getDesignReviewModeState()).toMatchObject({ tool: 'compare', checkOpen: false });
  expect(checkButton.getAttribute('aria-pressed')).toBe('false');
  expect(checkButton.getAttribute('aria-expanded')).toBe('false');
});

it('separates cursor tools, overlays, panels with live feedback count, and export groups', () => {
  const target = document.createElement('button');
  document.body.append(target);
  act(() => {
    enableDesignReviewMode();
    root.render(
      <ToolbarDesignReviewControls
        compactMenus={false}
        displayMode="horizontal"
        panelOpen={false}
        toolbarMenuState={createClosedToolbarMenuState()}
        onTogglePanel={vi.fn()}
      />
    );
  });

  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-tools-group"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-overlays-group"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-panels-group"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-export-group"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-overlays-divider"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-panels-divider"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-export-divider"]')
  ).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-panel-count"]')
  ).toBeNull();

  act(() => {
    browserAnnotationSession.setComment({
      target,
      comment: 'Fix alignment',
      evidence: createBrowserAnnotationTargetEvidence(target),
    });
  });

  expect(
    container.querySelector('[data-ui="content.toolbar.design-review-panel-count"]')?.textContent
  ).toBe('1');
  expect(
    container
      .querySelector('[data-ui="content.toolbar.design-review-panel-button"]')
      ?.getAttribute('title')
  ).toBe('content.designReview.showFeedbackPanel (1)');

  const navigateButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.review-tool.navigate"]'
  )!;
  expect(navigateButton.getAttribute('title')).toBe('content.designReview.toolNavigateHint');
  expect(navigateButton.dataset['passthrough']).toBeUndefined();
  act(() => navigateButton.click());
  expect(navigateButton.dataset['passthrough']).toBe('true');
  target.remove();
});

it('disables review authoring, overlay, check, and export controls during pending clear', () => {
  const listeners = new Set<() => void>();
  let snapshot: ReviewSessionState = {
    revision: 1,
    active: true,
    records: [],
    panelOpen: true,
    position: { x: 0, y: 0 },
    available: false,
    error: false,
    pending: true,
    destructiveMutationPending: true,
    canUndo: false,
  };
  const runtime = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    isDestructiveMutationPending: () => snapshot.destructiveMutationPending,
  } as unknown as ReviewSessionRuntime;

  act(() => {
    enableDesignReviewMode();
    root.render(
      <ReviewSessionContext.Provider value={runtime}>
        <ToolbarDesignReviewControls
          compactMenus={false}
          displayMode="horizontal"
          panelOpen
          toolbarMenuState={createClosedToolbarMenuState()}
          onTogglePanel={vi.fn()}
        />
      </ReviewSessionContext.Provider>
    );
  });

  const controlsGroup = container.querySelector(
    '[data-ui="content.toolbar.design-review-controls"]'
  );
  expect(controlsGroup?.getAttribute('aria-busy')).toBe('true');
  expect(controlsGroup?.getAttribute('data-clear-pending')).toBe('true');
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="content.toolbar.review-tool.comment"]')
      ?.disabled
  ).toBe(true);
  expect(
    container.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.design-review-measurements-button"]'
    )?.disabled
  ).toBe(true);
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="content.toolbar.review-check"]')?.disabled
  ).toBe(true);
  expect(
    container.querySelector('[data-ui="test.design-review-export"]')?.getAttribute('data-disabled')
  ).toBe('true');
  expect(
    container.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.design-review-panel-button"]'
    )?.disabled
  ).toBe(false);

  act(() => {
    snapshot = { ...snapshot, pending: false, destructiveMutationPending: false };
    listeners.forEach((listener) => listener());
  });

  expect(controlsGroup?.getAttribute('aria-busy')).toBeNull();
  expect(controlsGroup?.getAttribute('data-clear-pending')).toBeNull();
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="content.toolbar.review-tool.comment"]')
      ?.disabled
  ).toBe(false);
  expect(
    container.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.design-review-measurements-button"]'
    )?.disabled
  ).toBe(false);
  expect(
    container.querySelector<HTMLButtonElement>('[data-ui="content.toolbar.review-check"]')?.disabled
  ).toBe(false);
  expect(
    container.querySelector('[data-ui="test.design-review-export"]')?.getAttribute('data-disabled')
  ).toBe('false');
});
