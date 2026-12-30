import type { HintContent } from './hint-target';
import { mergeFloatingInteractionLayerStyle } from './placement';
import { readContentUiScaleCompensation } from './scale';
import { FLOATING_INTERACTION_ROOT_ATTRIBUTE } from './target';

const TOOLBAR = '[role="toolbar"], .sniptale-toolbar, [role="menu"]';
const INSET = 8;
const GAP = 6;
let descriptionId = 0;

function keyCaps(document: Document, keys: readonly string[], shadow: boolean) {
  const row = document.createElement('span');
  Object.assign(row.style, { display: 'inline-flex', gap: '3px', alignItems: 'center' });
  for (const key of keys) {
    if (row.childElementCount) {
      const separator = document.createElement('span');
      Object.assign(separator.style, { position: 'absolute', clipPath: 'inset(50%)' });
      separator.textContent = '+';
      row.append(separator);
    }
    const cap = document.createElement('kbd');
    cap.className = 'sniptale-shortcut-key';
    cap.textContent = key;
    if (shadow) {
      Object.assign(cap.style, {
        display: 'inline-flex',
        justifyContent: 'center',
        minWidth: '18px',
        padding: '0 4px',
        borderRadius: '4px',
        whiteSpace: 'nowrap',
      });
    }
    Object.assign(cap.style, {
      fontFamily: 'inherit',
      fontSize: '12px',
      fontWeight: '500',
      lineHeight: '16px',
      border: '1px solid color-mix(in srgb, currentColor 25%, transparent)',
      color: 'inherit',
      background: 'color-mix(in srgb, currentColor 9%, transparent)',
    });
    row.append(cap);
  }
  return row;
}

function render(element: HTMLElement, data: HintContent, id: string, shadow: boolean) {
  const document = element.ownerDocument;
  const header = document.createElement('div');
  Object.assign(header.style, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
  });
  const label = document.createElement('span');
  label.textContent = data.label;
  header.append(label);
  const keys = data.keys?.length ? keyCaps(document, data.keys, shadow) : null;
  if (keys) header.append(keys);
  element.replaceChildren(header);
  const detail = document.createElement('div');
  if (data.description || data.gesture) {
    detail.id = id;
    Object.assign(detail.style, {
      marginTop: '4px',
      fontSize: '12px',
      fontWeight: '400',
      lineHeight: '16px',
      opacity: '0.9',
    });
    if (data.description) detail.textContent = data.description;
    if (data.gesture) {
      const gesture = document.createElement('div');
      gesture.append(keyCaps(document, data.gesture.keys, shadow), ' ', data.gesture.label);
      detail.append(gesture);
    }
    element.append(detail);
  }
  return { detail, keys };
}

function setDescription(anchor: HTMLElement, id: string, show: boolean) {
  const ids = anchor.getAttribute('aria-describedby')?.split(/\s+/u).filter(Boolean) ?? [];
  if (ids.includes(id) === show) return;
  const next = show ? [...ids, id] : ids.filter((entry) => entry !== id);
  if (next.length) anchor.setAttribute('aria-describedby', next.join(' '));
  else anchor.removeAttribute('aria-describedby');
}

function outside(rect: DOMRect, bounds: DOMRect) {
  return (
    rect.right <= bounds.left ||
    rect.left >= bounds.right ||
    rect.bottom <= bounds.top ||
    rect.top >= bounds.bottom
  );
}

function isVisible(anchor: HTMLElement, rect: DOMRect, bounds: DOMRect) {
  if (anchor.closest('[hidden], dialog:not([open])')) return false;
  if (anchor.checkVisibility?.({ checkVisibilityCSS: true, checkOpacity: true }) === false)
    return false;
  if (!rect.width && !rect.height) return true;
  if (outside(rect, bounds)) return false;
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    // The modal's box is already part of bounds. Its background ancestors cannot clip the top layer.
    if (parent instanceof HTMLDialogElement && parent.matches(':modal')) break;
    const { overflowX, overflowY } = getComputedStyle(parent);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const clip = parent.getBoundingClientRect();
    if (clip.width && clip.height && outside(rect, clip)) return false;
  }
  return true;
}

function position(
  element: HTMLElement,
  anchor: DOMRect,
  toolbar: DOMRect,
  bounds: DOMRect,
  focus: DOMRect | null
) {
  const { width, height } = element.getBoundingClientRect();
  const minX = bounds.left + INSET;
  const maxX = bounds.right - INSET - width;
  const minY = bounds.top + INSET;
  const maxY = bounds.bottom - INSET - height;
  const x = Math.min(maxX, Math.max(minX, anchor.left + (anchor.width - width) / 2));
  const y = Math.min(maxY, Math.max(minY, anchor.top + (anchor.height - height) / 2));
  const vertical = [
    { left: x, top: Math.max(minY, toolbar.bottom + GAP) },
    { left: x, top: Math.min(maxY, toolbar.top - GAP - height) },
  ];
  const horizontal = [
    { left: Math.max(minX, toolbar.right + GAP), top: y },
    { left: Math.min(maxX, toolbar.left - GAP - width), top: y },
  ];
  if (toolbar.top - bounds.top > bounds.bottom - toolbar.bottom) vertical.reverse();
  if (toolbar.left - bounds.left > bounds.right - toolbar.right) horizontal.reverse();
  const choices =
    toolbar.width < toolbar.height ? [...horizontal, ...vertical] : [...vertical, ...horizontal];
  for (const { left, top } of choices) {
    if (left < minX || left > maxX || top < minY || top > maxY) continue;
    const candidate = new DOMRect(left, top, width, height);
    if (!outside(candidate, anchor) || (focus && !outside(candidate, focus))) continue;
    element.style.left = left + 'px';
    element.style.top = top + 'px';
    return true;
  }
  return false;
}

/** Present the current hint within its own DOM and active dialog. Never take focus. */
export function createHintSurface(root: Document | ShadowRoot, anchor: HTMLElement) {
  const document = anchor.ownerDocument;
  const shadow = root instanceof ShadowRoot;
  const element = document.createElement('div');
  const id = 'sniptale-hint-description-' + ++descriptionId;
  element.setAttribute('role', 'tooltip');
  element.setAttribute(FLOATING_INTERACTION_ROOT_ATTRIBUTE, 'true');
  if (typeof element.showPopover === 'function') element.popover = 'manual';
  // CSSOM works in extension and injected roots without a stylesheet on the host page.
  Object.assign(
    element.style,
    mergeFloatingInteractionLayerStyle({
      position: 'fixed',
      inset: 'auto',
      margin: '0',
      padding: '8px 10px',
      border: 'none',
      borderRadius: 'var(--sniptale-control-radius, 6px)',
      boxSizing: 'border-box',
      width: 'max-content',
      overflow: 'visible',
      fontFamily: 'var(--sniptale-font-interface, system-ui, sans-serif)',
      fontSize: '13px',
      lineHeight: '18px',
      fontWeight: '500',
      textAlign: 'start',
      whiteSpace: 'normal',
      overflowWrap: 'anywhere',
      color: 'var(--sniptale-color-surface-panel, Canvas)',
      backgroundColor: 'var(--sniptale-color-text-primary, CanvasText)',
      boxShadow: 'var(--sniptale-shadow-floating)',
      cursor: 'default',
      transformOrigin: 'top left',
    })
  );
  function hide() {
    setDescription(anchor, id, false);
    element.remove();
  }
  function show(content: HintContent) {
    const view = document.defaultView;
    if (!view) return hide();
    const dialog = anchor.closest('dialog[open]');
    const box = dialog?.getBoundingClientRect();
    const left = Math.max(box?.left ?? 0, 0);
    const top = Math.max(box?.top ?? 0, 0);
    const right = Math.min(box?.right ?? view.innerWidth, view.innerWidth);
    const bottom = Math.min(box?.bottom ?? view.innerHeight, view.innerHeight);
    const bounds = new DOMRect(left, top, right - left, bottom - top);
    const rect = anchor.getBoundingClientRect();
    if (!isVisible(anchor, rect, bounds)) return hide();
    const toolbar = anchor.closest(TOOLBAR)?.getBoundingClientRect() ?? rect;
    const active = root.activeElement;
    const focus =
      active && !active.contains(anchor) && active.matches(':focus-visible')
        ? active.getBoundingClientRect()
        : null;
    const theme = anchor.closest<HTMLElement>(
      '[data-theme], .sniptale-theme-light, .sniptale-theme-dark'
    );
    if (theme)
      element.dataset['theme'] =
        theme.dataset['theme'] ??
        (theme.classList.contains('sniptale-theme-dark') ? 'dark' : 'light');
    else delete element.dataset['theme'];
    const scale = shadow ? readContentUiScaleCompensation(anchor) : 1;
    element.style.transform = 'scale(' + scale + ')';
    element.style.maxWidth = Math.min(280, (bounds.width - INSET * 2) / scale) + 'px';
    const { detail, keys } = render(element, content, id, shadow);
    if (!element.isConnected) {
      const container = dialog ?? root.fullscreenElement ?? (shadow ? root : document.body);
      container.append(element);
      element.showPopover?.();
    }
    const fits = () =>
      element.scrollWidth <= element.clientWidth && position(element, rect, toolbar, bounds, focus);
    if (!fits()) {
      detail.remove();
      if (!fits()) {
        keys?.remove();
        if (!fits()) return hide();
      }
    }
    setDescription(anchor, id, detail.isConnected);
  }
  return { element, show, hide };
}
