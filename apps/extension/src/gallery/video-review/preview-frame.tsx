import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EditorSettingsButton } from './standalone-settings';
import { Maximize, Minimize, Pause, Play, Settings, X } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductRange } from '@sniptale/ui/product-form-controls';
import { useLibraryFullscreen } from '../../composition/library-preview/viewport';
import { translate } from '../../platform/i18n';
import { reviewTimeLabel } from './controls';
import {
  REVIEW_PLAYBACK_UI_INTERVAL_MS,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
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

export function ReviewPreviewFrame(props: PreviewFrameProps) {
  const { fullscreen, failed, setFailed, openSettings } = usePreviewFullscreen(
    props.onOpenPreviewSettings
  );
  const label = translate(
    fullscreen.fullscreen ? 'videoEditor.stage.exitFullscreen' : 'videoEditor.stage.enterFullscreen'
  );
  return (
    <div
      ref={fullscreen.frame}
      data-ui="gallery.videoReview.previewFrame"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden
        bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]"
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
        {props.children(fullscreen.fullscreen)}
        {import.meta.env.MODE === 'standalone' && (
          <EditorSettingsButton className={previewOverlayButtonClassName + ' left-2'} />
        )}
        {props.onOpenPreviewSettings ? (
          <ContentToolbarButton
            dataUi="gallery.videoReview.previewSettings"
            className={`${previewOverlayButtonClassName} right-12`}
            title={translate('gallery.videoReview.previewSettings')}
            aria-label={translate('gallery.videoReview.previewSettings')}
            disabled={props.disabled}
            onClick={(event) => void openSettings(event.currentTarget)}
          >
            <Settings size={18} aria-hidden />
          </ContentToolbarButton>
        ) : null}
        <ContentToolbarButton
          ref={fullscreen.fullscreenButton}
          dataUi="gallery.videoReview.fullscreen"
          className={`${previewOverlayButtonClassName} right-2`}
          title={label}
          aria-label={label}
          disabled={!fullscreen.fullscreen && (props.disabled || !document.fullscreenEnabled)}
          onClick={() => {
            setFailed(false);
            if (fullscreen.fullscreen) void fullscreen.exitFullscreen();
            else fullscreen.enterFullscreen();
          }}
        >
          {fullscreen.fullscreen ? (
            <Minimize size={18} aria-hidden />
          ) : (
            <Maximize size={18} aria-hidden />
          )}
        </ContentToolbarButton>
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
        <ReviewFullscreenTransport
          time={props.time}
          clock={props.clock}
          readPosition={props.readPosition}
          duration={props.duration}
          playing={props.playing}
          disabled={props.disabled}
          onPlay={props.onPlay}
          onSeek={props.onSeek}
          onExit={fullscreen.exitFullscreen}
        />
      ) : null}
    </div>
  );
}

/** The fullscreen rail displays transport time without scheduling a React update. */
function ReviewFullscreenTransport(
  props: Pick<
    PreviewFrameProps,
    'time' | 'duration' | 'playing' | 'disabled' | 'clock' | 'readPosition' | 'onPlay' | 'onSeek'
  > & { onExit(): void }
) {
  const { clock, readPosition, time, duration, playing } = props;
  const lastTime = useRef(time);
  const seek = useRef<HTMLInputElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    let pending: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      const current = readPosition ? (readPosition().resultTime ?? lastTime.current) : time;
      lastTime.current = current;
      if (seek.current) {
        const clamped = Math.min(duration, Math.max(0, current));
        const value = Math.min(duration, Math.round(clamped * 100) / 100);
        // Keep React's input change tracking synchronized with the native slider.
        if (seek.current.valueAsNumber !== value) seek.current.value = String(value);
        const fill = `${duration > 0 ? Math.round((clamped / duration) * 1000) / 10 : 0}%`;
        if (seek.current.style.getPropertyValue('--sniptale-range-fill-ratio') !== fill)
          seek.current.style.setProperty('--sniptale-range-fill-ratio', fill);
      }
      const text = readout.current?.firstChild;
      const label = `${reviewTimeLabel(current)} / ${reviewTimeLabel(duration)}`;
      if (text instanceof Text && text.nodeValue !== label) text.nodeValue = label;
    };
    const observe = () => {
      if (!clock?.isPlaying()) {
        clearTimeout(pending);
        pending = undefined;
        publish();
      } else if (pending === undefined) {
        pending = setTimeout(() => {
          pending = undefined;
          publish();
        }, REVIEW_PLAYBACK_UI_INTERVAL_MS);
      }
    };
    const unsubscribe = clock?.subscribe(observe);
    publish();
    return () => {
      clearTimeout(pending);
      unsubscribe?.();
    };
  }, [clock, readPosition, time, duration, playing]);
  return (
    <div
      data-ui="gallery.videoReview.fullscreenTransport"
      className="flex min-h-10 shrink-0 items-center gap-2 border-t
            border-[var(--sniptale-color-border-soft)] px-3 py-2"
    >
      <ContentToolbarButton
        disabled={props.disabled}
        onClick={props.onPlay}
        aria-label={translate(playing ? 'gallery.videoReview.pause' : 'gallery.videoReview.play')}
      >
        {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
      </ContentToolbarButton>
      <ProductRange
        ref={seek}
        className="min-w-12 flex-1"
        min={0}
        max={duration}
        step={0.01}
        defaultValue={Math.min(duration, Math.max(0, time))}
        disabled={props.disabled || duration <= 0}
        aria-label={translate('videoEditor.stage.fullscreenSeek')}
        onChange={(event) => props.onSeek(Number(event.currentTarget.value))}
      />
      <span
        ref={readout}
        className="whitespace-nowrap text-xs tabular-nums text-[var(--sniptale-color-text-secondary)]"
      >
        {`${reviewTimeLabel(time)} / ${reviewTimeLabel(duration)}`}
      </span>
      <ContentToolbarButton
        tone="close"
        onClick={props.onExit}
        aria-label={translate('videoEditor.stage.exitFullscreen')}
      >
        <X size={16} aria-hidden />
      </ContentToolbarButton>
    </div>
  );
}
