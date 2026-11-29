import '../../ui/compact-inspector-controls/inspector-surface.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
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
  QuickPreviewDimensions,
  useFragmentQuickPreview,
} from './use-fragment-quick-preview';

type OpenQuickPreviewState = Exclude<FragmentQuickPreviewState, { status: 'closed' }>;
type ActiveQuickPreviewSurface = { pause(): void; closeDialog(): void };
type QuickPreviewChrome = { x: number; y: number };
type IntrinsicVideoSize = QuickPreviewDimensions & { url: string };

/** Viewport inset on each axis: 12px on every side, matching the modal max bounds. */
const MODAL_VIEWPORT_INSET = 24;
const COMPACT_MODAL_WIDTH = 480;
const COMPACT_MODAL_WIDTH_CSS = `min(${COMPACT_MODAL_WIDTH}px, calc(100vw - ${MODAL_VIEWPORT_INSET}px))`;
/** First-frame estimate only; measured in a layout effect before paint. */
const CHROME_ESTIMATE: QuickPreviewChrome = { x: 34, y: 124 };
/** Bounds re-measurement when footer wrapping changes with the modal width. */
const MAX_CHROME_PASSES = 4;

function positiveDimensions(
  value: Partial<QuickPreviewDimensions> | null | undefined
): QuickPreviewDimensions | null {
  const width = value?.width;
  const height = value?.height;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

/** Geometric contain inside the available CSS box, never scaled above 100%. */
export function resolveQuickPreviewVideoSize(
  source: QuickPreviewDimensions,
  available: QuickPreviewDimensions
) {
  const scale = Math.max(
    0,
    Math.min(1, available.width / source.width, available.height / source.height)
  );
  // Epsilon keeps exact fits (e.g. 1000 / 1280 * 1280) from flooring one pixel short.
  const fit = (length: number) => Math.max(1, Math.floor(length * scale + 1e-6));
  return { width: fit(source.width), height: fit(source.height), scale };
}

/** Sizes the ready modal around the contained video inside the inset viewport. */
export function resolveQuickPreviewModalLayout(args: {
  source: QuickPreviewDimensions;
  viewport: QuickPreviewDimensions;
  chrome: QuickPreviewChrome;
}) {
  const maxWidth = Math.max(0, args.viewport.width - MODAL_VIEWPORT_INSET);
  const maxHeight = Math.max(0, args.viewport.height - MODAL_VIEWPORT_INSET);
  const video = resolveQuickPreviewVideoSize(args.source, {
    width: maxWidth - args.chrome.x,
    height: maxHeight - args.chrome.y,
  });
  const modalWidth = Math.min(
    maxWidth,
    Math.max(Math.min(COMPACT_MODAL_WIDTH, maxWidth), video.width + args.chrome.x)
  );
  return { source: args.source, video, modalWidth };
}

function readViewport(): QuickPreviewDimensions {
  return { width: window.innerWidth, height: window.innerHeight };
}

/**
 * Presentation-only geometry for the ready preview. Decoded intrinsic size wins over the
 * admitted output hint; chrome is measured from the rendered modal instead of CSS constants.
 */
function useQuickPreviewLayout(args: {
  url: string | null;
  hint: QuickPreviewDimensions | undefined;
  fullscreen: boolean;
  /** Changes when body or footer content can change the measured chrome. */
  contentKey: string;
  body: RefObject<HTMLDivElement | null>;
  stage: RefObject<HTMLDivElement | null>;
}) {
  const { url, fullscreen, contentKey, body, stage } = args;
  const [viewport, setViewport] = useState(readViewport);
  const [chrome, setChrome] = useState<QuickPreviewChrome | null>(null);
  const [intrinsic, setIntrinsic] = useState<IntrinsicVideoSize | null>(null);
  const decoded = intrinsic && intrinsic.url === url ? intrinsic : null;
  const source = url ? (positiveDimensions(decoded) ?? positiveDimensions(args.hint)) : null;
  const layout = source
    ? resolveQuickPreviewModalLayout({ source, viewport, chrome: chrome ?? CHROME_ESTIMATE })
    : null;
  const passes = useRef(0);

  useEffect(() => {
    // Fullscreen resizes are ignored so the windowed modal keeps its geometry for restore.
    const onResize = () => {
      if (!document.fullscreenElement) setViewport(readViewport());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useLayoutEffect(() => {
    passes.current = 0;
  }, [url, contentKey, viewport.width, viewport.height, source?.width, source?.height]);

  useLayoutEffect(() => {
    if (!url || fullscreen) return;
    const current = readViewport();
    if (current.width !== viewport.width || current.height !== viewport.height) {
      setViewport(current);
      return;
    }
    const bodyNode = body.current;
    const stageNode = stage.current;
    const modal = bodyNode?.parentElement;
    if (!bodyNode || !stageNode || !modal) return;
    const style = getComputedStyle(bodyNode);
    const paddingX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const modalBox = modal.getBoundingClientRect();
    const stageBox = stageNode.getBoundingClientRect();
    const next = {
      x: Math.max(0, Math.ceil(modalBox.width - bodyNode.clientWidth + paddingX)),
      y: Math.max(
        0,
        Math.ceil(modalBox.height - bodyNode.clientHeight + bodyNode.scrollHeight - stageBox.height)
      ),
    };
    if (chrome && chrome.x === next.x && chrome.y === next.y) return;
    if (passes.current >= MAX_CHROME_PASSES) return;
    passes.current += 1;
    setChrome(next);
  }, [
    url,
    fullscreen,
    contentKey,
    viewport.width,
    viewport.height,
    source?.width,
    source?.height,
    chrome,
    body,
    stage,
  ]);

  const onIntrinsicSize = useCallback((videoUrl: string, width: number, height: number) => {
    if (!positiveDimensions({ width, height })) return;
    setIntrinsic((value) =>
      value?.url === videoUrl && value.width === width && value.height === height
        ? value
        : { url: videoUrl, width, height }
    );
  }, []);

  return { layout, onIntrinsicSize };
}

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
  const locale = useAppLocale();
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
  const body = useRef<HTMLDivElement>(null);
  const [playbackFailureUrl, setPlaybackFailureUrl] = useState<string | null>(null);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const fullscreen = useLibraryFullscreen(setFullscreenFailed);
  const theme = useResolvedPortalTheme(state.anchor);
  const activeUrl = state.status === 'ready' ? state.url : null;
  const playbackFailed = activeUrl !== null && playbackFailureUrl === activeUrl;
  const { layout, onIntrinsicSize } = useQuickPreviewLayout({
    url: activeUrl,
    hint: state.status === 'ready' ? state.outputDimensions : undefined,
    fullscreen: fullscreen.fullscreen,
    contentKey: `${locale}:${playbackFailed}:${fullscreenFailed}:${
      state.status === 'ready' ? state.downloadState : state.status
    }`,
    body,
    stage: fullscreen.frame,
  });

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
  const sourceSize = layout?.source ?? null;
  const scalePercent =
    layout && layout.video.scale < 1 ? Math.floor(layout.video.scale * 100) : null;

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
        width={
          state.status === 'ready' && layout ? `${layout.modalWidth}px` : COMPACT_MODAL_WIDTH_CSS
        }
        maxWidth={`calc(100vw - ${MODAL_VIEWPORT_INSET}px)`}
        maxHeight={`calc(100dvh - ${MODAL_VIEWPORT_INSET}px)`}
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
          ref={body}
          data-ui="gallery.videoReview.quickPreviewBody"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-3"
          aria-busy={state.status === 'pending'}
        >
          <QuickPreviewBody
            state={state}
            video={video}
            fullscreen={fullscreen}
            videoSize={layout?.video ?? null}
            playbackFailed={playbackFailed}
            fullscreenFailed={fullscreenFailed}
            onPlaybackError={failPlayback}
            onIntrinsicSize={onIntrinsicSize}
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
            <div
              data-ui="gallery.videoReview.quickPreviewMeta"
              className="min-w-0 truncate text-xs"
            >
              {state.status === 'ready' &&
              (state.downloadState === 'started' || state.downloadState === 'complete') ? (
                <span role="status">{translate('gallery.preview.downloadStarted')}</span>
              ) : state.status === 'ready' && state.downloadState === 'failed' ? (
                <span role="alert">
                  {translate('gallery.videoReview.quickPreviewDownloadFailed')}
                </span>
              ) : state.status === 'ready' && sourceSize ? (
                <span className="tabular-nums">
                  {`${sourceSize.width}×${sourceSize.height}`}
                  {scalePercent !== null ? ` · ${scalePercent}%` : ''}
                </span>
              ) : null}
            </div>
            <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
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
                </>
              ) : null}
              {state.status !== 'pending' && state.status !== 'ready' ? (
                showRetry ? (
                  <ProductActionButton compact tone="primary" onClick={handleRetry}>
                    {translate('gallery.videoReview.retry')}
                  </ProductActionButton>
                ) : (
                  <ProductActionButton compact tone="secondary" onClick={onClose}>
                    {translate('common.actions.close')}
                  </ProductActionButton>
                )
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
  videoSize,
  playbackFailed,
  fullscreenFailed,
  onPlaybackError,
  onIntrinsicSize,
  onRetry,
  onExitFullscreen,
}: {
  state: OpenQuickPreviewState;
  video: RefObject<HTMLVideoElement | null>;
  fullscreen: ReturnType<typeof useLibraryFullscreen>;
  videoSize: QuickPreviewDimensions | null;
  playbackFailed: boolean;
  fullscreenFailed: boolean;
  onPlaybackError(): void;
  onIntrinsicSize(url: string, width: number, height: number): void;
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
            : videoSize
              ? 'relative mx-auto flex w-fit max-w-full flex-col overflow-hidden rounded bg-black'
              : 'relative flex flex-col overflow-hidden rounded bg-black'
        }
      >
        <QuickPreviewVideo
          key={state.url}
          video={video}
          url={state.url}
          fullscreen={fullscreen.fullscreen}
          size={videoSize}
          onError={onPlaybackError}
          onIntrinsicSize={onIntrinsicSize}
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
  size,
  onError,
  onIntrinsicSize,
}: {
  video: RefObject<HTMLVideoElement | null>;
  url: string;
  fullscreen: boolean;
  size: QuickPreviewDimensions | null;
  onError(): void;
  onIntrinsicSize(url: string, width: number, height: number): void;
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
      onLoadedMetadata={(event) =>
        onIntrinsicSize(url, event.currentTarget.videoWidth, event.currentTarget.videoHeight)
      }
      className={
        fullscreen
          ? 'block h-full min-h-0 w-full flex-1 bg-black object-contain'
          : size
            ? 'block max-w-none bg-black object-contain'
            : 'block w-full bg-black object-contain'
      }
      style={
        fullscreen
          ? undefined
          : size
            ? { width: `${size.width}px`, height: `${size.height}px` }
            : { maxHeight: `calc(100dvh - ${MODAL_VIEWPORT_INSET + CHROME_ESTIMATE.y}px)` }
      }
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
