import type { PreviewComparison, ReviewPreviewSample } from './export-contract';
import { type ReviewOriginal } from '../../workflows/video-review/original-source';
import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeToDbDeletion } from '../persistence/infrastructure/indexed-db/core';
import type { ExportEnhancementErrorCode } from '../../features/video/composition/export-enhancement/enhancer';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import type { QuickEditExportReason } from '../../features/video/review/advanced/effective';
import type { QuickEditCameraConflict } from '../../features/video/review/advanced/scene';
import type { ReviewFragmentSelection } from '../../features/video/review/fragment';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-lifecycle';
import { downloadGalleryBlob } from '../../platform/media-utils/blob-download';
import {
  readEnhancementFailure,
  type ReviewSelectionPreviewOptions,
  type ReviewSelectionPreviewResult,
} from './use-export';

type QuickPreviewRange = { start: number; end: number };
type QuickPreviewDownloadState = 'idle' | 'started' | 'complete' | 'failed';
type ActiveQuickPreviewSurface = { pause(): void; closeDialog(): void };
/** Admitted output size used only as the initial layout hint for the ready preview. */
export type QuickPreviewDimensions = { width: number; height: number };

type PlayableSample = ReviewPreviewSample & {
  url: string;
  downloadState: QuickPreviewDownloadState;
};
type Comparison = { profiles: PreviewComparison; active: 'A' | 'B'; other: PlayableSample };

export type FragmentQuickPreviewState =
  | { status: 'closed' }
  | {
      status: 'pending';
      selection: ReviewFragmentSelection;
      displayRange: QuickPreviewRange;
      anchor: HTMLElement | null;
      progress: number;
      timeEstimate: VideoProjectExportTimeEstimate | null;
    }
  | (PlayableSample & {
      status: 'ready';
      selection: ReviewFragmentSelection;
      displayRange: QuickPreviewRange;
      anchor: HTMLElement | null;
      comparison?: Comparison;
    })
  | {
      status: 'cancelled';
      selection: ReviewFragmentSelection;
      displayRange: QuickPreviewRange;
      anchor: HTMLElement | null;
    }
  | {
      status: 'blocked';
      selection: ReviewFragmentSelection;
      displayRange: QuickPreviewRange;
      anchor: HTMLElement | null;
      reasons: readonly QuickEditExportReason[];
      cameraConflicts: readonly QuickEditCameraConflict[];
    }
  | {
      status: 'failed';
      selection: ReviewFragmentSelection;
      displayRange: QuickPreviewRange;
      anchor: HTMLElement | null;
      failureCode: ExportEnhancementErrorCode | null;
    };

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError') ||
    (signal.aborted && Object.is(error, signal.reason))
  );
}

function isDisabledControl(element: HTMLElement): boolean {
  try {
    return element.matches(':disabled');
  } catch {
    return 'disabled' in element && element.disabled === true;
  }
}

function hasUnrelatedOpenModal(target: HTMLElement): boolean {
  const doc = target.ownerDocument;
  for (const modal of doc.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')) {
    if (!modal.contains(target)) return true;
  }
  return false;
}

function canRestoreDeferredFocus(target: HTMLElement, baselineActive: Element | null): boolean {
  if (!target.isConnected || target.closest('[inert]')) return false;
  if (hasUnrelatedOpenModal(target)) return false;
  const doc = target.ownerDocument;
  const active = doc.activeElement;
  if (active === target) return false;
  if (
    active !== null &&
    active !== doc.body &&
    active !== doc.documentElement &&
    active !== baselineActive
  ) {
    return false;
  }
  return true;
}

/** Owns ephemeral Quick Preview attempt fencing, preview URL lifetime, and explicit download state. */
export function useFragmentQuickPreview(args: {
  sourceFile: ReviewOriginal;
  render: (
    selection: ReviewFragmentSelection,
    options: ReviewSelectionPreviewOptions
  ) => Promise<ReviewSelectionPreviewResult>;
  download?: typeof downloadGalleryBlob;
}) {
  const { sourceFile, render, download = downloadGalleryBlob } = args;
  const [state, setState] = useState<FragmentQuickPreviewState>({ status: 'closed' });
  const stateRef = useRef(state);
  stateRef.current = state;
  const sourceFileRef = useRef(sourceFile);
  sourceFileRef.current = sourceFile;
  const invalidatedSourceRef = useRef<ReviewOriginal | null>(null);
  const suppressFocusRestoreRef = useRef(false);
  const activeSurfaceRef = useRef<ActiveQuickPreviewSurface | null>(null);
  const latestRef = useRef({ render, download });
  latestRef.current = { render, download };
  const attemptRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const closeDrainRef = useRef<{ attempt: number; pending: Promise<void> } | null>(null);
  const cancelFocusRestoreRef = useRef<(() => void) | null>(null);
  const userCancelledRef = useRef(false);
  const urls = useRef<string[]>([]);
  const compare = useRef<PreviewComparison | undefined>(undefined);
  const mountedRef = useRef(true);

  const isSourceInvalidated = useCallback(
    () => invalidatedSourceRef.current === sourceFileRef.current,
    []
  );

  const registerSurface = useCallback((surface: ActiveQuickPreviewSurface | null) => {
    activeSurfaceRef.current = surface;
  }, []);

  const shouldRestoreFocus = useCallback(() => !suppressFocusRestoreRef.current, []);

  const cancelDeferredFocus = useCallback(() => {
    closeDrainRef.current = null;
    const cancelRestore = cancelFocusRestoreRef.current;
    cancelFocusRestoreRef.current = null;
    cancelRestore?.();
  }, []);

  const revokePreviewUrl = useCallback(() => {
    for (const url of urls.current.splice(0)) URL.revokeObjectURL(url);
  }, []);

  const launchRender = useCallback(
    (
      attempt: number,
      selection: ReviewFragmentSelection,
      displayRange: QuickPreviewRange,
      anchor: HTMLElement | null
    ) => {
      if (attemptRef.current !== attempt || !mountedRef.current || isSourceInvalidated()) return;
      const controller = new AbortController();
      controllerRef.current = controller;
      let renderPromise: Promise<ReviewSelectionPreviewResult>;
      try {
        renderPromise = latestRef.current.render(selection, {
          signal: controller.signal,
          ...(compare.current ? { compare: compare.current } : {}),
          onProgress: (progress) => {
            if (
              attemptRef.current !== attempt ||
              controller.signal.aborted ||
              !mountedRef.current ||
              isSourceInvalidated()
            )
              return;
            setState((current) =>
              current.status === 'pending' ? { ...current, progress } : current
            );
          },
          onTimeEstimate: (timeEstimate) => {
            if (
              attemptRef.current !== attempt ||
              controller.signal.aborted ||
              !mountedRef.current ||
              isSourceInvalidated()
            )
              return;
            setState((current) =>
              current.status === 'pending' ? { ...current, timeEstimate } : current
            );
          },
        });
      } catch (error) {
        renderPromise = Promise.reject(error);
      }

      const tracked: Promise<void> = renderPromise.then(
        ({ comparison, ...result }) => {
          if (inFlightRef.current === tracked) inFlightRef.current = null;
          if (controllerRef.current === controller) controllerRef.current = null;
          if (
            attemptRef.current !== attempt ||
            controller.signal.aborted ||
            !mountedRef.current ||
            isSourceInvalidated()
          )
            return;
          try {
            const playable = (sample: ReviewPreviewSample): PlayableSample => {
              const url = URL.createObjectURL(sample.file);
              urls.current.push(url);
              return { ...sample, url, downloadState: 'idle' };
            };
            const first = playable(result);
            const pair: Comparison | undefined = comparison
              ? { profiles: comparison.profiles, active: 'A', other: playable(comparison.second) }
              : undefined;
            setState({
              status: 'ready',
              selection,
              displayRange,
              anchor,
              ...first,
              ...(pair ? { comparison: pair } : {}),
            });
          } catch {
            revokePreviewUrl();
            setState({
              status: 'failed',
              selection,
              displayRange,
              anchor,
              failureCode: null,
            });
          }
        },
        async (error: unknown) => {
          if (inFlightRef.current === tracked) inFlightRef.current = null;
          if (controllerRef.current === controller) controllerRef.current = null;
          if (attemptRef.current !== attempt || !mountedRef.current || isSourceInvalidated())
            return;
          if (isAbortError(error, controller.signal)) {
            if (userCancelledRef.current) {
              setState({ status: 'cancelled', selection, displayRange, anchor });
            }
            return;
          }
          if (error instanceof QuickEditExportUnavailable) {
            setState({
              status: 'blocked',
              selection,
              displayRange,
              anchor,
              reasons: error.reasons,
              cameraConflicts: error.cameraConflicts,
            });
            return;
          }
          const enhancement = await readEnhancementFailure(error);
          if (attemptRef.current !== attempt || !mountedRef.current || isSourceInvalidated())
            return;
          setState({
            status: 'failed',
            selection,
            displayRange,
            anchor,
            failureCode: enhancement ? enhancement.code : null,
          });
        }
      );
      inFlightRef.current = tracked;
    },
    [isSourceInvalidated, revokePreviewUrl]
  );

  const waitAndLaunch = useCallback(
    (
      attempt: number,
      selection: ReviewFragmentSelection,
      displayRange: QuickPreviewRange,
      anchor: HTMLElement | null
    ) => {
      const schedule = () => {
        if (attemptRef.current !== attempt || !mountedRef.current || isSourceInvalidated()) return;
        const pending = inFlightRef.current;
        if (pending) {
          void pending.then(schedule);
          return;
        }
        launchRender(attempt, selection, displayRange, anchor);
      };
      schedule();
    },
    [isSourceInvalidated, launchRender]
  );

  const startAttempt = useCallback(
    (
      selection: ReviewFragmentSelection,
      displayRange: QuickPreviewRange,
      anchor: HTMLElement | null
    ) => {
      if (isSourceInvalidated()) return;
      suppressFocusRestoreRef.current = false;
      cancelDeferredFocus();
      const attempt = ++attemptRef.current;
      userCancelledRef.current = false;
      controllerRef.current?.abort(new DOMException('Preview superseded.', 'AbortError'));
      controllerRef.current = null;
      revokePreviewUrl();
      setState({
        status: 'pending',
        selection,
        displayRange,
        anchor,
        progress: 0,
        timeEstimate: null,
      });
      waitAndLaunch(attempt, selection, displayRange, anchor);
    },
    [cancelDeferredFocus, isSourceInvalidated, revokePreviewUrl, waitAndLaunch]
  );

  const open = useCallback(
    (
      selection: ReviewFragmentSelection,
      anchor: HTMLElement | null = null,
      displayRange: QuickPreviewRange = { start: selection.start, end: selection.end },
      profiles?: PreviewComparison
    ) => {
      compare.current = profiles;
      startAttempt(selection, displayRange, anchor);
    },
    [startAttempt]
  );

  const cancel = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'pending') return;
    attemptRef.current++;
    userCancelledRef.current = true;
    controllerRef.current?.abort(new DOMException('Preview cancelled.', 'AbortError'));
    controllerRef.current = null;
    setState({
      status: 'cancelled',
      selection: current.selection,
      displayRange: current.displayRange,
      anchor: current.anchor,
    });
  }, []);

  const retry = useCallback(() => {
    const current = stateRef.current;
    if (current.status === 'closed' || current.status === 'pending') return;
    startAttempt(current.selection, current.displayRange, current.anchor);
  }, [startAttempt]);

  const resetPreview = useCallback(
    (reason: string) => {
      cancelDeferredFocus();
      attemptRef.current++;
      userCancelledRef.current = false;
      controllerRef.current?.abort(new DOMException(reason, 'AbortError'));
      controllerRef.current = null;
      revokePreviewUrl();
      compare.current = undefined;
      const closed: FragmentQuickPreviewState = { status: 'closed' };
      stateRef.current = closed;
      setState(closed);
    },
    [cancelDeferredFocus, revokePreviewUrl]
  );

  const invalidateForDeletion = useCallback(() => {
    invalidatedSourceRef.current = sourceFileRef.current;
    suppressFocusRestoreRef.current = true;
    activeSurfaceRef.current?.pause();
    activeSurfaceRef.current?.closeDialog();
    resetPreview('Preview invalidated by database deletion.');
  }, [resetPreview]);

  const close = useCallback(() => {
    suppressFocusRestoreRef.current = false;
    const pending = inFlightRef.current;
    resetPreview('Preview closed.');
    if (pending) {
      closeDrainRef.current = { attempt: attemptRef.current, pending };
    }
  }, [resetPreview]);

  const deferFocusRestore = useCallback(
    (target: HTMLElement, baselineActive: Element | null) => {
      const drain = closeDrainRef.current;
      if (
        !drain ||
        !mountedRef.current ||
        isSourceInvalidated() ||
        stateRef.current.status !== 'closed' ||
        attemptRef.current !== drain.attempt
      ) {
        return;
      }
      cancelDeferredFocus();
      const expectedAttempt = drain.attempt;
      const doc = target.ownerDocument;
      const win = doc.defaultView;
      let stopped = false;
      let observer: MutationObserver | null = null;
      let frameId: number | null = null;
      let detachListeners = () => {};

      const cleanup = () => {
        if (stopped) return;
        stopped = true;
        if (cancelFocusRestoreRef.current === cleanup) {
          cancelFocusRestoreRef.current = null;
        }
        detachListeners();
        observer?.disconnect();
        observer = null;
        if (frameId !== null) {
          win?.cancelAnimationFrame(frameId);
          frameId = null;
        }
      };

      const onUserInteraction = () => cleanup();
      const onFocusIn = (event: FocusEvent) => {
        if (event.target !== target) cleanup();
      };
      detachListeners = () => {
        doc.removeEventListener('pointerdown', onUserInteraction, true);
        doc.removeEventListener('keydown', onUserInteraction, true);
        doc.removeEventListener('focusin', onFocusIn, true);
      };

      const isStillOwned = () =>
        !stopped &&
        mountedRef.current &&
        !isSourceInvalidated() &&
        stateRef.current.status === 'closed' &&
        attemptRef.current === expectedAttempt &&
        canRestoreDeferredFocus(target, baselineActive);

      const tryFocus = (): boolean => {
        if (!isStillOwned()) {
          cleanup();
          return true;
        }
        if (isDisabledControl(target)) return false;
        cleanup();
        target.focus({ preventScroll: true });
        return true;
      };

      cancelFocusRestoreRef.current = cleanup;
      doc.addEventListener('pointerdown', onUserInteraction, true);
      doc.addEventListener('keydown', onUserInteraction, true);
      doc.addEventListener('focusin', onFocusIn, true);

      void drain.pending.then(() => {
        if (tryFocus()) return;
        if (typeof MutationObserver !== 'undefined') {
          observer = new MutationObserver(() => {
            tryFocus();
          });
          observer.observe(target, { attributes: true, attributeFilter: ['disabled'] });
        }
        if (win && typeof win.requestAnimationFrame === 'function') {
          let remainingFrames = 2;
          const onFrame = () => {
            frameId = null;
            if (tryFocus()) return;
            remainingFrames -= 1;
            if (remainingFrames > 0) {
              frameId = win.requestAnimationFrame(onFrame);
            } else {
              cleanup();
            }
          };
          frameId = win.requestAnimationFrame(onFrame);
        } else {
          cleanup();
        }
      });
    },
    [cancelDeferredFocus, isSourceInvalidated]
  );

  const dispose = useCallback(() => {
    mountedRef.current = false;
    resetPreview('Preview disposed.');
  }, [resetPreview]);

  const switchSample = useCallback(
    (side: 'A' | 'B') => {
      if (isSourceInvalidated()) return;
      setState((current) => {
        if (current.status !== 'ready' || !current.comparison || current.comparison.active === side)
          return current;
        const { status, selection, displayRange, anchor, comparison, ...previous } = current;
        return {
          status,
          selection,
          displayRange,
          anchor,
          ...comparison.other,
          comparison: { profiles: comparison.profiles, active: side, other: previous },
        };
      });
    },
    [isSourceInvalidated]
  );

  const triggerDownload = useCallback(() => {
    if (isSourceInvalidated()) return;
    const current = stateRef.current;
    if (current.status !== 'ready') return;
    const attempt = attemptRef.current;
    const { file, receipt, url } = current;
    const update = (downloadState: QuickPreviewDownloadState) => {
      if (attemptRef.current !== attempt || !mountedRef.current || isSourceInvalidated()) return;
      setState((value) => {
        if (value.status !== 'ready') return value;
        if (value.url === url) return { ...value, downloadState };
        const pair = value.comparison;
        if (pair?.other.url !== url) return value;
        return { ...value, comparison: { ...pair, other: { ...pair.other, downloadState } } };
      });
    };
    update('started');
    try {
      latestRef.current.download(file, receipt.filename, undefined, undefined, (outcome) => {
        if (outcome === 'interrupted') update('failed');
        else if (outcome === 'complete') update('complete');
      });
    } catch {
      update('failed');
    }
  }, [isSourceInvalidated]);

  useEffect(() => {
    mountedRef.current = true;
    suppressFocusRestoreRef.current = false;
    return dispose;
  }, [sourceFile, dispose]);

  useEffect(() => subscribeToDbDeletion(invalidateForDeletion), [invalidateForDeletion]);

  return {
    state,
    open,
    cancel,
    retry,
    close,
    download: triggerDownload,
    switchSample,
    deferFocusRestore,
    registerSurface,
    shouldRestoreFocus,
  };
}
