import { Tool } from './structure-panel';
import { useStructure, story } from './project-structure';
import {
  StructureTools,
  StructureStrip,
  StructurePointRail,
  useRailLayout,
} from './structure-strip';
import { screenSequence } from '../../features/video/review/montage/webcam';
import { compositionOf } from '../../features/video/review/montage/composition';
import { createPortal } from 'react-dom';
import { duplicatePositionAction } from './sequence-position';
import { ReviewSelectionActionsToolbar } from './selection-actions';
import { SequenceControlsContext, ReviewSequenceSplitButton } from './sequence-controls';
import { ReviewSequenceIntervalActions } from './sequence-editing';
import { clipCommands } from './sequence-clip';
import { clipEnd } from '../../features/video/review/montage/clock';
import {
  REVIEW_PLAYBACK_UI_INTERVAL_MS,
  ReviewPlaybackPresentationClockContext,
} from './playback-presentation-clock';
import { documentAutosaveLabels } from '../../ui/document-autosave-labels';
import { ReviewTrackRow } from './track-row';
import { ReviewKeyboardHelp, ExportMenuContext } from './keyboard-help';
import { reviewWheelZoom } from './timeline-geometry';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import { useGlassSelectLayout } from '@sniptale/ui/glass-select/layout';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { watchReviewTimelineMenu } from './timeline-menu';
import type { ReviewPlaybackRange } from './playback-range';
import { ReviewPlaybackRangeOverlay } from './ruler-range';
import { AutosaveControl } from '@sniptale/ui/autosave-control';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import './timeline-toolbar.css';
import { useReviewToolbarLayout } from './use-toolbar-layout';
import { formatPreciseTime } from '../library-preview/time-format';
import {
  X,
  Scissors,
  Flag,
  CircleCheck,
  GalleryHorizontal,
  LayoutGrid,
  SquarePlus,
  Repeat2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ScanLine,
  FoldHorizontal,
  Undo2,
  Redo2,
  SlidersHorizontal,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useMemo,
  useContext,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type HTMLAttributes,
} from 'react';
import { CompactRange } from '../../ui/compact-inspector-controls';
import { translate } from '../../platform/i18n';
import { reviewIconButtonClassName, ReviewButton, reviewTimeLabel } from './controls';

/** Useful ruler units at the current zoom; labels do not contribute to canvas width. */
export function ReviewRuler({
  duration,
  width,
  interaction,
  range,
}: {
  duration: number;
  width: number;
  interaction?: HTMLAttributes<HTMLDivElement>;
  range?: ReviewPlaybackRange | null | undefined;
}) {
  return (
    <div
      data-ui="gallery.videoReview.ruler"
      aria-hidden={interaction ? undefined : true}
      {...interaction}
      className="relative h-8 select-none overflow-hidden outline-none touch-none"
    >
      <ReviewPlaybackRangeOverlay
        ruler
        range={range ?? null}
        duration={duration}
        gutter={0}
        width={width}
      />
      <ReviewRulerTicks duration={duration} width={width} />
    </div>
  );
}

/** Ruler marks depend on axis geometry, not playback time or gesture callbacks. */
const ReviewRulerTicks = memo(function ReviewRulerTicks({
  duration,
  width,
  tail,
}: {
  tail?: number;
  duration: number;
  width: number;
}) {
  const required = duration / Math.max(1, width / 80);
  const magnitude = 10 ** Math.floor(Math.log10(required));
  const major =
    [1, 2, 5, 10].map((value) => value * magnitude).find((value) => value >= required) ??
    magnitude * 10;
  const minor = major / 5;
  const first = tail === undefined ? 0 : Math.ceil(duration / minor);
  const end = tail === undefined ? duration : duration * (1 + tail / width);
  const count = Math.min(2000, Math.floor(end / minor) - first);
  return (
    <>
      {Array.from({ length: count + 1 }, (_, offset) => {
        const index = first + offset;
        const time = index * minor;
        const labelled = index % 5 === 0;
        return (
          <div
            key={index}
            className="absolute bottom-0 border-l"
            data-ruler-tick={labelled ? 'major' : 'minor'}
            style={{ left: `${(time / end) * 100}%`, height: labelled ? 9 : 4 }}
          >
            {labelled ? (
              <span className="absolute -top-4 left-1 whitespace-nowrap tabular-nums">
                {major >= 1 ? reviewTimeLabel(time).replace(/\.0$/, '') : reviewTimeLabel(time)}
              </span>
            ) : null}
          </div>
        );
      })}
    </>
  );
});

// Continue the same tick grid into the non-playable area without changing the seek surface.
function ReviewRulerTail({ duration, width }: { duration: number; width: number }) {
  const node = useRef<HTMLDivElement>(null);
  const [tail, setTail] = useState(0);
  useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    const measure = () => setTail(element.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={node}
      aria-hidden
      className="pointer-events-none absolute left-full top-0 h-8 overflow-hidden opacity-60"
      style={{ width: 'var(--review-tail)' }}
    >
      <div className="absolute inset-y-0 right-0" style={{ width: width + tail }}>
        <ReviewRulerTicks width={width} duration={duration} tail={tail} />
      </div>
    </div>
  );
}

function StructureActions() {
  const m = useStructure();
  if (!m) return null;
  const fromRange = m.free(m.range);
  const split = !fromRange && !!m.activeScene;
  return (
    <div className="review-structure-actions" role="group" aria-label={story('title')}>
      <Tool
        label={story(
          fromRange ? 'fromSelection' : split ? 'split' : m.scenes.length ? 'createGap' : 'newScene'
        )}
        disabled={m.busy || !m.duration || (split && !m.canSplit)}
        onClick={() => {
          if (split) void m.split();
          else void m.create(fromRange ? m.range! : undefined);
        }}
      >
        {split ? <Scissors size={15} /> : <SquarePlus size={15} />}
      </Tool>
      <Tool label={story('add')} shortcut="M" disabled={m.busy} onClick={() => m.addMarker(true)}>
        <Flag size={15} />
      </Tool>
      {m.addTask && (
        <Tool
          label={translate('gallery.videoReview.addComment')}
          shortcut="N"
          disabled={m.busy}
          onClick={m.addTask}
        >
          <CircleCheck size={16} />
        </Tool>
      )}
      {!!m.scenes.length && (
        <>
          <Tool label={story('strip')} pressed={!m.hidden} onClick={() => m.hide(!m.hidden)}>
            <GalleryHorizontal size={16} />
          </Tool>
          <Tool label={story('board')} onClick={() => m.storyboard(true)}>
            <LayoutGrid size={16} />
          </Tool>
        </>
      )}
    </div>
  );
}

export function ReviewRulerRow(props: {
  extended?: boolean;
  tasks?: ReactNode;
  taskAnchors?: readonly import('../../features/video/review/types').ReviewAnnotation[];
  tasksBusy?: boolean;
  onTaskSeek?: ((time: number, snap?: boolean) => void) | undefined;
  taskRange?: ReviewPlaybackRange | null | undefined;
  time: number;
  duration: number;
  gutter: number;
  width: number;
  controls: ReactNode;
  interaction: HTMLAttributes<HTMLDivElement>;
  range?: ReviewPlaybackRange | null | undefined;
}) {
  const structure = useStructure();
  const layout = useRailLayout(props.width, props.taskAnchors);
  const rangeOverlay = (
    <ReviewPlaybackRangeOverlay
      taskRail
      range={props.range ?? props.taskRange ?? null}
      duration={props.duration}
      gutter={0}
      width={props.width}
    />
  );
  return (
    <div
      data-ui="gallery.videoReview.rulerRow"
      data-structure={structure ? 'true' : undefined}
      className="sticky top-0 z-40 bg-[var(--sniptale-color-surface-panel)]"
    >
      <ReviewTrackRow
        ruler
        label=""
        rulerContent={
          <div className="review-ruler-actions">
            <StructureActions />
            {props.controls}
          </div>
        }
      >
        <div
          className="review-structure-rail"
          data-overlay-points={layout.captions ? true : undefined}
        >
          <StructureStrip width={props.width} layout={layout} />
          <StructurePointRail
            layout={layout}
            duration={props.duration}
            onSeek={props.onTaskSeek}
            width={props.width}
            anchors={props.taskAnchors}
            busy={props.tasksBusy}
            tasks={props.tasks}
          >
            {!structure && rangeOverlay}
          </StructurePointRail>
          {structure && rangeOverlay}
        </div>
        <div className="relative">
          <ReviewRuler
            duration={props.duration}
            width={props.width}
            interaction={props.interaction}
            range={props.range}
          />
          {props.extended && <ReviewRulerTail duration={props.duration} width={props.width} />}
        </div>
      </ReviewTrackRow>
      <ReviewPlayhead
        ruler
        time={props.time}
        duration={props.duration}
        gutter={props.gutter}
        width={props.width}
      />
    </div>
  );
}

const plain = reviewIconButtonClassName;

function playbackTime(value: number): string {
  return formatPreciseTime(Math.round(value * 100) / 100).slice(0, -1);
}

function movePlaybackClockDigits(target: HTMLSpanElement, elapsed: string) {
  // Only a change in the width of the minute field needs new glyphs.
  if (target.childElementCount !== elapsed.length) {
    const document = target.ownerDocument;
    const slots = Array.from(elapsed, (character) => {
      const slot = document.createElement('span');
      if (character === ':' || character === '.') {
        slot.textContent = character;
        return slot;
      }
      slot.className = 'review-playback-clock-digit';
      const strip = document.createElement('span');
      for (const digit of '0123456789') {
        const glyph = document.createElement('span');
        glyph.textContent = digit;
        strip.append(glyph);
      }
      slot.append(strip);
      return slot;
    });
    target.replaceChildren(...slots);
  }
  for (let index = 0; index < elapsed.length; index++) {
    const strip = target.children[index]?.firstElementChild;
    if (!(strip instanceof HTMLElement)) continue;
    const transform = `translateY(${-10 * Number(elapsed[index])}%)`;
    if (strip.style.transform !== transform) strip.style.transform = transform;
  }
}

/** The maximum source-clock format reserves space without changing the live readout. */
function ReviewPlaybackClock(props: { time: number; duration: number; playing: boolean }) {
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const readout = useRef<HTMLSpanElement>(null);
  const digits = useRef<HTMLSpanElement>(null);
  const duration = playbackTime(props.duration);
  const update = useCallback(
    (time: number) => {
      const elapsed = playbackTime(time);
      const value = `${elapsed} / ${duration}`;
      const timer = readout.current;
      if (timer && timer.getAttribute('aria-label') !== value)
        timer.setAttribute('aria-label', value);
      if (digits.current) movePlaybackClockDigits(digits.current, elapsed);
    },
    [duration]
  );
  useLayoutEffect(() => {
    let nextUpdate = -Infinity;
    return clock?.subscribe(() => {
      if (!clock.isPlaying()) {
        nextUpdate = -Infinity;
        return;
      }
      const now = performance.now();
      if (now < nextUpdate) return;
      nextUpdate = now + REVIEW_PLAYBACK_UI_INTERVAL_MS;
      update(clock.read());
    });
  }, [clock, update]);
  // A late root commit must not replace the time of an already displayed frame.
  const time = clock?.isPlaying() ? clock.read() : props.time;
  useLayoutEffect(() => update(clock?.isPlaying() ? clock.read() : props.time));
  const sample = duration.replace(/\d/g, '8');
  const showDigits = props.playing && clock !== null;
  const label = `${playbackTime(time)} / ${duration}`;
  return (
    <span
      ref={readout}
      role="timer"
      aria-label={label}
      className="review-playback-clock whitespace-nowrap font-medium tabular-nums"
    >
      <span aria-hidden="true" className="invisible block">
        {sample} / {duration}
      </span>
      <span aria-hidden="true" className="review-playback-clock-value">
        {showDigits ? (
          <>
            <span ref={digits} className="review-playback-clock-digits items-center" />
            <span className="whitespace-pre">{` / ${duration}`}</span>
          </>
        ) : (
          label
        )}
      </span>
    </span>
  );
}

/** Disposable loop readout and reset beside the transport clock. */
function ReviewLoopSummary(props: {
  range?: ReviewPlaybackRange | null | undefined;
  busy?: boolean | undefined;
  onClear?: (() => void) | undefined;
}) {
  return props.range ? (
    <div
      data-ui="gallery.videoReview.loopSummary"
      className="flex items-center justify-center gap-1 text-xs font-semibold tabular-nums
                text-[var(--sniptale-color-accent-emphasis)] whitespace-nowrap"
      title={[
        translate('gallery.videoReview.playbackRange'),
        `${formatPreciseTime(props.range.start)} – ${formatPreciseTime(props.range.end)}`,
      ].join(': ')}
    >
      <Repeat2 size={12} aria-hidden="true" />
      <span>
        {playbackTime(props.range.start)} – {playbackTime(props.range.end)}
      </span>
      <ContentToolbarButton
        disabled={props.busy}
        title={translate('gallery.videoReview.clearPlaybackRange')}
        tone="utility"
        size="compact"
        onKeyDown={(event) => {
          if (event.key === ' ') event.stopPropagation();
        }}
        onClick={props.onClear}
      >
        <X size={12} aria-hidden="true" />
      </ContentToolbarButton>
    </div>
  ) : null;
}

/** Source-time cursor shared by all timeline lanes. */
export function ReviewPlayhead(props: {
  ruler?: boolean;
  time: number;
  duration: number;
  gutter: number;
  width: number;
}) {
  const clock = useContext(ReviewPlaybackPresentationClockContext);
  const node = useRef<HTMLDivElement>(null);
  const position = useCallback(
    (time: number) => {
      const left = props.gutter + Math.max(0, Math.min(1, time / props.duration)) * props.width - 5;
      const scale = window.devicePixelRatio || 1;
      return Math.round(left * scale) / scale;
    },
    [props.gutter, props.duration, props.width]
  );
  const update = useCallback(() => {
    if (clock?.isPlaying() && node.current) {
      // Avoid new composition damage while the playing marker is in the same device pixel.
      const left = position(clock.read());
      const displayed = Number.parseFloat(node.current.style.transform.slice('translateX('.length));
      // CSS serializes fractional pixels; sub-millipixel roundoff is not a new position.
      if (!Number.isFinite(displayed) || Math.abs(displayed - left) > 0.001)
        node.current.style.transform = `translateX(${left}px)`;
    }
  }, [clock, position]);
  useLayoutEffect(() => clock?.subscribe(update), [clock, update]);
  // A delayed React commit cannot restore an older playhead position over a published frame.
  useLayoutEffect(update);
  return (
    <div
      aria-hidden="true"
      ref={node}
      data-ui={props.ruler ? 'gallery.videoReview.rulerPlayhead' : 'gallery.videoReview.playhead'}
      className={[
        'pointer-events-none absolute z-20 bg-[var(--sniptale-color-accent-emphasis)]',
        props.ruler ? '-bottom-[2px] h-[13px] rounded-t-[2px]' : 'bottom-2 top-0',
      ].join(' ')}
      style={{
        left: 0,
        transform: `translateX(${position(clock?.isPlaying() ? clock.read() : props.time)}px)`,
        willChange: 'transform',
        width: 10,
        clipPath: props.ruler
          ? 'polygon(0 0, 100% 0, 100% 5px, 60% 9px, 60% 100%, 40% 100%, 40% 9px, 0 5px)'
          : 'inset(0 40%)',
      }}
    />
  );
}

/** Editing tools, centered transport and viewport controls share one quiet toolbar. */
export function ReviewToolbar(props: {
  busy?: boolean;
  playbackRange?: ReviewPlaybackRange | null | undefined;
  onClearPlaybackRange?(): void;
  duration: number;
  time: number;
  playing: boolean;
  resultDuration?: number;
  historyControls?: ReactNode;
  utilityControls?: ReactNode;
  navigationControls?: ReactNode;
  modeControl?: ReactNode;
  inspectorControls?: ReactNode;
  tools?: ReactNode;
  expandedTools?: boolean;
  onPlay(): void;
  onOpenExport?: (() => void) | undefined;
  exportActive?: boolean | undefined;
  navigation: { start: number; end: number };
  onNavigate(time: number): void;
  zoom: number;
  onZoom(value: number): void;
}) {
  const [viewportFolded, setViewportFolded] = useState(false);
  const [viewportMenuOpen, setViewportMenuOpen] = useState(false);
  const [inlineClockHidden, setInlineClockHidden] = useState(false);
  const handleViewportFoldedChange = useCallback((folded: boolean) => {
    setViewportFolded(folded);
    if (!folded) setViewportMenuOpen(false);
  }, []);
  const toolbar = useReviewToolbarLayout({
    onViewportFoldedChange: handleViewportFoldedChange,
    onInlineClockHiddenChange: setInlineClockHidden,
  });
  const menuOpen = viewportFolded && viewportMenuOpen;
  const exportMenu = useMemo(
    () => ({ open: props.onOpenExport, active: !!props.exportActive }),
    [props.onOpenExport, props.exportActive]
  );
  const sequence = useContext(SequenceControlsContext);
  const clip = sequence?.clip;
  const track = sequence?.track;
  const leftId = sequence?.focus.leftId;
  const composition = useMemo(
    () => sequence?.sequence && compositionOf(screenSequence(sequence.sequence)),
    [sequence?.sequence]
  );
  const webcam = track?.webcam?.enabled ? track.webcam : undefined;
  const point = (webcam?.positions ?? composition?.points)?.find(
    (item) => item.id === sequence?.focus.positionId
  );
  const join =
    leftId && track?.joins.find((item) => item.leftId === leftId && item.rightId === clip?.id);
  const videoLane = !!sequence?.active && !sequence.selectedObject && !sequence.editing;
  const interval =
    videoLane &&
    !clip &&
    !sequence.focus.styleLane &&
    sequence.focus.positionId === undefined &&
    sequence.range &&
    sequence.cuts;
  const actions =
    !interval &&
    sequence &&
    clip &&
    track &&
    !leftId &&
    !sequence.blocked &&
    (sequence.cuts?.mode !== 'basic' || clip.cut)
      ? clipCommands({ controls: sequence, track, clip })
      : null;
  const playLabel = translate(
    props.playing ? 'gallery.videoReview.pause' : 'gallery.videoReview.play'
  );
  const playHint =
    inlineClockHidden && !props.playing && !props.playbackRange
      ? `${playLabel}\n${playbackTime(props.time)} / ${playbackTime(props.duration)}`
      : playLabel;
  return (
    <div
      ref={toolbar}
      data-ui="gallery.videoReview.toolbar"
      data-viewport-menu-open={menuOpen ? 'true' : undefined}
      className="review-timeline-toolbar"
    >
      <div data-toolbar-side="leading" className="flex min-w-0 items-center">
        {props.modeControl}
        {props.tools}
      </div>
      <div data-toolbar-transport className="flex shrink-0 items-center justify-center gap-1.5">
        <ReviewButton
          label={translate('gallery.videoReview.timelineStart')}
          data-transport-nav="start"
          className={plain}
          disabled={Math.abs(props.time - props.navigation.start) < 0.0001}
          onClick={() => props.onNavigate(props.navigation.start)}
        >
          <SkipBack size={16} aria-hidden="true" />
        </ReviewButton>
        <ReviewButton
          label={playLabel}
          title={playHint}
          data-play-toggle=""
          data-playing={props.playing ? 'true' : 'false'}
          onClick={props.onPlay}
          disabled={props.busy}
          className={`${plain} review-play-toggle`}
        >
          {props.playing ? (
            <Pause size={16} aria-hidden="true" />
          ) : (
            <Play size={16} aria-hidden="true" />
          )}
        </ReviewButton>
        <ReviewButton
          label={translate('gallery.videoReview.timelineEnd')}
          data-transport-nav="end"
          className={plain}
          disabled={Math.abs(props.time - props.navigation.end) < 0.0001}
          onClick={() => props.onNavigate(props.navigation.end)}
        >
          <SkipForward size={16} aria-hidden="true" />
        </ReviewButton>
        <div data-transport-readout="" className="flex min-w-0 items-center gap-1.5">
          <div
            data-transport-clock={props.playbackRange ? undefined : ''}
            className="flex h-8 min-w-0 items-center justify-center text-center"
          >
            {props.playbackRange ? (
              <ReviewLoopSummary
                range={props.playbackRange}
                busy={props.busy}
                onClear={props.onClearPlaybackRange}
              />
            ) : (
              <ReviewPlaybackClock
                time={props.time}
                duration={props.duration}
                playing={props.playing}
              />
            )}
          </div>
          {!props.playbackRange &&
          props.resultDuration !== undefined &&
          Math.abs(props.resultDuration - props.duration) > 0.05 ? (
            <output
              title={translate('gallery.videoReview.resultDuration')}
              className="review-result-duration"
            >
              → {reviewTimeLabel(props.resultDuration)}
            </output>
          ) : null}
        </div>
      </div>
      <div data-toolbar-side="trailing" className="flex min-w-0 items-center justify-end gap-0.5">
        <ReviewSelectionActionsToolbar
          videoLane={videoLane}
          rangeActions={
            interval && sequence.range ? (
              <ReviewSequenceIntervalActions editing={interval} range={sequence.range} />
            ) : null
          }
          video={
            !interval &&
            (join || point) &&
            sequence &&
            (join || webcam || !sequence.compositionLocked) &&
            track &&
            !track.locked &&
            sequence.active &&
            !sequence.selectedObject &&
            !sequence.editing &&
            !sequence.blocked &&
            sequence.cuts?.mode !== 'basic'
              ? {
                  cut: false,
                  duplicate:
                    !join && composition && point
                      ? duplicatePositionAction(sequence, composition, point)
                      : undefined,
                  duplicateLabel: translate('gallery.videoReview.sequenceDuplicatePoint'),
                  removeLabel: translate(
                    join
                      ? 'gallery.videoReview.sequenceRemoveJoin'
                      : 'gallery.videoReview.sequenceRemovePosition'
                  ),
                  remove: () =>
                    sequence.apply(
                      join
                        ? {
                            kind: 'join',
                            trackId: track.id,
                            leftId: join.leftId,
                            rightId: join.rightId,
                            settings: null,
                          }
                        : webcam
                          ? {
                              kind: 'webcam-layout',
                              trackId: track.id,
                              value: {
                                ...webcam,
                                positions: webcam.positions.filter((item) => item !== point),
                              },
                            }
                          : {
                              kind: 'composition',
                              value: {
                                ...composition!,
                                points: composition!.points.filter((item) => item !== point),
                              },
                            }
                    ),
                  clear: sequence.clear,
                }
              : actions && sequence
                ? {
                    preview: actions.preview,
                    clipActions: !actions.group && !clip?.cut && (
                      <>
                        <ReviewSequenceSplitButton controls={sequence} />
                        {actions.reorder.map(({ label, icon: Glyph, disabled, run }) =>
                          disabled ? null : (
                            <ReviewButton key={label} label={label} onClick={() => run()}>
                              <Glyph size={16} aria-hidden />
                            </ReviewButton>
                          )
                        )}
                      </>
                    ),
                    ripple: !clip?.cut && !actions.blocked && (
                      <ReviewButton
                        label={translate('gallery.videoReview.sequenceRipple')}
                        title={
                          actions.group
                            ? translate('gallery.videoReview.groupCutScope')
                            : translate('gallery.videoReview.sequenceRippleHint')
                        }
                        data-ui="gallery.videoReview.sequenceRipple"
                        className="review-inspector-danger"
                        {...actions.preview('ripple')}
                        onClick={() => actions.remove(true)}
                      >
                        <FoldHorizontal size={16} aria-hidden />
                      </ReviewButton>
                    ),
                    interval:
                      clip && !clip.cut && sequence.selectInterval
                        ? () =>
                            sequence.selectInterval?.(
                              actions.group?.start ?? clip.start,
                              actions.group?.end ?? clipEnd(clip)
                            )
                        : undefined,
                    duplicateLabel: translate(
                      actions.group
                        ? 'gallery.videoReview.duplicateAfterGroup'
                        : 'gallery.videoReview.sequenceDuplicate'
                    ),
                    duplicate: clip?.cut || actions.blocked ? undefined : actions.duplicate,
                    removeLabel: translate(
                      actions.group
                        ? 'gallery.videoReview.deleteSelected'
                        : clip?.cut
                          ? 'gallery.videoReview.sequenceRestoreCut'
                          : 'gallery.videoReview.sequenceGap'
                    ),
                    remove:
                      track?.locked || actions.group?.locked
                        ? undefined
                        : () => actions.remove(false),
                    clear: sequence.clear,
                    cut: !!clip?.cut,
                  }
                : undefined
          }
        />
        <div
          data-ui="gallery.videoReview.noteHistoryTools"
          className="flex shrink-0 items-center gap-0.5"
        >
          {props.historyControls && <ReviewToolbarSeparator />}
          {props.historyControls}
        </div>
        <div data-toolbar-viewport className="flex min-w-0 items-center gap-0.5">
          {!menuOpen ? (
            <>
              {props.navigationControls}
              <ReviewZoomSlider value={props.zoom} onChange={props.onZoom} />
              <ReviewButton
                label={translate('gallery.videoReview.fit')}
                className={plain}
                onClick={() => props.onZoom(1)}
              >
                <ScanLine size={16} aria-hidden="true" />
              </ReviewButton>
            </>
          ) : null}
        </div>
        <ReviewViewportPopover
          open={menuOpen}
          onOpenChange={setViewportMenuOpen}
          navigationControls={props.navigationControls}
          zoom={props.zoom}
          onZoom={props.onZoom}
        />
        <div data-toolbar-utilities className="flex shrink-0 items-center gap-2">
          <StructureTools />
          {props.onOpenExport && props.inspectorControls}
          <ExportMenuContext.Provider value={exportMenu}>
            {props.utilityControls ?? <ReviewKeyboardHelp />}
          </ExportMenuContext.Provider>
        </div>
      </div>
    </div>
  );
}

/** Folded viewport controls reuse the shared portal menu layout, dismissal, and focus return. */
function ReviewViewportPopover(props: {
  open: boolean;
  onOpenChange(open: boolean): void;
  navigationControls?: ReactNode;
  zoom: number;
  onZoom(value: number): void;
}) {
  const { open, onOpenChange } = props;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const openedByPointer = useRef(false);
  const { portalStyle } = useGlassSelectLayout({
    portal: true,
    isOpen: open,
    containerRef: root,
    menuRef: menu,
    menuWidth: 248,
  });
  const theme = useResolvedPortalTheme(trigger.current);
  const close = useCallback(
    (restore = true) => {
      onOpenChange(false);
      if (restore && trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    },
    [onOpenChange]
  );
  useEffect(() => {
    if (!open) return;
    const focusables = () => [
      ...(menu.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled)'
      ) ?? []),
    ];
    const first = focusables()[0];
    if (first) {
      if (openedByPointer.current && first instanceof HTMLInputElement && first.type === 'range') {
        first.setAttribute('data-pointer-focus', 'true');
      }
      first.focus({ preventScroll: true });
    }
    openedByPointer.current = false;
    return watchReviewTimelineMenu(root, menu, close, (event) => {
      if (event.key === 'Tab') {
        const items = focusables();
        if (items.length === 0) {
          close(true);
          return;
        }
        const rootNode = menu.current?.getRootNode();
        const active =
          rootNode instanceof Document || rootNode instanceof ShadowRoot
            ? rootNode.activeElement
            : document.activeElement;
        const index = items.indexOf(active as HTMLElement);
        if (
          index === -1 ||
          (event.shiftKey && index === 0) ||
          (!event.shiftKey && index === items.length - 1)
        ) {
          close(true);
        }
      }
    });
  }, [open, close]);
  const label = translate('gallery.videoReview.timelineZoom');
  return (
    <div ref={root} data-toolbar-viewport-trigger="" className="shrink-0">
      <ContentToolbarButton
        ref={trigger}
        tone="utility"
        size="compact"
        title={label}
        aria-label={label}
        className={plain}
        aria-haspopup="dialog"
        aria-expanded={open}
        dataUi="gallery.videoReview.viewportMenuTrigger"
        data-local-space-activation="true"
        onPointerDown={() => {
          openedByPointer.current = true;
        }}
        onClick={() => onOpenChange(!open)}
        onKeyDown={(event) => {
          openedByPointer.current = false;
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          event.stopPropagation();
          onOpenChange(true);
        }}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
      </ContentToolbarButton>
      {open
        ? createPortal(
            <div ref={menu} style={portalStyle} data-theme={theme ?? undefined}>
              <ProductDropdownMenu
                className="review-viewport-popover"
                role="dialog"
                aria-label={label}
                data-ui="gallery.videoReview.viewportPopover"
                style={{ position: 'relative', top: 'auto', left: 'auto', width: '100%' }}
              >
                <div className="review-viewport-popover-zoom">
                  <span className="review-viewport-popover-zoom-label">
                    {translate('videoEditor.timeline.zoom')}
                  </span>
                  <ReviewZoomSlider value={props.zoom} onChange={props.onZoom} fluid />
                </div>
                <div className="review-viewport-popover-actions">
                  <ReviewButton
                    label={translate('gallery.videoReview.fit')}
                    className={plain}
                    onClick={() => props.onZoom(1)}
                  >
                    <ScanLine size={16} aria-hidden="true" />
                  </ReviewButton>
                  {props.navigationControls}
                </div>
              </ProductDropdownMenu>
            </div>,
            resolveThemeSafePortalTarget(trigger.current)
          )
        : null}
    </div>
  );
}

/** Native non-passive wheel handling keeps zoom gestures out of parent scroll containers. */
function ReviewZoomSlider(props: {
  value: number;
  onChange(value: number): void;
  fluid?: boolean;
}) {
  const { value, onChange, fluid = false } = props;
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || node.disabled) return;
      const next = reviewWheelZoom(value, event);
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (next !== value) onChange(next);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [value, onChange]);
  const rangeStyle = {
    '--sniptale-range-shell-height': 'var(--review-zoom-shell-height, 32px)',
    '--sniptale-range-track-height': 'var(--review-zoom-track-height, 3px)',
    '--sniptale-range-thumb-size': 'var(--review-zoom-thumb-size, 14px)',
    '--sniptale-range-thumb-inner-inset': 'var(--review-zoom-thumb-inner-inset, 3px)',
    '--sniptale-range-thumb-hover-inset': 'var(--review-zoom-thumb-hover-inset, 2px)',
    '--sniptale-color-accent': 'var(--sniptale-color-text-dim)',
  } as CSSProperties;
  return (
    <CompactRange
      ref={ref}
      className="review-zoom-slider"
      data-zoom-presentation={fluid ? 'menu' : 'inline'}
      aria-label={translate('videoEditor.timeline.zoom')}
      title={translate('videoEditor.timeline.zoom')}
      min={0}
      max={100}
      step={0.1}
      value={Math.log2(props.value) * 25}
      onChange={(event) => props.onChange(2 ** (event.currentTarget.valueAsNumber / 25))}
      onPointerDown={(event) => {
        event.currentTarget.setAttribute('data-pointer-focus', 'true');
      }}
      onKeyDown={(event) => {
        if (
          event.key === 'Shift' ||
          event.key === 'Control' ||
          event.key === 'Alt' ||
          event.key === 'Meta'
        ) {
          return;
        }
        event.currentTarget.removeAttribute('data-pointer-focus');
      }}
      onBlur={(event) => {
        event.currentTarget.removeAttribute('data-pointer-focus');
      }}
      style={rangeStyle}
    />
  );
}

/** History commands share the session transaction path used by keyboard shortcuts. */
export function ReviewHistoryControls(props: {
  busy: boolean;
  cursor: number;
  length: number;
  onHistory(direction: 'undo' | 'redo'): void | Promise<unknown>;
  autosave?: {
    enabled: boolean;
    error: string | null;
    errorMessage: string | null;
    dirty: boolean;
    saving: boolean;
    busy: boolean;
    onReload(): Promise<void>;
    onChange(enabled: boolean): void;
  };
}) {
  return (
    <>
      {(['undo', 'redo'] as const).map((direction) => (
        <ReviewButton
          key={direction}
          chrome
          label={translate(`gallery.videoReview.${direction}`)}
          className={plain}
          disabled={
            props.busy || (direction === 'undo' ? props.cursor === 0 : props.cursor >= props.length)
          }
          onClick={() => props.onHistory(direction)}
        >
          {direction === 'undo' ? <Undo2 size={16} /> : <Redo2 size={16} />}
        </ReviewButton>
      ))}
      {props.autosave && (
        <>
          <ReviewToolbarSeparator />
          <ReviewAutosaveControl {...props.autosave} />
          <ReviewToolbarSeparator compactOnly />
        </>
      )}
    </>
  );
}

function ReviewToolbarSeparator({ compactOnly = false }: { compactOnly?: boolean }) {
  return (
    <span
      data-ui="gallery.videoReview.toolbar.separator"
      data-compact-only={compactOnly || undefined}
      aria-hidden="true"
      className="mx-1 h-4 w-px shrink-0 self-center bg-[var(--sniptale-color-border-soft)]"
    />
  );
}

function ReviewAutosaveControl(props: {
  enabled: boolean;
  error: string | null;
  errorMessage: string | null;
  dirty: boolean;
  saving: boolean;
  busy: boolean;
  onReload(): Promise<void>;
  onChange(enabled: boolean): void;
}) {
  const [confirmReload, setConfirmReload] = useState(false);
  let state: 'saved' | 'dirty' | 'saving' | 'error' | 'conflict' = 'saved';
  if (props.dirty) state = 'dirty';
  if (props.saving) state = 'saving';
  if (props.error) state = props.error === 'conflict' ? 'conflict' : 'error';
  return (
    <>
      <AutosaveControl
        enabled={props.enabled}
        onChange={props.onChange}
        state={state}
        openOnError
        actions={
          props.error ? (
            <ProductActionButton
              compact
              tone="secondary"
              disabled={props.busy}
              onClick={() => setConfirmReload(true)}
            >
              {translate('gallery.videoReview.reload')}
            </ProductActionButton>
          ) : null
        }
        labels={{
          ...documentAutosaveLabels(),
          errorDescription:
            props.errorMessage ?? translate('editor.documentActions.autosaveErrorDescription'),
          conflict: translate('editor.documentActions.autosaveConflict'),
        }}
      />
      <ProductConfirmDialog
        dialogClassName="sniptale-compact-workspace"
        isOpen={confirmReload}
        isLoading={props.busy}
        title={translate('gallery.videoReview.reload')}
        message={translate('editor.documentActions.autosaveReloadWarning')}
        confirmText={translate('gallery.videoReview.reload')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => setConfirmReload(false)}
        onConfirm={async () => {
          await props.onReload();
          setConfirmReload(false);
        }}
      />
    </>
  );
}
