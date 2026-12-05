const TABBABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'audio[controls]',
  'video[controls]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export function resolveFocusRoot(element: HTMLElement): Document | ShadowRoot {
  const root = element.getRootNode();
  return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot
    ? root
    : element.ownerDocument;
}

export function isElementVisible(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  if (element.closest('[inert], [hidden], [aria-hidden="true"]')) {
    return false;
  }

  const view = element.ownerDocument.defaultView;
  if (view) {
    let current: HTMLElement | null = element;
    while (current) {
      const style = view.getComputedStyle(current);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse'
      ) {
        return false;
      }
      current = current.parentElement;
    }
  }

  return true;
}

function isDisabledByFieldset(element: HTMLElement): boolean {
  let current: HTMLElement | null = element.parentElement;
  while (current) {
    if (current instanceof HTMLFieldSetElement && current.disabled) {
      const firstLegend = Array.from(current.children).find(
        (child): child is HTMLLegendElement => child instanceof HTMLLegendElement
      );
      if (!firstLegend || !firstLegend.contains(element)) {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}

function isElementFocusable(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  if (element === element.ownerDocument.body || element === element.ownerDocument.documentElement) {
    return false;
  }
  if (element.hasAttribute('disabled') || isDisabledByFieldset(element)) return false;
  if (!isElementVisible(element)) return false;

  const closedDetails = element.closest('details:not([open])');
  if (closedDetails) {
    const summary = element.closest('summary');
    if (!summary || summary.parentElement !== closedDetails) {
      return false;
    }
  }

  return true;
}

function getEffectiveTabIndex(element: HTMLElement): number {
  const rawTabIndex = element.getAttribute('tabindex');
  if (rawTabIndex !== null) {
    const parsed = Number.parseInt(rawTabIndex, 10);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return element.tabIndex;
}

function isTabbableElement(element: HTMLElement): boolean {
  if (!isElementFocusable(element)) return false;
  return getEffectiveTabIndex(element) >= 0;
}

function resolveRadioGroupStop(
  radios: readonly HTMLInputElement[],
  activeElement: Element | null
): HTMLInputElement | null {
  if (activeElement instanceof HTMLInputElement && radios.includes(activeElement)) {
    return activeElement;
  }
  return radios.find((radio) => radio.checked) ?? radios[0] ?? null;
}

export function getTabbableElements(containers: readonly HTMLElement[]): HTMLElement[] {
  const seen = new Set<HTMLElement>();
  const raw: HTMLElement[] = [];

  for (const container of containers) {
    if (!container.isConnected) continue;
    for (const candidate of container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)) {
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      if (isTabbableElement(candidate)) {
        raw.push(candidate);
      }
    }
  }

  if (raw.length === 0) return raw;

  const focusRoot = resolveFocusRoot(containers[0]!);
  const activeElement = focusRoot.activeElement;
  const radioGroups = new Map<string, HTMLInputElement[]>();
  const formIds = new WeakMap<HTMLFormElement, number>();
  let nextFormId = 1;

  for (const element of raw) {
    if (element instanceof HTMLInputElement && element.type === 'radio' && element.name) {
      let formKey = 'doc';
      if (element.form) {
        let id = formIds.get(element.form);
        if (!id) {
          id = nextFormId++;
          formIds.set(element.form, id);
        }
        formKey = `form:${id}`;
      }
      const key = `${formKey}:${element.name}`;
      const group = radioGroups.get(key);
      if (group) {
        group.push(element);
      } else {
        radioGroups.set(key, [element]);
      }
    }
  }

  const filtered =
    radioGroups.size === 0
      ? raw
      : (() => {
          const allowedRadios = new Set<HTMLInputElement>();
          for (const radios of radioGroups.values()) {
            const stop = resolveRadioGroupStop(radios, activeElement);
            if (stop) allowedRadios.add(stop);
          }
          return raw.filter(
            (element) =>
              !(element instanceof HTMLInputElement && element.type === 'radio' && element.name) ||
              allowedRadios.has(element)
          );
        })();

  const hasPositiveTabIndex = filtered.some((element) => getEffectiveTabIndex(element) > 0);
  if (!hasPositiveTabIndex) return filtered;

  return filtered
    .map((element, index) => ({ element, index, tabIndex: getEffectiveTabIndex(element) }))
    .sort((a, b) => {
      if (a.tabIndex === b.tabIndex) return a.index - b.index;
      if (a.tabIndex === 0) return 1;
      if (b.tabIndex === 0) return -1;
      return a.tabIndex - b.tabIndex;
    })
    .map((entry) => entry.element);
}

export function resolveInitialFocusTarget(dialog: HTMLElement): HTMLElement {
  const focusRoot = resolveFocusRoot(dialog);
  const active = focusRoot.activeElement;
  if (active instanceof HTMLElement && active !== dialog && dialog.contains(active)) {
    if (isElementFocusable(active)) {
      return active;
    }
  }

  const autoFocusCandidate = dialog.querySelector<HTMLElement>('[autofocus]');
  if (autoFocusCandidate && isElementFocusable(autoFocusCandidate)) {
    return autoFocusCandidate;
  }

  const body = dialog.querySelector<HTMLElement>('.sniptale-modal-body-sm, .sniptale-modal-body');
  if (body) {
    const bodyTabbable = getTabbableElements([body]);
    const preferredBodyControl = bodyTabbable.find(
      (element) =>
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement ||
        element.isContentEditable
    );
    if (preferredBodyControl) return preferredBodyControl;
    if (bodyTabbable[0]) return bodyTabbable[0];
  }

  const allTabbable = getTabbableElements([dialog]);
  const nonHeaderControl = allTabbable.find(
    (element) => !element.closest('.sniptale-modal-header-sm, .sniptale-modal-header')
  );
  if (nonHeaderControl) return nonHeaderControl;
  if (allTabbable[0]) return allTabbable[0];

  return dialog;
}

export function restoreFocusIfAvailable(element: HTMLElement | null): boolean {
  if (!element || !isElementFocusable(element)) return false;
  element.focus({ preventScroll: true });
  return true;
}

export function containFocusInContainers(
  containers: readonly HTMLElement[],
  fallbackTarget: HTMLElement,
  direction: 'forward' | 'backward' = 'forward'
): boolean {
  const tabbable = getTabbableElements(containers);
  if (tabbable.length === 0) {
    if (fallbackTarget.tabIndex < 0 && !fallbackTarget.hasAttribute('tabindex')) {
      fallbackTarget.tabIndex = -1;
    }
    fallbackTarget.focus({ preventScroll: true });
    return true;
  }

  const target = direction === 'backward' ? tabbable[tabbable.length - 1]! : tabbable[0]!;
  target.focus({ preventScroll: true });
  return true;
}

function resolveRelativeTabTarget(
  active: HTMLElement,
  tabbable: readonly HTMLElement[],
  shiftKey: boolean
): HTMLElement {
  const domOrdered = [...tabbable].sort((a, b) => {
    if (a === b) return 0;
    const position = a.compareDocumentPosition(b);
    if ((position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) return -1;
    if ((position & Node.DOCUMENT_POSITION_PRECEDING) !== 0) return 1;
    return 0;
  });

  if (!shiftKey) {
    for (const candidate of domOrdered) {
      if ((active.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
        return candidate;
      }
    }
    return tabbable[0]!;
  }

  for (let index = domOrdered.length - 1; index >= 0; index -= 1) {
    const candidate = domOrdered[index]!;
    if ((active.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_PRECEDING) !== 0) {
      return candidate;
    }
  }
  return tabbable[tabbable.length - 1]!;
}

export function trapTabKeyInContainers(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault' | 'stopPropagation'> & {
    ctrlKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
  },
  containers: readonly HTMLElement[],
  fallbackTarget: HTMLElement,
  options?: { stopPropagation?: boolean }
): boolean {
  if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return false;

  const tabbable = getTabbableElements(containers);
  if (tabbable.length === 0) {
    event.preventDefault();
    if (options?.stopPropagation) event.stopPropagation();
    if (fallbackTarget.tabIndex < 0 && !fallbackTarget.hasAttribute('tabindex')) {
      fallbackTarget.tabIndex = -1;
    }
    fallbackTarget.focus({ preventScroll: true });
    return true;
  }

  const focusRoot = resolveFocusRoot(fallbackTarget);
  const active = focusRoot.activeElement;
  const currentIndex = active instanceof HTMLElement ? tabbable.indexOf(active) : -1;

  if (currentIndex < 0) {
    event.preventDefault();
    if (options?.stopPropagation) event.stopPropagation();
    const isInsideContainer =
      active instanceof HTMLElement &&
      active !== fallbackTarget &&
      containers.some((container) => container.contains(active));
    const target = isInsideContainer
      ? resolveRelativeTabTarget(active, tabbable, event.shiftKey)
      : event.shiftKey
        ? tabbable[tabbable.length - 1]!
        : tabbable[0]!;
    target.focus();
    return true;
  }

  if (tabbable.length === 1) {
    event.preventDefault();
    if (options?.stopPropagation) event.stopPropagation();
    tabbable[0]!.focus();
    return true;
  }

  if (event.shiftKey && currentIndex === 0) {
    event.preventDefault();
    if (options?.stopPropagation) event.stopPropagation();
    tabbable[tabbable.length - 1]!.focus();
    return true;
  }

  if (!event.shiftKey && currentIndex === tabbable.length - 1) {
    event.preventDefault();
    if (options?.stopPropagation) event.stopPropagation();
    tabbable[0]!.focus();
    return true;
  }

  return false;
}
