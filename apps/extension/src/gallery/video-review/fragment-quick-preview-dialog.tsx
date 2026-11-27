import '../../ui/compact-inspector-controls/inspector-surface.css';
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Download, Maximize, Minimize } from 'lucide-react';
import { getControlSecondaryButtonClassName } from '@sniptale/ui/control-language';
import { ProductModal, ProductModalFooter, ProductModalHeader } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { formatPreciseTime } from '../../composition/library-preview/time-format';
import { useLibraryFullscreen } from '../../composition/library-preview/viewport';
import { translate, useAppLocale } from '../../platform/i18n';
import { VideoExportTimeHint } from '../../ui/video-export/time-estimate';
import { reviewTimeLabel } from './controls';
import { REVIEW_CAMERA_REASON_LABEL, REVIEW_EXPORT_REASON_LABEL } from './edit-actions';
import { enhancementFailureDetail } from './use-export';
import type {
  FragmentQuickPreviewState,
  useFragmentQuickPreview,
} from './use-fragment-quick-preview';

type OpenQuickPreviewState = Exclude<FragmentQuickPreviewState, { status: 'closed' }>;
type ActiveQuickPreviewSurface = { pause(): void; closeDialog(): void };

type DialogProps = {
  state: OpenQuickPreviewState;
  onCancel(): void;
  onRetry(): void;
  onDownload(): void;
  onClose(): void;
  onDeferFocusRestore?: ((target: HTMLElement, baselineActive: Element | null) => void) | undefined;
  onRegisterSurface?: ((surface: ActiveQuickPreviewSurface | null) => void) | undefined;
  shouldRestoreFocus?: (() => boolean) | undefined;
};

/** Maps the Quick Preview workflow state to its top-layer modal. */
export function ReviewFragmentQuickPreviewDialog({
  preview,
}: {
  preview: ReturnType<typeof useFragmentQuickPreview>;
}) {
  if (preview.state.status === 'closed') return null;
  return (
    <FragmentQuickPreviewModal
      state={preview.state}
      onCancel={preview.cancel}
      onRetry={preview.retry}
      onDownload={preview.download}
      onClose={preview.close}
      onDeferFocusRestore={preview.deferFocusRestore}
      onRegisterSurface={preview.registerSurface}
      shouldRestoreFocus={preview.shouldRestoreFocus}
    />
  );
}

/** Playable top-layer dialog for a rendered fragment; owns native fullscreen and keyboard isolation. */
export function FragmentQuickPreviewModal(props: DialogProps) {
  useAppLocale();
  const {
    state,
    onCancel,
    onRetry,
    onDownload,
    onClose,
    onDeferFocusRestore,
    onRegisterSurface,
    shouldRestoreFocus,
  } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playbackFailureUrl, setPlaybackFailureUrl] = useState<string | null>(null);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const fullscreen = useLibraryFullscreen(setFullscreenFailed);
  const theme = useResolvedPortalTheme(state.anchor);
  const activeUrl = state.status === 'ready' ? state.url : null;
  const playbackFailed = activeUrl !== null && playbackFailureUrl === activeUrl;

  const failPlayback = () => {
    if (activeUrl) setPlaybackFailureUrl(activeUrl);
  };

  useQuickPreviewModal({
    dialog,
    video,
    anchor: state.anchor,
    fullscreen: fullscreen.fullscreen,
    exitFullscreen: fullscreen.exitFullscreen,
    onClose,
    onPlaybackFailed: failPlayback,
    onDeferFocusRestore,
    onRegisterSurface,
    shouldRestoreFocus,
  });

  const rangeLabel = `${reviewTimeLabel(state.displayRange.start)} – ${reviewTimeLabel(
    state.displayRange.end
  )}`;
  const title = `${translate('gallery.videoReview.quickPreviewTitle')} · ${rangeLabel}`;
  const canRetryBlocked =
    state.status === 'blocked' &&
    !state.reasons.some(
      (reason) => reason !== 'action-audio-resource' && reason !== 'asset-missing'
    );
  const showRetry = state.status === 'cancelled' || state.status === 'failed' || canRetryBlocked;

  const handleRetry = () => {
    setPlaybackFailureUrl(null);
    setFullscreenFailed(false);
    onRetry();
  };

  const handleFullscreenToggle = () => {
    setFullscreenFailed(false);
    if (fullscreen.fullscreen) void fullscreen.exitFullscreen();
    else fullscreen.enterFullscreen();
  };

  const fullscreenButtonClassName = `${getControlSecondaryButtonClassName({
    density: 'compact',
  })} inline-flex items-center gap-1.5`;

  return createPortal(
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label={title}
      data-theme={theme ?? undefined}
      data-ui="gallery.videoReview.quickPreview"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      className="sniptale-compact-workspace fixed inset-0 m-0 h-screen max-h-none w-screen max-w-none
        border-0 bg-transparent p-0 text-[var(--sniptale-color-text-primary)]"
    >
      <ProductModal
        onClose={onClose}
        width="min(960px, calc(100vw - 24px))"
        maxWidth="calc(100vw - 24px)"
        maxHeight="calc(100dvh - 24px)"
        dialogClassName="flex min-h-0 flex-col overflow-hidden"
        role="presentation"
      >
        <ProductModalHeader
          title={title}
          onClose={onClose}
          closeTitle={translate('common.actions.close')}
          compact
        />
        <div
          data-ui="gallery.videoReview.quickPreviewBody"
          className="min-h-0 flex-1 overflow-auto px-4 py-3"
          aria-busy={state.status === 'pending'}
        >
          <QuickPreviewBody
            state={state}
            video={video}
            fullscreen={fullscreen}
            playbackFailed={playbackFailed}
            fullscreenFailed={fullscreenFailed}
            onPlaybackError={failPlayback}
            onRetry={handleRetry}
            onExitFullscreen={() => {
              setFullscreenFailed(false);
              void fullscreen.exitFullscreen();
            }}
          />
        </div>
        <ProductModalFooter compact className="flex flex-wrap items-center justify-between gap-2">
          <div
            data-ui="gallery.videoReview.quickPreviewFooter"
            className="flex w-full flex-wrap items-center justify-between gap-2"
          >
            <div className="min-w-0 text-xs">
              {state.status === 'ready' &&
              (state.downloadState === 'started' || state.downloadState === 'complete') ? (
                <span role="status">{translate('gallery.preview.downloadStarted')}</span>
              ) : null}
              {state.status === 'ready' && state.downloadState === 'failed' ? (
                <span role="alert">
                  {translate('gallery.videoReview.quickPreviewDownloadFailed')}
                </span>
              ) : null}
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {state.status === 'pending' ? (
                <ProductActionButton compact tone="secondary" onClick={onCancel}>
                  {translate('gallery.videoReview.quickPreviewCancel')}
                </ProductActionButton>
              ) : null}
              {state.status === 'ready' ? (
                <>
                  <button
                    ref={fullscreen.fullscreen ? undefined : fullscreen.fullscreenButton}
                    type="button"
                    data-ui="gallery.videoReview.quickPreviewFullscreen"
                    className={fullscreenButtonClassName}
                    disabled={!fullscreen.fullscreen && !document.fullscreenEnabled}
                    onClick={handleFullscreenToggle}
                  >
                    <Maximize size={14} aria-hidden="true" />
                    <span>{translate('videoEditor.stage.enterFullscreen')}</span>
                  </button>
                  <ProductActionButton
                    compact
                    tone="primary"
                    data-ui="gallery.videoReview.quickPreviewDownload"
                    className="inline-flex items-center gap-1.5"
                    onClick={onDownload}
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>{translate('gallery.videoReview.quickPreviewDownload')}</span>
                  </ProductActionButton>
                  <ProductActionButton compact tone="secondary" onClick={onClose}>
                    {translate('common.actions.close')}
                  </ProductActionButton>
                </>
              ) : null}
              {state.status !== 'pending' && state.status !== 'ready' ? (
                <>
                  {showRetry ? (
                    <ProductActionButton compact tone="primary" onClick={handleRetry}>
                      {translate('gallery.videoReview.retry')}
                    </ProductActionButton>
                  ) : null}
                  <ProductActionButton compact tone="secondary" onClick={onClose}>
                    {translate('common.actions.close')}
                  </ProductActionButton>
                </>
              ) : null}
            </div>
          </div>
        </ProductModalFooter>
      </ProductModal>
    </dialog>,
    resolveThemeSafePortalTarget(state.anchor)
  );
}

function QuickPreviewBody({
  state,
  video,
  fullscreen,
  playbackFailed,
  fullscreenFailed,
  onPlaybackError,
  onRetry,
  onExitFullscreen,
}: {
  state: OpenQuickPreviewState;
  video: RefObject<HTMLVideoElement | null>;
  fullscreen: ReturnType<typeof useLibraryFullscreen>;
  playbackFailed: boolean;
  fullscreenFailed: boolean;
  onPlaybackError(): void;
  onRetry(): void;
  onExitFullscreen(): void;
}) {
  if (state.status === 'pending') {
    return (
      <div className="space-y-3 py-4">
        <p role="status" className="text-sm">
          {`${translate('gallery.videoReview.quickPreviewPreparing')} ${state.progress}%`}
        </p>
        <div
          role="progressbar"
          aria-label={translate('gallery.videoReview.quickPreviewPreparing')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={state.progress}
          className="h-1.5 overflow-hidden rounded-sm bg-[var(--sniptale-color-border-soft)]"
        >
          <div
            className="h-full bg-[var(--sniptale-color-accent)]"
            style={{ width: `${state.progress}%` }}
          />
        </div>
        <VideoExportTimeHint
          estimate={state.timeEstimate}
          active
          finishing={state.progress >= 100}
        />
      </div>
    );
  }

  if (state.status === 'cancelled') {
    return (
      <p role="status" className="py-4 text-sm">
        {translate('gallery.videoReview.quickPreviewCancelled')}
      </p>
    );
  }

  if (state.status === 'blocked') {
    return (
      <div
        role="alert"
        className="space-y-1.5 py-4 text-sm"
        data-ui="gallery.videoReview.quickPreviewBlockers"
      >
        <p>
          {translate('gallery.videoReview.exportAdvancedUnavailable')}{' '}
          {state.reasons
            .filter((reason) => reason !== 'camera-follow' || !state.cameraConflicts.length)
            .map((blocker) => translate(REVIEW_EXPORT_REASON_LABEL[blocker]))
            .join(' · ')}
        </p>
        {state.cameraConflicts.map((conflict) => (
          <p key={`${conflict.regionId}:${conflict.time}:${conflict.reason}`}>
            {translate('gallery.videoReview.cameraConflictLocation')
              .replace('{start}', formatPreciseTime(conflict.interval.start))
              .replace('{end}', formatPreciseTime(conflict.interval.end))
              .replace('{time}', formatPreciseTime(conflict.time))}{' '}
            {translate(REVIEW_CAMERA_REASON_LABEL[conflict.reason])}
          </p>
        ))}
      </div>
    );
  }

  if (state.status === 'failed') {
    return (
      <p role="alert" className="py-4 text-sm">
        {state.failureCode
          ? enhancementFailureDetail(state.failureCode)
          : translate('gallery.videoReview.quickPreviewFailed')}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div
        ref={fullscreen.frame}
        data-ui="gallery.videoReview.quickPreviewStage"
        className={
          fullscreen.fullscreen
            ? 'relative flex h-full w-full flex-col bg-black'
            : 'relative flex flex-col overflow-hidden rounded bg-black'
        }
      >
        <QuickPreviewVideo
          key={state.url}
          video={video}
          url={state.url}
          fullscreen={fullscreen.fullscreen}
          onError={onPlaybackError}
        />
        {fullscreen.fullscreen ? (
          <button
            ref={fullscreen.fullscreenButton}
            type="button"
            data-ui="gallery.videoReview.quickPreviewExitFullscreen"
            aria-label={translate('videoEditor.stage.exitFullscreen')}
            title={translate('videoEditor.stage.exitFullscreen')}
            className={`${getControlSecondaryButtonClassName({
              density: 'compact',
            })} absolute right-3 top-3 z-20 inline-flex items-center gap-1.5
              !bg-[var(--sniptale-color-surface-panel)]`}
            onClick={onExitFullscreen}
          >
            <Minimize size={14} aria-hidden="true" />
            <span>{translate('videoEditor.stage.exitFullscreen')}</span>
          </button>
        ) : null}
      </div>
      {playbackFailed ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>{translate('gallery.videoReview.presentationPreviewPlayFailed')}</span>
          <ProductActionButton compact tone="secondary" onClick={onRetry}>
            {translate('gallery.videoReview.retry')}
          </ProductActionButton>
        </div>
      ) : null}
      {fullscreenFailed ? (
        <p role="alert" className="text-xs">
          {translate('gallery.videoReview.fullscreenFailed')}
        </p>
      ) : null}
    </div>
  );
}

/** Pauses video before replacement or unmount; URL ownership remains in the workflow hook. */
function QuickPreviewVideo({
  video,
  url,
  fullscreen,
  onError,
}: {
  video: RefObject<HTMLVideoElement | null>;
  url: string;
  fullscreen: boolean;
  onError(): void;
}) {
  useLayoutEffect(() => {
    const clip = video.current;
    return () => clip?.pause();
  }, [video]);
  return (
    <video
      ref={video}
      src={url}
      data-ui="gallery.videoReview.quickPreviewVideo"
      controls
      controlsList="nodownload nofullscreen"
      playsInline
      preload="metadata"
      onError={onError}
      className={
        fullscreen
          ? 'block h-full min-h-0 w-full flex-1 bg-black object-contain'
          : 'block w-full bg-black object-contain'
      }
      style={fullscreen ? undefined : { maxHeight: 'min(56dvh, 520px)' }}
    />
  );
}

function isDisabledElement(element: HTMLElement): boolean {
  try {
    return element.matches(':disabled');
  } catch {
    return 'disabled' in element && element.disabled === true;
  }
}

/** Isolates native modal events, prioritizes fullscreen exit on Escape, and restores trigger focus. */
function useQuickPreviewModal(args: {
  dialog: RefObject<HTMLDialogElement | null>;
  video: RefObject<HTMLVideoElement | null>;
  anchor: HTMLElement | null;
  fullscreen: boolean;
  exitFullscreen(): Promise<boolean>;
  onClose(): void;
  onPlaybackFailed(): void;
  onDeferFocusRestore?: ((target: HTMLElement, baselineActive: Element | null) => void) | undefined;
  onRegisterSurface?: ((surface: ActiveQuickPreviewSurface | null) => void) | undefined;
  shouldRestoreFocus?: (() => boolean) | undefined;
}) {
  const { dialog, video } = args;
  const latest = useRef(args);
  latest.current = args;
  const restoreFocus = useCallback(
    (trigger: Element | null) => {
      const target = latest.current.anchor?.isConnected
        ? latest.current.anchor
        : trigger instanceof HTMLElement && trigger.isConnected
          ? trigger
          : null;
      if (!target) return;
      target.focus({ preventScroll: true });
      if (document.activeElement !== target && isDisabledElement(target)) {
        const active = document.activeElement;
        const baseline = active && dialog.current?.contains(active) ? null : active;
        latest.current.onDeferFocusRestore?.(target, baseline);
      }
    },
    [dialog]
  );

  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    const isFullscreenInside = () =>
      latest.current.fullscreen ||
      (!!document.fullscreenElement && !!element?.contains(document.fullscreenElement));

    const handleDismiss = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      if (isFullscreenInside()) void latest.current.exitFullscreen();
      else latest.current.onClose();
    };

    const keydown = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        handleDismiss(event);
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (
        event.key !== ' ' ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        target?.closest(
          'input,textarea,select,button,[role="button"],video,[contenteditable]:not([contenteditable="false"])'
        )
      )
        return;
      const clip = video.current;
      if (!clip) return;
      event.preventDefault();
      if (event.repeat) return;
      if (clip.paused) {
        void clip.play().catch(() => {
          if (video.current === clip) latest.current.onPlaybackFailed();
        });
      } else {
        clip.pause();
      }
    };

    const closeDialog = () => {
      if (document.fullscreenElement && element?.contains(document.fullscreenElement)) {
        void document.exitFullscreen?.().catch(() => undefined);
      }
      element?.close();
    };
    latest.current.onRegisterSurface?.({
      pause: () => video.current?.pause(),
      closeDialog,
    });
    const keyup = (event: KeyboardEvent) => event.stopPropagation();
    element?.addEventListener('cancel', handleDismiss);
    element?.addEventListener('keydown', keydown);
    element?.addEventListener('keyup', keyup);
    element?.showModal();
    element?.focus({ preventScroll: true });

    return () => {
      latest.current.onRegisterSurface?.(null);
      element?.removeEventListener('cancel', handleDismiss);
      element?.removeEventListener('keydown', keydown);
      element?.removeEventListener('keyup', keyup);
      closeDialog();
      if (latest.current.shouldRestoreFocus?.() ?? true) {
        restoreFocus(trigger);
      }
    };
  }, [dialog, video, restoreFocus]);
}
