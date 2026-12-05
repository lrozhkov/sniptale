import {
  createFloatingFocusOwner,
  type FloatingFocusOwner,
} from '@sniptale/ui/floating-interactions/focus-owner';
import { focusFirstActionableControl } from '@sniptale/ui/floating-interactions/toolbar-navigation';
import { getContentEventTargetElement, resolveContentShadowRoot } from '../../../platform/dom-host';

const CONTENT_TRIGGER_SELECTOR =
  "[aria-haspopup='menu'],[aria-haspopup='dialog'],[data-menu-indicator='true'],[data-menu-open]";

const OPEN_MENU_SURFACE_SELECTORS = [
  '.sniptale-toolbar-root .sniptale-toolbar-menu-list[role="menu"]',
  '.sniptale-main-toolbar-popover',
  '.sniptale-popover-menu',
] as const;

function resolveContentToolbarTrigger(event: MouseEvent): HTMLButtonElement | null {
  const trigger =
    getContentEventTargetElement(event)?.closest<HTMLButtonElement>('button.sniptale-btn');
  if (!trigger?.closest('.sniptale-toolbar-root') || trigger.disabled) return null;
  if (!trigger.matches(CONTENT_TRIGGER_SELECTOR)) return null;
  return trigger;
}

function isVisibleSurface(element: HTMLElement): boolean {
  if (!element.isConnected || element.hasAttribute('hidden')) return false;
  if (element.getAttribute('aria-hidden') === 'true') return false;
  if (element.closest("[hidden],[inert],[aria-hidden='true']")) return false;
  if (element.style.display === 'none' || element.style.visibility === 'hidden') return false;
  const view = element.ownerDocument.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

/** Returns event targets covering both document and the content ShadowRoot when initialized. */
export function getContentFocusEventTargets(): EventTarget[] {
  const shadowRoot = resolveContentShadowRoot();
  // The activation bridge intentionally delivers non-composed mouse events inside this root.
  return shadowRoot ? [document, shadowRoot] : [document];
}

/** Returns the active visible content toolbar menu list or portaled toolbar popover surface. */
export function resolveOpenContentMenuSurface(root?: ParentNode | null): HTMLElement | null {
  const scope = root ?? resolveContentShadowRoot() ?? document;
  for (const selector of OPEN_MENU_SURFACE_SELECTORS) {
    const matches = [...scope.querySelectorAll<HTMLElement>(selector)].filter(isVisibleSurface);
    if (matches.length > 0) return matches[matches.length - 1] ?? null;
  }
  return null;
}

/** Focuses the first visible actionable control inside the open content menu or popover portal. */
export function focusOpenContentMenu(root?: ParentNode | null): HTMLElement | null {
  return focusFirstActionableControl(resolveOpenContentMenuSurface(root));
}

/** Returns the currently expanded toolbar trigger inside the content toolbar, if any. */
export function resolveExpandedContentToolbarTrigger(
  root?: ParentNode | null
): HTMLButtonElement | null {
  const scope = root ?? resolveContentShadowRoot() ?? document;
  return scope.querySelector<HTMLButtonElement>(
    '.sniptale-toolbar-root button.sniptale-btn[aria-expanded="true"]:not([disabled])'
  );
}

let activeContentFocusOwner: FloatingFocusOwner | null = null;

/** Returns the active content Shadow DOM focus owner while the toolbar is mounted. */
export function getActiveContentFocusOwner(): FloatingFocusOwner | null {
  return activeContentFocusOwner;
}

/** Unified focus and input-modality owner for content Shadow DOM toolbars and popovers. */
export function createToolbarMenuFocusOwner(): FloatingFocusOwner {
  const owner = createFloatingFocusOwner({
    getEventTargets: getContentFocusEventTargets,
    getModalityRoot: () => resolveContentShadowRoot()?.host ?? document.documentElement,
    resolveTrigger: resolveContentToolbarTrigger,
  });

  return {
    ...owner,
    bind() {
      const unbind = owner.bind();
      activeContentFocusOwner = owner;
      return () => {
        if (activeContentFocusOwner === owner) {
          activeContentFocusOwner = null;
        }
        unbind();
      };
    },
  };
}
