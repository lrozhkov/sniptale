import { isContentOwnedElement, isContentOwnedEvent } from '../../../platform/dom-host';

const MAX_IFRAME_DEPTH = 10;
const MAX_HOST_ANIMATION_MS = 1200;
const MAX_UNCHANGED_ANIMATION_FRAMES = 3;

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

function hasTransientOverlayAncestor(element: Element): boolean {
  try {
    return (
      typeof element.closest === 'function' &&
      Boolean(element.closest('[data-floating-ui-capture-transient="true"]'))
    );
  } catch {
    return false;
  }
}

function isOwnOverlayNode(node: Node | null): boolean {
  if (!node) return false;
  if (isContentOwnedElement(node)) return true;
  if (isShadowRootLike(node)) {
    return isContentOwnedElement(node.host) || hasTransientOverlayAncestor(node.host);
  }
  const element = isElementLike(node)
    ? node
    : isElementLike(node.parentElement)
      ? node.parentElement
      : null;
  return element ? hasTransientOverlayAncestor(element) : false;
}

function isOwnOverlayEvent(event: Event): boolean {
  if (isContentOwnedEvent(event)) return true;
  if (isNodeLike(event.target) && isOwnOverlayNode(event.target)) return true;
  if (typeof event.composedPath === 'function') {
    for (const entry of event.composedPath()) {
      if (isNodeLike(entry) && isOwnOverlayNode(entry)) return true;
    }
  }
  return false;
}

function isRelevantMutation(mutation: MutationRecord): boolean {
  if (isOwnOverlayNode(mutation.target)) return false;
  if (mutation.type === 'childList') {
    const mutatedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
    if (mutatedNodes.length > 0 && mutatedNodes.every((node) => isOwnOverlayNode(node))) {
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

function hasRunningWebAnimation(element: Element): boolean {
  if (!element.isConnected || typeof element.getAnimations !== 'function') return false;
  try {
    return element.getAnimations().some((animation) => animation.playState === 'running');
  } catch {
    return false;
  }
}

function collectMeasureObservedContext(targets: Element[]): {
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
      if (isOwnOverlayNode(current)) break;
      if (resizeTargets.has(current)) break;
      resizeTargets.add(current);
      current = getParentInComposedTree(current, (shadowRoot) => {
        if (!isOwnOverlayNode(shadowRoot)) {
          shadowRoots.add(shadowRoot);
        }
      });
    }
  };

  for (const target of targets) {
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
      if (!frameElement || !isElementLike(frameElement)) break;
      addElementAndAncestors(frameElement);
      currentDoc = frameElement.ownerDocument;
    }
  }

  return { documents, resizeTargets, shadowRoots };
}

/**
 * Coalesced, realm-safe geometry and bounded motion observer for Compare targets
 * across accessible iframes and open shadow roots; schedules 0 rAF/sec at rest.
 */
export function observeMeasureTargets(targets: Element[], sample: () => boolean): () => void {
  let disposed = false;
  let scheduledFrame = 0;
  let initialWebAnimationDeadline = 0;
  let unchangedAnimationFrames = 0;
  const activeMotions = new Map<string, { element: Element; deadline: number }>();
  const motionElementIds = new WeakMap<Element, number>();
  let nextMotionElementId = 1;
  const cleanups: Array<() => void> = [];

  const { documents, resizeTargets, shadowRoots } = collectMeasureObservedContext(targets);

  const hasAnyRunningWebAnimation = (): boolean => {
    for (const element of resizeTargets) {
      if (hasRunningWebAnimation(element)) return true;
    }
    return false;
  };

  const getMotionKey = (event: Event, target: Element): string => {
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
  };

  const scheduleFrame = () => {
    if (disposed || scheduledFrame !== 0) return;
    scheduledFrame = requestAnimationFrame(runFrame);
  };

  const runFrame = () => {
    scheduledFrame = 0;
    if (disposed) return;

    const now = performance.now();
    const changed = sample();

    for (const [key, entry] of activeMotions) {
      if (!entry.element.isConnected || now >= entry.deadline) {
        activeMotions.delete(key);
      }
    }

    if (initialWebAnimationDeadline > 0) {
      if (now >= initialWebAnimationDeadline || !hasAnyRunningWebAnimation()) {
        initialWebAnimationDeadline = 0;
      }
    }

    const hasActiveMotion = activeMotions.size > 0 || initialWebAnimationDeadline > 0;
    if (hasActiveMotion) {
      unchangedAnimationFrames = changed ? 0 : unchangedAnimationFrames + 1;
      if (unchangedAnimationFrames >= MAX_UNCHANGED_ANIMATION_FRAMES) {
        activeMotions.clear();
        initialWebAnimationDeadline = 0;
        unchangedAnimationFrames = 0;
      } else {
        scheduleFrame();
      }
    } else {
      unchangedAnimationFrames = 0;
    }
  };

  const handleDomEvent = (event: Event) => {
    if (isOwnOverlayEvent(event)) return;
    scheduleFrame();
  };

  const handleMotionStart = (event: Event) => {
    if (isOwnOverlayEvent(event)) return;
    const motionTarget = getMotionTarget(event);
    if (!motionTarget || !resizeTargets.has(motionTarget)) return;
    const key = getMotionKey(event, motionTarget);
    activeMotions.set(key, {
      element: motionTarget,
      deadline: performance.now() + MAX_HOST_ANIMATION_MS,
    });
    unchangedAnimationFrames = 0;
    scheduleFrame();
  };

  const handleMotionEnd = (event: Event) => {
    if (isOwnOverlayEvent(event)) return;
    const motionTarget = getMotionTarget(event);
    if (!motionTarget || !resizeTargets.has(motionTarget)) return;
    const key = getMotionKey(event, motionTarget);
    activeMotions.delete(key);
    scheduleFrame();
  };

  const capturePassive: AddEventListenerOptions = { capture: true, passive: true };
  const passive: AddEventListenerOptions = { passive: true };

  const attachRootListeners = (root: Document | ShadowRoot) => {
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
      cleanups.push(() => {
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
      });
    } catch {
      // Ignore inaccessible roots.
    }
  };

  const attachMutationObserver = (mutationRoot: Node | null) => {
    if (!mutationRoot || typeof MutationObserver !== 'function') return;
    if (isOwnOverlayNode(mutationRoot)) return;
    try {
      const mutationObserver = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => isRelevantMutation(mutation))) {
          scheduleFrame();
        }
      });
      mutationObserver.observe(mutationRoot, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      cleanups.push(() => mutationObserver.disconnect());
    } catch {
      // Ignore inaccessible mutation roots.
    }
  };

  const observedWindows = new Set<Window>();

  for (const doc of documents) {
    attachRootListeners(doc);

    const fontSet = doc.fonts as (FontFaceSet & EventTarget) | undefined;
    if (fontSet && typeof fontSet.addEventListener === 'function') {
      try {
        fontSet.addEventListener('loadingdone', scheduleFrame);
        cleanups.push(() => {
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

    attachMutationObserver(doc.documentElement ?? doc.body ?? doc);

    const docWindow = doc.defaultView;
    if (docWindow && !observedWindows.has(docWindow)) {
      observedWindows.add(docWindow);
      try {
        docWindow.addEventListener('resize', scheduleFrame, passive);
        docWindow.addEventListener('scroll', scheduleFrame, passive);
        docWindow.addEventListener('load', scheduleFrame, passive);
        cleanups.push(() => {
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
          cleanups.push(() => {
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
    }
  }

  for (const shadowRoot of shadowRoots) {
    attachRootListeners(shadowRoot);
    attachMutationObserver(shadowRoot);
  }

  if (typeof ResizeObserver === 'function' && resizeTargets.size > 0) {
    const resizeObserver = new ResizeObserver((entries) => {
      if (entries.length > 0) scheduleFrame();
    });
    for (const element of resizeTargets) {
      try {
        resizeObserver.observe(element);
      } catch {
        // Ignore elements that cannot be observed.
      }
    }
    cleanups.push(() => resizeObserver.disconnect());
  }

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

  sample();
  if (hasAnyRunningWebAnimation()) {
    initialWebAnimationDeadline = performance.now() + MAX_HOST_ANIMATION_MS;
    scheduleFrame();
  }

  return () => {
    disposed = true;
    activeMotions.clear();
    initialWebAnimationDeadline = 0;
    if (scheduledFrame !== 0) {
      cancelAnimationFrame(scheduledFrame);
      scheduledFrame = 0;
    }
    for (const cleanup of cleanups) cleanup();
  };
}
