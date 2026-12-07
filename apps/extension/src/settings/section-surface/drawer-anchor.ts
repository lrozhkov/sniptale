import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

const SETTINGS_DRAWER_ANCHOR_SELECTOR = '[data-ui="settings.page.content"]';

interface SettingsDrawerAnchorRect {
  bottom: number;
  bottomLeftRadius: number;
  bottomRightRadius: number;
  height: number;
  left: number;
  right: number;
  top: number;
  topLeftRadius: number;
  topRightRadius: number;
  width: number;
}

function parseCssPx(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundCssPx(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatCssLength(value: CSSProperties['maxWidth']): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'number' ? `${value}px` : value;
}

function findSettingsDrawerAnchorElement(origin?: Element | null): HTMLElement | null {
  const doc = origin?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!doc) return null;
  const closest = origin?.closest<HTMLElement>(SETTINGS_DRAWER_ANCHOR_SELECTOR);
  if (closest) return closest;
  return doc.querySelector<HTMLElement>(SETTINGS_DRAWER_ANCHOR_SELECTOR);
}

function measureSettingsDrawerAnchor(element: HTMLElement | null): SettingsDrawerAnchorRect | null {
  if (!element || !element.isConnected) return null;
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  if (!win) return null;

  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  const style = win.getComputedStyle(element);
  const borderTop = parseCssPx(style.borderTopWidth || style.borderWidth);
  const borderRight = parseCssPx(style.borderRightWidth || style.borderWidth);
  const borderBottom = parseCssPx(style.borderBottomWidth || style.borderWidth);
  const borderLeft = parseCssPx(style.borderLeftWidth || style.borderWidth);

  const innerTop = rect.top + borderTop;
  const innerLeft = rect.left + borderLeft;
  const innerRightEdge = rect.right - borderRight;
  const innerBottomEdge = rect.bottom - borderBottom;

  const viewportWidth = doc.documentElement.clientWidth || win.innerWidth;
  const viewportHeight = doc.documentElement.clientHeight || win.innerHeight;
  if (viewportWidth <= 0 || viewportHeight <= 0) return null;

  const visibleTop = Math.max(0, innerTop);
  const visibleLeft = Math.max(0, innerLeft);
  const visibleRightEdge = Math.min(viewportWidth, innerRightEdge);
  const visibleBottomEdge = Math.min(viewportHeight, innerBottomEdge);

  const width = roundCssPx(visibleRightEdge - visibleLeft);
  const height = roundCssPx(visibleBottomEdge - visibleTop);
  if (width <= 0 || height <= 0) return null;

  const top = roundCssPx(visibleTop);
  const left = roundCssPx(visibleLeft);
  const right = roundCssPx(Math.max(0, viewportWidth - visibleRightEdge));
  const bottom = roundCssPx(Math.max(0, viewportHeight - visibleBottomEdge));

  const fallbackRadius = parseCssPx(style.borderRadius);
  const topLeftRadius = roundCssPx(
    Math.max(
      0,
      (parseCssPx(style.borderTopLeftRadius) || fallbackRadius) - Math.max(borderTop, borderLeft)
    )
  );
  const topRightRadius = roundCssPx(
    Math.max(
      0,
      (parseCssPx(style.borderTopRightRadius) || fallbackRadius) - Math.max(borderTop, borderRight)
    )
  );
  const bottomRightRadius = roundCssPx(
    Math.max(
      0,
      (parseCssPx(style.borderBottomRightRadius) || fallbackRadius) -
        Math.max(borderBottom, borderRight)
    )
  );
  const bottomLeftRadius = roundCssPx(
    Math.max(
      0,
      (parseCssPx(style.borderBottomLeftRadius) || fallbackRadius) -
        Math.max(borderBottom, borderLeft)
    )
  );

  return {
    top,
    right,
    bottom,
    left,
    width,
    height,
    topLeftRadius,
    topRightRadius,
    bottomRightRadius,
    bottomLeftRadius,
  };
}

function areAnchorRectsEqual(
  a: SettingsDrawerAnchorRect | null,
  b: SettingsDrawerAnchorRect | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.top === b.top &&
    a.right === b.right &&
    a.bottom === b.bottom &&
    a.left === b.left &&
    a.width === b.width &&
    a.height === b.height &&
    a.topLeftRadius === b.topLeftRadius &&
    a.topRightRadius === b.topRightRadius &&
    a.bottomRightRadius === b.bottomRightRadius &&
    a.bottomLeftRadius === b.bottomLeftRadius
  );
}

export function resolveSettingsDrawerMaxWidth(
  anchor: SettingsDrawerAnchorRect | null,
  maxWidth: CSSProperties['maxWidth']
): CSSProperties['maxWidth'] {
  if (!anchor) return maxWidth;
  const formatted = formatCssLength(maxWidth);
  return formatted ? `min(${formatted}, ${anchor.width}px)` : `${anchor.width}px`;
}

export function buildSettingsDrawerAnchorStyle(
  anchor: SettingsDrawerAnchorRect | null,
  maxWidth: CSSProperties['maxWidth']
): CSSProperties | undefined {
  if (!anchor) {
    const formatted = formatCssLength(maxWidth);
    if (!formatted || formatted === 'calc(100vw - 24px)') return undefined;
    return {
      '--sniptale-settings-drawer-max-width': formatted,
    } as CSSProperties;
  }

  const resolvedMaxWidth = resolveSettingsDrawerMaxWidth(anchor, maxWidth);
  const anchorRadius = [
    `${anchor.topLeftRadius}px`,
    `${anchor.topRightRadius}px`,
    `${anchor.bottomRightRadius}px`,
    `${anchor.bottomLeftRadius}px`,
  ].join(' ');
  return {
    '--sniptale-settings-drawer-top': `${anchor.top}px`,
    '--sniptale-settings-drawer-right': `${anchor.right}px`,
    '--sniptale-settings-drawer-bottom': `${anchor.bottom}px`,
    '--sniptale-settings-drawer-left': `${anchor.left}px`,
    '--sniptale-settings-drawer-height': `${anchor.height}px`,
    '--sniptale-settings-drawer-anchor-width': `${anchor.width}px`,
    '--sniptale-settings-drawer-max-width': resolvedMaxWidth,
    '--sniptale-settings-drawer-right-radius-top': `${anchor.topRightRadius}px`,
    '--sniptale-settings-drawer-right-radius-bottom': `${anchor.bottomRightRadius}px`,
    '--sniptale-settings-drawer-anchor-radius': anchorRadius,
  } as CSSProperties;
}

export function useSettingsDrawerAnchor(
  isOpen: boolean,
  originRef: RefObject<Element | null>
): SettingsDrawerAnchorRect | null {
  const [anchor, setAnchor] = useState<SettingsDrawerAnchorRect | null>(() =>
    isOpen ? measureSettingsDrawerAnchor(findSettingsDrawerAnchorElement()) : null
  );

  useLayoutEffect(() => {
    if (!isOpen) {
      setAnchor((current) => (current === null ? current : null));
      return;
    }

    const update = () => {
      const target = findSettingsDrawerAnchorElement(originRef.current);
      const next = measureSettingsDrawerAnchor(target);
      setAnchor((current) => (areAnchorRectsEqual(current, next) ? current : next));
    };

    update();

    const origin = originRef.current;
    const doc = origin?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    const win = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
    if (!doc || !win) return;

    const target = findSettingsDrawerAnchorElement(origin);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(update);
      if (target) {
        resizeObserver.observe(target);
        if (target.parentElement) {
          resizeObserver.observe(target.parentElement);
        }
      }
      if (doc.documentElement) {
        resizeObserver.observe(doc.documentElement);
      }
    }

    win.addEventListener('resize', update);
    win.addEventListener('scroll', update, { capture: true, passive: true });

    return () => {
      resizeObserver?.disconnect();
      win.removeEventListener('resize', update);
      win.removeEventListener('scroll', update, true);
    };
  }, [isOpen, originRef]);

  return anchor;
}
