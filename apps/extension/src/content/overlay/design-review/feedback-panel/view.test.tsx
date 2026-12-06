// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBridgedMouseEvent } from '../../../platform/trusted-events/synthetic-mouse';
import type {
  ReviewSessionRuntime,
  ReviewSessionState,
} from '../../../application/design-review-session/runtime';

const trustedEventMocks = vi.hoisted(() => ({ isTrustedDomEvent: vi.fn(() => true) }));
vi.mock('../../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/trusted-events')>()),
  isTrustedDomEvent: trustedEventMocks.isTrustedDomEvent,
}));

const review = vi.hoisted(() => ({
  runtime: null as Pick<
    ReviewSessionRuntime,
    | 'subscribe'
    | 'getSnapshot'
    | 'openRecord'
    | 'deleteRecord'
    | 'undoDelete'
    | 'clear'
    | 'resume'
    | 'retry'
    | 'setPanelOpen'
    | 'setPosition'
  > | null,
  snapshot: null as ReviewSessionState | null,
}));
vi.mock('../../../application/design-review-session/use-session', () => ({
  useReviewSessionRuntime: () => review.runtime,
}));
import {
  browserAnnotationSession,
  type BrowserAnnotationTargetEvidence,
} from '../../../parser/page-preparation/annotations';

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

import { DesignReviewFeedbackPanel } from './view';
import { FEEDBACK_PREVIEW_DELAY_MS } from './list';
import { DesignReviewActionMenu } from '../popover/action-menu';

let container: HTMLDivElement;
let root: Root;

function createEvidence(selector: string): BrowserAnnotationTargetEvidence {
  return {
    fileLabel: 'Home',
    frame: { kind: 'top-document' },
    locator: selector,
    nodePosition: { x: 20, y: 30 },
    pageUrl: new URL('/home', location.href).href,
    targetPath: `html > body > ${selector}`,
    targetSelector: selector,
    targetText: 'Save changes',
    viewport: { height: 720, width: 1280 },
  };
}

beforeEach(() => {
  trustedEventMocks.isTrustedDomEvent.mockReset();
  trustedEventMocks.isTrustedDomEvent.mockReturnValue(true);
  review.runtime = null;
  review.snapshot = null;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('innerHeight', 720);
  vi.stubGlobal('innerWidth', 1280);
  Object.defineProperties(HTMLElement.prototype, {
    releasePointerCapture: { configurable: true, value: vi.fn() },
    setPointerCapture: { configurable: true, value: vi.fn() },
  });
  browserAnnotationSession.resetForDocument();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  browserAnnotationSession.resetForDocument();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('lists only Design Review feedback and opens the live element from the row or preview', () => {
  const target = document.createElement('button');
  const textOnlyTarget = document.createElement('p');
  document.body.append(target, textOnlyTarget);
  const evidence = createEvidence('button.primary');
  browserAnnotationSession.setComment({ comment: 'Check the narrow layout', evidence, target });
  browserAnnotationSession.setDesignReviewAction({ action: 'fix', evidence, target });
  target.textContent = 'Changed live page copy';
  browserAnnotationSession.recordTextChange({
    after: 'After',
    before: 'Before',
    evidence: createEvidence('p'),
    target: textOnlyTarget,
  });
  const onClose = vi.fn();
  const onOpenRecord = vi.fn(() => true);

  act(() => {
    root.render(<DesignReviewFeedbackPanel onClose={onClose} onOpenRecord={onOpenRecord} open />);
  });

  expect(container.querySelector('.lucide-messages-square')).not.toBeNull();
  expect(container.querySelector('header')?.className).toContain(
    'border-b border-solid border-transparent'
  );
  expect(
    container.querySelector('[data-ui="content.design-review.feedback-footer"]')?.className
  ).toContain('border-transparent');
  const items = container.querySelectorAll('[data-ui="content.design-review.feedback-item"]');
  expect(items).toHaveLength(1);
  expect(items[0]?.textContent).toContain('content.designReview.actionFix');
  expect(items[0]?.textContent).toContain('Check the narrow layout');
  expect(items[0]?.textContent).not.toContain('BUTTON · Save changes');
  expect(items[0]?.textContent).toContain('1 · content.designReview.actionFix');
  expect(items[0]?.textContent).not.toContain('Changed live page copy');
  expect(
    items[0]
      ?.querySelector('[data-ui="content.design-review.feedback-summary"]')
      ?.classList.contains('truncate')
  ).toBe(true);

  vi.useFakeTimers();
  act(() => items[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  expect(document.querySelector('[data-ui="content.design-review.feedback-preview"]')).toBeNull();
  act(() => vi.advanceTimersByTime(FEEDBACK_PREVIEW_DELAY_MS));
  const preview = document.querySelector('[data-ui="content.design-review.feedback-preview"]');
  expect(preview).not.toBeNull();
  expect(preview?.textContent).toContain('BUTTON · Save changes');
  expect(preview?.closest('[data-ui="content.design-review.feedback-panel"]')).toBeNull();
  vi.useRealTimers();

  act(() => items[0]?.querySelector<HTMLButtonElement>('button')?.click());
  expect(onOpenRecord).toHaveBeenCalledWith(1);
  expect(document.querySelector('[data-ui="content.design-review.feedback-preview"]')).toBeNull();

  const close = container.querySelector<HTMLButtonElement>(
    '[aria-label="content.designReview.panelClose"]'
  );
  act(() => close?.click());
  expect(onClose).toHaveBeenCalledOnce();
});

it('renders the empty session state', () => {
  act(() => {
    root.render(
      <DesignReviewFeedbackPanel onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} open />
    );
  });

  expect(container.textContent).toContain('content.designReview.panelEmpty');
  expect(
    container.querySelectorAll('[data-ui="content.design-review.feedback-item"]')
  ).toHaveLength(0);
});

it('filters actions and dismisses the highest floating layer with focus restoration', async () => {
  const refineTarget = document.createElement('section');
  const fixTarget = document.createElement('button');
  const toolbarToggle = document.createElement('button');
  toolbarToggle.dataset['ui'] = 'content.toolbar.design-review-panel-button';
  document.body.append(refineTarget, fixTarget, toolbarToggle);
  browserAnnotationSession.setComment({
    comment: 'Refine spacing',
    evidence: createEvidence('section.card'),
    target: refineTarget,
  });
  browserAnnotationSession.setComment({
    comment: 'Fix contrast',
    evidence: createEvidence('button.primary'),
    target: fixTarget,
  });
  browserAnnotationSession.setDesignReviewAction({
    action: 'fix',
    evidence: createEvidence('button.primary'),
    target: fixTarget,
  });
  const onClose = vi.fn();

  act(() => {
    root.render(
      <DesignReviewFeedbackPanel onClose={onClose} onOpenRecord={vi.fn(() => true)} open />
    );
  });

  const filterTrigger = container.querySelector<HTMLButtonElement>(
    '[aria-label="content.designReview.panelFilter"]'
  );
  act(() => filterTrigger?.click());
  const filterMenu = container.querySelector(
    '[data-ui="content.design-review.feedback-filter-menu"]'
  );
  expect(filterMenu?.getAttribute('role')).toBe('menu');
  expect(filterMenu?.closest('.overflow-hidden')).toBeNull();
  const wheelEvent = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });
  filterMenu?.dispatchEvent(wheelEvent);
  expect(wheelEvent.defaultPrevented).toBe(true);
  const menuItems = Array.from(filterMenu?.querySelectorAll<HTMLButtonElement>('button') ?? []);
  expect(menuItems.every((item) => item.getAttribute('role') === 'menuitemradio')).toBe(true);
  const fixItem = menuItems.find((item) => item.textContent === 'content.designReview.actionFix');
  act(() => fixItem?.click());
  const visibleItems = container.querySelectorAll(
    '[data-ui="content.design-review.feedback-item"]'
  );
  expect(visibleItems).toHaveLength(1);
  expect(visibleItems[0]?.textContent).toContain('Fix contrast');

  act(() => filterTrigger?.click());
  act(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(
    container.querySelector('[data-ui="content.design-review.feedback-filter-menu"]')
  ).toBeNull();

  act(() => filterTrigger?.click());
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(
    container.querySelector('[data-ui="content.design-review.feedback-filter-menu"]')
  ).toBeNull();
  expect(document.activeElement).toBe(filterTrigger);
  expect(onClose).not.toHaveBeenCalled();

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(onClose).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(toolbarToggle);
});

it('closes the feedback panel with Escape while the action switch is present', async () => {
  const onClose = vi.fn();
  act(() => {
    root.render(
      <>
        <DesignReviewFeedbackPanel onClose={onClose} onOpenRecord={vi.fn(() => true)} open />
        <DesignReviewActionMenu action="refine" onSelect={vi.fn()} />
      </>
    );
  });
  expect(
    container.querySelectorAll('[data-ui="content.design-review.action-switch"] button')
  ).toHaveLength(5);

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it('searches feedback and drags only the title while action and search gaps stay still', () => {
  const target = document.createElement('div');
  document.body.append(target);
  browserAnnotationSession.setComment({
    comment: 'Improve card spacing',
    evidence: createEvidence('div.card'),
    target,
  });

  act(() => {
    root.render(
      <DesignReviewFeedbackPanel onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} open />
    );
  });

  expect(container.querySelector('input')).toBeNull();
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearch"]')
      ?.click()
  );
  const input = container.querySelector<HTMLInputElement>('input');
  expect(document.activeElement).toBe(input);
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    valueSetter?.call(input, 'missing');
    input?.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.textContent).toContain('content.designReview.panelNoResults');

  const clear = container.querySelector<HTMLButtonElement>('.sniptale-field-clear');
  expect(clear).not.toBeNull();
  act(() => clear?.click());
  expect(input?.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('.sniptale-field-clear')).toBeNull();
  expect(container.textContent).toContain('Improve card spacing');
  expect(browserAnnotationSession.getState().domRecords[0]?.comment).toBe('Improve card spacing');

  const panel = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-panel"]'
  );
  const drag = (element: HTMLElement) =>
    act(() => {
      element.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 30, clientY: 80 })
      );
      element.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 90, clientY: 140 })
      );
      element.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    });
  const initialPosition = [panel?.style.left, panel?.style.top];
  const searchControls = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-search-controls"]'
  )!;
  drag(searchControls);
  expect([panel?.style.left, panel?.style.top]).toEqual(initialPosition);
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearchClose"]')
      ?.click()
  );
  const actions = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-header-actions"]'
  )!;
  drag(actions);
  expect([panel?.style.left, panel?.style.top]).toEqual(initialPosition);
  const handle = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-panel-drag-handle"]'
  )!;
  expect(handle.tagName).toBe('DIV');
  expect(handle.contains(actions)).toBe(false);
  drag(handle);
  expect(panel?.style.left).toBe('84px');
  expect(panel?.style.top).toBe('132px');
});

it('keeps closed feedback chrome unmounted until the panel is opened', () => {
  const props = { onClose: vi.fn(), onOpenRecord: vi.fn(() => true) };
  act(() => root.render(<DesignReviewFeedbackPanel {...props} open={false} />));
  expect(container.querySelector('[data-ui="content.design-review.feedback-panel"]')).toBeNull();
  act(() => root.render(<DesignReviewFeedbackPanel {...props} open />));
  expect(
    container.querySelector('[data-ui="content.design-review.feedback-panel"]')
  ).not.toBeNull();
  expect(props.onClose).not.toHaveBeenCalled();
});

function configureSavedReview() {
  const target = document.createElement('button');
  document.body.append(target);
  browserAnnotationSession.setComment({
    comment: 'Keep this feedback after navigation',
    evidence: createEvidence('button.saved'),
    target,
  });
  const record = browserAnnotationSession.getState().domRecords[0]!;
  browserAnnotationSession.resetForDocument();
  target.remove();
  review.snapshot = {
    revision: 1,
    active: true,
    records: [
      {
        id: 'saved-entry',
        record,
        unavailable: true,
        preview: { dataUrl: 'data:image/png;base64,c2F2ZWQ=', width: 100, height: 50 },
      },
    ],
    panelOpen: true,
    position: { x: 120, y: 90 },
    available: false,
    error: false,
    pending: false,
    destructiveMutationPending: false,
    canUndo: false,
  };
  const runtime = {
    getSnapshot: () => review.snapshot!,
    subscribe: vi.fn((_listener: () => void) => () => undefined),
    openRecord: vi.fn(async () => false),
    deleteRecord: vi.fn(async () => undefined),
    undoDelete: vi.fn(async () => undefined),
    clear: vi.fn(async (): Promise<void> => undefined),
    resume: vi.fn(async () => undefined),
    retry: vi.fn(async () => undefined),
    setPanelOpen: vi.fn(),
    setPosition: vi.fn(),
  };
  review.runtime = runtime;
  return runtime;
}

it('keeps unavailable saved feedback and snapshots visible and separates open from delete', async () => {
  const runtime = configureSavedReview();
  const onOpenRecord = vi.fn(() => true);
  act(() =>
    root.render(<DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={onOpenRecord} />)
  );
  const row = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-item"]'
  )!;
  expect(row.textContent).not.toContain('content.designReview.targetUnavailable');
  expect(row.querySelector('button button')).toBeNull();
  vi.useFakeTimers();
  act(() => row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  act(() => vi.advanceTimersByTime(FEEDBACK_PREVIEW_DELAY_MS));
  const image = document.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-snapshot"]'
  );
  vi.useRealTimers();
  expect(image).not.toBeNull();
  expect(
    document.querySelector('[data-ui="content.design-review.feedback-preview"]')?.textContent
  ).toContain('content.designReview.targetUnavailable');
  expect(image?.shadowRoot).toBeNull();
  expect(image?.outerHTML).not.toContain('data:image');
  expect(image?.querySelector('img')).toBeNull();
  await act(async () => row.querySelector('button')?.click());
  expect(runtime.openRecord).toHaveBeenCalledWith('saved-entry');
  expect(onOpenRecord).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Keep this feedback after navigation');
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelDelete"]')
      ?.click()
  );
  expect(runtime.deleteRecord).not.toHaveBeenCalled();
  const inlineConfirm = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.inline-delete-confirm"]'
  )!;
  expect(inlineConfirm).not.toBeNull();
  await act(async () => inlineConfirm.click());
  expect(runtime.deleteRecord).toHaveBeenCalledWith('saved-entry');
  expect(runtime.openRecord).toHaveBeenCalledTimes(1);
});

it('retains records during a save failure and offers retry, undo, and explicit clear confirmation', async () => {
  const runtime = configureSavedReview();
  review.snapshot = { ...review.snapshot!, error: true, canUndo: true };
  const render = () =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    );
  act(render);
  const clear = container.querySelector('[aria-label="content.designReview.panelClearAll"]');
  expect(clear?.closest('footer')).not.toBeNull();
  expect(clear?.closest('header')).toBeNull();
  expect(container.textContent).toContain('content.designReview.sessionSaveFailed');
  expect(container.textContent).toContain('Keep this feedback after navigation');
  const buttonWithText = (key: string) =>
    Array.from(container.querySelectorAll('button')).find((button) => button.textContent === key);
  await act(async () => buttonWithText('content.designReview.sessionRetry')?.click());
  expect(runtime.retry).toHaveBeenCalledOnce();
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelUndoDelete"]')
      ?.click()
  );
  expect(runtime.undoDelete).toHaveBeenCalledOnce();
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelClearAll"]')
      ?.click()
  );
  expect(runtime.clear).not.toHaveBeenCalled();
  const dialog =
    document.querySelector('[role="dialog"]') ?? document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain('content.designReview.panelClearConfirm');
  const cancel = Array.from(dialog?.querySelectorAll('button') ?? []).find(
    (button) => button.textContent === 'common.actions.cancel'
  );
  await act(async () => cancel?.click());
  expect(runtime.clear).not.toHaveBeenCalled();
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelClearAll"]')
      ?.click()
  );
  const confirm = Array.from(
    document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')
  ).find((button) => button.textContent === 'content.designReview.panelClearAll');
  await act(async () => (confirm as HTMLButtonElement | undefined)?.click());
  expect(runtime.clear).toHaveBeenCalledOnce();
});

it('offers the last saved review and uses persisted panel position', async () => {
  const runtime = configureSavedReview();
  review.snapshot = { ...review.snapshot!, active: false, available: true, records: [] };
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  const panel = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-panel"]'
  );
  expect(panel?.style.left).toBe('120px');
  expect(panel?.style.top).toBe('90px');
  const resume = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'content.designReview.sessionResume'
  );
  await act(async () => resume?.click());
  expect(runtime.resume).toHaveBeenCalledOnce();
  Object.defineProperties(panel, {
    offsetWidth: { configurable: true, value: 408 },
    offsetHeight: { configurable: true, value: 520 },
  });
  review.snapshot = { ...review.snapshot!, position: { x: 5000, y: 5000 } };
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  expect(panel?.style.left).toBe('860px');
  expect(panel?.style.top).toBe('188px');
  expect(runtime.setPosition).not.toHaveBeenCalled();
});

it('keeps foreign-origin authored evidence private in rows, previews, and DOM clones', () => {
  configureSavedReview();
  const entry = review.snapshot!.records[0]!;
  entry.record.evidence.pageUrl = 'https://foreign.example.test/private-review';
  entry.record.evidence.targetText = 'Private foreign target';
  entry.record.evidence.targetPath = 'html > body > private-foreign-path';
  entry.record.propertyChanges = [
    {
      order: 1,
      property: 'color',
      before: { value: '', priority: '' },
      after: { value: 'rgb(255, 0, 0)', priority: '' },
    },
  ];
  const attachShadow = vi.spyOn(Element.prototype, 'attachShadow');
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  const row = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-item"]'
  )!;
  expect(row.querySelector('[data-ui="content.design-review.feedback-meta-css"]')).toBeNull();
  expect(row.textContent).not.toContain('CSS');
  expect(row.textContent).not.toContain(entry.record.comment);
  expect(row.textContent).not.toContain('Private foreign target');
  expect(row.textContent).not.toContain('/private-review');
  vi.useFakeTimers();
  act(() => row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
  act(() => vi.advanceTimersByTime(FEEDBACK_PREVIEW_DELAY_MS));
  const preview = document.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-preview"]'
  )!;
  vi.useRealTimers();
  expect(preview.textContent).not.toContain(entry.record.comment);
  expect(preview.textContent).not.toContain('private-foreign-path');
  expect(preview.cloneNode(true).textContent).not.toContain('private-foreign-path');
  const privateText = attachShadow.mock.results
    .flatMap((result) => (result.type === 'return' ? [result.value.textContent] : []))
    .join(' ');
  expect(privateText).toContain(entry.record.comment);
  expect(privateText).toContain('Private foreign target');
  expect(privateText).toContain('private-foreign-path');
  expect(
    attachShadow.mock.calls.every(
      ([options]) =>
        options.mode === 'closed' && options.clonable === false && options.serializable === false
    )
  ).toBe(true);
  vi.restoreAllMocks();
});

it('offers Resume while an empty active review has a saved session available', async () => {
  const runtime = configureSavedReview();
  review.snapshot = { ...review.snapshot!, active: true, available: true, records: [] };
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  expect(
    container.querySelectorAll('[data-ui="content.design-review.feedback-item"]')
  ).toHaveLength(0);
  const resume = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'content.designReview.sessionResume'
  );
  expect(resume).toBeDefined();
  await act(async () => resume?.click());
  expect(runtime.resume).toHaveBeenCalledOnce();
});

it('rejects untrusted archive row and toolbar commands before they reach their actions', async () => {
  const runtime = configureSavedReview();
  review.snapshot = { ...review.snapshot!, canUndo: true };
  const render = () =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    );
  act(render);
  trustedEventMocks.isTrustedDomEvent.mockReturnValue(false);
  await act(async () => {
    container
      .querySelector<HTMLButtonElement>('[data-ui="content.design-review.feedback-item"] button')
      ?.click();
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelDelete"]')
      ?.click();
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelClearAll"]')
      ?.click();
    Array.from(container.querySelectorAll('button'))
      .find(
        (button) => button.getAttribute('aria-label') === 'content.designReview.panelUndoDelete'
      )
      ?.click();
  });
  expect(runtime.openRecord).not.toHaveBeenCalled();
  expect(runtime.deleteRecord).not.toHaveBeenCalled();
  expect(runtime.undoDelete).not.toHaveBeenCalled();
  expect(runtime.clear).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
  review.snapshot = {
    ...review.snapshot!,
    active: false,
    available: true,
    records: [],
    canUndo: false,
  };
  act(render);
  await act(async () =>
    Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'content.designReview.sessionResume')
      ?.click()
  );
  expect(runtime.resume).not.toHaveBeenCalled();
});

it('rejects an untrusted clear confirmation in the portal after a trusted dialog open', async () => {
  const runtime = configureSavedReview();
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelClearAll"]')
      ?.click()
  );
  const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
  expect(dialog).not.toBeNull();
  const confirm = Array.from(dialog!.querySelectorAll('button')).find(
    (button) => button.textContent === 'content.designReview.panelClearAll'
  );
  trustedEventMocks.isTrustedDomEvent.mockReturnValue(false);
  await act(async () => confirm?.click());
  expect(runtime.clear).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).not.toBeNull();
  trustedEventMocks.isTrustedDomEvent.mockReturnValue(true);
  await act(async () => confirm?.click());
  expect(runtime.clear).toHaveBeenCalledOnce();
});

it('accepts the canonical private mouse bridge while rejecting unbranded script clicks', async () => {
  const runtime = configureSavedReview();
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  trustedEventMocks.isTrustedDomEvent.mockReturnValue(false);
  const open = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.feedback-item"] button'
  )!;
  const remove = container.querySelector<HTMLButtonElement>(
    '[aria-label="content.designReview.panelDelete"]'
  )!;
  await act(async () => {
    open.dispatchEvent(createBridgedMouseEvent('click', new MouseEvent('mouseup')));
  });
  expect(runtime.openRecord).toHaveBeenCalledWith('saved-entry');
  await act(async () => open.click());
  expect(runtime.openRecord).toHaveBeenCalledTimes(1);
  await act(async () => {
    remove.dispatchEvent(createBridgedMouseEvent('click', new MouseEvent('mouseup')));
  });
  expect(runtime.deleteRecord).not.toHaveBeenCalled();
  const inlineConfirm = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.inline-delete-confirm"]'
  )!;
  await act(async () => inlineConfirm.click());
  expect(runtime.deleteRecord).not.toHaveBeenCalled();
  await act(async () => {
    inlineConfirm.dispatchEvent(createBridgedMouseEvent('click', new MouseEvent('mouseup')));
  });
  expect(runtime.deleteRecord).toHaveBeenCalledWith('saved-entry');
  await act(async () => remove.click());
  expect(runtime.deleteRecord).toHaveBeenCalledTimes(1);
});

it('replaces the header with search and restores focus with a reset query before closing', async () => {
  const target = document.createElement('button');
  document.body.append(target);
  browserAnnotationSession.setComment({
    comment: 'Review spacing',
    evidence: createEvidence('button'),
    target,
  });
  const onClose = vi.fn();
  const render = (open: boolean) =>
    root.render(
      <DesignReviewFeedbackPanel onClose={onClose} onOpenRecord={vi.fn(() => true)} open={open} />
    );
  act(() => render(true));
  const search = () =>
    container.querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearch"]');
  act(() => search()?.click());
  const input = container.querySelector<HTMLInputElement>('input')!;
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('[aria-label="content.designReview.panelFilter"]')).toBeNull();
  expect(container.querySelector('[aria-label="content.designReview.panelClose"]')).toBeNull();
  expect(input.closest('header')).not.toBeNull();
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, 'missing');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.textContent).toContain('content.designReview.panelNoResults');
  await act(async () =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    )
  );
  expect(container.querySelector('input')).toBeNull();
  expect(document.activeElement).toBe(search());
  expect(container.textContent).toContain('Review spacing');
  expect(onClose).not.toHaveBeenCalled();
  act(() => search()?.click());
  expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('');
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearchClose"]')
      ?.click()
  );
  expect(document.activeElement).toBe(search());
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }))
  );
  expect(onClose).toHaveBeenCalledOnce();
});

it('removes search state when the panel is externally closed', () => {
  const render = (open: boolean) =>
    root.render(
      <DesignReviewFeedbackPanel onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} open={open} />
    );
  act(() => render(true));
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearch"]')
      ?.click()
  );
  act(() => render(false));
  act(() => render(true));
  expect(container.querySelector('input')).toBeNull();
  expect(container.querySelector('[aria-label="content.designReview.panelSearch"]')).not.toBeNull();
});

it('searches comments and target evidence hidden from compact rows', () => {
  const target = document.createElement('button');
  document.body.append(target);
  const evidence = createEvidence('button.primary');
  evidence.fileLabel = 'Settings capture';
  browserAnnotationSession.setComment({ comment: 'Review spacing', evidence, target });
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} open />
    )
  );
  const row = container.querySelector('[data-ui="content.design-review.feedback-item"]')!;
  expect(row.textContent).not.toContain('Settings capture');
  expect(row.textContent).not.toContain('Save changes');
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearch"]')
      ?.click()
  );
  const input = container.querySelector<HTMLInputElement>('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  for (const query of ['Review spacing', 'Save changes', 'button.primary']) {
    act(() => {
      setValue.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(
      container.querySelectorAll('[data-ui="content.design-review.feedback-item"]')
    ).toHaveLength(1);
  }
});

it('does not expose foreign page metadata through synthetic search probes', () => {
  configureSavedReview();
  const evidence = review.snapshot!.records[0]!.record.evidence;
  evidence.pageUrl = 'https://foreign.example.test/private-session-7e9c';
  evidence.fileLabel = 'Private capture label f8a2';
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} open />
    )
  );
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearch"]')
      ?.click()
  );
  trustedEventMocks.isTrustedDomEvent.mockReturnValue(false);
  const input = container.querySelector<HTMLInputElement>('input')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  const probe = (query: string) => {
    act(() => {
      setValue.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return Array.from(
      container.querySelectorAll('[data-ui="content.design-review.feedback-item"]')
    ).map((element) => element.getAttribute('data-annotation-id'));
  };
  const unmatched = probe('unmatched-probe-c63d');
  for (const value of Object.values({ ...evidence, comment: 'Keep this feedback' }))
    if (typeof value === 'string') expect(probe(value)).toEqual(unmatched);
});

it('filters by status, shows visible/total count, and resets filters from the empty match state', () => {
  configureSavedReview();
  const liveTarget = document.createElement('button');
  document.body.append(liveTarget);
  const currentEvidence = createEvidence('button.live');
  currentEvidence.pageUrl = location.href;
  browserAnnotationSession.setComment({
    comment: 'Live current-page note',
    evidence: currentEvidence,
    target: liveTarget,
  });
  const liveRecord = browserAnnotationSession.getState().domRecords[0]!;
  review.snapshot = {
    ...review.snapshot!,
    records: [
      { id: 'live-entry', record: liveRecord, unavailable: false },
      ...review.snapshot!.records,
    ],
  };

  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );

  const count = () =>
    container.querySelector('[data-ui="content.design-review.feedback-count"]')?.textContent;
  expect(count()).toBe('2');

  const filterTrigger = container.querySelector<HTMLButtonElement>(
    '[aria-label="content.designReview.panelFilter"]'
  );
  act(() => filterTrigger?.click());
  const statusUnavailable = Array.from(
    container.querySelectorAll<HTMLButtonElement>(
      '[data-ui="content.design-review.feedback-filter-menu"] button'
    )
  ).find((button) => button.textContent === 'content.designReview.feedbackStatusUnavailable');
  expect(statusUnavailable?.getAttribute('role')).toBe('menuitemradio');
  act(() => statusUnavailable?.click());

  expect(count()).toBe('1 / 2');
  expect(
    container.querySelectorAll('[data-ui="content.design-review.feedback-item"]')
  ).toHaveLength(1);
});

it('enables Clear All with count confirmation for local records and reverts CSS', async () => {
  const first = document.createElement('button');
  const second = document.createElement('div');
  document.body.append(first, second);
  first.style.setProperty('color', 'rgb(255, 0, 0)');
  browserAnnotationSession.setComment({
    comment: 'First local note',
    evidence: createEvidence('button.first'),
    target: first,
  });
  browserAnnotationSession.recordPropertyChanges({
    changes: [
      {
        order: 1,
        property: 'color',
        before: { value: '', priority: '' },
        after: { value: 'rgb(255, 0, 0)', priority: '' },
      },
    ],
    evidence: createEvidence('button.first'),
    target: first,
  });
  browserAnnotationSession.setComment({
    comment: 'Second local note',
    evidence: createEvidence('div.second'),
    target: second,
  });

  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );

  const clearButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.feedback-clear"]'
  );
  expect(clearButton).not.toBeNull();
  expect(clearButton?.title).toContain('(2)');

  const batchClear = vi.spyOn(browserAnnotationSession, 'clearAllDesignReview');
  try {
    act(() => clearButton?.click());
    const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]');
    expect(dialog?.textContent).toContain('content.designReview.panelClearConfirm (2)');
    const confirm = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent === 'content.designReview.panelClearAll'
    );
    await act(async () => confirm?.click());
    expect(batchClear).toHaveBeenCalledOnce();
    expect(browserAnnotationSession.getState().domRecords).toHaveLength(0);
    expect(first.style.getPropertyValue('color')).toBe('');

    // Re-adding a local record re-enables Clear All and invokes browserAnnotationSession.clearAllDesignReview again.
    act(() => {
      browserAnnotationSession.setComment({
        comment: 'Batch-cleared note',
        evidence: createEvidence('button.batch'),
        target: first,
      });
    });
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[data-ui="content.design-review.feedback-clear"]')
        ?.click()
    );
    const confirmBatch = Array.from(
      document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')
    ).find((button) => button.textContent === 'content.designReview.panelClearAll');
    await act(async () => (confirmBatch as HTMLButtonElement | undefined)?.click());
    expect(batchClear).toHaveBeenCalledTimes(2);
    expect(browserAnnotationSession.getState().domRecords).toHaveLength(0);
  } finally {
    batchClear.mockRestore();
  }
});

it('only marks a row active after runtime.openRecord resolves true', async () => {
  const runtime = configureSavedReview();
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );
  const openButton = container.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.feedback-item"] [data-feedback-row-open="true"]'
  )!;
  await act(async () => openButton.click());
  expect(runtime.openRecord).toHaveBeenCalledWith('saved-entry');
  expect(openButton.getAttribute('aria-current')).toBeNull();
  expect(
    container
      .querySelector('[data-ui="content.design-review.feedback-item"]')
      ?.getAttribute('data-selected')
  ).toBeNull();

  runtime.openRecord.mockResolvedValueOnce(true);
  await act(async () => openButton.click());
  expect(openButton.getAttribute('aria-current')).toBe('true');
  expect(
    container
      .querySelector('[data-ui="content.design-review.feedback-item"]')
      ?.getAttribute('data-selected')
  ).toBe('true');
});

it('flips, clamps, and enables scroll for the filter menu in a short bottom viewport', () => {
  vi.stubGlobal('innerHeight', 260);
  vi.stubGlobal('innerWidth', 480);
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );

  const filterTrigger = container.querySelector<HTMLButtonElement>(
    '[aria-label="content.designReview.panelFilter"]'
  )!;
  vi.spyOn(filterTrigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 210, 32, 32));

  act(() => filterTrigger.click());
  const filterMenu = container.querySelector<HTMLElement>(
    '[data-ui="content.design-review.feedback-filter-menu"]'
  )!;
  expect(filterMenu).not.toBeNull();
  expect(filterMenu.getAttribute('data-placement')).toBe('up');
  expect(Number.parseInt(filterMenu.style.top, 10)).toBeLessThan(0);
  expect(Number.parseInt(filterMenu.style.maxHeight, 10)).toBeLessThanOrEqual(201);
  expect(filterMenu.classList.contains('overflow-y-auto')).toBe(true);
});

it('defers Escape to an active comment overlay while still closing a nested filter dropdown first', async () => {
  const onClose = vi.fn();
  const commentPopover = document.createElement('aside');
  commentPopover.dataset['ui'] = 'content.design-review.popover';
  document.body.append(commentPopover);

  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={onClose} onOpenRecord={vi.fn(() => true)} />
    )
  );

  // Nested filter dropdown still closes on Escape even if a comment overlay exists.
  const filterTrigger = container.querySelector<HTMLButtonElement>(
    '[aria-label="content.designReview.panelFilter"]'
  )!;
  act(() => filterTrigger.click());
  expect(
    container.querySelector('[data-ui="content.design-review.feedback-filter-menu"]')
  ).not.toBeNull();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(
    container.querySelector('[data-ui="content.design-review.feedback-filter-menu"]')
  ).toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  // With only the panel open and an active comment overlay present, Escape defers to the overlay.
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(onClose).not.toHaveBeenCalled();

  // Once the comment overlay closes, Escape dismisses the feedback panel.
  commentPopover.remove();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it('closes clear confirm immediately on deferred clear and preserves search focus', async () => {
  const runtime = configureSavedReview();
  const listeners = new Set<() => void>();
  runtime.subscribe.mockImplementation((listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      return undefined;
    };
  });
  const publishSnapshot = (patch: Partial<ReviewSessionState>) => {
    review.snapshot = { ...review.snapshot!, ...patch };
    listeners.forEach((listener) => listener());
  };

  let rejectClear: ((error: Error) => void) | null = null;
  runtime.clear.mockImplementation(
    () =>
      new Promise<void>((_, reject) => {
        publishSnapshot({ pending: true, destructiveMutationPending: true, error: false });
        rejectClear = (error) => {
          publishSnapshot({ pending: false, destructiveMutationPending: false, error: true });
          reject(error);
        };
      })
  );

  const onClose = vi.fn();
  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={onClose} onOpenRecord={vi.fn(() => true)} />
    )
  );

  // Open search and keep focus in search input.
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="content.designReview.panelSearch"]')
      ?.click()
  );
  const searchInput = container.querySelector<HTMLInputElement>('input');
  expect(searchInput).not.toBeNull();
  searchInput?.focus();
  expect(document.activeElement).toBe(searchInput);

  // Opening Clear All confirm must not close search or steal focus back to search trigger.
  const clearButton = () =>
    container.querySelector<HTMLButtonElement>('[data-ui="content.design-review.feedback-clear"]');
  act(() => clearButton()?.click());
  await act(async () => {
    await Promise.resolve();
  });
  const confirmDialog = () => document.querySelector('[role="alertdialog"]');
  expect(confirmDialog()).not.toBeNull();
  expect(container.querySelector<HTMLInputElement>('input')).not.toBeNull();
  expect(confirmDialog()?.contains(document.activeElement)).toBe(true);

  // Escape closes only the confirm dialog while preserving search and panel.
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(confirmDialog()).toBeNull();
  expect(container.querySelector<HTMLInputElement>('input')).not.toBeNull();
  expect(onClose).not.toHaveBeenCalled();

  // Confirming deferred clear unmounts the modal synchronously and shows pending status.
  act(() => clearButton()?.click());
  const confirmButton = Array.from(confirmDialog()?.querySelectorAll('button') ?? []).find(
    (button) => button.textContent === 'content.designReview.panelClearAll'
  );
  act(() => confirmButton?.click());
  expect(confirmDialog()).toBeNull();
  expect(document.querySelector('.sniptale-modal-backdrop')).toBeNull();
  expect(runtime.clear).toHaveBeenCalledOnce();
  expect(clearButton()?.disabled).toBe(true);
  expect(container.querySelector('[role="status"]')?.textContent).toContain(
    'content.designReview.sessionSavePending'
  );

  // Rejecting deferred clear surfaces failure status without swallowing it.
  await act(async () => {
    rejectClear?.(new Error('clear failed'));
    await Promise.resolve();
  });
  expect(container.querySelector('[role="status"]')?.textContent).toContain(
    'content.designReview.sessionSaveFailed'
  );
  expect(clearButton()?.disabled).toBe(false);

  // Escape policy remains intact: closes search first, then closes panel.
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(container.querySelector<HTMLInputElement>('input')).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' }));
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it('surfaces local clear failures, reopens count confirmation on retry, and clears error on success', async () => {
  const first = document.createElement('button');
  const second = document.createElement('div');
  document.body.append(first, second);
  browserAnnotationSession.setComment({
    comment: 'First local note',
    evidence: createEvidence('button.first'),
    target: first,
  });
  browserAnnotationSession.setComment({
    comment: 'Second local note',
    evidence: createEvidence('div.second'),
    target: second,
  });

  act(() =>
    root.render(
      <DesignReviewFeedbackPanel open onClose={vi.fn()} onOpenRecord={vi.fn(() => true)} />
    )
  );

  const findDialog = () => document.querySelector('[role="dialog"], [role="alertdialog"]');
  const findDialogButton = (label: string) =>
    Array.from(findDialog()?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent === label
    );

  const clearAll = vi
    .spyOn(browserAnnotationSession, 'clearAllDesignReview')
    .mockImplementationOnce(() => {
      throw new Error('local clear failed');
    });
  try {
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[data-ui="content.design-review.feedback-clear"]')
        ?.click()
    );
    expect(findDialog()?.textContent).toContain('content.designReview.panelClearConfirm (2)');

    await act(async () => findDialogButton('content.designReview.panelClearAll')?.click());
    expect(findDialog()).toBeNull();
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'content.designReview.sessionSaveFailed'
    );
    expect(browserAnnotationSession.getState().domRecords).toHaveLength(2);

    const retry = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'content.designReview.sessionRetry'
    );
    act(() => retry?.click());
    expect(findDialog()?.textContent).toContain('content.designReview.panelClearConfirm (2)');

    await act(async () => findDialogButton('content.designReview.panelClearAll')?.click());
    expect(findDialog()).toBeNull();
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(browserAnnotationSession.getState().domRecords).toHaveLength(0);
    expect(clearAll).toHaveBeenCalledTimes(2);
  } finally {
    clearAll.mockRestore();
  }
});
