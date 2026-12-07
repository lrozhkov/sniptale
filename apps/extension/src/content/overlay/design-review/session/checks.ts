import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentLocale } from '../../../../platform/i18n';
import {
  ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS,
  runAccessibilityChecks,
} from '../../../selection/design-review/checks/accessibility';
import { isContentOwnedElement } from '../../../platform/dom-host';
import { isAccessibleDocumentRuntimeStyle } from '../../../platform/frame';
import {
  scanDesignReviewChecks,
  type ReviewCheckResult,
} from '../../../selection/design-review/checks/scan';
import {
  isReviewCheckRootAvailable,
  type ReviewCheckScope,
} from '../../../selection/design-review/checks/scope';

function isOwnedCheckMutationNode(node: Node): boolean {
  return (
    isContentOwnedElement(node) ||
    isAccessibleDocumentRuntimeStyle(node) ||
    isAccessibleDocumentRuntimeStyle(node.parentNode ?? undefined)
  );
}

/** Capture tooling can temporarily hide an editing caret without changing audited layout or color. */
function isCaretOnlyStyleMutation(mutation: MutationRecord): boolean {
  const target = mutation.target as Element;
  const previous = mutation.oldValue ?? '';
  const current = target.getAttribute('style') ?? '';
  if (previous === current) return true;
  if (!/caret-color/i.test(previous) && !/caret-color/i.test(current)) return false;
  const style = target.ownerDocument.createElement('span').style;
  const withoutCaret = (value: string) => {
    style.cssText = value;
    style.removeProperty('caret-color');
    return style.cssText;
  };
  return withoutCaret(previous) === withoutCaret(current);
}

/** External labels, stylesheet nodes, and layout siblings can affect a selected subtree. */
function isRelevantCheckMutation(mutation: MutationRecord): boolean {
  if (isOwnedCheckMutationNode(mutation.target)) return false;
  if (mutation.type === 'attributes' && mutation.attributeName === 'class') {
    const visibleClass = (value: string | null) =>
      (value ?? '')
        .split(/\s+/u)
        .filter((token) => token && !token.startsWith('sniptale-review-move-'))
        .sort()
        .join(' ');
    const target = mutation.target as Element;
    if (visibleClass(mutation.oldValue) === visibleClass(target.getAttribute('class')))
      return false;
  }
  if (
    mutation.type === 'attributes' &&
    mutation.attributeName === 'style' &&
    isCaretOnlyStyleMutation(mutation)
  )
    return false;
  if (mutation.type === 'childList') {
    const changed = [...mutation.addedNodes, ...mutation.removedNodes];
    if (changed.length && changed.every(isOwnedCheckMutationNode)) return false;
  }
  return true;
}

/** Observe matching open shadow roots as well as light DOM; the engine includes open shadow content. */
function observeCheckSources(
  observer: MutationObserver,
  root: Element,
  options: MutationObserverInit
) {
  const sourceDocument = root.ownerDocument;
  observer.observe(sourceDocument, options);
  const sourceRoot = root.getRootNode();
  if (sourceRoot !== sourceDocument) observer.observe(sourceRoot, options);
  // Do not allocate an unbounded selector list on large documents. The engine caps at 5,000 elements.
  const pending: Element[] = [sourceDocument.documentElement];
  let visited = 0;
  while (pending.length && visited < ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS) {
    const element = pending.pop()!;
    if (isContentOwnedElement(element)) continue;
    visited += 1;
    if (element.shadowRoot) observer.observe(element.shadowRoot, options);
    for (const parent of [element, element.shadowRoot]) {
      if (!parent) continue;
      for (
        let child = parent.lastElementChild;
        child && pending.length + visited < ACCESSIBILITY_MAX_DOCUMENT_ELEMENTS;
        child = child.previousElementSibling
      )
        pending.push(child);
    }
  }
}

/** A result keeps its original live identity. Navigation never changes the retry root. */
export function useDesignReviewChecks(enabled: boolean, open: boolean, candidate: Element | null) {
  const [, setSourceRevision] = useState(0);
  const [initialScanAttempted, setInitialScanAttempted] = useState(false);
  const [scope, setScope] = useState<ReviewCheckScope>('selected');
  const [result, setResult] = useState<ReviewCheckResult | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [contentChanged, setContentChanged] = useState(false);
  const [navigationFailed, setNavigationFailed] = useState(false);
  const [pendingScan, setPendingScan] = useState<{ root: Element; scope: ReviewCheckScope } | null>(
    null
  );
  const flight = useRef<AbortController | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const openRef = useRef(open);
  openRef.current = open;
  const acceptedRef = useRef<ReviewCheckResult | null>(null);
  const cancel = useCallback(() => {
    flight.current?.abort();
    flight.current = null;
    setPendingScan(null);
  }, []);
  const run = useCallback(
    async (root: Element | null, kind: ReviewCheckScope) => {
      cancel();
      if (!enabledRef.current || !openRef.current) return;
      if (!root || !isReviewCheckRootAvailable(root)) {
        setUnavailable(true);
        return;
      }
      const controller = new AbortController();
      const sourceDocument = root.ownerDocument;
      flight.current = controller;
      setPendingScan({ root, scope: kind });
      setUnavailable(false);
      let changedDuringRun = false;
      let observer: MutationObserver | null = null;
      const disconnectObserver = () => observer?.disconnect();
      const admitted = () =>
        flight.current === controller &&
        !controller.signal.aborted &&
        enabledRef.current &&
        openRef.current;
      try {
        observer = new MutationObserver((records) => {
          if (records.some(isRelevantCheckMutation)) changedDuringRun = true;
        });
        const options: MutationObserverInit = {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeOldValue: true,
        };
        observeCheckSources(observer, root, options);
        controller.signal.addEventListener('abort', disconnectObserver, { once: true });
        const sourceView = sourceDocument.defaultView;
        const initialViewport = { width: sourceView?.innerWidth, height: sourceView?.innerHeight };
        const next = scanDesignReviewChecks(root, kind);
        if (!next) throw new Error('Check root unavailable');
        const accessibility = await runAccessibilityChecks(
          root,
          kind,
          getCurrentLocale() === 'ru' ? 'ru' : 'en',
          controller.signal
        );
        if (!admitted()) return;
        if (root.ownerDocument !== sourceDocument || !isReviewCheckRootAvailable(root))
          throw new Error('Check root unavailable');
        changedDuringRun ||= observer.takeRecords().some(isRelevantCheckMutation);
        changedDuringRun ||=
          initialViewport.width !== sourceView?.innerWidth ||
          initialViewport.height !== sourceView?.innerHeight;
        if (accessibility.status === 'failed' && acceptedRef.current) {
          setUnavailable(true);
          return;
        }
        // Keep previous provenance when an explicit recheck raced with a material source change.
        if (changedDuringRun && acceptedRef.current) {
          setUnavailable(true);
          setContentChanged(true);
          return;
        }
        next.accessibility = accessibility;
        next.completedAt = Date.now();
        acceptedRef.current = next;
        setResult(next);
        setContentChanged(changedDuringRun);
        setNavigationFailed(false);
        // The initial local fallback is an accepted result, even if axe failed.
        // Only rejected runs or invalid roots use the unavailable state.
        setUnavailable(false);
      } catch {
        if (admitted()) setUnavailable(true);
      } finally {
        controller.signal.removeEventListener('abort', disconnectObserver);
        observer?.disconnect();
        if (flight.current === controller) {
          flight.current = null;
          setPendingScan(null);
        }
      }
    },
    [cancel]
  );
  const newScan = useCallback(
    () => run(scope === 'page' ? document.documentElement : candidate, scope),
    [run, scope, candidate]
  );
  useEffect(() => {
    if (!enabled) {
      cancel();
      acceptedRef.current = null;
      setInitialScanAttempted(false);
      setResult(null);
      setUnavailable(false);
      setContentChanged(false);
      setNavigationFailed(false);
    }
  }, [enabled, cancel]);
  useEffect(
    () => () => {
      flight.current?.abort();
      flight.current = null;
    },
    []
  );
  useEffect(() => {
    if (!open) cancel();
  }, [open, cancel]);
  useEffect(() => {
    // One automatic attempt belongs to each review session. Retargeting and failure require explicit actions.
    if (!enabled || !open || initialScanAttempted) return;
    setInitialScanAttempted(true);
    const kind = candidate ? scope : 'page';
    if (!candidate) setScope('page');
    void run(kind === 'page' ? document.documentElement : candidate, kind);
  }, [enabled, open, initialScanAttempted, candidate, scope, run]);
  useEffect(() => {
    if (!enabled || !result) return;
    const update = () => setSourceRevision((value) => value + 1);
    const view = result.root.ownerDocument.defaultView;
    view?.addEventListener('resize', update);
    let stale = false;
    let available = isReviewCheckRootAvailable(result.root);
    // Retained results are bounded by the scan engine (200 occurrences); deduplicate target refs.
    const targets = [
      ...result.findings.map(({ target }) => target),
      ...(result.accessibility?.groups.flatMap((group) =>
        group.occurrences.flatMap((occurrence) => (occurrence.target ? [occurrence.target] : []))
      ) ?? []),
    ];
    const targetConnectivity = new Map(targets.map((target) => [target, target.isConnected]));
    const markChanged = (checkTargets: boolean) => {
      const nextAvailable = isReviewCheckRootAvailable(result.root);
      let availabilityChanged = nextAvailable !== available;
      available = nextAvailable;
      if (checkTargets) {
        for (const [target, wasConnected] of targetConnectivity) {
          const connected = target.isConnected;
          if (connected !== wasConnected) {
            targetConnectivity.set(target, connected);
            availabilityChanged = true;
          }
        }
      }
      if (availabilityChanged) update();
      if (stale) return;
      stale = true;
      setContentChanged(true);
    };
    const observer = new MutationObserver((records) => {
      const relevant = records.filter(isRelevantCheckMutation);
      if (relevant.length) markChanged(relevant.some((mutation) => mutation.type === 'childList'));
    });
    const options: MutationObserverInit = {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeOldValue: true,
    };
    observeCheckSources(observer, result.root, options);
    // The outer document can remove a same-origin frame containing the accepted root.
    const outerObserver =
      result.root.ownerDocument === document
        ? null
        : new MutationObserver(() => {
            if (isReviewCheckRootAvailable(result.root) === available) return;
            markChanged(true);
          });
    outerObserver?.observe(document, { childList: true, subtree: true });
    return () => {
      view?.removeEventListener('resize', update);
      observer.disconnect();
      outerObserver?.disconnect();
    };
  }, [enabled, result]);
  // Mutation and viewport notifications refresh availability without rebinding the source identity.
  const rootUnavailable = Boolean(result && !isReviewCheckRootAvailable(result.root));
  const view = result?.root.ownerDocument.defaultView;
  const currentViewport = view ? { width: view.innerWidth, height: view.innerHeight } : null;
  const viewportChanged = Boolean(
    result &&
    currentViewport &&
    (result.viewport.width !== currentViewport.width ||
      result.viewport.height !== currentViewport.height)
  );
  return {
    running: pendingScan !== null,
    pendingScan,
    cancel,
    currentViewport,
    rootUnavailable,
    viewportChanged,
    contentChanged,
    candidateMatchesResult: Boolean(
      scope === 'selected' &&
      result?.scope === 'selected' &&
      candidate === result.root &&
      !rootUnavailable
    ),
    candidateLabel: candidate?.isConnected
      ? `${candidate.localName}${candidate.id ? `#${candidate.id.slice(0, 80)}` : ''}`
      : null,
    scope,
    setScope,
    result,
    unavailable,
    navigationFailed,
    setNavigationFailed,
    newScan,
    recheck: () => {
      if (result) void run(result.root, result.scope);
    },
    canScan: scope === 'page' || Boolean(candidate?.isConnected),
  };
}
export type DesignReviewChecks = ReturnType<typeof useDesignReviewChecks>;
