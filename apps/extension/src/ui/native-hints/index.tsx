import { useEffect } from 'react';

const HINT_SELECTOR = '[data-popup-hint], [title]';
const BUTTON_LABEL_SELECTOR = 'button[aria-label], [role="button"][aria-label]';
const FOCUSABLE_SELECTOR = 'button, a[href], input, select, textarea, [tabindex]';
function clipped(element: HTMLElement): boolean {
  const style = getComputedStyle(element);
  return (
    (style.overflowX !== 'visible' && element.scrollWidth > element.clientWidth) ||
    (style.overflowY !== 'visible' && element.scrollHeight > element.clientHeight)
  );
}

function visibleText(element: HTMLElement): string {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    if (!parent || parent.closest('.sr-only, [hidden]')) continue;
    let ancestor: Element | null = parent;
    let hidden = false;
    while (ancestor) {
      const style = getComputedStyle(ancestor);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
        hidden = true;
      if (ancestor === element) break;
      ancestor = ancestor.parentElement;
    }
    if (hidden) continue;
    parts.push(walker.currentNode.textContent ?? '');
  }
  return parts.join(' ');
}

function normalize(text: string): string {
  return text.replace(/[\s.•]+/gu, ' ').trim() || text.trim();
}

export function resolveNativeHint(
  element: HTMLElement,
  nativeTitle = element.getAttribute('title')
): string | null {
  const hint = (element.dataset['popupHint'] ?? nativeTitle)?.trim();
  if (!hint) return null;
  const hintText = normalize(hint);
  if (!normalize(visibleText(element)).includes(hintText)) return hint;
  return [element, ...element.querySelectorAll<HTMLElement>('*')].some((candidate) => {
    if (!candidate.textContent?.trim() || !clipped(candidate)) return false;
    const candidateText = normalize(visibleText(candidate));
    return candidateText && (candidateText.includes(hintText) || hintText.includes(candidateText));
  })
    ? hint
    : null;
}

function findNativeHintTarget(
  target: EventTarget | null,
  known: Map<HTMLElement, { title: string | null; applied: string | null }>,
  excludeSelector: string | undefined,
  hintSelector: string,
  resolveHint: (element: HTMLElement) => string | null
) {
  if (!(target instanceof Element)) return null;
  if (excludeSelector && target.closest(excludeSelector)) return null;
  let ancestor: Element | null = target;
  while (ancestor) {
    if (ancestor instanceof HTMLElement && (known.has(ancestor) || ancestor.matches(hintSelector)))
      return ancestor;
    ancestor = ancestor.parentElement;
  }
  return (
    [
      ...(target.closest(FOCUSABLE_SELECTOR)?.querySelectorAll<HTMLElement>(hintSelector) ?? []),
    ].find((element) => resolveHint(element)) ?? null
  );
}

function bindNativeHints(excludeSelector?: string, buttonLabelsWithin?: string) {
  const originals = new Map<HTMLElement, { title: string | null; applied: string | null }>();
  const observed = new Set<HTMLElement>();
  const buttonLabelSelector = buttonLabelsWithin
    ? `${buttonLabelsWithin} :is(${BUTTON_LABEL_SELECTOR})`
    : null;
  const hintSelector = buttonLabelSelector
    ? `${HINT_SELECTOR}, ${buttonLabelSelector}`
    : HINT_SELECTOR;
  const resolveHint = (element: HTMLElement, nativeTitle = element.getAttribute('title')) =>
    resolveNativeHint(
      element,
      nativeTitle ??
        (buttonLabelSelector && element.matches(buttonLabelSelector)
          ? element.getAttribute('aria-label')
          : null)
    );
  const findTarget = (target: EventTarget | null) =>
    findNativeHintTarget(target, originals, excludeSelector, hintSelector, resolveHint);
  let hovered: HTMLElement | null = null;
  let focused: HTMLElement | null = null;
  const restore = (element: HTMLElement) => {
    const original = originals.get(element);
    if (!original) return;
    if (element.getAttribute('title') !== original.applied)
      original.title = element.getAttribute('title');
    if (original.title === null) element.removeAttribute('title');
    else element.setAttribute('title', original.title);
    resize?.unobserve(element);
    observed.delete(element);
    originals.delete(element);
  };
  const update = () => {
    if (!hovered?.isConnected) hovered = null;
    if (!focused?.isConnected) focused = null;
    for (const element of originals.keys()) {
      if (element !== hovered && element !== focused) restore(element);
    }
    for (const element of new Set([hovered, focused])) {
      if (!element) continue;
      if (!originals.has(element))
        originals.set(element, {
          title: element.getAttribute('title'),
          applied: element.getAttribute('title'),
        });
      const original = originals.get(element)!;
      if (element.getAttribute('title') !== original.applied)
        original.title = element.getAttribute('title');
      const hint = resolveHint(element, original.title);
      const title = hint ?? (original.title === null ? null : '');
      if (element.getAttribute('title') !== title) {
        if (title !== null) element.setAttribute('title', title);
        else element.removeAttribute('title');
      }
      original.applied = title;
      if (!observed.has(element)) {
        observed.add(element);
        resize?.observe(element);
      }
    }
  };
  const enter = (event: Event) => {
    hovered = findTarget(event.target);
    update();
  };
  const focus = (event: Event) => {
    focused = findTarget(event.target);
    update();
  };
  const leave = (event: Event) => {
    const next =
      event instanceof MouseEvent || event instanceof FocusEvent ? event.relatedTarget : null;
    if (event.type === 'focusout') focused = findTarget(next);
    else hovered = findTarget(next);
    update();
  };
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
  const mutations = new MutationObserver((records) => {
    const affected = (element: HTMLElement | null) =>
      element && (!element.isConnected || records.some(({ target }) => element.contains(target)));
    if (affected(hovered) || affected(focused)) update();
  });
  mutations.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: buttonLabelSelector
      ? ['data-popup-hint', 'title', 'aria-label']
      : ['data-popup-hint', 'title'],
  });
  document.addEventListener('pointerover', enter);
  document.addEventListener('pointerout', leave);
  document.addEventListener('focusin', focus);
  document.addEventListener('focusout', leave);
  window.addEventListener('resize', update);
  return () => {
    document.removeEventListener('pointerover', enter);
    document.removeEventListener('pointerout', leave);
    document.removeEventListener('focusin', focus);
    document.removeEventListener('focusout', leave);
    window.removeEventListener('resize', update);
    resize?.disconnect();
    mutations.disconnect();
    for (const element of originals.keys()) restore(element);
  };
}

/** Applies browser hints to the page, outside surfaces that own their own hints. */
export function NativeHints({
  excludeSelector,
  buttonLabelsWithin,
}: {
  excludeSelector?: string | undefined;
  buttonLabelsWithin?: string | undefined;
}) {
  useEffect(
    () => bindNativeHints(excludeSelector, buttonLabelsWithin),
    [excludeSelector, buttonLabelsWithin]
  );
  return null;
}
