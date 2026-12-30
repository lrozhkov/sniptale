import '../../ui/compact-inspector-controls/inspector-surface.css';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Download } from 'lucide-react';
import { ProductModal, ProductModalFooter, ProductModalHeader } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { formatPreciseTime } from '../library-preview/time-format';
import { PreviewVideo, type PreviewVideoHandle } from '../library-preview/video-player';
import { translate, useAppLocale } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { formatBytes } from '../../platform/i18n/format-bytes';
import { VideoExportTimeHint } from '../../ui/video-export/time-estimate';
import { reviewTimeLabel } from './controls';
import {
  REVIEW_CAMERA_REASON_LABEL,
  REVIEW_EXPORT_REASON_LABEL,
  trialDescription,
} from './edit-actions';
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
/** First-frame estimate including header, player control deck, and footer; measured before paint. */
const CHROME_ESTIMATE: QuickPreviewChrome = { x: 26, y: 184 };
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
  video: RefObject<HTMLVideoElement | null>;
}) {
  const { url, fullscreen, contentKey, body, video } = args;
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
    const videoNode = video.current;
    const modal = bodyNode?.parentElement;
    if (!bodyNode || !videoNode || !modal) return;
    const viewportNode = videoViewport(videoNode);
    const original = viewportNode.dataset['scale'] === 'original';
    const style = getComputedStyle(bodyNode);
    const paddingX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const modalBox = modal.getBoundingClientRect();
    // At 1:1, only the visible scroll viewport contributes to the modal height.
    const videoBox = (original ? viewportNode : videoNode).getBoundingClientRect();
    const next = {
      x: Math.max(0, Math.ceil(modalBox.width - bodyNode.clientWidth + paddingX)),
      y: Math.max(
        0,
        Math.ceil(modalBox.height - bodyNode.clientHeight + bodyNode.scrollHeight - videoBox.height)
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
    video,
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
  onSwitch?: ((side: 'A' | 'B') => void) | undefined;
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
      onSwitch={preview.switchSample}
      onClose={preview.close}
      onDeferFocusRestore={preview.deferFocusRestore}
      onRegisterSurface={preview.registerSurface}
      shouldRestoreFocus={preview.shouldRestoreFocus}
    />
  );
}

function videoViewport(video: HTMLVideoElement) {
  return video.closest<HTMLElement>('[data-ui="gallery.preview.player.viewport"]') ?? video;
}

/** Carry the comparison point across disposable media elements. Never resume playback automatically. */
function useComparisonPosition(video: RefObject<HTMLVideoElement | null>, url: string | null) {
  const [fit, setFit] = useState(false);
  const position = useRef<{
    time: number;
    volume: number;
    muted: boolean;
    rate: number;
    left: number;
    top: number;
  } | null>(null);
  const capture = () => {
    const element = video.current;
    if (!element || element.readyState < 1) return;
    element.pause();
    const viewport = videoViewport(element);
    position.current = {
      time: element.currentTime,
      volume: element.volume,
      muted: element.muted,
      rate: element.playbackRate,
      left: viewport.scrollLeft / Math.max(1, viewport.scrollWidth - viewport.clientWidth),
      top: viewport.scrollTop / Math.max(1, viewport.scrollHeight - viewport.clientHeight),
    };
  };
  const restore = useCallback(
    (duration: number) => {
      const target = position.current;
      const element = video.current;
      if (!target || !element || element.getAttribute('src') !== url) return;
      position.current = null;
      element.volume = target.volume;
      element.muted = target.muted;
      element.playbackRate = target.rate;
      element.currentTime = Math.min(target.time, duration);
      const viewport = videoViewport(element);
      viewport.scrollLeft = target.left * Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      viewport.scrollTop = target.top * Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    },
    [url, video]
  );
  const reset = () => {
    position.current = null;
    setFit(false);
  };
  return { fit, setFit, capture, restore, reset };
}

/** Playable top-layer dialog for a rendered fragment; owns modal lifecycle and keyboard isolation. */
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
  const playback = useRef<PreviewVideoHandle | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [playbackFailureUrl, setPlaybackFailureUrl] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const theme = useResolvedPortalTheme(state.anchor);
  const activeUrl = state.status === 'ready' ? state.url : null;
  const pair = state.status === 'ready' ? state.comparison : undefined;
  const position = useComparisonPosition(video, activeUrl);
  const playbackFailed = activeUrl !== null && playbackFailureUrl === activeUrl;
  const { layout, onIntrinsicSize } = useQuickPreviewLayout({
    url: activeUrl,
    hint: state.status === 'ready' ? state.outputDimensions : undefined,
    fullscreen: isFullscreen,
    contentKey: `${locale}:${position.fit}:${playbackFailed}:${
      state.status === 'ready' ? state.downloadState : state.status
    }`,
    body,
    video,
  });

  const failPlayback = useCallback(() => {
    if (activeUrl) setPlaybackFailureUrl(activeUrl);
  }, [activeUrl]);

  const registerPlayback = useCallback((controls: PreviewVideoHandle | null) => {
    playback.current = controls;
  }, []);

  const exitFullscreen = useCallback(async () => {
    if (playback.current) {
      await playback.current.exitFullscreen();
      return;
    }
    if (document.fullscreenElement && dialog.current?.contains(document.fullscreenElement)) {
      await document.exitFullscreen?.().catch(() => undefined);
    }
  }, []);

  useQuickPreviewModal({
    dialog,
    video,
    playback,
    anchor: state.anchor,
    fullscreen: isFullscreen,
    exitFullscreen,
    onPlaybackFailed: failPlayback,
    onDeferFocusRestore,
    onRegisterSurface,
    shouldRestoreFocus,
  });

  const rangeLabel = `${reviewTimeLabel(state.displayRange.start)} – ${reviewTimeLabel(
    state.displayRange.end
  )}`;
  const titleText = translate(
    pair ? 'gallery.videoReview.renderProfile.comparison' : 'gallery.videoReview.quickPreviewTitle'
  );
  const title = `${titleText} · ${rangeLabel}`;
  const headerTitle = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
      <span className="text-[15px] font-medium leading-5 text-[var(--sniptale-color-text-primary)]">
        {titleText}
      </span>
      <span
        data-ui="gallery.videoReview.quickPreviewInterval"
        className="inline-flex items-center rounded-[4px] bg-[var(--sniptale-color-surface-hover)]
          px-2 py-0.5 text-[12px] font-normal leading-4 tabular-nums
          text-[var(--sniptale-color-text-secondary)]"
      >
        {rangeLabel}
      </span>
    </div>
  );
  const canRetryBlocked =
    state.status === 'blocked' &&
    !state.reasons.some(
      (reason) =>
        reason !== 'action-audio-resource' &&
        reason !== 'asset-missing' &&
        reason !== 'font-unavailable'
    );
  const showRetry = state.status === 'cancelled' || state.status === 'failed' || canRetryBlocked;
  const showFooter = state.status === 'pending' || state.status === 'ready' || showRetry;
  const sourceSize = layout?.source ?? null;
  const scalePercent =
    pair && !position.fit
      ? 100
      : layout && layout.video.scale < 1
        ? Math.floor(layout.video.scale * 100)
        : null;

  const handleRetry = () => {
    position.reset();
    setPlaybackFailureUrl(null);
    onRetry();
  };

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
        closeOnBackdrop={false}
        width={
          state.status === 'ready' && layout ? `${layout.modalWidth}px` : COMPACT_MODAL_WIDTH_CSS
        }
        maxWidth={`calc(100vw - ${MODAL_VIEWPORT_INSET}px)`}
        maxHeight={`calc(100dvh - ${MODAL_VIEWPORT_INSET}px)`}
        dialogClassName="flex min-h-0 flex-col overflow-hidden"
        role="presentation"
      >
        <ProductModalHeader
          title={headerTitle}
          onClose={onClose}
          closeTitle={translate('common.actions.close')}
          compact
        />
        <div
          ref={body}
          data-ui="gallery.videoReview.quickPreviewBody"
          className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden ${
            state.status === 'ready' ? 'px-3 py-0' : 'px-4 py-2'
          }`}
          aria-busy={state.status === 'pending'}
        >
          {pair && state.status === 'ready' && (
            <div
              data-ui="gallery.videoReview.comparison"
              className="flex flex-wrap items-center gap-2 pb-2 text-xs"
            >
              <div className="min-w-0 flex-1 basis-44">
                <SegmentedRow<'A' | 'B'>
                  ariaLabel={titleText}
                  value={pair.active}
                  columns={2}
                  options={(['A', 'B'] as const).map((value) => ({
                    value,
                    label:
                      value +
                      ' · ' +
                      formatBytes((value === pair.active ? state.file : pair.other.file).size),
                  }))}
                  onChange={(value) => {
                    if (value === pair.active) return;
                    position.capture();
                    props.onSwitch?.(value);
                  }}
                />
              </div>
              <span className="min-w-0">{trialDescription(pair.profiles)}</span>
            </div>
          )}
          <QuickPreviewBody
            state={state}
            position={pair ? position : undefined}
            video={video}
            videoSize={layout?.video ?? null}
            playbackFailed={playbackFailed}
            onPlaybackError={failPlayback}
            onIntrinsicSize={onIntrinsicSize}
            onFullscreenChange={setIsFullscreen}
            onRegisterPlayback={registerPlayback}
            onRetry={handleRetry}
          />
        </div>
        {showFooter ? (
          <ProductModalFooter compact className="flex flex-wrap items-center justify-between gap-2">
            <div
              data-ui="gallery.videoReview.quickPreviewFooter"
              className="flex w-full flex-wrap items-center justify-between gap-3"
            >
              <div
                data-ui="gallery.videoReview.quickPreviewMeta"
                className="min-w-0 truncate text-[13px] leading-5 text-[var(--sniptale-color-text-secondary)]"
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
                  <ProductActionButton
                    tone="primary"
                    data-ui="gallery.videoReview.quickPreviewDownload"
                    className="inline-flex !h-9 !min-h-9 items-center gap-2 !px-4 !text-[13px] !font-medium"
                    onClick={onDownload}
                  >
                    <Download size={16} aria-hidden="true" />
                    <span>{translate('gallery.videoReview.quickPreviewDownload')}</span>
                  </ProductActionButton>
                ) : null}
                {showRetry ? (
                  <ProductActionButton compact tone="primary" onClick={handleRetry}>
                    {translate('gallery.videoReview.retry')}
                  </ProductActionButton>
                ) : null}
              </div>
            </div>
          </ProductModalFooter>
        ) : null}
      </ProductModal>
    </dialog>,
    resolveThemeSafePortalTarget(state.anchor)
  );
}

function QuickPreviewBody({
  state,
  position,
  video,
  videoSize,
  playbackFailed,
  onPlaybackError,
  onIntrinsicSize,
  onFullscreenChange,
  onRegisterPlayback,
  onRetry,
}: {
  state: OpenQuickPreviewState;
  position: ReturnType<typeof useComparisonPosition> | undefined;
  video: RefObject<HTMLVideoElement | null>;
  videoSize: QuickPreviewDimensions | null;
  playbackFailed: boolean;
  onPlaybackError(): void;
  onIntrinsicSize(url: string, width: number, height: number): void;
  onFullscreenChange(fullscreen: boolean): void;
  onRegisterPlayback(controls: PreviewVideoHandle | null): void;
  onRetry(): void;
}) {
  if (state.status === 'pending') {
    return (
      <div className="space-y-3 py-3">
        <p role="status" className="text-sm">
          {`${translate('gallery.videoReview.quickPreviewPreparing')} ${state.progress}%`}
        </p>
        <div
          role="progressbar"
          aria-label={translate('gallery.videoReview.quickPreviewPreparing')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={state.progress}
          className="h-1.5 overflow-hidden rounded-full bg-[var(--sniptale-color-border-soft)]"
        >
          <div
            className="h-full bg-[var(--sniptale-color-text-secondary)]"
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
      <p role="status" className="py-3 text-sm">
        {translate('gallery.videoReview.quickPreviewCancelled')}
      </p>
    );
  }

  if (state.status === 'blocked') {
    return (
      <div
        role="alert"
        className="space-y-1.5 py-3 text-sm"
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
      <p role="alert" className="py-3 text-sm">
        {state.failureCode
          ? enhancementFailureDetail(state.failureCode)
          : translate('gallery.videoReview.quickPreviewFailed')}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div
        data-ui="gallery.videoReview.quickPreviewStage"
        className="w-full overflow-hidden rounded-[6px] bg-[var(--sniptale-color-surface-canvas)]"
      >
        <PreviewVideo
          key={state.url}
          src={state.url}
          surface="modal"
          videoSize={videoSize}
          videoDataUi="gallery.videoReview.quickPreviewVideo"
          videoRef={video}
          initialFit={position?.fit}
          onFitChange={position?.setFit}
          onDuration={position?.restore}
          onMediaError={onPlaybackError}
          onIntrinsicSize={onIntrinsicSize}
          onFullscreenChange={onFullscreenChange}
          onRegisterPlayback={onRegisterPlayback}
        />
      </div>
      {playbackFailed ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>{translate('gallery.videoReview.presentationPreviewPlayFailed')}</span>
          <ProductActionButton compact tone="secondary" onClick={onRetry}>
            {translate('gallery.videoReview.retry')}
          </ProductActionButton>
        </div>
      ) : null}
    </div>
  );
}

function isDisabledElement(element: HTMLElement): boolean {
  try {
    return element.matches(':disabled');
  } catch {
    return 'disabled' in element && element.disabled === true;
  }
}

/**
 * Isolates native modal events, blocks Escape/cancel dismissal while exiting fullscreen first,
 * and restores trigger focus.
 */
function useQuickPreviewModal(args: {
  dialog: RefObject<HTMLDialogElement | null>;
  video: RefObject<HTMLVideoElement | null>;
  playback: RefObject<PreviewVideoHandle | null>;
  anchor: HTMLElement | null;
  fullscreen: boolean;
  exitFullscreen(): Promise<void>;
  onPlaybackFailed(): void;
  onDeferFocusRestore?: ((target: HTMLElement, baselineActive: Element | null) => void) | undefined;
  onRegisterSurface?: ((surface: ActiveQuickPreviewSurface | null) => void) | undefined;
  shouldRestoreFocus?: (() => boolean) | undefined;
}) {
  const { dialog, video, playback } = args;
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

    const handleEscapeOrCancel = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      if (isFullscreenInside()) void latest.current.exitFullscreen();
    };

    const keydown = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        handleEscapeOrCancel(event);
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
      pause: () => (playback.current ? playback.current.pause() : video.current?.pause()),
      closeDialog,
    });
    const keyup = (event: KeyboardEvent) => event.stopPropagation();
    element?.addEventListener('cancel', handleEscapeOrCancel);
    element?.addEventListener('keydown', keydown);
    element?.addEventListener('keyup', keyup);
    element?.showModal();
    element?.focus({ preventScroll: true });

    return () => {
      latest.current.onRegisterSurface?.(null);
      element?.removeEventListener('cancel', handleEscapeOrCancel);
      element?.removeEventListener('keydown', keydown);
      element?.removeEventListener('keyup', keyup);
      closeDialog();
      if (latest.current.shouldRestoreFocus?.() ?? true) {
        restoreFocus(trigger);
      }
    };
  }, [dialog, video, playback, restoreFocus]);
}
