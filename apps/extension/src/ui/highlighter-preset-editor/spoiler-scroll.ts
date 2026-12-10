import { useEffect, useRef, type RefObject } from 'react';

const DEFAULT_TOP_PADDING_PX = 6;
const DEFAULT_BOTTOM_PADDING_PX = 8;
const ANIMATED_REVEAL_FALLBACK_MS = 190;

const BOUNDARY_SELECTOR = [
  '.sniptale-content-popover',
  '.sniptale-annotation-secondary-sheet',
  '.sniptale-highlighter-preset-editor-dialog',
].join(', ');

interface SpoilerRevealOptions {
  /** Scroll container top inset (e.g. sticky tab bar height + 6px breathing room). */
  topPaddingPx?: number;
  /** Scroll container bottom breathing room (default: 8px). */
  bottomPaddingPx?: number;
  /** Respect prefers-reduced-motion; falls back to 'auto' when reduced. */
  reducedMotion?: boolean;
}

function isAnnotationScrollOwner(element: HTMLElement): boolean {
  if (element.dataset['annotationScrollOwner'] === 'true') return true;
  if (element.classList.contains('sniptale-popover-scroll-body')) return true;
  if (
    element.classList.contains('sniptale-modal-body-sm') &&
    !element.classList.contains('overflow-hidden') &&
    element.closest('.sniptale-highlighter-preset-editor-dialog') !== null
  ) {
    return true;
  }
  return false;
}

/**
 * Finds the nearest annotation scroll owner strictly within the current popover,
 * secondary sheet, or preset editor drawer. Never crosses ShadowRoot or returns
 * document.scrollingElement / document.body / html.
 */
export function findAnnotationScrollOwner(element: HTMLElement): HTMLElement | null {
  const doc = element.ownerDocument;
  let current: HTMLElement | null = element.parentElement;

  while (current) {
    if (
      current === doc.body ||
      current === doc.documentElement ||
      current === doc.scrollingElement
    ) {
      return null;
    }

    if (isAnnotationScrollOwner(current)) {
      return current.scrollHeight > current.clientHeight + 1 ? current : null;
    }

    if (current.matches(BOUNDARY_SELECTOR)) {
      return null;
    }

    current = current.parentElement;
  }

  return null;
}

/**
 * Pure geometry calculation. Returns null when the expanded spoiler is already
 * fully visible inside the scroll owner (no-op). Otherwise returns the clamped
 * target scrollTop that brings the start of the spoiler (<summary>) into view.
 */
export function computeSpoilerRevealScrollTop(input: {
  ownerRect: Pick<DOMRect, 'top' | 'bottom' | 'height'>;
  ownerScrollTop: number;
  ownerScrollHeight: number;
  ownerClientHeight: number;
  detailsRect: Pick<DOMRect, 'top' | 'bottom' | 'height'>;
  /** Projected full height when animated ::details-content is mid-transition. */
  projectedDetailsHeight: number;
  stickyHeaderHeight?: number;
  topPaddingPx?: number;
  bottomPaddingPx?: number;
}): number | null {
  const { ownerRect, ownerScrollTop, ownerScrollHeight, ownerClientHeight, detailsRect } = input;
  if (ownerClientHeight <= 0 || ownerScrollHeight <= ownerClientHeight + 1) {
    return null;
  }

  const effectiveScale =
    ownerClientHeight > 0 && ownerRect.height > 0 ? ownerRect.height / ownerClientHeight : 1;
  const topInOwner = (detailsRect.top - ownerRect.top) / effectiveScale;
  const effectiveDetailsHeight = Math.max(
    detailsRect.height / effectiveScale,
    input.projectedDetailsHeight
  );
  const projectedBottomInOwner = topInOwner + effectiveDetailsHeight;
  const topInset = (input.stickyHeaderHeight ?? 0) + (input.topPaddingPx ?? DEFAULT_TOP_PADDING_PX);
  const visibleBottom = ownerClientHeight - (input.bottomPaddingPx ?? DEFAULT_BOTTOM_PADDING_PX);

  if (topInOwner >= topInset && projectedBottomInOwner <= visibleBottom) {
    return null;
  }

  const maxScrollTop = Math.max(0, ownerScrollHeight - ownerClientHeight);
  const desiredScrollTop = Math.max(
    0,
    Math.min(maxScrollTop, ownerScrollTop + (topInOwner - topInset))
  );

  if (Math.abs(desiredScrollTop - ownerScrollTop) < 1) {
    return null;
  }

  return Math.round(desiredScrollTop);
}

function isReducedMotionPreferred(doc: Document): boolean {
  const view = doc.defaultView;
  if (!view || typeof view.matchMedia !== 'function') return false;
  return view.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function measureStickyHeaderHeight(scrollOwner: HTMLElement): number {
  const view = scrollOwner.ownerDocument.defaultView;
  if (!view) return 0;
  const nav = scrollOwner.querySelector<HTMLElement>(
    "[data-ui='shared.highlighter-manual-inspector-surface'] nav, .sniptale-workspace-inspector-tabs > nav"
  );
  if (!nav) return 0;
  const computed = view.getComputedStyle(nav);
  if (computed.position !== 'sticky') return 0;
  return nav.offsetHeight;
}

function measureProjectedDetailsHeight(details: HTMLDetailsElement): number {
  const summary = details.querySelector<HTMLElement>(':scope > summary');
  const body = details.querySelector<HTMLElement>(':scope > :not(summary)');
  const summaryHeight = summary?.offsetHeight ?? 0;
  if (!body) return Math.max(details.offsetHeight, summaryHeight);
  const view = details.ownerDocument.defaultView;
  const marginTop = view ? Number.parseFloat(view.getComputedStyle(body).marginTop) || 0 : 0;
  return Math.max(details.offsetHeight, summaryHeight + body.scrollHeight + marginTop);
}

function scrollOwnerTo(scrollOwner: HTMLElement, top: number, behavior: ScrollBehavior): void {
  if (typeof scrollOwner.scrollTo === 'function') {
    scrollOwner.scrollTo({ top, behavior });
    return;
  }
  scrollOwner.scrollTop = top;
}

/**
 * React hook attached to annotation <details> spoilers.
 * Triggers soft reveal ONLY on false -> true transition after mount.
 */
export function useSpoilerRevealOnOpen(args: {
  containerRef: RefObject<HTMLElement | null>;
  open: boolean;
  animated?: boolean;
  /** Set false when open state changes from async hydration rather than user toggle. */
  enabled?: boolean;
  options?: SpoilerRevealOptions;
}): void {
  const { animated = false, containerRef, enabled = true, open, options } = args;
  const prevOpenRef = useRef(open);
  const topPaddingPx = options?.topPaddingPx ?? DEFAULT_TOP_PADDING_PX;
  const bottomPaddingPx = options?.bottomPaddingPx ?? DEFAULT_BOTTOM_PADDING_PX;
  const reducedMotionOverride = options?.reducedMotion;

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!enabled || wasOpen || !open) return;

    const container = containerRef.current;
    if (!container) return;
    const details = container.matches('details')
      ? (container as HTMLDetailsElement)
      : container.querySelector<HTMLDetailsElement>(':scope > details, details');
    if (!details) return;

    const reducedMotion = reducedMotionOverride ?? isReducedMotionPreferred(details.ownerDocument);
    const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';
    let cancelled = false;
    let rafId: number | null = null;
    let timerId: number | null = null;
    let listeningOwner: HTMLElement | null = null;

    const cleanupListeners = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      details.removeEventListener('transitionend', handleTransitionEnd);
      if (listeningOwner) {
        listeningOwner.removeEventListener('wheel', abortReveal);
        listeningOwner.removeEventListener('touchstart', abortReveal);
        listeningOwner.removeEventListener('pointerdown', abortReveal);
        listeningOwner = null;
      }
    };

    const abortReveal = () => {
      cancelled = true;
      cleanupListeners();
    };

    const performReveal = () => {
      if (cancelled || !details.isConnected || !details.open) return;
      const scrollOwner = findAnnotationScrollOwner(details);
      if (!scrollOwner) return;
      const targetTop = computeSpoilerRevealScrollTop({
        bottomPaddingPx,
        detailsRect: details.getBoundingClientRect(),
        ownerClientHeight: scrollOwner.clientHeight,
        ownerRect: scrollOwner.getBoundingClientRect(),
        ownerScrollHeight: scrollOwner.scrollHeight,
        ownerScrollTop: scrollOwner.scrollTop,
        projectedDetailsHeight: measureProjectedDetailsHeight(details),
        stickyHeaderHeight: measureStickyHeaderHeight(scrollOwner),
        topPaddingPx,
      });
      if (targetTop !== null) {
        scrollOwnerTo(scrollOwner, targetTop, behavior);
      }
    };

    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.propertyName !== 'block-size') return;
      cleanupListeners();
      performReveal();
    };

    const initialOwner = findAnnotationScrollOwner(details);
    if (initialOwner) {
      listeningOwner = initialOwner;
      initialOwner.addEventListener('wheel', abortReveal, { once: true, passive: true });
      initialOwner.addEventListener('touchstart', abortReveal, { once: true, passive: true });
      initialOwner.addEventListener('pointerdown', abortReveal, { once: true, passive: true });
    }

    if (animated && !reducedMotion) {
      details.addEventListener('transitionend', handleTransitionEnd);
      timerId = window.setTimeout(() => {
        cleanupListeners();
        performReveal();
      }, ANIMATED_REVEAL_FALLBACK_MS);
    } else {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        cleanupListeners();
        performReveal();
      });
    }

    return cleanupListeners;
  }, [animated, bottomPaddingPx, containerRef, enabled, open, reducedMotionOverride, topPaddingPx]);
}
