import { Play } from 'lucide-react';
import { useVideoViewport } from './video-viewport';
import { usePlaybackSpaceShortcut } from './shortcuts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { translate, useAppLocale } from '../../platform/i18n';
import { VideoControls } from './video-controls';
import type { PlayerControlsModel } from './video-player-controller';
import { useVideoPlayer } from './video-playback';
import { useVideoControlsVisibility } from './video-controls-visibility';
import './video-player.css';

export interface PreviewVideoHandle {
  pause(): void;
  exitFullscreen(): Promise<void>;
}

interface PreviewVideoProps {
  src: string;
  surface?: 'stage' | 'modal';
  showScaleToggle?: boolean;
  initialFit?: boolean | undefined;
  onFitChange?: ((fit: boolean) => void) | undefined;
  videoSize?: { width: number; height: number } | null;
  videoDataUi?: string | undefined;
  videoRef?: RefObject<HTMLVideoElement | null> | undefined;
  spacePlayback?: 'enabled' | 'blocked' | undefined;
  trashMode?: boolean;
  prepare?: boolean;
  onReady?: (() => void) | undefined;
  onMediaError?: (() => void) | undefined;
  onDuration?: ((duration: number) => void) | undefined;
  onIntrinsicSize?: ((url: string, width: number, height: number) => void) | undefined;
  onFullscreenChange?: ((fullscreen: boolean) => void) | undefined;
  onRegisterPlayback?: ((controls: PreviewVideoHandle | null) => void) | undefined;
}

/** Each source has one disposable playback and viewport lifetime. */
export function PreviewVideo(props: PreviewVideoProps) {
  return <PreviewVideoSource key={props.src} {...props} />;
}

function PreviewVideoSource({
  src,
  surface = 'stage',
  showScaleToggle = true,
  initialFit,
  onFitChange,
  videoSize = null,
  videoDataUi,
  videoRef,
  trashMode = false,
  prepare = false,
  onReady,
  onMediaError,
  onDuration,
  onIntrinsicSize,
  onFullscreenChange,
  onRegisterPlayback,
  spacePlayback,
}: PreviewVideoProps) {
  useAppLocale();
  const player = useVideoPlayer(showScaleToggle ? initialFit : true);
  const ownsSpace = spacePlayback !== undefined && !prepare;
  usePlaybackSpaceShortcut(
    () => {
      if (spacePlayback === 'enabled') void player.togglePlayback();
    },
    ownsSpace,
    'native-controls'
  );
  const { video, container, duration, pending, buffering, error, toggleFullscreen } = player;
  const toggleFullscreenRef = useRef(toggleFullscreen);
  toggleFullscreenRef.current = toggleFullscreen;
  const visibility = useVideoControlsVisibility({
    container,
    src,
    fullscreen: player.fullscreen,
    canHide: player.playing && !pending && !buffering && !error,
  });
  useEffect(() => {
    const element = video.current;
    if (element && element.getAttribute('src') !== src) {
      element.setAttribute('src', src);
      element.load();
    }
    return () => {
      if (!element) return;
      element.pause();
      element.removeAttribute('src');
      element.load();
    };
  }, [src, video]);
  useEffect(() => {
    if (!prepare && duration > 0) onDuration?.(duration);
  }, [duration, onDuration, prepare]);
  useEffect(() => {
    onFullscreenChange?.(player.fullscreen);
  }, [onFullscreenChange, player.fullscreen]);
  useLayoutEffect(() => {
    if (!onRegisterPlayback) return;
    onRegisterPlayback({
      pause: () => video.current?.pause(),
      exitFullscreen: async () => {
        if (document.fullscreenElement === container.current) {
          await toggleFullscreenRef.current();
        } else if (
          document.fullscreenElement &&
          container.current?.contains(document.fullscreenElement)
        ) {
          await document.exitFullscreen?.().catch(() => undefined);
        }
      },
    });
    return () => onRegisterPlayback(null);
  }, [onRegisterPlayback, video, container]);
  const modalWindowed = surface === 'modal' && !player.fullscreen;
  const controlsModel: PlayerControlsModel = {
    surface,
    fullscreen: player.fullscreen,
    ready: player.ready,
    playing: player.playing,
    pending: player.pending,
    buffering: player.buffering,
    timeSource: {
      time: player.time,
      duration: player.duration,
      liveClock: player.liveClock,
      thumbnailSrc: src,
    },
    onTogglePlayback: () => void player.togglePlayback(),
    onSeek: player.seek,
    onToggleFullscreen: () => void player.toggleFullscreen(),
    audio: {
      muted: player.muted,
      volume: player.volume,
      onToggleMute: () => {
        if (video.current) video.current.muted = !video.current.muted;
      },
      onVolumeChange: (value) => {
        if (video.current) {
          video.current.volume = value;
          video.current.muted = false;
        }
      },
    },
    speed: {
      rate: player.speed,
      onChange: (rate) => {
        if (!video.current) return;
        video.current.preservesPitch = true;
        video.current.playbackRate = rate;
      },
    },
    ...(showScaleToggle
      ? {
          scale: {
            mode: player.fit ? 'fit' : 'original',
            onChange: (mode) => {
              player.setFit(mode === 'fit');
              onFitChange?.(mode === 'fit');
            },
          },
        }
      : {}),
    containerRef: player.container,
    fullscreenButtonWrapperRef: player.fullscreenButton,
    spaceShortcut: ownsSpace,
  };
  return (
    <div
      ref={container}
      data-ui="gallery.preview.player"
      data-surface={surface}
      data-fullscreen={player.fullscreen}
      data-theme={player.fullscreen ? 'dark' : undefined}
      className={`@container/player relative flex w-full min-h-0 min-w-0 flex-col
        ${modalWindowed ? 'bg-transparent' : 'h-full bg-[var(--sniptale-color-surface-canvas)]'}
        text-[var(--sniptale-color-text-primary)]`}
      aria-busy={pending || buffering}
      onKeyDown={(event) => {
        if (
          !event.defaultPrevented &&
          event.key === 'Escape' &&
          document.fullscreenElement === container.current
        ) {
          event.preventDefault();
          event.stopPropagation();
          void toggleFullscreen();
        }
      }}
    >
      <VideoViewport
        src={src}
        surface={surface}
        showScaleToggle={showScaleToggle}
        videoSize={videoSize}
        videoDataUi={videoDataUi}
        videoRef={videoRef}
        player={player}
        prepare={prepare}
        trashMode={trashMode}
        spacePlayback={spacePlayback}
        onReady={onReady}
        onMediaError={onMediaError}
        onIntrinsicSize={onIntrinsicSize}
      />
      {surface === 'stage' && !duration && !error ? (
        <div role="status" className="absolute inset-x-0 top-1/2 text-center text-xs">
          {translate('gallery.preview.videoLoading')}
        </div>
      ) : null}
      {error && (surface === 'stage' || error === 'action') ? (
        <div role="alert" className="px-3 py-1 text-xs">
          {translate(
            error === 'media'
              ? 'gallery.preview.player.failed'
              : 'gallery.preview.player.actionFailed'
          )}
        </div>
      ) : null}
      <VideoControls model={controlsModel} visibility={visibility} />
    </div>
  );
}

/** Media geometry and gestures share the viewport; playback commands stay with the source owner. */
function VideoViewport({
  src,
  surface,
  showScaleToggle,
  videoSize,
  videoDataUi,
  videoRef,
  player,
  prepare,
  trashMode,
  spacePlayback,
  onReady,
  onMediaError,
  onIntrinsicSize,
}: Pick<
  PreviewVideoProps,
  | 'src'
  | 'videoSize'
  | 'videoDataUi'
  | 'videoRef'
  | 'spacePlayback'
  | 'onReady'
  | 'onMediaError'
  | 'onIntrinsicSize'
> & {
  surface: 'stage' | 'modal';
  showScaleToggle: boolean;
  player: ReturnType<typeof useVideoPlayer>;
  prepare: boolean;
  trashMode: boolean;
}) {
  const { video, fit, mediaEvents, pending, fullscreen } = player;
  const effectiveFit = showScaleToggle ? fit : true;
  const modalWindowed = surface === 'modal' && !fullscreen;
  const modalWindowedFit = modalWindowed && effectiveFit;
  const modalWindowedOriginal = modalWindowed && !effectiveFit;
  const setVideoElement = useCallback(
    (element: HTMLVideoElement | null) => {
      video.current = element;
      if (videoRef) videoRef.current = element;
    },
    [video, videoRef]
  );
  const viewport = useVideoViewport({
    src,
    fit: effectiveFit,
    disabled: prepare || spacePlayback === 'blocked' || !player.ready || player.pending,
    togglePlayback: player.togglePlayback,
  });
  const viewportStyle: CSSProperties | undefined = modalWindowedOriginal
    ? videoSize
      ? { width: '100%', height: `${videoSize.height}px` }
      : { maxHeight: 'calc(100dvh - 180px)' }
    : undefined;
  const videoStyle: CSSProperties | undefined = modalWindowedFit
    ? videoSize
      ? { width: `${videoSize.width}px`, height: `${videoSize.height}px` }
      : { maxHeight: 'calc(100dvh - 180px)' }
    : undefined;
  const videoClassName = modalWindowedFit
    ? videoSize
      ? 'block max-w-none bg-transparent object-contain'
      : 'block w-full bg-transparent object-contain'
    : effectiveFit
      ? 'block h-full w-full bg-transparent object-contain'
      : 'block max-h-none max-w-none bg-transparent';
  return (
    <div
      data-ui="gallery.preview.player.viewport"
      data-scale={effectiveFit ? 'fit' : 'original'}
      {...viewport.events}
      style={viewportStyle}
      className={
        modalWindowedFit
          ? 'relative flex min-h-0 flex-1 items-center justify-center overflow-hidden'
          : modalWindowedOriginal
            ? 'relative grid min-h-0 flex-none overflow-auto'
            : 'relative grid min-h-0 flex-1 overflow-auto'
      }
      tabIndex={effectiveFit ? -1 : 0}
      onKeyDown={handleVideoScrollKey}
    >
      <div
        className={
          modalWindowedFit
            ? 'flex items-center justify-center'
            : effectiveFit
              ? 'flex min-h-0 items-center justify-center'
              : 'grid h-max min-h-full w-max min-w-full place-items-center'
        }
      >
        <video
          ref={setVideoElement}
          src={src}
          data-ui={videoDataUi}
          preload={prepare ? 'auto' : 'metadata'}
          playsInline
          controlsList={trashMode || surface === 'modal' ? 'nodownload' : undefined}
          onContextMenu={trashMode ? (event) => event.preventDefault() : undefined}
          className={videoClassName}
          style={videoStyle}
          {...mediaEvents}
          onLoadedMetadata={(event) => {
            mediaEvents.onLoadedMetadata?.(event);
            onIntrinsicSize?.(src, event.currentTarget.videoWidth, event.currentTarget.videoHeight);
          }}
          onLoadedData={(event) => {
            mediaEvents.onLoadedData?.(event);
            onReady?.();
          }}
          onError={(event) => {
            mediaEvents.onError?.(event);
            onMediaError?.();
          }}
        />
      </div>
      {surface === 'stage' &&
      effectiveFit &&
      player.ready &&
      !player.playing &&
      !viewport.navigated &&
      !prepare ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <button
            type="button"
            data-ui="gallery.preview.player.centralPlay"
            aria-label={translate('gallery.preview.player.playVideo')}
            disabled={pending || spacePlayback === 'blocked'}
            className="pointer-events-auto grid h-14 w-14 place-items-center rounded-full
                border-0 bg-[var(--sniptale-color-media-button)] text-[var(--sniptale-color-media-ink)]
                shadow-[var(--sniptale-shadow-floating-strong)]
                transition-[background-color,transform] duration-150
                hover:scale-[1.04] hover:bg-[var(--sniptale-color-media-button-hover)]
                motion-reduce:hover:scale-100
                focus-visible:outline-2 focus-visible:outline-offset-4
                focus-visible:outline-[var(--sniptale-color-focus-ring)] disabled:opacity-50"
            onClick={(event) => {
              event.stopPropagation();
              void player.togglePlayback();
            }}
          >
            <Play size={24} fill="currentColor" aria-hidden="true" className="ml-0.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function handleVideoScrollKey(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key.startsWith('Arrow')) event.stopPropagation();
}
