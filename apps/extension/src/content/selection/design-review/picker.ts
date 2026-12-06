import {
  isContentEventWithinAnyElement,
  isContentOwnedEvent,
  queryAllContentUiElements,
  queryContentUiElement,
  resolveContentShadowRoot,
} from '../../platform/dom-host';
import { getOwnedFloatingInteractionLayers } from '@sniptale/ui/floating-interactions/ownership';
import {
  addEventListenerToAllWindowsDynamic,
  addWindowEventListenerToAllWindowsDynamic,
  getAbsolutePosition,
  getViewportClientPoint,
} from '../../platform/frame';
import {
  projectSelectablePageElement,
  resolveSelectablePageElement,
  resolveSelectablePageProjection,
} from '../page-element-target';
import {
  isTrustedKeyboardEvent,
  isTrustedMouseEvent,
  isTrustedPointerEvent,
} from '../../platform/trusted-events';
import { browserAnnotationSession } from '../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../parser/page-preparation/history';
import { createDesignReviewMeasurements } from './measurements';
import { mountDesignReviewCursor } from './cursor';
import { hideDesignReviewFrame, removeDesignReviewFrame, showDesignReviewFrame } from './frame';
import { addInaccessibleIframeSelectionListener } from './inaccessible-iframe';
import { readPageStyleSelectionSnapshot, type PageStyleSelectionSnapshot } from './snapshot';

export type DesignReviewSelectionOrigin =
  | 'page'
  | 'tree'
  | 'feedback'
  | 'draft'
  | 'finding'
  | 'tool';

export interface DesignReviewSelection {
  anchor: { x: number; y: number };
  snapshot: PageStyleSelectionSnapshot;
}

export interface DesignReviewPickerRuntime {
  setTextEditing: (editing: boolean) => void;
  setMeasurementsEnabled: (enabled: boolean) => void;
  setMeasurementsExpanded: (expanded: boolean) => void;
  dismissSelection: () => void;
  dispose: () => void;
  selectElement: (
    element: Element,
    origin?: DesignReviewSelectionOrigin,
    exact?: boolean
  ) => boolean;
  refreshFrame(): void;
}

interface DesignReviewPickerArgs {
  onDisableRequested: () => void;
  onInspectorDismissRequested: (event?: KeyboardEvent) => boolean;
  hasInspector?: () => boolean;
  onSelection: (
    selection: DesignReviewSelection,
    origin?: DesignReviewSelectionOrigin
  ) => boolean | void;
  onHover?: (element: Element | null) => void;
  trackHover?: () => boolean;
  isPageInteractionEnabled?: () => boolean;
  isFrameSuppressed?: () => boolean;
  isSelectedFrameHidden?: () => boolean;
  replaceSelectionOnClick?: () => boolean;
}

interface DesignReviewPickerInteractionState {
  editingText: boolean;
  framedElement: Element | null;
  inspectorPointerGestureStarted: boolean;
  selectedElement: Element | null;
}

const DESIGN_REVIEW_INTERACTION_ROOT_SELECTOR = [
  '[data-ui="content.toolbar.root"]',
  '[data-ui="content.design-review.popover"]',
  '[data-ui="content.design-review.tool-panel"]',
  '[data-ui="content.design-review.move-hud"]',
  '[data-ui="content.design-review.feedback-panel"]',
  '[data-ui="content.design-review.feedback-filter-menu"]',
  '[data-ui="content.annotation-marker"]',
  '[role="alertdialog"]',
  '.sniptale-modal-backdrop',
].join(',');

const DESIGN_REVIEW_HIGHER_ESCAPE_LAYER_SELECTOR = [
  '[data-ui="content.design-review.inline-delete-confirmation"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-ui="content.design-review.action-menu"]',
  '[data-ui="content.design-review.feedback-filter-menu"]',
  '[data-ui="content.design-review.feedback-search-controls"]',
  '[data-ui="content.toolbar.root"][data-menu-open="true"]',
].join(',');

const DESIGN_REVIEW_LOCAL_ESCAPE_INPUT_SELECTOR = [
  '[data-ui="content.design-review.z-index"] input',
  '[data-ui="content.design-review.move-z-index-value"]',
  'input[data-design-review-raw-css-draft="true"]',
  '[data-ui="shared.ui.color-selector.value-editor"] > input:not([readonly]):not(:disabled)',
].join(',');

function isClearMutationFenced(): boolean {
  return Boolean(
    browserAnnotationSession.isDesignReviewMutationFenced?.() ||
    pagePreparationHistory.isTransactionFenced?.('design-review')
  );
}

function isVisibleFloatingElement(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    if (view) {
      const style = view.getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    }
  }
  return true;
}

const DESIGN_REVIEW_SEARCH_INPUT_SELECTOR = [
  '[data-ui="content.design-review.computed-filter"] input',
  '[data-ui="content.design-review.feedback-search-controls"] input',
].join(',');

function findFocusedContentInput(event: Event | undefined, selector: string): Element | undefined {
  if (!event) return undefined;
  const path =
    typeof event.composedPath === 'function'
      ? event.composedPath()
      : event.target
        ? [event.target]
        : [];
  if (path.length === 0) return undefined;
  return queryAllContentUiElements(selector).find((input) => {
    if (!isVisibleFloatingElement(input) || !path.includes(input)) return false;
    const root = input.getRootNode();
    const activeElement =
      root instanceof Document || root instanceof ShadowRoot ? root.activeElement : null;
    return activeElement === input;
  });
}

function hasHigherPriorityEscapeLayer(event?: KeyboardEvent): boolean {
  if (findFocusedContentInput(event, DESIGN_REVIEW_LOCAL_ESCAPE_INPUT_SELECTOR)) {
    return true;
  }
  if (
    queryAllContentUiElements(DESIGN_REVIEW_HIGHER_ESCAPE_LAYER_SELECTOR).some(
      isVisibleFloatingElement
    )
  ) {
    return true;
  }
  const contentRoot = resolveContentShadowRoot();
  if (!contentRoot) return false;
  return queryAllContentUiElements(DESIGN_REVIEW_INTERACTION_ROOT_SELECTOR).some((owner) =>
    getOwnedFloatingInteractionLayers(owner, contentRoot).some(
      (layer) => layer.getClientRects().length > 0 && isVisibleFloatingElement(layer)
    )
  );
}

function resolveSelectableSnapshot(element: Element): PageStyleSelectionSnapshot | null {
  return projectSelectablePageElement(element, readPageStyleSelectionSnapshot);
}

function resolveSelection(
  event: MouseEvent,
  iframe?: HTMLIFrameElement
): DesignReviewSelection | null {
  const snapshot = resolveSelectablePageProjection(event, readPageStyleSelectionSnapshot, iframe);
  if (!snapshot) {
    return null;
  }

  return {
    anchor: getViewportClientPoint(event.clientX, event.clientY, iframe),
    snapshot,
  };
}

function resolveElementSelection(element: Element, exact = false): DesignReviewSelection | null {
  const snapshot = exact
    ? readPageStyleSelectionSnapshot(element)
    : resolveSelectableSnapshot(element);
  if (!snapshot) {
    return null;
  }
  const rect = getAbsolutePosition(snapshot.element);
  const trailingAnchorOffset = Math.max(Math.min(rect.width, 24), rect.width - 24);
  return {
    anchor: {
      x: rect.x + trailingAnchorOffset,
      y: rect.y + Math.min(rect.height, 24),
    },
    snapshot,
  };
}

function isInspectorInteractionEvent(event: MouseEvent): boolean {
  const interactionRoots = queryAllContentUiElements(DESIGN_REVIEW_INTERACTION_ROOT_SELECTOR);
  const contentRoot = resolveContentShadowRoot();
  const ownedLayers = contentRoot
    ? interactionRoots.flatMap((root) => getOwnedFloatingInteractionLayers(root, contentRoot))
    : [];
  return isContentEventWithinAnyElement(event, [...interactionRoots, ...ownedLayers]);
}

function claimPageClick(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
}

function refreshPickerFrame(
  state: DesignReviewPickerInteractionState,
  args: DesignReviewPickerArgs
): void {
  const target = state.selectedElement ?? state.framedElement;
  if (
    !state.editingText &&
    !isClearMutationFenced() &&
    args.isPageInteractionEnabled?.() !== false &&
    !args.isFrameSuppressed?.() &&
    target?.isConnected
  ) {
    showDesignReviewFrame(
      target,
      target === state.selectedElement,
      false,
      state.framedElement,
      args.isSelectedFrameHidden?.() === true
    );
  } else {
    hideDesignReviewFrame();
  }
}

function dismissPickerSelection(state: DesignReviewPickerInteractionState): void {
  state.selectedElement = null;
  state.framedElement = null;
  state.inspectorPointerGestureStarted = false;
  hideDesignReviewFrame();
}

function selectPickerSelection(
  state: DesignReviewPickerInteractionState,
  args: DesignReviewPickerArgs,
  selection: DesignReviewSelection,
  origin: DesignReviewSelectionOrigin = 'page'
): boolean {
  if (args.onSelection(selection, origin) === false) return false;
  state.inspectorPointerGestureStarted = false;
  state.selectedElement = selection.snapshot.element;
  state.framedElement = state.selectedElement;
  refreshPickerFrame(state, args);
  return true;
}

function selectPickerElement(
  state: DesignReviewPickerInteractionState,
  args: DesignReviewPickerArgs,
  element: Element,
  origin: DesignReviewSelectionOrigin = 'tree',
  exact = false
): boolean {
  const selection = resolveElementSelection(element, exact);
  if (!selection) return false;
  return selectPickerSelection(state, args, selection, origin);
}

function handlePickerMouseMove(
  state: DesignReviewPickerInteractionState,
  event: MouseEvent,
  args: DesignReviewPickerArgs,
  iframe?: HTMLIFrameElement
): void {
  if (!isTrustedMouseEvent(event)) return;
  if (args.trackHover?.() && !isInspectorInteractionEvent(event))
    args.onHover?.(resolveSelectablePageElement(event, iframe));
  state.framedElement = isInspectorInteractionEvent(event)
    ? null
    : (resolveSelection(event, iframe)?.snapshot.element ?? null);
  refreshPickerFrame(state, args);
}

function handlePickerMouseLeave(
  state: DesignReviewPickerInteractionState,
  args: DesignReviewPickerArgs
): void {
  args.onHover?.(null);
  state.framedElement = state.selectedElement;
  refreshPickerFrame(state, args);
}

function handlePickerClick(
  state: DesignReviewPickerInteractionState,
  args: DesignReviewPickerArgs,
  event: MouseEvent,
  iframe?: HTMLIFrameElement
): void {
  if (!isTrustedMouseEvent(event)) return;
  const inspectorPointerGestureStarted = state.inspectorPointerGestureStarted;
  state.inspectorPointerGestureStarted = false;
  if (!state.selectedElement) {
    const selection = resolveSelection(event, iframe);
    if (!selection) return;
    selectPickerSelection(state, args, selection);
    claimPageClick(event);
    return;
  }
  if (isInspectorInteractionEvent(event)) return;
  if (inspectorPointerGestureStarted) {
    claimPageClick(event);
    return;
  }

  if (args.replaceSelectionOnClick?.()) {
    const selection = resolveSelection(event, iframe);
    if (selection) {
      selectPickerSelection(state, args, selection);
      claimPageClick(event);
      return;
    }
  }
  const contentOwned = isContentOwnedEvent(event);
  const dismissed = args.onInspectorDismissRequested();
  if (dismissed) {
    dismissPickerSelection(state);
    state.framedElement = contentOwned
      ? null
      : (resolveSelection(event, iframe)?.snapshot.element ?? null);
    refreshPickerFrame(state, args);
  }
  if (!contentOwned || !dismissed) claimPageClick(event);
}

function handlePickerPointerDown(
  state: DesignReviewPickerInteractionState,
  event: PointerEvent
): void {
  if (!isTrustedPointerEvent(event)) return;
  state.inspectorPointerGestureStarted = Boolean(
    state.selectedElement && isInspectorInteractionEvent(event)
  );
}

function handleInaccessibleIframeSelection(
  state: DesignReviewPickerInteractionState,
  args: DesignReviewPickerArgs,
  iframe: HTMLIFrameElement
): void {
  if (!state.selectedElement) {
    selectPickerElement(state, args, iframe);
    return;
  }
  if (args.onInspectorDismissRequested()) {
    dismissPickerSelection(state);
    state.framedElement = iframe;
    refreshPickerFrame(state, args);
  }
}

/** Owns trusted page picking for the active Design Review mode. */
export function startDesignReviewPicker(args: DesignReviewPickerArgs): DesignReviewPickerRuntime {
  const state: DesignReviewPickerInteractionState = {
    editingText: false,
    framedElement: null,
    inspectorPointerGestureStarted: false,
    selectedElement: null,
  };
  const measurements = createDesignReviewMeasurements();
  let cleanupCursor = mountDesignReviewCursor();
  let pageInteractionEnabled = true;
  let measurementsEnabled = false;
  let measurementsExpanded = false;
  const isPagePickingSuspended = () =>
    state.editingText || args.isPageInteractionEnabled?.() === false || isClearMutationFenced();
  const refreshInteraction = () => {
    const enabled = !isPagePickingSuspended();
    if (enabled !== pageInteractionEnabled) {
      pageInteractionEnabled = enabled;
      cleanupCursor();
      cleanupCursor = enabled ? mountDesignReviewCursor() : () => undefined;
      measurements.setEnabled(enabled && measurementsEnabled);
      measurements.setExpanded(enabled && measurementsExpanded);
      measurements.hover(enabled ? state.selectedElement : null);
      if (!enabled) {
        state.framedElement = null;
        state.inspectorPointerGestureStarted = false;
        args.onHover?.(null);
      }
    }
    refreshPickerFrame(state, args);
  };
  const syncPickingAvailability = () => {
    const suspended = isPagePickingSuspended();
    if (suspended === pageInteractionEnabled) refreshInteraction();
    return suspended;
  };
  const cleanupMove = addEventListenerToAllWindowsDynamic<MouseEvent>(
    'mousemove',
    (event, iframe) => {
      if (syncPickingAvailability()) return;
      handlePickerMouseMove(state, event, args, iframe);
      if (isTrustedMouseEvent(event) && !state.inspectorPointerGestureStarted)
        measurements.hover(state.selectedElement ?? resolveSelectablePageElement(event, iframe));
    },
    { capture: true }
  );
  const cleanupLeave = addEventListenerToAllWindowsDynamic<MouseEvent>(
    'mouseleave',
    (event) => {
      // Capture also sees non-bubbling mouseleave from descendants. Only a
      // document boundary exit clears the retained comparison-hover target.
      if (event.target !== event.currentTarget || syncPickingAvailability()) return;
      handlePickerMouseLeave(state, args);
      measurements.hover(state.selectedElement);
    },
    { capture: true }
  );
  const cleanupClick = addEventListenerToAllWindowsDynamic<MouseEvent>(
    'click',
    (event, iframe) => {
      if (syncPickingAvailability()) return;
      handlePickerClick(state, args, event, iframe);
      if (isTrustedMouseEvent(event)) measurements.hover(state.selectedElement);
    },
    { capture: true }
  );
  const cleanupPointerDown = addEventListenerToAllWindowsDynamic<PointerEvent>(
    'pointerdown',
    (event) => {
      if (!syncPickingAvailability()) handlePickerPointerDown(state, event);
    },
    { capture: true }
  );
  const cleanupScroll = addEventListenerToAllWindowsDynamic<Event>(
    'scroll',
    () => refreshPickerFrame(state, args),
    { capture: true }
  );
  const cleanupResize = addWindowEventListenerToAllWindowsDynamic<Event>('resize', () =>
    refreshPickerFrame(state, args)
  );
  // Some browser/IME combinations report Escape without the composing flags.
  // Track only the focused, extension-owned search input across its composition.
  const composingSearchInputs = new WeakSet<Element>();
  const cleanupCompositionStart = addWindowEventListenerToAllWindowsDynamic<CompositionEvent>(
    'compositionstart',
    (event) => {
      const input = findFocusedContentInput(event, DESIGN_REVIEW_SEARCH_INPUT_SELECTOR);
      if (input) composingSearchInputs.add(input);
    },
    { capture: true }
  );
  const clearSearchComposition = (event: Event) => {
    for (const input of queryAllContentUiElements(DESIGN_REVIEW_SEARCH_INPUT_SELECTOR)) {
      if (event.composedPath().includes(input)) composingSearchInputs.delete(input);
    }
  };
  const cleanupCompositionEnd = addWindowEventListenerToAllWindowsDynamic<CompositionEvent>(
    'compositionend',
    clearSearchComposition,
    { capture: true }
  );
  const cleanupCompositionBlur = addWindowEventListenerToAllWindowsDynamic<FocusEvent>(
    'focusout',
    clearSearchComposition,
    { capture: true }
  );
  const cleanupKeydown = addWindowEventListenerToAllWindowsDynamic<KeyboardEvent>(
    'keydown',
    (event) => {
      if (state.editingText || isClearMutationFenced()) return;
      if (
        !isTrustedKeyboardEvent(event) ||
        event.key !== 'Escape' ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      const focusedSearch = findFocusedContentInput(event, DESIGN_REVIEW_SEARCH_INPUT_SELECTOR);
      if (focusedSearch && composingSearchInputs.has(focusedSearch)) return;
      const pageInteractionActive = args.isPageInteractionEnabled?.() !== false;
      const hasActiveInspector = pageInteractionActive
        ? Boolean(state.selectedElement || args.hasInspector?.())
        : Boolean(args.hasInspector?.());
      if (!pageInteractionActive && !hasActiveInspector) return;
      if (hasHigherPriorityEscapeLayer(event)) {
        return;
      }
      if (hasActiveInspector) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        args.onInspectorDismissRequested(event);
        return;
      }
      if (queryContentUiElement('[data-ui="content.design-review.feedback-panel"]')) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      args.onDisableRequested();
    },
    { capture: true }
  );
  const cleanupInaccessibleIframes = addInaccessibleIframeSelectionListener((iframe) => {
    if (syncPickingAvailability()) return;
    handleInaccessibleIframeSelection(state, args, iframe);
    measurements.hover(state.selectedElement);
  });

  return {
    setTextEditing: (editing) => {
      if (state.editingText === editing) return;
      state.editingText = editing;
      state.framedElement = state.selectedElement;
      state.inspectorPointerGestureStarted = false;
      refreshInteraction();
    },
    dismissSelection: () => {
      dismissPickerSelection(state);
      measurements.hover(null);
    },
    setMeasurementsEnabled: (enabled) => {
      measurementsEnabled = enabled;
      measurements.setEnabled(enabled && pageInteractionEnabled);
    },
    setMeasurementsExpanded: (expanded) => {
      measurementsExpanded = expanded;
      measurements.setExpanded(expanded && pageInteractionEnabled);
    },
    dispose: () => {
      measurements.dispose();
      cleanupMove();
      cleanupLeave();
      cleanupClick();
      cleanupPointerDown();
      cleanupKeydown();
      cleanupCompositionStart();
      cleanupCompositionEnd();
      cleanupCompositionBlur();
      cleanupScroll();
      cleanupResize();
      cleanupInaccessibleIframes();
      cleanupCursor();
      removeDesignReviewFrame();
    },
    refreshFrame: refreshInteraction,
    selectElement: (element, origin = 'tree', exact = false) => {
      if (isClearMutationFenced()) return false;
      const selected = selectPickerElement(state, args, element, origin, exact);
      if (selected) measurements.hover(pageInteractionEnabled ? state.selectedElement : null);
      return selected;
    },
  };
}
