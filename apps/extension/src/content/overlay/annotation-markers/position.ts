import { useLayoutEffect, useRef, useState } from 'react';
import type { BrowserDomAnnotationRecord } from '../../parser/page-preparation/annotations';
import { isContentOwnedElement, isContentOwnedEvent } from '../../platform/dom-host';
import { getAbsolutePosition } from '../../platform/frame';

export interface AnnotationMarkerProjection {
  record: BrowserDomAnnotationRecord;
  target: Element;
}

export interface AnnotationMarkerOffset {
  x: number;
  y: number;
}

interface AnnotationMarkerRect {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface AnnotationMarkerPosition {
  compactTooltip: boolean;
  markerLeft: number | null;
  markerRight: number | null;
  markerTop: number;
  tooltipBottom: number | null;
  tooltipLeft: number | null;
  tooltipMaxHeight: number;
  tooltipMaxWidth: number;
  tooltipRight: number | null;
  tooltipCorridor: 'above' | 'below' | 'none';
  tooltipTop: number | null;
}

const MARKER_HEIGHT = 24;
const MARKER_MIN_WIDTH = 24;
const MARKER_TARGET_GAP = 16;
const TOOLTIP_GAP = 8;
const VIEWPORT_EDGE_INSET = 4;
const MAX_IFRAME_DEPTH = 10;
const MAX_UNCHANGED_EXTERNAL_MOTION_FRAMES = 6;
const CLIP_OVERFLOW_VALUES = new Set(['hidden', 'clip', 'scroll', 'auto']);
const NON_LAYOUT_EXTERNAL_TRANSITION_PROPERTIES = new Set([
  'backdrop-filter',
  'background-color',
  'border-color',
  'box-shadow',
  'caret-color',
  'color',
  'fill',
  'filter',
  'opacity',
  'outline-color',
  'rotate',
  'scale',
  'stroke',
  'text-decoration-color',
  'text-shadow',
  'transform',
  'translate',
  'visibility',
]);

type MarkerAnchorPosition = Pick<
  AnnotationMarkerPosition,
  'markerLeft' | 'markerRight' | 'markerTop'
> & {
  anchorX: number;
  markerOnLeft: boolean;
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

export function clampMarkerOffsetForRect(
  clientRect: AnnotationMarkerRect,
  offset: AnnotationMarkerOffset,
  uiScale = 1
): AnnotationMarkerOffset {
  const scale = uiScale > 0 ? uiScale : 1;
  const rect = {
    x: clientRect.x / scale,
    y: clientRect.y / scale,
    width: clientRect.width / scale,
    height: clientRect.height / scale,
  };
  const logicalOffset = { x: offset.x / scale, y: offset.y / scale };
  const defaultX = rect.x + rect.width - 12;
  const defaultY = rect.y - 12;
  return {
    x:
      clamp(
        logicalOffset.x,
        rect.x - MARKER_TARGET_GAP - defaultX,
        rect.x + rect.width + MARKER_TARGET_GAP - defaultX
      ) * scale,
    y:
      clamp(
        logicalOffset.y,
        rect.y - MARKER_TARGET_GAP - defaultY,
        rect.y + rect.height + MARKER_TARGET_GAP - MARKER_HEIGHT - defaultY
      ) * scale,
  };
}

export function clampMarkerOffset(
  target: Element,
  offset: AnnotationMarkerOffset,
  uiScale = 1
): AnnotationMarkerOffset {
  return clampMarkerOffsetForRect(getAbsolutePosition(target), offset, uiScale);
}

function markerPositionsMatch(
  left: ReadonlyMap<number, AnnotationMarkerPosition>,
  right: ReadonlyMap<number, AnnotationMarkerPosition>
): boolean {
  if (left.size !== right.size) return false;
  for (const [annotationId, leftPosition] of left) {
    const rightPosition = right.get(annotationId);
    if (
      !rightPosition ||
      leftPosition.compactTooltip !== rightPosition.compactTooltip ||
      leftPosition.markerLeft !== rightPosition.markerLeft ||
      leftPosition.markerRight !== rightPosition.markerRight ||
      leftPosition.markerTop !== rightPosition.markerTop ||
      leftPosition.tooltipBottom !== rightPosition.tooltipBottom ||
      leftPosition.tooltipLeft !== rightPosition.tooltipLeft ||
      leftPosition.tooltipMaxHeight !== rightPosition.tooltipMaxHeight ||
      leftPosition.tooltipMaxWidth !== rightPosition.tooltipMaxWidth ||
      leftPosition.tooltipRight !== rightPosition.tooltipRight ||
      leftPosition.tooltipCorridor !== rightPosition.tooltipCorridor ||
      leftPosition.tooltipTop !== rightPosition.tooltipTop
    ) {
      return false;
    }
  }
  return true;
}

function isTargetVisibleInViewport(
  rect: AnnotationMarkerRect,
  offset: AnnotationMarkerOffset,
  viewportWidth: number,
  viewportHeight: number
): boolean {
  if (viewportWidth <= 0 || viewportHeight <= 0) return false;

  const targetIntersectsViewport =
    rect.x + rect.width >= 0 &&
    rect.x <= viewportWidth &&
    rect.y + rect.height >= 0 &&
    rect.y <= viewportHeight;
  if (targetIntersectsViewport) return true;

  const rawMarkerX = rect.x + rect.width - 12 + offset.x;
  const rawMarkerY = rect.y - 12 + offset.y;
  return (
    rawMarkerX + MARKER_MIN_WIDTH >= 0 &&
    rawMarkerX <= viewportWidth &&
    rawMarkerY + MARKER_HEIGHT >= 0 &&
    rawMarkerY <= viewportHeight
  );
}

function resolveMarkerAnchor(
  rect: AnnotationMarkerRect,
  offset: AnnotationMarkerOffset,
  viewportWidth: number,
  viewportHeight: number
): MarkerAnchorPosition {
  const anchorX = clamp(
    rect.x + rect.width - 12 + offset.x,
    VIEWPORT_EDGE_INSET,
    viewportWidth - VIEWPORT_EDGE_INSET
  );
  const markerTop = clamp(
    rect.y - 12 + offset.y,
    VIEWPORT_EDGE_INSET,
    viewportHeight - MARKER_HEIGHT - VIEWPORT_EDGE_INSET
  );
  const markerOnLeft = anchorX <= viewportWidth / 2;
  return {
    anchorX,
    markerLeft: markerOnLeft ? anchorX : null,
    markerOnLeft,
    markerRight: markerOnLeft ? null : Math.max(VIEWPORT_EDGE_INSET, viewportWidth - anchorX),
    markerTop,
  };
}

function resolveTooltipPosition(
  anchor: MarkerAnchorPosition,
  viewportWidth: number,
  viewportHeight: number
): Omit<AnnotationMarkerPosition, 'markerLeft' | 'markerRight' | 'markerTop'> {
  const horizontalSpace = Math.max(
    0,
    anchor.markerOnLeft
      ? viewportWidth - VIEWPORT_EDGE_INSET - anchor.anchorX
      : anchor.anchorX - VIEWPORT_EDGE_INSET
  );
  let tooltipLeft = anchor.markerOnLeft ? anchor.anchorX : null;
  let tooltipRight = anchor.markerOnLeft
    ? null
    : Math.max(VIEWPORT_EDGE_INSET, viewportWidth - anchor.anchorX);
  let tooltipMaxWidth = Math.floor(Math.min(300, horizontalSpace));
  let compactTooltip = false;
  if (tooltipMaxWidth < 22) {
    compactTooltip = true;
    tooltipLeft = VIEWPORT_EDGE_INSET;
    tooltipRight = null;
    tooltipMaxWidth = Math.floor(Math.max(0, viewportWidth - VIEWPORT_EDGE_INSET * 2));
  }

  const availableAbove = Math.max(0, anchor.markerTop - (VIEWPORT_EDGE_INSET + TOOLTIP_GAP));
  const belowTop = anchor.markerTop + MARKER_HEIGHT + TOOLTIP_GAP;
  const availableBelow = Math.max(0, viewportHeight - VIEWPORT_EDGE_INSET - belowTop);
  const placeBelow = availableBelow >= 190 || availableBelow >= availableAbove;
  const verticalSpace = placeBelow ? availableBelow : availableAbove;
  let tooltipTop: number | null = placeBelow ? belowTop : null;
  let tooltipBottom: number | null = placeBelow
    ? null
    : Math.max(VIEWPORT_EDGE_INSET, viewportHeight - anchor.markerTop + TOOLTIP_GAP);
  let tooltipMaxHeight = Math.floor(verticalSpace);
  let tooltipCorridor: AnnotationMarkerPosition['tooltipCorridor'] = placeBelow ? 'below' : 'above';
  if (tooltipMaxHeight < 18) {
    compactTooltip = true;
    tooltipCorridor = 'none';
    tooltipTop = VIEWPORT_EDGE_INSET;
    tooltipBottom = null;
    tooltipMaxHeight = Math.floor(Math.max(0, viewportHeight - VIEWPORT_EDGE_INSET * 2));
  }

  return {
    compactTooltip,
    tooltipBottom,
    tooltipLeft,
    tooltipMaxHeight,
    tooltipMaxWidth,
    tooltipRight,
    tooltipCorridor,
    tooltipTop,
  };
}

type DomRealmWindow = Window & {
  Element?: typeof Element;
  Node?: typeof Node;
  ShadowRoot?: typeof ShadowRoot;
};

function isNodeLike(value: unknown): value is Node {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Node) return true;
  const candidate = value as {
    contains?: unknown;
    defaultView?: DomRealmWindow | null;
    nodeType?: unknown;
    ownerDocument?: Document | null;
  };
  if (typeof candidate.nodeType !== 'number') return false;
  const view = (candidate.ownerDocument?.defaultView ??
    candidate.defaultView ??
    null) as DomRealmWindow | null;
  const realmNode = view?.Node;
  if (typeof realmNode === 'function') {
    return value instanceof realmNode;
  }
  return typeof candidate.contains === 'function';
}

function isElementLike(value: unknown): value is Element {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Element) return true;
  const candidate = value as {
    getBoundingClientRect?: unknown;
    nodeType?: unknown;
    ownerDocument?: Document | null;
  };
  if (candidate.nodeType !== 1) return false;
  const view = (candidate.ownerDocument?.defaultView ?? null) as DomRealmWindow | null;
  const realmElement = view?.Element;
  if (typeof realmElement === 'function') {
    return value instanceof realmElement;
  }
  return typeof candidate.getBoundingClientRect === 'function';
}

function isShadowRootLike(value: unknown): value is ShadowRoot {
  if (!value || typeof value !== 'object') return false;
  if (typeof ShadowRoot === 'function' && value instanceof ShadowRoot) return true;
  const candidate = value as {
    host?: unknown;
    nodeType?: unknown;
    ownerDocument?: Document | null;
  };
  if (candidate.nodeType !== 11 || !isElementLike(candidate.host)) return false;
  const view = (candidate.ownerDocument?.defaultView ?? null) as DomRealmWindow | null;
  const realmShadowRoot = view?.ShadowRoot;
  if (typeof realmShadowRoot === 'function') {
    return value instanceof realmShadowRoot;
  }
  return true;
}

function getParentInComposedTree(
  element: Element,
  onShadowRoot?: (shadowRoot: ShadowRoot) => void
): Element | null {
  const assignedSlot = element.assignedSlot;
  if (assignedSlot && isElementLike(assignedSlot)) {
    return assignedSlot;
  }
  const parentElement = element.parentElement;
  if (parentElement && isElementLike(parentElement)) {
    return parentElement;
  }
  const parentNode = element.parentNode;
  if (isShadowRootLike(parentNode)) {
    onShadowRoot?.(parentNode);
    return isElementLike(parentNode.host) ? parentNode.host : null;
  }
  return null;
}

function getComputedStyleSafe(element: Element): CSSStyleDeclaration | null {
  try {
    const view = element.ownerDocument?.defaultView ?? window;
    return typeof view?.getComputedStyle === 'function' ? view.getComputedStyle(element) : null;
  } catch {
    return null;
  }
}

function hasVisibleClippedBox(
  box: { bottom: number; left: number; right: number; top: number },
  sourceWidth: number,
  sourceHeight: number
): boolean {
  const hasHorizontal = sourceWidth > 0 ? box.right > box.left : box.right >= box.left;
  const hasVertical = sourceHeight > 0 ? box.bottom > box.top : box.bottom >= box.top;
  return hasHorizontal && hasVertical;
}

type ContainingBlockSearchMode = 'normal' | 'absolute' | 'fixed';

function parseOverflowShorthand(overflow: string): [string, string] {
  const tokens = overflow.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return ['', ''];
  if (tokens.length === 1) return [tokens[0]!, tokens[0]!];
  return [tokens[0]!, tokens[1]!];
}

function getOverflowClipAxes(style: CSSStyleDeclaration): { clipsX: boolean; clipsY: boolean } {
  const [fallbackX, fallbackY] = parseOverflowShorthand(style.overflow ?? '');
  const rawX = style.overflowX?.trim().toLowerCase() ?? '';
  const rawY = style.overflowY?.trim().toLowerCase() ?? '';
  const effectiveX = rawX && rawX !== 'visible' ? rawX : fallbackX || rawX;
  const effectiveY = rawY && rawY !== 'visible' ? rawY : fallbackY || rawY;
  return {
    clipsX: CLIP_OVERFLOW_VALUES.has(effectiveX),
    clipsY: CLIP_OVERFLOW_VALUES.has(effectiveY),
  };
}

function getContainingBlockSearchMode(style: CSSStyleDeclaration): ContainingBlockSearchMode {
  const position = style.position?.trim().toLowerCase() ?? '';
  if (position === 'fixed') return 'fixed';
  if (position === 'absolute') return 'absolute';
  return 'normal';
}

function hasNonNoneCssValue(value: string | undefined | null): boolean {
  const normalized = value?.trim().toLowerCase();
  return Boolean(normalized && normalized !== 'none');
}

function establishesContainingBlockForFixed(style: CSSStyleDeclaration): boolean {
  if (
    hasNonNoneCssValue(style.transform) ||
    hasNonNoneCssValue(style.perspective) ||
    hasNonNoneCssValue(style.filter) ||
    hasNonNoneCssValue((style as CSSStyleDeclaration & { backdropFilter?: string }).backdropFilter)
  ) {
    return true;
  }
  const contain = style.contain?.trim().toLowerCase() ?? '';
  if (
    contain &&
    contain
      .split(/\s+/)
      .some(
        (token) =>
          token === 'paint' || token === 'layout' || token === 'strict' || token === 'content'
      )
  ) {
    return true;
  }
  const willChange = style.willChange?.trim().toLowerCase() ?? '';
  if (
    willChange &&
    willChange
      .split(/[,\s]+/)
      .some(
        (token) =>
          token === 'transform' ||
          token === 'perspective' ||
          token === 'filter' ||
          token === 'backdrop-filter'
      )
  ) {
    return true;
  }
  return false;
}

function establishesContainingBlockForAbsolute(style: CSSStyleDeclaration): boolean {
  const position = style.position?.trim().toLowerCase() ?? '';
  if (position && position !== 'static') return true;
  return establishesContainingBlockForFixed(style);
}

function clipBoxByAncestorsInDocument(
  startElement: Element,
  box: { bottom: number; left: number; right: number; top: number },
  sourceWidth: number,
  sourceHeight: number
): { clipped: boolean; visible: boolean } {
  const startStyle = getComputedStyleSafe(startElement);
  if (!startStyle) return { clipped: false, visible: true };

  let searchMode = getContainingBlockSearchMode(startStyle);
  const ownerDoc = startElement.ownerDocument;
  let clipped = false;
  let current = getParentInComposedTree(startElement);
  while (current) {
    if (current === ownerDoc?.documentElement || current === ownerDoc?.body) break;
    const style = getComputedStyleSafe(current);
    if (!style) return { clipped, visible: true };
    if (style.display?.trim().toLowerCase() === 'contents') {
      current = getParentInComposedTree(current);
      continue;
    }

    const isContainingBlock =
      searchMode === 'normal' ||
      (searchMode === 'absolute'
        ? establishesContainingBlockForAbsolute(style)
        : establishesContainingBlockForFixed(style));

    if (isContainingBlock) {
      const { clipsX, clipsY } = getOverflowClipAxes(style);
      if (clipsX || clipsY) {
        clipped = true;
        const ancestorRect = current.getBoundingClientRect();
        if (clipsX) {
          box.left = Math.max(box.left, ancestorRect.left);
          box.right = Math.min(box.right, ancestorRect.right);
        }
        if (clipsY) {
          box.top = Math.max(box.top, ancestorRect.top);
          box.bottom = Math.min(box.bottom, ancestorRect.bottom);
        }
        if (!hasVisibleClippedBox(box, sourceWidth, sourceHeight)) {
          return { clipped: true, visible: false };
        }
      }
      searchMode = getContainingBlockSearchMode(style);
    }

    current = getParentInComposedTree(current);
  }
  return { clipped, visible: true };
}

function measureVisibleTargetGeometry(target: Element): {
  clipped: boolean;
  clientRect: AnnotationMarkerRect;
  visibleBox: { bottom: number; left: number; right: number; top: number };
} | null {
  const rect = target.getBoundingClientRect();
  let x = rect.left;
  let y = rect.top;
  let width = rect.width;
  let height = rect.height;
  if (![height, width, x, y].every(Number.isFinite)) return null;

  const visibleBox = {
    bottom: y + height,
    left: x,
    right: x + width,
    top: y,
  };
  const initialClip = clipBoxByAncestorsInDocument(target, visibleBox, width, height);
  if (!initialClip.visible) return null;
  let clipped = initialClip.clipped;

  let currentDoc: Document | null = target.ownerDocument;
  let attempts = 0;
  while (currentDoc && currentDoc !== document && attempts < MAX_IFRAME_DEPTH) {
    attempts += 1;
    let iframe: HTMLIFrameElement | null = null;
    try {
      iframe = (currentDoc.defaultView?.frameElement as HTMLIFrameElement | null) ?? null;
    } catch {
      return null;
    }
    if (!iframe) break;

    const iframeRect = iframe.getBoundingClientRect();
    if (
      ![iframeRect.height, iframeRect.width, iframeRect.left, iframeRect.top].every(Number.isFinite)
    ) {
      return null;
    }
    const scaleX = iframe.offsetWidth > 0 ? iframeRect.width / iframe.offsetWidth : 1;
    const scaleY = iframe.offsetHeight > 0 ? iframeRect.height / iframe.offsetHeight : 1;

    x = iframeRect.left + (iframe.clientLeft + x) * scaleX;
    y = iframeRect.top + (iframe.clientTop + y) * scaleY;
    width *= scaleX;
    height *= scaleY;

    visibleBox.left = iframeRect.left + (iframe.clientLeft + visibleBox.left) * scaleX;
    visibleBox.right = iframeRect.left + (iframe.clientLeft + visibleBox.right) * scaleX;
    visibleBox.top = iframeRect.top + (iframe.clientTop + visibleBox.top) * scaleY;
    visibleBox.bottom = iframeRect.top + (iframe.clientTop + visibleBox.bottom) * scaleY;

    const frameLeft = iframeRect.left + iframe.clientLeft * scaleX;
    const frameTop = iframeRect.top + iframe.clientTop * scaleY;
    visibleBox.left = Math.max(visibleBox.left, frameLeft);
    visibleBox.right = Math.min(visibleBox.right, iframeRect.right);
    visibleBox.top = Math.max(visibleBox.top, frameTop);
    visibleBox.bottom = Math.min(visibleBox.bottom, iframeRect.bottom);
    clipped = true;
    if (!hasVisibleClippedBox(visibleBox, width, height)) {
      return null;
    }

    const frameClip = clipBoxByAncestorsInDocument(iframe, visibleBox, width, height);
    if (!frameClip.visible) return null;
    clipped = clipped || frameClip.clipped;

    currentDoc = iframe.ownerDocument;
  }

  return {
    clipped,
    clientRect: { height, width, x, y },
    visibleBox,
  };
}

function resolveMarkerPosition(
  target: Element,
  offset: AnnotationMarkerOffset = { x: 0, y: 0 },
  uiScale = 1
): AnnotationMarkerPosition | null {
  try {
    if (!target.isConnected || target.getClientRects().length === 0) return null;
    const geometry = measureVisibleTargetGeometry(target);
    if (!geometry) return null;

    const { clipped, clientRect, visibleBox } = geometry;
    const scale = uiScale > 0 ? uiScale : 1;
    const rect: AnnotationMarkerRect = {
      x: clientRect.x / scale,
      y: clientRect.y / scale,
      width: clientRect.width / scale,
      height: clientRect.height / scale,
    };
    const boundedClientOffset = clampMarkerOffsetForRect(clientRect, offset, scale);
    const boundedOffset = {
      x: boundedClientOffset.x / scale,
      y: boundedClientOffset.y / scale,
    };
    const viewportWidth = Math.max(0, window.innerWidth / scale);
    const viewportHeight = Math.max(0, window.innerHeight / scale);
    if (
      clipped &&
      (visibleBox.right < 0 ||
        visibleBox.left > window.innerWidth ||
        visibleBox.bottom < 0 ||
        visibleBox.top > window.innerHeight)
    ) {
      return null;
    }
    if (!isTargetVisibleInViewport(rect, boundedOffset, viewportWidth, viewportHeight)) {
      return null;
    }

    const anchor = resolveMarkerAnchor(rect, boundedOffset, viewportWidth, viewportHeight);
    const tooltip = resolveTooltipPosition(anchor, viewportWidth, viewportHeight);

    return {
      markerLeft: anchor.markerLeft === null ? null : anchor.markerLeft * scale,
      markerRight: anchor.markerRight === null ? null : anchor.markerRight * scale,
      markerTop: anchor.markerTop * scale,
      ...tooltip,
      tooltipBottom: tooltip.tooltipBottom === null ? null : tooltip.tooltipBottom * scale,
      tooltipLeft: tooltip.tooltipLeft === null ? null : tooltip.tooltipLeft * scale,
      tooltipRight: tooltip.tooltipRight === null ? null : tooltip.tooltipRight * scale,
      tooltipTop: tooltip.tooltipTop === null ? null : tooltip.tooltipTop * scale,
    };
  } catch {
    return null;
  }
}

function isOwnOverlayNode(node: Node | null, ownContainer: Element | null): boolean {
  if (!node) return false;
  if (isContentOwnedElement(node)) return true;
  if (
    isShadowRootLike(node) &&
    (isContentOwnedElement(node.host) ||
      Boolean(ownContainer && (ownContainer === node.host || ownContainer.contains(node.host))))
  ) {
    return true;
  }
  if (ownContainer && (node === ownContainer || ownContainer.contains(node))) return true;
  return false;
}

function isOwnOverlayEvent(event: Event, ownContainer: Element | null): boolean {
  if (isContentOwnedEvent(event)) return true;
  const target = event.target;
  if (isNodeLike(target) && isOwnOverlayNode(target, ownContainer)) return true;
  if (typeof event.composedPath === 'function') {
    for (const entry of event.composedPath()) {
      if (isNodeLike(entry) && isOwnOverlayNode(entry, ownContainer)) return true;
    }
  }
  return false;
}

function isRelevantMutation(mutation: MutationRecord, ownContainer: Element | null): boolean {
  if (isOwnOverlayNode(mutation.target, ownContainer)) return false;
  if (mutation.type === 'childList') {
    const mutatedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
    if (
      mutatedNodes.length > 0 &&
      mutatedNodes.every((node) => isOwnOverlayNode(node, ownContainer))
    ) {
      return false;
    }
  }
  return true;
}

function getMotionTarget(event: Event): Element | null {
  const composedTarget =
    typeof event.composedPath === 'function' ? event.composedPath()[0] : undefined;
  const candidate = composedTarget ?? event.target;
  return isElementLike(candidate) ? candidate : null;
}

function isNonLayoutExternalMotion(event: Event): boolean {
  if (!event.type.startsWith('transition')) return false;
  if ('propertyName' in event && typeof event.propertyName === 'string') {
    return NON_LAYOUT_EXTERNAL_TRANSITION_PROPERTIES.has(event.propertyName);
  }
  return false;
}

function hasRunningWebAnimation(element: Element): boolean {
  if (!element.isConnected || typeof element.getAnimations !== 'function') return false;
  try {
    return element.getAnimations().some((animation) => animation.playState === 'running');
  } catch {
    return false;
  }
}

function collectObservedContext(
  projections: AnnotationMarkerProjection[],
  ownContainer: Element | null
): {
  documents: Set<Document>;
  resizeTargets: Set<Element>;
  shadowRoots: Set<ShadowRoot>;
} {
  const documents = new Set<Document>([document]);
  const resizeTargets = new Set<Element>();
  const shadowRoots = new Set<ShadowRoot>();

  const addElementAndAncestors = (startElement: Element | null) => {
    let current = startElement;
    while (current) {
      if (isOwnOverlayNode(current, ownContainer)) break;
      if (resizeTargets.has(current)) break;
      resizeTargets.add(current);
      current = getParentInComposedTree(current, (shadowRoot) => {
        if (!isOwnOverlayNode(shadowRoot, ownContainer)) {
          shadowRoots.add(shadowRoot);
        }
      });
    }
  };

  for (const { target } of projections) {
    addElementAndAncestors(target);

    let currentDoc: Document | null = target.ownerDocument;
    let depth = 0;
    while (currentDoc && depth < MAX_IFRAME_DEPTH) {
      depth += 1;
      documents.add(currentDoc);
      if (currentDoc === document) break;

      let frameElement: Element | null = null;
      try {
        frameElement = currentDoc.defaultView?.frameElement ?? null;
      } catch {
        break;
      }
      if (!frameElement) break;
      addElementAndAncestors(frameElement);
      currentDoc = frameElement.ownerDocument;
    }
  }

  return { documents, resizeTargets, shadowRoots };
}

export function useMarkerPositions(
  projections: AnnotationMarkerProjection[],
  offsets: ReadonlyMap<number, AnnotationMarkerOffset>,
  uiScale = 1,
  ownContainerRef?: { readonly current: Element | null }
): ReadonlyMap<number, AnnotationMarkerPosition> {
  const [positions, setPositions] = useState<ReadonlyMap<number, AnnotationMarkerPosition>>(
    () => new Map()
  );
  const offsetsRef = useRef(offsets);
  const uiScaleRef = useRef(uiScale);
  const samplePositionsRef = useRef<(() => void) | null>(null);
  const lastSampledOffsetsRef = useRef<ReadonlyMap<number, AnnotationMarkerOffset> | null>(null);
  const lastSampledUiScaleRef = useRef<number | null>(null);
  offsetsRef.current = offsets;
  uiScaleRef.current = uiScale;

  useLayoutEffect(() => {
    if (projections.length === 0) {
      samplePositionsRef.current = null;
      lastSampledOffsetsRef.current = null;
      lastSampledUiScaleRef.current = null;
      setPositions((current) => (current.size === 0 ? current : new Map()));
      return;
    }

    let disposed = false;
    let scheduledFrame = 0;
    let lastPositions: ReadonlyMap<number, AnnotationMarkerPosition> | null = null;
    const directMotions = new Map<string, Element>();
    const externalMotions = new Map<string, Element>();
    const motionElementIds = new WeakMap<Element, number>();
    let nextMotionElementId = 1;
    let consecutiveUnchangedExternalFrames = 0;
    const cleanups: Array<() => void> = [];
    const documentCleanups = new Map<Document, () => void>();
    const windowCleanups = new Map<Window, () => void>();
    const shadowRootCleanups = new Map<ShadowRoot, () => void>();
    const observedResizeTargets = new Set<Element>();
    let resizeObserver: ResizeObserver | null = null;

    const getOwnContainer = () => ownContainerRef?.current ?? null;

    function hasAnyRunningDirectWebAnimation(): boolean {
      for (const element of observedResizeTargets) {
        if (hasRunningWebAnimation(element)) return true;
      }
      return false;
    }

    function samplePositions(): boolean {
      const nextPositions = new Map<number, AnnotationMarkerPosition>();
      const currentOffsets = offsetsRef.current;
      const currentUiScale = uiScaleRef.current;
      lastSampledOffsetsRef.current = currentOffsets;
      lastSampledUiScaleRef.current = currentUiScale;
      projections.forEach(({ record, target }) => {
        const position = resolveMarkerPosition(
          target,
          currentOffsets.get(record.annotationId),
          currentUiScale
        );
        if (position) nextPositions.set(record.annotationId, position);
      });
      const previousPositions = lastPositions;
      const changed =
        previousPositions === null || !markerPositionsMatch(previousPositions, nextPositions);
      if (changed) {
        lastPositions = nextPositions;
        setPositions((current) =>
          markerPositionsMatch(current, nextPositions) ? current : nextPositions
        );
      }
      return previousPositions !== null && changed;
    }

    samplePositionsRef.current = () => {
      samplePositions();
    };

    function scheduleFrame() {
      if (disposed || scheduledFrame !== 0) return;
      scheduledFrame = window.requestAnimationFrame(runFrame);
    }

    function runFrame() {
      scheduledFrame = 0;
      if (disposed) return;

      const changed = samplePositions();

      for (const [key, element] of directMotions) {
        if (!element.isConnected) directMotions.delete(key);
      }
      for (const [key, element] of externalMotions) {
        if (!element.isConnected) externalMotions.delete(key);
      }

      const hasDirectMotion = directMotions.size > 0 || hasAnyRunningDirectWebAnimation();

      if (externalMotions.size > 0) {
        if (changed) {
          consecutiveUnchangedExternalFrames = 0;
        } else {
          consecutiveUnchangedExternalFrames += 1;
          if (consecutiveUnchangedExternalFrames >= MAX_UNCHANGED_EXTERNAL_MOTION_FRAMES) {
            externalMotions.clear();
            consecutiveUnchangedExternalFrames = 0;
          }
        }
      } else {
        consecutiveUnchangedExternalFrames = 0;
      }

      if (hasDirectMotion || externalMotions.size > 0) {
        scheduleFrame();
      }
    }

    function getMotionKey(event: Event, target: Element): string {
      let elementId = motionElementIds.get(target);
      if (elementId === undefined) {
        elementId = nextMotionElementId;
        nextMotionElementId += 1;
        motionElementIds.set(target, elementId);
      }
      const isTransition = event.type.startsWith('transition');
      const isAnimation = event.type.startsWith('animation');
      const descriptor = isTransition
        ? `t:${'propertyName' in event && typeof event.propertyName === 'string' ? event.propertyName : ''}`
        : isAnimation
          ? `a:${'animationName' in event && typeof event.animationName === 'string' ? event.animationName : ''}`
          : 'm';
      return `${elementId}:${descriptor}`;
    }

    const handleDomEvent = (event: Event) => {
      if (isOwnOverlayEvent(event, getOwnContainer())) return;
      scheduleFrame();
    };

    const handleMotionStart = (event: Event) => {
      if (isOwnOverlayEvent(event, getOwnContainer())) return;
      const target = getMotionTarget(event);
      if (target) {
        const key = getMotionKey(event, target);
        if (observedResizeTargets.has(target)) {
          directMotions.set(key, target);
          scheduleFrame();
        } else if (!isNonLayoutExternalMotion(event)) {
          externalMotions.set(key, target);
          consecutiveUnchangedExternalFrames = 0;
          scheduleFrame();
        }
        return;
      }
      scheduleFrame();
    };

    const handleMotionEnd = (event: Event) => {
      if (isOwnOverlayEvent(event, getOwnContainer())) return;
      const target = getMotionTarget(event);
      if (target) {
        const key = getMotionKey(event, target);
        const removedDirect = directMotions.delete(key);
        const removedExternal = externalMotions.delete(key);
        if (removedExternal) consecutiveUnchangedExternalFrames = 0;
        if (!removedDirect && !removedExternal && isNonLayoutExternalMotion(event)) {
          return;
        }
      }
      scheduleFrame();
    };

    const capturePassive: AddEventListenerOptions = { capture: true, passive: true };
    const passive: AddEventListenerOptions = { passive: true };

    const attachRootListeners = (root: Document | ShadowRoot): (() => void) => {
      try {
        root.addEventListener('scroll', handleDomEvent, capturePassive);
        root.addEventListener('load', handleDomEvent, capturePassive);
        root.addEventListener('transitionrun', handleDomEvent, capturePassive);
        root.addEventListener('transitionstart', handleMotionStart, capturePassive);
        root.addEventListener('transitionend', handleMotionEnd, capturePassive);
        root.addEventListener('transitioncancel', handleMotionEnd, capturePassive);
        root.addEventListener('animationstart', handleMotionStart, capturePassive);
        root.addEventListener('animationiteration', handleDomEvent, capturePassive);
        root.addEventListener('animationend', handleMotionEnd, capturePassive);
        root.addEventListener('animationcancel', handleMotionEnd, capturePassive);
        return () => {
          try {
            root.removeEventListener('scroll', handleDomEvent, capturePassive);
            root.removeEventListener('load', handleDomEvent, capturePassive);
            root.removeEventListener('transitionrun', handleDomEvent, capturePassive);
            root.removeEventListener('transitionstart', handleMotionStart, capturePassive);
            root.removeEventListener('transitionend', handleMotionEnd, capturePassive);
            root.removeEventListener('transitioncancel', handleMotionEnd, capturePassive);
            root.removeEventListener('animationstart', handleMotionStart, capturePassive);
            root.removeEventListener('animationiteration', handleDomEvent, capturePassive);
            root.removeEventListener('animationend', handleMotionEnd, capturePassive);
            root.removeEventListener('animationcancel', handleMotionEnd, capturePassive);
          } catch {
            // Same-origin iframe can navigate cross-origin before cleanup.
          }
        };
      } catch {
        // Ignore inaccessible roots.
        return () => undefined;
      }
    };

    const attachMutationObserver = (mutationRoot: Node | null): (() => void) => {
      if (!mutationRoot || typeof MutationObserver !== 'function') return () => undefined;
      if (isOwnOverlayNode(mutationRoot, getOwnContainer())) return () => undefined;
      try {
        const mutationObserver = new MutationObserver((mutations) => {
          if (disposed) return;
          const ownContainer = getOwnContainer();
          let hasRelevant = false;
          let mayChangeAncestry = false;
          for (const mutation of mutations) {
            if (!isRelevantMutation(mutation, ownContainer)) continue;
            hasRelevant = true;
            if (
              mutation.type === 'childList' ||
              (mutation.type === 'attributes' && mutation.attributeName === 'slot')
            ) {
              mayChangeAncestry = true;
            }
          }
          if (!hasRelevant) return;
          if (mayChangeAncestry) {
            syncObservedContext();
          }
          scheduleFrame();
        });
        mutationObserver.observe(mutationRoot, {
          attributes: true,
          characterData: true,
          childList: true,
          subtree: true,
        });
        return () => mutationObserver.disconnect();
      } catch {
        // Ignore inaccessible mutation roots.
        return () => undefined;
      }
    };

    const attachDocument = (doc: Document): (() => void) => {
      const docCleanups: Array<() => void> = [];
      docCleanups.push(attachRootListeners(doc));

      const fontSet = doc.fonts as (FontFaceSet & EventTarget) | undefined;
      if (fontSet && typeof fontSet.addEventListener === 'function') {
        try {
          fontSet.addEventListener('loadingdone', scheduleFrame);
          docCleanups.push(() => {
            try {
              fontSet.removeEventListener('loadingdone', scheduleFrame);
            } catch {
              // Ignore invalidated iframe font sets.
            }
          });
        } catch {
          // Ignore unsupported font set listeners.
        }
      }

      docCleanups.push(attachMutationObserver(doc.documentElement ?? doc.body));
      return () => {
        docCleanups.forEach((cleanup) => cleanup());
      };
    };

    const attachWindow = (docWindow: Window): (() => void) => {
      const winCleanups: Array<() => void> = [];
      try {
        docWindow.addEventListener('resize', scheduleFrame, passive);
        docWindow.addEventListener('scroll', scheduleFrame, passive);
        docWindow.addEventListener('load', scheduleFrame, passive);
        winCleanups.push(() => {
          try {
            docWindow.removeEventListener('resize', scheduleFrame, passive);
            docWindow.removeEventListener('scroll', scheduleFrame, passive);
            docWindow.removeEventListener('load', scheduleFrame, passive);
          } catch {
            // Ignore invalidated iframe windows.
          }
        });

        const visualViewport = docWindow.visualViewport;
        if (visualViewport) {
          visualViewport.addEventListener('resize', scheduleFrame, passive);
          visualViewport.addEventListener('scroll', scheduleFrame, passive);
          winCleanups.push(() => {
            try {
              visualViewport.removeEventListener('resize', scheduleFrame, passive);
              visualViewport.removeEventListener('scroll', scheduleFrame, passive);
            } catch {
              // Ignore invalidated iframe visual viewports.
            }
          });
        }
      } catch {
        // Ignore inaccessible iframe windows.
      }
      return () => {
        winCleanups.forEach((cleanup) => cleanup());
      };
    };

    const attachShadowRoot = (shadowRoot: ShadowRoot): (() => void) => {
      const srCleanups: Array<() => void> = [];
      srCleanups.push(attachRootListeners(shadowRoot));
      srCleanups.push(attachMutationObserver(shadowRoot));
      return () => {
        srCleanups.forEach((cleanup) => cleanup());
      };
    };

    function syncObservedContext(): void {
      if (disposed) return;
      const { documents, resizeTargets, shadowRoots } = collectObservedContext(
        projections,
        getOwnContainer()
      );

      const nextWindows = new Set<Window>();
      for (const doc of documents) {
        try {
          const docWindow = doc.defaultView;
          if (docWindow) nextWindows.add(docWindow);
        } catch {
          // Ignore inaccessible iframe windows.
        }
      }

      for (const [doc, cleanup] of documentCleanups) {
        if (!documents.has(doc)) {
          documentCleanups.delete(doc);
          cleanup();
        }
      }
      for (const doc of documents) {
        if (!documentCleanups.has(doc)) {
          documentCleanups.set(doc, attachDocument(doc));
        }
      }

      for (const [win, cleanup] of windowCleanups) {
        if (!nextWindows.has(win)) {
          windowCleanups.delete(win);
          cleanup();
        }
      }
      for (const win of nextWindows) {
        if (!windowCleanups.has(win)) {
          windowCleanups.set(win, attachWindow(win));
        }
      }

      for (const [shadowRoot, cleanup] of shadowRootCleanups) {
        if (!shadowRoots.has(shadowRoot)) {
          shadowRootCleanups.delete(shadowRoot);
          cleanup();
        }
      }
      for (const shadowRoot of shadowRoots) {
        if (!shadowRootCleanups.has(shadowRoot)) {
          shadowRootCleanups.set(shadowRoot, attachShadowRoot(shadowRoot));
        }
      }

      if (typeof ResizeObserver === 'function') {
        if (!resizeObserver && resizeTargets.size > 0) {
          resizeObserver = new ResizeObserver((entries) => {
            if (entries.length > 0) scheduleFrame();
          });
        }
        for (const element of observedResizeTargets) {
          if (!resizeTargets.has(element)) {
            observedResizeTargets.delete(element);
            try {
              resizeObserver?.unobserve(element);
            } catch {
              // Ignore elements that cannot be unobserved.
            }
          }
        }
        for (const element of resizeTargets) {
          if (!observedResizeTargets.has(element)) {
            observedResizeTargets.add(element);
            try {
              resizeObserver?.observe(element);
            } catch {
              // Ignore elements that cannot be observed.
            }
          }
        }
      } else {
        observedResizeTargets.clear();
        for (const element of resizeTargets) {
          observedResizeTargets.add(element);
        }
      }
    }

    syncObservedContext();

    if (typeof PerformanceObserver === 'function') {
      try {
        const layoutShiftObserver = new PerformanceObserver((list) => {
          if (list.getEntries().length > 0) scheduleFrame();
        });
        layoutShiftObserver.observe({ buffered: false, type: 'layout-shift' });
        cleanups.push(() => layoutShiftObserver.disconnect());
      } catch {
        // layout-shift observer is not supported in all environments (e.g. jsdom).
      }
    }

    samplePositions();
    if (hasAnyRunningDirectWebAnimation()) {
      scheduleFrame();
    }

    return () => {
      disposed = true;
      samplePositionsRef.current = null;
      directMotions.clear();
      externalMotions.clear();
      if (scheduledFrame !== 0) {
        window.cancelAnimationFrame(scheduledFrame);
        scheduledFrame = 0;
      }
      for (const cleanup of shadowRootCleanups.values()) cleanup();
      shadowRootCleanups.clear();
      for (const cleanup of documentCleanups.values()) cleanup();
      documentCleanups.clear();
      for (const cleanup of windowCleanups.values()) cleanup();
      windowCleanups.clear();
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      observedResizeTargets.clear();
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [ownContainerRef, projections]);

  useLayoutEffect(() => {
    if (lastSampledOffsetsRef.current === offsets && lastSampledUiScaleRef.current === uiScale) {
      return;
    }
    samplePositionsRef.current?.();
  }, [offsets, uiScale]);

  return positions;
}
