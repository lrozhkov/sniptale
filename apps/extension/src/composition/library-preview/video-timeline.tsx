import { useEffect, useRef, useState, type RefObject } from 'react';
import { VideoFramePopover } from './video-frame-popover';
import { useVideoFramePlacement, type VideoFrameHover } from './video-frame-placement';
import { useVideoFramePreview } from './video-frame-preview';
import { VideoTimelineInput } from './video-timeline-input';

interface VideoTimelineProps {
  src?: string | undefined;
  duration: number;
  time: number;
  buffered?: number | undefined;
  ready: boolean;
  disabled?: boolean | undefined;
  imperative?: boolean | undefined;
  seek(value: number): void;
  playerRef?: RefObject<HTMLDivElement | null> | undefined;
  rangeRef?: RefObject<HTMLInputElement | null> | undefined;
  ariaLabel?: string | undefined;
  formatTime?: ((seconds: number) => string) | undefined;
}

/** Owns transient timeline previews independently of playback commands. */
export function VideoTimeline(props: VideoTimelineProps) {
  const localRangeRef = useRef<HTMLInputElement>(null);
  const rangeRef = props.rangeRef ?? localRangeRef;

  if (props.src && props.playerRef) {
    return (
      <VideoThumbnailTimeline
        {...props}
        src={props.src}
        playerRef={props.playerRef}
        rangeRef={rangeRef}
      />
    );
  }

  return (
    <div data-ui="gallery.preview.player.timeline" className="relative">
      <VideoTimelineInput
        rangeRef={rangeRef}
        duration={props.duration}
        time={props.time}
        buffered={props.buffered}
        ready={props.ready}
        disabled={props.disabled}
        imperative={props.imperative}
        seek={props.seek}
        ariaLabel={props.ariaLabel}
        formatTime={props.formatTime}
      />
    </div>
  );
}

function VideoThumbnailTimeline({
  src,
  duration,
  time,
  buffered = 0,
  ready,
  disabled = false,
  imperative = false,
  seek,
  playerRef,
  rangeRef,
  ariaLabel,
  formatTime,
}: Omit<VideoTimelineProps, 'src' | 'playerRef' | 'rangeRef'> & {
  src: string;
  playerRef: RefObject<HTMLDivElement | null>;
  rangeRef: RefObject<HTMLInputElement | null>;
}) {
  const timelineRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<VideoFrameHover | null>(null);
  const { sampleTime, snapshot } = useVideoFramePreview({ src, duration, hover, ready });

  useEffect(() => {
    if (!ready) setHover(null);
  }, [ready]);

  const placement = useVideoFramePlacement({
    duration,
    hover,
    playerRef,
    popupRef,
    rangeRef,
    ready,
    timelineRef,
  });

  return (
    <div
      ref={timelineRef}
      data-ui="gallery.preview.player.timeline"
      className="relative"
      onPointerLeave={() => setHover((current) => (current?.clientX !== null ? null : current))}
    >
      {hover !== null && ready ? (
        <VideoFramePopover
          popupRef={popupRef}
          placement={placement}
          snapshot={snapshot ?? { sampleTime: sampleTime ?? 0, status: 'loading' }}
        />
      ) : null}
      <VideoTimelineInput
        rangeRef={rangeRef}
        duration={duration}
        time={time}
        buffered={buffered}
        ready={ready}
        disabled={disabled}
        imperative={imperative}
        seek={seek}
        hoverTime={hover?.time ?? null}
        setHover={setHover}
        ariaLabel={ariaLabel}
        formatTime={formatTime}
      />
    </div>
  );
}
