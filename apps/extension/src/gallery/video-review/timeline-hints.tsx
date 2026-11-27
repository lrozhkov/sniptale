import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { reviewTimeLabel } from './controls';
import { formatReviewAriaKeyshortcuts } from './keyboard-context';
import './timeline-hints.css';

const HINT_TARGET_SELECTOR =
  '[data-review-hint],[data-review-native-hint],[title],button[aria-label],[role="button"][aria-label]';

const NAMEABLE_TAGS = new Set([
  'A',
  'AREA',
  'ARTICLE',
  'ASIDE',
  'BUTTON',
  'DIALOG',
  'FIELDSET',
  'FIGURE',
  'FORM',
  'IMG',
  'INPUT',
  'LI',
  'MAIN',
  'METER',
  'NAV',
  'OUTPUT',
  'PROGRESS',
  'SECTION',
  'SELECT',
  'SUMMARY',
  'TABLE',
  'TEXTAREA',
]);

const NON_NAMEABLE_ROLES = new Set([
  '',
  'caption',
  'code',
  'deletion',
  'emphasis',
  'generic',
  'insertion',
  'mark',
  'none',
  'paragraph',
  'presentation',
  'strong',
  'subscript',
  'suggestion',
  'superscript',
]);

function supportsAriaLabel(node: Element): boolean {
  const role = node.getAttribute('role')?.trim().toLowerCase();
  if (role !== undefined) {
    const primaryRole = role.split(/\s+/)[0] ?? '';
    return Boolean(primaryRole) && !NON_NAMEABLE_ROLES.has(primaryRole);
  }
  if (node.tagName === 'A' || node.tagName === 'AREA') return node.hasAttribute('href');
  return NAMEABLE_TAGS.has(node.tagName);
}

function getSuppressedTrackContent(target: Element): Element | null {
  const trackContent = target.closest('[data-review-track-content]');
  return trackContent && !trackContent.closest('[data-review-track="text"]') ? trackContent : null;
}

function getRootActiveElement(target: Element): Element | null {
  const root = target.getRootNode();
  if (
    root instanceof Document ||
    (typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot)
  ) {
    return root.activeElement;
  }
  return null;
}

function isTargetHoveredOrFocused(target: HTMLElement | null): boolean {
  if (!target?.isConnected) return false;
  if (target.matches(':hover')) return true;
  const activeElement = getRootActiveElement(target);
  return activeElement !== null && target.contains(activeElement);
}

function findHintTarget(
  start: Element,
  surface: Element,
  suppressedNodes: ReadonlyMap<Element, unknown>
): HTMLElement | null {
  for (
    let node: Element | null = start;
    node && surface.contains(node);
    node = node.parentElement
  ) {
    if (
      node instanceof HTMLElement &&
      (node.matches(HINT_TARGET_SELECTOR) || suppressedNodes.has(node))
    ) {
      return node;
    }
  }
  return null;
}

function formatReviewTimelineHintText(target: HTMLElement, raw: string): string {
  const shortcut = formatReviewAriaKeyshortcuts(target.getAttribute('aria-keyshortcuts'));
  if (!shortcut) return raw;
  const [first, ...rest] = raw.split('\n');
  if (!first || first.includes(`(${shortcut})`)) return raw;
  return [`${first} (${shortcut})`, ...rest].join('\n');
}

/** Lane owners supply content; one surface owns hint timing, placement and dismissal. */
export function reviewTimelineHint(label: string, start: number, end?: number, detail?: string) {
  return [
    label,
    end === undefined
      ? reviewTimeLabel(start)
      : `${reviewTimeLabel(start)} – ${reviewTimeLabel(end)} · ${reviewTimeLabel(end - start)}`,
    detail,
  ]
    .filter(Boolean)
    .join('\n');
}

export function ReviewTimelineHints() {
  const anchor = useRef<HTMLSpanElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const id = useId();
  const dismiss = useRef<() => void>(() => {});
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [hint, setHint] = useState<{ text: string; target: HTMLElement; host: Element } | null>(
    null
  );
  useEffect(() => {
    const surface = anchor.current?.closest('[data-ui="gallery.videoReview.timeline"]');
    if (!surface) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active: HTMLElement | null = null;
    let activeSuppressed = false;
    let hadReviewHint = false;
    let nativeTitle: string | null = null;
    let gesturing = false;
    const ancestorTitles = new Map<Element, string>();
    const suppressedTitles = new Map<Element, { title: string; addedAriaLabel: boolean }>();
    let describedBy: string | null = null;
    const hide = () => {
      clearTimeout(timer);
      clearTimeout(leaveTimer.current);
      watchHint.disconnect();
      if (active && !activeSuppressed) {
        active.removeAttribute('data-review-native-hint');
        if (nativeTitle !== null && !active.hasAttribute('title'))
          active.setAttribute('title', nativeTitle);
        if (describedBy === null) active.removeAttribute('aria-describedby');
        else active.setAttribute('aria-describedby', describedBy);
      }
      for (const [node, title] of ancestorTitles) node.setAttribute('title', title);
      ancestorTitles.clear();
      for (const [node, saved] of suppressedTitles) {
        if (!node.hasAttribute('title')) node.setAttribute('title', saved.title);
        if (saved.addedAriaLabel && node.getAttribute('aria-label') === saved.title)
          node.removeAttribute('aria-label');
      }
      suppressedTitles.clear();
      active = null;
      activeSuppressed = false;
      hadReviewHint = false;
      nativeTitle = null;
      describedBy = null;
      setHint(null);
    };
    const dismissTransient = () => {
      if (activeSuppressed && isTargetHoveredOrFocused(active)) return;
      hide();
    };
    const watchHint = new MutationObserver(() => {
      const target = active;
      if (!target) return;
      if (activeSuppressed) {
        if (!target.isConnected) return hide();
        for (const [node, saved] of suppressedTitles) {
          const updatedTitle = node.getAttribute('title');
          if (updatedTitle === null) continue;
          const ownsAriaLabel =
            saved.addedAriaLabel && node.getAttribute('aria-label') === saved.title;
          const canAddAriaLabel =
            Boolean(updatedTitle.trim()) &&
            supportsAriaLabel(node) &&
            (ownsAriaLabel ||
              (!node.hasAttribute('aria-label') && !node.hasAttribute('aria-labelledby')));
          suppressedTitles.set(node, { title: updatedTitle, addedAriaLabel: canAddAriaLabel });
          node.removeAttribute('title');
          if (canAddAriaLabel) {
            node.setAttribute('aria-label', updatedTitle);
          } else if (ownsAriaLabel) {
            node.removeAttribute('aria-label');
          }
        }
        return;
      }
      const raw = hadReviewHint ? target.dataset['reviewHint'] : target.dataset['reviewNativeHint'];
      if (!raw?.trim()) return hide();
      const text = formatReviewTimelineHintText(target, raw);
      setHint((current) =>
        current?.target === target && current.text !== text ? { ...current, text } : current
      );
    });
    const suppressTarget = (target: HTMLElement, trackContent: Element) => {
      active = target;
      activeSuppressed = true;
      for (
        let node: Element | null = target;
        node && trackContent.contains(node);
        node = node.parentElement
      ) {
        const title = node.getAttribute('title');
        if (title === null) continue;
        const addedAriaLabel =
          Boolean(title.trim()) &&
          supportsAriaLabel(node) &&
          !node.hasAttribute('aria-label') &&
          !node.hasAttribute('aria-labelledby');
        suppressedTitles.set(node, { title, addedAriaLabel });
        node.removeAttribute('title');
        if (addedAriaLabel) node.setAttribute('aria-label', title);
        watchHint.observe(node, { attributeFilter: ['title'] });
      }
    };
    dismiss.current = hide;
    const show = (event: Event) => {
      clearTimeout(leaveTimer.current);
      const isTouch = event instanceof PointerEvent && event.pointerType === 'touch';
      const target =
        event.target instanceof Element
          ? findHintTarget(event.target, surface, suppressedTitles)
          : null;
      const suppressedTrackContent =
        target && surface.contains(target) ? getSuppressedTrackContent(target) : null;
      if (suppressedTrackContent && target && !isTouch) {
        if (target === active && activeSuppressed) return;
        hide();
        suppressTarget(target, suppressedTrackContent);
        return;
      }
      if (gesturing || (event instanceof PointerEvent && (event.buttons || isTouch))) return;
      if (target === active) return;
      hide();
      if (!target || !surface.contains(target)) return;
      const text =
        target.dataset['reviewHint'] ||
        target.dataset['reviewNativeHint'] ||
        target.getAttribute('title') ||
        target.getAttribute('aria-label');
      if (!text?.trim()) return;
      active = target;
      activeSuppressed = false;
      hadReviewHint = target.hasAttribute('data-review-hint');
      if (hadReviewHint || target.hasAttribute('aria-keyshortcuts'))
        watchHint.observe(target, { attributeFilter: ['data-review-hint', 'aria-keyshortcuts'] });
      nativeTitle = target.getAttribute('title');
      describedBy = target.getAttribute('aria-describedby');
      target.setAttribute('data-review-native-hint', text);
      target.removeAttribute('title');
      for (
        let parent = target.parentElement;
        parent && surface.contains(parent);
        parent = parent.parentElement
      ) {
        const title = parent.getAttribute('title');
        if (title !== null) {
          ancestorTitles.set(parent, title);
          parent.removeAttribute('title');
        }
      }
      timer = setTimeout(() => {
        if (!target.isConnected) return hide();
        target.setAttribute('aria-describedby', [describedBy, id].filter(Boolean).join(' '));
        const raw = target.dataset['reviewHint'] ?? text;
        setHint({
          text: formatReviewTimelineHintText(target, raw),
          target,
          host: surface.closest('dialog') ?? document.body,
        });
      }, 500);
    };
    const leave = (event: Event) => {
      const related =
        event instanceof PointerEvent || event instanceof FocusEvent ? event.relatedTarget : null;
      if (
        related instanceof Node &&
        (active?.contains(related) || tooltip.current?.contains(related))
      )
        return;
      if (event.type === 'focusout' && activeSuppressed && active?.matches(':hover')) return;
      if (tooltip.current) leaveTimer.current = setTimeout(hide, 150);
      else hide();
    };
    const key = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') dismissTransient();
    };
    const beginGesture = (event: Event) => {
      gesturing = true;
      const isTouch = event instanceof PointerEvent && event.pointerType === 'touch';
      const target =
        !isTouch && event.target instanceof Element
          ? findHintTarget(event.target, surface, suppressedTitles)
          : null;
      const suppressedTrackContent =
        target && surface.contains(target) ? getSuppressedTrackContent(target) : null;
      if (suppressedTrackContent && target) {
        if (target === active && activeSuppressed) return;
        hide();
        suppressTarget(target, suppressedTrackContent);
        return;
      }
      hide();
    };
    const endGesture = (event: Event) => {
      gesturing = false;
      if (activeSuppressed && event.type === 'pointercancel' && !isTargetHoveredOrFocused(active)) {
        hide();
      }
    };
    surface.addEventListener('pointerover', show);
    surface.addEventListener('pointerout', leave);
    surface.addEventListener('focusin', show);
    surface.addEventListener('focusout', leave);
    surface.addEventListener('pointerdown', beginGesture, true);
    window.addEventListener('pointerup', endGesture, true);
    window.addEventListener('pointercancel', endGesture, true);
    window.addEventListener('blur', endGesture);
    surface.addEventListener('keydown', key);
    const scroll = (event: Event) => {
      if (event.target instanceof Node && tooltip.current?.contains(event.target)) return;
      dismissTransient();
    };
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', dismissTransient);
    return () => {
      hide();
      surface.removeEventListener('pointerover', show);
      surface.removeEventListener('pointerout', leave);
      surface.removeEventListener('focusin', show);
      surface.removeEventListener('focusout', leave);
      surface.removeEventListener('pointerdown', beginGesture, true);
      window.removeEventListener('pointerup', endGesture, true);
      window.removeEventListener('pointercancel', endGesture, true);
      window.removeEventListener('blur', endGesture);
      surface.removeEventListener('keydown', key);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', dismissTransient);
    };
  }, [id]);
  useLayoutEffect(() => {
    const node = tooltip.current;
    if (!hint || !node) return;
    const bounds = hint.target.getBoundingClientRect();
    const size = node.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(bounds.left + bounds.width / 2 - size.width / 2, window.innerWidth - size.width - 8)
    );
    const top =
      bounds.top >= size.height + 8
        ? bounds.top - size.height - 8
        : Math.min(bounds.bottom + 8, window.innerHeight - size.height - 8);
    node.style.left = `${left}px`;
    node.style.top = `${Math.max(8, top)}px`;
  }, [hint]);
  return (
    <>
      <span ref={anchor} hidden />
      {hint
        ? createPortal(
            <div
              ref={tooltip}
              id={id}
              role="tooltip"
              className="review-timeline-hint"
              onPointerEnter={() => clearTimeout(leaveTimer.current)}
              onPointerLeave={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  hint.target.contains(event.relatedTarget)
                )
                  return;
                leaveTimer.current = setTimeout(() => dismiss.current(), 150);
              }}
            >
              {hint.text}
            </div>,
            hint.host
          )
        : null}
    </>
  );
}
