/** Localized data supplied by the control owner. No key binding is inferred from prose. */
export interface HintContent {
  label: string;
  description?: string | undefined;
  keys?: readonly string[] | undefined;
  gesture?: { keys: readonly string[]; label: string } | undefined;
}

const ACTION = 'button, a[href], [role="button"], input, select, textarea, [tabindex]';
const EXPLICIT = '[data-popup-hint], [data-hint-label], [title]';
const OVERFLOW = '.truncate, [class*="line-clamp-"], [style*="ellipsis"]';
const TARGET = [EXPLICIT, 'button[aria-label]', '[role="button"][aria-label]', OVERFLOW].join(',');

function isOverflowLabel(element: Element): element is HTMLElement {
  if (
    !(element instanceof HTMLElement) ||
    element.matches('html, body, input, textarea, select') ||
    element.isContentEditable ||
    ![...element.childNodes].some(
      (child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()
    )
  )
    return false;
  const style = getComputedStyle(element);
  return style.textOverflow === 'ellipsis' || Number.parseInt(style.webkitLineClamp, 10) > 0;
}

export function findHintTarget(target: EventTarget | null, excluded?: string): HTMLElement | null {
  if (!(target instanceof Element) || (excluded && target.closest(excluded))) return null;
  const control = target.closest(ACTION);
  const match = target.closest(TARGET);
  if (
    control instanceof HTMLElement &&
    control.matches(EXPLICIT) &&
    match?.matches(OVERFLOW) &&
    !match.matches(EXPLICIT)
  )
    return control;
  if (match && (!control || control.contains(match))) {
    return match instanceof HTMLElement && !match.matches('body, html') ? match : null;
  }
  if (isOverflowLabel(target)) return target;
  if (!(control instanceof HTMLElement)) return null;
  // A nested action must not inherit the surrounding row's browser title.
  if (match?.hasAttribute('title')) return control;
  const child = control.querySelector(EXPLICIT + ', ' + OVERFLOW);
  return child instanceof HTMLElement && child.closest(ACTION) === control ? child : null;
}

function normalize(text: string): string {
  return text.replace(/[\s.•]+/gu, ' ').trim() || text.trim();
}

function clipped(element: HTMLElement, style: CSSStyleDeclaration): boolean {
  return (
    (style.overflowX !== 'visible' && element.scrollWidth > element.clientWidth) ||
    (style.overflowY !== 'visible' && element.scrollHeight > element.clientHeight)
  );
}

// Measure only the active label. A clipped sibling (e.g. the option description) is independent.
function measureLabel(element: HTMLElement, clippedParts: string[]): string {
  if (element.matches('.sr-only, [hidden], script, style')) return '';
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return '';
  const parts: string[] = [];
  for (const child of element.childNodes) {
    if (child instanceof HTMLElement) parts.push(measureLabel(child, clippedParts));
    else if (child.nodeType === Node.TEXT_NODE) parts.push(child.textContent ?? '');
  }
  const text = parts.join(' ').trim();
  if (text && clipped(element, style)) clippedParts.push(text);
  return text;
}

/** Keep extra information, suppress duplicate captions and reveal only the text that was clipped. */
export function resolveHintContent(
  element: HTMLElement,
  content: HintContent,
  nativeTitle = element.getAttribute('title')
): HintContent | null {
  const parts: string[] = [];
  const visible = normalize(measureLabel(element, parts));
  const label = normalize(content.label);
  const unavailable = element.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');
  const ariaOnly =
    !nativeTitle &&
    !element.matches('[data-popup-hint], [data-hint-label]') &&
    element.getAttribute('aria-label')?.trim() === content.label;
  if (label && visible.includes(label)) {
    if (parts.some((part) => normalize(part).includes(label) || label.includes(normalize(part)))) {
      return { label: content.label };
    }
    return unavailable && content.description
      ? { label: content.label, description: content.description }
      : null;
  }
  if (
    !label ||
    (ariaOnly && /[\p{L}\p{N}]/u.test(visible) && !(unavailable && content.description))
  ) {
    return parts[0] ? { label: parts[0] } : null;
  }
  return unavailable ? { label: content.label, description: content.description } : content;
}

/** Suppress the native title for this interaction only. The declarative owner can still replace it. */
export function takeHintTitle(element: HTMLElement) {
  let original = element.getAttribute('title');
  let temporaryName: string | null = null;
  function sync() {
    const current = element.getAttribute('title');
    if (current !== '') original = current;
    if (current || (current === null && element.parentElement?.closest('[title]'))) {
      element.title = '';
    }
    if (temporaryName !== element.getAttribute('aria-label')) return;
    const needsName =
      original &&
      element.matches(ACTION) &&
      !element.hasAttribute('aria-labelledby') &&
      !element.textContent?.trim();
    const name = needsName ? original : null;
    if (temporaryName === name) return;
    if (name) element.setAttribute('aria-label', name);
    else element.removeAttribute('aria-label');
    temporaryName = name;
  }
  sync();
  return {
    sync,
    get title() {
      return original;
    },
    restore() {
      if (element.getAttribute('title') === '' && original !== '') {
        if (original === null) element.removeAttribute('title');
        else element.title = original;
      }
      if (temporaryName && element.getAttribute('aria-label') === temporaryName) {
        element.removeAttribute('aria-label');
      }
    },
  };
}

export function observeHintTarget(target: HTMLElement, refresh: () => void) {
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
  const watchText = () => {
    resize?.disconnect();
    resize?.observe(target);
    if (!resize) return;
    for (const label of target.querySelectorAll('span, ' + OVERFLOW)) resize.observe(label);
  };
  watchText();
  const changes = new MutationObserver((records) => {
    if (records.some((record) => record.type === 'childList' && target.contains(record.target))) {
      watchText();
    }
    if (
      !target.isConnected ||
      records.some(({ type, target: changed, attributeName }) =>
        type === 'attributes' ? attributeName !== 'aria-describedby' : target.contains(changed)
      )
    ) {
      refresh();
    }
  });
  changes.observe(target, {
    subtree: true,
    attributes: true,
    childList: true,
    characterData: true,
  });
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    changes.observe(parent, {
      attributes: true,
      attributeFilter: ['class', 'hidden', 'open', 'data-theme', 'data-hint-mode', 'lang'],
      childList: true,
    });
  }
  const root = target.getRootNode();
  if (root instanceof ShadowRoot) {
    changes.observe(root, { childList: true });
    if (root.host.parentElement) changes.observe(root.host.parentElement, { childList: true });
  }
  const fonts = target.ownerDocument.fonts;
  fonts?.addEventListener('loadingdone', refresh);
  return () => {
    resize?.disconnect();
    changes.disconnect();
    fonts?.removeEventListener('loadingdone', refresh);
  };
}
