// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  initializeContentUiRoots,
  queryContentUiElement,
  registerContentOwnedPassiveChrome,
} from '../../platform/dom-host';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';

vi.mock('../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/trusted-events')>()),
  isTrustedKeyboardEvent: vi.fn(() => true),
  isTrustedMouseEvent: vi.fn(() => true),
  isTrustedPointerEvent: vi.fn(() => true),
}));

import { startDesignReviewPicker, type DesignReviewPickerRuntime } from './picker';
import { showDesignReviewFrame } from './frame';
import { browserAnnotationSession } from '../../parser/page-preparation/annotations';
import {
  pagePreparationHistory,
  type PagePreparationHistoryBridge,
} from '../../parser/page-preparation/history';
import { DEFAULT_BORDER_PRESET } from '../../../features/highlighter/style/defaults';

const inaccessibleIframeMocks = vi.hoisted(() => ({
  onSelect: null as ((iframe: HTMLIFrameElement) => void) | null,
}));

vi.mock('./inaccessible-iframe', () => ({
  addInaccessibleIframeSelectionListener: vi.fn((onSelect: (iframe: HTMLIFrameElement) => void) => {
    inaccessibleIframeMocks.onSelect = onSelect;
    return () => {
      inaccessibleIframeMocks.onSelect = null;
    };
  }),
}));

function makeVisible<T extends Element>(element: T): T {
  const rect = DOMRect.fromRect({ height: 32, width: 96, x: 20, y: 30 });
  Object.defineProperty(element, 'getBoundingClientRect', {
    configurable: true,
    value: () => rect,
  });
  Object.defineProperty(element, 'getClientRects', {
    configurable: true,
    value: () => ({
      0: rect,
      [Symbol.iterator]: () => [rect][Symbol.iterator](),
      item: (index: number) => (index === 0 ? rect : null),
      length: 1,
    }),
  });
  return element;
}

function expectFrameSummary(tagName: string): void {
  expect(
    queryContentUiElement('.sniptale-design-review-frame-summary')?.textContent?.startsWith(tagName)
  ).toBe(true);
}

let pickerRuntime: DesignReviewPickerRuntime | null = null;

function startPicker(
  overrides: Partial<Parameters<typeof startDesignReviewPicker>[0]> = {}
): DesignReviewPickerRuntime {
  pickerRuntime = startDesignReviewPicker({
    onDisableRequested: vi.fn(),
    onInspectorDismissRequested: vi.fn(() => true),
    onSelection: vi.fn(),
    ...overrides,
  });
  return pickerRuntime;
}

beforeEach(() => {
  document.body.replaceChildren();
  inaccessibleIframeMocks.onSelect = null;
});

afterEach(() => {
  pickerRuntime?.dispose();
  pickerRuntime = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('suspends page picking, Escape and inspection cursor without consuming text input', () => {
  const selected = makeVisible(document.createElement('p'));
  const outside = makeVisible(document.createElement('button'));
  document.body.append(selected, outside);
  const onSelection = vi.fn();
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const picker = startPicker({ onSelection, onDisableRequested, onInspectorDismissRequested });
  picker.selectElement(selected);
  picker.setTextEditing(true);
  expect(document.getElementById('sniptale-design-review-cursor-style')).toBeNull();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  outside.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  outside.dispatchEvent(click);
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  selected.dispatchEvent(escape);
  inaccessibleIframeMocks.onSelect?.(document.createElement('iframe'));
  expect(click.defaultPrevented).toBe(false);
  expect(escape.defaultPrevented).toBe(false);
  expect(onSelection).toHaveBeenCalledOnce();
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onDisableRequested).not.toHaveBeenCalled();
  picker.setTextEditing(false);
  expect(document.getElementById('sniptale-design-review-cursor-style')).not.toBeNull();
  outside.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
});

it('selects the exact rendered open-shadow DOM element and claims its click', () => {
  const host = makeVisible(document.createElement('article'));
  const root = host.attachShadow({ mode: 'open' });
  const target = makeVisible(document.createElement('button'));
  root.append(target);
  document.body.append(host);
  const onSelection = vi.fn();
  startPicker({ onSelection });

  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    clientX: 24,
    clientY: 36,
    composed: true,
  });
  target.dispatchEvent(event);

  expect(onSelection).toHaveBeenCalledOnce();
  expect(onSelection.mock.calls[0]?.[0].snapshot.element).toBe(target);
  expect(event.defaultPrevented).toBe(true);
});

it('keeps the preview frame pinned to the selected element while its inspector is open', () => {
  const contentHost = document.createElement('div');
  document.body.append(contentHost);
  initializeContentUiRoots(contentHost.attachShadow({ mode: 'open' }));
  const selected = makeVisible(document.createElement('button'));
  const hovered = makeVisible(document.createElement('article'));
  document.body.append(selected, hovered);
  startPicker();

  selected.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 24,
      clientY: 36,
      composed: true,
    })
  );
  hovered.dispatchEvent(
    new MouseEvent('mousemove', {
      bubbles: true,
      clientX: 24,
      clientY: 36,
      composed: true,
    })
  );

  expectFrameSummary('button');
});

it('dismisses the inspector on a page click, consumes that click, and resumes hover preview', () => {
  const contentHost = document.createElement('div');
  document.body.append(contentHost);
  initializeContentUiRoots(contentHost.attachShadow({ mode: 'open' }));
  const selected = makeVisible(document.createElement('button'));
  const outside = makeVisible(document.createElement('article'));
  const nextHover = makeVisible(document.createElement('section'));
  document.body.append(selected, outside, nextHover);
  const onInspectorDismissRequested = vi.fn(() => true);
  const onSelection = vi.fn();
  startPicker({ onInspectorDismissRequested, onSelection });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  const outsideClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  outside.dispatchEvent(outsideClick);

  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onSelection).toHaveBeenCalledOnce();
  expect(outsideClick.defaultPrevented).toBe(true);
  expectFrameSummary('article');

  nextHover.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  expectFrameSummary('section');
});

it('keeps the inspector and pinned frame when automatic comment save rejects dismissal', () => {
  const contentHost = document.createElement('div');
  document.body.append(contentHost);
  initializeContentUiRoots(contentHost.attachShadow({ mode: 'open' }));
  const selected = makeVisible(document.createElement('button'));
  const outside = makeVisible(document.createElement('article'));
  document.body.append(selected, outside);
  const onInspectorDismissRequested = vi.fn(() => false);
  startPicker({ onInspectorDismissRequested });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  const outsideClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  outside.dispatchEvent(outsideClick);
  outside.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));

  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(outsideClick.defaultPrevented).toBe(true);
  expectFrameSummary('button');
});

it('keeps inspector interactions inside the popover without requesting dismissal', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  document.body.append(contentHost);
  const popover = document.createElement('aside');
  popover.dataset['ui'] = 'content.design-review.popover';
  const control = document.createElement('button');
  popover.append(control);
  const outsideControl = document.createElement('button');
  contentRoot.append(popover, outsideControl);
  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const onInspectorDismissRequested = vi.fn(() => true);
  startPicker({ onInspectorDismissRequested });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  control.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, composed: true })
  );

  expect(onInspectorDismissRequested).not.toHaveBeenCalled();

  const outsideClick = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  outsideControl.dispatchEvent(outsideClick);

  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(outsideClick.defaultPrevented).toBe(false);
});

it('keeps the inspector open when text selection starts inside and releases outside', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  document.body.append(contentHost);
  const popover = document.createElement('aside');
  popover.dataset['ui'] = 'content.design-review.popover';
  const textarea = document.createElement('textarea');
  popover.append(textarea);
  contentRoot.append(popover);
  const selected = makeVisible(document.createElement('button'));
  const outside = makeVisible(document.createElement('button'));
  const onPageClick = vi.fn();
  outside.addEventListener('click', onPageClick);
  document.body.append(selected, outside);
  const onInspectorDismissRequested = vi.fn(() => true);
  startPicker({ onInspectorDismissRequested });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  textarea.dispatchEvent(
    new MouseEvent('pointerdown', { bubbles: true, cancelable: true, composed: true })
  );
  outside.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true }));
  const gestureClick = new MouseEvent('click', { bubbles: true, cancelable: true });
  outside.dispatchEvent(gestureClick);

  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(gestureClick.defaultPrevented).toBe(true);
  expect(onPageClick).not.toHaveBeenCalled();
  expectFrameSummary('button');

  outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  outside.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
});

it('keeps feedback and marker clicks inside the Design Review dismissal boundary', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  document.body.append(contentHost);
  const feedbackPanel = document.createElement('aside');
  feedbackPanel.dataset['ui'] = 'content.design-review.feedback-panel';
  const feedbackItem = document.createElement('button');
  feedbackPanel.append(feedbackItem);
  const marker = document.createElement('div');
  marker.dataset['ui'] = 'content.annotation-marker';
  const markerButton = document.createElement('button');
  marker.append(markerButton);
  const moveHud = document.createElement('div');
  moveHud.dataset['ui'] = 'content.design-review.move-hud';
  const moveInspect = document.createElement('button');
  moveHud.append(moveInspect);
  contentRoot.append(feedbackPanel, marker, moveHud);
  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const onInspectorDismissRequested = vi.fn(() => true);
  const runtime = startPicker({ onInspectorDismissRequested });

  for (const trigger of [feedbackItem, markerButton, moveInspect]) {
    expect(runtime.selectElement(selected)).toBe(true);
    trigger.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, composed: true })
    );
  }

  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
});

it('keeps portaled settings controls owned by the inspector inside its dismissal boundary', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  document.body.append(contentHost);
  const popover = document.createElement('aside');
  popover.dataset['ui'] = 'content.design-review.popover';
  const owner = document.createElement('div');
  owner.setAttribute(FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE, 'review-color');
  popover.append(owner);
  const portaledControl = document.createElement('button');
  portaledControl.setAttribute(FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE, 'review-color');
  const onControlClick = vi.fn();
  portaledControl.addEventListener('click', onControlClick);
  contentRoot.append(popover, portaledControl);
  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const onInspectorDismissRequested = vi.fn(() => true);
  startPicker({ onInspectorDismissRequested });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  portaledControl.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, composed: true })
  );

  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onControlClick).toHaveBeenCalledOnce();
});

it('selects the visible label proxy for an opacity-hidden checkbox menu trigger', () => {
  const input = makeVisible(document.createElement('input'));
  input.type = 'checkbox';
  input.id = 'p-lang-btn-checkbox';
  input.setAttribute('role', 'button');
  input.style.opacity = '0';
  const label = makeVisible(document.createElement('label'));
  label.htmlFor = input.id;
  label.textContent = '152 languages';
  document.body.append(input, label);
  const onSelection = vi.fn();
  startPicker({ onSelection });

  input.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 24,
      clientY: 36,
      composed: true,
    })
  );

  expect(onSelection).toHaveBeenCalledOnce();
  expect(onSelection.mock.calls[0]?.[0].snapshot.element).toBe(label);
});

it('programmatically selects the same visible label proxy as pointer navigation', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const input = makeVisible(document.createElement('input'));
  input.id = 'programmatic-language-toggle';
  input.style.opacity = '0';
  const label = makeVisible(document.createElement('label'));
  label.htmlFor = input.id;
  document.body.append(input, label);
  const onSelection = vi.fn();
  const runtime = startPicker({ onSelection });
  runtime.setMeasurementsExpanded(true);

  expect(runtime.selectElement(input)).toBe(true);
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).not.toBeNull();
  expect(onSelection.mock.calls[0]?.[0].snapshot.element).toBe(label);
});

it('does not project official findings to a label or ancestor when the exact target is unavailable', () => {
  const container = makeVisible(document.createElement('section'));
  const input = makeVisible(document.createElement('input'));
  input.id = 'unrendered-finding';
  input.style.opacity = '0';
  const label = makeVisible(document.createElement('label'));
  label.htmlFor = input.id;
  container.append(input, label);
  document.body.append(container);
  const onSelection = vi.fn();
  const runtime = startPicker({ onSelection });
  expect(runtime.selectElement(input, 'finding', true)).toBe(false);
  expect(onSelection).not.toHaveBeenCalled();
  expect(runtime.selectElement(input, 'finding')).toBe(true);
  expect(onSelection.mock.calls[0]?.[0].snapshot.element).toBe(label);
  expect(runtime.selectElement(label, 'finding', true)).toBe(true);
  expect(onSelection.mock.calls.at(-1)?.[0].snapshot.element).toBe(label);
  input.remove();
  expect(runtime.selectElement(input, 'finding', true)).toBe(false);
});

it('opens the exact live DOM element near its trailing-edge marker', () => {
  const target = makeVisible(document.createElement('button'));
  document.body.append(target);
  const onSelection = vi.fn();
  const runtime = startPicker({ onSelection });

  expect(runtime.selectElement(target)).toBe(true);
  expect(onSelection).toHaveBeenCalledWith(
    expect.objectContaining({
      anchor: { x: 92, y: 54 },
      snapshot: expect.objectContaining({ element: target }),
    }),
    'tree'
  );
});

it('selects a closed shadow host instead of its inaccessible descendant', () => {
  const host = makeVisible(document.createElement('article'));
  const root = host.attachShadow({ mode: 'closed' });
  const target = makeVisible(document.createElement('button'));
  root.append(target);
  document.body.append(host);
  const onSelection = vi.fn();
  startPicker({ onSelection });

  target.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 24,
      clientY: 36,
      composed: true,
    })
  );

  expect(onSelection).toHaveBeenCalledOnce();
  expect(onSelection.mock.calls[0]?.[0].snapshot.element).toBe(host);
});

it('ignores extension-owned controls instead of annotating the review UI', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  const control = makeVisible(document.createElement('button'));
  contentRoot.append(control);
  document.body.append(contentHost);
  const onSelection = vi.fn();
  startPicker({ onSelection });

  control.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
    })
  );

  expect(onSelection).not.toHaveBeenCalled();
});

it('defers Escape to the highest open Design Review layer before disabling the mode', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  const panel = document.createElement('aside');
  panel.dataset['ui'] = 'content.design-review.feedback-panel';
  contentRoot.append(panel);
  document.body.append(contentHost);
  const onDisableRequested = vi.fn();
  startPicker({ onDisableRequested });

  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onDisableRequested).not.toHaveBeenCalled();

  panel.remove();
  const actionMenu = document.createElement('div');
  actionMenu.dataset['ui'] = 'content.design-review.action-menu';
  contentRoot.append(actionMenu);
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onDisableRequested).not.toHaveBeenCalled();

  actionMenu.remove();
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onDisableRequested).toHaveBeenCalledOnce();
});

it('handles Escape pre-cancelled by the host page when no Design Review layer owns it', () => {
  const onDisableRequested = vi.fn();
  startPicker({ onDisableRequested });
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
  event.preventDefault();

  document.dispatchEvent(event);

  expect(onDisableRequested).toHaveBeenCalledOnce();
});

it('uses Escape to stop the inspector layer, then close it, before disabling Design Review', () => {
  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const onDisableRequested = vi.fn();
  let dismissRequests = 0;
  let runtime: ReturnType<typeof startPicker>;
  const onInspectorDismissRequested = vi.fn(() => {
    dismissRequests += 1;
    if (dismissRequests === 2) runtime.dismissSelection();
    return true;
  });
  runtime = startPicker({ onDisableRequested, onInspectorDismissRequested });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onDisableRequested).not.toHaveBeenCalled();

  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onInspectorDismissRequested).toHaveBeenCalledTimes(2);
  expect(onDisableRequested).not.toHaveBeenCalled();

  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onDisableRequested).toHaveBeenCalledOnce();
});

it('fails closed on a registered annotation marker instead of selecting the page below it', () => {
  const pageTarget = makeVisible(document.createElement('main'));
  document.body.append(pageTarget);
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  const marker = makeVisible(document.createElement('span'));
  marker.className = 'sniptale-annotation-marker-note';
  const unregisterMarker = registerContentOwnedPassiveChrome(marker);
  contentRoot.append(marker);
  document.body.append(contentHost);
  Object.defineProperty(document, 'elementsFromPoint', {
    configurable: true,
    value: vi.fn(() => [marker, pageTarget]),
  });
  const onSelection = vi.fn();
  startPicker({ onSelection });

  marker.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 24,
      clientY: 36,
      composed: true,
    })
  );

  expect(onSelection).not.toHaveBeenCalled();
  unregisterMarker();
});

it('removes the picker frame node on teardown', () => {
  const contentHost = document.createElement('div');
  document.body.append(contentHost);
  initializeContentUiRoots(contentHost.attachShadow({ mode: 'open' }));
  const target = makeVisible(document.createElement('button'));
  document.body.append(target);
  showDesignReviewFrame(target);
  const runtime = startPicker();

  expect(queryContentUiElement('.sniptale-design-review-frame')).not.toBeNull();
  expect(document.getElementById('sniptale-design-review-cursor-style')).not.toBeNull();

  runtime.dispose();
  pickerRuntime = null;
  expect(queryContentUiElement('.sniptale-design-review-frame')).toBeNull();
  expect(document.getElementById('sniptale-design-review-cursor-style')).toBeNull();
});

it('selects the exact element from an accessible same-origin iframe', () => {
  const iframe = makeVisible(document.createElement('iframe'));
  document.body.append(iframe);
  const target = makeVisible(
    iframe.contentDocument!.createElementNS('http://www.w3.org/2000/svg', 'rect')
  );
  iframe.contentDocument!.body.append(target);
  const onSelection = vi.fn();
  startPicker({ onSelection });

  target.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 8,
      clientY: 10,
    })
  );

  expect(onSelection).toHaveBeenCalledOnce();
  expect(onSelection.mock.calls[0]?.[0].snapshot.element).toBe(target);
});

it('anchors an inaccessible iframe through nested rendered scale in the top viewport', () => {
  const outerIframe = document.createElement('iframe');
  document.body.append(outerIframe);
  const innerIframe = outerIframe.contentDocument!.createElement('iframe');
  outerIframe.contentDocument!.body.append(innerIframe);
  Object.defineProperties(outerIframe, {
    clientLeft: { configurable: true, value: 3 },
    clientTop: { configurable: true, value: 4 },
    offsetHeight: { configurable: true, value: 120 },
    offsetWidth: { configurable: true, value: 160 },
  });
  Object.defineProperties(innerIframe, {
    offsetHeight: { configurable: true, value: 25 },
    offsetWidth: { configurable: true, value: 50 },
  });
  Object.defineProperty(outerIframe, 'getBoundingClientRect', {
    configurable: true,
    value: () => DOMRect.fromRect({ height: 240, width: 320, x: 100, y: 200 }),
  });
  Object.defineProperty(innerIframe, 'getBoundingClientRect', {
    configurable: true,
    value: () => DOMRect.fromRect({ height: 50, width: 100, x: 10, y: 20 }),
  });
  Object.defineProperty(innerIframe, 'getClientRects', {
    configurable: true,
    value: () => ({
      0: innerIframe.getBoundingClientRect(),
      [Symbol.iterator]: () => [innerIframe.getBoundingClientRect()][Symbol.iterator](),
      item: (index: number) => (index === 0 ? innerIframe.getBoundingClientRect() : null),
      length: 1,
    }),
  });
  const onSelection = vi.fn();
  startPicker({ onSelection });

  inaccessibleIframeMocks.onSelect?.(innerIframe);

  expect(onSelection).toHaveBeenCalledOnce();
  expect(onSelection.mock.calls[0]?.[0]).toMatchObject({
    anchor: { x: 302, y: 272 },
    snapshot: { element: innerIframe },
  });
});

it('restores inaccessible iframe preview after dismissal and keeps the pin when dismissal fails', () => {
  const contentHost = document.createElement('div');
  document.body.append(contentHost);
  initializeContentUiRoots(contentHost.attachShadow({ mode: 'open' }));
  const selected = makeVisible(document.createElement('button'));
  const iframe = makeVisible(document.createElement('iframe'));
  document.body.append(selected, iframe);
  const onInspectorDismissRequested = vi.fn(() => false);
  const onSelection = vi.fn();
  startPicker({ onInspectorDismissRequested, onSelection });
  selected.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

  inaccessibleIframeMocks.onSelect?.(iframe);

  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onSelection).toHaveBeenCalledOnce();
  expectFrameSummary('button');

  onInspectorDismissRequested.mockReturnValue(true);
  inaccessibleIframeMocks.onSelect?.(iframe);

  expect(onInspectorDismissRequested).toHaveBeenCalledTimes(2);
  expect(onSelection).toHaveBeenCalledOnce();
  expectFrameSummary('iframe');
});

it('pins measurements to selection across page hover and owned UI', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const { appContainer } = initializeContentUiRoots(shadow);
  const control = document.createElement('button');
  appContainer.append(control);
  const selected = makeVisible(document.createElement('section'));
  const hovered = makeVisible(document.createElement('button'));
  const neighbor = makeVisible(document.createElement('div'));
  Object.defineProperty(neighbor, 'getBoundingClientRect', {
    configurable: true,
    value: () => new DOMRect(150, 30, 50, 32),
  });
  document.body.append(selected, hovered, neighbor);
  const onSelection = vi.fn();
  const runtime = startPicker({ onSelection });
  runtime.selectElement(selected);
  runtime.setMeasurementsEnabled(true);
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).not.toBeNull();
  hovered.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  expectFrameSummary('section');
  expect(onSelection).toHaveBeenCalledTimes(1);
  expect(
    queryContentUiElement('[data-ui="content.design-review.measurements"]')?.textContent
  ).toContain('34 px');
  const layer = queryContentUiElement('[data-ui="content.design-review.measurements"]');
  control.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).toBe(layer);
  runtime.setMeasurementsEnabled(false);
  hovered.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).toBeNull();
});

it.each(['popover', 'feedback-panel'])(
  'keeps measurement projection stable through %s control and comment interactions',
  (surface) => {
    const host = document.createElement('div');
    document.body.append(host);
    const contentRoot = host.attachShadow({ mode: 'open' });
    initializeContentUiRoots(contentRoot);
    const panel = document.createElement('aside');
    panel.dataset['ui'] = `content.design-review.${surface}`;
    const control = document.createElement('button');
    const comment = document.createElement('textarea');
    panel.append(control, comment);
    contentRoot.append(panel);
    const selected = makeVisible(document.createElement('button'));
    document.body.append(selected);
    const onSelection = vi.fn();
    const onDismiss = vi.fn(() => true);
    const onPageClick = vi.fn();
    selected.addEventListener('click', onPageClick);
    const picker = startPicker({ onSelection, onInspectorDismissRequested: onDismiss });
    picker.setMeasurementsEnabled(true);
    picker.setMeasurementsExpanded(true);
    expect(picker.selectElement(selected)).toBe(true);
    const projection = queryContentUiElement('[data-ui="content.design-review.measurements"]');
    expect(projection).not.toBeNull();
    const rulers = [...projection!.children];
    for (const input of [control, comment]) {
      input.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
      input.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
      input.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).toBe(
        projection
      );
      expect([...projection!.children]).toEqual(rulers);
    }
    expect(onSelection).toHaveBeenCalledOnce();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onPageClick).not.toHaveBeenCalled();
  }
);

it('projects additional-only measurements for inaccessible iframe selection and clears on dismissal', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const iframe = makeVisible(document.createElement('iframe'));
  document.body.append(iframe);
  const runtime = startPicker();
  runtime.setMeasurementsExpanded(true);
  inaccessibleIframeMocks.onSelect?.(iframe);
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).not.toBeNull();
  inaccessibleIframeMocks.onSelect?.(iframe);
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).toBeNull();
});

it.each(['mode', 'annotations-export'])(
  'defers Escape while the toolbar %s menu owns the interaction',
  (menu) => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    initializeContentUiRoots(root);
    const toolbar = document.createElement('div');
    toolbar.dataset['ui'] = 'content.toolbar.root';
    toolbar.dataset['menuOpen'] = 'true';
    const trigger = document.createElement('button');
    trigger.dataset['menuOpen'] = 'true';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'true');
    trigger.dataset['ui'] = `content.toolbar.${menu}-button`;
    toolbar.append(trigger);
    root.append(toolbar);
    document.body.append(host);
    const onDisableRequested = vi.fn();
    startPicker({ onDisableRequested });
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    expect(onDisableRequested).not.toHaveBeenCalled();
    trigger.dataset['menuOpen'] = 'false';
    toolbar.removeAttribute('data-menu-open');
    trigger.setAttribute('aria-expanded', 'false');
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    expect(onDisableRequested).toHaveBeenCalledOnce();
  }
);

it.each(['comment', 'inspect'] as const)(
  'defers Escape to visible feedback search before dismissing active %s and closes one layer per Escape',
  (activeLayer) => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    initializeContentUiRoots(root);
    const panel = document.createElement('aside');
    panel.dataset['ui'] = 'content.design-review.feedback-panel';
    const searchControls = document.createElement('div');
    searchControls.dataset['ui'] = 'content.design-review.feedback-search-controls';
    const searchInput = document.createElement('input');
    searchControls.append(searchInput);
    panel.append(searchControls);
    root.append(panel);
    const target = makeVisible(document.createElement('button'));
    document.body.append(host, target);

    let inspectorOpen = activeLayer === 'inspect';
    const onDisableRequested = vi.fn();
    let runtime: DesignReviewPickerRuntime;
    const onInspectorDismissRequested = vi.fn(() => {
      inspectorOpen = false;
      runtime.dismissSelection();
      return true;
    });
    runtime = startPicker({
      hasInspector: () => inspectorOpen,
      onDisableRequested,
      onInspectorDismissRequested,
    });
    if (activeLayer === 'comment') {
      expect(runtime.selectElement(target)).toBe(true);
    }
    searchInput.focus();

    // 1st Escape: visible/focused feedback search owns Escape; active comment/inspect stays open.
    const firstEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    searchInput.dispatchEvent(firstEscape);
    expect(firstEscape.defaultPrevented).toBe(false);
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
    expect(onDisableRequested).not.toHaveBeenCalled();

    // Hidden search controls do not block Escape (simulating search closed / hidden ancestor).
    searchControls.hidden = true;

    // 2nd Escape: closes the active comment/inspect layer, not the feedback panel or mode.
    const secondEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    document.dispatchEvent(secondEscape);
    expect(secondEscape.defaultPrevented).toBe(true);
    expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
    expect(onDisableRequested).not.toHaveBeenCalled();

    // 3rd Escape: feedback panel still open, so picker defers to panel.
    const thirdEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    document.dispatchEvent(thirdEscape);
    expect(thirdEscape.defaultPrevented).toBe(false);
    expect(onDisableRequested).not.toHaveBeenCalled();

    // 4th Escape: after feedback panel closes, disables Design Review mode.
    panel.remove();
    const fourthEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    document.dispatchEvent(fourthEscape);
    expect(fourthEscape.defaultPrevented).toBe(true);
    expect(onDisableRequested).toHaveBeenCalledOnce();
  }
);

it.each(['annotation-fence', 'history-fence'] as const)(
  'suspends picking without blocking host page navigation while %s is active and resumes on release',
  (fenceKind) => {
    const contentHost = document.createElement('div');
    document.body.append(contentHost);
    initializeContentUiRoots(contentHost.attachShadow({ mode: 'open' }));
    const link = makeVisible(document.createElement('a'));
    link.href = '#section';
    document.body.append(link);
    const onSelection = vi.fn();
    const onDisableRequested = vi.fn();
    const onInspectorDismissRequested = vi.fn(() => true);
    const runtime = startPicker({
      onDisableRequested,
      onInspectorDismissRequested,
      onSelection,
    });

    const annotationFence =
      fenceKind === 'annotation-fence'
        ? browserAnnotationSession.acquireDesignReviewMutationFence()
        : null;
    const historyBridge: PagePreparationHistoryBridge | null =
      fenceKind === 'history-fence'
        ? {
            applySnapshot: () => undefined,
            captureSnapshot: () => ({
              annotations: browserAnnotationSession.captureSnapshot(),
              frameSession: {
                frames: [],
                globalEffectMode: 'border',
                globalStepBadgeSettings: { autoMode: true },
                sessionBorderPreset: DEFAULT_BORDER_PRESET,
                sessionBlurSettings: { amount: 8, blurType: 'gaussian', showBorder: true },
                sessionCalloutStyle: null,
                sessionFocusSettings: { opacity: 0.5, showBorder: false },
                sessionStepBadgeTemplate: null,
                stepBadgeOrder: [],
              },
            }),
          }
        : null;
    if (historyBridge) pagePreparationHistory.registerBridge(historyBridge);
    const historyTxKey = 'design-review:picker-fence';
    const historyTxStarted =
      fenceKind === 'history-fence'
        ? pagePreparationHistory.beginTransaction(historyTxKey, null, 'design-review', {
            exclusive: true,
          })
        : false;
    if (fenceKind === 'history-fence') {
      expect(historyTxStarted).toBe(true);
      expect(pagePreparationHistory.isTransactionFenced('design-review')).toBe(true);
    }

    try {
      const hostClick = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(hostClick);
      expect(hostClick.defaultPrevented).toBe(false);
      expect(onSelection).not.toHaveBeenCalled();
      expect(document.getElementById('sniptale-design-review-cursor-style')).toBeNull();
      expect(runtime.selectElement(link)).toBe(false);

      const escape = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      document.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
      expect(onInspectorDismissRequested).not.toHaveBeenCalled();
      expect(onDisableRequested).not.toHaveBeenCalled();
    } finally {
      annotationFence?.release();
      if (historyTxStarted) pagePreparationHistory.cancelTransaction(historyTxKey);
      if (historyBridge) pagePreparationHistory.unregisterBridge(historyBridge);
    }

    // After fence release, picking and Escape resume immediately.
    const resumedClick = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(resumedClick);
    expect(resumedClick.defaultPrevented).toBe(true);
    expect(onSelection).toHaveBeenCalledOnce();
    expect(document.getElementById('sniptale-design-review-cursor-style')).not.toBeNull();
  }
);

it('defers Escape only while the Move HUD z-index input is focused and dismisses on HUD focus', () => {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(root);
  const moveHud = document.createElement('div');
  moveHud.dataset['ui'] = 'content.design-review.move-hud';
  const zInput = document.createElement('input');
  zInput.dataset['ui'] = 'content.design-review.move-z-index-value';
  const hudButton = document.createElement('button');
  hudButton.dataset['ui'] = 'content.design-review.move-z-index-increment';
  moveHud.append(zInput, hudButton);
  root.append(moveHud);
  const target = makeVisible(document.createElement('button'));
  document.body.append(host, target);

  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const runtime = startPicker({ onDisableRequested, onInspectorDismissRequested });
  expect(runtime.selectElement(target)).toBe(true);

  const localEscape = vi.fn((event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      zInput.blur();
    }
  });
  zInput.addEventListener('keydown', localEscape);

  // Focused Move HUD z-index input owns Escape so its local draft-cancel handler runs.
  zInput.focus();
  expect(root.activeElement).toBe(zInput);
  const inputEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    key: 'Escape',
  });
  zInput.dispatchEvent(inputEscape);
  expect(localEscape).toHaveBeenCalledOnce();
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onDisableRequested).not.toHaveBeenCalled();
  expect(root.activeElement).not.toBe(zInput);

  // Once focus moves to another Move HUD control, Escape is no longer deferred and dismisses.
  hudButton.focus();
  expect(root.activeElement).toBe(hudButton);
  const hudEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    key: 'Escape',
  });
  hudButton.dispatchEvent(hudEscape);
  expect(hudEscape.defaultPrevented).toBe(true);
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onDisableRequested).not.toHaveBeenCalled();
});

it('defers Escape to the active owned hex editor only while it is editable', () => {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(root);
  const inspector = document.createElement('aside');
  inspector.dataset['ui'] = 'content.design-review.tool-panel';
  const editor = document.createElement('div');
  editor.dataset['ui'] = 'shared.ui.color-selector.value-editor';
  const hexInput = document.createElement('input');
  editor.append(hexInput);
  inspector.append(editor);
  root.append(inspector);
  const target = makeVisible(document.createElement('button'));
  document.body.append(host, target);
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const runtime = startPicker({ onDisableRequested, onInspectorDismissRequested });
  expect(runtime.selectElement(target)).toBe(true);
  const localEscape = vi.fn((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    hexInput.readOnly = true;
  });
  hexInput.addEventListener('keydown', localEscape);
  hexInput.focus();
  expect(root.activeElement).toBe(hexInput);
  const escape = () =>
    new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      composed: true,
      key: 'Escape',
    });
  hexInput.dispatchEvent(escape());
  expect(localEscape).toHaveBeenCalledOnce();
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onDisableRequested).not.toHaveBeenCalled();

  // A non-editable field must not suppress the workspace Escape action.
  hexInput.dispatchEvent(escape());
  expect(localEscape).toHaveBeenCalledOnce();
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onDisableRequested).not.toHaveBeenCalled();
});
