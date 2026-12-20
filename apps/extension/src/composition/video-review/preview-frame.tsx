import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Maximize, Settings, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { PreviewMonitorControls } from './preview-monitor-controls';
import { ReviewHostContext } from './review-host';
import { useLibraryFullscreen } from '../library-preview/viewport';
import { VideoControls } from '../library-preview/video-controls';
import { useVideoControlsVisibility } from '../library-preview/video-controls-visibility';
import type {
  PlayerControlsModel,
  PlayerLiveClock,
  PlayerScaleMode,
} from '../library-preview/video-player-controller';
import '../library-preview/video-player.css';
import '../library-preview/video-timeline.css';
import { translate } from '../../platform/i18n';
import { reviewTimeLabel } from './controls';
import {
  REVIEW_PLAYBACK_UI_INTERVAL_MS,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
import { ReviewStageDisplayScaleProvider } from './stage';
import type { ReviewTransportPosition } from './transport';

/** Native fullscreen retains the mounted scene and its one transport/resource owner. */
type PreviewFrameProps = {
  children(fullscreen: boolean): ReactNode;
  time: number;
  clock?: ReviewPlaybackPresentationClock | undefined;
  readPosition?: (() => ReviewTransportPosition) | undefined;
  duration: number;
  playing: boolean;
  disabled: boolean;
  onOpenPreviewSettings?: ((trigger: HTMLButtonElement) => void) | undefined;
  onPlay(): void;
  onSeek(time: number): void;
};

function usePreviewFullscreen(onOpenPreviewSettings: PreviewFrameProps['onOpenPreviewSettings']) {
  const [failed, setFailed] = useState(false);
  const opening = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const fullscreen = useLibraryFullscreen(setFailed);
  const openSettings = async (trigger: HTMLButtonElement) => {
    if (opening.current) return;
    opening.current = true;
    setFailed(false);
    try {
      if (fullscreen.fullscreen && !(await fullscreen.exitFullscreenForHandoff())) return;
      if (mounted.current) onOpenPreviewSettings?.(trigger);
    } finally {
      opening.current = false;
    }
  };
  return { fullscreen, failed, setFailed, openSettings };
}

const previewOverlayButtonClassName = [
  '!absolute !h-8 !min-h-8 !w-8 !min-w-8 !p-0 top-2 z-20',
  '!rounded-[var(--sniptale-radius-sm)] !border !border-solid',
  '!border-[var(--sniptale-color-border-strong)]',
  '!bg-[var(--sniptale-color-surface-panel)]',
  '!text-[var(--sniptale-color-text-primary)] !shadow-none',
  'enabled:hover:!border-[var(--sniptale-color-border-strong)]',
  'enabled:hover:!bg-[color-mix(in_srgb,var(--sniptale-color-text-secondary)_18%,var(--sniptale-color-surface-panel))]',
  'enabled:hover:!text-[var(--sniptale-color-text-primary-strong)]',
  'focus-visible:!border-[var(--sniptale-color-border-strong)] focus-visible:!shadow-none',
  'disabled:!cursor-default disabled:!opacity-40',
].join(' ');

const FULLSCREEN_CONTROLS_SELECTOR =
  '[data-ui="gallery.preview.player.controls"], [data-floating-ui-root="true"]';

export function ReviewPreviewFrame(props: PreviewFrameProps) {
  const { SettingsButton } = useContext(ReviewHostContext);
  const { fullscreen, failed, setFailed, openSettings } = usePreviewFullscreen(
    props.onOpenPreviewSettings
  );
  const [displayScale, setDisplayScale] = useState<PlayerScaleMode>('fit');
  const pointerFullscreenEntry = useRef(false);
  const keyboardFullscreenEntry = useRef(false);
  const previousFullscreen = useRef(false);
  useLayoutEffect(() => {
    if (previousFullscreen.current !== fullscreen.fullscreen) {
      previousFullscreen.current = fullscreen.fullscreen;
      if (fullscreen.fullscreen && pointerFullscreenEntry.current) {
        pointerFullscreenEntry.current = false;
        keyboardFullscreenEntry.current = false;
        fullscreen.frame.current?.focus({ preventScroll: true });
      } else {
        pointerFullscreenEntry.current = false;
        if (!fullscreen.fullscreen) {
          keyboardFullscreenEntry.current = false;
          setDisplayScale('fit');
        }
      }
    }
  }, [fullscreen.fullscreen, fullscreen.frame]);
  const label = translate(
    fullscreen.fullscreen ? 'videoEditor.stage.exitFullscreen' : 'videoEditor.stage.enterFullscreen'
  );
  return (
    <div
      ref={fullscreen.frame}
      tabIndex={fullscreen.fullscreen ? -1 : undefined}
      data-ui="gallery.videoReview.previewFrame"
      data-fullscreen={fullscreen.fullscreen}
      data-theme={fullscreen.fullscreen ? 'dark' : undefined}
      className={`@container/player relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden
        text-[var(--sniptale-color-text-primary)] focus:outline-none ${
          fullscreen.fullscreen ? 'bg-black' : 'bg-[var(--sniptale-color-surface-panel)]'
        }`}
      onPointerDown={(event) => {
        if (!fullscreen.fullscreen) return;
        const target = event.target;
        if (target instanceof Element && target.closest(FULLSCREEN_CONTROLS_SELECTOR)) return;
        const focused = document.activeElement;
        if (focused instanceof Element && focused.closest(FULLSCREEN_CONTROLS_SELECTOR)) {
          fullscreen.frame.current?.focus({ preventScroll: true });
        }
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        if (event.key === 'Escape' && fullscreen.fullscreen) {
          event.preventDefault();
          event.stopPropagation();
          void fullscreen.exitFullscreen();
        } else if (
          [' ', 'Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
            event.key
          ) &&
          event.target instanceof Element &&
          event.target.closest('button,input')
        ) {
          event.stopPropagation();
        }
      }}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <ReviewStageDisplayScaleProvider value={fullscreen.fullscreen ? displayScale : 'fit'}>
          {props.children(fullscreen.fullscreen)}
        </ReviewStageDisplayScaleProvider>
        <PreviewMonitorControls
          inset={!!SettingsButton}
          disabled={props.disabled}
          fullscreen={fullscreen.fullscreen}
        />
        {!fullscreen.fullscreen && SettingsButton && (
          <SettingsButton className={previewOverlayButtonClassName + ' left-2'} />
        )}
        {!fullscreen.fullscreen && props.onOpenPreviewSettings ? (
          <ContentToolbarButton
            dataUi="gallery.videoReview.previewSettings"
            className={`${previewOverlayButtonClassName} right-12`}
            title={translate('gallery.videoReview.projectSettings')}
            aria-label={translate('gallery.videoReview.projectSettings')}
            disabled={props.disabled}
            onClick={(event) => void openSettings(event.currentTarget)}
          >
            <Settings size={18} aria-hidden />
          </ContentToolbarButton>
        ) : null}
        {!fullscreen.fullscreen ? (
          <ContentToolbarButton
            ref={fullscreen.fullscreenButton}
            dataUi="gallery.videoReview.fullscreen"
            className={`${previewOverlayButtonClassName} right-2`}
            title={label}
            aria-label={label}
            disabled={props.disabled || !document.fullscreenEnabled}
            onPointerDown={() => {
              pointerFullscreenEntry.current = true;
              keyboardFullscreenEntry.current = false;
            }}
            onKeyDown={() => {
              pointerFullscreenEntry.current = false;
              keyboardFullscreenEntry.current = true;
            }}
            onClick={(event) => {
              if (event.detail > 0) {
                pointerFullscreenEntry.current = true;
                keyboardFullscreenEntry.current = false;
              }
              setFailed(false);
              fullscreen.enterFullscreen();
            }}
          >
            <Maximize size={18} aria-hidden />
          </ContentToolbarButton>
        ) : null}
      </div>
      {failed ? (
        <div role="alert" className="flex items-center gap-2 px-3 py-1 text-xs">
          <span>{translate('gallery.videoReview.fullscreenFailed')}</span>
          <ContentToolbarButton
            aria-label={translate('gallery.videoReview.dismissFeedback')}
            onClick={() => setFailed(false)}
          >
            <X size={14} aria-hidden />
          </ContentToolbarButton>
        </div>
      ) : null}
      {fullscreen.fullscreen ? (
        <ReviewFullscreenControls
          frameRef={fullscreen.frame}
          exitButtonRef={fullscreen.fullscreenButton}
          initialKeyboard={keyboardFullscreenEntry.current}
          displayScale={displayScale}
          onDisplayScaleChange={setDisplayScale}
          time={props.time}
          clock={props.clock}
          readPosition={props.readPosition}
          duration={props.duration}
          playing={props.playing}
          disabled={props.disabled}
          onPlay={props.onPlay}
          onSeek={props.onSeek}
          onExit={() => void fullscreen.exitFullscreen()}
        />
      ) : null}
    </div>
  );
}

/** Narrow editor adapter feeding the shared VideoControls deck via an imperative playback clock. */
function ReviewFullscreenControls(
  props: Pick<
    PreviewFrameProps,
    'time' | 'duration' | 'playing' | 'disabled' | 'clock' | 'readPosition' | 'onPlay' | 'onSeek'
  > & {
    frameRef: RefObject<HTMLDivElement | null>;
    exitButtonRef: RefObject<HTMLButtonElement | null>;
    initialKeyboard: boolean;
    displayScale: PlayerScaleMode;
    onDisplayScaleChange(mode: PlayerScaleMode): void;
    onExit(): void;
  }
) {
  const {
    clock,
    readPosition,
    time,
    duration,
    playing,
    disabled,
    frameRef,
    exitButtonRef,
    initialKeyboard,
    displayScale,
    onDisplayScaleChange,
    onPlay,
    onSeek,
    onExit,
  } = props;
  const visibility = useVideoControlsVisibility({
    container: frameRef,
    src: 'review-fullscreen',
    fullscreen: true,
    canHide: playing && !disabled,
    initialKeyboard,
  });
  const liveClock = useMemo<PlayerLiveClock>(
    () => ({
      subscribe: (listener) => clock?.subscribe(listener) ?? (() => {}),
      isPlaying: () => clock?.isPlaying() ?? false,
      readTime: () => (readPosition ? readPosition().resultTime : time),
      intervalMs: REVIEW_PLAYBACK_UI_INTERVAL_MS,
      formatTime: reviewTimeLabel,
    }),
    [clock, readPosition, time]
  );
  const model: PlayerControlsModel = {
    surface: 'editor-fullscreen',
    fullscreen: true,
    ready: true,
    playing,
    pending: false,
    disabled,
    timeSource: {
      time,
      duration,
      formatTime: reviewTimeLabel,
      liveClock,
    },
    onTogglePlayback: onPlay,
    onSeek,
    onToggleFullscreen: onExit,
    scale: {
      mode: displayScale,
      onChange: onDisplayScaleChange,
    },
    labels: {
      play: translate('gallery.videoReview.play'),
      pause: translate('gallery.videoReview.pause'),
      seek: translate('videoEditor.stage.fullscreenSeek'),
      exitFullscreen: translate('videoEditor.stage.exitFullscreen'),
    },
    dataUi: {
      fullscreenButton: 'gallery.videoReview.fullscreen',
    },
    fullscreenButtonRef: exitButtonRef,
  };
  return <VideoControls model={model} visibility={visibility} />;
}
