// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('../annotation-markers/view', () => ({
  BrowserAnnotationMarkers: (props: {
    activeTarget?: Element | null;
    interactive?: boolean;
    onCloseRecord?: () => void;
    showChrome: boolean;
  }) => (
    <div
      data-active-target={props.activeTarget?.tagName ?? ''}
      data-has-close-record={String(typeof props.onCloseRecord === 'function')}
      data-interactive={String(Boolean(props.interactive))}
      data-show-chrome={String(props.showChrome)}
      data-ui="review-markers"
    />
  ),
}));

vi.mock('./popover/view', () => ({
  DesignReviewPopover: () => (
    <div data-ui="review-popover">
      <textarea data-ui="review-popover-draft" />
    </div>
  ),
}));

vi.mock('./feedback-panel/view', () => ({
  DesignReviewFeedbackPanel: () => <div data-ui="review-panel" />,
}));

vi.mock('./session/controller', () => ({
  useDesignReviewController: vi.fn(),
}));

import { DesignReviewSurface, useDesignReviewController } from './view';

function createController(): ReturnType<typeof useDesignReviewController> {
  const element = document.createElement('button');
  return {
    checkOpen: false,
    clearPending: false,
    checks: {
      scope: 'selected',
      running: false,
      pendingScan: null,
      cancel: vi.fn(),
      setScope: vi.fn(),
      result: null,
      unavailable: false,
      navigationFailed: false,
      setNavigationFailed: vi.fn(),
      newScan: vi.fn(),
      recheck: vi.fn(),
      canScan: true,
      currentViewport: null,
      rootUnavailable: false,
      contentChanged: false,
      candidateLabel: null,
      candidateMatchesResult: false,
      viewportChanged: false,
    },
    onFinding: vi.fn(),
    actions: {
      tools: {
        cssDrafts: {
          read: vi.fn(() => ''),
          readError: vi.fn(() => null),
          isPending: vi.fn(() => false),
          write: vi.fn(),
          accept: vi.fn(),
          beginApply: vi.fn(() => null),
          finishApply: vi.fn(),
          discard: vi.fn(),
          registerEditorCancel: vi.fn(() => vi.fn()),
          cancelEditing: vi.fn(() => false),
          items: [],
          revision: 0,
        },
        cancelGesture: vi.fn(() => false),
        registerGestureCancel: vi.fn(() => vi.fn()),
        apply: vi.fn(async () => undefined),
        finish: vi.fn(),
      },
      close: vi.fn(),
      comment: {
        commit: vi.fn(() => true),
        endComposition: vi.fn(),
        startComposition: vi.fn(),
        updateDraft: vi.fn(),
      },
      copyElement: vi.fn(async () => true),
      copyPath: vi.fn(async () => undefined),
      navigateElement: vi.fn(),
      delete: vi.fn(),
      text: { edit: vi.fn(), reset: vi.fn() },
      resetValue: vi.fn(),
      resetAllValues: vi.fn(),
      toggleSelectionFrame: vi.fn(),
      selectAction: vi.fn(),
      setSettingsOpen: vi.fn(),
      setSideFieldLinked: vi.fn(),
      updateValue: vi.fn(),
      updateValues: vi.fn(),
      voice: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
    },
    workspace: {
      collapsed: false,
      toggleCollapsed: vi.fn(),
      returnToChecks: undefined,
      close: vi.fn(),
      comment: vi.fn(),
      inspect: vi.fn(),
    },
    tool: 'comment',
    toolPanelOpen: false,
    deleteError: false,
    enabled: true,
    inspectorOpen: true,
    panel: {
      close: vi.fn(),
      open: true,
      openRecord: vi.fn(() => true),
      toggle: vi.fn(),
    },
    sessionRevision: 0,
    viewState: {
      valueError: false,
      selectionFrameHidden: false,
      canResetAllValues: false,
      measure: { a: null, b: null, preview: null, slot: 'a', replacing: false },
      treeNavigation: { parent: null, child: null },
      action: 'refine',
      anchor: { x: 20, y: 30 },
      comment: { commitFailed: false, draft: '', marker: null },
      defaultValues: {},
      draftPatch: { declarations: [] },
      modifiedProperties: [],
      text: { editable: true, modified: false, preview: 'Heading', resettable: false },
      selection: {
        domPath: 'html > body > button',
        element,
        kind: 'text',
        patch: { declarations: [] },
        selectorLabel: 'button',
        tagName: 'button',
        textPreview: 'Save',
      },
      settingsOpen: false,
      sideFieldLinks: {},
      values: {},
      voice: {
        active: false,
        pending: false,
        audioLevel: 0,
        caretPosition: null,
        errorCode: null,
        phase: 'idle',
      },
    },
  };
}

it('composes the review marker projection and popover on the extension-owned surface', () => {
  const markup = renderToStaticMarkup(
    <DesignReviewSurface controller={createController()} showChrome />
  );

  expect(markup).toContain('data-ui="review-markers"');
  expect(markup).toContain('data-active-target="BUTTON"');
  expect(markup).toContain('data-has-close-record="true"');
  expect(markup).toContain('data-show-chrome="true"');
  expect(markup).toContain('data-ui="review-panel"');
  expect(markup).toContain('data-ui="review-popover"');
});

it('keeps markers while screenshot chrome hides the panel and popover', () => {
  const markup = renderToStaticMarkup(
    <DesignReviewSurface controller={createController()} showChrome={false} />
  );

  expect(markup).toContain('data-ui="review-markers"');
  expect(markup).toContain('data-show-chrome="false"');
  expect(markup).not.toContain('data-ui="review-panel"');
  expect(markup).not.toContain('data-ui="review-popover"');
});

it('shows the non-blocking Navigate passthrough indicator only while Navigate is active with chrome', () => {
  const navigateController = {
    ...createController(),
    tool: 'navigate' as const,
    inspectorOpen: false,
  };
  const visibleMarkup = renderToStaticMarkup(
    <DesignReviewSurface controller={navigateController} showChrome />
  );
  expect(visibleMarkup).toContain('data-ui="content.design-review.navigate-indicator"');
  expect(visibleMarkup).toContain('data-ui="content.design-review.navigate-return-comment"');

  const hiddenChromeMarkup = renderToStaticMarkup(
    <DesignReviewSurface controller={navigateController} showChrome={false} />
  );
  expect(hiddenChromeMarkup).not.toContain('data-ui="content.design-review.navigate-indicator"');

  const commentMarkup = renderToStaticMarkup(
    <DesignReviewSurface controller={createController()} showChrome />
  );
  expect(commentMarkup).not.toContain('data-ui="content.design-review.navigate-indicator"');
});

it('shows non-blocking clear pending UX without stealing focus and restores interactivity when settled', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);

  try {
    const base = createController();
    act(() => root.render(<DesignReviewSurface controller={base} showChrome />));

    const draftInput = container.querySelector<HTMLTextAreaElement>(
      '[data-ui="review-popover-draft"]'
    )!;
    draftInput.focus();
    expect(document.activeElement).toBe(draftInput);
    expect(
      container.querySelector('[data-ui="review-markers"]')?.getAttribute('data-interactive')
    ).toBe('true');
    expect(
      container.querySelector('[data-ui="content.design-review.clear-pending-indicator"]')
    ).toBeNull();

    act(() =>
      root.render(<DesignReviewSurface controller={{ ...base, clearPending: true }} showChrome />)
    );

    const indicator = container.querySelector(
      '[data-ui="content.design-review.clear-pending-indicator"]'
    );
    const scope = container.querySelector('[data-ui="content.design-review.clear-pending-scope"]');
    expect(indicator?.getAttribute('role')).toBe('status');
    expect(indicator?.parentElement?.className).toContain('pointer-events-none');
    expect(scope?.getAttribute('aria-busy')).toBe('true');
    expect(scope?.getAttribute('data-clear-pending')).toBe('true');
    expect(
      container.querySelector('[data-ui="review-markers"]')?.getAttribute('data-interactive')
    ).toBe('false');
    // Pending mask must not steal focus from the active draft input.
    expect(document.activeElement).toBe(draftInput);

    act(() =>
      root.render(<DesignReviewSurface controller={{ ...base, clearPending: false }} showChrome />)
    );

    expect(
      container.querySelector('[data-ui="content.design-review.clear-pending-indicator"]')
    ).toBeNull();
    expect(scope?.getAttribute('aria-busy')).toBeNull();
    expect(
      container.querySelector('[data-ui="review-markers"]')?.getAttribute('data-interactive')
    ).toBe('true');
    expect(document.activeElement).toBe(draftInput);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
