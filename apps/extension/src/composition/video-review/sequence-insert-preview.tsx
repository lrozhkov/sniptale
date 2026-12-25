import { RotateCcw } from 'lucide-react';
import { createPortal } from 'react-dom';
import { createContext, useLayoutEffect, useContext, useEffect, useRef, useState } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { VideoControls } from '../library-preview/video-controls';
import { useVideoControlsVisibility } from '../library-preview/video-controls-visibility';
import { useLibraryFullscreen } from '../library-preview/viewport';
import type { ReactNode, RefObject } from 'react';
import type { SequenceRange } from '../../features/video/review/montage/model';
import { previousInstant } from '../../features/video/review/montage/clock';
import { SNAP_THRESHOLD_PX, snapTimelineTime } from '../../features/video/review/snap';
import { translate } from '../../platform/i18n';
import { NumericRow } from '../../ui/compact-inspector-controls';
import { formatPreciseTime } from '../library-preview/time-format';
import { openInsertFrames } from './insert-frame-step';
import { useMediaUrl } from './media-preview';
import { ReviewPresentationContext } from './review-resources';
import type { StillInput } from './sequence-image';
import { usePresentationLibraryThumbnail } from './use-presentation-library';

export const InsertMonitorContext = createContext<{
  target: HTMLElement | null;
  lane: RefObject<HTMLDivElement | null>;
  duration: number;
  frameRate?: number | undefined;
  active: boolean;
  activate(active: boolean): void;
} | null>(null);

function Poster({ id, image }: { id: string; image: boolean }) {
  const { anchor, url } = usePresentationLibraryThumbnail(id, !image);
  return (
    <span ref={anchor} className="relative block h-full w-full">
      {url && <img src={url} alt="" className="h-full w-full object-contain" />}
      <span className="review-media-duration">{translate('gallery.videoReview.insertPoster')}</span>
    </span>
  );
}

/** Play and trim the source on its own clock without seeking the project timeline. */
export function SequenceInsertPreview({
  mediaId,
  still,
  file,
  duration,
  range,
  disabled,
  onChange,
  onBack,
  destination,
  limit,
  trimTargets,
}: {
  trimTargets: readonly number[];
  destination: ReactNode;
  limit: number | undefined;
  mediaId: string;
  still: StillInput | undefined;
  file: File | undefined;
  duration: number;
  range: SequenceRange;
  disabled: boolean;
  onChange(next: SequenceRange): void;
  onBack(): void;
}) {
  const monitor = useContext(InsertMonitorContext);
  const fields = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const activate = monitor?.activate;
  useLayoutEffect(() => {
    if (!activate) {
      setDialog(fields.current?.closest('dialog') ?? null);
      return;
    }
    activate(true);
    return () => activate(false);
  }, [activate]);
  const target = monitor?.target ?? dialog;
  const connection = useContext(ReviewPresentationContext);
  const id = still && 'libraryId' in still ? still.libraryId : mediaId;
  const upload = still && 'file' in still ? still.file : file;
  const { url, blob, failed, fail } = useMediaUrl(id, !!still, !connection, upload);
  const video = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (url && active?.closest('.review-preset-header'))
      video.current?.focus({ preventScroll: true });
  }, [url, target]);
  const [playing, setPlaying] = useState(false);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const fullscreen = useLibraryFullscreen(setFullscreenFailed);
  const visibility = useVideoControlsVisibility({
    container: fullscreen.frame,
    src: url ?? '',
    fullscreen: fullscreen.fullscreen,
    canHide: false,
  });
  const [time, setTime] = useState(0);
  const { start, end } = range;
  const min = Math.min(0.001, duration);
  const startLabel = translate('gallery.videoReview.rangeStart');
  const endLabel = translate('gallery.videoReview.rangeEnd');
  const playLabel = translate(playing ? 'gallery.videoReview.pause' : 'gallery.videoReview.play');
  const wholeFile = start === 0 && end === duration;
  const playbackRequested = useRef(false);
  useEffect(() => {
    const player = video.current;
    if (!player || !playing || failed) return;
    if (disabled) {
      playbackRequested.current = false;
      player.pause();
      return;
    }
    let frame: number;
    function tick() {
      if (!player || !playbackRequested.current) return;
      // Seek without pausing so a trim boundary doesn't interrupt the play session.
      if (!player.paused && !player.seeking) {
        if (player.currentTime < start || (!wholeFile && player.currentTime >= end))
          player.currentTime = start;
        setTime(player.currentTime);
      }
      frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing, disabled, start, end, wholeFile, failed]);
  const reader = useRef<ReturnType<typeof openInsertFrames> | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const stepping = useRef<{ edge: string; next: Promise<number> } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      reader.current = null;
      stepping.current = null;
    };
  }, [blob, disabled, limit]);
  function stepFrame(direction: -1 | 1, edge: string | undefined) {
    const player = video.current;
    const signal = lifetime.current?.signal;
    if (!player || !blob || !signal || signal.aborted) return;
    playbackRequested.current = false;
    player.pause();
    const key = edge ?? 'playhead';
    const from = edge === 'start' ? start : edge === 'end' ? end : player.currentTime;
    const previous = stepping.current;
    const origin = previous?.edge === key ? previous.next : Promise.resolve(from);
    const frames = (reader.current ??= openInsertFrames(blob, signal));
    const next = origin.then(async (at) => {
      if (signal.aborted) return at;
      try {
        const adjacent = await frames;
        return await adjacent(at, direction, duration);
      } catch {
        return Math.max(0, Math.min(duration, at + direction / 30));
      }
    });
    const request = { edge: key, next };
    stepping.current = request;
    void next.then((at) => {
      if (signal.aborted || stepping.current !== request || video.current !== player) return;
      if (edge === 'start' || edge === 'end') edit(edge, at);
      else seek(at);
    });
  }
  function seek(value: number) {
    stepping.current = null;
    const player = video.current;
    if (!player) return;
    playbackRequested.current = false;
    player.pause();
    player.currentTime = value;
    setTime(value);
  }
  function play(player: HTMLVideoElement, restart: boolean) {
    if (disabled || failed) return;
    if (restart) {
      player.currentTime = start;
      setTime(start);
    }
    playbackRequested.current = true;
    void player.play().catch((error: unknown) => {
      if (
        video.current !== player ||
        (error instanceof DOMException && error.name === 'AbortError')
      )
        return;
      playbackRequested.current = false;
      setPlaying(false);
      fail();
    });
  }
  function toggle() {
    stepping.current = null;
    const player = video.current;
    if (!player) return;
    if (!player.paused && !player.ended) {
      playbackRequested.current = false;
      player.pause();
      return;
    }
    play(
      player,
      player.ended || player.currentTime < start || player.currentTime >= end || time >= end
    );
  }
  function edit(edge: 'start' | 'end' | 'duration', value: number) {
    if (!Number.isFinite(value)) return;
    const next =
      edge === 'start'
        ? { start: Math.max(0, Math.min(end - min, value)), end }
        : {
            start,
            end: Math.min(
              still ? 172800 : duration,
              Math.max(start + min, edge === 'duration' ? start + value : value)
            ),
          };
    if (limit !== undefined && !still && next.end - next.start > limit) {
      if (edge === 'start') next.end = next.start + limit;
      else next.start = next.end - limit;
    }
    onChange(next);
    seek(edge === 'start' ? next.start : next.end);
  }
  const trimGesture = useRef<{ width: number; bypass: boolean } | null>(null);
  function dragTrim(edge: 'start' | 'end', value: number) {
    const gesture = trimGesture.current;
    if (gesture?.width && !gesture.bypass) {
      // Both grips change the projected out point. The insertion point stays fixed.
      const length = edge === 'start' ? end - value : value - start;
      const available = edge === 'start' ? end : duration - start;
      const { candidate } = snapTimelineTime(
        length,
        trimTargets.filter((seconds) => seconds >= min && seconds <= available),
        (duration * SNAP_THRESHOLD_PX) / gesture.width
      );
      if (candidate !== null) {
        value = edge === 'start' ? end - candidate : start + candidate;
        // Don't ripple the following clip because of subtraction round-off.
        if (edge === 'end' && value - start > candidate) value = previousInstant(value);
        if (edge === 'start' && end - value > candidate) value = end - previousInstant(candidate);
      }
    }
    edit(edge, value);
  }
  const handles = (
    <div
      className="review-source-range"
      style={
        {
          '--grip-start': (start / duration) * 100 + '%',
          '--grip-end': (end / duration) * 100 + '%',
        } as React.CSSProperties
      }
    >
      {(['start', 'end'] as const).map((edge) => {
        const label = edge === 'start' ? startLabel : endLabel;
        const value = formatPreciseTime(range[edge]);
        return (
          <input
            key={edge}
            type="range"
            data-edge={edge}
            aria-label={label}
            aria-valuetext={value}
            title={label + ' · ' + value}
            min={0}
            max={duration}
            step="any"
            value={range[edge]}
            disabled={disabled}
            onPointerDown={(event) => {
              trimGesture.current = {
                width: event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0,
                bypass: event.altKey,
              };
            }}
            onPointerMove={(event) => {
              if (trimGesture.current) trimGesture.current.bypass = event.altKey;
            }}
            onPointerUp={() => {
              trimGesture.current = null;
            }}
            onPointerCancel={() => {
              trimGesture.current = null;
            }}
            onBlur={() => {
              trimGesture.current = null;
            }}
            onChange={(event) => dragTrim(edge, event.currentTarget.valueAsNumber)}
          />
        );
      })}
    </div>
  );
  // The native thumb travels between centres seven pixels in from either end.
  const rail = (at: number) => {
    const ratio = duration > 0 ? Math.max(0, Math.min(1, at / duration)) : 0;
    return 'calc(' + ratio * 100 + '% + ' + (7 - 14 * ratio) + 'px)';
  };
  const screen = (
    <section
      data-ui="gallery.videoReview.insertMonitor"
      style={
        still
          ? undefined
          : ({
              '--trim-start': rail(start),
              '--trim-end': rail(end),
              '--trim-played': rail(Math.max(start, Math.min(time, end))),
            } as React.CSSProperties)
      }
      className={dialog ? 'review-source-screen review-source-standalone' : 'review-source-screen'}
      aria-label={translate('gallery.videoReview.mediaPreview')}
      onKeyDown={(event) => {
        if (!disabled && url && !still && !event.altKey && !event.ctrlKey && !event.metaKey) {
          if (event.code === 'KeyI' || event.code === 'KeyO') {
            event.preventDefault();
            if (event.code === 'KeyI' && time <= end - min) edit('start', time);
            if (event.code === 'KeyO' && time >= start + min) edit('end', time);
          } else if (event.key === ' ' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            if (!event.repeat) toggle();
          }
        }
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          if (fullscreen.fullscreen) void fullscreen.exitFullscreen();
          else if (!disabled) onBack();
        }
      }}
    >
      <div
        onKeyDownCapture={(event) => {
          if (
            disabled ||
            still ||
            !url ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          const edge =
            event.target instanceof HTMLInputElement ? event.target.dataset['edge'] : undefined;
          stepFrame(event.key === 'ArrowLeft' ? -1 : 1, edge);
        }}
        ref={fullscreen.frame}
        data-ui="gallery.preview.player"
        data-fullscreen={fullscreen.fullscreen}
        className="@container/player relative flex min-h-0 flex-1 flex-col"
      >
        <div className="review-source-picture">
          {url ? (
            still ? (
              <img className="h-full w-full object-contain" src={url} alt="" onError={fail} />
            ) : (
              <video
                tabIndex={0}
                aria-label={playLabel}
                onClick={() => {
                  if (!disabled) toggle();
                }}
                onKeyDown={(event) => {
                  if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
                  if (event.key === ' ') {
                    if (!event.repeat) toggle();
                  } else return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
                ref={video}
                className="h-full w-full"
                src={url}
                playsInline
                preload="auto"
                loop={wholeFile}
                onPlay={(event) => {
                  if (!event.currentTarget.paused) setPlaying(true);
                }}
                onPause={(event) => {
                  const player = event.currentTarget;
                  if (!player.paused || (player.ended && playbackRequested.current)) return;
                  playbackRequested.current = false;
                  setPlaying(false);
                  setTime(Math.min(duration, player.currentTime));
                }}
                onEnded={(event) => {
                  // The file can end before the next animation frame, including a trim to EOF.
                  const player = event.currentTarget;
                  if (player.ended && playbackRequested.current) play(player, true);
                }}
                onLoadedMetadata={(event) => {
                  event.currentTarget.currentTime = time;
                }}
                onError={fail}
              />
            )
          ) : connection && !upload ? (
            <Poster image={!!still} id={id} />
          ) : (
            <span className="grid h-full place-items-center text-xs" role="status">
              {translate(
                failed ? 'gallery.videoReview.insertUnavailable' : 'common.states.loading'
              )}
            </span>
          )}
        </div>
        {fullscreenFailed && (
          <p role="alert">{translate('gallery.videoReview.fullscreenFailed')}</p>
        )}
        {!still && (
          <VideoControls
            visibility={visibility}
            model={{
              surface: 'stage',
              fullscreen: fullscreen.fullscreen,
              ready: !!url,
              playing,
              pending: false,
              disabled,
              timeSource: {
                time,
                duration,
                formatTime: formatPreciseTime,
              },
              containerRef: fullscreen.frame,
              fullscreenButtonRef: fullscreen.fullscreenButton,
              onTogglePlayback: toggle,
              onSeek: seek,
              onToggleFullscreen: () => {
                setFullscreenFailed(false);
                if (fullscreen.fullscreen) void fullscreen.exitFullscreen();
                else fullscreen.enterFullscreen();
              },
              spaceShortcut: true,
            }}
            seekOverlay={handles}
            actions={
              <ContentToolbarButton
                type="button"
                tone="utility"
                size="compact"
                className="sniptale-player-btn !h-10 !min-h-10 !w-10 !min-w-10 shrink-0 !p-0
                  @max-[440px]/player:!h-8 @max-[440px]/player:!min-h-8 @max-[440px]/player:!w-8
                  @max-[440px]/player:!min-w-8"
                aria-label={translate('gallery.videoReview.insertReset')}
                title={translate('gallery.videoReview.insertReset')}
                disabled={
                  disabled || (start === 0 && end === Math.min(duration, limit ?? duration))
                }
                onClick={() => {
                  onChange({ start: 0, end: duration });
                  seek(0);
                }}
              >
                <RotateCcw size={17} aria-hidden />
              </ContentToolbarButton>
            }
          />
        )}
      </div>
      <div className="review-insert-destination">{destination}</div>
    </section>
  );
  return (
    <div ref={fields} className="review-insert-fields">
      {target ? createPortal(screen, target) : screen}
      {still && limit === undefined ? (
        <NumericRow
          appearance="plain"
          className="w-full"
          label={translate('gallery.app.facetTitle.duration')}
          value={end}
          min={min}
          max={172800}
          unit="s"
          step={0.1}
          precision={3}
          disabled={disabled}
          onPreviewValue={(value) => edit('duration', value)}
          onCommitValue={(value) => edit('duration', value)}
        />
      ) : null}
    </div>
  );
}
