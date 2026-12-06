import {
  addWindowEventListenerToAllWindowsDynamic,
  getViewportClientPoint,
  mountStyleInAccessibleDocuments,
} from '../../platform/frame';
import { isContentOwnedEvent } from '../../platform/dom-host';
import { isTrustedKeyboardEvent, isTrustedMouseEvent } from '../../platform/trusted-events';
import { resolveQuickEditTextTarget } from './target';
import { canEditQuickEditTarget } from './target-session';
import { createQuickEditHistoryTracker } from './history';
import { canReplayDomHistoryMarkupLosslessly } from '../../parser/page-preparation/history';
import { createQuickEditOverlayActions } from './overlays';
import { createQuickEditOverlayState } from './overlay.state';

export interface QuickEditTextReplacementTarget {
  readonly element: HTMLElement;
  readonly text: string;
  readonly hasInlineMarkup: boolean;
  readonly anchor: { x: number; y: number };
  isCurrent(): boolean;
  apply(text: string): boolean;
}

function belongsToCurrentPage(element: HTMLElement): boolean {
  let current = element.ownerDocument;
  try {
    while (current !== document) {
      const frame = current.defaultView?.frameElement;
      if (!frame?.isConnected || Reflect.get(frame, 'contentDocument') !== current) return false;
      current = frame.ownerDocument;
    }
    return true;
  } catch {
    return false;
  }
}

// Only ordinary inline formatting is safe to flatten with an explicit review warning.
const INLINE_FORMATTING_TAGS = new Set([
  'abbr',
  'b',
  'bdi',
  'bdo',
  'br',
  'cite',
  'code',
  'del',
  'em',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
]);
function isReplaceableText(
  element: HTMLElement,
  canReplayMarkup = canReplayDomHistoryMarkupLosslessly
): boolean {
  return (
    canEditQuickEditTarget(element) &&
    Array.from(element.querySelectorAll('*')).every(
      (child) =>
        INLINE_FORMATTING_TAGS.has(child.localName) &&
        !child.matches(
          '[contenteditable], [tabindex], [role], [onclick], [onmousedown], [onpointerdown]'
        )
    ) &&
    (Array.from(element.childNodes).every((node) => node.nodeType === Node.TEXT_NODE) ||
      canReplayMarkup(element.innerHTML))
  );
}

/** Captures one source and applies a replacement through the canonical QuickEdit transaction. */
export function createQuickEditTextReplacementTarget(
  element: HTMLElement,
  anchor: { x: number; y: number }
): QuickEditTextReplacementTarget | null {
  if (!belongsToCurrentPage(element) || !isReplaceableText(element)) return null;
  const text = element.textContent ?? '';
  const markup = element.innerHTML;
  let applied = false;
  const isCurrent = () =>
    !applied &&
    belongsToCurrentPage(element) &&
    isReplaceableText(element) &&
    element.textContent === text &&
    element.innerHTML === markup;
  return {
    element,
    text,
    hasInlineMarkup: Array.from(element.childNodes).some((node) => node.nodeType !== 3),
    anchor: { ...anchor },
    isCurrent,
    apply(replacement) {
      if (!isCurrent()) return false;
      if (replacement === text) {
        applied = true;
        return true;
      }
      const tracker = createQuickEditHistoryTracker();
      const id = `text-replacement:${crypto.randomUUID()}`;
      tracker.begin(element, id);
      try {
        element.textContent = replacement;
        if (!tracker.commit(element, id)) throw new Error('Text replacement commit was refused');
        applied = true;
        return true;
      } catch (error) {
        tracker.cancel(id);
        throw error;
      }
    },
  };
}

/** Owns the text picker projection and window capture listeners in accessible page frames. */
export function startQuickEditTextPicker(args: {
  onSelect(target: QuickEditTextReplacementTarget): void;
  onFinish(): void;
  onUnavailable?(): void;
}) {
  const overlays = createQuickEditOverlayActions(createQuickEditOverlayState());
  let selected: HTMLElement | null = null;
  let recentMarkup: { markup: string; replayable: boolean } | null = null;
  const canReplayHoveredMarkup = (markup: string) => {
    if (recentMarkup?.markup === markup) return recentMarkup.replayable;
    const replayable = canReplayDomHistoryMarkupLosslessly(markup);
    recentMarkup = { markup, replayable };
    return replayable;
  };
  let removePickerStyle: (() => void) | null = null;
  const setPickingCursor = (picking: boolean) => {
    if (picking && !removePickerStyle) {
      removePickerStyle = mountStyleInAccessibleDocuments({
        styleId: 'sniptale-text-replacement-picker',
        textContent: 'body,body *{cursor:crosshair!important}',
      });
    } else if (!picking && removePickerStyle) {
      removePickerStyle();
      removePickerStyle = null;
    }
  };
  setPickingCursor(true);
  const cleanups: Array<() => void> = [];
  const claim = (event: Event, prevent = false) => {
    if (prevent) event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of ['pointerdown', 'mousedown'])
    cleanups.push(
      addWindowEventListenerToAllWindowsDynamic(
        type,
        (event) => {
          if (!isContentOwnedEvent(event)) claim(event, type === 'mousedown');
        },
        { capture: true }
      )
    );
  cleanups.push(
    addWindowEventListenerToAllWindowsDynamic<MouseEvent>(
      'mousemove',
      (event, _view, iframe) => {
        if (!isTrustedMouseEvent(event) || isContentOwnedEvent(event)) return;
        claim(event);
        const target =
          selected === null
            ? resolveQuickEditTextTarget(event, iframe)
            : selected.isConnected && belongsToCurrentPage(selected)
              ? selected
              : null;
        if (target && isReplaceableText(target, canReplayHoveredMarkup))
          overlays.showHoverOverlay(target);
        else overlays.hideHoverOverlay();
      },
      { capture: true }
    ),
    addWindowEventListenerToAllWindowsDynamic<MouseEvent>(
      'click',
      (event, _view, iframe) => {
        if (isContentOwnedEvent(event)) return;
        claim(event, true);
        if (!isTrustedMouseEvent(event) || event.button !== 0 || selected !== null) return;
        const element = resolveQuickEditTextTarget(event, iframe);
        if (!element) {
          args.onUnavailable?.();
          return;
        }
        const target = createQuickEditTextReplacementTarget(
          element,
          getViewportClientPoint(event.clientX, event.clientY, iframe)
        );
        if (target) {
          selected = element;
          setPickingCursor(false);
          overlays.showHoverOverlay(element);
          args.onSelect(target);
        } else args.onUnavailable?.();
      },
      { capture: true }
    ),
    addWindowEventListenerToAllWindowsDynamic<KeyboardEvent>(
      'keydown',
      (event) => {
        if (
          !isTrustedKeyboardEvent(event) ||
          event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          isContentOwnedEvent(event) ||
          event.key !== 'Escape'
        )
          return;
        claim(event, true);
        args.onFinish();
      },
      { capture: true }
    ),
    addWindowEventListenerToAllWindowsDynamic<KeyboardEvent>(
      'keydown',
      (event) => {
        if (
          selected !== null ||
          !isTrustedKeyboardEvent(event) ||
          event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          !isContentOwnedEvent(event) ||
          event.key !== 'Escape'
        )
          return;
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        if (
          path.some(
            (node) =>
              node instanceof Element &&
              node.matches('[role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"]')
          )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        args.onFinish();
      },
      { capture: false }
    )
  );
  return {
    setSelectedTarget(element: HTMLElement | null) {
      selected = element;
      setPickingCursor(element === null);
      if (element?.isConnected) overlays.showHoverOverlay(element);
      else overlays.hideHoverOverlay();
    },
    dispose() {
      setPickingCursor(false);
      cleanups.splice(0).forEach((cleanup) => cleanup());
      overlays.removeHoverOverlay();
    },
  };
}
