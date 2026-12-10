import { isContentOwnedElement, isContentOwnedEvent } from '../../platform/dom-host';

const MAX_IFRAME_DEPTH = 10;

type DomRealmWindow = Window & {
  Element?: typeof Element;
  Node?: typeof Node;
  ShadowRoot?: typeof ShadowRoot;
};

/** Motion-tracking policy for {@link observeTargetGeometry}. */
export type TargetGeometryMotionPolicy =
  | {
      kind: 'direct-bounded';
      maxDurationMs: number;
      maxUnchangedFrames: number;
    }
  | {
      kind: 'direct-and-external';
      maxUnchangedExternalFrames: number;
      isIgnoredExternalEvent?: (event: Event) => boolean;
    };

/** Configuration for {@link observeTargetGeometry}. */
export interface TargetGeometryObserverOptions {
  targets: readonly Element[];
  sample: () => boolean;
  isExtraOwnNode?: (node: Node) => boolean;
  syncContextOnAncestryMutation?: boolean;
  motion: TargetGeometryMotionPolicy;
}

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

/**
 * Walks one step up the composed DOM tree across slots and open shadow roots
 * in a realm-safe manner, notifying `onShadowRoot` when crossing a shadow host.
 */
export function getParentInComposedTree(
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

function createOwnNodeMatcher(isExtraOwnNode?: (node: Node) => boolean) {
  const isOwnNode = (node: Node | null): boolean => {
    if (!node) return false;
    if (isContentOwnedElement(node)) return true;
    if (isShadowRootLike(node)) {
      return isContentOwnedElement(node.host) || Boolean(isExtraOwnNode?.(node.host));
    }
    return Boolean(isExtraOwnNode?.(node));
  };

  const isOwnEvent = (event: Event): boolean => {
    if (isContentOwnedEvent(event)) return true;
    if (isNodeLike(event.target) && isOwnNode(event.target)) return true;
    if (typeof event.composedPath === 'function') {
      for (const entry of event.composedPath()) {
        if (isNodeLike(entry) && isOwnNode(entry)) return true;
      }
    }
    return false;
  };

  const isRelevantMutation = (mutation: MutationRecord): boolean => {
    if (isOwnNode(mutation.target)) return false;
    if (mutation.type === 'childList') {
      const mutatedNodes = [...mutation.addedNodes, ...mutation.removedNodes];
      if (mutatedNodes.length > 0 && mutatedNodes.every((node) => isOwnNode(node))) {
        return false;
      }
    }
    return true;
  };

  return { isOwnEvent, isOwnNode, isRelevantMutation };
}

function collectObservedContext(
  targets: readonly Element[],
  isOwnNode: (node: Node | null) => boolean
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
      if (isOwnNode(current) || resizeTargets.has(current)) break;
      resizeTargets.add(current);
      current = getParentInComposedTree(current, (shadowRoot) => {
        if (!isOwnNode(shadowRoot)) {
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

interface MotionController {
  clear: () => void;
  handleMotionEnd: (event: Event) => void;
  handleMotionStart: (event: Event) => void;
  onFrame: (changed: boolean) => boolean;
  onStart: () => boolean;
}

function createMotionController(
  policy: TargetGeometryMotionPolicy,
  observedResizeTargets: ReadonlySet<Element>,
  scheduleFrame: () => void
): MotionController {
  const motionElementIds = new WeakMap<Element, number>();
  let nextMotionElementId = 1;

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

  const hasAnyRunningDirectWebAnimation = (): boolean => {
    for (const element of observedResizeTargets) {
      if (hasRunningWebAnimation(element)) return true;
    }
    return false;
  };

  if (policy.kind === 'direct-bounded') {
    const activeMotions = new Map<string, { element: Element; deadline: number }>();
    let initialWebAnimationDeadline = 0;
    let unchangedAnimationFrames = 0;

    return {
      clear() {
        activeMotions.clear();
        initialWebAnimationDeadline = 0;
      },
      onStart() {
        if (!hasAnyRunningDirectWebAnimation()) return false;
        initialWebAnimationDeadline = performance.now() + policy.maxDurationMs;
        return true;
      },
      handleMotionStart(event) {
        const target = getMotionTarget(event);
        if (!target || !observedResizeTargets.has(target)) return;
        activeMotions.set(getMotionKey(event, target), {
          element: target,
          deadline: performance.now() + policy.maxDurationMs,
        });
        unchangedAnimationFrames = 0;
        scheduleFrame();
      },
      handleMotionEnd(event) {
        const target = getMotionTarget(event);
        if (!target || !observedResizeTargets.has(target)) return;
        activeMotions.delete(getMotionKey(event, target));
        scheduleFrame();
      },
      onFrame(changed) {
        const now = performance.now();
        for (const [key, entry] of activeMotions) {
          if (!entry.element.isConnected || now >= entry.deadline) {
            activeMotions.delete(key);
          }
        }
        if (initialWebAnimationDeadline > 0) {
          if (now >= initialWebAnimationDeadline || !hasAnyRunningDirectWebAnimation()) {
            initialWebAnimationDeadline = 0;
          }
        }
        const hasActiveMotion = activeMotions.size > 0 || initialWebAnimationDeadline > 0;
        if (!hasActiveMotion) {
          unchangedAnimationFrames = 0;
          return false;
        }
        unchangedAnimationFrames = changed ? 0 : unchangedAnimationFrames + 1;
        if (unchangedAnimationFrames >= policy.maxUnchangedFrames) {
          activeMotions.clear();
          initialWebAnimationDeadline = 0;
          unchangedAnimationFrames = 0;
          return false;
        }
        return true;
      },
    };
  }

  const directMotions = new Map<string, Element>();
  const externalMotions = new Map<string, Element>();
  let consecutiveUnchangedExternalFrames = 0;

  return {
    clear() {
      directMotions.clear();
      externalMotions.clear();
    },
    onStart() {
      return hasAnyRunningDirectWebAnimation();
    },
    handleMotionStart(event) {
      const target = getMotionTarget(event);
      if (target) {
        const key = getMotionKey(event, target);
        if (observedResizeTargets.has(target)) {
          directMotions.set(key, target);
          scheduleFrame();
        } else if (!policy.isIgnoredExternalEvent?.(event)) {
          externalMotions.set(key, target);
          consecutiveUnchangedExternalFrames = 0;
          scheduleFrame();
        }
        return;
      }
      scheduleFrame();
    },
    handleMotionEnd(event) {
      const target = getMotionTarget(event);
      if (target) {
        const key = getMotionKey(event, target);
        const removedDirect = directMotions.delete(key);
        const removedExternal = externalMotions.delete(key);
        if (removedExternal) consecutiveUnchangedExternalFrames = 0;
        if (!removedDirect && !removedExternal && policy.isIgnoredExternalEvent?.(event)) {
          return;
        }
      }
      scheduleFrame();
    },
    onFrame(changed) {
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
          if (consecutiveUnchangedExternalFrames >= policy.maxUnchangedExternalFrames) {
            externalMotions.clear();
            consecutiveUnchangedExternalFrames = 0;
          }
        }
      } else {
        consecutiveUnchangedExternalFrames = 0;
      }
      return hasDirectMotion || externalMotions.size > 0;
    },
  };
}

function reconcileResourceMap<T>(
  active: Map<T, () => void>,
  next: ReadonlySet<T>,
  attach: (item: T) => () => void
): void {
  for (const [item, cleanup] of active) {
    if (!next.has(item)) {
      active.delete(item);
      cleanup();
    }
  }
  for (const item of next) {
    if (!active.has(item)) {
      active.set(item, attach(item));
    }
  }
}

/**
 * Coalesced, realm-safe geometry and motion observer for content overlay targets
 * across accessible iframes and open shadow roots; schedules 0 rAF/sec at rest.
 */
export function observeTargetGeometry(options: TargetGeometryObserverOptions): () => void {
  const {
    isExtraOwnNode,
    motion,
    sample,
    syncContextOnAncestryMutation = false,
    targets,
  } = options;

  let disposed = false;
  let scheduledFrame = 0;
  const cleanups: Array<() => void> = [];
  const documentCleanups = new Map<Document, () => void>();
  const windowCleanups = new Map<Window, () => void>();
  const shadowRootCleanups = new Map<ShadowRoot, () => void>();
  const observedResizeTargets = new Set<Element>();
  let resizeObserver: ResizeObserver | null = null;

  const { isOwnEvent, isOwnNode, isRelevantMutation } = createOwnNodeMatcher(isExtraOwnNode);

  const scheduleFrame = () => {
    if (disposed || scheduledFrame !== 0) return;
    scheduledFrame = window.requestAnimationFrame(runFrame);
  };

  const motionController = createMotionController(motion, observedResizeTargets, scheduleFrame);

  const runFrame = () => {
    scheduledFrame = 0;
    if (disposed) return;
    const changed = sample();
    if (motionController.onFrame(changed)) {
      scheduleFrame();
    }
  };

  const handleDomEvent = (event: Event) => {
    if (isOwnEvent(event)) return;
    scheduleFrame();
  };

  const handleMotionStart = (event: Event) => {
    if (isOwnEvent(event)) return;
    motionController.handleMotionStart(event);
  };

  const handleMotionEnd = (event: Event) => {
    if (isOwnEvent(event)) return;
    motionController.handleMotionEnd(event);
  };

  const capturePassive: AddEventListenerOptions = { capture: true, passive: true };
  const passive: AddEventListenerOptions = { passive: true };
  const rootListeners: ReadonlyArray<readonly [string, (event: Event) => void]> = [
    ['scroll', handleDomEvent],
    ['load', handleDomEvent],
    ['transitionrun', handleDomEvent],
    ['transitionstart', handleMotionStart],
    ['transitionend', handleMotionEnd],
    ['transitioncancel', handleMotionEnd],
    ['animationstart', handleMotionStart],
    ['animationiteration', handleDomEvent],
    ['animationend', handleMotionEnd],
    ['animationcancel', handleMotionEnd],
  ];

  const attachRootListeners = (root: Document | ShadowRoot): (() => void) => {
    try {
      for (const [type, listener] of rootListeners) {
        root.addEventListener(type, listener, capturePassive);
      }
      return () => {
        try {
          for (const [type, listener] of rootListeners) {
            root.removeEventListener(type, listener, capturePassive);
          }
        } catch {
          // Same-origin iframe can navigate cross-origin before cleanup.
        }
      };
    } catch {
      return () => undefined;
    }
  };

  const attachMutationObserver = (mutationRoot: Node | null): (() => void) => {
    if (!mutationRoot || typeof MutationObserver !== 'function') return () => undefined;
    if (isOwnNode(mutationRoot)) return () => undefined;
    try {
      const mutationObserver = new MutationObserver((mutations) => {
        if (disposed) return;
        let hasRelevant = false;
        let mayChangeAncestry = false;
        for (const mutation of mutations) {
          if (!isRelevantMutation(mutation)) continue;
          hasRelevant = true;
          if (
            syncContextOnAncestryMutation &&
            (mutation.type === 'childList' ||
              (mutation.type === 'attributes' && mutation.attributeName === 'slot'))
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
      return () => undefined;
    }
  };

  const attachDocument = (doc: Document): (() => void) => {
    const docCleanups: Array<() => void> = [attachRootListeners(doc)];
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
    docCleanups.push(attachMutationObserver(doc.documentElement ?? doc.body ?? doc));
    return () => {
      docCleanups.forEach((cleanup) => cleanup());
    };
  };

  const attachWindow = (docWindow: Window): (() => void) => {
    const winCleanups: Array<() => void> = [];
    try {
      docWindow.addEventListener('resize', scheduleFrame, passive);
      docWindow.addEventListener('scroll', handleDomEvent, passive);
      docWindow.addEventListener('load', handleDomEvent, passive);
      winCleanups.push(() => {
        try {
          docWindow.removeEventListener('resize', scheduleFrame, passive);
          docWindow.removeEventListener('scroll', handleDomEvent, passive);
          docWindow.removeEventListener('load', handleDomEvent, passive);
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
    const srCleanups = [attachRootListeners(shadowRoot), attachMutationObserver(shadowRoot)];
    return () => {
      srCleanups.forEach((cleanup) => cleanup());
    };
  };

  function syncObservedContext(): void {
    if (disposed) return;
    const { documents, resizeTargets, shadowRoots } = collectObservedContext(targets, isOwnNode);

    const nextWindows = new Set<Window>();
    for (const doc of documents) {
      try {
        const docWindow = doc.defaultView;
        if (docWindow) nextWindows.add(docWindow);
      } catch {
        // Ignore inaccessible iframe windows.
      }
    }

    reconcileResourceMap(documentCleanups, documents, attachDocument);
    reconcileResourceMap(windowCleanups, nextWindows, attachWindow);
    reconcileResourceMap(shadowRootCleanups, shadowRoots, attachShadowRoot);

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

  sample();
  if (motionController.onStart()) {
    scheduleFrame();
  }

  return () => {
    disposed = true;
    motionController.clear();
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
}
