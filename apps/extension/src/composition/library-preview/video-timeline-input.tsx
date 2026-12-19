import { ProductRange } from '@sniptale/ui/product-form-controls';
import type { CSSProperties, Dispatch, RefObject, SetStateAction } from 'react';
import { translate } from '../../platform/i18n';
import { clampPlayerTime } from './video-player-controller';
import { videoTime } from './video-thumbnail';
import './video-timeline.css';
import type { VideoFrameHover } from './video-frame-placement';

/** Keeps timeline pointer and keyboard intent aligned with the seek range. */
export function VideoTimelineInput({
  duration,
  time,
  buffered = 0,
  ready,
  disabled = false,
  imperative = false,
  seek,
  hoverTime = null,
  rangeRef,
  setHover,
  ariaLabel,
  formatTime = videoTime,
}: {
  duration: number;
  time: number;
  buffered?: number | undefined;
  ready: boolean;
  disabled?: boolean | undefined;
  imperative?: boolean | undefined;
  seek(value: number): void;
  hoverTime?: number | null | undefined;
  rangeRef: RefObject<HTMLInputElement | null>;
  setHover?: Dispatch<SetStateAction<VideoFrameHover | null>> | undefined;
  ariaLabel?: string | undefined;
  formatTime?: ((seconds: number) => string) | undefined;
}) {
  const isDisabled = !ready || disabled || (imperative && duration <= 0);
  const clampedTime = clampPlayerTime(time, duration);
  const hoverPercent =
    hoverTime !== null && duration > 0
      ? Math.max(0, Math.min(100, (hoverTime / duration) * 100))
      : 0;
  const bufferedPercent =
    ready && duration > 0 ? Math.max(0, Math.min(100, (buffered / duration) * 100)) : 0;
  const style: CSSProperties | undefined = setHover
    ? ({
        '--sniptale-seek-hover-ratio': `${hoverPercent}%`,
        '--sniptale-seek-buffered-ratio': `${bufferedPercent}%`,
      } as CSSProperties)
    : undefined;
  return (
    <ProductRange
      ref={rangeRef}
      type="range"
      min={0}
      max={imperative ? duration : duration || 1}
      step="any"
      {...(imperative ? { defaultValue: clampedTime } : { value: Math.min(time, duration) })}
      disabled={isDisabled}
      aria-label={ariaLabel ?? translate('gallery.preview.player.seek')}
      aria-valuetext={`${formatTime(time)} / ${formatTime(duration)}`}
      style={style}
      onChange={(event) => {
        const nextTime = imperative
          ? Number(event.currentTarget.value)
          : event.currentTarget.valueAsNumber;
        seek(nextTime);
        setHover?.((current) => (current ? { time: nextTime, clientX: current.clientX } : null));
      }}
      onPointerMove={(event) => {
        if (isDisabled || duration <= 0) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (bounds.width <= 0) return;
        const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
        if (setHover) {
          setHover({
            time: ratio * duration,
            clientX: event.clientX,
          });
        } else {
          const hover = `${Math.round(ratio * 1000) / 10}%`;
          if (event.currentTarget.style.getPropertyValue('--sniptale-seek-hover-ratio') !== hover)
            event.currentTarget.style.setProperty('--sniptale-seek-hover-ratio', hover);
        }
      }}
      onPointerLeave={
        setHover
          ? undefined
          : (event) => {
              if (
                event.currentTarget.style.getPropertyValue('--sniptale-seek-hover-ratio') !== '0%'
              )
                event.currentTarget.style.setProperty('--sniptale-seek-hover-ratio', '0%');
            }
      }
      onFocus={
        setHover
          ? (event) => {
              const current = imperative ? event.currentTarget.valueAsNumber : time;
              setHover({ time: Number.isFinite(current) ? current : time, clientX: null });
            }
          : undefined
      }
      onBlur={setHover ? () => setHover(null) : undefined}
      className="sniptale-video-seek block w-full"
    />
  );
}
