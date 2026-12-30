import { HINT_TIMING } from '@sniptale/ui/floating-interactions/hints';
import { useLayoutEffect, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { reviewTimeLabel } from './controls';
import { actionHint } from '../../ui/native-hints/content';
import { useInteractionMode } from '../../ui/native-hints/interaction';
import './timeline-hints.css';

const HINT_TARGET_SELECTOR =
  '[data-hint-label],[data-review-hint],[data-review-native-hint],[title],' +
  'button[aria-label],[role="button"][aria-label]';
const TOOLBAR_SELECTOR = '[data-ui="gallery.videoReview.toolbar"]';
const TOOLBAR_BUTTON_SELECTOR = 'button,[role="button"]';
const ITEM_DELAY = 500;
const ITEM_LEAVE_DELAY = 150;
const UNAVAILABLE = ':disabled,[aria-disabled="true"],[aria-busy="true"]';
const SELECTION_ACTIONS_SELECTOR = '.review-timeline-selection-actions';
/** Attributes that change a toolbar button's hint text or its suppression decision. */
const TOOLBAR_HINT_ATTRS = [
  'title',
  'data-review-hint',
  'aria-keyshortcuts',
  'aria-label',
  'aria-busy',
  'data-hint-label',
  'data-hint-description',
  'data-hint-gesture',
  'data-hint-gesture-label',
  'data-caption-hidden',
  'disabled',
  'aria-disabled',
  'data-suppressed-advanced',
];

const NAMEABLE_TAGS: readonly string[] = [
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
];

const NON_NAMEABLE_ROLES: readonly string[] = [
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
];

function supportsAriaLabel(node: Element): boolean {
  const role = node.getAttribute('role')?.trim().toLowerCase();
  if (role !== undefined) {
    const primaryRole = role.split(/\s+/)[0] ?? '';
    return Boolean(primaryRole) && !NON_NAMEABLE_ROLES.includes(primaryRole);
  }
  if (node.tagName === 'A' || node.tagName === 'AREA') return node.hasAttribute('href');
  return NAMEABLE_TAGS.includes(node.tagName);
}

function getSuppressedTrackContent(target: Element): Element | null {
  const trackContent = target.closest('[data-review-track-content]');
  if (!trackContent || trackContent.closest('[data-review-track="text"]')) return null;
  if (target.closest('[data-review-markers],[data-structure-marker],[data-review-clip-target]'))
    return null;
  return trackContent;
}

function normalizeHintText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLocaleLowerCase();
}

function isClippingOverflow(value: string): boolean {
  return value === 'hidden' || value === 'clip' || value === 'scroll' || value === 'auto';
}

function isHiddenToolbarTextNode(node: HTMLElement, button: HTMLElement): boolean {
  if (node.hidden || node.classList.contains('sr-only') || node.tagName === 'KBD') return true;
  if (
    node.hasAttribute('data-review-toolbar-label') &&
    button.hasAttribute('data-caption-hidden')
  ) {
    return true;
  }
  const style = getComputedStyle(node);
  return (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    parseFloat(style.opacity) === 0 ||
    parseFloat(style.fontSize) === 0
  );
}

function hasElementOverflow(node: HTMLElement): boolean {
  const style = getComputedStyle(node);
  if (
    (isClippingOverflow(style.overflowX) || style.overflowX === '') &&
    node.scrollWidth > node.clientWidth + 1
  ) {
    return true;
  }
  if (
    (isClippingOverflow(style.overflowY) || style.overflowY === '') &&
    node.scrollHeight > node.clientHeight + 1
  ) {
    return true;
  }
  return false;
}

function inspectButtonLabel(button: HTMLElement): {
  hasVisibleLabel: boolean;
  text: string;
  clipped: boolean;
} {
  if (button.closest(SELECTION_ACTIONS_SELECTOR)) {
    return { hasVisibleLabel: false, text: '', clipped: false };
  }
  const walker = button.ownerDocument.createTreeWalker(button, NodeFilter.SHOW_TEXT);
  const visibleParts: string[] = [];
  const visibleOwners = new Set<HTMLElement>();
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const part = current.textContent?.trim() ?? '';
    if (!part) continue;
    let ancestor = current.parentElement;
    let visible = true;
    while (ancestor && ancestor !== button.parentElement) {
      if (isHiddenToolbarTextNode(ancestor, button)) {
        visible = false;
        break;
      }
      ancestor = ancestor.parentElement;
    }
    if (!visible) continue;
    visibleParts.push(part);
    if (current.parentElement) visibleOwners.add(current.parentElement);
  }
  const text = visibleParts.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) return { hasVisibleLabel: false, text: '', clipped: false };

  let clipped = hasElementOverflow(button);
  const toolbar = button.closest(TOOLBAR_SELECTOR);
  const buttonRect = button.getBoundingClientRect();
  for (const owner of visibleOwners) {
    if (clipped) break;
    let node: HTMLElement | null = owner;
    while (node && node !== button.parentElement) {
      if (hasElementOverflow(node)) {
        clipped = true;
        break;
      }
      node = node.parentElement;
    }
    if (!clipped && buttonRect.width > 0 && buttonRect.height > 0) {
      const ownerRect = owner.getBoundingClientRect();
      if (ownerRect.width > 0 && ownerRect.height > 0) {
        if (
          ownerRect.left < buttonRect.left - 1 ||
          ownerRect.right > buttonRect.right + 1 ||
          ownerRect.top < buttonRect.top - 1 ||
          ownerRect.bottom > buttonRect.bottom + 1
        ) {
          clipped = true;
        }
        let clipAncestor = button.parentElement;
        while (!clipped && clipAncestor && toolbar?.contains(clipAncestor)) {
          const style = getComputedStyle(clipAncestor);
          const clipsX = isClippingOverflow(style.overflowX);
          const clipsY = isClippingOverflow(style.overflowY);
          if (clipsX || clipsY) {
            const clipRect = clipAncestor.getBoundingClientRect();
            if (
              (clipsX &&
                (ownerRect.left < clipRect.left - 1 || ownerRect.right > clipRect.right + 1)) ||
              (clipsY &&
                (ownerRect.top < clipRect.top - 1 || ownerRect.bottom > clipRect.bottom + 1))
            ) {
              clipped = true;
            }
          }
          clipAncestor = clipAncestor.parentElement;
        }
      }
    }
  }
  return { hasVisibleLabel: true, text, clipped };
}

function getToolbarForButton(target: HTMLElement): Element | null {
  if (!target.matches(TOOLBAR_BUTTON_SELECTOR)) return null;
  return target.closest(TOOLBAR_SELECTOR);
}

// A button can also be the drag surface for an entire clip, marker or lane.
function commandGroup(target: HTMLElement): Element | null {
  if (!target.matches(TOOLBAR_BUTTON_SELECTOR)) return null;
  if (
    target.closest(
      '[data-review-track-content], [data-review-track-select], [data-review-clip-target], ' +
        '[data-fade-edge], [data-review-markers], [data-structure-marker], .story-board'
    )
  )
    return null;
  return (
    getToolbarForButton(target) ??
    target.closest('[role="toolbar"], [role="menu"], [role="group"]') ??
    target.parentElement
  );
}

function shouldSuppressCommandHint(target: HTMLElement, rawHint: string | null): boolean {
  if (!commandGroup(target)) return false;
  const label = inspectButtonLabel(target);
  if (!label.hasVisibleLabel || label.clipped) return false;
  const normalizedHint = normalizeHintText(rawHint ?? '');
  const normalizedLabel = normalizeHintText(label.text);
  const isDistinct =
    Boolean(normalizedHint) &&
    normalizedHint !== normalizedLabel &&
    !normalizedLabel.includes(normalizedHint);
  if (target.matches(UNAVAILABLE) && (isDistinct || target.dataset['hintDescription']))
    return false;
  if (target.dataset['suppressedAdvanced'] === 'true' && isDistinct) return false;
  if (target.getAttribute('aria-haspopup') === 'listbox' && isDistinct) return false;
  return true;
}

function getTargetRawHint(
  target: HTMLElement,
  suppressedTitles: ReadonlyMap<Element, { title: string; addedAriaLabel: boolean }>
): string | null {
  return (
    target.dataset['reviewHint'] ||
    target.dataset['reviewNativeHint'] ||
    target.getAttribute('title') ||
    suppressedTitles.get(target)?.title ||
    target.dataset['hintLabel'] ||
    target.getAttribute('aria-label')
  );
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
  if (target.hasAttribute('data-review-video-clip')) {
    const viewport = target.closest('[data-ui="gallery.videoReview.timelineViewport"]');
    const frame = viewport?.getBoundingClientRect();
    const visible = (selector: string) => {
      const part = target.querySelector<HTMLElement>(selector);
      if (!part || !frame || !part.clientWidth || part.scrollWidth > part.clientWidth) return false;
      const rect = part.getBoundingClientRect();
      return rect.left >= frame.left && rect.right <= frame.right;
    };
    const lines = raw.split('\n');
    if (visible('[data-clip-duration]') && lines[1]) lines[1] = lines[1].split(' · ')[0]!;
    if (
      lines.length > 1 &&
      visible('[data-clip-name]') &&
      lines[0] === target.querySelector('[data-clip-name]')?.textContent
    )
      lines.shift();
    raw = lines.join('\n');
  }
  return raw;
}

interface TimelineHint {
  target: HTMLElement;
  host: Element;
  text: string;
  kind: 'item' | 'command' | 'notice' | 'overflow';
  explanation?: string | undefined;
  required?: boolean;
}

function readTimelineHint(target: HTMLElement, raw: string, host: Element): TimelineHint {
  const text = formatReviewTimelineHintText(target, raw);
  const base = { target, host, text };
  // Timecodes, marker groups and the compact transport clock are live item data.
  if (!commandGroup(target) || text.includes('\n')) return { ...base, kind: 'item' };
  const caption = inspectButtonLabel(target);
  const required = target.matches(UNAVAILABLE) || target.dataset['suppressedAdvanced'] === 'true';
  if (caption.hasVisibleLabel) {
    if (caption.clipped && !required) return { ...base, kind: 'overflow', text: caption.text };
    return { ...base, kind: 'notice', text: target.dataset['hintDescription'] || text };
  }
  const label =
    target.dataset['hintLabel'] ||
    (!required && target.dataset['reviewHint']) ||
    target.getAttribute('aria-label') ||
    text;
  return {
    ...base,
    kind: 'command',
    text: label,
    explanation: label !== text ? text : undefined,
    required,
  };
}

function TimelineShortcutKeys({ keys }: { keys: readonly string[] }) {
  return (
    <span className="review-hint-keys">
      {keys.map((key, index) => (
        <kbd key={index} className="sniptale-shortcut-key">
          {key}
        </kbd>
      ))}
    </span>
  );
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
  const anchorName = `--review-timeline-hint-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const dismiss = useRef<() => void>(() => {});
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [hint, setHint] = useState<TimelineHint | null>(null);
  const { value } = useInteractionMode('video');
  const content =
    hint && (hint.kind === 'command' || hint.kind === 'item')
      ? actionHint(hint.target, hint.text, value, 'video')
      : null;
  const description =
    content?.description || (hint?.required || value.details ? hint?.explanation : undefined);
  const gesture = content?.gesture;
  const target = hint?.target;
  const detailId = id + '-detail';
  const describedBy =
    hint?.kind === 'item' || hint?.kind === 'notice'
      ? id
      : description || gesture
        ? detailId
        : null;
  useLayoutEffect(() => {
    if (!target || !describedBy) return;
    const ids = () => target.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean) ?? [];
    target.setAttribute('aria-describedby', [...ids(), describedBy].join(' '));
    return () => {
      const remaining = ids().filter((part) => part !== describedBy);
      if (remaining.length) target.setAttribute('aria-describedby', remaining.join(' '));
      else target.removeAttribute('aria-describedby');
    };
  }, [target, describedBy]);
  const pointerX = useRef<number | undefined>(undefined);
  const board = !!hint?.target.closest('.story-board');
  const clip = !!hint?.target.closest('[data-review-clip-target], [data-fade-edge]');
  // Position toolbar hints before paint, even if the CSS anchor is not resolved yet.
  const manual = board || clip || (!!hint && getToolbarForButton(hint.target) !== null);
  useLayoutEffect(() => {
    const node = tooltip.current;
    if (!node || !manual || !hint) return;
    const rect = hint.target.getBoundingClientRect();
    const frame = clip
      ? hint.target
          .closest('[data-ui="gallery.videoReview.timelineViewport"]')
          ?.getBoundingClientRect()
      : undefined;
    const min = Math.max(0, frame?.left ?? 0) + 8;
    const max = Math.min(innerWidth, frame?.right ?? innerWidth) - node.offsetWidth - 8;
    const start = Math.max(min, rect.left);
    const end = Math.min(max + node.offsetWidth, rect.right);
    const x = clip && rect.width > 64 ? pointerX.current : undefined;
    const center = x === undefined ? (start + end) / 2 : Math.max(start, Math.min(end, x));
    const left = Math.max(min, Math.min(max, center - node.offsetWidth / 2));
    const gap = hint.kind === 'item' ? 8 : 6;
    const top =
      rect.top >= node.offsetHeight + gap + 8
        ? rect.top - node.offsetHeight - gap
        : rect.bottom + gap;
    node.style.left = left + 'px';
    node.style.top = Math.max(8, Math.min(innerHeight - node.offsetHeight - 8, top)) + 'px';
    return () => {
      node.style.removeProperty('left');
      node.style.removeProperty('top');
    };
  }, [manual, clip, hint, value.details, value.keys]);
  useEffect(() => {
    const surface = anchor.current?.closest('[data-ui="gallery.videoReview.timeline"]');
    if (!surface) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active: HTMLElement | null = null;
    let activeSuppressed = false;
    let activeSuppressedToolbar = false;
    let activePressedToolbar = false;
    let hadReviewHint = false;
    let nativeTitle: string | null = null;
    let gesturing = false;
    let showing = false;
    const ancestorTitles = new Map<Element, string>();
    const suppressedTitles = new Map<Element, { title: string; addedAriaLabel: boolean }>();
    let warmGroup: Element | null = null;
    let warmUntil = 0;
    let temporaryLabel: string | null = null;
    let restoreAnchor: (() => void) | undefined;
    const hide = () => {
      showing = false;
      clearTimeout(timer);
      clearTimeout(leaveTimer.current);
      watchHint.disconnect();
      restoreAnchor?.();
      restoreAnchor = undefined;
      if (active && !activeSuppressed) {
        active.removeAttribute('data-review-native-hint');
        if (nativeTitle !== null && !active.hasAttribute('title'))
          active.setAttribute('title', nativeTitle);
        if (temporaryLabel && active.getAttribute('aria-label') === temporaryLabel)
          active.removeAttribute('aria-label');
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
      activeSuppressedToolbar = false;
      activePressedToolbar = false;
      hadReviewHint = false;
      nativeTitle = null;
      temporaryLabel = null;
      setHint(null);
    };
    const getSuppressedScope = (
      target: HTMLElement
    ): { scope: Element; toolbar: boolean } | null => {
      if (
        target.matches('[data-review-track-select], .review-track-label-slot') &&
        !target.closest('[data-review-track-list-compact="true"]')
      ) {
        const label = inspectButtonLabel(target);
        if (label.hasVisibleLabel && !label.clipped) return { scope: target, toolbar: false };
      }
      const suppressedTrackContent = getSuppressedTrackContent(target);
      if (suppressedTrackContent) return { scope: suppressedTrackContent, toolbar: false };
      const toolbar = commandGroup(target);
      if (
        toolbar &&
        shouldSuppressCommandHint(target, getTargetRawHint(target, suppressedTitles))
      ) {
        return { scope: toolbar, toolbar: true };
      }
      return null;
    };
    const dismissTransient = (event?: Event) => {
      const target = active;
      if (activeSuppressed && target && isTargetHoveredOrFocused(target)) {
        if (
          activeSuppressedToolbar &&
          event?.type === 'resize' &&
          !shouldSuppressCommandHint(target, getTargetRawHint(target, suppressedTitles))
        ) {
          hide();
          present(target);
        }
        return;
      }
      hide();
    };
    const watchHint = new MutationObserver(() => {
      syncActiveHint();
      // Title moves made while syncing would otherwise re-enter this observer once.
      watchHint.takeRecords();
    });
    const syncActiveHint = () => {
      const target = active;
      if (!target) return;
      if (!target.isConnected) return hide();
      if (activeSuppressed) {
        if ((activeSuppressedToolbar || activePressedToolbar) && !suppressedTitles.has(target)) {
          const addedTitle = target.getAttribute('title');
          if (addedTitle !== null) {
            const canAddAriaLabel =
              Boolean(addedTitle.trim()) &&
              supportsAriaLabel(target) &&
              !target.hasAttribute('aria-label') &&
              !target.hasAttribute('aria-labelledby');
            suppressedTitles.set(target, { title: addedTitle, addedAriaLabel: canAddAriaLabel });
            target.removeAttribute('title');
            if (canAddAriaLabel) target.setAttribute('aria-label', addedTitle);
          }
        }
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
        if (
          activeSuppressedToolbar &&
          !shouldSuppressCommandHint(target, getTargetRawHint(target, suppressedTitles))
        ) {
          const stillActive = isTargetHoveredOrFocused(target);
          hide();
          if (stillActive) present(target);
        }
        return;
      }
      if (commandGroup(target)) {
        // A live toolbar hint follows the owner's newest title, such as a new disabled reason.
        const updatedTitle = target.getAttribute('title');
        if (updatedTitle !== null) {
          nativeTitle = updatedTitle;
          target.removeAttribute('title');
          if (!hadReviewHint && updatedTitle.trim())
            target.setAttribute('data-review-native-hint', updatedTitle);
        }
      }
      const raw = hadReviewHint ? target.dataset['reviewHint'] : target.dataset['reviewNativeHint'];
      if (!raw?.trim()) return hide();
      if (shouldSuppressCommandHint(target, raw)) {
        const toolbar = commandGroup(target);
        const stillActive = isTargetHoveredOrFocused(target);
        hide();
        if (stillActive && toolbar) suppressTarget(target, toolbar, true);
        return;
      }
      if (showing) {
        setHint(readTimelineHint(target, raw, surface.closest('dialog') ?? document.body));
      }
    };
    const suppressTarget = (target: HTMLElement, scope: Element, isToolbar: boolean) => {
      active = target;
      activeSuppressed = true;
      activeSuppressedToolbar = isToolbar;
      for (
        let node: Element | null = target;
        node && scope.contains(node);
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
      if (isToolbar) {
        watchHint.observe(target, { attributeFilter: TOOLBAR_HINT_ATTRS });
      }
    };
    dismiss.current = hide;
    const show = (event: Event) => {
      if (activePressedToolbar && event.target instanceof Node && active?.contains(event.target)) {
        if (event.type !== 'focusin' || gesturing || !active.matches(':focus-visible')) return;
        hide();
      }
      const isTouch = event instanceof PointerEvent && event.pointerType === 'touch';
      const target =
        event.target instanceof Element
          ? findHintTarget(event.target, surface, suppressedTitles)
          : null;
      if (!target && showing) return;
      clearTimeout(leaveTimer.current);
      const suppressed = target && surface.contains(target) ? getSuppressedScope(target) : null;
      if (suppressed && target && !isTouch) {
        if (target === active && activeSuppressed) return;
        hide();
        suppressTarget(target, suppressed.scope, suppressed.toolbar);
        return;
      }
      if (gesturing || (event instanceof PointerEvent && (event.buttons || isTouch))) return;
      if (target === active && !activeSuppressed && (showing || event.type !== 'focusin')) return;
      hide();
      if (!target || !surface.contains(target)) return;
      pointerX.current = event instanceof MouseEvent ? event.clientX : undefined;
      present(target, event.type === 'focusin');
    };
    const present = (target: HTMLElement, focused = getRootActiveElement(target) === target) => {
      const group = commandGroup(target);
      const text = getTargetRawHint(target, suppressedTitles);
      if (!text?.trim()) return;
      active = target;
      activeSuppressed = false;
      activeSuppressedToolbar = false;
      hadReviewHint = target.hasAttribute('data-review-hint');
      nativeTitle = target.getAttribute('title');
      if (
        group &&
        !target.hasAttribute('aria-label') &&
        !target.hasAttribute('aria-labelledby') &&
        !inspectButtonLabel(target).hasVisibleLabel
      ) {
        temporaryLabel = target.dataset['hintLabel'] || text;
        target.setAttribute('aria-label', temporaryLabel);
      }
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
      watchHint.observe(target, {
        attributeFilter: group
          ? TOOLBAR_HINT_ATTRS
          : ['data-review-hint', 'aria-keyshortcuts', 'disabled', 'aria-disabled', 'aria-busy'],
        childList: Boolean(group),
        characterData: Boolean(group),
        subtree: Boolean(group),
      });
      const open = () => {
        if (!target.isConnected) return hide();
        const raw = target.dataset['reviewHint'] ?? target.dataset['reviewNativeHint'] ?? text;
        if (shouldSuppressCommandHint(target, raw)) {
          const toolbar = commandGroup(target);
          const stillActive = isTargetHoveredOrFocused(target);
          hide();
          if (stillActive && toolbar) suppressTarget(target, toolbar, true);
          return;
        }
        if (!getToolbarForButton(target)) {
          const previous = target.style.getPropertyValue('anchor-name');
          const priority = target.style.getPropertyPriority('anchor-name');
          const names = previous && previous !== 'none' ? `${previous}, ${anchorName}` : anchorName;
          target.style.setProperty('anchor-name', names, priority);
          restoreAnchor = () => {
            if (target.style.getPropertyValue('anchor-name') === names) {
              if (previous) target.style.setProperty('anchor-name', previous, priority);
              else target.style.removeProperty('anchor-name');
            }
          };
        }
        showing = true;
        if (group) {
          warmGroup = group;
          warmUntil = Date.now() + HINT_TIMING.window;
        }
        setHint(readTimelineHint(target, raw, surface.closest('dialog') ?? document.body));
      };
      if (focused) return open();
      const neighbor = group === warmGroup && Date.now() <= warmUntil;
      timer = setTimeout(
        open,
        group ? (neighbor ? HINT_TIMING.neighbor : HINT_TIMING.first) : ITEM_DELAY
      );
    };
    const leave = (event: Event) => {
      if (activePressedToolbar && event.type === 'pointerout') return;
      const related =
        event instanceof PointerEvent || event instanceof FocusEvent ? event.relatedTarget : null;
      if (
        related instanceof Node &&
        (active?.contains(related) || tooltip.current?.contains(related))
      )
        return;
      if (event.type === 'focusout' && activeSuppressed && active?.matches(':hover')) return;
      if (showing && active) {
        const delay = commandGroup(active) ? HINT_TIMING.leave : ITEM_LEAVE_DELAY;
        leaveTimer.current = setTimeout(hide, delay);
      } else hide();
    };
    const leavePressedToolbar = (event: Event) => {
      if (activePressedToolbar && event.target === active) hide();
    };
    const suppressPressed = (target: HTMLElement) => {
      // A replacement icon inside a clicked action is not a new hover.
      suppressTarget(target, target, false);
      activePressedToolbar = true;
      watchHint.observe(target, { attributeFilter: ['title'] });
    };
    const dismissAction = () => {
      const target = active;
      warmGroup = null;
      hide();
      if (target && commandGroup(target) && isTargetHoveredOrFocused(target))
        suppressPressed(target);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !active) return;
      if (activeSuppressed) return dismissTransient(event);
      if (showing) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      dismissAction();
    };
    const activate = () => {
      if (active && !activeSuppressed && commandGroup(active)) dismissAction();
    };
    const beginGesture = (event: Event) => {
      gesturing = true;
      warmGroup = null;
      const isTouch = event instanceof PointerEvent && event.pointerType === 'touch';
      const target =
        !isTouch && event.target instanceof Element
          ? findHintTarget(event.target, surface, suppressedTitles)
          : null;
      const suppressed = target && surface.contains(target) ? getSuppressedScope(target) : null;
      if (suppressed && target) {
        if (target === active && activeSuppressed) return;
        hide();
        suppressTarget(target, suppressed.scope, suppressed.toolbar);
        return;
      }
      hide();
      if (target && commandGroup(target)) suppressPressed(target);
    };
    const endGesture = (event: Event) => {
      gesturing = false;
      if (event.type === 'blur') {
        warmGroup = null;
        return hide();
      }
      if (activeSuppressed && event.type === 'pointercancel' && !isTargetHoveredOrFocused(active)) {
        hide();
      }
    };
    const move = (event: Event) => {
      if (active && !tooltip.current && event instanceof MouseEvent)
        pointerX.current = event.clientX;
    };
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerover', show);
    surface.addEventListener('pointerout', leave);
    surface.addEventListener('pointerleave', leavePressedToolbar, true);
    surface.addEventListener('focusin', show);
    surface.addEventListener('focusout', leave);
    surface.addEventListener('pointerdown', beginGesture, true);
    window.addEventListener('pointerup', endGesture, true);
    window.addEventListener('pointercancel', endGesture, true);
    window.addEventListener('blur', endGesture);
    surface.addEventListener('click', activate, true);
    window.addEventListener('keydown', key, true);
    const scroll = (event: Event) => {
      if (event.target instanceof Node && tooltip.current?.contains(event.target)) return;
      dismissTransient(event);
    };
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', dismissTransient);
    return () => {
      hide();
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerover', show);
      surface.removeEventListener('pointerout', leave);
      surface.removeEventListener('pointerleave', leavePressedToolbar, true);
      surface.removeEventListener('focusin', show);
      surface.removeEventListener('focusout', leave);
      surface.removeEventListener('pointerdown', beginGesture, true);
      window.removeEventListener('pointerup', endGesture, true);
      window.removeEventListener('pointercancel', endGesture, true);
      window.removeEventListener('blur', endGesture);
      surface.removeEventListener('click', activate, true);
      window.removeEventListener('keydown', key, true);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', dismissTransient);
    };
  }, [id, anchorName]);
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
              data-command={hint.kind !== 'item' ? '' : undefined}
              style={{
                positionAnchor: manual ? undefined : anchorName,
                ...(manual
                  ? {
                      positionArea: 'none',
                      positionTryFallbacks: 'none',
                      justifySelf: 'auto',
                      margin: 0,
                    }
                  : {}),
                // A focused row can move under the settings button after a keyboard reorder.
                pointerEvents:
                  board || hint.target.closest('[data-ui="gallery.videoReview.trackHeader"]')
                    ? 'none'
                    : undefined,
              }}
              onPointerEnter={() => clearTimeout(leaveTimer.current)}
              onPointerLeave={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  hint.target.contains(event.relatedTarget)
                )
                  return;
                const delay = commandGroup(hint.target) ? HINT_TIMING.leave : ITEM_LEAVE_DELAY;
                leaveTimer.current = setTimeout(() => dismiss.current(), delay);
              }}
            >
              <div className="review-hint-heading">
                <span>{hint.text}</span>
                {content?.keys?.length ? <TimelineShortcutKeys keys={content.keys} /> : null}
              </div>
              {description || gesture ? (
                <div id={detailId} className="review-hint-description">
                  {description}
                  {gesture && (
                    <div>
                      <TimelineShortcutKeys keys={gesture.keys} /> {gesture.label}
                    </div>
                  )}
                </div>
              ) : null}
            </div>,
            hint.host
          )
        : null}
    </>
  );
}
