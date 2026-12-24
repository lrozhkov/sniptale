import {
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductRange, ProductSelect } from '@sniptale/ui/product-form-controls';
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { translate } from '../../platform/i18n';
import { videoTime } from './video-thumbnail';
import { VideoTimeline } from './video-timeline';
import {
  clampPlayerTime,
  DEFAULT_PLAYBACK_RATES,
  resolveSeekStepSeconds,
  type PlayerAudioCapability,
  type PlayerControlsModel,
  type PlayerScaleMode,
} from './video-player-controller';
import type { useVideoControlsVisibility } from './video-controls-visibility';

function PlayerButton(props: {
  label: string;
  shortcut?: string | undefined;
  dataUi?: string | undefined;
  primary?: boolean | undefined;
  className?: string | undefined;
  buttonRef?: RefObject<HTMLButtonElement | null> | undefined;
  onClick(): void;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  const toneClassName = props.primary
    ? 'sniptale-player-btn sniptale-player-btn-primary'
    : 'sniptale-player-btn';
  return (
    <ContentToolbarButton
      ref={props.buttonRef}
      type="button"
      {...(props.dataUi ? { dataUi: props.dataUi } : {})}
      aria-label={props.label}
      title={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      tone="utility"
      size="compact"
      className={`!h-10 !min-h-10 !w-10 !min-w-10 shrink-0 !p-0
        @max-[440px]/player:!h-8 @max-[440px]/player:!min-h-8
        @max-[440px]/player:!w-8 @max-[440px]/player:!min-w-8
        @max-[440px]/player:[&_svg]:h-4 @max-[440px]/player:[&_svg]:w-4
        ${toneClassName} ${props.className ?? ''}`}
    >
      {props.children}
    </ContentToolbarButton>
  );
}

export function PlaybackButton({
  label,
  playing,
  busy,
  disabled,
  spaceShortcut,
  onClick,
}: {
  label: string;
  playing: boolean;
  busy?: boolean | undefined;
  disabled?: boolean | undefined;
  spaceShortcut?: boolean | undefined;
  onClick(): void;
}) {
  return (
    <PlayerButton
      primary
      dataUi="gallery.preview.player.playToggle"
      label={label}
      {...(spaceShortcut ? { shortcut: 'Space' } : {})}
      disabled={disabled}
      onClick={onClick}
    >
      {busy ? (
        <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" aria-hidden />
      ) : playing ? (
        <Pause size={18} fill="currentColor" aria-hidden />
      ) : (
        <Play size={18} fill="currentColor" aria-hidden className="ml-0.5" />
      )}
    </PlayerButton>
  );
}

export function PlaybackSpeedSelect({
  speed,
}: {
  speed: NonNullable<PlayerControlsModel['speed']>;
}) {
  return (
    <ProductSelect<string>
      aria-label={translate('gallery.preview.player.speed')}
      title={`${speed.rate}×`}
      value={String(speed.rate)}
      controlSize="sm"
      menuPlacement="top"
      menuWidth={128}
      menuClassName="sniptale-video-select-menu sniptale-video-select-menu-speed"
      containerClassName="!w-auto shrink-0"
      className={`sniptale-video-select !h-10 !min-h-10 !w-auto min-w-[60px] tabular-nums
                @max-[440px]/player:!h-8 @max-[440px]/player:!min-h-8 @max-[440px]/player:min-w-[52px] ${
                  speed.rate !== 1 ? 'sniptale-video-select-active' : ''
                }`}
      style={
        {
          '--sniptale-field-padding-inline-start': '10px',
          '--sniptale-field-padding-inline-end': '24px',
        } as CSSProperties
      }
      options={(speed.options ?? DEFAULT_PLAYBACK_RATES).map((rate) => ({
        value: String(rate),
        label: `${rate}×`,
      }))}
      onChange={(value) => speed.onChange(Number(value))}
    />
  );
}

/** Shared media transport deck for native PreviewVideo and editor fullscreen via narrow adapters. */
export function VideoControls({
  model,
  visibility,
  seekOverlay,
  actions,
}: {
  model: PlayerControlsModel;
  seekOverlay?: ReactNode;
  actions?: ReactNode;
  visibility: ReturnType<typeof useVideoControlsVisibility>;
}) {
  const {
    surface,
    fullscreen,
    ready,
    playing,
    pending,
    buffering = false,
    disabled = false,
    timeSource,
    onTogglePlayback,
    onSeek,
    onToggleFullscreen,
    audio,
    speed,
    scale,
    labels,
    dataUi,
    containerRef,
    fullscreenButtonRef,
    fullscreenButtonWrapperRef,
    spaceShortcut = false,
  } = model;
  const { time, duration, buffered = 0, liveClock, thumbnailSrc } = timeSource;
  const formatTime = liveClock?.formatTime ?? timeSource.formatTime ?? videoTime;
  const rangeRef = useRef<HTMLInputElement>(null);
  const currentReadoutRef = useRef<HTMLSpanElement>(null);
  const lastTimeRef = useRef(liveClock?.readTime() ?? time);
  if (!liveClock) lastTimeRef.current = time;
  const displayTime = liveClock ? lastTimeRef.current : time;

  useLayoutEffect(() => {
    if (!liveClock) return;
    let pendingTimer: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      const sampled = liveClock.readTime();
      const current = sampled ?? lastTimeRef.current;
      lastTimeRef.current = current;
      const currentLabel = formatTime(current);
      const label = `${currentLabel} / ${formatTime(duration)}`;
      if (rangeRef.current) {
        const clamped = clampPlayerTime(current, duration);
        const value = Math.min(duration, Math.round(clamped * 1000) / 1000);
        // Keep React's input change tracking synchronized with the native slider.
        if (rangeRef.current.valueAsNumber !== value) rangeRef.current.value = String(value);
        const fill = `${duration > 0 ? Math.round((clamped / duration) * 10000) / 100 : 0}%`;
        if (rangeRef.current.style.getPropertyValue('--sniptale-range-fill-ratio') !== fill)
          rangeRef.current.style.setProperty('--sniptale-range-fill-ratio', fill);
        if (
          (disabled || duration <= 0) &&
          rangeRef.current.style.getPropertyValue('--sniptale-seek-hover-ratio') !== '0%'
        )
          rangeRef.current.style.setProperty('--sniptale-seek-hover-ratio', '0%');
        if (rangeRef.current.getAttribute('aria-valuetext') !== label)
          rangeRef.current.setAttribute('aria-valuetext', label);
      }
      const text = currentReadoutRef.current?.firstChild;
      if (text instanceof Text && text.nodeValue !== currentLabel) text.nodeValue = currentLabel;
    };
    const observe = () => {
      const intervalMs = liveClock.intervalMs ?? 0;
      if (!liveClock.isPlaying() || intervalMs <= 0) {
        clearTimeout(pendingTimer);
        pendingTimer = undefined;
        publish();
      } else if (pendingTimer === undefined) {
        pendingTimer = setTimeout(() => {
          pendingTimer = undefined;
          publish();
        }, intervalMs);
      }
    };
    const unsubscribe = liveClock.subscribe(observe);
    publish();
    return () => {
      clearTimeout(pendingTimer);
      unsubscribe();
    };
  }, [liveClock, formatTime, time, duration, ready, playing, disabled]);

  const seekStepSeconds = resolveSeekStepSeconds(duration);
  const scaleFitLabel = translate('gallery.preview.player.fit');
  const scaleOriginalLabel = translate('gallery.preview.player.original');
  const scaleMenuWidth = Math.max(
    184,
    Math.min(264, Math.max(scaleFitLabel.length, scaleOriginalLabel.length) * 8 + 64)
  );
  const seekSeconds = `${seekStepSeconds} ${translate('common.units.seconds')}`;
  const seekBackLabel = `${translate('gallery.videoReview.historyButtonBack')} ${seekSeconds}`;
  const seekForwardLabel = `${translate('gallery.videoReview.historyButtonForward')} ${seekSeconds}`;
  const playLabel = playing
    ? (labels?.pause ?? translate('gallery.preview.player.pause'))
    : (labels?.play ?? translate('gallery.preview.player.play'));
  const fullscreenLabel = fullscreen
    ? (labels?.exitFullscreen ?? translate('gallery.preview.player.exitFullscreen'))
    : (labels?.enterFullscreen ?? translate('gallery.preview.player.fullscreen'));
  const transportDisabled = !ready || pending || disabled;
  const seekDisabled = transportDisabled || duration <= 0;
  const paddingClassName = fullscreen
    ? ''
    : surface === 'modal'
      ? 'px-3 pt-1.5 pb-2'
      : 'px-4 pt-2 pb-2.5 @max-[440px]/player:px-2 @max-[440px]/player:pt-1 @max-[440px]/player:pb-1.5';
  const timeTextClassName = fullscreen
    ? 'text-[14px] leading-5'
    : 'text-[13px] leading-5 @max-[440px]/player:text-[12px] @max-[440px]/player:leading-4';

  const timeline = (
    <div
      data-ui="gallery.preview.player.seek-row"
      className={seekOverlay ? 'relative w-full' : 'w-full'}
    >
      <VideoTimeline
        src={thumbnailSrc}
        duration={duration}
        time={displayTime}
        buffered={buffered}
        ready={ready}
        disabled={disabled}
        imperative={Boolean(liveClock)}
        seek={onSeek}
        playerRef={containerRef}
        rangeRef={rangeRef}
        ariaLabel={labels?.seek}
        formatTime={formatTime}
      />
      {seekOverlay}
    </div>
  );
  const readout = (
    <div className="flex min-w-0 items-center gap-2 @max-[560px]/player:gap-1.5 @max-[440px]/player:gap-1">
      <span
        data-ui="gallery.preview.player.time"
        aria-label={
          seekOverlay ? formatTime(displayTime) : translate('gallery.preview.player.totalDuration')
        }
        className={`shrink-0 select-none whitespace-nowrap tabular-nums ${timeTextClassName}`}
      >
        {ready ? (
          <>
            <span
              ref={currentReadoutRef}
              className="font-medium text-[var(--sniptale-color-text-primary)]"
            >
              {formatTime(displayTime)}
            </span>
            {!seekOverlay && (
              <span className="text-[var(--sniptale-color-text-secondary)]">
                {` / ${formatTime(duration)}`}
              </span>
            )}
          </>
        ) : (
          <span className="text-[var(--sniptale-color-text-secondary)]">—</span>
        )}
      </span>
      {audio ? <VolumeControls audio={audio} /> : null}
    </div>
  );
  const play = (
    <PlaybackButton
      playing={playing}
      label={playLabel}
      busy={pending || buffering}
      disabled={transportDisabled}
      spaceShortcut={spaceShortcut}
      onClick={() => onTogglePlayback()}
    />
  );
  return (
    <div
      ref={visibility.controls}
      data-ui="gallery.preview.player.controls"
      data-surface={surface}
      data-fullscreen={fullscreen}
      data-visible={visibility.visible}
      className={`shrink-0 ${paddingClassName} ${fullscreen ? '' : 'bg-transparent'}`}
    >
      {!seekOverlay && timeline}
      <div
        data-ui="gallery.preview.player.controls-row"
        className={
          seekOverlay
            ? 'flex min-w-0 items-center gap-2'
            : `mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3
          @max-[560px]/player:gap-2 @max-[499px]/player:flex @max-[499px]/player:justify-between
          @max-[440px]/player:gap-1`
        }
      >
        {seekOverlay ? (
          <>
            {play}
            {readout}
            {timeline}
          </>
        ) : (
          <>
            {readout}
            <div
              data-ui="gallery.preview.player.transportGroup"
              className="flex shrink-0 items-center justify-center gap-1.5 @max-[440px]/player:gap-1"
            >
              <PlayerButton
                dataUi="gallery.preview.player.seekBack"
                label={seekBackLabel}
                disabled={seekDisabled}
                className="@max-[440px]/player:!hidden"
                onClick={() => onSeek(Math.max(0, lastTimeRef.current - seekStepSeconds))}
              >
                <span className="sniptale-player-skip-icon" aria-hidden="true">
                  <RotateCcw size={20} strokeWidth={1.75} aria-hidden />
                  <span className="sniptale-player-skip-step">{seekStepSeconds}</span>
                </span>
              </PlayerButton>
              {play}
              <PlayerButton
                dataUi="gallery.preview.player.seekForward"
                label={seekForwardLabel}
                disabled={seekDisabled}
                className="@max-[440px]/player:!hidden"
                onClick={() => onSeek(Math.min(duration, lastTimeRef.current + seekStepSeconds))}
              >
                <span className="sniptale-player-skip-icon" aria-hidden="true">
                  <RotateCw size={20} strokeWidth={1.75} aria-hidden />
                  <span className="sniptale-player-skip-step">{seekStepSeconds}</span>
                </span>
              </PlayerButton>
            </div>
          </>
        )}
        <div className="flex min-w-0 items-center justify-end gap-1.5 @max-[440px]/player:gap-1">
          {actions}
          {speed ? <PlaybackSpeedSelect speed={speed} /> : null}
          {scale ? (
            <ProductSelect<PlayerScaleMode>
              aria-label={translate('gallery.preview.player.scale')}
              title={scale.mode === 'fit' ? scaleFitLabel : scaleOriginalLabel}
              value={scale.mode}
              controlSize="sm"
              menuPlacement="top"
              menuWidth={scaleMenuWidth}
              menuClassName="sniptale-video-select-menu sniptale-video-select-menu-scale"
              containerClassName={`!w-auto min-w-0 max-w-[132px] shrink
                @max-[640px]/player:max-w-[96px] @max-[540px]/player:max-w-[76px]`}
              className={`sniptale-video-select !h-10 !min-h-10 !w-auto max-w-full
                @max-[440px]/player:!h-8 @max-[440px]/player:!min-h-8 ${
                  scale.mode === 'original' ? 'sniptale-video-select-active' : ''
                }`}
              style={
                {
                  '--sniptale-field-padding-inline-start': '10px',
                  '--sniptale-field-padding-inline-end': '24px',
                } as CSSProperties
              }
              options={[
                { value: 'fit', label: scaleFitLabel },
                { value: 'original', label: scaleOriginalLabel },
              ]}
              onChange={(value) => scale.onChange(value)}
            />
          ) : null}
          <div ref={fullscreenButtonWrapperRef}>
            <PlayerButton
              buttonRef={fullscreenButtonRef}
              dataUi={dataUi?.fullscreenButton}
              label={fullscreenLabel}
              disabled={pending}
              onClick={() => onToggleFullscreen()}
            >
              {fullscreen ? <Minimize size={18} aria-hidden /> : <Maximize size={18} aria-hidden />}
            </PlayerButton>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Audio controls delegate mute/volume mutations to the adapter capability. */
export function VolumeControls({ audio }: { audio: PlayerAudioCapability }) {
  const { muted, volume, onToggleMute, onVolumeChange } = audio;
  const audibleVolume = muted ? 0 : volume;
  return (
    <div
      data-ui="gallery.preview.player.volumeGroup"
      role="group"
      aria-label={translate('gallery.preview.player.volume')}
      className="flex min-w-0 shrink items-center gap-1"
    >
      <PlayerButton
        label={translate(muted ? 'gallery.preview.player.unmute' : 'gallery.preview.player.mute')}
        onClick={onToggleMute}
      >
        {muted ? (
          <VolumeX size={18} aria-hidden />
        ) : volume === 0 ? (
          <Volume size={18} aria-hidden />
        ) : volume < 0.5 ? (
          <Volume1 size={18} aria-hidden />
        ) : (
          <Volume2 size={18} aria-hidden />
        )}
      </PlayerButton>
      <ProductRange
        aria-label={translate('gallery.preview.player.volume')}
        aria-valuetext={`${Math.round(audibleVolume * 100)}%`}
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={audibleVolume}
        className={`sniptale-video-volume !w-20 min-w-[32px] shrink
          @max-[640px]/player:!w-14 @max-[540px]/player:!w-10 @max-[380px]/player:hidden`}
        onChange={(event) => onVolumeChange(event.currentTarget.valueAsNumber)}
      />
    </div>
  );
}
