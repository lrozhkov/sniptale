import { getAudioFadeLimitSeconds } from '../../features/video/audio/fades';
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { clipEnd, spanDuration } from '../../features/video/review/montage/clock';
import type { SequenceClip } from '../../features/video/review/montage/model';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  releaseCapturedPointerDrag,
  updateReviewRangeDrag,
  useReviewDragEscape,
} from './timeline-drag';
import { timelineDragScroll, useTimelineDragScroll } from './timeline-geometry';
import { useReviewResizeBoundary } from './timeline-resize-guide';
import type { Controls } from './use-sequence-controls';

type Edge = 'start' | 'end';
type Props = {
  clip: SequenceClip;
  trackId: string;
  controls: Controls;
  selected: boolean;
  editable: boolean;
  seamStart: boolean;
  seamEnd: boolean;
  joinedStart: number | undefined;
  joinedEnd: number | undefined;
  fades: { fadeIn: number; fadeOut: number } | undefined;
};
type Gesture = {
  node: HTMLButtonElement;
  pointerId: number;
  edge: Edge;
  owner: object;
  width: number;
  x: number;
  latest: number;
  moved: boolean;
  before: number;
  scroll: ReturnType<typeof timelineDragScroll>;
  frame?: number | undefined;
};

function stop(g: Gesture) {
  if (g.frame !== undefined) cancelAnimationFrame(g.frame);
  releaseCapturedPointerDrag(g);
}

export function ClipFades(props: Props) {
  const { clip, controls, trackId, fades, editable, joinedStart, joinedEnd } = props;
  const duration = spanDuration(clip);
  const available = Math.max(0, duration - (joinedStart ?? 0) - (joinedEnd ?? 0));
  const start = fades?.fadeIn ?? 0;
  const end = fades?.fadeOut ?? 0;
  // After shortening a clip the stored ramps can be longer than the visible ones.
  // Invert the proportional fit while keeping the opposite requested duration intact.
  function requested(edge: Edge, seconds: number) {
    const other =
      edge === 'start'
        ? joinedEnd === undefined
          ? clip.fadeOut
          : 0
        : joinedStart === undefined
          ? clip.fadeIn
          : 0;
    return other && seconds < available && other > available - seconds
      ? Math.min(172800, (seconds * other) / (available - seconds))
      : seconds;
  }
  function commit(edge: Edge, seconds: number) {
    if (!editable || controls.motion.busy() || seconds === (edge === 'start' ? start : end)) return;
    const fades =
      edge === 'start' ? { fadeIn: seconds, fadeOut: end } : { fadeIn: start, fadeOut: seconds };
    controls.apply(
      { kind: 'clip-fade', trackId, clipId: clip.id, edge, seconds: requested(edge, seconds) },
      undefined,
      { frames: new Map([[clip.id, { clip, fades }]]) }
    );
  }
  return (
    <FadeHandles
      owner={clip}
      duration={duration}
      start={start}
      end={end}
      selected={props.selected}
      editable={editable}
      commit={commit}
      video={{ ...props, requested }}
    />
  );
}

type HandleProps = {
  owner: object;
  duration: number;
  start: number;
  end: number;
  selected: boolean;
  editable: boolean;
  landing?: Edge | undefined;
  commit(edge: Edge, seconds: number): void;
  video?: Props & { requested(edge: Edge, seconds: number): number };
};

export function AudioFadeHandles(props: {
  owner: object;
  fades: { fadeIn?: number; fadeOut?: number } | undefined;
  duration: number;
  selected: boolean;
  editable: boolean;
  change(field: 'fadeIn' | 'fadeOut', seconds: number, refused: () => void): void;
}) {
  const { duration, owner, editable, selected, fades } = props;
  const [pending, setPending] = useState<{ owner: object; edge: Edge; seconds: number }>();
  const landing = pending?.owner === owner ? pending : undefined;
  useLayoutEffect(() => {
    if (pending && pending.owner !== owner) setPending(undefined);
  }, [pending, owner]);
  if (!(duration > 0)) return null;
  const start = Math.min(duration, fades?.fadeIn ?? 0);
  const end = Math.min(duration, fades?.fadeOut ?? 0);
  return (
    <div data-audio-fades data-selected={selected || undefined}>
      <FadeHandles
        owner={owner}
        duration={duration}
        landing={landing?.edge}
        start={landing?.edge === 'start' ? landing.seconds : start}
        end={landing?.edge === 'end' ? landing.seconds : end}
        editable={editable}
        selected={selected}
        commit={(edge, seconds) => {
          if (!editable || (seconds === (edge === 'start' ? start : end) && !landing)) return;
          const next = { owner, edge, seconds };
          setPending(next);
          props.change(edge === 'start' ? 'fadeIn' : 'fadeOut', seconds, () =>
            setPending((value) => (value === next ? undefined : value))
          );
        }}
      />
    </div>
  );
}

function FadeHandles(props: HandleProps) {
  const { owner, video, duration, start, end, editable, commit } = props;
  const { joinedStart, joinedEnd } = video ?? {};
  const available = Math.max(0, duration - (joinedStart ?? 0) - (joinedEnd ?? 0));
  const drag = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<{ gesture: Gesture; seconds: number }>();
  const current = draft?.gesture;
  const maximum = (edge: Edge) =>
    !video
      ? getAudioFadeLimitSeconds(duration)
      : Math.max(0, available - (edge === 'start' ? end : start));
  const limit = (edge: Edge, seconds: number) =>
    Math.min(maximum(edge), Math.max(0, Math.round(seconds * 1000) / 1000));
  function read(g: Gesture) {
    const pixels = g.latest - g.x + (g.scroll?.offset() ?? 0);
    return limit(g.edge, g.before + ((g.edge === 'start' ? pixels : -pixels) * duration) / g.width);
  }
  function update(g: Gesture) {
    if (drag.current !== g) return;
    const seconds = read(g);
    setDraft((old) =>
      old?.gesture === g && old.seconds === seconds ? old : { gesture: g, seconds }
    );
  }
  function cancel() {
    const g = drag.current;
    drag.current = null;
    if (g) stop(g);
    setDraft(undefined);
  }
  useLayoutEffect(() => {
    if (drag.current && (!editable || owner !== drag.current.owner)) cancel();
  }, [owner, editable]);
  useLayoutEffect(
    () => () => {
      const g = drag.current;
      drag.current = null;
      if (g) stop(g);
    },
    []
  );
  function move(event: PointerEvent<HTMLButtonElement>, release: boolean) {
    const g = drag.current;
    if (!g || g.pointerId !== event.pointerId) return;
    event.stopPropagation();
    g.latest = event.clientX;
    if (g.scroll) g.scroll.clientX = g.latest;
    const moved = updateReviewRangeDrag(g, g.latest, 'resize');
    if (release) {
      const seconds = read(g);
      if (g.scroll) g.scroll.released = true;
      cancel();
      if (moved && g.owner === owner) commit(g.edge, seconds);
    } else if (moved && g.frame === undefined) {
      g.frame = requestAnimationFrame(() => {
        g.frame = undefined;
        update(g);
      });
    }
  }
  const left = draft?.gesture.edge === 'start' ? draft.seconds : start;
  const right = draft?.gesture.edge === 'end' ? draft.seconds : end;
  // Audio ramps may overlap. Once they cross, keep each handle on its own ramp.
  const crossed = !video && left + right > duration;
  const midpoint = (1 + (left - right) / duration) * 50;
  return (
    <>
      {draft && (
        <FadePreview
          gesture={draft.gesture}
          drag={drag}
          reset={() => setDraft(undefined)}
          video={video}
          seconds={draft.seconds}

          refresh={() => update(draft.gesture)}
        />
      )}
      {(['start', 'end'] as const).map((edge) => {
        const entering = edge === 'start';
        if ((entering ? joinedStart : joinedEnd) !== undefined) return null;
        const seconds = entering ? left : right;
        const width = Math.min(100, (100 * seconds) / duration) + '%';
        const label = translate(
          !video
            ? entering
              ? 'gallery.videoReview.audioFadeIn'
              : 'gallery.videoReview.audioFadeOut'
            : entering
              ? 'gallery.videoReview.clipFadeIn'
              : 'gallery.videoReview.clipFadeOut'
        );
        const inset = (entering ? video?.seamStart : video?.seamEnd) ? 8 : 0;
        const opposite = (entering ? video?.seamEnd : video?.seamStart) ? 8 : 0;
        const nearSide = crossed ? opposite : inset;
        const farSide = crossed ? inset : opposite;
        const center = (entering ? midpoint : 100 - midpoint) + '%';
        const min = crossed ? `max(${nearSide + 14}px, ${center})` : inset + 'px';
        const max = crossed
          ? `calc(100% - ${farSide + 14}px)`
          : `min(calc(${center} - 14px), calc(100% - ${opposite + 28}px))`;
        const side = entering ? 'left' : 'right';
        return (
          <div key={edge} className="contents">
            {seconds > 0 && (
              <span
                aria-hidden
                className="review-clip-fade"
                data-ramp={edge}
                style={{ [side]: 0, width }}
              />
            )}
            {(editable || props.landing === edge) && (
              <button
                type="button"
                disabled={!editable}
                role="slider"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={maximum(edge)}
                aria-valuenow={seconds}
                aria-valuetext={formatPreciseTime(seconds)}
                tabIndex={props.selected ? 0 : -1}
                data-fade-edge={edge}
                data-review-hint={current ? undefined : label + ' · ' + formatPreciseTime(seconds)}
                data-active={(current?.edge ?? props.landing) === edge || undefined}
                className="review-clip-fade-handle"
                style={{
                  [side]: `clamp(${min}, calc(${width} - 7px), ${max})`,
                }}
                onPointerDown={(event) => {
                  if (event.button !== 0 || drag.current || video?.controls.motion.busy()) return;
                  event.stopPropagation();
                  const node = event.currentTarget;
                  const width = node
                    .closest('[data-review-clip-target],[data-audio-fades]')
                    ?.getBoundingClientRect().width;
                  if (!width) return;
                  node.setPointerCapture(event.pointerId);
                  const x = event.clientX;
                  drag.current = {
                    node,
                    owner,
                    edge,
                    width,
                    pointerId: event.pointerId,
                    x,
                    latest: x,
                    before: seconds,
                    moved: false,
                    scroll: timelineDragScroll(node, x),
                  };
                  setDraft({ gesture: drag.current, seconds });
                }}
                onPointerMove={(event) => move(event, false)}
                onPointerUp={(event) => move(event, true)}
                onPointerCancel={cancel}
                onLostPointerCapture={cancel}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  commit(edge, 0);
                }}
                onKeyDown={(event) => {
                  if (
                    !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
                      event.key
                    )
                  )
                    return;
                  event.stopPropagation();
                  event.preventDefault();
                  const more =
                    event.key === 'ArrowUp' ||
                    event.key === (entering ? 'ArrowRight' : 'ArrowLeft');
                  commit(
                    edge,
                    event.key === 'Home'
                      ? 0
                      : event.key === 'End'
                        ? maximum(edge)
                        : limit(
                            edge,
                            seconds + (more ? 1 : -1) / (video?.controls.focus.frameRate ?? 100)
                          )
                  );
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

// Only an active handle subscribes to global cancellation and the resize guide.
function FadePreview({
  gesture,
  drag,
  reset,
  video,
  seconds,
  refresh,
}: {
  gesture: Gesture;
  drag: { current: Gesture | null };
  reset(): void;
  video: HandleProps['video'];
  seconds: number;
  refresh(): void;
}) {
  useReviewDragEscape(drag, () => {
    if (gesture.frame !== undefined) cancelAnimationFrame(gesture.frame);
    reset();
  });
  useTimelineDragScroll(gesture.moved ? gesture.scroll : undefined, refresh);
  if (!video) return <span className="review-audio-fade-time">{formatPreciseTime(seconds)}</span>;
  return <VideoFadePreview video={video} gesture={gesture} seconds={seconds} />;
}

function VideoFadePreview({
  video,
  gesture,
  seconds,
}: {
  video: NonNullable<HandleProps['video']>;
  gesture: Gesture;
  seconds: number;
}) {
  const { clip, trackId } = video;
  const { edge, before } = gesture;
  const requested = video.requested(edge, seconds);
  const entering = edge === 'start';
  const at = entering ? clip.start + seconds : clipEnd(clip) - seconds;
  const preview = useMemo(() => {
    const value = { ...clip };
    const field = entering ? 'fadeIn' : 'fadeOut';
    if (requested) value[field] = requested;
    else delete value[field];
    // Short ramps show their middle. As the ramp grows, linger near the edge
    // so the change in opacity is visible even on a still image.
    const inside = seconds / (2 + seconds / 0.2);
    return {
      trackId,
      clip: value,
      edge,
      fadeSample: entering ? clip.start + inside : clipEnd(clip) - inside,
    };
  }, [clip, trackId, edge, entering, requested, seconds]);
  useReviewResizeBoundary(
    gesture,
    at,
    { start: 0, end: before },
    { start: 0, end: seconds },
    preview
  );
  return null;
}
