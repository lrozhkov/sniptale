// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initializeContentUiRoots, queryContentUiElement } from '../../platform/dom-host';
import {
  FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE,
  FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE,
} from '@sniptale/ui/floating-interactions/ownership';
import { getDocumentFloatingEscapeStack } from '@sniptale/ui/floating-interactions/dismissal';

vi.mock('../../platform/trusted-events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/trusted-events')>()),
  isTrustedKeyboardEvent: vi.fn(() => true),
  isTrustedMouseEvent: vi.fn(() => true),
  isTrustedPointerEvent: vi.fn(() => true),
}));

import { startDesignReviewPicker, type DesignReviewPickerRuntime } from './picker';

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
});

afterEach(() => {
  pickerRuntime?.dispose();
  pickerRuntime = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it('replaces the selected page target in one click for an independent tool', () => {
  const first = makeVisible(document.createElement('p'));
  const second = makeVisible(document.createElement('button'));
  document.body.append(first, second);
  const onSelection = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const picker = startPicker({
    onSelection,
    onInspectorDismissRequested,
    replaceSelectionOnClick: () => true,
  });
  picker.selectElement(first);
  second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(onSelection).toHaveBeenLastCalledWith(
    expect.objectContaining({ snapshot: expect.objectContaining({ element: second }) }),
    'page'
  );
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
});

it('leaves Escape from an inspector select menu to that floating layer', () => {
  const contentHost = document.createElement('div');
  const contentRoot = contentHost.attachShadow({ mode: 'open' });
  initializeContentUiRoots(contentRoot);
  document.body.append(contentHost);
  const panel = document.createElement('aside');
  panel.dataset['ui'] = 'content.design-review.tool-panel';
  const owner = document.createElement('div');
  owner.setAttribute(FLOATING_INTERACTION_OWNER_ID_ATTRIBUTE, 'review-weight');
  panel.append(owner);
  const menu = makeVisible(document.createElement('div'));
  menu.setAttribute(FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE, 'review-weight');
  contentRoot.append(panel, menu);
  const selected = makeVisible(document.createElement('button'));
  document.body.append(selected);
  const dismiss = vi.fn(() => true);
  startPicker({ onInspectorDismissRequested: dismiss }).selectElement(selected);
  const escape = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  menu.dispatchEvent(escape);
  expect(dismiss).not.toHaveBeenCalled();
  expect(escape.defaultPrevented).toBe(false);
});

it('keeps its previous selected frame when the mode rejects a target', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const first = makeVisible(document.createElement('button')),
    second = makeVisible(document.createElement('p'));
  document.body.append(first, second);
  const onSelection = vi.fn(() => true);
  const picker = startPicker({ onSelection, replaceSelectionOnClick: () => true });
  picker.selectElement(first);
  onSelection.mockReturnValue(false);
  second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expectFrameSummary('button');
  expect(picker.selectElement(second, 'finding')).toBe(false);
  expectFrameSummary('button');
});

it('dismisses Check without a selected object before disabling review mode', () => {
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  let open = true;
  startPicker({ onDisableRequested, onInspectorDismissRequested, hasInspector: () => open });
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onDisableRequested).not.toHaveBeenCalled();
  open = false;
  document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
  expect(onDisableRequested).toHaveBeenCalledOnce();
});

it('keeps selection A while previewing B and clears the candidate on exit and retarget', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const first = makeVisible(document.createElement('button'));
  const second = makeVisible(document.createElement('p'));
  document.body.append(first, second);
  const onSelection = vi.fn();
  const picker = startPicker({ onSelection, replaceSelectionOnClick: () => true });
  picker.selectElement(first);
  second.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  const selected = queryContentUiElement<HTMLElement>(
    '.sniptale-design-review-frame[data-state="selected"]'
  );
  const candidate = queryContentUiElement<HTMLElement>('.sniptale-design-review-candidate-frame');
  expect(selected?.textContent).toContain('button');
  expect(candidate?.textContent).toContain('p');
  expect(candidate?.style.display).toBe('block');
  expect(candidate?.style.border).toBe('1px solid rgb(0, 0, 0)');
  expect(onSelection).toHaveBeenCalledOnce();
  document.dispatchEvent(new MouseEvent('mouseleave'));
  expect(candidate?.style.display).toBe('none');
  second.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  second.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(selected?.textContent).toContain('p');
  expect(candidate?.style.display).toBe('none');
  picker.dismissSelection();
  expect(selected?.style.display).toBe('none');
  expect(candidate?.style.display).toBe('none');
  picker.dispose();
  pickerRuntime = null;
  expect(candidate?.isConnected).toBe(false);
});

it('retains the comparison preview when leaving a descendant for owned inspector chrome', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(root);
  const panel = document.createElement('aside');
  panel.dataset['ui'] = 'content.design-review.tool-panel';
  const control = document.createElement('button');
  panel.append(control);
  root.append(panel);
  const first = makeVisible(document.createElement('button'));
  const second = makeVisible(document.createElement('p'));
  document.body.append(first, second);
  const onHover = vi.fn();
  const picker = startPicker({ onHover, trackHover: () => true });
  picker.selectElement(first);

  second.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  expect(onHover).toHaveBeenLastCalledWith(second);
  const previewUpdates = onHover.mock.calls.length;

  // Native mouseleave does not bubble, but a document capture listener sees it.
  second.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: host }));
  control.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
  expect(onHover).toHaveBeenCalledTimes(previewUpdates);
  expect(onHover).toHaveBeenLastCalledWith(second);

  document.dispatchEvent(new MouseEvent('mouseleave'));
  expect(onHover).toHaveBeenLastCalledWith(null);
});

it('clears comparison hover on an actual accessible frame document exit, not its descendants', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const iframe = makeVisible(document.createElement('iframe'));
  document.body.append(iframe);
  const frameDocument = iframe.contentDocument!;
  const target = makeVisible(frameDocument.createElement('button'));
  frameDocument.body.append(target);
  const onHover = vi.fn();
  startPicker({ onHover, trackHover: () => true });

  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  expect(onHover).toHaveBeenLastCalledWith(target);
  const previewUpdates = onHover.mock.calls.length;
  target.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: frameDocument.body }));
  expect(onHover).toHaveBeenCalledTimes(previewUpdates);

  frameDocument.dispatchEvent(new MouseEvent('mouseleave'));
  expect(onHover).toHaveBeenLastCalledWith(null);
});

it('clears the candidate during inspector interaction, suppression, and editing', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(root);
  const panel = document.createElement('aside');
  panel.dataset['ui'] = 'content.design-review.tool-panel';
  root.append(panel);
  const first = makeVisible(document.createElement('button'));
  const second = makeVisible(document.createElement('p'));
  document.body.append(first, second);
  let suppressed = false;
  const picker = startPicker({ isFrameSuppressed: () => suppressed });
  picker.selectElement(first);
  const hover = () => second.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  hover();
  const candidate = queryContentUiElement<HTMLElement>('.sniptale-design-review-candidate-frame');
  panel.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
  expect(candidate?.style.display).toBe('none');
  hover();
  suppressed = true;
  picker.refreshFrame();
  expect(candidate?.style.display).toBe('none');
  suppressed = false;
  picker.refreshFrame();
  expect(candidate?.style.display).toBe('block');
  picker.setTextEditing(true);
  expect(candidate?.style.display).toBe('none');
  picker.setTextEditing(false);
  expect(candidate?.style.display).toBe('none');
  hover();
  second.remove();
  picker.refreshFrame();
  expect(candidate?.style.display).toBe('none');
});

it('releases native page interaction, cursor, hover, and frames while navigation is active', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const target = makeVisible(document.createElement('a'));
  target.href = '#next';
  document.body.append(target);
  let enabled = true;
  const onSelection = vi.fn();
  const onHover = vi.fn();
  const picker = startPicker({
    onSelection,
    onHover,
    trackHover: () => true,
    isPageInteractionEnabled: () => enabled,
  });
  picker.selectElement(target);
  picker.setMeasurementsExpanded(true);
  enabled = false;
  picker.refreshFrame();
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  const nativeClick = vi.fn();
  target.addEventListener('click', nativeClick);
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  target.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(false);
  expect(nativeClick).toHaveBeenCalledOnce();
  expect(onSelection).toHaveBeenCalledOnce();
  expect(onHover).toHaveBeenLastCalledWith(null);
  expect(document.getElementById('sniptale-design-review-cursor-style')).toBeNull();
  picker.selectElement(target, 'feedback');
  expect(queryContentUiElement('[data-ui="content.design-review.measurements"]')).toBeNull();
  expect(queryContentUiElement<HTMLElement>('.sniptale-design-review-frame')?.style.display).toBe(
    'none'
  );
  enabled = true;
  picker.refreshFrame();
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  expect(onHover).toHaveBeenLastCalledWith(target);
  expectFrameSummary('a');
});

it('pops Escape in strict layer order: alertdialog -> active selection -> feedback panel -> mode exit', () => {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(shadow);
  document.body.append(host);

  const feedbackPanel = document.createElement('aside');
  feedbackPanel.dataset['ui'] = 'content.design-review.feedback-panel';
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'alertdialog');
  shadow.append(feedbackPanel, dialog);

  const target = makeVisible(document.createElement('button'));
  document.body.append(target);
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const picker = startPicker({ onDisableRequested, onInspectorDismissRequested });
  picker.selectElement(target);

  const laterPanelListener = vi.fn();
  window.addEventListener('keydown', laterPanelListener, true);
  try {
    // 1. Confirm dialog owns Escape first; picker yields without dismissing selection.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
    expect(onDisableRequested).not.toHaveBeenCalled();

    // A non-modal inline confirmation also owns Escape before the selected page target.
    dialog.removeAttribute('role');
    dialog.dataset['ui'] = 'content.design-review.inline-delete-confirmation';
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
    expect(onDisableRequested).not.toHaveBeenCalled();

    // 2. With dialog closed, active selection owns Escape above feedback panel and stops propagation.
    dialog.remove();
    laterPanelListener.mockClear();
    const secondEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    document.dispatchEvent(secondEscape);
    expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
    expect(secondEscape.defaultPrevented).toBe(true);
    expect(laterPanelListener).not.toHaveBeenCalled();
    expect(onDisableRequested).not.toHaveBeenCalled();

    // 3. After selection dismisses, Escape defers to feedback panel instead of disabling mode.
    picker.dismissSelection();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    expect(laterPanelListener).toHaveBeenCalledOnce();
    expect(onDisableRequested).not.toHaveBeenCalled();

    // 4. With feedback panel closed, Escape disables Design Review mode.
    feedbackPanel.remove();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    expect(onDisableRequested).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener('keydown', laterPanelListener, true);
  }
});

it('does not intercept host page Escape in Navigate mode unless Checks is open', () => {
  const target = makeVisible(document.createElement('button'));
  document.body.append(target);
  let checkOpen = false;
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const picker = startPicker({
    onDisableRequested,
    onInspectorDismissRequested,
    hasInspector: () => checkOpen,
    isPageInteractionEnabled: () => false,
  });
  picker.selectElement(target);

  const pageEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Escape',
  });
  document.dispatchEvent(pageEscape);
  expect(pageEscape.defaultPrevented).toBe(false);
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onDisableRequested).not.toHaveBeenCalled();

  checkOpen = true;
  const checkEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Escape',
  });
  document.dispatchEvent(checkEscape);
  expect(checkEscape.defaultPrevented).toBe(true);
  expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
  expect(onDisableRequested).not.toHaveBeenCalled();
});

it('yields Escape to a visible Feedback filter menu before dismissing active inspector', () => {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  initializeContentUiRoots(shadow);
  document.body.append(host);

  const feedbackPanel = document.createElement('aside');
  feedbackPanel.dataset['ui'] = 'content.design-review.feedback-panel';
  const filterMenu = document.createElement('div');
  filterMenu.dataset['ui'] = 'content.design-review.feedback-filter-menu';
  filterMenu.setAttribute('role', 'menu');
  feedbackPanel.append(filterMenu);
  shadow.append(feedbackPanel);

  const target = makeVisible(document.createElement('button'));
  document.body.append(target);
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const picker = startPicker({ onDisableRequested, onInspectorDismissRequested });
  picker.selectElement(target);

  const closeFilter = vi.fn(() => {
    filterMenu.remove();
    return true;
  });
  const popFilterLayer = getDocumentFloatingEscapeStack(document).push({
    onEscape: closeFilter,
  });

  try {
    // 1. Open inline Feedback filter menu owns Escape above active inspector.
    const firstEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    document.dispatchEvent(firstEscape);
    expect(closeFilter).toHaveBeenCalledOnce();
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
    expect(onDisableRequested).not.toHaveBeenCalled();
    popFilterLayer();

    // 2. Hidden menu elements do not block inspector dismissal on the next Escape.
    const hiddenMenu = document.createElement('div');
    hiddenMenu.setAttribute('role', 'menu');
    hiddenMenu.hidden = true;
    feedbackPanel.append(hiddenMenu);

    const secondEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    });
    document.dispatchEvent(secondEscape);
    expect(onInspectorDismissRequested).toHaveBeenCalledOnce();
    expect(secondEscape.defaultPrevented).toBe(true);
    expect(onDisableRequested).not.toHaveBeenCalled();

    // 3. Portaled filter menu also owns Escape and pointer clicks without dismissing selection.
    const portaledMenu = makeVisible(document.createElement('div'));
    portaledMenu.dataset['ui'] = 'content.design-review.feedback-filter-menu';
    portaledMenu.setAttribute('role', 'menu');
    shadow.append(portaledMenu);
    onInspectorDismissRequested.mockClear();

    portaledMenu.dispatchEvent(
      new MouseEvent('click', { bubbles: true, composed: true, cancelable: true })
    );
    document.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  } finally {
    popFilterLayer();
  }
});

it('ignores Escape during IME composition so composing drafts are not dismissed', () => {
  const target = makeVisible(document.createElement('button'));
  document.body.append(target);
  const onDisableRequested = vi.fn();
  const onInspectorDismissRequested = vi.fn(() => true);
  const picker = startPicker({ onDisableRequested, onInspectorDismissRequested });
  picker.selectElement(target);

  const composingEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    isComposing: true,
    key: 'Escape',
  });
  document.dispatchEvent(composingEscape);
  expect(composingEscape.defaultPrevented).toBe(false);
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onDisableRequested).not.toHaveBeenCalled();

  const legacyImeEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Escape',
  });
  Object.defineProperty(legacyImeEscape, 'keyCode', { value: 229 });
  document.dispatchEvent(legacyImeEscape);
  expect(legacyImeEscape.defaultPrevented).toBe(false);
  expect(onInspectorDismissRequested).not.toHaveBeenCalled();
  expect(onDisableRequested).not.toHaveBeenCalled();
});

it('keeps the selection and hover candidate while only the selected outline is toggled', () => {
  const host = document.createElement('div');
  document.body.append(host);
  initializeContentUiRoots(host.attachShadow({ mode: 'open' }));
  const selected = makeVisible(document.createElement('button'));
  const candidate = makeVisible(document.createElement('p'));
  document.body.append(selected, candidate);
  let hidden = false;
  const onSelection = vi.fn();
  const picker = startPicker({ onSelection, isSelectedFrameHidden: () => hidden });
  expect(picker.selectElement(selected)).toBe(true);
  candidate.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  const selectedFrame = queryContentUiElement<HTMLElement>('.sniptale-design-review-frame');
  const hoverFrame = queryContentUiElement<HTMLElement>('.sniptale-design-review-candidate-frame');
  expect(selectedFrame?.style.display).toBe('block');
  expect(hoverFrame?.style.display).toBe('block');
  hidden = true;
  picker.refreshFrame();
  expect(selectedFrame?.style.display).toBe('none');
  expect(hoverFrame?.style.display).toBe('block');
  expect(onSelection).toHaveBeenCalledOnce();
  hidden = false;
  picker.refreshFrame();
  expect(selectedFrame?.style.display).toBe('block');
  expect(onSelection).toHaveBeenCalledOnce();
});
