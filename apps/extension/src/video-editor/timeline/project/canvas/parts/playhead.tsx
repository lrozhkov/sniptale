import { useLayoutEffect, useRef } from 'react';
import { translate } from '../../../../../platform/i18n';
import { formatPreciseTime } from '../../interaction-state/helpers';

export function ProjectTimelinePlayheadLine(props: {
  height: number;
  left: number;
  isPlaying?: boolean | undefined;
}) {
  const ref = usePlayheadPosition(props.left, props.isPlaying);
  return (
    <div
      ref={ref}
      data-ui="video-editor.timeline.playhead-line"
      aria-hidden="true"
      className={[
        'pointer-events-none absolute top-0 z-50 w-px bg-[var(--sniptale-color-accent-emphasis)]',
        'duration-[32ms] ease-linear motion-reduce:duration-0',
      ].join(' ')}
      style={{ left: props.isPlaying ? 0 : props.left, height: props.height }}
    />
  );
}

export function ProjectTimelinePlayheadHandle(props: {
  isPlaying?: boolean | undefined;
  currentTime: number;
  duration: number;
  left: number;
  onBeginScrub: (event: React.PointerEvent<HTMLElement>, currentTime: number) => void;
  onSeekTime: (time: number) => void;
  onStepToNextFrame: () => void;
  onStepToPreviousFrame: () => void;
}) {
  const ref = usePlayheadPosition(props.left, props.isPlaying);
  return (
    <div
      ref={ref}
      data-ui="video-editor.timeline.playhead-handle"
      role="slider"
      tabIndex={0}
      aria-label={translate('videoEditor.timeline.playhead')}
      aria-valuemin={0}
      aria-valuemax={props.duration}
      aria-valuenow={props.currentTime}
      aria-valuetext={formatPreciseTime(props.currentTime)}
      className={[
        'absolute top-0 z-30 h-[30px] w-3 cursor-ew-resize duration-[32ms] ease-linear motion-reduce:duration-0',
        'before:absolute before:inset-x-0 before:top-0 before:h-[8px] before:translate-x-[0.5px]',
        'before:bg-[var(--sniptale-color-accent-emphasis)] before:[clip-path:polygon(0_0,100%_0,50%_100%)]',
        'after:absolute after:left-1/2 after:top-[6px] after:h-[24px] after:w-px',
        'after:bg-[var(--sniptale-color-accent-emphasis)]',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
        'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
      ].join(' ')}
      style={{ left: props.isPlaying ? 0 : props.left, transform: 'translateX(-50%)' }}
      onPointerDown={(event) => props.onBeginScrub(event, props.currentTime)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.defaultPrevented) return;
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          props.onSeekTime(event.key === 'Home' ? 0 : props.duration);
          return;
        }
        const isPreviousFrameKey = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
        const isNextFrameKey = event.key === 'ArrowRight' || event.key === 'ArrowUp';
        if (event.defaultPrevented || (!isPreviousFrameKey && !isNextFrameKey)) {
          return;
        }
        event.preventDefault();
        if (isPreviousFrameKey) props.onStepToPreviousFrame();
        else props.onStepToNextFrame();
      }}
    />
  );
}

/** Smooth small forward updates; pause, backward movement and large jumps settle immediately. */
function usePlayheadPosition(left: number, isPlaying?: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const previous = useRef({ left, playing: isPlaying });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const distance = left - previous.current.left;
    node.style.transitionProperty =
      isPlaying && previous.current.playing && distance > 0 && distance < 80 ? 'translate' : 'none';
    node.style.translate = isPlaying ? `${left}px` : '';
    previous.current = { left, playing: isPlaying };
  }, [left, isPlaying]);
  return ref;
}
