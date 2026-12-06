import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { browserAnnotationSession } from '../../parser/page-preparation/annotations';
import { pagePreparationHistory } from '../../parser/page-preparation/history';
import {
  getDesignReviewModeState,
  subscribeToDesignReviewMode,
} from '../../selection/design-review';
import { disableNavigationLock } from '../../selection/locker';
import { finalizeDesignReviewCommentDraft } from '../../overlay/design-review/session/comment-draft-finalization';
import { flushPendingPageStyleHistory } from '../../overlay/design-review/runtime/actions';
import {
  createTrustedContentActionIntentSource,
  type ContentPrivilegedActionIntentSource,
} from '../privileged-action-intent';
import { resolveContentShadowRoot } from '../../platform/dom-host';
import type { ReviewSessionRuntime } from './runtime';
import { createDocumentReviewSession } from './dom';

export const ReviewSessionContext = createContext<ReviewSessionRuntime | null>(null);
export const useReviewSessionRuntime = () => useContext(ReviewSessionContext);

const MUTATION_REFRESH_DEBOUNCE_MS = 150;
const MUTATION_REFRESH_MAX_WAIT_MS = 500;
const TARGET_MUTATION_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['id', 'role', 'class'],
};

/** The mounted real-page layout composes the one review runtime for this document. */
export function useCreateReviewSessionRuntime(
  enableReview: (enabled: boolean) => void
): ReviewSessionRuntime {
  const enableReviewRef = useRef(enableReview);
  enableReviewRef.current = enableReview;
  const runtime = useMemo(
    () => createDocumentReviewSession((enabled) => enableReviewRef.current(enabled)),
    []
  );
  useEffect(() => {
    if (window.top !== window || !['https:', 'http:'].includes(location.protocol)) return;
    let disposed = false;
    const { review, client } = runtime;
    let source: ContentPrivilegedActionIntentSource | null = null;
    let captureTimer: ReturnType<typeof setTimeout> | undefined;
    let mutationTimer: ReturnType<typeof setTimeout> | undefined;
    let mutationMaxTimer: ReturnType<typeof setTimeout> | undefined;
    let previousRevision = 0;
    const observedIframes = new Map<
      HTMLIFrameElement,
      { doc: Document | null; observer: MutationObserver | null; onLoad: () => void }
    >();
    const observedShadowRoots = new Map<ShadowRoot, MutationObserver>();
    const editingReviewChrome = () => {
      const focused = resolveContentShadowRoot()?.activeElement;
      return !!focused?.closest(
        '.sniptale-design-review-chrome,[data-ui^="content.design-review."]'
      );
    };
    const hasActiveReviewRecords = () => {
      const state = review.getSnapshot();
      return Boolean(state?.active && state.records?.length);
    };
    const readSameOriginDocument = (iframe: HTMLIFrameElement): Document | null => {
      try {
        return iframe.contentDocument ?? null;
      } catch {
        return null;
      }
    };
    const flushTargetRefresh = () => {
      clearTimeout(mutationTimer);
      mutationTimer = undefined;
      clearTimeout(mutationMaxTimer);
      mutationMaxTimer = undefined;
      if (disposed) return;
      syncSubtreeObservers();
      review.refreshTargets?.();
    };
    const scheduleTargetRefresh = () => {
      if (disposed || !hasActiveReviewRecords()) return;
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(flushTargetRefresh, MUTATION_REFRESH_DEBOUNCE_MS);
      if (mutationMaxTimer === undefined) {
        mutationMaxTimer = setTimeout(flushTargetRefresh, MUTATION_REFRESH_MAX_WAIT_MS);
      }
    };
    const attachIframeObserver = (
      iframe: HTMLIFrameElement,
      entry: { doc: Document | null; observer: MutationObserver | null; onLoad: () => void }
    ) => {
      const doc = readSameOriginDocument(iframe);
      if (doc === entry.doc) return;
      entry.observer?.disconnect();
      entry.observer = null;
      entry.doc = doc;
      if (doc?.documentElement && typeof MutationObserver === 'function') {
        const observer = new MutationObserver(() => {
          if (!disposed) scheduleTargetRefresh();
        });
        observer.observe(doc.documentElement, TARGET_MUTATION_OPTIONS);
        entry.observer = observer;
      }
    };
    const syncSubtreeObservers = () => {
      if (disposed || typeof MutationObserver !== 'function') return;
      const extensionShadow = resolveContentShadowRoot();
      const host = extensionShadow?.host;

      const connectedIframes = new Set<HTMLIFrameElement>();
      for (const iframe of document.querySelectorAll('iframe')) {
        if (!iframe.isConnected) continue;
        if (host && (iframe === host || host.contains(iframe))) continue;
        connectedIframes.add(iframe);
      }
      for (const [iframe, entry] of [...observedIframes.entries()]) {
        if (!connectedIframes.has(iframe) || !iframe.isConnected) {
          iframe.removeEventListener('load', entry.onLoad);
          entry.observer?.disconnect();
          observedIframes.delete(iframe);
        }
      }
      for (const iframe of connectedIframes) {
        let entry = observedIframes.get(iframe);
        if (!entry) {
          const nextEntry: {
            doc: Document | null;
            observer: MutationObserver | null;
            onLoad: () => void;
          } = {
            doc: null,
            observer: null,
            onLoad: () => {
              if (disposed) return;
              attachIframeObserver(iframe, nextEntry);
              scheduleTargetRefresh();
            },
          };
          iframe.addEventListener('load', nextEntry.onLoad);
          observedIframes.set(iframe, nextEntry);
          entry = nextEntry;
        }
        attachIframeObserver(iframe, entry);
      }

      const activeShadowRoots = new Set<ShadowRoot>();
      const state = review.getSnapshot();
      const records = state?.records ?? [];
      if (
        typeof ShadowRoot === 'function' &&
        typeof browserAnnotationSession.getLiveTarget === 'function'
      ) {
        for (const item of records) {
          const target = browserAnnotationSession.getLiveTarget(item.record.annotationId);
          if (!target?.isConnected) continue;
          let root = target.getRootNode();
          while (root instanceof ShadowRoot) {
            if (root !== extensionShadow && root.host.isConnected) {
              activeShadowRoots.add(root);
            }
            root = root.host.getRootNode();
          }
        }
      }
      for (const [shadowRoot, observer] of [...observedShadowRoots.entries()]) {
        if (!activeShadowRoots.has(shadowRoot) || !shadowRoot.host.isConnected) {
          observer.disconnect();
          observedShadowRoots.delete(shadowRoot);
        }
      }
      for (const shadowRoot of activeShadowRoots) {
        if (!observedShadowRoots.has(shadowRoot)) {
          const observer = new MutationObserver(() => {
            if (!disposed) scheduleTargetRefresh();
          });
          observer.observe(shadowRoot, TARGET_MUTATION_OPTIONS);
          observedShadowRoots.set(shadowRoot, observer);
        }
      }
    };
    const changed = () => {
      review.changed();
      syncSubtreeObservers();
      if (editingReviewChrome()) {
        clearTimeout(captureTimer);
        previousRevision = review.getSnapshot().revision;
        return;
      }
      if (source && review.getSnapshot().revision !== previousRevision) {
        clearTimeout(captureTimer);
        const intent = source;
        captureTimer = setTimeout(() => {
          if (!disposed && !editingReviewChrome()) void review.captureCurrent(intent);
        }, 600);
      }
      previousRevision = review.getSnapshot().revision;
    };
    const unsubscribe = browserAnnotationSession.subscribe(changed);
    const unsubscribeReview = review.subscribe?.(() => {
      if (!disposed) syncSubtreeObservers();
    });
    const mutationObserver =
      typeof MutationObserver === 'function' && document.documentElement
        ? new MutationObserver((records) => {
            if (disposed) return;
            const host = resolveContentShadowRoot()?.host;
            const relevant = records.some(
              (record) => !host || (record.target !== host && !host.contains(record.target))
            );
            if (!relevant) return;
            if (records.some((record) => record.type === 'childList')) {
              syncSubtreeObservers();
            }
            scheduleTargetRefresh();
          })
        : null;
    if (mutationObserver && document.documentElement) {
      mutationObserver.observe(document.documentElement, TARGET_MUTATION_OPTIONS);
    }
    syncSubtreeObservers();
    const mode = () => {
      const current = getDesignReviewModeState();
      review.setMode(current.enabled, current.tool);
      if (current.tool === 'navigate') disableNavigationLock();
    };
    const unsubscribeMode = subscribeToDesignReviewMode(mode);
    const gesture = (event: Event) => {
      const host = resolveContentShadowRoot()?.host;
      if (!host || !event.composedPath().includes(host)) return;
      source = createTrustedContentActionIntentSource(event);
      queueMicrotask(changed);
    };
    const navigate = () => {
      if (!review.getSnapshot().active) return;
      finalizeDesignReviewCommentDraft();
      flushPendingPageStyleHistory();
      pagePreparationHistory.clear();
      review.navigatePage();
    };
    let page = location.href;
    const checkNavigation = () => {
      if (location.href !== page) {
        page = location.href;
        navigate();
      } else review.cancelNavigation();
    };
    const beginNavigation = () => {
      if (!review.getSnapshot().active) return;
      finalizeDesignReviewCommentDraft();
      flushPendingPageStyleHistory();
      review.beginNavigation();
    };
    const navigation = Reflect.get(window, 'navigation');
    if (navigation instanceof EventTarget) {
      navigation.addEventListener('navigate', beginNavigation);
      navigation.addEventListener('navigateerror', review.cancelNavigation);
      navigation.addEventListener('navigatesuccess', checkNavigation);
    }
    window.addEventListener('beforeunload', beginNavigation);
    window.addEventListener('popstate', checkNavigation);
    window.addEventListener('hashchange', checkNavigation);
    window.addEventListener('pointerup', gesture, true);
    window.addEventListener('keydown', gesture, true);
    window.addEventListener('focusout', gesture, true);
    const pagehide = () => {
      finalizeDesignReviewCommentDraft();
      changed();
      void review.flush().catch(() => undefined);
    };
    const pageshow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      page = location.href;
      client.dispose();
      void review
        .retry()
        .then(() => {
          if (disposed) return;
          review.navigatePage();
          mode();
        })
        .catch(() => undefined);
    };
    window.addEventListener('pageshow', pageshow);
    window.addEventListener('pagehide', pagehide);
    void review
      .open()
      .then(() => {
        if (!disposed) {
          mode();
          changed();
        }
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      clearTimeout(captureTimer);
      clearTimeout(mutationTimer);
      clearTimeout(mutationMaxTimer);
      mutationObserver?.disconnect();
      for (const [iframe, entry] of observedIframes) {
        iframe.removeEventListener('load', entry.onLoad);
        entry.observer?.disconnect();
      }
      observedIframes.clear();
      for (const observer of observedShadowRoots.values()) {
        observer.disconnect();
      }
      observedShadowRoots.clear();
      unsubscribeReview?.();
      unsubscribe();
      unsubscribeMode();
      if (navigation instanceof EventTarget) {
        navigation.removeEventListener('navigate', beginNavigation);
        navigation.removeEventListener('navigateerror', review.cancelNavigation);
        navigation.removeEventListener('navigatesuccess', checkNavigation);
      }
      window.removeEventListener('beforeunload', beginNavigation);
      window.removeEventListener('popstate', checkNavigation);
      window.removeEventListener('hashchange', checkNavigation);
      window.removeEventListener('pointerup', gesture, true);
      window.removeEventListener('keydown', gesture, true);
      window.removeEventListener('focusout', gesture, true);
      window.removeEventListener('pagehide', pagehide);
      window.removeEventListener('pageshow', pageshow);
      review.dispose();
      client.dispose();
    };
  }, [runtime]);
  return runtime.review;
}
